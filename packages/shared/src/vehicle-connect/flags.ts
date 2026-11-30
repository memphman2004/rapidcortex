/**
 * Fail-closed Vehicle Connect feature flags & manufacturer approval gate resolver (ADR-VC-004).
 *
 * Policy exception (accepted 2026-11-29, ADR-VC-004):
 * Every Vehicle Connect flag defaults to `false` when unset, empty, or malformed.
 * Emergency Tesla operations additionally require an active dual-control
 * `ManufacturerApprovalRecord` AND registry state `available` — setting
 * `TESLA_EMERGENCY_USE_APPROVED=true` in env alone NEVER enables emergency operations.
 */

import {
  manufacturerApprovalRecordSchema,
  type CapabilityState,
  type ManufacturerApprovalRecord,
  type VehicleConnectCapability,
  type VehicleConnectManufacturer,
} from "./schemas.js";

/** Strict boolean parser: ONLY `"true"` or `"1"` (case-insensitive, trimmed) evaluates to `true`. */
export function parseStrictBooleanFlag(raw: string | undefined | null): boolean {
  if (typeof raw !== "string") return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === "true" || normalized === "1";
}

export interface VehicleConnectEnvFlags {
  vehicleConnectEnabled: boolean;
  publicPortalEnabled: boolean;
  simulationEnabled: boolean;
  registrationEnabled: boolean;
  smsEnabled: boolean;
  emailEnabled: boolean;
  pwaEnabled: boolean;
  manualUploadEnabled: boolean;
  recordedVideoEnabled: boolean;
  liveVideoEnabled: boolean;
  responderSharingEnabled: boolean;
  manufacturerLocationEnabled: boolean;
  nativeNotificationsEnabled: boolean;
  teslaEnabled: boolean;
  /** Allows hosting `/.well-known/appspecific/com.tesla.3p.public-key.pem` for partner verification. */
  teslaPublicKeyHostingEnabled: boolean;
  /** Allows participant OAuth account linking when explicitly enabled for registration/testing. */
  teslaOAuthLinkingEnabled: boolean;
  /** Allows outbound HTTP calls to `auth.tesla.com` / `fleet-auth` / `fleet-api` (default OFF). */
  teslaLiveHttpEnabled: boolean;
  /** Permission bit ONLY — still requires an active dual-control `ManufacturerApprovalRecord`. */
  teslaEmergencyUseApproved: boolean;
  teslaTelemetryEnabled: boolean;
  teslaLiveVideoEnabled: boolean;
  teslaRecordedVideoApiEnabled: boolean;
  /**
   * Set ONLY after engineering has verified, against a Tesla-confirmed supported interface, that
   * third-party live camera sharing works as intended. Required in addition to written manufacturer
   * authorization (`ManufacturerApprovalRecord`) and incident-specific participant consent.
   */
  teslaLiveCameraTechnicallyVerified: boolean;
}

