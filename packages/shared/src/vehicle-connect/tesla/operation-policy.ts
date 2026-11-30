/**
 * Tesla Fleet API scope & operation policy (closed allowlist, fail-closed).
 *
 * Design rules:
 *   1. There is NO generic "execute vehicle command" capability anywhere in the platform.
 *      Every outbound Fleet API call is one of the operations in `TESLA_APPROVED_OPERATIONS`,
 *      each with a FIXED HTTP method and FIXED path template. Callers choose an operation id and
 *      validated parameters — never a path, method, command name, or query string.
 *   2. `vehicle_cmds` is declared on the Tesla Developer Portal application ONLY for the proposed
 *      Live Camera feature. It is NEVER requested during participant OAuth enrollment, and it is
 *      not requested at all until Tesla confirms a supported camera-sharing interface and approves
 *      the intended use (see `resolveTeslaAuthorizationScopes`).
 *   3. The live camera operation has NO endpoint mapped (`endpoint: null`) because no supported
 *      Tesla camera-sharing interface has been confirmed. It cannot execute even if every gate opens.
 *   4. `TESLA_PROHIBITED_COMMAND_CATEGORIES` is defense in depth + test fixtures. The allowlist is the
 *      control; anything not on it is denied whether or not it appears on the prohibited list.
 */

import { z } from "zod";
import {
  TESLA_DEFAULT_PARTICIPANT_SCOPES,
  TESLA_FLEET_API_NA_BASE_URL,
} from "./constants.js";
import type { VehicleConnectCapability } from "../platform/registry.js";
import { assertAllowedTeslaUrl } from "./network-policy.js";

// ── Scopes ────────────────────────────────────────────────────────────────────

/** Scopes declared on the Tesla Developer Portal application (what Tesla reviews). */
export const TESLA_REGISTERED_APP_SCOPES = [
  "openid",
  "offline_access",
  "vehicle_device_data",
  "vehicle_location",
  "vehicle_cmds",
] as const;

/** The ONLY scopes participant enrollment may request. Excludes `vehicle_cmds`. */
export const TESLA_ENROLLMENT_SCOPE_ALLOWLIST: readonly string[] =
  TESLA_DEFAULT_PARTICIPANT_SCOPES;

/** Scope required for the (currently unmapped) live camera operation. */
export const TESLA_CAMERA_SCOPE = "vehicle_cmds" as const;

/**
 * Scopes that must never appear on a participant enrollment token. `vehicle_cmds` is listed
 * explicitly; the others are Tesla scopes Vehicle Connect has no use for.
 */
export const TESLA_FORBIDDEN_ENROLLMENT_SCOPES: readonly string[] = [
  "vehicle_cmds",
  "vehicle_charging_cmds",
  "energy_cmds",
  "energy_device_data",
  "user_data",
];

export type TeslaAuthorizationPurpose = "enrollment" | "camera_scope_elevation";

export class TeslaScopePolicyError extends Error {
  constructor(
    readonly code: "SCOPE_NOT_ALLOWED" | "SCOPE_ELEVATION_NOT_PERMITTED" | "EMPTY_SCOPE_SET",
    message: string,
    readonly offendingScopes: readonly string[] = [],
  ) {
    super(message);
    this.name = "TeslaScopePolicyError";
  }
}

/**
 * Resolves the exact scope list to put in an authorization request.
 *
 * - `enrollment`: `configuredScopes` must be a subset of `TESLA_ENROLLMENT_SCOPE_ALLOWLIST`.
 *   `vehicle_cmds` is rejected unconditionally, regardless of flags or approvals.
 * - `camera_scope_elevation`: a separate, later authorization that adds ONLY `vehicle_cmds` on top of
 *   the enrollment set. Permitted only when `cameraScopeGateOpen` is true (the caller must derive
 *   this from `resolveVehicleConnectGate("tesla_vehicle_cmds_scope", ...)`).
 */
