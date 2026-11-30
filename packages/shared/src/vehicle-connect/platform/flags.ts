/**
 * Vehicle Connect feature flags and the single authoritative gate resolver (ADR-VC-004).
 *
 * Policy exception: every Vehicle Connect flag defaults to OFF when unset, empty or malformed.
 * The approved flag list is authoritative. Do NOT add duplicate flags for the same capability.
 * Superseded names (do not use): TESLA_INTEGRATION_ENABLED, TESLA_NATIVE_NOTIFICATIONS_ENABLED
 * (replaced by VEHICLE_CONNECT_TESLA_ENABLED and VEHICLE_CONNECT_NATIVE_NOTIFICATIONS_ENABLED).
 *
 * A feature flag is not evidence of manufacturer, legal or agency approval. Those are verified
 * independently here: capability registry, dual-control approval record, agency entitlement.
 * Technical verification, manufacturer authorization and operational activation are three separate
 * requirements; no flag can stand in for another.
 */
import {
  getCapabilityState,
  hasActiveManufacturerApproval,
  type VehicleConnectCapability,
  type VehicleConnectCapabilityRegistry,
  type VehicleConnectManufacturer,
} from "./registry.js";
import { VC_PRODUCTION_APPROVAL_PATTERN, classifyStage } from "./environment.js";

/** Founder-approved authoritative flags. */
export const VC_APPROVED_FLAG_NAMES = [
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

/**
 * Tesla integration flags added to the authoritative registry by the Tesla workstream.
 *  - TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED: APPROVED 2026-11-30. Technical verification of a
 *    Tesla-confirmed camera interface; independent of manufacturer authorization and activation.
 *  - VEHICLE_CONNECT_TESLA_PUBLIC_KEY_ENABLED, VEHICLE_CONNECT_TESLA_OAUTH_LINKING_ENABLED,
 *    TESLA_LIVE_HTTP_ENABLED: restriction-only switches proposed in the Tesla architecture. PENDING
 *    FOUNDER APPROVAL (ADR-VC-007 reconciliation note). They default OFF and can only ever close a gate.
 */
export const VC_TESLA_INTEGRATION_FLAG_NAMES = [
  "TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED",
  "VEHICLE_CONNECT_TESLA_PUBLIC_KEY_ENABLED",
  "VEHICLE_CONNECT_TESLA_OAUTH_LINKING_ENABLED",
  "TESLA_LIVE_HTTP_ENABLED",
] as const;

export const VC_FLAG_NAMES = [...VC_APPROVED_FLAG_NAMES, ...VC_TESLA_INTEGRATION_FLAG_NAMES] as const;
export type VehicleConnectFlagName = (typeof VC_FLAG_NAMES)[number];
export type VehicleConnectFlags = Readonly<Record<VehicleConnectFlagName, boolean>>;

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

export function readVehicleConnectFlags(env: Readonly<Record<string, string | undefined>> = process.env): VehicleConnectFlags {
  const out = {} as Record<VehicleConnectFlagName, boolean>;
  for (const name of VC_FLAG_NAMES) out[name] = parseStrictFlag(env[name]);
  return out;
}

/** Every flag OFF. */
export const ALL_FLAGS_OFF: VehicleConnectFlags = Object.freeze(
  Object.fromEntries(VC_FLAG_NAMES.map((n) => [n, false])) as Record<VehicleConnectFlagName, boolean>,
);

/** Flags that changed between two snapshots (for audited administrative changes). Values only, no secrets. */
export function diffFlags(
  before: VehicleConnectFlags,
  after: VehicleConnectFlags,
): Array<{ flag: VehicleConnectFlagName; from: boolean; to: boolean }> {
  return VC_FLAG_NAMES.filter((n) => before[n] !== after[n]).map((n) => ({ flag: n, from: before[n], to: after[n] }));
}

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
  "tesla_public_key_hosting",
  /** Operator-only partner registration. A real manufacturer operation, fail-closed like every Tesla feature. */
  "tesla_partner_registration",
  /**
   * Flags-only check for the public BFF surface (show/hide, early 403). The BFF cannot see the capability
   * registry or approvals, so this is NOT an authorization: the API enforces `tesla_account_linking` (registry,
   * production approval, kill switches) on every start, callback and refresh.
   */
  "tesla_account_linking_surface",
  "tesla_account_linking",
  "tesla_vehicle_discovery",
  "tesla_location",
  "tesla_telemetry",
  "tesla_recorded_video",
  "tesla_live_video",
  /** Permission to request the `vehicle_cmds` OAuth scope (camera step-up). Separately gated. */
  "tesla_vehicle_cmds_scope",
] as const;
export type VehicleConnectFeature = (typeof VC_FEATURES)[number];

