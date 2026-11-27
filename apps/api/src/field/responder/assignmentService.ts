import { AUDIT_EVENT_TYPES } from "rapid-cortex-security";
import {
  evaluateAuthorityTransition,
  validateAssignmentTransition,
  type AcknowledgeAssignmentBody,
  type BatchSyncRequest,
  type BatchSyncResponse,
  type BatchSyncResultItem,
  type CadAdapterCapabilities,
  type CreateResponderAssignmentBody,
  type Incident,
  type ReassignAssignmentBody,
  type ResponderAssignment,
  type ResponderAssignmentState,
  type ResponderSendMessageBody,
  type TransitionActorKind,
  type TransitionAssignmentBody,
} from "rapid-cortex-shared";
import { fieldCommandStore, FieldCommandStore } from "../../field/store.js";
import { makeId } from "../../lib/ids.js";
import { AuditRepository } from "../../repositories/auditRepository.js";
import {
  computeResponderRequestHash,
  ResponderConflictError,
  ResponderOpsRepository,
  responderOpsRepository,
} from "../../repositories/responderOpsRepository.js";
import { IncidentService } from "../../services/incidentService.js";
import { IncidentTimelineService } from "../../services/incidentTimelineService.js";
import {
  ResponderAuthzService,
  ResponderForbiddenError,
  responderAuthzService,
  type VerifiedResponderPrincipal,
} from "./authz.js";
import { CadAuthorityCoordinator, cadAuthorityCoordinator } from "./cadAuthorityCoordinator.js";
import {
  ResponderPushDeliveryService,
  responderPushDeliveryService,
} from "./pushDeliveryService.js";
import {
  UnitAvailabilityService,
  unitAvailabilityService,
} from "./unitAvailabilityService.js";

const MAX_OFFLINE_ACTION_AGE_MS = 24 * 3600 * 1000;

export class ResponderTransitionError extends Error {
  readonly statusCode = 409;
  constructor(
    public readonly errorCode: string,
    message: string,
    public readonly currentAssignment?: ResponderAssignment,
  ) {
    super(message);
    this.name = "ResponderTransitionError";
  }
}

export type AssignmentMutationResult = {
  httpStatus: 200 | 201 | 202;
  idempotentReplay: boolean;
  assignment: ResponderAssignment;
  replacementAssignment?: ResponderAssignment;
  serverTimestamp: string;
};

export class ResponderAssignmentService {
  private readonly audits = new AuditRepository();
  private readonly incidents = new IncidentService();
  private readonly timeline = new IncidentTimelineService();

  constructor(
    private readonly repo: ResponderOpsRepository = responderOpsRepository,
    private readonly authz: ResponderAuthzService = responderAuthzService,
    private readonly cadCoordinator: CadAuthorityCoordinator = cadAuthorityCoordinator,
    private readonly pushService: ResponderPushDeliveryService = responderPushDeliveryService,
    private readonly unitService: UnitAvailabilityService = unitAvailabilityService,
    private readonly messageStore: FieldCommandStore = fieldCommandStore,
  ) {}

  async listAssignmentsForPrincipal(
    principal: VerifiedResponderPrincipal,
    options?: { includeCompleted?: boolean },
  ): Promise<ResponderAssignment[]> {
    if (!this.repo.isConfigured()) return [];
    const canViewAll =
      principal.effectivePermissions.has("responder.incidents.unassigned.view") ||
      principal.effectivePermissions.has("responder.supervisor.view") ||
      principal.effectivePermissions.has("responder.assignments.manage");

    if (canViewAll) {
      return this.repo.listAssignmentsForAgency(principal.agencyId, {
        includeCompleted: options?.includeCompleted,
      });
    }

    return this.repo.listAssignmentsForAgency(principal.agencyId, {
      includeCompleted: options?.includeCompleted,
      unitIdFilter: principal.membership?.assignedUnitId,
      userIdFilter: principal.user.userId,
    });
  }

