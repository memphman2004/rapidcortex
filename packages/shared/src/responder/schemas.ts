import { z } from "zod";

/** Legacy 4-role enum retained for backward compatibility with older callers. */
export const RESPONDER_ROLES = ["officer", "firefighter", "ems", "unit_commander"] as const;
export type ResponderRole = (typeof RESPONDER_ROLES)[number];
export const responderRoleSchema = z.enum(RESPONDER_ROLES);

/** Priority 0 approved responder subtypes (`custom:responder_role` + server `MEMBER#` record). */
export const RESPONDER_SUBTYPES = [
  "law_enforcement",
  "fire",
  "ems",
  "campus_police",
  "campus_security",
  "venue_security",
  "transit_police",
  "transit_security",
  "emergency_management",
  "field_supervisor",
  "public_works",
  "other",
] as const;
export type ResponderSubtype = (typeof RESPONDER_SUBTYPES)[number];
export const responderSubtypeSchema = z.enum(RESPONDER_SUBTYPES);

const LEGACY_SUBTYPE_MAP: Record<string, ResponderSubtype> = {
  officer: "law_enforcement",
  police: "law_enforcement",
  patrol: "law_enforcement",
  firefighter: "fire",
  medic: "ems",
  paramedic: "ems",
  unit_commander: "field_supervisor",
};

/** Parse Cognito `custom:responder_role` or server subtype string into a canonical `ResponderSubtype`. */
export function parseResponderSubtype(value: string | undefined | null): ResponderSubtype | null {
  const raw = String(value ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!raw) return null;
  if (raw in LEGACY_SUBTYPE_MAP) return LEGACY_SUBTYPE_MAP[raw] ?? null;
  const parsed = responderSubtypeSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Parse Cognito `custom:responder_role` (or JWT claim) into legacy 4-role enum when applicable. */
export function parseResponderRole(value: string | undefined | null): ResponderRole | null {
  const raw = String(value ?? "").trim().toLowerCase().replace(/-/g, "_");
  const parsed = responderRoleSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function isResponderRole(value: string | undefined | null): boolean {
  return parseResponderRole(value) != null || parseResponderSubtype(value) != null;
}

/** Canonical JWT custom:role for iQ Responder / Field users. */
export const FIELD_RESPONDER_ROLE = "field_responder" as const;

/** Agency-configurable CAD authority modes for responder operations. */
export const CAD_AUTHORITY_MODES = [
  "CAD_AUTHORITATIVE",
  "LOCAL_AUTHORITATIVE",
  "CAD_READ_ONLY",
] as const;
export type CadAuthorityMode = (typeof CAD_AUTHORITY_MODES)[number];
export const cadAuthorityModeSchema = z.enum(CAD_AUTHORITY_MODES);

export const CAD_SYNC_STATES = [
  "NOT_APPLICABLE",
  "READ_ONLY_NO_WRITEBACK",
  "PENDING_CAD_CONFIRMATION",
  "BRIDGE_ACCEPTED",
  "CAD_CONFIRMED",
  "CAD_REJECTED",
  "CAD_TIMEOUT",
  "RECONCILIATION_REQUIRED",
] as const;
export type CadSyncState = (typeof CAD_SYNC_STATES)[number];
export const cadSyncStateSchema = z.enum(CAD_SYNC_STATES);

export const AUTHORITY_SCOPES = ["CAD", "RC_LOCAL"] as const;
export type AuthorityScope = (typeof AUTHORITY_SCOPES)[number];
export const authorityScopeSchema = z.enum(AUTHORITY_SCOPES);

/** Unit availability is strictly independent from incident assignment status. */
export const UNIT_AVAILABILITY_STATES = [
  "available",
  "unavailable",
  "out_of_service",
  "off_duty",
  "meal_break",
  "training",
] as const;
export type UnitAvailabilityState = (typeof UNIT_AVAILABILITY_STATES)[number];
export const unitAvailabilityStateSchema = z.enum(UNIT_AVAILABILITY_STATES);

/** Per-incident responder assignment lifecycle states. */
export const RESPONDER_ASSIGNMENT_STATES = [
  "offered",
  "acknowledged",
  "en_route",
  "on_scene",
  "cleared",
  "declined",
  "cancelled",
  "reassigned",
] as const;
export type ResponderAssignmentState = (typeof RESPONDER_ASSIGNMENT_STATES)[number];
export const responderAssignmentStateSchema = z.enum(RESPONDER_ASSIGNMENT_STATES);

export const ACTIVE_ASSIGNMENT_STATES: readonly ResponderAssignmentState[] = [
  "offered",
  "acknowledged",
  "en_route",
  "on_scene",
] as const;

export const TERMINAL_ASSIGNMENT_STATES: readonly ResponderAssignmentState[] = [
  "cleared",
  "declined",
  "cancelled",
  "reassigned",
] as const;

export const FIELD_OPERATIONAL_MODES = [
  "command",
  "responder",
  "installer",
  "supervisor",
] as const;
export type FieldOperationalMode = (typeof FIELD_OPERATIONAL_MODES)[number];
export const fieldOperationalModeSchema = z.enum(FIELD_OPERATIONAL_MODES);

export const actionIdSchema = z.string().trim().min(8).max(128);
export const expectedVersionSchema = z.number().int().nonnegative();

export const gpsSnapshotSchema = z
  .object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracyMeters: z.number().nonnegative().optional(),
    heading: z.number().min(0).max(360).optional(),
    speedMps: z.number().nonnegative().optional(),
    capturedAt: z.string().datetime({ offset: true }).or(z.string().min(1)),
  })
  .strict();
