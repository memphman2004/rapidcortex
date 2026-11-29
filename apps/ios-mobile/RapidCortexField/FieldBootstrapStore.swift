import Foundation
import SwiftUI

/// Coordinates `GET /api/field/bootstrap`, active operational mode (`responder`, `supervisor`,
/// `command`, `installer`), unit availability, and responder assignment mutations with
/// encrypted offline outbox fallback.
@MainActor
final class FieldBootstrapStore: ObservableObject {
    static let shared = FieldBootstrapStore()

    @Published private(set) var bootstrap: FieldBootstrapDTO?
    @Published var activeMode: FieldOperationalMode?
    @Published private(set) var assignments: [ResponderAssignmentDTO] = []
    @Published private(set) var unitAvailability: UnitAvailabilityDTO?
    @Published private(set) var isLoading: Bool = false
    @Published var errorBanner: String?

    var sessionEpoch: Int? { bootstrap?.sessionEpoch }

    var grantedPermissions: Set<String> {
        Set(bootstrap?.permissionsGranted ?? [])
    }

    var authorityMode: CadAuthorityMode {
        bootstrap?.agencyAuthorityMode ?? .localAuthoritative
    }

    var assignedUnitId: String? {
        bootstrap?.memberProfile?.assignedUnitId ?? unitAvailability?.unitId
    }

    private init() {}

    func clearAllCachedOperationalData() {
        bootstrap = nil
        activeMode = nil
        assignments = []
        unitAvailability = nil
        errorBanner = nil
    }

    func resolvedAuthorizedModes(
        claims: RCUserClaims?,
        selectedAgencyVertical: String?
    ) -> [FieldOperationalMode] {
        if let serverModes = bootstrap?.authorizedModes, !serverModes.isEmpty {
            return serverModes
        }
        return RCRouter.fallbackAuthorizedModes(
            for: claims,
            selectedAgencyVertical: selectedAgencyVertical
        )
    }

    func ensureDefaultActiveMode(
        claims: RCUserClaims?,
        selectedAgencyVertical: String?
    ) {
        let modes = resolvedAuthorizedModes(
            claims: claims,
            selectedAgencyVertical: selectedAgencyVertical
        )
        if let current = activeMode, modes.contains(current) {
            return
        }
        if let serverDefault = bootstrap?.defaultMode, modes.contains(serverDefault) {
            activeMode = serverDefault
            return
        }
        activeMode = modes.first
    }

    func refreshBootstrap() async {
        guard CognitoAuthManager.shared.isAuthenticated else { return }
        isLoading = true
        defer { isLoading = false }

        do {
            let dto = try await RCAPIClient.shared.fetchFieldBootstrap()
            bootstrap = dto
            assignments = dto.activeAssignments
            unitAvailability = dto.unitAvailability
            errorBanner = nil

            BiometricLockManager.shared.applyAgencyPolicy(
                timeoutSeconds: dto.inactivityLockSec,
                biometricRequired: true
            )

            ensureDefaultActiveMode(
                claims: CognitoAuthManager.shared.claims,
                selectedAgencyVertical: nil
            )

            if dto.authorizedModes.contains(.responder) || dto.authorizedModes.contains(.supervisor) {
                await PushManager.shared.requestAuthorizationAndRegister()
                await PushManager.shared.syncDeviceRegistrationWithBackend()
            }
        } catch {
            // Keep existing cached state or JWT fallback when offline.
            ensureDefaultActiveMode(
                claims: CognitoAuthManager.shared.claims,
                selectedAgencyVertical: nil
            )
        }
    }

    func refreshAssignments() async {
        do {
            let latest = try await RCAPIClient.shared.listResponderAssignments(includeCompleted: false)
            assignments = latest.items
            if let unit = latest.unitAvailability { unitAvailability = unit }
            errorBanner = nil
        } catch {
            // Preserve last known assignments when offline.
        }
    }

    // MARK: - Responder Mutations with Honest Offline Outbox Fallback

