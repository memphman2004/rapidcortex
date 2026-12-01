import { normalizeSessionRole } from "../auth/rapid-cortex-roles.js";
import { isRcInternalOperator, isRcsuperadmin } from "../tenancy/principal.js";
import type { UserContext } from "../types.js";
import type { AslProductSurface } from "./types.js";

const ASL_OPERATOR_ROLES = new Set([
  "dispatcher",
  "supervisor",
  "agencyadmin",
  "agencyit",
  "campus_admin_k12",
  "campus_admin_highered",
  "campus_supervisor_k12",
  "campus_supervisor_highered",
  "campus_security_k12",
  "campus_security_highered",
  "campus_dispatch_k12",
  "campus_dispatch_highered",
  "campus_counselor_k12",
  "campus_counselor_highered",
  "venue_admin",
  "venue_supervisor",
  "venue_security",
  "venue_operator",
  "transit_admin",
  "transit_supervisor",
  "transit_security",
  "transit_operator",
  "hospital_admin",
  "hospital_supervisor",
  "hospital_staff",
  "hospital_coord",
  "hospitaladmin",
  "hospitalstaff",
  "call_assist_admin",
  "call_assist_supervisor",
  "call_assist_operator",
  "field_responder",
]);

const ASL_ADMIN_ROLES = new Set([
  "agencyadmin",
  "agencyit",
  "campus_admin_k12",
  "campus_admin_highered",
  "venue_admin",
  "transit_admin",
  "hospital_admin",
  "hospitaladmin",
  "call_assist_admin",
]);

const ASL_READ_AUDIT_ROLES = new Set([
  ...ASL_OPERATOR_ROLES,
  "analyst",
  "auditor",
  "campus_faculty_k12",
  "campus_faculty_highered",
]);

const ASL_ANNOUNCEMENT_APPROVER_ROLES = new Set([
  "agencyadmin",
  "supervisor",
  "campus_admin_k12",
  "campus_admin_highered",
  "campus_supervisor_k12",
  "campus_supervisor_highered",
  "venue_admin",
  "venue_supervisor",
  "transit_admin",
  "transit_supervisor",
]);

function resolvedRole(user: Pick<UserContext, "role">): string {
  return String(normalizeSessionRole(String(user.role ?? ""))).toLowerCase();
}

function sameAgency(user: Pick<UserContext, "agencyId">, agencyId: string): boolean {
  return Boolean(agencyId) && user.agencyId === agencyId;
}

export function canStartAslSession(
  user: Pick<UserContext, "role" | "agencyId">,
  agencyId: string,
  _surface?: AslProductSurface,
): boolean {
  if (isRcsuperadmin(user) || isRcInternalOperator(user.role)) return true;
  if (!sameAgency(user, agencyId)) return false;
  return ASL_OPERATOR_ROLES.has(resolvedRole(user));
}

export function canViewAslSession(
  user: Pick<UserContext, "role" | "agencyId">,
  agencyId: string,
): boolean {
  if (isRcsuperadmin(user) || isRcInternalOperator(user.role)) return true;
  if (!sameAgency(user, agencyId)) return false;
  return ASL_READ_AUDIT_ROLES.has(resolvedRole(user));
}

export function canEscalateAslToHuman(
  user: Pick<UserContext, "role" | "agencyId">,
  agencyId: string,
): boolean {
  if (isRcsuperadmin(user) || isRcInternalOperator(user.role)) return true;
  if (!sameAgency(user, agencyId)) return false;
  // Guest services and operational roles may always escalate to human assistance when in-tenant.
  return ASL_OPERATOR_ROLES.has(resolvedRole(user)) || resolvedRole(user) === "venue_guest";
}

export function canManageAslPolicy(
  user: Pick<UserContext, "role" | "agencyId">,
  agencyId: string,
): boolean {
  if (isRcsuperadmin(user) || isRcInternalOperator(user.role)) return true;
  if (!sameAgency(user, agencyId)) return false;
  return ASL_ADMIN_ROLES.has(resolvedRole(user));
}

export function canViewAslUsageAndStatus(
  user: Pick<UserContext, "role" | "agencyId">,
  agencyId: string,
): boolean {
  if (isRcsuperadmin(user) || isRcInternalOperator(user.role)) return true;
  if (!sameAgency(user, agencyId)) return false;
  const r = resolvedRole(user);
  return ASL_ADMIN_ROLES.has(r) || r === "supervisor" || r === "analyst" || r === "auditor";
}

export function canApproveAslAnnouncement(
  user: Pick<UserContext, "role" | "agencyId">,
  agencyId: string,
): boolean {
  if (isRcsuperadmin(user) || isRcInternalOperator(user.role)) return true;
  if (!sameAgency(user, agencyId)) return false;
  return ASL_ANNOUNCEMENT_APPROVER_ROLES.has(resolvedRole(user));
}
