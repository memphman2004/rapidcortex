/**
 * Vehicle Connect notification policy (Phase 1 decisions §5 and §6).
 *
 * Fail closed everywhere: if consent, opt-out, phone ownership, the sender, rate state or duplicate
 * state cannot be verified, the message is NOT sent. There is no sender fallback of any kind.
 * Vehicle Connect is supplemental and must never be the sole means of emergency communication.
 */
import { createHash } from "node:crypto";

export const VC_NOTIFICATION_PURPOSES = [
  "account_verification",
  "authentication_otp",
  "account_recovery",
  "assistance_request",
] as const;
export type VehicleConnectNotificationPurpose = (typeof VC_NOTIFICATION_PURPOSES)[number];

export const VC_NOTIFICATION_CHANNELS = ["sms", "email", "pwa_push"] as const;
export type VehicleConnectNotificationChannel = (typeof VC_NOTIFICATION_CHANNELS)[number];

/** Origination identities that belong to other products. Vehicle Connect must never use them. */
export const VC_FORBIDDEN_SENDER_IDENTITIES: readonly string[] = ["+13198358230"];

/** Independent per-purpose sender configuration. A missing entry means NOTHING is sent for that purpose. */
export interface VehicleConnectSenderConfig {
  purpose: VehicleConnectNotificationPurpose;
  channel: VehicleConnectNotificationChannel;
  /** Origination identity (phone number / pool ARN / verified email identity). Dedicated, never shared. */
  originationIdentity: string;
  /** Registration status of the identity; only `approved` may send real messages. */
  registrationStatus: "not_registered" | "pending" | "approved" | "rejected";
}

export type VehicleConnectSenderResolution =
  | { ok: true; sender: VehicleConnectSenderConfig }
  | { ok: false; reason: "SENDER_NOT_CONFIGURED" | "SENDER_NOT_APPROVED" | "SENDER_IS_SHARED_IDENTITY" };

export function resolveSender(
  configs: readonly VehicleConnectSenderConfig[],
  purpose: VehicleConnectNotificationPurpose,
  channel: VehicleConnectNotificationChannel,
  extraForbiddenIdentities: readonly string[] = [],
): VehicleConnectSenderResolution {
  const sender = configs.find((c) => c.purpose === purpose && c.channel === channel);
  if (!sender || !sender.originationIdentity.trim()) return { ok: false, reason: "SENDER_NOT_CONFIGURED" };
  const forbidden = [...VC_FORBIDDEN_SENDER_IDENTITIES, ...extraForbiddenIdentities];
  if (forbidden.includes(sender.originationIdentity.trim())) return { ok: false, reason: "SENDER_IS_SHARED_IDENTITY" };
  // No two purposes may share an identity (assistance campaign must not send OTP, and vice versa).
  const sharedAcrossPurposes = configs.some(
    (c) =>
      c !== sender &&
      c.channel === sender.channel &&
      c.purpose !== sender.purpose &&
      c.originationIdentity.trim() === sender.originationIdentity.trim(),
  );
  if (sharedAcrossPurposes) return { ok: false, reason: "SENDER_IS_SHARED_IDENTITY" };
  if (sender.registrationStatus !== "approved") return { ok: false, reason: "SENDER_NOT_APPROVED" };
  return { ok: true, sender };
}

export type VehicleConnectPhoneVerification = "otp_verified" | "simulated" | "unverified" | undefined;
export type VehicleConnectOptOutStatus = "opted_out" | "not_opted_out" | "unknown";
export type VehicleConnectConsentLookup = "granted" | "revoked" | "none" | "unknown";

export interface VehicleConnectSendEligibilityInput {
  purpose: VehicleConnectNotificationPurpose;
  channel: VehicleConnectNotificationChannel;
  /** True when the provider is a real carrier/AWS provider; false for the mock provider. */
  providerIsReal: boolean;
  productionClass: boolean;
  smsFlagOn: boolean;
  sender: VehicleConnectSenderResolution;
  recipient: {
    phoneVerification: VehicleConnectPhoneVerification;
    /** Consent for this purpose (assistance requests need explicit SMS consent). */
    consent: VehicleConnectConsentLookup;
    optOut: VehicleConnectOptOutStatus;
  };
  request?: { expiresAt: string };
  rate: { sentInWindow: number | undefined; limit: number };
  duplicate: { alreadySent: boolean | undefined };
  now?: Date;
}

export type VehicleConnectSendDecision =
  | { allowed: true }
  | {
      allowed: false;
      reason:
        | "SMS_FLAG_OFF"
        | "SENDER_UNAVAILABLE"
        | "PHONE_NOT_VERIFIED"
        | "SIMULATED_PHONE_NOT_ELIGIBLE"
        | "CONSENT_NOT_GRANTED"
        | "CONSENT_UNVERIFIED"
        | "OPT_OUT_ACTIVE"
        | "OPT_OUT_UNVERIFIED"
        | "REQUEST_EXPIRED"
        | "REQUEST_EXPIRY_INVALID"
        | "RATE_LIMIT_EXCEEDED"
        | "RATE_STATE_UNKNOWN"
        | "DUPLICATE"
        | "DUPLICATE_STATE_UNKNOWN"
        | "PURPOSE_CHANNEL_MISMATCH";
    };

