/**
 * Vehicle Connect notification service (provider-independent). Dedicated sender, dedicated opt-out records,
 * fail-closed verification. It never falls back to any other sender and never touches Pre-Arrival or CAD messaging.
 */
import {
  VC_HELP_REPLY,
  VC_PLATFORM_AUDIT_EVENT_TYPES,
  VC_STOP_REPLY,
  buildDedupeKey,
  evaluateSendEligibility,
  parseInboundKeyword,
  resolveSender,
  type VehicleConnectConsentLookup,
  type VehicleConnectNotificationChannel,
  type VehicleConnectNotificationPurpose,
  type VehicleConnectOptOutStatus,
  type VehicleConnectPhoneVerification,
  type VehicleConnectSenderConfig,
} from "rapid-cortex-shared/vehicle-connect/platform";
import type { PlatformAuditWriter } from "../audit/platformAuditWriter.js";
import type { Clock } from "../ports.js";
import { systemClock } from "../ports.js";

/** Provider-independent transport (AWS End User Messaging SMS, toll-free, short code, email, push, mock). */
export interface NotificationProvider {
  readonly kind: "real" | "mock";
  send(message: { to: string; body: string; originationIdentity?: string; purpose: VehicleConnectNotificationPurpose; channel: VehicleConnectNotificationChannel }): Promise<{ providerMessageId: string }>;
}

export class MockNotificationProvider implements NotificationProvider {
  readonly kind = "mock" as const;
  readonly outbox: Array<{ to: string; body: string; purpose: VehicleConnectNotificationPurpose; providerMessageId: string }> = [];
  async send(message: Parameters<NotificationProvider["send"]>[0]) {
    const providerMessageId = `mock-${this.outbox.length + 1}`;
    this.outbox.push({ to: message.to, body: message.body, purpose: message.purpose, providerMessageId });
    return { providerMessageId };
  }
}

/** Stores are read through ports that may fail; any failure maps to "unknown" and therefore blocks sending. */
export interface NotificationStores {
  consent(recipientId: string, purpose: VehicleConnectNotificationPurpose): Promise<VehicleConnectConsentLookup>;
  optOut(phoneE164: string): Promise<VehicleConnectOptOutStatus>;
  setOptOut(phoneE164: string, optedOut: boolean, at: string): Promise<void>;
  phoneVerification(recipientId: string): Promise<VehicleConnectPhoneVerification>;
  /** Sent count for the rate window; undefined if unavailable. */
  sentInWindow(recipientId: string, windowSeconds: number): Promise<number | undefined>;
  /** Atomically claims the dedupe key. Returns true if newly claimed, false if it already existed. Throws if unavailable. */
  claimDedupe(key: string, ttlSeconds: number): Promise<boolean>;
  recordDelivery(entry: { providerMessageId: string; recipientId: string; purpose: VehicleConnectNotificationPurpose; status: "sent" | "delivered" | "failed"; at: string }): Promise<void>;
}

export interface NotifierDeps {
  provider: NotificationProvider;
  stores: NotificationStores;
  senders: readonly VehicleConnectSenderConfig[];
  audit: PlatformAuditWriter;
  productionClass: boolean;
  smsEnabled: boolean;
  rateLimit: { limit: number; windowSeconds: number };
  clock?: Clock;
}

export interface SendRequest {
  purpose: VehicleConnectNotificationPurpose;
  channel: VehicleConnectNotificationChannel;
  recipientId: string;
  phoneE164: string;
  referenceId: string;
  body: string;
  expiresAt?: string;
  agencyId?: string;
  correlationId?: string;
}

export type SendResult = { sent: true; providerMessageId: string } | { sent: false; reason: string };

async function safe<T, F>(fn: () => Promise<T>, fallback: F): Promise<T | F> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

