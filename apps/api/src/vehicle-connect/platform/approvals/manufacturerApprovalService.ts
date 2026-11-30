/**
 * ManufacturerApprovalRecord dual-control workflow.
 *
 *   propose (approver A) -> second approval (approver B != A) -> ACTIVE record -> revoke | expire
 *
 * Invariants:
 *  - Only platform approver roles (`isManufacturerApproverRole`) may act. Agency administrators and every
 *    product-vertical role are refused (`FORBIDDEN`).
 *  - A record exists only after TWO distinct individuals approved; the proposer can never second-approve their
 *    own proposal (`SELF_APPROVAL`), and a proposal alone is never consulted by any gate.
 *  - Records are append-only: there is no update path for approved fields. Revocation and expiry only add
 *    `revokedAt`/history entries. Revocation wins over expiry.
 *  - Free-text fields may not carry credentials (schema `safeText`); the service never accepts or stores any
 *    manufacturer secret, token or key.
 *  - Revoking or expiring an approval terminates every affected active manufacturer session that is no longer
 *    covered by another active approval, and audits each step. Audit failures never abort the workflow.
 *
 * Persistence and the session registry are ports; this module is pure orchestration over them.
 */
import {
  VC_PLATFORM_AUDIT_EVENT_TYPES,
  evaluateApprovalStatus,
  findActiveManufacturerApproval,
  isManufacturerApproverRole,
  vehicleConnectManufacturerApprovalProposalSchema,
  vehicleConnectManufacturerApprovalRecordSchema,
  type VehicleConnectApprovalHistoryEntry,
  type VehicleConnectCapability,
  type VehicleConnectManufacturer,
  type VehicleConnectManufacturerApprovalProposal,
  type VehicleConnectManufacturerApprovalRecord,
} from "rapid-cortex-shared/vehicle-connect/platform";
import type { PlatformAuditWriter } from "../audit/platformAuditWriter.js";
import { systemClock, type Clock } from "../ports.js";

const EV = VC_PLATFORM_AUDIT_EVENT_TYPES;

export type ManufacturerApprovalErrorCode =
  | "FORBIDDEN"
  | "INVALID_PROPOSAL"
  | "ALREADY_EXISTS"
  | "NOT_FOUND"
  | "SELF_APPROVAL"
  | "INVALID_RECORD"
  | "ALREADY_ACTIVATED"
  | "ALREADY_REVOKED"
  | "REASON_REQUIRED";

export class ManufacturerApprovalError extends Error {
  constructor(
    readonly code: ManufacturerApprovalErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ManufacturerApprovalError";
  }
}

export interface ApprovalActor {
  userId: string;
  /** Canonical `custom:role`. */
  role: string;
}

export interface ApprovalStorePort {
  getProposal(approvalId: string): Promise<VehicleConnectManufacturerApprovalProposal | undefined>;
  /** Conditional create; false when a proposal OR record with that id already exists. */
  createProposal(proposal: VehicleConnectManufacturerApprovalProposal): Promise<boolean>;
  deleteProposal(approvalId: string): Promise<void>;
  getRecord(approvalId: string): Promise<VehicleConnectManufacturerApprovalRecord | undefined>;
  /** Conditional create; false when the record already exists. */
  createRecord(record: VehicleConnectManufacturerApprovalRecord): Promise<boolean>;
  /** Replaces an existing record (revocation / expiry bookkeeping only). */
  replaceRecord(record: VehicleConnectManufacturerApprovalRecord): Promise<void>;
  listRecords(): Promise<VehicleConnectManufacturerApprovalRecord[]>;
}

export interface ManufacturerSessionRef {
  sessionId: string;
  manufacturer: VehicleConnectManufacturer;
  capability: VehicleConnectCapability;
  region?: string;
  agencyId?: string;
  participantId?: string;
}

export interface ManufacturerSessionRegistryPort {
  listActiveSessions(filter: { manufacturer: VehicleConnectManufacturer; capabilities: readonly VehicleConnectCapability[] }): Promise<ManufacturerSessionRef[]>;
  /** Idempotent. */
  terminateSession(sessionId: string, reason: string): Promise<void>;
}

export interface ManufacturerApprovalServiceDeps {
  store: ApprovalStorePort;
  sessions: ManufacturerSessionRegistryPort;
  audit: PlatformAuditWriter;
  clock?: Clock;
}

export type ProposalInput = Omit<VehicleConnectManufacturerApprovalProposal, "proposedBy" | "proposedAt" | "history">;

export interface TerminationSummary {
  considered: number;
  terminated: number;
  failed: number;
}