export function evaluateSendEligibility(input: VehicleConnectSendEligibilityInput): VehicleConnectSendDecision {
  const deny = (reason: Extract<VehicleConnectSendDecision, { allowed: false }>["reason"]): VehicleConnectSendDecision => ({ allowed: false, reason });
  const now = (input.now ?? new Date()).getTime();

  if (input.channel === "sms" && !input.smsFlagOn) return deny("SMS_FLAG_OFF");

  // Real providers need a registered, approved, dedicated sender. No fallback.
  if (input.providerIsReal && !input.sender.ok) return deny("SENDER_UNAVAILABLE");
  if (!input.providerIsReal && input.productionClass) return deny("SENDER_UNAVAILABLE");

  if (input.channel === "sms") {
    const pv = input.recipient.phoneVerification;
    if (pv === "simulated") {
      // Simulated phones are only ever usable with the mock provider outside production-class stages.
      if (input.providerIsReal || input.productionClass) return deny("SIMULATED_PHONE_NOT_ELIGIBLE");
    } else if (pv !== "otp_verified") {
      return deny("PHONE_NOT_VERIFIED");
    }
  }

  // Assistance requests require explicit consent; verification/OTP/recovery are account-security messages
  // but still must not go to a number that has opted out of this sender.
  if (input.purpose === "assistance_request") {
    if (input.recipient.consent === "unknown") return deny("CONSENT_UNVERIFIED");
    if (input.recipient.consent !== "granted") return deny("CONSENT_NOT_GRANTED");
  }
  if (input.recipient.optOut === "unknown") return deny("OPT_OUT_UNVERIFIED");
  if (input.recipient.optOut === "opted_out") return deny("OPT_OUT_ACTIVE");

  if (input.purpose === "assistance_request") {
    if (!input.request) return deny("REQUEST_EXPIRY_INVALID");
    const exp = Date.parse(input.request.expiresAt);
    if (Number.isNaN(exp)) return deny("REQUEST_EXPIRY_INVALID");
    if (exp <= now) return deny("REQUEST_EXPIRED");
  }

  if (input.rate.sentInWindow === undefined) return deny("RATE_STATE_UNKNOWN");
  if (input.rate.sentInWindow >= input.rate.limit) return deny("RATE_LIMIT_EXCEEDED");

  if (input.duplicate.alreadySent === undefined) return deny("DUPLICATE_STATE_UNKNOWN");
  if (input.duplicate.alreadySent) return deny("DUPLICATE");

  return { allowed: true };
}

export function buildDedupeKey(parts: {
  purpose: VehicleConnectNotificationPurpose;
  channel: VehicleConnectNotificationChannel;
  recipientId: string;
  referenceId: string;
}): string {
  return createHash("sha256")
    .update([parts.purpose, parts.channel, parts.recipientId, parts.referenceId].join("\u0000"))
    .digest("hex");
}

export type VehicleConnectInboundKeyword = "STOP" | "HELP" | "START" | "NONE";

const STOP_WORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "REVOKE", "OPTOUT"]);
const HELP_WORDS = new Set(["HELP", "INFO"]);
const START_WORDS = new Set(["START", "UNSTOP", "SUBSCRIBE"]);

/** Carrier-standard keyword handling. Matches the whole trimmed message, case-insensitively. */
export function parseInboundKeyword(body: string | undefined | null): VehicleConnectInboundKeyword {
  const word = (body ?? "").trim().toUpperCase().replace(/[^A-Z]/g, "");
  if (STOP_WORDS.has(word)) return "STOP";
  if (HELP_WORDS.has(word)) return "HELP";
  if (START_WORDS.has(word)) return "START";
  return "NONE";
}

export const VC_HELP_REPLY =
  "NexCort Vehicle Connect: voluntary camera assistance requests. Reply STOP to opt out. " +
  "Support: support@nexcortiq.us. Msg & data rates may apply. This is not an emergency service; call 911 in an emergency.";
export const VC_STOP_REPLY =
  "NexCort Vehicle Connect: you are opted out and will receive no more assistance requests. Reply START to rejoin.";

/** Request text. Always states the supplemental nature and never asks anyone to drive toward danger. */
export function renderAssistanceRequestText(params: { agencyName: string; link: string; ttlMinutes: number }): string {
  return (
    `NexCort Vehicle Connect: ${params.agencyName} asks if you can voluntarily share exterior video from a nearby recording. ` +
    `Optional. Open ${params.link} (expires in ${params.ttlMinutes} min). Do not put yourself at risk. ` +
    `Reply STOP to opt out. Not an emergency service: call 911 in an emergency.`
  );
}
