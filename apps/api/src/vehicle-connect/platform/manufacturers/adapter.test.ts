import { describe, expect, it } from "vitest";
import { ALL_FLAGS_OFF, DEFAULT_CAPABILITY_REGISTRY, type VehicleConnectFlags, type VehicleConnectGateContext } from "rapid-cortex-shared/vehicle-connect/platform";
import { createPlatformAuditWriter } from "../audit/platformAuditWriter.js";
import { MemoryAuditSink } from "../testing/inMemory.js";
import { DisabledTeslaAdapter, withEnforcement, type AdapterCallContext } from "./adapter.js";
import { MockTeslaAdapter, createAdapterFor } from "./mockTeslaAdapter.js";

const ctx: AdapterCallContext = { participantId: "p1", agencyId: "ag1", correlationId: "vc-corr-00000001" };
const fixtures = { vehicles: [{ vehicleId: "v1", make: "Tesla", model: "Y", year: 2024, lat: 41.9, lon: -91.6 }] };
const flags = (over: Partial<Record<keyof VehicleConnectFlags, boolean>>): VehicleConnectFlags => ({ ...ALL_FLAGS_OFF, ...over });
const gate = (over: Partial<VehicleConnectGateContext>) => async (): Promise<VehicleConnectGateContext> => ({ flags: ALL_FLAGS_OFF, deploymentStage: "staging", agencyId: "ag1", agencyEntitled: true, registry: DEFAULT_CAPABILITY_REGISTRY, ...over });

function setup(adapter = new MockTeslaAdapter(fixtures), g = gate({})) {
  const sink = new MemoryAuditSink();
  const wrapped = withEnforcement(adapter, { gateContext: g, audit: createPlatformAuditWriter({ platformSink: sink }) });
  return { adapter, wrapped, sink };
}

describe("withEnforcement", () => {
  it("denied calls never reach the adapter and are audited (default: all flags off)", async () => {
    const t = setup();
    const r = await t.wrapped.discoverVehicles(ctx);
    expect(r).toMatchObject({ ok: false, reason: "gate_denied" });
    expect(t.adapter.calls).toHaveLength(0);
    expect(t.sink.events).toHaveLength(1);
    expect(t.sink.events[0]?.outcome).toBe("denied");
  });
  it("mock manufacturer works with simulation + parent flags on staging", async () => {
    const t = setup(undefined, gate({ flags: flags({ VEHICLE_CONNECT_ENABLED: true, VEHICLE_CONNECT_SIMULATION_ENABLED: true }) }));
    const r = await t.wrapped.discoverVehicles(ctx);
    expect(r).toMatchObject({ ok: true });
    expect(t.adapter.calls).toEqual(["discoverVehicles"]);
  });
  it("mock manufacturer is denied on dev (live production) even with every flag on", async () => {
    const allOn = flags(Object.fromEntries(Object.keys(ALL_FLAGS_OFF).map((k) => [k, true])));
    const t = setup(undefined, gate({ flags: allOn, deploymentStage: "dev" }));
    expect(await t.wrapped.discoverVehicles(ctx)).toMatchObject({ ok: false, detail: "STAGE_FORBIDS_SIMULATION" });
    expect(t.adapter.calls).toHaveLength(0);
  });
  it("a gate context that cannot be built fails closed", async () => {
    const t = setup(undefined, async () => { throw new Error("db down"); });
    expect(await t.wrapped.discoverVehicles(ctx)).toMatchObject({ ok: false, reason: "gate_denied", detail: "GATE_CONTEXT_UNAVAILABLE" });
  });
  it("Tesla stays unsupported/denied even with all Tesla flags on: registry has nothing available and no approval record exists", async () => {
    const allOn = flags(Object.fromEntries(Object.keys(ALL_FLAGS_OFF).map((k) => [k, true])));
    const tesla = new DisabledTeslaAdapter();
    const t = setup(tesla as never, gate({ flags: allOn, deploymentStage: "staging" }));
    for (const call of [
      () => t.wrapped.discoverVehicles(ctx),
      () => t.wrapped.getVehicleLocation(ctx, "v1"),
      () => t.wrapped.requestRecordedVideo(ctx, "v1"),
      () => t.wrapped.startLiveVideo(ctx, "v1"),
      () => t.wrapped.sendNativeNotification(ctx, "v1", "hi"),
    ]) {
      expect(await call()).toMatchObject({ ok: false, reason: "gate_denied" });
    }
  });
  it("the raw disabled Tesla adapter returns unsupported for everything and has no network dependency", async () => {
    const tesla = new DisabledTeslaAdapter();
    expect(await tesla.discoverVehicles(ctx)).toEqual({ ok: false, reason: "unsupported" });
    expect(await tesla.startLiveVideo(ctx, "v1")).toEqual({ ok: false, reason: "unsupported" });
  });
  it("adapter exceptions become opaque errors", async () => {
    const adapter = new MockTeslaAdapter(fixtures);
    adapter.discoverVehicles = async () => { throw new Error("secret detail"); };
    const t = setup(adapter, gate({ flags: flags({ VEHICLE_CONNECT_ENABLED: true, VEHICLE_CONNECT_SIMULATION_ENABLED: true }) }));
    expect(await t.wrapped.discoverVehicles(ctx)).toEqual({ ok: false, reason: "error" });
  });
});

describe("createAdapterFor", () => {
  it.each(["dev", "prod", "pilot", "something-else", undefined])("refuses the mock adapter on production-class stage %s", (stage) => {
    expect(() => createAdapterFor("mock", { stage, fixtures })).toThrow(/forbidden/);
  });
  it.each(["local", "test", "staging"])("allows the mock adapter on %s", (stage) => {
    expect(createAdapterFor("mock", { stage, fixtures }).manufacturer).toBe("mock");
  });
  it("tesla always resolves to the disabled adapter", () => {
    expect(createAdapterFor("tesla", { stage: "prod" })).toBeInstanceOf(DisabledTeslaAdapter);
  });
});
