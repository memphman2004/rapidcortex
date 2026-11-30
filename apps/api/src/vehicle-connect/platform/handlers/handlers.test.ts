import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { describe, expect, it } from "vitest";
import { ALL_FLAGS_OFF, defaultDisabledEntitlement, type VehicleConnectAgencyEntitlement, type VehicleConnectConsentRecord, type VehicleConnectFlags, type VehicleConnectSimulatedVehicle, DEFAULT_CAPABILITY_REGISTRY } from "rapid-cortex-shared/vehicle-connect/platform";
import { createPlatformAuditWriter } from "../audit/platformAuditWriter.js";
import { MockNotificationProvider } from "../notifications/notifier.js";
import { FixedClock, MemoryAuditSink } from "../testing/inMemory.js";
import { createAgencyHandler, type AgencyCaller, type AgencyHandlerDeps } from "./agencyHttp.js";
import { createParticipantHandler, type ParticipantHandlerDeps } from "./participantHttp.js";

const PARTICIPANT_ISS = "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_PARTICIPANT";
const AGENCY_ISS = "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_0z6tA6WBs";
const CLIENT = "participant-client";
const now = new Date("2026-06-01T12:00:00.000Z");
const flags = (over: Partial<Record<keyof VehicleConnectFlags, boolean>> = {}): VehicleConnectFlags => ({ ...ALL_FLAGS_OFF, ...over });
const FLAGS_ON = flags({ VEHICLE_CONNECT_ENABLED: true, VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED: true, VEHICLE_CONNECT_REGISTRATION_ENABLED: true, VEHICLE_CONNECT_SIMULATION_ENABLED: true, VEHICLE_CONNECT_SMS_ENABLED: true });

function ev(path: string, method: string, claims: Record<string, unknown> | undefined, body?: unknown): APIGatewayProxyEventV2 {
  return {
    rawPath: path,
    headers: {},
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { http: { method, path }, ...(claims ? { authorizer: { jwt: { claims } } } : {}) },
  } as unknown as APIGatewayProxyEventV2;
}
const run = async (h: (e: APIGatewayProxyEventV2, c: never, cb: never) => unknown, e: APIGatewayProxyEventV2) => (await h(e, {} as never, (() => undefined) as never)) as APIGatewayProxyStructuredResultV2;
const parse = (r: APIGatewayProxyStructuredResultV2) => JSON.parse(r.body ?? "{}");
const pClaims = { sub: "participant-1", iss: PARTICIPANT_ISS, client_id: CLIENT };

function participantDeps(over: Partial<ParticipantHandlerDeps> = {}) {
  const records: VehicleConnectConsentRecord[] = [];
  const sink = new MemoryAuditSink();
  const deps: ParticipantHandlerDeps = {
    auth: { issuer: PARTICIPANT_ISS, clientId: CLIENT },
    flags: () => FLAGS_ON,
    stage: "staging",
    consents: { append: async (r) => void records.push(r), list: async (id) => records.filter((r) => r.participantId === id) },
    audit: createPlatformAuditWriter({ platformSink: sink }),
    clock: new FixedClock(now),
    ...over,
  };
  return { deps, records, sink, handler: createParticipantHandler(deps) };
}
const PREFIX = "/api/vehicle-connect/participant";

