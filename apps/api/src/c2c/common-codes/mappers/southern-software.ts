import { isValidIncidentTypeCode, type APCOIncidentTypeCode } from "../incident-types.js";

/** Preliminary SS native type → APCO mapping. Confirmed once SS publishes call-type docs. */
const SS_TO_APCO: Record<string, APCOIncidentTypeCode> = {
  MVA: "TC-MVC",
  MVC: "TC-MVC",
  CRASH: "TC-CRASH",
  PI: "TC-PI",
  HNR: "TC-HNR",
  FAT: "TC-FAT",
  FIRE: "FI-STRUC",
  STRUC: "FI-STRUC",
  VEHFIRE: "FI-VEH",
  EMS: "ME-UNK",
  MED: "ME-UNK",
  CHEST: "ME-CP",
  UNCON: "ME-UNC",
  OD: "ME-OD",
  TRAUMA: "ME-TRAUMA",
  HAZMAT: "HM-UNK",
  ASSAULT: "LA-ASLT",
  ROBBERY: "LA-ROB",
  BURG: "LA-BURG",
  SHOTS: "LA-SHOT",
  DOM: "LA-DOM",
};

export function mapSSIncidentType(ssType: string): APCOIncidentTypeCode | null {
  const trimmed = ssType.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  if (SS_TO_APCO[upper]) return SS_TO_APCO[upper];
  if (isValidIncidentTypeCode(trimmed)) return trimmed;
  return null;
}

/** Reverse lookup built from SS_TO_APCO; first SS code wins on APCO collisions. */
const APCO_TO_SS: Record<string, string> = Object.fromEntries(
  Object.entries(SS_TO_APCO)
    .reverse()
    .map(([ss, apco]) => [apco, ss]),
);

/**
 * Best-effort APCO → SS native call-type code for outbound (hub → SS CAD)
 * writes. Falls back to any SS code in the same APCO category, then to the
 * APCO code itself — APCO is the cross-agency lingua franca and the vendor
 * maps unknown codes on their side.
 */
export function mapAPCOToSSIncidentType(apcoType: string): string {
  const upper = apcoType.trim().toUpperCase();
  if (!upper) return "OT";
  const direct = APCO_TO_SS[upper];
  if (direct) return direct;
  const prefix = upper.split("-")[0];
  for (const [ss, apco] of Object.entries(SS_TO_APCO)) {
    if (apco.startsWith(`${prefix}-`)) return ss;
  }
  return upper;
}
