import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { AUDIT_EVENT_TYPES, AuthorizationService } from "rapid-cortex-security";
import {
  cadAvlListQuerySchema,
  cadPushGateMessage,
  cadWritebackApprovalBodySchema,
  cadWritebackBodySchema,
  isCadPushBlockedByPictureStatus,
  type CadWritebackAuditRecord,
  type CadWritebackBody,
  type PictureStatus,
  type UserContext,
} from "rapid-cortex-shared";
import { ACCOUNT_INACTIVE_MESSAGE, getUserContext, isUserAccountActive } from "../../lib/auth.js";
import { emitAuditEvent, emitCadUnauthorizedAccess, extractIp } from "../../lib/audit.js";
import { getCadWriteAdapter, UnknownCadVendorError } from "../../lib/cad/adapters/index.js";
import { canViewCadAvl, filterAvlUnitsForAgency } from "../../lib/cad/avl/avl-units.js";
import {
  assertAutomatedWritebackAllowed,
  assertHumanWritebackAllowed,
} from "../../lib/cad/writeback-agency-gates.js";
import { env } from "../../lib/env.js";
import { AgencyRepository } from "../../repositories/agencyRepository.js";
import { CadIntegrationRepository, type CadIntegrationRecord } from "../../repositories/cadIntegrationRepository.js";
import { CadWritebackAuditRepository } from "../../repositories/cadWritebackAuditRepository.js";
import { IncidentRepository } from "../../repositories/incidentRepository.js";
import { FieldConfidenceService } from "../../services/fieldConfidenceService.js";
import { incidentTimelineLogger } from "../../lib/incidentTimelineLogger.js";
import { requireAddon } from "../../middleware/requireAddon.js";
import { requireCad } from "../../middleware/requireProduct.js";
import {
  badRequest,
  badRequestFromZod,
  forbidden,
  jsonStatus,
  notFound,
  ok,
  serverError,
  unauthorized,
} from "../../lib/response.js";
import { ulid } from "ulid";

const authz = new AuthorizationService();
const agenciesRepo = new AgencyRepository();
const incidentsRepo = new IncidentRepository();
const integrationRepo = new CadIntegrationRepository();
const writebackAuditRepo = new CadWritebackAuditRepository();
const fieldConfidenceService = new FieldConfidenceService();
const sns = new SNSClient({ region: env.region });
const requireCadAddon = requireAddon("cad.");

/**
 * When field confidence + CAD confidence gate are on, block push for INCOMPLETE/CONFLICTED.
 * No analysis yet → allow (first segments / flag off).
 */
async function assertCadConfidenceGate(
  incidentId: string,
  user: UserContext,
): Promise<{ blocked: true; pictureStatus: PictureStatus; message: string } | { blocked: false }> {
  if (!env.enableFieldConfidence || !env.enableCadConfidenceGate) {
    return { blocked: false };
  }
  try {
    const analysis = await fieldConfidenceService.getLatest(incidentId, user);
    const pictureStatus = analysis?.aggregate?.pictureStatus;
    if (!isCadPushBlockedByPictureStatus(pictureStatus) || !pictureStatus) {
      return { blocked: false };
    }
    return {
      blocked: true,
      pictureStatus,
      message: cadPushGateMessage(pictureStatus),
    };
  } catch {
    // FORBIDDEN / infra errors: fail open on the confidence gate so CAD ops still work;
    // RBAC on the writeback path already enforced agency scope.
    return { blocked: false };
  }
}

function cors204() {
  return {
    statusCode: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
      "Access-Control-Allow-Headers": "authorization,content-type",
    },
  };
}

function canSubmitCadWriteback(user: UserContext): boolean {
  // Prefer AuthorizationService matrix (cad.writeback.submit); keep legacy cad.submit as alias.
  return (
    authz.canPerform(user, "cad.writeback.submit") ||
    authz.canPerform(user, "cad.submit")
  );
}

function canReviewCadWriteback(user: UserContext): boolean {
  return (
    authz.canPerform(user, "cad.writeback.approve") ||
    authz.canPerform(user, "cad.writeback.reject") ||
    authz.canPerform(user, "cad.approve") ||
    authz.canPerform(user, "cad.reject")
  );
}

