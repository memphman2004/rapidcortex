/**
 * Mobile incident codes (`MI-7K3-Q9X`) — the short field reference for an incident.
 *
 * Mirrors `packages/shared/src/responder/mobile-incident-code.ts` exactly. The app does not
 * import the shared package at runtime, so `responder-contract.test.ts` pins this copy to the
 * shared implementation with fixed vectors. Change both together or the test fails.
 *
 * The code is a display/lookup alias only — never a secret and never an access grant.
 */

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const PREFIX = 'MI';
const CODE_LENGTH = 6;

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
  return `${PREFIX}-${chars.slice(0, 3)}-${chars.slice(3)}`;
}

/** Deterministic mobile code for an incident ID. */
export function deriveMobileIncidentCode(incidentId: string): string {
  let bits = hash32(incidentId) & 0x3fffffff;
  let chars = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    chars = ALPHABET[bits & 31] + chars;
    bits >>>= 5;
  }
  return group(chars);
}

/** Canonicalizes typed input to `MI-XXX-XXX`, or `null` when it is not a mobile code. */
export function parseMobileIncidentCode(input: string): string | null {
  const compact = input.toUpperCase().replace(/[\s\-_.]/g, '');
  if (!compact.startsWith(PREFIX)) return null;
  const body = compact.slice(PREFIX.length).replace(/O/g, '0').replace(/[IL]/g, '1');
  if (body.length !== CODE_LENGTH) return null;
  for (const ch of body) {
    if (!ALPHABET.includes(ch)) return null;
  }
  return group(body);
}
