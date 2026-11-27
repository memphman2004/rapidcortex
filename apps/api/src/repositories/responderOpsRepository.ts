import { createHash } from "crypto";
import {
  ConditionalCheckFailedException,
  TransactionCanceledException,
} from "@aws-sdk/client-dynamodb";
import {
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
  type TransactWriteCommandInput,
} from "@aws-sdk/lib-dynamodb";
import {
  ACTIVE_ASSIGNMENT_STATES,
  isTerminalAssignmentState,
  type AgencyResponderConfig,
  type AssignmentDeliveryAttempt,
  type AuditEvent,
  type CadAuthorityMode,
  type CadSyncState,
  type ResponderAssignment,
  type ResponderDevice,
  type ResponderMembership,
  type UnitAvailability,
} from "rapid-cortex-shared";
import { env } from "../lib/env.js";
import { AuditRepository } from "./auditRepository.js";
import { ddb } from "./baseRepository.js";

const IDEMPOTENCY_TTL_SEC = 48 * 3600;
const DELIVERY_TTL_SEC = 90 * 24 * 3600;

export type ActionIdempotencyRecord = {
  pk: string;
  sk: string;
  agencyId: string;
  actorId: string;
  actionId: string;
  requestHash: string;
  statusCode: number;
  responseBody: Record<string, unknown>;
  assignmentId?: string;
  unitId?: string;
  resultingVersion?: number;
  createdAt: string;
  ttl: number;
  itemType: "ACTION_IDEMPOTENCY";
};

export type CadReconciliationOutboxRecord = {
  pk: string;
  sk: string;
  gsi1pk: string;
  gsi1sk: string;
  agencyId: string;
  outboxId: string;
  entityKind: "assignment" | "unit_availability";
  assignmentId?: string;
  incidentId?: string;
  unitId: string;
  actionId: string;
  actorId: string;
  requestedState: string;
  priorConfirmedState: string;
  cadSlot?: string;
  cadSyncState: CadSyncState;
  externalCorrelationId?: string;
  attempts: number;
  lastError?: string;
  createdAt: string;
  deadlineAt: string;
  updatedAt: string;
  itemType: "CAD_OUTBOX";
};

export class ResponderConflictError extends Error {
  readonly statusCode = 409;
  constructor(
    public readonly errorCode:
      | "VERSION_CONFLICT"
      | "PAYLOAD_MISMATCH"
      | "CONCURRENT_ASSIGNMENT_LIMIT"
      | "ACTIVE_ASSIGNMENTS_PRESENT",
    message: string,
    public readonly currentEntity?: unknown,
  ) {
    super(message);
    this.name = "ResponderConflictError";
  }
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function computeResponderRequestHash(
  method: string,
  logicalPath: string,
  payload: unknown,
): string {
  return createHash("sha256")
    .update(`${method.toUpperCase()}|${logicalPath}|${canonicalJson(payload)}`)
    .digest("hex");
}

function pk(agencyId: string): string {
  if (!agencyId || !agencyId.trim()) {
    throw new Error("TENANT_AGENCY_ID_REQUIRED");
  }
  return `AGENCY#${agencyId.trim()}`;
}

export class ResponderOpsRepository {
  private readonly audits = new AuditRepository();

  private table(): string {
    const t = env.responderOpsTable?.trim();
    if (!t) throw new Error("RESPONDER_OPS_TABLE_NOT_CONFIGURED");
    return t;
  }

  isConfigured(): boolean {
    return Boolean(env.responderOpsTable?.trim());
  }

  // ─── Agency Responder Config ───────────────────────────────────────────────