export function resolveTeslaAuthorizationScopes(params: {
  purpose: TeslaAuthorizationPurpose;
  configuredScopes: readonly string[];
  cameraScopeGateOpen?: boolean;
  /** Defaults to the (false) code constant. Tests may pass true to exercise the closed-by-default path. */
  stepUpWorkflowApproved?: boolean;
}): string[] {
  const configured = Array.from(new Set(params.configuredScopes.map((s) => s.trim()).filter(Boolean)));
  if (configured.length === 0) {
    throw new TeslaScopePolicyError("EMPTY_SCOPE_SET", "No Tesla scopes configured");
  }

  const disallowed = configured.filter((s) => !TESLA_ENROLLMENT_SCOPE_ALLOWLIST.includes(s));
  if (disallowed.length > 0) {
    throw new TeslaScopePolicyError(
      "SCOPE_NOT_ALLOWED",
      `Scopes not permitted for participant enrollment: ${disallowed.join(", ")}`,
      disallowed,
    );
  }

  if (params.purpose === "enrollment") {
    return configured;
  }

  if (!(params.stepUpWorkflowApproved ?? TESLA_CAMERA_STEP_UP_WORKFLOW_APPROVED) || !params.cameraScopeGateOpen) {
    throw new TeslaScopePolicyError(
      "SCOPE_ELEVATION_NOT_PERMITTED",
      "vehicle_cmds may not be requested until Tesla confirms a supported camera-sharing interface and approves the intended use",
      [TESLA_CAMERA_SCOPE],
    );
  }
  return [...configured, TESLA_CAMERA_SCOPE];
}

/** Splits a space-delimited OAuth `scope` string into a de-duplicated list. */
export function parseOAuthScopeString(scope: string | undefined | null): string[] {
  if (!scope) return [];
  return Array.from(new Set(scope.split(/\s+/).map((s) => s.trim()).filter(Boolean)));
}

/**
 * OIDC identity scopes Tesla may attach to a token alongside the requested ones (observed by integrators:
 * `profile`, `email`, `ou_code`). They grant no Fleet API permission, so they are tolerated, never
 * persisted and never used. ANY other scope outside the enrollment allowlist is unauthorized.
 */
export const TESLA_BENIGN_IDENTITY_SCOPES: readonly string[] = ["profile", "email", "ou_code"];

/** Scopes a participant enrollment connection must actually hold to be usable. */
export const TESLA_REQUIRED_ENROLLMENT_SCOPES: readonly string[] = ["offline_access", "vehicle_device_data", "vehicle_location"];

/** Returns granted scopes that are forbidden on enrollment tokens (empty = clean). */
export function findForbiddenGrantedScopes(granted: readonly string[]): string[] {
  return granted.filter((s) => TESLA_FORBIDDEN_ENROLLMENT_SCOPES.includes(s));
}

/** Keeps only scopes Vehicle Connect is permitted to persist for an enrollment connection. */
export function filterToEnrollmentScopes(granted: readonly string[]): string[] {
  return granted.filter((s) => TESLA_ENROLLMENT_SCOPE_ALLOWLIST.includes(s));
}

export type GrantedScopeVerdict =
  | { ok: true; scopes: string[] }
  | { ok: false; reason: "forbidden_scope" | "unexpected_scope" | "missing_required_scope"; offending: string[] };

/**
 * Judges the scopes Tesla actually granted. Fail-closed:
 *  - any forbidden scope (e.g. `vehicle_cmds`)            -> `forbidden_scope`
 *  - any scope outside allowlist + benign identity scopes -> `unexpected_scope`
 *  - any required scope absent                            -> `missing_required_scope`
 * On success only allowlisted scopes are returned.
 */