export function createManufacturerApprovalService(deps: ManufacturerApprovalServiceDeps) {
  const clock = deps.clock ?? systemClock;

  const requireApprover = (actor: ActorLike, action: string): void => {
    if (!actor?.userId?.trim() || !isManufacturerApproverRole(actor.role)) {
      throw new ManufacturerApprovalError("FORBIDDEN", `Role is not permitted to ${action} manufacturer approvals`);
    }
  };
  type ActorLike = ApprovalActor | undefined;

  const record = (eventType: (typeof EV)[keyof typeof EV], actor: { type: "admin" | "system"; id: string }, outcome: "success" | "denied" | "failure", details: Record<string, unknown>) =>
    deps.audit.record({ eventType, actor, outcome, details });

  const history = (entries: VehicleConnectApprovalHistoryEntry[] | undefined, entry: VehicleConnectApprovalHistoryEntry): VehicleConnectApprovalHistoryEntry[] =>
    [...(entries ?? []), entry].slice(-100);

  /** Terminates sessions that lost their authorization because `ended` stopped being active. */
  async function terminateAffectedSessions(ended: VehicleConnectManufacturerApprovalRecord, reason: string, actorId: string): Promise<TerminationSummary> {
    const now = clock.now();
    const [sessions, allRecords] = await Promise.all([
      deps.sessions.listActiveSessions({ manufacturer: ended.manufacturer, capabilities: ended.capabilities }),
      deps.store.listRecords(),
    ]);
    const remaining = allRecords.filter((r) => r.approvalId !== ended.approvalId);
    const summary: TerminationSummary = { considered: sessions.length, terminated: 0, failed: 0 };
    for (const s of sessions) {
      const stillCovered = findActiveManufacturerApproval(remaining, {
        manufacturer: s.manufacturer,
        capability: s.capability,
        region: s.region,
        // A remaining approval only keeps a session alive if it is at least as strong as the one that ended.
        requireEmergencyAuthorization: ended.emergencyUseAuthorized,
        requireTechnicalVerification: s.capability === "liveExteriorVideo",
        now,
      });
      if (stillCovered) continue;
      try {
        await deps.sessions.terminateSession(s.sessionId, reason);
        summary.terminated += 1;
        if (s.capability === "liveExteriorVideo") {
          await record(EV.CAMERA_SESSION_TERMINATED, { type: "system", id: "system:manufacturer-approval" }, "success", {
            approvalId: ended.approvalId,
            reason,
            terminatedRef: s.sessionId,
            agencyId: s.agencyId ?? null,
          });
        }
      } catch {
        summary.failed += 1;
      }
    }
    await record(EV.MANUFACTURER_SESSIONS_TERMINATED, { type: "admin", id: actorId }, summary.failed ? "failure" : "success", {
      approvalId: ended.approvalId,
      reason,
      ...summary,
    });
    return summary;
  }

  return {
    /** First approval. Creates a PROPOSAL only; nothing is authorized yet. */
    async propose(actor: ApprovalActor, input: ProposalInput): Promise<VehicleConnectManufacturerApprovalProposal> {
      requireApprover(actor, "propose");
      const now = clock.now().toISOString();
      const parsed = vehicleConnectManufacturerApprovalProposalSchema.safeParse({
        ...input,
        proposedBy: actor.userId,
        proposedAt: now,
        history: [{ at: now, actor: actor.userId, action: "proposed" }],
      });
      if (!parsed.success) {
        await record(EV.MANUFACTURER_APPROVAL_REJECTED, { type: "admin", id: actor.userId }, "denied", {
          stage: "propose",
          issues: parsed.error.issues.map((i) => i.path.join(".") || "(root)").slice(0, 10),
        });
        throw new ManufacturerApprovalError("INVALID_PROPOSAL", "Approval proposal is invalid");
      }
      const created = await deps.store.createProposal(parsed.data);
      if (!created) throw new ManufacturerApprovalError("ALREADY_EXISTS", "An approval with this id already exists");
      await record(EV.MANUFACTURER_APPROVAL_PROPOSED, { type: "admin", id: actor.userId }, "success", {
        approvalId: parsed.data.approvalId,
        manufacturer: parsed.data.manufacturer,
        capabilities: parsed.data.capabilities,
        regions: parsed.data.regions,
      });
      return parsed.data;
    },

    /** Second, distinct approver activates the record. */
    async secondApprove(actor: ApprovalActor, approvalId: string): Promise<VehicleConnectManufacturerApprovalRecord> {
      requireApprover(actor, "approve");
      const proposal = await deps.store.getProposal(approvalId);
      if (!proposal) {
        if (await deps.store.getRecord(approvalId)) throw new ManufacturerApprovalError("ALREADY_ACTIVATED", "Approval is already active");
        throw new ManufacturerApprovalError("NOT_FOUND", "No such proposal");
      }
      if (proposal.proposedBy === actor.userId) {
        await record(EV.MANUFACTURER_APPROVAL_REJECTED, { type: "admin", id: actor.userId }, "denied", { approvalId, reason: "self_approval" });
        throw new ManufacturerApprovalError("SELF_APPROVAL", "The proposer cannot provide the second approval");
      }
      const now = clock.now().toISOString();
      const { proposedBy, proposedAt, history: proposalHistory, ...core } = proposal;
      const parsed = vehicleConnectManufacturerApprovalRecordSchema.safeParse({
        ...core,
        approvedBy: proposedBy,
        approvedAt: proposedAt,
        secondApprover: actor.userId,
        secondApprovedAt: now,
        history: history(proposalHistory, { at: now, actor: actor.userId, action: "second_approved" }),
      });
      if (!parsed.success) {
        await record(EV.MANUFACTURER_APPROVAL_REJECTED, { type: "admin", id: actor.userId }, "denied", {
          approvalId,
          reason: "invalid_record",
          issues: parsed.error.issues.map((i) => i.path.join(".") || "(root)").slice(0, 10),
        });
        throw new ManufacturerApprovalError("INVALID_RECORD", "Approval record failed validation");
      }
      const created = await deps.store.createRecord(parsed.data);
      if (!created) throw new ManufacturerApprovalError("ALREADY_ACTIVATED", "Approval is already active");
      await deps.store.deleteProposal(approvalId);
      await record(EV.MANUFACTURER_APPROVAL_ACTIVATED, { type: "admin", id: actor.userId }, "success", {
        approvalId,
        firstApprover: proposedBy,
        secondApprover: actor.userId,
        manufacturer: parsed.data.manufacturer,
        capabilities: parsed.data.capabilities,
      });
      return parsed.data;
    },

    /** Revokes immediately. Affected sessions are terminated. Revocation is permanent. */
    async revoke(actor: ApprovalActor, approvalId: string, reason: string): Promise<{ record: VehicleConnectManufacturerApprovalRecord; termination: TerminationSummary }> {
      requireApprover(actor, "revoke");
      const existing = await deps.store.getRecord(approvalId);
      if (!existing) throw new ManufacturerApprovalError("NOT_FOUND", "No such approval");
      if (existing.revokedAt) throw new ManufacturerApprovalError("ALREADY_REVOKED", "Approval is already revoked");
      const now = clock.now().toISOString();
      const parsed = vehicleConnectManufacturerApprovalRecordSchema.safeParse({
        ...existing,
        revokedAt: now,
        revokedBy: actor.userId,
        revokedReason: reason,
        history: history(existing.history, { at: now, actor: actor.userId, action: "revoked", note: reason.slice(0, 256) }),
      });
      if (!parsed.success) throw new ManufacturerApprovalError("REASON_REQUIRED", "A valid revocation reason is required");
      await deps.store.replaceRecord(parsed.data);
      await record(EV.MANUFACTURER_APPROVAL_REVOKED, { type: "admin", id: actor.userId }, "success", { approvalId, manufacturer: existing.manufacturer });
      const termination = await terminateAffectedSessions(parsed.data, "approval_revoked", actor.userId);
      return { record: parsed.data, termination };
    },

    /**
     * Scheduled sweep: marks newly-expired records and terminates their sessions. System context (no user);
     * idempotent via the `expired` history marker. Safe to run repeatedly.
     */
    async sweepExpired(): Promise<{ expired: string[]; terminated: number }> {
      const now = clock.now();
      const expired: string[] = [];
      let terminated = 0;
      for (const rec of await deps.store.listRecords()) {
        if (rec.revokedAt) continue;
        if (evaluateApprovalStatus(rec, now).status !== "expired") continue;
        if (rec.history.some((h) => h.action === "expired")) continue;
        const updated: VehicleConnectManufacturerApprovalRecord = {
          ...rec,
          history: history(rec.history, { at: now.toISOString(), actor: "system:manufacturer-approval", action: "expired" }),
        };
        await deps.store.replaceRecord(updated);
        await record(EV.MANUFACTURER_APPROVAL_EXPIRED, { type: "system", id: "system:manufacturer-approval" }, "success", { approvalId: rec.approvalId });
        const summary = await terminateAffectedSessions(updated, "approval_expired", "system:manufacturer-approval");
        expired.push(rec.approvalId);
        terminated += summary.terminated;
      }
      return { expired, terminated };
    },

    /** Records for gate evaluation (gates re-check status at call time, so a stale list cannot authorize). */
    listRecords: () => deps.store.listRecords(),
  };
}

export type ManufacturerApprovalService = ReturnType<typeof createManufacturerApprovalService>;