export type GpsSnapshot = z.infer<typeof gpsSnapshotSchema>;

export const agencyResponderConfigSchema = z.object({
  agencyId: z.string().min(1),
  authorityMode: cadAuthorityModeSchema,
  cadSlot: z.string().min(1).optional(),
  maxConcurrentAssignmentsPerUnit: z.number().int().min(1).max(20).default(1),
  cadConfirmTimeoutSec: z.number().int().min(10).max(300).default(45),
  inactivityLockSec: z.number().int().min(60).max(7200).default(900),
  autoAvailableOnLastClear: z.boolean().default(false),
  cjiAddendumSigned: z.boolean().default(false),
  updatedAt: z.string().min(1),
  updatedBy: z.string().min(1),
  version: z.number().int().positive(),
});
export type AgencyResponderConfig = z.infer<typeof agencyResponderConfigSchema>;

export const responderMembershipStatusSchema = z.enum(["active", "suspended", "revoked"]);
export type ResponderMembershipStatus = z.infer<typeof responderMembershipStatusSchema>;

export const responderMembershipSchema = z.object({
  agencyId: z.string().min(1),
  userId: z.string().min(1),
  email: z.string().email().optional(),
  displayName: z.string().max(160).optional(),
  baseRole: z.string().min(1),
  responderSubtype: responderSubtypeSchema,
  assignedUnitId: z.string().min(1).max(64).optional(),
  badgeNumber: z.string().max(64).optional(),
  explicitGrants: z.array(z.string().min(1)).default([]),
  explicitDenies: z.array(z.string().min(1)).default([]),
  status: responderMembershipStatusSchema.default("active"),
  sessionEpoch: z.number().int().positive().default(1),
  updatedAt: z.string().min(1),
  updatedBy: z.string().min(1),
  version: z.number().int().positive(),
});
export type ResponderMembership = z.infer<typeof responderMembershipSchema>;

export const unitAvailabilitySchema = z.object({
  agencyId: z.string().min(1),
  unitId: z.string().min(1).max(64),
  callSign: z.string().min(1).max(64),
  unitType: z.string().max(64).default("patrol"),
  discipline: responderSubtypeSchema.default("law_enforcement"),
  availability: unitAvailabilityStateSchema,
  requestedAvailability: unitAvailabilityStateSchema.optional(),
  cadReportedAvailability: z.string().optional(),
  authorityScope: authorityScopeSchema,
  cadSyncState: cadSyncStateSchema,
  personnelUserIds: z.array(z.string().min(1)).max(20).default([]),
  primaryLeadUserId: z.string().min(1).optional(),
  activeAssignmentCount: z.number().int().nonnegative().default(0),
  reason: z.string().max(280).optional(),
  updatedAt: z.string().min(1),
  updatedBy: z.string().min(1),
  version: z.number().int().positive(),
});
export type UnitAvailability = z.infer<typeof unitAvailabilitySchema>;

