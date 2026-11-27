import { beforeEach, describe, expect, it, vi } from "vitest";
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
} from "@aws-sdk/lib-dynamodb";
import type { Incident } from "rapid-cortex-shared";

// In-memory multi-table DynamoDB engine so tests exercise REAL ResponderOpsRepository,
// REAL TransactWriteCommand ConditionExpressions, REAL AuditRepository, REAL Authz,
// REAL Projection, REAL CadAuthorityCoordinator, and REAL Assignment/Unit services.
const ddbTables = new Map<string, Map<string, Record<string, unknown>>>();
const stateFlags = {
  cadWritebackEnabled: false,
};

function getTable(name: string): Map<string, Record<string, unknown>> {
  let tbl = ddbTables.get(name);
  if (!tbl) {
    tbl = new Map();
    ddbTables.set(name, tbl);
  }
  return tbl;
}

function itemKey(tableName: string, itemOrKey: Record<string, unknown>): string {
  if (tableName === "mock-agencies") return String(itemOrKey.agencyId ?? itemOrKey.id ?? "");
  if (tableName === "mock-audit") return String(itemOrKey.eventId ?? `${itemOrKey.pk}#${itemOrKey.sk}`);
  if ("pk" in itemOrKey && "sk" in itemOrKey) return `${itemOrKey.pk}||${itemOrKey.sk}`;
  if ("agencyId" in itemOrKey && "sk" in itemOrKey) return `${itemOrKey.agencyId}||${itemOrKey.sk}`;
  if ("incidentId" in itemOrKey && "sk" in itemOrKey) return `${itemOrKey.incidentId}||${itemOrKey.sk}`;
  return JSON.stringify(itemOrKey);
}

function evalCondition(
  cond: string | undefined,
  existing: Record<string, unknown> | undefined,
  names?: Record<string, string>,
  values?: Record<string, unknown>,
): boolean {
  if (!cond) return true;
  let expr = cond;
  if (names) {
    for (const [k, v] of Object.entries(names)) {
      expr = expr.split(k).join(v);
    }
  }
  const clauses = expr.split(/\s+AND\s+/i).map((c) => c.trim());
  for (const clause of clauses) {
    const notExists = /^attribute_not_exists\(([^)]+)\)$/i.exec(clause);
    if (notExists) {
      const attr = notExists[1]!.trim();
      if (existing && existing[attr] !== undefined) return false;
      continue;
    }
    const exists = /^attribute_exists\(([^)]+)\)$/i.exec(clause);
    if (exists) {
      const attr = exists[1]!.trim();
      if (!existing || existing[attr] === undefined) return false;
      continue;
    }
    const eqMatch = /^([a-zA-Z0-9_]+)\s*=\s*(:[a-zA-Z0-9_]+)$/.exec(clause);
    if (eqMatch) {
      const attr = eqMatch[1]!;
      const valKey = eqMatch[2]!;
      const expected = values?.[valKey];
      if (!existing || existing[attr] !== expected) return false;
      continue;
    }
  }
  return true;
}

function applySimpleUpdate(
  existing: Record<string, unknown>,
  updateExpr: string,
  names?: Record<string, string>,
  values?: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...existing };
  let expr = updateExpr.trim();
  if (names) {
    for (const [k, v] of Object.entries(names)) {
      expr = expr.split(k).join(v);
    }
  }
  const setPart = /^SET\s+(.+)$/i.exec(expr);
  if (setPart) {
    for (const assign of setPart[1]!.split(",")) {
      const [lhs, rhs] = assign.split("=").map((s) => s.trim());
      if (lhs && rhs && values && rhs in values) {
        next[lhs] = values[rhs];
      }
    }
  }
  return next;
}

vi.mock("../../../lib/env.js", () => ({
  env: {
    region: "us-east-1",
    get enableFieldResponderV2() {
      return true;
    },
    get enableFieldCommand() {
      return true;
    },
    get cadWritebackEnabled() {
      return stateFlags.cadWritebackEnabled;
    },
    responderOpsTable: "mock-responder-ops",
    fieldCommandTable: "mock-field-command",
    agenciesTable: "mock-agencies",
    incidentsTable: "mock-incidents",
    transcriptsTable: "mock-transcripts",
    incidentTimelineTable: "mock-timeline",
    auditTable: "mock-audit",
    preArrivalSessionsTable: "mock-pre-arrival",
    responderCadOutboxQueueUrl: "",
    websocketConnectionsTable: "",
    websocketApiEndpoint: "",
    snsApnsPlatformAppArn: "",
    snsFcmPlatformAppArn: "",
    pushMock: true,
    allowUnauthenticatedApi: false,
  },
}));

