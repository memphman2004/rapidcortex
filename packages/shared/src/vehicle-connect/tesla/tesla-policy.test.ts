import { describe, expect, it } from "vitest";
import {
  DEFAULT_CAPABILITY_REGISTRY,
  isIncidentConsentValid,
  readVehicleConnectFlags,
  resolveVehicleConnectGate,
  type VehicleConnectCapabilityRegistry,
} from "../platform/index.js";
import {
  CAMERA_AUTHORIZATION_LAYERS,
  TESLA_CAMERA_STEP_UP_WORKFLOW_APPROVED,
  TESLA_HTTP_LIMITS,
  TeslaNetworkPolicyError,
  assertAllowedTeslaUrl,
  determineGrantedScopes,
  evaluateGrantedScopes,
  evaluateLiveCameraAuthorization,
  isAllowedTeslaUrl,
  readScopesFromAccessToken,
  resolveTeslaAuthorizationScopes,
  TESLA_DEFAULT_PARTICIPANT_SCOPES,
  type CameraAuthorizationInput,
} from "./index.js";

const NOW = new Date("2026-11-29T22:00:00.000Z");
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (claims: Record<string, unknown>) => `${b64({ alg: "none" })}.${b64(claims)}.sig`;
const APPROVED = ["openid", "offline_access", "vehicle_device_data", "vehicle_location"];

describe("granted-scope evaluation (fail closed)", () => {
  it("accepts exactly the approved set", () => {
    expect(evaluateGrantedScopes(APPROVED)).toEqual({ ok: true, scopes: APPROVED });
  });
  it("tolerates benign identity scopes but never persists them", () => {
    expect(evaluateGrantedScopes([...APPROVED, "email", "profile", "ou_code"])).toEqual({ ok: true, scopes: APPROVED });
  });
  it.each(["vehicle_cmds", "vehicle_charging_cmds", "energy_cmds", "energy_device_data", "user_data"])("forbids %s", (s) => {
    expect(evaluateGrantedScopes([...APPROVED, s])).toEqual({ ok: false, reason: "forbidden_scope", offending: [s] });
  });
  it("forbidden wins over unexpected", () => {
    expect(evaluateGrantedScopes([...APPROVED, "zzz", "vehicle_cmds"])).toMatchObject({ reason: "forbidden_scope" });
  });
  it("flags unexpected additions and missing requirements", () => {
    expect(evaluateGrantedScopes([...APPROVED, "new_scope"])).toEqual({ ok: false, reason: "unexpected_scope", offending: ["new_scope"] });
    expect(evaluateGrantedScopes(["openid", "offline_access", "vehicle_device_data"])).toEqual({
      ok: false,
      reason: "missing_required_scope",
      offending: ["vehicle_location"],
    });
    expect(evaluateGrantedScopes([])).toMatchObject({ ok: false, reason: "missing_required_scope" });
  });
});

describe("scope discovery from the access token", () => {
  it("reads scp as array or string and falls back to scope", () => {
    expect(readScopesFromAccessToken(jwt({ scp: ["a", "b", "a"] }))).toEqual(["a", "b"]);
    expect(readScopesFromAccessToken(jwt({ scp: "a b" }))).toEqual(["a", "b"]);
    expect(readScopesFromAccessToken(jwt({ scope: "a b" }))).toEqual(["a", "b"]);
  });
  it("returns null for opaque, malformed or claim-less tokens", () => {
    expect(readScopesFromAccessToken("opaque")).toBeNull();
    expect(readScopesFromAccessToken("a.b.c")).toBeNull();
    expect(readScopesFromAccessToken(jwt({ sub: "x" }))).toBeNull();
    expect(readScopesFromAccessToken(jwt({ scp: [1, 2] }))).toBeNull();
  });
  it("judges the union of token claim and response body; null when neither is available", () => {
    expect(determineGrantedScopes({ accessToken: jwt({ scp: APPROVED }), responseScope: undefined })).toEqual(APPROVED);
    const union = determineGrantedScopes({ accessToken: jwt({ scp: APPROVED }), responseScope: "vehicle_cmds" });
    expect(union).toContain("vehicle_cmds");
    expect(determineGrantedScopes({ accessToken: "opaque", responseScope: undefined })).toBeNull();
    expect(determineGrantedScopes({ accessToken: "opaque", responseScope: APPROVED.join(" ") })).toEqual(APPROVED);
  });
});

