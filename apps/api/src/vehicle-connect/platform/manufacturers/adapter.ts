/**
 * Manufacturer adapter framework (Phase 1). Adapters are manufacturer-independent and every operation returns a
 * `VehicleConnectResult`. Unsupported operations return `unsupported` instead of throwing. The enforcement wrapper
 * (`withEnforcement`) is the ONLY way adapters are exposed to services, so flags, kill switches, registry
 * state, agency entitlement and manufacturer approval are checked on every call.
 */
import {
  VC_PLATFORM_AUDIT_EVENT_TYPES,
  resolveVehicleConnectGate,
  type VehicleConnectCapability,
  type VehicleConnectFeature,
  type VehicleConnectGateContext,
  type VehicleConnectManufacturer,
} from "rapid-cortex-shared/vehicle-connect/platform";
import type { PlatformAuditWriter } from "../audit/platformAuditWriter.js";

export type VehicleConnectResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: "unsupported" | "gate_denied" | "error"; detail?: string };

export interface AdapterCallContext {
  participantId: string;
  agencyId?: string;
  correlationId: string;
}

export interface VehicleConnectVehicleSummary {
  vehicleId: string;
  make: string;
  model?: string;
  year?: number;
}
export interface VehicleConnectVehicleLocation {
  lat: number;
  lon: number;
  at: string;
}

/** The raw adapter surface. Implementations perform NO policy checks themselves. */
export interface ManufacturerAdapter {
  readonly manufacturer: VehicleConnectManufacturer;
  discoverVehicles(ctx: AdapterCallContext): Promise<VehicleConnectResult<VehicleConnectVehicleSummary[]>>;
  getVehicleLocation(ctx: AdapterCallContext, vehicleId: string): Promise<VehicleConnectResult<VehicleConnectVehicleLocation>>;
  requestRecordedVideo(ctx: AdapterCallContext, vehicleId: string): Promise<VehicleConnectResult<{ requestRef: string }>>;
  startLiveVideo(ctx: AdapterCallContext, vehicleId: string): Promise<VehicleConnectResult<{ sessionRef: string }>>;
  sendNativeNotification(ctx: AdapterCallContext, vehicleId: string, text: string): Promise<VehicleConnectResult<{ ref: string }>>;
}

const unsupported = <T>(): VehicleConnectResult<T> => ({ ok: false, reason: "unsupported" });

/** Base for adapters that support nothing yet. */
export abstract class UnsupportedAdapter implements ManufacturerAdapter {
  abstract readonly manufacturer: VehicleConnectManufacturer;
  async discoverVehicles(_ctx: AdapterCallContext): Promise<VehicleConnectResult<VehicleConnectVehicleSummary[]>> { return unsupported<VehicleConnectVehicleSummary[]>(); }
  async getVehicleLocation(_ctx: AdapterCallContext, _vehicleId: string): Promise<VehicleConnectResult<VehicleConnectVehicleLocation>> { return unsupported<VehicleConnectVehicleLocation>(); }
  async requestRecordedVideo(_ctx: AdapterCallContext, _vehicleId: string): Promise<VehicleConnectResult<{ requestRef: string }>> { return unsupported<{ requestRef: string }>(); }
  async startLiveVideo(_ctx: AdapterCallContext, _vehicleId: string): Promise<VehicleConnectResult<{ sessionRef: string }>> { return unsupported<{ sessionRef: string }>(); }
  async sendNativeNotification(_ctx: AdapterCallContext, _vehicleId: string, _text: string): Promise<VehicleConnectResult<{ ref: string }>> { return unsupported<{ ref: string }>(); }
}

/**
 * The real Tesla adapter slot is DISABLED in Phase 1: every operation is unsupported and no network call exists.
 * Enabling any Tesla behavior requires written manufacturer authorization, verified interfaces, an approval
 * record and a reviewed change (see go-live gate G-TESLA).
 */
