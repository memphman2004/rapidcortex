import { isValidIncidentTypeCode, type APCOIncidentTypeCode } from "../incident-types.js";

/** Preliminary CentralSquare call-type → APCO mapping. Confirmed once CS publishes codes. */
const CS_TO_APCO: Record<string, APCOIncidentTypeCode> = {
  MVC: "TC-MVC",
  MVA: "TC-MVC",
  CRASH: "TC-CRASH",
  PIACC: "TC-PI",
  HITRUN: "TC-HNR",
  FATAL: "TC-FAT",
  FIRESTR: "FI-STRUC",
  FIREVEH: "FI-VEH",
  MED: "ME-UNK",
  CARDIAC: "ME-CARDIAC",
  STROKE: "ME-STROKE",
  HAZMAT: "HM-UNK",
  ASLT: "LA-ASLT",
  ROB: "LA-ROB",
};

export function mapCSIncidentType(csType: string): APCOIncidentTypeCode | null {
  const trimmed = csType.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  if (CS_TO_APCO[upper]) return CS_TO_APCO[upper];
  if (isValidIncidentTypeCode(trimmed)) return trimmed;
  return null;
}

/** Reverse lookup built from CS_TO_APCO; first CS code wins on APCO collisions. */
const APCO_TO_CS: Record<string, string> = Object.fromEntries(
  Object.entries(CS_TO_APCO)
    .reverse()
    .map(([cs, apco]) => [apco, cs]),
);

/**
 * Best-effort APCO → CS native call-type code for outbound (hub → CS CAD)
 * writes. Falls back to any CS code in the same APCO category, then to the
 * APCO code itself — APCO is the cross-agency lingua franca and the vendor
 * maps unknown codes on their side.
 */
export function mapAPCOToCSIncidentType(apcoType: string): string {
  const upper = apcoType.trim().toUpperCase();
  if (!upper) return "OT";
  const direct = APCO_TO_CS[upper];
  if (direct) return direct;
  const prefix = upper.split("-")[0];
  for (const [cs, apco] of Object.entries(CS_TO_APCO)) {
    if (apco.startsWith(`${prefix}-`)) return cs;
  }
  return upper;
}