  async offerAssignment(params: {
    principal: VerifiedResponderPrincipal;
    incident: Incident;
    body: CreateResponderAssignmentBody;
    origin?: "rc_actor" | "cad_ingest";
    adapterCapabilities?: Partial<CadAdapterCapabilities>;
    correlationId?: string;
  }): Promise<AssignmentMutationResult> {
    const {
      principal,
      incident,
      body,
      origin = "rc_actor",
      adapterCapabilities,
      correlationId,
    } = params;

    if (incident.agencyId !== principal.agencyId) {
      throw new ResponderForbiddenError(
        "CROSS_TENANT_DENIED",
        "Cannot create assignment across agency boundaries.",
      );
    }

    const logicalPath = `/api/field/responder/incidents/${incident.incidentId}/assignments`;
    const requestHash = computeResponderRequestHash("POST", logicalPath, {
      incidentId: incident.incidentId,
      unitId: body.unitId,
      assignedUserIds: body.assignedUserIds,
      dispatcherNote: body.dispatcherNote,
    });

    const existingIdemp = await this.repo.getIdempotencyRecord(
      principal.agencyId,
      principal.user.userId,
      body.actionId,
    );
    if (existingIdemp) {
      if (existingIdemp.requestHash !== requestHash) {
        throw new ResponderConflictError(
          "PAYLOAD_MISMATCH",
          "actionId was already used with different offer parameters.",
        );
      }
      return {
        httpStatus: (existingIdemp.statusCode as 201 | 202) ?? 201,
        idempotentReplay: true,
        assignment: existingIdemp.responseBody.assignment as ResponderAssignment,
        serverTimestamp: String(existingIdemp.responseBody.serverTimestamp ?? existingIdemp.createdAt),
      };
    }

    // Concurrent assignment policy check for the target unit.
    const activeUnitAssignments = await this.repo.listActiveAssignmentsForUnit(
      principal.agencyId,
      body.unitId,
    );
    const maxConcurrent = principal.agencyConfig.maxConcurrentAssignmentsPerUnit ?? 1;
    if (activeUnitAssignments.length >= maxConcurrent) {
      throw new ResponderConflictError(
        "CONCURRENT_ASSIGNMENT_LIMIT",
        `Unit ${body.unitId} already has ${activeUnitAssignments.length} active assignment(s) (agency limit: ${maxConcurrent}).`,
        activeUnitAssignments[0],
      );
    }

    const unitRecord = await this.repo.getUnitAvailability(principal.agencyId, body.unitId);
    const assignedUserIds =
      body.assignedUserIds && body.assignedUserIds.length > 0
        ? body.assignedUserIds
        : (unitRecord?.personnelUserIds ?? []);

    const authorityMode = principal.agencyConfig.authorityMode;
    const authEval = evaluateAuthorityTransition({
      authorityMode,
      origin,
      priorConfirmedState: "offered",
      targetState: "offered",
      adapterCapabilities,
    });
    if (!authEval.ok) {
      throw new ResponderTransitionError(authEval.code, authEval.message);
    }

    const nowIso = new Date().toISOString();
    const assignmentId = makeId("rasg");
    const priority =
      body.priorityOverride ??
      (incident.cadPriority != null ? String(incident.cadPriority) : String(incident.urgency ?? "moderate"));
    const incidentType =
      incident.cadNatureCode != null
        ? String(incident.cadNatureCode)
        : String(incident.category ?? incident.title ?? "Incident");

    const assignment: ResponderAssignment = {
      agencyId: principal.agencyId,
      assignmentId,
      incidentId: incident.incidentId,
      unitId: body.unitId,
      callSign: body.callSign ?? unitRecord?.callSign ?? body.unitId,
      assignedUserIds,
      confirmedState: "offered",
      requestedState: authEval.enqueueCadOutbox ? "offered" : undefined,
      authorityMode,
      authorityScope: authEval.authorityScope,
      cadSyncState: authEval.cadSyncState,
      dispatcherNote: body.dispatcherNote,
      priority,
      incidentType,
      locationSummary: incident.cadLocation ?? incident.callerAddressLine ?? undefined,
      offeredAt: nowIso,
      updatedAt: nowIso,
      version: 1,
      history: [
        {
          fromState: null,
          requestedState: "offered",
          confirmedState: "offered",
          cadSyncState: authEval.cadSyncState,
          actorId: principal.user.userId,
          actionId: body.actionId,
          serverTimestamp: nowIso,
          note: body.dispatcherNote,
        },
      ],
    };

    const httpStatus: 201 | 202 = authEval.enqueueCadOutbox ? 202 : 201;
    const responseBody = {
      assignment,
      cadSyncState: assignment.cadSyncState,
      serverTimestamp: nowIso,
    };

    const idempotency = this.repo.buildIdempotencyItem({
      agencyId: principal.agencyId,
      actorId: principal.user.userId,
      actionId: body.actionId,
      requestHash,
      statusCode: httpStatus,
      responseBody,
      assignmentId,
      unitId: body.unitId,
      resultingVersion: 1,
      nowIso,
    });

    const outbox = authEval.enqueueCadOutbox
      ? this.repo.buildCadOutboxRecord({
          agencyId: principal.agencyId,
          outboxId: makeId("cadout"),
          entityKind: "assignment",
          assignmentId,
          incidentId: incident.incidentId,
          unitId: body.unitId,
          actionId: body.actionId,
          actorId: principal.user.userId,
          requestedState: "offered",
          priorConfirmedState: "offered",
          cadSlot: principal.agencyConfig.cadSlot,
          timeoutSec: principal.agencyConfig.cadConfirmTimeoutSec,
          nowIso,
        })
      : undefined;

    const auditEvent = {
      eventId: makeId("audit"),
      agencyId: principal.agencyId,
      incidentId: incident.incidentId,
      actorId: principal.user.userId,
      actorRole: principal.user.role,
      type: AUDIT_EVENT_TYPES.RESPONDER_ASSIGNMENT_OFFERED,
      resourceType: "incident" as const,
      resourceId: assignmentId,
      details: {
        assignmentId,
        unitId: body.unitId,
        assignedUserIds,
        previousState: null,
        requestedState: "offered",
        confirmedState: assignment.confirmedState,
        cadSyncState: assignment.cadSyncState,
        authorityMode,
        actionId: body.actionId,
        correlationId,
        serverTimestamp: nowIso,
        outcome: authEval.enqueueCadOutbox ? "PENDING_CAD_CONFIRMATION" : "OFFERED",
      },
      createdAt: nowIso,
    };

    await this.repo.transactPutAssignment({
      assignment,
      isNew: true,
      idempotency,
      outbox,
      auditEvents: [auditEvent],
    });

    if (outbox) {
      await this.cadCoordinator.notifyOutboxQueued(outbox);
    }

    await this.pushService.dispatchAssignmentOffer({
      assignment,
      recipientUserIds: assignedUserIds,
    });

    return {
      httpStatus,
      idempotentReplay: false,
      assignment,
      serverTimestamp: nowIso,
    };
  }

