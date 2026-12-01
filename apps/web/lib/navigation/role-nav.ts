/**
 * apps/web/lib/navigation/role-nav.ts
 *
 * Single source of truth for every sidebar across all 28 active roles.
 *
 * Usage:
 *   const nav = getRoleNav(session.role, { jurisdiction, venueCode, campusCode });
 *   // nav.sections → array of NavSection, render in sidebar
 *
 * Icons: lucide-react. Every item has an icon — no text-only rows.
 * Badges: "new" | "soon" | "admin-only" | "superadmin-only" | "read-only" | count
 * Feature-gated items: include `feature` key; caller hides if flag is off.
 */

import {
  campusMatrixRoleFromRole,
  campusProductFromRole,
  migrateLegacyRapidCortexRoleTokenValue,
} from "rapid-cortex-shared/auth/rapid-cortex-roles";
import type { CampusInstitutionType } from "rapid-cortex-shared";
import { parseCampusInstitutionType } from "rapid-cortex-shared";

// ─── Types ────────────────────────────────────────────────────────────────────

export type NavBadge =
  | { type: "label"; text: string; color: "red" | "yellow" | "blue" | "slate" }
  | { type: "count"; key: string }   // resolved at runtime (e.g. pending CAD queue depth)
  | { type: "dot"; color: "red" | "yellow" | "green" };

export type NavItem = {
  id: string;
  label: string;
  href: string;
  icon: string;                       // lucide-react icon name (PascalCase)
  badge?: NavBadge;
  feature?: string;                   // runtime flag key — item hidden when flag is off
  exact?: boolean;                    // active match: exact path vs prefix
  external?: boolean;
  /** Nested submenu items (RC Document Library verticals, etc.) */
  children?: NavItem[];
};

export type NavSection = {
  id: string;
  label?: string;                     // omit for unlabeled top section
  items: NavItem[];
  /** When set, the entire section is hidden if this feature flag is off */
  feature?: string;
};

export type RoleNav = {
  sections: NavSection[];
  /** Accent color for the sidebar — drives active item highlight, section label color */
  accent: "violet" | "sky" | "orange" | "teal" | "slate" | "rose" | "indigo";
  /** Badge shown next to role name in sidebar header */
  roleBadge: string;
};

function rcVideoWallNavItem(href: string): NavItem {
  return {
    id: "video-wall",
    label: "Video Wall",
    href,
    icon: "LayoutGrid",
    feature: "rcVideo",
  };
}

function cameraAiNavItem(href: string): NavItem {
  return {
    id: "vision-ai",
    label: "Camera AI",
    href,
    icon: "Eye",
    feature: "rapidVisionSceneIntel",
  };
}

function rcTranslateNavItem(href: string, feature: string, badge?: NavBadge): NavItem {
  return {
    id: "translate",
    label: "Translate",
    href,
    icon: "Languages",
    feature,
    ...(badge ? { badge } : {}),
  };
}

/** Tenant NexCort Connect (greeting, sessions, config) — keep separate from Lex bot fleet. */
function rcCallAssistNavItem(): NavItem {
  return {
    id: "call-assist",
    label: "NexCort Connect",
    href: "/rc-admin/call-assist",
    icon: "PhoneIncoming",
    feature: "callAssist",
    exact: true,
  };
}

function staffGuideNavItem(href: string): NavItem {
  return {
    id: "staff-guide",
    label: "Staff Guide",
    href,
    icon: "GraduationCap",
    feature: "staffGuide",
  };
}

/** RC Admin / Superadmin Document Library with per-vertical submenu destinations. */
function rcDocumentLibraryNavItem(): NavItem {
  return {
    id: "document-library",
    label: "Document Library",
    href: "/rc-admin/document-library",
    icon: "BookOpen",
    children: [
      {
        id: "document-library-platform",
        label: "Platform / RC Ops",
        href: "/rc-admin/document-library/platform",
        icon: "Layers",
      },
      {
        id: "document-library-psap",
        label: "PSAP / 911",
        href: "/rc-admin/document-library/psap",
        icon: "Radio",
      },
      {
        id: "document-library-campus",
        label: "Campus Safety",
        href: "/rc-admin/document-library/campus",
        icon: "GraduationCap",
      },
      {
        id: "document-library-venue",
        label: "Venue Operations",
        href: "/rc-admin/document-library/venue",
        icon: "Building2",
      },
      {
        id: "document-library-transit",
        label: "Transit Operations",
        href: "/rc-admin/document-library/transit",
        icon: "Bus",
      },
      {
        id: "document-library-hospital",
        label: "Hospital Routing",
        href: "/rc-admin/document-library/hospital",
        icon: "HeartPulse",
      },
      {
        id: "document-library-call-assist",
        label: "NexCort Connect",
        href: "/rc-admin/document-library/call-assist",
        icon: "PhoneIncoming",
      },
      {
        id: "document-library-sales",
        label: "Sales & Enablement",
        href: "/rc-admin/document-library/sales",
        icon: "Briefcase",
      },
    ],
  };
}

/** Campus, venue, and transit knowledge base — not the 911 Help tab. */
function appendStaffGuideNav(nav: RoleNav, href: string): RoleNav {
  if (nav.sections.some((section) => section.id === "staff-resources")) return nav;
  return {
    ...nav,
    sections: [
      ...nav.sections,
      {
        id: "staff-resources",
        label: "STAFF RESOURCES",
        items: [staffGuideNavItem(href)],
      },
    ],
  };
}

function rcCallAssistBotsNavItem(): NavItem {
  return {
    id: "call-assist-bots",
    label: "NexCort Connect bots",
    href: "/rc-admin/call-assist/bots",
    icon: "Bot",
    feature: "callAssist",
  };
}

// ─── RC INTERNAL ──────────────────────────────────────────────────────────────

export const RC_SUPERADMIN_NAV: RoleNav = {
  accent: "violet",
  roleBadge: "SUPERADMIN",
  sections: [
    {
      id: "home",
      label: "OVERVIEW",
      items: [
        { id: "overview",  label: "Overview",         href: "/rc-admin/dashboard",     icon: "LayoutDashboard", exact: true },
      ],
    },
    {
      id: "training",
      label: "TRAINING & SIMULATION",
      items: [
        {
          id: "demo-center",
          label: "Demo Center",
          href: "/demo-link",
          icon: "Play",
        },
        {
          id: "scenario-center",
          label: "Scenario Center",
          href: "/rc-admin/scenario-center",
          icon: "Clapperboard",
          feature: "scenarioCenter",
        },
        {
          id: "model-studio",
          label: "Model Training Studio",
          href: "/rc-admin/vision/model-studio",
          icon: "Eye",
        },
        rcDocumentLibraryNavItem(),
      ],
    },
    {
      id: "tenants",
      label: "TENANTS",
      items: [
        { id: "agencies",  label: "Agencies",          href: "/rc-admin/agencies",      icon: "Building2" },
        {
          id: "deployments-map",
          label: "Deployments map",
          href: "/rc-admin/deployments-map",
          icon: "Map",
          feature: "deploymentsMap",
        },
        { id: "users",     label: "Users",             href: "/rc-admin/users",         icon: "Users" },
      ],
    },
    {
      id: "sales-crm",
      label: "SALES & CRM",
      items: [
        { id: "sales-portal", label: "Sales Dashboard", href: "/sales", icon: "Briefcase" },
        agencyIntelligenceNavItem(),
        { id: "leads",     label: "Leads & Opportunities", href: "/rc-admin/leads",     icon: "Inbox", feature: "salesLeads" },
        { id: "psap-prospects", label: "Prospects & Intent", href: "/rc-admin/psap-prospects", icon: "RadioTower", feature: "psapProspects" },
        { id: "contacts", label: "Contacts & Agencies", href: "/rc-admin/contacts", icon: "Users", feature: "contactsModule" },
        { id: "rapid-iq", label: "NexiQ", href: "/rc-admin/rapid-iq", icon: "Zap", feature: "rapidIq" },
        {
          id: "nexiq-signals",
          label: "NexiQ Signals",
          href: "/rc-admin/rapid-iq#nexiq-signals",
          icon: "Radio",
          feature: "nexiqSignals",
          badge: { type: "count", key: "nexiqSignalsNew" },
        },
        {
          id: "watch-inbox",
          label: "Watch Inbox",
          href: "/rc-admin/intelligence/watch",
          icon: "Radar",
          feature: "rapidIq",
        },
        { id: "nexiq-intel-sources", label: "Intel Sources", href: "/rc-admin/nexiq/intel/sources", icon: "Radar", feature: "nexiqIntel" },
        { id: "nexiq-intel-coverage", label: "Intel Coverage", href: "/rc-admin/nexiq/intel/coverage", icon: "Activity", feature: "nexiqIntel" },
        {
          id: "deployments-map-sales",
          label: "Deployments Map",
          href: "/rc-admin/deployments-map",
          icon: "Map",
          feature: "deploymentsMap",
        },
        { id: "grants-sales",  label: "Procurement & Grants", href: "/rc-admin/grants", icon: "ShieldCheck" },
      ],
    },
    {
      id: "marketing",
      label: "MARKETING",
      feature: "marketingDashboard",
      items: [
        { id: "marketing-dashboard", label: "Marketing Dashboard", href: "/rc-admin/marketing", icon: "LayoutDashboard", feature: "marketingDashboard" },
        { id: "marketing-campaigns", label: "Campaign Manager", href: "/rc-admin/marketing/campaigns", icon: "Megaphone", feature: "marketingDashboard" },
        { id: "marketing-email", label: "Email & Newsletters", href: "/rc-admin/marketing/email", icon: "Mail", feature: "marketingDashboard" },
        { id: "marketing-lead-intel", label: "Lead Intelligence", href: "/rc-admin/marketing/leads", icon: "Target", feature: "marketingDashboard" },
        { id: "marketing-website", label: "Website & SEO", href: "/rc-admin/marketing/website", icon: "Globe", feature: "marketingDashboard" },
        { id: "marketing-ai-visibility", label: "AI Visibility", href: "/rc-admin/marketing/ai-visibility", icon: "BrainCircuit", feature: "marketingDashboard" },
        { id: "marketing-social", label: "Social & Content", href: "/rc-admin/marketing/social", icon: "Share2", feature: "marketingDashboard" },
        { id: "marketing-events", label: "Events & Outreach", href: "/rc-admin/marketing/events", icon: "CalendarDays", feature: "marketingDashboard" },
        { id: "marketing-attribution", label: "Marketing Attribution", href: "/rc-admin/marketing/attribution", icon: "TrendingUp", feature: "marketingDashboard" },
        { id: "marketing-integrations", label: "Integrations", href: "/rc-admin/marketing/integrations", icon: "Plug", feature: "marketingDashboard" },
      ],
    },
    {
      id: "business",
      label: "BUSINESS",
      items: [
        { id: "billing",   label: "Billing",           href: "/rc-admin/billing",       icon: "CreditCard" },
        { id: "pricing",   label: "Pricing Menu",    href: "/rc-admin/pricing",       icon: "Tag" },
        { id: "invoices",  label: "Invoices",          href: "/rc-admin/invoices",      icon: "Receipt" },
        { id: "automated-invoices", label: "Monthly invoices", href: "/rc-admin/automated-invoices", icon: "CalendarClock", feature: "automatedInvoices" },
        { id: "agreements",label: "Agreements",        href: "/rc-admin/agreements",    icon: "FileSignature" },
        { id: "catalog",   label: "Service Catalog",   href: "/rc-admin/billing/services", icon: "Package" },
        { id: "loadout", label: "Loadout Portal", href: "/loadout/dashboard", icon: "KeyRound", feature: "loadout" },
      ],
    },
    {
      id: "talent",
      label: "TALENT",
      items: [
        { id: "hiring",         label: "Hiring ATS",      href: "/rc-admin/hiring",          icon: "Users", feature: "hiring" },
        { id: "hiringPostings", label: "Job Postings",    href: "/rc-admin/hiring/postings", icon: "Briefcase", feature: "hiring" },
        { id: "hiringSettings", label: "Hiring Settings", href: "/rc-admin/hiring/settings", icon: "Settings", feature: "hiring" },
      ],
    },
    {
      id: "ops",
      label: "PLATFORM OPS",
      items: [
        { id: "notices",   label: "Platform Notices",  href: "/rc-admin/support",       icon: "Megaphone" },
        { id: "support-tickets", label: "Support Tickets", href: "/rc-admin/support-tickets", icon: "LifeBuoy", feature: "supportForm" },
        {
          id: "flags",
          label: "Feature Flags",
          href: "/rc-admin/access",
          icon: "Flag",
          badge: { type: "label", text: "IMMUTABLE", color: "slate" },
        },
        { id: "asl-governance", label: "ASL & Human VRI", href: "/rc-admin/asl", icon: "Languages", feature: "aslTranslation" },
        { id: "dev-portal",label: "Developer Portal",  href: "/rc-admin/api-clients",   icon: "Code2" },
      ],
    },
    {
      id: "locations",
      label: "LOCATIONS",
      items: [
        { id: "qr",        label: "QR & NFC",          href: "/rc-admin/qr-nfc", icon: "QrCode" },
        { id: "qr-legacy", label: "Location QR (RCLI)", href: "/rc-admin/location-qr-codes", icon: "MapPin" },
        {
          id: "venue-campus-apps",
          label: "Venue & Campus Apps",
          href: "/rc-admin/venue-campus-apps",
          icon: "Smartphone",
        },
      ],
    },
    {
      id: "onboarding",
      label: "ONBOARDING",
      items: [
        {
          id: "onboarding-packets",
          label: "Onboarding packets",
          href: "/rc-admin/onboarding/packets",
          icon: "FolderOpen",
          feature: "verticalOnboarding",
        },
        rcCallAssistNavItem(),
        rcCallAssistBotsNavItem(),
        {
          id: "onboarding-campus-intake",
          label: "Campus Intake",
          href: "/rc-admin/onboarding/campus/intake",
          icon: "ClipboardList",
          feature: "verticalOnboarding",
        },
        {
          id: "onboarding-campus-integrations",
          label: "Campus Integrations",
          href: "/rc-admin/onboarding/campus/integrations",
          icon: "Plug",
          feature: "verticalOnboarding",
        },
        {
          id: "onboarding-venue-intake",
          label: "Venue Intake",
          href: "/rc-admin/onboarding/venue/intake",
          icon: "ClipboardList",
          feature: "verticalOnboarding",
        },
        {
          id: "onboarding-transit-intake",
          label: "Transit Intake",
          href: "/rc-admin/onboarding/transit/intake",
          icon: "ClipboardList",
          feature: "verticalOnboarding",
        },
        {
          id: "onboarding-checklist",
          label: "Onboarding Checklist",
          href: "/rc-admin/onboarding/checklist/campus",
          icon: "ListChecks",
          feature: "verticalOnboarding",
        },
      ],
    },
    {
      id: "infra",
      label: "INFRASTRUCTURE",
      items: [
        { id: "health",    label: "System Health",     href: "/rc-admin/infrastructure",icon: "Activity" },
        { id: "audit",     label: "Audit Log",         href: "/rc-admin/audit",         icon: "ScrollText" },
        { id: "reports",   label: "Reports",           href: "/rc-admin/usage",         icon: "BarChart3" },
        { id: "settings",  label: "Settings",          href: "/rc-admin/operations",    icon: "Settings" },
      ],
    },
  ],
};