export async function sendNotification(deps: NotifierDeps, req: SendRequest): Promise<SendResult> {
  const clock = deps.clock ?? systemClock;
  const sender = resolveSender(deps.senders, req.purpose, req.channel);
  const [consent, optOut, phoneVerification, sentInWindow] = await Promise.all([
    safe(() => deps.stores.consent(req.recipientId, req.purpose), "unknown" as VehicleConnectConsentLookup),
    safe(() => deps.stores.optOut(req.phoneE164), "unknown" as VehicleConnectOptOutStatus),
    safe(() => deps.stores.phoneVerification(req.recipientId), undefined as VehicleConnectPhoneVerification),
    safe(() => deps.stores.sentInWindow(req.recipientId, deps.rateLimit.windowSeconds), undefined as number | undefined),
  ]);
  const dedupeKey = buildDedupeKey({ purpose: req.purpose, channel: req.channel, recipientId: req.recipientId, referenceId: req.referenceId });

  const decision = evaluateSendEligibility({
    purpose: req.purpose,
    channel: req.channel,
    providerIsReal: deps.provider.kind === "real",
    productionClass: deps.productionClass,
    smsFlagOn: deps.smsEnabled,
    sender,
    recipient: { phoneVerification, consent, optOut },
    request: req.expiresAt ? { expiresAt: req.expiresAt } : undefined,
    rate: { sentInWindow, limit: deps.rateLimit.limit },
    // Dedupe is claimed atomically below; here we only fail closed when the store is unreachable.
    duplicate: { alreadySent: false },
    now: clock.now(),
  });

  const auditBase = { actor: { type: "system" as const, id: "system:vehicle-connect-notifier" }, correlationId: req.correlationId, agencyId: req.agencyId };

  if (!decision.allowed) {
    await deps.audit.record({ ...auditBase, eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.NOTIFICATION_SUPPRESSED, outcome: "denied", details: { purpose: req.purpose, channel: req.channel, reason: decision.reason } });
    return { sent: false, reason: decision.reason };
  }

  let claimed: boolean;
  try {
    claimed = await deps.stores.claimDedupe(dedupeKey, Math.max(deps.rateLimit.windowSeconds, 3600));
  } catch {
    await deps.audit.record({ ...auditBase, eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.NOTIFICATION_SUPPRESSED, outcome: "denied", details: { purpose: req.purpose, reason: "DUPLICATE_STATE_UNKNOWN" } });
    return { sent: false, reason: "DUPLICATE_STATE_UNKNOWN" };
  }
  if (!claimed) {
    await deps.audit.record({ ...auditBase, eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.NOTIFICATION_SUPPRESSED, outcome: "denied", details: { purpose: req.purpose, reason: "DUPLICATE" } });
    return { sent: false, reason: "DUPLICATE" };
  }

  try {
    const { providerMessageId } = await deps.provider.send({
      to: req.phoneE164,
      body: req.body,
      originationIdentity: sender.ok ? sender.sender.originationIdentity : undefined,
      purpose: req.purpose,
      channel: req.channel,
    });
    await safe(() => deps.stores.recordDelivery({ providerMessageId, recipientId: req.recipientId, purpose: req.purpose, status: "sent", at: clock.now().toISOString() }), undefined);
    if (req.purpose === "assistance_request") {
      await deps.audit.record({ ...auditBase, eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.ASSISTANCE_REQUEST_DELIVERED, outcome: "success", details: { channel: req.channel, providerMessageId } });
    }
    return { sent: true, providerMessageId };
  } catch {
    await deps.audit.record({ ...auditBase, eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.NOTIFICATION_SUPPRESSED, outcome: "failure", details: { purpose: req.purpose, reason: "PROVIDER_ERROR" } });
    return { sent: false, reason: "PROVIDER_ERROR" };
  }
}

/** Inbound SMS (STOP / HELP / START) on the dedicated Vehicle Connect number only. Returns the reply text, if any. */
export async function handleInboundSms(
  deps: Pick<NotifierDeps, "stores" | "audit" | "clock">,
  inbound: { fromPhoneE164: string; body: string; recipientId?: string },
): Promise<{ keyword: ReturnType<typeof parseInboundKeyword>; reply: string | null }> {
  const keyword = parseInboundKeyword(inbound.body);
  const at = (deps.clock ?? systemClock).now().toISOString();
  const actor = { type: "participant" as const, id: inbound.recipientId ?? "unknown-sender" };
  if (keyword === "STOP") {
    await deps.stores.setOptOut(inbound.fromPhoneE164, true, at);
    await deps.audit.record({ actor, eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.CONSENT_REVOKED, outcome: "success", details: { channel: "sms", via: "STOP" } });
    return { keyword, reply: VC_STOP_REPLY };
  }
  if (keyword === "START") {
    await deps.stores.setOptOut(inbound.fromPhoneE164, false, at);
    await deps.audit.record({ actor, eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.CONSENT_CHANGED, outcome: "success", details: { channel: "sms", via: "START" } });
    return { keyword, reply: null };
  }
  if (keyword === "HELP") return { keyword, reply: VC_HELP_REPLY };
  return { keyword, reply: null };
}
