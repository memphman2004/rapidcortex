/**
 * Vehicle Connect environment safeguards (Phase 1, decision §1).
 *
 * Hostnames:
 *   production  `connect.nexcortiq.us`
 *   staging     `connect-staging.nexcortiq.us`
 *   `connect-dev.nexcortiq.us` is FORBIDDEN.
 *
 * In this repository `DeploymentStage=dev` is LIVE PRODUCTION. Unknown stages are treated as
 * production-class (fail closed).
 */

export const VC_PRODUCTION_HOST = "connect.nexcortiq.us" as const;
export const VC_STAGING_HOST = "connect-staging.nexcortiq.us" as const;
export const VC_FORBIDDEN_HOSTS = ["connect-dev.nexcortiq.us"] as const;

export type VehicleConnectStage = "local" | "test" | "staging" | "dev" | "prod" | "pilot";

const NON_PRODUCTION_STAGES: ReadonlySet<string> = new Set(["local", "test", "staging"]);

export interface VehicleConnectStageClassification {
  stage: string;
  /** True for dev (live production), prod, pilot and every unknown value. */
  productionClass: boolean;
  /** True only for local, test and staging. */
  simulationPermitted: boolean;
}

export function classifyStage(rawStage: string | undefined | null): VehicleConnectStageClassification {
  const stage = (rawStage ?? "").trim().toLowerCase();
  const isNonProd = NON_PRODUCTION_STAGES.has(stage);
  return { stage, productionClass: !isNonProd, simulationPermitted: isNonProd };
}

export function expectedHostForStage(rawStage: string | undefined | null): string | null {
  const stage = (rawStage ?? "").trim().toLowerCase();
  if (stage === "staging") return VC_STAGING_HOST;
  if (stage === "prod" || stage === "pilot" || stage === "dev") return VC_PRODUCTION_HOST;
  return null;
}

/** Explicit, human-issued approval reference required for any production-class deployment. */
export const VC_PRODUCTION_APPROVAL_PATTERN = /^VC-PROD-APPROVAL-\d{4}-\d{2}-\d{2}-[A-Z0-9]{6,}$/;

export interface VehicleConnectEnvironmentCheckInput {
  stage: string | undefined;
  /** Public hostname the deployment will serve. */
  host?: string;
  /** True when any mock notification / mock manufacturer / mock scanner provider is configured. */
  usesMockProviders: boolean;
  /** True when simulated incidents, vehicles or synthetic media are enabled. */
  usesSimulatedData: boolean;
  /** Human approval reference (production-class only). */
  productionApprovalId?: string;
  /** Names of resources (tables, buckets, secrets) the deployment targets. */
  resourceNames?: readonly string[];
}

export type VehicleConnectEnvironmentCheckResult =
  | { ok: true; classification: VehicleConnectStageClassification }
  | { ok: false; classification: VehicleConnectStageClassification; violations: string[] };

/**
 * Evaluates deployment/runtime safeguards. Returns every violation so operators see the whole picture.
 */
export function checkVehicleConnectEnvironment(input: VehicleConnectEnvironmentCheckInput): VehicleConnectEnvironmentCheckResult {
  const classification = classifyStage(input.stage);
  const violations: string[] = [];
  const host = input.host?.trim().toLowerCase();

  if (!classification.stage) {
    violations.push("STAGE_MISSING: deployment stage is not set");
  }
  if (host && (VC_FORBIDDEN_HOSTS as readonly string[]).includes(host)) {
    violations.push(`FORBIDDEN_HOST: ${host} must not be used`);
  }
  const expectedHost = expectedHostForStage(input.stage);
  if (host && expectedHost && host !== expectedHost) {
    violations.push(`HOST_STAGE_MISMATCH: stage "${classification.stage}" must serve ${expectedHost}, got ${host}`);
  }
  if (classification.productionClass) {
    if (input.usesMockProviders) {
      violations.push("MOCK_PROVIDERS_IN_PRODUCTION_CLASS: mock providers are forbidden on dev/prod/pilot/unknown stages");
    }
    if (input.usesSimulatedData) {
      violations.push("SIMULATED_DATA_IN_PRODUCTION_CLASS: simulated incidents/vehicles/media are forbidden on dev/prod/pilot/unknown stages");
    }
    if (!input.productionApprovalId || !VC_PRODUCTION_APPROVAL_PATTERN.test(input.productionApprovalId)) {
      violations.push("PRODUCTION_APPROVAL_MISSING: production-class deployment requires a valid VC-PROD-APPROVAL-YYYY-MM-DD-XXXXXX reference");
    }
  }
  if (classification.stage === "staging" && input.resourceNames) {
    for (const name of input.resourceNames) {
      const lower = name.toLowerCase();
      if (/(^|[-/_])(prod|dev|pilot)([-/_]|$)/.test(lower) && !/staging/.test(lower)) {
        violations.push(`STAGING_TARGETS_PRODUCTION_RESOURCE: ${name}`);
      }
    }
  }

  return violations.length === 0
    ? { ok: true, classification }
    : { ok: false, classification, violations };
}

/** Throws on any violation. Call at Lambda cold start and in deploy tooling. */
export function assertVehicleConnectEnvironment(input: VehicleConnectEnvironmentCheckInput): VehicleConnectStageClassification {
  const result = checkVehicleConnectEnvironment(input);
  if (!result.ok) {
    throw new Error(`Vehicle Connect environment safeguard failed: ${result.violations.join("; ")}`);
  }
  return result.classification;
}
