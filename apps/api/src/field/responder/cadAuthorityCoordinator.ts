import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { AUDIT_EVENT_TYPES } from "rapid-cortex-security";
import {
  isTerminalAssignmentState,
  mapAssignmentStateToCadBridgeStatus,
  mapCadBridgeStatusToAssignmentState,
  type CadAdapterCapabilities,
  type ResponderAssignment,
  type ResponderAssignmentState,
  type UnitStatus,
} from "rapid-cortex-shared";
import { env } from "../../lib/env.js";
import { makeId } from "../../lib/ids.js";
import { AgencyRepository } from "../../repositories/agencyRepository.js";
import { AuditRepository } from "../../repositories/auditRepository.js";
import {
  ResponderOpsRepository,
  responderOpsRepository,
  type CadReconciliationOutboxRecord,
} from "../../repositories/responderOpsRepository.js";
import { responderPushDeliveryService } from "./pushDeliveryService.js";

const sqs = new SQSClient({});

export type CadTransportSubmissionResult = {
  acceptedByTransport: boolean;
  /**
   * True ONLY when `adapterCapabilities.synchronousCommit === true` AND the partner CAD
   * returned an authoritative commit confirmation (not a queue/bridge 202 ACK).
   */
  committedAuthoritatively: boolean;
  externalCorrelationId?: string;
  rejectedByCad?: boolean;
  errorMessage?: string;
};

export type CadOutboundTransportAdapter = (params: {
  record: CadReconciliationOutboxRecord;
  mappedStatus: UnitStatus;
}) => Promise<CadTransportSubmissionResult>;

export class CadAuthorityCoordinator {
  private readonly audits = new AuditRepository();
  private readonly agencies = new AgencyRepository();

  constructor(
    private readonly repo: ResponderOpsRepository = responderOpsRepository,
    private readonly transportAdapter?: CadOutboundTransportAdapter,
  ) {}

  /**
   * Enqueues a `CAD_AUTHORITATIVE` outbox record onto SQS for asynchronous submission.
   * Failures to enqueue onto SQS are non-fatal because the `CadReconciliationOutboxRecord`
   * was already persisted atomically inside `ResponderOpsTable` (`CAD_PENDING#<agencyId>`).
   */
  async notifyOutboxQueued(record: CadReconciliationOutboxRecord): Promise<void> {
    const queueUrl = env.responderCadOutboxQueueUrl?.trim();
    if (!queueUrl) return;
    try {
      await sqs.send(
        new SendMessageCommand({
          QueueUrl: queueUrl,
          MessageBody: JSON.stringify({
            agencyId: record.agencyId,
            targetId: record.assignmentId ?? record.unitId,
            actionId: record.actionId,
          }),
        }),
      );
    } catch {
      // Durable outbox record remains in DynamoDB for sweeper/retry pickup.
    }
  }

