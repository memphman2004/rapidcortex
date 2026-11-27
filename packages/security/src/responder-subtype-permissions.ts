import type { ResponderSubtype } from "rapid-cortex-shared";
import { ALL_PERMISSIONS, type Permission } from "./permissions.js";
import { RESPONDER_UNIT_BASE_PERMISSIONS } from "./role-access-matrix-v2.js";

/**
 * Default permission templates per responder subtype.
 *
 * Per Priority 0 Section 3 & Section 4:
 * - Subtypes establish default operational workflows and baseline unit permissions.
 * - Subtypes NEVER auto-authorize sensitive data (`responder.transcripts.view`,
 *   `responder.caller.*`, `responder.video.live.view`, `responder.cameras.facility.view`,
 *   `responder.recordings.play`, `responder.cji.view`). Those require explicit grants.
 * - `responder.cji.view` additionally requires a sworn law-enforcement or supervisor
 *   subtype AND `cjiAddendumSigned === true` on the agency configuration.
 */
export const RESPONDER_SUBTYPE_DEFAULT_PERMISSIONS: Record<
  ResponderSubtype,
  readonly Permission[]
> = {
  law_enforcement: [...RESPONDER_UNIT_BASE_PERMISSIONS],
  fire: [...RESPONDER_UNIT_BASE_PERMISSIONS],
  ems: [...RESPONDER_UNIT_BASE_PERMISSIONS],
  campus_police: [...RESPONDER_UNIT_BASE_PERMISSIONS],
  campus_security: [...RESPONDER_UNIT_BASE_PERMISSIONS],
  venue_security: [...RESPONDER_UNIT_BASE_PERMISSIONS],
  transit_police: [...RESPONDER_UNIT_BASE_PERMISSIONS],
  transit_security: [...RESPONDER_UNIT_BASE_PERMISSIONS],
  emergency_management: [...RESPONDER_UNIT_BASE_PERMISSIONS],
  field_supervisor: [
    ...RESPONDER_UNIT_BASE_PERMISSIONS,
    "responder.assignments.manage",
    "responder.supervisor.view",
    "responder.incidents.unassigned.view",
  ],
  public_works: [...RESPONDER_UNIT_BASE_PERMISSIONS],
  other: [...RESPONDER_UNIT_BASE_PERMISSIONS],
};

/** Subtypes eligible to hold `responder.cji.view` when explicitly granted + CJIS addendum signed. */
export const CJI_ELIGIBLE_SUBTYPES: ReadonlySet<ResponderSubtype> = new Set<ResponderSubtype>([
  "law_enforcement",
  "campus_police",
  "transit_police",
  "field_supervisor",
]);

/** Permissions that are restricted to Responder-eligible explicit grants (never QA/billing/platform). */
export const EXPLICIT_GRANTABLE_RESPONDER_PERMISSIONS: ReadonlySet<Permission> = new Set<Permission>([
  "responder.assignments.view",
  "responder.assignments.acknowledge",
  "responder.status.update",
  "responder.unit.availability.update",
  "responder.messages.send",
  "responder.assignments.manage",
  "responder.supervisor.view",
  "responder.incidents.unassigned.view",
  "responder.transcripts.view",
  "responder.caller.identity.view",
  "responder.caller.contact.view",
  "responder.caller.location.live.view",
  "responder.video.live.view",
  "responder.cameras.facility.view",
  "responder.recordings.play",
  "responder.cji.view",
]);

const KNOWN_PERMISSIONS = new Set<string>(ALL_PERMISSIONS as readonly string[]);

export function resolveEffectiveResponderPermissions(params: {
  baseRolePermissions: ReadonlySet<Permission> | readonly Permission[];
  subtype: ResponderSubtype | null;
  explicitGrants?: readonly string[];
  explicitDenies?: readonly string[];
  cjiAddendumSigned?: boolean;
}): Set<Permission> {
  const effective = new Set<Permission>(
    params.baseRolePermissions instanceof Set
      ? params.baseRolePermissions
      : params.baseRolePermissions,
  );

  if (params.subtype) {
    for (const perm of RESPONDER_SUBTYPE_DEFAULT_PERMISSIONS[params.subtype] ?? []) {
      effective.add(perm);
    }
  }

  for (const raw of params.explicitGrants ?? []) {
    if (!KNOWN_PERMISSIONS.has(raw)) continue;
    const perm = raw as Permission;
    if (!EXPLICIT_GRANTABLE_RESPONDER_PERMISSIONS.has(perm)) continue;
    effective.add(perm);
  }

  // Enforce CJI fence: requires CJI-eligible subtype (or supervisor/rcsuperadmin base) AND signed addendum.
  if (effective.has("responder.cji.view")) {
    const subtypeOk = params.subtype ? CJI_ELIGIBLE_SUBTYPES.has(params.subtype) : false;
    if (!params.cjiAddendumSigned || !subtypeOk) {
      effective.delete("responder.cji.view");
    }
  }

  // Explicit denies always win over base or subtype grants.
  for (const raw of params.explicitDenies ?? []) {
    if (KNOWN_PERMISSIONS.has(raw)) {
      effective.delete(raw as Permission);
    }
  }

  return effective;
}
