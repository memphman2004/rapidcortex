import {
  HOSPITAL_ASSIGNABLE_ROLES,
  campusMatrixRoleFromRole,
  migrateLegacyRapidCortexRoleTokenValue,
  type HospitalAssignableRole,
} from "rapid-cortex-shared/auth/rapid-cortex-roles";
import { isAgencyRole, isRcInternalOperator, isRcsuperadmin } from "rapid-cortex-shared/tenancy/principal";
import type { AgencyRole, UserContext, UserRole } from "rapid-cortex-shared/types";

/** Fields permission checks read. Narrower than UserContext so callers that carry only identity fields type-check. */
type AuthzSubject = { role: string; agencyId: string; userId: string };
import {
  ALL_PERMISSIONS,
  defaultPermissionForRole,
  isRcitadminCrossTenantPermission,
  type Permission,
} from "./permissions.js";
import {
  CAMPUS_ROLE_BASE_MAP,
  canCampusRolePerform,
  canVenueRolePerform,
  canTransitRolePerform,
  isCampusRole,
  isVenueRole,
  isTransitRole,
  isCallAssistRole,
  type CampusRole,
  type VenueRole,
  type TransitRole,
  type CallAssistRole,
} from "./role-access-matrix-v2.js";

function resolveVenueMatrixRole(role: string): VenueRole | null {
  const upper = role.trim().toUpperCase();
  if (isVenueRole(upper)) return upper;
  const migrated = migrateLegacyRapidCortexRoleTokenValue(role);
  if (migrated === "venue_guest") return "VENUE_GUEST_SERVICES";
  return null;
}

function resolveCallAssistMatrixRole(role: string): CallAssistRole | null {
  const upper = role.trim().toUpperCase();
  if (isCallAssistRole(upper)) return upper;
  const migrated = migrateLegacyRapidCortexRoleTokenValue(role);
  const mapped =
    migrated === "call_assist_admin"
      ? "CALL_ASSIST_ADMIN"
      : migrated === "call_assist_supervisor"
        ? "CALL_ASSIST_SUPERVISOR"
        : migrated === "call_assist_operator"
          ? "CALL_ASSIST_OPERATOR"
          : null;
  return mapped && isCallAssistRole(mapped) ? mapped : null;
}

function resolveTransitMatrixRole(role: string): TransitRole | null {
  const upper = role.trim().toUpperCase();
  if (isTransitRole(upper)) return upper;
  const migrated = migrateLegacyRapidCortexRoleTokenValue(role);
  const mapped =
    migrated === "transit_admin"
      ? "TRANSIT_ADMIN"
      : migrated === "transit_supervisor"
        ? "TRANSIT_SUPERVISOR"
        : migrated === "transit_security"
          ? "TRANSIT_SECURITY"
          : migrated === "transit_operator"
            ? "TRANSIT_OPERATOR"
            : null;
  return mapped && isTransitRole(mapped) ? mapped : null;
}

/**
 * Session tokens are product-suffixed (`campus_admin_k12` / `campus_admin_highered`);
 * matrix keys remain family names (`CAMPUS_ADMIN`, …).
 */
function resolveCampusMatrixRole(role: string): CampusRole | null {
  const upper = role.trim().toUpperCase().replace(/-/g, "_");
  // Exact family key (legacy Cognito or matrix tests)
  if (isCampusRole(upper)) return upper;
  // Strip product suffix from Cognito tokens: CAMPUS_ADMIN_K12 → CAMPUS_ADMIN
  const stripped = upper.replace(/_HIGHERED$/, "").replace(/_K12$/, "");
  if (stripped !== upper && isCampusRole(stripped)) return stripped;

  const matrix = campusMatrixRoleFromRole(role);
  if (matrix && isCampusRole(matrix)) return matrix;
  return null;
}

function resolveRoleAlias(role: UserRole | string): UserRole {
  const raw = String(role ?? "").trim();
  const campusMatrix = resolveCampusMatrixRole(raw);
  if (campusMatrix) {
    const campusMapped = CAMPUS_ROLE_BASE_MAP[campusMatrix];
    if (campusMapped) return campusMapped;
  }
  const campusMapped =
    CAMPUS_ROLE_BASE_MAP[raw as keyof typeof CAMPUS_ROLE_BASE_MAP] ??
    CAMPUS_ROLE_BASE_MAP[raw.toUpperCase() as keyof typeof CAMPUS_ROLE_BASE_MAP];
  if (campusMapped) return campusMapped;
  return (migrateLegacyRapidCortexRoleTokenValue(raw) ?? raw) as UserRole;
}

