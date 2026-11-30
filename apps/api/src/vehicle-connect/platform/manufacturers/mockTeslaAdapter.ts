/**
 * Mock Tesla adapter. SIMULATION ONLY. It never contacts any network and fabricates data from fixtures.
 * It is registered under the `mock` manufacturer so no Tesla flag, registry state or approval is implied.
 * `createAdapterFor` refuses to construct it on production-class stages.
 */
import { classifyStage, type VehicleConnectManufacturer } from "rapid-cortex-shared/vehicle-connect/platform";
import {
  DisabledTeslaAdapter,
  UnsupportedAdapter,
  type AdapterCallContext,
  type ManufacturerAdapter,
  type VehicleConnectResult,
  type VehicleConnectVehicleLocation,
  type VehicleConnectVehicleSummary,
} from "./adapter.js";

export interface MockTeslaFixtures {
  vehicles: Array<VehicleConnectVehicleSummary & { lat: number; lon: number }>;
}

export class MockTeslaAdapter extends UnsupportedAdapter {
  readonly manufacturer = "mock" as const;
  readonly calls: string[] = [];
  constructor(private readonly fixtures: MockTeslaFixtures, private readonly clockIso: () => string = () => new Date().toISOString()) {
    super();
  }
  async discoverVehicles(_ctx: AdapterCallContext): Promise<VehicleConnectResult<VehicleConnectVehicleSummary[]>> {
    this.calls.push("discoverVehicles");
    return { ok: true, value: this.fixtures.vehicles.map(({ vehicleId, make, model, year }) => ({ vehicleId, make, model, year })) };
  }
  async getVehicleLocation(_ctx: AdapterCallContext, vehicleId: string): Promise<VehicleConnectResult<VehicleConnectVehicleLocation>> {
    this.calls.push("getVehicleLocation");
    const v = this.fixtures.vehicles.find((x) => x.vehicleId === vehicleId);
    return v ? { ok: true, value: { lat: v.lat, lon: v.lon, at: this.clockIso() } } : { ok: false, reason: "error", detail: "UNKNOWN_VEHICLE" };
  }
  async requestRecordedVideo(_ctx: AdapterCallContext, _vehicleId: string): Promise<VehicleConnectResult<{ requestRef: string }>> {
    this.calls.push("requestRecordedVideo");
    return { ok: true, value: { requestRef: "mock-recorded-request" } };
  }
  async sendNativeNotification(_ctx: AdapterCallContext, _vehicleId: string, _text: string): Promise<VehicleConnectResult<{ ref: string }>> {
    this.calls.push("sendNativeNotification");
    return { ok: true, value: { ref: "mock-native-notification" } };
  }
}

/** Factory with the stage safeguard: mock adapters cannot exist on dev (live production), prod, pilot or unknown stages. */
export function createAdapterFor(manufacturer: VehicleConnectManufacturer, params: { stage: string | undefined; fixtures?: MockTeslaFixtures }): ManufacturerAdapter {
  if (manufacturer === "mock") {
    if (!classifyStage(params.stage).simulationPermitted) {
      throw new Error("Mock manufacturer adapter is forbidden on production-class stages");
    }
    return new MockTeslaAdapter(params.fixtures ?? { vehicles: [] });
  }
  if (manufacturer === "tesla") return new DisabledTeslaAdapter();
  // "manual" has no manufacturer API: nothing to call.
  return new (class extends UnsupportedAdapter { readonly manufacturer = "manual" as const; })();
}
