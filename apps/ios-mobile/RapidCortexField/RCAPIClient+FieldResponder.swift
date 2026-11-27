import Foundation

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

    func fetchFieldBootstrap() async throws -> FieldBootstrapDTO {
        let suffix = responderQuerySuffix()
        return try await get(path: "/api/field/bootstrap\(suffix)")
    }

    func registerResponderDevice(
        deviceId: String,
        platform: String,
        pushToken: String,
        appVersion: String?,
        osVersion: String?,
        deviceName: String?
    ) async throws {
        struct RegisterBody: Encodable {
            let deviceId: String
            let platform: String
            let pushToken: String
            let appVersion: String?
            let osVersion: String?
            let deviceName: String?
        }
        struct EmptyDeviceResp: Decodable {
            let serverTimestamp: String?
        }
        let _: EmptyDeviceResp = try await post(
            path: "/api/field/devices/register",
            body: RegisterBody(
                deviceId: deviceId,
                platform: platform,
                pushToken: pushToken,
                appVersion: appVersion,
                osVersion: osVersion,
                deviceName: deviceName
            )
        )
    }

    func sendNotificationDeliveryReceipt(
        assignmentId: String,
        deviceId: String,
        attemptNo: Int
    ) async throws {
        struct ReceiptBody: Encodable {
            let assignmentId: String
            let deviceId: String
            let attemptNo: Int
            let deliveredAt: String
        }
        struct ReceiptResp: Decodable {
            let ok: Bool?
        }
        let iso = ISO8601DateFormatter().string(from: Date())
        let _: ReceiptResp = try await post(
            path: "/api/field/responder/notifications/receipt",
            body: ReceiptBody(
                assignmentId: assignmentId,
                deviceId: deviceId,
                attemptNo: attemptNo,
                deliveredAt: iso
            )
        )
    }

    func listResponderAssignments(includeCompleted: Bool = false) async throws -> [ResponderAssignmentDTO] {
        let base = "/api/field/responder/assignments"
        let query = includeCompleted ? "?includeCompleted=true" : ""
        let resp: AssignmentsListResponseDTO = try await get(path: "\(base)\(query)")
        return resp.assignments
    }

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
            let incidentId: String
            let unitId: String
            let callSign: String?
            let assignedUserIds: [String]
            let dispatcherNote: String?
        }
        return try await post(
            path: "/api/field/responder/assignments",
            body: OfferBody(
                actionId: actionId,
                incidentId: incidentId,
                unitId: unitId,
                callSign: callSign,
                assignedUserIds: assignedUserIds,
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
        let encoded = assignmentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? assignmentId
        return try await post(
            path: "/api/field/responder/assignments/\(encoded)/acknowledge",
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
        let encoded = assignmentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? assignmentId
        return try await post(
            path: "/api/field/responder/assignments/\(encoded)/transition",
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
        }
        let encoded = assignmentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? assignmentId
        return try await post(
            path: "/api/field/responder/assignments/\(encoded)/reassign",
            body: ReassignBody(
                actionId: actionId,
                expectedVersion: expectedVersion,
                replacementUnitId: replacementUnitId,
                replacementCallSign: replacementCallSign,
                reason: reason
            )
        )
    }

    func updateResponderUnitAvailability(
        unitId: String,
        actionId: String,
        availability: UnitAvailabilityState,
        expectedVersion: Int?,
        reason: String?
    ) async throws -> UnitAvailabilityMutationResponseDTO {
        struct AvailabilityBody: Encodable {
            let actionId: String
            let availability: UnitAvailabilityState
            let expectedVersion: Int?
            let reason: String?
        }
        let encoded = unitId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? unitId
        return try await put(
            path: "/api/field/responder/units/\(encoded)/availability",
            body: AvailabilityBody(
                actionId: actionId,
                availability: availability,
                expectedVersion: expectedVersion,
                reason: reason
            )
        )
    }

    func fetchResponderIncident(incidentId: String) async throws -> ResponderIncidentProjectionDTO {
        let encoded = incidentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? incidentId
        let resp: ResponderIncidentDetailResponseDTO = try await get(
            path: "/api/field/responder/incidents/\(encoded)"
        )
        return resp.incident
    }

    func listResponderIncidentMessages(incidentId: String) async throws -> [ResponderMessageDTO] {
        let encoded = incidentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? incidentId
        let resp: ResponderMessagesResponseDTO = try await get(
            path: "/api/field/responder/incidents/\(encoded)/messages"
        )
        return resp.messages
    }

    func sendResponderIncidentMessage(
        incidentId: String,
        actionId: String,
        text: String,
        assignmentId: String?
    ) async throws -> ResponderMessageDTO {
        struct MsgBody: Encodable {
            let actionId: String
            let text: String
            let assignmentId: String?
        }
        let encoded = incidentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? incidentId
        let resp: ResponderSendMessageResponseDTO = try await post(
            path: "/api/field/responder/incidents/\(encoded)/messages",
            body: MsgBody(actionId: actionId, text: text, assignmentId: assignmentId)
        )
        return resp.message
    }

    func fetchResponderIncidentTranscript(incidentId: String) async throws -> [ResponderTranscriptTurnDTO] {
        let encoded = incidentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? incidentId
        let resp: ResponderTranscriptResponseDTO = try await get(
            path: "/api/field/responder/incidents/\(encoded)/transcript"
        )
        return resp.segments
    }

    func fetchSupervisorSummary() async throws -> SupervisorSummaryResponseDTO {
        return try await get(path: "/api/field/responder/supervisor/summary")
    }

    func batchSyncResponderOutbox(_ request: BatchSyncRequestDTO) async throws -> BatchSyncResponseDTO {
        return try await post(path: "/api/field/responder/sync/batch", body: request, timeout: 25)
    }
}
