import Foundation

// MARK: - Operational Modes & Authority Enums

enum FieldOperationalMode: String, Codable, CaseIterable, Identifiable {
    case responder
    case supervisor
    case command
    case installer

    var id: String { rawValue }

    var label: String {
        switch self {
        case .responder: return "Responder"
        case .supervisor: return "Supervisor"
        case .command: return "Command"
        case .installer: return "QR & NFC"
        }
    }

    var iconName: String {
        switch self {
        case .responder: return "shield.checkered"
        case .supervisor: return "person.2.badge.gearshape"
        case .command: return "waveform.path.ecg.rectangle"
        case .installer: return "qrcode.viewfinder"
        }
    }
}

enum CadAuthorityMode: String, Codable {
    case cadAuthoritative = "CAD_AUTHORITATIVE"
    case localAuthoritative = "LOCAL_AUTHORITATIVE"
    case cadReadOnly = "CAD_READ_ONLY"

    var badgeLabel: String {
        switch self {
        case .cadAuthoritative: return "CAD AUTHORITATIVE"
        case .localAuthoritative: return "LOCAL AUTHORITY"
        case .cadReadOnly: return "CAD READ-ONLY"
        }
    }
}

enum CadSyncState: String, Codable {
    case notApplicable = "NOT_APPLICABLE"
    case readOnlyNoWriteback = "READ_ONLY_NO_WRITEBACK"
    case pendingCadConfirmation = "PENDING_CAD_CONFIRMATION"
    case bridgeAccepted = "BRIDGE_ACCEPTED"
    case cadConfirmed = "CAD_CONFIRMED"
    case cadRejected = "CAD_REJECTED"
    case cadTimeout = "CAD_TIMEOUT"
    case reconciliationRequired = "RECONCILIATION_REQUIRED"

    var isPendingExternalConfirmation: Bool {
        self == .pendingCadConfirmation || self == .bridgeAccepted
    }

    var requiresAttention: Bool {
        self == .cadRejected || self == .cadTimeout || self == .reconciliationRequired
    }

    var displayBadge: String? {
        switch self {
        case .notApplicable: return nil
        case .readOnlyNoWriteback: return "LOCAL ONLY (NO CAD WRITE-BACK)"
        case .pendingCadConfirmation: return "PENDING CAD CONFIRMATION"
        case .bridgeAccepted: return "SENT TO CAD BRIDGE — AWAITING CAD"
        case .cadConfirmed: return "CAD CONFIRMED"
        case .cadRejected: return "CAD REJECTED"
        case .cadTimeout: return "CAD TIMEOUT — RECONCILE"
        case .reconciliationRequired: return "RECONCILIATION REQUIRED"
        }
    }
}

enum AuthorityScope: String, Codable {
    case cad = "CAD"
    case rcLocal = "RC_LOCAL"
}

enum UnitAvailabilityState: String, Codable, CaseIterable, Identifiable {
    case available
    case unavailable
    case mealBreak = "meal_break"
    case training
    case outOfService = "out_of_service"
    case offDuty = "off_duty"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .available: return "Available"
        case .unavailable: return "Busy / Unavailable"
        case .mealBreak: return "Meal Break"
        case .training: return "Training"
        case .outOfService: return "Out of Service"
        case .offDuty: return "Off Duty"
        }
    }
}

enum ResponderAssignmentState: String, Codable, CaseIterable {
    case offered
    case acknowledged
    case enRoute = "en_route"
    case onScene = "on_scene"
    case cleared
    case declined
    case cancelled
    case reassigned

    var label: String {
        switch self {
        case .offered: return "DISPATCHED / OFFERED"
        case .acknowledged: return "ACKNOWLEDGED"
        case .enRoute: return "EN ROUTE"
        case .onScene: return "ON SCENE"
        case .cleared: return "CLEARED"
        case .declined: return "DECLINED"
        case .cancelled: return "CANCELLED"
        case .reassigned: return "REASSIGNED"
        }
    }

    var isTerminal: Bool {
        switch self {
        case .cleared, .declined, .cancelled, .reassigned:
            return true
        default:
            return false
        }
    }
}

// MARK: - API DTOs
//
// Contract source of truth: packages/shared/src/responder/schemas.ts and
// apps/api/src/handlers/field/responderRouter.ts. Request bodies are `.strict()` on the
// server, so never add fields that are not in those schemas.

