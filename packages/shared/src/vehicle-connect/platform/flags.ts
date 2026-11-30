/**
 * Vehicle Connect feature flags and the single authoritative gate resolver (ADR-VC-004).
 *
 * Policy exception: every Vehicle Connect flag defaults to OFF when unset, empty or malformed.
 * The flag list below is the founder-approved authoritative list. Do NOT add duplicate flags for the
 * same capability. Superseded names (do not use): TESLA_INTEGRATION_ENABLED,
 * TESLA_NATIVE_NOTIFICATIONS_ENABLED (replaced by VEHICLE_CONNECT_TESLA_ENABLED and
 * VEHICLE_CONNECT_NATIVE_NOTIFICATIONS_ENABLED).
 *
 * A feature flag is not evidence of manufacturer, legal or agency approval. Those are verified
 * independently here: capability registry, dual-control approval record, agency entitlement.
 */
import {
  getCapabilityState,
  hasActiveManufacturerApproval,
  type VcCapability,
  type VcCapabilityRegistry,
  type VcManufacturer,
} from "./registry.js";
import { classifyStage } from "./environment.js";

export const VC_FLAG_NAMES = [
  "VEHICLE_CONNECT_ENABLED",
  "VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED",
  "VEHICLE_CONNECT_SIMULATION_ENABLED",
  "VEHICLE_CONNECT_REGISTRATION_ENABLED",
  "VEHICLE_CONNECT_SMS_ENABLED",
  "VEHICLE_CONNECT_EMAIL_ENABLED",
  "VEHICLE_CONNECT_PWA_ENABLED",
  "VEHICLE_CONNECT_MANUAL_UPLOAD_ENABLED",
  "VEHICLE_CONNECT_RECORDED_VIDEO_ENABLED",
  "VEHICLE_CONNECT_LIVE_VIDEO_ENABLED",
  "VEHICLE_CONNECT_RESPONDER_SHARING_ENABLED",
  "VEHICLE_CONNECT_MANUFACTURER_LOCATION_ENABLED",
  "VEHICLE_CONNECT_NATIVE_NOTIFICATIONS_ENABLED",
  "VEHICLE_CONNECT_TESLA_ENABLED",
  "TESLA_EMERGENCY_USE_APPROVED",
  "TESLA_TELEMETRY_ENABLED",
  "TESLA_LIVE_VIDEO_ENABLED",
  "TESLA_RECORDED_VIDEO_API_ENABLED",
] as const;
export type VcFlagName = (typeof VC_FLAG_NAMES)[number];
export type VcFlags = Readonly<Record<VcFlagName, boolean>>;

/** Names that earlier drafts used. They must never be read. */
export const VC_SUPERSEDED_FLAG_NAMES = [
  "TESLA_INTEGRATION_ENABLED",
  "TESLA_NATIVE_NOTIFICATIONS_ENABLED",
] as const;

/** Only `"true"` or `"1"` (trimmed, case-insensitive) is ON. Everything else is OFF. */
export function parseStrictFlag(raw: string | undefined | null): boolean {
  if (typeof raw !== "string") return false;
  const v = raw.trim().toLowerCase();
  return v === "true" || v === "1";
}

export function readVcFlags(env: Readonly<Record<string, string | undefined>> = process.env): VcFlags {
  const out = {} as Record<VcFlagName, boolean>;
  for (const name of VC_FLAG_NAMES) out[name] = parseStrictFlag(env[name]);
  return out;
}

/** Every flag OFF. */
export const ALL_FLAGS_OFF: VcFlags = Object.freeze(
  Object.fromEntries(VC_FLAG_NAMES.map((n) => [n, false])) as Record<VcFlagName, boolean>,
);

export const VC_FEATURES = [
  "root",
  "public_portal",
  "registration",
  "email_notifications",
  "sms_notifications",
  "pwa_notifications",
  "manual_upload",
  "recorded_video",
  "live_video",
  "responder_sharing",
  "simulation",
  "native_notifications",
  "tesla_account_linking",
  "tesla_location",
  "tesla_telemetry",
  "tesla_recorded_video",
  "tesla_live_video",
] as const;
export type VcFeature = (typeof VC_FEATURES)[number];

interface FeatureRule {
  /** ALL of these (plus VEHICLE_CONNECT_ENABLED, always) must be ON. */
  flags: readonly VcFlagName[];
  /** Feature acts on agency data: requires a positive agency entitlement. */
  agencyScoped?: boolean;
  manufacturer?: VcManufacturer;
  capability?: VcCapability;
  /** Requires registry state `available` for (manufacturer, capability). */
  requiresAvailableCapability?: boolean;
  /** Requires an active dual-control approval record with emergency authorization. */
  requiresEmergencyApproval?: boolean;
}