  /**
   * Processes one `CAD_AUTHORITATIVE` outbox record:
   * - Respects fail-closed `env.cadWritebackEnabled` (never bypasses it).
   * - Never promotes a transport-level bridge ACK (`BRIDGE_ACCEPTED`) to `CAD_CONFIRMED`
   *   unless `adapterCapabilities.synchronousCommit === true` AND `committedAuthoritatively === true`.
   * - Never silently falls back to local authority on failure.
   */
  async processOutboxRecord(params: {
    agencyId: string;
    targetId: string;
    actionId: string;
    adapterCapabilities?: Partial<CadAdapterCapabilities>;
  }): Promise<CadReconciliationOutboxRecord | null> {
    const record = await this.repo.getCadOutbox(
      params.agencyId,
      params.targetId,
      params.actionId,
    );
    if (!record) return null;
    if (
      record.cadSyncState !== "PENDING_CAD_CONFIRMATION" &&
      record.cadSyncState !== "BRIDGE_ACCEPTED"
    ) {
      return record;
    }

    const nowIso = new Date().toISOString();

    // Fail-closed CAD write-back check (`.cursorrules` invariant — enforced even if a transport adapter is registered).
    if (!env.cadWritebackEnabled) {
      await this.markReconciliationRequired({
        record,
        reason: "CAD_WRITEBACK_DISABLED_FAIL_CLOSED",
        nowIso,
      });
      return this.repo.getCadOutbox(params.agencyId, params.targetId, params.actionId);
    }

    const mappedStatus = mapAssignmentStateToCadBridgeStatus(
      record.requestedState as ResponderAssignmentState,
    );
    if (!mappedStatus) {
      await this.rejectFromCad({
        agencyId: record.agencyId,
        assignmentId: record.assignmentId ?? "",
        actionId: record.actionId,
        reason: `Unmappable CAD status '${record.requestedState}'`,
      });
      return this.repo.getCadOutbox(params.agencyId, params.targetId, params.actionId);
    }

    if (!this.transportAdapter) {
      // Outbox awaits configured CAD connector or inbound CAD webhook confirmation until deadline.
      return record;
    }

    const result = await this.transportAdapter({ record, mappedStatus });

    if (result.rejectedByCad) {
      if (record.assignmentId) {
        await this.rejectFromCad({
          agencyId: record.agencyId,
          assignmentId: record.assignmentId,
          actionId: record.actionId,
          reason: result.errorMessage ?? "Rejected by authoritative CAD",
        });
      }
      return this.repo.getCadOutbox(params.agencyId, params.targetId, params.actionId);
    }

    if (
      result.committedAuthoritatively &&
      params.adapterCapabilities?.synchronousCommit === true &&
      record.assignmentId
    ) {
      await this.confirmFromCad({
        agencyId: record.agencyId,
        assignmentId: record.assignmentId,
        confirmedState: record.requestedState as ResponderAssignmentState,
        externalCorrelationId: result.externalCorrelationId,
        actionId: record.actionId,
      });
      return this.repo.getCadOutbox(params.agencyId, params.targetId, params.actionId);
    }

    if (result.acceptedByTransport) {
      // Transport/bridge ACK only — MUST remain unconfirmed until authoritative CAD event arrives.
      await this.repo.updateCadOutboxResolution({
        record,
        cadSyncState: "BRIDGE_ACCEPTED",
        externalCorrelationId: result.externalCorrelationId,
        attempts: record.attempts + 1,
        nowIso,
      });
      if (record.assignmentId) {
        const assignment = await this.repo.getAssignmentById(
          record.agencyId,
          record.assignmentId,
        );
        if (assignment && assignment.cadSyncState === "PENDING_CAD_CONFIRMATION") {
          await this.repo.updateAssignmentDirect(
            {
              ...assignment,
              cadSyncState: "BRIDGE_ACCEPTED",
              updatedAt: nowIso,
              version: assignment.version + 1,
            },
            assignment.version,
          );
        }
      }
      return this.repo.getCadOutbox(params.agencyId, params.targetId, params.actionId);
    }

    // Connectivity / transport error — record attempt, keep pending until timeout, NEVER fall back to local!
    await this.repo.updateCadOutboxResolution({
      record,
      cadSyncState: "PENDING_CAD_CONFIRMATION",
      lastError: result.errorMessage ?? "CAD transport error",
      attempts: record.attempts + 1,
      nowIso,
    });
    return this.repo.getCadOutbox(params.agencyId, params.targetId, params.actionId);
  }