struct ResponderMemberProfileDTO: Codable, Equatable {
    let baseRole: String
    let responderSubtype: String
    let assignedUnitId: String?
    let displayName: String?
    let badgeNumber: String?
    let status: String?
    let sessionEpoch: Int?
    let version: Int?
}

struct UnitAvailabilityDTO: Codable, Equatable, Identifiable {
    var id: String { unitId }
    let agencyId: String
    let unitId: String
    let callSign: String?
    let unitType: String?
    let availability: UnitAvailabilityState
    let requestedAvailability: UnitAvailabilityState?
    let authorityScope: AuthorityScope
    let cadSyncState: CadSyncState
    let activeAssignmentCount: Int
    let personnelUserIds: [String]
    let reason: String?
    let updatedAt: String
    let updatedBy: String?
    let version: Int

    private enum CodingKeys: String, CodingKey {
        case agencyId, unitId, callSign, unitType, availability, requestedAvailability
        case authorityScope, cadSyncState, activeAssignmentCount, personnelUserIds
        case reason, updatedAt, updatedBy, version
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        agencyId = try c.decode(String.self, forKey: .agencyId)
        unitId = try c.decode(String.self, forKey: .unitId)
        callSign = try c.decodeIfPresent(String.self, forKey: .callSign)
        unitType = try c.decodeIfPresent(String.self, forKey: .unitType)
        availability = try c.decode(UnitAvailabilityState.self, forKey: .availability)
        requestedAvailability = try c.decodeIfPresent(UnitAvailabilityState.self, forKey: .requestedAvailability)
        authorityScope = try c.decode(AuthorityScope.self, forKey: .authorityScope)
        cadSyncState = try c.decode(CadSyncState.self, forKey: .cadSyncState)
        activeAssignmentCount = try c.decodeIfPresent(Int.self, forKey: .activeAssignmentCount) ?? 0
        personnelUserIds = try c.decodeIfPresent([String].self, forKey: .personnelUserIds) ?? []
        reason = try c.decodeIfPresent(String.self, forKey: .reason)
        updatedAt = try c.decode(String.self, forKey: .updatedAt)
        updatedBy = try c.decodeIfPresent(String.self, forKey: .updatedBy)
        version = try c.decode(Int.self, forKey: .version)
    }
}

struct ResponderAssignmentDTO: Codable, Equatable, Identifiable, Hashable {
    var id: String { assignmentId }
    let assignmentId: String
    let agencyId: String
    let incidentId: String
    let incidentNumber: String?
    let unitId: String
    let callSign: String?
    let assignedUserIds: [String]
    let confirmedState: ResponderAssignmentState
    let requestedState: ResponderAssignmentState?
    let cadReportedStatus: String?
    let authorityMode: CadAuthorityMode
    let authorityScope: AuthorityScope
    let cadSyncState: CadSyncState
    let cadRejectReason: String?
    let priority: String?
    let incidentType: String?
    let locationSummary: String?
    let dispatcherNote: String?
    let declineReason: String?
    let cancelReason: String?
    let replacesAssignmentId: String?
    let replacedByAssignmentId: String?
    let offeredAt: String
    let deviceReceivedAt: String?
    let ackedAt: String?
    let enRouteAt: String?
    let onSceneAt: String?
    let clearedAt: String?
    let cadConfirmedAt: String?
    let updatedAt: String
    let version: Int

    /// View-facing alias (server field is `incidentType`).
    var incidentTypeSummary: String? { incidentType }
    var acknowledgedAt: String? { ackedAt }

