/**
 * Ports (interfaces) for the Vehicle Connect platform services. Services depend only on these, so they
 * are testable with in-memory fakes and can later be bound to DynamoDB / S3 / GuardDuty adapters.
 */
import type {
  VehicleConnectMediaInspectionReport,
  VehicleConnectMediaState,
  VehicleConnectObjectVersionRef,
  VehicleConnectPlatformAuditEvent,
  VehicleConnectRetentionCandidate,
} from "rapid-cortex-shared/vehicle-connect/platform";

export interface Clock {
  now(): Date;
}
export const systemClock: Clock = { now: () => new Date() };

export interface AuditSinkPort {
  put(event: VehicleConnectPlatformAuditEvent): Promise<void>;
}

/** Agency-scoped audit infrastructure receives only the correlation-id projection. */
export interface AgencyAuditPort {
  put(projection: {
    eventType: string;
    occurredAt: string;
    correlationId: string;
    agencyId: string;
    outcome: string;
  }): Promise<void>;
}

export type LegalHoldState = "ON" | "OFF" | "UNKNOWN";
export interface ObjectLockState {
  legalHold: LegalHoldState;
  /** ISO retain-until, null when no retention, "UNKNOWN" when it could not be verified. */
  retainUntil: string | null | "UNKNOWN";
  mode: "GOVERNANCE" | "COMPLIANCE" | null;
}

/** Object storage port. There is deliberately NO governance-bypass option anywhere on this port. */
export interface ObjectStorePort {
  /** Streams an exact object version. MUST only be called after a passing malware scan. */
  getVersionStream(ref: VehicleConnectObjectVersionRef): Promise<AsyncIterable<Uint8Array>>;
  getObjectLockState(ref: VehicleConnectObjectVersionRef): Promise<ObjectLockState>;
  /** Deletes one explicit version. Missing versions must resolve (idempotent). */
  deleteVersion(ref: VehicleConnectObjectVersionRef): Promise<void>;
  copyVersion(source: VehicleConnectObjectVersionRef, destinationBucket: string, destinationKey: string): Promise<VehicleConnectObjectVersionRef>;
}

export interface ScanResultPort {
  /**
   * Raw GuardDuty status plus the version the result was produced for, or undefined if none is recorded.
   * Callers MUST compare `version` with the version they intend to use.
   */
  getScanResult(ref: VehicleConnectObjectVersionRef): Promise<{ version: VehicleConnectObjectVersionRef; rawStatus: string | null; scannedAt: string } | undefined>;
}

/** Sandboxed inspector (restricted IAM/network/resources). Invoked only after a passing scan. */
export interface MediaInspectorPort {
  inspect(ref: VehicleConnectObjectVersionRef): Promise<Omit<VehicleConnectMediaInspectionReport, "sha256">>;
}

export interface MediaRecord {
  evidenceId: string;
  agencyId?: string;
  participantId: string;
  state: VehicleConnectMediaState;
  /** The version the participant uploaded. All decisions bind to it. */
  version: VehicleConnectObjectVersionRef;
  sha256?: string;
  rejectionCode?: string;
  correlationId: string;
}

export interface MediaRecordStore {
  get(evidenceId: string): Promise<MediaRecord | undefined>;
  /** Conditional transition: succeeds only when the current state equals `from`. */
  transition(evidenceId: string, from: VehicleConnectMediaState, to: VehicleConnectMediaState, patch?: Partial<MediaRecord>): Promise<boolean>;
}

export interface RetentionCandidateSource {
  list(limit: number): Promise<VehicleConnectRetentionCandidate[]>;
  /** Removes the metadata row after S3 versions are gone. Must be idempotent. */
  removeRecord(candidate: VehicleConnectRetentionCandidate): Promise<void>;
}

export interface PurgeLedger {
  get(candidateId: string): Promise<{ outcome: "purged"; at: string } | { outcome: "failed"; attempts: number; at: string } | undefined>;
  markPurged(candidateId: string, at: string): Promise<void>;
  markFailed(candidateId: string, attempts: number, at: string): Promise<void>;
}
