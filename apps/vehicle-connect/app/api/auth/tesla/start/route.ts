/**
 * `POST https://connect.nexcortiq.us/api/auth/tesla/start`
 *
 * Initiates Tesla OAuth 2.0 Authorization Code + PKCE S256 account linking for an already
 * authenticated Vehicle Connect participant (`ADR-VC-001` + `ADR-VC-002`).
 *
 * Sets `__Host-vc_tesla_state` (`HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`) so the
 * top-level `GET` callback redirect from `https://auth.tesla.com` to `/api/auth/tesla/callback`
 * can verify browser-session continuity even while `__Host-vc_session` remains `SameSite=Strict`.
 */

import { NextRequest, NextResponse } from "next/server";
import {
  TESLA_OAUTH_STATE_TTL_SECONDS,
  VC_SESSION_COOKIE,
  VC_TESLA_OAUTH_BINDING_COOKIE,
  resolveVehicleConnectGate,
  teslaOAuthStartRequestSchema,
} from "rapid-cortex-shared/vehicle-connect";
import {
  callVehicleConnectInternalApi,
  getPortalOrigin,
  getVehicleConnectGateContextFromEnv,
  isSamePortalOrigin,
  verifyVcParticipantSessionCookie,
} from "../../../../../lib/server/teslaBffClient";

export interface StartRouteDeps {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

export async function handleTeslaOAuthStart(
  request: NextRequest,
  deps: StartRouteDeps = {},
): Promise<NextResponse> {
  const env = deps.env ?? process.env;
  const gate = resolveVehicleConnectGate(
    "tesla_oauth_linking",
    getVehicleConnectGateContextFromEnv(env),
  );

  if (!gate.allowed) {
    return NextResponse.json(
      { error: "FEATURE_DISABLED", deniedBy: gate.deniedBy },
      {
        status: 403,
        headers: {
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        },
      },
    );
  }

  const portalOrigin = getPortalOrigin(env);
  if (!isSamePortalOrigin(request.headers.get("origin"), portalOrigin)) {
    return NextResponse.json(
      { error: "FORBIDDEN_ORIGIN" },
      {
        status: 403,
        headers: {
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        },
      },
    );
  }

  const sessionCookie = request.cookies.get(VC_SESSION_COOKIE)?.value;
  const participantSession = verifyVcParticipantSessionCookie(sessionCookie, env);
  if (!participantSession) {
    return NextResponse.json(
      { error: "REAUTH_REQUIRED" },
      {
        status: 401,
        headers: {
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        },
      },
    );
  }

  let rawBody: unknown = {};
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    rawBody = await request.json().catch(() => ({}));
  }
  const parsedBody = teslaOAuthStartRequestSchema.safeParse(rawBody);
  if (!parsedBody.success) {
    return NextResponse.json(
      { error: "INVALID_REQUEST" },
      {
        status: 400,
        headers: {
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        },
      },
    );
  }

  const apiRes = await callVehicleConnectInternalApi({
    method: "POST",
    path: "/api/internal/vehicle-connect/tesla/oauth/start",
    body: {
      session: participantSession,
      returnPath: parsedBody.data.returnPath,
    },
    env,
    fetchImpl: deps.fetchImpl,
  });

  const apiJson = (await apiRes.json().catch(() => ({}))) as {
    authorizeUrl?: string;
    browserBindingCookieValue?: string;
    expiresInSeconds?: number;
    error?: string;
  };

  if (!apiRes.ok || !apiJson.authorizeUrl || !apiJson.browserBindingCookieValue) {
    return NextResponse.json(
      { error: apiJson.error ?? "OAUTH_START_FAILED" },
      {
        status: apiRes.status >= 400 ? apiRes.status : 502,
        headers: {
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        },
      },
    );
  }

  const response = NextResponse.json(
    { authorizeUrl: apiJson.authorizeUrl },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    },
  );

  response.cookies.set({
    name: VC_TESLA_OAUTH_BINDING_COOKIE,
    value: apiJson.browserBindingCookieValue,
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: apiJson.expiresInSeconds ?? TESLA_OAUTH_STATE_TTL_SECONDS,
  });

  return response;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  return handleTeslaOAuthStart(request);
}
