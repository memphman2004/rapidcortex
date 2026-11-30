/** In-memory fakes for local development and automated tests. NEVER bound in production-class stages. */
import { createHash } from "node:crypto";
import type {
  VehicleConnectManufacturerApprovalProposal,
  VehicleConnectManufacturerApprovalRecord,
  VehicleConnectObjectVersionRef,
  VehicleConnectPlatformAuditEvent,
  VehicleConnectRetentionCandidate,
} from "rapid-cortex-shared/vehicle-connect/platform";
import type { ApprovalStorePort, ManufacturerSessionRef, ManufacturerSessionRegistryPort } from "../approvals/manufacturerApprovalService.js";
import type {
  AgencyAuditPort,
  AuditSinkPort,
  Clock,
  MediaInspectorPort,
  MediaRecord,
  MediaRecordStore,
  ObjectLockState,
  ObjectStorePort,
  PurgeLedger,
  RetentionCandidateSource,
  ScanResultPort,
} from "../ports.js";

export class FixedClock implements Clock {
  constructor(private current: Date) {}
  now(): Date {
    return this.current;
  }
  set(d: Date): void {
    this.current = d;
  }
}

export class MemoryAuditSink implements AuditSinkPort {
  readonly events: VehicleConnectPlatformAuditEvent[] = [];
  async put(event: VehicleConnectPlatformAuditEvent): Promise<void> {
    this.events.push(event);
  }
}

export class MemoryAgencyAudit implements AgencyAuditPort {
  readonly projections: Array<Parameters<AgencyAuditPort["put"]>[0]> = [];
  async put(p: Parameters<AgencyAuditPort["put"]>[0]): Promise<void> {
    this.projections.push(p);
  }
}

const refKey = (r: VehicleConnectObjectVersionRef) => `${r.bucket}\u0000${r.key}\u0000${r.versionId}`;

interface StoredObject {
  bytes: Uint8Array;
  lock: ObjectLockState;
}

export class MemoryObjectStore implements ObjectStorePort {
  readonly objects = new Map<string, StoredObject>();
  readonly streamReads: string[] = [];
  readonly deleted: string[] = [];
  failDeleteFor = new Set<string>();

  put(ref: VehicleConnectObjectVersionRef, bytes: Uint8Array, lock?: Partial<ObjectLockState>): void {
    this.objects.set(refKey(ref), { bytes, lock: { legalHold: "OFF", retainUntil: null, mode: null, ...lock } });
  }
  has(ref: VehicleConnectObjectVersionRef): boolean {
    return this.objects.has(refKey(ref));
  }
  async getVersionStream(ref: VehicleConnectObjectVersionRef): Promise<AsyncIterable<Uint8Array>> {
    this.streamReads.push(refKey(ref));
    const obj = this.objects.get(refKey(ref));
    if (!obj) throw new Error("NoSuchVersion");
    const bytes = obj.bytes;
    return (async function* () {
      // Emit in small chunks to prove hashing is streaming-capable.
      for (let i = 0; i < bytes.length; i += 4) yield bytes.subarray(i, i + 4);
    })();
  }
  async getObjectLockState(ref: VehicleConnectObjectVersionRef): Promise<ObjectLockState> {
    const obj = this.objects.get(refKey(ref));
    // A missing version has nothing to protect; report neutral state so deletes stay idempotent.
    return obj ? obj.lock : { legalHold: "OFF", retainUntil: null, mode: null };
  }
  async deleteVersion(ref: VehicleConnectObjectVersionRef): Promise<void> {
    if (this.failDeleteFor.has(refKey(ref))) throw new Error("transient delete failure");
    this.deleted.push(refKey(ref));
    this.objects.delete(refKey(ref));
  }
  async copyVersion(source: VehicleConnectObjectVersionRef, destinationBucket: string, destinationKey: string): Promise<VehicleConnectObjectVersionRef> {
    const obj = this.objects.get(refKey(source));
    if (!obj) throw new Error("NoSuchVersion");
    const dest = { bucket: destinationBucket, key: destinationKey, versionId: `copy-${this.objects.size + 1}` };
    this.put(dest, obj.bytes);
    return dest;
  }
}

