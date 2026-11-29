import type { UserRole } from "../types.js";
import {
  migrateLegacyRapidCortexRoleTokenValue,
  resolveHospitalPortalDashboardHref,
} from "./rapid-cortex-roles.js";
import { salesContractorMayAccessPath } from "./sales-contractor-paths.js";

export type RCVertical =
  | "platform"
  | "911"
  | "campus"
  | "venue"
  | "hospital"
  | "transit"
  | "call_assist"
  | "responder";

const LEGACY_ROLE_MAP: Record<string, UserRole> = {
  admin: "agencyadmin",
  it_admin: "agencyit",
  platform_superadmin: "rcsuperadmin",
  readonly_auditor: "auditor",
};

/** Normalize legacy Cognito role tokens to canonical dashboard roles. */
export function normalizeRole(role: string): UserRole {
  const raw = String(role).trim().toLowerCase();
  if (raw === "staff") return "staff" as UserRole;
  const mapped = LEGACY_ROLE_MAP[raw];
  if (mapped) return mapped;
  const migrated = migrateLegacyRapidCortexRoleTokenValue(String(role).trim());
  return (migrated ?? raw) as UserRole;
}

/** Jurisdiction slug for 911 routes — first two agencyId segments when present. */
export function jurisdictionFromAgencyId(agencyId: string): string {
  const parts = agencyId.split("-").filter(Boolean);
  if (parts.length >= 2) return `${parts[0]}-${parts[1]}`;
  return parts[0] ?? "rc";
}

function effectiveRole(role: UserRole | string): string {
  return normalizeRole(String(role)).toLowerCase();
}

export function verticalFromRole(role: UserRole | string): RCVertical {
  const r = effectiveRole(role);
  if (r.startsWith("rc") || r === "salescontractor") return "platform";
  if (r.startsWith("campus_")) return "campus";
  if (r.startsWith("venue_")) return "venue";
  if (r.startsWith("hospital_") || r === "hospitaladmin" || r === "hospitalstaff") return "hospital";
  if (r.startsWith("transit_")) return "transit";
  if (r.startsWith("call_assist_")) return "call_assist";
  if (r === "field_responder") return "responder";
  return "911";
}

/** Venue code segment for `/app/venue/{code}` routes (matches web `extractVenueCode`). */
export function venueCodeFromAgencyId(agencyId: string): string {
  const raw = agencyId.trim();
  const match = raw.match(/(?:test-)?venue-(.+)$/i);
  return (match?.[1] ?? raw).toUpperCase().replace(/-/g, "");
}

/** Transit code segment for `/transit/{code}` routes (matches web `extractTransitCode`). */
export function transitCodeFromAgencyId(agencyId: string): string {
  const raw = agencyId.trim();
  const match = raw.match(/(?:test-)?transit-(.+)$/i);
  return (match?.[1] ?? raw).toUpperCase().replace(/-/g, "");
}

function venueCodeDashboardPath(agencyId: string): string {
  return `/app/venue/${venueCodeFromAgencyId(agencyId)}`;
}

export function dashboardRouteFromRole(role: UserRole | string, agencyId: string): string {
  const raw = String(role).trim().toLowerCase();
  if (raw === "staff") return "/not-authorized";

  const r = effectiveRole(role);
  const jurisdiction = jurisdictionFromAgencyId(agencyId);

  switch (r) {
    case "staff":
      return "/not-authorized";
    case "rcsuperadmin":
    case "rcadmin":
    case "rcitadmin":
      return "/rc-admin";
    case "salescontractor":
      return "/sales";
    case "agencyadmin":
      return `/${jurisdiction}/admin`;
    case "agencyit":
      return `/${jurisdiction}/admin/it`;
    case "supervisor":
      return `/${jurisdiction}/supervisor`;
    case "dispatcher":
      return `/${jurisdiction}/dashboard`;
    case "analyst":
      return `/${jurisdiction}/analytics`;
    case "auditor":
      return `/${jurisdiction}/audit`;
    case "campus_admin":
    case "campus_admin_k12":
    case "campus_admin_highered":
      return "/app/campus/admin";
    case "campus_supervisor":
    case "campus_supervisor_k12":
    case "campus_supervisor_highered":
      return "/app/campus/supervisor";
    case "campus_security":
    case "campus_security_k12":
    case "campus_security_highered":
      return "/app/campus/security";
    case "campus_dispatch":
    case "campus_dispatch_k12":
    case "campus_dispatch_highered":
      return "/app/campus/dispatch";
    case "campus_counselor":
    case "campus_counselor_k12":
    case "campus_counselor_highered":
      return "/app/campus/counselor";
    case "campus_faculty":
    case "campus_faculty_k12":
    case "campus_faculty_highered":
      return "/app/campus/faculty";
    case "venue_admin":
      return venueCodeDashboardPath(agencyId);
    case "venue_supervisor":
      return "/app/venue/supervisor";
    case "venue_security":
      return "/app/venue/security";
    case "venue_operator":
      return "/app/venue/operator";
    case "venue_guest":
      return venueCodeDashboardPath(agencyId);
    case "hospital_admin":
    case "hospitaladmin":
    case "hospital_supervisor":
    case "hospital_staff":
    case "hospitalstaff":
    case "hospital_coord":
    case "hospital_coordinator":
      return resolveHospitalPortalDashboardHref(r) ?? "/hospital-admin/dashboard";
    case "transit_admin":
      return "/app/transit/admin";
    case "transit_supervisor":
      return "/app/transit/supervisor";
    case "transit_security":
      return "/app/transit/security";
    case "transit_operator":
      return "/app/transit/operator";
    case "call_assist_admin":
      return "/app/call-assist/admin";
    case "call_assist_supervisor":
      return "/app/call-assist/supervisor";
    case "call_assist_operator":
      return "/app/call-assist/operator";
    case "field_responder":
      return "/responder";
    default:
      return "/not-authorized";
  }
}