    func acknowledge(assignment: ResponderAssignmentDTO) async {
        let actionId = UUID().uuidString.lowercased()
        let nowIso = ISO8601DateFormatter().string(from: Date())
        let deviceId = EncryptedOutboxStore.shared.deviceId

        if !EncryptedOutboxStore.shared.isOnline {
            EncryptedOutboxStore.shared.enqueue(
                OutboxActionPayloadDTO(
                    actionId: actionId,
                    kind: "acknowledge_assignment",
                    clientTimestamp: nowIso,
                    assignmentId: assignment.assignmentId,
                    expectedVersion: assignment.version
                )
            )
            return
        }

        do {
            let out = try await RCAPIClient.shared.acknowledgeResponderAssignment(
                assignmentId: assignment.assignmentId,
                actionId: actionId,
                expectedVersion: assignment.version,
                deviceId: deviceId,
                clientTimestamp: nowIso
            )
            upsertLocalAssignment(out.assignment)
        } catch is URLError {
            EncryptedOutboxStore.shared.enqueue(
                OutboxActionPayloadDTO(
                    actionId: actionId,
                    kind: "acknowledge_assignment",
                    clientTimestamp: nowIso,
                    assignmentId: assignment.assignmentId,
                    expectedVersion: assignment.version
                )
            )
        } catch let RCAPIError.networkError {
            EncryptedOutboxStore.shared.enqueue(
                OutboxActionPayloadDTO(
                    actionId: actionId,
                    kind: "acknowledge_assignment",
                    clientTimestamp: nowIso,
                    assignmentId: assignment.assignmentId,
                    expectedVersion: assignment.version
                )
            )
        } catch {
            errorBanner = error.localizedDescription
            await refreshAssignments()
        }
    }

    func transition(
        assignment: ResponderAssignmentDTO,
        to targetState: ResponderAssignmentState,
        declineReason: String? = nil,
        note: String? = nil
    ) async {
        let actionId = UUID().uuidString.lowercased()
        let nowIso = ISO8601DateFormatter().string(from: Date())
        let deviceId = EncryptedOutboxStore.shared.deviceId

        let fallbackPayload = OutboxActionPayloadDTO(
            actionId: actionId,
            kind: "transition_assignment",
            clientTimestamp: nowIso,
            assignmentId: assignment.assignmentId,
            expectedVersion: assignment.version,
            targetState: targetState,
            declineReason: declineReason,
            note: note
        )

        if !EncryptedOutboxStore.shared.isOnline {
            EncryptedOutboxStore.shared.enqueue(fallbackPayload)
            return
        }

        do {
            let out = try await RCAPIClient.shared.transitionResponderAssignment(
                assignmentId: assignment.assignmentId,
                actionId: actionId,
                expectedVersion: assignment.version,
                targetState: targetState,
                declineReason: declineReason,
                note: note,
                deviceId: deviceId,
                clientTimestamp: nowIso
            )
            upsertLocalAssignment(out.assignment)
        } catch is URLError {
            EncryptedOutboxStore.shared.enqueue(fallbackPayload)
        } catch let RCAPIError.networkError {
            EncryptedOutboxStore.shared.enqueue(fallbackPayload)
        } catch {
            errorBanner = error.localizedDescription
            await refreshAssignments()
        }
    }

    func updateUnitAvailability(
        unitId: String,
        to state: UnitAvailabilityState,
        reason: String? = nil
    ) async {
        let actionId = UUID().uuidString.lowercased()
        let nowIso = ISO8601DateFormatter().string(from: Date())
        let expectedVersion = unitAvailability?.unitId == unitId ? unitAvailability?.version : nil

        let fallbackPayload = OutboxActionPayloadDTO(
            actionId: actionId,
            kind: "unit_availability",
            clientTimestamp: nowIso,
            unitId: unitId,
            expectedVersion: expectedVersion,
            availability: state
        )

        if !EncryptedOutboxStore.shared.isOnline {
            EncryptedOutboxStore.shared.enqueue(fallbackPayload)
            return
        }

        do {
            let out = try await RCAPIClient.shared.updateResponderUnitAvailability(
                unitId: unitId,
                actionId: actionId,
                availability: state,
                expectedVersion: expectedVersion,
                reason: reason,
                deviceId: EncryptedOutboxStore.shared.deviceId
            )
            unitAvailability = out.unitAvailability
            errorBanner = nil
        } catch is URLError {
            EncryptedOutboxStore.shared.enqueue(fallbackPayload)
        } catch let RCAPIError.networkError {
            EncryptedOutboxStore.shared.enqueue(fallbackPayload)
        } catch {
            errorBanner = error.localizedDescription
        }
    }

    func upsertLocalAssignment(_ updated: ResponderAssignmentDTO) {
        if updated.confirmedState.isTerminal && updated.requestedState == nil {
            assignments.removeAll { $0.assignmentId == updated.assignmentId }
            return
        }
        if let idx = assignments.firstIndex(where: { $0.assignmentId == updated.assignmentId }) {
            assignments[idx] = updated
        } else {
            assignments.insert(updated, at: 0)
        }
    }
}
