import type { APIGatewayProxyEventV2 } from "aws-lambda";
import {
  ALL_PERMISSIONS,
  AUDIT_EVENT_TYPES,
  AuthorizationService,
  resolveEffectiveResponderPermissions,
  type Permission,
} from "rapid-cortex-security";
import {
  defaultFieldOperationalMode,
  isRcInternalOperator,
  isRcsuperadmin,
  normalizeSessionRole,
  parseResponderSubtype,
  resolveFieldOperationalModes,
  type AgencyResponderConfig,
  type CadAuthorityMode,
  type FieldOperationalMode,
  type Incident,
  type ResponderAssignment,
  type ResponderMembership,
  type ResponderSubtype,
  type UserContext,
} from "rapid-cortex-shared";
import { getVerifiedJwtClaims } from "../../lib/auth.js";
import { makeId } from "../../lib/ids.js";
import { AgencyRepository } from "../../repositories/agencyRepository.js";
import { AuditRepository } from "../../repositories/auditRepository.js";
import {
  ResponderOpsRepository,
  responderOpsRepository,
} from "../../repositories/responderOpsRepository.js";

const CACHE_TTL_MS = 30_000;

export class ResponderForbiddenError extends Error {
  readonly statusCode = 403;
  constructor(
    public readonly errorCode:
      | "FORBIDDEN"
      | "MEMBERSHIP_INACTIVE"
      | "SESSION_REVOKED"
      | "DEVICE_REVOKED"
      | "INCIDENT_ACCESS_DENIED"
      | "CROSS_TENANT_DENIED",
    message: string,
  ) {
    super(message);
    this.name = "ResponderForbiddenError";
  }
}

export type VerifiedResponderPrincipal = {
  user: UserContext;
  agencyId: string;
  normalizedRole: string;
  subtype: ResponderSubtype | null;
  membership: ResponderMembership | null;
  agencyConfig: AgencyResponderConfig;
  effectivePermissions: Set<Permission>;
  authorizedModes: FieldOperationalMode[];
  defaultMode: FieldOperationalMode | null;
  sessionEpoch: number;
};

type CachedEntry = {
  expiresAt: number;
  membership: ResponderMembership | null;
  agencyConfig: AgencyResponderConfig;
};

const membershipCache = new Map<string, CachedEntry>();

export function invalidateResponderAuthzCache(agencyId?: string, userId?: string): void {
  if (!agencyId) {
    membershipCache.clear();
    return;
  }
  if (userId) {
    membershipCache.delete(`${agencyId}#${userId}`);
    return;
  }
  for (const key of membershipCache.keys()) {
    if (key.startsWith(`${agencyId}#`)) {
      membershipCache.delete(key);
    }
  }
}

function inferDefaultSubtypeForRole(
  normalizedRole: string,
  jwtResponderClaim?: string | null,
): ResponderSubtype | null {
  const fromClaim = parseResponderSubtype(jwtResponderClaim);
  if (fromClaim) return fromClaim;
  switch (normalizedRole.toLowerCase()) {
    case "campus_security":
    case "campus_security_k12":
    case "campus_security_highered":
      return "campus_security";
    case "venue_security":
      return "venue_security";
    case "transit_security":
      return "transit_security";
    case "supervisor":
    case "campus_supervisor":
    case "campus_supervisor_k12":
    case "campus_supervisor_highered":
    case "venue_supervisor":
    case "transit_supervisor":
      return "field_supervisor";
    case "field_responder":
      return "other";
    default:
      return null;
  }
}

function inferDefaultAuthorityModeForVertical(vertical?: string | null): CadAuthorityMode {
  const v = String(vertical ?? "").trim().toLowerCase();
  if (v === "campus" || v === "venue" || v === "transit") {
    return "LOCAL_AUTHORITATIVE";
  }
  if (
    v === "911" ||
    v === "psap" ||
    v === "city" ||
    v === "county" ||
    v === "municipality" ||
    v === "regional_center" ||
    v === "state_agency"
  ) {
    return "CAD_READ_ONLY";
  }
  return "LOCAL_AUTHORITATIVE";
}

export class ResponderAuthzService {
  private readonly authz = new AuthorizationService();
  private readonly audits = new AuditRepository();
  private readonly agencies = new AgencyRepository();

  constructor(private readonly repo: ResponderOpsRepository = responderOpsRepository) {}