/** Mirrors RC Admin SALES & CRM + MARKETING — same destinations RC operators use. */
function agencyIntelligenceNavItem(): NavItem {
  return {
    id: "agency-intelligence",
    label: "Agency Intelligence",
    href: "/sales/agency-intelligence",
    icon: "ScanSearch",
    feature: "psapProspects",
  };
}

export const SALES_CONTRACTOR_NAV: RoleNav = {
  accent: "sky",
  roleBadge: "SALES",
  sections: [
    {
      id: "sales-crm",
      label: "SALES & CRM",
      items: [
        { id: "sales-portal", label: "Sales Dashboard", href: "/sales", icon: "Briefcase", exact: true },
        agencyIntelligenceNavItem(),
        { id: "leads", label: "Leads & Opportunities", href: "/rc-admin/leads", icon: "Inbox", feature: "salesLeads" },
        {
          id: "signal-feed",
          label: "Signal Feed",
          href: "/rc-admin/signal-feed",
          icon: "Activity",
          feature: "salesLeads",
        },
        {
          id: "psap-prospects",
          label: "Prospects & Intent",
          href: "/rc-admin/psap-prospects",
          icon: "RadioTower",
          feature: "psapProspects",
        },
        {
          id: "contacts",
          label: "Contacts & Agencies",
          href: "/rc-admin/contacts",
          icon: "Users",
          feature: "contactsModule",
        },
        { id: "rapid-iq", label: "NexiQ", href: "/rc-admin/rapid-iq", icon: "Zap", feature: "rapidIq" },
        {
          id: "nexiq-signals",
          label: "NexiQ Signals",
          href: "/rc-admin/rapid-iq#nexiq-signals",
          icon: "Radio",
          feature: "nexiqSignals",
          badge: { type: "count", key: "nexiqSignalsNew" },
        },
        {
          id: "watch-inbox",
          label: "Watch Inbox",
          href: "/rc-admin/intelligence/watch",
          icon: "Radar",
          feature: "rapidIq",
        },
        {
          id: "nexiq-intel-sources",
          label: "Intel Sources",
          href: "/rc-admin/nexiq/intel/sources",
          icon: "Radar",
          feature: "nexiqIntel",
        },
        {
          id: "nexiq-intel-coverage",
          label: "Intel Coverage",
          href: "/rc-admin/nexiq/intel/coverage",
          icon: "Activity",
          feature: "nexiqIntel",
        },
        {
          id: "deployments-map",
          label: "Deployments Map",
          href: "/rc-admin/deployments-map",
          icon: "Map",
          feature: "deploymentsMap",
        },
        { id: "grants", label: "Procurement & Grants", href: "/rc-admin/grants", icon: "ShieldCheck" },
      ],
    },
    {
      id: "marketing",
      label: "MARKETING",
      items: [
        { id: "marketing-dashboard", label: "Marketing Dashboard", href: "/rc-admin/marketing", icon: "LayoutDashboard", feature: "marketingDashboard" },
        { id: "marketing-campaigns", label: "Campaign Manager", href: "/rc-admin/marketing/campaigns", icon: "Megaphone", feature: "marketingDashboard" },
        { id: "marketing-email", label: "Email & Newsletters", href: "/rc-admin/marketing/email", icon: "Mail", feature: "marketingDashboard" },
        { id: "marketing-lead-intel", label: "Lead Intelligence", href: "/rc-admin/marketing/leads", icon: "Target", feature: "marketingDashboard" },
        { id: "marketing-events", label: "Events & Outreach", href: "/rc-admin/marketing/events", icon: "CalendarDays", feature: "marketingDashboard" },
      ],
    },
    {
      id: "catalog",
      label: "SHARED TOOLS",
      items: [
        {
          id: "features-catalog",
          label: "Features Catalog",
          href: "/sales/features-catalog",
          icon: "Tag",
          badge: { type: "label", text: "ADD-ONS", color: "slate" },
        },
        {
          id: "service-catalog",
          label: "Service Catalog",
          href: "/sales/service-catalog",
          icon: "Package",
          badge: { type: "label", text: "NO PRICES", color: "slate" },
        },
        {
          id: "document-library",
          label: "Document Library",
          href: "/sales/document-library",
          icon: "BookOpen",
        },
        {
          id: "onboarding-packets",
          label: "Onboarding Packets",
          href: "/rc-admin/onboarding/packets",
          icon: "FolderOpen",
          feature: "verticalOnboarding",
        },
        { id: "notices", label: "Platform Notices", href: "/rc-admin/support", icon: "Megaphone" },
        { id: "system-health", label: "System Health", href: "/rc-admin/system-health", icon: "Activity" },
      ],
    },
  ],
};

export const RC_ADMIN_NAV: RoleNav = {
  accent: "violet",
  roleBadge: "RC ADMIN",
  sections: [
    {
      id: "home",
      label: "OVERVIEW",
      items: [
        { id: "overview",  label: "Overview",         href: "/rc-admin/dashboard",     icon: "LayoutDashboard", exact: true },
      ],
    },
    {
      id: "training",
      label: "TRAINING & SIMULATION",
      items: [
        {
          id: "demo-center",
          label: "Demo Center",
          href: "/demo-link",
          icon: "Play",
        },
        {
          id: "scenario-center",
          label: "Scenario Center",
          href: "/rc-admin/scenario-center",
          icon: "Clapperboard",
          feature: "scenarioCenter",
        },
        {
          id: "model-studio",
          label: "Model Training Studio",
          href: "/rc-admin/vision/model-studio",
          icon: "Eye",
        },
        rcDocumentLibraryNavItem(),
      ],
    },
    {
      id: "tenants",
      label: "TENANTS",
      items: [
        { id: "agencies",  label: "Agencies",          href: "/rc-admin/agencies",      icon: "Building2" },
        {
          id: "deployments-map",
          label: "Deployments map",
          href: "/rc-admin/deployments-map",
          icon: "Map",
          feature: "deploymentsMap",
        },
        { id: "users",     label: "Users",             href: "/rc-admin/users",         icon: "Users" },
      ],
    },
    {
      id: "sales-crm",
      label: "SALES & CRM",
      items: [
        { id: "sales-portal", label: "Sales Dashboard", href: "/sales", icon: "Briefcase" },
        agencyIntelligenceNavItem(),
        { id: "leads",     label: "Leads & Opportunities", href: "/rc-admin/leads",     icon: "Inbox", feature: "salesLeads" },
        { id: "psap-prospects", label: "Prospects & Intent", href: "/rc-admin/psap-prospects", icon: "RadioTower", feature: "psapProspects" },
        { id: "contacts", label: "Contacts & Agencies", href: "/rc-admin/contacts", icon: "Users", feature: "contactsModule" },
        { id: "rapid-iq", label: "NexiQ", href: "/rc-admin/rapid-iq", icon: "Zap", feature: "rapidIq" },
        {
          id: "nexiq-signals",
          label: "NexiQ Signals",
          href: "/rc-admin/rapid-iq#nexiq-signals",
          icon: "Radio",
          feature: "nexiqSignals",
          badge: { type: "count", key: "nexiqSignalsNew" },
        },
        {
          id: "watch-inbox",
          label: "Watch Inbox",
          href: "/rc-admin/intelligence/watch",
          icon: "Radar",
          feature: "rapidIq",
        },
        { id: "nexiq-intel-sources", label: "Intel Sources", href: "/rc-admin/nexiq/intel/sources", icon: "Radar", feature: "nexiqIntel" },
        { id: "nexiq-intel-coverage", label: "Intel Coverage", href: "/rc-admin/nexiq/intel/coverage", icon: "Activity", feature: "nexiqIntel" },
        { id: "grants-sales",  label: "Procurement & Grants", href: "/rc-admin/grants", icon: "ShieldCheck" },
      ],
    },
    {
      id: "marketing",
      label: "MARKETING",
      items: [
        { id: "marketing-dashboard", label: "Marketing Dashboard", href: "/rc-admin/marketing", icon: "LayoutDashboard", feature: "marketingDashboard" },
        { id: "marketing-campaigns", label: "Campaign Manager", href: "/rc-admin/marketing/campaigns", icon: "Megaphone", feature: "marketingDashboard" },
        { id: "marketing-email", label: "Email & Newsletters", href: "/rc-admin/marketing/email", icon: "Mail", feature: "marketingDashboard" },
        { id: "marketing-lead-intel", label: "Lead Intelligence", href: "/rc-admin/marketing/leads", icon: "Target", feature: "marketingDashboard" },
        { id: "marketing-website", label: "Website & SEO", href: "/rc-admin/marketing/website", icon: "Globe", feature: "marketingDashboard" },
        { id: "marketing-ai-visibility", label: "AI Visibility", href: "/rc-admin/marketing/ai-visibility", icon: "BrainCircuit", feature: "marketingDashboard" },
        { id: "marketing-social", label: "Social & Content", href: "/rc-admin/marketing/social", icon: "Share2", feature: "marketingDashboard" },
        { id: "marketing-events", label: "Events & Outreach", href: "/rc-admin/marketing/events", icon: "CalendarDays", feature: "marketingDashboard" },
        { id: "marketing-attribution", label: "Marketing Attribution", href: "/rc-admin/marketing/attribution", icon: "TrendingUp", feature: "marketingDashboard" },
        { id: "marketing-integrations", label: "Integrations", href: "/rc-admin/marketing/integrations", icon: "Plug", feature: "marketingDashboard" },
      ],
    },
    {
      id: "business",
      label: "BUSINESS",
      items: [
        { id: "billing",   label: "Billing",           href: "/rc-admin/billing",       icon: "CreditCard" },
        {
          id: "pricing",
          label: "Pricing Menu",
          href: "/rc-admin/pricing",
          icon: "Tag",
          badge: { type: "label", text: "VIEW ONLY", color: "slate" },
        },
        { id: "invoices",  label: "Invoices",          href: "/rc-admin/invoices",      icon: "Receipt" },
        { id: "automated-invoices", label: "Monthly invoices", href: "/rc-admin/automated-invoices", icon: "CalendarClock", feature: "automatedInvoices" },
        { id: "agreements",label: "Agreements",        href: "/rc-admin/agreements",    icon: "FileSignature" },
        { id: "catalog",   label: "Service Catalog",   href: "/rc-admin/billing/services", icon: "Package" },
        { id: "loadout", label: "Loadout Portal", href: "/loadout/dashboard", icon: "KeyRound", feature: "loadout" },
      ],
    },
    {
      id: "talent",
      label: "TALENT",
      items: [
        { id: "hiring",         label: "Hiring ATS",      href: "/rc-admin/hiring",          icon: "Users", feature: "hiring" },
        { id: "hiringPostings", label: "Job Postings",    href: "/rc-admin/hiring/postings", icon: "Briefcase", feature: "hiring" },
        { id: "hiringSettings", label: "Hiring Settings", href: "/rc-admin/hiring/settings", icon: "Settings", feature: "hiring" },
      ],
    },
    {
      id: "ops",
      label: "PLATFORM OPS",
      items: [
        { id: "notices",   label: "Platform Notices",  href: "/rc-admin/support",       icon: "Megaphone" },
        { id: "support-tickets", label: "Support Tickets", href: "/rc-admin/support-tickets", icon: "LifeBuoy", feature: "supportForm" },
        { id: "asl-governance", label: "ASL & Human VRI", href: "/rc-admin/asl", icon: "Languages", feature: "aslTranslation" },
        { id: "dev-portal",label: "Developer Portal",  href: "/rc-admin/api-clients",   icon: "Code2" },
        { id: "reports",   label: "Reports",           href: "/rc-admin/usage",         icon: "BarChart3" },
        // Feature flags: superadmin only (see RC_SUPERADMIN_NAV)
      ],
    },
    {
      id: "locations",
      label: "LOCATIONS",
      items: [
        { id: "qr",        label: "QR & NFC",          href: "/rc-admin/qr-nfc", icon: "QrCode" },
        { id: "qr-legacy", label: "Location QR (RCLI)", href: "/rc-admin/location-qr-codes", icon: "MapPin" },
        {
          id: "venue-campus-apps",
          label: "Venue & Campus Apps",
          href: "/rc-admin/venue-campus-apps",
          icon: "Smartphone",
        },
      ],
    },
    {
      id: "onboarding",
      label: "ONBOARDING",
      items: [
          {
            id: "onboarding-packets",
            label: "Onboarding packets",
            href: "/rc-admin/onboarding/packets",
            icon: "FolderOpen",
            feature: "verticalOnboarding",
          },
          rcCallAssistNavItem(),
          rcCallAssistBotsNavItem(),
          {
            id: "onboarding-campus-intake",
            label: "Campus Intake",
            href: "/rc-admin/onboarding/campus/intake",
            icon: "ClipboardList",
            feature: "verticalOnboarding",
          },
          {
            id: "onboarding-campus-integrations",
            label: "Campus Integrations",
            href: "/rc-admin/onboarding/campus/integrations",
            icon: "Plug",
            feature: "verticalOnboarding",
          },
        {
          id: "onboarding-venue-intake",
          label: "Venue Intake",
          href: "/rc-admin/onboarding/venue/intake",
          icon: "ClipboardList",
          feature: "verticalOnboarding",
        },
        {
          id: "onboarding-transit-intake",
          label: "Transit Intake",
          href: "/rc-admin/onboarding/transit/intake",
          icon: "ClipboardList",
          feature: "verticalOnboarding",
        },
        {
          id: "onboarding-checklist",
          label: "Onboarding Checklist",
          href: "/rc-admin/onboarding/checklist/campus",
          icon: "ListChecks",
          feature: "verticalOnboarding",
        },
      ],
    },
  ],
};

