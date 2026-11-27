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

struct AgencyResponderConfigDTO: Codable, Equatable {
    let agencyId: String
    let authorityMode: CadAuthorityMode
    let cadSyncTimeoutSeconds: Int
    let allowUnassignedIncidentBrowse: Bool
    let lockScreenRedacted: Bool
    let inactivityTimeoutSeconds: Int
    let biometricLockRequired: Bool
    let cjiAddendumSigned: Bool
    let maxConcurrentAssignmentsPerUnit: Int
    let updatedAt: String
    let version: Int
}

struct UnitAvailabilityDTO: Codable, Equatable, Identifiable {
    var id: String { unitId }
    let agencyId: String
    let unitId: String
    let callSign: String?
    let availability: UnitAvailabilityState
    let authorityScope: AuthorityScope
    let cadSyncState: CadSyncState
    let activeAssignmentCount: Int
    let personnelUserIds: [String]
    let reason: String?
    let updatedAt: String
    let updatedBy: String
    let version: Int
}

struct ResponderAssignmentDTO: Codable, Equatable, Identifiable, Hashable {
    var id: String { assignmentId }
    let assignmentId: String
    let agencyId: String
    let incidentId: String
    let unitId: String
    let callSign: String?
    let assignedUserIds: [String]
    let confirmedState: ResponderAssignmentState
    let requestedState: ResponderAssignmentState?
    let cadReportedStatus: String?
    let authorityMode: CadAuthorityMode
    let authorityScope: AuthorityScope
    let cadSyncState: CadSyncState
    let priority: String?
    let incidentTypeSummary: String?
    let locationSummary: String?
    let dispatcherNote: String?
    let declineReason: String?
    let cancelReason: String?
    let replacesAssignmentId: String?
    let replacedByAssignmentId: String?
    let offeredAt: String
    let acknowledgedAt: String?
    let enRouteAt: String?
    let onSceneAt: String?
    let clearedAt: String?
    let cadConfirmedAt: String?
    let updatedAt: String
    let version: Int
}

struct FieldBootstrapDTO: Codable, Equatable {
    let userId: String
    let agencyId: String
    let agencyName: String?
    let baseRole: String
    let responderSubtype: String?
    let assignedUnitId: String?
    let authorizedModes: [FieldOperationalMode]
    let defaultMode: FieldOperationalMode?
    let grantedPermissions: [String]
    let agencyConfig: AgencyResponderConfigDTO
    let unitAvailability: UnitAvailabilityDTO?
    let activeAssignments: [ResponderAssignmentDTO]
    let sessionEpoch: Int
    let serverTimestamp: String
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
    let etaMinutes: Int?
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
    let updatedAt: String
}

struct ResponderIncidentProjectionDTO: Codable, Equatable {
    let incidentId: String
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

struct ResponderIncidentDetailResponseDTO: Codable {
    let incident: ResponderIncidentProjectionDTO
    let serverTimestamp: String
}

struct ResponderMessageDTO: Codable, Equatable, Identifiable {
    let messageId: String
    let incidentId: String
    let text: String
    let createdAt: String
    let senderId: String
    let senderRole: String
    let actionId: String?

    var id: String { messageId }
}

struct ResponderMessagesResponseDTO: Codable {
    let messages: [ResponderMessageDTO]
    let serverTimestamp: String
}

struct ResponderSendMessageResponseDTO: Codable {
    let idempotentReplay: Bool
    let message: ResponderMessageDTO
    let serverTimestamp: String
}

struct ResponderTranscriptTurnDTO: Codable, Equatable, Identifiable {
    var id: String { segmentId }
    let segmentId: String
    let speaker: String
    let text: String
    let translatedText: String?
    let timestamp: String
}

struct ResponderTranscriptResponseDTO: Codable {
    let segments: [ResponderTranscriptTurnDTO]
    let serverTimestamp: String
}

struct AssignmentMutationResponseDTO: Codable {
    let idempotentReplay: Bool
    let assignment: ResponderAssignmentDTO
    let replacementAssignment: ResponderAssignmentDTO?
    let serverTimestamp: String
}

struct UnitAvailabilityMutationResponseDTO: Codable {
    let idempotentReplay: Bool
    let unitAvailability: UnitAvailabilityDTO
    let serverTimestamp: String
}

struct AssignmentsListResponseDTO: Codable {
    let assignments: [ResponderAssignmentDTO]
    let serverTimestamp: String
}

struct SupervisorCountsDTO: Codable, Equatable {
    let totalUnits: Int
    let availableUnits: Int
    let activeAssignments: Int
    let offeredUnacknowledged: Int
    let pendingCadReconciliation: Int
}

struct SupervisorSummaryResponseDTO: Codable {
    let authorityMode: CadAuthorityMode
    let counts: SupervisorCountsDTO
    let units: [UnitAvailabilityDTO]
    let activeAssignments: [ResponderAssignmentDTO]
    let serverTimestamp: String
}

// MARK: - Batch Offline Outbox DTOs

struct OutboxActionPayloadDTO: Codable, Equatable, Identifiable {
    var id: String { actionId }
    let actionId: String
    let kind: String // "acknowledge_assignment" | "transition_assignment" | "unit_availability" | "incident_message"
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

struct BatchSyncRequestDTO: Encodable {
    let deviceId: String
    let sessionEpoch: Int?
    let actions: [OutboxActionPayloadDTO]
}

struct BatchSyncItemResultDTO: Decodable {
    let actionId: String
    let status: String // "APPLIED" | "PENDING_CAD_CONFIRMATION" | "DUPLICATE_REPLAY" | "CONFLICT" | "FORBIDDEN" | "INVALID"
    let httpStatus: Int
    let errorCode: String?
    let message: String?
}

struct BatchSyncResponseDTO: Decodable {
    let results: [BatchSyncItemResultDTO]
    let serverTimestamp: String
}