describe("authorization scope resolution", () => {
  it("never yields vehicle_cmds at enrollment and keeps the camera step-up closed", () => {
    expect(TESLA_CAMERA_STEP_UP_WORKFLOW_APPROVED).toBe(false);
    expect(() =>
      resolveTeslaAuthorizationScopes({ purpose: "enrollment", configuredScopes: [...TESLA_DEFAULT_PARTICIPANT_SCOPES, "vehicle_cmds"], cameraScopeGateOpen: true }),
    ).toThrow();
    expect(() =>
      resolveTeslaAuthorizationScopes({ purpose: "camera_scope_elevation", configuredScopes: [...TESLA_DEFAULT_PARTICIPANT_SCOPES], cameraScopeGateOpen: true }),
    ).toThrow();
    expect(
      resolveTeslaAuthorizationScopes({ purpose: "camera_scope_elevation", configuredScopes: [...TESLA_DEFAULT_PARTICIPANT_SCOPES], cameraScopeGateOpen: true, stepUpWorkflowApproved: true }),
    ).toContain("vehicle_cmds");
  });
});

describe("network destination policy", () => {
  const ok: Array<[string, Parameters<typeof assertAllowedTeslaUrl>[1]]> = [
    ["https://auth.tesla.com/oauth2/v3/authorize", "authorize"],
    ["https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token", "token"],
    ["https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token", "partner_token"],
    ["https://fleet-api.prd.na.vn.cloud.tesla.com/api/1/vehicles", "fleet_api"],
    ["https://fleet-api.prd.na.vn.cloud.tesla.com/api/1/vehicles/123/vehicle_data?endpoints=location_data", "fleet_api"],
    ["https://fleet-api.prd.na.vn.cloud.tesla.com/api/1/partner_accounts", "partner_register"],
    ["https://connect.nexcortiq.us/.well-known/appspecific/com.tesla.3p.public-key.pem", "public_key"],
  ];
  it.each(ok)("allows %s as %s", (url, kind) => {
    expect(isAllowedTeslaUrl(url, kind)).toBe(true);
  });

  const bad: Array<[string, Parameters<typeof assertAllowedTeslaUrl>[1]]> = [
    ["http://fleet-api.prd.na.vn.cloud.tesla.com/api/1/vehicles", "fleet_api"],
    ["https://fleet-api.prd.eu.vn.cloud.tesla.com/api/1/vehicles", "fleet_api"],
    ["https://fleet-api.prd.na.vn.cloud.tesla.com.evil.example/api/1/vehicles", "fleet_api"],
    ["https://evil.example/api/1/vehicles", "fleet_api"],
    ["https://user:pw@fleet-api.prd.na.vn.cloud.tesla.com/api/1/vehicles", "fleet_api"],
    ["https://fleet-api.prd.na.vn.cloud.tesla.com:8443/api/1/vehicles", "fleet_api"],
    ["https://fleet-api.prd.na.vn.cloud.tesla.com/api/1/vehicles#frag", "fleet_api"],
    ["https://fleet-api.prd.na.vn.cloud.tesla.com/api/2/vehicles", "fleet_api"],
    ["https://fleet-api.prd.na.vn.cloud.tesla.com/api/1/vehicles/../../x", "fleet_api"],
    ["https://fleet-api.prd.na.vn.cloud.tesla.com/api/1/vehicles/%2e%2e/x", "fleet_api"],
    ["https://fleet-api.prd.na.vn.cloud.tesla.com/api/1//vehicles", "fleet_api"],
    ["https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token/extra", "token"],
    ["https://fleet-api.prd.na.vn.cloud.tesla.com/oauth2/v3/token", "token"],
    ["https://auth.tesla.com/oauth2/v3/token", "authorize"],
    ["https://connect.nexcortiq.us/other.pem", "public_key"],
    ["not a url", "fleet_api"],
  ];
  it.each(bad)("rejects %s as %s", (url, kind) => {
    expect(() => assertAllowedTeslaUrl(url, kind)).toThrow(TeslaNetworkPolicyError);
  });

  it("fixes timeout and response-size limits", () => {
    expect(TESLA_HTTP_LIMITS).toEqual({ timeoutMs: 8000, maxResponseBytes: 524288 });
    expect(Object.isFrozen(TESLA_HTTP_LIMITS)).toBe(true);
  });
});

