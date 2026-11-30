import { describe, expect, it } from "vitest";
import {
  buildDedupeKey,
  evaluateSendEligibility,
  parseInboundKeyword,
  renderAssistanceRequestText,
  resolveSender,
  type VehicleConnectSenderConfig,
  type VehicleConnectSendEligibilityInput,
} from "./index.js";

const approvedSender: VehicleConnectSenderConfig = { purpose: "assistance_request", channel: "sms", originationIdentity: "+15555550100", registrationStatus: "approved" };
const otpSender: VehicleConnectSenderConfig = { purpose: "authentication_otp", channel: "sms", originationIdentity: "+15555550101", registrationStatus: "approved" };
const now = new Date("2026-06-01T12:00:00.000Z");

const ok = (over: Partial<VehicleConnectSendEligibilityInput> = {}): VehicleConnectSendEligibilityInput => ({
  purpose: "assistance_request",
  channel: "sms",
  providerIsReal: true,
  productionClass: true,
  smsFlagOn: true,
  sender: resolveSender([approvedSender, otpSender], "assistance_request", "sms"),
  recipient: { phoneVerification: "otp_verified", consent: "granted", optOut: "not_opted_out" },
  request: { expiresAt: "2026-06-01T12:30:00.000Z" },
  rate: { sentInWindow: 0, limit: 3 },
  duplicate: { alreadySent: false },
  now,
  ...over,
});

describe("sender resolution (no fallback, no sharing)", () => {
  it("fails when nothing is configured for the purpose", () => {
    expect(resolveSender([], "assistance_request", "sms")).toEqual({ ok: false, reason: "SENDER_NOT_CONFIGURED" });
    expect(resolveSender([otpSender], "assistance_request", "sms")).toEqual({ ok: false, reason: "SENDER_NOT_CONFIGURED" });
  });
  it("refuses the Pre-Arrival number and any caller-declared shared identity", () => {
    const preArrival = { ...approvedSender, originationIdentity: "+13198358230" };
    expect(resolveSender([preArrival], "assistance_request", "sms")).toEqual({ ok: false, reason: "SENDER_IS_SHARED_IDENTITY" });
    expect(resolveSender([approvedSender], "assistance_request", "sms", ["+15555550100"])).toEqual({ ok: false, reason: "SENDER_IS_SHARED_IDENTITY" });
  });
  it("does not let assistance requests and OTP share one identity", () => {
    const sameNumberOtp = { ...otpSender, originationIdentity: approvedSender.originationIdentity };
    expect(resolveSender([approvedSender, sameNumberOtp], "assistance_request", "sms")).toEqual({ ok: false, reason: "SENDER_IS_SHARED_IDENTITY" });
  });
  it("only approved registrations may send", () => {
    for (const registrationStatus of ["not_registered", "pending", "rejected"] as const) {
      expect(resolveSender([{ ...approvedSender, registrationStatus }], "assistance_request", "sms")).toEqual({ ok: false, reason: "SENDER_NOT_APPROVED" });
    }
  });
});

