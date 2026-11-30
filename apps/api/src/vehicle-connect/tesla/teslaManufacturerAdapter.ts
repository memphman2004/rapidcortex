/**
 * Tesla implementation of the platform `ManufacturerAdapter` contract.
 *
 * It extends `UnsupportedAdapter`, so everything not explicitly implemented (recorded video retrieval, live
 * video, native notifications) returns `unsupported` with ZERO network activity. The only two implemented
 * operations, `discoverVehicles` and `getVehicleLocation`, delegate to `TeslaFleetOperationExecutor`, the
 * exclusive Fleet API execution path. This class contains no fetch call, URL, or Tesla endpoint of its own.
 *
 * Like every adapter it must be exposed to services only through `withEnforcement(...)`.
 */
import { z } from "zod";
import {
  UnsupportedAdapter,
  type AdapterCallContext,
  type VehicleConnectResult,
  type VehicleConnectVehicleLocation,
  type VehicleConnectVehicleSummary,
} from "../platform/manufacturers/adapter.js";
import type { TeslaFleetOperationExecutor, TeslaOperationContext, TeslaOperationFailureCode } from "./teslaOperationExecutor.js";

/** Extra per-call context the Tesla operations need. Absent fields make the executor fail closed. */
export interface TeslaAdapterCallContext extends AdapterCallContext {
  agencyEntitled?: boolean;
  incidentId?: string;
  incidentConsent?: unknown;
  purposeConsentRecords?: readonly unknown[];
  region?: string;
}

const GATE_DENIED: ReadonlySet<TeslaOperationFailureCode> = new Set([
  "FEATURE_DISABLED",
  "CAPABILITY_NOT_AVAILABLE",
  "MANUFACTURER_APPROVAL_REQUIRED",
  "CONSENT_REQUIRED",
  "CAMERA_NOT_AUTHORIZED",
  "EXTERNAL_HTTP_DISABLED",
  "SCOPE_NOT_GRANTED",
  "CONNECTION_UNAVAILABLE",
  "RATE_LIMITED",
]);
const UNSUPPORTED: ReadonlySet<TeslaOperationFailureCode> = new Set(["INTERFACE_NOT_VERIFIED", "OPERATION_NOT_ALLOWED", "COMMAND_PROHIBITED"]);

function mapFailure<T>(code: TeslaOperationFailureCode): VehicleConnectResult<T> {
  if (UNSUPPORTED.has(code)) return { ok: false, reason: "unsupported", detail: code };
  if (GATE_DENIED.has(code)) return { ok: false, reason: "gate_denied", detail: code };
  return { ok: false, reason: "error", detail: code };
}

// Response shapes follow Tesla's published Fleet API reference but are UNVERIFIED against live Tesla
// (no approved developer application yet); they are exercised with simulated fixtures only.
const vehicleListSchema = z.object({
  response: z.array(z.object({ id: z.union([z.number(), z.string()]).optional(), vin: z.string().optional(), display_name: z.string().optional() }).passthrough()),
});
const locationSchema = z.object({
  response: z.object({
    drive_state: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), gps_as_of: z.number().optional(), timestamp: z.number().optional() }).passthrough(),
  }).passthrough(),
});

export class TeslaManufacturerAdapter extends UnsupportedAdapter {
  readonly manufacturer = "tesla" as const;

  constructor(private readonly executor: Pick<TeslaFleetOperationExecutor, "execute">) {
    super();
  }

  private toExecutorContext(ctx: AdapterCallContext): TeslaOperationContext {
    const c = ctx as TeslaAdapterCallContext;
    return {
      participantId: c.participantId,
      agencyId: c.agencyId ?? null,
      agencyEntitled: c.agencyEntitled,
      incidentId: c.incidentId ?? null,
      requestId: c.correlationId,
      region: c.region,
      incidentConsent: c.incidentConsent,
      purposeConsentRecords: c.purposeConsentRecords,
    };
  }

  override async discoverVehicles(ctx: AdapterCallContext): Promise<VehicleConnectResult<VehicleConnectVehicleSummary[]>> {
    const result = await this.executor.execute("list_vehicles", {}, this.toExecutorContext(ctx));
    if (!result.ok) return mapFailure(result.code);
    const parsed = vehicleListSchema.safeParse(result.data);
    if (!parsed.success) return { ok: false, reason: "error", detail: "UNEXPECTED_RESPONSE_SHAPE" };
    const value: VehicleConnectVehicleSummary[] = [];
    for (const v of parsed.data.response) {
      const vehicleId = v.vin ?? (v.id !== undefined ? String(v.id) : undefined);
      if (vehicleId && /^[A-Za-z0-9]{1,32}$/.test(vehicleId)) value.push({ vehicleId, make: "Tesla" });
    }
    return { ok: true, value };
  }

  override async getVehicleLocation(ctx: AdapterCallContext, vehicleId: string): Promise<VehicleConnectResult<VehicleConnectVehicleLocation>> {
    const result = await this.executor.execute("get_vehicle_location", { vehicleId }, this.toExecutorContext(ctx));
    if (!result.ok) return mapFailure(result.code);
    const parsed = locationSchema.safeParse(result.data);
    if (!parsed.success) return { ok: false, reason: "error", detail: "UNEXPECTED_RESPONSE_SHAPE" };
    const d = parsed.data.response.drive_state;
    const atMs = d.gps_as_of !== undefined ? d.gps_as_of * 1000 : d.timestamp;
    if (atMs === undefined || !Number.isFinite(atMs)) return { ok: false, reason: "error", detail: "LOCATION_TIMESTAMP_MISSING" };
    return { ok: true, value: { lat: d.latitude, lon: d.longitude, at: new Date(atMs).toISOString() } };
  }
}