    private enum CodingKeys: String, CodingKey {
        case assignmentId, agencyId, incidentId, incidentNumber, unitId, callSign, assignedUserIds
        case confirmedState, requestedState, cadReportedStatus, authorityMode, authorityScope
        case cadSyncState, cadRejectReason, priority, incidentType, locationSummary, dispatcherNote
        case declineReason, cancelReason, replacesAssignmentId, replacedByAssignmentId
        case offeredAt, deviceReceivedAt, ackedAt, enRouteAt, onSceneAt, clearedAt, cadConfirmedAt
        case updatedAt, version
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        assignmentId = try c.decode(String.self, forKey: .assignmentId)
        agencyId = try c.decode(String.self, forKey: .agencyId)
        incidentId = try c.decode(String.self, forKey: .incidentId)
        incidentNumber = try c.decodeIfPresent(String.self, forKey: .incidentNumber)
        unitId = try c.decode(String.self, forKey: .unitId)
        callSign = try c.decodeIfPresent(String.self, forKey: .callSign)
        assignedUserIds = try c.decodeIfPresent([String].self, forKey: .assignedUserIds) ?? []
        confirmedState = try c.decode(ResponderAssignmentState.self, forKey: .confirmedState)
        requestedState = try c.decodeIfPresent(ResponderAssignmentState.self, forKey: .requestedState)
        cadReportedStatus = try c.decodeIfPresent(String.self, forKey: .cadReportedStatus)
        authorityMode = try c.decode(CadAuthorityMode.self, forKey: .authorityMode)
        authorityScope = try c.decode(AuthorityScope.self, forKey: .authorityScope)
        cadSyncState = try c.decode(CadSyncState.self, forKey: .cadSyncState)
        cadRejectReason = try c.decodeIfPresent(String.self, forKey: .cadRejectReason)
        priority = try c.decodeIfPresent(String.self, forKey: .priority)
        incidentType = try c.decodeIfPresent(String.self, forKey: .incidentType)
        locationSummary = try c.decodeIfPresent(String.self, forKey: .locationSummary)
        dispatcherNote = try c.decodeIfPresent(String.self, forKey: .dispatcherNote)
        declineReason = try c.decodeIfPresent(String.self, forKey: .declineReason)
        cancelReason = try c.decodeIfPresent(String.self, forKey: .cancelReason)
        replacesAssignmentId = try c.decodeIfPresent(String.self, forKey: .replacesAssignmentId)
        replacedByAssignmentId = try c.decodeIfPresent(String.self, forKey: .replacedByAssignmentId)
        offeredAt = try c.decode(String.self, forKey: .offeredAt)
        deviceReceivedAt = try c.decodeIfPresent(String.self, forKey: .deviceReceivedAt)
        ackedAt = try c.decodeIfPresent(String.self, forKey: .ackedAt)
        enRouteAt = try c.decodeIfPresent(String.self, forKey: .enRouteAt)
        onSceneAt = try c.decodeIfPresent(String.self, forKey: .onSceneAt)
        clearedAt = try c.decodeIfPresent(String.self, forKey: .clearedAt)
        cadConfirmedAt = try c.decodeIfPresent(String.self, forKey: .cadConfirmedAt)
        updatedAt = try c.decode(String.self, forKey: .updatedAt)
        version = try c.decode(Int.self, forKey: .version)
    }
}

/// `GET /api/field/bootstrap`
struct FieldBootstrapDTO: Codable, Equatable {
    let authorizedModes: [FieldOperationalMode]
    let defaultMode: FieldOperationalMode?
    let agencyId: String
    let agencyAuthorityMode: CadAuthorityMode
    let inactivityLockSec: Int
    let sessionEpoch: Int
    let permissionsGranted: [String]
    let memberProfile: ResponderMemberProfileDTO?
    let unitAvailability: UnitAvailabilityDTO?
    let activeAssignments: [ResponderAssignmentDTO]
    let serverTime: String
}

// MARK: - Minimized Responder Incident Projection DTOs

struct ResponderLocationDTO: Codable, Equatable {
    let addressLine: String?
    let crossStreets: String?
    let building: String?
    let floor: String?
    let latitude: Double?
    let longitude: Double?
}

struct ResponderApprovedNoteDTO: Codable, Equatable, Identifiable {
    var id: String { noteId }
    let noteId: String
    let text: String
    let createdAt: String
    let authorLabel: String?
}

struct ResponderAssignedUnitSummaryDTO: Codable, Equatable, Identifiable {
    var id: String { assignmentId }
    let assignmentId: String
    let unitId: String
    let callSign: String?
    let confirmedState: ResponderAssignmentState
    let requestedState: ResponderAssignmentState?
    let cadReportedStatus: String?
    let authorityScope: AuthorityScope
    let cadSyncState: CadSyncState
    let isCurrentUserUnit: Bool
    let updatedAt: String
}

struct ResponderPreArrivalStatusDTO: Codable, Equatable {
    let active: Bool
    let sessionStatus: String?
    let smsDelivered: Bool
    let callerTrackingResponder: Bool
    let instructionsSentCount: Int
    let callerReplyCount: Int
    let etaMinutes: Double?
    let updatedAt: String?
}

