/** Vehicle Connect participant consent model. The latest record per purpose wins; absence means NO consent. */
import { z } from "zod";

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
export type VcConsentPurpose = (typeof VC_CONSENT_PURPOSES)[number];

export const vcConsentRecordSchema = z.object({
  participantId: z.string().min(1),
  purpose: z.enum(VC_CONSENT_PURPOSES),
  granted: z.boolean(),
  /** Version of the consent text the participant saw. */
  textVersion: z.string().min(1),
  recordedAt: z.string().datetime(),
  /** How consent was captured (for audit); never a token. */
  source: z.enum(["portal", "sms_reply", "admin_on_behalf_blocked", "simulation"]),
});
export type VcConsentRecord = z.infer<typeof vcConsentRecordSchema>;

export type VcConsentStatus = "granted" | "revoked" | "none";

export function effectiveConsent(
  records: readonly unknown[],
  participantId: string,
  purpose: VcConsentPurpose,
): VcConsentStatus {
  let latest: VcConsentRecord | undefined;
  for (const r of records) {
    const p = vcConsentRecordSchema.safeParse(r);
    if (!p.success || p.data.participantId !== participantId || p.data.purpose !== purpose) continue;
    if (!latest || Date.parse(p.data.recordedAt) >= Date.parse(latest.recordedAt)) latest = p.data;
  }
  if (!latest) return "none";
  return latest.granted ? "granted" : "revoked";
}

export function hasConsent(records: readonly unknown[], participantId: string, purpose: VcConsentPurpose): boolean {
  return effectiveConsent(records, participantId, purpose) === "granted";
}

/** What must stop immediately when a purpose is revoked. */
export const VC_CONSENT_REVOCATION_EFFECTS: Readonly<Record<VcConsentPurpose, readonly string[]>> = {
  assistance_notifications_sms: ["stop_sms_assistance_requests"],
  assistance_notifications_email: ["stop_email_assistance_requests"],
  assistance_notifications_push: ["stop_push_assistance_requests"],
  location_for_incident_matching: ["exclude_from_matching", "delete_temporary_location_snapshots"],
  recorded_video_sharing: ["block_new_recorded_uploads", "withdraw_pending_assistance_requests"],
  live_video_sharing: ["terminate_live_sessions", "block_new_live_sessions"],
  manufacturer_data_access: ["revoke_manufacturer_link", "delete_manufacturer_credentials"],
  responder_sharing: ["revoke_responder_grants"],
};
