import { AUDIT_EVENT_TYPES } from "rapid-cortex-security";
import type {
  PutUnitAvailabilityBody,
  UnitAvailability,
} from "rapid-cortex-shared";
import { makeId } from "../../lib/ids.js";
import {
  computeResponderRequestHash,
  ResponderConflictError,
  ResponderOpsRepository,
  responderOpsRepository,
} from "../../repositories/responderOpsRepository.js";
import { ResponderForbiddenError, type VerifiedResponderPrincipal } from "./authz.js";
import { cadAuthorityCoordinator, CadAuthorityCoordinator } from "./cadAuthorityCoordinator.js";
import { responderPushDeliveryService, ResponderPushDeliveryService } from "./pushDeliveryService.js";

export type UnitAvailabilityMutationResult = {
  httpStatus: 200 | 202;
  idempotentReplay: boolean;
  unitAvailability: UnitAvailability;
  serverTimestamp: string;
};

export class UnitAvailabilityService {
  constructor(
    private readonly repo: ResponderOpsRepository = responderOpsRepository,
    private readonly cadCoordinator: CadAuthorityCoordinator = cadAuthorityCoordinator,
    private readonly pushService: ResponderPushDeliveryService = responderPushDeliveryService,
  ) {}

  async getForPrincipal(principal: VerifiedResponderPrincipal): Promise<UnitAvailability | null> {
    const unitId = principal.membership?.assignedUnitId;
    if (!unitId || !this.repo.isConfigured()) return null;
    return this.repo.getUnitAvailability(principal.agencyId, unitId);
  }

  async listUnits(principal: VerifiedResponderPrincipal): Promise<UnitAvailability[]> {
    if (!this.repo.isConfigured()) return [];
    return this.repo.listUnitsByAgency(principal.agencyId);
  }

