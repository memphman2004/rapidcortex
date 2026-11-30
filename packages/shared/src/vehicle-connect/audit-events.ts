/**
 * Platform & agency audit event types for NexCort iQ Vehicle Connect.
 *
 * Platform-side events (participant OAuth, token rotation, partner registration, flag/approval changes)
 * write to `vc-participant-audit` without exposing participant PII (ADR-VC-003, ADR-VC-007 C4).
 */
export const VEHICLE_CONNECT_AUDIT_EVENT_TYPES = {
  VC_TESLA_OAUTH_STARTED: "vehicle_connect.tesla.oauth_started",
  VC_TESLA_OAUTH_LINKED: "vehicle_connect.tesla.oauth_linked",
  VC_TESLA_OAUTH_FAILED: "vehicle_connect.tesla.oauth_failed",
  VC_TESLA_TOKEN_REFRESHED: "vehicle_connect.tesla.token_refreshed",
  VC_TESLA_TOKEN_REFRESH_REPLAY_OR_INVALID:
    "vehicle_connect.tesla.token_refresh_invalid_grant",
  VC_TESLA_CONNECTION_REVOKED: "vehicle_connect.tesla.connection_revoked",
  VC_TESLA_PARTNER_REGISTERED: "vehicle_connect.tesla.partner_registered",
  VC_TESLA_VIRTUAL_KEY_PAIRING_INITIATED:
    "vehicle_connect.tesla.virtual_key_pairing_initiated",
  VC_TESLA_EMERGENCY_BLOCKED_UNAPPROVED:
    "vehicle_connect.tesla.emergency_blocked_unapproved",
  VC_TESLA_KEYPAIR_ROTATED: "vehicle_connect.tesla.keypair_rotated",
  VC_TESLA_SCOPE_POLICY_VIOLATION: "vehicle_connect.tesla.scope_policy_violation",
  VC_TESLA_OPERATION_BLOCKED: "vehicle_connect.tesla.operation_blocked",
  VC_TESLA_OPERATION_EXECUTED: "vehicle_connect.tesla.operation_executed",
} as const;

export type VehicleConnectAuditEventTypeName =
  (typeof VEHICLE_CONNECT_AUDIT_EVENT_TYPES)[keyof typeof VEHICLE_CONNECT_AUDIT_EVENT_TYPES];
