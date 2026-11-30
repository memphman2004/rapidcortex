/**
 * Network isolation (directive sections 4, 5, 10): every denied Tesla operation makes ZERO external requests,
 * no alternative Fleet API request path exists, and the camera path can never reach the network.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { TESLA_OPERATION_IDS, VC_FLAG_NAMES, readVehicleConnectFlags, resolveVehicleConnectGate } from "rapid-cortex-shared/vehicle-connect";
import { TeslaManufacturerAdapter } from "../../vehicle-connect/index.js";
import {
  AGENCY,
  AVAILABLE_TESLA_REGISTRY,
  DEFAULT_SCOPES,
  INCIDENT,
  PARTICIPANT,
  approval,
  ctxBase,
  flagsFrom,
  incidentConsent,
  makeExecutor,
  purposeConsent,
  registryWith,
  seedConnection,
} from "./tesla-test-helpers.js";

const GOOD_APPROVALS = [approval(["gpsLocation", "liveExteriorVideo"])];

describe("denied location/discovery operations make zero external requests", () => {
  const cases: Array<[string, Parameters<typeof makeExecutor>[0]]> = [
    ["parent flag off", { flags: flagsFrom({}, ["VEHICLE_CONNECT_ENABLED"]) }],
    ["tesla manufacturer flag off", { flags: flagsFrom({}, ["VEHICLE_CONNECT_TESLA_ENABLED"]) }],
    ["location flag off", { flags: flagsFrom({}, ["VEHICLE_CONNECT_MANUFACTURER_LOCATION_ENABLED"]) }],
    ["live HTTP off", { flags: flagsFrom({}, ["TESLA_LIVE_HTTP_ENABLED"]) }],
    ["global kill switch", { gate: { killSwitches: { global: true } } }],
    ["tesla kill switch", { gate: { killSwitches: { manufacturers: { tesla: true } } } }],
    ["dev stage without production approval", { gate: { deploymentStage: "dev" } }],
    ["unknown stage", { gate: { deploymentStage: undefined } }],
    ["capability pending investigation", { registry: registryWith({ gpsLocation: "pending_investigation", accountLinking: "pending_investigation", vehicleDiscovery: "pending_investigation" }) }],
  ];

  it.each(cases)("%s", async (_n, opts) => {
    const h = makeExecutor({ ...opts, approvals: GOOD_APPROVALS });
    await seedConnection(h.connectionStore, DEFAULT_SCOPES);
    const results = [
      await h.executor.execute("list_vehicles", {}, ctxBase),
      await h.executor.execute("get_vehicle_location", { vehicleId: "123" }, { ...ctxBase, incidentConsent: incidentConsent() }),
    ];
    // The location call is denied in every case; a request is made only for calls that were allowed
    // (list_vehicles is not agency/emergency scoped, so a few cases legitimately allow it).
    expect(results[1]).toMatchObject({ ok: false });
    const allowedCount = results.filter((r) => r.ok).length;
    expect(h.fetchImpl).toHaveBeenCalledTimes(allowedCount);
    expect(h.getValidAccessToken).toHaveBeenCalledTimes(allowedCount);
  });

  it("with every flag at its default (off) every operation is denied: zero requests, zero token use", async () => {
    const off = makeExecutor({ flags: readVehicleConnectFlags({}), approvals: GOOD_APPROVALS });
    await seedConnection(off.connectionStore, DEFAULT_SCOPES);
    for (const op of TESLA_OPERATION_IDS) {
      expect((await off.executor.execute(op, { vehicleId: "123" }, { ...ctxBase, incidentConsent: incidentConsent() })).ok).toBe(false);
    }
    expect(off.fetchImpl).not.toHaveBeenCalled();
    expect(off.getValidAccessToken).not.toHaveBeenCalled();
  });

  it("a kill switch activated after one successful call blocks every later call", async () => {
    let killed = false;
    const live = makeExecutor({
      approvals: GOOD_APPROVALS,
      gate: {
        get killSwitches() {
          return killed ? { global: true } : undefined;
        },
      },
    });
    await seedConnection(live.connectionStore, DEFAULT_SCOPES);
    expect((await live.executor.execute("list_vehicles", {}, ctxBase)).ok).toBe(true);
    killed = true;
    expect(await live.executor.execute("list_vehicles", {}, ctxBase)).toMatchObject({ ok: false });
    expect(live.fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("live camera never reaches the network", () => {
  const cameraCtx = (over: Record<string, unknown> = {}) => ({
    ...ctxBase,
    incidentConsent: incidentConsent({ capabilities: ["liveExteriorVideo"] }),
    purposeConsentRecords: purposeConsent(),
    camera: {
      incident: { incidentId: INCIDENT, agencyId: AGENCY, status: "open", vehicleConnectEligible: true },
      dispatcher: { userId: "dispatcher-1", agencyId: AGENCY, authorized: true },
      vehicle: { vehicleId: "123", registrationStatus: "active", cameraCapable: true, online: true },
    },
    ...over,
  });

  it("with all twelve layers satisfied it still ends at INTERFACE_NOT_VERIFIED with zero requests", async () => {
    const h = makeExecutor({ approvals: GOOD_APPROVALS });
    await seedConnection(h.connectionStore, [...DEFAULT_SCOPES, "vehicle_cmds"]);
    expect(await h.executor.execute("live_camera_access", { vehicleId: "123" }, cameraCtx())).toMatchObject({ ok: false, code: "INTERFACE_NOT_VERIFIED" });
    expect(h.fetchImpl).not.toHaveBeenCalled();
    expect(h.getValidAccessToken).not.toHaveBeenCalled();
    expect(h.sink.events.some((e) => e.eventType === "vehicle_connect.tesla.operation_executed")).toBe(false);
  });

  const denials: Array<[string, (c: ReturnType<typeof cameraCtx>) => unknown, Parameters<typeof makeExecutor>[0]?]> = [
    ["no camera context at all", () => ({ ...ctxBase, incidentConsent: incidentConsent() }), undefined],
    ["unauthorized dispatcher", (c) => ({ ...c, camera: { ...c.camera, dispatcher: { ...c.camera.dispatcher, authorized: false } } }), undefined],
    ["closed incident", (c) => ({ ...c, camera: { ...c.camera, incident: { ...c.camera.incident, status: "closed" } } }), undefined],
    ["incident of another agency", (c) => ({ ...c, camera: { ...c.camera, incident: { ...c.camera.incident, agencyId: "agency-other" } } }), undefined],
    ["expired consent", (c) => ({ ...c, incidentConsent: incidentConsent({ capabilities: ["liveExteriorVideo"], expiresAt: "2026-11-29T21:59:00.000Z" }) }), undefined],
    ["revoked consent", (c) => ({ ...c, incidentConsent: incidentConsent({ capabilities: ["liveExteriorVideo"], revokedAt: "2026-11-29T21:55:00.000Z" }) }), undefined],
    ["location-only consent", (c) => ({ ...c, incidentConsent: incidentConsent({ capabilities: ["gpsLocation"] }) }), undefined],
    ["no live-video purpose consent", (c) => ({ ...c, purposeConsentRecords: purposeConsent(["manufacturer_data_access"]) }), undefined],
    ["offline vehicle", (c) => ({ ...c, camera: { ...c.camera, vehicle: { ...c.camera.vehicle, online: false } } }), undefined],
    ["technical verification flag off", (c) => c, { flags: flagsFrom({}, ["TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED"]) }],
    ["live video flag off", (c) => c, { flags: flagsFrom({}, ["TESLA_LIVE_VIDEO_ENABLED"]) }],
    ["emergency authorization flag off", (c) => c, { flags: flagsFrom({}, ["TESLA_EMERGENCY_USE_APPROVED"]) }],
    ["no manufacturer approval", (c) => c, { approvals: [] }],
    ["approval for location only", (c) => c, { approvals: [approval(["gpsLocation"])] }],
    ["revoked approval", (c) => c, { approvals: [approval(["liveExteriorVideo"], { revokedAt: "2026-11-15T00:00:00.000Z", revokedBy: "rcadmin:x", revokedReason: "withdrawn" })] }],
    ["expired approval", (c) => c, { approvals: [approval(["liveExteriorVideo"], { expiresAt: "2026-11-20T00:00:00.000Z" })] }],
    ["self-approved record", (c) => c, { approvals: [approval(["liveExteriorVideo"], { secondApprover: "rcsuperadmin:founder" })] }],
    ["unverified technical status", (c) => c, { approvals: [approval(["liveExteriorVideo"], { technicalVerificationStatus: "not_verified", technicalVerificationRef: undefined })] }],
    ["capability not available", (c) => c, { registry: registryWith({ liveExteriorVideo: "pending_investigation" }) }],
    ["global kill switch", (c) => c, { gate: { killSwitches: { global: true } } }],
    ["tesla kill switch", (c) => c, { gate: { killSwitches: { manufacturers: { tesla: true } } } }],
    ["agency kill switch", (c) => c, { gate: { killSwitches: { agencies: { [AGENCY]: true } } } }],
    ["dev stage without production approval", (c) => c, { gate: { deploymentStage: "dev" } }],
  ];

  it.each(denials)("%s -> denied, audited, zero requests", async (_n, mutate, opts) => {
    const h = makeExecutor({ approvals: GOOD_APPROVALS, ...(opts ?? {}) });
    await seedConnection(h.connectionStore, [...DEFAULT_SCOPES, "vehicle_cmds"]);
    const res = await h.executor.execute("live_camera_access", { vehicleId: "123" }, mutate(cameraCtx()) as never);
    expect(res).toMatchObject({ ok: false, code: "CAMERA_NOT_AUTHORIZED" });
    expect(h.fetchImpl).not.toHaveBeenCalled();
    expect(h.getValidAccessToken).not.toHaveBeenCalled();
    expect(h.sink.events.some((e) => e.eventType === "vehicle_connect.camera.authorization_denied")).toBe(true);
  });

  it("a normally-enrolled participant (no vehicle_cmds) is denied at the camera-permission layer", async () => {
    const h = makeExecutor({ approvals: GOOD_APPROVALS });
    await seedConnection(h.connectionStore, DEFAULT_SCOPES);
    const res = await h.executor.execute("live_camera_access", { vehicleId: "123" }, cameraCtx());
    expect(res).toMatchObject({ ok: false, code: "CAMERA_NOT_AUTHORIZED" });
    expect(String((res as { message: string }).message)).toMatch(/layer 11/);
    expect(h.fetchImpl).not.toHaveBeenCalled();
  });

  it("fleet telemetry configuration is unmapped and never executes", async () => {
    const h = makeExecutor({ approvals: [approval(["fleetTelemetry"])] });
    await seedConnection(h.connectionStore, DEFAULT_SCOPES);
    const res = await h.executor.execute("configure_fleet_telemetry", {}, { ...ctxBase, incidentConsent: incidentConsent({ capabilities: ["fleetTelemetry"] }) });
    expect(res.ok).toBe(false);
    expect(h.fetchImpl).not.toHaveBeenCalled();
  });
});

describe("TeslaManufacturerAdapter", () => {
  const callCtx = { participantId: PARTICIPANT, agencyId: AGENCY, correlationId: "corr-1" } as never;

  it("unimplemented capabilities (recorded video, live video, native notifications) are unsupported with no executor call", async () => {
    const execute = vi.fn();
    const adapter = new TeslaManufacturerAdapter({ execute });
    expect(await adapter.requestRecordedVideo(callCtx, "123")).toMatchObject({ ok: false, reason: "unsupported" });
    expect(await adapter.startLiveVideo(callCtx, "123")).toMatchObject({ ok: false, reason: "unsupported" });
    expect(await adapter.sendNativeNotification(callCtx, "123", "hello")).toMatchObject({ ok: false, reason: "unsupported" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("discovery and location delegate to the executor and map denials to gate_denied / unsupported", async () => {
    const execute = vi.fn(async (op: string) => {
      if (op === "list_vehicles") return { ok: true as const, operationId: "list_vehicles" as const, httpStatus: 200, data: { response: [{ id: 123, vin: "5YJ3E1EA7KF000001" }, { id: "bad id!" }] } };
      return { ok: false as const, code: "CONSENT_REQUIRED" as const, message: "no" };
    });
    const adapter = new TeslaManufacturerAdapter({ execute });
    expect(await adapter.discoverVehicles(callCtx)).toEqual({ ok: true, value: [{ vehicleId: "5YJ3E1EA7KF000001", make: "Tesla" }] });
    expect(await adapter.getVehicleLocation(callCtx, "123")).toMatchObject({ ok: false, reason: "gate_denied" });
    execute.mockResolvedValueOnce({ ok: false as const, code: "INTERFACE_NOT_VERIFIED" as const, message: "x" } as never);
    expect(await adapter.getVehicleLocation(callCtx, "123")).toMatchObject({ ok: false, reason: "unsupported" });
    execute.mockResolvedValueOnce({ ok: true as const, operationId: "get_vehicle_location" as const, httpStatus: 200, data: { response: { nope: true } } } as never);
    expect(await adapter.getVehicleLocation(callCtx, "123")).toMatchObject({ ok: false, reason: "error" });
  });
});

describe("BFF surface gate is not an authorization", () => {
  it("the flags-only surface check can pass while the authoritative linking gate still denies", () => {
    const ctx = { flags: flagsFrom(), deploymentStage: "staging", manufacturer: "tesla" as const };
    expect(resolveVehicleConnectGate("tesla_account_linking_surface", ctx).allowed).toBe(true);
    expect(resolveVehicleConnectGate("tesla_account_linking", ctx).allowed).toBe(false); // no registry => unavailable
    expect(resolveVehicleConnectGate("tesla_account_linking", { ...ctx, registry: AVAILABLE_TESLA_REGISTRY }).allowed).toBe(true);
  });
});

// ---- no alternative Fleet API request path ----------------------------------------------------------

function listSourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name === "dist" || name === "__tests__") continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) listSourceFiles(full, out);
    else if (/\.(ts|tsx|mjs|js)$/.test(name) && !/\.test\./.test(name)) out.push(full);
  }
  return out;
}

describe("static scan: Tesla network access has exactly one home", () => {
  const repoRoot = join(__dirname, "../../../../..");
  // Scoped to Vehicle Connect code (a repo-wide walk of the external volume takes minutes).
  const roots = ["apps/api/src/vehicle-connect", "apps/vehicle-connect/app", "apps/vehicle-connect/lib", "packages/shared/src/vehicle-connect"].map((r) => join(repoRoot, r));
  const files = [...roots.flatMap((r) => listSourceFiles(r)), join(repoRoot, "apps/vehicle-connect/next.config.mjs")];
  const rel = (f: string) => relative(repoRoot, f);

  it("Tesla Fleet/auth hosts and /api/1/ paths appear only in the policy, constants and the pinned Tesla services", () => {
    const allowed = new Set([
      "packages/shared/src/vehicle-connect/tesla/constants.ts",
      "packages/shared/src/vehicle-connect/tesla/network-policy.ts",
      "packages/shared/src/vehicle-connect/tesla/operation-policy.ts",
      "packages/shared/src/vehicle-connect/tesla/schemas.ts",
      // Pinned partner-registration service (assertAllowedTeslaUrl + redirect:"error" on every call).
      "apps/api/src/vehicle-connect/tesla/teslaPartnerService.ts",
      // Mentions in comments only.
      "apps/vehicle-connect/app/.well-known/appspecific/com.tesla.3p.public-key.pem/route.ts",
      "apps/vehicle-connect/lib/server/teslaOAuthStartHandler.ts",
      // CSP `form-action` allowlist entry for the OAuth redirect (browser-side, not a server request).
      "apps/vehicle-connect/next.config.mjs",
    ]);
    const offenders = files
      .filter((f) => /fleet-api\.prd|fleet-auth\.prd|auth\.tesla\.com|\/api\/1\//.test(readFileSync(f, "utf8")))
      .map(rel)
      .filter((f) => !allowed.has(f));
    expect(offenders).toEqual([]);
  });

  it("only the three pinned Tesla services reference a fetch implementation", () => {
    const allowed = new Set([
      "apps/api/src/vehicle-connect/tesla/teslaOAuthService.ts",
      "apps/api/src/vehicle-connect/tesla/teslaOperationExecutor.ts",
      "apps/api/src/vehicle-connect/tesla/teslaPartnerService.ts",
    ]);
    const offenders = files
      .filter((f) => rel(f).startsWith("apps/api/src/vehicle-connect/"))
      .filter((f) => /\bglobalThis\.fetch\b|(^|[^.\w])fetch\s*\(/m.test(readFileSync(f, "utf8")))
      .map(rel)
      .filter((f) => !allowed.has(f));
    expect(offenders).toEqual([]);
  });

  it("every Tesla-bound fetch in the pinned services is redirect:error or goes through the pinned helper", () => {
    for (const f of [
      "apps/api/src/vehicle-connect/tesla/teslaOAuthService.ts",
      "apps/api/src/vehicle-connect/tesla/teslaOperationExecutor.ts",
      "apps/api/src/vehicle-connect/tesla/teslaPartnerService.ts",
    ]) {
      expect(readFileSync(join(repoRoot, f), "utf8")).toMatch(/redirect:\s*"error"/);
    }
  });

  it("no operation id other than the closed allowlist is routed (no generic request/command method on the executor)", () => {
    const src = readFileSync(join(repoRoot, "apps/api/src/vehicle-connect/tesla/teslaOperationExecutor.ts"), "utf8");
    expect(src).not.toMatch(/async\s+(request|proxy|rawRequest|sendCommand|command|call)\s*\(/);
    expect([...TESLA_OPERATION_IDS].sort()).toEqual(["configure_fleet_telemetry", "get_vehicle_location", "list_vehicles", "live_camera_access"]);
  });

  it("the vehicle_cmds scope is never part of any enrollment request in source", () => {
    const src = readFileSync(join(repoRoot, "apps/api/src/vehicle-connect/tesla/teslaOAuthService.ts"), "utf8");
    expect(src).not.toMatch(/scope:\s*[^\n]*vehicle_cmds/);
  });
});

describe("flag inventory in env templates", () => {
  const repoRoot = join(__dirname, "../../../../..");
  it.each([".env.example", "apps/vehicle-connect/.env.example", "scripts/env-api-staging.example.sh"])("%s lists every Vehicle Connect flag, all false", (file) => {
    const text = readFileSync(join(repoRoot, file), "utf8");
    for (const name of VC_FLAG_NAMES) {
      expect(text, `${file} missing ${name}`).toMatch(new RegExp(`^(export )?${name}=false$`, "m"));
      expect(text).not.toMatch(new RegExp(`^(export )?${name}=(true|1)\\b`, "m"));
    }
    expect(text).not.toMatch(/TESLA_INTEGRATION_ENABLED|TESLA_NATIVE_NOTIFICATIONS_ENABLED/);
  });
  it("the live-production env script is untouched by Vehicle Connect flags", () => {
    expect(readFileSync(join(repoRoot, "scripts/env-api-dev.sh"), "utf8")).not.toMatch(/VEHICLE_CONNECT_|TESLA_LIVE|TESLA_EMERGENCY/);
  });
});