export class MemoryScanResults implements ScanResultPort {
  private readonly results = new Map<string, { version: VehicleConnectObjectVersionRef; rawStatus: string | null; scannedAt: string }>();
  /** `resultVersion` lets tests simulate a result recorded for a DIFFERENT version than the one looked up. */
  set(ref: VehicleConnectObjectVersionRef, rawStatus: string | null, scannedAt = "2026-06-01T00:00:00.000Z", resultVersion: VehicleConnectObjectVersionRef = ref): void {
    this.results.set(refKey(ref), { version: resultVersion, rawStatus, scannedAt });
  }
  async getScanResult(ref: VehicleConnectObjectVersionRef) {
    return this.results.get(refKey(ref));
  }
}

export class StubInspector implements MediaInspectorPort {
  calls = 0;
  constructor(private readonly report: Awaited<ReturnType<MediaInspectorPort["inspect"]>>) {}
  async inspect(): Promise<Awaited<ReturnType<MediaInspectorPort["inspect"]>>> {
    this.calls += 1;
    return this.report;
  }
}

export class MemoryMediaRecords implements MediaRecordStore {
  readonly records = new Map<string, MediaRecord>();
  async get(evidenceId: string) {
    return this.records.get(evidenceId);
  }
  async transition(evidenceId: string, from: MediaRecord["state"], to: MediaRecord["state"], patch: Partial<MediaRecord> = {}) {
    const cur = this.records.get(evidenceId);
    if (!cur || cur.state !== from) return false;
    this.records.set(evidenceId, { ...cur, ...patch, state: to });
    return true;
  }
}

export class MemoryRetentionSource implements RetentionCandidateSource {
  constructor(public candidates: VehicleConnectRetentionCandidate[]) {}
  readonly removed: string[] = [];
  async list(limit: number) {
    return this.candidates.slice(0, limit);
  }
  async removeRecord(c: VehicleConnectRetentionCandidate) {
    this.removed.push(c.id);
    this.candidates = this.candidates.filter((x) => x.id !== c.id);
  }
}

export class MemoryPurgeLedger implements PurgeLedger {
  readonly entries = new Map<string, { outcome: "purged"; at: string } | { outcome: "failed"; attempts: number; at: string }>();
  async get(id: string) {
    return this.entries.get(id);
  }
  async markPurged(id: string, at: string) {
    this.entries.set(id, { outcome: "purged", at });
  }
  async markFailed(id: string, attempts: number, at: string) {
    this.entries.set(id, { outcome: "failed", attempts, at });
  }
}

export const sha256Hex = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

// ---- Manufacturer approval workflow fakes ----------------------------------------------------

export class MemoryApprovalStore implements ApprovalStorePort {
  readonly proposals = new Map<string, VehicleConnectManufacturerApprovalProposal>();
  readonly records = new Map<string, VehicleConnectManufacturerApprovalRecord>();
  async getProposal(id: string) {
    return this.proposals.get(id);
  }
  async createProposal(p: VehicleConnectManufacturerApprovalProposal) {
    if (this.proposals.has(p.approvalId) || this.records.has(p.approvalId)) return false;
    this.proposals.set(p.approvalId, p);
    return true;
  }
  async deleteProposal(id: string) {
    this.proposals.delete(id);
  }
  async getRecord(id: string) {
    return this.records.get(id);
  }
  async createRecord(r: VehicleConnectManufacturerApprovalRecord) {
    if (this.records.has(r.approvalId)) return false;
    this.records.set(r.approvalId, r);
    return true;
  }
  async replaceRecord(r: VehicleConnectManufacturerApprovalRecord) {
    this.records.set(r.approvalId, r);
  }
  async listRecords() {
    return [...this.records.values()];
  }
}

export class MemorySessionRegistry implements ManufacturerSessionRegistryPort {
  readonly sessions = new Map<string, ManufacturerSessionRef>();
  readonly terminated: Array<{ sessionId: string; reason: string }> = [];
  failTerminationFor = new Set<string>();
  add(s: ManufacturerSessionRef): void {
    this.sessions.set(s.sessionId, s);
  }
  async listActiveSessions(filter: { manufacturer: string; capabilities: readonly string[] }) {
    return [...this.sessions.values()].filter((s) => s.manufacturer === filter.manufacturer && filter.capabilities.includes(s.capability));
  }
  async terminateSession(sessionId: string, reason: string) {
    if (this.failTerminationFor.has(sessionId)) throw new Error("terminate failed");
    this.sessions.delete(sessionId);
    this.terminated.push({ sessionId, reason });
  }
}
