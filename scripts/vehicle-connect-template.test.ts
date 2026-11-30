/**
 * Static safeguards for infra/nested/stack-app-sam-vehicle-connect.yaml. These assert the isolation and
 * fail-closed properties we promised, without deploying anything.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as yaml from "js-yaml";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const templatePath = resolve(here, "../infra/nested/stack-app-sam-vehicle-connect.yaml");
const text = readFileSync(templatePath, "utf8");

// Minimal CloudFormation short-form tag support: keep as { "<Tag>": value }.
const tags = ["Ref", "Sub", "GetAtt", "If", "Equals", "Not", "Join", "Select", "Split", "FindInMap", "ImportValue", "And", "Or"];
const types = tags.flatMap((tag) =>
  (["scalar", "sequence", "mapping"] as const).map((kind) => new yaml.Type(`!${tag}`, { kind, construct: (data: unknown) => ({ [tag]: data }) })),
);
const schema = yaml.DEFAULT_SCHEMA.extend(types);
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const tpl = yaml.load(text, { schema }) as Json;
const resources = tpl.Resources as Record<string, Json>;

const dumped = (v: unknown) => JSON.stringify(v);

describe("vehicle connect staging template", () => {
  it("can only be deployed to staging", () => {
    expect(tpl.Parameters.DeploymentStage.AllowedValues).toEqual(["staging"]);
    expect(tpl.Parameters.ParticipantPortalOrigin.AllowedValues).toEqual(["https://connect-staging.nexcortiq.us"]);
    expect(text).not.toMatch(/connect-dev\.nexcortiq\.us/);
  });

  it("is not wired into the parent template", () => {
    const parent = readFileSync(resolve(here, "../infra/template.yaml"), "utf8");
    expect(parent).not.toContain("stack-app-sam-vehicle-connect");
  });

  it("pins every Tesla / live / native / SMS flag to false and defaults the rest to false", () => {
    const pinned = ["VcSmsEnabled", "VcLiveVideoEnabled", "VcManufacturerLocationEnabled", "VcNativeNotificationsEnabled", "VcTeslaEnabled", "TeslaEmergencyUseApproved", "TeslaTelemetryEnabled", "TeslaLiveVideoEnabled", "TeslaRecordedVideoApiEnabled"];
    for (const name of pinned) expect(tpl.Parameters[name].AllowedValues).toEqual(["false"]);
    for (const [name, p] of Object.entries<Json>(tpl.Parameters)) {
      if (/^(Vc|Tesla)/.test(name)) expect(p.Default, name).toBe("false");
    }
    expect(tpl.Parameters.EnableEvidenceObjectLockGovernance.Default).toBe("false");
  });

  it("exports exactly the 18 approved flag names to functions", () => {
    const env = tpl.Globals.Function.Environment.Variables as Record<string, unknown>;
    const flagNames = Object.keys(env).filter((k) => /^(VEHICLE_CONNECT_|TESLA_)/.test(k));
    expect(flagNames.sort()).toEqual(
      [
        "VEHICLE_CONNECT_ENABLED", "VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED", "VEHICLE_CONNECT_SIMULATION_ENABLED", "VEHICLE_CONNECT_REGISTRATION_ENABLED",
        "VEHICLE_CONNECT_SMS_ENABLED", "VEHICLE_CONNECT_EMAIL_ENABLED", "VEHICLE_CONNECT_PWA_ENABLED", "VEHICLE_CONNECT_MANUAL_UPLOAD_ENABLED",
        "VEHICLE_CONNECT_RECORDED_VIDEO_ENABLED", "VEHICLE_CONNECT_LIVE_VIDEO_ENABLED", "VEHICLE_CONNECT_RESPONDER_SHARING_ENABLED",
        "VEHICLE_CONNECT_MANUFACTURER_LOCATION_ENABLED", "VEHICLE_CONNECT_NATIVE_NOTIFICATIONS_ENABLED", "VEHICLE_CONNECT_TESLA_ENABLED",
        "TESLA_EMERGENCY_USE_APPROVED", "TESLA_TELEMETRY_ENABLED", "TESLA_LIVE_VIDEO_ENABLED", "TESLA_RECORDED_VIDEO_API_ENABLED",
      ].sort(),
    );
  });

  it("retains every table and bucket, and never applies TTL to evidence-bearing or audit tables", () => {
    for (const [id, r] of Object.entries(resources)) {
      if (r.Type === "AWS::DynamoDB::Table" || r.Type === "AWS::S3::Bucket") {
        expect(r.DeletionPolicy, id).toBe("Retain");
        expect(r.UpdateReplacePolicy, id).toBe("Retain");
      }
    }
    for (const id of ["MediaTable", "PlatformAuditTable", "ConsentsTable", "RetentionLedgerTable", "ParticipantsTable"]) {
      expect(resources[id].Properties.TimeToLiveSpecification, id).toBeUndefined();
    }
  });

  it("applies Object Lock only to the evidence bucket (conditionally) with no default retention and no expiration", () => {
    for (const [id, r] of Object.entries(resources)) {
      if (r.Type !== "AWS::S3::Bucket") continue;
      if (id === "EvidenceBucket") {
        expect(r.Properties.ObjectLockEnabled).toBeDefined();
        expect(r.Properties.ObjectLockConfiguration).toBeUndefined();
        expect(r.Properties.LifecycleConfiguration).toBeUndefined();
        expect(r.Properties.VersioningConfiguration.Status).toBe("Enabled");
      } else {
        expect(r.Properties.ObjectLockEnabled, id).toBeUndefined();
      }
    }
  });

  it("only the break-glass role may bypass Governance retention", () => {
    const holders = Object.entries(resources).filter(([, r]) => dumped(r).includes("s3:BypassGovernanceRetention") && r.Type === "AWS::IAM::Role").map(([id]) => id);
    expect(holders).toEqual(["BreakGlassEvidenceRole"]);
    expect(dumped(resources.EvidenceBucketPolicy)).toContain("DenyGovernanceBypassExceptBreakGlass");
    // The boundary denies bypass for every service role.
    const boundary = dumped(resources.VcPermissionBoundary);
    expect(boundary).toContain("NeverBypassGovernance");
    // Every non-break-glass role carries the boundary.
    for (const [id, r] of Object.entries(resources)) {
      if (r.Type === "AWS::IAM::Role" && id !== "BreakGlassEvidenceRole" && id !== "GuardDutyMalwareRole") {
        expect(r.Properties.PermissionsBoundary, id).toEqual({ Ref: "VcPermissionBoundary" });
      }
    }
  });

  it("break-glass requires MFA", () => {
    expect(dumped(resources.BreakGlassEvidenceRole.Properties.AssumeRolePolicyDocument)).toContain("aws:MultiFactorAuthPresent");
  });

  it("agency role cannot reach participant, vehicle, consent, opt-out or secrets; participant role cannot reach agency data or media", () => {
    const agency = dumped(resources.AgencyApiRole.Properties.Policies);
    for (const t of ["ParticipantsTable", "VehiclesTable", "ConsentsTable", "OptOutsTable", "secretsmanager"]) expect(agency, t).not.toContain(t);
    const participant = dumped(resources.ParticipantApiRole.Properties.Policies);
    for (const t of ["RequestsTable", "MediaTable", "IngestBucket", "EvidenceBucket", "secretsmanager", "AgencyAddonTableName"]) expect(participant, t).not.toContain(t);
  });

  it("no Vehicle Connect role can send messages; boundary explicitly denies messaging APIs", () => {
    for (const [id, r] of Object.entries(resources)) {
      if (r.Type !== "AWS::IAM::Role") continue;
      const policy = dumped(r.Properties.Policies ?? []);
      expect(policy, id).not.toMatch(/sms-voice:|mobiletargeting:|sns:Publish|ses:Send/);
    }
    expect(dumped(resources.VcPermissionBoundary)).toContain("NeverSendMessagesOrTouchExistingMessaging");
  });

  it("no Allow statement uses a bare '*' resource", () => {
    const offenders: string[] = [];
    for (const [id, r] of Object.entries(resources)) {
      if (r.Type !== "AWS::IAM::Role" && r.Type !== "AWS::IAM::ManagedPolicy") continue;
      const docs: Json[] = [];
      for (const p of r.Properties.Policies ?? []) docs.push(p.PolicyDocument);
      if (r.Properties.PolicyDocument) docs.push(r.Properties.PolicyDocument);
      for (const d of docs) {
        for (const stmt of d.Statement as Json[]) {
          const items = Array.isArray(stmt) ? stmt : [stmt];
          for (const s of items) {
            const flat = JSON.stringify(s);
            if (s?.Effect === "Allow" && /"Resource":"\*"/.test(flat)) offenders.push(`${id}:${s.Sid ?? "?"}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("agency route is more specific than the Vision catch-all, authorized, and on the existing HttpApi", () => {
    const route = resources.RouteVehicleConnectAgency.Properties;
    expect(route.RouteKey).toBe("ANY /api/vision/vehicle-connect/{proxy+}");
    expect(route.AuthorizationType).toBe("JWT");
    expect(route.AuthorizerId).toEqual({ Ref: "HttpApiJwtAuthorizerId" });
    expect(tpl.Parameters.HttpApiJwtAuthorizerId.Default).toBeUndefined();
    expect(route.ApiId).toEqual({ Ref: "HttpApiId" });
  });

  it("participant API is a separate HttpApi with its own authorizer and a single CORS origin", () => {
    const api = resources.ParticipantHttpApi.Properties;
    expect(api.Auth.DefaultAuthorizer).toBe("ParticipantJwtAuthorizer");
    expect(api.CorsConfiguration.AllowOrigins).toEqual([{ Ref: "ParticipantPortalOrigin" }]);
    expect(dumped(api.Auth)).toContain("ParticipantUserPoolClient");
    expect(dumped(api.Auth)).not.toContain("HttpApiJwtAuthorizerId");
  });

  it("scheduled and event-driven triggers ship disabled", () => {
    expect(resources.RetentionPurgeFunction.Properties.Events.Daily.Properties.State).toBe("DISABLED");
    expect(resources.GuardDutyScanResultRule.Properties.State).toBe("DISABLED");
    expect(resources.RetentionPurgeFunction.Properties.Environment.Variables.VC_RETENTION_DRY_RUN).toBe("true");
  });

  it("GuardDuty scanning targets the ingest bucket only", () => {
    const plan = resources.IngestMalwareProtectionPlan.Properties;
    expect(plan.ProtectedResource.S3Bucket.BucketName).toEqual({ Ref: "IngestBucket" });
  });

  it("does not add participant tables to any existing shard policy", () => {
    expect(dumped(tpl)).not.toMatch(/AppManagedPolicyDynamoLambdaCrudShard/);
  });
});