export const RC_IT_ADMIN_NAV: RoleNav = {
  accent: "violet",
  roleBadge: "RC IT",
  sections: [
    {
      id: "docs",
      label: "DOCUMENTATION",
      items: [rcDocumentLibraryNavItem()],
    },
    {
      id: "infra",
      label: "INFRASTRUCTURE",
      items: [
        { id: "health",    label: "System Health",     href: "/rc-admin/infrastructure",icon: "Activity", exact: true },
        { id: "model-studio", label: "Model Training Studio", href: "/rc-admin/vision/model-studio", icon: "Eye" },
        { id: "asl-governance", label: "ASL & Human VRI", href: "/rc-admin/asl", icon: "Languages", feature: "aslTranslation" },
        { id: "integrations",label:"Integrations",     href: "/rc-admin/integrations",  icon: "Plug" },
        {
          id: "onboarding-packets",
          label: "Onboarding packets",
          href: "/rc-admin/onboarding/packets",
          icon: "FolderOpen",
          feature: "verticalOnboarding",
        },
        rcCallAssistNavItem(),
        rcCallAssistBotsNavItem(),
        { id: "cad",       label: "CAD Admin",         href: "/rc-admin/integrations",  icon: "Radio" },
        { id: "security",  label: "Security",          href: "/rc-admin/security",      icon: "ShieldAlert" },
      ],
    },
    {
      id: "tenants",
      label: "TENANTS",
      items: [
        {
          id: "agencies",
          label: "Agencies",
          href: "/rc-admin/agencies",
          icon: "Building2",
          badge: { type: "label", text: "VIEW ONLY", color: "slate" },
        },
        {
          id: "deployments-map",
          label: "Deployments map",
          href: "/rc-admin/deployments-map",
          icon: "Map",
          feature: "deploymentsMap",
          badge: { type: "label", text: "VIEW ONLY", color: "slate" },
        },
        { id: "users",     label: "Users",             href: "/rc-admin/users",         icon: "Users",
          badge: { type: "label", text: "SUPPORT", color: "slate" } },
      ],
    },
    {
      id: "sales-crm",
      label: "SALES & CRM",
      items: [
        { id: "leads",     label: "Leads & Opportunities", href: "/rc-admin/leads", icon: "Inbox", feature: "salesLeads" },
        { id: "psap-prospects", label: "Prospects", href: "/rc-admin/psap-prospects", icon: "RadioTower", feature: "psapProspects" },
        { id: "rapid-iq", label: "NexiQ", href: "/rc-admin/rapid-iq", icon: "Zap", feature: "rapidIq" },
        {
          id: "nexiq-signals",
          label: "NexiQ Signals",
          href: "/rc-admin/rapid-iq#nexiq-signals",
          icon: "Radio",
          feature: "nexiqSignals",
          badge: { type: "count", key: "nexiqSignalsNew" },
        },
        {
          id: "watch-inbox",
          label: "Watch Inbox",
          href: "/rc-admin/intelligence/watch",
          icon: "Radar",
          feature: "rapidIq",
        },
        { id: "nexiq-intel-sources", label: "Intel Sources", href: "/rc-admin/nexiq/intel/sources", icon: "Radar", feature: "nexiqIntel" },
        { id: "nexiq-intel-coverage", label: "Intel Coverage", href: "/rc-admin/nexiq/intel/coverage", icon: "Activity", feature: "nexiqIntel" },
      ],
    },
    {
      id: "talent",
      label: "TALENT",
      items: [
        { id: "hiring",         label: "Hiring ATS",      href: "/rc-admin/hiring",          icon: "Users", feature: "hiring" },
        { id: "hiringPostings", label: "Job Postings",    href: "/rc-admin/hiring/postings", icon: "Briefcase", feature: "hiring" },
        { id: "hiringSettings", label: "Hiring Settings", href: "/rc-admin/hiring/settings", icon: "Settings", feature: "hiring" },
      ],
    },
    {
      id: "locations",
      label: "LOCATIONS",
      items: [
        { id: "qr",        label: "QR & NFC",          href: "/rc-admin/qr-nfc", icon: "QrCode" },
        { id: "qr-legacy", label: "Location QR (RCLI)", href: "/rc-admin/location-qr-codes", icon: "MapPin" },
        {
          id: "venue-campus-apps",
          label: "Venue & Campus Apps",
          href: "/rc-admin/venue-campus-apps",
          icon: "Smartphone",
        },
      ],
    },
    {
      id: "audit-settings",
      label: "AUDIT & SETTINGS",
      items: [
        { id: "audit",     label: "Audit Log",         href: "/rc-admin/audit",         icon: "ScrollText" },
        { id: "support-tickets", label: "Support Tickets", href: "/rc-admin/support-tickets", icon: "LifeBuoy", feature: "supportForm" },
        { id: "settings",  label: "System Settings",   href: "/rc-admin/system-settings", icon: "Settings" },
      ],
    },
  ],
};

// ─── PSAP / DISPATCH ─────────────────────────────────────────────────────────
// {j} = jurisdiction slug from session/context

export function getDispatcherNav(jurisdiction: string): RoleNav {
  const j = `/${jurisdiction}`;
  return {
    accent: "sky",
    roleBadge: "DISPATCHER",
    sections: [
      {
        id: "ops",
        label: "OPERATIONS",
        items: [
          { id: "dashboard",     label: "Dashboard",       href: `${j}/dashboard`,      icon: "LayoutDashboard", exact: true },
          { id: "dispatcher",    label: "Dispatcher",      href: `${j}/dispatcher`,     icon: "Headphones", exact: true },
          { id: "map",           label: "Ops Map",         href: `${j}/map`,            icon: "Map",
            feature: "gis" },
          { id: "intake",        label: "Intake",          href: `${j}/dispatcher`, icon: "PhoneIncoming" },
          { id: "triage",        label: "Triage",          href: `${j}/dispatcher/non-emergency`, icon: "ScanLine",
            feature: "nonEmergencyTriage" },
          { id: "call-assist",   label: "NexCort Connect",     href: `${j}/call-assist`, icon: "PhoneIncoming",
            feature: "callAssist" },
          rcTranslateNavItem(`${j}/translate`, "rcTranslate"),
          { id: "transcription", label: "Transcription",   href: `${j}/dispatcher#cad-transcript`, icon: "FileText" },
          { id: "incidents",     label: "Incidents",       href: `${j}/dispatcher`, icon: "AlertCircle",
            badge: { type: "count", key: "openIncidents" } },
          { id: "rcs",           label: "RCS Monitor",     href: `${j}/rcs`,            icon: "Shield",
            feature: "rcs" },
          { id: "cad-connector", label: "CAD Connector",   href: `${j}/cad/incidents`,  icon: "Radio",
            feature: "cadConnector" },
          { id: "history",       label: "History",         href: `${j}/history`,        icon: "Clock" },
          { id: "media",         label: "Media",           href: `${j}/media`,          icon: "Video" },
          { id: "rapid-vision",  label: "NexCort Vision",    href: `${j}/vision`, icon: "Eye",
            feature: "rapidVision" },
          { id: "live-assist",   label: "Live Assist",  href: `${j}/vision?tab=live-assist`, icon: "Video",
            feature: "liveAssist" },
          { id: "mutual-aid",    label: "Mutual Aid",      href: `${j}/operations/mutual-aid`, icon: "Radio",
            feature: "featuresSuite" },
          { id: "mci-command",   label: "MCI Command",     href: `${j}/operations/mci`, icon: "AlertTriangle",
            feature: "featuresSuite" },
          { id: "check-in",      label: "Responder Safety", href: `${j}/operations/check-in`, icon: "Shield",
            feature: "featuresSuite" },
          { id: "evidence",      label: "Evidence",        href: `${j}/evidence`, icon: "FileText",
            feature: "featuresSuite" },
          { id: "document-library", label: "Training",     href: `${j}/document-library`, icon: "BookOpen" },
        ],
      },
    ],
  };
}

