/**
 * Simulated vehicle matching (Phase 1). Pure and deterministic. Works ONLY on simulated vehicles that
 * carry explicit participant consent for incident matching. Agencies receive pseudonymous candidates:
 * no participant identity, contact data, VIN or exact position.
 */
import { createHmac } from "node:crypto";

export interface VehicleConnectSimulatedVehicle {
  vehicleId: string;
  participantId: string;
  lat: number;
  lon: number;
  /** ISO time of the last (simulated) position. */
  positionAt: string;
  participating: boolean;
  /** Explicit consent for location use in incident matching. */
  locationConsentGranted: boolean;
  phoneVerification: "otp_verified" | "simulated" | "unverified";
  /** Simulated E.164 number (fixtures use the reserved 555-01xx range). Internal only. */
  phoneE164: string;
}

export interface VehicleConnectMatchRequest {
  incidentLat: number;
  incidentLon: number;
  radiusMeters: number;
  /** Positions older than this are ignored. */
  maxPositionAgeSeconds: number;
  now?: Date;
  maxCandidates?: number;
}

export interface VehicleConnectMatchCandidate {
  /** Opaque per-request pseudonym; cannot be reversed or correlated across requests. */
  candidateRef: string;
  distanceBand: "under_100m" | "100_250m" | "250_500m" | "500_1000m" | "over_1000m";
  /** Internal only (never serialized to agencies). */
  internal: { vehicleId: string; participantId: string; phoneE164: string; distanceMeters: number };
}

export function haversineMeters(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

function band(distance: number): VehicleConnectMatchCandidate["distanceBand"] {
  if (distance < 100) return "under_100m";
  if (distance < 250) return "100_250m";
  if (distance < 500) return "250_500m";
  if (distance < 1000) return "500_1000m";
  return "over_1000m";
}

export function matchSimulatedVehicles(
  vehicles: readonly VehicleConnectSimulatedVehicle[],
  req: VehicleConnectMatchRequest,
  pseudonymKey: string,
): VehicleConnectMatchCandidate[] {
  const nowMs = (req.now ?? new Date()).getTime();
  const out: VehicleConnectMatchCandidate[] = [];
  for (const v of vehicles) {
    if (!v.participating || !v.locationConsentGranted) continue;
    const at = Date.parse(v.positionAt);
    if (Number.isNaN(at) || nowMs - at > req.maxPositionAgeSeconds * 1000 || at > nowMs + 60_000) continue;
    const d = haversineMeters(req.incidentLat, req.incidentLon, v.lat, v.lon);
    if (d > req.radiusMeters) continue;
    out.push({
      candidateRef: createHmac("sha256", pseudonymKey).update(`${v.vehicleId}|${req.incidentLat}|${req.incidentLon}|${nowMs}`).digest("hex").slice(0, 24),
      distanceBand: band(d),
      internal: { vehicleId: v.vehicleId, participantId: v.participantId, phoneE164: v.phoneE164, distanceMeters: d },
    });
  }
  out.sort((a, b) => a.internal.distanceMeters - b.internal.distanceMeters);
  return out.slice(0, req.maxCandidates ?? 25);
}

/** What an agency may see. */
export function toAgencyCandidateView(c: VehicleConnectMatchCandidate): { candidateRef: string; distanceBand: VehicleConnectMatchCandidate["distanceBand"] } {
  return { candidateRef: c.candidateRef, distanceBand: c.distanceBand };
}
