import type { AuditEventTypeName } from "rapid-cortex-security";
import { makeId } from "../lib/ids.js";
import { AuditRepository } from "../repositories/auditRepository.js";

const auditRepo = new AuditRepository();

const SENSITIVE_KEYS = new Set([
  "authorization",
  "x-api-key",
  "api_key",
  "apikey",
  "token",
  "secret",
  "password",
  "videobase64",
  "audiobase64",
  "payload",
  "callerphone",
  "callername",
  "ani",
  "cji",
]);

export function redactAslLogValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[REDACTED_DEPTH]";
  if (value == null) return value;
  if (typeof value === "string") {
    if (value.length > 512) {
      return `[REDACTED_LEN:${value.length}]`;
    }
    if (/^(Bearer\s+|sk-|ss_)/i.test(value)) {
      return "[REDACTED_CREDENTIAL]";
    }
    if (value.startsWith("https://") && value.includes("X-Amz-Signature")) {
      return `${value.split("?")[0]}?[REDACTED_SIGNED_QUERY]`;
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactAslLogValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k.toLowerCase())) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactAslLogValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function logAslEvent(
  event: string,
  fields: Record<string, unknown>,
  level: "info" | "warn" | "error" = "info",
): void {
  const payload = JSON.stringify({
    service: "nexcort-iq-asl-gateway",
    event,
    at: new Date().toISOString(),
    ...(redactAslLogValue(fields) as Record<string, unknown>),
  });
  if (level === "error") console.error(payload);
  else if (level === "warn") console.warn(payload);
  else console.log(payload);
}

export async function recordAslAudit(params: {
  agencyId: string;
  actorId: string;
  type: AuditEventTypeName;
  sessionId?: string;
  incidentId?: string;
  resourceType?: "session" | "incident" | "agency";
  resourceId?: string;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    await auditRepo.create({
      eventId: makeId("audit"),
      agencyId: params.agencyId,
      actorId: params.actorId,
      incidentId: params.incidentId,
      type: params.type,
      resourceType: params.resourceType ?? "session",
      resourceId: params.resourceId ?? params.sessionId,
      details: redactAslLogValue(params.details ?? {}) as Record<string, unknown>,
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    // Audit failure must never abort emergency workflows; emit redacted warning.
    logAslEvent(
      "asl.audit_write_failed",
      {
        agencyId: params.agencyId,
        type: params.type,
        error: err instanceof Error ? err.message : String(err),
      },
      "warn",
    );
  }
}
