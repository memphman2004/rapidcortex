/**
 * Vehicle Connect retention purge service (Phase 1 decision §7).
 *
 * Properties: scheduled-execution friendly, dry-run, idempotent (ledger), explicit object-version deletion,
 * live legal-hold and Object Lock verification immediately before deletion, audit per deletion,
 * error reporting, bounded retry, monitoring summary. No governance bypass exists on `ObjectStorePort`.
 * DynamoDB TTL is never the sole evidence deletion mechanism.
 */
import {
  VC_PLATFORM_AUDIT_EVENT_TYPES,
  decidePurge,
  type VehicleConnectPurgeSkipReason,
  type VehicleConnectRetentionCandidate,
  type VehicleConnectRetentionConfig,
} from "rapid-cortex-shared/vehicle-connect/platform";
import type { Clock, ObjectStorePort, PurgeLedger, RetentionCandidateSource } from "../ports.js";
import { systemClock } from "../ports.js";
import type { PlatformAuditWriter } from "../audit/platformAuditWriter.js";

export interface PurgeServiceDeps {
  source: RetentionCandidateSource;
  store: ObjectStorePort;
  ledger: PurgeLedger;
  audit: PlatformAuditWriter;
  config: VehicleConnectRetentionConfig;
  clock?: Clock;
}

export interface PurgeRunOptions {
  dryRun: boolean;
  limit?: number;
  maxAttempts?: number;
}

export type PurgeItemOutcome =
  | { id: string; outcome: "would_delete" | "deleted" | "already_purged" }
  | { id: string; outcome: "skipped"; reason: VehicleConnectPurgeSkipReason | "LEGAL_HOLD_LIVE" | "OBJECT_LOCK_LIVE" | "OBJECT_LOCK_UNVERIFIED" | "MAX_ATTEMPTS_REACHED" }
  | { id: string; outcome: "failed"; attempts: number };

export interface PurgeReport {
  dryRun: boolean;
  startedAt: string;
  examined: number;
  deleted: number;
  wouldDelete: number;
  skipped: number;
  failed: number;
  alreadyPurged: number;
  skippedByReason: Record<string, number>;
  items: PurgeItemOutcome[];
}

const actor = { type: "system" as const, id: "system:vehicle-connect-retention" };

/** Re-verifies live object state for EVERY version. Any unknown value blocks deletion. */
async function verifyLiveProtection(
  candidate: VehicleConnectRetentionCandidate,
  store: ObjectStorePort,
  nowMs: number,
): Promise<"OK" | "LEGAL_HOLD_LIVE" | "OBJECT_LOCK_LIVE" | "OBJECT_LOCK_UNVERIFIED"> {
  for (const version of candidate.versions ?? []) {
    let state;
    try {
      state = await store.getObjectLockState(version);
    } catch {
      return "OBJECT_LOCK_UNVERIFIED";
    }
    if (state.legalHold === "UNKNOWN" || state.retainUntil === "UNKNOWN") return "OBJECT_LOCK_UNVERIFIED";
    if (state.legalHold === "ON") return "LEGAL_HOLD_LIVE";
    if (state.retainUntil) {
      const until = Date.parse(state.retainUntil);
      if (Number.isNaN(until)) return "OBJECT_LOCK_UNVERIFIED";
      if (until > nowMs) return "OBJECT_LOCK_LIVE";
    }
  }
  return "OK";
}

export async function runRetentionPurge(deps: PurgeServiceDeps, options: PurgeRunOptions): Promise<PurgeReport> {
  const clock = deps.clock ?? systemClock;
  const now = clock.now();
  const maxAttempts = options.maxAttempts ?? 3;
  const report: PurgeReport = {
    dryRun: options.dryRun,
    startedAt: now.toISOString(),
    examined: 0,
    deleted: 0,
    wouldDelete: 0,
    skipped: 0,
    failed: 0,
    alreadyPurged: 0,
    skippedByReason: {},
    items: [],
  };
  const skip = (id: string, reason: Extract<PurgeItemOutcome, { outcome: "skipped" }>["reason"]) => {
    report.skipped += 1;
    report.skippedByReason[reason] = (report.skippedByReason[reason] ?? 0) + 1;
    report.items.push({ id, outcome: "skipped", reason });
  };

  const candidates = await deps.source.list(options.limit ?? 500);
  for (const candidate of candidates) {
    report.examined += 1;
    try {
      const prior = await deps.ledger.get(candidate.id);
      if (prior?.outcome === "purged") {
        report.alreadyPurged += 1;
        report.items.push({ id: candidate.id, outcome: "already_purged" });
        // Metadata row may remain from a partial earlier run; removal is idempotent.
        if (!options.dryRun) await deps.source.removeRecord(candidate);
        continue;
      }
      if (prior?.outcome === "failed" && prior.attempts >= maxAttempts) {
        skip(candidate.id, "MAX_ATTEMPTS_REACHED");
        continue;
      }

      const decision = decidePurge(candidate, deps.config, now);
      if (decision.action === "skip") {
        skip(candidate.id, decision.reason);
        continue;
      }

      const live = await verifyLiveProtection(candidate, deps.store, now.getTime());
      if (live !== "OK") {
        skip(candidate.id, live);
        continue;
      }

      if (options.dryRun) {
        report.wouldDelete += 1;
        report.items.push({ id: candidate.id, outcome: "would_delete" });
        continue;
      }

      for (const version of candidate.versions ?? []) {
        await deps.store.deleteVersion(version); // explicit version, no bypass
      }
      await deps.source.removeRecord(candidate);
      await deps.ledger.markPurged(candidate.id, clock.now().toISOString());
      await deps.audit.record({
        eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.RETENTION_PURGE,
        actor,
        outcome: "success",
        agencyId: candidate.agencyId,
        details: { candidateId: candidate.id, category: candidate.category, versionsDeleted: candidate.versions?.length ?? 0 },
      });
      report.deleted += 1;
      report.items.push({ id: candidate.id, outcome: "deleted" });
    } catch {
      const prior = await deps.ledger.get(candidate.id).catch(() => undefined);
      const attempts = (prior?.outcome === "failed" ? prior.attempts : 0) + 1;
      if (!options.dryRun) {
        await deps.ledger.markFailed(candidate.id, attempts, clock.now().toISOString()).catch(() => undefined);
        await deps.audit.record({
          eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.RETENTION_PURGE_FAILED,
          actor,
          outcome: "failure",
          agencyId: candidate.agencyId,
          details: { candidateId: candidate.id, category: candidate.category, attempts },
        });
      }
      report.failed += 1;
      report.items.push({ id: candidate.id, outcome: "failed", attempts });
    }
  }
  return report;
}