export function evaluateGrantedScopes(granted: readonly string[]): GrantedScopeVerdict {
  const forbidden = findForbiddenGrantedScopes(granted);
  if (forbidden.length > 0) return { ok: false, reason: "forbidden_scope", offending: forbidden };
  const unexpected = granted.filter(
    (s) => !TESLA_ENROLLMENT_SCOPE_ALLOWLIST.includes(s) && !TESLA_BENIGN_IDENTITY_SCOPES.includes(s),
  );
  if (unexpected.length > 0) return { ok: false, reason: "unexpected_scope", offending: unexpected };
  const missing = TESLA_REQUIRED_ENROLLMENT_SCOPES.filter((s) => !granted.includes(s));
  if (missing.length > 0) return { ok: false, reason: "missing_required_scope", offending: [...missing] };
  return { ok: true, scopes: filterToEnrollmentScopes(granted) };
}

/**
 * Tesla's documented way to learn the granted scopes is the access token's `scp` claim (JWT); the
 * token response body does not document a `scope` field. This decodes the (already TLS-delivered)
 * token WITHOUT trusting it for authorization: it is only used to DENY. Returns `null` when the
 * scopes cannot be determined (not a JWT, no `scp`/`scope` claim) so callers fail closed.
 */
export function readScopesFromAccessToken(accessToken: string): string[] | null {
  const parts = accessToken.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")) as {
      scp?: unknown;
      scope?: unknown;
    };
    if (Array.isArray(payload.scp) && payload.scp.every((x) => typeof x === "string")) {
      return Array.from(new Set((payload.scp as string[]).map((x) => x.trim()).filter(Boolean)));
    }
    if (typeof payload.scp === "string") return parseOAuthScopeString(payload.scp);
    if (typeof payload.scope === "string") return parseOAuthScopeString(payload.scope);
    return null;
  } catch {
    return null;
  }
}

/**
 * Determines the granted scopes. The access-token `scp` claim is authoritative (Tesla FAQ). A
 * response-body `scope` string is used only when the claim is unavailable. If both are present and
 * disagree, the UNION is judged (the strictest outcome wins). `null` = undeterminable -> fail closed.
 */
export function determineGrantedScopes(params: { accessToken: string; responseScope?: string | null }): string[] | null {
  const fromJwt = readScopesFromAccessToken(params.accessToken);
  const fromBody = params.responseScope ? parseOAuthScopeString(params.responseScope) : null;
  if (fromJwt && fromBody) return Array.from(new Set([...fromJwt, ...fromBody]));
  return fromJwt ?? fromBody;
}

/**
 * The camera step-up authorization workflow (a second OAuth round that adds `vehicle_cmds`) is NOT
 * approved. No service entrypoint starts it. Flipping this requires a reviewed code change plus explicit
 * founder approval; it can never be set from the environment or a request.
 */
export const TESLA_CAMERA_STEP_UP_WORKFLOW_APPROVED = false as const;

// ── Approved operations (closed allowlist) ────────────────────────────────────

export const TESLA_OPERATION_IDS = [
  "list_vehicles",
  "get_vehicle_location",
  "configure_fleet_telemetry",
  "live_camera_access",
] as const;
export type TeslaOperationId = (typeof TESLA_OPERATION_IDS)[number];

export interface TeslaOperationDefinition {
  id: TeslaOperationId;
  /** FIXED method. Never taken from a caller. */
  method: "GET" | "POST";
  /**
   * FIXED path template with `{vehicleId}` as the only substitution token, or `null` when no
   * Tesla interface has been verified (operation can never execute).
   */
  endpoint: { pathTemplate: string; fixedQuery?: Readonly<Record<string, string>> } | null;
  requiredScope: string;
  capability: VehicleConnectCapability;
  /** Emergency operations additionally require the ADR-VC-004 gate + incident consent. */
  emergency: boolean;
  /** `true` operations need an incident-bound, capability-specific participant consent record. */
  requiresIncidentConsent: boolean;
  /** Why this operation can or cannot run today. Shown in audit/ops tooling. */
  status: "enrollment_only" | "approval_gated" | "interface_unverified";
}