  async acknowledgeAssignment(params: {
    principal: VerifiedResponderPrincipal;
    assignmentId: string;
    body: AcknowledgeAssignmentBody;
    adapterCapabilities?: Partial<CadAdapterCapabilities>;
    correlationId?: string;
  }): Promise<AssignmentMutationResult> {
    return this.applyTransition({
      principal: params.principal,
      assignmentId: params.assignmentId,
      logicalPath: `/api/field/responder/assignments/${params.assignmentId}/acknowledge`,
      actionId: params.body.actionId,
      expectedVersion: params.body.expectedVersion,
      targetState: "acknowledged",
      deviceId: params.body.deviceId,
      clientTimestamp: params.body.clientTimestamp,
      adapterCapabilities: params.adapterCapabilities,
      correlationId: params.correlationId,
    });
  }

  async transitionAssignment(params: {
    principal: VerifiedResponderPrincipal;
    assignmentId: string;
    body: TransitionAssignmentBody;
    adapterCapabilities?: Partial<CadAdapterCapabilities>;
    correlationId?: string;
  }): Promise<AssignmentMutationResult> {
    return this.applyTransition({
      principal: params.principal,
      assignmentId: params.assignmentId,
      logicalPath: `/api/field/responder/assignments/${params.assignmentId}/transition`,
      actionId: params.body.actionId,
      expectedVersion: params.body.expectedVersion,
      targetState: params.body.targetState,
      declineReason: params.body.declineReason,
      cancelReason: params.body.cancelReason,
      note: params.body.note,
      deviceId: params.body.deviceId,
      clientTimestamp: params.body.clientTimestamp,
      adapterCapabilities: params.adapterCapabilities,
      correlationId: params.correlationId,
    });
  }