/** Route prefixes a role may access — used to detect wrong-vertical navigation. */
export function allowedRoutePrefixesForRole(rawRole: string): string[] {
  const role = effectiveRole(rawRole);
  if (["rcsuperadmin", "rcadmin", "rcitadmin"].includes(role)) return ["/rc-admin", "/sales"];
  // Sales shell is /sales; allowlisted /rc-admin tools are checked via salesContractorMayAccessPath.
  if (role === "salescontractor") return ["/sales", "/rc-admin"];
  if (role === "staff") return ["/not-authorized"];
  if (role.startsWith("campus_")) return ["/app/campus"];
  if (role.startsWith("venue_")) return ["/app/venue", "/venue"];
  if (role.startsWith("hospital_") || role === "hospitaladmin" || role === "hospitalstaff") {
    return ["/app/hospital", "/hospital-admin", "/hospital-staff"];
  }
  if (role.startsWith("transit_")) return ["/app/transit", "/transit"];
  if (role.startsWith("call_assist_")) return ["/app/call-assist"];
  if (role === "field_responder") return ["/responder"];
  return ["/"];
}

/** True when `pathname` is within the role's allowed dashboard shell (no cross-vertical bleed). */
export function pathMatchesRoleDashboard(
  pathname: string,
  role: UserRole | string,
  agencyId: string,
): boolean {
  const path = pathname.split("?")[0]?.split("#")[0] ?? "/";
  const vertical = verticalFromRole(role);
  const home = dashboardRouteFromRole(role, agencyId);

  if (vertical === "platform") {
    const roleToken = effectiveRole(role);
    if (roleToken === "salescontractor") {
      return salesContractorMayAccessPath(path);
    }
    return (
      path === "/rc-admin" ||
      path.startsWith("/rc-admin/") ||
      path === "/sales" ||
      path.startsWith("/sales/")
    );
  }

  if (vertical === "911") {
    const jurisdiction = jurisdictionFromAgencyId(agencyId);
    const jurPrefix = `/${jurisdiction}/`;
    if (!path.startsWith(jurPrefix)) return false;
    return path === home || path.startsWith(`${home}/`);
  }

  if (vertical === "campus") {
    if (path === "/app/campus" || path === "/app/campus/") return false;
    if (!path.startsWith("/app/campus/")) return false;
    const segment = path.split("/")[3] ?? "";
    const roleSegments = new Set(["admin", "supervisor", "security", "counselor", "faculty", "dispatch"]);
    if (roleSegments.has(segment)) {
      return path === home || path.startsWith(`${home}/`);
    }
    return true;
  }
  if (vertical === "venue") {
    const roleToken = effectiveRole(role);
    const venueCode = venueCodeFromAgencyId(agencyId);
    const guestHomePaths = new Set(
      [home, `/venue/${venueCode}`].flatMap((p) => (p ? [p, `${p}/`] : [])),
    );
    if (roleToken === "venue_guest") {
      return guestHomePaths.has(path);
    }

    if (path === "/app/venue" || path === "/app/venue/") return false;
    if (path.startsWith("/venue/")) return true;
    if (!path.startsWith("/app/venue/")) return false;
    const segment = path.split("/")[3] ?? "";
    const roleSegments = new Set(["admin", "supervisor", "security", "operator", "guest"]);
    if (roleSegments.has(segment)) {
      return path === home || path.startsWith(`${home}/`);
    }
    return true;
  }
  if (vertical === "hospital") {
    if (
      path === "/hospital-admin" ||
      path.startsWith("/hospital-admin/") ||
      path === "/hospital-staff" ||
      path.startsWith("/hospital-staff/")
    ) {
      return true;
    }
    if (!path.startsWith("/app/hospital/")) return false;
    const segment = path.split("/")[3] ?? "";
    const roleSegments = new Set(["admin", "supervisor", "staff", "coordinator"]);
    if (roleSegments.has(segment)) {
      return path === home || path.startsWith(`${home}/`);
    }
    return true;
  }
  if (vertical === "transit") {
    if (path === "/app/transit" || path === "/app/transit/") return false;
    if (path.startsWith("/transit/")) return true;
    if (!path.startsWith("/app/transit/")) return false;
    const segment = path.split("/")[3] ?? "";
    const roleSegments = new Set(["admin", "supervisor", "security", "operator"]);
    if (roleSegments.has(segment)) {
      return path === home || path.startsWith(`${home}/`);
    }
    return true;
  }
  if (vertical === "call_assist") {
    if (path === "/app/call-assist" || path === "/app/call-assist/") return false;
    return path.startsWith("/app/call-assist/");
  }
  if (vertical === "responder") {
    return path === "/responder" || path.startsWith("/responder/");
  }

  return path === home || path.startsWith(`${home}/`);
}