describe("send eligibility (fail closed)", () => {
  it("allows a fully verified message", () => {
    expect(evaluateSendEligibility(ok())).toEqual({ allowed: true });
  });
  it("denies when the SMS flag is off", () => {
    expect(evaluateSendEligibility(ok({ smsFlagOn: false }))).toMatchObject({ reason: "SMS_FLAG_OFF" });
  });
  it("denies when the approved sender is unavailable (no fallback)", () => {
    expect(evaluateSendEligibility(ok({ sender: { ok: false, reason: "SENDER_NOT_APPROVED" } }))).toMatchObject({ reason: "SENDER_UNAVAILABLE" });
  });
  it("unverifiable consent or opt-out state means do not send", () => {
    expect(evaluateSendEligibility(ok({ recipient: { phoneVerification: "otp_verified", consent: "unknown", optOut: "not_opted_out" } }))).toMatchObject({ reason: "CONSENT_UNVERIFIED" });
    expect(evaluateSendEligibility(ok({ recipient: { phoneVerification: "otp_verified", consent: "granted", optOut: "unknown" } }))).toMatchObject({ reason: "OPT_OUT_UNVERIFIED" });
    for (const consent of ["none", "revoked"] as const) {
      expect(evaluateSendEligibility(ok({ recipient: { phoneVerification: "otp_verified", consent, optOut: "not_opted_out" } }))).toMatchObject({ reason: "CONSENT_NOT_GRANTED" });
    }
    expect(evaluateSendEligibility(ok({ recipient: { phoneVerification: "otp_verified", consent: "granted", optOut: "opted_out" } }))).toMatchObject({ reason: "OPT_OUT_ACTIVE" });
  });
  it("a simulated or unverified phone never becomes eligible for real notifications", () => {
    expect(evaluateSendEligibility(ok({ recipient: { phoneVerification: "simulated", consent: "granted", optOut: "not_opted_out" } }))).toMatchObject({ reason: "SIMULATED_PHONE_NOT_ELIGIBLE" });
    expect(evaluateSendEligibility(ok({ productionClass: false, recipient: { phoneVerification: "simulated", consent: "granted", optOut: "not_opted_out" } }))).toMatchObject({ reason: "SIMULATED_PHONE_NOT_ELIGIBLE" });
    for (const pv of ["unverified", undefined] as const) {
      expect(evaluateSendEligibility(ok({ recipient: { phoneVerification: pv, consent: "granted", optOut: "not_opted_out" } }))).toMatchObject({ reason: "PHONE_NOT_VERIFIED" });
    }
  });
  it("simulated phones work only with the mock provider outside production-class stages", () => {
    const mock = ok({
      providerIsReal: false,
      productionClass: false,
      sender: { ok: false, reason: "SENDER_NOT_CONFIGURED" },
      recipient: { phoneVerification: "simulated", consent: "granted", optOut: "not_opted_out" },
    });
    expect(evaluateSendEligibility(mock)).toEqual({ allowed: true });
    expect(evaluateSendEligibility({ ...mock, productionClass: true })).toMatchObject({ reason: "SENDER_UNAVAILABLE" });
  });
  it("enforces expiry, rate limit and duplicates; unknown state denies", () => {
    expect(evaluateSendEligibility(ok({ request: { expiresAt: "2026-06-01T11:59:00.000Z" } }))).toMatchObject({ reason: "REQUEST_EXPIRED" });
    expect(evaluateSendEligibility(ok({ request: { expiresAt: "garbage" } }))).toMatchObject({ reason: "REQUEST_EXPIRY_INVALID" });
    expect(evaluateSendEligibility(ok({ request: undefined }))).toMatchObject({ reason: "REQUEST_EXPIRY_INVALID" });
    expect(evaluateSendEligibility(ok({ rate: { sentInWindow: 3, limit: 3 } }))).toMatchObject({ reason: "RATE_LIMIT_EXCEEDED" });
    expect(evaluateSendEligibility(ok({ rate: { sentInWindow: undefined, limit: 3 } }))).toMatchObject({ reason: "RATE_STATE_UNKNOWN" });
    expect(evaluateSendEligibility(ok({ duplicate: { alreadySent: true } }))).toMatchObject({ reason: "DUPLICATE" });
    expect(evaluateSendEligibility(ok({ duplicate: { alreadySent: undefined } }))).toMatchObject({ reason: "DUPLICATE_STATE_UNKNOWN" });
  });
});

describe("keywords, dedupe, copy", () => {
  it("handles STOP/HELP/START case-insensitively", () => {
    for (const w of ["STOP", " stop ", "Stop.", "UNSUBSCRIBE", "cancel", "quit"]) expect(parseInboundKeyword(w)).toBe("STOP");
    for (const w of ["help", "HELP!", "info"]) expect(parseInboundKeyword(w)).toBe("HELP");
    expect(parseInboundKeyword("start")).toBe("START");
    expect(parseInboundKeyword("please stop texting me")).toBe("NONE");
    expect(parseInboundKeyword(undefined)).toBe("NONE");
  });
  it("dedupe keys are stable and distinct", () => {
    const a = buildDedupeKey({ purpose: "assistance_request", channel: "sms", recipientId: "p1", referenceId: "r1" });
    expect(a).toBe(buildDedupeKey({ purpose: "assistance_request", channel: "sms", recipientId: "p1", referenceId: "r1" }));
    expect(a).not.toBe(buildDedupeKey({ purpose: "assistance_request", channel: "sms", recipientId: "p2", referenceId: "r1" }));
  });
  it("request copy is optional, supplemental and never implies emergency reliance", () => {
    const t = renderAssistanceRequestText({ agencyName: "Test PD", link: "https://connect.nexcortiq.us/r/abc", ttlMinutes: 30 });
    expect(t).toMatch(/optional/i);
    expect(t).toMatch(/STOP/);
    expect(t).toMatch(/call 911/i);
  });
});
