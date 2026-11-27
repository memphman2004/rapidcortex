import Foundation
import LocalAuthentication
import SwiftUI

/// Enforces Face ID / Touch ID / device passcode re-authentication after agency-configured
/// inactivity timeout, and performs immediate local cache/outbox wipe on session revocation.
@MainActor
final class BiometricLockManager: ObservableObject {
    static let shared = BiometricLockManager()

    @Published private(set) var isLocked: Bool = false
    @Published private(set) var unlockError: String?
    @Published private(set) var revocationBannerMessage: String?

    private var backgroundedAt: Date?
    private var inactivityTimeoutSeconds: TimeInterval = 900
    private var biometricRequired: Bool = true

    private init() {}

    func applyAgencyPolicy(timeoutSeconds: Int, biometricRequired: Bool) {
        self.inactivityTimeoutSeconds = TimeInterval(max(60, timeoutSeconds))
        self.biometricRequired = biometricRequired
    }

    func handleScenePhaseChange(_ phase: ScenePhase) {
        guard CognitoAuthManager.shared.isAuthenticated else {
            isLocked = false
            backgroundedAt = nil
            return
        }

        switch phase {
        case .background:
            backgroundedAt = Date()
        case .active:
            if let bg = backgroundedAt {
                let elapsed = Date().timeIntervalSince(bg)
                backgroundedAt = nil
                if biometricRequired && elapsed >= inactivityTimeoutSeconds {
                    isLocked = true
                    Task { await promptUnlock() }
                }
            }
        case .inactive:
            break
        @unknown default:
            break
        }
    }

    func lockNow() {
        guard CognitoAuthManager.shared.isAuthenticated else { return }
        isLocked = true
    }

    func promptUnlock() async {
        unlockError = nil
        let context = LAContext()
        var authError: NSError?

        let policy: LAPolicy = context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &authError)
            ? .deviceOwnerAuthentication
            : .deviceOwnerAuthenticationWithBiometrics

        guard context.canEvaluatePolicy(policy, error: &authError) else {
            // Simulator or device without passcode configured: unlock gracefully.
            isLocked = false
            return
        }

        do {
            let success = try await context.evaluatePolicy(
                policy,
                localizedReason: "Unlock NexCort iQ Field to view active responder assignments"
            )
            if success {
                isLocked = false
                unlockError = nil
            }
        } catch {
            unlockError = "Authentication required to resume your field session."
        }
    }

    /// Invoked immediately on HTTP 403 `SESSION_REVOKED` / `DEVICE_REVOKED` or explicit sign-out.
    func handleRemoteRevocationOrSignOut(reason: String?) {
        EncryptedOutboxStore.shared.wipeAllForSecurityRevocation()
        FieldBootstrapStore.shared.clearAllCachedOperationalData()
        isLocked = false
        backgroundedAt = nil
        if let reason, !reason.isEmpty {
            revocationBannerMessage = reason
        }
        CognitoAuthManager.shared.signOut()
    }

    func dismissRevocationBanner() {
        revocationBannerMessage = nil
    }
}

struct BiometricLockOverlayView: View {
    @ObservedObject var lockManager = BiometricLockManager.shared

    var body: some View {
        ZStack {
            RCTheme.bg.ignoresSafeArea()
            VStack(spacing: 24) {
                Image(systemName: "faceid")
                    .font(.system(size: 54, weight: .medium))
                    .foregroundColor(RCTheme.amber)

                Text("Field Session Locked")
                    .font(.system(size: 24, weight: .bold))
                    .foregroundColor(RCTheme.textPrimary)

                Text("Incident and responder data are hidden after inactivity. Authenticate to resume.")
                    .font(.system(size: 15))
                    .foregroundColor(RCTheme.textSecondary)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 32)

                if let err = lockManager.unlockError {
                    Text(err)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundColor(RCTheme.danger)
                        .padding(.horizontal, 24)
                }

                Button {
                    Task { await lockManager.promptUnlock() }
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "lock.open.fill")
                        Text("Unlock Session")
                            .font(.system(size: 17, weight: .bold))
                    }
                    .foregroundColor(.black)
                    .frame(maxWidth: .infinity)
                    .frame(height: 56)
                    .background(RCTheme.amber)
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                }
                .padding(.horizontal, 28)

                Button {
                    lockManager.handleRemoteRevocationOrSignOut(reason: nil)
                } label: {
                    Text("Sign Out")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundColor(RCTheme.textSecondary)
                        .frame(height: 48)
                }
            }
        }
    }
}