struct ResponderCallerIdentityDTO: Codable, Equatable {
    let name: String?
}

struct ResponderCallerContactDTO: Codable, Equatable {
    let callbackPhone: String?
}

struct ResponderCallerLiveLocationDTO: Codable, Equatable {
    let latitude: Double
    let longitude: Double
    let accuracyMeters: Double?
    let updatedAt: String?
}

struct ResponderIncidentProjectionDTO: Codable, Equatable {
    let incidentId: String
    /// Short field reference (`MI-7K3-Q9X`); falls back to a locally derived code for older servers.
    let mobileCode: String?
    let incidentNumber: String?
    let incidentType: String
    let priority: String
    let status: String
    let location: ResponderLocationDTO
    let dispatcherNotes: [ResponderApprovedNoteDTO]
    let safetyAlerts: [String]
    let assignedUnits: [ResponderAssignedUnitSummaryDTO]
    let preArrival: ResponderPreArrivalStatusDTO
    let authorityMode: CadAuthorityMode
    let updatedAt: String
    let callerIdentity: ResponderCallerIdentityDTO?
    let callerContact: ResponderCallerContactDTO?
    let callerLiveLocation: ResponderCallerLiveLocationDTO?
}

/// One row of the supervisor offer picker (`GET /api/field/responder/incidents`).
struct ResponderIncidentSummaryDTO: Codable, Equatable, Identifiable {
    let incidentId: String
    let mobileCode: String
    let incidentNumber: String?
    let incidentType: String
    let priority: String
    let status: String
    let addressLine: String?
    let assignedUnitCount: Int
    let createdAt: String
    let updatedAt: String

    var id: String { incidentId }
}

struct ResponderIncidentListResponseDTO: Codable {
    let items: [ResponderIncidentSummaryDTO]
    let serverTime: String
}

/// Mobile incident codes (`MI-7K3-Q9X`). Mirrors `packages/shared/src/responder/mobile-incident-code.ts`
/// exactly (pinned by `scripts/verify-field-contract.sh`). A lookup alias only — never a secret
/// and never an access grant.
enum MobileIncidentCode {
    private static let alphabet = Array("0123456789ABCDEFGHJKMNPQRSTVWXYZ")
    private static let prefix = "MI"
    private static let codeLength = 6

    private static func hash32(_ input: String) -> UInt32 {
        var h: UInt32 = 0x811c9dc5
        for unit in input.utf16 {
            h ^= UInt32(unit)
            h = h &* 0x01000193
        }
        h ^= h >> 16
        h = h &* 0x85ebca6b
        h ^= h >> 13
        h = h &* 0xc2b2ae35
        h ^= h >> 16
        return h
    }

    private static func group(_ chars: String) -> String {
        "\(prefix)-\(chars.prefix(3))-\(chars.dropFirst(3))"
    }

    static func derive(from incidentId: String) -> String {
        var bits = hash32(incidentId) & 0x3fffffff
        var chars = ""
        for _ in 0..<codeLength {
            chars = String(alphabet[Int(bits & 31)]) + chars
            bits >>= 5
        }
        return group(chars)
    }

    /// Canonicalizes typed input to `MI-XXX-XXX`, or `nil` when it is not a mobile code.
    static func parse(_ input: String) -> String? {
        let compact = input.uppercased().filter { !$0.isWhitespace && !"-_.".contains($0) }
        guard compact.hasPrefix(prefix) else { return nil }
        let body = String(compact.dropFirst(prefix.count))
            .replacingOccurrences(of: "O", with: "0")
            .replacingOccurrences(of: "I", with: "1")
            .replacingOccurrences(of: "L", with: "1")
        guard body.count == codeLength, body.allSatisfy({ alphabet.contains($0) }) else { return nil }
        return group(body)
    }
}

extension ResponderAssignmentDTO {
    /// Short field reference for this assignment's incident.
    var mobileIncidentCode: String { MobileIncidentCode.derive(from: incidentId) }
}

extension ResponderIncidentProjectionDTO {
    var displayMobileCode: String { mobileCode ?? MobileIncidentCode.derive(from: incidentId) }
}