describe("participant API", () => {
  it("rejects unauthenticated requests", async () => {
    const t = participantDeps();
    expect((await run(t.handler, ev(`${PREFIX}/me/consents`, "GET", undefined))).statusCode).toBe(401);
  });
  it("rejects when participant auth is not configured", async () => {
    const t = participantDeps({ auth: undefined });
    expect((await run(t.handler, ev(`${PREFIX}/me/consents`, "GET", pClaims))).statusCode).toBe(401);
  });
  it.each([
    ["agency issuer", { ...pClaims, iss: AGENCY_ISS }],
    ["wrong client", { ...pClaims, client_id: "other" }],
    ["agency role claim", { ...pClaims, "custom:role": "dispatcher" }],
    ["agency id claim", { ...pClaims, "custom:agencyId": "ag1" }],
  ])("agency-shaped token (%s) is 403", async (_n, claims) => {
    const t = participantDeps();
    expect((await run(t.handler, ev(`${PREFIX}/me/consents`, "GET", claims))).statusCode).toBe(403);
  });
  it("is unavailable (503) when flags are off — the default", async () => {
    const t = participantDeps({ flags: () => ALL_FLAGS_OFF });
    expect((await run(t.handler, ev(`${PREFIX}/media/notice`, "GET", pClaims))).statusCode).toBe(503);
  });
  it("global kill switch disables it", async () => {
    const t = participantDeps({ killSwitchGlobal: () => true });
    expect((await run(t.handler, ev(`${PREFIX}/media/notice`, "GET", pClaims))).statusCode).toBe(503);
  });
  it("records consent for the authenticated participant only and audits it", async () => {
    const t = participantDeps();
    const res = await run(t.handler, ev(`${PREFIX}/me/consents`, "PUT", pClaims, { purpose: "assistance_notifications_sms", granted: true, textVersion: "2026-06-01" }));
    expect(res.statusCode).toBe(201);
    expect(t.records[0]?.participantId).toBe("participant-1");
    expect(t.sink.events).toHaveLength(1);
    const listed = parse(await run(t.handler, ev(`${PREFIX}/me/consents`, "GET", { ...pClaims, sub: "participant-2" }))).data.consents;
    expect(listed).toEqual([]);
  });
  it("strict schema rejects client-supplied participantId / agencyId", async () => {
    const t = participantDeps();
    for (const extra of [{ participantId: "someone-else" }, { agencyId: "ag1" }]) {
      const res = await run(t.handler, ev(`${PREFIX}/me/consents`, "PUT", pClaims, { purpose: "assistance_notifications_sms", granted: true, textVersion: "v1", ...extra }));
      expect(res.statusCode).toBe(400);
    }
    expect(t.records).toHaveLength(0);
  });
  it("rejects audio-bearing or unsupported media declarations and explains permitted media; upload issuance stays disabled", async () => {
    const t = participantDeps({ flags: () => flags({ ...FLAGS_ON, VEHICLE_CONNECT_RECORDED_VIDEO_ENABLED: true, VEHICLE_CONNECT_MANUAL_UPLOAD_ENABLED: true }) });
    const bad = await run(t.handler, ev(`${PREFIX}/media/declarations`, "POST", pClaims, { requestId: "req-1", files: [{ fileName: "x.avi", contentType: "video/x-msvideo", sizeBytes: 100 }] }));
    expect(bad.statusCode).toBe(400);
    expect(parse(bad).notice).toBeTruthy();
    const good = await run(t.handler, ev(`${PREFIX}/media/declarations`, "POST", pClaims, { requestId: "req-1", files: [{ fileName: "clip.mp4", contentType: "video/mp4", sizeBytes: 5_000_000 }] }));
    expect(good.statusCode).toBe(200);
    expect(parse(good).data.uploadIssuance).toBe("not_enabled");
  });
  it("upload declarations 503 when upload flags are off", async () => {
    const t = participantDeps();
    const r = await run(t.handler, ev(`${PREFIX}/media/declarations`, "POST", pClaims, { requestId: "req-1", files: [{ fileName: "clip.mp4", contentType: "video/mp4", sizeBytes: 5 }] }));
    expect(r.statusCode).toBe(503);
  });
  it("unknown routes and traversal are 404", async () => {
    const t = participantDeps();
    expect((await run(t.handler, ev(`${PREFIX}/admin/everything`, "GET", pClaims))).statusCode).toBe(404);
    expect((await run(t.handler, ev(`${PREFIX}/../agency/x`, "GET", pClaims))).statusCode).toBe(404);
  });
});

// ---------------------------------------------------------------- agency