  async reassignAssignment(params: {
    principal: VerifiedResponderPrincipal;
    assignmentId: string;
    body: ReassignAssignmentBody;
    correlationId?: string;
  }): Promise<AssignmentMutationResult> {
    const { principal, assignmentId, body, correlationId } = params;
    const logicalPath = `/api/field/responder/assignments/${assignmentId}/reassign`;
    const requestHash = computeResponderRequestHash("POST", logicalPath, {
      assignmentId,
      expectedVersion: body.expectedVersion,
      replacementUnitId: body.replacementUnitId,
      replacementUserIds: body.replacementUserIds,
      reason: body.reason,
    });

    const existingIdemp = await this.repo.getIdempotencyRecord(
      principal.agencyId,
      principal.user.userId,
      body.actionId,
    );
    if (existingIdemp) {
      if (existingIdemp.requestHash !== requestHash) {
        throw new ResponderConflictError(
          "PAYLOAD_MISMATCH",
          "actionId was already used with different reassignment parameters.",
        );
      }
      return {
        httpStatus: (existingIdemp.statusCode as 200 | 202) ?? 200,
        idempotentReplay: true,
        assignment: existingIdemp.responseBody.originalAssignment as ResponderAssignment,
        replacementAssignment: existingIdemp.responseBody.replacementAssignment as ResponderAssignment,
        serverTimestamp: String(existingIdemp.responseBody.serverTimestamp ?? existingIdemp.createdAt),
      };
    }

    const original = await this.repo.getAssignmentById(principal.agencyId, assignmentId);
    if (!original) {
      const notFoundErr = new Error("NOT_FOUND");
      (notFoundErr as Error & { statusCode?: number }).statusCode = 404;
      throw notFoundErr;
    }

    if (original.version !== body.expectedVersion) {
      throw new ResponderConflictError(
        "VERSION_CONFLICT",
        `Expected assignment version ${body.expectedVersion} but found ${original.version}.`,
        original,
      );
    }

    const validation = validateAssignmentTransition({
      fromState: original.confirmedState,
      targetState: "reassigned",
      actorKind: "supervisor",
    });
    if (!validation.ok) {
      await this.auditDeniedTransition(principal, original, "reassigned", body.actionId, validation.code, correlationId);
      throw new ResponderTransitionError(validation.code, validation.message, original);
    }

    const replacementUnit = await this.repo.getUnitAvailability(
      principal.agencyId,
      body.replacementUnitId,
    );
    const replacementUserIds =
      body.replacementUserIds && body.replacementUserIds.length > 0
        ? body.replacementUserIds
        : (replacementUnit?.personnelUserIds ?? []);

    const nowIso = new Date().toISOString();
    const newAssignmentId = makeId("rasg");
    const authorityMode = principal.agencyConfig.authorityMode;
    const isCadAuth = authorityMode === "CAD_AUTHORITATIVE";

    const updatedOriginal: ResponderAssignment = {
      ...original,
      confirmedState: "reassigned",
      requestedState: undefined,
      replacedByAssignmentId: newAssignmentId,
      reassignedAt: nowIso,
      cancelReason: body.reason,
      updatedAt: nowIso,
      version: original.version + 1,
      history: [
        ...original.history.slice(-49),
        {
          fromState: original.confirmedState,
          requestedState: "reassigned",
          confirmedState: "reassigned",
          cadSyncState: original.cadSyncState,
          actorId: principal.user.userId,
          actionId: body.actionId,
          clientTimestamp: body.clientTimestamp,
          serverTimestamp: nowIso,
          note: `Reassigned to ${body.replacementUnitId}: ${body.reason}`,
        },
      ],
    };

    const replacementAssignment: ResponderAssignment = {
      agencyId: principal.agencyId,
      assignmentId: newAssignmentId,
      incidentId: original.incidentId,
      incidentNumber: original.incidentNumber,
      unitId: body.replacementUnitId,
      callSign: body.replacementCallSign ?? replacementUnit?.callSign ?? body.replacementUnitId,
      assignedUserIds: replacementUserIds,
      confirmedState: "offered",
      requestedState: isCadAuth ? "offered" : undefined,
      authorityMode,
      authorityScope: isCadAuth ? "CAD" : "RC_LOCAL",
      cadSyncState: isCadAuth
        ? "PENDING_CAD_CONFIRMATION"
        : authorityMode === "CAD_READ_ONLY"
          ? "READ_ONLY_NO_WRITEBACK"
          : "NOT_APPLICABLE",
      dispatcherNote: original.dispatcherNote,
      priority: original.priority,
      incidentType: original.incidentType,
      locationSummary: original.locationSummary,
      replacesAssignmentId: original.assignmentId,
      offeredAt: nowIso,
      updatedAt: nowIso,
      version: 1,
      history: [
        {
          fromState: null,
          requestedState: "offered",
          confirmedState: "offered",
          cadSyncState: isCadAuth ? "PENDING_CAD_CONFIRMATION" : "NOT_APPLICABLE",
          actorId: principal.user.userId,
          actionId: body.actionId,
          clientTimestamp: body.clientTimestamp,
          serverTimestamp: nowIso,
          note: `Reassigned from ${original.unitId}: ${body.reason}`,
        },
      ],
    };

    const httpStatus: 200 | 202 = isCadAuth ? 202 : 200;
    const responseBody = {
      originalAssignment: updatedOriginal,
      replacementAssignment,
      serverTimestamp: nowIso,
    };

    const idempotency = this.repo.buildIdempotencyItem({
      agencyId: principal.agencyId,
      actorId: principal.user.userId,
      actionId: body.actionId,
      requestHash,
      statusCode: httpStatus,
      responseBody,
      assignmentId: updatedOriginal.assignmentId,
      unitId: body.replacementUnitId,
      resultingVersion: updatedOriginal.version,
      nowIso,
    });

    const outbox = isCadAuth
      ? this.repo.buildCadOutboxRecord({
          agencyId: principal.agencyId,
          outboxId: makeId("cadout"),
          entityKind: "assignment",
          assignmentId: newAssignmentId,
          incidentId: original.incidentId,
          unitId: body.replacementUnitId,
          actionId: body.actionId,
          actorId: principal.user.userId,
          requestedState: "offered",
          priorConfirmedState: "offered",
          cadSlot: principal.agencyConfig.cadSlot,
          timeoutSec: principal.agencyConfig.cadConfirmTimeoutSec,
          nowIso,
        })
      : undefined;

    const reassignAudit = {
      eventId: makeId("audit"),
      agencyId: principal.agencyId,
      incidentId: original.incidentId,
      actorId: principal.user.userId,
      actorRole: principal.user.role,
      type: AUDIT_EVENT_TYPES.RESPONDER_ASSIGNMENT_REASSIGNED,
      resourceType: "incident" as const,
      resourceId: original.assignmentId,
      details: {
        assignmentId: original.assignmentId,
        replacedByAssignmentId: newAssignmentId,
        previousUnitId: original.unitId,
        replacementUnitId: body.replacementUnitId,
        previousState: original.confirmedState,
        requestedState: "reassigned",
        confirmedState: "reassigned",
        authorityMode,
        reason: body.reason,
        actionId: body.actionId,
        correlationId,
        serverTimestamp: nowIso,
        outcome: "REASSIGNED",
      },
      createdAt: nowIso,
    };

    const newOfferAudit = {
      eventId: makeId("audit"),
      agencyId: principal.agencyId,
      incidentId: original.incidentId,
      actorId: principal.user.userId,
      actorRole: principal.user.role,
      type: AUDIT_EVENT_TYPES.RESPONDER_ASSIGNMENT_OFFERED,
      resourceType: "incident" as const,
      resourceId: newAssignmentId,
      details: {
        assignmentId: newAssignmentId,
        replacesAssignmentId: original.assignmentId,
        unitId: body.replacementUnitId,
        assignedUserIds: replacementUserIds,
        previousState: null,
        requestedState: "offered",
        confirmedState: "offered",
        cadSyncState: replacementAssignment.cadSyncState,
        authorityMode,
        actionId: body.actionId,
        correlationId,
        serverTimestamp: nowIso,
        outcome: isCadAuth ? "PENDING_CAD_CONFIRMATION" : "OFFERED",
      },
      createdAt: nowIso,
    };

    await this.repo.transactPutAssignment({
      assignment: updatedOriginal,
      expectedVersion: body.expectedVersion,
      isNew: false,
      replacementAssignment,
      idempotency,
      outbox,
      auditEvents: [reassignAudit, newOfferAudit],
    });

    if (outbox) {
      await this.cadCoordinator.notifyOutboxQueued(outbox);
    }

    await this.pushService.broadcastToAgencyRolesAndUsers({
      agencyId: principal.agencyId,
      targetUserIds: [...original.assignedUserIds, ...replacementUserIds],
      includeSupervisors: true,
      event: {
        type: "responder.assignment.reassigned",
        data: {
          originalAssignmentId: original.assignmentId,
          replacementAssignmentId: newAssignmentId,
          incidentId: original.incidentId,
          previousUnitId: original.unitId,
          newUnitId: body.replacementUnitId,
          reason: body.reason,
          updatedAt: nowIso,
        },
      },
    });

    await this.pushService.dispatchAssignmentOffer({
      assignment: replacementAssignment,
      recipientUserIds: replacementUserIds,
    });

    return {
      httpStatus,
      idempotentReplay: false,
      assignment: updatedOriginal,
      replacementAssignment,
      serverTimestamp: nowIso,
    };
  }

