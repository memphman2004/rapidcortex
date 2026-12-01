/**
 * Routes served by optional secondary/tertiary SAM stacks.
 * When upstream env vars are unset, traffic falls back to stack 1 only.
 */

import { normalizeUpstreamApiBase } from "./upstream-url";

const STACK2_PATH_TESTS: RegExp[] = [
  /^\/api\/v1(\/|$)/,
  /^\/api\/wellness\//,
  /^\/api\/supervisor\//,
  /^\/api\/dispatcher\//,
  /^\/api\/admin\/analytics/,
  /** iQ daily reporting (AppSamAnalyticsStack on AppSam2 HttpApi). */
  /^\/api\/analytics\/reporting(\/|$)/,
  /^\/api\/admin\/notices(\/|$)/,
  /^\/api\/notices(\/|$)/,
  /^\/api\/audit\/events(\/|$)/,
  /^\/api\/demo\//,
  /^\/api\/call-intelligence\//,
  /^\/api\/war-rooms(\/|$)/,
  /^\/api\/hospital-portal\//,
  /^\/api\/hospitals\//,
  /^\/api\/transit\//,
  /^\/api\/admin\/cad-writeback-approvals/,
  /^\/api\/cad\/writeback\//,
  /^\/api\/incidents\/[^/]+\/language-session/,
  /^\/api\/incidents\/[^/]+\/voice-bridge/,
  /^\/api\/incidents\/[^/]+\/caller-card/,
  /^\/api\/incidents\/[^/]+\/premise-notes/,
  /^\/api\/incidents\/[^/]+\/pinpoint\//,
  /^\/api\/incidents\/[^/]+\/surge\//,
  /^\/api\/rc-admin\/usage(\/|$)/,
  /^\/api\/reports(\/|$)/,
  /^\/api\/sla\//,
  /^\/api\/qa\/trends(\/|$)/,
  /^\/api\/qa\/scorecards(\/|$)/,
  /^\/api\/qa\/coaching-notes(\/|$)/,
  /^\/api\/rcs\//,
  /^\/api\/psap\/continuity(\/|$)/,
  /^\/api\/cad-connector\//,
  /^\/api\/ng911\//,
  /^\/api\/call-assist\//,
  /^\/api\/sop-intelligence\//,
  /^\/api\/translate\//,
  /^\/api\/asl\//,
  /^\/api\/v1\/asl\//,
  /^\/api\/public\/asl\//,
  /^\/api\/vision\//,
  /^\/api\/public\/vision\//,
  /^\/api\/incidents\/[^/]+\/vision/,
  /^\/api\/cad-bridge\//,
  /^\/api\/agencies\/[^/]+\/network(\/|$)/,
  /^\/api\/public\/cad-bridge\//,
  /^\/api\/c2c\//,
  /^\/api\/public\/c2c\//,
  /^\/api\/location\//,
  /^\/api\/geocode(\/|$)/,
  /^\/api\/map\/hospitals$/,
  /^\/api\/map\/education$/,
  /^\/api\/alerts\//,
  /^\/api\/public\/call-assist\//,
  /^\/api\/public\/diversion\//,
  /^\/api\/incidents\/[^/]+\/eido$/,
  /^\/api\/incidents\/[^/]+\/additional-data/,
  /** 13-feature suite (AppSamFeaturesStack on AppSam2 HttpApi). Not the local Next entitlements GET /api/features. */
  /^\/api\/features\//,
  /^\/api\/agency\/[^/]+\/config\/ai-mode/,
  /** Communications Intelligence (AppSamCommsIntelStack on AppSam2 HttpApi). */
  /^\/api\/comms-intel\//,
  /^\/api\/context-cards\//,
  /^\/api\/command\//,
  /^\/api\/vault\//,
  /^\/api\/incidents\/[^/]+\/context-card$/,
];

/** Billing, payments, network policy — stack-app-sam-4 (AppSam4Stack). */
const STACK4_PATH_TESTS: RegExp[] = [
  /^\/api\/billing\//,
  /^\/api\/agencies\/[^/]+\/billing/,
  /^\/api\/rc-admin\/invoices\/bulk-draft$/,
  /^\/api\/cameras\/providers/,
  /^\/api\/admin\/invoices/,
  /^\/api\/admin\/pricing/,
  /^\/api\/agency\/entitlements/,
  /^\/api\/agency\/cad-module$/,
  /^\/api\/admin\/tenants\/[^/]+\/cad-module/,
  /^\/api\/agency\/network-policy/,
  /^\/api\/agency\/emergency-override/,
  /^\/api\/admin\/tenants\/[^/]+\/entitlements/,
  /^\/api\/admin\/tenants\/[^/]+\/invoice/,
  /^\/api\/admin\/agencies\/[^/]+\/network-policy/,
];

/** Campus, venue, media, stream, live video — stack-app-sam-5 (AppSam5Stack). */
const STACK5_PATH_TESTS: RegExp[] = [
  /^\/api\/campus\//,
  /^\/api\/venue\/(?!push-subscription(\/|$))/,
  /^\/api\/incidents\/[^/]+\/media/,
  /^\/api\/incidents\/[^/]+\/live-video/,
  /^\/api\/incidents\/[^/]+\/silent-text/,
  /^\/api\/incidents\/[^/]+\/pre-arrival/,
  /^\/api\/incidents\/[^/]+\/pinpoint\//,
  /^\/api\/incidents\/[^/]+\/venue-intelligence/,
  /^\/api\/incidents\/[^/]+\/updates$/,
  /^\/api\/incidents\/[^/]+\/status$/,
  /^\/api\/media\//,
  /^\/api\/silent-text\//,
  /^\/api\/public\/pre-arrival\//,
  /^\/api\/pinpoint\//,
  /^\/api\/stream\//,
  /^\/api\/public\/incident-media\//,
  /^\/api\/public\/campus\//,
  /^\/api\/public\/crime-log\//,
  /^\/api\/physical-security\//,
  /^\/api\/milestone(\/|$)/,
  /^\/api\/public\/locate\//,
  /^\/api\/sms-routing/,
  /^\/api\/video\//,
  /^\/api\/support\/tickets/,
  /^\/api\/rc-internal\/support-tickets/,
];

