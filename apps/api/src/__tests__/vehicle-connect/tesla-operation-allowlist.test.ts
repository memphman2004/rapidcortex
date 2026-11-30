import { describe, expect, it, vi } from "vitest";
import {
  TESLA_APPROVED_OPERATIONS,
  TESLA_DEFAULT_PARTICIPANT_SCOPES,
  TESLA_ENROLLMENT_SCOPE_ALLOWLIST,
  TESLA_FLEET_API_NA_BASE_URL,
  TESLA_OPERATION_IDS,
  TESLA_PROHIBITED_COMMAND_CATEGORIES,
  TeslaScopePolicyError,
  buildTeslaOperationRequest,
  classifyProhibitedTeslaCommand,
  getTeslaOperation,
  isIncidentConsentValid,
  readVehicleConnectEnvFlags,
  resolveTeslaAuthorizationScopes,
  resolveVehicleConnectGate,
  teslaOAuthStartRequestSchema,
  type CapabilityState,
  type ManufacturerApprovalRecord,
  type VehicleConnectCapability,
  type VehicleConnectEnvFlags,
  type VehicleConnectGateContext,
} from "rapid-cortex-shared/vehicle-connect";
import {
  DEFAULT_TESLA_CAPABILITY_STATES,
  InMemoryTeslaConnectionStore,
  InMemoryTeslaOAuthStateStore,
  InMemoryVehicleConnectPlatformAuditSink,
  LocalSimulationDataKeyProvider,
  TeslaFleetOperationExecutor,
  TeslaOAuthService,
  TeslaVehicleAdapter,
  buildCanonicalTeslaOAuthConfig,
  type TeslaSecretsProvider,
} from "../../vehicle-connect/index.js";

const SIM_SECRET = "test-local-simulation-master-secret-32chars-min";
const NOW = new Date("2026-11-29T22:00:00Z");
const PARTICIPANT = "participant-ops-0001";
const INCIDENT = "incident-9001";

const ALL_ON_ENV = {
  VEHICLE_CONNECT_ENABLED: "true",
  VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED: "true",
  VEHICLE_CONNECT_TESLA_ENABLED: "true",
  VEHICLE_CONNECT_TESLA_OAUTH_LINKING_ENABLED: "true",
  VEHICLE_CONNECT_MANUFACTURER_LOCATION_ENABLED: "true",
  VEHICLE_CONNECT_LIVE_VIDEO_ENABLED: "true",
  TESLA_EMERGENCY_USE_APPROVED: "true",
  TESLA_LIVE_VIDEO_ENABLED: "true",
  TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED: "true",
  TESLA_LIVE_HTTP_ENABLED: "true",
};

function flags(over: Record<string, string> = {}, remove: string[] = []): VehicleConnectEnvFlags {
  const env: Record<string, string> = { ...ALL_ON_ENV, ...over };
  for (const k of remove) delete env[k];
  return readVehicleConnectEnvFlags(env);
}

function approval(capabilities: VehicleConnectCapability[]): ManufacturerApprovalRecord {
  return {
    approvalId: "appr-1",
    manufacturer: "tesla",
    capabilities,
    regions: ["NA"],
    emergencyUseAuthorized: true,
    agreementRef: "TESLA-AGREEMENT-2026-001",
    agreementSha256: "c".repeat(64),
    approvedBy: "rcsuperadmin:founder",
    secondApprover: "rcsuperadmin:counsel",
    approvedAt: "2026-11-01T00:00:00Z",
    expiresAt: "2027-11-01T00:00:00Z",
    revokedAt: null,
  };
}

function consent(over: Record<string, unknown> = {}) {
  return {
    consentId: "consent-1",
    participantId: PARTICIPANT,
    incidentId: INCIDENT,
    capabilities: ["gpsLocation", "liveExteriorVideo"],
    grantedAt: "2026-11-29T21:50:00Z",
    expiresAt: "2026-11-29T23:00:00Z",
    revokedAt: null,
    ...over,
  };
}

