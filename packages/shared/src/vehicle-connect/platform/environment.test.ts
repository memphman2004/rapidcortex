import { describe, expect, it } from "vitest";
import {
  VC_PRODUCTION_HOST,
  VC_STAGING_HOST,
  assertVehicleConnectEnvironment,
  checkVehicleConnectEnvironment,
  classifyStage,
} from "./index.js";

const approval = "VC-PROD-APPROVAL-2026-12-01-ABC123";

describe("classifyStage", () => {
  it("treats dev as live production and unknown stages as production-class", () => {
    for (const s of ["dev", "prod", "pilot", "", "weird", undefined]) {
      expect(classifyStage(s).productionClass).toBe(true);
      expect(classifyStage(s).simulationPermitted).toBe(false);
    }
    for (const s of ["local", "test", "staging"]) expect(classifyStage(s).simulationPermitted).toBe(true);
  });
});

describe("environment safeguards", () => {
  it("accepts staging with mock providers on the staging host", () => {
    expect(checkVehicleConnectEnvironment({ stage: "staging", host: VC_STAGING_HOST, usesMockProviders: true, usesSimulatedData: true }).ok).toBe(true);
  });
  it("forbids connect-dev.nexcortiq.us everywhere", () => {
    const r = checkVehicleConnectEnvironment({ stage: "staging", host: "connect-dev.nexcortiq.us", usesMockProviders: false, usesSimulatedData: false });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.violations.join()).toContain("FORBIDDEN_HOST");
  });
  it("blocks mock providers and simulated data on production-class stages", () => {
    for (const stage of ["dev", "prod", "pilot"]) {
      const r = checkVehicleConnectEnvironment({ stage, host: VC_PRODUCTION_HOST, usesMockProviders: true, usesSimulatedData: true, productionApprovalId: approval });
      expect(r.ok).toBe(false);
      const text = !r.ok ? r.violations.join() : "";
      expect(text).toContain("MOCK_PROVIDERS_IN_PRODUCTION_CLASS");
      expect(text).toContain("SIMULATED_DATA_IN_PRODUCTION_CLASS");
    }
  });
  it("requires an explicit approval reference for production-class deployments", () => {
    expect(checkVehicleConnectEnvironment({ stage: "prod", host: VC_PRODUCTION_HOST, usesMockProviders: false, usesSimulatedData: false }).ok).toBe(false);
    expect(checkVehicleConnectEnvironment({ stage: "prod", host: VC_PRODUCTION_HOST, usesMockProviders: false, usesSimulatedData: false, productionApprovalId: "approved" }).ok).toBe(false);
    expect(checkVehicleConnectEnvironment({ stage: "prod", host: VC_PRODUCTION_HOST, usesMockProviders: false, usesSimulatedData: false, productionApprovalId: approval }).ok).toBe(true);
  });
  it("rejects host/stage mismatches and staging pointed at production resources", () => {
    expect(checkVehicleConnectEnvironment({ stage: "staging", host: VC_PRODUCTION_HOST, usesMockProviders: true, usesSimulatedData: true }).ok).toBe(false);
    const r = checkVehicleConnectEnvironment({
      stage: "staging",
      host: VC_STAGING_HOST,
      usesMockProviders: true,
      usesSimulatedData: true,
      resourceNames: ["rapid-cortex-vc-participants-staging", "rapid-cortex-vc-evidence-prod-123"],
    });
    expect(!r.ok && r.violations.join()).toContain("STAGING_TARGETS_PRODUCTION_RESOURCE");
  });
  it("assert throws with all violations", () => {
    expect(() => assertVehicleConnectEnvironment({ stage: undefined, usesMockProviders: false, usesSimulatedData: false })).toThrow(/STAGE_MISSING/);
  });
});
