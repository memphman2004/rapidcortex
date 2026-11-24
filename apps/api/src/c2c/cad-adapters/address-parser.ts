/**
 * US street-address parser for EIDO address mapping.
 *
 * Vendor CADs typically send a single free-form street string
 * ("123 N Main St Apt 4", "I-26 & US-78"). EIDO wants discrete
 * Number / PreDirectional / StreetName / StreetType / PostDirectional /
 * Unit / CrossStreet fields. This parser produces those with a
 * conservative fallback: when the string does not look like a US street
 * address, StreetName carries the full input (previous adapter behavior)
 * so no information is lost and FullAddress always holds the original.
 */

const DIRECTIONALS: Record<string, string> = {
  N: "N", NORTH: "N",
  S: "S", SOUTH: "S",
  E: "E", EAST: "E",
  W: "W", WEST: "W",
  NE: "NE", NORTHEAST: "NE",
  NW: "NW", NORTHWEST: "NW",
  SE: "SE", SOUTHEAST: "SE",
  SW: "SW", SOUTHWEST: "SW",
};

const STREET_TYPES: Record<string, string> = {
  ST: "St", STREET: "St",
  AVE: "Ave", AVENUE: "Ave", AV: "Ave",
  BLVD: "Blvd", BOULEVARD: "Blvd",
  RD: "Rd", ROAD: "Rd",
  DR: "Dr", DRIVE: "Dr",
  LN: "Ln", LANE: "Ln",
  CT: "Ct", COURT: "Ct",
  PL: "Pl", PLACE: "Pl",
  CIR: "Cir", CIRCLE: "Cir",
  TER: "Ter", TERRACE: "Ter",
  WAY: "Way",
  HWY: "Hwy", HIGHWAY: "Hwy",
  PKWY: "Pkwy", PARKWAY: "Pkwy",
  SQ: "Sq", SQUARE: "Sq",
  ALY: "Aly", ALLEY: "Aly",
  XING: "Xing", CROSSING: "Xing",
  LOOP: "Loop",
  TRL: "Trl", TRAIL: "Trl",
  PATH: "Path",
  PT: "Pt", POINT: "Pt",
  CV: "Cv", COVE: "Cv",
  RUN: "Run",
  ROW: "Row",
  WALK: "Walk",
  PIKE: "Pike",
  JCT: "Jct", JUNCTION: "Jct",
};

/** Highway designators or numbered roads ("I-26", "US-78", "SC-41", "County Rd 12"). */
const HIGHWAY_OR_NUMBERED = /^(?:I-?\d|US-?\d|SR-?\d|HWY-?\d|CR-?\d|CO-?\d|SC-?\d|NC-?\d|GA-?\d|FL-?\d|\d)/i;

/** Trailing unit designator: "Apt 4", "Ste 200", "#3", "Unit B". */
const UNIT_RE = /^(.*?)\s+(?:APT|APARTMENT|STE|SUITE|UNIT|BLDG|FL|FLOOR|RM|ROOM|LOT|TRLR|#)\s*\.?\s*([A-Z0-9-]+)\s*$/i;

const HOUSE_NUMBER_RE = /^\d{1,6}[A-Z]?$/i;
const HOUSE_NUMBER_RANGE_RE = /^\d+-\d+$/;

export interface ParsedStreetAddress {
  Number?: string;
  PreDirectional?: string;
  StreetName: string;
  StreetType?: string;
  PostDirectional?: string;
  Unit?: string;
  CrossStreet?: string;
  IntersectionType?: string;
}

function normalizeToken(token: string | undefined): string {
  return (token ?? "").replace(/[.,]/g, "").toUpperCase();
}

/**
 * Heuristic for "X and Y" intersection splits: the right-hand side must
 * itself look like a road (highway designator, number, or contains a
 * street-type/directional token) so place names like "Salt and Pepper
 * Diner" are not mis-split.
 */
function looksLikeStreet(segment: string): boolean {
  const trimmed = segment.trim();
  if (HIGHWAY_OR_NUMBERED.test(trimmed)) return true;
  return trimmed
    .split(/\s+/)
    .some((t) => STREET_TYPES[normalizeToken(t)] !== undefined || DIRECTIONALS[normalizeToken(t)] !== undefined);
}

function splitIntersection(input: string): [string, string] | null {
  const parts = input.split(/\s+&\s+|\s+\/\s+/);
  if (parts.length === 2 && parts[0] && parts[1]) return [parts[0].trim(), parts[1].trim()];
  const andMatch = input.match(/^(.*?)\s+and\s+(.+)$/i);
  if (andMatch && andMatch[1] && andMatch[2] && looksLikeStreet(andMatch[2])) {
    return [andMatch[1].trim(), andMatch[2].trim()];
  }
  return null;
}

function parseSingleStreet(segment: string): ParsedStreetAddress {
  let rest = segment.trim();
  const out: ParsedStreetAddress = { StreetName: rest };
  if (!rest) return out;

  const unitMatch = rest.match(UNIT_RE);
  if (unitMatch && unitMatch[1]) {
    rest = unitMatch[1].trim();
    out.Unit = unitMatch[2];
  }

  const tokens = rest.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return out;

  let i = 0;
  const first = tokens[0] ?? "";
  if (HOUSE_NUMBER_RE.test(first) || HOUSE_NUMBER_RANGE_RE.test(first)) {
    out.Number = first.toUpperCase();
    i = 1;
  }

  const pre = DIRECTIONALS[normalizeToken(tokens[i])];
  if (pre) {
    out.PreDirectional = pre;
    i += 1;
  }

  // Street type: last recognized type token after the street-name start.
  let typeIdx = -1;
  for (let j = tokens.length - 1; j > i; j--) {
    if (STREET_TYPES[normalizeToken(tokens[j])] !== undefined) {
      typeIdx = j;
      break;
    }
  }

  if (typeIdx > i) {
    out.StreetName = tokens.slice(i, typeIdx).join(" ");
    out.StreetType = STREET_TYPES[normalizeToken(tokens[typeIdx])];
    const post = DIRECTIONALS[normalizeToken(tokens[typeIdx + 1])];
    if (post && typeIdx + 1 === tokens.length - 1) {
      out.PostDirectional = post;
    }
  } else {
    const name = tokens.slice(i).join(" ");
    if (name) out.StreetName = name;
  }

  if (!out.StreetName) out.StreetName = segment.trim();
  return out;
}

/**
 * Parse a free-form vendor street string into EIDO address components.
 * Never throws; always returns a non-empty StreetName.
 */
export function parseStreetAddress(raw: string): ParsedStreetAddress {
  const input = (raw ?? "").trim();
  if (!input) return { StreetName: "UNKNOWN" };

  const intersection = splitIntersection(input);
  if (intersection) {
    const [first, cross] = intersection;
    const parsed = parseSingleStreet(first);
    return { ...parsed, CrossStreet: cross, IntersectionType: "AT" };
  }
  return parseSingleStreet(input);
}