  /**
   * Called when an authoritative inbound CAD event confirms a unit status change.
   */
  async confirmFromCad(params: {
    agencyId: string;
    assignmentId: string;
    confirmedState?: ResponderAssignmentState;
    cadBridgeStatus?: UnitStatus;
    externalCorrelationId?: string;
    actionId?: string;
  }): Promise<ResponderAssignment | null> {
    const assignment = await this.repo.getAssignmentById(
      params.agencyId,
      params.assignmentId,
    );
    if (!assignment) return null;

    const resolvedState =
      params.confirmedState ??
      (params.cadBridgeStatus
        ? mapCadBridgeStatusToAssignmentState(params.cadBridgeStatus)
        : null) ??
      assignment.requestedState;

    if (!resolvedState) return assignment;

    const nowIso = new Date().toISOString();

    if (isTerminalAssignmentState(assignment.confirmedState) && assignment.confirmedState !== resolvedState) {
      // Unsolicited CAD reopen on a terminal assignment -> flag RECONCILIATION_REQUIRED.
      const flagged: ResponderAssignment = {
        ...assignment,
        cadReportedStatus: params.cadBridgeStatus ?? resolvedState,
        cadSyncState: "RECONCILIATION_REQUIRED",
        updatedAt: nowIso,
        version: assignment.version + 1,
      };
      await this.repo.updateAssignmentDirect(flagged, assignment.version);
      await this.emitAudit({
        agencyId: assignment.agencyId,
        incidentId: assignment.incidentId,
        assignmentId: assignment.assignmentId,
        type: AUDIT_EVENT_TYPES.CAD_RECONCILIATION_REQUIRED,
        details: {
          unitId: assignment.unitId,
          previousState: assignment.confirmedState,
          cadReportedStatus: params.cadBridgeStatus ?? resolvedState,
          reason: "CAD_EVENT_ON_TERMINAL_ASSIGNMENT",
        },
        nowIso,
      });
      return flagged;
    }

    const updated: ResponderAssignment = {
      ...assignment,
      confirmedState: resolvedState,
      requestedState: undefined,
      cadReportedStatus: params.cadBridgeStatus ?? assignment.cadReportedStatus,
      authorityScope: assignment.authorityMode === "CAD_READ_ONLY" ? assignment.authorityScope : "CAD",
      cadSyncState:
        assignment.authorityMode === "CAD_READ_ONLY"
          ? "READ_ONLY_NO_WRITEBACK"
          : "CAD_CONFIRMED",
      cadConfirmedAt: nowIso,
      enRouteAt: resolvedState === "en_route" ? (assignment.enRouteAt ?? nowIso) : assignment.enRouteAt,
      onSceneAt: resolvedState === "on_scene" ? (assignment.onSceneAt ?? nowIso) : assignment.onSceneAt,
      clearedAt: resolvedState === "cleared" ? (assignment.clearedAt ?? nowIso) : assignment.clearedAt,
      updatedAt: nowIso,
      version: assignment.version + 1,
      history: [
        ...assignment.history.slice(-49),
        {
          fromState: assignment.confirmedState,
          requestedState: resolvedState,
          confirmedState: resolvedState,
          cadSyncState: "CAD_CONFIRMED",
          actorId: "system:cad_ingest",
          actionId: params.actionId ?? params.externalCorrelationId ?? makeId("cadack"),
          serverTimestamp: nowIso,
        },
      ],
    };

    // In CAD_READ_ONLY mode, inbound CAD updates `cadReportedStatus` without overwriting `RC_LOCAL` state.
    if (assignment.authorityMode === "CAD_READ_ONLY") {
      const readOnlyUpdated: ResponderAssignment = {
        ...assignment,
        cadReportedStatus: params.cadBridgeStatus ?? resolvedState,
        updatedAt: nowIso,
        version: assignment.version + 1,
      };
      await this.repo.updateAssignmentDirect(readOnlyUpdated, assignment.version);
      return readOnlyUpdated;
    }

    await this.repo.updateAssignmentDirect(updated, assignment.version);

    if (params.actionId) {
      const outbox = await this.repo.getCadOutbox(
        params.agencyId,
        assignment.assignmentId,
        params.actionId,
      );
      if (outbox) {
        await this.repo.updateCadOutboxResolution({
          record: outbox,
          cadSyncState: "CAD_CONFIRMED",
          externalCorrelationId: params.externalCorrelationId,
          nowIso,
        });
      }
    }

    await this.emitAudit({
      agencyId: updated.agencyId,
      incidentId: updated.incidentId,
      assignmentId: updated.assignmentId,
      type: AUDIT_EVENT_TYPES.CAD_RECONCILIATION_CONFIRMED,
      details: {
        unitId: updated.unitId,
        previousState: assignment.confirmedState,
        confirmedState: updated.confirmedState,
        authorityMode: updated.authorityMode,
        externalCorrelationId: params.externalCorrelationId,
      },
      nowIso,
    });

    await responderPushDeliveryService.broadcastToAgencyRolesAndUsers({
      agencyId: updated.agencyId,
      targetUserIds: updated.assignedUserIds,
      includeSupervisors: true,
      event: {
        type: "responder.assignment.updated",
        data: {
          assignmentId: updated.assignmentId,
          incidentId: updated.incidentId,
          unitId: updated.unitId,
          confirmedState: updated.confirmedState,
          requestedState: updated.requestedState,
          cadSyncState: updated.cadSyncState,
          authorityScope: updated.authorityScope,
          actionId: params.actionId ?? "cad_confirm",
          updatedAt: nowIso,
          version: updated.version,
        },
      },
    });

    return updated;
  }

