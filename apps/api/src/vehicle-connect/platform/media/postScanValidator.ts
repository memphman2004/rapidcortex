/**
 * Post-scan media validation (Phase 1 decisions §9 and §13).
 *
 * Invariants enforced here:
 *  1. NO uploaded bytes are read (streamed, inspected, hashed) before a passing scan for the EXACT version.
 *  2. Unknown/missing/failed/unsupported scan results fail closed.
 *  3. The authoritative SHA-256 is computed by streaming the exact object version, never from an S3 multipart checksum.
 *  4. Recordings containing any audio track are rejected; the audio-bearing original is never promoted.
 *  5. All state changes are conditional transitions bound to the exact version.
 */
import { createHash } from "node:crypto";
import {
  VC_PLATFORM_AUDIT_EVENT_TYPES,
  assertMediaTransition,
  canMakeAvailable,
  evaluateInspectionReport,
  mapGuardDutyScanStatus,
  sameObjectVersion,
  type VehicleConnectMediaState,
  type VehicleConnectValidationDecision,
} from "rapid-cortex-shared/vehicle-connect/platform";
import type { MediaInspectorPort, MediaRecord, MediaRecordStore, ObjectStorePort, ScanResultPort } from "../ports.js";
import type { PlatformAuditWriter } from "../audit/platformAuditWriter.js";

export interface PostScanValidatorDeps {
  records: MediaRecordStore;
  scans: ScanResultPort;
  store: ObjectStorePort;
  inspector: MediaInspectorPort;
  audit: PlatformAuditWriter;
  /** Destination for accepted evidence (dedicated Object Lock bucket). */
  evidenceBucket: string;
  quarantineBucket: string;
  maxDurationSeconds?: number;
}

export type ValidateOutcome =
  | { finalState: VehicleConnectMediaState; promoted?: undefined; participantMessage?: string; reason: string }
  | { finalState: "AVAILABLE"; promoted: { bucket: string; key: string; versionId: string }; sha256: string; reason: "PROMOTED" };

/** Streams the exact object version and computes the authoritative SHA-256 without buffering the file. */
export async function streamSha256(stream: AsyncIterable<Uint8Array>): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of stream) hash.update(chunk);
  return hash.digest("hex");
}

async function move(deps: PostScanValidatorDeps, id: string, from: VehicleConnectMediaState, to: VehicleConnectMediaState, patch: Partial<MediaRecord> = {}): Promise<boolean> {
  assertMediaTransition(from, to);
  return deps.records.transition(id, from, to, patch);
}

/**
 * Entry point invoked when a scan result for a media record is available.
 * The record must be in SCANNING (the scan-result consumer moves SCAN_PENDING → SCANNING).
 */