export function getSupervisorNav(jurisdiction: string): RoleNav {
  const j = `/${jurisdiction}`;
  return {
    accent: "sky",
    roleBadge: "SUPERVISOR",
    sections: [
      {
        id: "ops",
        label: "OPERATIONS",
        items: [
          { id: "dashboard",     label: "Dashboard",       href: `${j}/supervisor`,         icon: "LayoutDashboard", exact: true },
          { id: "map",           label: "Ops Map",         href: `${j}/map`,                icon: "Map",
            feature: "gis" },
          { id: "active-calls",  label: "Active Calls",    href: `${j}/supervisor/monitor`, icon: "PhoneCall",
            badge: { type: "count", key: "activeCalls" } },
          { id: "incidents",     label: "Incidents",       href: `${j}/dispatcher`, icon: "AlertCircle" },
          { id: "non-emergency", label: "Non-Emergency",   href: `${j}/dispatcher/non-emergency`, icon: "ScanLine",
            feature: "nonEmergencyTriage" },
          { id: "call-assist",   label: "NexCort Connect",     href: `${j}/call-assist`, icon: "PhoneIncoming",
            feature: "callAssist" },
          rcTranslateNavItem(`${j}/translate`, "rcTranslate"),
          { id: "cad-queue",     label: "CAD Queue",       href: `${j}/review`,             icon: "Radio",
            badge: { type: "count", key: "pendingCadApprovals" },
            feature: "cadWriteback" },
          { id: "cad-connector", label: "CAD Connector",   href: `${j}/cad/incidents`,      icon: "Radio",
            feature: "cadConnector" },
          { id: "mutual-aid",    label: "Mutual Aid",      href: `${j}/operations/mutual-aid`, icon: "Radio",
            feature: "featuresSuite" },
          { id: "mci-command",   label: "MCI Command",     href: `${j}/operations/mci`, icon: "AlertTriangle",
            feature: "featuresSuite" },
          { id: "check-in",      label: "Responder Safety", href: `${j}/operations/check-in`, icon: "Shield",
            feature: "featuresSuite" },
          { id: "evidence",      label: "Evidence",        href: `${j}/evidence`, icon: "FileText",
            feature: "featuresSuite" },
        ],
      },
      {
        id: "supervisor",
        label: "SUPERVISOR",
        items: [
          { id: "qa",            label: "QA & Coaching",   href: `${j}/qa`, icon: "ClipboardCheck",
            feature: "qaScoringEnabled" },
          { id: "call-assist-qa", label: "NexCort Connect QA", href: `${j}/call-assist/qa`, icon: "ClipboardCheck",
            feature: "callAssist" },
          { id: "team",          label: "Team Performance",href: `${j}/supervisor/team-performance`, icon: "Users" },
          { id: "reports",       label: "Reports",         href: `${j}/supervisor/reports`, icon: "BarChart3" },
          { id: "command-intelligence", label: "Command Intelligence", href: `${j}/supervisor/command-intelligence`, icon: "BarChart3",
            feature: "commandIntelligence" },
          { id: "nexiq-vault", label: "NexiQ Vault", href: `${j}/supervisor/vault`, icon: "FolderOpen",
            feature: "nexiqVault" },
          { id: "sop-intelligence", label: "SOP Intelligence", href: `${j}/supervisor/sop-intelligence`, icon: "BookOpen",
            feature: "sopIntelligence",
            badge: { type: "count", key: "pendingSopUpdates" } },
          cameraAiNavItem(`${j}/supervisor/vision-ai`),
          { id: "live-assist",   label: "Live Assist",     href: `${j}/vision?tab=live-assist`, icon: "Video",
            feature: "liveAssist" },
          { id: "ng911-metrics", label: "NG9-1-1 Metrics", href: `${j}/admin/ng911/metrics`, icon: "BarChart3",
            feature: "ng911Assist" },
          { id: "iq-reporting",  label: "iQ Reporting",    href: `${j}/supervisor/iq-reporting`, icon: "BarChart3",
            feature: "iqReporting" },
          { id: "learning",      label: "Learning Engine", href: `${j}/supervisor/learning`, icon: "Activity",
            feature: "featuresSuite" },
          { id: "event-prep",    label: "Event Prep",      href: `${j}/supervisor/events`, icon: "Calendar",
            feature: "featuresSuite" },
          { id: "social",        label: "Social Awareness", href: `${j}/supervisor/social`, icon: "Globe",
            feature: "featuresSuite" },
          { id: "language-access", label: "Language Access", href: `${j}/reports/language-access`, icon: "Globe",
            feature: "featuresSuite" },
          { id: "document-library", label: "Training",     href: `${j}/document-library`, icon: "BookOpen" },
        ],
      },
      {
        id: "command",
        label: "COMMAND",
        items: [
          { id: "war-rooms",     label: "War Rooms",       href: `${j}/supervisor/command/war-rooms`, icon: "Siren",
            feature: "warRooms" },
          { id: "status-pages",  label: "Status Pages",    href: `${j}/supervisor/command/status-pages`, icon: "Globe" },
          { id: "rcs",           label: "RCS Monitor",     href: `${j}/rcs`,            icon: "Shield",
            feature: "rcs" },
        ],
      },
      {
        id: "review",
        label: "REVIEW",
        items: [
          { id: "audit",         label: "Audit Log",       href: `${j}/admin/audit-logs`,   icon: "ScrollText" },
          { id: "history",       label: "History",         href: `${j}/history`,            icon: "Clock" },
          { id: "media",         label: "Media",           href: `${j}/media`,              icon: "Video" },
        ],
      },
    ],
  };
}

export function getAgencyAdminNav(jurisdiction: string): RoleNav {
  const j = `/${jurisdiction}`;
  return {
    accent: "sky",
    roleBadge: "ADMIN",
    sections: [
      {
        id: "admin",
        label: "ADMINISTRATION",
        items: [
          { id: "overview",      label: "Overview",        href: `${j}/admin`,              icon: "LayoutDashboard", exact: true },
          { id: "users",         label: "Users",           href: `${j}/admin/users`,        icon: "Users" },
          { id: "roles",         label: "Roles",           href: `${j}/admin/roles`,        icon: "ShieldCheck" },
          { id: "qr-codes",      label: "QR Codes",        href: `${j}/admin/qr-codes`,     icon: "QrCode" },
          {
            id: "scenario-center",
            label: "Scenario Center",
            href: `${j}/admin/scenario-center`,
            icon: "Clapperboard",
            feature: "scenarioCenter",
          },
          {
            id: "document-library",
            label: "Document Library",
            href: `${j}/admin/document-library`,
            icon: "BookOpen",
          },
        ],
      },
      {
        id: "config",
        label: "CONFIGURATION",
        items: [
          { id: "integrations",  label: "Integrations",    href: `${j}/admin/integrations`, icon: "Plug" },
          {
            id: "gis",
            label: "GIS Layers",
            href: `${j}/admin/gis`,
            icon: "Map",
            feature: "gis",
          },
          {
            id: "onboarding-packets",
            label: "Onboarding packet",
            href: `${j}/admin/onboarding/packets`,
            icon: "FolderOpen",
            feature: "verticalOnboarding",
          },
          { id: "cad-connector", label: "CAD Connector",   href: `${j}/cad/connectors`, icon: "Radio",
            feature: "cadConnector" },
          { id: "cad-bridge",    label: "CAD Bridge",      href: `${j}/admin/cad/bridge`, icon: "ArrowLeftRight",
            feature: "cadBridge" },
          { id: "c2c-hub",       label: "C2C Hub",         href: `${j}/admin/cad/c2c`, icon: "Share2",
            feature: "c2cHub" },
          { id: "cad-mesh",      label: "Agency Network", href: `${j}/admin/cad/mesh`, icon: "Network",
            feature: "cadMesh" },
          { id: "citizen-registry", label: "Citizen Registry", href: `${j}/settings/citizen-registry`, icon: "Users",
            feature: "featuresSuite" },
          { id: "address-intel", label: "Address Intel", href: `${j}/settings/address-intelligence`, icon: "MapPin",
            feature: "featuresSuite" },
          { id: "alt-response",  label: "Alt Response", href: `${j}/settings/alt-response`, icon: "Zap",
            feature: "featuresSuite" },
          { id: "infrastructure", label: "Infrastructure", href: `${j}/settings/infrastructure`, icon: "Building2",
            feature: "featuresSuite" },
          { id: "assessments",   label: "Pre-Hire", href: `${j}/settings/assessments`, icon: "CheckCircle",
            feature: "featuresSuite" },
          { id: "compliance",    label: "Compliance",      href: `${j}/admin/retention`,   icon: "Scale" },
          { id: "settings",      label: "Settings",        href: `${j}/admin/settings`,     icon: "Settings" },
          { id: "vision-ai",     label: "Camera AI monitoring", href: `${j}/admin/vision-ai`, icon: "Eye",
            feature: "rapidVisionSceneIntel" },
          { id: "sla",           label: "SLA Thresholds",  href: `${j}/admin/settings/sla`, icon: "BarChart3",
            feature: "slaBacklog" },
          { id: "channels",      label: "Channels & Talk Groups", href: `${j}/admin/settings/channels`, icon: "Radio",
            feature: "channelMonitoring" },
          { id: "diversion",     label: "Diversion",       href: `${j}/admin/ng911/diversion`, icon: "MessageSquare",
            feature: "ng911Assist" },
          { id: "ng911-metrics", label: "NG9-1-1 Metrics", href: `${j}/admin/ng911/metrics`, icon: "BarChart3",
            feature: "ng911Assist" },
          { id: "call-assist-admin", label: "NexCort Connect", href: `${j}/call-assist/admin`, icon: "PhoneIncoming",
            feature: "callAssist" },
          { id: "nexiq-vault-admin", label: "NexiQ Vault", href: `${j}/admin/vault`, icon: "FolderOpen",
            feature: "nexiqVault" },
          { id: "command-intelligence", label: "Command Intelligence", href: `${j}/supervisor/command-intelligence`, icon: "BarChart3",
            feature: "commandIntelligence" },
          { id: "asl-governance", label: "ASL & Human VRI", href: `${j}/admin/asl`, icon: "Languages", feature: "aslTranslation" },
          rcTranslateNavItem(`${j}/translate`, "rcTranslate"),
        ],
      },
      {
        id: "billing",
        label: "BILLING",
        items: [
          { id: "subscription",  label: "Subscription",    href: `${j}/admin/billing`,      icon: "CreditCard" },
          { id: "invoices",      label: "Invoices",        href: `${j}/admin/billing/invoices`, icon: "Receipt" },
          { id: "automated-invoices", label: "Monthly invoices", href: `${j}/admin/billing/automated-invoices`, icon: "CalendarClock", feature: "automatedInvoices" },
          { id: "feature-addons", label: "Feature Add-ons", href: `${j}/admin/add-ons`, icon: "Layers", feature: "agencyAddons" },
          { id: "loadout", label: "Loadout Portal", href: "/loadout/dashboard", icon: "Package", feature: "loadout" },
        ],
      },
      {
        id: "command",
        label: "COMMAND",
        items: [
          { id: "war-rooms",     label: "War Rooms",       href: `${j}/supervisor/command/war-rooms`, icon: "Siren",
            feature: "warRooms" },
          { id: "reviews",       label: "Post-Incident",   href: `${j}/reviews`,            icon: "FileSearch" },
        ],
      },
      {
        id: "data",
        label: "DATA",
        items: [
          { id: "reports",       label: "Reports",         href: `${j}/reports`,            icon: "BarChart3" },
          { id: "audit",         label: "Audit Log",       href: `${j}/admin/audit-logs`,   icon: "ScrollText" },
          { id: "history",       label: "History",         href: `${j}/history`,            icon: "Clock" },
        ],
      },
    ],
  };
}

export function getAgencyItNav(jurisdiction: string): RoleNav {
  const j = `/${jurisdiction}`;
  return {
    accent: "sky",
    roleBadge: "IT ADMIN",
    sections: [
      {
        id: "technical",
        label: "TECHNICAL",
        items: [
          { id: "overview",      label: "Overview",        href: `${j}/admin/it`,           icon: "LayoutDashboard", exact: true },
          {
            id: "document-library",
            label: "Document Library",
            href: `${j}/admin/document-library`,
            icon: "BookOpen",
          },
          { id: "integrations",  label: "Integrations",    href: `${j}/admin/integrations`, icon: "Plug" },
          { id: "feature-addons", label: "Feature Add-ons", href: `${j}/admin/add-ons`, icon: "Layers", feature: "agencyAddons" },
          {
            id: "gis",
            label: "GIS Layers",
            href: `${j}/admin/gis`,
            icon: "Map",
            feature: "gis",
          },
          {
            id: "onboarding-packets",
            label: "Onboarding packet",
            href: `${j}/admin/onboarding/packets`,
            icon: "FolderOpen",
            feature: "verticalOnboarding",
          },
          { id: "cad",           label: "CAD",             href: `${j}/admin/cad`,          icon: "Radio" },
          { id: "cad-connector", label: "CAD Connector",   href: `${j}/cad/connectors`,     icon: "Radio",
            feature: "cadConnector" },
          { id: "cad-bridge",    label: "CAD Bridge",      href: `${j}/admin/cad/bridge`, icon: "ArrowLeftRight",
            feature: "cadBridge" },
          { id: "c2c-hub",       label: "C2C Hub",         href: `${j}/admin/cad/c2c`, icon: "Share2",
            feature: "c2cHub" },
          { id: "cad-mesh",      label: "Agency Network", href: `${j}/admin/cad/mesh`, icon: "Network",
            feature: "cadMesh" },
          { id: "channels",      label: "Channels & Talk Groups", href: `${j}/admin/settings/channels`, icon: "Radio",
            feature: "channelMonitoring" },
          { id: "api-keys",      label: "API Keys",        href: `${j}/admin/api-keys`,     icon: "Key" },
          { id: "webhooks",      label: "Webhooks",        href: `${j}/admin/webhooks`,     icon: "Webhook" },
          { id: "diversion",     label: "Diversion",       href: `${j}/admin/ng911/diversion`, icon: "MessageSquare",
            feature: "ng911Assist" },
          { id: "ng911-metrics", label: "NG9-1-1 Metrics", href: `${j}/admin/ng911/metrics`, icon: "BarChart3",
            feature: "ng911Assist" },
          { id: "call-assist-admin", label: "NexCort Connect", href: `${j}/call-assist/admin`, icon: "PhoneIncoming",
            feature: "callAssist" },
          { id: "asl-governance", label: "ASL & Human VRI", href: `${j}/admin/asl`, icon: "Languages", feature: "aslTranslation" },
          rcTranslateNavItem(`${j}/translate`, "rcTranslate"),
        ],
      },
      {
        id: "users",
        label: "USERS",
        items: [
          { id: "users",         label: "Users",           href: `${j}/admin/users`,        icon: "Users" },
        ],
      },
      {
        id: "security",
        label: "SECURITY",
        items: [
          { id: "security",      label: "Security",        href: `${j}/admin/security`,     icon: "ShieldAlert" },
          { id: "settings",      label: "System Settings", href: `${j}/admin/settings`,     icon: "Settings" },
          { id: "vision-ai",     label: "Camera AI monitoring", href: `${j}/admin/vision-ai`, icon: "Eye",
            feature: "rapidVisionSceneIntel" },
          {
            id: "onboarding-intake-campus",
            label: "Campus Onboarding",
            href: "/onboarding/campus/intake",
            icon: "ClipboardList",
            feature: "verticalOnboarding",
          },
          {
            id: "onboarding-integrations-campus",
            label: "Campus Integrations",
            href: "/onboarding/campus/integrations",
            icon: "Plug",
            feature: "verticalOnboarding",
          },
          {
            id: "onboarding-intake-venue",
            label: "Venue Onboarding",
            href: "/onboarding/venue/intake",
            icon: "ClipboardList",
            feature: "verticalOnboarding",
          },
          {
            id: "onboarding-intake-transit",
            label: "Transit Onboarding",
            href: "/onboarding/transit/intake",
            icon: "ClipboardList",
            feature: "verticalOnboarding",
          },
          {
            id: "onboarding-checklist",
            label: "Onboarding Checklist",
            href: "/onboarding/checklist/campus",
            icon: "ListChecks",
            feature: "verticalOnboarding",
          },
        ],
      },
      {
        id: "data",
        label: "DATA",
        items: [
          { id: "audit",         label: "Audit Log",       href: `${j}/admin/audit-logs`,   icon: "ScrollText" },
          { id: "reports",       label: "Reports",         href: `${j}/reports`,            icon: "BarChart3" },
        ],
      },
    ],
  };
}

