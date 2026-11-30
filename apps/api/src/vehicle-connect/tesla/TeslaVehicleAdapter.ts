/**
 * Enforced Tesla Manufacturer Adapter (`PHASE-0-ARCHITECTURE.md` §4 + `ADR-VC-004` + Gate `G-TESLA`).
 *
 * Every emergency capability (`getVehicleLocation`, `subscribeToTelemetry`,
 * `listAvailableRecordings`, `requestRecordedFootage`, `requestLiveStream`) is
 * HARD-DISABLED until ALL of the following hold simultaneously:
 *   1. `VEHICLE_CONNECT_ENABLED=true`, `VEHICLE_CONNECT_TESLA_ENABLED=true`, `TESLA_EMERGENCY_USE_APPROVED=true`
 *      and the capability-specific flag is `true`,
 *   2. No global, manufacturer, or agency kill switch is active,
 *   3. Capability registry state is `"available"`,
 *   4. An active, unrevoked, unexpired dual-control `ManufacturerApprovalRecord` with
 *      `emergencyUseAuthorized: true` and SHA-256 `agreementSha256` exists in `vc-registry`,
 *   5. Incident-scoped participant consent is verified.
 *
 * Unsupported or unapproved operations return structured `{ supported: false, code, ... }`
 * (never throw) and emit `vehicle_connect.tesla.emergency_blocked_unapproved` with ZERO
 * outbound network calls.
 */

import {
  VEHICLE_CONNECT_AUDIT_EVENT_TYPES,
  isIncidentConsentValid,
  resolveVehicleConnectGate,
  type CapabilityState,
  type GateDeniedReason,
  type ManufacturerApprovalRecord,
  type VehicleConnectCapability,
  type VehicleConnectFeatureGate,
  type VehicleConnectGateContext,
  type VehicleConnectManufacturer,
} from "rapid-cortex-shared/vehicle-connect";
import type { VehicleConnectPlatformAuditSink } from "./teslaStores.js";

export type VehicleUnsupportedCode =
  | "CAPABILITY_NOT_SUPPORTED"
  | "CAPABILITY_NOT_AVAILABLE"
  | "MANUFACTURER_APPROVAL_REQUIRED"
  | "FEATURE_DISABLED"
  | "KILL_SWITCH_ACTIVE"
  | "CONSENT_REQUIRED"
  | "AUTHORIZATION_REQUIRED"
  | "VEHICLE_OFFLINE"
  | "PROVIDER_ERROR";

export type VehicleResult<T> =
  | ({ supported: true } & T)
  | {
      supported: false;
      code: VehicleUnsupportedCode;
      manufacturer: VehicleConnectManufacturer;
      capability: VehicleConnectCapability;
      deniedBy?: GateDeniedReason;
      message: string;
    };

export interface AdapterContext {
  participantId: string;
  connectionId: string | null;
  vehicleId: string | null;
  environment: "production" | "simulation";
  agencyId: string | null;
  requestId: string | null;
  recipientId: string | null;
  incidentConsentVerified?: boolean;
  /** Required for live camera: the incident this request is for. */
  incidentId?: string | null;
  /**
   * Required for live camera: incident-bound, capability-specific consent record. A boolean
   * `incidentConsentVerified` is NOT sufficient for camera access.
   */
  incidentConsent?: unknown;
  region?: string;
  now?: () => Date;
}

export type TeslaCapabilityRegistryMap = Record<VehicleConnectCapability, CapabilityState>;

/** Phase 1 canonical Tesla capability states: all emergency & vehicle APIs remain `pending_manufacturer_approval`. */
export const DEFAULT_TESLA_CAPABILITY_STATES: Readonly<TeslaCapabilityRegistryMap> = {
  accountLinking: "pending_manufacturer_approval",
  vehicleDiscovery: "pending_manufacturer_approval",
  gpsLocation: "pending_manufacturer_approval",
  parkedStatus: "pending_manufacturer_approval",
  fleetTelemetry: "pending_manufacturer_approval",
  liveExteriorVideo: "pending_investigation",
  recordedVideoRetrieval: "pending_investigation",
  multipleCameraAngles: "pending_investigation",
  nativeVehicleNotifications: "unsupported",
  manufacturerAppNotifications: "unsupported",
};

function mapGateReasonToCode(deniedBy: GateDeniedReason): VehicleUnsupportedCode {
  switch (deniedBy) {
    case "KILL_SWITCH_GLOBAL":
    case "KILL_SWITCH_MANUFACTURER":
    case "KILL_SWITCH_AGENCY":
      return "KILL_SWITCH_ACTIVE";
    case "FLAG_TESLA_EMERGENCY_UNAPPROVED":
    case "MANUFACTURER_APPROVAL_RECORD_MISSING":
      return "MANUFACTURER_APPROVAL_REQUIRED";
    case "CAPABILITY_NOT_AVAILABLE":
      return "CAPABILITY_NOT_AVAILABLE";
    default:
      return "FEATURE_DISABLED";
  }
}

export interface TeslaVehicleAdapterDeps {
  getBaseGateContext: () => Omit<
    VehicleConnectGateContext,
    "manufacturer" | "agencyId" | "region" | "capabilityState" | "approvalRecords" | "now"
  >;
  getCapabilityStates?: () => Promise<TeslaCapabilityRegistryMap>;
  getApprovalRecords?: () => Promise<readonly ManufacturerApprovalRecord[]>;
  auditSink: VehicleConnectPlatformAuditSink;
}

export class TeslaVehicleAdapter {
  readonly manufacturer = "tesla" as const;

  constructor(private readonly deps: TeslaVehicleAdapterDeps) {}

