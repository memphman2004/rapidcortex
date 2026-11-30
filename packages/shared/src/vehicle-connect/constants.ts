/**
 * Canonical constants for NexCort iQ Vehicle Connect & Tesla Fleet API integration.
 *
 * Aligns with:
 *   - ADR-VC-001 (Dedicated Participant User Pool; Tesla OAuth is account-linking only, never login)
 *   - ADR-VC-002 (Standalone portal on https://connect.nexcortiq.us)
 *   - ADR-VC-003 (Platform-scoped participant connection records; no agency PII exposure)
 *   - ADR-VC-004 (All flags default OFF; emergency operations require dual-control approval record)
 */

/** Production Allowed Origin registered in the Tesla Developer Portal (scheme + host, no trailing slash). */
export const TESLA_ALLOWED_ORIGIN = "https://connect.nexcortiq.us" as const;

/** Non-production staging Allowed Origin (per ADR-VC-007 C1: stage `staging`, never `dev` which is live prod). */
export const TESLA_STAGING_ALLOWED_ORIGIN = "https://connect-staging.nexcortiq.us" as const;

/** Partner domain registered via `POST /api/1/partner_accounts` (must match the `.well-known` host). */
export const TESLA_PARTNER_DOMAIN = "connect.nexcortiq.us" as const;

/** OAuth 2.0 Authorization Code callback path served by the `apps/vehicle-connect` BFF. */
export const TESLA_OAUTH_CALLBACK_PATH = "/api/auth/tesla/callback" as const;

/** OAuth 2.0 start path served by the `apps/vehicle-connect` BFF (authenticated participant + step-up). */
export const TESLA_OAUTH_START_PATH = "/api/auth/tesla/start" as const;

/** Full production OAuth Redirect URI registered in the Tesla Developer Portal. */
export const TESLA_OAUTH_REDIRECT_URI =
  `${TESLA_ALLOWED_ORIGIN}${TESLA_OAUTH_CALLBACK_PATH}` as const;

/** Required path where Tesla verifies the third-party EC secp256r1 (prime256v1) public key. */
export const TESLA_PUBLIC_KEY_WELL_KNOWN_PATH =
  "/.well-known/appspecific/com.tesla.3p.public-key.pem" as const;

/** Full production URL for Tesla's public-key verification fetch. */
export const TESLA_PUBLIC_KEY_URL =
  `${TESLA_ALLOWED_ORIGIN}${TESLA_PUBLIC_KEY_WELL_KNOWN_PATH}` as const;

/** Tesla Fleet API regional audience / base URL for North America. */
export const TESLA_FLEET_API_NA_BASE_URL =
  "https://fleet-api.prd.na.vn.cloud.tesla.com" as const;

/** Tesla OAuth 2.0 user authorization endpoint (browser redirect). */
export const TESLA_OAUTH_AUTHORIZE_URL =
  "https://auth.tesla.com/oauth2/v3/authorize" as const;

/**
 * Tesla Fleet API OAuth 2.0 token endpoint (server-to-server `authorization_code`,
 * `refresh_token`, and partner `client_credentials` exchanges).
 */
export const TESLA_OAUTH_TOKEN_URL =
  "https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token" as const;

/** Base URL for Tesla Virtual Key pairing deep links (`https://tesla.com/_ak/<domain>`). */
export const TESLA_VIRTUAL_KEY_PAIRING_BASE_URL = "https://tesla.com/_ak" as const;

/**
 * Minimum-privilege OAuth scopes requested for participant vehicle enrollment.
 * - `openid`: OIDC subject binding
 * - `offline_access`: required for Tesla to issue rotating refresh tokens
 * - `vehicle_device_data`: vehicle discovery & status metadata
 * - `vehicle_location`: explicit vehicle location capability (only exercised when consented + approved)
 *
 * Interior microphones and unrelated vehicle commands (`vehicle_cmds`, `vehicle_charging_cmds`)
 * are intentionally omitted from participant OAuth scopes.
 */
export const TESLA_DEFAULT_PARTICIPANT_SCOPES = [
  "openid",
  "offline_access",
  "vehicle_device_data",
  "vehicle_location",
] as const;

/** Scopes requested only during server-to-server `client_credentials` partner registration. */
export const TESLA_PARTNER_CLIENT_CREDENTIALS_SCOPES = [
  "openid",
  "vehicle_device_data",
] as const;

/** Host-only participant session cookie (`HttpOnly; Secure; SameSite=Strict; Path=/`). */
export const VC_SESSION_COOKIE = "__Host-vc_session" as const;

/**
 * Short-lived browser-binding cookie for the Tesla OAuth round-trip (`HttpOnly; Secure; SameSite=Lax; Path=/`).
 *
 * Why separate from `__Host-vc_session` (`SameSite=Strict`):
 * Browsers withhold `SameSite=Strict` cookies on cross-site top-level `GET` redirects returning
 * from `https://auth.tesla.com` to `/api/auth/tesla/callback`. Using a single-use `SameSite=Lax`
 * binding cookie whose SHA-256 digest is matched against the server-side OAuth state record
 * preserves strict CSRF / code-injection protection on the callback without weakening
 * `__Host-vc_session` from `SameSite=Strict`.
 */
export const VC_TESLA_OAUTH_BINDING_COOKIE = "__Host-vc_tesla_state" as const;

/** Maximum lifetime of a pending OAuth authorization state record (10 minutes). */
export const TESLA_OAUTH_STATE_TTL_SECONDS = 600;

/** Maximum age of `auth_time` allowed for sensitive step-up actions (10 minutes, ADR-VC-001). */
export const VC_STEP_UP_MAX_AGE_SECONDS = 600;

/** Secrets Manager naming convention (ADR-VC-003 / Phase 0 §4). */
export const TESLA_OAUTH_SECRET_PREFIX = "rapid-cortex/vehicle-connect/tesla-oauth" as const;
export const TESLA_EC_KEYPAIR_SECRET_PREFIX = "rapid-cortex/vehicle-connect/tesla-ec-keypair" as const;

/** Builds the official Tesla Virtual Key pairing URL (`https://tesla.com/_ak/<domain>`). */
export function buildTeslaVirtualKeyPairingUrl(
  partnerDomain: string = TESLA_PARTNER_DOMAIN,
): string {
  const cleaned = partnerDomain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!cleaned || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(cleaned)) {
    throw new Error(`Invalid Tesla partner domain: ${partnerDomain}`);
  }
  return `${TESLA_VIRTUAL_KEY_PAIRING_BASE_URL}/${cleaned}`;
}