export function getAnalystNav(jurisdiction: string): RoleNav {
  const j = `/${jurisdiction}`;
  return {
    accent: "sky",
    roleBadge: "QA ANALYST",
    sections: [
      {
        id: "qa",
        label: "QA",
        items: [
          { id: "dashboard",     label: "QA Dashboard",    href: `${j}/analytics`,          icon: "LayoutDashboard", exact: true },
          { id: "queue",         label: "Review Queue",    href: `${j}/qa`,                 icon: "ClipboardList",
            badge: { type: "count", key: "pendingReviews" },
            feature: "qaScoringEnabled" },
          { id: "scorecards",    label: "Scorecards",      href: `${j}/supervisor/scorecards`, icon: "ClipboardCheck",
            feature: "qaScoringEnabled" },
          { id: "coaching",      label: "Coaching Notes",  href: `${j}/qa`, icon: "MessageSquare",
            feature: "qaScoringEnabled" },
        ],
      },
      {
        id: "data",
        label: "DATA",
        items: [
          { id: "transcripts",   label: "Transcripts",     href: `${j}/history`,            icon: "FileText" },
          { id: "reports",       label: "Reports",         href: `${j}/reports`,            icon: "BarChart3" },
          { id: "history",       label: "History",         href: `${j}/history`,            icon: "Clock" },
          { id: "cad-connector", label: "CAD Connector",   href: `${j}/cad/incidents`,      icon: "Radio",
            feature: "cadConnector" },
          { id: "call-assist",   label: "NexCort Connect",     href: `${j}/call-assist`,        icon: "PhoneIncoming",
            feature: "callAssist" },
          rcTranslateNavItem(`${j}/translate`, "rcTranslate"),
          { id: "call-assist-qa", label: "NexCort Connect QA", href: `${j}/call-assist/qa`, icon: "ClipboardCheck",
            feature: "callAssist" },
        ],
      },
      {
        id: "review",
        label: "REVIEW",
        items: [
          { id: "reviews",       label: "Post-Incident",   href: `${j}/reviews`,            icon: "FileSearch" },
          { id: "audit",         label: "Audit Log",       href: `${j}/admin/audit-logs`,   icon: "ScrollText",
            badge: { type: "label", text: "VIEW ONLY", color: "slate" } },
        ],
      },
    ],
  };
}

export function getAuditorNav(jurisdiction: string): RoleNav {
  const j = `/${jurisdiction}`;
  return {
    accent: "sky",
    roleBadge: "AUDITOR",
    sections: [
      {
        id: "compliance",
        label: "COMPLIANCE",
        items: [
          { id: "overview",      label: "Audit Overview",  href: `${j}/audit`,              icon: "LayoutDashboard", exact: true },
          { id: "log",           label: "Audit Log",       href: `${j}/admin/audit-logs`,   icon: "ScrollText" },
          { id: "cad-audit",     label: "CAD Writeback",   href: `${j}/admin/cad`,          icon: "Radio",
            feature: "cadWriteback" },
          { id: "cad-connector", label: "CAD Connector",   href: `${j}/cad/audit`,          icon: "Radio",
            feature: "cadConnector" },
          { id: "call-assist-records", label: "NexCort Connect Records", href: `${j}/call-assist/records`, icon: "Scale",
            feature: "callAssist" },
          rcTranslateNavItem(`${j}/translate`, "rcTranslate"),
          { id: "call-assist-qa", label: "NexCort Connect QA", href: `${j}/call-assist/qa`, icon: "ClipboardCheck",
            feature: "callAssist" },
          { id: "access",        label: "Access Reports",  href: `${j}/reports`,            icon: "UserCheck",
            badge: { type: "label", text: "VIEW ONLY", color: "slate" } },
        ],
      },
      {
        id: "data",
        label: "DATA",
        items: [
          { id: "reports",       label: "Reports",         href: `${j}/reports`,            icon: "BarChart3",
            badge: { type: "label", text: "EXPORT ONLY", color: "slate" } },
          { id: "history",       label: "History",         href: `${j}/history`,            icon: "Clock" },
          { id: "reviews",       label: "Post-Incident",   href: `${j}/reviews`,            icon: "FileSearch" },
        ],
      },
    ],
  };
}

// ─── CAMPUS ───────────────────────────────────────────────────────────────────
// {code} = campus code extracted from agencyId

export function getCampusAdminNav(code: string): RoleNav {
  const base = `/app/campus/${code}`;
  return {
    accent: "slate",
    roleBadge: "CAMPUS ADMIN",
    sections: [
      {
        id: "safety",
        label: "CAMPUS SAFETY",
        items: [
          { id: "dashboard",   label: "Dashboard",         href: base,                      icon: "LayoutDashboard", exact: true },
          { id: "incidents",   label: "Incidents",         href: `${base}/incidents`,       icon: "AlertCircle",
            badge: { type: "count", key: "openIncidents" } },
          {
            id: "escort-iq",
            label: "Escort iQ",
            href: `${base}/escort-iq`,
            icon: "Shield",
            feature: "escortIq",
          },
          {
            id: "campus-alerts",
            label: "Campus Alerts",
            href: `${base}/campus-alerts`,
            icon: "Bell",
            feature: "campusAlerts",
          },
          rcTranslateNavItem(`${base}/translate`, "rcTranslateCampus"),
          {
            id: "alerts",
            label: "Occupant Alerts",
            href: `${base}/alerts`,
            icon: "Megaphone",
            feature: "verticalAlerts",
          },
          {
            id: "ens-tests",
            label: "ENS Test Program",
            href: `${base}/alerts/ens-tests`,
            icon: "CalendarClock",
            feature: "ensTestProgram",
          },
          { id: "cameras",     label: "Cameras",           href: `${base}/cameras`,         icon: "Camera" },
          cameraAiNavItem(`${base}/vision-ai`),
          rcVideoWallNavItem(`${base}/video-wall`),
          { id: "qr",          label: "QR Codes",          href: `${base}/qr-codes`,        icon: "QrCode" },
          { id: "zones",       label: "Zones",             href: `${base}/zones`,           icon: "Map" },
          { id: "buildings",   label: "Buildings",         href: `${base}/buildings`,       icon: "Building" },
          {
            id: "eap",
            label: "EAP / Checklists",
            href: `${base}/eap`,
            icon: "ClipboardList",
            feature: "campusEap",
          },
          {
            id: "war-rooms",
            label: "War Rooms",
            href: `${base}/war-rooms`,
            icon: "Siren",
            feature: "warRooms",
          },
        ],
      },
      {
        id: "management",
        label: "MANAGEMENT",
        items: [
          { id: "users",       label: "Users",             href: `${base}/users`,           icon: "Users" },
          { id: "analytics",   label: "Analytics",         href: `${base}/analytics`,       icon: "BarChart3" },
          { id: "reports",     label: "Reports",           href: `${base}/reports`,         icon: "FileBarChart" },
          {
            id: "clery",
            label: "Clery Report",
            href: `${base}/clery`,
            icon: "FileBarChart",
            feature: "campusClery",
          },
        ],
      },
      {
        id: "clery-compliance",
        label: "CLERY COMPLIANCE",
        items: [
          {
            id: "clery-review",
            label: "Review Queue",
            href: `${base}/clery/review`,
            icon: "ClipboardCheck",
            feature: "cleryModule",
          },
          {
            id: "clery-dcl",
            label: "Daily Crime Log",
            href: `${base}/clery/daily-crime-log`,
            icon: "BookOpen",
            feature: "cleryModule",
          },
          {
            id: "clery-asr",
            label: "Annual Security Report",
            href: `${base}/clery/annual-report`,
            icon: "FileText",
            feature: "cleryModule",
          },
          {
            id: "clery-zones",
            label: "Zone Geography",
            href: `${base}/clery/zones`,
            icon: "Map",
            feature: "cleryModule",
          },
          {
            id: "clery-csa",
            label: "CSA Registry",
            href: `${base}/clery/csa`,
            icon: "BadgeCheck",
            feature: "cleryModule",
          },
          {
            id: "clery-compliance",
            label: "Compliance Dashboard",
            href: `${base}/clery/compliance`,
            icon: "ShieldCheck",
            feature: "cleryModule",
          },
        ],
      },
      {
        id: "config",
        label: "CONFIGURATION",
        items: [
          { id: "settings",    label: "Settings",          href: `${base}/settings`,        icon: "Settings" },
          {
            id: "onboarding-packets",
            label: "Onboarding packet",
            href: `${base}/onboarding/packets`,
            icon: "FolderOpen",
            feature: "verticalOnboarding",
          },
          {
            id: "onboarding-intake",
            label: "Onboarding Intake",
            href: `${base}/onboarding/intake`,
            icon: "ClipboardList",
            feature: "verticalOnboarding",
          },
          {
            id: "onboarding-integrations",
            label: "Integration Questionnaire",
            href: `${base}/onboarding/integrations`,
            icon: "Plug",
            feature: "verticalOnboarding",
          },
          {
            id: "onboarding-checklist",
            label: "Onboarding Checklist",
            href: `${base}/onboarding/checklist`,
            icon: "ListChecks",
            feature: "verticalOnboarding",
          },
        ],
      },
    ],
  };
}

export function getCampusSupervisorNav(code: string): RoleNav {
  const base = `/app/campus/${code}`;
  return {
    accent: "slate",
    roleBadge: "CAMPUS SUPERVISOR",
    sections: [
      {
        id: "safety",
        label: "CAMPUS SAFETY",
        items: [
          { id: "dashboard",   label: "Dashboard",         href: base,                      icon: "LayoutDashboard", exact: true },
          { id: "incidents",   label: "Incidents",         href: `${base}/incidents`,       icon: "AlertCircle",
            badge: { type: "count", key: "openIncidents" } },
          {
            id: "escort-iq",
            label: "Escort iQ",
            href: `${base}/escort-iq`,
            icon: "Shield",
            feature: "escortIq",
          },
          {
            id: "campus-alerts",
            label: "Campus Alerts",
            href: `${base}/campus-alerts`,
            icon: "Bell",
            feature: "campusAlerts",
          },
          rcTranslateNavItem(`${base}/translate`, "rcTranslateCampus"),
          {
            id: "alerts",
            label: "Occupant Alerts",
            href: `${base}/alerts`,
            icon: "Megaphone",
            feature: "verticalAlerts",
          },
          {
            id: "ens-tests",
            label: "ENS Test Program",
            href: `${base}/alerts/ens-tests`,
            icon: "CalendarClock",
            feature: "ensTestProgram",
          },
          { id: "cameras",     label: "Cameras",           href: `${base}/cameras`,         icon: "Camera" },
          cameraAiNavItem(`${base}/vision-ai`),
          rcVideoWallNavItem(`${base}/video-wall`),
          { id: "qr",          label: "QR Codes",          href: `${base}/qr-codes`,        icon: "QrCode" },
          { id: "zones",       label: "Zones",             href: `${base}/zones`,           icon: "Map" },
          {
            id: "eap",
            label: "EAP / Checklists",
            href: `${base}/eap`,
            icon: "ClipboardList",
            feature: "campusEap",
          },
          {
            id: "war-rooms",
            label: "War Rooms",
            href: `${base}/war-rooms`,
            icon: "Siren",
            feature: "warRooms",
          },
        ],
      },
      {
        id: "reports",
        label: "REPORTS",
        items: [
          { id: "reports",     label: "Reports",           href: `${base}/reports`,         icon: "FileBarChart" },
          { id: "iq-reporting", label: "iQ Reporting",     href: `${base}/analytics`,       icon: "BarChart3",
            feature: "iqReporting" },
          {
            id: "clery",
            label: "Clery Report",
            href: `${base}/clery`,
            icon: "FileBarChart",
            feature: "campusClery",
            badge: { type: "label", text: "VIEW ONLY", color: "slate" },
          },
          {
            id: "clery-review",
            label: "Review Queue",
            href: `${base}/clery/review`,
            icon: "ClipboardCheck",
            feature: "cleryModule",
          },
          {
            id: "clery-dcl",
            label: "Daily Crime Log",
            href: `${base}/clery/daily-crime-log`,
            icon: "BookOpen",
            feature: "cleryModule",
          },
          {
            id: "clery-asr",
            label: "Annual Security Report",
            href: `${base}/clery/annual-report`,
            icon: "FileText",
            feature: "cleryModule",
          },
          {
            id: "clery-compliance",
            label: "Compliance Dashboard",
            href: `${base}/clery/compliance`,
            icon: "ShieldCheck",
            feature: "cleryModule",
          },
        ],
      },
    ],
  };
}

