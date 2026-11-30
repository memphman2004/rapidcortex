/**
 * Tesla Fleet API operation executor — the ONLY sanctioned path for Fleet API data calls.
 *
 * There is intentionally no `request(path, method, body)` here, no pass-through of Tesla command
 * names, and no way for a caller to influence the URL beyond a validated `vehicleId`. A caller picks
 * an operation id from the closed allowlist in `tesla-operation-policy.ts`; method, path and query
 * are fixed by that definition.
 *
 * Every call is checked, in order:
 *   1. operation id is on the allowlist (own-property lookup; prohibited names are classified for audit),
 *   2. params parse against the operation's strict schema,
 *   3. ADR-VC-004 gate (flags, kill switches, capability state, dual-control approval) for the operation,
 *   4. incident-bound, capability-specific participant consent when the operation requires it,
 *   5. the participant's stored connection is active and holds the operation's required scope,
 *   6. the operation has a verified Tesla endpoint (live camera does not),
 *   7. `TESLA_LIVE_HTTP_ENABLED` is on.
 * No network call happens unless all seven pass.
 */

import {
  TESLA_OPERATION_PARAM_SCHEMAS,
  VEHICLE_CONNECT_AUDIT_EVENT_TYPES,
  buildTeslaOperationRequest,
  classifyProhibitedTeslaCommand,
  getTeslaOperation,
  isIncidentConsentValid,
  resolveVehicleConnectGate,
  type CapabilityState,
  type GateDeniedReason,
  type ManufacturerApprovalRecord,
  type TeslaOperationDefinition,
  type TeslaOperationId,
  type VehicleConnectCapability,
  type VehicleConnectFeatureGate,
  type VehicleConnectGateContext,
} from "rapid-cortex-shared/vehicle-connect";
import type { FetchLike, TeslaOAuthService } from "./teslaOAuthService.js";
import type {
  TeslaConnectionStore,
  VehicleConnectPlatformAuditSink,
} from "./teslaStores.js";

export type TeslaOperationFailureCode =
  | "OPERATION_NOT_ALLOWED"
  | "COMMAND_PROHIBITED"
  | "INVALID_PARAMETERS"
  | "FEATURE_DISABLED"
  | "CAPABILITY_NOT_AVAILABLE"
  | "MANUFACTURER_APPROVAL_REQUIRED"
  | "CONSENT_REQUIRED"
  | "CONNECTION_UNAVAILABLE"
  | "SCOPE_NOT_GRANTED"
  | "INTERFACE_NOT_VERIFIED"
  | "EXTERNAL_HTTP_DISABLED"
  | "UPSTREAM_ERROR";

export type TeslaOperationResult =
  | { ok: true; operationId: TeslaOperationId; httpStatus: number; data: unknown }
  | { ok: false; code: TeslaOperationFailureCode; message: string; deniedBy?: GateDeniedReason };

export interface TeslaOperationContext {
  participantId: string;
  agencyId?: string | null;
  incidentId?: string | null;
  requestId?: string | null;
  region?: string;
  /** Incident-bound consent record (validated with `isIncidentConsentValid`). */
  incidentConsent?: unknown;
  now?: () => Date;
}

export interface TeslaFleetOperationExecutorDeps {
  oauthService: Pick<TeslaOAuthService, "getValidAccessToken">;
  connectionStore: Pick<TeslaConnectionStore, "getConnection">;
  auditSink: VehicleConnectPlatformAuditSink;
  getBaseGateContext: () => Omit<
    VehicleConnectGateContext,
    "manufacturer" | "agencyId" | "region" | "capabilityState" | "approvalRecords" | "now"
  >;
  getCapabilityStates?: () => Promise<Record<VehicleConnectCapability, CapabilityState>>;
  getApprovalRecords?: () => Promise<readonly ManufacturerApprovalRecord[]>;
  fetchImpl?: FetchLike;
}

const FEATURE_BY_OPERATION: Readonly<Record<TeslaOperationId, VehicleConnectFeatureGate>> = {
  // Non-emergency discovery after enrollment uses the account-linking gate (flags + Tesla enabled).
  list_vehicles: "tesla_oauth_linking",
  get_vehicle_location: "tesla_emergency_location",
  configure_fleet_telemetry: "tesla_telemetry",
  live_camera_access: "tesla_live_video",
};

