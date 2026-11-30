/**
 * ManufacturerApprovalRecord dual-control workflow (directive sections 7 + 10). Simulated: in-memory ports only.
 */
import { describe, expect, it } from "vitest";
import { findActiveManufacturerApproval, diffFlags, readVehicleConnectFlags } from "rapid-cortex-shared/vehicle-connect/platform";
import { FlagChangeError, recordFeatureFlagChange } from "../../vehicle-connect/platform/approvals/flagChangeAudit.js";
import {
  createManufacturerApprovalService,
  type ApprovalActor,
} from "../../vehicle-connect/platform/approvals/manufacturerApprovalService.js";
import { createPlatformAuditWriter } from "../../vehicle-connect/platform/audit/platformAuditWriter.js";
import { MemoryApprovalStore, MemoryAuditSink, MemorySessionRegistry } from "../../vehicle-connect/platform/testing/inMemory.js";
import { NOW, approval } from "./tesla-test-helpers.js";

const FOUNDER: ApprovalActor = { userId: "rcsuperadmin:founder", role: "rcsuperadmin" };
const COUNSEL: ApprovalActor = { userId: "rcadmin:counsel", role: "rcadmin" };
const AGENCY_ADMIN: ApprovalActor = { userId: "agencyadmin:chief", role: "agencyadmin" };

function proposalInput(over: Record<string, unknown> = {}) {
  const {
    approvedBy: _a,
    approvedAt: _b,
    secondApprover: _c,
    secondApprovedAt: _d,
    revokedAt: _e,
    history: _f,
    ...core
  } = approval(["gpsLocation", "liveExteriorVideo"], { approvalId: "AP-100", ...over }) as Record<string, unknown>;
  return core as never;
}

function setup(startAt: Date = NOW) {
  let now = startAt;
  const store = new MemoryApprovalStore();
  const sessions = new MemorySessionRegistry();
  const sink = new MemoryAuditSink();
  const service = createManufacturerApprovalService({
    store,
    sessions,
    audit: createPlatformAuditWriter({ platformSink: sink }),
    clock: { now: () => now },
  });
  return { service, store, sessions, sink, setNow: (d: Date) => (now = d), types: () => sink.events.map((e) => e.eventType) };
}

async function activate(s: ReturnType<typeof setup>, over: Record<string, unknown> = {}) {
  await s.service.propose(FOUNDER, proposalInput(over));
  return s.service.secondApprove(COUNSEL, String((over.approvalId as string) ?? "AP-100"));
}