  async sendIncidentMessage(params: {
    principal: VerifiedResponderPrincipal;
    incident: Incident;
    body: ResponderSendMessageBody;
    correlationId?: string;
  }): Promise<{
    idempotentReplay: boolean;
    messageId: string;
    serverTimestamp: string;
    deliveryState: "SERVER_CONFIRMED";
  }> {
    const { principal, incident, body, correlationId } = params;
    const logicalPath = `/api/field/responder/incidents/${incident.incidentId}/messages`;
    const requestHash = computeResponderRequestHash("POST", logicalPath, {
      incidentId: incident.incidentId,
      text: body.text,
    });

    if (this.repo.isConfigured()) {
      const existingIdemp = await this.repo.getIdempotencyRecord(
        principal.agencyId,
        principal.user.userId,
        body.actionId,
      );
      if (existingIdemp) {
        if (existingIdemp.requestHash !== requestHash) {
          throw new ResponderConflictError(
            "PAYLOAD_MISMATCH",
            "actionId was already used with a different message text.",
          );
        }
        return {
          idempotentReplay: true,
          messageId: String(existingIdemp.responseBody.messageId),
          serverTimestamp: String(existingIdemp.responseBody.serverTimestamp),
          deliveryState: "SERVER_CONFIRMED",
        };
      }
    }

    const saved = await this.messageStore.putMessage({
      agencyId: principal.agencyId,
      incidentId: incident.incidentId,
      actorId: principal.user.userId,
      text: body.text,
    });

    try {
      await this.timeline.addNote(principal.user, incident.incidentId, {
        content: `[Field ${principal.membership?.assignedUnitId ?? principal.user.role}] ${body.text}`,
      });
    } catch {
      // Optional timeline mirror.
    }

    const auditEvent = {
      eventId: makeId("audit"),
      agencyId: principal.agencyId,
      incidentId: incident.incidentId,
      actorId: principal.user.userId,
      actorRole: principal.user.role,
      type: AUDIT_EVENT_TYPES.RESPONDER_MESSAGE_SENT,
      resourceType: "incident" as const,
      resourceId: saved.messageId,
      details: {
        messageId: saved.messageId,
        deviceId: body.deviceId,
        actionId: body.actionId,
        clientTimestamp: body.clientTimestamp,
        serverTimestamp: saved.createdAt,
        correlationId,
        excerptLength: body.text.length,
      },
      createdAt: saved.createdAt,
    };

    try {
      await this.audits.create(auditEvent);
    } catch {
      // Non-fatal.
    }

    return {
      idempotentReplay: false,
      messageId: saved.messageId,
      serverTimestamp: saved.createdAt,
      deliveryState: "SERVER_CONFIRMED",
    };
  }