/**
 * Central RBAC checks — mirror in UI route guards and API handlers.
 */
export class AuthorizationService {
  canAccessAdminRoutes(user: UserContext): boolean {
    return user.role === "agencyadmin" || user.role === "agencyit" || isRcsuperadmin({ role: user.role as UserRole, agencyId: user.agencyId });
  }

  /** Operational supervisor workspaces (dispatcher oversight). */
  canAccessSupervisorRoutes(user: UserContext): boolean {
    const role =
      migrateLegacyRapidCortexRoleTokenValue(user.role) ?? user.role;
    return (
      role === "supervisor" ||
      role === "agencyadmin" ||
      isRcsuperadmin({ role: user.role as UserRole, agencyId: user.agencyId })
    );
  }

  canDispatch(user: UserContext): boolean {
    return this.isKnownRole(user.role);
  }

  /** Platform agency list/create — RC internal operators (not agency tenants). */
  canManageAgencies(user: UserContext): boolean {
    return isRcsuperadmin({ role: user.role as UserRole, agencyId: user.agencyId }) || isRcInternalOperator(user.role);
  }

  canCreateInvite(user: UserContext, targetAgencyId: string): boolean {
    if (isRcsuperadmin({ role: user.role as UserRole, agencyId: user.agencyId })) return true;
    if (!user.agencyId || user.agencyId !== targetAgencyId) return false;
    if (user.role === "agencyadmin") return true;
    // Campus / venue admins manage staff invites inside their own tenant.
    if (resolveCampusMatrixRole(String(user.role)) === "CAMPUS_ADMIN") return true;
    if (resolveVenueMatrixRole(String(user.role)) === "VENUE_ADMIN") return true;
    if (resolveTransitMatrixRole(String(user.role)) === "TRANSIT_ADMIN") return true;
    if (resolveCallAssistMatrixRole(String(user.role)) === "CALL_ASSIST_ADMIN") return true;
    return false;
  }