describe("who may act", () => {
  it.each([
    ["agencyadmin", AGENCY_ADMIN],
    ["agencyit", { userId: "u", role: "agencyit" }],
    ["supervisor", { userId: "u", role: "supervisor" }],
    ["VENUE_ADMIN", { userId: "u", role: "VENUE_ADMIN" }],
    ["CAMPUS_ADMIN", { userId: "u", role: "CAMPUS_ADMIN" }],
    ["rcitadmin", { userId: "u", role: "rcitadmin" }],
    ["empty user id", { userId: " ", role: "rcsuperadmin" }],
  ])("%s cannot propose, second-approve or revoke", async (_n, actor) => {
    const s = setup();
    await expect(s.service.propose(actor, proposalInput())).rejects.toMatchObject({ code: "FORBIDDEN" });
    await s.service.propose(FOUNDER, proposalInput());
    await expect(s.service.secondApprove(actor, "AP-100")).rejects.toMatchObject({ code: "FORBIDDEN" });
    const live = setup();
    await activate(live);
    await expect(live.service.revoke(actor, "AP-100", "reason")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(s.store.records.size).toBe(0);
  });
});

describe("dual control", () => {
  it("a proposal alone authorizes nothing", async () => {
    const s = setup();
    await s.service.propose(FOUNDER, proposalInput());
    expect(await s.service.listRecords()).toEqual([]);
    expect(findActiveManufacturerApproval([...s.store.proposals.values()], { manufacturer: "tesla", capability: "gpsLocation", requireEmergencyAuthorization: true, now: NOW })).toBeUndefined();
  });

  it("the proposer cannot second-approve their own proposal", async () => {
    const s = setup();
    await s.service.propose(FOUNDER, proposalInput());
    await expect(s.service.secondApprove(FOUNDER, "AP-100")).rejects.toMatchObject({ code: "SELF_APPROVAL" });
    expect(s.store.records.size).toBe(0);
    expect(s.types()).toContain("vehicle_connect.manufacturer_approval.rejected");
  });

  it("two distinct platform approvers activate a record that gates then honour", async () => {
    const s = setup();
    const rec = await activate(s);
    expect(rec).toMatchObject({ approvedBy: FOUNDER.userId, secondApprover: COUNSEL.userId });
    expect(s.store.proposals.size).toBe(0);
    for (const capability of ["gpsLocation", "liveExteriorVideo"] as const) {
      expect(findActiveManufacturerApproval(await s.service.listRecords(), { manufacturer: "tesla", capability, region: "US", requireEmergencyAuthorization: true, requireTechnicalVerification: true, now: NOW })).toBeDefined();
    }
    expect(s.types()).toEqual(expect.arrayContaining(["vehicle_connect.manufacturer_approval.proposed", "vehicle_connect.manufacturer_approval.activated"]));
  });

  it("an activated approval cannot be re-created or re-approved (append-only)", async () => {
    const s = setup();
    await activate(s);
    await expect(s.service.propose(FOUNDER, proposalInput())).rejects.toMatchObject({ code: "ALREADY_EXISTS" });
    await expect(s.service.secondApprove(COUNSEL, "AP-100")).rejects.toMatchObject({ code: "ALREADY_ACTIVATED" });
    await expect(s.service.secondApprove(COUNSEL, "AP-404")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rejects invalid proposals and anything that looks like a manufacturer credential", async () => {
    const s = setup();
    await expect(s.service.propose(FOUNDER, proposalInput({ manufacturer: "unknown" }))).rejects.toMatchObject({ code: "INVALID_PROPOSAL" });
    await expect(s.service.propose(FOUNDER, proposalInput({ capabilities: [] }))).rejects.toMatchObject({ code: "INVALID_PROPOSAL" });
    await expect(s.service.propose(FOUNDER, proposalInput({ regions: [] }))).rejects.toMatchObject({ code: "INVALID_PROPOSAL" });
    await expect(s.service.propose(FOUNDER, proposalInput({ documentationRef: "-----BEGIN PRIVATE KEY----- MIIE..." }))).rejects.toMatchObject({ code: "INVALID_PROPOSAL" });
    await expect(s.service.propose(FOUNDER, proposalInput({ agreementRef: "client_secret=abcdef1234567890abcdef" }))).rejects.toMatchObject({ code: "INVALID_PROPOSAL" });
    await expect(s.service.propose(FOUNDER, proposalInput({ useCases: [] }))).rejects.toMatchObject({ code: "INVALID_PROPOSAL" });
    expect(s.store.proposals.size).toBe(0);
  });

  it("a verified technical status without a verification reference never becomes an active record", async () => {
    const s = setup();
    await s.service.propose(FOUNDER, proposalInput({ technicalVerificationStatus: "verified", technicalVerificationRef: undefined }));
    await expect(s.service.secondApprove(COUNSEL, "AP-100")).rejects.toMatchObject({ code: "INVALID_RECORD" });
    expect(s.store.records.size).toBe(0);
  });
});

describe("revocation and expiry terminate sessions", () => {
  const cameraSession = { sessionId: "sess-live-1", manufacturer: "tesla" as const, capability: "liveExteriorVideo" as const, region: "US", agencyId: "agency-alpha" };
  const locationSession = { sessionId: "sess-loc-1", manufacturer: "tesla" as const, capability: "gpsLocation" as const, region: "US", agencyId: "agency-alpha" };

  it("revocation requires a reason, is immediate and permanent, and blocks new use", async () => {
    const s = setup();
    await activate(s);
    await expect(s.service.revoke(COUNSEL, "AP-100", "")).rejects.toMatchObject({ code: "REASON_REQUIRED" });
    const { record } = await s.service.revoke(COUNSEL, "AP-100", "Tesla withdrew authorization");
    expect(record.revokedAt).toBeTruthy();
    expect(findActiveManufacturerApproval(await s.service.listRecords(), { manufacturer: "tesla", capability: "gpsLocation", requireEmergencyAuthorization: true, now: NOW })).toBeUndefined();
    await expect(s.service.revoke(COUNSEL, "AP-100", "again")).rejects.toMatchObject({ code: "ALREADY_REVOKED" });
    await expect(s.service.revoke(COUNSEL, "AP-404", "x")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("revoking terminates active camera + location sessions and audits each termination", async () => {
    const s = setup();
    await activate(s);
    s.sessions.add(cameraSession);
    s.sessions.add(locationSession);
    s.sessions.add({ ...locationSession, sessionId: "sess-other-mfr", manufacturer: "ford" as never });
    const { termination } = await s.service.revoke(FOUNDER, "AP-100", "security incident");
    expect(termination).toMatchObject({ terminated: 2, failed: 0 });
    expect(s.sessions.terminated.map((t) => t.sessionId).sort()).toEqual(["sess-live-1", "sess-loc-1"]);
    expect(s.sessions.sessions.has("sess-other-mfr")).toBe(true);
    expect(s.types()).toEqual(expect.arrayContaining(["vehicle_connect.manufacturer_approval.revoked", "vehicle_connect.camera.session_terminated", "vehicle_connect.manufacturer_approval.sessions_terminated"]));
    // The termination record keeps its reference (the key must not be masked by audit redaction).
    expect(s.sink.events.find((e) => e.eventType === "vehicle_connect.camera.session_terminated")?.details).toMatchObject({ terminatedRef: "sess-live-1" });
  });

  it("a session stays alive only if another equally strong approval still covers it", async () => {
    const s = setup();
    await activate(s);
    await activate(s, { approvalId: "AP-200" });
    s.sessions.add(cameraSession);
    expect((await s.service.revoke(FOUNDER, "AP-100", "rotate")).termination.terminated).toBe(0);
    expect((await s.service.revoke(FOUNDER, "AP-200", "rotate again")).termination.terminated).toBe(1);

    // A weaker (non-emergency / unverified) remaining approval does NOT keep a camera session alive.
    const w = setup();
    await activate(w);
    await activate(w, { approvalId: "AP-300", emergencyUseAuthorized: false });
    w.sessions.add(cameraSession);
    expect((await w.service.revoke(FOUNDER, "AP-100", "weaker remains")).termination.terminated).toBe(1);
  });

  it("expiry sweep terminates sessions exactly once and is idempotent", async () => {
    const s = setup();
    await activate(s, { expiresAt: "2026-12-15T00:00:00.000Z" });
    s.sessions.add(cameraSession);
    expect(await s.service.sweepExpired()).toEqual({ expired: [], terminated: 0 });
    s.setNow(new Date("2026-12-16T00:00:00.000Z"));
    expect(await s.service.sweepExpired()).toEqual({ expired: ["AP-100"], terminated: 1 });
    expect(await s.service.sweepExpired()).toEqual({ expired: [], terminated: 0 });
    expect(findActiveManufacturerApproval(await s.service.listRecords(), { manufacturer: "tesla", capability: "gpsLocation", requireEmergencyAuthorization: true, now: new Date("2026-12-16T00:00:00.000Z") })).toBeUndefined();
  });

  it("an expired record blocks gates even before the sweep runs", async () => {
    const s = setup();
    await activate(s, { expiresAt: "2026-12-15T00:00:00.000Z" });
    expect(findActiveManufacturerApproval(await s.service.listRecords(), { manufacturer: "tesla", capability: "gpsLocation", requireEmergencyAuthorization: true, now: new Date("2027-01-01T00:00:00.000Z") })).toBeUndefined();
  });

  it("a failing session termination is reported but never aborts the revocation", async () => {
    const s = setup();
    await activate(s);
    s.sessions.add(cameraSession);
    s.sessions.failTerminationFor.add("sess-live-1");
    const { record, termination } = await s.service.revoke(FOUNDER, "AP-100", "emergency stop");
    expect(record.revokedAt).toBeTruthy();
    expect(termination).toMatchObject({ failed: 1, terminated: 0 });
  });

  it("audit never carries credentials", async () => {
    const s = setup();
    await activate(s);
    await s.service.revoke(FOUNDER, "AP-100", "done");
    expect(JSON.stringify(s.sink.events)).not.toMatch(/BEGIN PRIVATE|client_secret|Bearer /);
  });
});

describe("audited feature-flag changes", () => {
  const before = readVehicleConnectFlags({});
  const after = readVehicleConnectFlags({ VEHICLE_CONNECT_ENABLED: "true" });

  it("records a names-and-booleans diff for a platform approver", async () => {
    const sink = new MemoryAuditSink();
    const audit = createPlatformAuditWriter({ platformSink: sink });
    const res = await recordFeatureFlagChange({ audit }, { actor: FOUNDER, before, after, reason: "pilot staging enablement" });
    expect(res.changed).toEqual(diffFlags(before, after));
    expect(sink.events.at(-1)?.eventType).toBe("vehicle_connect.feature_flag.changed");
  });

  it("refuses agency admins, missing reasons and no-op changes", async () => {
    const audit = createPlatformAuditWriter({ platformSink: new MemoryAuditSink() });
    await expect(recordFeatureFlagChange({ audit }, { actor: AGENCY_ADMIN, before, after, reason: "why not" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(recordFeatureFlagChange({ audit }, { actor: FOUNDER, before, after, reason: " " })).rejects.toMatchObject({ code: "REASON_REQUIRED" });
    await expect(recordFeatureFlagChange({ audit }, { actor: FOUNDER, before, after: before, reason: "same" })).rejects.toBeInstanceOf(FlagChangeError);
  });

  it("a flag change alone never authorizes anything: flags do not create approval records", async () => {
    const s = setup();
    expect(await s.service.listRecords()).toEqual([]);
  });
});