  async getCapabilities(): Promise<TeslaCapabilityRegistryMap> {
    if (this.deps.getCapabilityStates) {
      return this.deps.getCapabilityStates();
    }
    return { ...DEFAULT_TESLA_CAPABILITY_STATES };
  }

  private async guardEmergencyCapability<T>(
    ctx: AdapterContext,
    feature: VehicleConnectFeatureGate,
    capability: VehicleConnectCapability,
    requireIncidentConsent: boolean,
    requireIncidentBoundConsent = false,
  ): Promise<VehicleResult<T> | null> {
    const [capabilities, approvalRecords] = await Promise.all([
      this.getCapabilities(),
      this.deps.getApprovalRecords ? this.deps.getApprovalRecords() : Promise.resolve([]),
    ]);

    const capabilityState = capabilities[capability];
    const baseCtx = this.deps.getBaseGateContext();
    const decision = resolveVehicleConnectGate(feature, {
      ...baseCtx,
      manufacturer: "tesla",
      agencyId: ctx.agencyId ?? undefined,
      region: ctx.region ?? "NA",
      capabilityState,
      approvalRecords,
      now: ctx.now ? ctx.now() : new Date(),
    });

    if (!decision.allowed) {
      const code = mapGateReasonToCode(decision.deniedBy);
      await this.deps.auditSink.emit(
        ctx.participantId || "PLATFORM",
        VEHICLE_CONNECT_AUDIT_EVENT_TYPES.VC_TESLA_EMERGENCY_BLOCKED_UNAPPROVED,
        {
          capability,
          deniedBy: decision.deniedBy,
          agencyId: ctx.agencyId,
          requestId: ctx.requestId,
        },
      );
      return {
        supported: false,
        code,
        manufacturer: "tesla",
        capability,
        deniedBy: decision.deniedBy,
        message:
          code === "MANUFACTURER_APPROVAL_REQUIRED"
            ? "Tesla emergency integration is disabled until written manufacturer authorization and dual-control approval are recorded."
            : `Tesla capability '${capability}' is currently disabled (${decision.deniedBy}).`,
      };
    }

    if (requireIncidentBoundConsent) {
      const consentOk =
        !!ctx.incidentId &&
        isIncidentConsentValid(ctx.incidentConsent, {
          participantId: ctx.participantId,
          incidentId: ctx.incidentId,
          capability,
          now: ctx.now ? ctx.now() : new Date(),
        });
      if (!consentOk) {
        return {
          supported: false,
          code: "CONSENT_REQUIRED",
          manufacturer: "tesla",
          capability,
          message:
            "A valid participant consent for this specific incident and capability is required before camera access.",
        };
      }
    } else if (requireIncidentConsent && !ctx.incidentConsentVerified) {
      return {
        supported: false,
        code: "CONSENT_REQUIRED",
        manufacturer: "tesla",
        capability,
        message: "Explicit incident-scoped participant consent is required before accessing vehicle data.",
      };
    }

    return null;
  }

  async getVehicleLocation(ctx: AdapterContext): Promise<
    VehicleResult<{
      latitude: number;
      longitude: number;
      observedAt: string;
      sourceClass: "manufacturer_verified";
    }>
  > {
    const blocked = await this.guardEmergencyCapability<never>(
      ctx,
      "tesla_emergency_location",
      "gpsLocation",
      true,
    );
    if (blocked) return blocked;

    return {
      supported: false,
      code: "CAPABILITY_NOT_AVAILABLE",
      manufacturer: "tesla",
      capability: "gpsLocation",
      message: "Tesla Fleet API live emergency location adapter is scaffolded and awaits Phase 2 activation.",
    };
  }

  async subscribeToTelemetry(
    ctx: AdapterContext,
  ): Promise<VehicleResult<{ telemetrySubscriptionId: string }>> {
    const blocked = await this.guardEmergencyCapability<never>(
      ctx,
      "tesla_telemetry",
      "fleetTelemetry",
      true,
    );
    if (blocked) return blocked;

    return {
      supported: false,
      code: "CAPABILITY_NOT_AVAILABLE",
      manufacturer: "tesla",
      capability: "fleetTelemetry",
      message: "Tesla Fleet Telemetry server integration awaits Phase 2 NLB/Fargate deployment.",
    };
  }

  async requestRecordedFootage(
    ctx: AdapterContext,
  ): Promise<VehicleResult<{ retrievalJobId: string }>> {
    const blocked = await this.guardEmergencyCapability<never>(
      ctx,
      "tesla_recorded_video",
      "recordedVideoRetrieval",
      true,
    );
    if (blocked) return blocked;

    return {
      supported: false,
      code: "CAPABILITY_NOT_SUPPORTED",
      manufacturer: "tesla",
      capability: "recordedVideoRetrieval",
      message: "Direct cloud dashcam retrieval requires verified Tesla API support and approval; use participant manual upload.",
    };
  }

  async requestLiveStream(
    ctx: AdapterContext,
  ): Promise<VehicleResult<{ mediaSessionId: string }>> {
    // Live camera needs ALL of: flags + technical verification + dual-control written approval +
    // capability `available` (gate), AND an incident-bound consent record. Even then there is no
    // Tesla-confirmed interface mapped (see `live_camera_access` in the operation allowlist), so
    // this never makes an outbound call.
    const blocked = await this.guardEmergencyCapability<never>(
      ctx,
      "tesla_live_video",
      "liveExteriorVideo",
      true,
      true,
    );
    if (blocked) return blocked;

    return {
      supported: false,
      code: "CAPABILITY_NOT_SUPPORTED",
      manufacturer: "tesla",
      capability: "liveExteriorVideo",
      message: "Direct third-party live exterior camera streaming requires a Tesla-confirmed supported interface; none is mapped.",
    };
  }
}