const AGENCY = "/api/vision/vehicle-connect";
const vehicles: VehicleConnectSimulatedVehicle[] = [
  { vehicleId: "veh-1", participantId: "pa-1", lat: 41.9, lon: -91.6, positionAt: now.toISOString(), participating: true, locationConsentGranted: true, phoneVerification: "simulated", phoneE164: "+15555550101" } as VehicleConnectSimulatedVehicle,
  { vehicleId: "veh-2", participantId: "pa-2", lat: 41.9, lon: -91.6, positionAt: now.toISOString(), participating: true, locationConsentGranted: false, phoneVerification: "simulated", phoneE164: "+15555550102" } as VehicleConnectSimulatedVehicle,
];
const entitled = (agencyId: string): VehicleConnectAgencyEntitlement => ({
  ...defaultDisabledEntitlement(agencyId),
  enabled: true,
  accessMode: "pilot",
  pilotExpiresAt: "2027-01-01T00:00:00.000Z",
  limits: { assistanceRequestsPerMonth: 5, storageGb: 10 },
});

function agencyDeps(over: Partial<AgencyHandlerDeps> & { callerRole?: string; entitledAgencies?: string[]; used?: number } = {}) {
  const sink = new MemoryAuditSink();
  const provider = new MockNotificationProvider();
  const entitledAgencies = over.entitledAgencies ?? ["ag1"];
  const caller: AgencyCaller = { userId: "u1", agencyId: "ag1", role: over.callerRole ?? "dispatcher" };
  const deps: AgencyHandlerDeps = {
    authenticate: async () => caller,
    canUseVision: (c, mode) => (mode === "request" ? ["dispatcher", "supervisor", "agencyadmin"].includes(c.role) : ["dispatcher", "supervisor", "agencyadmin", "analyst", "auditor"].includes(c.role)),
    participantIssuer: PARTICIPANT_ISS,
    flags: () => FLAGS_ON,
    stage: "staging",
    registry: DEFAULT_CAPABILITY_REGISTRY,
    addonState: async (a) => ({ vehicleConnect: entitledAgencies.includes(a), iqVision: true }),
    entitlement: async (a) => (entitledAgencies.includes(a) ? entitled(a) : undefined),
    usage: async () => ({ assistanceRequestsThisMonth: over.used ?? 0 }),
    simulation: { vehicles: async () => vehicles, pseudonymKey: "test-key" },
    notifier: {
      provider,
      stores: {
        consent: async (p) => (p === "pa-1" ? "granted" : "none"),
        optOut: async () => "not_opted_out",
        setOptOut: async () => undefined,
        phoneVerification: async () => "simulated",
        sentInWindow: async () => 0,
        claimDedupe: async () => true,
        recordDelivery: async () => undefined,
      },
      senders: [],
      productionClass: false,
      smsEnabled: true,
      rateLimit: { limit: 3, windowSeconds: 3600 },
    },
    audit: createPlatformAuditWriter({ platformSink: sink }),
    clock: new FixedClock(now),
    ...over,
  } as AgencyHandlerDeps;
  return { deps, sink, provider, handler: createAgencyHandler(deps) };
}
const match = { incidentId: "inc-1", incidentLat: 41.9, incidentLon: -91.6, radiusMeters: 1000 };

