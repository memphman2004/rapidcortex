import { describe, expect, it } from "vitest";
import { getRoleNav } from "./role-nav";

const ALL_ROLES = [
  "rcsuperadmin",
  "rcadmin",
  "rcitadmin",
  "dispatcher",
  "supervisor",
  "agencyadmin",
  "agencyit",
  "analyst",
  "auditor",
  "CAMPUS_ADMIN",
  "CAMPUS_SUPERVISOR",
  "CAMPUS_SECURITY",
  "CAMPUS_DISPATCH",
  "CAMPUS_COUNSELOR",
  "CAMPUS_FACULTY",
  "HOSPITAL_ADMIN",
  "HOSPITAL_COORDINATOR",
  "HOSPITAL_STAFF",
  "VENUE_ADMIN",
  "VENUE_SUPERVISOR",
  "VENUE_SECURITY",
  "VENUE_OPERATOR",
  "VENUE_GUEST_SERVICES",
  "TRANSIT_ADMIN",
  "TRANSIT_SUPERVISOR",
  "TRANSIT_SECURITY",
  "TRANSIT_OPERATOR",
  "CALL_ASSIST_ADMIN",
  "CALL_ASSIST_SUPERVISOR",
  "CALL_ASSIST_OPERATOR",
] as const;

describe("getRoleNav", () => {
  it("returns non-empty sections for all active roles in the nav matrix", () => {
    for (const role of ALL_ROLES) {
      const nav = getRoleNav(role, {
        jurisdiction: "test-psap",
        venueCode: "MBS",
        campusCode: "LINCOLNHIGH",
        transitCode: "HVT",
      });
      expect(nav.sections.length).toBeGreaterThan(0);
      expect(nav.sections.some((s) => s.items.length > 0)).toBe(true);
      expect(nav.roleBadge.length).toBeGreaterThan(0);
    }
  });

  it("unknown role falls back to sign-out only", () => {
    const nav = getRoleNav("not-a-real-role", {});
    expect(nav.sections).toHaveLength(1);
    expect(nav.sections[0]?.items).toEqual([
      expect.objectContaining({ id: "signout", href: "/auth/signout" }),
    ]);
  });

  it("maps hospitaladmin to hospital admin nav", () => {
    const nav = getRoleNav("hospitaladmin", {});
    expect(nav.roleBadge).toBe("HOSPITAL ADMIN");
    expect(nav.sections[0]?.items[0]?.href).toBe("/hospital-admin/dashboard");
  });

  it("maps hospital_coord JWT to coordinator nav", () => {
    const nav = getRoleNav("hospital_coord", {});
    expect(nav.roleBadge).toBe("COORDINATOR");
    expect(nav.sections[0]?.items[0]?.href).toBe("/hospital-admin/dashboard");
  });

  it("campus admin users and settings use /app/campus/{code} paths", () => {
    const nav = getRoleNav("CAMPUS_ADMIN", { campusCode: "LINCOLNHIGH" });
    const hrefs = nav.sections.flatMap((s) => s.items.map((i) => i.href));
    expect(hrefs).toContain("/app/campus/LINCOLNHIGH/users");
    expect(hrefs).toContain("/app/campus/LINCOLNHIGH/settings");
    expect(hrefs).toContain("/app/campus/LINCOLNHIGH/onboarding/integrations");
    expect(hrefs).toContain("/app/campus/LINCOLNHIGH/onboarding/intake");
    expect(hrefs).toContain("/app/campus/LINCOLNHIGH/onboarding/checklist");
    expect(hrefs).toContain("/app/campus/LINCOLNHIGH/onboarding/packets");
  });

  it("campus counselor nav is a wellness queue, not a 911 dispatch console", () => {
    const nav = getRoleNav("CAMPUS_COUNSELOR", { campusCode: "IU" });
    const items = nav.sections.flatMap((s) => s.items);
    expect(items.find((i) => i.id === "incidents")?.label).toBe("Wellness Queue");
    expect(items.find((i) => i.id === "incidents")?.href).toBe("/app/campus/IU/incidents");
    expect(items.find((i) => i.id === "cameras")).toBeUndefined();
    expect(items.find((i) => i.id === "eap")).toBeUndefined();
  });

  it("maps hyphenated venue-admin Cognito token to venue console nav", () => {
    const nav = getRoleNav("venue-admin", { venueCode: "MBS" });
    expect(nav.roleBadge).toBe("VENUE ADMIN");
    expect(nav.accent).toBe("orange");
    expect(nav.sections[0]?.items[0]?.href).toBe("/app/venue/MBS");
  });

  it("uses indigo accent for transit so it does not match PSAP sky", () => {
    const nav = getRoleNav("TRANSIT_ADMIN", { transitCode: "MARTA" });
    expect(nav.accent).toBe("indigo");
    const hrefs = nav.sections.flatMap((s) => s.items.map((i) => i.href));
    expect(hrefs).toContain("/onboarding/transit/intake?orgCode=MARTA");
  });

  it("uses slate accent for campus and orange for venue", () => {
    expect(getRoleNav("CAMPUS_ADMIN", { campusCode: "UGA" }).accent).toBe("slate");
    expect(getRoleNav("VENUE_ADMIN", { venueCode: "MBS" }).accent).toBe("orange");
  });

  it("exposes Leads for all RC internal roles", () => {
    for (const role of ["rcsuperadmin", "rcadmin", "rcitadmin"] as const) {
      const nav = getRoleNav(role, {});
      const leads = nav.sections.flatMap((s) => s.items).find((i) => i.id === "leads");
      expect(leads?.href).toBe("/rc-admin/leads");
      // Label updated to "Leads & Opportunities" in Growth Command Center nav
      expect(leads?.label).toBe("Leads & Opportunities");
    }
  });

  it("puts onboarding packets on RC superadmin and RC admin nav", () => {
    for (const role of ["rcsuperadmin", "rcadmin"] as const) {
      const hrefs = getRoleNav(role, {}).sections.flatMap((s) => s.items.map((i) => i.href));
      expect(hrefs).toContain("/rc-admin/onboarding/packets");
      expect(hrefs).toContain("/rc-admin/onboarding/campus/intake");
      expect(hrefs).toContain("/rc-admin/onboarding/campus/integrations");
      expect(hrefs).toContain("/rc-admin/onboarding/venue/intake");
      expect(hrefs).toContain("/rc-admin/onboarding/transit/intake");
      expect(hrefs).toContain("/rc-admin/onboarding/checklist/campus");
      expect(hrefs).not.toContain("/onboarding/campus/intake");
    }
  });

  it("puts NexCort Connect and bot fleet management on all RC internal navs", () => {
    for (const role of ["rcsuperadmin", "rcadmin", "rcitadmin"] as const) {
      const items = getRoleNav(role, {}).sections.flatMap((s) => s.items);
      expect(items.find((i) => i.id === "call-assist")?.href).toBe("/rc-admin/call-assist");
      expect(items.find((i) => i.id === "call-assist")?.label).toBe("NexCort Connect");
      expect(items.find((i) => i.id === "call-assist")?.exact).toBe(true);
      expect(items.find((i) => i.id === "call-assist-bots")?.href).toBe("/rc-admin/call-assist/bots");
    }
  });

  it("groups all RC internal sidebars under labeled major headings", () => {
    const expectedSuperadmin = [
      "home",
      "training",
      "tenants",
      "sales-crm",
      "marketing",
      "business",
      "talent",
      "ops",
      "locations",
      "onboarding",
      "infra",
      "nexcort-card",
    ];
    const superadmin = getRoleNav("rcsuperadmin", { agencyId: "__platform__" });
    expect(superadmin.sections.map((s) => s.id)).toEqual(expectedSuperadmin);
    expect(superadmin.sections.every((s) => Boolean(s.label))).toBe(true);
    expect(superadmin.sections.find((s) => s.id === "tenants")?.label).toBe("TENANTS");
    expect(superadmin.sections.find((s) => s.id === "home")?.items.map((i) => i.id)).toEqual([
      "overview",
    ]);

    const admin = getRoleNav("rcadmin", { agencyId: "__platform__" });
    expect(admin.sections.map((s) => s.id)).toEqual([
      "home",
      "training",
      "tenants",
      "sales-crm",
      "marketing",
      "business",
      "talent",
      "ops",
      "locations",
      "onboarding",
      "nexcort-card",
    ]);
    expect(admin.sections.find((s) => s.id === "ops")?.items.map((i) => i.id)).toContain("reports");
    expect(admin.sections.every((s) => Boolean(s.label))).toBe(true);

    const it = getRoleNav("rcitadmin", { agencyId: "__platform__" });
    expect(it.sections.map((s) => s.id)).toEqual([
      "docs",
      "infra",
      "tenants",
      "sales-crm",
      "talent",
      "locations",
      "audit-settings",
      "nexcort-card",
    ]);
    expect(it.sections.every((s) => Boolean(s.label))).toBe(true);
    expect(it.sections.find((s) => s.id === "audit-settings")?.label).toBe("AUDIT & SETTINGS");

    for (const role of ["rcsuperadmin", "rcadmin", "rcitadmin"] as const) {
      const locationIds =
        getRoleNav(role, { agencyId: "__platform__" }).sections.find((s) => s.id === "locations")?.items.map(
          (i) => i.id,
        ) ?? [];
      expect(locationIds).toContain("venue-campus-apps");
    }
  });

  it("dispatcher Intake/Transcription/Incidents land on live dispatcher workspace", () => {
    const nav = getRoleNav("dispatcher", { jurisdiction: "test-psap" });
    const items = nav.sections.flatMap((s) => s.items);
    const byId = Object.fromEntries(items.map((i) => [i.id, i.href]));
    expect(byId.intake).toBe("/test-psap/dispatcher");
    expect(byId.transcription).toBe("/test-psap/dispatcher#cad-transcript");
    expect(byId.incidents).toBe("/test-psap/dispatcher");
    expect(byId.triage).toBe("/test-psap/dispatcher/non-emergency");
    expect(byId["call-assist"]).toBe("/test-psap/call-assist");
    expect(byId.translate).toBe("/test-psap/translate");
  });

  it("adds Translate to venue, campus, guest services, transit, and NexCort Connect navs", () => {
    const venue = getRoleNav("VENUE_OPERATOR", { venueCode: "MBS" });
    const venueHrefs = venue.sections.flatMap((s) => s.items).map((i) => i.id);
    expect(venueHrefs).toContain("translate");
    const guest = getRoleNav("VENUE_GUEST_SERVICES", { venueCode: "MBS" });
    expect(guest.sections.flatMap((s) => s.items).find((i) => i.id === "translate")?.href).toBe(
      "/app/venue/MBS/translate",
    );
    const campus = getRoleNav("CAMPUS_SECURITY", { campusCode: "LINCOLNHIGH" });
    expect(campus.sections.flatMap((s) => s.items).find((i) => i.id === "translate")?.href).toBe(
      "/app/campus/LINCOLNHIGH/translate",
    );
    const faculty = getRoleNav("CAMPUS_FACULTY", { campusCode: "LINCOLNHIGH" });
    const facultyItem = faculty.sections.flatMap((s) => s.items).find((i) => i.id === "translate");
    expect(facultyItem?.href).toBe("/app/campus/LINCOLNHIGH/translate");
    expect(facultyItem?.badge).toBeUndefined();
    const transit = getRoleNav("TRANSIT_OPERATOR", { transitCode: "KCATA" });
    expect(transit.sections.flatMap((s) => s.items).find((i) => i.id === "translate")?.href).toBe(
      "/transit/KCATA/translate",
    );
    const nexiq = getRoleNav("CALL_ASSIST_OPERATOR", {});
    expect(nexiq.sections.flatMap((s) => s.items).find((i) => i.id === "translate")?.href).toBe(
      "/app/call-assist/translate",
    );
  });

  it("exposes NexCort Connect QA to supervisors and analytics on the NexCort Connect page", () => {
    const supervisor = getRoleNav("supervisor", { jurisdiction: "test-psap" });
    const hrefs = Object.fromEntries(supervisor.sections.flatMap((s) => s.items).map((i) => [i.id, i.href]));
    expect(hrefs["call-assist"]).toBe("/test-psap/call-assist");
    expect(hrefs["call-assist-qa"]).toBe("/test-psap/call-assist/qa");
    expect(hrefs["call-assist-analytics"]).toBeUndefined();
    const admin = getRoleNav("agencyadmin", { jurisdiction: "test-psap" });
    const adminHrefs = Object.fromEntries(admin.sections.flatMap((s) => s.items).map((i) => [i.id, i.href]));
    expect(adminHrefs.compliance).toBe("/test-psap/admin/retention");
    expect(adminHrefs["call-assist-analytics"]).toBeUndefined();
    expect(adminHrefs["cad-bridge"]).toBe("/test-psap/admin/cad/bridge");
    expect(adminHrefs["c2c-hub"]).toBe("/test-psap/admin/cad/c2c");
    const dispatcher = getRoleNav("dispatcher", { jurisdiction: "test-psap" });
    expect(dispatcher.sections.flatMap((s) => s.items).find((i) => i.id === "call-assist-qa")).toBeUndefined();
    // CAD Bridge / C2C Hub / Agency Network are agency-admin configuration — not dispatcher ops.
    expect(dispatcher.sections.flatMap((s) => s.items).find((i) => i.id === "cad-bridge")).toBeUndefined();
    expect(dispatcher.sections.flatMap((s) => s.items).find((i) => i.id === "c2c-hub")).toBeUndefined();
    expect(dispatcher.sections.flatMap((s) => s.items).find((i) => i.id === "cad-mesh")).toBeUndefined();
    expect(supervisor.sections.flatMap((s) => s.items).find((i) => i.id === "c2c-hub")).toBeUndefined();
  });

  it("NexCort Connect–only nav never includes the 911 dispatcher dashboard", () => {
    const operator = getRoleNav("call_assist_operator", {});
    const hrefs = operator.sections.flatMap((s) => s.items).map((i) => i.href);
    expect(operator.accent).toBe("teal");
    expect(hrefs).toContain("/app/call-assist/operator");
    expect(hrefs.some((h) => h.includes("/dashboard") || h.includes("/dispatcher"))).toBe(false);
    const admin = getRoleNav("CALL_ASSIST_ADMIN", {});
    expect(admin.sections.flatMap((s) => s.items).map((i) => i.href)).toContain("/app/call-assist/admin");
    expect(admin.sections.flatMap((s) => s.items).map((i) => i.href)).toContain("/app/call-assist/users");
    expect(admin.sections.flatMap((s) => s.items).map((i) => i.href)).not.toContain("/app/call-assist/operator");
    const supervisor = getRoleNav("call_assist_supervisor", {});
    const supervisorHrefs = supervisor.sections.flatMap((s) => s.items).map((i) => i.href);
    expect(supervisorHrefs).toContain("/app/call-assist/supervisor");
    expect(supervisorHrefs).toContain("/app/call-assist/qa");
    expect(supervisorHrefs).toContain("/app/call-assist/analytics");
    expect(supervisorHrefs).not.toContain("/app/call-assist/admin");
    expect(hrefs).not.toContain("/app/call-assist/qa");
    const callAssistAdmin = getRoleNav("call_assist_admin", {});
    expect(callAssistAdmin.sections.flatMap((s) => s.items).map((i) => i.href)).toContain(
      "/app/call-assist/analytics",
    );
  });

  it("puts the contact card on NexCort employee dashboards only", () => {
    for (const role of ["rcsuperadmin", "rcadmin", "rcitadmin"] as const) {
      const hrefs = getRoleNav(role, { agencyId: "__platform__" }).sections.flatMap((section) => section.items).map((item) => item.href);
      expect(hrefs).toContain("/rc-admin/profile/business-card");
      expect(getRoleNav(role, { agencyId: "kcpd" }).sections.some((section) => section.id === "nexcort-card")).toBe(false);
    }
    expect(
      getRoleNav("salescontractor", { agencyId: "__platform__" }).sections.flatMap((section) => section.items).map((item) => item.href),
    ).toContain("/sales/business-card");
    expect(getRoleNav("salescontractor", { agencyId: "kcpd" }).sections.some((section) => section.id === "nexcort-card")).toBe(false);
    expect(
      getRoleNav("dispatcher", { jurisdiction: "metro" }).sections.flatMap((section) => section.items).map((item) => item.href),
    ).not.toContain("/metro/profile/business-card");
    expect(
      getRoleNav("agencyadmin", { jurisdiction: "metro" }).sections.some((section) => section.id === "nexcort-card"),
    ).toBe(false);
  });

  it("sales contractor nav includes CRM tools, Marketing section, and shared catalogs", () => {
    const nav = getRoleNav("salescontractor", {});
    const items = nav.sections.flatMap((s) => s.items);
    const hrefs = items.map((i) => i.href);
    // SALES & CRM destinations
    expect(hrefs).toEqual(
      expect.arrayContaining([
        "/sales",
        "/sales/agency-intelligence",
        "/rc-admin/deployments-map",
        "/rc-admin/leads",
        "/rc-admin/psap-prospects",
        "/rc-admin/contacts",
        "/rc-admin/rapid-iq",
        "/rc-admin/grants",
        // MARKETING section
        "/rc-admin/marketing",
        "/rc-admin/marketing/campaigns",
        "/rc-admin/marketing/leads",
        "/rc-admin/marketing/email",
        "/rc-admin/marketing/events",
        // SHARED TOOLS
        "/sales/features-catalog",
        "/sales/service-catalog",
        "/rc-admin/support",
        "/rc-admin/onboarding/packets",
        "/rc-admin/system-health",
      ]),
    );
    // Conferences accessible via Events & Outreach deep-link, not as its own sidebar item
    expect(hrefs).not.toContain("/rc-admin/conferences");
    expect(items.find((i) => i.id === "features-catalog")?.badge).toEqual({
      type: "label",
      text: "ADD-ONS",
      color: "slate",
    });
    // Sales Portal renamed to Sales Dashboard
    expect(items.find((i) => i.id === "sales-portal")?.label).toBe("Sales Dashboard");
  });

  it("keeps NexiQ in SALES & CRM; Email Campaigns and Conferences move to MARKETING section", () => {
    for (const role of ["rcsuperadmin", "rcadmin"] as const) {
      const nav = getRoleNav(role, {});
      const items = nav.sections.flatMap((s) => s.items);
      const rapidIq = items.find((i) => i.id === "rapid-iq");
      expect(rapidIq?.href).toBe("/rc-admin/rapid-iq");
      const nexiqSignals = items.find((i) => i.id === "nexiq-signals");
      expect(nexiqSignals?.href).toBe("/rc-admin/rapid-iq#nexiq-signals");
      expect(nexiqSignals?.label).toBe("NexiQ Signals");
      expect(nexiqSignals?.feature).toBe("nexiqSignals");
      // Conferences and Email Campaigns are now in the MARKETING section
      expect(items.find((i) => i.id === "conferences")).toBeUndefined();
      expect(items.find((i) => i.id === "sales-automation")).toBeUndefined();
      // But MARKETING section provides campaign hub
      const mktSection = nav.sections.find((s) => s.id === "marketing");
      expect(mktSection?.items.find((i) => i.id === "marketing-campaigns")?.href).toBe("/rc-admin/marketing/campaigns");
      expect(items.find((i) => i.id === "rapid-iq-pipeline")).toBeUndefined();
    }
    const salesNav = getRoleNav("salescontractor", {});
    expect(
      salesNav.sections.flatMap((s) => s.items).find((i) => i.id === "nexiq-signals")?.href,
    ).toBe("/rc-admin/rapid-iq#nexiq-signals");
    const itNav = getRoleNav("rcitadmin", {});
    const itItems = itNav.sections.flatMap((s) => s.items);
    expect(itItems.find((i) => i.id === "rapid-iq")?.href).toBe("/rc-admin/rapid-iq");
    expect(itItems.find((i) => i.id === "nexiq-signals")?.href).toBe(
      "/rc-admin/rapid-iq#nexiq-signals",
    );
    expect(itItems.find((i) => i.id === "watch-inbox")?.href).toBe("/rc-admin/intelligence/watch");
    expect(itItems.find((i) => i.id === "rapid-iq-pipeline")).toBeUndefined();
    expect(itItems.find((i) => i.id === "conferences")).toBeUndefined();
    expect(itItems.find((i) => i.id === "sales-automation")).toBeUndefined();
  });

  it("transit admin/supervisor/security expose cameras at /transit/{code}/cameras", () => {
    const code = "HVT";
    const admin = getRoleNav("TRANSIT_ADMIN", { transitCode: code });
    const supervisor = getRoleNav("TRANSIT_SUPERVISOR", { transitCode: code });
    const security = getRoleNav("TRANSIT_SECURITY", { transitCode: code });
    const operator = getRoleNav("TRANSIT_OPERATOR", { transitCode: code });
    expect(admin.sections.flatMap((s) => s.items).find((i) => i.id === "cameras")?.href).toBe(
      "/transit/HVT/cameras",
    );
    expect(supervisor.sections.flatMap((s) => s.items).find((i) => i.id === "cameras")?.href).toBe(
      "/transit/HVT/cameras",
    );
    expect(security.sections.flatMap((s) => s.items).find((i) => i.id === "cameras")?.href).toBe(
      "/transit/HVT/cameras",
    );
    expect(operator.sections.flatMap((s) => s.items).find((i) => i.id === "cameras")).toBeUndefined();
  });

  it("exposes Video Wall next to Cameras for campus, venue, and transit ops roles", () => {
    const campus = getRoleNav("CAMPUS_ADMIN", { campusCode: "UGA" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "video-wall");
    expect(campus?.href).toBe("/app/campus/UGA/video-wall");
    expect(campus?.feature).toBe("rcVideo");
    expect(
      getRoleNav("CAMPUS_COUNSELOR", { campusCode: "UGA" })
        .sections.flatMap((s) => s.items)
        .find((i) => i.id === "video-wall"),
    ).toBeUndefined();
    expect(
      getRoleNav("VENUE_ADMIN", { venueCode: "stadium" })
        .sections.flatMap((s) => s.items)
        .find((i) => i.id === "video-wall")?.href,
    ).toBe("/app/venue/stadium/video-wall");
    expect(
      getRoleNav("VENUE_GUEST_SERVICES", { venueCode: "stadium" })
        .sections.flatMap((s) => s.items)
        .find((i) => i.id === "video-wall"),
    ).toBeUndefined();
    expect(
      getRoleNav("TRANSIT_ADMIN", { transitCode: "HVT" })
        .sections.flatMap((s) => s.items)
        .find((i) => i.id === "video-wall")?.href,
    ).toBe("/transit/HVT/video-wall");
  });

  it("transit admin and supervisor expose QR codes; only admin exposes users", () => {
    const code = "HVT";
    const admin = getRoleNav("TRANSIT_ADMIN", { transitCode: code }).sections.flatMap((s) => s.items);
    const supervisor = getRoleNav("TRANSIT_SUPERVISOR", { transitCode: code }).sections.flatMap(
      (s) => s.items,
    );
    const operator = getRoleNav("TRANSIT_OPERATOR", { transitCode: code }).sections.flatMap(
      (s) => s.items,
    );
    expect(admin.find((i) => i.id === "qr")?.href).toBe("/transit/HVT/qr-codes");
    expect(supervisor.find((i) => i.id === "qr")?.href).toBe("/transit/HVT/qr-codes");
    expect(admin.find((i) => i.id === "users")?.href).toBe("/transit/HVT/users");
    expect(supervisor.find((i) => i.id === "users")).toBeUndefined();
    expect(operator.find((i) => i.id === "qr")).toBeUndefined();
  });

  it("feature-gates Multi-CAD Connector nav for PSAP roles", () => {
    const dispatcher = getRoleNav("dispatcher", { jurisdiction: "test-psap" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "cad-connector");
    expect(dispatcher?.href).toBe("/test-psap/cad/incidents");
    expect(dispatcher?.feature).toBe("cadConnector");

    const admin = getRoleNav("agencyadmin", { jurisdiction: "test-psap" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "cad-connector");
    expect(admin?.href).toBe("/test-psap/cad/connectors");
    expect(admin?.feature).toBe("cadConnector");
  });

  it("adds occupant alerts for campus/venue/transit admin and supervisor, not guest services", () => {
    const campus = getRoleNav("CAMPUS_ADMIN", { campusCode: "IU" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "alerts");
    expect(campus?.href).toBe("/app/campus/IU/alerts");
    expect(campus?.feature).toBe("verticalAlerts");

    const guest = getRoleNav("VENUE_GUEST_SERVICES", { venueCode: "MBS" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "alerts");
    expect(guest).toBeUndefined();

    const dispatcher = getRoleNav("dispatcher", { jurisdiction: "test-psap" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "alerts");
    expect(dispatcher).toBeUndefined();
  });

  it("adds Clery Act compliance nav for higher-ed campus admin, not dispatcher", () => {
    const campus = getRoleNav("CAMPUS_ADMIN_HIGHERED", { campusCode: "IU" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "clery-review");
    expect(campus?.href).toBe("/app/campus/IU/clery/review");
    expect(campus?.feature).toBe("cleryModule");

    const dispatcher = getRoleNav("dispatcher", { jurisdiction: "test-psap" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "clery-review");
    expect(dispatcher).toBeUndefined();
  });

  it("strips Clery for K-12 campus admin but keeps Reports + K-12 Safety", () => {
    // Legacy CAMPUS_ADMIN aliases to K-12; role suffix wins over agency institutionType.
    const nav = getRoleNav("CAMPUS_ADMIN_K12", {
      campusCode: "CAMDEN",
    });
    const items = nav.sections.flatMap((s) => s.items);
    const sectionIds = nav.sections.map((s) => s.id);

    expect(sectionIds).not.toContain("clery-compliance");
    expect(sectionIds).toContain("k12-safety");
    expect(items.find((i) => i.id === "clery")).toBeUndefined();
    expect(items.find((i) => i.id === "clery-review")).toBeUndefined();
    expect(items.find((i) => i.id === "reports")?.href).toBe("/app/campus/CAMDEN/reports");
    expect(items.find((i) => i.id === "daily-incident-log")?.label).toBe("Daily Incident Log");
    expect(items.find((i) => i.id === "daily-incident-log")?.href).toBe(
      "/app/campus/CAMDEN/reports/incidents",
    );
    expect(items.find((i) => i.id === "school-safety-report")?.href).toBe(
      "/app/campus/CAMDEN/reports/school-safety",
    );
    expect(items.find((i) => i.id === "visitors")?.href).toBe("/app/campus/CAMDEN/visitors");
    expect(items.find((i) => i.id === "pickup-auth")?.href).toBe(
      "/app/campus/CAMDEN/pickup-auth",
    );
  });

  it("legacy unsuffixed CAMPUS_ADMIN gets K-12 nav even if agency is higher_ed", () => {
    const nav = getRoleNav("CAMPUS_ADMIN", {
      campusCode: "UGA",
      campusInstitutionType: "higher_ed",
    });
    expect(nav.sections.map((s) => s.id)).toContain("k12-safety");
    expect(nav.sections.map((s) => s.id)).not.toContain("clery-compliance");
  });

  it("higher-ed campus admin omits Visitor, Pickup, and School Safety Report", () => {
    const nav = getRoleNav("CAMPUS_ADMIN_HIGHERED", {
      campusCode: "UGA",
      campusInstitutionType: "k12", // role suffix must win
    });
    const items = nav.sections.flatMap((s) => s.items);
    const ids = items.map((i) => i.id);
    expect(nav.sections.map((s) => s.id)).not.toContain("k12-safety");
    expect(ids).not.toContain("visitors");
    expect(ids).not.toContain("pickup-auth");
    expect(ids).not.toContain("school-safety-report");
    expect(ids).not.toContain("daily-incident-log");
    expect(nav.roleBadge).not.toMatch(/^K-12/);
  });

  it("labels the Clery daily log as Daily Crime Log for higher-ed", () => {
    const item = getRoleNav("CAMPUS_ADMIN_HIGHERED", {
      campusCode: "IU",
    })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "clery-dcl");
    expect(item?.label).toBe("Daily Crime Log");
  });

  it("University Campus admin keeps Clery and never shows K-12 SAFETY", () => {
    const nav = getRoleNav("CAMPUS_ADMIN_HIGHERED", {
      campusCode: "UGA",
      campusInstitutionType: "k12", // role suffix wins
    });
    const sectionIds = nav.sections.map((s) => s.id);
    const items = nav.sections.flatMap((s) => s.items);
    expect(sectionIds).toContain("clery-compliance");
    expect(sectionIds).not.toContain("k12-safety");
    expect(items.find((i) => i.id === "visitors")).toBeUndefined();
    expect(items.find((i) => i.id === "pickup-auth")).toBeUndefined();
    expect(items.find((i) => i.id === "school-safety-report")).toBeUndefined();
    expect(items.find((i) => i.id === "clery-review")).toBeTruthy();
  });

  it("relabels K-12 primary sections and role badge", () => {
    const nav = getRoleNav("CAMPUS_SUPERVISOR_K12", {
      campusCode: "CAMDEN",
    });
    expect(nav.roleBadge).toBe("K-12 SUPERVISOR");
    expect(nav.sections.find((s) => s.id === "safety")?.label).toBe("SCHOOL SAFETY");
    expect(nav.sections.find((s) => s.id === "k12-safety")).toBeTruthy();
    expect(nav.sections.flatMap((s) => s.items).find((i) => i.id === "clery-dcl")).toBeUndefined();
  });

  it("marks campus security Zones as VIEW ONLY for higher-ed and K-12", () => {
    for (const role of ["CAMPUS_SECURITY_HIGHERED", "CAMPUS_SECURITY_K12"] as const) {
      const zones = getRoleNav(role, { campusCode: "DEMO" })
        .sections.flatMap((s) => s.items)
        .find((i) => i.id === "zones");
      expect(zones?.badge).toEqual({ type: "label", text: "VIEW ONLY", color: "slate" });
    }
  });

  it("faculty Translate has no VIEW ONLY badge; K-12 faculty only gets Pickup Authorization", () => {
    const higherEd = getRoleNav("CAMPUS_FACULTY_HIGHERED", {
      campusCode: "DEMO",
    })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "translate");
    expect(higherEd?.badge).toBeUndefined();

    const k12 = getRoleNav("CAMPUS_FACULTY_K12", {
      campusCode: "DEMO",
    });
    const k12Items = k12.sections.flatMap((s) => s.items);
    expect(k12Items.find((i) => i.id === "translate")?.badge).toBeUndefined();
    const k12Safety = k12.sections.find((s) => s.id === "k12-safety");
    expect(k12Safety?.items.map((i) => i.id)).toEqual(["pickup-auth"]);
  });

  it("exposes Training document library on dispatcher and supervisor nav", () => {
    const dispatcher = getRoleNav("dispatcher", { jurisdiction: "test-psap" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "document-library");
    expect(dispatcher?.label).toBe("Training");
    expect(dispatcher?.href).toBe("/test-psap/document-library");

    const supervisor = getRoleNav("supervisor", { jurisdiction: "test-psap" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "document-library");
    expect(supervisor?.href).toBe("/test-psap/document-library");
  });

  it("exposes Document Library submenu with all vertical libraries for RC admin roles", () => {
    const expectedChildIds = [
      "document-library-platform",
      "document-library-psap",
      "document-library-campus",
      "document-library-venue",
      "document-library-transit",
      "document-library-hospital",
      "document-library-call-assist",
      "document-library-sales",
    ];

    for (const role of ["rcsuperadmin", "rcadmin", "rcitadmin"] as const) {
      const library = getRoleNav(role, {})
        .sections.flatMap((s) => s.items)
        .find((i) => i.id === "document-library");
      expect(library?.href).toBe("/rc-admin/document-library");
      expect(library?.children?.map((c) => c.id)).toEqual(expectedChildIds);
      expect(library?.children?.map((c) => c.href)).toEqual([
        "/rc-admin/document-library/platform",
        "/rc-admin/document-library/psap",
        "/rc-admin/document-library/campus",
        "/rc-admin/document-library/venue",
        "/rc-admin/document-library/transit",
        "/rc-admin/document-library/hospital",
        "/rc-admin/document-library/call-assist",
        "/rc-admin/document-library/sales",
      ]);
    }
  });

  it("exposes NexCort Vision on dispatcher nav, not supervisor or guest services", () => {
    const dispatcher = getRoleNav("dispatcher", { jurisdiction: "test-psap" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "rapid-vision");
    expect(dispatcher?.label).toBe("NexCort Vision");
    expect(dispatcher?.href).toBe("/test-psap/vision");
    expect(dispatcher?.feature).toBe("rapidVision");

    const supervisor = getRoleNav("supervisor", { jurisdiction: "test-psap" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "rapid-vision");
    expect(supervisor).toBeUndefined();

    const guest = getRoleNav("VENUE_GUEST_SERVICES", { venueCode: "MBS" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "rapid-vision");
    expect(guest).toBeUndefined();
  });

  it("exposes Camera AI monitoring to supervisor and agency admin, not dispatcher", () => {
    const supervisor = getRoleNav("supervisor", { jurisdiction: "test-psap" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "vision-ai");
    expect(supervisor?.href).toBe("/test-psap/supervisor/vision-ai");
    expect(supervisor?.feature).toBe("rapidVisionSceneIntel");

    const admin = getRoleNav("agencyadmin", { jurisdiction: "test-psap" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "vision-ai");
    expect(admin?.href).toBe("/test-psap/admin/vision-ai");

    const dispatcher = getRoleNav("dispatcher", { jurisdiction: "test-psap" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "vision-ai");
    expect(dispatcher).toBeUndefined();
  });

  it("exposes Camera AI on campus, venue, and transit consoles", () => {
    const campus = getRoleNav("CAMPUS_ADMIN", { campusCode: "LINCOLNHIGH" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "vision-ai");
    expect(campus?.href).toBe("/app/campus/LINCOLNHIGH/vision-ai");
    expect(campus?.feature).toBe("rapidVisionSceneIntel");

    const venue = getRoleNav("VENUE_SUPERVISOR", { venueCode: "MBS" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "vision-ai");
    expect(venue?.href).toBe("/app/venue/MBS/vision-ai");

    const transit = getRoleNav("TRANSIT_ADMIN", { transitCode: "HVT" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "vision-ai");
    expect(transit?.href).toContain("/vision-ai");
  });

  it("puts Staff Guide on campus, venue, and transit navs but not 911 dispatcher Help", () => {
    const campus = getRoleNav("CAMPUS_ADMIN", { campusCode: "LINCOLNHIGH" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "staff-guide");
    expect(campus?.href).toBe("/app/campus/LINCOLNHIGH/staff-guide");
    expect(campus?.label).toBe("Staff Guide");

    const guest = getRoleNav("VENUE_GUEST_SERVICES", { venueCode: "MBS" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "staff-guide");
    expect(guest?.href).toBe("/app/venue/MBS/staff-guide");

    const transit = getRoleNav("TRANSIT_OPERATOR", { transitCode: "HVT" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "staff-guide");
    expect(transit?.href).toBe("/transit/HVT/staff-guide");

    const dispatcher = getRoleNav("dispatcher", { jurisdiction: "test-psap" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "staff-guide");
    expect(dispatcher).toBeUndefined();
  });

  it("adds iQ Reporting for supervisor/admin verticals, never dispatcher", () => {
    const supervisor = getRoleNav("supervisor", { jurisdiction: "test-psap" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "iq-reporting");
    expect(supervisor?.href).toBe("/test-psap/supervisor/iq-reporting");
    expect(supervisor?.feature).toBe("iqReporting");

    const campus = getRoleNav("CAMPUS_SUPERVISOR", { campusCode: "LINCOLNHIGH" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "iq-reporting");
    expect(campus?.href).toBe("/app/campus/LINCOLNHIGH/analytics");

    const dispatcher = getRoleNav("dispatcher", { jurisdiction: "test-psap" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "iq-reporting");
    expect(dispatcher).toBeUndefined();

    const venueOps = getRoleNav("VENUE_OPERATOR", { venueCode: "MBS" })
      .sections.flatMap((s) => s.items)
      .find((i) => i.id === "iq-reporting");
    expect(venueOps).toBeUndefined();
  });

  // ── Growth Command Center — Marketing section ──────────────────────────────

  it("includes MARKETING section for rcsuperadmin, rcadmin, and salescontractor", () => {
    for (const role of ["rcsuperadmin", "rcadmin", "salescontractor"] as const) {
      const nav = getRoleNav(role, {});
      const mktSection = nav.sections.find((s) => s.id === "marketing");
      expect(mktSection, `${role} should have MARKETING section`).toBeDefined();
      const items = mktSection?.items ?? [];
      expect(items.find((i) => i.id === "marketing-dashboard")?.href).toBe("/rc-admin/marketing");
      expect(items.find((i) => i.id === "marketing-lead-intel")?.href).toBe("/rc-admin/marketing/leads");
      expect(items.find((i) => i.id === "marketing-campaigns")?.href).toBe("/rc-admin/marketing/campaigns");
    }
  });

  it("all MARKETING nav items are gated with marketingDashboard feature", () => {
    for (const role of ["rcsuperadmin", "rcadmin", "salescontractor"] as const) {
      const nav = getRoleNav(role, {});
      const mktItems = nav.sections.find((s) => s.id === "marketing")?.items ?? [];
      for (const item of mktItems) {
        expect(item.feature, `${role}/${item.id} should have marketingDashboard feature`).toBe(
          "marketingDashboard",
        );
      }
    }
  });

  it("renames Sales Portal to Sales Dashboard in SALES & CRM", () => {
    for (const role of ["rcsuperadmin", "rcadmin", "salescontractor"] as const) {
      const nav = getRoleNav(role, {});
      const salesItem = nav.sections
        .flatMap((s) => s.items)
        .find((i) => i.id === "sales-portal");
      expect(salesItem, `${role} should have sales-portal nav item`).toBeDefined();
      expect(salesItem?.label).toBe("Sales Dashboard");
      expect(salesItem?.href).toBe("/sales");
    }
  });

  it("dispatcher does not get a MARKETING section", () => {
    const nav = getRoleNav("dispatcher", { jurisdiction: "test" });
    const mktSection = nav.sections.find((s) => s.id === "marketing");
    expect(mktSection).toBeUndefined();
  });

  it("Email Campaigns primary nav entry is under MARKETING for rcadmin and salescontractor", () => {
    for (const role of ["rcadmin", "salescontractor"] as const) {
      const nav = getRoleNav(role, {});
      const mktItems = nav.sections.find((s) => s.id === "marketing")?.items ?? [];
      const campaignsItem = mktItems.find((i) => i.id === "marketing-campaigns");
      expect(campaignsItem?.href).toBe("/rc-admin/marketing/campaigns");
      // sales-automation should NOT appear as a top-level SALES & CRM item anymore
      const crmItems = nav.sections.find((s) => s.id === "sales-crm")?.items ?? [];
      expect(crmItems.find((i) => i.id === "sales-automation")).toBeUndefined();
    }
  });
});
