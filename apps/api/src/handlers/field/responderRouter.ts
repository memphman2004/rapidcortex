import {
  AdminUpdateUserAttributesCommand,
  CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { AUDIT_EVENT_TYPES, AuthorizationService } from "rapid-cortex-security";
import {
  acknowledgeAssignmentBodySchema,
  batchSyncRequestSchema,
  createResponderAssignmentBodySchema,
  FIELD_RESPONDER_ROLE,
  isRcInternalOperator,
  isRcsuperadmin,
  notificationReceiptBodySchema,
  patchAdminResponderProfileBodySchema,
  putAgencyResponderConfigBodySchema,
  putUnitAvailabilityBodySchema,
  reassignAssignmentBodySchema,
  registerResponderDeviceBodySchema,
  responderSendMessageBodySchema,
  transitionAssignmentBodySchema,
  type ResponderMembership,
  type TranscriptSegment,
  type UserContext,
} from "rapid-cortex-shared";
import {
  responderAssignmentService,
  ResponderTransitionError,
} from "../../field/responder/assignmentService.js";
import {
  invalidateResponderAuthzCache,
  responderAuthzService,
  ResponderForbiddenError,
} from "../../field/responder/authz.js";
import {
  AmbiguousMobileCodeError,
  responderIncidentDirectory,
} from "../../field/responder/incidentDirectory.js";
import { responderProjectionService } from "../../field/responder/projection.js";
import { responderPushDeliveryService } from "../../field/responder/pushDeliveryService.js";
import { unitAvailabilityService } from "../../field/responder/unitAvailabilityService.js";
import { fieldCommandStore } from "../../field/store.js";
import { getCorrelationId } from "../../lib/correlation.js";
import { env } from "../../lib/env.js";
import { makeId } from "../../lib/ids.js";
import {
  badRequest,
  badRequestFromZod,
  forbidden,
  jsonStatus,
  notFound,
  ok,
  serviceUnavailable,
} from "../../lib/response.js";
import { AuditRepository } from "../../repositories/auditRepository.js";
import {
  ResponderConflictError,
  responderOpsRepository,
} from "../../repositories/responderOpsRepository.js";
import { IncidentService } from "../../services/incidentService.js";
import { TranscriptService } from "../../services/transcriptService.js";

const authz = new AuthorizationService();
const audits = new AuditRepository();
const incidents = new IncidentService();
const transcripts = new TranscriptService();

function rest(path: string, prefix: string): string[] {
  const idx = path.indexOf(prefix);
  const tail = idx >= 0 ? path.slice(idx + prefix.length) : "";
  return tail.split("/").filter(Boolean).map((p) => decodeURIComponent(p));
}

function headerValue(
  headers: Record<string, string | undefined> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower && v?.trim()) return v.trim();
  }
  return undefined;
}

