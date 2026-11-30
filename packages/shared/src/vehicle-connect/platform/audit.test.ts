import { describe, expect, it } from "vitest";
import {
  VC_PLATFORM_AUDIT_EVENT_TYPES,
  buildPlatformAuditEvent,
  containsForbiddenAuditContent,
  redactAuditDetails,
  toAgencyAuditProjection,
} from "./index.js";

const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEFghiJKLmnoPQRstuVWXyz012345";

describe("audit redaction", () => {
  it("removes tokens, secrets, keys, passwords and assistance-link tokens by key name", () => {
    const out = redactAuditDetails({
      access_token: "a",
      refreshToken: "b",
      password: "c",
      privateKey: "d",
      clientSecret: "e",
      otp: "123456",
      assistanceLink: "https://connect.nexcortiq.us/r/SECRETSECRETSECRETSECRETSECRETSECRET",
      safe: "kept",
    }) as Record<string, unknown>;
    expect(out.safe).toBe("kept");
    for (const k of ["access_token", "refreshToken", "password", "privateKey", "clientSecret", "otp", "assistanceLink"]) expect(out[k]).toBe("[REDACTED]");
  });
  it("scrubs JWTs, PEM private keys and long opaque tokens inside free text", () => {
    const out = JSON.stringify(
      redactAuditDetails({
        note: `bearer ${jwt} and -----BEGIN EC PRIVATE KEY-----\nMHcCAQEE\n-----END EC PRIVATE KEY----- and ${"x".repeat(64)}`,
      }),
    );
    expect(out).not.toContain("eyJ");
    expect(out).not.toContain("PRIVATE KEY");
    expect(out).not.toContain("xxxxxxxxxx");
  });
  it("coarsens precise coordinates", () => {
    const out = redactAuditDetails({ nested: { lat: 41.65432198, lon: -91.53456789 } }) as { nested: { lat: number; lon: number } };
    expect(out.nested.lat).toBe(41.65);
    expect(out.nested.lon).toBe(-91.53);
  });
  it("self-check detects leftovers and passes redacted payloads", () => {
    expect(containsForbiddenAuditContent({ token: "abc" })).toBe(true);
    expect(containsForbiddenAuditContent({ lat: 41.65432198 })).toBe(true);
    expect(containsForbiddenAuditContent({ note: jwt })).toBe(true);
    expect(containsForbiddenAuditContent(redactAuditDetails({ token: "abc", lat: 41.65432198, note: jwt }))).toBe(false);
  });
  it("bounds depth and array size", () => {
    let deep: Record<string, unknown> = { v: 1 };
    for (let i = 0; i < 20; i++) deep = { n: deep };
    expect(JSON.stringify(redactAuditDetails(deep))).toContain("[REDACTED]");
    expect((redactAuditDetails({ list: Array.from({ length: 500 }, (_, i) => i) }) as { list: number[] }).list).toHaveLength(50);
  });
});

describe("platform audit events", () => {
  it("covers every required audit category", () => {
    const values = Object.values(VC_PLATFORM_AUDIT_EVENT_TYPES);
    for (const needle of ["participant.registered", "auth.", "account.suspended", "vehicle.enrolled", "manufacturer.authorized", "consent.changed", "location_permission", "assistance_request.delivered", "accepted", "declined", "media.uploaded", "scan_result", "media.validated", "evidence.promoted", "sharing.authorized", "consent.revoked", "account.deleted", "admin.action", "feature_flag.changed"]) {
      expect(values.some((v) => v.includes(needle))).toBe(true);
    }
  });
  it("builds events with redacted details and correlation ids", () => {
    const e = buildPlatformAuditEvent({
      eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.CONSENT_CHANGED,
      actor: { type: "participant", id: "p-123" },
      outcome: "success",
      details: { purpose: "recorded_video_sharing", password: "hunter2" },
    });
    expect(e.correlationId.startsWith("vc-")).toBe(true);
    expect(e.details.password).toBe("[REDACTED]");
    expect(containsForbiddenAuditContent(e.details)).toBe(false);
  });
  it("agency projection exposes only the correlation id and event envelope, never participant identity", () => {
    const e = buildPlatformAuditEvent({
      eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.ASSISTANCE_REQUEST_ACCEPTED,
      actor: { type: "participant", id: "p-secret-id" },
      outcome: "success",
      agencyId: "ag1",
      correlationId: "vc-corr-12345678",
      details: { phone: "+15555550100", vehicleId: "veh-1" },
    });
    const proj = toAgencyAuditProjection(e);
    expect(proj).toEqual({ eventType: e.eventType, occurredAt: e.occurredAt, correlationId: "vc-corr-12345678", agencyId: "ag1", outcome: "success" });
    const s = JSON.stringify(proj);
    expect(s).not.toContain("p-secret-id");
    expect(s).not.toContain("+1555");
    expect(s).not.toContain("veh-1");
  });
  it("platform-only events have no agency projection", () => {
    const e = buildPlatformAuditEvent({ eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.AUTH_SUCCEEDED, actor: { type: "participant", id: "p" }, outcome: "success" });
    expect(toAgencyAuditProjection(e)).toBeNull();
  });
});
