/**
 * Tesla network destination policy. Every outbound URL (token endpoint, Fleet API) is pinned to a fixed,
 * approved manufacturer host. Nothing user-controlled can reach a URL. Redirects are never followed
 * (callers must pass `redirect: "error"`), and timeouts / response-size limits are fixed here.
 *
 * Hosts come from Tesla's published Fleet API documentation:
 *   authorize (browser):  auth.tesla.com
 *   token (server):       fleet-auth.prd.vn.cloud.tesla.com
 *   Fleet API (NA):       fleet-api.prd.na.vn.cloud.tesla.com
 * Additional regions (EU, CN) are intentionally NOT allowed until separately approved.
 */

export type TeslaEndpointKind = "authorize" | "token" | "fleet_api" | "partner_token" | "partner_register" | "public_key";

const HOSTS: Readonly<Record<TeslaEndpointKind, readonly string[]>> = {
  authorize: ["auth.tesla.com"],
  token: ["fleet-auth.prd.vn.cloud.tesla.com"],
  partner_token: ["fleet-auth.prd.vn.cloud.tesla.com"],
  fleet_api: ["fleet-api.prd.na.vn.cloud.tesla.com"],
  partner_register: ["fleet-api.prd.na.vn.cloud.tesla.com"],
  /** The one registered partner domain that hosts our public key (Tesla allows exactly one per application). */
  public_key: ["connect.nexcortiq.us"],
};

const EXACT_PATHS: Partial<Record<TeslaEndpointKind, string>> = {
  authorize: "/oauth2/v3/authorize",
  token: "/oauth2/v3/token",
  partner_token: "/oauth2/v3/token",
  partner_register: "/api/1/partner_accounts",
  public_key: "/.well-known/appspecific/com.tesla.3p.public-key.pem",
};

export class TeslaNetworkPolicyError extends Error {
  constructor(readonly reason: string) {
    super(`Tesla destination rejected: ${reason}`);
    this.name = "TeslaNetworkPolicyError";
  }
}

/** Fixed request limits for every Tesla HTTP call. */
export const TESLA_HTTP_LIMITS = Object.freeze({
  /** Hard wall-clock timeout per request. */
  timeoutMs: 8_000,
  /** Responses larger than this are rejected without parsing. */
  maxResponseBytes: 512 * 1024,
});

/**
 * Validates and returns the parsed URL, or throws `TeslaNetworkPolicyError`. Checks: https only, exact
 * host for the endpoint kind, no credentials, no explicit port, no fragment, exact path for token
 * endpoints, and no traversal / encoded-separator tricks in Fleet API paths.
 */
export function assertAllowedTeslaUrl(raw: string, kind: TeslaEndpointKind): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new TeslaNetworkPolicyError("unparseable URL");
  }
  if (url.protocol !== "https:") throw new TeslaNetworkPolicyError("scheme must be https");
  if (url.username || url.password) throw new TeslaNetworkPolicyError("credentials in URL");
  if (url.port) throw new TeslaNetworkPolicyError("explicit port");
  if (url.hash) throw new TeslaNetworkPolicyError("fragment");
  if (!HOSTS[kind].includes(url.hostname.toLowerCase())) throw new TeslaNetworkPolicyError("host not on allowlist");

  const exact = EXACT_PATHS[kind];
  if (exact !== undefined) {
    if (url.pathname !== exact) throw new TeslaNetworkPolicyError("path not allowed");
    return url;
  }

  // fleet_api: must live under /api/1/, no traversal, no encoded separators, no double slashes.
  const path = url.pathname;
  if (!path.startsWith("/api/1/")) throw new TeslaNetworkPolicyError("path outside /api/1/");
  if (/%2e|%2f|%5c|\\|\/\/|\/\.\.?(\/|$)/i.test(path)) throw new TeslaNetworkPolicyError("path traversal or encoded separator");
  // `new URL` silently normalizes `..` / `%2e%2e`; inspect the RAW path too so such input is refused, not rewritten.
  const rawPath = raw.slice(raw.indexOf("//") + 2).split(/[?#]/)[0] ?? "";
  if (/%2e|%2f|%5c|\\|\/\.\.?(\/|$)/i.test(rawPath.slice(rawPath.indexOf("/")))) {
    throw new TeslaNetworkPolicyError("path traversal or encoded separator");
  }
  return url;
}

/** True when `raw` is an allowed destination for `kind` (never throws). */
export function isAllowedTeslaUrl(raw: string, kind: TeslaEndpointKind): boolean {
  try {
    assertAllowedTeslaUrl(raw, kind);
    return true;
  } catch {
    return false;
  }
}
