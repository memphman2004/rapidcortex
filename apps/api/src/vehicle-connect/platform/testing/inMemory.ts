/** In-memory fakes for local development and automated tests. NEVER bound in production-class stages. */
import { createHash } from "node:crypto";
import type { VcObjectVersionRef, VcPlatformAuditEvent, VcRetentionCandidate } from "rapid-cortex-shared/vehicle-connect/platform";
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
  readonly events: VcPlatformAuditEvent[] = [];
  async put(event: VcPlatformAuditEvent): Promise<void> {
    this.events.push(event);
  }
}

export class MemoryAgencyAudit implements AgencyAuditPort {
  readonly projections: Array<Parameters<AgencyAuditPort["put"]>[0]> = [];
  async put(p: Parameters<AgencyAuditPort["put"]>[0]): Promise<void> {
    this.projections.push(p);
  }
}

const refKey = (r: VcObjectVersionRef) => `${r.bucket}\u0000${r.key}\u0000${r.versionId}`;

interface StoredObject {
  bytes: Uint8Array;
  lock: ObjectLockState;
}

export class MemoryObjectStore implements ObjectStorePort {
  readonly objects = new Map<string, StoredObject>();
  readonly streamReads: string[] = [];
  readonly deleted: string[] = [];
  failDeleteFor = new Set<string>();

  put(ref: VcObjectVersionRef, bytes: Uint8Array, lock?: Partial<ObjectLockState>): void {
    this.objects.set(refKey(ref), { bytes, lock: { legalHold: "OFF", retainUntil: null, mode: null, ...lock } });
  }
  has(ref: VcObjectVersionRef): boolean {
    return this.objects.has(refKey(ref));
  }
  async getVersionStream(ref: VcObjectVersionRef): Promise<AsyncIterable<Uint8Array>> {
    this.streamReads.push(refKey(ref));
    const obj = this.objects.get(refKey(ref));
    if (!obj) throw new Error("NoSuchVersion");
    const bytes = obj.bytes;
    return (async function* () {
      // Emit in small chunks to prove hashing is streaming-capable.
      for (let i = 0; i < bytes.length; i += 4) yield bytes.subarray(i, i + 4);
    })();
  }
  async getObjectLockState(ref: VcObjectVersionRef): Promise<ObjectLockState> {
    const obj = this.objects.get(refKey(ref));
    // A missing version has nothing to protect; report neutral state so deletes stay idempotent.
    return obj ? obj.lock : { legalHold: "OFF", retainUntil: null, mode: null };
  }
  async deleteVersion(ref: VcObjectVersionRef): Promise<void> {
    if (this.failDeleteFor.has(refKey(ref))) throw new Error("transient delete failure");
    this.deleted.push(refKey(ref));
    this.objects.delete(refKey(ref));
  }
  async copyVersion(source: VcObjectVersionRef, destinationBucket: string, destinationKey: string): Promise<VcObjectVersionRef> {
    const obj = this.objects.get(refKey(source));
    if (!obj) throw new Error("NoSuchVersion");
    const dest = { bucket: destinationBucket, key: destinationKey, versionId: `copy-${this.objects.size + 1}` };
    this.put(dest, obj.bytes);
    return dest;
  }
}

export class MemoryScanResults implements ScanResultPort {
  private readonly results = new Map<string, { version: VcObjectVersionRef; rawStatus: string | null; scannedAt: string }>();
  /** `resultVersion` lets tests simulate a result recorded for a DIFFERENT version than the one looked up. */
  set(ref: VcObjectVersionRef, rawStatus: string | null, scannedAt = "2026-06-01T00:00:00.000Z", resultVersion: VcObjectVersionRef = ref): void {
    this.results.set(refKey(ref), { version: resultVersion, rawStatus, scannedAt });
  }
  async getScanResult(ref: VcObjectVersionRef) {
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
  constructor(public candidates: VcRetentionCandidate[]) {}
  readonly removed: string[] = [];
  async list(limit: number) {
    return this.candidates.slice(0, limit);
  }
  async removeRecord(c: VcRetentionCandidate) {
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