export function readVehicleConnectEnvFlags(
  envSource: Record<string, string | undefined> = process.env,
): VehicleConnectEnvFlags {
  return {
    vehicleConnectEnabled: parseStrictBooleanFlag(envSource.VEHICLE_CONNECT_ENABLED),
    publicPortalEnabled: parseStrictBooleanFlag(envSource.VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED),
    simulationEnabled: parseStrictBooleanFlag(envSource.VEHICLE_CONNECT_SIMULATION_ENABLED),
    registrationEnabled: parseStrictBooleanFlag(envSource.VEHICLE_CONNECT_REGISTRATION_ENABLED),
    smsEnabled: parseStrictBooleanFlag(envSource.VEHICLE_CONNECT_SMS_ENABLED),
    emailEnabled: parseStrictBooleanFlag(envSource.VEHICLE_CONNECT_EMAIL_ENABLED),
    pwaEnabled: parseStrictBooleanFlag(envSource.VEHICLE_CONNECT_PWA_ENABLED),
    manualUploadEnabled: parseStrictBooleanFlag(envSource.VEHICLE_CONNECT_MANUAL_UPLOAD_ENABLED),
    recordedVideoEnabled: parseStrictBooleanFlag(envSource.VEHICLE_CONNECT_RECORDED_VIDEO_ENABLED),
    liveVideoEnabled: parseStrictBooleanFlag(envSource.VEHICLE_CONNECT_LIVE_VIDEO_ENABLED),
    responderSharingEnabled: parseStrictBooleanFlag(envSource.VEHICLE_CONNECT_RESPONDER_SHARING_ENABLED),
    manufacturerLocationEnabled: parseStrictBooleanFlag(
      envSource.VEHICLE_CONNECT_MANUFACTURER_LOCATION_ENABLED,
    ),
    nativeNotificationsEnabled: parseStrictBooleanFlag(
      envSource.VEHICLE_CONNECT_NATIVE_NOTIFICATIONS_ENABLED,
    ),
    teslaEnabled: parseStrictBooleanFlag(envSource.VEHICLE_CONNECT_TESLA_ENABLED),
    teslaPublicKeyHostingEnabled: parseStrictBooleanFlag(
      envSource.VEHICLE_CONNECT_TESLA_PUBLIC_KEY_ENABLED,
    ),
    teslaOAuthLinkingEnabled: parseStrictBooleanFlag(
      envSource.VEHICLE_CONNECT_TESLA_OAUTH_LINKING_ENABLED,
    ),
    teslaLiveHttpEnabled: parseStrictBooleanFlag(envSource.TESLA_LIVE_HTTP_ENABLED),
    teslaEmergencyUseApproved: parseStrictBooleanFlag(envSource.TESLA_EMERGENCY_USE_APPROVED),
    teslaTelemetryEnabled: parseStrictBooleanFlag(envSource.TESLA_TELEMETRY_ENABLED),
    teslaLiveVideoEnabled: parseStrictBooleanFlag(envSource.TESLA_LIVE_VIDEO_ENABLED),
    teslaRecordedVideoApiEnabled: parseStrictBooleanFlag(
      envSource.TESLA_RECORDED_VIDEO_API_ENABLED,
    ),
    teslaLiveCameraTechnicallyVerified: parseStrictBooleanFlag(
      envSource.TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED,
    ),
  };
}

/** In this repo `dev` is LIVE production; simulation is strictly forbidden on `dev | prod | pilot`. */
const PRODUCTION_CLASS_STAGES = new Set(["dev", "prod", "pilot", "production"]);

export function isSimulationPermittedInStage(deploymentStage: string | undefined): boolean {
  const stage = (deploymentStage ?? "").trim().toLowerCase();
  if (!stage) return false;
  if (PRODUCTION_CLASS_STAGES.has(stage)) return false;
  return stage === "staging" || stage === "local" || stage === "test";
}

export function hasActiveManufacturerApproval(
  records: readonly ManufacturerApprovalRecord[] | undefined,
  params: {
    manufacturer: VehicleConnectManufacturer;
    capability: VehicleConnectCapability;
    region?: string;
    requireEmergencyAuthorization: boolean;
    now?: Date;
  },
): boolean {
  if (!records || records.length === 0) return false;
  const nowMs = (params.now ?? new Date()).getTime();

  return records.some((candidate) => {
    const parsed = manufacturerApprovalRecordSchema.safeParse(candidate);
    if (!parsed.success) return false;
    const rec = parsed.data;
    if (rec.manufacturer !== params.manufacturer) return false;
    if (rec.revokedAt) return false;
    if (params.requireEmergencyAuthorization && !rec.emergencyUseAuthorized) return false;
    if (!rec.capabilities.includes(params.capability)) return false;
    if (params.region && !rec.regions.includes(params.region) && !rec.regions.includes("*")) {
      return false;
    }
    const approvedMs = Date.parse(rec.approvedAt);
    if (Number.isNaN(approvedMs) || approvedMs > nowMs) return false;
    if (rec.expiresAt) {
      const expMs = Date.parse(rec.expiresAt);
      if (Number.isNaN(expMs) || expMs <= nowMs) return false;
    }
    return true;
  });
}

export type VehicleConnectFeatureGate =
  | "root"
  | "public_portal"
  | "registration"
  | "simulation"
  | "manual_upload"
  | "tesla_public_key_hosting"
  | "tesla_oauth_linking"
  | "tesla_emergency_location"
  | "tesla_telemetry"
  | "tesla_recorded_video"
  | "tesla_live_video"
  /** Permission to request the `vehicle_cmds` OAuth scope. Opens only when `tesla_live_video` opens. */
  | "tesla_vehicle_cmds_scope";

