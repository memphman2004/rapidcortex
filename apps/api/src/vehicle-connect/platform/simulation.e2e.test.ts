/**
 * Simulated end-to-end flow (no AWS, no manufacturer, no real messaging):
 * upload → simulated GuardDuty result → post-scan validation → AVAILABLE → retention.
 * Proves the Phase 1 services compose and that the lifecycle gates hold across them.
 */
import { describe, expect, it } from "vitest";
import { type VehicleConnectRetentionCandidate, type VehicleConnectRetentionConfig } from "rapid-cortex-shared/vehicle-connect/platform";
import { createPlatformAuditWriter } from "./audit/platformAuditWriter.js";
import { validateScannedMedia } from "./media/postScanValidator.js";
import { runRetentionPurge } from "./retention/purgeService.js";
import { FixedClock, MemoryAuditSink, MemoryMediaRecords, MemoryObjectStore, MemoryPurgeLedger, MemoryRetentionSource, MemoryScanResults, StubInspector } from "./testing/inMemory.js";

const ingest = { bucket: "vc-ingest-staging", key: "ingest/ag1/req1/ev1/0", versionId: "v-1" };
const bytes = new TextEncoder().encode("synthetic exterior video bytes");
const config: VehicleConnectRetentionConfig = {
  agencyEvidencePolicies: [{ agencyId: "ag1", retainDays: 30, objectLockMode: "GOVERNANCE", approvedBy: "records-officer", approvedAt: "2026-01-01T00:00:00.000Z" }],
};

function world(audioTracks = 0) {
  const store = new MemoryObjectStore();
  store.put(ingest, bytes);
  const scans = new MemoryScanResults();
  const records = new MemoryMediaRecords();
  records.records.set("ev1", { evidenceId: "ev1", agencyId: "ag1", participantId: "p1", state: "SCANNING", version: ingest, correlationId: "vc-corr-e2e-0001" });
  const sink = new MemoryAuditSink();
  const audit = createPlatformAuditWriter({ platformSink: sink });
  const inspector = new StubInspector({ signatureOk: true, containerOk: true, videoCodecs: ["h264"], audioTrackCount: audioTracks, durationSeconds: 20 });
  const deps = { records, scans, store, inspector, audit, evidenceBucket: "vc-evidence-staging", quarantineBucket: "vc-quarantine-staging" };
  return { store, scans, records, sink, audit, deps };
}

describe("simulated lifecycle", () => {
  it("clean video-only upload becomes AVAILABLE, then is purged only after the agency's retention period and live lock checks", async () => {
    const w = world();
    w.scans.set(ingest, "NO_THREATS_FOUND");
    const out = await validateScannedMedia(w.deps, "ev1");
    expect(out.finalState).toBe("AVAILABLE");
    if (out.finalState !== "AVAILABLE") throw new Error("unreachable");
    expect(w.records.records.get("ev1")?.state).toBe("AVAILABLE");

    const uploadedAt = new Date("2026-06-01T00:00:00.000Z");
    const candidate = (): VehicleConnectRetentionCandidate => ({ id: "ev1", category: "accepted_evidence", createdAt: uploadedAt.toISOString(), agencyId: "ag1", versions: [out.promoted] });
    const source = new MemoryRetentionSource([candidate()]);
    const base = { source, store: w.store, ledger: new MemoryPurgeLedger(), audit: w.audit, config };

    // Day 10: not yet eligible.
    const early = await runRetentionPurge({ ...base, clock: new FixedClock(new Date("2026-06-11T00:00:00.000Z")) }, { dryRun: false });
    expect(early.deleted).toBe(0);
    expect(w.store.deleted).toHaveLength(0);

    // Day 31 with a live legal hold on the version: skipped.
    w.store.put(out.promoted, bytes, { legalHold: "ON" });
    const held = await runRetentionPurge({ ...base, clock: new FixedClock(new Date("2026-07-02T00:00:00.000Z")) }, { dryRun: false });
    expect(held.skippedByReason).toEqual({ LEGAL_HOLD_LIVE: 1 });
    expect(w.store.deleted).toHaveLength(0);

    // Hold released: dry run reports, real run deletes the exact version.
    w.store.put(out.promoted, bytes);
    const dry = await runRetentionPurge({ ...base, clock: new FixedClock(new Date("2026-07-02T00:00:00.000Z")) }, { dryRun: true });
    expect(dry.wouldDelete).toBe(1);
    const real = await runRetentionPurge({ ...base, clock: new FixedClock(new Date("2026-07-02T00:00:00.000Z")) }, { dryRun: false });
    expect(real.deleted).toBe(1);
    expect(w.store.deleted).toContain(`${out.promoted.bucket}\u0000${out.promoted.key}\u0000${out.promoted.versionId}`);
  });

  it("audio-bearing upload is rejected and never reaches AVAILABLE or the evidence bucket", async () => {
    const w = world(1);
    w.scans.set(ingest, "NO_THREATS_FOUND");
    const out = await validateScannedMedia(w.deps, "ev1");
    expect(out.finalState).toBe("REJECTED");
    expect(w.records.records.get("ev1")).toMatchObject({ state: "REJECTED", rejectionCode: "AUDIO_TRACK_PRESENT" });
    expect([...w.store.objects.keys()].some((k) => k.startsWith("vc-evidence-staging"))).toBe(false);
  });

  it("threat result is quarantined and the evidence bucket stays empty", async () => {
    const w = world();
    w.scans.set(ingest, "THREATS_FOUND");
    const out = await validateScannedMedia(w.deps, "ev1");
    expect(out.finalState).toBe("QUARANTINED");
    expect(w.store.streamReads).toHaveLength(0);
    expect([...w.store.objects.keys()].some((k) => k.startsWith("vc-evidence-staging"))).toBe(false);
  });

  it("every lifecycle step is audited without leaking bytes or tokens", async () => {
    const w = world();
    w.scans.set(ingest, "NO_THREATS_FOUND");
    await validateScannedMedia(w.deps, "ev1");
    expect(w.sink.events.length).toBeGreaterThanOrEqual(3);
    const text = JSON.stringify(w.sink.events);
    expect(text).not.toMatch(/synthetic exterior video bytes|eyJ|BEGIN .*KEY/);
  });
});
