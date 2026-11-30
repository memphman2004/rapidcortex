/**
 * Agency API: `/api/vision/vehicle-connect/*` (dedicated Lambda; more specific than the existing
 * `ANY /api/vision/{proxy+}` so API Gateway routes here; VisionHttpFunction is unchanged).
 *
 * Order: authenticate → participant-token rejection → role → gate (flags, stage, entitlement) → Zod → logic → audit.
 * agencyId is taken ONLY from the verified session. Agencies receive pseudonymous candidates, never participant identity.
 */
import type { APIGatewayProxyEventV2, APIGatewayProxyHandlerV2 } from "aws-lambda";
import {
  VC_PLATFORM_AUDIT_EVENT_TYPES,
  VC_FEATURES,
  evaluateAgencyEntitlement,
  matchSimulatedVehicles,
  renderAssistanceRequestText,
  resolveVehicleConnectGate,
  toAgencyCandidateView,
  vehicleConnectSimulatedAssistanceRequestSchema,
  vehicleConnectSimulatedMatchRequestSchema,
  type VehicleConnectAgencyEntitlement,
  type VehicleConnectCapabilityRegistry,
  type VehicleConnectFlags,
  type VehicleConnectSimulatedVehicle,
} from "rapid-cortex-shared/vehicle-connect/platform";
import type { PlatformAuditWriter } from "../audit/platformAuditWriter.js";
import type { Clock } from "../ports.js";
import { systemClock } from "../ports.js";
import { sendNotification, type NotifierDeps } from "../notifications/notifier.js";
import { correlationIdFrom, fail, methodOf, ok, parseJsonBody, subPath } from "./http.js";
import { isParticipantToken } from "./participantAuth.js";

export const AGENCY_API_PREFIX = "/api/vision/vehicle-connect";

export interface AgencyCaller {
  userId: string;
  agencyId: string;
  role: string;
}

export interface AgencyHandlerDeps {
  /** Verified identity from the agency authorizer (`getUserContext`). Returns null when unauthenticated. */
  authenticate: (event: APIGatewayProxyEventV2) => Promise<AgencyCaller | null>;
  /** Existing `AuthorizationService`-backed check (canRequestVisionAccess / canViewVision). */
  canUseVision: (caller: AgencyCaller, mode: "request" | "view") => boolean;
  participantIssuer: string | undefined;
  flags: () => VehicleConnectFlags;
  stage: string | undefined;
  registry: VehicleConnectCapabilityRegistry;
  killSwitches?: () => { global?: boolean; agencies?: Record<string, boolean> };
  /** Existing tenant add-on state for the agency (`requireAddon` data). */
  addonState: (agencyId: string) => Promise<{ vehicleConnect: boolean | undefined; iqVision: boolean | undefined }>;
  entitlement: (agencyId: string) => Promise<VehicleConnectAgencyEntitlement | undefined>;
  usage: (agencyId: string) => Promise<{ assistanceRequestsThisMonth: number }>;
  simulation: {
    vehicles: () => Promise<VehicleConnectSimulatedVehicle[]>;
    pseudonymKey: string;
  };
  notifier: Omit<NotifierDeps, "audit" | "clock">;
  audit: PlatformAuditWriter;
  clock?: Clock;
}