describe("agency API", () => {
  it("participant tokens never authenticate against agency endpoints", async () => {
    const t = agencyDeps();
    const res = await run(t.handler, ev(`${AGENCY}/status`, "GET", pClaims));
    expect(res.statusCode).toBe(403);
  });
  it("unauthenticated is 401", async () => {
    const t = agencyDeps({ authenticate: async () => null });
    expect((await run(t.handler, ev(`${AGENCY}/status`, "GET", undefined))).statusCode).toBe(401);
  });
  it.each(["analyst", "auditor", "VENUE_ADMIN", "CAMPUS_ADMIN", "HOSPITAL_STAFF", "TRANSIT_OPERATOR"])("role %s cannot request matches (403)", async (role) => {
    const t = agencyDeps({ callerRole: role });
    expect((await run(t.handler, ev(`${AGENCY}/simulation/matches`, "POST", { sub: "u1" }, match))).statusCode).toBe(403);
  });
  it("role without any Vision access cannot read status", async () => {
    const t = agencyDeps({ callerRole: "VENUE_GUEST_SERVICES" });
    expect((await run(t.handler, ev(`${AGENCY}/status`, "GET", { sub: "u1" }))).statusCode).toBe(403);
  });
  it("status reports every feature denied by default flags and never enables Tesla", async () => {
    const t = agencyDeps({ flags: () => ALL_FLAGS_OFF });
    const body = parse(await run(t.handler, ev(`${AGENCY}/status`, "GET", { sub: "u1" })));
    expect(Object.values(body.data.features).every((v) => v === false)).toBe(true);
  });
  it("tesla features stay denied even with the sandbox flags on", async () => {
    const t = agencyDeps();
    const body = parse(await run(t.handler, ev(`${AGENCY}/status`, "GET", { sub: "u1" })));
    expect(body.data.features.simulation).toBe(true);
    for (const f of ["tesla_account_linking", "tesla_location", "tesla_telemetry", "tesla_recorded_video", "tesla_live_video", "native_notifications"]) {
      expect(body.data.features[f]).toBe(false);
    }
  });
  it("flags off → simulation endpoints are 503", async () => {
    const t = agencyDeps({ flags: () => ALL_FLAGS_OFF });
    expect((await run(t.handler, ev(`${AGENCY}/simulation/matches`, "POST", { sub: "u1" }, match))).statusCode).toBe(503);
  });
  it("agency without entitlement is denied (tenant isolation: another agency's entitlement does not apply)", async () => {
    const t = agencyDeps({ entitledAgencies: ["some-other-agency"] });
    expect((await run(t.handler, ev(`${AGENCY}/simulation/matches`, "POST", { sub: "u1" }, match))).statusCode).toBe(503);
  });
  it("matches return pseudonymous candidates only — no participant, vehicle or phone identifiers", async () => {
    const t = agencyDeps();
    const res = await run(t.handler, ev(`${AGENCY}/simulation/matches`, "POST", { sub: "u1" }, match));
    expect(res.statusCode).toBe(200);
    const text = res.body ?? "";
    for (const secret of ["pa-1", "veh-1", "+1555", "participantId", "vehicleId", "phone"]) expect(text).not.toContain(secret);
    expect(parse(res).data.candidates).toHaveLength(1);
    expect(t.sink.events.length).toBeGreaterThan(0);
  });
  it("agencyId in the body is rejected (identity comes from the session only)", async () => {
    const t = agencyDeps();
    expect((await run(t.handler, ev(`${AGENCY}/simulation/matches`, "POST", { sub: "u1" }, { ...match, agencyId: "ag2" }))).statusCode).toBe(400);
  });
  it("simulated assistance requests only reach consenting participants through the mock provider", async () => {
    const t = agencyDeps();
    const res = await run(t.handler, ev(`${AGENCY}/simulation/assistance-requests`, "POST", { sub: "u1" }, { ...match, maxRecipients: 5 }));
    expect(res.statusCode).toBe(200);
    expect(t.provider.outbox).toHaveLength(1);
  });
  it("monthly request limit returns 429", async () => {
    const t = agencyDeps({ used: 5 });
    const res = await run(t.handler, ev(`${AGENCY}/simulation/assistance-requests`, "POST", { sub: "u1" }, { ...match, maxRecipients: 5 }));
    expect(res.statusCode).toBe(429);
    expect(t.provider.outbox).toHaveLength(0);
  });
  it("internal failures are opaque", async () => {
    const t = agencyDeps({ addonState: async () => { throw new Error("db password=hunter2"); } });
    const res = await run(t.handler, ev(`${AGENCY}/status`, "GET", { sub: "u1" }));
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain("hunter2");
  });
});
