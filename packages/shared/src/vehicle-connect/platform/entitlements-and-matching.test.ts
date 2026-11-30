import { describe, expect, it } from "vitest";
import {
  defaultDisabledEntitlement,
  evaluateAgencyEntitlement,
  haversineMeters,
  matchSimulatedVehicles,
  toAgencyCandidateView,
  vehicleConnectAgencyEntitlementSchema,
  type VehicleConnectSimulatedVehicle,
} from "./index.js";

const now = new Date("2026-06-01T12:00:00.000Z");
const full = vehicleConnectAgencyEntitlementSchema.parse({
  agencyId: "ag1",
  enabled: true,
  accessMode: "full",
  capabilities: { recordedFootage: true, liveVideo: false, manufacturerIntegrations: ["tesla"], responderSharing: true },
  limits: { assistanceRequestsPerMonth: 10, storageGb: 5 },
});
const decide = (over: Partial<Parameters<typeof evaluateAgencyEntitlement>[0]> = {}) =>
  evaluateAgencyEntitlement({ addonEnabled: true, parentAddonEnabled: true, entitlement: full, need: { kind: "access" }, now, ...over });

describe("agency entitlement", () => {
  it("defaults to disabled with zero limits", () => {
    const d = defaultDisabledEntitlement("ag1");
    expect(d).toMatchObject({ enabled: false, accessMode: "none", capabilities: { recordedFootage: false, liveVideo: false, responderSharing: false, manufacturerIntegrations: [] }, limits: { assistanceRequestsPerMonth: 0, storageGb: 0 } });
    expect(decide({ entitlement: d })).toMatchObject({ allowed: false, reason: "ENTITLEMENT_DISABLED" });
  });
  it("does not auto-enable existing iQ Vision subscribers: the dedicated add-on is required", () => {
    expect(decide({ addonEnabled: undefined })).toMatchObject({ reason: "ADDON_NOT_ENABLED" });
    expect(decide({ addonEnabled: false })).toMatchObject({ reason: "ADDON_NOT_ENABLED" });
    expect(decide({ parentAddonEnabled: false })).toMatchObject({ reason: "PARENT_ADDON_NOT_ENABLED" });
    expect(decide({ entitlement: undefined })).toMatchObject({ reason: "ENTITLEMENT_MISSING" });
    expect(decide({ entitlement: { agencyId: 5 } })).toMatchObject({ reason: "ENTITLEMENT_MISSING" });
    expect(decide()).toEqual({ allowed: true });
  });
  it("pilot access expires", () => {
    const pilot = { ...full, accessMode: "pilot" as const };
    expect(decide({ entitlement: pilot })).toMatchObject({ reason: "PILOT_EXPIRED" });
    expect(decide({ entitlement: { ...pilot, pilotExpiresAt: "2026-05-01T00:00:00.000Z" } })).toMatchObject({ reason: "PILOT_EXPIRED" });
    expect(decide({ entitlement: { ...pilot, pilotExpiresAt: "2026-07-01T00:00:00.000Z" } })).toEqual({ allowed: true });
  });
  it("evaluates capabilities and limits", () => {
    expect(decide({ need: { kind: "recordedFootage" } }).allowed).toBe(true);
    expect(decide({ need: { kind: "liveVideo" } })).toMatchObject({ reason: "CAPABILITY_NOT_ENTITLED" });
    expect(decide({ need: { kind: "manufacturer", manufacturer: "tesla" } }).allowed).toBe(true);
    expect(decide({ need: { kind: "manufacturer", manufacturer: "rivian" } })).toMatchObject({ reason: "CAPABILITY_NOT_ENTITLED" });
    expect(decide({ need: { kind: "assistanceRequest", usedThisMonth: 9 } }).allowed).toBe(true);
    expect(decide({ need: { kind: "assistanceRequest", usedThisMonth: 10 } })).toMatchObject({ reason: "LIMIT_EXCEEDED" });
    expect(decide({ need: { kind: "storage", usedGb: 4, additionalGb: 2 } })).toMatchObject({ reason: "LIMIT_EXCEEDED" });
  });
});

const veh = (over: Partial<VehicleConnectSimulatedVehicle>): VehicleConnectSimulatedVehicle => ({
  vehicleId: "v1",
  participantId: "p1",
  lat: 41.6611,
  lon: -91.5302,
  positionAt: "2026-06-01T11:59:30.000Z",
  participating: true,
  locationConsentGranted: true,
  phoneVerification: "simulated",
  phoneE164: "+15555550123",
  ...over,
});
const req = { incidentLat: 41.6611, incidentLon: -91.5302, radiusMeters: 500, maxPositionAgeSeconds: 120, now };

describe("simulated vehicle matching", () => {
  it("matches consenting, participating, fresh, in-radius vehicles only", () => {
    const matches = matchSimulatedVehicles(
      [
        veh({ vehicleId: "ok" }),
        veh({ vehicleId: "no-consent", locationConsentGranted: false }),
        veh({ vehicleId: "withdrawn", participating: false }),
        veh({ vehicleId: "stale", positionAt: "2026-06-01T11:00:00.000Z" }),
        veh({ vehicleId: "future", positionAt: "2026-06-01T13:00:00.000Z" }),
        veh({ vehicleId: "far", lat: 41.7611 }),
      ],
      req,
      "pseudonym-key",
    );
    expect(matches.map((m) => m.internal.vehicleId)).toEqual(["ok"]);
  });
  it("exposes pseudonymous candidates to agencies: no identity, no exact position", () => {
    const [m] = matchSimulatedVehicles([veh({ participantId: "participant-secret", vehicleId: "veh-secret", lat: 41.6612 })], req, "k");
    const view = JSON.stringify(toAgencyCandidateView(m!));
    expect(view).not.toContain("participant-secret");
    expect(view).not.toContain("veh-secret");
    expect(view).not.toContain("41.66");
    expect(Object.keys(toAgencyCandidateView(m!)).sort()).toEqual(["candidateRef", "distanceBand"]);
  });
  it("pseudonyms differ across keys and requests", () => {
    const a = matchSimulatedVehicles([veh({})], req, "k1")[0]!.candidateRef;
    const b = matchSimulatedVehicles([veh({})], req, "k2")[0]!.candidateRef;
    expect(a).not.toBe(b);
  });
  it("haversine is sane", () => {
    expect(Math.round(haversineMeters(0, 0, 0, 1))).toBeGreaterThan(111_000);
    expect(haversineMeters(10, 10, 10, 10)).toBe(0);
  });
});