const FEATURE_RULES: Readonly<Record<VcFeature, FeatureRule>> = {
  root: { flags: [] },
  public_portal: { flags: ["VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED"] },
  registration: { flags: ["VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED", "VEHICLE_CONNECT_REGISTRATION_ENABLED"] },
  email_notifications: { flags: ["VEHICLE_CONNECT_EMAIL_ENABLED"] },
  sms_notifications: { flags: ["VEHICLE_CONNECT_SMS_ENABLED"] },
  pwa_notifications: { flags: ["VEHICLE_CONNECT_PWA_ENABLED"] },
  manual_upload: {
    flags: ["VEHICLE_CONNECT_RECORDED_VIDEO_ENABLED", "VEHICLE_CONNECT_MANUAL_UPLOAD_ENABLED"],
    agencyScoped: true,
  },
  recorded_video: { flags: ["VEHICLE_CONNECT_RECORDED_VIDEO_ENABLED"], agencyScoped: true },
  live_video: { flags: ["VEHICLE_CONNECT_LIVE_VIDEO_ENABLED"], agencyScoped: true },
  responder_sharing: { flags: ["VEHICLE_CONNECT_RESPONDER_SHARING_ENABLED"], agencyScoped: true },
  simulation: { flags: ["VEHICLE_CONNECT_SIMULATION_ENABLED"] },
  native_notifications: {
    flags: ["VEHICLE_CONNECT_NATIVE_NOTIFICATIONS_ENABLED"],
    capability: "nativeVehicleNotifications",
    requiresAvailableCapability: true,
    requiresEmergencyApproval: true,
    agencyScoped: true,
  },
  tesla_account_linking: {
    flags: ["VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED", "VEHICLE_CONNECT_REGISTRATION_ENABLED", "VEHICLE_CONNECT_TESLA_ENABLED"],
    manufacturer: "tesla",
    capability: "accountLinking",
    requiresAvailableCapability: true,
  },
  tesla_location: {
    flags: ["VEHICLE_CONNECT_TESLA_ENABLED", "VEHICLE_CONNECT_MANUFACTURER_LOCATION_ENABLED", "TESLA_EMERGENCY_USE_APPROVED"],
    manufacturer: "tesla",
    capability: "gpsLocation",
    requiresAvailableCapability: true,
    requiresEmergencyApproval: true,
    agencyScoped: true,
  },
  tesla_telemetry: {
    flags: [
      "VEHICLE_CONNECT_TESLA_ENABLED",
      "VEHICLE_CONNECT_MANUFACTURER_LOCATION_ENABLED",
      "TESLA_EMERGENCY_USE_APPROVED",
      "TESLA_TELEMETRY_ENABLED",
    ],
    manufacturer: "tesla",
    capability: "fleetTelemetry",
    requiresAvailableCapability: true,
    requiresEmergencyApproval: true,
    agencyScoped: true,
  },
  tesla_recorded_video: {
    flags: [
      "VEHICLE_CONNECT_TESLA_ENABLED",
      "VEHICLE_CONNECT_RECORDED_VIDEO_ENABLED",
      "TESLA_EMERGENCY_USE_APPROVED",
      "TESLA_RECORDED_VIDEO_API_ENABLED",
    ],
    manufacturer: "tesla",
    capability: "recordedVideoRetrieval",
    requiresAvailableCapability: true,
    requiresEmergencyApproval: true,
    agencyScoped: true,
  },
  tesla_live_video: {
    flags: [
      "VEHICLE_CONNECT_TESLA_ENABLED",
      "VEHICLE_CONNECT_LIVE_VIDEO_ENABLED",
      "TESLA_EMERGENCY_USE_APPROVED",
      "TESLA_LIVE_VIDEO_ENABLED",
    ],
    manufacturer: "tesla",
    capability: "liveExteriorVideo",
    requiresAvailableCapability: true,
    requiresEmergencyApproval: true,
    agencyScoped: true,
  },
};

export type VcGateDeniedBy =
  | "KILL_SWITCH_GLOBAL"
  | "KILL_SWITCH_MANUFACTURER"
  | "KILL_SWITCH_AGENCY"
  | "STAGE_FORBIDS_SIMULATION"
  | "FLAG_OFF"
  | "AGENCY_NOT_ENTITLED"
  | "MANUFACTURER_REQUIRED"
  | "CAPABILITY_NOT_AVAILABLE"
  | "MANUFACTURER_APPROVAL_MISSING"
  | "UNKNOWN_FEATURE";

export type VcGateDecision =
  | { allowed: true }
  | { allowed: false; deniedBy: VcGateDeniedBy; detail?: string };

