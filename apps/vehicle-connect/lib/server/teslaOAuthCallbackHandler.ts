/**
 * Proposed Tesla Fleet API OAuth Redirect URI Handler:
 *   `GET https://connect.nexcortiq.us/api/auth/tesla/callback`
 *
 * Security & Architecture Alignment:
 *   - `ADR-VC-001`: Completes manufacturer account linking for the participant stored in the
 *     single-use server-side state record — NEVER creates a user account or logs anyone in.
 *   - `ADR-VC-002`: Validates `__Host-vc_tesla_state` (`SameSite=Lax` single-use browser-binding
 *     cookie) alongside the URL `state` parameter, immediately expires `__Host-vc_tesla_state`,
 *     exchanges `code` + PKCE `code_verifier` strictly server-side, sets `Cache-Control: no-store`
 *     and `Referrer-Policy: no-referrer`, and issues a safe same-origin `303` redirect so `code`
 *     and `state` are immediately cleared from the browser address bar.
 *   - `ADR-VC-004`: Fail-closed when `tesla_oauth_linking` gate is disabled.
 */

import { NextRequest, NextResponse } from "next/server";
import {
  VC_SESSION_COOKIE,
  VC_TESLA_OAUTH_BINDING_COOKIE,
  resolveVehicleConnectGate,
  teslaOAuthCallbackQuerySchema,
} from "rapid-cortex-shared/vehicle-connect";
import {
  callVehicleConnectInternalApi,
  getPortalOrigin,
  getVehicleConnectGateContextFromEnv,
  verifyVcParticipantSessionCookie,
} from "./teslaBffClient";

const DEFAULT_RETURN_PATH = "/vehicles/connect/tesla";

function sanitizeReturnPath(candidate: string | undefined): string {
  if (!candidate) return DEFAULT_RETURN_PATH;
  if (!candidate.startsWith("/") || candidate.startsWith("//") || candidate.includes("\\")) {
    return DEFAULT_RETURN_PATH;
  }
  return candidate;
}

function buildSafeCallbackRedirect(
  portalOrigin: string,
  pathname: string,
  params: Record<string, string>,
): NextResponse {
  const dest = new URL(sanitizeReturnPath(pathname), portalOrigin);
  for (const [k, v] of Object.entries(params)) {
    dest.searchParams.set(k, v);
  }

  const response = NextResponse.redirect(dest, { status: 303 });
  response.headers.set("Cache-Control", "no-store, max-age=0");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Content-Type-Options", "nosniff");

  // Always expire the single-use OAuth binding cookie on callback completion or failure.
  response.cookies.set({
    name: VC_TESLA_OAUTH_BINDING_COOKIE,
    value: "",
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });

  return response;
}

export interface CallbackRouteDeps {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

export async function handleTeslaOAuthCallback(
  request: NextRequest,
  deps: CallbackRouteDeps = {},
): Promise<NextResponse> {
  const env = deps.env ?? process.env;
  const portalOrigin = getPortalOrigin(env);
  const gate = resolveVehicleConnectGate(
    "tesla_account_linking_surface",
    getVehicleConnectGateContextFromEnv(env),
  );

  if (!gate.allowed) {
    return buildSafeCallbackRedirect(portalOrigin, DEFAULT_RETURN_PATH, {
      status: "disabled",
    });
  }

  const rawQuery: Record<string, string | undefined> = {};
  for (const key of ["code", "state", "error", "error_description", "issuer"]) {
    const val = request.nextUrl.searchParams.get(key);
    if (val !== null) rawQuery[key] = val;
  }

  const parsedQuery = teslaOAuthCallbackQuerySchema.safeParse(rawQuery);
  if (!parsedQuery.success) {
    return buildSafeCallbackRedirect(portalOrigin, DEFAULT_RETURN_PATH, {
      status: "error",
      reason: "invalid_callback_params",
    });
  }

  const bindingCookie = request.cookies.get(VC_TESLA_OAUTH_BINDING_COOKIE)?.value;
  if (!parsedQuery.data.error && (!parsedQuery.data.code || !parsedQuery.data.state || !bindingCookie)) {
    return buildSafeCallbackRedirect(portalOrigin, DEFAULT_RETURN_PATH, {
      status: "error",
      reason: "invalid_or_expired_state",
    });
  }

  // `__Host-vc_session` is SameSite=Strict, so it is normally absent on Tesla's cross-site redirect. When a
  // verified session IS present it must belong to the participant bound to the OAuth state (checked server-side).
  const sessionParticipant = verifyVcParticipantSessionCookie(request.cookies.get(VC_SESSION_COOKIE)?.value, env);

  try {
    const apiRes = await callVehicleConnectInternalApi({
      method: "POST",
      path: "/api/internal/vehicle-connect/tesla/oauth/callback",
      body: {
        query: rawQuery,
        browserBindingCookieValue: bindingCookie,
        ...(sessionParticipant ? { sessionParticipantId: sessionParticipant.participantId } : {}),
      },
      env,
      fetchImpl: deps.fetchImpl,
    });

    const apiJson = (await apiRes.json().catch(() => ({}))) as {
      returnPath?: string;
      virtualKeyPairingRecommended?: boolean;
      error?: string;
    };

    if (!apiRes.ok) {
      const reason =
        apiJson.error === "UPSTREAM_OAUTH_DENIED"
          ? "cancelled"
          : apiJson.error === "EXTERNAL_HTTP_DISABLED"
            ? "external_api_disabled"
            : "linking_failed";
      return buildSafeCallbackRedirect(portalOrigin, DEFAULT_RETURN_PATH, {
        status: "error",
        reason,
      });
    }

    return buildSafeCallbackRedirect(
      portalOrigin,
      apiJson.returnPath ?? DEFAULT_RETURN_PATH,
      {
        status: "linked",
        ...(apiJson.virtualKeyPairingRecommended ? { pairKey: "recommended" } : {}),
      },
    );
  } catch {
    return buildSafeCallbackRedirect(portalOrigin, DEFAULT_RETURN_PATH, {
      status: "error",
      reason: "upstream_unavailable",
    });
  }
}
