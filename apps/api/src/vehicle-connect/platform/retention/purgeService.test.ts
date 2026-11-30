import { describe, expect, it } from "vitest";
import type { VehicleConnectRetentionCandidate, VehicleConnectRetentionConfig } from "rapid-cortex-shared/vehicle-connect/platform";
import { createPlatformAuditWriter } from "../audit/platformAuditWriter.js";
import { FixedClock, MemoryAuditSink, MemoryObjectStore, MemoryPurgeLedger, MemoryRetentionSource } from "../testing/inMemory.js";
import { runRetentionPurge } from "./purgeService.js";

const now = new Date("2026-06-30T00:00:00.000Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const v = (id: string) => ({ bucket: "vc-evidence-staging", key: `e/${id}`, versionId: `ver-${id}` });
const config: VehicleConnectRetentionConfig = {
  agencyEvidencePolicies: [{ agencyId: "ag1", retainDays: 30, objectLockMode: "GOVERNANCE", approvedBy: "records", approvedAt: "2026-01-01T00:00:00.000Z" }],
};

function setup(candidates: VehicleConnectRetentionCandidate[]) {
  const store = new MemoryObjectStore();
  for (const c of candidates) for (const ver of c.versions ?? []) store.put(ver, new Uint8Array([1]));
  const sink = new MemoryAuditSink();
  const source = new MemoryRetentionSource(candidates);
  const ledger = new MemoryPurgeLedger();
  const deps = { source, store, ledger, audit: createPlatformAuditWriter({ platformSink: sink }), config, clock: new FixedClock(now) };
  return { deps, store, sink, source, ledger };
}

const evidence = (id: string, over: Partial<VehicleConnectRetentionCandidate> = {}): VehicleConnectRetentionCandidate => ({ id, category: "accepted_evidence", createdAt: daysAgo(90), agencyId: "ag1", versions: [v(id)], ...over });

describe("retention purge service", () => {
  it("dry run reports but deletes nothing, writes no ledger or audit", async () => {
    const t = setup([evidence("e1")]);
    const r = await runRetentionPurge(t.deps, { dryRun: true });
    expect(r).toMatchObject({ dryRun: true, wouldDelete: 1, deleted: 0 });
    expect(t.store.deleted).toHaveLength(0);
    expect(t.ledger.entries.size).toBe(0);
    expect(t.sink.events).toHaveLength(0);
  });
  it("deletes explicit versions, removes the record, writes ledger and a deletion audit event", async () => {
    const t = setup([evidence("e1", { versions: [v("e1"), { ...v("e1"), versionId: "ver-e1-b" }] })]);
    t.store.put({ ...v("e1"), versionId: "ver-e1-b" }, new Uint8Array([2]));
    const r = await runRetentionPurge(t.deps, { dryRun: false });
    expect(r.deleted).toBe(1);
    expect(t.store.deleted).toHaveLength(2);
    expect(t.source.removed).toEqual(["e1"]);
    expect(t.ledger.entries.get("e1")?.outcome).toBe("purged");
    expect(t.sink.events.map((e) => e.eventType)).toEqual(["vehicle_connect.retention.purge"]);
  });
  it("is idempotent: a second run does not delete or double-audit", async () => {
    const t = setup([evidence("e1")]);
    await runRetentionPurge(t.deps, { dryRun: false });
    t.source.candidates = [evidence("e1")]; // stale metadata row resurfaces
    const second = await runRetentionPurge(t.deps, { dryRun: false });
    expect(second).toMatchObject({ deleted: 0, alreadyPurged: 1 });
    expect(t.sink.events).toHaveLength(1);
  });
  it("never deletes evidence for an agency without an explicit policy", async () => {
    const t = setup([evidence("e1", { agencyId: "ag-no-policy" })]);
    const r = await runRetentionPurge(t.deps, { dryRun: false });
    expect(r).toMatchObject({ deleted: 0, skipped: 1, skippedByReason: { NO_AGENCY_POLICY: 1 } });
    expect(t.store.deleted).toHaveLength(0);
  });
  it("legal hold (recorded or live) blocks deletion", async () => {
    const recorded = setup([evidence("e1", { legalHold: true })]);
    expect((await runRetentionPurge(recorded.deps, { dryRun: false })).skippedByReason).toEqual({ LEGAL_HOLD: 1 });
    const live = setup([evidence("e2")]);
    live.store.put(v("e2"), new Uint8Array([1]), { legalHold: "ON" });
    expect((await runRetentionPurge(live.deps, { dryRun: false })).skippedByReason).toEqual({ LEGAL_HOLD_LIVE: 1 });
    expect(live.store.deleted).toHaveLength(0);
  });
  it("live Object Lock retention blocks deletion even if the database says expired; unknown state blocks too", async () => {
    const locked = setup([evidence("e1")]);
    locked.store.put(v("e1"), new Uint8Array([1]), { retainUntil: new Date(now.getTime() + 86_400_000).toISOString(), mode: "GOVERNANCE" });
    expect((await runRetentionPurge(locked.deps, { dryRun: false })).skippedByReason).toEqual({ OBJECT_LOCK_LIVE: 1 });
    const unknown = setup([evidence("e2")]);
    unknown.store.put(v("e2"), new Uint8Array([1]), { legalHold: "UNKNOWN" });
    expect((await runRetentionPurge(unknown.deps, { dryRun: false })).skippedByReason).toEqual({ OBJECT_LOCK_UNVERIFIED: 1 });
    const throws = setup([evidence("e3")]);
    throws.store.getObjectLockState = async () => { throw new Error("denied"); };
    expect((await runRetentionPurge(throws.deps, { dryRun: false })).skippedByReason).toEqual({ OBJECT_LOCK_UNVERIFIED: 1 });
    expect(locked.store.deleted.length + unknown.store.deleted.length + throws.store.deleted.length).toBe(0);
  });
  it("reports failures, retries up to a bound, and audits failures", async () => {
    const t = setup([evidence("e1")]);
    t.store.failDeleteFor.add(`${v("e1").bucket}\u0000${v("e1").key}\u0000${v("e1").versionId}`);
    const first = await runRetentionPurge(t.deps, { dryRun: false, maxAttempts: 2 });
    expect(first).toMatchObject({ failed: 1, deleted: 0 });
    expect(t.source.removed).toHaveLength(0);
    const second = await runRetentionPurge(t.deps, { dryRun: false, maxAttempts: 2 });
    expect(second.failed).toBe(1);
    const third = await runRetentionPurge(t.deps, { dryRun: false, maxAttempts: 2 });
    expect(third.skippedByReason).toEqual({ MAX_ATTEMPTS_REACHED: 1 });
    expect(t.sink.events.every((e) => e.eventType === "vehicle_connect.retention.purge_failed")).toBe(true);
    // transient failure clears: allow deletes and raise the attempt ceiling → succeeds
    t.store.failDeleteFor.clear();
    const retry = await runRetentionPurge(t.deps, { dryRun: false, maxAttempts: 5 });
    expect(retry.deleted).toBe(1);
  });
  it("audit records are never purged", async () => {
    const t = setup([{ id: "a1", category: "audit_record", createdAt: daysAgo(9000) }]);
    expect((await runRetentionPurge(t.deps, { dryRun: false })).skippedByReason).toEqual({ AUDIT_RECORDS_NOT_PURGEABLE: 1 });
  });
  it("the object store port exposes no governance-bypass capability", () => {
    const store = new MemoryObjectStore();
    expect(Object.getOwnPropertyNames(Object.getPrototypeOf(store)).some((n) => /bypass/i.test(n))).toBe(false);
    expect(store.deleteVersion.length).toBe(1);
  });
});