export function getCampusSecurityNav(code: string): RoleNav {
  const base = `/app/campus/${code}`;
  return {
    accent: "slate",
    roleBadge: "CAMPUS SECURITY",
    sections: [
      {
        id: "safety",
        label: "CAMPUS SAFETY",
        items: [
          { id: "dashboard",   label: "Dashboard",         href: base,                      icon: "LayoutDashboard", exact: true },
          { id: "incidents",   label: "Incidents",         href: `${base}/incidents`,       icon: "AlertCircle" },
          rcTranslateNavItem(`${base}/translate`, "rcTranslateCampus"),
          { id: "cameras",     label: "Cameras",           href: `${base}/cameras`,         icon: "Camera" },
          cameraAiNavItem(`${base}/vision-ai`),
          rcVideoWallNavItem(`${base}/video-wall`),
          { id: "qr",          label: "QR Codes",          href: `${base}/qr-codes`,        icon: "QrCode",
            badge: { type: "label", text: "VIEW ONLY", color: "slate" } },
          { id: "zones",       label: "Zones",             href: `${base}/zones`,           icon: "Map",
            badge: { type: "label", text: "VIEW ONLY", color: "slate" } },
        ],
      },
    ],
  };
}

export function getCampusDispatchNav(code: string): RoleNav {
  const base = `/app/campus/${code}`;
  return {
    accent: "slate",
    roleBadge: "CAMPUS DISPATCH",
    sections: [
      {
        id: "dispatch",
        label: "CAMPUS DISPATCH",
        items: [
          { id: "dashboard",   label: "Dashboard",         href: base,                      icon: "LayoutDashboard", exact: true },
          { id: "incidents",   label: "Incident Queue",    href: `${base}/incidents`,       icon: "ClipboardList",
            badge: { type: "count", key: "openIncidents" } },
          {
            id: "escort-iq",
            label: "Escort iQ",
            href: `${base}/escort-iq`,
            icon: "Shield",
            feature: "escortIq",
          },
          {
            id: "campus-alerts",
            label: "Campus Alerts",
            href: `${base}/campus-alerts`,
            icon: "Bell",
            feature: "campusAlerts",
          },
          rcTranslateNavItem(`${base}/translate`, "rcTranslateCampus"),
          { id: "cameras",     label: "Cameras",           href: `${base}/cameras`,         icon: "Camera" },
          cameraAiNavItem(`${base}/vision-ai`),
          rcVideoWallNavItem(`${base}/video-wall`),
          { id: "zones",       label: "Zones",             href: `${base}/zones`,           icon: "Map" },
        ],
      },
      {
        id: "reports",
        label: "REPORTS",
        items: [
          { id: "reports",     label: "Reports",           href: `${base}/reports`,         icon: "FileBarChart",
            badge: { type: "label", text: "VIEW ONLY", color: "slate" } },
        ],
      },
    ],
  };
}

export function getCampusCounselorNav(code: string): RoleNav {
  const base = `/app/campus/${code}`;
  return {
    accent: "slate",
    roleBadge: "CAMPUS COUNSELOR",
    sections: [
      {
        id: "wellness",
        label: "COUNSELING",
        items: [
          { id: "dashboard", label: "Dashboard", href: base, icon: "LayoutDashboard", exact: true },
          {
            id: "incidents",
            label: "Wellness Queue",
            href: `${base}/incidents`,
            icon: "Heart",
            badge: { type: "count", key: "openIncidents" },
          },
          rcTranslateNavItem(`${base}/translate`, "rcTranslateCampus"),
          { id: "reports", label: "Reports", href: `${base}/reports`, icon: "FileBarChart" },
        ],
      },
    ],
  };
}

export function getCampusFacultyNav(code: string): RoleNav {
  const base = `/app/campus/${code}`;
  return {
    accent: "slate",
    roleBadge: "CAMPUS FACULTY",
    sections: [
      {
        id: "safety",
        label: "CAMPUS SAFETY",
        items: [
          { id: "dashboard", label: "Dashboard", href: base, icon: "LayoutDashboard", exact: true },
          rcTranslateNavItem(`${base}/translate`, "rcTranslateCampus"),
          { id: "reports", label: "Reports", href: `${base}/reports`, icon: "FileBarChart" },
        ],
      },
    ],
  };
}

// ─── HOSPITAL ─────────────────────────────────────────────────────────────────

export const HOSPITAL_ADMIN_NAV: RoleNav = {
  accent: "teal",
  roleBadge: "HOSPITAL ADMIN",
  sections: [
    {
      id: "facility",
      label: "FACILITY",
      items: [
        { id: "dashboard",   label: "Dashboard",         href: "/hospital-admin/dashboard",  icon: "LayoutDashboard", exact: true },
        { id: "capacity",    label: "Capacity",          href: "/hospital-admin/capacity",   icon: "BedDouble" },
        rcTranslateNavItem("/hospital-admin/translate", "rcTranslateHospital"),
        { id: "routing",     label: "Routing Config",    href: "/hospital-admin/routing",    icon: "Route" },
        { id: "regional",    label: "Regional Map",      href: "/hospital-admin/regional-map", icon: "Map" },
      ],
    },
    {
      id: "management",
      label: "MANAGEMENT",
      items: [
        { id: "users",       label: "Users",             href: "/hospital-admin/users",      icon: "Users" },
        { id: "analytics",   label: "Analytics",         href: "/hospital-admin/analytics",  icon: "BarChart3" },
        { id: "reports",     label: "Reports",           href: "/hospital-admin/reports",    icon: "FileBarChart" },
      ],
    },
    {
      id: "config",
      label: "CONFIGURATION",
      items: [
        { id: "settings",    label: "Settings",          href: "/hospital-admin/settings",   icon: "Settings" },
        {
          id: "onboarding-packets",
          label: "Onboarding packet",
          href: "/hospital-admin/onboarding/packets",
          icon: "FolderOpen",
          feature: "verticalOnboarding",
        },
      ],
    },
  ],
};

export const HOSPITAL_COORDINATOR_NAV: RoleNav = {
  accent: "teal",
  roleBadge: "COORDINATOR",
  sections: [
    {
      id: "ops",
      label: "OPERATIONS",
      items: [
        { id: "dashboard",   label: "Dashboard",         href: "/hospital-admin/dashboard",  icon: "LayoutDashboard", exact: true },
        { id: "capacity",    label: "Capacity",          href: "/hospital-admin/capacity",   icon: "BedDouble" },
        rcTranslateNavItem("/hospital-admin/translate", "rcTranslateHospital"),
        { id: "regional",    label: "Regional Map",      href: "/hospital-admin/regional-map", icon: "Map" },
      ],
    },
    {
      id: "reports",
      label: "REPORTS",
      items: [
        { id: "analytics",   label: "Analytics",         href: "/hospital-admin/analytics",  icon: "BarChart3",
          badge: { type: "label", text: "VIEW ONLY", color: "slate" } },
        { id: "routing",     label: "Routing Config",    href: "/hospital-admin/routing",    icon: "Route",
          badge: { type: "label", text: "VIEW ONLY", color: "slate" } },
      ],
    },
  ],
};

export const HOSPITAL_STAFF_NAV: RoleNav = {
  accent: "teal",
  roleBadge: "STAFF",
  sections: [
    {
      id: "capacity",
      label: "CAPACITY",
      items: [
        { id: "update",      label: "Update Capacity",   href: "/hospital-staff/dashboard",  icon: "BedDouble", exact: true },
        rcTranslateNavItem("/hospital-staff/translate", "rcTranslateHospital"),
        { id: "history",     label: "My History",        href: "/hospital-staff/history",    icon: "Clock" },
      ],
    },
  ],
};

// ─── VENUE ────────────────────────────────────────────────────────────────────
// {code} = venue code extracted from agencyId

export function getVenueAdminNav(code: string): RoleNav {
  const base = `/app/venue/${code}`;
  return {
    accent: "orange",
    roleBadge: "VENUE ADMIN",
    sections: [
      {
        id: "ops",
        label: "VENUE OPS",
        items: [
          { id: "dashboard",   label: "Dashboard",         href: base,                       icon: "LayoutDashboard", exact: true },
          { id: "incidents",   label: "Incidents",         href: `${base}/incidents`,        icon: "AlertCircle",
            badge: { type: "count", key: "openIncidents" } },
          rcTranslateNavItem(`${base}/translate`, "rcTranslateVenue"),
          {
            id: "alerts",
            label: "Occupant Alerts",
            href: `${base}/alerts`,
            icon: "Megaphone",
            feature: "verticalAlerts",
          },
          {
            id: "ens-tests",
            label: "ENS Test Program",
            href: `${base}/alerts/ens-tests`,
            icon: "CalendarClock",
            feature: "ensTestProgram",
          },
          { id: "guest",       label: "Guest Reports",     href: `${base}/reports`,          icon: "MessageSquare",
            badge: { type: "count", key: "openGuestReports" } },
          { id: "staff",       label: "Staff",             href: `${base}/staff`,            icon: "Users" },
          { id: "cameras",     label: "Cameras",           href: `${base}/cameras`,          icon: "Camera" },
          cameraAiNavItem(`${base}/vision-ai`),
          rcVideoWallNavItem(`${base}/video-wall`),
        ],
      },
      {
        id: "management",
        label: "VENUE MGMT",
        items: [
          { id: "qr",          label: "QR Codes",          href: `${base}/qr-codes`,         icon: "QrCode" },
          { id: "zones",       label: "Zones",             href: `${base}/zones`,            icon: "Map" },
          { id: "analytics",   label: "Analytics",         href: `${base}/analytics`,        icon: "BarChart3" },
          { id: "reports",     label: "Reports",           href: `${base}/reports`,          icon: "FileBarChart" },
        ],
      },
      {
        id: "config",
        label: "CONFIGURATION",
        items: [
          { id: "settings",    label: "Settings",          href: `${base}/settings`,         icon: "Settings" },
          {
            id: "onboarding-packets",
            label: "Onboarding packet",
            href: "/onboarding/packets",
            icon: "FolderOpen",
            feature: "verticalOnboarding",
          },
          {
            id: "onboarding-intake",
            label: "Onboarding Intake",
            href: `/onboarding/venue/intake?orgCode=${encodeURIComponent(code)}`,
            icon: "ClipboardList",
            feature: "verticalOnboarding",
          },
          {
            id: "onboarding-checklist",
            label: "Onboarding Checklist",
            href: `/onboarding/checklist/venue?orgCode=${encodeURIComponent(code)}`,
            icon: "ListChecks",
            feature: "verticalOnboarding",
          },
        ],
      },
    ],
  };
}

export function getVenueSupervisorNav(code: string): RoleNav {
  const base = `/app/venue/${code}`;
  return {
    accent: "orange",
    roleBadge: "SUPERVISOR",
    sections: [
      {
        id: "ops",
        label: "VENUE OPS",
        items: [
          { id: "dashboard",   label: "Dashboard",         href: base,                       icon: "LayoutDashboard", exact: true },
          { id: "incidents",   label: "Incidents",         href: `${base}/incidents`,        icon: "AlertCircle",
            badge: { type: "count", key: "openIncidents" } },
          rcTranslateNavItem(`${base}/translate`, "rcTranslateVenue"),
          {
            id: "alerts",
            label: "Occupant Alerts",
            href: `${base}/alerts`,
            icon: "Megaphone",
            feature: "verticalAlerts",
          },
          {
            id: "ens-tests",
            label: "ENS Test Program",
            href: `${base}/alerts/ens-tests`,
            icon: "CalendarClock",
            feature: "ensTestProgram",
          },
          { id: "guest",       label: "Guest Reports",     href: `${base}/reports`,          icon: "MessageSquare",
            badge: { type: "count", key: "openGuestReports" } },
          { id: "staff",       label: "Staff",             href: `${base}/staff`,            icon: "Users" },
          { id: "cameras",     label: "Cameras",           href: `${base}/cameras`,          icon: "Camera" },
          cameraAiNavItem(`${base}/vision-ai`),
          rcVideoWallNavItem(`${base}/video-wall`),
        ],
      },
      {
        id: "management",
        label: "VENUE MGMT",
        items: [
          { id: "qr",          label: "QR Codes",          href: `${base}/qr-codes`,         icon: "QrCode" },
          { id: "zones",       label: "Zones",             href: `${base}/zones`,            icon: "Map" },
          { id: "analytics",   label: "Analytics",         href: `${base}/analytics`,        icon: "BarChart3" },
          { id: "reports",     label: "Reports",           href: `${base}/reports`,          icon: "FileBarChart" },
        ],
      },
    ],
  };
}