export const assignmentHistoryEntrySchema = z.object({
  fromState: responderAssignmentStateSchema.nullable(),
  requestedState: responderAssignmentStateSchema,
  confirmedState: responderAssignmentStateSchema.nullable(),
  cadSyncState: cadSyncStateSchema,
  actorId: z.string().min(1),
  deviceId: z.string().optional(),
  actionId: z.string().min(1),
  clientTimestamp: z.string().optional(),
  serverTimestamp: z.string().min(1),
  note: z.string().max(500).optional(),
});
export type AssignmentHistoryEntry = z.infer<typeof assignmentHistoryEntrySchema>;

export const responderAssignmentSchema = z.object({
  agencyId: z.string().min(1),
  assignmentId: z.string().min(1),
  incidentId: z.string().min(1),
  incidentNumber: z.string().optional(),
  unitId: z.string().min(1),
  callSign: z.string().optional(),
  assignedUserIds: z.array(z.string().min(1)).default([]),
  confirmedState: responderAssignmentStateSchema,
  requestedState: responderAssignmentStateSchema.optional(),
  cadReportedStatus: z.string().optional(),
  authorityMode: cadAuthorityModeSchema,
  authorityScope: authorityScopeSchema,
  cadSyncState: cadSyncStateSchema,
  cadRejectReason: z.string().max(500).optional(),
  declineReason: z.string().max(500).optional(),
  cancelReason: z.string().max(500).optional(),
  dispatcherNote: z.string().max(2000).optional(),
  priority: z.string().max(32).optional(),
  incidentType: z.string().max(120).optional(),
  locationSummary: z.string().max(320).optional(),
  replacesAssignmentId: z.string().optional(),
  replacedByAssignmentId: z.string().optional(),
  offeredAt: z.string().min(1),
  notificationSubmittedAt: z.string().optional(),
  notificationProviderAcceptedAt: z.string().optional(),
  deviceReceivedAt: z.string().optional(),
  ackedAt: z.string().optional(),
  enRouteAt: z.string().optional(),
  onSceneAt: z.string().optional(),
  clearedAt: z.string().optional(),
  cancelledAt: z.string().optional(),
  declinedAt: z.string().optional(),
  reassignedAt: z.string().optional(),
  cadConfirmedAt: z.string().optional(),
  updatedAt: z.string().min(1),
  version: z.number().int().positive(),
  history: z.array(assignmentHistoryEntrySchema).max(50).default([]),
});
export type ResponderAssignment = z.infer<typeof responderAssignmentSchema>;

export const assignmentDeliveryAttemptSchema = z.object({
  agencyId: z.string().min(1),
  assignmentId: z.string().min(1),
  incidentId: z.string().min(1),
  deviceId: z.string().min(1),
  userId: z.string().min(1),
  attemptNo: z.number().int().positive(),
  channel: z.enum(["apns", "fcm", "expo", "ws"]),
  offeredAt: z.string().min(1),
  pushSubmittedAt: z.string().optional(),
  providerAcceptedAt: z.string().optional(),
  providerMessageId: z.string().optional(),
  providerError: z.string().optional(),
  deviceReceivedAt: z.string().optional(),
  clientReceivedAt: z.string().optional(),
  responderAckedAt: z.string().optional(),
});
export type AssignmentDeliveryAttempt = z.infer<typeof assignmentDeliveryAttemptSchema>;

export const responderDevicePlatformSchema = z.enum(["ios", "android"]);
export type ResponderDevicePlatform = z.infer<typeof responderDevicePlatformSchema>;

export const responderDeviceSchema = z.object({
  agencyId: z.string().min(1),
  userId: z.string().min(1),
  deviceId: z.string().min(1).max(128),
  platform: responderDevicePlatformSchema,
  appBundleId: z.string().min(1).max(128),
  appVersion: z.string().max(64).optional(),
  osVersion: z.string().max(64).optional(),
  pushChannel: z.enum(["apns", "fcm", "expo"]).optional(),
  snsEndpointArn: z.string().optional(),
  pushTokenHash: z.string().optional(),
  biometricEnrolled: z.boolean().default(false),
  mdmManaged: z.boolean().default(false),
  status: z.enum(["active", "revoked"]).default("active"),
  revokedAt: z.string().optional(),
  revokedBy: z.string().optional(),
  lastSeenAt: z.string().min(1),
  version: z.number().int().positive(),
});
export type ResponderDevice = z.infer<typeof responderDeviceSchema>;