export const TESLA_APPROVED_OPERATIONS: Readonly<Record<TeslaOperationId, TeslaOperationDefinition>> =
  Object.freeze({
    list_vehicles: {
      id: "list_vehicles",
      method: "GET",
      endpoint: { pathTemplate: "/api/1/vehicles" },
      requiredScope: "vehicle_device_data",
      capability: "vehicleDiscovery",
      emergency: false,
      requiresIncidentConsent: false,
      status: "enrollment_only",
    },
    get_vehicle_location: {
      id: "get_vehicle_location",
      method: "GET",
      endpoint: {
        pathTemplate: "/api/1/vehicles/{vehicleId}/vehicle_data",
        // Fixed projection: only location data is ever requested. Caller cannot widen it.
        fixedQuery: { endpoints: "location_data" },
      },
      requiredScope: "vehicle_location",
      capability: "gpsLocation",
      emergency: true,
      requiresIncidentConsent: true,
      status: "approval_gated",
    },
    configure_fleet_telemetry: {
      id: "configure_fleet_telemetry",
      method: "POST",
      // Not mapped: Fleet Telemetry config requires Phase 2 server + Virtual Key + Tesla confirmation.
      endpoint: null,
      requiredScope: "vehicle_device_data",
      capability: "fleetTelemetry",
      emergency: true,
      requiresIncidentConsent: true,
      status: "interface_unverified",
    },
    live_camera_access: {
      id: "live_camera_access",
      method: "POST",
      // Not mapped: Tesla has not confirmed a supported third-party camera-sharing interface.
      endpoint: null,
      requiredScope: TESLA_CAMERA_SCOPE,
      capability: "liveExteriorVideo",
      emergency: true,
      requiresIncidentConsent: true,
      status: "interface_unverified",
    },
  });

/** Own-property lookup so `"__proto__"`, `"constructor"`, etc. can never resolve to an operation. */
export function getTeslaOperation(operationId: string): TeslaOperationDefinition | null {
  if (!Object.prototype.hasOwnProperty.call(TESLA_APPROVED_OPERATIONS, operationId)) return null;
  return TESLA_APPROVED_OPERATIONS[operationId as TeslaOperationId];
}

/** Tesla vehicle id / VIN as used in a path segment. Rejects separators, dots, and encodings. */
export const teslaVehicleIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9]{1,32}$/, "vehicleId must be 1-32 alphanumeric characters");

/** Strict per-operation parameter schemas. Unknown keys are rejected. */
export const TESLA_OPERATION_PARAM_SCHEMAS = {
  list_vehicles: z.object({}).strict(),
  get_vehicle_location: z.object({ vehicleId: teslaVehicleIdSchema }).strict(),
  configure_fleet_telemetry: z.object({ vehicleId: teslaVehicleIdSchema }).strict(),
  live_camera_access: z.object({ vehicleId: teslaVehicleIdSchema }).strict(),
} as const satisfies Record<TeslaOperationId, z.ZodTypeAny>;

/** Regional Fleet API bases the platform may call. NA only today. */
export const TESLA_ALLOWED_FLEET_API_BASES: readonly string[] = [TESLA_FLEET_API_NA_BASE_URL];

export type BuiltTeslaRequest = { method: "GET" | "POST"; url: string };

/**
 * Builds the outbound URL for an operation from FIXED templates. Returns `null` when the operation
 * has no verified endpoint. Throws on any parameter or base-URL violation.
 */