async function seedConnection(
  store: InMemoryTeslaConnectionStore,
  scopes: string[],
  participantId = PARTICIPANT,
) {
  await store.upsertInitialConnection({
    connectionId: "conn-ops",
    participantId,
    manufacturer: "tesla",
    status: "active",
    tokenGeneration: 1,
    encryptedAccessToken: "x",
    encryptedRefreshToken: "x",
    refreshTokenDigest: "x",
    accessTokenExpiresAtMs: NOW.getTime() + 3_600_000,
    scopes,
    fleetApiBaseUrl: TESLA_FLEET_API_NA_BASE_URL,
    virtualKeyStatus: "unpaired",
    linkedAt: NOW.toISOString(),
    lastRefreshedAt: NOW.toISOString(),
    revokedAt: null,
  });
}

function okFetch() {
  return vi.fn(async (_u: string | URL, _i?: RequestInit) => ({
    ok: true,
    status: 200,
    async json() {
      return { response: {} };
    },
    async text() {
      return "";
    },
  }));
}

function makeExecutor(opts: {
  flags?: VehicleConnectEnvFlags;
  capabilities?: Partial<Record<VehicleConnectCapability, CapabilityState>>;
  approvals?: ManufacturerApprovalRecord[];
  fetchImpl?: ReturnType<typeof okFetch>;
}) {
  const connectionStore = new InMemoryTeslaConnectionStore();
  const auditSink = new InMemoryVehicleConnectPlatformAuditSink();
  const fetchImpl = opts.fetchImpl ?? okFetch();
  const executor = new TeslaFleetOperationExecutor({
    oauthService: {
      getValidAccessToken: async () => ({
        accessToken: "at_test_token",
        tokenGeneration: 1,
        fleetApiBaseUrl: TESLA_FLEET_API_NA_BASE_URL,
      }),
    },
    connectionStore,
    auditSink,
    getBaseGateContext: () => ({ deploymentStage: "staging", envFlags: opts.flags ?? flags() }),
    getCapabilityStates: async () => ({
      ...DEFAULT_TESLA_CAPABILITY_STATES,
      ...(opts.capabilities ?? {}),
    }),
    getApprovalRecords: async () => opts.approvals ?? [],
    fetchImpl,
  });
  return { executor, connectionStore, auditSink, fetchImpl };
}

const ctxBase = {
  participantId: PARTICIPANT,
  agencyId: "agency-alpha",
  incidentId: INCIDENT,
  requestId: "req-1",
  region: "NA",
  now: () => NOW,
};

