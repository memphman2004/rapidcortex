import { describe, expect, it } from "vitest";
import type { VehicleConnectConsentLookup, VehicleConnectOptOutStatus, VehicleConnectPhoneVerification, VehicleConnectSenderConfig } from "rapid-cortex-shared/vehicle-connect/platform";
import { createPlatformAuditWriter } from "../audit/platformAuditWriter.js";
import { FixedClock, MemoryAuditSink } from "../testing/inMemory.js";
import { MockNotificationProvider, handleInboundSms, sendNotification, type NotificationProvider, type NotificationStores, type NotifierDeps } from "./notifier.js";

const now = new Date("2026-06-01T12:00:00.000Z");
const senders: VehicleConnectSenderConfig[] = [{ purpose: "assistance_request", channel: "sms", originationIdentity: "+15555550100", registrationStatus: "approved" }];

function makeStores(over: Partial<{ consent: VehicleConnectConsentLookup | "throw"; optOut: VehicleConnectOptOutStatus | "throw"; phone: VehicleConnectPhoneVerification; sent: number | undefined; claim: boolean | "throw" }> = {}) {
  const state = { optedOut: new Set<string>(), delivered: [] as string[], claims: new Set<string>() };
  const stores: NotificationStores = {
    consent: async () => { if (over.consent === "throw") throw new Error("x"); return over.consent ?? "granted"; },
    optOut: async (p) => { if (over.optOut === "throw") throw new Error("x"); return state.optedOut.has(p) ? "opted_out" : over.optOut ?? "not_opted_out"; },
    setOptOut: async (p, out) => { if (out) state.optedOut.add(p); else state.optedOut.delete(p); },
    phoneVerification: async () => ("phone" in over ? over.phone : "otp_verified"),
    sentInWindow: async () => ("sent" in over ? over.sent : 0),
    claimDedupe: async (k) => { if (over.claim === "throw") throw new Error("x"); if (over.claim === false || state.claims.has(k)) return false; state.claims.add(k); return true; },
    recordDelivery: async (e) => { state.delivered.push(e.providerMessageId); },
  };
  return { stores, state };
}

function setup(over: Parameters<typeof makeStores>[0] = {}, extra: Partial<NotifierDeps> = {}) {
  const { stores, state } = makeStores(over);
  const provider = new MockNotificationProvider();
  const sink = new MemoryAuditSink();
  const deps: NotifierDeps = {
    provider,
    stores,
    senders,
    audit: createPlatformAuditWriter({ platformSink: sink }),
    productionClass: false,
    smsEnabled: true,
    rateLimit: { limit: 3, windowSeconds: 3600 },
    clock: new FixedClock(now),
    ...extra,
  };
  return { deps, provider, sink, state };
}
const req = { purpose: "assistance_request" as const, channel: "sms" as const, recipientId: "p1", phoneE164: "+15555550123", referenceId: "inc1:veh1", body: "hello", expiresAt: "2026-06-01T12:30:00.000Z" };
const simulated: { phone: VehicleConnectPhoneVerification } = { phone: "simulated" };

describe("mock provider path (staging)", () => {
  it("sends to a simulated phone via the mock provider and audits delivery", async () => {
    const t = setup(simulated);
    const r = await sendNotification(t.deps, req);
    expect(r).toMatchObject({ sent: true });
    expect(t.provider.outbox).toHaveLength(1);
    expect(t.sink.events.map((e) => e.eventType)).toContain("vehicle_connect.assistance_request.delivered");
  });
  it("prevents duplicates", async () => {
    const t = setup(simulated);
    await sendNotification(t.deps, req);
    const second = await sendNotification(t.deps, req);
    expect(second).toEqual({ sent: false, reason: "DUPLICATE" });
    expect(t.provider.outbox).toHaveLength(1);
  });
});

