/**
 * Vehicle Connect platform-scoped audit model (Phase 1 decision §4).
 *
 * Platform events live in a dedicated table. Agency-visible activity is ALSO written to the agency
 * audit infrastructure using only a correlation id and an agency-safe projection that never exposes
 * participant identity. Secrets, tokens, private keys and precise locations are never written.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";

export const VC_PLATFORM_AUDIT_EVENT_TYPES = {
  PARTICIPANT_REGISTERED: "vehicle_connect.participant.registered",
  AUTH_SUCCEEDED: "vehicle_connect.auth.succeeded",
  AUTH_FAILED: "vehicle_connect.auth.failed",
  ACCOUNT_SUSPENDED: "vehicle_connect.account.suspended",
  VEHICLE_ENROLLED: "vehicle_connect.vehicle.enrolled",
  MANUFACTURER_AUTHORIZED: "vehicle_connect.manufacturer.authorized",
  CONSENT_CHANGED: "vehicle_connect.consent.changed",
  LOCATION_PERMISSION_CHANGED: "vehicle_connect.location_permission.changed",
  ASSISTANCE_REQUEST_DELIVERED: "vehicle_connect.assistance_request.delivered",
  ASSISTANCE_REQUEST_ACCEPTED: "vehicle_connect.assistance_request.accepted",
  ASSISTANCE_REQUEST_DECLINED: "vehicle_connect.assistance_request.declined",
  NOTIFICATION_SUPPRESSED: "vehicle_connect.notification.suppressed",
  MEDIA_UPLOADED: "vehicle_connect.media.uploaded",
  MEDIA_SCAN_RESULT: "vehicle_connect.media.scan_result",
  MEDIA_VALIDATED: "vehicle_connect.media.validated",
  EVIDENCE_PROMOTED: "vehicle_connect.evidence.promoted",
  SHARING_AUTHORIZED: "vehicle_connect.sharing.authorized",
  CONSENT_REVOKED: "vehicle_connect.consent.revoked",
  ACCOUNT_DELETED: "vehicle_connect.account.deleted",
  ADMIN_ACTION: "vehicle_connect.admin.action",
  FEATURE_FLAG_CHANGED: "vehicle_connect.feature_flag.changed",
  RETENTION_PURGE: "vehicle_connect.retention.purge",
  RETENTION_PURGE_FAILED: "vehicle_connect.retention.purge_failed",
  // Tesla manufacturer adapter (participant OAuth, token lifecycle, scope policy, operations)
  TESLA_OAUTH_STARTED: "vehicle_connect.tesla.oauth_started",
  TESLA_OAUTH_LINKED: "vehicle_connect.tesla.oauth_linked",
  TESLA_OAUTH_FAILED: "vehicle_connect.tesla.oauth_failed",
  TESLA_TOKEN_REFRESHED: "vehicle_connect.tesla.token_refreshed",
  TESLA_TOKEN_REFRESH_INVALID: "vehicle_connect.tesla.token_refresh_invalid_grant",
  TESLA_CONNECTION_REVOKED: "vehicle_connect.tesla.connection_revoked",
  TESLA_PARTNER_REGISTERED: "vehicle_connect.tesla.partner_registered",
  TESLA_VIRTUAL_KEY_PAIRING_INITIATED: "vehicle_connect.tesla.virtual_key_pairing_initiated",
  TESLA_EMERGENCY_BLOCKED_UNAPPROVED: "vehicle_connect.tesla.emergency_blocked_unapproved",
  TESLA_KEYPAIR_ROTATED: "vehicle_connect.tesla.keypair_rotated",
  TESLA_SCOPE_POLICY_VIOLATION: "vehicle_connect.tesla.scope_policy_violation",
  TESLA_OPERATION_BLOCKED: "vehicle_connect.tesla.operation_blocked",
  TESLA_OPERATION_EXECUTED: "vehicle_connect.tesla.operation_executed",
  TESLA_OPERATION_RATE_LIMITED: "vehicle_connect.tesla.operation_rate_limited",
  // Manufacturer approval records (dual control)
  MANUFACTURER_APPROVAL_PROPOSED: "vehicle_connect.manufacturer_approval.proposed",
  MANUFACTURER_APPROVAL_ACTIVATED: "vehicle_connect.manufacturer_approval.activated",
  MANUFACTURER_APPROVAL_REJECTED: "vehicle_connect.manufacturer_approval.rejected",
  MANUFACTURER_APPROVAL_REVOKED: "vehicle_connect.manufacturer_approval.revoked",
  MANUFACTURER_APPROVAL_EXPIRED: "vehicle_connect.manufacturer_approval.expired",
  MANUFACTURER_SESSIONS_TERMINATED: "vehicle_connect.manufacturer_approval.sessions_terminated",
  // Live camera authorization
  CAMERA_AUTHORIZATION_DENIED: "vehicle_connect.camera.authorization_denied",
  CAMERA_SESSION_TERMINATED: "vehicle_connect.camera.session_terminated",
} as const;
export type VehicleConnectPlatformAuditEventType =
  (typeof VC_PLATFORM_AUDIT_EVENT_TYPES)[keyof typeof VC_PLATFORM_AUDIT_EVENT_TYPES];

export const vehicleConnectPlatformAuditEventSchema = z.object({
  eventId: z.string().min(1),
  eventType: z.enum(Object.values(VC_PLATFORM_AUDIT_EVENT_TYPES) as [VehicleConnectPlatformAuditEventType, ...VehicleConnectPlatformAuditEventType[]]),
  occurredAt: z.string().datetime(),
  correlationId: z.string().min(8),
  actor: z.object({
    type: z.enum(["participant", "agency_user", "admin", "system"]),
    /** Opaque id or system name. Never an email, phone number or token. */
    id: z.string().min(1).max(128),
  }),
  /** Present only when the event concerns an agency interaction. */
  agencyId: z.string().min(1).optional(),
  outcome: z.enum(["success", "denied", "failure"]),
  details: z.record(z.unknown()).default({}),
});
export type VehicleConnectPlatformAuditEvent = z.infer<typeof vehicleConnectPlatformAuditEventSchema>;

