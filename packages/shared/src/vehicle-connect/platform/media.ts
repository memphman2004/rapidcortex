/**
 * Vehicle Connect media security model (ADR-VC-005, Phase 1 decisions §9 and §13).
 *
 * - No application service reads uploaded bytes before a successful malware scan.
 * - The scan prerequisite is the real GuardDuty result `NO_THREATS_FOUND`.
 * - Every decision is bound to the exact S3 object version.
 * - Unknown, unsupported, failed or missing results fail closed.
 * - Initial release accepts EXTERIOR VIDEO ONLY: any audio track rejects the recording.
 */
import { z } from "zod";

export const VC_MEDIA_STATES = [
  "UPLOAD_PENDING",
  "UPLOADED",
  "SCAN_PENDING",
  "SCANNING",
  "SCAN_PASSED",
  "VALIDATION_PENDING",
  "AVAILABLE",
  "THREAT_DETECTED",
  "QUARANTINED",
  "SCAN_FAILED",
  "SCAN_UNSUPPORTED",
  "REJECTED",
] as const;
export type VehicleConnectMediaState = (typeof VC_MEDIA_STATES)[number];

const TRANSITIONS: Readonly<Record<VehicleConnectMediaState, readonly VehicleConnectMediaState[]>> = {
  UPLOAD_PENDING: ["UPLOADED", "REJECTED"],
  UPLOADED: ["SCAN_PENDING"],
  SCAN_PENDING: ["SCANNING", "SCAN_FAILED"],
  SCANNING: ["SCAN_PASSED", "THREAT_DETECTED", "SCAN_FAILED", "SCAN_UNSUPPORTED"],
  SCAN_PASSED: ["VALIDATION_PENDING"],
  VALIDATION_PENDING: ["AVAILABLE", "REJECTED"],
  THREAT_DETECTED: ["QUARANTINED"],
  SCAN_FAILED: ["SCAN_PENDING", "REJECTED"],
  SCAN_UNSUPPORTED: ["REJECTED"],
  AVAILABLE: [],
  QUARANTINED: [],
  REJECTED: [],
};

export const VC_MEDIA_TERMINAL_STATES: readonly VehicleConnectMediaState[] = ["AVAILABLE", "QUARANTINED", "REJECTED"];

export function canTransitionMedia(from: VehicleConnectMediaState, to: VehicleConnectMediaState): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertMediaTransition(from: VehicleConnectMediaState, to: VehicleConnectMediaState): void {
  if (!canTransitionMedia(from, to)) {
    throw new Error(`Illegal media transition ${from} -> ${to}`);
  }
}

/** Real GuardDuty Malware Protection for S3 result values. There is no generic "CLEAN". */
export const GUARDDUTY_SCAN_STATUSES = [
  "NO_THREATS_FOUND",
  "THREATS_FOUND",
  "UNSUPPORTED",
  "ACCESS_DENIED",
  "FAILED",
] as const;
export type GuardDutyScanStatus = (typeof GUARDDUTY_SCAN_STATUSES)[number];

export type VehicleConnectScanOutcome =
  | { state: "SCAN_PASSED" }
  | { state: "THREAT_DETECTED" }
  | { state: "SCAN_UNSUPPORTED"; reason: string }
  | { state: "SCAN_FAILED"; reason: string };

/** Maps a raw scan status. Missing, empty or unrecognized values fail closed. */
export function mapGuardDutyScanStatus(raw: unknown): VehicleConnectScanOutcome {
  if (typeof raw !== "string" || raw.trim() === "") {
    return { state: "SCAN_FAILED", reason: "SCAN_RESULT_MISSING" };
  }
  switch (raw) {
    case "NO_THREATS_FOUND":
      return { state: "SCAN_PASSED" };
    case "THREATS_FOUND":
      return { state: "THREAT_DETECTED" };
    case "UNSUPPORTED":
      return { state: "SCAN_UNSUPPORTED", reason: "SCAN_UNSUPPORTED" };
    case "ACCESS_DENIED":
      return { state: "SCAN_FAILED", reason: "SCAN_ACCESS_DENIED" };
    case "FAILED":
      return { state: "SCAN_FAILED", reason: "SCAN_FAILED" };
    default:
      return { state: "SCAN_FAILED", reason: "SCAN_RESULT_UNRECOGNIZED" };
  }
}