/// `GET /api/field/responder/incidents/{incidentId}`
struct ResponderIncidentDetailResponseDTO: Codable {
    let incident: ResponderIncidentProjectionDTO
    let assignments: [ResponderAssignmentDTO]?
    let permissionsGranted: [String]?
}

struct ResponderMessageDTO: Codable, Equatable, Identifiable {
    let messageId: String
    let incidentId: String
    let actorId: String
    let senderRole: String?
    let text: String
    let createdAt: String

    var id: String { messageId }
    var senderId: String { actorId }
}

/// `GET /api/field/responder/incidents/{incidentId}/messages`
struct ResponderMessagesResponseDTO: Codable {
    let items: [ResponderMessageDTO]
}

/// `POST /api/field/responder/incidents/{incidentId}/messages`
struct ResponderSendMessageResponseDTO: Codable {
    let idempotentReplay: Bool?
    let messageId: String
    let serverTimestamp: String
    let deliveryState: String?
}

struct ResponderTranscriptTurnDTO: Codable, Equatable, Identifiable {
    let sequence: Int
    let speaker: String
    let text: String
    let timestamp: String?

    var id: Int { sequence }
    /// Server does not translate responder transcripts; kept for view compatibility.
    var translatedText: String? { nil }
}

/// `GET /api/field/responder/incidents/{incidentId}/transcript`
struct ResponderTranscriptResponseDTO: Codable {
    let items: [ResponderTranscriptTurnDTO]
}

/// ack / transition / offer return `{assignment,...}`; reassign returns
/// `{originalAssignment, replacementAssignment,...}`.
struct AssignmentMutationResponseDTO: Decodable {
    let idempotentReplay: Bool
    let assignment: ResponderAssignmentDTO
    let replacementAssignment: ResponderAssignmentDTO?
    let serverTimestamp: String

    private enum CodingKeys: String, CodingKey {
        case idempotentReplay, assignment, originalAssignment, replacementAssignment, serverTimestamp
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        idempotentReplay = try c.decodeIfPresent(Bool.self, forKey: .idempotentReplay) ?? false
        if let single = try c.decodeIfPresent(ResponderAssignmentDTO.self, forKey: .assignment) {
            assignment = single
        } else {
            assignment = try c.decode(ResponderAssignmentDTO.self, forKey: .originalAssignment)
        }
        replacementAssignment = try c.decodeIfPresent(ResponderAssignmentDTO.self, forKey: .replacementAssignment)
        serverTimestamp = try c.decode(String.self, forKey: .serverTimestamp)
    }
}

struct UnitAvailabilityMutationResponseDTO: Codable {
    let idempotentReplay: Bool?
    let unitAvailability: UnitAvailabilityDTO
    let serverTimestamp: String
}

/// `GET /api/field/responder/assignments`
struct AssignmentsListResponseDTO: Decodable {
    let items: [ResponderAssignmentDTO]
    let unitAvailability: UnitAvailabilityDTO?
    let serverTime: String?
}

/// `GET /api/field/responder/units`
struct UnitsListResponseDTO: Decodable {
    let items: [UnitAvailabilityDTO]
    let serverTime: String?
}

struct SupervisorCountsDTO: Codable, Equatable {
    let totalUnits: Int
    let availableUnits: Int
    let activeAssignments: Int
    let offeredUnacknowledged: Int
    let pendingCadReconciliation: Int
}

/// Built client-side from `GET /units` + `GET /assignments` (there is no server summary route).
struct SupervisorSummaryResponseDTO {
    let authorityMode: CadAuthorityMode
    let counts: SupervisorCountsDTO
    let units: [UnitAvailabilityDTO]
    let activeAssignments: [ResponderAssignmentDTO]

    static func build(
        authorityMode: CadAuthorityMode,
        units: [UnitAvailabilityDTO],
        assignments: [ResponderAssignmentDTO]
    ) -> SupervisorSummaryResponseDTO {
        let active = assignments.filter { !$0.confirmedState.isTerminal }
        let counts = SupervisorCountsDTO(
            totalUnits: units.count,
            availableUnits: units.filter { $0.availability == .available }.count,
            activeAssignments: active.count,
            offeredUnacknowledged: active.filter { $0.confirmedState == .offered }.count,
            pendingCadReconciliation: active.filter { $0.cadSyncState.requiresAttention || $0.cadSyncState.isPendingExternalConfirmation }.count
        )
        return SupervisorSummaryResponseDTO(
            authorityMode: authorityMode,
            counts: counts,
            units: units,
            activeAssignments: active
        )
    }
}

