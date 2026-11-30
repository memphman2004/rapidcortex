/**
 * Server-only BFF utilities for `apps/vehicle-connect` (`connect.nexcortiq.us`).
 *
 * Security invariants:
 *   - ADR-VC-001: Verifies participant session tokens issued exclusively for
 *     `VehicleConnectParticipantUserPool` (rejects PSAP Cognito pool `us-east-1_0z6tA6WBs`).
 *   - ADR-VC-002: Host-only `__Host-vc_session` (`SameSite=Strict`) for authenticated mutations +
 *     short-lived single-use `__Host-vc_tesla_state` (`SameSite=Lax`) for cross-site OAuth return.
 *   - ADR-VC-004: All flags default strictly `false`.
 */

import { createHmac, createVerify, timingSafeEqual } from "node:crypto";
import {
  TESLA_ALLOWED_ORIGIN,
  readVehicleConnectEnvFlags,
  type VehicleConnectGateContext,
} from "rapid-cortex-shared/vehicle-connect";

/** PSAP/agency Cognito pool (`nexcortiq-project-boundary.mdc`) — MUST NEVER be accepted here. */
const FORBIDDEN_PSAP_USER_POOL_ID = "us-east-1_0z6tA6WBs";

export interface VerifiedVcParticipantSession {
  participantId: string;
  authTimeEpochSeconds: number;
  mfaEnrolled: boolean;
  mfaVerifiedInSession: boolean;
}

export function getPortalOrigin(env: Record<string, string | undefined> = process.env): string {
  const raw = env.VC_PORTAL_ORIGIN?.trim() || TESLA_ALLOWED_ORIGIN;
  const parsed = new URL(raw);
  return parsed.origin;
}

export function getVehicleConnectGateContextFromEnv(
  env: Record<string, string | undefined> = process.env,
): VehicleConnectGateContext {
  return {
    deploymentStage: env.DEPLOYMENT_STAGE ?? env.STAGE ?? "dev",
    envFlags: readVehicleConnectEnvFlags(env),
    manufacturer: "tesla",
  };
}

export function isSamePortalOrigin(
  originHeader: string | null,
  expectedOrigin: string,
): boolean {
  if (!originHeader) return false;
  try {
    return new URL(originHeader).origin === new URL(expectedOrigin).origin;
  } catch {
    return false;
  }
}

/**
 * Verifies the BFF-minted `__Host-vc_session` HMAC/ES256 envelope produced after authenticating
 * against `VehicleConnectParticipantUserPool` (never raw Cognito agency JWTs).
 */
export function verifyVcParticipantSessionCookie(
  cookieValue: string | undefined,
  env: Record<string, string | undefined> = process.env,
): VerifiedVcParticipantSession | null {
  if (!cookieValue) return null;
  const sessionSecret = env.VC_SESSION_SIGNING_SECRET?.trim();
  const expectedPoolId = env.VC_PARTICIPANT_USER_POOL_ID?.trim();
  if (!sessionSecret || !expectedPoolId) return null;
  if (expectedPoolId.includes(FORBIDDEN_PSAP_USER_POOL_ID)) {
    return null;
  }

  const parts = cookieValue.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigHex] = parts;
  if (!payloadB64 || !sigHex) return null;

  const expectedSigHex = createHmac("sha256", sessionSecret)
    .update(payloadB64, "utf8")
    .digest("hex");
  const expectedBuf = Buffer.from(expectedSigHex, "utf8");
  const actualBuf = Buffer.from(sigHex.toLowerCase(), "utf8");
  if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
    return null;
  }

  try {
    const rawJson = Buffer.from(payloadB64, "base64url").toString("utf8");
    const claims = JSON.parse(rawJson) as Record<string, unknown>;

    // Explicit tenant-pool fence: reject any token referencing PSAP/agency Cognito pool or custom:agencyId.
    const iss = typeof claims.iss === "string" ? claims.iss : "";
    if (
      iss.includes(FORBIDDEN_PSAP_USER_POOL_ID) ||
      !iss.endsWith(`/${expectedPoolId}`) ||
      "custom:agencyId" in claims ||
      "custom:role" in claims
    ) {
      return null;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const exp = typeof claims.exp === "number" ? claims.exp : 0;
    const sub = typeof claims.sub === "string" ? claims.sub : "";
    const authTime = typeof claims.auth_time === "number" ? claims.auth_time : 0;
    if (!sub || exp <= nowSec || authTime <= 0) {
      return null;
    }

    return {
      participantId: sub,
      authTimeEpochSeconds: authTime,
      mfaEnrolled: Boolean(claims.mfa_enrolled),
      mfaVerifiedInSession: Boolean(claims.mfa_verified),
    };
  } catch {
    return null;
  }
}

export interface InternalApiCallOptions {
  method: "GET" | "POST";
  path: string;
  body?: Record<string, unknown>;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

export async function callVehicleConnectInternalApi(
  opts: InternalApiCallOptions,
): Promise<Response> {
  const env = opts.env ?? process.env;
  const upstreamBase = env.VC_INTERNAL_API_BASE_URL?.trim()?.replace(/\/+$/, "");
  const hmacSecret = env.VC_BFF_HMAC_SECRET?.trim();
  if (!upstreamBase || !hmacSecret) {
    throw new Error("Vehicle Connect internal BFF upstream is not configured");
  }

  const rawBody = opts.body ? JSON.stringify(opts.body) : "";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const canonical = `${timestamp}.${opts.method}.${opts.path}.${rawBody}`;
  const signature = createHmac("sha256", hmacSecret).update(canonical, "utf8").digest("hex");

  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  return fetchFn(`${upstreamBase}${opts.path}`, {
    method: opts.method,
    headers: {
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      "x-vc-bff-timestamp": timestamp,
      "x-vc-bff-signature": signature,
    },
    body: opts.method === "POST" ? rawBody : undefined,
    cache: "no-store",
  });
}

// Keep unused-export lint quiet while preserving crypto verify availability if future asymmetric session keys are enabled.
void createVerify;
