/**
 * Tesla operation allowlist + executor gating (simulated). Every denial asserts ZERO outbound requests.
 */
import { describe, expect, it } from "vitest";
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
  readVehicleConnectFlags,
  resolveTeslaAuthorizationScopes,
  resolveVehicleConnectGate,
  teslaOAuthStartRequestSchema,
} from "rapid-cortex-shared/vehicle-connect";
import { buildCanonicalTeslaOAuthConfig, createInMemoryTeslaRateLimiter } from "../../vehicle-connect/index.js";
import {
  DEFAULT_SCOPES,
  INCIDENT,
  NOW,
  PARTICIPANT,
  approval,
  ctxBase,
  flagsFrom,
  gateContext,
  httpResponse,
  incidentConsent,
  makeExecutor,
  purposeConsent,
  registryWith,
  seedConnection,
} from "./tesla-test-helpers.js";

describe("Tesla scope policy: vehicle_cmds is never requested at enrollment", () => {
  it("participant enrollment allowlist excludes vehicle_cmds and other command scopes", () => {
    expect(TESLA_DEFAULT_PARTICIPANT_SCOPES).toEqual(["openid", "offline_access", "vehicle_device_data", "vehicle_location"]);
    expect(TESLA_ENROLLMENT_SCOPE_ALLOWLIST).not.toContain("vehicle_cmds");
    expect(TESLA_ENROLLMENT_SCOPE_ALLOWLIST).not.toContain("vehicle_charging_cmds");
  });

  it("rejects vehicle_cmds in enrollment regardless of flags or approvals", () => {
    for (const bad of ["vehicle_cmds", "vehicle_charging_cmds", "energy_cmds", "user_data"]) {
      expect(() =>
        resolveTeslaAuthorizationScopes({ purpose: "enrollment", configuredScopes: [...TESLA_DEFAULT_PARTICIPANT_SCOPES, bad], cameraScopeGateOpen: true }),
      ).toThrow(TeslaScopePolicyError);
    }
  });

  it("a Secrets Manager scope override cannot inject vehicle_cmds", () => {
    expect(() => buildCanonicalTeslaOAuthConfig({ scopes: ["openid", "offline_access", "vehicle_device_data", "vehicle_cmds"] })).toThrow();
  });

  it("camera scope elevation is a separate step and stays closed (workflow unapproved)", () => {
    expect(() =>
      resolveTeslaAuthorizationScopes({ purpose: "camera_scope_elevation", configuredScopes: [...TESLA_DEFAULT_PARTICIPANT_SCOPES] }),
    ).toThrow(/vehicle_cmds may not be requested/);
    // Even with the gate argument true, the code constant keeps the workflow closed.
    expect(() =>
      resolveTeslaAuthorizationScopes({ purpose: "camera_scope_elevation", configuredScopes: [...TESLA_DEFAULT_PARTICIPANT_SCOPES], cameraScopeGateOpen: true }),
    ).toThrow(TeslaScopePolicyError);
  });

  it("the vehicle_cmds scope gate never opens in this codebase's default state", () => {
    const base = gateContext({ manufacturer: "tesla", approvalRecords: [approval(["liveExteriorVideo"])] });
    expect(resolveVehicleConnectGate("tesla_vehicle_cmds_scope", base).allowed).toBe(false);
    expect(resolveVehicleConnectGate("tesla_vehicle_cmds_scope", { ...base, flags: readVehicleConnectFlags({}) }).allowed).toBe(false);
  });

  it("the start request schema rejects any client-supplied scope", () => {
    expect(teslaOAuthStartRequestSchema.safeParse({ scope: "vehicle_cmds" }).success).toBe(false);
    expect(teslaOAuthStartRequestSchema.safeParse({ scopes: ["vehicle_cmds"] }).success).toBe(false);
    expect(teslaOAuthStartRequestSchema.safeParse({ returnPath: "/vehicles/connect/tesla" }).success).toBe(true);
  });
});