  async rejectFromCad(params: {
    agencyId: string;
    assignmentId: string;
    actionId?: string;
    reason: string;
  }): Promise<ResponderAssignment | null> {
    const assignment = await this.repo.getAssignmentById(
      params.agencyId,
      params.assignmentId,
    );
    if (!assignment) return null;

    const nowIso = new Date().toISOString();
    const rejectedRequested = assignment.requestedState;
    const updated: ResponderAssignment = {
      ...assignment,
      requestedState: undefined,
      cadSyncState: "CAD_REJECTED",
      cadRejectReason: params.reason,
      updatedAt: nowIso,
      version: assignment.version + 1,
    };

    await this.repo.updateAssignmentDirect(updated, assignment.version);

    if (params.actionId) {
      const outbox = await this.repo.getCadOutbox(
        params.agencyId,
        assignment.assignmentId,
        params.actionId,
      );
      if (outbox) {
        await this.repo.updateCadOutboxResolution({
          record: outbox,
          cadSyncState: "CAD_REJECTED",
          lastError: params.reason,
          nowIso,
        });
      }
    }

    await this.emitAudit({
      agencyId: updated.agencyId,
      incidentId: updated.incidentId,
      assignmentId: updated.assignmentId,
      type: AUDIT_EVENT_TYPES.CAD_RECONCILIATION_REJECTED,
      details: {
        unitId: updated.unitId,
        previousState: assignment.confirmedState,
        requestedState: rejectedRequested,
        confirmedState: updated.confirmedState,
        authorityMode: updated.authorityMode,
        reason: params.reason,
      },
      nowIso,
    });

    await responderPushDeliveryService.broadcastToAgencyRolesAndUsers({
      agencyId: updated.agencyId,
      targetUserIds: updated.assignedUserIds,
      includeSupervisors: true,
      event: {
        type: "responder.assignment.updated",
        data: {
          assignmentId: updated.assignmentId,
          incidentId: updated.incidentId,
          unitId: updated.unitId,
          confirmedState: updated.confirmedState,
          cadSyncState: "CAD_REJECTED",
          authorityScope: updated.authorityScope,
          actionId: params.actionId ?? "cad_reject",
          updatedAt: nowIso,
          version: updated.version,
        },
      },
    });

    return updated;
  }