export interface VcGateContext {
  flags: VcFlags;
  deploymentStage?: string;
  manufacturer?: VcManufacturer;
  /** Verified agency from the authenticated session, never from URL parameters. */
  agencyId?: string;
  /** Result of the agency entitlement evaluation. Undefined is treated as NOT entitled. */
  agencyEntitled?: boolean;
  region?: string;
  now?: Date;
  killSwitches?: {
    global?: boolean;
    manufacturers?: Partial<Record<VcManufacturer, boolean>>;
    agencies?: Readonly<Record<string, boolean>>;
  };
  registry?: VcCapabilityRegistry;
  approvalRecords?: readonly unknown[];
}

/**
 * Evaluation order: kill switches, parent flag, feature flags, simulation/stage,
 * agency entitlement, capability registry, dual-control approval. Anything unknown denies.
 */
export function resolveVcGate(feature: VcFeature, ctx: VcGateContext): VcGateDecision {
  const rule = FEATURE_RULES[feature];
  if (!rule) return { allowed: false, deniedBy: "UNKNOWN_FEATURE" };

  const manufacturer = rule.manufacturer ?? ctx.manufacturer;

  if (ctx.killSwitches?.global) return { allowed: false, deniedBy: "KILL_SWITCH_GLOBAL" };
  if (manufacturer && ctx.killSwitches?.manufacturers?.[manufacturer]) {
    return { allowed: false, deniedBy: "KILL_SWITCH_MANUFACTURER", detail: manufacturer };
  }
  if (ctx.agencyId && ctx.killSwitches?.agencies?.[ctx.agencyId]) {
    return { allowed: false, deniedBy: "KILL_SWITCH_AGENCY" };
  }

  if (!ctx.flags.VEHICLE_CONNECT_ENABLED) {
    return { allowed: false, deniedBy: "FLAG_OFF", detail: "VEHICLE_CONNECT_ENABLED" };
  }
  for (const flag of rule.flags) {
    if (!ctx.flags[flag]) return { allowed: false, deniedBy: "FLAG_OFF", detail: flag };
  }

  // Manufacturer-specific parent flags. The mock manufacturer is simulation-only.
  if (manufacturer === "tesla" && !ctx.flags.VEHICLE_CONNECT_TESLA_ENABLED) {
    return { allowed: false, deniedBy: "FLAG_OFF", detail: "VEHICLE_CONNECT_TESLA_ENABLED" };
  }
  if (feature === "simulation" || manufacturer === "mock") {
    if (!classifyStage(ctx.deploymentStage).simulationPermitted) {
      return { allowed: false, deniedBy: "STAGE_FORBIDS_SIMULATION" };
    }
    if (!ctx.flags.VEHICLE_CONNECT_SIMULATION_ENABLED) {
      return { allowed: false, deniedBy: "FLAG_OFF", detail: "VEHICLE_CONNECT_SIMULATION_ENABLED" };
    }
  }

  if (rule.agencyScoped) {
    if (!ctx.agencyId || ctx.agencyEntitled !== true) {
      return { allowed: false, deniedBy: "AGENCY_NOT_ENTITLED" };
    }
  }

  if (rule.requiresAvailableCapability) {
    if (!manufacturer) return { allowed: false, deniedBy: "MANUFACTURER_REQUIRED" };
    if (!rule.capability) return { allowed: false, deniedBy: "CAPABILITY_NOT_AVAILABLE" };
    if (!ctx.registry) return { allowed: false, deniedBy: "CAPABILITY_NOT_AVAILABLE", detail: "registry missing" };
    if (getCapabilityState(ctx.registry, manufacturer, rule.capability) !== "available") {
      return { allowed: false, deniedBy: "CAPABILITY_NOT_AVAILABLE", detail: `${manufacturer}.${rule.capability}` };
    }
  }

  if (rule.requiresEmergencyApproval) {
    if (!manufacturer || !rule.capability) return { allowed: false, deniedBy: "MANUFACTURER_APPROVAL_MISSING" };
    const approved = hasActiveManufacturerApproval(ctx.approvalRecords, {
      manufacturer,
      capability: rule.capability,
      region: ctx.region,
      requireEmergencyAuthorization: true,
      now: ctx.now,
    });
    if (!approved) return { allowed: false, deniedBy: "MANUFACTURER_APPROVAL_MISSING" };
  }

  return { allowed: true };
}

/** Summary safe to expose to administrators: names and booleans only. */
export function summarizeFlagsForAdmin(flags: VcFlags): { enabled: VcFlagName[]; disabledCount: number } {
  const enabled = VC_FLAG_NAMES.filter((n) => flags[n]);
  return { enabled, disabledCount: VC_FLAG_NAMES.length - enabled.length };
}