/** Media, agency-admin, RC-admin, platform — stack-app-sam-3 (AppSam3Stack). */
const STACK3_PATH_TESTS: RegExp[] = [
  /^\/api\/contact-sales(\/|$)/,
  /^\/api\/sales\/analyze-transcript(\/|$)/,
  /^\/api\/sales\/polish-email(\/|$)/,
  /^\/api\/sales\/outlook(\/|$)/,
  /^\/api\/sales\/send-email(\/|$)/,
  /^\/api\/marketing\/lead(\/|$)/,
  /^\/api\/marketing\/unsubscribe(\/|$)/,
  /^\/api\/agency-admin\//,
  /^\/api\/rc-admin\/api-clients(\/|$)/,
  /^\/api\/rc-admin\/agreements(\/|$)/,
  /^\/api\/rc-admin\/leads(\/|$)/,
  /^\/api\/rc-admin\/signal-feed(\/|$)/,
  /^\/api\/rc-admin\/psap-prospects(\/|$)/,
  /^\/api\/psap-prospects(\/|$)/,
  /^\/api\/map\/psaps$/,
  /^\/api\/contacts(\/|$)/,
  /^\/api\/rapid-iq(\/|$)/,
  /^\/api\/signals(\/|$)/,
  /^\/api\/watch(\/|$)/,
  /^\/api\/rc-admin\/rapid-iq(\/|$)/,
  /^\/api\/rc-admin\/nexiq\/intel(\/|$)/,
  /^\/api\/rc-admin\/conferences(\/|$)/,
  /^\/api\/venue\/push-subscription(\/|$)/,
  /^\/api\/escalations(\/|$)/,
  /^\/api\/rms(\/|$)/,
  /^\/api\/rc-admin\/agencies\/[^/]+\/escalation-relationship/,
  /^\/api\/rc-admin\/grant-writer(\/|$)/,
  /^\/api\/rc-admin\/job-postings(\/|$)/,
  /^\/api\/rc-admin\/applications(\/|$)/,
  /^\/api\/rc-admin\/settings\/hiring-bookings(\/|$)/,
  /^\/api\/careers(\/|$)/,
  /^\/api\/rc-admin\/pricing\//,
  /^\/api\/superadmin\/api-clients(\/|$)/,
  /^\/api\/admin\/desktop-releases/,
  /^\/api\/admin\/onboarding-packets/,
  /^\/api\/platform\//,
  /^\/api\/video-assist\//,
  /^\/api\/incidents\/[^/]+\/video-assist/,
  /^\/api\/agencies\/[^/]+\/share-partners/,
  /^\/api\/loadout\//,
];

export function isSam4ApiPath(path: string): boolean {
  const p = path.startsWith("/") ? path : `/${path}`;
  return STACK4_PATH_TESTS.some((re) => re.test(p));
}

export function isSam5ApiPath(path: string): boolean {
  const p = path.startsWith("/") ? path : `/${path}`;
  return STACK5_PATH_TESTS.some((re) => re.test(p));
}

export function isSam3ApiPath(path: string): boolean {
  const p = path.startsWith("/") ? path : `/${path}`;
  return STACK3_PATH_TESTS.some((re) => re.test(p));
}

export function isStack2ApiPath(path: string): boolean {
  const p = path.startsWith("/") ? path : `/${path}`;
  // Card analytics is on AppSamBusinessCards (primary HttpApi), not AppSam2 analytics.
  if (/^\/api\/admin\/analytics\/business-cards(\/|$)/.test(p)) return false;
  return STACK2_PATH_TESTS.some((re) => re.test(p));
}

/** True when the path is not served by the primary SAM stack (stack 1). */
export function isCommsPlatformApiPath(path: string): boolean {
  return isSam4ApiPath(path) || isSam5ApiPath(path) || isSam3ApiPath(path) || isStack2ApiPath(path);
}

/** Server-side BFF / Route Handlers: pick the correct upstream base (never includes a trailing `/api`). */
export function resolveUpstreamApiBase(path: string): string {
  const b1 = normalizeUpstreamApiBase(process.env.API_UPSTREAM_BASE ?? "");
  const b2 = normalizeUpstreamApiBase(process.env.API_UPSTREAM_BASE_2 ?? "");
  const b3 = normalizeUpstreamApiBase(process.env.API_UPSTREAM_BASE_3 ?? "");
  const b4 = normalizeUpstreamApiBase(process.env.API_UPSTREAM_BASE_4 ?? "");
  const b5 = normalizeUpstreamApiBase(process.env.API_UPSTREAM_BASE_5 ?? "");
  if (isSam4ApiPath(path)) {
    return b4;
  }
  if (isSam5ApiPath(path)) {
    return b5;
  }
  if (isSam3ApiPath(path)) {
    return b3;
  }
  if (isStack2ApiPath(path)) {
    return b2;
  }
  return b1;
}