describe("Tesla scope policy: vehicle_cmds is never requested at enrollment", () => {
  it("participant enrollment allowlist excludes vehicle_cmds and other command scopes", () => {
    expect(TESLA_DEFAULT_PARTICIPANT_SCOPES).toEqual([
      "openid",
      "offline_access",
      "vehicle_device_data",
      "vehicle_location",
    ]);
    expect(TESLA_ENROLLMENT_SCOPE_ALLOWLIST).not.toContain("vehicle_cmds");
    expect(TESLA_ENROLLMENT_SCOPE_ALLOWLIST).not.toContain("vehicle_charging_cmds");
  });

  it("rejects vehicle_cmds in enrollment regardless of flags or approvals", () => {
    for (const bad of ["vehicle_cmds", "vehicle_charging_cmds", "energy_cmds", "user_data"]) {
      expect(() =>
        resolveTeslaAuthorizationScopes({
          purpose: "enrollment",
          configuredScopes: [...TESLA_DEFAULT_PARTICIPANT_SCOPES, bad],
          cameraScopeGateOpen: true,
        }),
      ).toThrow(TeslaScopePolicyError);
    }
  });

  it("a Secrets Manager scope override cannot inject vehicle_cmds", () => {
    expect(() =>
      buildCanonicalTeslaOAuthConfig({
        scopes: ["openid", "offline_access", "vehicle_device_data", "vehicle_cmds"],
      }),
    ).toThrow();
  });

  it("camera scope elevation is a separate step, closed unless the live-camera gate is open", () => {
    expect(() =>
      resolveTeslaAuthorizationScopes({
        purpose: "camera_scope_elevation",
        configuredScopes: [...TESLA_DEFAULT_PARTICIPANT_SCOPES],
      }),
    ).toThrow(/vehicle_cmds may not be requested/);

    const elevated = resolveTeslaAuthorizationScopes({
      purpose: "camera_scope_elevation",
      configuredScopes: [...TESLA_DEFAULT_PARTICIPANT_SCOPES],
      cameraScopeGateOpen: true,
    });
    expect(elevated.filter((s) => s === "vehicle_cmds")).toHaveLength(1);
  });

  it("the vehicle_cmds scope gate stays closed until every live-camera precondition holds", () => {
    const base: VehicleConnectGateContext = {
      deploymentStage: "staging",
      envFlags: flags(),
      manufacturer: "tesla",
      region: "NA",
      capabilityState: "available",
      approvalRecords: [approval(["liveExteriorVideo"])],
      now: NOW,
    };
    expect(resolveVehicleConnectGate("tesla_vehicle_cmds_scope", base).allowed).toBe(true);

    // No technical verification.
    expect(
      resolveVehicleConnectGate("tesla_vehicle_cmds_scope", {
        ...base,
        envFlags: flags({}, ["TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED"]),
      }),
    ).toMatchObject({ allowed: false, deniedBy: "FLAG_FEATURE_DISABLED" });

    // No written manufacturer authorization.
    expect(
      resolveVehicleConnectGate("tesla_vehicle_cmds_scope", { ...base, approvalRecords: [] }),
    ).toMatchObject({ allowed: false, deniedBy: "MANUFACTURER_APPROVAL_RECORD_MISSING" });

    // Approval exists only for location, not camera.
    expect(
      resolveVehicleConnectGate("tesla_vehicle_cmds_scope", {
        ...base,
        approvalRecords: [approval(["gpsLocation"])],
      }),
    ).toMatchObject({ allowed: false });

    // Capability not yet `available` (default for camera is pending_investigation).
    expect(
      resolveVehicleConnectGate("tesla_vehicle_cmds_scope", {
        ...base,
        capabilityState: "pending_investigation",
      }),
    ).toMatchObject({ allowed: false, deniedBy: "CAPABILITY_NOT_AVAILABLE" });

    // Everything defaults OFF.
    expect(
      resolveVehicleConnectGate("tesla_vehicle_cmds_scope", {
        deploymentStage: "staging",
        envFlags: readVehicleConnectEnvFlags({}),
      }).allowed,
    ).toBe(false);
  });

  it("the start request schema rejects any client-supplied scope", () => {
    expect(teslaOAuthStartRequestSchema.safeParse({ scope: "vehicle_cmds" }).success).toBe(false);
    expect(teslaOAuthStartRequestSchema.safeParse({ scopes: ["vehicle_cmds"] }).success).toBe(false);
    expect(teslaOAuthStartRequestSchema.safeParse({ returnPath: "/vehicles/connect/tesla" }).success).toBe(
      true,
    );
  });
});