  async getAgencyConfig(
    agencyId: string,
    defaultAuthorityMode: CadAuthorityMode = "LOCAL_AUTHORITATIVE",
  ): Promise<AgencyResponderConfig> {
    const res = await ddb.send(
      new GetCommand({
        TableName: this.table(),
        Key: { pk: pk(agencyId), sk: "CONFIG#RESPONDER" },
      }),
    );
    const item = res.Item as (AgencyResponderConfig & { agencyId?: string }) | undefined;
    if (item && item.agencyId === agencyId) {
      return {
        agencyId: item.agencyId,
        authorityMode: item.authorityMode,
        cadSlot: item.cadSlot,
        maxConcurrentAssignmentsPerUnit: item.maxConcurrentAssignmentsPerUnit ?? 1,
        cadConfirmTimeoutSec: item.cadConfirmTimeoutSec ?? 45,
        inactivityLockSec: item.inactivityLockSec ?? 900,
        autoAvailableOnLastClear: item.autoAvailableOnLastClear ?? false,
        cjiAddendumSigned: item.cjiAddendumSigned ?? false,
        updatedAt: item.updatedAt,
        updatedBy: item.updatedBy,
        version: item.version ?? 1,
      };
    }
    return {
      agencyId,
      authorityMode: defaultAuthorityMode,
      maxConcurrentAssignmentsPerUnit: 1,
      cadConfirmTimeoutSec: 45,
      inactivityLockSec: 900,
      autoAvailableOnLastClear: false,
      cjiAddendumSigned: false,
      updatedAt: new Date(0).toISOString(),
      updatedBy: "system:default",
      version: 1,
    };
  }

