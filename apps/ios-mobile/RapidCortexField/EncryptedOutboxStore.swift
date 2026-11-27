import CryptoKit
import Foundation
import Network
import Security

enum LocalOutboxSyncStatus: String, Codable {
    case queuedOffline
    case syncing
    case pendingCad
    case conflictOrFailed
}

struct LocalOutboxEntry: Codable, Equatable, Identifiable {
    var id: String { payload.actionId }
    let payload: OutboxActionPayloadDTO
    var syncStatus: LocalOutboxSyncStatus
    var lastErrorMessage: String?
    let createdAt: Date
}

/// Encrypted on-device offline outbox backed by a Keychain-protected AES-256-GCM key.
/// Never represents queued actions as server-confirmed until the server responds.
@MainActor
final class EncryptedOutboxStore: ObservableObject {
    static let shared = EncryptedOutboxStore()

    private static let keychainEncKeyAccount = "rc_field_outbox_aes_key_v1"
    private static let keychainDeviceIdAccount = "rc_field_device_id_v1"
    private static let fileName = "rc_responder_outbox_v1.enc"

    @Published private(set) var entries: [LocalOutboxEntry] = []
    @Published private(set) var isOnline: Bool = true
    @Published private(set) var isFlushing: Bool = false

    private let monitor = NWPathMonitor()
    private let monitorQueue = DispatchQueue(label: "us.rapidcortex.field.netmonitor")

    var deviceId: String {
        if let existing = KeychainManager.load(key: Self.keychainDeviceIdAccount), !existing.isEmpty {
            return existing
        }
        let fresh = UUID().uuidString.lowercased()
        KeychainManager.save(key: Self.keychainDeviceIdAccount, value: fresh)
        return fresh
    }

    var pendingCount: Int {
        entries.filter { $0.syncStatus == .queuedOffline || $0.syncStatus == .syncing }.count
    }

    var conflictCount: Int {
        entries.filter { $0.syncStatus == .conflictOrFailed }.count
    }

    private init() {
        loadFromEncryptedDisk()
        startNetworkMonitor()
    }

    func pendingEntry(forAssignmentId assignmentId: String) -> LocalOutboxEntry? {
        entries.last { $0.payload.assignmentId == assignmentId }
    }

    func enqueue(_ payload: OutboxActionPayloadDTO) {
        if entries.contains(where: { $0.payload.actionId == payload.actionId }) {
            return
        }
        entries.append(
            LocalOutboxEntry(
                payload: payload,
                syncStatus: .queuedOffline,
                lastErrorMessage: nil,
                createdAt: Date()
            )
        )
        persistToEncryptedDisk()

        if isOnline {
            Task { await flushIfPossible() }
        }
    }

    func dismissEntry(actionId: String) {
        entries.removeAll { $0.payload.actionId == actionId }
        persistToEncryptedDisk()
    }

    func wipeAllForSecurityRevocation() {
        entries.removeAll()
        if let url = storageURL() {
            try? FileManager.default.removeItem(at: url)
        }
        KeychainManager.delete(key: Self.keychainEncKeyAccount)
    }

    func flushIfPossible() async {
        guard isOnline, !isFlushing else { return }
        guard CognitoAuthManager.shared.isAuthenticated else { return }

        let queued = entries.filter { $0.syncStatus == .queuedOffline }
        guard !queued.isEmpty else { return }

        isFlushing = true
        defer { isFlushing = false }

        let actionIds = Set(queued.map(\.payload.actionId))
        for idx in entries.indices where actionIds.contains(entries[idx].payload.actionId) {
            entries[idx].syncStatus = .syncing
        }
        persistToEncryptedDisk()

        do {
            let batchReq = BatchSyncRequestDTO(
                deviceId: deviceId,
                sessionEpoch: FieldBootstrapStore.shared.sessionEpoch,
                actions: Array(queued.prefix(25).map(\.payload))
            )
            let resp = try await RCAPIClient.shared.batchSyncResponderOutbox(batchReq)
            for result in resp.results {
                guard let idx = entries.firstIndex(where: { $0.payload.actionId == result.actionId }) else {
                    continue
                }
                switch result.status {
                case "APPLIED", "DUPLICATE_REPLAY", "PENDING_CAD_CONFIRMATION":
                    entries.remove(at: idx)
                default:
                    entries[idx].syncStatus = .conflictOrFailed
                    entries[idx].lastErrorMessage = result.message ?? "Conflict (\(result.status))"
                }
            }
            persistToEncryptedDisk()
            await FieldBootstrapStore.shared.refreshBootstrap()
        } catch {
            // Network/transient failure -> keep queuedOffline so responder sees honest QUEUED state.
            for idx in entries.indices where entries[idx].syncStatus == .syncing {
                entries[idx].syncStatus = .queuedOffline
            }
            persistToEncryptedDisk()
        }
    }

    // MARK: - Private CryptoKit Persistence

    private func startNetworkMonitor() {
        monitor.pathUpdateHandler = { [weak self] path in
            let reachable = path.status == .satisfied
            Task { @MainActor [weak self] in
                guard let self else { return }
                let wasOffline = !self.isOnline
                self.isOnline = reachable
                if reachable && wasOffline {
                    await self.flushIfPossible()
                }
            }
        }
        monitor.start(queue: monitorQueue)
    }

    private func symmetricKey() -> SymmetricKey {
        if let b64 = KeychainManager.load(key: Self.keychainEncKeyAccount),
           let raw = Data(base64Encoded: b64),
           raw.count == 32 {
            return SymmetricKey(data: raw)
        }
        let key = SymmetricKey(size: .bits256)
        let raw = key.withUnsafeBytes { Data($0) }
        KeychainManager.save(key: Self.keychainEncKeyAccount, value: raw.base64EncodedString())
        return key
    }

    private func storageURL() -> URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent(Self.fileName)
    }

    private func persistToEncryptedDisk() {
        guard let url = storageURL() else { return }
        do {
            let dir = url.deletingLastPathComponent()
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let plaintext = try JSONEncoder().encode(entries)
            let sealed = try AES.GCM.seal(plaintext, using: symmetricKey())
            if let combined = sealed.combined {
                try combined.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            }
        } catch {
            // Keep in-memory queue intact if disk write fails.
        }
    }

    private func loadFromEncryptedDisk() {
        guard let url = storageURL(),
              let combined = try? Data(contentsOf: url) else {
            return
        }
        do {
            let box = try AES.GCM.SealedBox(combined: combined)
            let plaintext = try AES.GCM.open(box, using: symmetricKey())
            let decoded = try JSONDecoder().decode([LocalOutboxEntry].self, from: plaintext)
            self.entries = decoded.map { item in
                var copy = item
                if copy.syncStatus == .syncing {
                    copy.syncStatus = .queuedOffline
                }
                return copy
            }
        } catch {
            self.entries = []
        }
    }
}