  /**
   * Executes an ordered offline outbox batch from iOS or Android.
   * Each operation carries its own `actionId` and `expectedVersion`, guaranteeing
   * idempotent replay, conflict detection, and expiration enforcement.
   */
  async executeBatchSync(params: {
    principal: VerifiedResponderPrincipal;
    request: BatchSyncRequest;
    correlationId?: string;
  }): Promise<BatchSyncResponse> {
    const { principal, request, correlationId } = params;
    const sorted = [...request.operations].sort((a, b) => a.seq - b.seq);
    const results: BatchSyncResultItem[] = [];
    const nowMs = Date.now();

    for (const op of sorted) {
      const serverNow = new Date().toISOString();
      const clientMs = Date.parse(op.body.clientTimestamp);
      if (Number.isFinite(clientMs) && nowMs - clientMs > MAX_OFFLINE_ACTION_AGE_MS) {
        results.push({
          seq: op.seq,
          actionId: op.body.actionId,
          outcome: "EXPIRED",
          statusCode: 410,
          errorCode: "OFFLINE_ACTION_EXPIRED",
          message: "Queued offline action exceeded maximum 24-hour retention window.",
          serverTimestamp: serverNow,
        });
        continue;
      }

      try {
        if (op.kind === "acknowledge_assignment") {
          await this.authz.requirePermission(principal, "responder.assignments.acknowledge");
          const out = await this.acknowledgeAssignment({
            principal,
            assignmentId: op.assignmentId,
            body: { ...op.body, deviceId: op.body.deviceId ?? request.deviceId },
            correlationId,
          });
          results.push({
            seq: op.seq,
            actionId: op.body.actionId,
            outcome: out.idempotentReplay
              ? "DUPLICATE_REPLAY"
              : out.httpStatus === 202
                ? "PENDING_CAD"
                : "APPLIED",
            statusCode: out.httpStatus,
            serverTimestamp: out.serverTimestamp,
            entity: out.assignment,
          });
        } else if (op.kind === "transition_assignment") {
          await this.authz.requirePermission(principal, "responder.status.update");
          const out = await this.transitionAssignment({
            principal,
            assignmentId: op.assignmentId,
            body: { ...op.body, deviceId: op.body.deviceId ?? request.deviceId },
            correlationId,
          });
          results.push({
            seq: op.seq,
            actionId: op.body.actionId,
            outcome: out.idempotentReplay
              ? "DUPLICATE_REPLAY"
              : out.httpStatus === 202
                ? "PENDING_CAD"
                : "APPLIED",
            statusCode: out.httpStatus,
            serverTimestamp: out.serverTimestamp,
            entity: out.assignment,
          });
        } else if (op.kind === "update_unit_availability") {
          await this.authz.requirePermission(principal, "responder.unit.availability.update");
          const out = await this.unitService.updateUnitAvailability({
            principal,
            unitId: op.unitId,
            body: { ...op.body, deviceId: op.body.deviceId ?? request.deviceId },
            correlationId,
          });
          results.push({
            seq: op.seq,
            actionId: op.body.actionId,
            outcome: out.idempotentReplay
              ? "DUPLICATE_REPLAY"
              : out.httpStatus === 202
                ? "PENDING_CAD"
                : "APPLIED",
            statusCode: out.httpStatus,
            serverTimestamp: out.serverTimestamp,
            entity: out.unitAvailability,
          });
        } else if (op.kind === "send_incident_message") {
          await this.authz.requirePermission(principal, "responder.messages.send");
          const incident = await this.incidents.get(op.incidentId, principal.user);
          if (!incident) {
            results.push({
              seq: op.seq,
              actionId: op.body.actionId,
              outcome: "CONFLICT",
              statusCode: 404,
              errorCode: "INCIDENT_NOT_FOUND",
              message: "Incident not found.",
              serverTimestamp: serverNow,
            });
            continue;
          }
          const incidentAssignments = await this.repo.listAssignmentsByIncident(
            principal.agencyId,
            op.incidentId,
          );
          await this.authz.assertCanAccessIncident({
            principal,
            incident,
            incidentAssignments,
          });
          const out = await this.sendIncidentMessage({
            principal,
            incident,
            body: { ...op.body, deviceId: op.body.deviceId ?? request.deviceId },
            correlationId,
          });
          results.push({
            seq: op.seq,
            actionId: op.body.actionId,
            outcome: out.idempotentReplay ? "DUPLICATE_REPLAY" : "APPLIED",
            statusCode: 201,
            serverTimestamp: out.serverTimestamp,
            entity: { messageId: out.messageId, deliveryState: out.deliveryState },
          });
        }
      } catch (err) {
        if (err instanceof ResponderConflictError || err instanceof ResponderTransitionError) {
          results.push({
            seq: op.seq,
            actionId: op.body.actionId,
            outcome: "CONFLICT",
            statusCode: 409,
            errorCode: err.errorCode,
            message: err.message,
            serverTimestamp: serverNow,
            entity:
              err instanceof ResponderConflictError
                ? err.currentEntity
                : err.currentAssignment,
          });
        } else if (err instanceof ResponderForbiddenError) {
          results.push({
            seq: op.seq,
            actionId: op.body.actionId,
            outcome: "FORBIDDEN",
            statusCode: 403,
            errorCode: err.errorCode,
            message: err.message,
            serverTimestamp: serverNow,
          });
        } else {
          results.push({
            seq: op.seq,
            actionId: op.body.actionId,
            outcome: "VALIDATION_ERROR",
            statusCode: 400,
            errorCode: "SYNC_OPERATION_FAILED",
            message: err instanceof Error ? err.message : "Operation failed",
            serverTimestamp: serverNow,
          });
        }
      }
    }

    return {
      deviceId: request.deviceId,
      results,
      serverTime: new Date().toISOString(),
    };
  }

  // ─── Internal Shared Transition Pipeline ───────────────────────────────────