export function newCorrelationId(): string {
  return `vc-${randomUUID()}`;
}

const FORBIDDEN_KEY = /(token|secret|password|passwd|private|credential|authorization|cookie|session|refresh|access_?key|otp|passcode|^code$|signature|bearer|apikey|api_key|link)/i;
const JWT_LIKE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g;
const PEM_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
const LONG_OPAQUE = /\b[A-Za-z0-9_-]{40,}\b/g;
const LAT_KEYS = /^(lat|latitude)$/i;
const LON_KEYS = /^(lon|lng|long|longitude)$/i;

export const REDACTED = "[REDACTED]";

function coarsen(value: number): number {
  // 2 decimal places is roughly 1 km: enough for audit context, not enough to locate a vehicle.
  return Math.round(value * 100) / 100;
}

function redactString(value: string): string {
  return value.replace(PEM_BLOCK, REDACTED).replace(JWT_LIKE, REDACTED).replace(LONG_OPAQUE, REDACTED).slice(0, 1024);
}

/** Deep redaction applied to every audit `details` payload before it is written. */
export function redactAuditDetails(input: unknown, depth = 0): unknown {
  if (depth > 6) return REDACTED;
  if (input === null || input === undefined) return input;
  if (typeof input === "string") return redactString(input);
  if (typeof input === "number" || typeof input === "boolean") return input;
  if (Array.isArray(input)) return input.slice(0, 50).map((v) => redactAuditDetails(v, depth + 1));
  if (typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (FORBIDDEN_KEY.test(k)) {
        out[k] = REDACTED;
      } else if ((LAT_KEYS.test(k) || LON_KEYS.test(k)) && typeof v === "number") {
        out[k] = coarsen(v);
      } else {
        out[k] = redactAuditDetails(v, depth + 1);
      }
    }
    return out;
  }
  return REDACTED;
}

/** True if a payload still contains anything that must never be audited. Used by tests and the writer's self-check. */
export function containsForbiddenAuditContent(input: unknown): boolean {
  const s = JSON.stringify(input) ?? "";
  if (/PRIVATE KEY/.test(s) || /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./.test(s)) return true;
  const walk = (v: unknown): boolean => {
    if (v && typeof v === "object") {
      return Object.entries(v as Record<string, unknown>).some(([k, val]) => {
        if (FORBIDDEN_KEY.test(k) && val !== REDACTED) return true;
        if ((LAT_KEYS.test(k) || LON_KEYS.test(k)) && typeof val === "number" && coarsen(val) !== val) return true;
        return walk(val);
      });
    }
    return false;
  };
  return walk(input);
}

export function buildPlatformAuditEvent(params: {
  eventType: VehicleConnectPlatformAuditEventType;
  actor: VehicleConnectPlatformAuditEvent["actor"];
  outcome: VehicleConnectPlatformAuditEvent["outcome"];
  correlationId?: string;
  agencyId?: string;
  details?: Record<string, unknown>;
  now?: Date;
}): VehicleConnectPlatformAuditEvent {
  return vehicleConnectPlatformAuditEventSchema.parse({
    eventId: randomUUID(),
    eventType: params.eventType,
    occurredAt: (params.now ?? new Date()).toISOString(),
    correlationId: params.correlationId ?? newCorrelationId(),
    actor: params.actor,
    agencyId: params.agencyId,
    outcome: params.outcome,
    details: redactAuditDetails(params.details ?? {}) as Record<string, unknown>,
  });
}

/**
 * Agency-safe projection: lets an agency audit trail reference the platform event through the
 * correlation id only. Participant identity, contact data and platform details are never included.
 */
export interface VehicleConnectAgencyAuditProjection {
  eventType: VehicleConnectPlatformAuditEventType;
  occurredAt: string;
  correlationId: string;
  agencyId: string;
  outcome: VehicleConnectPlatformAuditEvent["outcome"];
}

export function toAgencyAuditProjection(event: VehicleConnectPlatformAuditEvent): VehicleConnectAgencyAuditProjection | null {
  if (!event.agencyId) return null;
  return {
    eventType: event.eventType,
    occurredAt: event.occurredAt,
    correlationId: event.correlationId,
    agencyId: event.agencyId,
    outcome: event.outcome,
  };
}
