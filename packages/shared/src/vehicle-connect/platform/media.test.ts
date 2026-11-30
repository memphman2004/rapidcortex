import { describe, expect, it } from "vitest";
import {
  VC_MEDIA_STATES,
  VC_MEDIA_TERMINAL_STATES,
  canMakeAvailable,
  canTransitionMedia,
  evaluateInspectionReport,
  mapGuardDutyScanStatus,
  validateUploadDeclaration,
  type VehicleConnectMediaInspectionReport,
  type VehicleConnectMediaState,
} from "./index.js";

const v1 = { bucket: "ingest-b", key: "ingest/a/1", versionId: "ver-1" };
const v2 = { ...v1, versionId: "ver-2" };
const goodReport: VehicleConnectMediaInspectionReport = {
  signatureOk: true,
  containerOk: true,
  videoCodecs: ["h264"],
  audioTrackCount: 0,
  durationSeconds: 42,
  sha256: "b".repeat(64),
};

describe("scan result mapping (real GuardDuty values)", () => {
  it("only NO_THREATS_FOUND passes", () => {
    expect(mapGuardDutyScanStatus("NO_THREATS_FOUND")).toEqual({ state: "SCAN_PASSED" });
    expect(mapGuardDutyScanStatus("THREATS_FOUND").state).toBe("THREAT_DETECTED");
    expect(mapGuardDutyScanStatus("UNSUPPORTED").state).toBe("SCAN_UNSUPPORTED");
    expect(mapGuardDutyScanStatus("ACCESS_DENIED").state).toBe("SCAN_FAILED");
    expect(mapGuardDutyScanStatus("FAILED").state).toBe("SCAN_FAILED");
  });
  it.each([undefined, null, "", "CLEAN", "no_threats_found", "SKIPPED", 5, {}])("fails closed for %p", (raw) => {
    expect(mapGuardDutyScanStatus(raw).state).toBe("SCAN_FAILED");
  });
});

describe("media state machine", () => {
  it("terminal states are absorbing", () => {
    for (const t of VC_MEDIA_TERMINAL_STATES) {
      for (const to of VC_MEDIA_STATES) expect(canTransitionMedia(t, to)).toBe(false);
    }
  });
  it("AVAILABLE is reachable only via VALIDATION_PENDING", () => {
    const into = VC_MEDIA_STATES.filter((from: VehicleConnectMediaState) => canTransitionMedia(from, "AVAILABLE"));
    expect(into).toEqual(["VALIDATION_PENDING"]);
  });
  it("cannot skip the scan", () => {
    expect(canTransitionMedia("UPLOADED", "SCAN_PASSED")).toBe(false);
    expect(canTransitionMedia("UPLOADED", "VALIDATION_PENDING")).toBe(false);
    expect(canTransitionMedia("SCAN_PENDING", "SCAN_PASSED")).toBe(false);
    expect(canTransitionMedia("SCAN_PASSED", "AVAILABLE")).toBe(false);
  });
  it("a threat can only go to quarantine", () => {
    expect(VC_MEDIA_STATES.filter((to) => canTransitionMedia("THREAT_DETECTED", to))).toEqual(["QUARANTINED"]);
  });
});

describe("upload declarations (pre-upload metadata only)", () => {
  it("accepts mp4/mov within size", () => {
    expect(validateUploadDeclaration({ fileName: "clip.mp4", contentType: "video/mp4", sizeBytes: 1000 }).ok).toBe(true);
    expect(validateUploadDeclaration({ fileName: "CLIP.MOV", contentType: "video/quicktime", sizeBytes: 1000 }).ok).toBe(true);
  });
  it("rejects wrong type, mismatch, oversize, path tricks", () => {
    expect(validateUploadDeclaration({ fileName: "a.exe", contentType: "application/octet-stream", sizeBytes: 5 }).ok).toBe(false);
    expect(validateUploadDeclaration({ fileName: "a.mov", contentType: "video/mp4", sizeBytes: 5 }).ok).toBe(false);
    expect(validateUploadDeclaration({ fileName: "a.mp4", contentType: "video/mp4", sizeBytes: 11 }, 10)).toEqual({ ok: false, errors: ["FILE_TOO_LARGE"] });
    expect(validateUploadDeclaration({ fileName: "../a.mp4", contentType: "video/mp4", sizeBytes: 5 }).ok).toBe(false);
  });
});