interface FeatureRule {
  /** ALL of these (plus VEHICLE_CONNECT_ENABLED, unless `standalone`) must be ON. */
  flags: readonly VehicleConnectFlagName[];
  /** Skips the VEHICLE_CONNECT_ENABLED parent requirement (static hosting only). Kill switches still apply. */
  standalone?: boolean;
  /** Feature acts on agency data: requires a positive agency entitlement. */
  agencyScoped?: boolean;
  manufacturer?: VehicleConnectManufacturer;
  capability?: VehicleConnectCapability;
  /** Requires registry state `available` for (manufacturer, capability). */
  requiresAvailableCapability?: boolean;
  /** Requires an active dual-control approval record with emergency authorization. */
  requiresEmergencyApproval?: boolean;
  /** The approval record must show technical verification `verified`. */
  requiresTechnicalVerification?: boolean;
  /** Performs real manufacturer operations: production-class stages additionally need an approval reference. */
  realManufacturerOperation?: boolean;
  /** Needs the explicit (reviewed, off-by-default) approval of the camera step-up workflow. */
  requiresStepUpWorkflowApproval?: boolean;
}

const TESLA_LINKING_FLAGS: readonly VehicleConnectFlagName[] = [
  "VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED",
  "VEHICLE_CONNECT_REGISTRATION_ENABLED",
  "VEHICLE_CONNECT_TESLA_ENABLED",
  "VEHICLE_CONNECT_TESLA_OAUTH_LINKING_ENABLED",
];

const TESLA_LIVE_VIDEO_FLAGS: readonly VehicleConnectFlagName[] = [
  "VEHICLE_CONNECT_TESLA_ENABLED",
  "VEHICLE_CONNECT_LIVE_VIDEO_ENABLED",
  "TESLA_EMERGENCY_USE_APPROVED",
  "TESLA_LIVE_VIDEO_ENABLED",
  "TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED",
];

const FEATURE_RULES: Readonly<Record<VehicleConnectFeature, FeatureRule>> = {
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
  tesla_public_key_hosting: {
    flags: ["VEHICLE_CONNECT_TESLA_PUBLIC_KEY_ENABLED"],
    standalone: true,
    manufacturer: "tesla",
  },
  tesla_partner_registration: {
    flags: ["VEHICLE_CONNECT_TESLA_ENABLED", "VEHICLE_CONNECT_TESLA_PUBLIC_KEY_ENABLED"],
    manufacturer: "tesla",
    realManufacturerOperation: true,
  },
  tesla_account_linking_surface: {
    flags: TESLA_LINKING_FLAGS,
    manufacturer: "tesla",
  },
  tesla_account_linking: {
    flags: TESLA_LINKING_FLAGS,
    manufacturer: "tesla",
    capability: "accountLinking",
    requiresAvailableCapability: true,
    realManufacturerOperation: true,
  },
  tesla_vehicle_discovery: {
    flags: TESLA_LINKING_FLAGS,
    manufacturer: "tesla",
    capability: "vehicleDiscovery",
    requiresAvailableCapability: true,
    realManufacturerOperation: true,
  },
  tesla_location: {
    flags: ["VEHICLE_CONNECT_TESLA_ENABLED", "VEHICLE_CONNECT_MANUFACTURER_LOCATION_ENABLED", "TESLA_EMERGENCY_USE_APPROVED"],
    manufacturer: "tesla",
    capability: "gpsLocation",
    requiresAvailableCapability: true,
    requiresEmergencyApproval: true,
    realManufacturerOperation: true,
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
    realManufacturerOperation: true,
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
    realManufacturerOperation: true,
    agencyScoped: true,
  },
  tesla_live_video: {
    flags: TESLA_LIVE_VIDEO_FLAGS,
    manufacturer: "tesla",
    capability: "liveExteriorVideo",
    requiresAvailableCapability: true,
    requiresEmergencyApproval: true,
    requiresTechnicalVerification: true,
    realManufacturerOperation: true,
    agencyScoped: true,
  },
  tesla_vehicle_cmds_scope: {
    flags: TESLA_LIVE_VIDEO_FLAGS,
    manufacturer: "tesla",
    capability: "liveExteriorVideo",
    requiresAvailableCapability: true,
    requiresEmergencyApproval: true,
    requiresTechnicalVerification: true,
    realManufacturerOperation: true,
    requiresStepUpWorkflowApproval: true,
    agencyScoped: true,
  },
};