  async updateUnitAvailability(params: {
    principal: VerifiedResponderPrincipal;
    unitId: string;
    body: PutUnitAvailabilityBody;
    correlationId?: string;
  }): Promise<UnitAvailabilityMutationResult> {
    const { principal, unitId, body, correlationId } = params;
    const logicalPath = `/api/field/responder/units/${unitId}/availability`;
    const hashPayload = {
      unitId,
      availability: body.availability,
      expectedVersion: body.expectedVersion,
      personnelUserIds: body.personnelUserIds,
      reason: body.reason,
    };
    const requestHash = computeResponderRequestHash("PUT", logicalPath, hashPayload);

    // 1. Idempotency check BEFORE any mutation or side effect.
    const existingIdemp = await this.repo.getIdempotencyRecord(
      principal.agencyId,
      principal.user.userId,
      body.actionId,
    );
    if (existingIdemp) {
      if (existingIdemp.requestHash !== requestHash) {
        throw new ResponderConflictError(
          "PAYLOAD_MISMATCH",
          "actionId was already used with a different request payload.",
        );
      }
      return {
        httpStatus: (existingIdemp.statusCode as 200 | 202) ?? 200,
        idempotentReplay: true,
        unitAvailability: existingIdemp.responseBody.unitAvailability as UnitAvailability,
        serverTimestamp: String(existingIdemp.responseBody.serverTimestamp ?? existingIdemp.createdAt),
      };
    }

    const existing = await this.repo.getUnitAvailability(principal.agencyId, unitId);

    // Verify caller belongs to unit or holds supervisor/manage grant.
    const isSupervisorOrManager =
      principal.effectivePermissions.has("responder.assignments.manage") ||
      principal.effectivePermissions.has("responder.supervisor.view");
    const isAssignedMember =
      principal.membership?.assignedUnitId === unitId ||
      (existing?.personnelUserIds.includes(principal.user.userId) ?? false);

    if (!isSupervisorOrManager && !isAssignedMember && existing !== null) {
      throw new ResponderForbiddenError(
        "FORBIDDEN",
        "You are not authorized to change availability for another unit.",
      );
    }

    const currentVersion = existing?.version ?? 0;
    if (body.expectedVersion !== undefined && body.expectedVersion !== currentVersion) {
      throw new ResponderConflictError(
        "VERSION_CONFLICT",
        `Expected unit version ${body.expectedVersion} but found ${currentVersion}.`,
        existing,
      );
    }

    const activeAssignments = await this.repo.listActiveAssignmentsForUnit(
      principal.agencyId,
      unitId,
    );
    const activeCount = activeAssignments.length;

    if (
      (body.availability === "off_duty" || body.availability === "out_of_service") &&
      activeCount > 0 &&
      !(isSupervisorOrManager && body.forceClearActiveCheck)
    ) {
      throw new ResponderConflictError(
        "ACTIVE_ASSIGNMENTS_PRESENT",
        `Unit ${unitId} has ${activeCount} active assignment(s); clear or reassign before going ${body.availability}.`,
        existing,
      );
    }

    const nowIso = new Date().toISOString();
    const authorityMode = principal.agencyConfig.authorityMode;
    const isCadAuth = authorityMode === "CAD_AUTHORITATIVE";

    const nextUnit: UnitAvailability = {
      agencyId: principal.agencyId,
      unitId,
      callSign: body.callSign ?? existing?.callSign ?? unitId,
      unitType: body.unitType ?? existing?.unitType ?? "patrol",
      discipline:
        body.discipline ??
        existing?.discipline ??
        principal.subtype ??
        "law_enforcement",
      availability: isCadAuth
        ? (existing?.availability ?? "unavailable")
        : body.availability,
      requestedAvailability: isCadAuth ? body.availability : undefined,
      cadReportedAvailability: existing?.cadReportedAvailability,
      authorityScope: isCadAuth ? "CAD" : "RC_LOCAL",
      cadSyncState: isCadAuth
        ? "PENDING_CAD_CONFIRMATION"
        : authorityMode === "CAD_READ_ONLY"
          ? "READ_ONLY_NO_WRITEBACK"
          : "NOT_APPLICABLE",
      personnelUserIds:
        body.personnelUserIds ??
        existing?.personnelUserIds ??
        [principal.user.userId],
      primaryLeadUserId:
        body.primaryLeadUserId ??
        existing?.primaryLeadUserId ??
        principal.user.userId,
      activeAssignmentCount: activeCount,
      reason: body.reason,
      updatedAt: nowIso,
      updatedBy: principal.user.userId,
      version: currentVersion + 1,
    };

    const httpStatus: 200 | 202 = isCadAuth ? 202 : 200;
    const responseBody = {
      unitAvailability: nextUnit,
      cadSyncState: nextUnit.cadSyncState,
      serverTimestamp: nowIso,
    };

    const idempotency = this.repo.buildIdempotencyItem({
      agencyId: principal.agencyId,
      actorId: principal.user.userId,
      actionId: body.actionId,
      requestHash,
      statusCode: httpStatus,
      responseBody,
      unitId,
      resultingVersion: nextUnit.version,
      nowIso,
    });

    const outbox = isCadAuth
      ? this.repo.buildCadOutboxRecord({
          agencyId: principal.agencyId,
          outboxId: makeId("cadout"),
          entityKind: "unit_availability",
          unitId,
          actionId: body.actionId,
          actorId: principal.user.userId,
          requestedState: body.availability,
          priorConfirmedState: existing?.availability ?? "unavailable",
          cadSlot: principal.agencyConfig.cadSlot,
          timeoutSec: principal.agencyConfig.cadConfirmTimeoutSec,
          nowIso,
        })
      : undefined;

    const auditEvent = {
      eventId: makeId("audit"),
      agencyId: principal.agencyId,
      actorId: principal.user.userId,
      actorRole: principal.user.role,
      type: AUDIT_EVENT_TYPES.UNIT_AVAILABILITY_CHANGED,
      resourceType: "agency" as const,
      resourceId: unitId,
      details: {
        unitId,
        deviceId: body.deviceId,
        previousState: existing?.availability ?? null,
        requestedState: body.availability,
        confirmedState: nextUnit.availability,
        cadSyncState: nextUnit.cadSyncState,
        authorityMode,
        actionId: body.actionId,
        clientTimestamp: body.clientTimestamp,
        serverTimestamp: nowIso,
        correlationId,
        outcome: isCadAuth ? "PENDING_CAD_CONFIRMATION" : "CONFIRMED",
      },
      createdAt: nowIso,
    };

    await this.repo.transactPutUnitAvailability({
      unit: nextUnit,
      expectedVersion: currentVersion,
      isNew: existing === null,
      idempotency,
      outbox,
      auditEvent,
    });

    if (outbox) {
      await this.cadCoordinator.notifyOutboxQueued(outbox);
    }

    await this.pushService.broadcastToAgencyRolesAndUsers({
      agencyId: principal.agencyId,
      targetUserIds: nextUnit.personnelUserIds,
      includeSupervisors: true,
      event: {
        type: "responder.unit.availability_changed",
        data: {
          unitId: nextUnit.unitId,
          callSign: nextUnit.callSign,
          availability: nextUnit.availability,
          cadSyncState: nextUnit.cadSyncState,
          activeAssignmentCount: nextUnit.activeAssignmentCount,
          updatedAt: nowIso,
          version: nextUnit.version,
        },
      },
    });

    return {
      httpStatus,
      idempotentReplay: false,
      unitAvailability: nextUnit,
      serverTimestamp: nowIso,
    };
  }
}

export const unitAvailabilityService = new UnitAvailabilityService();