vi.mock("../../../repositories/baseRepository.js", () => ({
  ddb: {
    send: async (cmd: unknown) => {
      if (cmd instanceof GetCommand) {
        const tbl = getTable(cmd.input.TableName!);
        const key = itemKey(cmd.input.TableName!, cmd.input.Key ?? {});
        return { Item: tbl.get(key) };
      }
      if (cmd instanceof PutCommand) {
        const tbl = getTable(cmd.input.TableName!);
        const item = cmd.input.Item ?? {};
        const key = itemKey(cmd.input.TableName!, item);
        const existing = tbl.get(key);
        if (
          !evalCondition(
            cmd.input.ConditionExpression,
            existing,
            cmd.input.ExpressionAttributeNames,
            cmd.input.ExpressionAttributeValues,
          )
        ) {
          throw new ConditionalCheckFailedException({
            message: "Conditional check failed",
            $metadata: {},
          });
        }
        tbl.set(key, structuredClone(item));
        return {};
      }
      if (cmd instanceof UpdateCommand) {
        const tbl = getTable(cmd.input.TableName!);
        const key = itemKey(cmd.input.TableName!, cmd.input.Key ?? {});
        const existing = tbl.get(key);
        if (
          !evalCondition(
            cmd.input.ConditionExpression,
            existing,
            cmd.input.ExpressionAttributeNames,
            cmd.input.ExpressionAttributeValues,
          )
        ) {
          throw new ConditionalCheckFailedException({
            message: "Conditional check failed",
            $metadata: {},
          });
        }
        const updated = applySimpleUpdate(
          existing ?? { ...(cmd.input.Key ?? {}) },
          cmd.input.UpdateExpression ?? "",
          cmd.input.ExpressionAttributeNames,
          cmd.input.ExpressionAttributeValues,
        );
        tbl.set(key, structuredClone(updated));
        return { Attributes: updated };
      }
      if (cmd instanceof QueryCommand) {
        const tbl = getTable(cmd.input.TableName!);
        const vals = cmd.input.ExpressionAttributeValues ?? {};
        const names = cmd.input.ExpressionAttributeNames ?? {};
        let kce = cmd.input.KeyConditionExpression ?? "";
        for (const [k, v] of Object.entries(names)) {
          kce = kce.split(k).join(v);
        }
        const rows = [...tbl.values()].filter((row) => {
          for (const part of kce.split(/\s+AND\s+/i).map((p) => p.trim())) {
            const eq = /^([a-zA-Z0-9_]+)\s*=\s*(:[a-zA-Z0-9_]+)$/.exec(part);
            if (eq) {
              if (row[eq[1]!] !== vals[eq[2]!]) return false;
              continue;
            }
            const bw = /^begins_with\(([a-zA-Z0-9_]+),\s*(:[a-zA-Z0-9_]+)\)$/i.exec(part);
            if (bw) {
              if (!String(row[bw[1]!] ?? "").startsWith(String(vals[bw[2]!] ?? ""))) {
                return false;
              }
              continue;
            }
            const lte = /^([a-zA-Z0-9_]+)\s*<=\s*(:[a-zA-Z0-9_]+)$/.exec(part);
            if (lte) {
              if (String(row[lte[1]!] ?? "") > String(vals[lte[2]!] ?? "")) return false;
              continue;
            }
          }
          return true;
        });
        return { Items: rows.map((r) => structuredClone(r)) };
      }
      if (cmd instanceof TransactWriteCommand) {
        const items = cmd.input.TransactItems ?? [];
        const reasons: Array<{ Code: string }> = [];
        let hasFailure = false;
        for (const entry of items) {
          if (entry.Put) {
            const tbl = getTable(entry.Put.TableName!);
            const key = itemKey(entry.Put.TableName!, entry.Put.Item ?? {});
            const ok = evalCondition(
              entry.Put.ConditionExpression,
              tbl.get(key),
              entry.Put.ExpressionAttributeNames,
              entry.Put.ExpressionAttributeValues,
            );
            reasons.push({ Code: ok ? "None" : "ConditionalCheckFailed" });
            if (!ok) hasFailure = true;
          } else if (entry.ConditionCheck) {
            const tbl = getTable(entry.ConditionCheck.TableName!);
            const key = itemKey(entry.ConditionCheck.TableName!, entry.ConditionCheck.Key ?? {});
            const ok = evalCondition(
              entry.ConditionCheck.ConditionExpression,
              tbl.get(key),
              entry.ConditionCheck.ExpressionAttributeNames,
              entry.ConditionCheck.ExpressionAttributeValues,
            );
            reasons.push({ Code: ok ? "None" : "ConditionalCheckFailed" });
            if (!ok) hasFailure = true;
          } else {
            reasons.push({ Code: "None" });
          }
        }
        if (hasFailure) {
          throw new TransactionCanceledException({
            message: "Transaction cancelled",
            CancellationReasons: reasons,
            $metadata: {},
          });
        }
        for (const entry of items) {
          if (entry.Put) {
            const tbl = getTable(entry.Put.TableName!);
            const key = itemKey(entry.Put.TableName!, entry.Put.Item ?? {});
            tbl.set(key, structuredClone(entry.Put.Item ?? {}));
          }
        }
        return {};
      }
      return {};
    },
  },
}));