export function getVenueSecurityNav(code: string): RoleNav {
  const base = `/app/venue/${code}`;
  return {
    accent: "orange",
    roleBadge: "SECURITY",
    sections: [
      {
        id: "ops",
        label: "VENUE OPS",
        items: [
          { id: "dashboard",   label: "Dashboard",         href: base,                       icon: "LayoutDashboard", exact: true },
          { id: "incidents",   label: "Incidents",         href: `${base}/incidents`,        icon: "AlertCircle" },
          rcTranslateNavItem(`${base}/translate`, "rcTranslateVenue"),
          { id: "guest",       label: "Guest Reports",     href: `${base}/reports`,          icon: "MessageSquare" },
          { id: "cameras",     label: "Cameras",           href: `${base}/cameras`,          icon: "Camera" },
          cameraAiNavItem(`${base}/vision-ai`),
          rcVideoWallNavItem(`${base}/video-wall`),
          { id: "zones",       label: "Zones",             href: `${base}/zones`,            icon: "Map" },
        ],
      },
    ],
  };
}

export function getVenueOperatorNav(code: string): RoleNav {
  const base = `/app/venue/${code}`;
  return {
    accent: "orange",
    roleBadge: "OPERATOR",
    sections: [
      {
        id: "ops",
        label: "VENUE OPS",
        items: [
          { id: "dashboard",   label: "Dashboard",         href: base,                       icon: "LayoutDashboard", exact: true },
          { id: "incidents",   label: "Incidents",         href: `${base}/incidents`,        icon: "AlertCircle",
            badge: { type: "label", text: "VIEW ONLY", color: "slate" } },
          rcTranslateNavItem(`${base}/translate`, "rcTranslateVenue"),
          { id: "qr",          label: "QR Codes",          href: `${base}/qr-codes`,         icon: "QrCode" },
          rcVideoWallNavItem(`${base}/video-wall`),
        ],
      },
    ],
  };
}

export function getVenueGuestServicesNav(code: string): RoleNav {
  const base = `/app/venue/${code}`;
  return {
    accent: "orange",
    roleBadge: "GUEST SERVICES",
    sections: [
      {
        id: "guest",
        // No section label — single-section roles get no header
        items: [
          { id: "reports",     label: "Guest Reports",     href: base,                       icon: "MessageSquare", exact: true },
          rcTranslateNavItem(`${base}/translate`, "rcTranslateVenue"),
        ],
      },
    ],
  };
}

export function getTransitAdminNav(code: string): RoleNav {
  const base = `/transit/${code}`;
  return {
    accent: "indigo",
    roleBadge: "TRANSIT ADMIN",
    sections: [
      {
        id: "ops",
        label: "TRANSIT OPS",
        items: [
          { id: "dashboard", label: "Dashboard", href: `${base}`, icon: "LayoutDashboard", exact: true, feature: "verticalTransit" },
          { id: "fleet", label: "Fleet", href: `${base}/fleet`, icon: "Bus", feature: "verticalTransit" },
          { id: "routes", label: "Routes", href: `${base}/routes`, icon: "Map", feature: "verticalTransit" },
          { id: "incidents", label: "Incidents", href: `${base}/incidents`, icon: "AlertTriangle", feature: "verticalTransit" },
          {
            id: "alerts",
            label: "Occupant Alerts",
            href: `${base}/alerts`,
            icon: "Megaphone",
            feature: "verticalAlerts",
          },
          { id: "reports", label: "Reports", href: `${base}/reports`, icon: "FileText", feature: "verticalTransit" },
          { id: "operators", label: "Operators", href: `${base}/operators`, icon: "Users", feature: "verticalTransit" },
          { id: "cameras", label: "Cameras", href: `${base}/cameras`, icon: "Camera", feature: "transitCameras" },
          cameraAiNavItem(`${base}/vision-ai`),
          rcVideoWallNavItem(`${base}/video-wall`),
          { id: "qr", label: "QR Codes", href: `${base}/qr-codes`, icon: "QrCode" },
          rcTranslateNavItem(`${base}/translate`, "rcTranslateVenue"),
        ],
      },
      {
        id: "config",
        label: "CONFIG",
        items: [
          { id: "users", label: "Users", href: `${base}/users`, icon: "Users" },
          { id: "vehicles", label: "Vehicles", href: `${base}/settings/vehicles`, icon: "Wrench", feature: "verticalTransit" },
          { id: "routes", label: "Routes", href: `${base}/settings/routes`, icon: "Map", feature: "verticalTransit" },
          {
            id: "onboarding-packets",
            label: "Onboarding packet",
            href: "/onboarding/packets",
            icon: "FolderOpen",
            feature: "verticalOnboarding",
          },
          {
            id: "onboarding-intake",
            label: "Onboarding Intake",
            href: `/onboarding/transit/intake?orgCode=${encodeURIComponent(code)}`,
            icon: "ClipboardList",
            feature: "verticalOnboarding",
          },
        ],
      },
    ],
  };
}

export function getTransitSupervisorNav(code: string): RoleNav {
  const base = `/transit/${code}`;
  return {
    accent: "indigo",
    roleBadge: "TRANSIT SUPERVISOR",
    sections: [
      {
        id: "ops",
        label: "TRANSIT OPS",
        items: [
          { id: "dashboard", label: "Dashboard", href: `${base}`, icon: "LayoutDashboard", exact: true, feature: "verticalTransit" },
          { id: "fleet", label: "Fleet", href: `${base}/fleet`, icon: "Bus", feature: "verticalTransit" },
          { id: "routes", label: "Routes", href: `${base}/routes`, icon: "Map", feature: "verticalTransit" },
          { id: "incidents", label: "Incidents", href: `${base}/incidents`, icon: "AlertTriangle", feature: "verticalTransit" },
          {
            id: "alerts",
            label: "Occupant Alerts",
            href: `${base}/alerts`,
            icon: "Megaphone",
            feature: "verticalAlerts",
          },
          { id: "reports", label: "Reports", href: `${base}/reports`, icon: "FileText", feature: "verticalTransit" },
          { id: "operators", label: "Operators", href: `${base}/operators`, icon: "Users", feature: "verticalTransit" },
          { id: "cameras", label: "Cameras", href: `${base}/cameras`, icon: "Camera", feature: "transitCameras" },
          cameraAiNavItem(`${base}/vision-ai`),
          rcVideoWallNavItem(`${base}/video-wall`),
          { id: "qr", label: "QR Codes", href: `${base}/qr-codes`, icon: "QrCode" },
          rcTranslateNavItem(`${base}/translate`, "rcTranslateVenue"),
        ],
      },
    ],
  };
}

export function getTransitSecurityNav(code: string): RoleNav {
  const base = `/transit/${code}`;
  return {
    accent: "indigo",
    roleBadge: "TRANSIT SECURITY",
    sections: [
      {
        id: "ops",
        label: "TRANSIT OPS",
        items: [
          { id: "dashboard", label: "Dashboard", href: `/app/transit/security`, icon: "LayoutDashboard", exact: true, feature: "verticalTransit" },
          { id: "fleet", label: "Fleet", href: `${base}/fleet`, icon: "Bus", feature: "verticalTransit" },
          { id: "incidents", label: "Incidents", href: `${base}/incidents`, icon: "AlertTriangle", feature: "verticalTransit" },
          { id: "reports", label: "Reports", href: `${base}/reports`, icon: "FileText", feature: "verticalTransit" },
          { id: "cameras", label: "Cameras", href: `${base}/cameras`, icon: "Camera", feature: "transitCameras" },
          cameraAiNavItem(`/app/transit/security/vision-ai`),
          rcVideoWallNavItem(`${base}/video-wall`),
          rcTranslateNavItem(`${base}/translate`, "rcTranslateVenue"),
        ],
      },
    ],
  };
}

export function getTransitOperatorNav(code: string): RoleNav {
  const base = `/transit/${code}`;
  return {
    accent: "indigo",
    roleBadge: "TRANSIT OPERATOR",
    sections: [
      {
        id: "ops",
        items: [
          { id: "dashboard", label: "My vehicle", href: `/app/transit/operator`, icon: "LayoutDashboard", exact: true, feature: "verticalTransit" },
          { id: "fleet", label: "Fleet", href: `${base}/fleet`, icon: "Bus", feature: "verticalTransit" },
          { id: "incidents", label: "Incidents", href: `${base}/incidents`, icon: "AlertTriangle",
            badge: { type: "label", text: "REPORT", color: "blue" }, feature: "verticalTransit" },
          rcVideoWallNavItem(`${base}/video-wall`),
          rcTranslateNavItem(`${base}/translate`, "rcTranslateVenue"),
        ],
      },
    ],
  };
}

function callAssistLiveItem(home: string): NavItem {
  return { id: "dashboard", label: "Live calls", href: home, icon: "PhoneIncoming", exact: true, feature: "callAssist" };
}

export function getCallAssistOperatorNav(): RoleNav {
  return {
    accent: "teal",
    roleBadge: "NexCort Connect",
    sections: [
      {
        id: "ops",
        label: "NON-EMERGENCY",
        items: [
          callAssistLiveItem("/app/call-assist/operator"),
          rcTranslateNavItem("/app/call-assist/translate", "rcTranslate"),
        ],
      },
    ],
  };
}

export function getCallAssistSupervisorNav(): RoleNav {
  return {
    accent: "teal",
    roleBadge: "NexCort Connect · SUPERVISOR",
    sections: [
      {
        id: "ops",
        label: "NON-EMERGENCY",
        items: [
          callAssistLiveItem("/app/call-assist/supervisor"),
          rcTranslateNavItem("/app/call-assist/translate", "rcTranslate"),
          { id: "qa", label: "QA", href: "/app/call-assist/qa", icon: "ClipboardCheck", feature: "callAssist" },
          { id: "analytics", label: "Analytics", href: "/app/call-assist/analytics", icon: "BarChart3", feature: "callAssist" },
        ],
      },
    ],
  };
}

export function getCallAssistAdminNav(): RoleNav {
  return {
    accent: "teal",
    roleBadge: "NexCort Connect · ADMIN",
    sections: [
      {
        id: "ops",
        label: "NON-EMERGENCY",
        items: [
          { id: "dashboard", label: "Configuration", href: "/app/call-assist/admin", icon: "Settings", exact: true, feature: "callAssist" },
          { id: "live", label: "Live calls", href: "/app/call-assist/live", icon: "PhoneIncoming", feature: "callAssist" },
          rcTranslateNavItem("/app/call-assist/translate", "rcTranslate"),
          { id: "qa", label: "QA", href: "/app/call-assist/qa", icon: "ClipboardCheck", feature: "callAssist" },
          { id: "analytics", label: "Analytics", href: "/app/call-assist/analytics", icon: "BarChart3", feature: "callAssist" },
          { id: "records", label: "Records", href: "/app/call-assist/records", icon: "Scale", feature: "callAssist" },
          { id: "demo", label: "Demo runner", href: "/app/call-assist/demo", icon: "Play", feature: "callAssist" },
          { id: "users", label: "Users", href: "/app/call-assist/users", icon: "Users", feature: "callAssist" },
        ],
      },
    ],
  };
}

// ─── Resolver ─────────────────────────────────────────────────────────────────

function resolveNavRole(raw: string): string {
  const token = raw.trim();
  const upper = token.toUpperCase().replace(/-/g, "_");
  if (upper.startsWith("VENUE_")) return upper;
  // Campus: collapse product suffixes to matrix family for switch cases.
  if (upper.startsWith("CAMPUS_")) {
    const family = campusMatrixRoleFromRole(token);
    if (family) return family;
    return upper.replace(/_HIGHERED$/, "").replace(/_K12$/, "");
  }
  if (upper.startsWith("TRANSIT_")) return upper;
  if (upper.startsWith("CALL_ASSIST_")) return upper;
  if (upper === "HOSPITAL_COORDINATOR" || upper === "HOSPITAL_COORD") return "HOSPITAL_COORDINATOR";
  if (upper === "HOSPITAL_ADMIN") return "HOSPITAL_ADMIN";
  if (upper === "HOSPITAL_STAFF") return "HOSPITAL_STAFF";
  if (upper === "HOSPITAL_SUPERVISOR") return "HOSPITAL_COORDINATOR";

  const migrated = migrateLegacyRapidCortexRoleTokenValue(token) ?? token;
  if (migrated === "venue_guest") return "VENUE_GUEST_SERVICES";
  if (migrated.startsWith("venue_")) return migrated.toUpperCase();
  if (upper === "VENUE_GUEST") return "VENUE_GUEST_SERVICES";
  if (migrated.startsWith("campus_")) {
    return campusMatrixRoleFromRole(migrated) ?? migrated.toUpperCase().replace(/_HIGHERED$/, "").replace(/_K12$/, "");
  }
  if (migrated.startsWith("transit_")) return migrated.toUpperCase();
  if (migrated.startsWith("call_assist_")) return migrated.toUpperCase();
  if (migrated === "hospitaladmin" || migrated === "hospital_admin") return "HOSPITAL_ADMIN";
  if (migrated === "hospitalstaff" || migrated === "hospital_staff") return "HOSPITAL_STAFF";
  if (migrated === "hospital_coord" || migrated === "hospital_supervisor") return "HOSPITAL_COORDINATOR";
  return migrated;
}

