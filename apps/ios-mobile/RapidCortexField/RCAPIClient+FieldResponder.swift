import Foundation

/// Field v2 responder / supervisor endpoints.
///
/// Contract source of truth: `packages/shared/src/responder/schemas.ts` and
/// `apps/api/src/handlers/field/responderRouter.ts`. Server request bodies are `.strict()` —
/// every body below contains exactly the schema's fields.
extension RCAPIClient {
    private func responderQuerySuffix() -> String {
        let claims = CognitoAuthManager.shared.claims
        if claims?.isPlatformAdmin == true {
            let selected = CognitoAuthManager.shared.selectedAgencyId
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if RCConfig.isTenantAgencyId(selected),
               let encoded = selected.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
                return "?agencyId=\(encoded)"
            }
        }
        return ""
    }

    private func pathEncoded(_ value: String) -> String {
        value.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? value
    }

    func fetchFieldBootstrap() async throws -> FieldBootstrapDTO {
        let suffix = responderQuerySuffix()
        return try await get(path: "/api/field/bootstrap\(suffix)")
    }

    /// `POST /api/field/devices/register` (APNs token → SNS platform endpoint server-side).
    func registerResponderDevice(
        deviceId: String,
        pushToken: String,
        appVersion: String?,
        osVersion: String?,
        biometricEnrolled: Bool
    ) async throws {
        struct RegisterBody: Encodable {
            let deviceId: String
            let platform: String
            let appBundleId: String
            let appVersion: String?
            let osVersion: String?
            let pushChannel: String
            let pushToken: String
            let biometricEnrolled: Bool
            let mdmManaged: Bool
        }
        struct RegisterResp: Decodable {}
        let _: RegisterResp = try await post(
            path: "/api/field/devices/register",
            body: RegisterBody(
                deviceId: deviceId,
                platform: "ios",
                appBundleId: Bundle.main.bundleIdentifier ?? "us.rapidcortex.field",
                appVersion: appVersion,
                osVersion: osVersion,
                pushChannel: "apns",
                pushToken: pushToken,
                biometricEnrolled: biometricEnrolled,
                mdmManaged: false
            )
        )
    }

    /// `POST /api/field/responder/notifications/receipt` — device-level `deviceReceivedAt`, never a human ACK.
    func sendNotificationDeliveryReceipt(
        assignmentId: String,
        deviceId: String,
        attemptNo: Int
    ) async throws {
        struct ReceiptBody: Encodable {
            let assignmentId: String
            let attemptNo: Int
            let deviceId: String
            let channel: String
            let clientReceivedAt: String
        }
        struct ReceiptResp: Decodable {}
        let iso = ISO8601DateFormatter().string(from: Date())
        let _: ReceiptResp = try await post(
            path: "/api/field/responder/notifications/receipt",
            body: ReceiptBody(
                assignmentId: assignmentId,
                attemptNo: max(1, attemptNo),
                deviceId: deviceId,
                channel: "apns",
                clientReceivedAt: iso
            )
        )
    }

    func listResponderAssignments(includeCompleted: Bool = false) async throws -> AssignmentsListResponseDTO {
        let query = includeCompleted ? "?includeCompleted=true" : ""
        return try await get(path: "/api/field/responder/assignments\(query)")
    }

    /// `POST /api/field/responder/incidents/{incidentId}/assignments` (dispatcher / supervisor offer).
    func offerResponderAssignment(
        actionId: String,
        incidentId: String,
        unitId: String,
        callSign: String?,
        assignedUserIds: [String],
        dispatcherNote: String?
    ) async throws -> AssignmentMutationResponseDTO {
        struct OfferBody: Encodable {
            let actionId: String
            let unitId: String
            let callSign: String?
            let assignedUserIds: [String]?
            let dispatcherNote: String?
        }
        return try await post(
            path: "/api/field/responder/incidents/\(pathEncoded(incidentId))/assignments",
            body: OfferBody(
                actionId: actionId,
                unitId: unitId,
                callSign: callSign,
                assignedUserIds: assignedUserIds.isEmpty ? nil : assignedUserIds,
                dispatcherNote: dispatcherNote
            )
        )
    }

    func acknowledgeResponderAssignment(
        assignmentId: String,
        actionId: String,
        expectedVersion: Int,
        deviceId: String,
        clientTimestamp: String
    ) async throws -> AssignmentMutationResponseDTO {
        struct AckBody: Encodable {
            let actionId: String
            let expectedVersion: Int
            let deviceId: String
            let clientTimestamp: String
        }
        return try await post(
            path: "/api/field/responder/assignments/\(pathEncoded(assignmentId))/acknowledge",
            body: AckBody(
                actionId: actionId,
                expectedVersion: expectedVersion,
                deviceId: deviceId,
                clientTimestamp: clientTimestamp
            )
        )
    }

    func transitionResponderAssignment(
        assignmentId: String,
        actionId: String,
        expectedVersion: Int,
        targetState: ResponderAssignmentState,
        declineReason: String? = nil,
        note: String? = nil,
        deviceId: String,
        clientTimestamp: String
    ) async throws -> AssignmentMutationResponseDTO {
        struct TransitionBody: Encodable {
            let actionId: String
            let expectedVersion: Int
            let targetState: ResponderAssignmentState
            let declineReason: String?
            let note: String?
            let deviceId: String
            let clientTimestamp: String
        }
        return try await post(
            path: "/api/field/responder/assignments/\(pathEncoded(assignmentId))/transition",
            body: TransitionBody(
                actionId: actionId,
                expectedVersion: expectedVersion,
                targetState: targetState,
                declineReason: declineReason,
                note: note,
                deviceId: deviceId,
                clientTimestamp: clientTimestamp
            )
        )
    }

    func reassignResponderAssignment(
        assignmentId: String,
        actionId: String,
        expectedVersion: Int,
        replacementUnitId: String,
        replacementCallSign: String?,
        reason: String
    ) async throws -> AssignmentMutationResponseDTO {
        struct ReassignBody: Encodable {
            let actionId: String
            let expectedVersion: Int
            let replacementUnitId: String
            let replacementCallSign: String?
            let reason: String
            let clientTimestamp: String
        }
        return try await post(
            path: "/api/field/responder/assignments/\(pathEncoded(assignmentId))/reassign",
            body: ReassignBody(
                actionId: actionId,
                expectedVersion: expectedVersion,
                replacementUnitId: replacementUnitId,
                replacementCallSign: replacementCallSign,
                reason: reason,
                clientTimestamp: ISO8601DateFormatter().string(from: Date())
            )
        )
    }

    /// `PUT /api/field/responder/units/{unitId}/availability`
    func updateResponderUnitAvailability(
        unitId: String,
        actionId: String,
        availability: UnitAvailabilityState,
        expectedVersion: Int?,
        reason: String?,
        deviceId: String
    ) async throws -> UnitAvailabilityMutationResponseDTO {
        struct AvailabilityBody: Encodable {
            let actionId: String
            let expectedVersion: Int
            let availability: UnitAvailabilityState
            let reason: String?
            let deviceId: String
            let clientTimestamp: String
        }
        return try await put(
            path: "/api/field/responder/units/\(pathEncoded(unitId))/availability",
            body: AvailabilityBody(
                actionId: actionId,
                expectedVersion: expectedVersion ?? 0,
                availability: availability,
                reason: reason,
                deviceId: deviceId,
                clientTimestamp: ISO8601DateFormatter().string(from: Date())
            )
        )
    }

    /// `GET /api/field/responder/incidents` — active incidents a supervisor can offer a unit to.
    func listOfferableIncidents() async throws -> [ResponderIncidentSummaryDTO] {
        let resp: ResponderIncidentListResponseDTO = try await get(path: "/api/field/responder/incidents")
        return resp.items
    }

    func fetchResponderIncident(incidentId: String) async throws -> ResponderIncidentProjectionDTO {
        let resp: ResponderIncidentDetailResponseDTO = try await get(
            path: "/api/field/responder/incidents/\(pathEncoded(incidentId))"
        )
        return resp.incident
    }

    func listResponderIncidentMessages(incidentId: String) async throws -> [ResponderMessageDTO] {
        let resp: ResponderMessagesResponseDTO = try await get(
            path: "/api/field/responder/incidents/\(pathEncoded(incidentId))/messages"
        )
        return resp.items
    }

    /// `POST .../messages` — body is exactly `{ actionId, text, deviceId, clientTimestamp }`.
    func sendResponderIncidentMessage(
        incidentId: String,
        actionId: String,
        text: String,
        deviceId: String
    ) async throws -> ResponderSendMessageResponseDTO {
        struct MsgBody: Encodable {
            let actionId: String
            let text: String
            let deviceId: String
            let clientTimestamp: String
        }
        return try await post(
            path: "/api/field/responder/incidents/\(pathEncoded(incidentId))/messages",
            body: MsgBody(
                actionId: actionId,
                text: text,
                deviceId: deviceId,
                clientTimestamp: ISO8601DateFormatter().string(from: Date())
            )
        )
    }

    func fetchResponderIncidentTranscript(incidentId: String) async throws -> [ResponderTranscriptTurnDTO] {
        let resp: ResponderTranscriptResponseDTO = try await get(
            path: "/api/field/responder/incidents/\(pathEncoded(incidentId))/transcript"
        )
        return resp.items
    }

    /// No server summary route exists: compose `GET /units` + `GET /assignments`.
    func fetchSupervisorSummary(authorityMode: CadAuthorityMode) async throws -> SupervisorSummaryResponseDTO {
        async let unitsResp: UnitsListResponseDTO = get(path: "/api/field/responder/units")
        async let assignmentsResp: AssignmentsListResponseDTO = get(path: "/api/field/responder/assignments")
        let (units, assignments) = try await (unitsResp, assignmentsResp)
        return SupervisorSummaryResponseDTO.build(
            authorityMode: authorityMode,
            units: units.items,
            assignments: assignments.items
        )
    }

    func batchSyncResponderOutbox(_ request: BatchSyncRequestDTO) async throws -> BatchSyncResponseDTO {
        return try await post(path: "/api/field/responder/sync/batch", body: request, timeout: 25)
    }
}