export const responderPreArrivalStatusSchema = z.object({
  active: z.boolean(),
  sessionStatus: z.string().optional(),
  smsDelivered: z.boolean(),
  callerTrackingResponder: z.boolean(),
  instructionsSentCount: z.number().int().nonnegative().default(0),
  callerReplyCount: z.number().int().nonnegative().default(0),
  etaMinutes: z.number().nonnegative().optional(),
  updatedAt: z.string().optional(),
});
export type ResponderPreArrivalStatus = z.infer<typeof responderPreArrivalStatusSchema>;

export const responderAssignedUnitSummarySchema = z.object({
  assignmentId: z.string().min(1),
  unitId: z.string().min(1),
  callSign: z.string().optional(),
  confirmedState: responderAssignmentStateSchema,
  requestedState: responderAssignmentStateSchema.optional(),
  cadReportedStatus: z.string().optional(),
  authorityScope: authorityScopeSchema,
  cadSyncState: cadSyncStateSchema,
  isCurrentUserUnit: z.boolean().default(false),
  updatedAt: z.string().min(1),
});
export type ResponderAssignedUnitSummary = z.infer<typeof responderAssignedUnitSummarySchema>;

/** Dedicated responder incident projection (server-side data minimization). */
export const responderIncidentProjectionSchema = z.object({
  incidentId: z.string().min(1),
  /** Short field reference (`MI-7K3-Q9X`), distinct from the incident ID and CAD number. */
  mobileCode: z.string().min(1),
  incidentNumber: z.string().optional(),
  incidentType: z.string().min(1),
  priority: z.string().min(1),
  status: z.string().min(1),
  location: z.object({
    addressLine: z.string().nullable(),
    crossStreets: z.string().optional(),
    building: z.string().optional(),
    floor: z.string().optional(),
    latitude: z.number().optional(),
    longitude: z.number().optional(),
  }),
  dispatcherNotes: z.array(
    z.object({
      noteId: z.string(),
      text: z.string(),
      createdAt: z.string(),
      authorLabel: z.string().optional(),
    }),
  ),
  safetyAlerts: z.array(z.string()),
  assignedUnits: z.array(responderAssignedUnitSummarySchema),
  preArrival: responderPreArrivalStatusSchema,
  /** Present ONLY when `responder.caller.identity.view` is granted. */
  callerIdentity: z.object({ name: z.string().nullable() }).optional(),
  /** Present ONLY when `responder.caller.contact.view` is granted. */
  callerContact: z.object({ callbackPhone: z.string().nullable() }).optional(),
  /** Present ONLY when `responder.caller.location.live.view` is granted. */
  callerLiveLocation: z
    .object({
      latitude: z.number(),
      longitude: z.number(),
      accuracyMeters: z.number().optional(),
      updatedAt: z.string().optional(),
    })
    .optional(),
  authorityMode: cadAuthorityModeSchema,
  updatedAt: z.string().min(1),
});
export type ResponderIncidentProjection = z.infer<typeof responderIncidentProjectionSchema>;

/**
 * One row of the supervisor "offer assignment" incident picker
 * (`GET /api/field/responder/incidents`). Deliberately minimal: no caller identity,
 * phone, live location or notes — only what is needed to choose the right incident.
 */