describe("incident consent", () => {
  const base = { participantId: "p1", incidentId: "i1", capability: "gpsLocation" as const, now: NOW };
  const consent = (over: Record<string, unknown> = {}) => ({
    consentId: "c1",
    participantId: "p1",
    incidentId: "i1",
    capabilities: ["gpsLocation"],
    grantedAt: "2026-11-29T21:00:00.000Z",
    expiresAt: "2026-11-29T23:00:00.000Z",
    revokedAt: null,
    ...over,
  });
  it("requires participant, incident, explicit capability and an open time window", () => {
    expect(isIncidentConsentValid(consent(), base)).toBe(true);
    for (const over of [
      { participantId: "p2" },
      { incidentId: "i2" },
      { capabilities: ["liveExteriorVideo"] },
      { capabilities: ["*"] },
      { expiresAt: "2026-11-29T21:59:00.000Z" },
      { grantedAt: "2026-11-29T22:30:00.000Z" },
      { revokedAt: "2026-11-29T21:30:00.000Z" },
    ]) {
      expect(isIncidentConsentValid(consent(over), base)).toBe(false);
    }
    expect(isIncidentConsentValid(true, base)).toBe(false);
    expect(isIncidentConsentValid(null, base)).toBe(false);
  });
});

// ---- live camera: twelve layers -------------------------------------------------------------------

const AVAILABLE: VehicleConnectCapabilityRegistry = {
  ...DEFAULT_CAPABILITY_REGISTRY,
  tesla: Object.fromEntries(Object.keys(DEFAULT_CAPABILITY_REGISTRY.tesla).map((k) => [k, "available"])),
};

const ALL_ON = {
  VEHICLE_CONNECT_ENABLED: "true",
  VEHICLE_CONNECT_TESLA_ENABLED: "true",
  VEHICLE_CONNECT_LIVE_VIDEO_ENABLED: "true",
  TESLA_EMERGENCY_USE_APPROVED: "true",
  TESLA_LIVE_VIDEO_ENABLED: "true",
  TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED: "true",
};

const record = (over: Record<string, unknown> = {}) => ({
  approvalId: "AP-1",
  manufacturer: "tesla",
  capabilities: ["gpsLocation", "liveExteriorVideo"],
  regions: ["US"],
  useCases: ["emergency_incident_assistance"],
  emergencyUseAuthorized: true,
  agreementRef: "AGREEMENT-2026-001",
  agreementSha256: "a".repeat(64),
  documentationRef: "DOC-2026-001",
  effectiveAt: "2026-11-01T00:00:00.000Z",
  expiresAt: "2027-11-01T00:00:00.000Z",
  technicalVerificationStatus: "verified",
  technicalVerificationRef: "TV-1",
  approvedBy: "founder",
  approvedAt: "2026-11-01T00:00:00.000Z",
  secondApprover: "counsel",
  secondApprovedAt: "2026-11-02T00:00:00.000Z",
  revokedAt: null,
  history: [],
  ...over,
});

const purposes = (granted = true) =>
  ["manufacturer_data_access", "live_video_sharing"].map((purpose) => ({
    participantId: "p1",
    purpose,
    granted,
    textVersion: "v1",
    recordedAt: "2026-11-29T21:00:00.000Z",
    source: "portal",
  }));

function allPass(): CameraAuthorizationInput {
  return {
    gate: {
      flags: readVehicleConnectFlags(ALL_ON),
      deploymentStage: "staging",
      registry: AVAILABLE,
      approvalRecords: [record()],
      agencyId: "agency-a",
      agencyEntitled: true,
      region: "US",
      now: NOW,
    },
    incident: { incidentId: "i1", agencyId: "agency-a", status: "open", vehicleConnectEligible: true },
    dispatcher: { userId: "d1", agencyId: "agency-a", authorized: true },
    participant: {
      participantId: "p1",
      purposeConsentRecords: purposes(),
      incidentConsent: {
        consentId: "c1",
        participantId: "p1",
        incidentId: "i1",
        capabilities: ["liveExteriorVideo"],
        grantedAt: "2026-11-29T21:00:00.000Z",
        expiresAt: "2026-11-29T23:00:00.000Z",
        revokedAt: null,
      },
    },
    connection: { status: "active", scopes: [...APPROVED, "vehicle_cmds"] },
    vehicle: { vehicleId: "v1", registrationStatus: "active", cameraCapable: true, online: true },
    now: NOW,
  };
}