describe("Tesla OAuth service scope enforcement", () => {
  function makeService(tokenScope: string | undefined) {
    const config = buildCanonicalTeslaOAuthConfig();
    const secrets = {
      async getAppCredentials() {
        return { clientId: "cid-1234567890", clientSecret: "csecret-1234567890", config };
      },
    } as unknown as TeslaSecretsProvider;
    const connectionStore = new InMemoryTeslaConnectionStore();
    const auditSink = new InMemoryVehicleConnectPlatformAuditSink();
    const service = new TeslaOAuthService({
      secrets,
      keyProvider: new LocalSimulationDataKeyProvider(SIM_SECRET),
      stateStore: new InMemoryTeslaOAuthStateStore(),
      connectionStore,
      auditSink,
      getGateContext: () => ({
        deploymentStage: "staging",
        envFlags: flags(),
        manufacturer: "tesla",
      }),
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            access_token: "at_scope_test",
            refresh_token: "rt_scope_test",
            expires_in: 3600,
            token_type: "Bearer",
            ...(tokenScope ? { scope: tokenScope } : {}),
          };
        },
        async text() {
          return "";
        },
      }),
      now: () => NOW,
    });
    return { service, connectionStore, auditSink };
  }

  async function runLink(service: TeslaOAuthService) {
    const started = await service.startOAuthLinking({
      participantId: PARTICIPANT,
      authTimeEpochSeconds: Math.floor(NOW.getTime() / 1000) - 30,
    });
    const url = new URL(started.authorizeUrl);
    return { started, url, state: url.searchParams.get("state")! };
  }

  it("never puts vehicle_cmds in the authorization URL", async () => {
    const { service } = makeService(undefined);
    const { url } = await runLink(service);
    const requested = url.searchParams.get("scope")!.split(" ");
    expect(requested).toEqual([...TESLA_DEFAULT_PARTICIPANT_SCOPES]);
    expect(requested).not.toContain("vehicle_cmds");
  });

  it("refuses to store a token that Tesla reports as carrying vehicle_cmds", async () => {
    const { service, connectionStore, auditSink } = makeService(
      "openid offline_access vehicle_device_data vehicle_cmds",
    );
    const { started, state } = await runLink(service);
    await expect(
      service.handleOAuthCallback({
        query: { code: "auth_code_scope_violation_1", state },
        browserBindingCookieValue: started.browserBindingCookieValue,
      }),
    ).rejects.toMatchObject({ code: "SCOPE_POLICY_VIOLATION" });
    expect(await connectionStore.getConnection(PARTICIPANT)).toBeNull();
    expect(
      auditSink.events.some((e) => e.eventType === "vehicle_connect.tesla.scope_policy_violation"),
    ).toBe(true);
  });

  it("persists only allowlisted scopes when Tesla returns extra benign ones", async () => {
    const { service, connectionStore } = makeService(
      "openid offline_access vehicle_device_data vehicle_location email",
    );
    const { started, state } = await runLink(service);
    await service.handleOAuthCallback({
      query: { code: "auth_code_scope_filter_1", state },
      browserBindingCookieValue: started.browserBindingCookieValue,
    });
    const conn = await connectionStore.getConnection(PARTICIPANT);
    expect(conn?.scopes).toEqual(["openid", "offline_access", "vehicle_device_data", "vehicle_location"]);
  });
});