  private async applyTransition(params: {
    principal: VerifiedResponderPrincipal;
    assignmentId: string;
    logicalPath: string;
    actionId: string;
    expectedVersion: number;
    targetState: ResponderAssignmentState;
    declineReason?: string;
    cancelReason?: string;
    note?: string;
    deviceId?: string;
    clientTimestamp: string;
    adapterCapabilities?: Partial<CadAdapterCapabilities>;
    correlationId?: string;
  }): Promise<AssignmentMutationResult> {
    const {
      principal,
      assignmentId,
      logicalPath,
      actionId,
      expectedVersion,
      targetState,
      declineReason,
      cancelReason,
      note,
      deviceId,
      clientTimestamp,
      adapterCapabilities,
      correlationId,
    } = params;

    const requestHash = computeResponderRequestHash("POST", logicalPath, {
      assignmentId,
      expectedVersion,
      targetState,
      declineReason,
      cancelReason,
    });

    // 1. Idempotency replay / payload consistency check.
    const existingIdemp = await this.repo.getIdempotencyRecord(
      principal.agencyId,
      principal.user.userId,
      actionId,
    );
    if (existingIdemp) {
      if (existingIdemp.requestHash !== requestHash) {
        throw new ResponderConflictError(
          "PAYLOAD_MISMATCH",
          "actionId was already used with a different transition payload.",
        );
      }
      return {
        httpStatus: (existingIdemp.statusCode as 200 | 202) ?? 200,
        idempotentReplay: true,
        assignment: existingIdemp.responseBody.assignment as ResponderAssignment,
        serverTimestamp: String(existingIdemp.responseBody.serverTimestamp ?? existingIdemp.createdAt),
      };
    }

    const existing = await this.repo.getAssignmentById(principal.agencyId, assignmentId);
    if (!existing) {
      const notFoundErr = new Error("NOT_FOUND");
      (notFoundErr as Error & { statusCode?: number }).statusCode = 404;
      throw notFoundErr;
    }

    if (!this.authz.isActorAssignedToAssignment(principal, existing)) {
      throw new ResponderForbiddenError(
        "INCIDENT_ACCESS_DENIED",
        "You are not assigned to this responder assignment.",
      );
    }

    if (existing.version !== expectedVersion) {
      throw new ResponderConflictError(
        "VERSION_CONFLICT",
        `Expected assignment version ${expectedVersion} but found ${existing.version}.`,
        existing,
      );
    }

    const actorKind = this.resolveActorKind(principal);
    const validation = validateAssignmentTransition({
      fromState: existing.confirmedState,
      targetState,
      actorKind,
      declineReason,
    });

    if (!validation.ok) {
      await this.auditDeniedTransition(
        principal,
        existing,
        targetState,
        actionId,
        validation.code,
        correlationId,
      );
      throw new ResponderTransitionError(validation.code, validation.message, existing);
    }

    const authEval = evaluateAuthorityTransition({
      authorityMode: principal.agencyConfig.authorityMode,
      origin: "rc_actor",
      priorConfirmedState: existing.confirmedState,
      targetState,
      adapterCapabilities,
    });

    if (!authEval.ok) {
      await this.auditDeniedTransition(
        principal,
        existing,
        targetState,
        actionId,
        authEval.code,
        correlationId,
      );
      throw new ResponderTransitionError(authEval.code, authEval.message, existing);
    }

    const nowIso = new Date().toISOString();
    const confirmed = authEval.confirmedState;

    const nextAssignment: ResponderAssignment = {
      ...existing,
      confirmedState: confirmed,
      requestedState: authEval.requestedState,
      authorityMode: principal.agencyConfig.authorityMode,
      authorityScope: authEval.authorityScope,
      cadSyncState: authEval.cadSyncState,
      cadRejectReason: undefined,
      declineReason: targetState === "declined" ? declineReason : existing.declineReason,
      cancelReason: targetState === "cancelled" ? cancelReason : existing.cancelReason,
      ackedAt:
        confirmed === "acknowledged" || validation.implicitAck
          ? (existing.ackedAt ?? nowIso)
          : existing.ackedAt,
      enRouteAt: confirmed === "en_route" ? (existing.enRouteAt ?? nowIso) : existing.enRouteAt,
      onSceneAt: confirmed === "on_scene" ? (existing.onSceneAt ?? nowIso) : existing.onSceneAt,
      clearedAt: confirmed === "cleared" ? (existing.clearedAt ?? nowIso) : existing.clearedAt,
      declinedAt: confirmed === "declined" ? (existing.declinedAt ?? nowIso) : existing.declinedAt,
      cancelledAt: confirmed === "cancelled" ? (existing.cancelledAt ?? nowIso) : existing.cancelledAt,
      updatedAt: nowIso,
      version: existing.version + 1,
      history: [
        ...existing.history.slice(-49),
        {
          fromState: existing.confirmedState,
          requestedState: targetState,
          confirmedState: authEval.enqueueCadOutbox ? null : confirmed,
          cadSyncState: authEval.cadSyncState,
          actorId: principal.user.userId,
          deviceId,
          actionId,
          clientTimestamp,
          serverTimestamp: nowIso,
          note: declineReason ?? cancelReason ?? note,
        },
      ],
    };

    const responseBody = {
      assignment: nextAssignment,
      confirmedState: nextAssignment.confirmedState,
      requestedState: nextAssignment.requestedState,
      cadSyncState: nextAssignment.cadSyncState,
      serverTimestamp: nowIso,
    };

    const idempotency = this.repo.buildIdempotencyItem({
      agencyId: principal.agencyId,
      actorId: principal.user.userId,
      actionId,
      requestHash,
      statusCode: authEval.httpStatus,
      responseBody,
      assignmentId: nextAssignment.assignmentId,
      unitId: nextAssignment.unitId,
      resultingVersion: nextAssignment.version,
      nowIso,
    });

    const outbox = authEval.enqueueCadOutbox
      ? this.repo.buildCadOutboxRecord({
          agencyId: principal.agencyId,
          outboxId: makeId("cadout"),
          entityKind: "assignment",
          assignmentId: nextAssignment.assignmentId,
          incidentId: nextAssignment.incidentId,
          unitId: nextAssignment.unitId,
          actionId,
          actorId: principal.user.userId,
          requestedState: targetState,
          priorConfirmedState: existing.confirmedState,
          cadSlot: principal.agencyConfig.cadSlot,
          timeoutSec: principal.agencyConfig.cadConfirmTimeoutSec,
          nowIso,
        })
      : undefined;

    const auditType = this.resolveTransitionAuditType(targetState, authEval.enqueueCadOutbox);
    const auditEvent = {
      eventId: makeId("audit"),
      agencyId: principal.agencyId,
      incidentId: existing.incidentId,
      actorId: principal.user.userId,
      actorRole: principal.user.role,
      type: auditType,
      resourceType: "incident" as const,
      resourceId: existing.assignmentId,
      details: {
        assignmentId: existing.assignmentId,
        unitId: existing.unitId,
        deviceId,
        previousState: existing.confirmedState,
        requestedState: targetState,
        confirmedState: nextAssignment.confirmedState,
        cadSyncState: nextAssignment.cadSyncState,
        authorityMode: principal.agencyConfig.authorityMode,
        authorityScope: nextAssignment.authorityScope,
        actionId,
        clientTimestamp,
        serverTimestamp: nowIso,
        correlationId,
        outcome: authEval.enqueueCadOutbox ? "PENDING_CAD_CONFIRMATION" : "CONFIRMED",
      },
      createdAt: nowIso,
    };

    await this.repo.transactPutAssignment({
      assignment: nextAssignment,
      expectedVersion,
      isNew: false,
      idempotency,
      outbox,
      auditEvents: [auditEvent],
    });

    if (outbox) {
      await this.cadCoordinator.notifyOutboxQueued(outbox);
    }

    await this.pushService.broadcastToAgencyRolesAndUsers({
      agencyId: principal.agencyId,
      targetUserIds: nextAssignment.assignedUserIds,
      includeSupervisors: true,
      event: {
        type: "responder.assignment.updated",
        data: {
          assignmentId: nextAssignment.assignmentId,
          incidentId: nextAssignment.incidentId,
          unitId: nextAssignment.unitId,
          confirmedState: nextAssignment.confirmedState,
          requestedState: nextAssignment.requestedState,
          cadSyncState: nextAssignment.cadSyncState,
          authorityScope: nextAssignment.authorityScope,
          actionId,
          updatedAt: nowIso,
          version: nextAssignment.version,
        },
      },
    });

    return {
      httpStatus: authEval.httpStatus,
      idempotentReplay: false,
      assignment: nextAssignment,
      serverTimestamp: nowIso,
    };
  }