  /**
   * Sweeps timed-out `CAD_AUTHORITATIVE` pending requests for a single agency.
   * Marks both outbox and assignment `CAD_TIMEOUT` / `RECONCILIATION_REQUIRED`
   * without ever falling back to local authority.
   */
  async sweepExpiredOutboxForAgency(
    agencyId: string,
    nowIso: string = new Date().toISOString(),
  ): Promise<number> {
    const expired = await this.repo.listPendingCadOutboxForAgency(agencyId, nowIso, 50);
    let count = 0;

    for (const record of expired) {
      try {
        await this.repo.updateCadOutboxResolution({
          record,
          cadSyncState: "CAD_TIMEOUT",
          lastError: "Timed out awaiting authoritative CAD confirmation",
          nowIso,
        });

        if (record.assignmentId) {
          const assignment = await this.repo.getAssignmentById(agencyId, record.assignmentId);
          if (
            assignment &&
            (assignment.cadSyncState === "PENDING_CAD_CONFIRMATION" ||
              assignment.cadSyncState === "BRIDGE_ACCEPTED")
          ) {
            const timedOut: ResponderAssignment = {
              ...assignment,
              // Keep confirmedState untouched; surface explicit timeout + reconciliation required!
              cadSyncState: "CAD_TIMEOUT",
              updatedAt: nowIso,
              version: assignment.version + 1,
            };
            await this.repo.updateAssignmentDirect(timedOut, assignment.version);

            await responderPushDeliveryService.broadcastToAgencyRolesAndUsers({
              agencyId: timedOut.agencyId,
              targetUserIds: timedOut.assignedUserIds,
              includeSupervisors: true,
              event: {
                type: "responder.assignment.updated",
                data: {
                  assignmentId: timedOut.assignmentId,
                  incidentId: timedOut.incidentId,
                  unitId: timedOut.unitId,
                  confirmedState: timedOut.confirmedState,
                  requestedState: timedOut.requestedState,
                  cadSyncState: "CAD_TIMEOUT",
                  authorityScope: timedOut.authorityScope,
                  actionId: record.actionId,
                  updatedAt: nowIso,
                  version: timedOut.version,
                },
              },
            });
          }
        }

        await this.emitAudit({
          agencyId,
          incidentId: record.incidentId,
          assignmentId: record.assignmentId ?? record.unitId,
          type: AUDIT_EVENT_TYPES.CAD_RECONCILIATION_TIMEOUT,
          details: {
            unitId: record.unitId,
            priorConfirmedState: record.priorConfirmedState,
            requestedState: record.requestedState,
            actionId: record.actionId,
            deadlineAt: record.deadlineAt,
            reconciliationRequired: true,
          },
          nowIso,
        });
        count += 1;
      } catch (err) {
        console.warn(
          JSON.stringify({
            type: "responder.cad_timeout_sweep_error",
            agencyId,
            outboxId: record.outboxId,
            error: String(err),
          }),
        );
      }
    }

    return count;
  }

  /** Scheduled sweeper across tenant agencies (per-agency isolated queries, per-session try/catch). */
  async sweepAllAgencies(maxAgencies = 50): Promise<{ sweptCount: number }> {
    const agencyIds = (await this.agencies.listAgencyIds()).slice(0, maxAgencies);
    let sweptCount = 0;
    const nowIso = new Date().toISOString();
    for (const agencyId of agencyIds) {
      try {
        sweptCount += await this.sweepExpiredOutboxForAgency(agencyId, nowIso);
      } catch (err) {
        console.warn(
          JSON.stringify({
            type: "responder.cad_agency_sweep_failed",
            agencyId,
            error: String(err),
          }),
        );
      }
    }
    return { sweptCount };
  }

  private async markReconciliationRequired(params: {
    record: CadReconciliationOutboxRecord;
    reason: string;
    nowIso: string;
  }): Promise<void> {
    const { record, reason, nowIso } = params;
    await this.repo.updateCadOutboxResolution({
      record,
      cadSyncState: "RECONCILIATION_REQUIRED",
      lastError: reason,
      nowIso,
    });
    if (record.assignmentId) {
      const assignment = await this.repo.getAssignmentById(record.agencyId, record.assignmentId);
      if (assignment) {
        await this.repo.updateAssignmentDirect(
          {
            ...assignment,
            cadSyncState: "RECONCILIATION_REQUIRED",
            updatedAt: nowIso,
            version: assignment.version + 1,
          },
          assignment.version,
        );
      }
    }
    await this.emitAudit({
      agencyId: record.agencyId,
      incidentId: record.incidentId,
      assignmentId: record.assignmentId ?? record.unitId,
      type: AUDIT_EVENT_TYPES.CAD_RECONCILIATION_REQUIRED,
      details: {
        unitId: record.unitId,
        requestedState: record.requestedState,
        reason,
        actionId: record.actionId,
      },
      nowIso,
    });
  }

  private async emitAudit(params: {
    agencyId: string;
    incidentId?: string;
    assignmentId: string;
    type: string;
    details: Record<string, unknown>;
    nowIso: string;
  }): Promise<void> {
    try {
      await this.audits.create({
        eventId: makeId("audit"),
        agencyId: params.agencyId,
        actorId: "system:cad-authority-coordinator",
        incidentId: params.incidentId,
        type: params.type,
        resourceType: "incident",
        resourceId: params.assignmentId,
        details: params.details,
        createdAt: params.nowIso,
      });
    } catch {
      // Never abort reconciliation on audit error.
    }
  }
}

export const cadAuthorityCoordinator = new CadAuthorityCoordinator();