function integrationConfigStrings(config: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(config)) {
    if (v === undefined || v === null) continue;
    out[k] = typeof v === "string" ? v : JSON.stringify(v);
  }
  return out;
}

/** Strip obvious PII patterns from free text for audit storage. */
function redactForAudit(text: string, maxLen: number): string {
  let t = text.slice(0, maxLen);
  t = t.replace(/\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g, "[redacted-email]");
  t = t.replace(/\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/g, "[redacted-phone]");
  return t;
}

function sanitizedPayloadJson(payload: CadWritebackBody): string {
  const safe: CadWritebackBody = {
    ...payload,
    narrative: redactForAudit(payload.narrative, 2000),
    notes: payload.notes ? redactForAudit(payload.notes, 500) : undefined,
  };
  return JSON.stringify(safe);
}

function parseSinceParam(since: string | undefined): string | undefined {
  if (!since?.trim()) return undefined;
  const s = since.trim();
  const m = /^(\d+)h$/i.exec(s);
  if (m) {
    const hours = Number.parseInt(m[1], 10);
    if (hours > 0 && hours <= 720) {
      return new Date(Date.now() - hours * 3600_000).toISOString();
    }
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s;
  return undefined;
}

function pickActiveIntegration(rows: CadIntegrationRecord[]): CadIntegrationRecord | null {
  const active = rows.filter((r) => r.status === "active");
  return active[0] ?? null;
}

async function publishOps(subject: string, message: Record<string, unknown>): Promise<void> {
  const arn = env.opsSnsTopicArn.trim();
  if (!arn) return;
  await sns.send(
    new PublishCommand({
      TopicArn: arn,
      Subject: subject.slice(0, 100),
      Message: JSON.stringify(message),
    }),
  );
}

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const method = event.requestContext.http.method;
    if (method === "OPTIONS") return cors204();

    const user = await getUserContext(event);
    if (!user) {
      emitCadUnauthorizedAccess({ event, reason: "unauthenticated" });
      return unauthorized();
    }
    if (!isUserAccountActive(user)) {
      emitCadUnauthorizedAccess({
        event,
        agencyId: user.agencyId,
        actorUserId: user.userId,
        actorRole: user.role,
        reason: "account_inactive",
      });
      return unauthorized(ACCOUNT_INACTIVE_MESSAGE);
    }
    // G14 — product gate first (coarse: CAD product licensed?), then addon gate (fine: specific CAD feature).
    const productGate = await requireCad(event, user);
    if (productGate) return productGate;
    const addonGate = await requireCadAddon(event, user);
    if (addonGate) return addonGate;

    const rawPath = event.rawPath ?? "";
    const actorIp = extractIp(event);

    // #62 AVL overlays — dispatcher/supervisor only; agency-scoped; empty until CAD_AVL_UNITS_TABLE lands.
    if (rawPath === "/api/cad/avl/units" && method === "GET") {
      if (!canViewCadAvl(user.role)) {
        emitCadUnauthorizedAccess({
          event,
          agencyId: user.agencyId,
          actorUserId: user.userId,
          actorRole: user.role,
          reason: "avl_rbac_denied",
        });
        return forbidden();
      }
      const q = cadAvlListQuerySchema.safeParse(event.queryStringParameters ?? {});
      if (!q.success) return badRequestFromZod(q.error);
      const table = process.env.CAD_AVL_UNITS_TABLE?.trim() ?? "";
      if (!table) {
        return ok({
          units: [],
          feedStatus: "unavailable" as const,
          mapProvider: "amazon_location" as const,
          detail: "CAD_AVL_UNITS_TABLE not configured — AVL ingest not yet deployed",
        });
      }
      // Ingest path will populate this table; until then keep response shape stable.
      const units = filterAvlUnitsForAgency([], user.agencyId, {
        staleAfterSeconds: q.data.staleAfterSeconds,
      });
      return ok({
        units: units.slice(0, q.data.limit ?? 500),
        feedStatus: "ok" as const,
        mapProvider: "amazon_location" as const,
      });
    }

    if (!env.cadWritebackAuditTable) {
      return jsonStatus({ error: "CAD write-back audit storage is not configured." }, 503);
    }

    const writebackMatch = /^\/api\/cad\/writeback\/([^/]+)$/.exec(rawPath);
    if (writebackMatch && method === "POST") {
      if (!canSubmitCadWriteback(user)) {
        emitCadUnauthorizedAccess({
          event,
          agencyId: user.agencyId,
          actorUserId: user.userId,
          actorRole: user.role,
        });
        return forbidden();
      }
      if (!env.cadWritebackEnabled) {
        return badRequest("CAD write-back is not enabled for this environment");
      }
      if (!env.cadIntegrationsTable) {
        return jsonStatus({ error: "CAD integrations are not configured." }, 503);
      }

      const agency = await agenciesRepo.get(user.agencyId);
      const humanGate = assertHumanWritebackAllowed(agency?.config);
      if (!humanGate.ok) return badRequest(humanGate.error);

      const incidentId = decodeURIComponent(writebackMatch[1]);
      const parsed = cadWritebackBodySchema.safeParse(JSON.parse(event.body ?? "{}"));
      if (!parsed.success) return badRequestFromZod(parsed.error);

      const incident = await incidentsRepo.get(incidentId);
      if (!incident || incident.agencyId !== user.agencyId) {
        emitCadUnauthorizedAccess({
          event,
          agencyId: user.agencyId,
          actorUserId: user.userId,
          actorRole: user.role,
          reason: "incident_access_denied",
        });
        return forbidden("Incident not found or access denied");
      }
      if (incident.isDemoIncident === true || incident.dispatchBlocked === true) {
        console.warn("[CAD WRITEBACK] Hard-blocked: demo incident", incidentId);
        return ok({
          ok: true,
          blocked: true,
          reason: "DEMO_INCIDENT_GUARD",
          cadResponse: "demo-blocked",
        });
      }
      const cadIncidentId = incident.cadIncidentId?.trim();
      if (!cadIncidentId) {
        return badRequest("Incident must have a CAD incident ID for write-back");
      }

      const confidenceGate = await assertCadConfidenceGate(incidentId, user);
      if (confidenceGate.blocked) {
        emitAuditEvent({
          eventType: AUDIT_EVENT_TYPES.CAD_WRITEBACK_BLOCKED,
          agencyId: user.agencyId,
          actorUserId: user.userId,
          actorRole: user.role,
          ipAddress: actorIp,
          incidentId,
          cadIncidentId,
          resourceType: "incident",
          resourceId: incidentId,
          payload: {
            reason: "picture_status",
            pictureStatus: confidenceGate.pictureStatus,
            message: confidenceGate.message,
          },
        });
        return jsonStatus(
          {
            ok: false,
            status: "blocked",
            error: confidenceGate.message,
            pictureStatus: confidenceGate.pictureStatus,
          },
          409,
        );
      }

      const integrations = await integrationRepo.listByAgency(user.agencyId);
      const integration = pickActiveIntegration(integrations);
      if (!integration) {
        return badRequest("No active CAD integration configured");
      }

      const now = new Date().toISOString();
      // 7-year retention — required for CJIS-covered CAD audit records.
      const ttl = Math.floor(Date.now() / 1000) + 7 * 365 * 86400;
      const approvalId = ulid();
      const cfg = integrationConfigStrings(integration.config);

      if (env.cadWritebackRequiresApproval) {
        const row: CadWritebackAuditRecord = {
          id: approvalId,
          incidentId,
          agencyId: user.agencyId,
          userId: user.userId,
          userEmail: user.email,
          cadSystem: integration.vendor,
          integrationId: integration.id,
          action: "updated",
          payload: sanitizedPayloadJson(parsed.data),
          status: "pending_approval",
          createdAt: now,
          ttl,
          actorRole: user.role,
          ipAddress: actorIp,
          cadIncidentId: cadIncidentId ?? null,
        };
        await writebackAuditRepo.create(row);
        const preview = redactForAudit(parsed.data.narrative, 100);
        await publishOps("CAD Write-Back Approval Required", {
          approvalId,
          incidentId,
          agencyId: user.agencyId,
          submittedBy: user.email,
          narrativePreview: `${preview}${parsed.data.narrative.length > 100 ? "…" : ""}`,
        });
        return jsonStatus({ ok: true, status: "pending_approval", approvalId }, 202);
      }

      const automatedGate = assertAutomatedWritebackAllowed(agency?.config);
      if (!automatedGate.ok) return badRequest(automatedGate.error);

      let adapter;
      try {
        adapter = getCadWriteAdapter(integration.vendor);
      } catch (err) {
        if (err instanceof UnknownCadVendorError) {
          return badRequest(err.message);
        }
        throw err;
      }
      const result = await adapter.submit({
        incident,
        payload: parsed.data,
        config: cfg,
        cadIncidentId,
      });

      const auditRow: CadWritebackAuditRecord = {
        id: approvalId,
        incidentId,
        agencyId: user.agencyId,
        userId: user.userId,
        userEmail: user.email,
        cadSystem: integration.vendor,
        integrationId: integration.id,
        action: "updated",
        payload: sanitizedPayloadJson(parsed.data),
        cadResponse: result.cadResponse?.slice(0, 8000),
        status: result.success ? "success" : "failed",
        errorMessage: result.errorMessage,
        createdAt: now,
        ttl,
        actorRole: user.role,
        ipAddress: actorIp,
        cadIncidentId: cadIncidentId ?? null,
      };
      await writebackAuditRepo.create(auditRow);

      emitAuditEvent({
        eventType: result.success
          ? AUDIT_EVENT_TYPES.CAD_WRITEBACK_SUBMITTED
          : AUDIT_EVENT_TYPES.CAD_WRITEBACK_FAILED,
        agencyId: user.agencyId,
        actorUserId: user.userId,
        actorRole: user.role,
        ipAddress: actorIp,
        incidentId,
        cadIncidentId,
        resourceType: "incident",
        resourceId: incidentId,
        payload: {
          writebackId: approvalId,
          integrationId: integration.id,
          vendor: integration.vendor,
          success: result.success,
          errorMessage: result.errorMessage,
        },
      });

      if (!result.success) {
        return jsonStatus(
          { ok: false, status: "failed", error: result.errorMessage ?? "CAD write-back failed" },
          502,
        );
      }

      await incidentTimelineLogger.emit({
        incidentId,
        agencyId: user.agencyId,
        kind: "cad_synced",
        source: "cad",
        actorId: user.userId,
        actorRole: user.role,
        payload: {
          integrationId: integration.id,
          vendor: integration.vendor,
          writebackId: approvalId,
        },
        timestamp: now,
      });

      return ok({ ok: true, status: "submitted", cadResponse: result.cadResponse });
    }

    if (rawPath === "/api/admin/cad-writeback-approvals" && method === "GET") {
      if (!canReviewCadWriteback(user)) {
        emitCadUnauthorizedAccess({
          event,
          agencyId: user.agencyId,
          actorUserId: user.userId,
          actorRole: user.role,
        });
        return forbidden();
      }
      const qs = event.queryStringParameters ?? {};
      const status = qs.status?.trim();
      const sinceIso = parseSinceParam(qs.since);
      const items = await writebackAuditRepo.listByAgency(user.agencyId, status, sinceIso);
      return ok({ items });
    }

    const approveMatch = /^\/api\/admin\/cad-writeback-approvals\/([^/]+)\/approve$/.exec(rawPath);
    if (approveMatch && method === "POST") {
      if (!canReviewCadWriteback(user)) {
        emitCadUnauthorizedAccess({
          event,
          agencyId: user.agencyId,
          actorUserId: user.userId,
          actorRole: user.role,
        });
        return forbidden();
      }
      const id = decodeURIComponent(approveMatch[1]);
      const record = await writebackAuditRepo.getById(id);
      if (!record || record.agencyId !== user.agencyId) return notFound();
      if (record.status !== "pending_approval") {
        return badRequest("Record is not pending approval");
      }
      if (record.userId === user.userId) {
        emitCadUnauthorizedAccess({
          event,
          agencyId: user.agencyId,
          actorUserId: user.userId,
          actorRole: user.role,
          reason: "self_approval_forbidden",
        });
        return forbidden("You cannot approve your own CAD write-back submission");
      }

      const integration = await integrationRepo.getById(user.agencyId, record.integrationId);
      if (!integration) return badRequest("CAD integration no longer exists");

      const payloadParsed = cadWritebackBodySchema.safeParse(JSON.parse(record.payload));
      if (!payloadParsed.success) return badRequest("Stored payload is invalid; reject and resubmit");

      const incident = await incidentsRepo.get(record.incidentId);
      if (!incident || incident.agencyId !== user.agencyId) return notFound();
      if (incident.isDemoIncident === true || incident.dispatchBlocked === true) {
        console.warn("[CAD WRITEBACK APPROVE] Hard-blocked: demo incident", record.incidentId);
        return ok({
          ok: true,
          blocked: true,
          reason: "DEMO_INCIDENT_GUARD",
          cadResponse: "demo-blocked",
        });
      }
      const cadIncidentId = incident.cadIncidentId?.trim();
      if (!cadIncidentId) return badRequest("Incident no longer has a CAD incident ID");

      const confidenceGate = await assertCadConfidenceGate(record.incidentId, user);
      if (confidenceGate.blocked) {
        emitAuditEvent({
          eventType: AUDIT_EVENT_TYPES.CAD_WRITEBACK_BLOCKED,
          agencyId: user.agencyId,
          actorUserId: user.userId,
          actorRole: user.role,
          ipAddress: actorIp,
          incidentId: record.incidentId,
          cadIncidentId: record.cadIncidentId ?? cadIncidentId,
          resourceType: "incident",
          resourceId: record.incidentId,
          payload: {
            reason: "picture_status",
            phase: "approve",
            writebackId: id,
            pictureStatus: confidenceGate.pictureStatus,
            message: confidenceGate.message,
          },
        });
        return jsonStatus(
          {
            ok: false,
            status: "blocked",
            error: confidenceGate.message,
            pictureStatus: confidenceGate.pictureStatus,
          },
          409,
        );
      }

      let adapter;
      try {
        adapter = getCadWriteAdapter(integration.vendor);
      } catch (err) {
        if (err instanceof UnknownCadVendorError) {
          return badRequest(err.message);
        }
        throw err;
      }
      const cfg = integrationConfigStrings(integration.config);
      const result = await adapter.submit({
        incident,
        payload: payloadParsed.data,
        config: cfg,
        cadIncidentId,
      });

      const now = new Date().toISOString();
      if (!result.success) {
        try {
          await writebackAuditRepo.update(id, {
            status: "failed",
            errorMessage: result.errorMessage,
            cadResponse: result.cadResponse?.slice(0, 8000),
            actorRole: user.role,
            ipAddress: actorIp,
          });
        } catch (updateErr: unknown) {
          // A concurrent approval succeeded between our status check and this
          // failure update.  The record is in a good terminal state — log and
          // let the 502 response still reflect this invocation's adapter failure.
          if (updateErr instanceof Error && updateErr.message === "ALREADY_PROCESSED") {
            console.warn(
              JSON.stringify({
                type: "cad.writeback.concurrent_resolution",
                writebackId: id,
                note: "failure update skipped — record already processed by concurrent request",
              }),
            );
          } else {
            throw updateErr;
          }
        }
        emitAuditEvent({
          eventType: AUDIT_EVENT_TYPES.CAD_WRITEBACK_FAILED,
          agencyId: user.agencyId,
          actorUserId: user.userId,
          actorRole: user.role,
          ipAddress: actorIp,
          incidentId: record.incidentId,
          cadIncidentId: record.cadIncidentId ?? cadIncidentId,
          resourceType: "incident",
          resourceId: record.incidentId,
          payload: { writebackId: id, phase: "approve", errorMessage: result.errorMessage },
        });
        return jsonStatus({ ok: false, error: result.errorMessage ?? "CAD write-back failed" }, 502);
      }

      try {
        await writebackAuditRepo.update(id, {
          status: "approved",
          approvedBy: user.userId,
          approvedAt: now,
          cadResponse: result.cadResponse?.slice(0, 8000),
          actorRole: user.role,
          ipAddress: actorIp,
          // cadIncidentId already set at submit — do not overwrite
        });
      } catch (updateErr: unknown) {
        if (updateErr instanceof Error && updateErr.message === "ALREADY_PROCESSED") {
          return jsonStatus(
            { ok: false, error: "Record has already been processed — cannot approve" },
            409,
          );
        }
        throw updateErr;
      }

      emitAuditEvent({
        eventType: AUDIT_EVENT_TYPES.CAD_WRITEBACK_APPROVED,
        agencyId: user.agencyId,
        actorUserId: user.userId,
        actorRole: user.role,
        ipAddress: actorIp,
        incidentId: record.incidentId,
        cadIncidentId: record.cadIncidentId,
        resourceType: "incident",
        resourceId: record.incidentId,
        payload: { writebackId: id, integrationId: integration.id },
      });

      await publishOps("Your CAD write-back was approved", {
        type: "cad.writeback.approved",
        writebackId: id,
        incidentId: record.incidentId,
        agencyId: user.agencyId,
        submitterEmail: record.userEmail,
        approverEmail: user.email,
      });

      return ok({ ok: true, cadResponse: result.cadResponse });
    }

    const rejectMatch = /^\/api\/admin\/cad-writeback-approvals\/([^/]+)\/reject$/.exec(rawPath);
    if (rejectMatch && method === "POST") {
      if (!canReviewCadWriteback(user)) {
        emitCadUnauthorizedAccess({
          event,
          agencyId: user.agencyId,
          actorUserId: user.userId,
          actorRole: user.role,
        });
        return forbidden();
      }
      const id = decodeURIComponent(rejectMatch[1]);
      const parsed = cadWritebackApprovalBodySchema.safeParse(JSON.parse(event.body ?? "{}"));
      if (!parsed.success) return badRequestFromZod(parsed.error);

      const record = await writebackAuditRepo.getById(id);
      if (!record || record.agencyId !== user.agencyId) return notFound();
      if (record.status !== "pending_approval") {
        return badRequest("Record is not pending approval");
      }

      const now = new Date().toISOString();
      const notes = parsed.data.notes?.trim() ?? "";
      try {
        await writebackAuditRepo.update(id, {
          status: "rejected",
          rejectedBy: user.userId,
          rejectedAt: now,
          rejectionReason: notes || "rejected",
          actorRole: user.role,
          ipAddress: actorIp,
        });
      } catch (updateErr: unknown) {
        if (updateErr instanceof Error && updateErr.message === "ALREADY_PROCESSED") {
          return jsonStatus(
            { ok: false, error: "Record has already been processed — cannot reject" },
            409,
          );
        }
        throw updateErr;
      }

      emitAuditEvent({
        eventType: AUDIT_EVENT_TYPES.CAD_WRITEBACK_REJECTED,
        agencyId: user.agencyId,
        actorUserId: user.userId,
        actorRole: user.role,
        ipAddress: actorIp,
        incidentId: record.incidentId,
        cadIncidentId: record.cadIncidentId,
        resourceType: "incident",
        resourceId: record.incidentId,
        payload: { writebackId: id, notes },
      });

      await publishOps("Your CAD write-back was rejected", {
        type: "cad.writeback.rejected",
        writebackId: id,
        incidentId: record.incidentId,
        agencyId: user.agencyId,
        submitterEmail: record.userEmail,
        rejectedBy: user.email,
        notes,
      });

      return ok({ ok: true });
    }

    return notFound();
  } catch (e) {
    console.error(
      JSON.stringify({
        type: "cad.writeback.error",
        message: e instanceof Error ? e.message : "unknown",
      }),
    );
    return serverError();
  }
};
