/**
 * Tesla Fleet API operation executor — the ONLY sanctioned path for Fleet API data calls.
 *
 * There is intentionally no `request(path, method, body)` here, no pass-through of Tesla command
 * names, and no way for a caller to influence the URL beyond a validated `vehicleId`. A caller picks
 * an operation id from the closed allowlist in `tesla/operation-policy.ts`; method, path and query
 * are fixed by that definition, and the final URL is pinned to the approved Fleet API host.
 *
 * Every call is checked, in order:
 *   1. operation id is on the allowlist (own-property lookup; prohibited names are classified for audit),
 *   2. params parse against the operation's strict schema,
 *   3. `live_camera_access` only: the 12-layer camera authorization (it can never reach the network:
 *      the operation has no verified endpoint, so it ends at INTERFACE_NOT_VERIFIED),
 *   4. the unified Vehicle Connect gate (flags, kill switches, registry, dual-control approval,
 *      production approval) for the operation,
 *   5. incident-bound, capability-specific participant consent AND purpose consent when required,
 *   6. the participant's stored connection is active and holds the operation's required scope,
 *   7. the operation has a verified Tesla endpoint,
 *   8. `TESLA_LIVE_HTTP_ENABLED` is on,
 *   9. the rate limit allows the call.
 * No network call happens unless all pass. The request itself uses `redirect: "error"`, a hard timeout and a
 * bounded response size.
 */

import {
  TESLA_HTTP_LIMITS,
  TESLA_OPERATION_PARAM_SCHEMAS,
  VC_PLATFORM_AUDIT_EVENT_TYPES,
  buildTeslaOperationRequest,
  classifyProhibitedTeslaCommand,
  evaluateLiveCameraAuthorization,
  getTeslaOperation,
  hasConsent,
  isIncidentConsentValid,
  resolveVehicleConnectGate,
  type CameraAuthorizationInput,
  type TeslaOperationDefinition,
  type TeslaOperationId,
  type VehicleConnectCapabilityRegistry,
  type VehicleConnectFeature,
  type VehicleConnectGateContext,
  type VehicleConnectGateDeniedBy,
} from "rapid-cortex-shared/vehicle-connect";
import { TeslaOAuthError, type FetchLike, type TeslaOAuthService } from "./teslaOAuthService.js";
import type { TeslaRateLimiter } from "./teslaRateLimiter.js";
import type { TeslaAuditEmitter, TeslaConnectionStore } from "./teslaStores.js";

const EV = VC_PLATFORM_AUDIT_EVENT_TYPES;

export type TeslaOperationFailureCode =
  | "OPERATION_NOT_ALLOWED"
  | "COMMAND_PROHIBITED"
  | "INVALID_PARAMETERS"
  | "FEATURE_DISABLED"
  | "CAPABILITY_NOT_AVAILABLE"
  | "MANUFACTURER_APPROVAL_REQUIRED"
  | "CONSENT_REQUIRED"
  | "CAMERA_NOT_AUTHORIZED"
  | "CONNECTION_UNAVAILABLE"
  | "SCOPE_NOT_GRANTED"
  | "INTERFACE_NOT_VERIFIED"
  | "EXTERNAL_HTTP_DISABLED"
  | "RATE_LIMITED"
  | "UPSTREAM_RATE_LIMITED"
  | "UPSTREAM_ERROR";

export type TeslaOperationResult =
  | { ok: true; operationId: TeslaOperationId; httpStatus: number; data: unknown }
  | { ok: false; code: TeslaOperationFailureCode; message: string; deniedBy?: VehicleConnectGateDeniedBy };

export interface TeslaOperationContext {
  participantId: string;
  agencyId?: string | null;
  /** Result of the agency entitlement evaluation (undefined = not entitled). */
  agencyEntitled?: boolean;
  incidentId?: string | null;
  requestId?: string | null;
  region?: string;
  /** Incident-bound consent record (validated with `isIncidentConsentValid`). */
  incidentConsent?: unknown;
  /** Platform purpose-consent records (`manufacturer_data_access`, `live_video_sharing`). */
  purposeConsentRecords?: readonly unknown[];
  /** Camera-only context (layers 8, 9, 12). Absent => those layers deny. */
  camera?: Pick<CameraAuthorizationInput, "incident" | "dispatcher" | "vehicle">;
  now?: () => Date;
}

