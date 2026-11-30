import { describe, expect, it } from "vitest";
import type { VehicleConnectMediaInspectionReport } from "rapid-cortex-shared/vehicle-connect/platform";
import { createPlatformAuditWriter } from "../audit/platformAuditWriter.js";
import { FixedClock, MemoryAuditSink, MemoryMediaRecords, MemoryObjectStore, MemoryScanResults, StubInspector, sha256Hex } from "../testing/inMemory.js";
import { streamSha256, validateScannedMedia as validate, type PostScanValidatorDeps, type ValidateOutcome } from "./postScanValidator.js";

interface LooseOutcome { finalState: string; reason: string; sha256?: string; participantMessage?: string; promoted?: { bucket: string; key: string; versionId: string } }
const validateScannedMedia = async (deps: PostScanValidatorDeps, id: string): Promise<LooseOutcome> => (await validate(deps, id)) as ValidateOutcome as unknown as LooseOutcome;

const ingest = { bucket: "vc-ingest-staging", key: "ingest/ag1/req1/ev1/0", versionId: "ver-1" };
const otherVersion = { ...ingest, versionId: "ver-OTHER" };
const bytes = new TextEncoder().encode("pretend this is an mp4 file body");

function setup(inspect: Omit<VehicleConnectMediaInspectionReport, "sha256"> | "throw" = { signatureOk: true, containerOk: true, videoCodecs: ["h264"], audioTrackCount: 0, durationSeconds: 30 }) {
  const store = new MemoryObjectStore();
  store.put(ingest, bytes);
  const scans = new MemoryScanResults();
  const records = new MemoryMediaRecords();
  records.records.set("ev1", { evidenceId: "ev1", agencyId: "ag1", participantId: "p1", state: "SCANNING", version: ingest, correlationId: "vc-corr-0001" });
  const sink = new MemoryAuditSink();
  const inspector = new StubInspector(inspect === "throw" ? (undefined as never) : inspect);
  if (inspect === "throw") inspector.inspect = async () => { throw new Error("boom"); };
  const deps: PostScanValidatorDeps = {
    records,
    scans,
    store,
    inspector,
    audit: createPlatformAuditWriter({ platformSink: sink, clock: new FixedClock(new Date("2026-06-01T00:00:00Z")) }),
    evidenceBucket: "vc-evidence-staging",
    quarantineBucket: "vc-quarantine-staging",
  };
  return { deps, store, scans, records, sink, inspector };
}

describe("no bytes before a passing scan", () => {
  it.each([
    ["missing result", undefined],
    ["null status", null],
    ["unrecognized status", "CLEAN"],
    ["FAILED", "FAILED"],
    ["ACCESS_DENIED", "ACCESS_DENIED"],
    ["UNSUPPORTED", "UNSUPPORTED"],
  ])("%s fails closed without reading, inspecting or promoting", async (_n, status) => {
    const t = setup();
    if (status !== undefined) t.scans.set(ingest, status);
    const out = await validateScannedMedia(t.deps, "ev1");
    expect(["SCAN_FAILED", "SCAN_UNSUPPORTED"]).toContain(out.finalState);
    expect(t.store.streamReads).toHaveLength(0);
    expect(t.inspector.calls).toBe(0);
    expect([...t.store.objects.keys()].some((k) => k.includes("evidence"))).toBe(false);
  });
  it("a scan recorded for a DIFFERENT version is not a result for this one", async () => {
    const t = setup();
    t.scans.set(ingest, "NO_THREATS_FOUND", "2026-06-01T00:00:00.000Z", otherVersion);
    const out = await validateScannedMedia(t.deps, "ev1");
    expect(out.finalState).toBe("SCAN_FAILED");
    expect(t.store.streamReads).toHaveLength(0);
  });
  it("threats are quarantined from the exact version and removed from ingest, still without reading bytes", async () => {
    const t = setup();
    t.scans.set(ingest, "THREATS_FOUND");
    const out = await validateScannedMedia(t.deps, "ev1");
    expect(out.finalState).toBe("QUARANTINED");
    expect(t.store.streamReads).toHaveLength(0);
    expect(t.store.has(ingest)).toBe(false);
    expect([...t.store.objects.keys()].some((k) => k.startsWith("vc-quarantine-staging"))).toBe(true);
  });
});

describe("post-scan validation", () => {
  it("accepts video-only media, computes the authoritative SHA-256 by streaming the exact version, and promotes the unaltered original", async () => {
    const t = setup();
    t.scans.set(ingest, "NO_THREATS_FOUND");
    const out = await validateScannedMedia(t.deps, "ev1");
    expect(out.finalState).toBe("AVAILABLE");
    if (out.finalState !== "AVAILABLE" || !out.promoted) throw new Error("unreachable");
    expect(out.sha256).toBe(sha256Hex(bytes));
    expect(t.store.streamReads).toEqual([`${ingest.bucket}\u0000${ingest.key}\u0000${ingest.versionId}`]);
    expect(out.promoted.bucket).toBe("vc-evidence-staging");
    expect(t.records.records.get("ev1")?.state).toBe("AVAILABLE");
    const types = t.sink.events.map((e) => e.eventType);
    expect(types).toEqual(expect.arrayContaining(["vehicle_connect.media.scan_result", "vehicle_connect.media.validated", "vehicle_connect.evidence.promoted"]));
  });
  it("rejects recordings with an audio track: not promoted, participant told to export video-only", async () => {
    const t = setup({ signatureOk: true, containerOk: true, videoCodecs: ["h264"], audioTrackCount: 1, durationSeconds: 30 });
    t.scans.set(ingest, "NO_THREATS_FOUND");
    const out = await validateScannedMedia(t.deps, "ev1");
    expect(out.finalState).toBe("REJECTED");
    expect(out.reason).toBe("AUDIO_TRACK_PRESENT");
    expect(out.participantMessage).toMatch(/video-only/i);
    expect([...t.store.objects.keys()].some((k) => k.startsWith("vc-evidence-staging"))).toBe(false);
    expect(t.records.records.get("ev1")).toMatchObject({ state: "REJECTED", rejectionCode: "AUDIO_TRACK_PRESENT" });
  });
  it("rejects when inspection errors without exposing detail", async () => {
    const t = setup("throw");
    t.scans.set(ingest, "NO_THREATS_FOUND");
    const out = await validateScannedMedia(t.deps, "ev1");
    expect(out).toMatchObject({ finalState: "REJECTED", reason: "INSPECTION_FAILED" });
    expect(JSON.stringify(out)).not.toMatch(/boom/);
  });
  it("is a no-op unless the record is SCANNING (no double processing)", async () => {
    const t = setup();
    t.scans.set(ingest, "NO_THREATS_FOUND");
    await validateScannedMedia(t.deps, "ev1");
    const again = await validateScannedMedia(t.deps, "ev1");
    expect(again.reason).toBe("NOT_IN_SCANNING_STATE");
    expect(t.store.streamReads).toHaveLength(1);
  });
  it("hashing streams chunk by chunk", async () => {
    async function* chunks() { yield new Uint8Array([1, 2]); yield new Uint8Array([3]); }
    expect(await streamSha256(chunks())).toBe(sha256Hex(new Uint8Array([1, 2, 3])));
  });
});
