import { describe, expect, it } from "vitest";
import type { UserContext } from "rapid-cortex-shared";
import { normalizeSessionRole } from "rapid-cortex-shared/auth/rapid-cortex-roles";
import { jurisdictionRoleHomeHref } from "../lib/auth/role-home";
import { userMayAccessDashboardPrefix } from "../lib/dashboards/dashboard-access";
import {
  extractCampusCode,
  extractVenueCode,
  resolvePostAuthenticationHomeHref,
  resolveProductDashboardFromRoleAndAgency,
} from "../lib/auth/post-login-redirect";
import { normalizeRole } from "../lib/auth/roles";

const slug = "columbus";

function user(role: string, agencyId: string): UserContext {
  return {
    userId: "u1",
    agencyId,
    role: normalizeRole(role) as UserContext["role"],
    email: "test@example.com",
    passwordLastChangedAt: new Date().toISOString(),
    isSubscriber: true,
    planId: "enterprise_statewide",
  };
}

describe("role → dashboard routing", () => {
  describe("PSAP roles (jurisdiction workspace)", () => {
    it.each([
      ["dispatcher", "/ga-columbus/dashboard", "ga-columbus-demo"],
      ["supervisor", "/ga-columbus/supervisor", "ga-columbus-demo"],
      ["agencyadmin", "/ga-columbus/admin", "ga-columbus-demo"],
      ["agencyit", "/ga-columbus/admin/it", "ga-columbus-demo"],
      ["analyst", "/ga-columbus/analytics", "ga-columbus-demo"],
      ["auditor", "/ga-columbus/audit", "ga-columbus-demo"],
    ] as const)("maps %s to %s", (role, expected, agencyId) => {
      expect(jurisdictionRoleHomeHref(role, slug, agencyId)).toBe(expected);
      expect(resolvePostAuthenticationHomeHref(user(role, agencyId), slug)).toBe(expected);
    });
  });

  describe("RC internal roles", () => {
    it.each([
      ["rcsuperadmin", "/rc-admin/dashboard"],
      ["rcadmin", "/rc-admin/dashboard"],
      ["rcitadmin", "/rc-admin/infrastructure"],
    ] as const)("maps %s to %s", (role, expected) => {
      expect(resolveProductDashboardFromRoleAndAgency(role, "__platform__")).toBe("");
      expect(resolvePostAuthenticationHomeHref(user(role, "__platform__"), slug)).toBe(expected);
    });
  });

  describe("Hospital roles (facility portal)", () => {
    it.each([
      ["hospital_admin", "/hospital-admin/dashboard"],
      ["hospital_staff", "/hospital-staff/dashboard"],
      ["HOSPITAL_ADMIN", "/hospital-admin/dashboard"],
      ["HOSPITAL_STAFF", "/hospital-staff/dashboard"],
      ["HOSPITAL_COORDINATOR", "/hospital-admin/dashboard"],
    ] as const)("maps %s to %s", (role, expected) => {
      expect(jurisdictionRoleHomeHref(role, slug, "test-hospital")).toBe(expected);
      expect(resolveProductDashboardFromRoleAndAgency(role, "test-hospital")).toBe(expected);
      expect(resolvePostAuthenticationHomeHref(user(role, "test-hospital"), slug)).toBe(expected);
    });
  });

  describe("Venue product roles", () => {
    it("normalizes VENUE_* tokens to canonical venue roles", () => {
      expect(normalizeSessionRole("VENUE_SUPERVISOR")).toBe("venue_supervisor");
      expect(normalizeRole("VENUE_ADMIN")).toBe("venue_admin");
      expect(normalizeRole("venue-admin")).toBe("venue_admin");
    });

    it("routes hyphenated venue-admin Cognito tokens to code-segment venue home", () => {
      expect(
        resolveProductDashboardFromRoleAndAgency("venue-admin", "test-venue-mbs"),
      ).toBe("/app/venue/MBS");
      expect(
        resolvePostAuthenticationHomeHref(user("venue-admin", "test-venue-mbs"), slug),
      ).toBe("/app/venue/MBS");
    });

    it("routes venue roles to role dashboards", () => {
      expect(
        resolveProductDashboardFromRoleAndAgency("VENUE_SUPERVISOR", "test-venue-mbs"),
      ).toBe("/app/venue/supervisor");
      expect(
        resolvePostAuthenticationHomeHref(user("VENUE_OPERATOR", "venue-truist"), slug),
      ).toBe("/app/venue/operator");
    });

    it("ignores mismatched JWT vertical when role is PSAP (prevents /app/venue redirect loop)", () => {
      const dispatcher = user("dispatcher", "test-agency");
      expect(
        resolveProductDashboardFromRoleAndAgency(
          dispatcher.role,
          dispatcher.agencyId,
          "venue",
        ),
      ).toBe("/test-agency/dashboard");
    });
  });

  describe("Campus product roles", () => {
    it("normalizes CAMPUS_* tokens to product-suffixed campus roles", () => {
      expect(normalizeSessionRole("CAMPUS_ADMIN")).toBe("campus_admin_k12");
      expect(normalizeSessionRole("CAMPUS_ADMIN_HIGHERED")).toBe("campus_admin_highered");
      expect(normalizeRole("CAMPUS_SECURITY")).toBe("campus_security_k12");
    });

    it("routes campus roles to role dashboards", () => {
      expect(
        resolveProductDashboardFromRoleAndAgency("CAMPUS_SUPERVISOR", "test-campus-lincoln"),
      ).toBe("/app/campus/supervisor");
      expect(
        resolvePostAuthenticationHomeHref(user("CAMPUS_DISPATCH", "campus-westview"), slug),
      ).toBe("/app/campus/dispatch");
      expect(
        resolvePostAuthenticationHomeHref(
          user("CAMPUS_ADMIN_HIGHERED", "test-campus-uga"),
          slug,
        ),
      ).toBe("/app/campus/admin");
    });

    it("ignores mismatched JWT vertical when role is PSAP (prevents /app/campus redirect loop)", () => {
      const dispatcher = user("dispatcher", "test-agency");
      expect(
        resolveProductDashboardFromRoleAndAgency(
          dispatcher.role,
          dispatcher.agencyId,
          "campus",
        ),
      ).toBe("/test-agency/dashboard");
      expect(resolvePostAuthenticationHomeHref(dispatcher, slug)).toBe("/test-agency/dashboard");
    });
  });

  describe("agency id code extraction", () => {
    it("extracts venue and campus codes from tenant agency ids", () => {
      expect(extractVenueCode("test-venue-mbs")).toBe("MBS");
      expect(extractCampusCode("test-campus-lincoln-high")).toBe("LINCOLNHIGH");
    });
  });

  describe("hospital dashboard RBAC", () => {
    it("grants hospital-admin prefix to HOSPITAL_* admin tokens", () => {
      const admin = user("HOSPITAL_ADMIN", "agency-hospital-001");
      expect(userMayAccessDashboardPrefix(admin, "hospital-admin")).toBe(true);
      expect(userMayAccessDashboardPrefix(admin, "hospital-staff")).toBe(false);
    });

    it("grants hospital-staff prefix to HOSPITAL_* staff tokens", () => {
      const staff = user("HOSPITAL_STAFF", "agency-hospital-001");
      expect(userMayAccessDashboardPrefix(staff, "hospital-staff")).toBe(true);
      expect(userMayAccessDashboardPrefix(staff, "hospital-admin")).toBe(false);
    });
  });
});