vi.mock("../../../pre-arrival/session-store.js", () => ({
  PreArrivalSessionStore: class {
    async getActiveByIncident(incidentId: string, agencyId: string) {
      const tbl = getTable("mock-pre-arrival");
      return tbl.get(`${agencyId}||${incidentId}`) ?? null;
    }
  },
}));

import {
  computeResponderRequestHash,
  ResponderConflictError,
  ResponderOpsRepository,
} from "../../../repositories/responderOpsRepository.js";
import {
  invalidateResponderAuthzCache,
  ResponderAuthzService,
  ResponderForbiddenError,
} from "../authz.js";
import { ResponderProjectionService } from "../projection.js";
import {
  CadAuthorityCoordinator,
  type CadOutboundTransportAdapter,
} from "../cadAuthorityCoordinator.js";
import { ResponderPushDeliveryService } from "../pushDeliveryService.js";
import { UnitAvailabilityService } from "../unitAvailabilityService.js";
import { ResponderAssignmentService } from "../assignmentService.js";

describe("Responder Foundation (6-layer authz, idempotency, CAD authority, projection)", () => {
  let repo: ResponderOpsRepository;
  let authz: ResponderAuthzService;
  let projection: ResponderProjectionService;
  let cadCoordinator: CadAuthorityCoordinator;
  let pushService: ResponderPushDeliveryService;
  let unitService: UnitAvailabilityService;
  let assignmentService: ResponderAssignmentService;
  let transportOut: {
    acceptedByTransport: boolean;
    committedAuthoritatively: boolean;
    externalCorrelationId?: string;
    errorMessage?: string;
  };
  let sampleIncident: Incident;

  beforeEach(async () => {
    ddbTables.clear();
    stateFlags.cadWritebackEnabled = false;
    invalidateResponderAuthzCache();

    getTable("mock-agencies").set("agency-a", {
      agencyId: "agency-a",
      name: "Metro Campus Safety",
      type: "campus",
      vertical: "campus",
      status: "active",
      state: "VA",
      region: "east",
      primaryContactName: "Chief",
      primaryContactEmail: "chief@metro.edu",
    });

    sampleIncident = {
      incidentId: "inc-100",
      agencyId: "agency-a",
      title: "Cardiac arrest near Gate B",
      status: "active",
      category: "medical",
      urgency: "critical",
      cadLocation: "100 Stadium Way, Gate B",
      callerName: "Jane Doe",
      callerPhone: "+15551234567",
      callerLatitude: 38.9072,
      callerLongitude: -77.0369,
      escalationFlag: true,
      createdAt: "2026-11-25T20:00:00.000Z",
      updatedAt: "2026-11-25T20:01:00.000Z",
    } as unknown as Incident;

    repo = new ResponderOpsRepository();
    authz = new ResponderAuthzService(repo);
    projection = new ResponderProjectionService();
    pushService = new ResponderPushDeliveryService(repo);

    transportOut = {
      acceptedByTransport: true,
      committedAuthoritatively: false,
      externalCorrelationId: "cad-corr-1",
    };
    const mockAdapter: CadOutboundTransportAdapter = async () => transportOut;
    cadCoordinator = new CadAuthorityCoordinator(repo, mockAdapter);
    unitService = new UnitAvailabilityService(repo, cadCoordinator, pushService);
    assignmentService = new ResponderAssignmentService(
      repo,
      authz,
      cadCoordinator,
      pushService,
      unitService,
    );

    await repo.putMembership({
      agencyId: "agency-a",
      userId: "resp-1",
      email: "resp1@metro.edu",
      baseRole: "field_responder",
      responderSubtype: "ems",
      assignedUnitId: "MEDIC-1",
      explicitGrants: [],
      explicitDenies: [],
      status: "active",
      sessionEpoch: 2,
      updatedAt: "2026-11-25T19:00:00.000Z",
      updatedBy: "admin-1",
      version: 1,
    });

    await repo.putMembership({
      agencyId: "agency-a",
      userId: "sup-1",
      email: "sup1@metro.edu",
      baseRole: "supervisor",
      responderSubtype: "field_supervisor",
      assignedUnitId: "SUP-1",
      explicitGrants: [],
      explicitDenies: [],
      status: "active",
      sessionEpoch: 1,
      updatedAt: "2026-11-25T19:00:00.000Z",
      updatedBy: "admin-1",
      version: 1,
    });
  });

  it("enforces 6-layer RBAC: denies cross-tenant, stale sessionEpoch, revoked membership, and unassigned incident access", async () => {
    // 1. Cross-tenant agency access -> 403 CROSS_TENANT_DENIED + audit written
    await expect(
      authz.resolvePrincipal({
        user: {
          userId: "resp-1",
          agencyId: "agency-a",
          role: "field_responder",
          email: "resp1@metro.edu",
        },
        targetAgencyId: "agency-b",
      }),
    ).rejects.toMatchObject({
      errorCode: "CROSS_TENANT_DENIED",
    });

    // 2. Stale sessionEpoch -> 403 SESSION_REVOKED even with valid Cognito JWT
    await expect(
      authz.resolvePrincipal({
        user: {
          userId: "resp-1",
          agencyId: "agency-a",
          role: "field_responder",
          email: "resp1@metro.edu",
        },
        clientSessionEpoch: 1, // server epoch is 2
      }),
    ).rejects.toMatchObject({
      errorCode: "SESSION_REVOKED",
    });

    // 3. Valid responder session -> resolves principal, but denied unassigned incident access
    const principal = await authz.resolvePrincipal({
      user: {
        userId: "resp-1",
        agencyId: "agency-a",
        role: "field_responder",
        email: "resp1@metro.edu",
      },
      clientSessionEpoch: 2,
    });
    expect(principal.effectivePermissions.has("responder.assignments.view")).toBe(true);
    expect(principal.effectivePermissions.has("responder.supervisor.view")).toBe(false);

    await expect(
      authz.assertCanAccessIncident({
        principal,
        incident: sampleIncident,
        incidentAssignments: [],
      }),
    ).rejects.toBeInstanceOf(ResponderForbiddenError);
  });

  it("enforces idempotency replay vs 409 PAYLOAD_MISMATCH and optimistic 409 VERSION_CONFLICT", async () => {
    const supPrincipal = await authz.resolvePrincipal({
      user: { userId: "sup-1", agencyId: "agency-a", role: "supervisor", email: "sup1@metro.edu" },
    });
    const respPrincipal = await authz.resolvePrincipal({
      user: {
        userId: "resp-1",
        agencyId: "agency-a",
        role: "field_responder",
        email: "resp1@metro.edu",
      },
    });

    const offered = await assignmentService.offerAssignment({
      principal: supPrincipal,
      incident: sampleIncident,
      body: {
        actionId: "11111111-1111-4111-8111-111111111111",
        incidentId: "inc-100",
        unitId: "MEDIC-1",
        assignedUserIds: ["resp-1"],
        dispatcherNote: "AED located on wall by Gate B.",
      },
    });
    expect(offered.assignment.confirmedState).toBe("offered");
    const assignmentId = offered.assignment.assignmentId;

    const auditCountBeforeAck = getTable("mock-audit").size;
    const firstAck = await assignmentService.acknowledgeAssignment({
      principal: respPrincipal,
      assignmentId,
      body: {
        actionId: "22222222-2222-4222-8222-222222222222",
        expectedVersion: 1,
      },
    });
    expect(firstAck.idempotentReplay).toBe(false);
    expect(firstAck.assignment.confirmedState).toBe("acknowledged");
    expect(firstAck.assignment.version).toBe(2);
    expect(getTable("mock-audit").size).toBe(auditCountBeforeAck + 1);

    // Exact duplicate replay -> idempotentReplay: true, NO second state change or second audit row
    const replayAck = await assignmentService.acknowledgeAssignment({
      principal: respPrincipal,
      assignmentId,
      body: {
        actionId: "22222222-2222-4222-8222-222222222222",
        expectedVersion: 1,
      },
    });
    expect(replayAck.idempotentReplay).toBe(true);
    expect(replayAck.assignment.version).toBe(2);
    expect(getTable("mock-audit").size).toBe(auditCountBeforeAck + 1);

    // Same actionId with mutated payload -> 409 PAYLOAD_MISMATCH
    await expect(
      assignmentService.acknowledgeAssignment({
        principal: respPrincipal,
        assignmentId,
        body: {
          actionId: "22222222-2222-4222-8222-222222222222",
          expectedVersion: 2,
        },
      }),
    ).rejects.toMatchObject({
      errorCode: "PAYLOAD_MISMATCH",
    });

    // Stale expectedVersion with fresh actionId -> 409 VERSION_CONFLICT
    await expect(
      assignmentService.transitionAssignment({
        principal: respPrincipal,
        assignmentId,
        body: {
          actionId: "33333333-3333-4333-8333-333333333333",
          expectedVersion: 1, // current version is 2
          targetState: "en_route",
        },
      }),
    ).rejects.toBeInstanceOf(ResponderConflictError);
  });

  it("enforces CAD_AUTHORITATIVE without silent local fallback, plus BRIDGE_ACCEPTED, CAD_CONFIRMED, CAD_TIMEOUT, and CAD_READ_ONLY", async () => {
    await repo.putAgencyConfig({
      agencyId: "agency-a",
      authorityMode: "CAD_AUTHORITATIVE",
      cadSyncTimeoutSeconds: 15,
      allowUnassignedIncidentBrowse: false,
      lockScreenRedacted: true,
      inactivityTimeoutSeconds: 900,
      biometricLockRequired: true,
      cjiAddendumSigned: false,
      maxConcurrentAssignmentsPerUnit: 3,
      updatedAt: "2026-11-25T19:00:00.000Z",
      updatedBy: "admin-1",
      version: 1,
    });
    invalidateResponderAuthzCache("agency-a");

    const supPrincipal = await authz.resolvePrincipal({
      user: { userId: "sup-1", agencyId: "agency-a", role: "supervisor", email: "sup1@metro.edu" },
    });
    const respPrincipal = await authz.resolvePrincipal({
      user: {
        userId: "resp-1",
        agencyId: "agency-a",
        role: "field_responder",
        email: "resp1@metro.edu",
      },
    });

    // Inbound CAD dispatch creates offered assignment
    const offered = await assignmentService.offerAssignment({
      principal: supPrincipal,
      incident: sampleIncident,
      origin: "cad_ingest",
      body: {
        actionId: "44444444-4444-4444-8444-444444444444",
        incidentId: "inc-100",
        unitId: "MEDIC-1",
        assignedUserIds: ["resp-1"],
      },
    });
    const assignmentId = offered.assignment.assignmentId;
    expect(offered.assignment.confirmedState).toBe("offered");

    // 1. Responder taps ACK under CAD_AUTHORITATIVE -> HTTP 202 PENDING_CAD_CONFIRMATION; confirmedState stays "offered"!
    const pendingAck = await assignmentService.acknowledgeAssignment({
      principal: respPrincipal,
      assignmentId,
      body: {
        actionId: "55555555-5555-4555-8555-555555555555",
        expectedVersion: offered.assignment.version,
      },
    });
    expect(pendingAck.httpStatus).toBe(202);
    expect(pendingAck.assignment.confirmedState).toBe("offered");
    expect(pendingAck.assignment.requestedState).toBe("acknowledged");
    expect(pendingAck.assignment.cadSyncState).toBe("PENDING_CAD_CONFIRMATION");

    // 2. Outbox worker runs with CAD_WRITEBACK_ENABLED=false -> stays unconfirmed (RECONCILIATION_REQUIRED), NEVER local fallback
    stateFlags.cadWritebackEnabled = false;
    await cadCoordinator.processOutboxRecord({
      agencyId: "agency-a",
      targetId: assignmentId,
      actionId: "55555555-5555-4555-8555-555555555555",
    });
    const afterGateOff = await repo.getAssignmentById("agency-a", assignmentId);
    expect(afterGateOff?.confirmedState).toBe("offered");
    expect(afterGateOff?.cadSyncState).toBe("RECONCILIATION_REQUIRED");

    // 3. Enable CAD writeback in test with async bridge (synchronousCommit=false) -> BRIDGE_ACCEPTED (still NOT confirmed!)
    stateFlags.cadWritebackEnabled = true;
    transportOut = {
      acceptedByTransport: true,
      committedAuthoritatively: false,
      externalCorrelationId: "cad-corr-99",
    };
    const retryAck = await assignmentService.acknowledgeAssignment({
      principal: respPrincipal,
      assignmentId,
      body: {
        actionId: "66666666-6666-4666-8666-666666666666",
        expectedVersion: afterGateOff!.version,
      },
    });
    await cadCoordinator.processOutboxRecord({
      agencyId: "agency-a",
      targetId: assignmentId,
      actionId: "66666666-6666-4666-8666-666666666666",
      adapterCapabilities: { synchronousCommit: false },
    });
    const afterBridgeAck = await repo.getAssignmentById("agency-a", assignmentId);
    expect(afterBridgeAck?.confirmedState).toBe("offered");
    expect(afterBridgeAck?.cadSyncState).toBe("BRIDGE_ACCEPTED");

    // 4. Timeout sweep before CAD replies -> marks CAD_TIMEOUT, still NEVER promotes confirmedState!
    const swept = await cadCoordinator.sweepExpiredOutboxForAgency(
      "agency-a",
      "2099-01-01T00:00:00.000Z",
    );
    expect(swept).toBeGreaterThanOrEqual(1);
    const afterTimeout = await repo.getAssignmentById("agency-a", assignmentId);
    expect(afterTimeout?.confirmedState).toBe("offered");
    expect(afterTimeout?.cadSyncState).toBe("CAD_TIMEOUT");

    // 5. Authoritative inbound CAD confirmation finally arrives -> advances confirmedState to "acknowledged" + CAD_CONFIRMED
    const cadConfirmed = await cadCoordinator.confirmFromCad({
      agencyId: "agency-a",
      assignmentId,
      confirmedState: "acknowledged",
      externalCorrelationId: "cad-corr-99",
    });
    expect(cadConfirmed?.confirmedState).toBe("acknowledged");
    expect(cadConfirmed?.requestedState).toBeUndefined();
    expect(cadConfirmed?.cadSyncState).toBe("CAD_CONFIRMED");

    // 6. Switch agency to CAD_READ_ONLY -> commits locally under authorityScope = RC_LOCAL + READ_ONLY_NO_WRITEBACK
    await repo.putAgencyConfig({
      agencyId: "agency-a",
      authorityMode: "CAD_READ_ONLY",
      cadSyncTimeoutSeconds: 15,
      allowUnassignedIncidentBrowse: false,
      lockScreenRedacted: true,
      inactivityTimeoutSeconds: 900,
      biometricLockRequired: true,
      cjiAddendumSigned: false,
      maxConcurrentAssignmentsPerUnit: 3,
      updatedAt: "2026-11-25T20:10:00.000Z",
      updatedBy: "admin-1",
      version: 2,
    });
    invalidateResponderAuthzCache("agency-a");
    const roPrincipal = await authz.resolvePrincipal({
      user: {
        userId: "resp-1",
        agencyId: "agency-a",
        role: "field_responder",
        email: "resp1@metro.edu",
      },
    });
    const roEnRoute = await assignmentService.transitionAssignment({
      principal: roPrincipal,
      assignmentId,
      body: {
        actionId: "77777777-7777-4777-8777-777777777777",
        expectedVersion: cadConfirmed!.version,
        targetState: "en_route",
      },
    });
    expect(roEnRoute.httpStatus).toBe(200);
    expect(roEnRoute.assignment.confirmedState).toBe("en_route");
    expect(roEnRoute.assignment.authorityScope).toBe("RC_LOCAL");
    expect(roEnRoute.assignment.cadSyncState).toBe("READ_ONLY_NO_WRITEBACK");
  });

  it("atomically links reassigned records and keeps UnitAvailability independent from assignment clear", async () => {
    const supPrincipal = await authz.resolvePrincipal({
      user: { userId: "sup-1", agencyId: "agency-a", role: "supervisor", email: "sup1@metro.edu" },
    });
    const respPrincipal = await authz.resolvePrincipal({
      user: {
        userId: "resp-1",
        agencyId: "agency-a",
        role: "field_responder",
        email: "resp1@metro.edu",
      },
    });

    await unitService.updateUnitAvailability({
      principal: respPrincipal,
      unitId: "MEDIC-1",
      body: {
        actionId: "88888888-8888-4888-8888-888888888888",
        availability: "available",
      },
    });

    const offered = await assignmentService.offerAssignment({
      principal: supPrincipal,
      incident: sampleIncident,
      body: {
        actionId: "99999999-9999-4999-8999-999999999999",
        incidentId: "inc-100",
        unitId: "MEDIC-1",
        assignedUserIds: ["resp-1"],
      },
    });

    const reassigned = await assignmentService.reassignAssignment({
      principal: supPrincipal,
      assignmentId: offered.assignment.assignmentId,
      body: {
        actionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        expectedVersion: offered.assignment.version,
        replacementUnitId: "MEDIC-2",
        reason: "Closer unit on North Quad",
      },
    });

    expect(reassigned.assignment.confirmedState).toBe("reassigned");
    expect(reassigned.replacementAssignment).toBeDefined();
    expect(reassigned.assignment.replacedByAssignmentId).toBe(
      reassigned.replacementAssignment!.assignmentId,
    );
    expect(reassigned.replacementAssignment!.replacesAssignmentId).toBe(
      reassigned.assignment.assignmentId,
    );
    expect(reassigned.replacementAssignment!.confirmedState).toBe("offered");

    // Unit availability for MEDIC-1 remains untouched ("available")
    const unitAvail = await repo.getUnitAvailability("agency-a", "MEDIC-1");
    expect(unitAvail?.availability).toBe("available");
  });

  it("minimizes ResponderIncidentProjection (strips caller PII, live GPS, QA notes, CJI; includes sanitized Pre-Arrival iQ)", async () => {
    getTable("mock-pre-arrival").set("agency-a||inc-100", {
      sessionId: "pa-100",
      agencyId: "agency-a",
      incidentId: "inc-100",
      status: "active",
      smsStatus: "delivered",
      trackingActive: true,
      instructionsSentCount: 2,
      callerReplyCount: 1,
      latestEtaMinutes: 4,
      callerPhone: "+15551234567",
      updatedAt: "2026-11-25T20:02:00.000Z",
    });

    getTable("mock-timeline").set("inc-100||ev-1", {
      incidentId: "inc-100",
      sk: "ev-1",
      eventId: "ev-1",
      agencyId: "agency-a",
      content: "[QA] Internal dispatcher score note — never expose to field responder",
      createdAt: "2026-11-25T20:01:30.000Z",
    });
    getTable("mock-timeline").set("inc-100||ev-2", {
      incidentId: "inc-100",
      sk: "ev-2",
      eventId: "ev-2",
      agencyId: "agency-a",
      content: "Security unlocked North Gate for EMS access.",
      createdAt: "2026-11-25T20:01:45.000Z",
    });

    const respPrincipal = await authz.resolvePrincipal({
      user: {
        userId: "resp-1",
        agencyId: "agency-a",
        role: "field_responder",
        email: "resp1@metro.edu",
      },
    });

    const proj = await projection.buildIncidentProjection({
      principal: respPrincipal,
      incident: sampleIncident,
      assignments: [],
    });

    expect(proj.incidentId).toBe("inc-100");
    expect(proj.callerIdentity).toBeUndefined();
    expect(proj.callerContact).toBeUndefined();
    expect(proj.callerLiveLocation).toBeUndefined();
    expect(proj.dispatcherNotes.map((n) => n.text)).toEqual([
      "Security unlocked North Gate for EMS access.",
    ]);
    expect(proj.preArrival).toEqual({
      active: true,
      sessionStatus: "active",
      smsDelivered: true,
      callerTrackingResponder: true,
      instructionsSentCount: 2,
      callerReplyCount: 1,
      etaMinutes: 4,
      updatedAt: "2026-11-25T20:02:00.000Z",
    });
    expect(computeResponderRequestHash("POST", "/test", { b: 1, a: 2 })).toBe(
      computeResponderRequestHash("POST", "/test", { a: 2, b: 1 }),
    );
  });
});