  assertAgencyAdminManagingSameAgency(user: AuthzSubject, targetAgencyId: string): void {
    if (isRcsuperadmin({ role: user.role as UserRole, agencyId: user.agencyId })) return;
    if (user.role === "agencyadmin" && user.agencyId === targetAgencyId) return;
    if (resolveCampusMatrixRole(String(user.role)) === "CAMPUS_ADMIN" && user.agencyId === targetAgencyId) {
      return;
    }
    if (resolveTransitMatrixRole(String(user.role)) === "TRANSIT_ADMIN" && user.agencyId === targetAgencyId) {
      return;
    }
    if (resolveCallAssistMatrixRole(String(user.role)) === "CALL_ASSIST_ADMIN" && user.agencyId === targetAgencyId) {
      return;
    }
    const err = new Error("FORBIDDEN");
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  assertAssignableAgencyRole(role: AgencyRole): void {
    if (!isAgencyRole(role)) {
      const err = new Error("INVALID_ROLE");
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }
  }

  assertAssignableHospitalRole(role: HospitalAssignableRole): void {
    if (!(HOSPITAL_ASSIGNABLE_ROLES as readonly string[]).includes(role)) {
      const err = new Error("INVALID_ROLE");
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }
  }

  canManageHospitalUsers(user: UserContext, hospitalId: string): boolean {
    if (isRcsuperadmin({ role: user.role as UserRole, agencyId: user.agencyId })) return true;
    if (user.role === "agencyadmin" && user.agencyId) return true;
    const role = migrateLegacyRapidCortexRoleTokenValue(user.role) ?? user.role;
    if (
      role === "hospitaladmin" &&
      user.hospitalId === hospitalId &&
      user.agencyId
    ) {
      return true;
    }
    return false;
  }

  requireRole(user: UserContext, allowed: UserRole[]): void {
    if (isRcsuperadmin({ role: user.role as UserRole, agencyId: user.agencyId })) return;
    if (!allowed.includes(user.role)) {
      const err = new Error("FORBIDDEN_ROLE");
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }
  }

  /**
   * Boolean form of {@link assertCanPerform}. Returns `true` when the caller's
   * role grants the named permission per Role Access Matrix v2.0, with two
   * elevation rules baked in:
   *
   *   1. `rcsuperadmin` is the universal escape hatch (always `true`).
   *   2. `rcitadmin` is granted the cross-tenant slice enumerated in
   *      {@link RCITADMIN_CROSS_TENANT_PERMISSIONS} regardless of agency
   *      boundary. (Agency-scoped helpers like {@link AgencyScopeResolver}
   *      remain responsible for tenant filtering on the data itself.)
   *
   * Mirror this check in UI route guards so the server-side denial path is
   * never the first signal a user sees.
   */
  canPerform(user: AuthzSubject, permission: Permission | string): boolean {
    if (isRcsuperadmin({ role: user.role as UserRole, agencyId: user.agencyId })) return true;
    const permissionKey = String(permission);
    const rawRole = String(user.role ?? "").trim();
    const campusRole = resolveCampusMatrixRole(rawRole);
    if (
      campusRole &&
      (permissionKey.startsWith("campus.") ||
        permissionKey.startsWith("locations.") ||
        permissionKey.startsWith("alerts.") ||
        permissionKey.startsWith("clery.") ||
        permissionKey.startsWith("physical.") ||
        permissionKey.startsWith("vision.") ||
        permissionKey.startsWith("video.") ||
        permissionKey.startsWith("asl."))
    ) {
      return canCampusRolePerform(campusRole, permissionKey);
    }
    const venueRole = resolveVenueMatrixRole(rawRole);
    if (
      venueRole &&
      (permissionKey.startsWith("venue.") ||
        permissionKey.startsWith("locations.") ||
        permissionKey.startsWith("alerts.") ||
        permissionKey.startsWith("physical.") ||
        permissionKey.startsWith("vision.") ||
        permissionKey.startsWith("video.") ||
        permissionKey.startsWith("asl."))
    ) {
      return canVenueRolePerform(venueRole, permissionKey);
    }
    const transitRole = resolveTransitMatrixRole(rawRole);
    if (
      transitRole &&
      (permissionKey.startsWith("transit.") ||
        permissionKey.startsWith("locations.") ||
        permissionKey.startsWith("alerts.") ||
        permissionKey.startsWith("physical.") ||
        permissionKey.startsWith("vision.") ||
        permissionKey.startsWith("video.") ||
        permissionKey.startsWith("asl."))
    ) {
      return canTransitRolePerform(transitRole, permissionKey);
    }
    if (!(ALL_PERMISSIONS as readonly string[]).includes(permissionKey)) return false;
    const typedPermission = permissionKey as Permission;
    const role = resolveRoleAlias(user.role);
    if (role === "rcitadmin" && isRcitadminCrossTenantPermission(typedPermission)) return true;
    return defaultPermissionForRole(role, typedPermission);
  }

  /**
   * Fine-grained permission gate intended at the entry point of every HTTP /
   * Lambda handler that mutates or reads sensitive tenant data. Throws a
   * 403-shaped error (`statusCode = 403`, `message = "FORBIDDEN_PERMISSION"`)
   * when {@link canPerform} returns `false`. The thrown error carries a
   * `permission` field so audit logs / handler error mappers can record which
   * permission was denied without leaking the matrix to the response body.
   *
   * @example
   *   const auth = new AuthorizationService();
   *   auth.assertCanPerform(user, "qa.scorecards_create");
   *   // ... proceed with handler logic
   */
  assertCanPerform(user: AuthzSubject, permission: Permission | string): void {
    if (this.canPerform(user, permission)) return;
    const err = new Error("FORBIDDEN_PERMISSION") as Error & {
      statusCode?: number;
      permission?: string;
    };
    err.statusCode = 403;
    err.permission = String(permission);
    throw err;
  }

  private isKnownRole(role: UserRole): boolean {
    const e = resolveRoleAlias(role);
    return (
      e === "dispatcher" ||
      e === "supervisor" ||
      e === "agencyadmin" ||
      e === "agencyit" ||
      e === "analyst" ||
      e === "auditor" ||
      e === "rcsuperadmin" ||
      e === "rcadmin" ||
      e === "rcitadmin" ||
      e === "hospitaladmin" ||
      e === "hospitalstaff"
    );
  }
}