export interface TeslaFleetOperationExecutorDeps {
  oauthService: Pick<TeslaOAuthService, "getValidAccessToken">;
  connectionStore: Pick<TeslaConnectionStore, "getConnection">;
  audit: TeslaAuditEmitter;
  /** Flags, kill switches, stage and production approval. Overlaid per call with manufacturer/agency/region/approvals. */
  getBaseGateContext: () => VehicleConnectGateContext;
  getRegistry?: () => Promise<VehicleConnectCapabilityRegistry>;
  getApprovalRecords?: () => Promise<readonly unknown[]>;
  rateLimiter?: TeslaRateLimiter;
  fetchImpl?: FetchLike;
}

const FEATURE_BY_OPERATION: Readonly<Record<TeslaOperationId, VehicleConnectFeature>> = {
  // Non-emergency discovery after enrollment: account-linking family of flags + registry state.
  list_vehicles: "tesla_vehicle_discovery",
  get_vehicle_location: "tesla_location",
  configure_fleet_telemetry: "tesla_telemetry",
  live_camera_access: "tesla_live_video",
};

function mapGateReason(deniedBy: VehicleConnectGateDeniedBy, detail?: string): TeslaOperationFailureCode {
  switch (deniedBy) {
    case "MANUFACTURER_APPROVAL_MISSING":
      return "MANUFACTURER_APPROVAL_REQUIRED";
    case "FLAG_OFF":
      return detail === "TESLA_EMERGENCY_USE_APPROVED" ? "MANUFACTURER_APPROVAL_REQUIRED" : "FEATURE_DISABLED";
    case "CAPABILITY_NOT_AVAILABLE":
      return "CAPABILITY_NOT_AVAILABLE";
    default:
      return "FEATURE_DISABLED";
  }
}

/** Bounds and sanitizes caller-controlled text before it can reach an audit record. */
function safeAuditToken(raw: unknown): string {
  const s = typeof raw === "string" ? raw : "";
  return s.replace(/[^A-Za-z0-9_./-]/g, "?").slice(0, 64);
}

type Failure = Extract<TeslaOperationResult, { ok: false }>;

export class TeslaFleetOperationExecutor {
  constructor(private readonly deps: TeslaFleetOperationExecutorDeps) {}

  private async block(
    ctx: TeslaOperationContext,
    operationRaw: string,
    result: Failure,
    extra: Record<string, unknown> = {},
    eventType: (typeof EV)[keyof typeof EV] = EV.TESLA_OPERATION_BLOCKED,
  ): Promise<Failure> {
    await this.deps.audit.emit(
      ctx.participantId || "PLATFORM",
      eventType,
      {
        operation: safeAuditToken(operationRaw),
        failureCode: result.code,
        deniedBy: result.deniedBy ?? null,
        agencyId: ctx.agencyId ?? null,
        incidentId: ctx.incidentId ?? null,
        requestId: ctx.requestId ?? null,
        ...extra,
      },
      "denied",
    );
    return result;
  }

  private async buildGateContext(ctx: TeslaOperationContext, nowDate: Date): Promise<VehicleConnectGateContext> {
    const base = this.deps.getBaseGateContext();
    const [registry, approvalRecords] = await Promise.all([
      this.deps.getRegistry ? this.deps.getRegistry() : Promise.resolve(base.registry),
      this.deps.getApprovalRecords ? this.deps.getApprovalRecords() : Promise.resolve(base.approvalRecords ?? []),
    ]);
    return {
      ...base,
      manufacturer: "tesla",
      agencyId: ctx.agencyId ?? undefined,
      agencyEntitled: ctx.agencyEntitled,
      region: ctx.region ?? base.region ?? "US",
      registry,
      approvalRecords,
      now: nowDate,
    };
  }