/** Identity of an exact stored object version. */
export const vehicleConnectObjectVersionRefSchema = z.object({
  bucket: z.string().min(3),
  key: z.string().min(1),
  versionId: z.string().min(1),
});
export type VehicleConnectObjectVersionRef = z.infer<typeof vehicleConnectObjectVersionRefSchema>;

export function sameObjectVersion(a: VehicleConnectObjectVersionRef, b: VehicleConnectObjectVersionRef): boolean {
  return a.bucket === b.bucket && a.key === b.key && a.versionId === b.versionId;
}

/** A scan result is only meaningful for the exact version it was produced for. */
export interface VehicleConnectScanRecord {
  version: VehicleConnectObjectVersionRef;
  rawStatus: string | null;
  scannedAt: string;
}

export const VC_ALLOWED_MEDIA_TYPES = [
  { contentType: "video/mp4", extensions: [".mp4", ".m4v"] },
  { contentType: "video/quicktime", extensions: [".mov"] },
] as const;

export const VC_MAX_UPLOAD_BYTES_DEFAULT = 2 * 1024 * 1024 * 1024; // 2 GiB, configurable per environment
export const VC_MAX_FILES_PER_REQUEST = 8;

/** Shown to participants BEFORE upload. */
export const VC_PERMITTED_MEDIA_NOTICE =
  "Share exterior video only: MP4 or MOV, video track only. Recordings that contain an audio track " +
  "(including in-cabin sound or conversations) cannot be accepted. Please export a video-only copy. " +
  "Do not include interior camera footage.";

export const vehicleConnectUploadDeclarationSchema = z
  .object({
    fileName: z.string().trim().min(1).max(255),
    contentType: z.string().trim().toLowerCase(),
    sizeBytes: z.number().int().positive(),
    /** Optional participant attestation; never trusted for security decisions. */
    declaredVideoOnly: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    const allowed = VC_ALLOWED_MEDIA_TYPES.find((t) => t.contentType === v.contentType);
    if (!allowed) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["contentType"], message: "UNSUPPORTED_CONTENT_TYPE" });
      return;
    }
    const lower = v.fileName.toLowerCase();
    if (!allowed.extensions.some((e) => lower.endsWith(e))) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["fileName"], message: "EXTENSION_CONTENT_TYPE_MISMATCH" });
    }
    if (/[\\/\0]/.test(v.fileName)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["fileName"], message: "INVALID_FILE_NAME" });
    }
  });
export type VehicleConnectUploadDeclaration = z.infer<typeof vehicleConnectUploadDeclarationSchema>;

export function validateUploadDeclaration(
  decl: unknown,
  maxBytes: number = VC_MAX_UPLOAD_BYTES_DEFAULT,
): { ok: true; value: VehicleConnectUploadDeclaration } | { ok: false; errors: string[] } {
  const parsed = vehicleConnectUploadDeclarationSchema.safeParse(decl);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((i) => i.message) };
  if (parsed.data.sizeBytes > maxBytes) return { ok: false, errors: ["FILE_TOO_LARGE"] };
  return { ok: true, value: parsed.data };
}

/** Facts extracted by the sandboxed post-scan inspector. Never produced before a passing scan. */
export interface VehicleConnectMediaInspectionReport {
  signatureOk: boolean;
  containerOk: boolean;
  videoCodecs: readonly string[];
  audioTrackCount: number;
  durationSeconds: number | null;
  sha256: string;
}

export const VC_SUPPORTED_VIDEO_CODECS: readonly string[] = ["h264", "hevc", "h265", "vp9", "av1"];
export const VC_MAX_DURATION_SECONDS_DEFAULT = 60 * 60;

export type VehicleConnectRejectionCode =
  | "FILE_SIGNATURE_INVALID"
  | "CONTAINER_INVALID"
  | "NO_VIDEO_TRACK"
  | "UNSUPPORTED_VIDEO_CODEC"
  | "AUDIO_TRACK_PRESENT"
  | "DURATION_INVALID"
  | "DURATION_EXCEEDS_LIMIT"
  | "HASH_INVALID";