export function buildTeslaOperationRequest(
  operationId: TeslaOperationId,
  rawParams: unknown,
  fleetApiBaseUrl: string,
): BuiltTeslaRequest | null {
  const def = getTeslaOperation(operationId);
  if (!def) throw new Error(`Operation not on allowlist: ${String(operationId)}`);
  if (!TESLA_ALLOWED_FLEET_API_BASES.includes(fleetApiBaseUrl)) {
    throw new Error("Fleet API base URL is not on the allowlist");
  }
  const params = TESLA_OPERATION_PARAM_SCHEMAS[operationId].parse(rawParams ?? {}) as {
    vehicleId?: string;
  };
  if (!def.endpoint) return null;

  const path = def.endpoint.pathTemplate.replace("{vehicleId}", () => {
    if (!params.vehicleId) throw new Error("vehicleId is required");
    return encodeURIComponent(params.vehicleId);
  });
  const url = new URL(path, fleetApiBaseUrl);
  for (const [k, v] of Object.entries(def.endpoint.fixedQuery ?? {})) {
    url.searchParams.set(k, v);
  }
  // Final destination pin: exact host allowlist, https only, no credentials/port/odd path.
  const pinned = assertAllowedTeslaUrl(url.toString(), "fleet_api");
  return { method: def.method, url: pinned.toString() };
}

// ── Prohibited command catalogue (defense in depth + tests) ───────────────────

export type TeslaProhibitedCategory =
  | "unlock_lock"
  | "remote_start"
  | "driver_management"
  | "vehicle_movement"
  | "climate"
  | "charging"
  | "closures_and_accessories"
  | "media_and_alerts"
  | "software_and_power"
  | "wake";

/**
 * Tesla command names Vehicle Connect must never invoke. Not exhaustive by design: the allowlist
 * is the control, and every name NOT on the allowlist is denied.
 */
export const TESLA_PROHIBITED_COMMAND_CATEGORIES: Readonly<
  Record<TeslaProhibitedCategory, readonly string[]>
> = Object.freeze({
  unlock_lock: ["door_unlock", "door_lock"],
  remote_start: ["remote_start_drive"],
  driver_management: ["add_driver", "remove_driver", "add_key_request", "remove_key"],
  vehicle_movement: [
    "autopark_request",
    "trigger_homelink",
    "remote_steering_wheel_heater_request",
    "set_summon_mode",
    "summon",
    "remote_boost",
  ],
  climate: [
    "auto_conditioning_start",
    "auto_conditioning_stop",
    "set_temps",
    "set_preconditioning_max",
    "set_bioweapon_mode",
    "remote_seat_heater_request",
    "set_climate_keeper_mode",
    "set_cabin_overheat_protection",
  ],
  charging: [
    "charge_start",
    "charge_stop",
    "charge_port_door_open",
    "charge_port_door_close",
    "set_charge_limit",
    "set_charging_amps",
    "set_scheduled_charging",
  ],
  closures_and_accessories: [
    "actuate_trunk",
    "window_control",
    "sun_roof_control",
    "close_tonneau",
    "open_tonneau",
  ],
  media_and_alerts: [
    "flash_lights",
    "honk_horn",
    "media_toggle_playback",
    "media_next_track",
    "adjust_volume",
    "set_sentry_mode",
  ],
  software_and_power: ["schedule_software_update", "cancel_software_update", "reset_valet_pin"],
  wake: ["wake_up"],
});

const PROHIBITED_COMMAND_INDEX: ReadonlyMap<string, TeslaProhibitedCategory> = new Map(
  (Object.entries(TESLA_PROHIBITED_COMMAND_CATEGORIES) as [TeslaProhibitedCategory, readonly string[]][])
    .flatMap(([category, names]) => names.map((n) => [n, category] as const)),
);

/**
 * Classifies a raw Tesla command name or path segment. Used only to produce a precise denial reason
 * and audit entry — NEVER to permit anything.
 */
export function classifyProhibitedTeslaCommand(raw: string): TeslaProhibitedCategory | null {
  const key = raw.trim().toLowerCase().replace(/^\/+|\/+$/g, "").split("/").pop() ?? "";
  return PROHIBITED_COMMAND_INDEX.get(key) ?? null;
}