  async execute(operationId: string, rawParams: unknown, ctx: TeslaOperationContext): Promise<TeslaOperationResult> {
    // 1. Allowlist. Unknown ids — including prohibited Tesla command names — are denied outright.
    const def: TeslaOperationDefinition | null = getTeslaOperation(operationId);
    if (!def) {
      const category = classifyProhibitedTeslaCommand(String(operationId));
      return this.block(
        ctx,
        String(operationId),
        category
          ? { ok: false, code: "COMMAND_PROHIBITED", message: "This vehicle command is prohibited and is not supported by Vehicle Connect." }
          : { ok: false, code: "OPERATION_NOT_ALLOWED", message: "Operation is not on the approved Vehicle Connect allowlist." },
        { prohibitedCategory: category },
      );
    }
    const id = def.id;

    // 2. Parameters: strict per-operation schema.
    if (!TESLA_OPERATION_PARAM_SCHEMAS[id].safeParse(rawParams ?? {}).success) {
      return this.block(ctx, id, { ok: false, code: "INVALID_PARAMETERS", message: "Operation parameters are invalid." });
    }

    const nowDate = ctx.now ? ctx.now() : new Date();
    const gateCtx = await this.buildGateContext(ctx, nowDate);

    // 3. Live camera: layered authorization. Even when every layer passes, no endpoint exists (step 7).
    if (id === "live_camera_access") {
      const conn = await this.deps.connectionStore.getConnection(ctx.participantId);
      const decision = evaluateLiveCameraAuthorization({
        gate: gateCtx,
        incident: ctx.camera?.incident ?? null,
        dispatcher: ctx.camera?.dispatcher ?? null,
        participant: {
          participantId: ctx.participantId,
          purposeConsentRecords: ctx.purposeConsentRecords ?? [],
          incidentConsent: ctx.incidentConsent,
        },
        connection: conn ? { status: conn.status, scopes: conn.scopes } : null,
        vehicle: ctx.camera?.vehicle ?? null,
        now: nowDate,
      });
      if (!decision.allowed) {
        return this.block(
          ctx,
          id,
          { ok: false, code: "CAMERA_NOT_AUTHORIZED", message: `Live camera access is not authorized (layer ${decision.layerNumber}: ${decision.layer}).` },
          { layer: decision.layer, layerNumber: decision.layerNumber },
          EV.CAMERA_AUTHORIZATION_DENIED,
        );
      }
    } else {
      // 4. Unified gate.
      const gate = resolveVehicleConnectGate(FEATURE_BY_OPERATION[id], gateCtx);
      if (!gate.allowed) {
        return this.block(ctx, id, {
          ok: false,
          code: mapGateReason(gate.deniedBy, gate.detail),
          deniedBy: gate.deniedBy,
          message: `Operation '${id}' is disabled (${gate.deniedBy}).`,
        });
      }

      // 5. Purpose consent AND incident-bound, capability-specific consent.
      if (def.requiresIncidentConsent) {
        const consentOk =
          !!ctx.incidentId &&
          hasConsent(ctx.purposeConsentRecords ?? [], ctx.participantId, "manufacturer_data_access") &&
          isIncidentConsentValid(ctx.incidentConsent, {
            participantId: ctx.participantId,
            incidentId: ctx.incidentId,
            capability: def.capability,
            now: nowDate,
          });
        if (!consentOk) {
          return this.block(ctx, id, {
            ok: false,
            code: "CONSENT_REQUIRED",
            message: "A valid, unexpired participant consent for this specific incident and capability is required.",
          });
        }
      }

      // 6. Connection + scope held by the stored token.
      const conn = await this.deps.connectionStore.getConnection(ctx.participantId);
      if (!conn || conn.status !== "active") {
        return this.block(ctx, id, { ok: false, code: "CONNECTION_UNAVAILABLE", message: "No active Tesla connection for this participant." });
      }
      if (!conn.scopes.includes(def.requiredScope)) {
        return this.block(ctx, id, {
          ok: false,
          code: "SCOPE_NOT_GRANTED",
          message: `The participant connection does not hold the '${def.requiredScope}' scope.`,
        });
      }
    }

    // 7. Verified Tesla interface (also enforces the Fleet API host pin).
    const connForUrl = await this.deps.connectionStore.getConnection(ctx.participantId);
    let built: ReturnType<typeof buildTeslaOperationRequest>;
    try {
      built = buildTeslaOperationRequest(id, rawParams, connForUrl?.fleetApiBaseUrl ?? "");
    } catch {
      // Unknown/unapproved base URL, bad params, or a destination the network policy rejects.
      if (!def.endpoint) {
        return this.block(ctx, id, {
          ok: false,
          code: "INTERFACE_NOT_VERIFIED",
          message: "No Tesla-confirmed supported interface exists for this operation yet; it cannot be executed.",
        });
      }
      return this.block(ctx, id, { ok: false, code: "INVALID_PARAMETERS", message: "Operation parameters are invalid." });
    }
    if (!built) {
      return this.block(ctx, id, {
        ok: false,
        code: "INTERFACE_NOT_VERIFIED",
        message: "No Tesla-confirmed supported interface exists for this operation yet; it cannot be executed.",
      });
    }

    // 8. External HTTP switch (and a final kill-switch check immediately before the network).
    if (!gateCtx.flags.TESLA_LIVE_HTTP_ENABLED) {
      return this.block(ctx, id, { ok: false, code: "EXTERNAL_HTTP_DISABLED", message: "External Tesla Fleet API calls are disabled." });
    }
    if (gateCtx.killSwitches?.global || gateCtx.killSwitches?.manufacturers?.tesla) {
      return this.block(ctx, id, { ok: false, code: "FEATURE_DISABLED", message: "Vehicle Connect is disabled by a kill switch." });
    }

    // 9. Rate limit (per participant + operation). Denied calls make zero network requests.
    if (this.deps.rateLimiter && !this.deps.rateLimiter.tryAcquire(`${ctx.participantId}:${id}`, nowDate.getTime())) {
      return this.block(ctx, id, { ok: false, code: "RATE_LIMITED", message: "Too many requests; retry later." }, {}, EV.TESLA_OPERATION_RATE_LIMITED);
    }

    let accessToken: string;
    try {
      ({ accessToken } = await this.deps.oauthService.getValidAccessToken(ctx.participantId));
    } catch (err) {
      const code = err instanceof TeslaOAuthError ? err.code : "UNKNOWN";
      return this.block(
        ctx,
        id,
        { ok: false, code: "CONNECTION_UNAVAILABLE", message: "The Tesla connection could not be used." },
        { oauthCode: safeAuditToken(code) },
      );
    }

    const fetchFn = (this.deps.fetchImpl ?? globalThis.fetch) as FetchLike;
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await fetchFn(built.url, {
        method: built.method,
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(TESLA_HTTP_LIMITS.timeoutMs),
      });
    } catch {
      // Timeout, unexpected redirect, DNS/TLS failure: never echo the underlying error.
      return this.block(ctx, id, { ok: false, code: "UPSTREAM_ERROR", message: "Tesla request failed." }, { reason: "transport_error" });
    }

    let data: unknown = null;
    try {
      const text = await res.text();
      if (text.length <= TESLA_HTTP_LIMITS.maxResponseBytes) data = JSON.parse(text);
    } catch {
      data = null;
    }

    if (res.status === 429) {
      return this.block(
        ctx,
        id,
        { ok: false, code: "UPSTREAM_RATE_LIMITED", message: "Tesla rate limit reached; retry later." },
        { upstreamStatus: 429 },
        EV.TESLA_OPERATION_RATE_LIMITED,
      );
    }
    if (!res.ok) {
      return this.block(ctx, id, { ok: false, code: "UPSTREAM_ERROR", message: `Tesla returned HTTP ${res.status}.` }, { upstreamStatus: res.status });
    }

    await this.deps.audit.emit(ctx.participantId, EV.TESLA_OPERATION_EXECUTED, {
      operation: id,
      httpStatus: res.status,
      agencyId: ctx.agencyId ?? null,
      incidentId: ctx.incidentId ?? null,
      requestId: ctx.requestId ?? null,
    });
    return { ok: true, operationId: id, httpStatus: res.status, data };
  }
}