/**
 * Campus dashboard product: role suffix wins; agency `campusInstitutionType` is
 * fallback for RC operators previewing a campus without a campus seat role.
 */
function resolveCampusNavProduct(
  role: string,
  ctxInstitutionType: CampusInstitutionType | undefined,
): CampusInstitutionType {
  const fromRole = campusProductFromRole(role);
  if (fromRole) return fromRole;
  return parseCampusInstitutionType(ctxInstitutionType);
}

export type NavContext = {
  jurisdiction?: string;   // PSAP slug
  agencyId?: string;
  venueCode?: string;
  campusCode?: string;
  transitCode?: string;
  /** Campus product split — defaults to higher_ed when omitted. */
  campusInstitutionType?: CampusInstitutionType;
};

/** K-12-only nav item ids — never shown on University / College (Campus) consoles. */
const CAMPUS_K12_ONLY_ITEM_IDS = new Set([
  "visitors",
  "pickup-auth",
  "volunteers",
  "drills",
  "tips",
  "btam",
  "school-safety-report",
  "school-safety",
  "daily-incident-log",
  "incident-log",
]);

/** Higher-ed-only nav item ids — stripped on K-12 consoles. */
const CAMPUS_HIGHER_ED_ONLY_ITEM_IDS = new Set(["escort-iq", "campus-alerts"]);

/**
 * Campus product split (role suffix `*_K12` / `*_HIGHERED`):
 * - Higher-ed: Clery Act compliance; no K-12 SAFETY.
 * - K-12: drops all Clery items, keeps Reports hub, adds Daily Incident
 *   Log + School Safety Report, Visitor / Pickup under K-12 SAFETY, and relabels
 *   primary sections so the left rail is unmistakably a school console.
 */
export function applyCampusInstitutionNav(
  nav: RoleNav,
  campusCode: string,
  institutionType: CampusInstitutionType = "higher_ed",
): RoleNav {
  if (institutionType !== "k12") {
    // University / College — strip any K-12-only rails that may have leaked in.
    return {
      ...nav,
      sections: nav.sections
        .filter((section) => section.id !== "k12-safety")
        .map((section) => ({
          ...section,
          items: section.items.filter((item) => !CAMPUS_K12_ONLY_ITEM_IDS.has(item.id)),
        })),
    };
  }

  const base = `/app/campus/${campusCode}`;
  const sections: NavSection[] = nav.sections
    .filter((section) => section.id !== "clery-compliance")
    .map((section): NavSection => {
      const label: string =
        section.id === "safety"
          ? "SCHOOL SAFETY"
          : section.id === "dispatch"
            ? "SCHOOL DISPATCH"
            : (section.label ?? section.id);

      if (section.id === "management" || section.id === "reports") {
        return {
          ...section,
          label,
          items: [
            ...section.items.filter(
              (item) =>
                item.id !== "clery" &&
                !item.id.startsWith("clery-") &&
                !CAMPUS_HIGHER_ED_ONLY_ITEM_IDS.has(item.id),
            ),
            {
              id: "daily-incident-log",
              label: "Daily Incident Log",
              href: `${base}/reports/incidents`,
              icon: "BookOpen",
            },
            {
              id: "school-safety-report",
              label: "School Safety Report",
              href: `${base}/reports/school-safety`,
              icon: "FileText",
            },
          ],
        };
      }

      return {
        ...section,
        label,
        items: section.items.filter((item) => !CAMPUS_HIGHER_ED_ONLY_ITEM_IDS.has(item.id)),
      };
    });

  const k12Safety: NavSection = {
    id: "k12-safety",
    label: "K-12 SAFETY",
    items: [
      {
        id: "visitors",
        label: "Visitor Verification",
        href: `${base}/visitors`,
        icon: "LogIn",
      },
      {
        id: "pickup-auth",
        label: "Pickup Authorization",
        href: `${base}/pickup-auth`,
        icon: "UserCheck",
      },
      {
        id: "volunteers",
        label: "Volunteers & Contractors",
        href: `${base}/volunteers`,
        icon: "Users",
      },
      {
        id: "drills",
        label: "Safety Drills",
        href: `${base}/drills`,
        icon: "ClipboardList",
      },
      {
        id: "tips",
        label: "Anonymous Tips",
        href: `${base}/tips`,
        icon: "MessageSquare",
      },
      {
        id: "btam",
        label: "Threat Assessment",
        href: `${base}/btam`,
        icon: "ClipboardCheck",
      },
    ],
  };

  const insertAt = Math.max(
    0,
    sections.findIndex((s) => s.id === "management" || s.id === "config" || s.id === "reports"),
  );
  const next = [...sections];
  // Prefer inserting before management/config; for ops-only roles, before reports; else append.
  const preferBefore = sections.findIndex(
    (s) => s.id === "management" || s.id === "config",
  );
  const at =
    preferBefore >= 0 ? preferBefore : insertAt === -1 ? next.length : insertAt;
  next.splice(at, 0, k12Safety);

  const roleBadge = nav.roleBadge.startsWith("K-12")
    ? nav.roleBadge
    : nav.roleBadge.replace(/^CAMPUS\s+/i, "K-12 ");

  return { ...nav, roleBadge, sections: next };
}

const NEXCORT_EMPLOYEE_NAV_ROLES = new Set(["rcsuperadmin", "rcadmin", "rcitadmin", "salescontractor"]);
const NEXCORT_CARD_ADMIN_NAV_ROLES = new Set(["rcsuperadmin", "rcadmin"]);

function decorateBusinessCardNav(role: string, ctx: NavContext, nav: RoleNav): RoleNav {
  const resolved = resolveNavRole(role);
  if (ctx.agencyId !== "__platform__") return nav;
  if (!NEXCORT_EMPLOYEE_NAV_ROLES.has(resolved) || nav.roleBadge === "UNKNOWN") return nav;
  const selfHref = resolved === "salescontractor" ? "/sales/business-card" : "/rc-admin/profile/business-card";
  const items: NavItem[] = [
    {
      id: "bizcard-mine",
      label: "My Contact Card",
      href: selfHref,
      icon: "CreditCard",
    },
  ];
  if (NEXCORT_CARD_ADMIN_NAV_ROLES.has(resolved)) {
    items.push(
      { id: "bizcard-directory", label: "All Employee Cards", href: "/rc-admin/admin/business-cards", icon: "Users" },
      { id: "bizcard-new", label: "Create Business Card", href: "/rc-admin/admin/business-cards/new", icon: "Plus" },
      { id: "bizcard-nfc", label: "NFC Card Management", href: "/rc-admin/admin/nfc-cards", icon: "Radio" },
      { id: "bizcard-analytics", label: "Card Analytics", href: "/rc-admin/admin/analytics/business-cards", icon: "BarChart3" },
      { id: "bizcard-audit", label: "Card Audit", href: "/rc-admin/admin/business-cards/audit", icon: "ScrollText" },
      { id: "bizcard-settings", label: "Card Settings", href: "/rc-admin/admin/business-cards/settings", icon: "Settings" },
    );
  }
  return {
    ...nav,
    sections: [...nav.sections, { id: "nexcort-card", label: "CONTACT CARD", items }],
  };
}

export function getRoleNav(role: string, ctx: NavContext): RoleNav {
  return decorateBusinessCardNav(role, ctx, buildRoleNav(role, ctx));
}

function buildRoleNav(role: string, ctx: NavContext): RoleNav {
  const j = ctx.jurisdiction ?? "jurisdiction";
  const v = ctx.venueCode ?? "venue";
  const c = ctx.campusCode ?? "campus";
  const t = ctx.transitCode ?? "transit";
  const resolved = resolveNavRole(role);
  const campusProduct = resolveCampusNavProduct(role, ctx.campusInstitutionType);

  switch (resolved) {
    // NexCort Internal
    case "rcsuperadmin":        return RC_SUPERADMIN_NAV;
    case "rcadmin":             return RC_ADMIN_NAV;
    case "rcitadmin":           return RC_IT_ADMIN_NAV;
    case "salescontractor":     return SALES_CONTRACTOR_NAV;
    // PSAP
    case "dispatcher":          return getDispatcherNav(j);
    case "supervisor":          return getSupervisorNav(j);
    case "agencyadmin":         return getAgencyAdminNav(j);
    case "agencyit":            return getAgencyItNav(j);
    case "analyst":             return getAnalystNav(j);
    case "auditor":             return getAuditorNav(j);
    // Campus (family from role; product from `*_K12` / `*_HIGHERED` suffix)
    case "CAMPUS_ADMIN":
      return appendStaffGuideNav(
        applyCampusInstitutionNav(getCampusAdminNav(c), c, campusProduct),
        `/app/campus/${c}/staff-guide`,
      );
    case "CAMPUS_SUPERVISOR":
      return appendStaffGuideNav(
        applyCampusInstitutionNav(getCampusSupervisorNav(c), c, campusProduct),
        `/app/campus/${c}/staff-guide`,
      );
    case "CAMPUS_SECURITY":
      return appendStaffGuideNav(
        applyCampusInstitutionNav(getCampusSecurityNav(c), c, campusProduct),
        `/app/campus/${c}/staff-guide`,
      );
    case "CAMPUS_DISPATCH":
      return appendStaffGuideNav(
        applyCampusInstitutionNav(getCampusDispatchNav(c), c, campusProduct),
        `/app/campus/${c}/staff-guide`,
      );
    case "CAMPUS_COUNSELOR": {
      let counselorNav = applyCampusInstitutionNav(getCampusCounselorNav(c), c, campusProduct);
      // Counselor K-12: only Anonymous Tips + Threat Assessment from K-12 Safety (not visitor/volunteer ops).
      if (campusProduct === "k12") {
        counselorNav = {
          ...counselorNav,
          sections: counselorNav.sections.map((section) =>
            section.id === "k12-safety"
              ? { ...section, items: section.items.filter((item) => item.id === "tips" || item.id === "btam") }
              : section,
          ),
        };
      }
      return appendStaffGuideNav(counselorNav, `/app/campus/${c}/staff-guide`);
    }
    case "CAMPUS_FACULTY": {
      let facultyNav = applyCampusInstitutionNav(getCampusFacultyNav(c), c, campusProduct);
      // Faculty K-12: Pickup Authorization only (no Visitor Verification).
      if (campusProduct === "k12") {
        facultyNav = {
          ...facultyNav,
          sections: facultyNav.sections.map((section) =>
            section.id === "k12-safety"
              ? { ...section, items: section.items.filter((item) => item.id === "pickup-auth") }
              : section,
          ),
        };
      }
      return appendStaffGuideNav(facultyNav, `/app/campus/${c}/staff-guide`);
    }
    // Hospital
    case "HOSPITAL_ADMIN":      return HOSPITAL_ADMIN_NAV;
    case "HOSPITAL_COORDINATOR":return HOSPITAL_COORDINATOR_NAV;
    case "HOSPITAL_STAFF":      return HOSPITAL_STAFF_NAV;
    // Venue
    case "VENUE_ADMIN":         return appendStaffGuideNav(getVenueAdminNav(v), `/app/venue/${v}/staff-guide`);
    case "VENUE_SUPERVISOR":    return appendStaffGuideNav(getVenueSupervisorNav(v), `/app/venue/${v}/staff-guide`);
    case "VENUE_SECURITY":      return appendStaffGuideNav(getVenueSecurityNav(v), `/app/venue/${v}/staff-guide`);
    case "VENUE_OPERATOR":      return appendStaffGuideNav(getVenueOperatorNav(v), `/app/venue/${v}/staff-guide`);
    case "VENUE_GUEST_SERVICES":return appendStaffGuideNav(getVenueGuestServicesNav(v), `/app/venue/${v}/staff-guide`);
    case "TRANSIT_ADMIN":       return appendStaffGuideNav(getTransitAdminNav(t), `/transit/${t}/staff-guide`);
    case "TRANSIT_SUPERVISOR":  return appendStaffGuideNav(getTransitSupervisorNav(t), `/transit/${t}/staff-guide`);
    case "TRANSIT_SECURITY":    return appendStaffGuideNav(getTransitSecurityNav(t), `/transit/${t}/staff-guide`);
    case "TRANSIT_OPERATOR":    return appendStaffGuideNav(getTransitOperatorNav(t), `/transit/${t}/staff-guide`);
    case "CALL_ASSIST_ADMIN":   return getCallAssistAdminNav();
    case "CALL_ASSIST_SUPERVISOR": return getCallAssistSupervisorNav();
    case "CALL_ASSIST_OPERATOR": return getCallAssistOperatorNav();

    default:
      // Unknown role — return a minimal safe nav that redirects to sign-out
      return {
        accent: "slate",
        roleBadge: "UNKNOWN",
        sections: [{ id: "fallback", items: [
          { id: "signout", label: "Sign Out", href: "/auth/signout", icon: "LogOut" },
        ]}],
      };
  }
}