  /**
   * Six-layer authorization resolution:
   * 1. Server-side agency membership + sessionEpoch + device revocation check
   * 2. Product entitlement (enforced by caller via `requireResponder` before/alongside this)
   * 3. Base role (`normalizeSessionRole`)
   * 4. Responder subtype (`MEMBER#` authoritative over JWT `custom:responder_role`)
   * 5. Granular permissions (`AuthorizationService` + subtype template + `explicitGrants` - `explicitDenies` + CJI fence)
   * 6. Incident-level access (`assertCanAccessIncident`)
   */
  async resolvePrincipal(params: {
    user: UserContext;
    event?: APIGatewayProxyEventV2;
    targetAgencyId?: string;
    deviceId?: string;
    clientSessionEpoch?: number;
  }): Promise<VerifiedResponderPrincipal> {
    const { user, event, targetAgencyId, deviceId, clientSessionEpoch } = params;

    const effectiveAgencyId =
      isRcsuperadmin(user) && targetAgencyId?.trim()
        ? targetAgencyId.trim()
        : user.agencyId?.trim();

    if (!effectiveAgencyId) {
      await this.auditDenial(user, "NO_AGENCY", { reason: "Missing agency scope" });
      throw new ResponderForbiddenError("FORBIDDEN", "Agency scope is required.");
    }

    if (!isRcsuperadmin(user) && !isRcInternalOperator(user.role)) {
      if (targetAgencyId?.trim() && targetAgencyId.trim() !== user.agencyId) {
        await this.auditDenial(user, "CROSS_TENANT_DENIED", {
          requestedAgencyId: targetAgencyId,
        });
        throw new ResponderForbiddenError("CROSS_TENANT_DENIED", "Cross-tenant access denied.");
      }
    }

    const normalizedRole = normalizeSessionRole(user.role) || user.role;

    let jwtResponderRole: string | undefined;
    if (event) {
      try {
        const claims = await getVerifiedJwtClaims(event);
        const raw = claims?.["custom:responder_role"];
        if (typeof raw === "string") jwtResponderRole = raw;
      } catch {
        // Non-fatal; server membership remains authoritative.
      }
    }

    const defaultMode = inferDefaultAuthorityModeForVertical(user.vertical);
    const { membership, agencyConfig } = await this.loadServerState(
      effectiveAgencyId,
      user.userId,
      defaultMode,
    );

    if (membership && membership.status !== "active") {
      await this.auditDenial(user, "MEMBERSHIP_INACTIVE", {
        membershipStatus: membership.status,
      });
      throw new ResponderForbiddenError(
        "MEMBERSHIP_INACTIVE",
        `Responder membership is ${membership.status}.`,
      );
    }

    const sessionEpoch = membership?.sessionEpoch ?? 1;
    if (clientSessionEpoch !== undefined && clientSessionEpoch < sessionEpoch) {
      await this.auditDenial(user, "SESSION_REVOKED", {
        clientSessionEpoch,
        serverSessionEpoch: sessionEpoch,
      });
      throw new ResponderForbiddenError(
        "SESSION_REVOKED",
        "Session has been revoked by your agency administrator.",
      );
    }

    if (deviceId && this.repo.isConfigured()) {
      const device = await this.repo.getDevice(effectiveAgencyId, user.userId, deviceId);
      if (device && device.status === "revoked") {
        await this.auditDenial(user, "DEVICE_REVOKED", { deviceId });
        throw new ResponderForbiddenError(
          "DEVICE_REVOKED",
          "This device has been revoked.",
        );
      }
    }

    const subtype =
      membership?.responderSubtype ??
      inferDefaultSubtypeForRole(normalizedRole, jwtResponderRole);

    const baseRolePermissions = new Set<Permission>();
    for (const perm of ALL_PERMISSIONS) {
      if (this.authz.canPerform(user, perm)) {
        baseRolePermissions.add(perm);
      }
    }

    const effectivePermissions = resolveEffectiveResponderPermissions({
      baseRolePermissions,
      subtype,
      explicitGrants: membership?.explicitGrants,
      explicitDenies: membership?.explicitDenies,
      cjiAddendumSigned: agencyConfig.cjiAddendumSigned,
    });

    const authorizedModes = resolveFieldOperationalModes({
      role: normalizedRole,
      responderSubtype: subtype,
      agencyVertical: user.vertical,
      grantedPermissions: effectivePermissions,
    });

    const resolvedDefaultMode = defaultFieldOperationalMode({
      role: normalizedRole,
      responderSubtype: subtype,
      agencyVertical: user.vertical,
      authorizedModes,
    });

    return {
      user,
      agencyId: effectiveAgencyId,
      normalizedRole,
      subtype,
      membership,
      agencyConfig,
      effectivePermissions,
      authorizedModes,
      defaultMode: resolvedDefaultMode,
      sessionEpoch,
    };
  }

  async requirePermission(
    principal: VerifiedResponderPrincipal,
    permission: Permission,
    context?: Record<string, unknown>,
  ): Promise<void> {
    if (isRcsuperadmin(principal.user)) return;
    if (!principal.effectivePermissions.has(permission)) {
      await this.auditDenial(principal.user, "MISSING_PERMISSION", {
        requiredPermission: permission,
        subtype: principal.subtype,
        ...context,
      });
      throw new ResponderForbiddenError(
        "FORBIDDEN",
        `Missing required permission: ${permission}`,
      );
    }
  }