export async function validateScannedMedia(deps: PostScanValidatorDeps, evidenceId: string): Promise<ValidateOutcome> {
  const record = await deps.records.get(evidenceId);
  if (!record) return { finalState: "REJECTED", reason: "RECORD_NOT_FOUND" };
  if (record.state !== "SCANNING") return { finalState: record.state, reason: "NOT_IN_SCANNING_STATE" };

  const actor = { type: "system" as const, id: "system:vehicle-connect-media-validation" };
  const base = { correlationId: record.correlationId, agencyId: record.agencyId };

  // 1. Scan result for the exact version. No bytes are touched in this block.
  let scan: Awaited<ReturnType<ScanResultPort["getScanResult"]>>;
  try {
    scan = await deps.scans.getScanResult(record.version);
  } catch {
    scan = undefined;
  }
  // A result recorded for a different version is not a result for this one.
  const versionBound = scan !== undefined && sameObjectVersion(scan.version, record.version);
  const outcome = versionBound ? mapGuardDutyScanStatus(scan?.rawStatus ?? null) : mapGuardDutyScanStatus(null);

  await deps.audit.record({
    ...base,
    eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.MEDIA_SCAN_RESULT,
    actor,
    outcome: outcome.state === "SCAN_PASSED" ? "success" : "denied",
    details: { evidenceId, scanState: outcome.state, versionId: record.version.versionId },
  });

  if (outcome.state === "THREAT_DETECTED") {
    await move(deps, evidenceId, "SCANNING", "THREAT_DETECTED");
    // Preserve the exact infected version in the isolated quarantine bucket, then remove it from ingest.
    await deps.store.copyVersion(record.version, deps.quarantineBucket, `quarantine/${evidenceId}`);
    await deps.store.deleteVersion(record.version);
    await move(deps, evidenceId, "THREAT_DETECTED", "QUARANTINED");
    return { finalState: "QUARANTINED", reason: "THREAT_DETECTED" };
  }
  if (outcome.state === "SCAN_FAILED" || outcome.state === "SCAN_UNSUPPORTED") {
    await move(deps, evidenceId, "SCANNING", outcome.state, { rejectionCode: outcome.reason });
    return { finalState: outcome.state, reason: outcome.reason };
  }

  // 2. Scan passed for this exact version. Only now may bytes be read.
  await move(deps, evidenceId, "SCANNING", "SCAN_PASSED");
  await move(deps, evidenceId, "SCAN_PASSED", "VALIDATION_PENDING");

  let decision: VehicleConnectValidationDecision;
  let sha256 = "";
  try {
    sha256 = await streamSha256(await deps.store.getVersionStream(record.version));
    const inspected = await deps.inspector.inspect(record.version);
    decision = evaluateInspectionReport({ ...inspected, sha256 }, deps.maxDurationSeconds);
  } catch {
    // Inspection errors are not accepted media. Reject without exposing detail.
    await move(deps, evidenceId, "VALIDATION_PENDING", "REJECTED", { rejectionCode: "INSPECTION_FAILED" });
    await deps.audit.record({ ...base, eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.MEDIA_VALIDATED, actor, outcome: "failure", details: { evidenceId, code: "INSPECTION_FAILED" } });
    return { finalState: "REJECTED", reason: "INSPECTION_FAILED", participantMessage: "We could not process this recording. Please try uploading it again." };
  }

  await deps.audit.record({
    ...base,
    eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.MEDIA_VALIDATED,
    actor,
    outcome: decision.eligible ? "success" : "denied",
    details: { evidenceId, versionId: record.version.versionId, code: decision.eligible ? "ELIGIBLE" : decision.code },
  });

  if (!decision.eligible) {
    // The original (e.g. audio-bearing) file is NOT promoted. The retention service deletes the rejected upload.
    await move(deps, evidenceId, "VALIDATION_PENDING", "REJECTED", { rejectionCode: decision.code, sha256 });
    return { finalState: "REJECTED", reason: decision.code, participantMessage: decision.participantMessage };
  }

  const gate = canMakeAvailable({
    target: record.version,
    scan: scan ? { version: scan.version, rawStatus: scan.rawStatus, scannedAt: scan.scannedAt } : undefined,
    validation: { version: record.version, decision },
  });
  if (!gate.ok) {
    await move(deps, evidenceId, "VALIDATION_PENDING", "REJECTED", { rejectionCode: gate.reason });
    return { finalState: "REJECTED", reason: gate.reason };
  }

  // 3. Promote the exact approved version (unaltered original) to the evidence bucket.
  const promoted = await deps.store.copyVersion(record.version, deps.evidenceBucket, `evidence/${record.agencyId ?? "platform"}/${evidenceId}`);
  const ok = await move(deps, evidenceId, "VALIDATION_PENDING", "AVAILABLE", { sha256, version: promoted });
  if (!ok) return { finalState: "REJECTED", reason: "CONCURRENT_STATE_CHANGE" };
  await deps.audit.record({
    ...base,
    eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.EVIDENCE_PROMOTED,
    actor,
    outcome: "success",
    details: { evidenceId, sha256, bucket: promoted.bucket },
  });
  return { finalState: "AVAILABLE", promoted, sha256, reason: "PROMOTED" };
}
