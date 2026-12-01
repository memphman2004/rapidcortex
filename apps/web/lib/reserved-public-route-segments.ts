/**
 * First URL segment for marketing/auth/static paths that must not be interpreted as a
 * workspace jurisdiction slug (`/{jurisdiction}/…`) in middleware.
 *
 * Never include role dashboard prefixes (`dispatcher`, `rc-admin`, …) — those are
 * handled separately by `dashboardPrefixFromPathname`.
 */
export const RESERVED_PUBLIC_ROUTE_FIRST_SEGMENTS: readonly string[] = [
  /** Desktop splash — marketing host only; not a jurisdiction slug. */
  "enter",
  "downloads",
  "rc-lite",
  "about",
  "contact",
  "pricing",
  "grants",
  "security",
  "solutions",
  "integrations",
  "cad",
  "cad-integration",
  "privacy",
  "terms",
  "careers",
  "support",
  "training",
  /** Authenticated campus/venue/transit knowledge base (not 911 Help). */
  "staff-guide",
  "signup",
  "logout",
  "desktop",
  "trust",
  "acceptable-use",
  "cookies",
  "contact-sales",
  "unsubscribe",
  /** Public SMS consent (toll-free / carrier verification). */
  "sms-consent",
  /** Root checkout/billing UX (marketing), not `{jurisdiction}/billing`. */
  "billing",
  /** Public tooling root (`/status`, etc.). */
  "status",
  /** Vertical onboarding wizards (`/onboarding/campus/intake`) — not a jurisdiction slug. */
  "onboarding",
  /** Public Clery Act Daily Crime Log (`/crime-log/{agencySlug}`) — no auth. */
  "crime-log",
  /** CDN-backed public media entrypoints at site root (not `{jurisdiction}/media`). */
  "media",
  /** Public digital business card (`/card/{slug}`) and NFC tag (`/c/{cardId}`). */
  "card",
  "c",
  /** Public QR/NFC citizen intake — no auth (`/report/{qrId}`). */
  "report",
  /** Public NexCort Connect SMS self-service (`/call-assist/report/{token}`). Not a jurisdiction slug. */
  "call-assist",
  /** QR/NFC Guest Assist (`/rc-guest-assist.html`) — not a jurisdiction slug. */
  "rc-guest-assist.html",
  /** Public SMS GPS location share — no auth (`/locate/{token}`). */
  "locate",
  /** Public non-emergency diversion IVR/web flow (`/diversion/{agencyId}`). */
  "diversion",
  /** Detachable incident map window (pop-out to second monitor). */
  "map-preview",
  /** Sales contractor portal + public ROI / free registration. */
  "sales",
  "roi",
  "register",
  /** Legacy RCLI intake (`/r/{rcli}`). */
  "r",
  /** Pre-Arrival iQ caller session (`/pa/{token}` and `/pre-arrival/{token}`). */
  "pa",
  "pre-arrival",
  /** Public escalation viewer (`/e/{token}`). */
  "e",
  /** Fictional sales demo (`/demo-link` and signed `/demo-link/s/{token}`). Not a jurisdiction. */
  "demo-link",
  /** Translate officer SMS deep link (`/translate/{sessionId}`) — not a jurisdiction slug. */
  "translate",
  /** Public limited-scope ASL caller portal (`/asl/caller/{token}`) — not a jurisdiction slug. */
  "asl",
];

export function isReservedPublicJurisdictionSlug(slug: string): boolean {
  return RESERVED_PUBLIC_ROUTE_FIRST_SEGMENTS.some(
    (s) => s.toLowerCase() === slug.toLowerCase(),
  );
}