  private resolveActorKind(principal: VerifiedResponderPrincipal): TransitionActorKind {
    if (
      principal.effectivePermissions.has("responder.supervisor.view") ||
      principal.subtype === "field_supervisor"
    ) {
      return "supervisor";
    }
    if (
      principal.normalizedRole === "dispatcher" ||
      principal.normalizedRole === "campus_dispatch" ||
      principal.effectivePermissions.has("responder.assignments.manage")
    ) {
      return "dispatcher";
    }
    return "assigned_responder";
  }

  private resolveTransitionAuditType(
    targetState: ResponderAssignmentState,
    pendingCad: boolean,
  ): string {
    if (pendingCad) return AUDIT_EVENT_TYPES.RESPONDER_STATUS_TRANSITION_REQUESTED;
    switch (targetState) {
      case "acknowledged":
        return AUDIT_EVENT_TYPES.RESPONDER_ASSIGNMENT_ACKNOWLEDGED;
      case "cleared":
        return AUDIT_EVENT_TYPES.RESPONDER_ASSIGNMENT_CLEARED;
      case "declined":
        return AUDIT_EVENT_TYPES.RESPONDER_ASSIGNMENT_DECLINED;
      case "cancelled":
        return AUDIT_EVENT_TYPES.RESPONDER_ASSIGNMENT_CANCELLED;
      default:
        return AUDIT_EVENT_TYPES.RESPONDER_STATUS_TRANSITION_CONFIRMED;
    }
  }

  private async auditDeniedTransition(
    principal: VerifiedResponderPrincipal,
    assignment: ResponderAssignment,
    requestedState: ResponderAssignmentState,
    actionId: string,
    reasonCode: string,
    correlationId?: string,
  ): Promise<void> {
    try {
      await this.audits.create({
        eventId: makeId("audit"),
        agencyId: principal.agencyId,
        incidentId: assignment.incidentId,
        actorId: principal.user.userId,
        actorRole: principal.user.role,
        type: AUDIT_EVENT_TYPES.RESPONDER_TRANSITION_DENIED,
        resourceType: "incident",
        resourceId: assignment.assignmentId,
        details: {
          assignmentId: assignment.assignmentId,
          unitId: assignment.unitId,
          previousState: assignment.confirmedState,
          requestedState,
          confirmedState: assignment.confirmedState,
          authorityMode: principal.agencyConfig.authorityMode,
          actionId,
          reasonCode,
          correlationId,
          outcome: "DENIED",
        },
        createdAt: new Date().toISOString(),
      });
    } catch {
      // Non-fatal.
    }
  }
}

export const responderAssignmentService = new ResponderAssignmentService();