  /**
   * Layer 6 — Incident-level authorization.
   * Responders may only access incidents within their own agency, and only incidents
   * to which their unit or user is assigned unless `responder.incidents.unassigned.view`
   * (or supervisor/dispatcher role) is granted.
   */
  async assertCanAccessIncident(params: {
    principal: VerifiedResponderPrincipal;
    incident: Incident;
    incidentAssignments: readonly ResponderAssignment[];
  }): Promise<void> {
    const { principal, incident, incidentAssignments } = params;

    if (!isRcsuperadmin(principal.user) && incident.agencyId !== principal.agencyId) {
      await this.auditDenial(principal.user, "CROSS_TENANT_INCIDENT_DENIED", {
        incidentId: incident.incidentId,
        incidentAgencyId: incident.agencyId,
      });
      throw new ResponderForbiddenError(
        "CROSS_TENANT_DENIED",
        "Cross-agency incident access is denied for field responders.",
      );
    }

    if (
      isRcsuperadmin(principal.user) ||
      principal.effectivePermissions.has("responder.incidents.unassigned.view") ||
      principal.effectivePermissions.has("responder.supervisor.view") ||
      principal.effectivePermissions.has("field.command.view")
    ) {
      return;
    }

    const myUnitId = principal.membership?.assignedUnitId;
    const isAssigned = incidentAssignments.some(
      (a) =>
        a.assignedUserIds.includes(principal.user.userId) ||
        (Boolean(myUnitId) && a.unitId === myUnitId),
    );

    if (!isAssigned) {
      await this.auditDenial(principal.user, "UNASSIGNED_INCIDENT_DENIED", {
        incidentId: incident.incidentId,
        assignedUnitId: myUnitId ?? null,
      });
      throw new ResponderForbiddenError(
        "INCIDENT_ACCESS_DENIED",
        "You are not assigned to this incident.",
      );
    }
  }

  isActorAssignedToAssignment(
    principal: VerifiedResponderPrincipal,
    assignment: ResponderAssignment,
  ): boolean {
    if (
      isRcsuperadmin(principal.user) ||
      principal.effectivePermissions.has("responder.assignments.manage") ||
      principal.effectivePermissions.has("responder.supervisor.view")
    ) {
      return true;
    }
    if (assignment.assignedUserIds.includes(principal.user.userId)) return true;
    if (
      principal.membership?.assignedUnitId &&
      principal.membership.assignedUnitId === assignment.unitId
    ) {
      return true;
    }
    return false;
  }

  private async loadServerState(
    agencyId: string,
    userId: string,
    defaultMode: CadAuthorityMode,
  ): Promise<{ membership: ResponderMembership | null; agencyConfig: AgencyResponderConfig }> {
    const cacheKey = `${agencyId}#${userId}`;
    const now = Date.now();
    const hit = membershipCache.get(cacheKey);
    if (hit && hit.expiresAt > now) {
      return { membership: hit.membership, agencyConfig: hit.agencyConfig };
    }

    if (!this.repo.isConfigured()) {
      const fallbackConfig: AgencyResponderConfig = {
        agencyId,
        authorityMode: defaultMode,
        maxConcurrentAssignmentsPerUnit: 1,
        cadConfirmTimeoutSec: 45,
        inactivityLockSec: 900,
        autoAvailableOnLastClear: false,
        cjiAddendumSigned: false,
        updatedAt: new Date(0).toISOString(),
        updatedBy: "system:default",
        version: 1,
      };
      return { membership: null, agencyConfig: fallbackConfig };
    }

    // Also inspect AgencyRepository type if vertical wasn't in JWT.
    let resolvedDefaultMode = defaultMode;
    try {
      const agency = await this.agencies.get(agencyId);
      const verticalOrType = agency?.vertical ?? agency?.type;
      if (verticalOrType) {
        resolvedDefaultMode = inferDefaultAuthorityModeForVertical(verticalOrType);
      }
    } catch {
      // Keep vertical-inferred default.
    }

    const [membership, agencyConfig] = await Promise.all([
      this.repo.getMembership(agencyId, userId),
      this.repo.getAgencyConfig(agencyId, resolvedDefaultMode),
    ]);

    membershipCache.set(cacheKey, {
      expiresAt: now + CACHE_TTL_MS,
      membership,
      agencyConfig,
    });

    return { membership, agencyConfig };
  }

  private async auditDenial(
    user: UserContext,
    reasonCode: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    try {
      if (!user.agencyId) return;
      await this.audits.create({
        eventId: makeId("audit"),
        agencyId: user.agencyId,
        actorId: user.userId,
        actorRole: user.role,
        type: AUDIT_EVENT_TYPES.RESPONDER_AUTHZ_DENIED,
        resourceType: "agency",
        resourceId: user.agencyId,
        details: {
          reasonCode,
          ...details,
        },
        createdAt: new Date().toISOString(),
      });
    } catch {
      // Audit failure must never mask authorization enforcement.
    }
  }
}

export const responderAuthzService = new ResponderAuthzService();