export type VehicleConnectValidationDecision =
  | { eligible: true; sha256: string }
  | {
      eligible: false;
      code: VehicleConnectRejectionCode;
      /** Safe to show to the participant. Never contains scan or threat details. */
      participantMessage: string;
    };

const PARTICIPANT_MESSAGES: Readonly<Record<VehicleConnectRejectionCode, string>> = {
  FILE_SIGNATURE_INVALID: "We could not read this file as a video. Please export it again as MP4 or MOV.",
  CONTAINER_INVALID: "We could not process this recording. Please export it again as MP4 or MOV.",
  NO_VIDEO_TRACK: "This recording has no video. Please share an exterior video recording.",
  UNSUPPORTED_VIDEO_CODEC: "This video format is not supported yet. Please export it as an MP4 (H.264 or HEVC).",
  AUDIO_TRACK_PRESENT:
    "This recording includes an audio track. For privacy, only video-only exports are accepted. Please export a video-only copy and upload it again.",
  DURATION_INVALID: "We could not determine the length of this recording. Please export it again.",
  DURATION_EXCEEDS_LIMIT: "This recording is longer than the allowed limit. Please share a shorter clip.",
  HASH_INVALID: "We could not process this recording. Please try uploading it again.",
};

/** Pure eligibility decision from the inspector report. Order matters: privacy rule is explicit. */
export function evaluateInspectionReport(
  report: VehicleConnectMediaInspectionReport,
  maxDurationSeconds: number = VC_MAX_DURATION_SECONDS_DEFAULT,
): VehicleConnectValidationDecision {
  const reject = (code: VehicleConnectRejectionCode): VehicleConnectValidationDecision => ({
    eligible: false,
    code,
    participantMessage: PARTICIPANT_MESSAGES[code],
  });

  if (!report.signatureOk) return reject("FILE_SIGNATURE_INVALID");
  if (!report.containerOk) return reject("CONTAINER_INVALID");
  if (!/^[a-f0-9]{64}$/.test(report.sha256)) return reject("HASH_INVALID");
  if (report.videoCodecs.length === 0) return reject("NO_VIDEO_TRACK");
  if (!report.videoCodecs.every((c) => VC_SUPPORTED_VIDEO_CODECS.includes(c.toLowerCase()))) {
    return reject("UNSUPPORTED_VIDEO_CODEC");
  }
  if (report.audioTrackCount > 0) return reject("AUDIO_TRACK_PRESENT");
  if (report.durationSeconds === null || !Number.isFinite(report.durationSeconds) || report.durationSeconds <= 0) {
    return reject("DURATION_INVALID");
  }
  if (report.durationSeconds > maxDurationSeconds) return reject("DURATION_EXCEEDS_LIMIT");
  return { eligible: true, sha256: report.sha256 };
}

/** Approval of an exact version. AVAILABLE requires BOTH a passing scan and eligible validation for the SAME version. */
export interface VehicleConnectVersionApproval {
  version: VehicleConnectObjectVersionRef;
  scanStatus: GuardDutyScanStatus;
  sha256: string;
  validatedAt: string;
}

export function canMakeAvailable(params: {
  target: VehicleConnectObjectVersionRef;
  scan: VehicleConnectScanRecord | undefined;
  validation: { version: VehicleConnectObjectVersionRef; decision: VehicleConnectValidationDecision } | undefined;
}): { ok: true } | { ok: false; reason: string } {
  const { target, scan, validation } = params;
  if (!scan) return { ok: false, reason: "SCAN_RECORD_MISSING" };
  if (!sameObjectVersion(scan.version, target)) return { ok: false, reason: "SCAN_VERSION_MISMATCH" };
  if (mapGuardDutyScanStatus(scan.rawStatus).state !== "SCAN_PASSED") return { ok: false, reason: "SCAN_NOT_PASSED" };
  if (!validation) return { ok: false, reason: "VALIDATION_RECORD_MISSING" };
  if (!sameObjectVersion(validation.version, target)) return { ok: false, reason: "VALIDATION_VERSION_MISMATCH" };
  if (!validation.decision.eligible) return { ok: false, reason: "VALIDATION_REJECTED" };
  return { ok: true };
}