function parseSessionEpochHeader(
  headers: Record<string, string | undefined> | undefined,
): number | undefined {
  const raw = headerValue(headers, "x-rc-session-epoch");
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function canAdministerAgencyResponderConfig(user: UserContext): boolean {
  return (
    isRcsuperadmin(user) ||
    isRcInternalOperator(user.role) ||
    user.role === "agencyadmin" ||
    user.role === "agencyit" ||
    authz.canPerform(user, "users.manage_roles")
  );
}

export async function handleFieldResponderRoutes(params: {
  event: APIGatewayProxyEventV2;
  user: UserContext;
  method: string;
  path: string;
  body: unknown;
}): Promise<APIGatewayProxyResultV2 | null> {
  const { event, user, method, path, body } = params;

  const isFieldV2Path =
    path.endsWith("/api/field/bootstrap") ||
    path.endsWith("/api/field/config") ||
    path.includes("/api/field/devices") ||
    path.includes("/api/field/responder/") ||
    path.includes("/api/field/admin/");

  if (!isFieldV2Path) return null;

  if (!env.enableFieldResponderV2) {
    return serviceUnavailable("NexCort iQ Field v2 responder services are disabled");
  }

  const correlationId = getCorrelationId(event);
  const queryAgencyId = event.queryStringParameters?.agencyId;
  const deviceId =
    headerValue(event.headers, "x-rc-device-id") ??
    event.queryStringParameters?.deviceId;
  const clientSessionEpoch = parseSessionEpochHeader(event.headers);

  try {
    const principal = await responderAuthzService.resolvePrincipal({
      user,
      event,
      targetAgencyId: queryAgencyId,
      deviceId,
      clientSessionEpoch,
    });

    // ─── 1. GET /api/field/bootstrap ─────────────────────────────────────────
    if (method === "GET" && path.endsWith("/api/field/bootstrap")) {
      const [unitAvailability, activeAssignments] = responderOpsRepository.isConfigured()
        ? await Promise.all([
            unitAvailabilityService.getForPrincipal(principal),
            responderAssignmentService.listAssignmentsForPrincipal(principal, {
              includeCompleted: false,
            }),
          ])
        : [null, []];

      return ok({
        authorizedModes: principal.authorizedModes,
        defaultMode: principal.defaultMode,
        agencyId: principal.agencyId,
        agencyAuthorityMode: principal.agencyConfig.authorityMode,
        inactivityLockSec: principal.agencyConfig.inactivityLockSec,
        sessionEpoch: principal.sessionEpoch,
        permissionsGranted: [...principal.effectivePermissions],
        memberProfile: principal.membership,
        unitAvailability,
        activeAssignments,
        serverTime: new Date().toISOString(),
      });
    }

    // ─── 2. GET / PUT /api/field/config (Agency CAD Authority & Field Policy) ─
    if (path.endsWith("/api/field/config")) {
      if (method === "GET") {
        return ok({ config: principal.agencyConfig });
      }
      if (method === "PUT") {
        if (!canAdministerAgencyResponderConfig(user)) {
          return forbidden("Agency administrator access is required to modify responder authority mode.");
        }
        const parsed = putAgencyResponderConfigBodySchema.safeParse(body ?? {});
        if (!parsed.success) return badRequestFromZod(parsed.error);
        const nowIso = new Date().toISOString();
        const current = principal.agencyConfig;
        const nextConfig = {
          agencyId: principal.agencyId,
          authorityMode: parsed.data.authorityMode,
          cadSlot: parsed.data.cadSlot ?? current.cadSlot,
          maxConcurrentAssignmentsPerUnit:
            parsed.data.maxConcurrentAssignmentsPerUnit ?? current.maxConcurrentAssignmentsPerUnit,
          cadConfirmTimeoutSec:
            parsed.data.cadConfirmTimeoutSec ?? current.cadConfirmTimeoutSec,
          inactivityLockSec: parsed.data.inactivityLockSec ?? current.inactivityLockSec,
          autoAvailableOnLastClear:
            parsed.data.autoAvailableOnLastClear ?? current.autoAvailableOnLastClear,
          cjiAddendumSigned:
            isRcsuperadmin(user) || isRcInternalOperator(user.role)
              ? (parsed.data.cjiAddendumSigned ?? current.cjiAddendumSigned)
              : current.cjiAddendumSigned,
          updatedAt: nowIso,
          updatedBy: user.userId,
          version: current.version + 1,
        };
        const auditEvent = {
          eventId: makeId("audit"),
          agencyId: principal.agencyId,
          actorId: user.userId,
          actorRole: user.role,
          type: AUDIT_EVENT_TYPES.AGENCY_RESPONDER_CONFIG_UPDATED,
          resourceType: "agency" as const,
          resourceId: principal.agencyId,
          details: {
            previousAuthorityMode: current.authorityMode,
            authorityMode: nextConfig.authorityMode,
            maxConcurrentAssignmentsPerUnit: nextConfig.maxConcurrentAssignmentsPerUnit,
            cadConfirmTimeoutSec: nextConfig.cadConfirmTimeoutSec,
            inactivityLockSec: nextConfig.inactivityLockSec,
            correlationId,
          },
          createdAt: nowIso,
        };
        await responderOpsRepository.putAgencyConfig(
          nextConfig,
          parsed.data.expectedVersion,
          auditEvent,
        );
        invalidateResponderAuthzCache(principal.agencyId);
        return ok({ config: nextConfig });
      }
    }

    // ─── 3. Device Registration & Remote Session Revocation ──────────────────
    if (path.includes("/api/field/devices")) {
      const devParts = rest(path, "/api/field/devices");
      if (method === "POST" && devParts.length === 1 && devParts[0] === "register") {
        const parsed = registerResponderDeviceBodySchema.safeParse(body ?? {});
        if (!parsed.success) return badRequestFromZod(parsed.error);
        const device = await responderPushDeliveryService.registerDevice({
          principal,
          body: parsed.data,
          correlationId,
        });
        return ok({ device }, 201);
      }
      if (method === "GET" && devParts.length === 0) {
        const targetUserId =
          canAdministerAgencyResponderConfig(user) && event.queryStringParameters?.userId
            ? event.queryStringParameters.userId
            : user.userId;
        const items = await responderOpsRepository.listUserDevices(
          principal.agencyId,
          targetUserId,
        );
        return ok({ items });
      }
      if (method === "DELETE" && devParts.length === 1 && devParts[0]) {
        const targetDeviceId = devParts[0];
        const targetUserId =
          canAdministerAgencyResponderConfig(user) && event.queryStringParameters?.userId
            ? event.queryStringParameters.userId
            : user.userId;
        if (targetUserId !== user.userId && !canAdministerAgencyResponderConfig(user)) {
          return forbidden("Cannot revoke another user's device.");
        }
        const out = await responderPushDeliveryService.revokeDevice({
          actorPrincipal: principal,
          targetUserId,
          deviceId: targetDeviceId,
          correlationId,
        });
        return ok(out);
      }
    }

    // ─── 4. Agency Admin Responder Membership Provisioning ───────────────────
    if (path.includes("/api/field/admin/members")) {
      if (!canAdministerAgencyResponderConfig(user)) {
        return forbidden("Agency administrator permissions required.");
      }
      const adminParts = rest(path, "/api/field/admin/members");
      if (method === "GET" && adminParts.length === 0) {
        const items = await responderOpsRepository.listMembershipsByAgency(principal.agencyId);
        return ok({ items });
      }
      if (method === "PATCH" && adminParts.length === 1 && adminParts[0]) {
        const targetUserId = adminParts[0];
        const parsed = patchAdminResponderProfileBodySchema.safeParse(body ?? {});
        if (!parsed.success) return badRequestFromZod(parsed.error);
        const existing = await responderOpsRepository.getMembership(
          principal.agencyId,
          targetUserId,
        );
        const nowIso = new Date().toISOString();
        const bumpEpoch =
          parsed.data.revokeActiveSessions === true ||
          parsed.data.status === "suspended" ||
          parsed.data.status === "revoked";
        const member: ResponderMembership = {
          agencyId: principal.agencyId,
          userId: targetUserId,
          email: existing?.email,
          displayName: existing?.displayName,
          baseRole: existing?.baseRole ?? FIELD_RESPONDER_ROLE,
          responderSubtype: parsed.data.responderSubtype,
          assignedUnitId:
            parsed.data.assignedUnitId === null
              ? undefined
              : (parsed.data.assignedUnitId ?? existing?.assignedUnitId),
          badgeNumber:
            parsed.data.badgeNumber === null
              ? undefined
              : (parsed.data.badgeNumber ?? existing?.badgeNumber),
          explicitGrants: parsed.data.explicitGrants ?? existing?.explicitGrants ?? [],
          explicitDenies: parsed.data.explicitDenies ?? existing?.explicitDenies ?? [],
          status: parsed.data.status ?? existing?.status ?? "active",
          sessionEpoch: (existing?.sessionEpoch ?? 1) + (bumpEpoch ? 1 : 0),
          updatedAt: nowIso,
          updatedBy: user.userId,
          version: (existing?.version ?? 0) + 1,
        };
        const auditEvent = {
          eventId: makeId("audit"),
          agencyId: principal.agencyId,
          actorId: user.userId,
          actorRole: user.role,
          type: AUDIT_EVENT_TYPES.RESPONDER_PROFILE_UPDATED,
          resourceType: "user" as const,
          resourceId: targetUserId,
          details: {
            targetUserId,
            responderSubtype: member.responderSubtype,
            assignedUnitId: member.assignedUnitId ?? null,
            status: member.status,
            sessionEpoch: member.sessionEpoch,
            explicitGrantsCount: member.explicitGrants.length,
            explicitDeniesCount: member.explicitDenies.length,
            correlationId,
          },
          createdAt: nowIso,
        };
        await responderOpsRepository.putMembership(member, auditEvent);
        invalidateResponderAuthzCache(principal.agencyId, targetUserId);

        if (env.cognitoUserPoolId?.trim()) {
          try {
            const cip = new CognitoIdentityProviderClient({ region: env.region });
            await cip.send(
              new AdminUpdateUserAttributesCommand({
                UserPoolId: env.cognitoUserPoolId,
                Username: targetUserId,
                UserAttributes: [
                  { Name: "custom:responder_role", Value: member.responderSubtype },
                ],
              }),
            );
          } catch {
            // Cognito attribute sync is secondary; ResponderOpsTable MEMBER# is authoritative.
          }
        }

        if (bumpEpoch) {
          await responderPushDeliveryService.broadcastToUsers(
            principal.agencyId,
            [targetUserId],
            {
              type: "responder.session.revoked",
              data: {
                userId: targetUserId,
                sessionEpoch: member.sessionEpoch,
                reason:
                  member.status === "active" ? "ROLE_CHANGED" : "ACCOUNT_DISABLED",
              },
            },
          );
        }

        return ok({ memberProfile: member });
      }
    }

    // ─── 5. Core Responder Routes (/api/field/responder/*) ───────────────────
    const rParts = rest(path, "/api/field/responder/");

    // GET /api/field/responder/assignments
    if (method === "GET" && rParts[0] === "assignments" && rParts.length === 1) {
      await responderAuthzService.requirePermission(principal, "responder.assignments.view");
      const includeCompleted = event.queryStringParameters?.includeCompleted === "true";
      const [items, unitAvailability] = await Promise.all([
        responderAssignmentService.listAssignmentsForPrincipal(principal, { includeCompleted }),
        unitAvailabilityService.getForPrincipal(principal),
      ]);
      return ok({
        items,
        unitAvailability,
        authorityMode: principal.agencyConfig.authorityMode,
        serverTime: new Date().toISOString(),
      });
    }

    // POST /api/field/responder/assignments/{assignmentId}/acknowledge | transition | reassign
    if (rParts[0] === "assignments" && rParts[1] && rParts[2]) {
      const assignmentId = rParts[1];
      const subAction = rParts[2];

      if (method === "POST" && subAction === "acknowledge" && rParts.length === 3) {
        await responderAuthzService.requirePermission(
          principal,
          "responder.assignments.acknowledge",
          { assignmentId },
        );
        const parsed = acknowledgeAssignmentBodySchema.safeParse(body ?? {});
        if (!parsed.success) return badRequestFromZod(parsed.error);
        const out = await responderAssignmentService.acknowledgeAssignment({
          principal,
          assignmentId,
          body: parsed.data,
          correlationId,
        });
        return ok(
          {
            assignment: out.assignment,
            confirmedState: out.assignment.confirmedState,
            requestedState: out.assignment.requestedState,
            cadSyncState: out.assignment.cadSyncState,
            idempotentReplay: out.idempotentReplay,
            serverTimestamp: out.serverTimestamp,
          },
          out.httpStatus,
        );
      }

      if (method === "POST" && subAction === "transition" && rParts.length === 3) {
        await responderAuthzService.requirePermission(
          principal,
          "responder.status.update",
          { assignmentId },
        );
        const parsed = transitionAssignmentBodySchema.safeParse(body ?? {});
        if (!parsed.success) return badRequestFromZod(parsed.error);
        if (parsed.data.targetState === "cancelled") {
          await responderAuthzService.requirePermission(
            principal,
            "responder.assignments.manage",
            { assignmentId },
          );
        }
        const out = await responderAssignmentService.transitionAssignment({
          principal,
          assignmentId,
          body: parsed.data,
          correlationId,
        });
        return ok(
          {
            assignment: out.assignment,
            confirmedState: out.assignment.confirmedState,
            requestedState: out.assignment.requestedState,
            cadSyncState: out.assignment.cadSyncState,
            idempotentReplay: out.idempotentReplay,
            serverTimestamp: out.serverTimestamp,
          },
          out.httpStatus,
        );
      }

      if (method === "POST" && subAction === "reassign" && rParts.length === 3) {
        await responderAuthzService.requirePermission(
          principal,
          "responder.assignments.manage",
          { assignmentId },
        );
        const parsed = reassignAssignmentBodySchema.safeParse(body ?? {});
        if (!parsed.success) return badRequestFromZod(parsed.error);
        const out = await responderAssignmentService.reassignAssignment({
          principal,
          assignmentId,
          body: parsed.data,
          correlationId,
        });
        return ok(
          {
            originalAssignment: out.assignment,
            replacementAssignment: out.replacementAssignment,
            idempotentReplay: out.idempotentReplay,
            serverTimestamp: out.serverTimestamp,
          },
          out.httpStatus,
        );
      }
    }

    // GET /api/field/responder/units & PUT /api/field/responder/units/{unitId}/availability
    if (rParts[0] === "units") {
      if (method === "GET" && rParts.length === 1) {
        await responderAuthzService.requirePermission(principal, "responder.supervisor.view");
        const items = await unitAvailabilityService.listUnits(principal);
        return ok({ items, serverTime: new Date().toISOString() });
      }
      if (
        method === "PUT" &&
        rParts.length === 3 &&
        rParts[1] &&
        rParts[2] === "availability"
      ) {
        await responderAuthzService.requirePermission(
          principal,
          "responder.unit.availability.update",
          { unitId: rParts[1] },
        );
        const parsed = putUnitAvailabilityBodySchema.safeParse(body ?? {});
        if (!parsed.success) return badRequestFromZod(parsed.error);
        const out = await unitAvailabilityService.updateUnitAvailability({
          principal,
          unitId: rParts[1],
          body: parsed.data,
          correlationId,
        });
        return ok(
          {
            unitAvailability: out.unitAvailability,
            cadSyncState: out.unitAvailability.cadSyncState,
            idempotentReplay: out.idempotentReplay,
            serverTimestamp: out.serverTimestamp,
          },
          out.httpStatus,
        );
      }
    }

    // GET /api/field/responder/incidents (supervisor offer picker — minimal summaries only)
    if (method === "GET" && rParts[0] === "incidents" && rParts.length === 1) {
      await responderAuthzService.requirePermission(principal, "responder.assignments.manage");
      const items = await responderIncidentDirectory.listOfferable(principal);
      return ok({ items, serverTime: new Date().toISOString() });
    }

    // Incident-scoped Responder routes: /api/field/responder/incidents/{incidentId|mobileCode}[/...]
    if (rParts[0] === "incidents" && rParts[1]) {
      // A mobile code (MI-7K3-Q9X) is resolved inside the caller's agency; raw IDs pass through.
      const resolvedIncidentId = await responderIncidentDirectory.resolveIncidentRef(
        principal,
        rParts[1],
      );
      if (!resolvedIncidentId) return notFound("Incident not found");
      const incidentId = resolvedIncidentId;

      // POST /api/field/responder/incidents/{incidentId}/assignments (Offer)
      if (method === "POST" && rParts[2] === "assignments" && rParts.length === 3) {
        await responderAuthzService.requirePermission(
          principal,
          "responder.assignments.manage",
          { incidentId },
        );
        const parsed = createResponderAssignmentBodySchema.safeParse(body ?? {});
        if (!parsed.success) return badRequestFromZod(parsed.error);
        const incident = await incidents.get(incidentId, principal.user);
        if (!incident) return notFound("Incident not found");
        const out = await responderAssignmentService.offerAssignment({
          principal,
          incident,
          body: parsed.data,
          correlationId,
        });
        return ok(
          {
            assignment: out.assignment,
            cadSyncState: out.assignment.cadSyncState,
            idempotentReplay: out.idempotentReplay,
            serverTimestamp: out.serverTimestamp,
          },
          out.httpStatus,
        );
      }

      // GET /api/field/responder/incidents/{incidentId} (Minimized Projection + Read Audit)
      if (method === "GET" && rParts.length === 2) {
        await responderAuthzService.requirePermission(principal, "responder.assignments.view", {
          incidentId,
        });
        const incident = await incidents.get(incidentId, principal.user);
        if (!incident) return notFound("Incident not found");
        const incidentAssignments = await responderOpsRepository.listAssignmentsByIncident(
          principal.agencyId,
          incidentId,
        );
        await responderAuthzService.assertCanAccessIncident({
          principal,
          incident,
          incidentAssignments,
        });
        const projection = await responderProjectionService.buildIncidentProjection({
          principal,
          incident,
          assignments: incidentAssignments,
        });
        try {
          await audits.create({
            eventId: makeId("audit"),
            agencyId: principal.agencyId,
            incidentId,
            actorId: principal.user.userId,
            actorRole: principal.user.role,
            type: AUDIT_EVENT_TYPES.INCIDENT_VIEWED,
            resourceType: "incident",
            resourceId: incidentId,
            details: {
              surface: "field_responder_projection",
              subtype: principal.subtype,
              deviceId,
              correlationId,
            },
            createdAt: new Date().toISOString(),
          });
        } catch {
          // Non-fatal.
        }
        return ok({
          incident: projection,
          assignments: incidentAssignments,
          permissionsGranted: [...principal.effectivePermissions],
        });
      }

      // GET /api/field/responder/incidents/{incidentId}/transcript (Explicit Permission Gate + Audit)
      if (method === "GET" && rParts[2] === "transcript" && rParts.length === 3) {
        await responderAuthzService.requirePermission(
          principal,
          "responder.transcripts.view",
          { incidentId },
        );
        const incident = await incidents.get(incidentId, principal.user);
        if (!incident) return notFound("Incident not found");
        const incidentAssignments = await responderOpsRepository.listAssignmentsByIncident(
          principal.agencyId,
          incidentId,
        );
        await responderAuthzService.assertCanAccessIncident({
          principal,
          incident,
          incidentAssignments,
        });
        const rawSegments = (await transcripts.list(incidentId, principal.user)) as TranscriptSegment[];
        const items = rawSegments
          .slice()
          .sort((a, b) => (a.segmentIndex ?? 0) - (b.segmentIndex ?? 0))
          .map((seg, idx) => ({
            sequence: seg.segmentIndex ?? idx,
            speaker:
              seg.speaker === "caller"
                ? "caller"
                : seg.speaker === "dispatcher"
                  ? "dispatcher"
                  : "rc_ai",
            text: seg.originalTranscript ?? seg.text,
            timestamp: seg.timestamp,
          }));
        try {
          await audits.create({
            eventId: makeId("audit"),
            agencyId: principal.agencyId,
            incidentId,
            actorId: principal.user.userId,
            actorRole: principal.user.role,
            type: AUDIT_EVENT_TYPES.TRANSCRIPT_VIEWED,
            resourceType: "incident",
            resourceId: incidentId,
            details: {
              surface: "field_responder_transcript",
              segmentCount: items.length,
              deviceId,
              correlationId,
            },
            createdAt: new Date().toISOString(),
          });
        } catch {
          // Non-fatal.
        }
        return ok({ items });
      }

      // GET / POST /api/field/responder/incidents/{incidentId}/messages
      if (rParts[2] === "messages" && rParts.length === 3) {
        const incident = await incidents.get(incidentId, principal.user);
        if (!incident) return notFound("Incident not found");
        const incidentAssignments = await responderOpsRepository.listAssignmentsByIncident(
          principal.agencyId,
          incidentId,
        );
        await responderAuthzService.assertCanAccessIncident({
          principal,
          incident,
          incidentAssignments,
        });

        if (method === "GET") {
          await responderAuthzService.requirePermission(
            principal,
            "responder.assignments.view",
            { incidentId },
          );
          const items = await fieldCommandStore.listMessagesByIncident(
            principal.agencyId,
            incidentId,
          );
          return ok({ items });
        }

        if (method === "POST") {
          await responderAuthzService.requirePermission(
            principal,
            "responder.messages.send",
            { incidentId },
          );
          const parsed = responderSendMessageBodySchema.safeParse(body ?? {});
          if (!parsed.success) return badRequestFromZod(parsed.error);
          const out = await responderAssignmentService.sendIncidentMessage({
            principal,
            incident,
            body: parsed.data,
            correlationId,
          });
          return ok(out, 201);
        }
      }
    }

    // POST /api/field/responder/notifications/receipt
    if (
      method === "POST" &&
      rParts[0] === "notifications" &&
      rParts[1] === "receipt" &&
      rParts.length === 2
    ) {
      const parsed = notificationReceiptBodySchema.safeParse(body ?? {});
      if (!parsed.success) return badRequestFromZod(parsed.error);
      const out = await responderPushDeliveryService.recordReceipt({
        principal,
        body: parsed.data,
        correlationId,
      });
      return ok(out);
    }

    // POST /api/field/responder/sync/batch (Offline Outbox Reconciliation)
    if (
      method === "POST" &&
      rParts[0] === "sync" &&
      rParts[1] === "batch" &&
      rParts.length === 2
    ) {
      const parsed = batchSyncRequestSchema.safeParse(body ?? {});
      if (!parsed.success) return badRequestFromZod(parsed.error);
      const out = await responderAssignmentService.executeBatchSync({
        principal,
        request: parsed.data,
        correlationId,
      });
      return ok(out);
    }

    return notFound();
  } catch (err) {
    if (err instanceof ResponderForbiddenError) {
      return jsonStatus(
        {
          error: err.message,
          errorCode: err.errorCode,
        },
        403,
      );
    }
    if (err instanceof ResponderConflictError) {
      return jsonStatus(
        {
          error: err.message,
          errorCode: err.errorCode,
          currentEntity: err.currentEntity,
        },
        409,
      );
    }
    if (err instanceof AmbiguousMobileCodeError) {
      return jsonStatus({ error: err.message, errorCode: err.errorCode }, 409);
    }
    if (err instanceof ResponderTransitionError) {
      return jsonStatus(
        {
          error: err.message,
          errorCode: err.errorCode,
          currentEntity: err.currentAssignment,
        },
        409,
      );
    }
    if (err instanceof Error && (err as Error & { statusCode?: number }).statusCode === 404) {
      return notFound("Assignment not found");
    }
    if (err instanceof Error && err.message === "RESPONDER_OPS_TABLE_NOT_CONFIGURED") {
      return serviceUnavailable("Responder operations storage is not configured");
    }
    throw err;
  }
}
