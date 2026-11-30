/**
 * Participant API: `/api/vehicle-connect/participant/*` (dedicated Lambda, dedicated JWT authorizer).
 * Never accepts agency tokens; never reads agency data. Order: authenticate → gate → Zod → business logic → audit.
 */
import type { APIGatewayProxyEventV2, APIGatewayProxyHandlerV2 } from "aws-lambda";
import {
  VC_PERMITTED_MEDIA_NOTICE,
  VC_PLATFORM_AUDIT_EVENT_TYPES,
  resolveVehicleConnectGate,
  validateUploadDeclaration,
  vehicleConnectConsentUpdateSchema,
  vehicleConnectMediaDeclarationRequestSchema,
  type VehicleConnectConsentRecord,
  type VehicleConnectFlags,
} from "rapid-cortex-shared/vehicle-connect/platform";
import type { PlatformAuditWriter } from "../audit/platformAuditWriter.js";
import type { Clock } from "../ports.js";
import { systemClock } from "../ports.js";
import { correlationIdFrom, created, fail, methodOf, ok, parseJsonBody, subPath } from "./http.js";
import { authenticateParticipant, type ParticipantAuthConfig } from "./participantAuth.js";

export const PARTICIPANT_API_PREFIX = "/api/vehicle-connect/participant";

export interface ParticipantConsentStore {
  append(record: VehicleConnectConsentRecord): Promise<void>;
  list(participantId: string): Promise<VehicleConnectConsentRecord[]>;
}

export interface ParticipantHandlerDeps {
  auth: ParticipantAuthConfig | undefined;
  flags: () => VehicleConnectFlags;
  stage: string | undefined;
  killSwitchGlobal?: () => boolean;
  consents: ParticipantConsentStore;
  audit: PlatformAuditWriter;
  clock?: Clock;
}

const NOT_AVAILABLE = "Vehicle Connect is not available.";

export function createParticipantHandler(deps: ParticipantHandlerDeps): APIGatewayProxyHandlerV2 {
  return async (event: APIGatewayProxyEventV2) => {
    const cid = correlationIdFrom(event);
    const clock = deps.clock ?? systemClock;

    // 1. Identity first.
    const auth = authenticateParticipant(event, deps.auth);
    if (!auth.ok) return fail(auth.status, auth.status === 401 ? "Unauthorized" : "Forbidden", cid);
    const participantId = auth.identity.participantId;

    // 2. Feature gate on the server, parent flag first. Fails closed.
    const gate = resolveVehicleConnectGate("registration", {
      flags: deps.flags(),
      deploymentStage: deps.stage,
      killSwitches: { global: deps.killSwitchGlobal?.() ?? false },
    });
    if (!gate.allowed) return fail(503, NOT_AVAILABLE, cid);

    const path = subPath(event, PARTICIPANT_API_PREFIX);
    if (path === null) return fail(404, "Not found", cid);
    const method = methodOf(event);

    try {
      if (method === "GET" && path === "media/notice") {
        return ok({ notice: VC_PERMITTED_MEDIA_NOTICE, allowedTypes: ["video/mp4", "video/quicktime"], audioPolicy: "video_only" }, cid);
      }

      if (method === "GET" && path === "me/consents") {
        const records = await deps.consents.list(participantId);
        return ok({ consents: records.map(({ purpose, granted, recordedAt, textVersion }) => ({ purpose, granted, recordedAt, textVersion })) }, cid);
      }

      if (method === "PUT" && path === "me/consents") {
        const body = parseJsonBody(event);
        if (!body.ok) return fail(400, "Invalid JSON", cid);
        const parsed = vehicleConnectConsentUpdateSchema.safeParse(body.value);
        if (!parsed.success) return fail(400, "Validation failed", cid, { fieldErrors: parsed.error.flatten().fieldErrors });
        const record: VehicleConnectConsentRecord = { participantId, ...parsed.data, recordedAt: clock.now().toISOString(), source: "portal" };
        await deps.consents.append(record);
        await deps.audit.record({
          eventType: parsed.data.granted ? VC_PLATFORM_AUDIT_EVENT_TYPES.CONSENT_CHANGED : VC_PLATFORM_AUDIT_EVENT_TYPES.CONSENT_REVOKED,
          actor: { type: "participant", id: participantId },
          outcome: "success",
          correlationId: cid,
          details: { purpose: parsed.data.purpose, granted: parsed.data.granted, textVersion: parsed.data.textVersion },
        });
        return created({ purpose: record.purpose, granted: record.granted, recordedAt: record.recordedAt }, cid);
      }

      if (method === "POST" && path === "media/declarations") {
        const body = parseJsonBody(event);
        if (!body.ok) return fail(400, "Invalid JSON", cid);
        const parsed = vehicleConnectMediaDeclarationRequestSchema.safeParse(body.value);
        if (!parsed.success) {
          return fail(400, "Validation failed", cid, { notice: VC_PERMITTED_MEDIA_NOTICE, fieldErrors: parsed.error.flatten().fieldErrors });
        }
        // Declarations are participant-scoped. Per-agency entitlement is enforced when the upload is bound to an
        // agency assistance request (media-ingestion service); here the parent and upload flags must be on.
        const f = deps.flags();
        if (!(f.VEHICLE_CONNECT_RECORDED_VIDEO_ENABLED && f.VEHICLE_CONNECT_MANUAL_UPLOAD_ENABLED)) return fail(503, NOT_AVAILABLE, cid);
        const results = parsed.data.files.map((f) => validateUploadDeclaration(f));
        const rejected = results.flatMap((r, i) => (r.ok ? [] : [{ index: i, errors: r.errors }]));
        if (rejected.length > 0) return fail(400, "One or more files cannot be accepted.", cid, { notice: VC_PERMITTED_MEDIA_NOTICE, rejected });
        // Phase 1: declarations are validated only. Presigned multipart uploads are issued by the media-ingestion service (not yet wired).
        return ok({ accepted: results.length, notice: VC_PERMITTED_MEDIA_NOTICE, uploadIssuance: "not_enabled" }, cid);
      }

      return fail(404, "Not found", cid);
    } catch {
      return fail(500, "Internal error", cid);
    }
  };
}
