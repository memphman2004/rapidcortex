/** Vehicle Connect participant consent model. The latest record per purpose wins; absence means NO consent. */
import { z } from "zod";
import type { VehicleConnectCapability } from "./registry.js";

export const VC_CONSENT_PURPOSES = [
  "assistance_notifications_sms",
  "assistance_notifications_email",
  "assistance_notifications_push",
  "location_for_incident_matching",
  "recorded_video_sharing",
  "live_video_sharing",
  "manufacturer_data_access",
  "responder_sharing",
] as const;
export type VehicleConnectConsentPurpose = (typeof VC_CONSENT_PURPOSES)[number];

export const vehicleConnectConsentRecordSchema = z.object({
  participantId: z.string().min(1),
  purpose: z.enum(VC_CONSENT_PURPOSES),
  granted: z.boolean(),
  /** Version of the consent text the participant saw. */
  textVersion: z.string().min(1),
  recordedAt: z.string().datetime(),
  /** How consent was captured (for audit); never a token. */
  source: z.enum(["portal", "sms_reply", "admin_on_behalf_blocked", "simulation"]),
});
export type VehicleConnectConsentRecord = z.infer<typeof vehicleConnectConsentRecordSchema>;

export type VehicleConnectConsentStatus = "granted" | "revoked" | "none";

export function effectiveConsent(
  records: readonly unknown[],
  participantId: string,
  purpose: VehicleConnectConsentPurpose,
): VehicleConnectConsentStatus {
  let latest: VehicleConnectConsentRecord | undefined;
  for (const r of records) {
    const p = vehicleConnectConsentRecordSchema.safeParse(r);
    if (!p.success || p.data.participantId !== participantId || p.data.purpose !== purpose) continue;
    if (!latest || Date.parse(p.data.recordedAt) >= Date.parse(latest.recordedAt)) latest = p.data;
  }
  if (!latest) return "none";
  return latest.granted ? "granted" : "revoked";
}

export function hasConsent(records: readonly unknown[], participantId: string, purpose: VehicleConnectConsentPurpose): boolean {
  return effectiveConsent(records, participantId, purpose) === "granted";
}

/** What must stop immediately when a purpose is revoked. */
export const VC_CONSENT_REVOCATION_EFFECTS: Readonly<Record<VehicleConnectConsentPurpose, readonly string[]>> = {
  assistance_notifications_sms: ["stop_sms_assistance_requests"],
  assistance_notifications_email: ["stop_email_assistance_requests"],
  assistance_notifications_push: ["stop_push_assistance_requests"],
  location_for_incident_matching: ["exclude_from_matching", "delete_temporary_location_snapshots"],
  recorded_video_sharing: ["block_new_recorded_uploads", "withdraw_pending_assistance_requests"],
  live_video_sharing: ["terminate_live_sessions", "block_new_live_sessions"],
  manufacturer_data_access: ["revoke_manufacturer_link", "delete_manufacturer_credentials"],
  responder_sharing: ["revoke_responder_grants"],
};

// ---------------------------------------------------------------------------------------------
// Incident-specific consent (layered ON TOP of purpose consent above)
// ---------------------------------------------------------------------------------------------

/**
 * A participant's consent for ONE incident and explicitly named capabilities. Purpose consent
 * (`live_video_sharing`, `manufacturer_data_access`) must also be effective; this record does not
 * replace it, and it never covers any other incident.
 */
export const vehicleConnectIncidentConsentSchema = z
  .object({
    consentId: z.string().min(1).max(128),
    participantId: z.string().min(1).max(128),
    incidentId: z.string().min(1).max(128),
    /** Capabilities this consent covers. Must name the capability explicitly (no wildcard). */
    capabilities: z.array(z.string().min(1)).min(1),
    grantedAt: z.string().datetime(),
    expiresAt: z.string().datetime(),
    revokedAt: z.string().datetime().nullable().optional(),
  })
  .strict();
export type VehicleConnectIncidentConsent = z.infer<typeof vehicleConnectIncidentConsentSchema>;

/**
 * True only when the consent is for THIS participant, THIS incident, names THIS capability, is not
 * revoked, has started, and has not expired. A boolean "consent verified" flag is not sufficient.
 */
export function isIncidentConsentValid(
  consent: unknown,
  params: {
    participantId: string;
    incidentId: string;
    capability: VehicleConnectCapability;
    now?: Date;
  },
): boolean {
  const parsed = vehicleConnectIncidentConsentSchema.safeParse(consent);
  if (!parsed.success) return false;
  const c = parsed.data;
  if (c.participantId !== params.participantId) return false;
  if (c.incidentId !== params.incidentId) return false;
  if (c.revokedAt) return false;
  if (!c.capabilities.includes(params.capability)) return false;
  const nowMs = (params.now ?? new Date()).getTime();
  const grantedMs = Date.parse(c.grantedAt);
  const expiresMs = Date.parse(c.expiresAt);
  if (Number.isNaN(grantedMs) || Number.isNaN(expiresMs)) return false;
  return grantedMs <= nowMs && nowMs < expiresMs;
}
