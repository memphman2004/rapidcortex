import Foundation

struct AslTranscriptSegmentDTO: Decodable, Identifiable {
    let segmentId: String
    let speakerRole: String
    let direction: String
    let sourceContent: String
    let translatedContent: String
    let aiGenerated: Bool
    let confidence: Double?
    let providerId: String
    let timestamp: String

    var id: String { segmentId }
}

struct AslSessionDTO: Decodable {
    let sessionId: String
    let agencyId: String
    let surface: String
    let state: String
    let providerState: String
    let interpreterState: String
    let emergencyClassification: String
    let interpreterManualHandoffUrl: String?
    let accessibilityAlternatives: [String]?
    let segments: [AslTranscriptSegmentDTO]?
}

struct AslSessionResponseDTO: Decodable {
    let session: AslSessionDTO
}

struct AslCreateSessionBody: Encodable {
    struct ConsentBody: Encodable {
        let granted: Bool
        let subjectType: String
        let consentMethod: String
        let disclosedAiGeneratedNotice: Bool
        let disclosedNoModelTraining: Bool
    }

    let agencyId: String?
    let surface: String
    let emergencyClassification: String
    let incidentId: String?
    let consent: ConsentBody
}

struct AslGenerateBody: Encodable {
    let text: String
    let format: String
    let speakerRole: String
}

struct AslEscalateBody: Encodable {
    let reason: String
    let urgency: String
}

extension RCAPIClient {
    func createAslSession(
        agencyId: String?,
        surface: String = "field",
        emergencyClassification: String = "emergency",
        incidentId: String? = nil
    ) async throws -> AslSessionDTO {
        let body = AslCreateSessionBody(
            agencyId: agencyId,
            surface: surface,
            emergencyClassification: emergencyClassification,
            incidentId: incidentId,
            consent: .init(
                granted: true,
                subjectType: "adult",
                consentMethod: "ios_field",
                disclosedAiGeneratedNotice: true,
                disclosedNoModelTraining: true
            )
        )
        let resp: AslSessionResponseDTO = try await post(path: "/api/asl/sessions", body: body, timeout: 30)
        return resp.session
    }

    func generateAslAvatar(sessionId: String, text: String) async throws -> AslSessionDTO {
        let encoded = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        let resp: AslSessionResponseDTO = try await post(
            path: "/api/asl/sessions/\(encoded)/generate",
            body: AslGenerateBody(text: text, format: "avatar_video", speakerRole: "responder"),
            timeout: 30
        )
        return resp.session
    }

    func escalateAslToHuman(sessionId: String, reason: String = "Field responder requested qualified human ASL interpreter") async throws -> AslSessionDTO {
        let encoded = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        let resp: AslSessionResponseDTO = try await post(
            path: "/api/asl/sessions/\(encoded)/escalate",
            body: AslEscalateBody(reason: reason, urgency: "emergency"),
            timeout: 30
        )
        return resp.session
    }

    func fetchAslSession(sessionId: String) async throws -> AslSessionDTO {
        let encoded = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        let resp: AslSessionResponseDTO = try await get(path: "/api/asl/sessions/\(encoded)")
        return resp.session
    }

    func terminateAslSession(sessionId: String) async throws {
        let encoded = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        try await delete(path: "/api/asl/sessions/\(encoded)")
    }
}