  async putAgencyConfig(
    config: AgencyResponderConfig,
    expectedVersion?: number,
    auditEvent?: AuditEvent,
  ): Promise<AgencyResponderConfig> {
    const item = {
      pk: pk(config.agencyId),
      sk: "CONFIG#RESPONDER",
      itemType: "AGENCY_CONFIG",
      ...config,
    };
    const transactItems: NonNullable<TransactWriteCommandInput["TransactItems"]> = [
      {
        Put: {
          TableName: this.table(),
          Item: item,
          ...(expectedVersion !== undefined
            ? {
                ConditionExpression:
                  "attribute_not_exists(sk) OR (#v = :expected AND agencyId = :agencyId)",
                ExpressionAttributeNames: { "#v": "version" },
                ExpressionAttributeValues: {
                  ":expected": expectedVersion,
                  ":agencyId": config.agencyId,
                },
              }
            : {}),
        },
      },
    ];
    if (auditEvent) {
      const auditPut = this.audits.buildTransactPutItem(auditEvent);
      if (auditPut) transactItems.push(auditPut);
    }
    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: transactItems }));
    } catch (err) {
      if (
        err instanceof TransactionCanceledException ||
        err instanceof ConditionalCheckFailedException
      ) {
        const current = await this.getAgencyConfig(config.agencyId);
        throw new ResponderConflictError(
          "VERSION_CONFLICT",
          "Agency responder config was modified concurrently.",
          current,
        );
      }
      throw err;
    }
    return config;
  }

  // ─── Server-Side Responder Membership ──────────────────────────────────────

  async getMembership(agencyId: string, userId: string): Promise<ResponderMembership | null> {
    const res = await ddb.send(
      new GetCommand({
        TableName: this.table(),
        Key: { pk: pk(agencyId), sk: `MEMBER#${userId}` },
      }),
    );
    const item = res.Item as (ResponderMembership & { agencyId?: string }) | undefined;
    if (!item || item.agencyId !== agencyId) return null;
    return this.stripKeys(item) as ResponderMembership;
  }

  async listMembershipsByAgency(agencyId: string, limit = 250): Promise<ResponderMembership[]> {
    const res = await ddb.send(
      new QueryCommand({
        TableName: this.table(),
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
        ExpressionAttributeValues: {
          ":pk": pk(agencyId),
          ":prefix": "MEMBER#",
        },
        Limit: limit,
      }),
    );
    return (res.Items ?? [])
      .filter((row) => row.agencyId === agencyId)
      .map((row) => this.stripKeys(row) as ResponderMembership);
  }

  async putMembership(
    member: ResponderMembership,
    auditEvent?: AuditEvent,
  ): Promise<ResponderMembership> {
    const item = {
      pk: pk(member.agencyId),
      sk: `MEMBER#${member.userId}`,
      gsi1pk: `USER#${member.userId}`,
      gsi1sk: `AGENCY#${member.agencyId}`,
      gsi2pk: `SUBTYPE#${member.agencyId}#${member.responderSubtype}`,
      gsi2sk: member.userId,
      itemType: "RESPONDER_MEMBERSHIP",
      ...member,
    };
    const transactItems: NonNullable<TransactWriteCommandInput["TransactItems"]> = [
      {
        Put: {
          TableName: this.table(),
          Item: item,
        },
      },
    ];
    if (auditEvent) {
      const auditPut = this.audits.buildTransactPutItem(auditEvent);
      if (auditPut) transactItems.push(auditPut);
    }
    await ddb.send(new TransactWriteCommand({ TransactItems: transactItems }));
    return member;
  }

  // ─── Idempotency ───────────────────────────────────────────────────────────

  async getIdempotencyRecord(
    agencyId: string,
    actorId: string,
    actionId: string,
  ): Promise<ActionIdempotencyRecord | null> {
    const res = await ddb.send(
      new GetCommand({
        TableName: this.table(),
        Key: { pk: pk(agencyId), sk: `IDEMP#${actorId}#${actionId}` },
      }),
    );
    const item = res.Item as ActionIdempotencyRecord | undefined;
    if (!item || item.agencyId !== agencyId) return null;
    return item;
  }

  buildIdempotencyItem(params: {
    agencyId: string;
    actorId: string;
    actionId: string;
    requestHash: string;
    statusCode: number;
    responseBody: Record<string, unknown>;
    assignmentId?: string;
    unitId?: string;
    resultingVersion?: number;
    nowIso: string;
  }): ActionIdempotencyRecord {
    return {
      pk: pk(params.agencyId),
      sk: `IDEMP#${params.actorId}#${params.actionId}`,
      agencyId: params.agencyId,
      actorId: params.actorId,
      actionId: params.actionId,
      requestHash: params.requestHash,
      statusCode: params.statusCode,
      responseBody: params.responseBody,
      assignmentId: params.assignmentId,
      unitId: params.unitId,
      resultingVersion: params.resultingVersion,
      createdAt: params.nowIso,
      ttl: Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SEC,
      itemType: "ACTION_IDEMPOTENCY",
    };
  }

  // ─── Unit Availability (Independent from Incident Assignments) ─────────────

  async getUnitAvailability(agencyId: string, unitId: string): Promise<UnitAvailability | null> {
    const res = await ddb.send(
      new GetCommand({
        TableName: this.table(),
        Key: { pk: pk(agencyId), sk: `UNIT#${unitId}` },
      }),
    );
    const item = res.Item as (UnitAvailability & { agencyId?: string }) | undefined;
    if (!item || item.agencyId !== agencyId) return null;
    return this.stripKeys(item) as UnitAvailability;
  }

  async listUnitsByAgency(agencyId: string, limit = 200): Promise<UnitAvailability[]> {
    const res = await ddb.send(
      new QueryCommand({
        TableName: this.table(),
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
        ExpressionAttributeValues: {
          ":pk": pk(agencyId),
          ":prefix": "UNIT#",
        },
        Limit: limit,
      }),
    );
    return (res.Items ?? [])
      .filter((row) => row.agencyId === agencyId)
      .map((row) => this.stripKeys(row) as UnitAvailability);
  }

  async transactPutUnitAvailability(params: {
    unit: UnitAvailability;
    expectedVersion: number;
    isNew: boolean;
    idempotency: ActionIdempotencyRecord;
    outbox?: CadReconciliationOutboxRecord;
    auditEvent: AuditEvent;
  }): Promise<void> {
    const { unit, expectedVersion, isNew, idempotency, outbox, auditEvent } = params;
    const item = {
      pk: pk(unit.agencyId),
      sk: `UNIT#${unit.unitId}`,
      gsi1pk: `UNIT_STATUS#${unit.agencyId}#${unit.availability}`,
      gsi1sk: unit.updatedAt,
      itemType: "UNIT_AVAILABILITY",
      ...unit,
    };

    const transactItems: NonNullable<TransactWriteCommandInput["TransactItems"]> = [
      {
        Put: {
          TableName: this.table(),
          Item: item,
          ...(isNew
            ? { ConditionExpression: "attribute_not_exists(sk)" }
            : {
                ConditionExpression: "#v = :expected AND agencyId = :agencyId",
                ExpressionAttributeNames: { "#v": "version" },
                ExpressionAttributeValues: {
                  ":expected": expectedVersion,
                  ":agencyId": unit.agencyId,
                },
              }),
        },
      },
      {
        Put: {
          TableName: this.table(),
          Item: idempotency,
          ConditionExpression: "attribute_not_exists(sk)",
        },
      },
    ];

    if (outbox) {
      transactItems.push({
        Put: {
          TableName: this.table(),
          Item: outbox,
          ConditionExpression: "attribute_not_exists(sk)",
        },
      });
    }

    const auditPut = this.audits.buildTransactPutItem(auditEvent);
    if (auditPut) transactItems.push(auditPut);

    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: transactItems }));
    } catch (err) {
      if (
        err instanceof TransactionCanceledException ||
        err instanceof ConditionalCheckFailedException
      ) {
        const current = await this.getUnitAvailability(unit.agencyId, unit.unitId);
        throw new ResponderConflictError(
          "VERSION_CONFLICT",
          "Unit availability was modified concurrently or duplicate action collided.",
          current,
        );
      }
      throw err;
    }
  }

  // ─── Responder Assignments ─────────────────────────────────────────────────

  private buildAssignmentItem(assignment: ResponderAssignment): Record<string, unknown> {
    const isTerminal = isTerminalAssignmentState(assignment.confirmedState);
    return {
      pk: pk(assignment.agencyId),
      sk: `ASSIGN#${assignment.incidentId}#${assignment.assignmentId}`,
      // Sparse active index: terminal assignments move to RESPONDER_HISTORY so active queries stay O(active).
      gsi1pk: isTerminal
        ? `RESPONDER_HISTORY#${assignment.agencyId}#${assignment.unitId}`
        : `RESPONDER_ACTIVE#${assignment.agencyId}#${assignment.unitId}`,
      gsi1sk: `${assignment.confirmedState}#${assignment.updatedAt}#${assignment.assignmentId}`,
      gsi2pk: `ASSIGN_ID#${assignment.agencyId}#${assignment.assignmentId}`,
      gsi2sk: "META",
      itemType: "RESPONDER_ASSIGNMENT",
      ...assignment,
    };
  }

  async getAssignmentById(
    agencyId: string,
    assignmentId: string,
  ): Promise<ResponderAssignment | null> {
    const res = await ddb.send(
      new QueryCommand({
        TableName: this.table(),
        IndexName: "GSI2",
        KeyConditionExpression: "gsi2pk = :g2",
        FilterExpression: "agencyId = :agencyId",
        ExpressionAttributeValues: {
          ":g2": `ASSIGN_ID#${agencyId}#${assignmentId}`,
          ":agencyId": agencyId,
        },
        Limit: 1,
      }),
    );
    const item = res.Items?.[0] as (ResponderAssignment & { agencyId?: string }) | undefined;
    if (!item || item.agencyId !== agencyId) return null;
    return this.stripKeys(item) as ResponderAssignment;
  }

  async listAssignmentsByIncident(
    agencyId: string,
    incidentId: string,
    limit = 100,
  ): Promise<ResponderAssignment[]> {
    const res = await ddb.send(
      new QueryCommand({
        TableName: this.table(),
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
        ExpressionAttributeValues: {
          ":pk": pk(agencyId),
          ":prefix": `ASSIGN#${incidentId}#`,
        },
        Limit: limit,
      }),
    );
    return (res.Items ?? [])
      .filter((row) => row.agencyId === agencyId)
      .map((row) => this.stripKeys(row) as ResponderAssignment);
  }

  async listActiveAssignmentsForUnit(
    agencyId: string,
    unitId: string,
    limit = 25,
  ): Promise<ResponderAssignment[]> {
    const res = await ddb.send(
      new QueryCommand({
        TableName: this.table(),
        IndexName: "GSI1",
        KeyConditionExpression: "gsi1pk = :g1",
        FilterExpression: "agencyId = :agencyId",
        ExpressionAttributeValues: {
          ":g1": `RESPONDER_ACTIVE#${agencyId}#${unitId}`,
          ":agencyId": agencyId,
        },
        ScanIndexForward: false,
        Limit: limit,
      }),
    );
    return (res.Items ?? [])
      .filter((row) => row.agencyId === agencyId)
      .map((row) => this.stripKeys(row) as ResponderAssignment)
      .filter((a) => (ACTIVE_ASSIGNMENT_STATES as readonly string[]).includes(a.confirmedState));
  }

  async listAssignmentsForAgency(
    agencyId: string,
    options?: { includeCompleted?: boolean; userIdFilter?: string; unitIdFilter?: string; limit?: number },
  ): Promise<ResponderAssignment[]> {
    const res = await ddb.send(
      new QueryCommand({
        TableName: this.table(),
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
        ExpressionAttributeValues: {
          ":pk": pk(agencyId),
          ":prefix": "ASSIGN#",
        },
        ScanIndexForward: false,
        Limit: options?.limit ?? 200,
      }),
    );
    const activeSet = new Set<string>(ACTIVE_ASSIGNMENT_STATES);
    return (res.Items ?? [])
      .filter((row) => row.agencyId === agencyId)
      .map((row) => this.stripKeys(row) as ResponderAssignment)
      .filter((a) => {
        if (!options?.includeCompleted && !activeSet.has(a.confirmedState)) {
          return false;
        }
        if (options?.unitIdFilter && a.unitId !== options.unitIdFilter) {
          if (!options.userIdFilter || !a.assignedUserIds.includes(options.userIdFilter)) {
            return false;
          }
        } else if (options?.userIdFilter && !options?.unitIdFilter) {
          if (!a.assignedUserIds.includes(options.userIdFilter)) {
            return false;
          }
        }
        return true;
      });
  }

  async transactPutAssignment(params: {
    assignment: ResponderAssignment;
    expectedVersion?: number;
    isNew: boolean;
    replacementAssignment?: ResponderAssignment;
    idempotency: ActionIdempotencyRecord;
    outbox?: CadReconciliationOutboxRecord;
    auditEvents: AuditEvent[];
  }): Promise<void> {
    const {
      assignment,
      expectedVersion,
      isNew,
      replacementAssignment,
      idempotency,
      outbox,
      auditEvents,
    } = params;

    const transactItems: NonNullable<TransactWriteCommandInput["TransactItems"]> = [
      {
        Put: {
          TableName: this.table(),
          Item: this.buildAssignmentItem(assignment),
          ...(isNew
            ? { ConditionExpression: "attribute_not_exists(sk)" }
            : {
                ConditionExpression: "#v = :expected AND agencyId = :agencyId",
                ExpressionAttributeNames: { "#v": "version" },
                ExpressionAttributeValues: {
                  ":expected": expectedVersion ?? 0,
                  ":agencyId": assignment.agencyId,
                },
              }),
        },
      },
      {
        Put: {
          TableName: this.table(),
          Item: idempotency,
          ConditionExpression: "attribute_not_exists(sk)",
        },
      },
    ];

    if (replacementAssignment) {
      transactItems.push({
        Put: {
          TableName: this.table(),
          Item: this.buildAssignmentItem(replacementAssignment),
          ConditionExpression: "attribute_not_exists(sk)",
        },
      });
    }

    if (outbox) {
      transactItems.push({
        Put: {
          TableName: this.table(),
          Item: outbox,
          ConditionExpression: "attribute_not_exists(sk)",
        },
      });
    }

    for (const auditEvent of auditEvents) {
      const auditPut = this.audits.buildTransactPutItem(auditEvent);
      if (auditPut) transactItems.push(auditPut);
    }

    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: transactItems }));
    } catch (err) {
      if (
        err instanceof TransactionCanceledException ||
        err instanceof ConditionalCheckFailedException
      ) {
        const current = await this.getAssignmentById(assignment.agencyId, assignment.assignmentId);
        throw new ResponderConflictError(
          "VERSION_CONFLICT",
          "Assignment state changed concurrently; refresh and retry.",
          current,
        );
      }
      throw err;
    }
  }

  async updateAssignmentDirect(assignment: ResponderAssignment, expectedVersion: number): Promise<void> {
    await ddb.send(
      new PutCommand({
        TableName: this.table(),
        Item: this.buildAssignmentItem(assignment),
        ConditionExpression: "#v = :expected AND agencyId = :agencyId",
        ExpressionAttributeNames: { "#v": "version" },
        ExpressionAttributeValues: {
          ":expected": expectedVersion,
          ":agencyId": assignment.agencyId,
        },
      }),
    );
  }

  // ─── Delivery Ledger & Devices ─────────────────────────────────────────────

  async putDeliveryAttempt(attempt: AssignmentDeliveryAttempt): Promise<void> {
    await ddb.send(
      new PutCommand({
        TableName: this.table(),
        Item: {
          pk: pk(attempt.agencyId),
          sk: `DELIV#${attempt.assignmentId}#${attempt.deviceId}#${attempt.attemptNo}`,
          gsi1pk: `DEVICE_PENDING#${attempt.agencyId}#${attempt.deviceId}`,
          gsi1sk: attempt.offeredAt,
          ttl: Math.floor(Date.now() / 1000) + DELIVERY_TTL_SEC,
          itemType: "DELIVERY_ATTEMPT",
          ...attempt,
        },
      }),
    );
  }

  async recordDeviceNotificationReceipt(params: {
    agencyId: string;
    assignmentId: string;
    deviceId: string;
    attemptNo: number;
    clientReceivedAt: string;
    serverReceivedAt: string;
    channel: "apns" | "fcm" | "expo" | "ws";
  }): Promise<void> {
    await ddb.send(
      new UpdateCommand({
        TableName: this.table(),
        Key: {
          pk: pk(params.agencyId),
          sk: `DELIV#${params.assignmentId}#${params.deviceId}#${params.attemptNo}`,
        },
        UpdateExpression:
          "SET agencyId = :a, assignmentId = :aid, deviceId = :did, attemptNo = :att, #ch = :ch, deviceReceivedAt = if_not_exists(deviceReceivedAt, :srv), clientReceivedAt = if_not_exists(clientReceivedAt, :cli), itemType = :it, #ttl = :ttl",
        ExpressionAttributeNames: {
          "#ch": "channel",
          "#ttl": "ttl",
        },
        ExpressionAttributeValues: {
          ":a": params.agencyId,
          ":aid": params.assignmentId,
          ":did": params.deviceId,
          ":att": params.attemptNo,
          ":ch": params.channel,
          ":srv": params.serverReceivedAt,
          ":cli": params.clientReceivedAt,
          ":it": "DELIVERY_ATTEMPT",
          ":ttl": Math.floor(Date.now() / 1000) + DELIVERY_TTL_SEC,
        },
      }),
    );
  }

  async putDevice(device: ResponderDevice, auditEvent?: AuditEvent): Promise<ResponderDevice> {
    const item = {
      pk: pk(device.agencyId),
      sk: `DEVICE#${device.userId}#${device.deviceId}`,
      gsi1pk: `DEVICE_ID#${device.agencyId}#${device.deviceId}`,
      gsi1sk: device.userId,
      itemType: "RESPONDER_DEVICE",
      ...device,
    };
    const transactItems: NonNullable<TransactWriteCommandInput["TransactItems"]> = [
      { Put: { TableName: this.table(), Item: item } },
    ];
    if (auditEvent) {
      const auditPut = this.audits.buildTransactPutItem(auditEvent);
      if (auditPut) transactItems.push(auditPut);
    }
    await ddb.send(new TransactWriteCommand({ TransactItems: transactItems }));
    return device;
  }

  async getDevice(
    agencyId: string,
    userId: string,
    deviceId: string,
  ): Promise<ResponderDevice | null> {
    const res = await ddb.send(
      new GetCommand({
        TableName: this.table(),
        Key: { pk: pk(agencyId), sk: `DEVICE#${userId}#${deviceId}` },
      }),
    );
    const item = res.Item as (ResponderDevice & { agencyId?: string }) | undefined;
    if (!item || item.agencyId !== agencyId) return null;
    return this.stripKeys(item) as ResponderDevice;
  }

  async getDeviceByDeviceId(agencyId: string, deviceId: string): Promise<ResponderDevice | null> {
    const res = await ddb.send(
      new QueryCommand({
        TableName: this.table(),
        IndexName: "GSI1",
        KeyConditionExpression: "gsi1pk = :g1",
        FilterExpression: "agencyId = :agencyId",
        ExpressionAttributeValues: {
          ":g1": `DEVICE_ID#${agencyId}#${deviceId}`,
          ":agencyId": agencyId,
        },
        Limit: 1,
      }),
    );
    const item = res.Items?.[0] as (ResponderDevice & { agencyId?: string }) | undefined;
    if (!item || item.agencyId !== agencyId) return null;
    return this.stripKeys(item) as ResponderDevice;
  }

  async listUserDevices(agencyId: string, userId: string): Promise<ResponderDevice[]> {
    const res = await ddb.send(
      new QueryCommand({
        TableName: this.table(),
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
        ExpressionAttributeValues: {
          ":pk": pk(agencyId),
          ":prefix": `DEVICE#${userId}#`,
        },
        Limit: 25,
      }),
    );
    return (res.Items ?? [])
      .filter((row) => row.agencyId === agencyId)
      .map((row) => this.stripKeys(row) as ResponderDevice);
  }

  // ─── CAD Reconciliation Outbox ─────────────────────────────────────────────

  buildCadOutboxRecord(params: {
    agencyId: string;
    outboxId: string;
    entityKind: "assignment" | "unit_availability";
    assignmentId?: string;
    incidentId?: string;
    unitId: string;
    actionId: string;
    actorId: string;
    requestedState: string;
    priorConfirmedState: string;
    cadSlot?: string;
    timeoutSec: number;
    nowIso: string;
  }): CadReconciliationOutboxRecord {
    const deadlineAt = new Date(Date.parse(params.nowIso) + params.timeoutSec * 1000).toISOString();
    const targetId = params.assignmentId ?? params.unitId;
    return {
      pk: pk(params.agencyId),
      sk: `CADOUTBOX#${targetId}#${params.actionId}`,
      gsi1pk: `CAD_PENDING#${params.agencyId}`,
      gsi1sk: `${deadlineAt}#${params.outboxId}`,
      agencyId: params.agencyId,
      outboxId: params.outboxId,
      entityKind: params.entityKind,
      assignmentId: params.assignmentId,
      incidentId: params.incidentId,
      unitId: params.unitId,
      actionId: params.actionId,
      actorId: params.actorId,
      requestedState: params.requestedState,
      priorConfirmedState: params.priorConfirmedState,
      cadSlot: params.cadSlot,
      cadSyncState: "PENDING_CAD_CONFIRMATION",
      attempts: 0,
      createdAt: params.nowIso,
      deadlineAt,
      updatedAt: params.nowIso,
      itemType: "CAD_OUTBOX",
    };
  }

  async getCadOutbox(
    agencyId: string,
    targetId: string,
    actionId: string,
  ): Promise<CadReconciliationOutboxRecord | null> {
    const res = await ddb.send(
      new GetCommand({
        TableName: this.table(),
        Key: { pk: pk(agencyId), sk: `CADOUTBOX#${targetId}#${actionId}` },
      }),
    );
    const item = res.Item as CadReconciliationOutboxRecord | undefined;
    if (!item || item.agencyId !== agencyId) return null;
    return item;
  }

  async listPendingCadOutboxForAgency(
    agencyId: string,
    beforeDeadlineIso?: string,
    limit = 100,
  ): Promise<CadReconciliationOutboxRecord[]> {
    const res = await ddb.send(
      new QueryCommand({
        TableName: this.table(),
        IndexName: "GSI1",
        KeyConditionExpression: beforeDeadlineIso
          ? "gsi1pk = :g1 AND gsi1sk <= :dl"
          : "gsi1pk = :g1",
        FilterExpression: "agencyId = :agencyId",
        ExpressionAttributeValues: {
          ":g1": `CAD_PENDING#${agencyId}`,
          ":agencyId": agencyId,
          ...(beforeDeadlineIso ? { ":dl": `${beforeDeadlineIso}~` } : {}),
        },
        Limit: limit,
      }),
    );
    return (res.Items ?? []) as CadReconciliationOutboxRecord[];
  }

  async updateCadOutboxResolution(params: {
    record: CadReconciliationOutboxRecord;
    cadSyncState: CadSyncState;
    externalCorrelationId?: string;
    lastError?: string;
    attempts?: number;
    nowIso: string;
  }): Promise<void> {
    const isResolved =
      params.cadSyncState === "CAD_CONFIRMED" ||
      params.cadSyncState === "CAD_REJECTED" ||
      params.cadSyncState === "CAD_TIMEOUT" ||
      params.cadSyncState === "RECONCILIATION_REQUIRED";

    const updated: CadReconciliationOutboxRecord = {
      ...params.record,
      cadSyncState: params.cadSyncState,
      externalCorrelationId: params.externalCorrelationId ?? params.record.externalCorrelationId,
      lastError: params.lastError ?? params.record.lastError,
      attempts: params.attempts ?? params.record.attempts,
      updatedAt: params.nowIso,
      // Move out of CAD_PENDING#<agencyId> once terminal/timeout so sweeper only scans active pending rows.
      gsi1pk: isResolved
        ? `CAD_RESOLVED#${params.record.agencyId}#${params.cadSyncState}`
        : `CAD_PENDING#${params.record.agencyId}`,
    };

    await ddb.send(
      new PutCommand({
        TableName: this.table(),
        Item: updated,
        ConditionExpression: "agencyId = :agencyId",
        ExpressionAttributeValues: { ":agencyId": params.record.agencyId },
      }),
    );
  }

  private stripKeys(item: Record<string, unknown>): Record<string, unknown> {
    const copy = { ...item };
    delete copy.pk;
    delete copy.sk;
    delete copy.gsi1pk;
    delete copy.gsi1sk;
    delete copy.gsi2pk;
    delete copy.gsi2sk;
    delete copy.itemType;
    delete copy.ttl;
    return copy;
  }
}

export const responderOpsRepository = new ResponderOpsRepository();
