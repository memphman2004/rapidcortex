import { describe, expect, it } from "vitest";
import {
  ALL_FLAGS_OFF,
  DEFAULT_CAPABILITY_REGISTRY,
  VC_FLAG_NAMES,
  VC_SUPERSEDED_FLAG_NAMES,
  parseStrictFlag,
  readVcFlags,
  resolveVcGate,
  type VcCapabilityRegistry,
  type VcFlags,
} from "./index.js";

const allOn = Object.fromEntries(VC_FLAG_NAMES.map((n) => [n, true])) as unknown as VcFlags;

const availableTeslaRegistry: VcCapabilityRegistry = {
  ...DEFAULT_CAPABILITY_REGISTRY,
  tesla: Object.fromEntries(
    Object.keys(DEFAULT_CAPABILITY_REGISTRY.tesla).map((k) => [k, "available"]),
  ),
};

const approval = (over: Record<string, unknown> = {}) => ({
  approvalId: "AP-1",
  manufacturer: "tesla",
  capabilities: ["gpsLocation", "recordedVideoRetrieval", "liveExteriorVideo", "fleetTelemetry", "nativeVehicleNotifications"],
  regions: ["US"],
  emergencyUseAuthorized: true,
  agreementRef: "AGREEMENT-2026-001",
  agreementSha256: "a".repeat(64),
  approvedBy: "founder",
  secondApprover: "counsel",
  approvedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

describe("flag parsing", () => {
  it("defaults every flag OFF when env is empty", () => {
    const flags = readVcFlags({});
    for (const n of VC_FLAG_NAMES) expect(flags[n]).toBe(false);
  });
  it("is strict: only true/1 turn a flag on", () => {
    for (const v of ["", "yes", "on", "enabled", "2", "false", "0", "TRUE ", undefined, null]) {
      const expected = typeof v === "string" && ["true", "1"].includes(v.trim().toLowerCase());
      expect(parseStrictFlag(v as string | undefined)).toBe(expected);
    }
  });
  it("contains exactly the 18 approved names and ignores superseded names", () => {
    expect(VC_FLAG_NAMES).toHaveLength(18);
    const flags = readVcFlags({ TESLA_INTEGRATION_ENABLED: "true", TESLA_NATIVE_NOTIFICATIONS_ENABLED: "true" });
    expect(VC_SUPERSEDED_FLAG_NAMES.every((n) => !(n in flags))).toBe(true);
    expect(Object.values(flags).some(Boolean)).toBe(false);
  });
});

describe("resolveVcGate", () => {
  it("denies everything when the parent flag is off, even if children are on", () => {
    const flags = { ...allOn, VEHICLE_CONNECT_ENABLED: false } as VcFlags;
    expect(resolveVcGate("public_portal", { flags })).toMatchObject({ allowed: false, deniedBy: "FLAG_OFF" });
    expect(resolveVcGate("root", { flags }).allowed).toBe(false);
  });
  it("denies all features with every flag off", () => {
    expect(resolveVcGate("root", { flags: ALL_FLAGS_OFF }).allowed).toBe(false);
    expect(resolveVcGate("tesla_location", { flags: ALL_FLAGS_OFF }).allowed).toBe(false);
  });
  it("registration requires the public portal flag", () => {
    const flags = { ...ALL_FLAGS_OFF, VEHICLE_CONNECT_ENABLED: true, VEHICLE_CONNECT_REGISTRATION_ENABLED: true } as VcFlags;
    expect(resolveVcGate("registration", { flags })).toMatchObject({ deniedBy: "FLAG_OFF", detail: "VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED" });
  });

  it("a flag alone never enables Tesla emergency use: registry + approval are independent requirements", () => {
    const base = { flags: allOn, agencyId: "ag1", agencyEntitled: true, deploymentStage: "prod", region: "US" };
    // default registry: nothing available
    expect(resolveVcGate("tesla_location", { ...base, registry: DEFAULT_CAPABILITY_REGISTRY, approvalRecords: [approval()] })).toMatchObject({
      allowed: false,
      deniedBy: "CAPABILITY_NOT_AVAILABLE",
    });
    // available registry but no approval record
    expect(resolveVcGate("tesla_location", { ...base, registry: availableTeslaRegistry })).toMatchObject({
      allowed: false,
      deniedBy: "MANUFACTURER_APPROVAL_MISSING",
    });
    // everything present
    expect(resolveVcGate("tesla_location", { ...base, registry: availableTeslaRegistry, approvalRecords: [approval()] })).toEqual({ allowed: true });
  });
  it.each([
    ["revoked", { revokedAt: "2026-02-01T00:00:00.000Z" }],
    ["expired", { expiresAt: "2026-01-02T00:00:00.000Z" }],
    ["not emergency authorized", { emergencyUseAuthorized: false }],
    ["single approver (no dual control)", { secondApprover: "founder" }],
    ["wrong region", { regions: ["EU"] }],
    ["capability not covered", { capabilities: ["accountLinking"] }],
  ])("rejects an approval record that is %s", (_name, over) => {
    const decision = resolveVcGate("tesla_location", {
      flags: allOn,
      agencyId: "ag1",
      agencyEntitled: true,
      deploymentStage: "prod",
      region: "US",
      registry: availableTeslaRegistry,
      approvalRecords: [approval(over)],
      now: new Date("2026-06-01T00:00:00.000Z"),
    });
    expect(decision).toMatchObject({ allowed: false, deniedBy: "MANUFACTURER_APPROVAL_MISSING" });
  });
  it("tesla child flags are individually required", () => {
    const ctx = { agencyId: "ag1", agencyEntitled: true, registry: availableTeslaRegistry, approvalRecords: [approval()], region: "US" };
    for (const [feature, flag] of [
      ["tesla_telemetry", "TESLA_TELEMETRY_ENABLED"],
      ["tesla_live_video", "TESLA_LIVE_VIDEO_ENABLED"],
      ["tesla_recorded_video", "TESLA_RECORDED_VIDEO_API_ENABLED"],
      ["tesla_location", "TESLA_EMERGENCY_USE_APPROVED"],
      ["native_notifications", "VEHICLE_CONNECT_NATIVE_NOTIFICATIONS_ENABLED"],
    ] as const) {
      expect(resolveVcGate(feature, { ...ctx, manufacturer: "tesla", flags: allOn }).allowed).toBe(true);
      const off = { ...allOn, [flag]: false } as VcFlags;
      expect(resolveVcGate(feature, { ...ctx, manufacturer: "tesla", flags: off })).toMatchObject({ allowed: false, deniedBy: "FLAG_OFF", detail: flag });
    }
  });
  it("tesla features are denied when VEHICLE_CONNECT_TESLA_ENABLED is off", () => {
    const flags = { ...allOn, VEHICLE_CONNECT_TESLA_ENABLED: false } as VcFlags;
    expect(resolveVcGate("tesla_account_linking", { flags, registry: availableTeslaRegistry }).allowed).toBe(false);
  });

  it("kill switches override every flag", () => {
    const ctx = { flags: allOn, agencyId: "ag1", agencyEntitled: true };
    expect(resolveVcGate("public_portal", { ...ctx, killSwitches: { global: true } })).toMatchObject({ deniedBy: "KILL_SWITCH_GLOBAL" });
    expect(resolveVcGate("tesla_location", { ...ctx, killSwitches: { manufacturers: { tesla: true } } })).toMatchObject({ deniedBy: "KILL_SWITCH_MANUFACTURER" });
    expect(resolveVcGate("recorded_video", { ...ctx, killSwitches: { agencies: { ag1: true } } })).toMatchObject({ deniedBy: "KILL_SWITCH_AGENCY" });
    expect(resolveVcGate("recorded_video", { ...ctx, agencyId: "ag2", killSwitches: { agencies: { ag1: true } } }).allowed).toBe(true);
  });

  it("agency-scoped features deny when entitlement is unknown or negative (fail closed)", () => {
    expect(resolveVcGate("recorded_video", { flags: allOn, agencyId: "ag1" })).toMatchObject({ deniedBy: "AGENCY_NOT_ENTITLED" });
    expect(resolveVcGate("recorded_video", { flags: allOn, agencyId: "ag1", agencyEntitled: false })).toMatchObject({ deniedBy: "AGENCY_NOT_ENTITLED" });
    expect(resolveVcGate("recorded_video", { flags: allOn, agencyEntitled: true })).toMatchObject({ deniedBy: "AGENCY_NOT_ENTITLED" });
    expect(resolveVcGate("recorded_video", { flags: allOn, agencyId: "ag1", agencyEntitled: true }).allowed).toBe(true);
  });

  it("simulation is forbidden on dev (live production), prod, pilot and unknown stages", () => {
    for (const stage of ["dev", "prod", "pilot", "production", "", undefined, "qa"]) {
      expect(resolveVcGate("simulation", { flags: allOn, deploymentStage: stage })).toMatchObject({ deniedBy: "STAGE_FORBIDS_SIMULATION" });
    }
    for (const stage of ["local", "test", "staging"]) {
      expect(resolveVcGate("simulation", { flags: allOn, deploymentStage: stage }).allowed).toBe(true);
    }
    expect(resolveVcGate("simulation", { flags: { ...allOn, VEHICLE_CONNECT_SIMULATION_ENABLED: false } as VcFlags, deploymentStage: "staging" }).allowed).toBe(false);
  });
  it("the mock manufacturer is simulation-only", () => {
    expect(resolveVcGate("recorded_video", { flags: allOn, manufacturer: "mock", deploymentStage: "prod", agencyId: "a", agencyEntitled: true })).toMatchObject({
      deniedBy: "STAGE_FORBIDS_SIMULATION",
    });
  });
});