export function createAgencyHandler(deps: AgencyHandlerDeps): APIGatewayProxyHandlerV2 {
  return async (event: APIGatewayProxyEventV2) => {
    const cid = correlationIdFrom(event);
    const clock = deps.clock ?? systemClock;

    // Participant tokens never authenticate against agency endpoints.
    if (isParticipantToken(event, deps.participantIssuer)) return fail(403, "Forbidden", cid);

    const caller = await deps.authenticate(event).catch(() => null);
    if (!caller) return fail(401, "Unauthorized", cid);

    const path = subPath(event, AGENCY_API_PREFIX);
    if (path === null) return fail(404, "Not found", cid);
    const method = methodOf(event);

    const needsRequestRole = method === "POST";
    if (!deps.canUseVision(caller, needsRequestRole ? "request" : "view")) return fail(403, "Forbidden", cid);

    try {
      const addon = await deps.addonState(caller.agencyId);
      const entitlementRecord = await deps.entitlement(caller.agencyId);
      const usage = await deps.usage(caller.agencyId);
      const baseEntitlement = (need: Parameters<typeof evaluateAgencyEntitlement>[0]["need"]) =>
        evaluateAgencyEntitlement({ addonEnabled: addon.vehicleConnect, parentAddonEnabled: addon.iqVision, entitlement: entitlementRecord, need, now: clock.now() });
      const access = baseEntitlement({ kind: "access" });
      const ks = deps.killSwitches?.() ?? {};
      const gateCtx = {
        flags: deps.flags(),
        deploymentStage: deps.stage,
        agencyId: caller.agencyId,
        agencyEntitled: access.allowed,
        killSwitches: ks,
        registry: deps.registry,
      };

      if (method === "GET" && path === "status") {
        const features: Record<string, boolean> = {};
        for (const f of VC_FEATURES) features[f] = resolveVehicleConnectGate(f, gateCtx).allowed;
        return ok(
          {
            features,
            entitlement: access.allowed ? { allowed: true } : { allowed: false, reason: access.reason },
            notice: "Vehicle Connect is a supplemental, voluntary assistance capability. It is not a substitute for CAD, telephony or dispatcher judgment.",
          },
          cid,
        );
      }

      const simulationOk = resolveVehicleConnectGate("simulation", gateCtx);
      if (method === "POST" && (path === "simulation/matches" || path === "simulation/assistance-requests")) {
        if (!simulationOk.allowed || !access.allowed) return fail(503, "Vehicle Connect is not available.", cid);
        const body = parseJsonBody(event);
        if (!body.ok) return fail(400, "Invalid JSON", cid);

        if (path === "simulation/matches") {
          const parsed = vehicleConnectSimulatedMatchRequestSchema.safeParse(body.value);
          if (!parsed.success) return fail(400, "Validation failed", cid, { fieldErrors: parsed.error.flatten().fieldErrors });
          const vehicles = await deps.simulation.vehicles();
          const matches = matchSimulatedVehicles(vehicles, { incidentLat: parsed.data.incidentLat, incidentLon: parsed.data.incidentLon, radiusMeters: parsed.data.radiusMeters, maxPositionAgeSeconds: 300, now: clock.now() }, deps.simulation.pseudonymKey);
          await deps.audit.record({
            eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.SHARING_AUTHORIZED,
            actor: { type: "agency_user", id: caller.userId },
            outcome: "success",
            correlationId: cid,
            agencyId: caller.agencyId,
            details: { incidentId: parsed.data.incidentId, radiusMeters: parsed.data.radiusMeters, candidateCount: matches.length, simulated: true },
          });
          return ok({ simulated: true, candidates: matches.map(toAgencyCandidateView) }, cid);
        }

        const parsed = vehicleConnectSimulatedAssistanceRequestSchema.safeParse(body.value);
        if (!parsed.success) return fail(400, "Validation failed", cid, { fieldErrors: parsed.error.flatten().fieldErrors });
        const limit = baseEntitlement({ kind: "assistanceRequest", usedThisMonth: usage.assistanceRequestsThisMonth });
        if (!limit.allowed) return fail(429, "Assistance request limit reached.", cid);
        const vehicles = await deps.simulation.vehicles();
        const matches = matchSimulatedVehicles(vehicles, { incidentLat: parsed.data.incidentLat, incidentLon: parsed.data.incidentLon, radiusMeters: parsed.data.radiusMeters, maxPositionAgeSeconds: 300, now: clock.now() }, deps.simulation.pseudonymKey).slice(0, parsed.data.maxRecipients);
        const results: Array<{ candidateRef: string; sent: boolean; reason?: string }> = [];
        for (const m of matches) {
          const result = await sendNotification(
            { ...deps.notifier, audit: deps.audit, clock },
            {
              purpose: "assistance_request",
              channel: "sms",
              recipientId: m.internal.participantId,
              phoneE164: m.internal.phoneE164,
              referenceId: `${parsed.data.incidentId}:${m.internal.vehicleId}`,
              body: renderAssistanceRequestText({ agencyName: "Your local agency", link: "https://connect-staging.nexcortiq.us/r/simulated", ttlMinutes: 30 }),
              expiresAt: new Date(clock.now().getTime() + 30 * 60_000).toISOString(),
              agencyId: caller.agencyId,
              correlationId: cid,
            },
          );
          results.push({ candidateRef: m.candidateRef, sent: result.sent, reason: result.sent ? undefined : result.reason });
        }
        return ok({ simulated: true, results }, cid);
      }

      return fail(404, "Not found", cid);
    } catch {
      return fail(500, "Internal error", cid);
    }
  };
}