export class DisabledTeslaAdapter extends UnsupportedAdapter {
  readonly manufacturer = "tesla" as const;
}

interface OperationSpec {
  feature: VehicleConnectFeature;
  capability: VehicleConnectCapability;
}
const OPERATIONS: Readonly<Record<"discoverVehicles" | "getVehicleLocation" | "requestRecordedVideo" | "startLiveVideo" | "sendNativeNotification", OperationSpec>> = {
  discoverVehicles: { feature: "tesla_account_linking", capability: "vehicleDiscovery" },
  getVehicleLocation: { feature: "tesla_location", capability: "gpsLocation" },
  requestRecordedVideo: { feature: "tesla_recorded_video", capability: "recordedVideoRetrieval" },
  startLiveVideo: { feature: "tesla_live_video", capability: "liveExteriorVideo" },
  sendNativeNotification: { feature: "native_notifications", capability: "nativeVehicleNotifications" },
};

/** Maps (manufacturer, operation) to the gate feature. The mock manufacturer is gated by simulation, never by Tesla flags. */
function featureFor(manufacturer: VehicleConnectManufacturer, op: keyof typeof OPERATIONS): VehicleConnectFeature {
  if (manufacturer === "mock") return "simulation";
  return OPERATIONS[op].feature;
}

export interface EnforcementDeps {
  /** Builds a fresh gate context for each call (flags, stage, entitlement, registry, approvals, kill switches). */
  gateContext: (ctx: AdapterCallContext) => Promise<VehicleConnectGateContext> | VehicleConnectGateContext;
  audit: PlatformAuditWriter;
}

/** Wraps an adapter so that NO operation reaches it unless the gate allows it. */
export function withEnforcement(adapter: ManufacturerAdapter, deps: EnforcementDeps): ManufacturerAdapter {
  const guarded = async <T>(op: keyof typeof OPERATIONS, ctx: AdapterCallContext, call: () => Promise<VehicleConnectResult<T>>): Promise<VehicleConnectResult<T>> => {
    let gateCtx: VehicleConnectGateContext;
    try {
      gateCtx = await deps.gateContext(ctx);
    } catch {
      return { ok: false, reason: "gate_denied", detail: "GATE_CONTEXT_UNAVAILABLE" };
    }
    const decision = resolveVehicleConnectGate(featureFor(adapter.manufacturer, op), { ...gateCtx, manufacturer: adapter.manufacturer, agencyId: ctx.agencyId ?? gateCtx.agencyId });
    if (!decision.allowed) {
      await deps.audit.record({
        eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.ADMIN_ACTION,
        actor: { type: "system", id: "system:vehicle-connect-enforcement" },
        outcome: "denied",
        correlationId: ctx.correlationId,
        agencyId: ctx.agencyId,
        details: { operation: op, manufacturer: adapter.manufacturer, deniedBy: decision.deniedBy, detail: decision.detail },
      });
      return { ok: false, reason: "gate_denied", detail: decision.deniedBy };
    }
    try {
      return await call();
    } catch {
      return { ok: false, reason: "error" };
    }
  };

  return {
    manufacturer: adapter.manufacturer,
    discoverVehicles: (ctx) => guarded("discoverVehicles", ctx, () => adapter.discoverVehicles(ctx)),
    getVehicleLocation: (ctx, vehicleId) => guarded("getVehicleLocation", ctx, () => adapter.getVehicleLocation(ctx, vehicleId)),
    requestRecordedVideo: (ctx, vehicleId) => guarded("requestRecordedVideo", ctx, () => adapter.requestRecordedVideo(ctx, vehicleId)),
    startLiveVideo: (ctx, vehicleId) => guarded("startLiveVideo", ctx, () => adapter.startLiveVideo(ctx, vehicleId)),
    sendNativeNotification: (ctx, vehicleId, text) => guarded("sendNativeNotification", ctx, () => adapter.sendNativeNotification(ctx, vehicleId, text)),
  };
}