export const responderIncidentSummarySchema = z.object({
  incidentId: z.string().min(1),
  mobileCode: z.string().min(1),
  incidentNumber: z.string().optional(),
  incidentType: z.string().min(1),
  priority: z.string().min(1),
  status: z.string().min(1),
  addressLine: z.string().nullable(),
  assignedUnitCount: z.number().int().nonnegative(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type ResponderIncidentSummary = z.infer<typeof responderIncidentSummarySchema>;

export const responderIncidentListResponseSchema = z.object({
  items: z.array(responderIncidentSummarySchema),
  serverTime: z.string().min(1),
});
export type ResponderIncidentListResponse = z.infer<typeof responderIncidentListResponseSchema>;

export const fieldBootstrapResponseSchema = z.object({
  authorizedModes: z.array(fieldOperationalModeSchema),
  defaultMode: fieldOperationalModeSchema.nullable(),
  agencyId: z.string().min(1),
  agencyAuthorityMode: cadAuthorityModeSchema,
  inactivityLockSec: z.number().int().positive(),
  sessionEpoch: z.number().int().positive(),
  permissionsGranted: z.array(z.string()),
  memberProfile: responderMembershipSchema.nullable(),
  unitAvailability: unitAvailabilitySchema.nullable(),
  activeAssignments: z.array(responderAssignmentSchema),
  serverTime: z.string().min(1),
});
export type FieldBootstrapResponse = z.infer<typeof fieldBootstrapResponseSchema>;

// ─── HTTP Request Body Schemas ───────────────────────────────────────────────

export const createResponderAssignmentBodySchema = z
  .object({
    actionId: actionIdSchema,
    unitId: z.string().trim().min(1).max(64),
    callSign: z.string().trim().min(1).max(64).optional(),
    assignedUserIds: z.array(z.string().trim().min(1)).max(20).optional(),
    priorityOverride: z.string().trim().max(32).optional(),
    dispatcherNote: z.string().trim().max(2000).optional(),
  })
  .strict();
export type CreateResponderAssignmentBody = z.infer<typeof createResponderAssignmentBodySchema>;

export const acknowledgeAssignmentBodySchema = z
  .object({
    actionId: actionIdSchema,
    expectedVersion: expectedVersionSchema,
    deviceId: z.string().trim().min(1).max(128).optional(),
    clientTimestamp: z.string().min(1),
  })
  .strict();
export type AcknowledgeAssignmentBody = z.infer<typeof acknowledgeAssignmentBodySchema>;

export const transitionAssignmentTargetSchema = z.enum([
  "en_route",
  "on_scene",
  "cleared",
  "declined",
  "cancelled",
]);
export type TransitionAssignmentTarget = z.infer<typeof transitionAssignmentTargetSchema>;

export const transitionAssignmentBodySchema = z
  .object({
    actionId: actionIdSchema,
    expectedVersion: expectedVersionSchema,
    targetState: transitionAssignmentTargetSchema,
    declineReason: z.string().trim().min(1).max(500).optional(),
    cancelReason: z.string().trim().min(1).max(500).optional(),
    note: z.string().trim().max(500).optional(),
    deviceId: z.string().trim().min(1).max(128).optional(),
    clientTimestamp: z.string().min(1),
    gpsSnapshot: gpsSnapshotSchema.optional(),
  })
  .strict();
export type TransitionAssignmentBody = z.infer<typeof transitionAssignmentBodySchema>;

export const reassignAssignmentBodySchema = z
  .object({
    actionId: actionIdSchema,
    expectedVersion: expectedVersionSchema,
    replacementUnitId: z.string().trim().min(1).max(64),
    replacementCallSign: z.string().trim().min(1).max(64).optional(),
    replacementUserIds: z.array(z.string().trim().min(1)).max(20).optional(),
    reason: z.string().trim().min(1).max(500),
    clientTimestamp: z.string().min(1).optional(),
  })
  .strict();
export type ReassignAssignmentBody = z.infer<typeof reassignAssignmentBodySchema>;

export const putUnitAvailabilityBodySchema = z
  .object({
    actionId: actionIdSchema,
    expectedVersion: expectedVersionSchema,
    availability: unitAvailabilityStateSchema,
    callSign: z.string().trim().min(1).max(64).optional(),
    unitType: z.string().trim().max(64).optional(),
    discipline: responderSubtypeSchema.optional(),
    personnelUserIds: z.array(z.string().trim().min(1)).max(20).optional(),
    primaryLeadUserId: z.string().trim().min(1).optional(),
    reason: z.string().trim().max(280).optional(),
    forceClearActiveCheck: z.boolean().optional(),
    deviceId: z.string().trim().min(1).max(128).optional(),
    clientTimestamp: z.string().min(1),
  })
  .strict();
export type PutUnitAvailabilityBody = z.infer<typeof putUnitAvailabilityBodySchema>;

export const responderSendMessageBodySchema = z
  .object({
    actionId: actionIdSchema,
    text: z.string().trim().min(1).max(2000),
    deviceId: z.string().trim().min(1).max(128).optional(),
    clientTimestamp: z.string().min(1),
  })
  .strict();
export type ResponderSendMessageBody = z.infer<typeof responderSendMessageBodySchema>;

export const notificationReceiptBodySchema = z
  .object({
    assignmentId: z.string().trim().min(1),
    attemptNo: z.number().int().positive().default(1),
    deviceId: z.string().trim().min(1).max(128),
    channel: z.enum(["apns", "fcm", "expo", "ws"]),
    clientReceivedAt: z.string().min(1),
  })
  .strict();
export type NotificationReceiptBody = z.infer<typeof notificationReceiptBodySchema>;

export const registerResponderDeviceBodySchema = z
  .object({
    deviceId: z.string().trim().min(1).max(128),
    platform: responderDevicePlatformSchema,
    appBundleId: z.string().trim().min(1).max(128),
    appVersion: z.string().trim().max(64).optional(),
    osVersion: z.string().trim().max(64).optional(),
    pushChannel: z.enum(["apns", "fcm", "expo"]).optional(),
    pushToken: z.string().trim().min(8).max(4096).optional(),
    biometricEnrolled: z.boolean().default(false),
    mdmManaged: z.boolean().default(false),
  })
  .strict();
export type RegisterResponderDeviceBody = z.infer<typeof registerResponderDeviceBodySchema>;

export const batchSyncOperationSchema = z.discriminatedUnion("kind", [
  z.object({
    seq: z.number().int().nonnegative(),
    kind: z.literal("acknowledge_assignment"),
    assignmentId: z.string().min(1),
    body: acknowledgeAssignmentBodySchema,
  }),
  z.object({
    seq: z.number().int().nonnegative(),
    kind: z.literal("transition_assignment"),
    assignmentId: z.string().min(1),
    body: transitionAssignmentBodySchema,
  }),
  z.object({
    seq: z.number().int().nonnegative(),
    kind: z.literal("update_unit_availability"),
    unitId: z.string().min(1),
    body: putUnitAvailabilityBodySchema,
  }),
  z.object({
    seq: z.number().int().nonnegative(),
    kind: z.literal("send_incident_message"),
    incidentId: z.string().min(1),
    body: responderSendMessageBodySchema,
  }),
]);
export type BatchSyncOperation = z.infer<typeof batchSyncOperationSchema>;

export const batchSyncRequestSchema = z
  .object({
    deviceId: z.string().trim().min(1).max(128),
    operations: z.array(batchSyncOperationSchema).min(1).max(50),
  })
  .strict();
export type BatchSyncRequest = z.infer<typeof batchSyncRequestSchema>;

export const batchSyncResultItemSchema = z.object({
  seq: z.number().int().nonnegative(),
  actionId: z.string().min(1),
  outcome: z.enum([
    "APPLIED",
    "PENDING_CAD",
    "DUPLICATE_REPLAY",
    "CONFLICT",
    "EXPIRED",
    "FORBIDDEN",
    "VALIDATION_ERROR",
  ]),
  statusCode: z.number().int(),
  errorCode: z.string().optional(),
  message: z.string().optional(),
  serverTimestamp: z.string().min(1),
  entity: z.unknown().optional(),
});
export type BatchSyncResultItem = z.infer<typeof batchSyncResultItemSchema>;

export const batchSyncResponseSchema = z.object({
  deviceId: z.string().min(1),
  results: z.array(batchSyncResultItemSchema),
  serverTime: z.string().min(1),
});
export type BatchSyncResponse = z.infer<typeof batchSyncResponseSchema>;

export const patchAdminResponderProfileBodySchema = z
  .object({
    responderSubtype: responderSubtypeSchema,
    assignedUnitId: z.string().trim().min(1).max(64).nullable().optional(),
    badgeNumber: z.string().trim().max(64).nullable().optional(),
    explicitGrants: z.array(z.string().trim().min(1)).max(50).optional(),
    explicitDenies: z.array(z.string().trim().min(1)).max(50).optional(),
    status: responderMembershipStatusSchema.optional(),
    revokeActiveSessions: z.boolean().optional(),
  })
  .strict();
export type PatchAdminResponderProfileBody = z.infer<typeof patchAdminResponderProfileBodySchema>;

export const putAgencyResponderConfigBodySchema = z
  .object({
    authorityMode: cadAuthorityModeSchema,
    cadSlot: z.string().trim().min(1).max(32).optional(),
    maxConcurrentAssignmentsPerUnit: z.number().int().min(1).max(20).optional(),
    cadConfirmTimeoutSec: z.number().int().min(10).max(300).optional(),
    inactivityLockSec: z.number().int().min(60).max(7200).optional(),
    autoAvailableOnLastClear: z.boolean().optional(),
    cjiAddendumSigned: z.boolean().optional(),
    expectedVersion: expectedVersionSchema.optional(),
  })
  .strict();
export type PutAgencyResponderConfigBody = z.infer<typeof putAgencyResponderConfigBodySchema>;

// ─── WebSocket Schemas (Backward-compatible + V2 events) ─────────────────────

export const responderSubscribeBodySchema = z
  .object({
    action: z.literal("responder-subscribe"),
    incidentId: z.string().min(1).max(128),
  })
  .strict();
export type ResponderSubscribeBody = z.infer<typeof responderSubscribeBodySchema>;

export const audioAuthorizeBodySchema = z
  .object({
    version: z.number().int().nonnegative().optional(),
  })
  .strict()
  .optional();
export type AudioAuthorizeBody = z.infer<typeof audioAuthorizeBodySchema>;

export const responderConnectionSchema = z.object({
  connectionId: z.string().min(1),
  incidentId: z.string().min(1),
  userId: z.string().min(1),
  userRole: responderRoleSchema
    .or(responderSubtypeSchema)
    .or(z.literal(FIELD_RESPONDER_ROLE)),
  agencyId: z.string().min(1),
  displayName: z.string().optional(),
  audioAuthorized: z.boolean(),
  audioAuthorizedAt: z.string().optional(),
  connectedAt: z.string().min(1),
  ttl: z.number().int(),
});
export type ResponderConnection = z.infer<typeof responderConnectionSchema>;

export const responderIncidentUpdatePayloadSchema = z.object({
  type: z.literal("incident_update"),
  incidentId: z.string(),
  priority: z.string().optional(),
  incidentType: z.string().optional(),
  address: z.string().optional(),
  unitAssignments: z.array(z.unknown()).optional(),
  updatedAt: z.string().optional(),
});
export type ResponderIncidentUpdatePayload = z.infer<typeof responderIncidentUpdatePayloadSchema>;

export const responderWebSocketEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("responder.assignment.offered"),
    data: z.object({
      assignmentId: z.string(),
      incidentId: z.string(),
      unitId: z.string(),
      priority: z.string().optional(),
      incidentType: z.string().optional(),
      authorityMode: cadAuthorityModeSchema,
      offeredAt: z.string(),
      version: z.number().int().positive(),
    }),
  }),
  z.object({
    type: z.literal("responder.assignment.updated"),
    data: z.object({
      assignmentId: z.string(),
      incidentId: z.string(),
      unitId: z.string(),
      confirmedState: responderAssignmentStateSchema,
      requestedState: responderAssignmentStateSchema.optional(),
      cadSyncState: cadSyncStateSchema,
      authorityScope: authorityScopeSchema,
      actionId: z.string(),
      updatedAt: z.string(),
      version: z.number().int().positive(),
    }),
  }),
  z.object({
    type: z.literal("responder.assignment.reassigned"),
    data: z.object({
      originalAssignmentId: z.string(),
      replacementAssignmentId: z.string(),
      incidentId: z.string(),
      previousUnitId: z.string(),
      newUnitId: z.string(),
      reason: z.string(),
      updatedAt: z.string(),
    }),
  }),
  z.object({
    type: z.literal("responder.unit.availability_changed"),
    data: z.object({
      unitId: z.string(),
      callSign: z.string(),
      availability: unitAvailabilityStateSchema,
      cadSyncState: cadSyncStateSchema,
      activeAssignmentCount: z.number().int().nonnegative(),
      updatedAt: z.string(),
      version: z.number().int().positive(),
    }),
  }),
  z.object({
    type: z.literal("responder.incident.projected_update"),
    data: z.object({
      incidentId: z.string(),
      priority: z.string(),
      incidentType: z.string(),
      locationSummary: z.string().nullable(),
      safetyAlerts: z.array(z.string()),
      preArrival: responderPreArrivalStatusSchema,
      updatedAt: z.string(),
    }),
  }),
  z.object({
    type: z.literal("responder.session.revoked"),
    data: z.object({
      deviceId: z.string().optional(),
      userId: z.string(),
      sessionEpoch: z.number().int().positive(),
      reason: z.enum(["DEVICE_REVOKED", "ROLE_CHANGED", "ACCOUNT_DISABLED", "ADMIN_REVOKED"]),
    }),
  }),
]);
export type ResponderWebSocketEvent = z.infer<typeof responderWebSocketEventSchema>;