const without = (...names: string[]) => {
  const env: Record<string, string> = { ...ALL_ON };
  for (const n of names) delete env[n];
  return readVehicleConnectFlags(env);
};

describe("live camera authorization: twelve independent layers", () => {
  it("lists twelve layers", () => {
    expect(CAMERA_AUTHORIZATION_LAYERS).toHaveLength(12);
  });

  it("allows only when every layer holds", () => {
    expect(evaluateLiveCameraAuthorization(allPass())).toEqual({ allowed: true });
  });

  const failures: Array<[number, string, (i: CameraAuthorizationInput) => CameraAuthorizationInput]> = [
    [1, "global flag off", (i) => ({ ...i, gate: { ...i.gate, flags: without("VEHICLE_CONNECT_ENABLED") } })],
    [1, "live-video parent flag off", (i) => ({ ...i, gate: { ...i.gate, flags: without("VEHICLE_CONNECT_LIVE_VIDEO_ENABLED") } })],
    [1, "global kill switch", (i) => ({ ...i, gate: { ...i.gate, killSwitches: { global: true } } })],
    [2, "agency not entitled", (i) => ({ ...i, gate: { ...i.gate, agencyEntitled: false } })],
    [2, "agency entitlement unknown", (i) => ({ ...i, gate: { ...i.gate, agencyEntitled: undefined } })],
    [2, "agency kill switch", (i) => ({ ...i, gate: { ...i.gate, killSwitches: { agencies: { "agency-a": true } } } })],
    [3, "tesla flag off", (i) => ({ ...i, gate: { ...i.gate, flags: without("VEHICLE_CONNECT_TESLA_ENABLED") } })],
    [3, "tesla live video flag off", (i) => ({ ...i, gate: { ...i.gate, flags: without("TESLA_LIVE_VIDEO_ENABLED") } })],
    [3, "tesla kill switch", (i) => ({ ...i, gate: { ...i.gate, killSwitches: { manufacturers: { tesla: true } } } })],
    [4, "emergency flag off", (i) => ({ ...i, gate: { ...i.gate, flags: without("TESLA_EMERGENCY_USE_APPROVED") } })],
    [4, "no written authorization record", (i) => ({ ...i, gate: { ...i.gate, approvalRecords: [] } })],
    [4, "record not emergency-authorized", (i) => ({ ...i, gate: { ...i.gate, approvalRecords: [record({ emergencyUseAuthorized: false })] } })],
    [4, "record revoked", (i) => ({ ...i, gate: { ...i.gate, approvalRecords: [record({ revokedAt: "2026-11-15T00:00:00.000Z", revocationReason: "withdrawn" })] } })],
    [4, "record expired", (i) => ({ ...i, gate: { ...i.gate, approvalRecords: [record({ expiresAt: "2026-11-20T00:00:00.000Z" })] } })],
    [4, "record not yet effective", (i) => ({ ...i, gate: { ...i.gate, approvalRecords: [record({ effectiveAt: "2026-12-20T00:00:00.000Z" })] } })],
    [4, "self-approval (same approver twice)", (i) => ({ ...i, gate: { ...i.gate, approvalRecords: [record({ secondApprover: "founder" })] } })],
    [4, "region not covered", (i) => ({ ...i, gate: { ...i.gate, region: "EU" } })],
    [5, "registry capability not available", (i) => ({ ...i, gate: { ...i.gate, registry: { ...AVAILABLE, tesla: { ...AVAILABLE.tesla, liveExteriorVideo: "pending_investigation" } } } })],
    [5, "registry absent", (i) => ({ ...i, gate: { ...i.gate, registry: undefined } })],
    [5, "record does not name camera", (i) => ({ ...i, gate: { ...i.gate, approvalRecords: [record({ capabilities: ["gpsLocation"] })] } })],
    [6, "technical flag off", (i) => ({ ...i, gate: { ...i.gate, flags: without("TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED") } })],
    [6, "record unverified", (i) => ({ ...i, gate: { ...i.gate, approvalRecords: [record({ technicalVerificationStatus: "in_progress", technicalVerificationRef: undefined })] } })],
    [8, "no incident", (i) => ({ ...i, incident: null })],
    [8, "incident of another agency", (i) => ({ ...i, incident: { ...i.incident!, agencyId: "agency-b" } })],
    [8, "incident closed", (i) => ({ ...i, incident: { ...i.incident!, status: "closed" } })],
    [8, "incident ineligible", (i) => ({ ...i, incident: { ...i.incident!, vehicleConnectEligible: false } })],
    [9, "dispatcher missing", (i) => ({ ...i, dispatcher: null })],
    [9, "dispatcher unauthorized", (i) => ({ ...i, dispatcher: { ...i.dispatcher!, authorized: false } })],
    [9, "dispatcher of another agency", (i) => ({ ...i, dispatcher: { ...i.dispatcher!, agencyId: "agency-b" } })],
    [10, "live video consent revoked", (i) => ({ ...i, participant: { ...i.participant, purposeConsentRecords: [...purposes(), { ...purposes()[1]!, granted: false, recordedAt: "2026-11-29T21:30:00.000Z" }] } })],
    [10, "no purpose consent", (i) => ({ ...i, participant: { ...i.participant, purposeConsentRecords: [] } })],
    [10, "incident consent missing", (i) => ({ ...i, participant: { ...i.participant, incidentConsent: undefined } })],
    [10, "incident consent for another incident", (i) => ({ ...i, participant: { ...i.participant, incidentConsent: { ...(i.participant.incidentConsent as object), incidentId: "i2" } } })],
    [10, "incident consent expired", (i) => ({ ...i, participant: { ...i.participant, incidentConsent: { ...(i.participant.incidentConsent as object), expiresAt: "2026-11-29T21:59:00.000Z" } } })],
    [10, "incident consent revoked", (i) => ({ ...i, participant: { ...i.participant, incidentConsent: { ...(i.participant.incidentConsent as object), revokedAt: "2026-11-29T21:30:00.000Z" } } })],
    [10, "incident consent covers location only", (i) => ({ ...i, participant: { ...i.participant, incidentConsent: { ...(i.participant.incidentConsent as object), capabilities: ["gpsLocation"] } } })],
    [11, "no connection", (i) => ({ ...i, connection: null })],
    [11, "connection needs reauth", (i) => ({ ...i, connection: { status: "reauth_required", scopes: [...APPROVED, "vehicle_cmds"] } })],
    [11, "enrollment scopes only (no camera permission)", (i) => ({ ...i, connection: { status: "active", scopes: APPROVED } })],
    [12, "vehicle missing", (i) => ({ ...i, vehicle: null })],
    [12, "vehicle registration inactive", (i) => ({ ...i, vehicle: { ...i.vehicle!, registrationStatus: "revoked" } })],
    [12, "vehicle lacks camera hardware", (i) => ({ ...i, vehicle: { ...i.vehicle!, cameraCapable: false } })],
    [12, "vehicle offline", (i) => ({ ...i, vehicle: { ...i.vehicle!, online: false } })],
  ];

  it.each(failures)("layer %i denies: %s", (layer, _name, mutate) => {
    const result = evaluateLiveCameraAuthorization(mutate(allPass()));
    expect(result).toMatchObject({ allowed: false, layerNumber: layer });
  });

  it("production-class stages need a human production approval even with every layer true", () => {
    for (const stage of ["dev", "prod", "pilot", undefined]) {
      const input = allPass();
      input.gate = { ...input.gate, deploymentStage: stage };
      expect(evaluateLiveCameraAuthorization(input)).toMatchObject({ allowed: false });
    }
  });

  it("the cmds-scope gate is closed for the camera while the step-up workflow is unapproved", () => {
    const gate = { ...allPass().gate, manufacturer: "tesla" as const };
    expect(resolveVehicleConnectGate("tesla_vehicle_cmds_scope", gate).allowed).toBe(false);
    expect(resolveVehicleConnectGate("tesla_vehicle_cmds_scope", { ...gate, cameraStepUpWorkflowApproved: true }).allowed).toBe(true);
  });
});