export type VehicleConnectGateDeniedBy =
  | "KILL_SWITCH_GLOBAL"
  | "KILL_SWITCH_MANUFACTURER"
  | "KILL_SWITCH_AGENCY"
  | "STAGE_FORBIDS_SIMULATION"
  | "STAGE_REQUIRES_PRODUCTION_APPROVAL"
  | "FLAG_OFF"
  | "AGENCY_NOT_ENTITLED"
  | "MANUFACTURER_REQUIRED"
  | "CAPABILITY_NOT_AVAILABLE"
  | "MANUFACTURER_APPROVAL_MISSING"
  | "STEP_UP_WORKFLOW_NOT_APPROVED"
  | "UNKNOWN_FEATURE";

export type VehicleConnectGateDecision =
  | { allowed: true }
  | { allowed: false; deniedBy: VehicleConnectGateDeniedBy; detail?: string };

export interface VehicleConnectGateContext {
  flags: VehicleConnectFlags;
  deploymentStage?: string;
  /**
   * Human-issued production activation reference (`VC-PROD-APPROVAL-YYYY-MM-DD-XXXXXX`). Required in
   * production-class stages (dev, prod, pilot, unknown) for real manufacturer operations.
   */
  productionApprovalId?: string;
  manufacturer?: VehicleConnectManufacturer;
  /** Verified agency from the authenticated session, never from URL parameters. */
  agencyId?: string;
  /** Result of the agency entitlement evaluation. Undefined is treated as NOT entitled. */
  agencyEntitled?: boolean;
  region?: string;
  now?: Date;
  killSwitches?: {
    global?: boolean;
    manufacturers?: Partial<Record<VehicleConnectManufacturer, boolean>>;
    agencies?: Readonly<Record<string, boolean>>;
  };
  registry?: VehicleConnectCapabilityRegistry;
  approvalRecords?: readonly unknown[];
  /**
   * Set only by reviewed code after the camera step-up workflow has been explicitly approved.
   * Never derived from the environment. Absent means NOT approved.
   */
  cameraStepUpWorkflowApproved?: boolean;
}

/**
 * Evaluation order: kill switches, parent flag, feature flags, simulation/stage, production approval,
 * agency entitlement, capability registry, dual-control approval, step-up workflow approval.
 * Anything unknown denies.
 */
export function resolveVehicleConnectGate(feature: VehicleConnectFeature, ctx: VehicleConnectGateContext): VehicleConnectGateDecision {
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

  if (!rule.standalone && !ctx.flags.VEHICLE_CONNECT_ENABLED) {
    return { allowed: false, deniedBy: "FLAG_OFF", detail: "VEHICLE_CONNECT_ENABLED" };
  }
  for (const flag of rule.flags) {
    if (!ctx.flags[flag]) return { allowed: false, deniedBy: "FLAG_OFF", detail: flag };
  }

  // Manufacturer-specific parent flags. The mock manufacturer is simulation-only.
  if (!rule.standalone && manufacturer === "tesla" && !ctx.flags.VEHICLE_CONNECT_TESLA_ENABLED) {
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

  if (rule.realManufacturerOperation && classifyStage(ctx.deploymentStage).productionClass) {
    if (!ctx.productionApprovalId || !VC_PRODUCTION_APPROVAL_PATTERN.test(ctx.productionApprovalId)) {
      return { allowed: false, deniedBy: "STAGE_REQUIRES_PRODUCTION_APPROVAL" };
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
      requireTechnicalVerification: rule.requiresTechnicalVerification,
      now: ctx.now,
    });
    if (!approved) return { allowed: false, deniedBy: "MANUFACTURER_APPROVAL_MISSING" };
  }

  if (rule.requiresStepUpWorkflowApproval && ctx.cameraStepUpWorkflowApproved !== true) {
    return { allowed: false, deniedBy: "STEP_UP_WORKFLOW_NOT_APPROVED" };
  }

  return { allowed: true };
}

/** Summary safe to expose to administrators: names and booleans only. */
export function summarizeFlagsForAdmin(flags: VehicleConnectFlags): { enabled: VehicleConnectFlagName[]; disabledCount: number } {
  const enabled = VC_FLAG_NAMES.filter((n) => flags[n]);
  return { enabled, disabledCount: VC_FLAG_NAMES.length - enabled.length };
}