// MARK: - Batch Offline Outbox DTOs

/// Local queue record. Mapped to the server's `BatchSyncOperation` shape at flush time.
struct OutboxActionPayloadDTO: Codable, Equatable, Identifiable {
    var id: String { actionId }
    let actionId: String
    /// "acknowledge_assignment" | "transition_assignment" | "unit_availability" | "incident_message"
    let kind: String
    let clientTimestamp: String
    var assignmentId: String?
    var unitId: String?
    var incidentId: String?
    var expectedVersion: Int?
    var targetState: ResponderAssignmentState?
    var declineReason: String?
    var note: String?
    var availability: UnitAvailabilityState?
    var text: String?
}

/// Wire request: `{ deviceId, operations: [{ seq, kind, assignmentId|unitId|incidentId, body }] }`.
struct BatchSyncRequestDTO: Encodable {
    let deviceId: String
    let actions: [OutboxActionPayloadDTO]

    private struct DynamicKey: CodingKey {
        var stringValue: String
        var intValue: Int? { nil }
        init(_ s: String) { stringValue = s }
        init?(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { nil }
    }

    private enum RootKeys: String, CodingKey { case deviceId, operations }

    func encode(to encoder: Encoder) throws {
        var root = encoder.container(keyedBy: RootKeys.self)
        try root.encode(deviceId, forKey: .deviceId)
        var ops = root.nestedUnkeyedContainer(forKey: .operations)
        for (seq, a) in actions.enumerated() {
            var op = ops.nestedContainer(keyedBy: DynamicKey.self)
            try op.encode(seq, forKey: DynamicKey("seq"))
            var body = op.nestedContainer(keyedBy: DynamicKey.self, forKey: DynamicKey("body"))
            try body.encode(a.actionId, forKey: DynamicKey("actionId"))
            try body.encode(a.clientTimestamp, forKey: DynamicKey("clientTimestamp"))
            try body.encode(deviceId, forKey: DynamicKey("deviceId"))
            switch a.kind {
            case "acknowledge_assignment":
                try op.encode("acknowledge_assignment", forKey: DynamicKey("kind"))
                try op.encode(a.assignmentId ?? "", forKey: DynamicKey("assignmentId"))
                try body.encode(a.expectedVersion ?? 0, forKey: DynamicKey("expectedVersion"))
            case "transition_assignment":
                try op.encode("transition_assignment", forKey: DynamicKey("kind"))
                try op.encode(a.assignmentId ?? "", forKey: DynamicKey("assignmentId"))
                try body.encode(a.expectedVersion ?? 0, forKey: DynamicKey("expectedVersion"))
                try body.encode(a.targetState?.rawValue ?? "", forKey: DynamicKey("targetState"))
                try body.encodeIfPresent(a.declineReason, forKey: DynamicKey("declineReason"))
                try body.encodeIfPresent(a.note, forKey: DynamicKey("note"))
            case "unit_availability":
                try op.encode("update_unit_availability", forKey: DynamicKey("kind"))
                try op.encode(a.unitId ?? "", forKey: DynamicKey("unitId"))
                try body.encode(a.expectedVersion ?? 0, forKey: DynamicKey("expectedVersion"))
                try body.encode(a.availability?.rawValue ?? "", forKey: DynamicKey("availability"))
                try body.encodeIfPresent(a.note, forKey: DynamicKey("reason"))
            default: // incident_message
                try op.encode("send_incident_message", forKey: DynamicKey("kind"))
                try op.encode(a.incidentId ?? "", forKey: DynamicKey("incidentId"))
                try body.encode(a.text ?? "", forKey: DynamicKey("text"))
            }
        }
    }
}

struct BatchSyncItemResultDTO: Decodable {
    let seq: Int?
    let actionId: String
    /// "APPLIED" | "PENDING_CAD" | "DUPLICATE_REPLAY" | "CONFLICT" | "EXPIRED" | "FORBIDDEN" | "VALIDATION_ERROR"
    let outcome: String
    let statusCode: Int
    let errorCode: String?
    let message: String?
}

struct BatchSyncResponseDTO: Decodable {
    let deviceId: String?
    let results: [BatchSyncItemResultDTO]
    let serverTime: String?
}