describe("fail closed", () => {
  it.each([
    ["consent lookup throws", { ...simulated, consent: "throw" as const }, "CONSENT_UNVERIFIED"],
    ["opt-out lookup throws", { ...simulated, optOut: "throw" as const }, "OPT_OUT_UNVERIFIED"],
    ["consent not granted", { ...simulated, consent: "none" as const }, "CONSENT_NOT_GRANTED"],
    ["consent revoked", { ...simulated, consent: "revoked" as const }, "CONSENT_NOT_GRANTED"],
    ["rate state unavailable", { ...simulated, sent: undefined }, "RATE_STATE_UNKNOWN"],
    ["rate limit hit", { ...simulated, sent: 3 }, "RATE_LIMIT_EXCEEDED"],
    ["dedupe store throws", { ...simulated, claim: "throw" as const }, "DUPLICATE_STATE_UNKNOWN"],
    ["phone verification unknown", { phone: undefined }, "PHONE_NOT_VERIFIED"],
  ])("%s → not sent (%s)", async (_n, over, reason) => {
    const t = setup(over as Parameters<typeof makeStores>[0]);
    const r = await sendNotification(t.deps, req);
    expect(r).toEqual({ sent: false, reason });
    expect(t.provider.outbox).toHaveLength(0);
    expect(t.sink.events.some((e) => e.eventType === "vehicle_connect.notification.suppressed")).toBe(true);
  });
  it("SMS flag off blocks everything", async () => {
    const t = setup(simulated, { smsEnabled: false });
    expect(await sendNotification(t.deps, req)).toEqual({ sent: false, reason: "SMS_FLAG_OFF" });
  });
  it("expired requests are not sent", async () => {
    const t = setup(simulated);
    expect(await sendNotification(t.deps, { ...req, expiresAt: "2026-06-01T11:00:00.000Z" })).toEqual({ sent: false, reason: "REQUEST_EXPIRED" });
  });
  it("mock provider is refused on production-class stages", async () => {
    const t = setup(simulated, { productionClass: true });
    expect(await sendNotification(t.deps, req)).toEqual({ sent: false, reason: "SENDER_UNAVAILABLE" });
  });
});

describe("real provider (never reached in Phase 1 tests with simulated phones, no sender fallback)", () => {
  const realProvider = (): NotificationProvider & { sent: number } => ({ kind: "real", sent: 0, async send() { this.sent += 1; return { providerMessageId: "real-1" }; } });
  it("refuses simulated phones", async () => {
    const real = realProvider();
    const t = setup(simulated, { provider: real, productionClass: true });
    expect(await sendNotification(t.deps, req)).toEqual({ sent: false, reason: "SIMULATED_PHONE_NOT_ELIGIBLE" });
    expect(real.sent).toBe(0);
  });
  it("without an approved dedicated sender nothing is sent and no fallback sender is used", async () => {
    for (const registrationStatus of ["pending", "not_registered", "rejected"] as const) {
      const real = realProvider();
      const t = setup({ phone: "otp_verified" }, { provider: real, productionClass: true, senders: [{ ...senders[0]!, registrationStatus }] });
      expect(await sendNotification(t.deps, req)).toEqual({ sent: false, reason: "SENDER_UNAVAILABLE" });
      expect(real.sent).toBe(0);
    }
    const none = setup({ phone: "otp_verified" }, { provider: realProvider(), productionClass: true, senders: [] });
    expect(await sendNotification(none.deps, req)).toEqual({ sent: false, reason: "SENDER_UNAVAILABLE" });
  });
  it("sends with an approved dedicated sender and verified phone", async () => {
    const real = realProvider();
    const t = setup({ phone: "otp_verified" }, { provider: real, productionClass: true });
    expect(await sendNotification(t.deps, req)).toMatchObject({ sent: true });
    expect(real.sent).toBe(1);
  });
});

describe("inbound STOP / HELP / START", () => {
  it("STOP records an opt-out which then blocks sending", async () => {
    const t = setup(simulated);
    const inbound = await handleInboundSms(t.deps, { fromPhoneE164: req.phoneE164, body: "stop" });
    expect(inbound.keyword).toBe("STOP");
    expect(inbound.reply).toMatch(/opted out/i);
    expect(await sendNotification(t.deps, req)).toEqual({ sent: false, reason: "OPT_OUT_ACTIVE" });
    expect(t.sink.events.some((e) => e.eventType === "vehicle_connect.consent.revoked")).toBe(true);
  });
  it("HELP replies with support info and the non-emergency notice; START clears the opt-out", async () => {
    const t = setup(simulated);
    const help = await handleInboundSms(t.deps, { fromPhoneE164: req.phoneE164, body: "HELP" });
    expect(help.reply).toMatch(/911/);
    await handleInboundSms(t.deps, { fromPhoneE164: req.phoneE164, body: "STOP" });
    await handleInboundSms(t.deps, { fromPhoneE164: req.phoneE164, body: "START" });
    expect(await sendNotification(t.deps, req)).toMatchObject({ sent: true });
  });
});
