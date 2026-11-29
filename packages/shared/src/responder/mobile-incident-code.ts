/**
 * Mobile incident codes — short, human-readable references used by NexCort iQ Field.
 *
 * A normal incident ID (`inc_<uuid>`) is far too long to read over radio or type on a phone,
 * and it looks like every other internal ID. The mobile code is deliberately different:
 *
 *   MI-7K3-Q9X
 *
 * - `MI` prefix ("Mobile Incident") so it can never be confused with a CAD incident number,
 *   an `inc_…` ID, or a unit call sign.
 * - Six Crockford base32 characters (no I, L, O, U) so it is unambiguous when read aloud.
 * - Derived deterministically from the incident ID (no storage, no migration). Both the API
 *   and the apps compute it with this exact algorithm; the Android contract test pins it.
 *
 * SECURITY: the code is a lookup alias only. It is NOT a secret and grants no access —
 * every resolution happens inside the caller's own agency and behind the normal
 * responder permission checks.
 */

const CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_PREFIX = "MI";
const CODE_LENGTH = 6;

export const MOBILE_INCIDENT_CODE_PREFIX = CODE_PREFIX;

/** 32-bit FNV-1a with a murmur3 finalizer (stable across JS runtimes; not cryptographic). */
function hash32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function group(chars: string): string {
  return `${CODE_PREFIX}-${chars.slice(0, 3)}-${chars.slice(3)}`;
}

/** Deterministic mobile code for an incident ID, e.g. `MI-7K3-Q9X`. */
export function deriveMobileIncidentCode(incidentId: string): string {
  let bits = hash32(incidentId) & 0x3fffffff; // 30 bits → 6 base32 characters
  let chars = "";
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    chars = CROCKFORD_ALPHABET[bits & 31] + chars;
    bits >>>= 5;
  }
  return group(chars);
}

/**
 * Normalizes whatever a person typed into the canonical `MI-XXX-XXX` form.
 * Tolerates case, spaces, missing/extra dashes and the Crockford look-alikes
 * (O→0, I/L→1). Returns `null` when the input is not a mobile code at all
 * (for example a raw `inc_…` ID or a CAD number).
 */
export function parseMobileIncidentCode(input: string): string | null {
  const compact = input.toUpperCase().replace(/[\s\-_.]/g, "");
  if (!compact.startsWith(CODE_PREFIX)) return null;
  const body = compact
    .slice(CODE_PREFIX.length)
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (body.length !== CODE_LENGTH) return null;
  for (const ch of body) {
    if (!CROCKFORD_ALPHABET.includes(ch)) return null;
  }
  return group(body);
}

/** True when `input` parses as a mobile incident code. */
export function isMobileIncidentCode(input: string): boolean {
  return parseMobileIncidentCode(input) !== null;
}