describe("Tesla operation allowlist: no generic command execution", () => {
  it("the allowlist is closed and contains no command endpoints", () => {
    expect([...TESLA_OPERATION_IDS].sort()).toEqual(
      ["configure_fleet_telemetry", "get_vehicle_location", "list_vehicles", "live_camera_access"].sort(),
    );
    for (const def of Object.values(TESLA_APPROVED_OPERATIONS)) {
      if (!def.endpoint) continue;
      expect(def.method).toBe("GET");
      expect(def.endpoint.pathTemplate).not.toMatch(/command/i);
      expect(def.endpoint.pathTemplate).not.toMatch(/wake_up/);
    }
    // Camera + telemetry have no verified Tesla interface mapped.
    expect(TESLA_APPROVED_OPERATIONS.live_camera_access.endpoint).toBeNull();
    expect(TESLA_APPROVED_OPERATIONS.configure_fleet_telemetry.endpoint).toBeNull();
  });

  it("builds only fixed URLs and rejects injection through vehicleId", () => {
    expect(
      buildTeslaOperationRequest("get_vehicle_location", { vehicleId: "123456" }, TESLA_FLEET_API_NA_BASE_URL),
    ).toEqual({
      method: "GET",
      url: `${TESLA_FLEET_API_NA_BASE_URL}/api/1/vehicles/123456/vehicle_data?endpoints=location_data`,
    });
    for (const vehicleId of [
      "123/command/door_unlock",
      "../123",
      "123?endpoints=charge_state",
      "12 3",
      "",
      "a".repeat(33),
      "%2e%2e",
    ]) {
      expect(() =>
        buildTeslaOperationRequest("get_vehicle_location", { vehicleId }, TESLA_FLEET_API_NA_BASE_URL),
      ).toThrow();
    }
    expect(() =>
      buildTeslaOperationRequest("get_vehicle_location", { vehicleId: "1", endpoints: "charge_state" }, TESLA_FLEET_API_NA_BASE_URL),
    ).toThrow();
    expect(() =>
      buildTeslaOperationRequest("list_vehicles", {}, "https://evil.example"),
    ).toThrow(/allowlist/);
  });

  it("own-property lookup: prototype keys never resolve to an operation", () => {
    for (const k of ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"]) {
      expect(getTeslaOperation(k)).toBeNull();
    }
  });

  it("denies every prohibited command name and makes zero network calls", async () => {
    const { executor, auditSink, fetchImpl } = makeExecutor({});
    const names = Object.values(TESLA_PROHIBITED_COMMAND_CATEGORIES).flat();

    // Spot-check the categories named in the requirements are present.
    for (const required of [
      "door_unlock",
      "remote_start_drive",
      "add_driver",
      "remove_driver",
      "auto_conditioning_start",
      "set_temps",
      "autopark_request",
      "trigger_homelink",
      "window_control",
      "wake_up",
    ]) {
      expect(names).toContain(required);
    }

    for (const name of names) {
      const res = await executor.execute(name, { vehicleId: "123" }, ctxBase);
      expect(res).toMatchObject({ ok: false, code: "COMMAND_PROHIBITED" });
      // Also when disguised as a path.
      const asPath = await executor.execute(`/api/1/vehicles/123/command/${name}`, {}, ctxBase);
      expect(asPath).toMatchObject({ ok: false, code: "COMMAND_PROHIBITED" });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(
      auditSink.events.filter((e) => e.eventType === "vehicle_connect.tesla.operation_blocked").length,
    ).toBe(names.length * 2);
  });

  it("denies unknown operation ids and sanitizes them in audit records", async () => {
    const { executor, auditSink, fetchImpl } = makeExecutor({});
    for (const id of ["raw_request", "execute_command", "__proto__", "constructor", "list_vehicles; DROP"]) {
      expect(await executor.execute(id, {}, ctxBase)).toMatchObject({
        ok: false,
        code: "OPERATION_NOT_ALLOWED",
      });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    const last = auditSink.events.at(-1)!;
    expect(String(last.details.operation)).toMatch(/^[A-Za-z0-9_./?-]*$/);
  });

  it("rejects unknown parameters, including smuggled command names", async () => {
    const { executor, fetchImpl, connectionStore } = makeExecutor({
      approvals: [approval(["gpsLocation"])],
      capabilities: { gpsLocation: "available" },
    });
    await seedConnection(connectionStore, [...TESLA_DEFAULT_PARTICIPANT_SCOPES]);
    const res = await executor.execute(
      "get_vehicle_location",
      { vehicleId: "123", command: "door_unlock" },
      { ...ctxBase, incidentConsent: consent() },
    );
    expect(res).toMatchObject({ ok: false, code: "INVALID_PARAMETERS" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("list_vehicles runs as a fixed GET once enrolled and enabled, with no body", async () => {
    const { executor, connectionStore, fetchImpl } = makeExecutor({});
    await seedConnection(connectionStore, [...TESLA_DEFAULT_PARTICIPANT_SCOPES]);
    const res = await executor.execute("list_vehicles", {}, ctxBase);
    expect(res).toMatchObject({ ok: true, operationId: "list_vehicles" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe(`${TESLA_FLEET_API_NA_BASE_URL}/api/1/vehicles`);
    expect(init?.method).toBe("GET");
    expect(init?.body).toBeUndefined();
  });

  it("makes no call while TESLA_LIVE_HTTP_ENABLED is off", async () => {
    const { executor, connectionStore, fetchImpl } = makeExecutor({
      flags: flags({}, ["TESLA_LIVE_HTTP_ENABLED"]),
    });
    await seedConnection(connectionStore, [...TESLA_DEFAULT_PARTICIPANT_SCOPES]);
    expect(await executor.execute("list_vehicles", {}, ctxBase)).toMatchObject({
      ok: false,
      code: "EXTERNAL_HTTP_DISABLED",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("location requires approval, capability, and a valid incident-bound consent", async () => {
    const full = {
      approvals: [approval(["gpsLocation"])],
      capabilities: { gpsLocation: "available" as const },
    };

    const noApproval = makeExecutor({ capabilities: full.capabilities });
    await seedConnection(noApproval.connectionStore, [...TESLA_DEFAULT_PARTICIPANT_SCOPES]);
    expect(
      await noApproval.executor.execute("get_vehicle_location", { vehicleId: "123" }, {
        ...ctxBase,
        incidentConsent: consent(),
      }),
    ).toMatchObject({ ok: false, code: "MANUFACTURER_APPROVAL_REQUIRED" });

    const bad: Record<string, unknown>[] = [
      { incidentId: "incident-other" },
      { participantId: "someone-else" },
      { capabilities: ["liveExteriorVideo"] },
      { expiresAt: "2026-11-29T21:59:00Z" },
      { revokedAt: "2026-11-29T21:55:00Z" },
      { grantedAt: "2026-11-29T22:30:00Z" },
    ];
    for (const over of bad) {
      const { executor, connectionStore, fetchImpl } = makeExecutor(full);
      await seedConnection(connectionStore, [...TESLA_DEFAULT_PARTICIPANT_SCOPES]);
      expect(
        await executor.execute("get_vehicle_location", { vehicleId: "123" }, {
          ...ctxBase,
          incidentConsent: consent(over),
        }),
      ).toMatchObject({ ok: false, code: "CONSENT_REQUIRED" });
      expect(fetchImpl).not.toHaveBeenCalled();
    }

    const ok = makeExecutor(full);
    await seedConnection(ok.connectionStore, [...TESLA_DEFAULT_PARTICIPANT_SCOPES]);
    expect(
      await ok.executor.execute("get_vehicle_location", { vehicleId: "123" }, {
        ...ctxBase,
        incidentConsent: consent(),
      }),
    ).toMatchObject({ ok: true });
    expect(String(ok.fetchImpl.mock.calls[0]![0])).toBe(
      `${TESLA_FLEET_API_NA_BASE_URL}/api/1/vehicles/123/vehicle_data?endpoints=location_data`,
    );
  });

  it("incident consent validator requires all of participant, incident, capability, window", () => {
    const p = { participantId: PARTICIPANT, incidentId: INCIDENT, capability: "gpsLocation" as const, now: NOW };
    expect(isIncidentConsentValid(consent(), p)).toBe(true);
    expect(isIncidentConsentValid(true, p)).toBe(false);
    expect(isIncidentConsentValid(consent({ capabilities: ["*"] }), p)).toBe(false);
    expect(isIncidentConsentValid({ ...consent(), extra: 1 }, p)).toBe(false);
  });
});

describe("Live camera stays disabled until verification, authorization, and incident consent", () => {
  const cameraFull = {
    approvals: [approval(["liveExteriorVideo"])],
    capabilities: { liveExteriorVideo: "available" as const },
  };

  it("is disabled by default", async () => {
    const { executor, connectionStore, fetchImpl } = makeExecutor({
      flags: readVehicleConnectEnvFlags({}),
    });
    await seedConnection(connectionStore, [...TESLA_DEFAULT_PARTICIPANT_SCOPES]);
    expect(
      await executor.execute("live_camera_access", { vehicleId: "123" }, {
        ...ctxBase,
        incidentConsent: consent(),
      }),
    ).toMatchObject({ ok: false, code: "FEATURE_DISABLED" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("is blocked without technical verification even with approval + consent", async () => {
    const { executor, connectionStore, fetchImpl } = makeExecutor({
      ...cameraFull,
      flags: flags({}, ["TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED"]),
    });
    await seedConnection(connectionStore, [...TESLA_DEFAULT_PARTICIPANT_SCOPES, "vehicle_cmds"]);
    expect(
      await executor.execute("live_camera_access", { vehicleId: "123" }, {
        ...ctxBase,
        incidentConsent: consent(),
      }),
    ).toMatchObject({ ok: false, code: "FEATURE_DISABLED", deniedBy: "FLAG_FEATURE_DISABLED" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("is blocked without written manufacturer authorization", async () => {
    const { executor, connectionStore, fetchImpl } = makeExecutor({
      capabilities: cameraFull.capabilities,
    });
    await seedConnection(connectionStore, [...TESLA_DEFAULT_PARTICIPANT_SCOPES, "vehicle_cmds"]);
    expect(
      await executor.execute("live_camera_access", { vehicleId: "123" }, {
        ...ctxBase,
        incidentConsent: consent(),
      }),
    ).toMatchObject({ ok: false, code: "MANUFACTURER_APPROVAL_REQUIRED" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("is blocked without incident-specific consent", async () => {
    const { executor, connectionStore, fetchImpl } = makeExecutor(cameraFull);
    await seedConnection(connectionStore, [...TESLA_DEFAULT_PARTICIPANT_SCOPES, "vehicle_cmds"]);
    expect(
      await executor.execute("live_camera_access", { vehicleId: "123" }, ctxBase),
    ).toMatchObject({ ok: false, code: "CONSENT_REQUIRED" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("a normally enrolled participant lacks vehicle_cmds, so camera access is blocked at the scope check", async () => {
    const { executor, connectionStore, fetchImpl } = makeExecutor(cameraFull);
    await seedConnection(connectionStore, [...TESLA_DEFAULT_PARTICIPANT_SCOPES]);
    expect(
      await executor.execute("live_camera_access", { vehicleId: "123" }, {
        ...ctxBase,
        incidentConsent: consent(),
      }),
    ).toMatchObject({ ok: false, code: "SCOPE_NOT_GRANTED" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("even with every gate open and the scope held, no Tesla interface is mapped so nothing executes", async () => {
    const { executor, connectionStore, fetchImpl, auditSink } = makeExecutor(cameraFull);
    await seedConnection(connectionStore, [...TESLA_DEFAULT_PARTICIPANT_SCOPES, "vehicle_cmds"]);
    expect(
      await executor.execute("live_camera_access", { vehicleId: "123" }, {
        ...ctxBase,
        incidentConsent: consent(),
      }),
    ).toMatchObject({ ok: false, code: "INTERFACE_NOT_VERIFIED" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(
      auditSink.events.some((e) => e.eventType === "vehicle_connect.tesla.operation_executed"),
    ).toBe(false);
  });

  it("the vehicle adapter requires an incident-bound consent record for camera, not a boolean", async () => {
    const auditSink = new InMemoryVehicleConnectPlatformAuditSink();
    const adapter = new TeslaVehicleAdapter({
      getBaseGateContext: () => ({ deploymentStage: "staging", envFlags: flags() }),
      getCapabilityStates: async () => ({
        ...DEFAULT_TESLA_CAPABILITY_STATES,
        liveExteriorVideo: "available",
      }),
      getApprovalRecords: async () => [approval(["liveExteriorVideo"])],
      auditSink,
    });
    const ctx = {
      participantId: PARTICIPANT,
      connectionId: "conn-ops",
      vehicleId: "veh-1",
      environment: "production" as const,
      agencyId: "agency-alpha",
      requestId: "req-1",
      recipientId: "rec-1",
      region: "NA",
      now: () => NOW,
    };

    const boolOnly = await adapter.requestLiveStream({ ...ctx, incidentConsentVerified: true });
    expect(boolOnly).toMatchObject({ supported: false, code: "CONSENT_REQUIRED" });

    const withConsent = await adapter.requestLiveStream({
      ...ctx,
      incidentId: INCIDENT,
      incidentConsent: consent(),
    });
    expect(withConsent).toMatchObject({ supported: false, code: "CAPABILITY_NOT_SUPPORTED" });
  });

  it("classifier maps prohibited names for audit only and never permits anything", () => {
    expect(classifyProhibitedTeslaCommand("door_unlock")).toBe("unlock_lock");
    expect(classifyProhibitedTeslaCommand("/api/1/vehicles/1/command/remote_start_drive")).toBe(
      "remote_start",
    );
    expect(classifyProhibitedTeslaCommand("list_vehicles")).toBeNull();
    expect(getTeslaOperation("door_unlock")).toBeNull();
  });
});