describe("Tesla operation allowlist: no generic command execution", () => {
  it("the allowlist is closed and contains no command endpoints", () => {
    expect([...TESLA_OPERATION_IDS].sort()).toEqual(["configure_fleet_telemetry", "get_vehicle_location", "list_vehicles", "live_camera_access"].sort());
    for (const def of Object.values(TESLA_APPROVED_OPERATIONS)) {
      if (!def.endpoint) continue;
      expect(def.method).toBe("GET");
      expect(def.endpoint.pathTemplate).not.toMatch(/command/i);
      expect(def.endpoint.pathTemplate).not.toMatch(/wake_up/);
    }
    // Camera + telemetry have no verified Tesla interface mapped. Only two operations map to an endpoint.
    expect(TESLA_APPROVED_OPERATIONS.live_camera_access.endpoint).toBeNull();
    expect(TESLA_APPROVED_OPERATIONS.configure_fleet_telemetry.endpoint).toBeNull();
    expect(Object.values(TESLA_APPROVED_OPERATIONS).filter((d) => d.endpoint).map((d) => d.id).sort()).toEqual(["get_vehicle_location", "list_vehicles"]);
  });

  it("builds only fixed URLs and rejects injection through vehicleId", () => {
    expect(buildTeslaOperationRequest("get_vehicle_location", { vehicleId: "123456" }, TESLA_FLEET_API_NA_BASE_URL)).toEqual({
      method: "GET",
      url: `${TESLA_FLEET_API_NA_BASE_URL}/api/1/vehicles/123456/vehicle_data?endpoints=location_data`,
    });
    for (const vehicleId of ["123/command/door_unlock", "../123", "123?endpoints=charge_state", "12 3", "", "a".repeat(33), "%2e%2e", "123#x", "123\\x"]) {
      expect(() => buildTeslaOperationRequest("get_vehicle_location", { vehicleId }, TESLA_FLEET_API_NA_BASE_URL)).toThrow();
    }
    expect(() => buildTeslaOperationRequest("get_vehicle_location", { vehicleId: "1", endpoints: "charge_state" }, TESLA_FLEET_API_NA_BASE_URL)).toThrow();
    for (const base of ["https://evil.example", "http://fleet-api.prd.na.vn.cloud.tesla.com", "https://fleet-api.prd.eu.vn.cloud.tesla.com", ""]) {
      expect(() => buildTeslaOperationRequest("list_vehicles", {}, base)).toThrow();
    }
  });

  it("own-property lookup: prototype keys never resolve to an operation", () => {
    for (const k of ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"]) expect(getTeslaOperation(k)).toBeNull();
  });

  it("denies every prohibited command name and makes zero network calls", async () => {
    const { executor, sink, fetchImpl, getValidAccessToken } = makeExecutor();
    const names = Object.values(TESLA_PROHIBITED_COMMAND_CATEGORIES).flat();
    for (const required of ["door_unlock", "remote_start_drive", "add_driver", "remove_driver", "auto_conditioning_start", "set_temps", "autopark_request", "trigger_homelink", "window_control", "wake_up"]) {
      expect(names).toContain(required);
    }
    for (const name of names) {
      expect(await executor.execute(name, { vehicleId: "123" }, ctxBase)).toMatchObject({ ok: false, code: "COMMAND_PROHIBITED" });
      expect(await executor.execute(`/api/1/vehicles/123/command/${name}`, {}, ctxBase)).toMatchObject({ ok: false, code: "COMMAND_PROHIBITED" });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(getValidAccessToken).not.toHaveBeenCalled();
    expect(sink.events.filter((e) => e.eventType === "vehicle_connect.tesla.operation_blocked")).toHaveLength(names.length * 2);
  });

  it("denies unknown operation ids and sanitizes them in audit records", async () => {
    const { executor, sink, fetchImpl } = makeExecutor();
    for (const id of ["raw_request", "execute_command", "__proto__", "constructor", "list_vehicles; DROP", "https://evil.example/x", "GET /api/1/vehicles"]) {
      expect(await executor.execute(id, {}, ctxBase)).toMatchObject({ ok: false, code: expect.stringMatching(/OPERATION_NOT_ALLOWED|COMMAND_PROHIBITED/) });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    for (const e of sink.events) expect(String(e.details.operation)).toMatch(/^[A-Za-z0-9_./?-]*$/);
  });

  it("rejects unknown parameters, including smuggled command names", async () => {
    const { executor, fetchImpl, connectionStore } = makeExecutor({ approvals: [approval(["gpsLocation"])] });
    await seedConnection(connectionStore, DEFAULT_SCOPES);
    for (const params of [{ vehicleId: "123", command: "door_unlock" }, { vehicleId: "123", url: "https://evil.example" }, { vehicleId: "123", method: "POST" }, { vehicleId: "123", headers: {} }]) {
      expect(await executor.execute("get_vehicle_location", params, { ...ctxBase, incidentConsent: incidentConsent() })).toMatchObject({ ok: false, code: "INVALID_PARAMETERS" });
    }
    expect(await executor.execute("list_vehicles", { path: "/api/1/vehicles/1/command/x" }, ctxBase)).toMatchObject({ ok: false, code: "INVALID_PARAMETERS" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("list_vehicles runs as a fixed GET once enrolled and enabled, with redirect=error, a timeout and no body", async () => {
    const { executor, connectionStore, fetchImpl } = makeExecutor();
    await seedConnection(connectionStore, DEFAULT_SCOPES);
    expect(await executor.execute("list_vehicles", {}, ctxBase)).toMatchObject({ ok: true, operationId: "list_vehicles" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe(`${TESLA_FLEET_API_NA_BASE_URL}/api/1/vehicles`);
    expect(init?.method).toBe("GET");
    expect(init?.body).toBeUndefined();
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeDefined();
  });

  it("makes no call while TESLA_LIVE_HTTP_ENABLED is off", async () => {
    const { executor, connectionStore, fetchImpl, getValidAccessToken } = makeExecutor({ flags: flagsFrom({}, ["TESLA_LIVE_HTTP_ENABLED"]) });
    await seedConnection(connectionStore, DEFAULT_SCOPES);
    expect(await executor.execute("list_vehicles", {}, ctxBase)).toMatchObject({ ok: false, code: "EXTERNAL_HTTP_DISABLED" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(getValidAccessToken).not.toHaveBeenCalled();
  });

  it("location requires approval, capability, purpose consent and a valid incident-bound consent", async () => {
    const full = { approvals: [approval(["gpsLocation"])] };

    const noApproval = makeExecutor();
    await seedConnection(noApproval.connectionStore, DEFAULT_SCOPES);
    expect(await noApproval.executor.execute("get_vehicle_location", { vehicleId: "123" }, { ...ctxBase, incidentConsent: incidentConsent() })).toMatchObject({
      ok: false,
      code: "MANUFACTURER_APPROVAL_REQUIRED",
    });
    expect(noApproval.fetchImpl).not.toHaveBeenCalled();

    const notAvailable = makeExecutor({ ...full, registry: registryWith({ gpsLocation: "pending_investigation" }) });
    await seedConnection(notAvailable.connectionStore, DEFAULT_SCOPES);
    expect(await notAvailable.executor.execute("get_vehicle_location", { vehicleId: "123" }, { ...ctxBase, incidentConsent: incidentConsent() })).toMatchObject({ ok: false });
    expect(notAvailable.fetchImpl).not.toHaveBeenCalled();

    const bad: Record<string, unknown>[] = [
      { incidentId: "incident-other" },
      { participantId: "someone-else" },
      { capabilities: ["liveExteriorVideo"] },
      { expiresAt: "2026-11-29T21:59:00.000Z" },
      { revokedAt: "2026-11-29T21:55:00.000Z" },
      { grantedAt: "2026-11-29T22:30:00.000Z" },
    ];
    for (const over of bad) {
      const { executor, connectionStore, fetchImpl } = makeExecutor(full);
      await seedConnection(connectionStore, DEFAULT_SCOPES);
      expect(await executor.execute("get_vehicle_location", { vehicleId: "123" }, { ...ctxBase, incidentConsent: incidentConsent(over) })).toMatchObject({ ok: false, code: "CONSENT_REQUIRED" });
      expect(fetchImpl).not.toHaveBeenCalled();
    }

    // Purpose consent revoked/missing.
    for (const records of [[], purposeConsent(["manufacturer_data_access"], false)]) {
      const { executor, connectionStore, fetchImpl } = makeExecutor(full);
      await seedConnection(connectionStore, DEFAULT_SCOPES);
      expect(await executor.execute("get_vehicle_location", { vehicleId: "123" }, { ...ctxBase, purposeConsentRecords: records, incidentConsent: incidentConsent() })).toMatchObject({ ok: false, code: "CONSENT_REQUIRED" });
      expect(fetchImpl).not.toHaveBeenCalled();
    }

    const ok = makeExecutor(full);
    await seedConnection(ok.connectionStore, DEFAULT_SCOPES);
    expect(await ok.executor.execute("get_vehicle_location", { vehicleId: "123" }, { ...ctxBase, incidentConsent: incidentConsent() })).toMatchObject({ ok: true });
    expect(String(ok.fetchImpl.mock.calls[0]![0])).toBe(`${TESLA_FLEET_API_NA_BASE_URL}/api/1/vehicles/123/vehicle_data?endpoints=location_data`);
  });

  it("incident consent validator requires all of participant, incident, capability, window", () => {
    const p = { participantId: PARTICIPANT, incidentId: INCIDENT, capability: "gpsLocation" as const, now: NOW };
    expect(isIncidentConsentValid(incidentConsent(), p)).toBe(true);
    expect(isIncidentConsentValid(true, p)).toBe(false);
    expect(isIncidentConsentValid(incidentConsent({ capabilities: ["*"] }), p)).toBe(false);
    expect(isIncidentConsentValid({ ...incidentConsent(), extra: 1 }, p)).toBe(false);
  });

  it("classifier maps prohibited names for audit only and never permits anything", () => {
    expect(classifyProhibitedTeslaCommand("door_unlock")).toBe("unlock_lock");
    expect(classifyProhibitedTeslaCommand("/api/1/vehicles/1/command/remote_start_drive")).toBe("remote_start");
    expect(classifyProhibitedTeslaCommand("list_vehicles")).toBeNull();
    expect(getTeslaOperation("door_unlock")).toBeNull();
  });
});

describe("executor transport hardening", () => {
  it("a transport error (timeout / unexpected redirect) yields a generic failure with no detail leaked", async () => {
    const { executor, connectionStore, sink } = makeExecutor({
      fetchImpl: async () => {
        throw new TypeError("redirect mode is set to error: https://evil.example/steal?token=SECRET");
      },
    });
    await seedConnection(connectionStore, DEFAULT_SCOPES);
    const res = await executor.execute("list_vehicles", {}, ctxBase);
    expect(res).toMatchObject({ ok: false, code: "UPSTREAM_ERROR" });
    expect(JSON.stringify(res)).not.toMatch(/evil\.example|SECRET/);
    expect(JSON.stringify(sink.events)).not.toMatch(/evil\.example|SECRET|at_test_token/);
  });

  it("maps 429 to a retryable result and 5xx to an upstream error; never echoes the bearer token", async () => {
    for (const [status, code] of [[429, "UPSTREAM_RATE_LIMITED"], [500, "UPSTREAM_ERROR"]] as const) {
      const { executor, connectionStore, sink } = makeExecutor({ fetchImpl: async () => httpResponse(status, { error: "x" }) });
      await seedConnection(connectionStore, DEFAULT_SCOPES);
      expect(await executor.execute("list_vehicles", {}, ctxBase)).toMatchObject({ ok: false, code });
      expect(JSON.stringify(sink.events)).not.toContain("at_test_token");
    }
  });

  it("an oversized response body is dropped rather than parsed", async () => {
    const { executor, connectionStore } = makeExecutor({ fetchImpl: async () => httpResponse(200, JSON.stringify({ response: "x".repeat(600 * 1024) })) });
    await seedConnection(connectionStore, DEFAULT_SCOPES);
    expect(await executor.execute("list_vehicles", {}, ctxBase)).toMatchObject({ ok: true, data: null });
  });

  it("rate limiting denies further calls with zero additional network requests", async () => {
    const { executor, connectionStore, fetchImpl } = makeExecutor({ rateLimiter: createInMemoryTeslaRateLimiter({ limit: 2, windowMs: 60_000 }) });
    await seedConnection(connectionStore, DEFAULT_SCOPES);
    expect(await executor.execute("list_vehicles", {}, ctxBase)).toMatchObject({ ok: true });
    expect(await executor.execute("list_vehicles", {}, ctxBase)).toMatchObject({ ok: true });
    expect(await executor.execute("list_vehicles", {}, ctxBase)).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("an unusable connection (reauth required / revoked / wrong participant) makes no request", async () => {
    const reauth = makeExecutor();
    await seedConnection(reauth.connectionStore, DEFAULT_SCOPES);
    await reauth.connectionStore.markReauthRequired(PARTICIPANT, 1, NOW.toISOString());
    expect(await reauth.executor.execute("list_vehicles", {}, ctxBase)).toMatchObject({ ok: false, code: "CONNECTION_UNAVAILABLE" });
    expect(reauth.fetchImpl).not.toHaveBeenCalled();

    const other = makeExecutor();
    await seedConnection(other.connectionStore, DEFAULT_SCOPES, "participant-other-0002");
    expect(await other.executor.execute("list_vehicles", {}, ctxBase)).toMatchObject({ ok: false, code: "CONNECTION_UNAVAILABLE" });
    expect(other.fetchImpl).not.toHaveBeenCalled();
  });
});