describe("post-scan inspection decision", () => {
  it("accepts a video-only recording", () => {
    expect(evaluateInspectionReport(goodReport)).toEqual({ eligible: true, sha256: goodReport.sha256 });
  });
  it("rejects ANY audio track with a participant message asking for video-only export", () => {
    const d = evaluateInspectionReport({ ...goodReport, audioTrackCount: 1 });
    expect(d).toMatchObject({ eligible: false, code: "AUDIO_TRACK_PRESENT" });
    expect(!d.eligible && d.participantMessage).toMatch(/video-only/i);
  });
  it.each([
    [{ signatureOk: false }, "FILE_SIGNATURE_INVALID"],
    [{ containerOk: false }, "CONTAINER_INVALID"],
    [{ videoCodecs: [] }, "NO_VIDEO_TRACK"],
    [{ videoCodecs: ["prores"] }, "UNSUPPORTED_VIDEO_CODEC"],
    [{ durationSeconds: null }, "DURATION_INVALID"],
    [{ durationSeconds: 99999 }, "DURATION_EXCEEDS_LIMIT"],
    [{ sha256: "xyz" }, "HASH_INVALID"],
  ])("rejects %j as %s", (over, code) => {
    expect(evaluateInspectionReport({ ...goodReport, ...over } as VehicleConnectMediaInspectionReport)).toMatchObject({ eligible: false, code });
  });
  it("never leaks scan or threat detail in participant messages", () => {
    const d = evaluateInspectionReport({ ...goodReport, containerOk: false });
    expect(!d.eligible && /threat|malware|virus|guardduty/i.test(d.participantMessage)).toBe(false);
  });
});

describe("AVAILABLE requires clean scan + eligible validation for the SAME version", () => {
  const scan = (v = v1, rawStatus: string | null = "NO_THREATS_FOUND") => ({ version: v, rawStatus, scannedAt: "2026-01-01T00:00:00.000Z" });
  const validation = (v = v1, eligible = true) => ({
    version: v,
    decision: eligible ? ({ eligible: true, sha256: "b".repeat(64) } as const) : ({ eligible: false, code: "AUDIO_TRACK_PRESENT", participantMessage: "x" } as const),
  });
  it("passes when both exist for the same version", () => {
    expect(canMakeAvailable({ target: v1, scan: scan(), validation: validation() })).toEqual({ ok: true });
  });
  it("fails for missing, mismatched, unclean or rejected records", () => {
    expect(canMakeAvailable({ target: v1, scan: undefined, validation: validation() })).toMatchObject({ reason: "SCAN_RECORD_MISSING" });
    expect(canMakeAvailable({ target: v1, scan: scan(v2), validation: validation() })).toMatchObject({ reason: "SCAN_VERSION_MISMATCH" });
    expect(canMakeAvailable({ target: v1, scan: scan(v1, "THREATS_FOUND"), validation: validation() })).toMatchObject({ reason: "SCAN_NOT_PASSED" });
    expect(canMakeAvailable({ target: v1, scan: scan(v1, null), validation: validation() })).toMatchObject({ reason: "SCAN_NOT_PASSED" });
    expect(canMakeAvailable({ target: v1, scan: scan(), validation: undefined })).toMatchObject({ reason: "VALIDATION_RECORD_MISSING" });
    expect(canMakeAvailable({ target: v1, scan: scan(), validation: validation(v2) })).toMatchObject({ reason: "VALIDATION_VERSION_MISMATCH" });
    expect(canMakeAvailable({ target: v1, scan: scan(), validation: validation(v1, false) })).toMatchObject({ reason: "VALIDATION_REJECTED" });
  });
});