function mapGateReason(deniedBy: GateDeniedReason): TeslaOperationFailureCode {
  switch (deniedBy) {
    case "FLAG_TESLA_EMERGENCY_UNAPPROVED":
    case "MANUFACTURER_APPROVAL_RECORD_MISSING":
      return "MANUFACTURER_APPROVAL_REQUIRED";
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

export class TeslaFleetOperationExecutor {
  constructor(private readonly deps: TeslaFleetOperationExecutorDeps) {}

  private async block(
    ctx: TeslaOperationContext,
    operationRaw: string,
    result: Extract<TeslaOperationResult, { ok: false }>,
    extra: Record<string, string | number | boolean | null> = {},
  ): Promise<Extract<TeslaOperationResult, { ok: false }>> {
    await this.deps.auditSink.emit(
      ctx.participantId || "PLATFORM",
      VEHICLE_CONNECT_AUDIT_EVENT_TYPES.VC_TESLA_OPERATION_BLOCKED,
      {
        operation: safeAuditToken(operationRaw),
        code: result.code,
        deniedBy: result.deniedBy ?? null,
        agencyId: ctx.agencyId ?? null,
        incidentId: ctx.incidentId ?? null,
        requestId: ctx.requestId ?? null,
        ...extra,
      },
    );
    return result;
  }

  async execute(
    operationId: string,
    rawParams: unknown,
    ctx: TeslaOperationContext,
  ): Promise<TeslaOperationResult> {
    // 1. Allowlist. Unknown ids — including prohibited Tesla command names — are denied outright.
    const def: TeslaOperationDefinition | null = getTeslaOperation(operationId);
    if (!def) {
      const category = classifyProhibitedTeslaCommand(String(operationId));
      return this.block(
        ctx,
        String(operationId),
        category
          ? {
              ok: false,
              code: "COMMAND_PROHIBITED",
              message: "This vehicle command is prohibited and is not supported by Vehicle Connect.",
            }
          : {
              ok: false,
              code: "OPERATION_NOT_ALLOWED",
              message: "Operation is not on the approved Vehicle Connect allowlist.",
            },
        { prohibitedCategory: category },
      );
    }
    const id = def.id;

    // 2. Parameters: strict per-operation schema (unknown keys rejected, vehicleId charset-limited).
    if (!TESLA_OPERATION_PARAM_SCHEMAS[id].safeParse(rawParams ?? {}).success) {
      return this.block(ctx, id, {
        ok: false,
        code: "INVALID_PARAMETERS",
        message: "Operation parameters are invalid.",
      });
    }

    // 3. ADR-VC-004 gate.
    const needsEmergencyContext = def.emergency;
    const [capabilities, approvalRecords] = needsEmergencyContext
      ? await Promise.all([
          this.deps.getCapabilityStates ? this.deps.getCapabilityStates() : Promise.resolve(null),
          this.deps.getApprovalRecords ? this.deps.getApprovalRecords() : Promise.resolve([]),
        ])
      : [null, []];
    const nowDate = ctx.now ? ctx.now() : new Date();
    const gate = resolveVehicleConnectGate(FEATURE_BY_OPERATION[id], {
      ...this.deps.getBaseGateContext(),
      manufacturer: "tesla",
      agencyId: ctx.agencyId ?? undefined,
      region: ctx.region ?? "NA",
      capabilityState: capabilities ? capabilities[def.capability] : undefined,
      approvalRecords,
      now: nowDate,
    });
    if (!gate.allowed) {
      return this.block(ctx, id, {
        ok: false,
        code: mapGateReason(gate.deniedBy),
        deniedBy: gate.deniedBy,
        message: `Operation '${id}' is disabled (${gate.deniedBy}).`,
      });
    }

    // 4. Incident-bound, capability-specific consent.
    if (def.requiresIncidentConsent) {
      const consentOk =
        !!ctx.incidentId &&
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
          message:
            "A valid, unexpired participant consent for this specific incident and capability is required.",
        });
      }
    }

    // 5. Connection + scope held by the stored token.
    const conn = await this.deps.connectionStore.getConnection(ctx.participantId);
    if (!conn || conn.status !== "active") {
      return this.block(ctx, id, {
        ok: false,
        code: "CONNECTION_UNAVAILABLE",
        message: "No active Tesla connection for this participant.",
      });
    }
    if (!conn.scopes.includes(def.requiredScope)) {
      return this.block(ctx, id, {
        ok: false,
        code: "SCOPE_NOT_GRANTED",
        message: `The participant connection does not hold the '${def.requiredScope}' scope.`,
      });
    }

    // 6. Verified Tesla interface (also enforces the Fleet API base-URL allowlist).
    let built: ReturnType<typeof buildTeslaOperationRequest>;
    try {
      built = buildTeslaOperationRequest(id, rawParams, conn.fleetApiBaseUrl);
    } catch {
      return this.block(ctx, id, {
        ok: false,
        code: "INVALID_PARAMETERS",
        message: "Operation parameters are invalid.",
      });
    }
    if (!built) {
      return this.block(ctx, id, {
        ok: false,
        code: "INTERFACE_NOT_VERIFIED",
        message:
          "No Tesla-confirmed supported interface exists for this operation yet; it cannot be executed.",
      });
    }

    // 7. External HTTP switch.
    if (!this.deps.getBaseGateContext().envFlags.teslaLiveHttpEnabled) {
      return this.block(ctx, id, {
        ok: false,
        code: "EXTERNAL_HTTP_DISABLED",
        message: "External Tesla Fleet API calls are disabled.",
      });
    }

    const { accessToken } = await this.deps.oauthService.getValidAccessToken(ctx.participantId);
    const fetchFn = (this.deps.fetchImpl ?? globalThis.fetch) as FetchLike;
    const res = await fetchFn(built.url, {
      method: built.method,
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    });
    const data: unknown = await res.json().catch(() => null);

    if (!res.ok) {
      return this.block(
        ctx,
        id,
        { ok: false, code: "UPSTREAM_ERROR", message: `Tesla returned HTTP ${res.status}.` },
        { upstreamStatus: res.status },
      );
    }

    await this.deps.auditSink.emit(
      ctx.participantId,
      VEHICLE_CONNECT_AUDIT_EVENT_TYPES.VC_TESLA_OPERATION_EXECUTED,
      {
        operation: id,
        httpStatus: res.status,
        agencyId: ctx.agencyId ?? null,
        incidentId: ctx.incidentId ?? null,
        requestId: ctx.requestId ?? null,
      },
    );
    return { ok: true, operationId: id, httpStatus: res.status, data };
  }
}