export type GateDeniedReason =
  | "KILL_SWITCH_GLOBAL"
  | "KILL_SWITCH_MANUFACTURER"
  | "KILL_SWITCH_AGENCY"
  | "STAGE_FORBIDS_SIMULATION"
  | "FLAG_VEHICLE_CONNECT_DISABLED"
  | "FLAG_PUBLIC_PORTAL_DISABLED"
  | "FLAG_FEATURE_DISABLED"
  | "FLAG_TESLA_DISABLED"
  | "FLAG_TESLA_EMERGENCY_UNAPPROVED"
  | "AGENCY_DISABLED"
  | "CAPABILITY_NOT_AVAILABLE"
  | "MANUFACTURER_APPROVAL_RECORD_MISSING";

export interface VehicleConnectGateContext {
  envFlags: VehicleConnectEnvFlags;
  deploymentStage?: string;
  manufacturer?: VehicleConnectManufacturer;
  agencyId?: string;
  region?: string;
  now?: Date;
  killSwitches?: {
    global?: boolean;
    manufacturers?: Partial<Record<VehicleConnectManufacturer, boolean>>;
    agencies?: Record<string, boolean>;
  };
  agencyEnabled?: boolean;
  capabilityState?: CapabilityState;
  approvalRecords?: readonly ManufacturerApprovalRecord[];
}

export type VehicleConnectGateDecision =
  | { allowed: true }
  | { allowed: false; deniedBy: GateDeniedReason };

function isEmergencyFeature(feature: VehicleConnectFeatureGate): {
  emergency: boolean;
  capability?: VehicleConnectCapability;
} {
  switch (feature) {
    case "tesla_emergency_location":
      return { emergency: true, capability: "gpsLocation" };
    case "tesla_telemetry":
      return { emergency: true, capability: "fleetTelemetry" };
    case "tesla_recorded_video":
      return { emergency: true, capability: "recordedVideoRetrieval" };
    case "tesla_live_video":
      return { emergency: true, capability: "liveExteriorVideo" };
    default:
      return { emergency: false };
  }
}

/**
 * Single authoritative gate decision point (ADR-VC-004).
 * Evaluates kill switches -> stage guards -> ancestor env flags -> agency gate ->
 * registry capability state -> dual-control manufacturer approval record.
 */
export function resolveVehicleConnectGate(
  feature: VehicleConnectFeatureGate,
  ctx: VehicleConnectGateContext,
): VehicleConnectGateDecision {
  // `vehicle_cmds` may only be requested when live camera access itself is fully permitted
  // (flags + technical verification + written dual-control approval + capability `available`).
  if (feature === "tesla_vehicle_cmds_scope") {
    return resolveVehicleConnectGate("tesla_live_video", ctx);
  }

  if (ctx.killSwitches?.global) {
    return { allowed: false, deniedBy: "KILL_SWITCH_GLOBAL" };
  }
  const mfr = ctx.manufacturer ?? (feature.startsWith("tesla_") ? "tesla" : undefined);
  if (mfr && ctx.killSwitches?.manufacturers?.[mfr]) {
    return { allowed: false, deniedBy: "KILL_SWITCH_MANUFACTURER" };
  }
  if (ctx.agencyId && ctx.killSwitches?.agencies?.[ctx.agencyId]) {
    return { allowed: false, deniedBy: "KILL_SWITCH_AGENCY" };
  }

  // Exception: hosting the static public key PEM for Tesla Developer Portal domain verification
  // may be explicitly toggled during partner app setup without opening emergency or portal flows,
  // provided no global or Tesla kill switch is active.
  if (feature === "tesla_public_key_hosting") {
    return ctx.envFlags.teslaPublicKeyHostingEnabled
      ? { allowed: true }
      : { allowed: false, deniedBy: "FLAG_FEATURE_DISABLED" };
  }

  if (!ctx.envFlags.vehicleConnectEnabled) {
    return { allowed: false, deniedBy: "FLAG_VEHICLE_CONNECT_DISABLED" };
  }

  if (feature === "root") {
    return { allowed: true };
  }

  if (feature === "simulation") {
    if (!isSimulationPermittedInStage(ctx.deploymentStage)) {
      return { allowed: false, deniedBy: "STAGE_FORBIDS_SIMULATION" };
    }
    return ctx.envFlags.simulationEnabled
      ? { allowed: true }
      : { allowed: false, deniedBy: "FLAG_FEATURE_DISABLED" };
  }

  if (feature === "public_portal") {
    return ctx.envFlags.publicPortalEnabled
      ? { allowed: true }
      : { allowed: false, deniedBy: "FLAG_PUBLIC_PORTAL_DISABLED" };
  }

  if (feature === "registration") {
    if (!ctx.envFlags.publicPortalEnabled) {
      return { allowed: false, deniedBy: "FLAG_PUBLIC_PORTAL_DISABLED" };
    }
    return ctx.envFlags.registrationEnabled
      ? { allowed: true }
      : { allowed: false, deniedBy: "FLAG_FEATURE_DISABLED" };
  }

  if (feature === "manual_upload") {
    if (!ctx.envFlags.recordedVideoEnabled || !ctx.envFlags.manualUploadEnabled) {
      return { allowed: false, deniedBy: "FLAG_FEATURE_DISABLED" };
    }
    if (ctx.agencyId && ctx.agencyEnabled === false) {
      return { allowed: false, deniedBy: "AGENCY_DISABLED" };
    }
    return { allowed: true };
  }

  // All remaining features are Tesla-scoped.
  if (!ctx.envFlags.teslaEnabled) {
    return { allowed: false, deniedBy: "FLAG_TESLA_DISABLED" };
  }

  if (feature === "tesla_oauth_linking") {
    if (!ctx.envFlags.publicPortalEnabled) {
      return { allowed: false, deniedBy: "FLAG_PUBLIC_PORTAL_DISABLED" };
    }
    if (!ctx.envFlags.teslaOAuthLinkingEnabled) {
      return { allowed: false, deniedBy: "FLAG_FEATURE_DISABLED" };
    }
    return { allowed: true };
  }

  // Emergency Tesla workflows: require flag hierarchy + agency enabled + capability available +
  // dual-control ManufacturerApprovalRecord (G-TESLA).
  if (!ctx.envFlags.teslaEmergencyUseApproved) {
    return { allowed: false, deniedBy: "FLAG_TESLA_EMERGENCY_UNAPPROVED" };
  }

  if (feature === "tesla_emergency_location" && !ctx.envFlags.manufacturerLocationEnabled) {
    return { allowed: false, deniedBy: "FLAG_FEATURE_DISABLED" };
  }
  if (
    feature === "tesla_telemetry" &&
    (!ctx.envFlags.manufacturerLocationEnabled || !ctx.envFlags.teslaTelemetryEnabled)
  ) {
    return { allowed: false, deniedBy: "FLAG_FEATURE_DISABLED" };
  }
  if (
    feature === "tesla_recorded_video" &&
    (!ctx.envFlags.recordedVideoEnabled || !ctx.envFlags.teslaRecordedVideoApiEnabled)
  ) {
    return { allowed: false, deniedBy: "FLAG_FEATURE_DISABLED" };
  }
  if (
    feature === "tesla_live_video" &&
    (!ctx.envFlags.liveVideoEnabled ||
      !ctx.envFlags.teslaLiveVideoEnabled ||
      !ctx.envFlags.teslaLiveCameraTechnicallyVerified)
  ) {
    return { allowed: false, deniedBy: "FLAG_FEATURE_DISABLED" };
  }

  if (ctx.agencyId && ctx.agencyEnabled === false) {
    return { allowed: false, deniedBy: "AGENCY_DISABLED" };
  }

  if (ctx.capabilityState !== "available") {
    return { allowed: false, deniedBy: "CAPABILITY_NOT_AVAILABLE" };
  }

  const emergencyMeta = isEmergencyFeature(feature);
  if (
    emergencyMeta.emergency &&
    emergencyMeta.capability &&
    !hasActiveManufacturerApproval(ctx.approvalRecords, {
      manufacturer: "tesla",
      capability: emergencyMeta.capability,
      region: ctx.region,
      requireEmergencyAuthorization: true,
      now: ctx.now,
    })
  ) {
    return { allowed: false, deniedBy: "MANUFACTURER_APPROVAL_RECORD_MISSING" };
  }

  return { allowed: true };
}
