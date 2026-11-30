/**
 * Tesla Fleet API OAuth 2.0 Authorization Code + PKCE + Refresh-Token Rotation Service.
 *
 * Enforces:
 *   - ADR-VC-001: Tesla OAuth links a manufacturer connection to an existing authenticated
 *     participant after step-up (`auth_time` recency). Never creates a participant or session.
 *   - ADR-VC-003: Tokens are envelope-encrypted via KMS + AAD and isolated in `vc-participants`.
 *   - ADR-VC-004: Strictly fail-closed behind `resolveVehicleConnectGate` AND `teslaLiveHttpEnabled`.
 *     Zero outbound network requests occur until explicitly authorized.
 */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  TESLA_OAUTH_STATE_TTL_SECONDS,
  TeslaScopePolicyError,
  VC_STEP_UP_MAX_AGE_SECONDS,
  VEHICLE_CONNECT_AUDIT_EVENT_TYPES,
  filterToEnrollmentScopes,
  findForbiddenGrantedScopes,
  parseOAuthScopeString,
  resolveTeslaAuthorizationScopes,
  resolveVehicleConnectGate,
  teslaOAuthCallbackQuerySchema,
  teslaOAuthStartRequestSchema,
  teslaTokenResponseSchema,
  type VehicleConnectGateContext,
} from "rapid-cortex-shared/vehicle-connect";
import {
  openTokenEnvelope,
  sealTokenEnvelope,
  type DataKeyProvider,
} from "../crypto/tokenEnvelope.js";
import type { TeslaSecretsProvider } from "./teslaSecrets.js";
import {
  sha256Hex,
  type TeslaConnectionStore,
  type TeslaOAuthStateStore,
  type VehicleConnectPlatformAuditSink,
} from "./teslaStores.js";

export type TeslaOAuthErrorCode =
  | "FEATURE_DISABLED"
  | "EXTERNAL_HTTP_DISABLED"
  | "REAUTH_REQUIRED"
  | "INVALID_REQUEST"
  | "INVALID_OR_EXPIRED_STATE"
  | "UPSTREAM_OAUTH_DENIED"
  | "TOKEN_EXCHANGE_FAILED"
  | "CONNECTION_NOT_FOUND"
  | "TOKEN_REFRESH_REAUTH_REQUIRED"
  | "TOKEN_REFRESH_CONFLICT"
  | "SCOPE_POLICY_VIOLATION";

export class TeslaOAuthError extends Error {
  constructor(
    readonly code: TeslaOAuthErrorCode,
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "TeslaOAuthError";
  }
}

export interface AuthenticatedParticipantSession {
  participantId: string;
  /** Epoch seconds when the participant authenticated / completed step-up MFA. */
  authTimeEpochSeconds: number;
  mfaEnrolled?: boolean;
  mfaVerifiedInSession?: boolean;
}

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export interface TeslaOAuthServiceDeps {
  secrets: TeslaSecretsProvider;
  keyProvider: DataKeyProvider;
  stateStore: TeslaOAuthStateStore;
  connectionStore: TeslaConnectionStore;
  auditSink: VehicleConnectPlatformAuditSink;
  getGateContext: () => VehicleConnectGateContext;
  fetchImpl?: FetchLike;
  now?: () => Date;
  stepUpMaxAgeSeconds?: number;
}

const REFRESH_LEASE_DURATION_MS = 15_000;
const ACCESS_TOKEN_EXPIRY_SKEW_MS = 60_000;

function base64UrlEncode(bytes: Buffer): string {
  return bytes
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = base64UrlEncode(randomBytes(32));
  const challengeDigest = createHash("sha256").update(codeVerifier, "ascii").digest();
  const codeChallenge = base64UrlEncode(challengeDigest);
  return { codeVerifier, codeChallenge };
}

export class TeslaOAuthService {
  constructor(private readonly deps: TeslaOAuthServiceDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private assertOAuthLinkingEnabled(): void {
    const gate = resolveVehicleConnectGate(
      "tesla_oauth_linking",
      this.deps.getGateContext(),
    );
    if (!gate.allowed) {
      throw new TeslaOAuthError(
        "FEATURE_DISABLED",
        `Tesla OAuth account linking is disabled (${gate.deniedBy})`,
        403,
      );
    }
  }

  private assertExternalHttpApproved(): FetchLike {
    const gateCtx = this.deps.getGateContext();
    if (!gateCtx.envFlags.teslaLiveHttpEnabled) {
      throw new TeslaOAuthError(
        "EXTERNAL_HTTP_DISABLED",
        "External Tesla Fleet API HTTP calls are disabled until explicitly approved (TESLA_LIVE_HTTP_ENABLED=false)",
        503,
      );
    }
    return (this.deps.fetchImpl ?? globalThis.fetch) as FetchLike;
  }

  private assertParticipantStepUp(session: AuthenticatedParticipantSession, nowEpochSec: number): void {
    if (!session.participantId?.trim()) {
      throw new TeslaOAuthError("REAUTH_REQUIRED", "Authenticated participant session required", 401);
    }
    const maxAge = this.deps.stepUpMaxAgeSeconds ?? VC_STEP_UP_MAX_AGE_SECONDS;
    const age = nowEpochSec - session.authTimeEpochSeconds;
    if (!Number.isFinite(age) || age < -30 || age > maxAge) {
      throw new TeslaOAuthError(
        "REAUTH_REQUIRED",
        "Recent authentication required before linking a manufacturer account",
        401,
      );
    }
    if (session.mfaEnrolled && !session.mfaVerifiedInSession) {
      throw new TeslaOAuthError(
        "REAUTH_REQUIRED",
        "Second-factor verification required before linking a manufacturer account",
        401,
      );
    }
  }

  /**
   * Step 1: Initiates the Tesla OAuth 2.0 Authorization Code + PKCE S256 flow for an
   * already-authenticated participant who passed step-up verification.
   */
  async startOAuthLinking(
    session: AuthenticatedParticipantSession,
    rawBody: unknown = {},
  ): Promise<{
    authorizeUrl: string;
    browserBindingCookieValue: string;
    expiresInSeconds: number;
  }> {
    this.assertOAuthLinkingEnabled();

    const nowDate = this.now();
    const nowEpochSec = Math.floor(nowDate.getTime() / 1000);
    this.assertParticipantStepUp(session, nowEpochSec);

    const bodyParsed = teslaOAuthStartRequestSchema.safeParse(rawBody ?? {});
    if (!bodyParsed.success) {
      throw new TeslaOAuthError("INVALID_REQUEST", "Invalid OAuth start request parameters", 400);
    }

    const { clientId, config } = await this.deps.secrets.getAppCredentials();

    // Participant enrollment NEVER requests `vehicle_cmds`. Scopes come from the server-side
    // allowlist only; nothing client-supplied reaches this point (start schema is strict).
    let enrollmentScopes: string[];
    try {
      enrollmentScopes = resolveTeslaAuthorizationScopes({
        purpose: "enrollment",
        configuredScopes: config.scopes,
      });
    } catch (err) {
      if (err instanceof TeslaScopePolicyError) {
        await this.deps.auditSink.emit(
          session.participantId,
          VEHICLE_CONNECT_AUDIT_EVENT_TYPES.VC_TESLA_SCOPE_POLICY_VIOLATION,
          { stage: "oauth_start", code: err.code, offending: err.offendingScopes.join(" ") },
        );
        throw new TeslaOAuthError(
          "SCOPE_POLICY_VIOLATION",
          "Tesla scope configuration violates the enrollment policy",
          500,
        );
      }
      throw err;
    }

    const rawState = base64UrlEncode(randomBytes(32));
    const stateHash = sha256Hex(rawState);
    const browserBindingCookieValue = base64UrlEncode(randomBytes(32));
    const browserBindingHash = sha256Hex(browserBindingCookieValue);
    const { codeVerifier, codeChallenge } = generatePkcePair();

    const encryptedCodeVerifier = await sealTokenEnvelope(
      codeVerifier,
      {
        purpose: "vc-oauth-pkce-verifier",
        subjectId: stateHash,
        manufacturer: "tesla",
        generation: 0,
      },
      this.deps.keyProvider,
    );

    const expiresAtEpochSeconds = nowEpochSec + TESLA_OAUTH_STATE_TTL_SECONDS;
    const returnPath = bodyParsed.data.returnPath ?? "/vehicles/connect/tesla";

    await this.deps.stateStore.putPendingState({
      stateHash,
      participantId: session.participantId,
      browserBindingHash,
      encryptedCodeVerifier,
      redirectUri: config.redirectUri,
      scopes: enrollmentScopes,
      returnPath,
      participantAuthTime: session.authTimeEpochSeconds,
      createdAt: nowDate.toISOString(),
      expiresAtEpochSeconds,
      ttl: expiresAtEpochSeconds + 300,
    });

    const authorizeUrl = new URL(config.authorizeUrl);
    authorizeUrl.searchParams.set("response_type", "code");
    authorizeUrl.searchParams.set("client_id", clientId);
    authorizeUrl.searchParams.set("redirect_uri", config.redirectUri);
    authorizeUrl.searchParams.set("scope", enrollmentScopes.join(" "));
    authorizeUrl.searchParams.set("state", rawState);
    authorizeUrl.searchParams.set("code_challenge", codeChallenge);
    authorizeUrl.searchParams.set("code_challenge_method", "S256");
    authorizeUrl.searchParams.set("prompt_missing_scopes", "true");

    await this.deps.auditSink.emit(
      session.participantId,
      VEHICLE_CONNECT_AUDIT_EVENT_TYPES.VC_TESLA_OAUTH_STARTED,
      {
        manufacturer: "tesla",
        redirectUriHost: new URL(config.redirectUri).host,
        scopeCount: enrollmentScopes.length,
      },
    );

    return {
      authorizeUrl: authorizeUrl.toString(),
      browserBindingCookieValue,
      expiresInSeconds: TESLA_OAUTH_STATE_TTL_SECONDS,
    };
  }

  /**
   * Step 2: Validates the single-use `state` + `__Host-vc_tesla_state` browser-binding cookie,
   * exchanges the authorization `code` + PKCE `code_verifier` server-side at Tesla's token
   * endpoint, and persists KMS-envelope-encrypted tokens with `tokenGeneration = 1`.
   */
  async handleOAuthCallback(params: {
    query: Record<string, string | undefined>;
    browserBindingCookieValue: string | undefined;
  }): Promise<{
    participantId: string;
    connectionId: string;
    returnPath: string;
    virtualKeyPairingRecommended: boolean;
  }> {
    this.assertOAuthLinkingEnabled();

    const parsedQuery = teslaOAuthCallbackQuerySchema.safeParse(params.query);
    if (!parsedQuery.success) {
      throw new TeslaOAuthError("INVALID_REQUEST", "Malformed OAuth callback query parameters", 400);
    }

    const { code, state, error: upstreamError } = parsedQuery.data;

    if (upstreamError) {
      if (state && params.browserBindingCookieValue) {
        const consumed = await this.deps.stateStore.consumePendingState({
          rawState: state,
          rawBrowserBindingToken: params.browserBindingCookieValue,
          nowEpochSeconds: Math.floor(this.now().getTime() / 1000),
        });
        if (consumed) {
          await this.deps.auditSink.emit(
            consumed.participantId,
            VEHICLE_CONNECT_AUDIT_EVENT_TYPES.VC_TESLA_OAUTH_FAILED,
            { reason: "upstream_denied", upstreamError },
          );
        }
      }
      throw new TeslaOAuthError(
        "UPSTREAM_OAUTH_DENIED",
        "Tesla authorization was cancelled or denied",
        400,
      );
    }

    if (!code || !state || !params.browserBindingCookieValue) {
      throw new TeslaOAuthError(
        "INVALID_OR_EXPIRED_STATE",
        "Missing authorization code, state, or browser-binding cookie",
        400,
      );
    }

    const nowDate = this.now();
    const nowEpochSec = Math.floor(nowDate.getTime() / 1000);
    const stateRecord = await this.deps.stateStore.consumePendingState({
      rawState: state,
      rawBrowserBindingToken: params.browserBindingCookieValue,
      nowEpochSeconds: nowEpochSec,
    });

    if (!stateRecord) {
      await this.deps.auditSink.emit(
        "PLATFORM",
        VEHICLE_CONNECT_AUDIT_EVENT_TYPES.VC_TESLA_OAUTH_FAILED,
        { reason: "invalid_expired_or_replayed_state" },
      );
      throw new TeslaOAuthError(
        "INVALID_OR_EXPIRED_STATE",
        "Invalid, expired, or already-used OAuth state",
        400,
      );
    }

    const codeVerifier = await openTokenEnvelope(
      stateRecord.encryptedCodeVerifier,
      {
        purpose: "vc-oauth-pkce-verifier",
        subjectId: stateRecord.stateHash,
        manufacturer: "tesla",
        generation: 0,
      },
      this.deps.keyProvider,
    );

    const fetchFn = this.assertExternalHttpApproved();
    const { clientId, clientSecret, config } = await this.deps.secrets.getAppCredentials();

    const form = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: clientSecret,
      code,
      code_verifier: codeVerifier,
      redirect_uri: stateRecord.redirectUri,
      audience: config.fleetApiBaseUrl,
    });

    const tokenRes = await fetchFn(config.tokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: form.toString(),
    });

    const rawTokenJson = (await tokenRes.json().catch(() => ({}))) as Record<string, unknown>;
    const tokenParsed = teslaTokenResponseSchema.safeParse(rawTokenJson);

    if (!tokenRes.ok || !tokenParsed.success || !tokenParsed.data.refresh_token) {
      const errCode = typeof rawTokenJson.error === "string" ? rawTokenJson.error : "exchange_error";
      await this.deps.auditSink.emit(
        stateRecord.participantId,
        VEHICLE_CONNECT_AUDIT_EVENT_TYPES.VC_TESLA_OAUTH_FAILED,
        { reason: "token_exchange_failed", upstreamStatus: tokenRes.status, errCode },
      );
      throw new TeslaOAuthError(
        "TOKEN_EXCHANGE_FAILED",
        "Failed to complete server-side Tesla OAuth token exchange",
        502,
      );
    }

    // Defense in depth: even though we never request them, refuse to store a token that Tesla
    // reports as carrying a forbidden scope (e.g. `vehicle_cmds`). Nothing is persisted.
    const grantedFromResponse = parseOAuthScopeString(tokenParsed.data.scope);
    const forbiddenGranted = findForbiddenGrantedScopes(grantedFromResponse);
    if (forbiddenGranted.length > 0) {
      await this.deps.auditSink.emit(
        stateRecord.participantId,
        VEHICLE_CONNECT_AUDIT_EVENT_TYPES.VC_TESLA_SCOPE_POLICY_VIOLATION,
        { stage: "oauth_callback", offending: forbiddenGranted.join(" ") },
      );
      throw new TeslaOAuthError(
        "SCOPE_POLICY_VIOLATION",
        "Tesla returned a token with scopes outside the enrollment policy",
        502,
      );
    }

    const existing = await this.deps.connectionStore.getConnection(stateRecord.participantId);
    const connectionId = existing?.connectionId ?? randomUUID();
    const initialGeneration = (existing?.tokenGeneration ?? 0) + 1;
    const subjectKey = `${stateRecord.participantId}:${connectionId}`;

    const [encryptedAccessToken, encryptedRefreshToken] = await Promise.all([
      sealTokenEnvelope(
        tokenParsed.data.access_token,
        {
          purpose: "vc-oauth-access-token",
          subjectId: subjectKey,
          manufacturer: "tesla",
          generation: initialGeneration,
        },
        this.deps.keyProvider,
      ),
      sealTokenEnvelope(
        tokenParsed.data.refresh_token,
        {
          purpose: "vc-oauth-refresh-token",
          subjectId: subjectKey,
          manufacturer: "tesla",
          generation: initialGeneration,
        },
        this.deps.keyProvider,
      ),
    ]);

    // Persist only scopes on the enrollment allowlist.
    const grantedScopes = filterToEnrollmentScopes(
      grantedFromResponse.length > 0 ? grantedFromResponse : stateRecord.scopes,
    );

    const nowIso = nowDate.toISOString();
    await this.deps.connectionStore.upsertInitialConnection({
      connectionId,
      participantId: stateRecord.participantId,
      manufacturer: "tesla",
      status: "active",
      tokenGeneration: initialGeneration,
      encryptedAccessToken,
      encryptedRefreshToken,
      refreshTokenDigest: sha256Hex(tokenParsed.data.refresh_token),
      accessTokenExpiresAtMs: nowDate.getTime() + tokenParsed.data.expires_in * 1000,
      scopes: grantedScopes,
      fleetApiBaseUrl: config.fleetApiBaseUrl,
      virtualKeyStatus: existing?.virtualKeyStatus === "paired" ? "paired" : "unpaired",
      linkedAt: nowIso,
      lastRefreshedAt: nowIso,
      revokedAt: null,
    });

    await this.deps.auditSink.emit(
      stateRecord.participantId,
      VEHICLE_CONNECT_AUDIT_EVENT_TYPES.VC_TESLA_OAUTH_LINKED,
      {
        connectionId,
        tokenGeneration: initialGeneration,
        scopeCount: grantedScopes.length,
      },
    );

    return {
      participantId: stateRecord.participantId,
      connectionId,
      returnPath: stateRecord.returnPath,
      virtualKeyPairingRecommended: existing?.virtualKeyStatus !== "paired",
    };
  }

  /**
   * Returns a valid decrypted Tesla access token for `participantId`, transparently performing
   * lease-guarded, rotation-safe refresh-token exchange when expired or `forceRefresh` is requested.
   */
  async getValidAccessToken(
    participantId: string,
    opts?: { forceRefresh?: boolean },
  ): Promise<{ accessToken: string; tokenGeneration: number; fleetApiBaseUrl: string }> {
    const conn = await this.deps.connectionStore.getConnection(participantId);
    if (!conn || conn.status === "revoked") {
      throw new TeslaOAuthError("CONNECTION_NOT_FOUND", "No active Tesla connection", 404);
    }
    if (conn.status === "reauth_required") {
      throw new TeslaOAuthError(
        "TOKEN_REFRESH_REAUTH_REQUIRED",
        "Tesla connection requires participant re-authorization",
        401,
      );
    }

    const nowMs = this.now().getTime();
    const subjectKey = `${conn.participantId}:${conn.connectionId}`;

    if (!opts?.forceRefresh && conn.accessTokenExpiresAtMs - ACCESS_TOKEN_EXPIRY_SKEW_MS > nowMs) {
      const accessToken = await openTokenEnvelope(
        conn.encryptedAccessToken,
        {
          purpose: "vc-oauth-access-token",
          subjectId: subjectKey,
          manufacturer: "tesla",
          generation: conn.tokenGeneration,
        },
        this.deps.keyProvider,
      );
      return {
        accessToken,
        tokenGeneration: conn.tokenGeneration,
        fleetApiBaseUrl: conn.fleetApiBaseUrl,
      };
    }

    return this.refreshRotatingTokens(participantId, conn.tokenGeneration);
  }

  /**
   * Rotation-safe refresh-token exchange:
   *   1. Acquires short-lived lease on `expectedGeneration` so concurrent Lambdas never replay
   *      the same single-use Tesla refresh token.
   *   2. If another worker already holds the lease and completes rotation, re-reads the rotated
   *      generation instead of calling Tesla twice.
   *   3. Atomically replaces BOTH `access_token` and rotated `refresh_token` under `expectedGeneration + 1`.
   *   4. Marks `reauth_required` on `invalid_grant` / `login_required`.
   */
  async refreshRotatingTokens(
    participantId: string,
    expectedGeneration?: number,
  ): Promise<{ accessToken: string; tokenGeneration: number; fleetApiBaseUrl: string }> {
    const conn = await this.deps.connectionStore.getConnection(participantId);
    if (!conn || conn.status !== "active") {
      throw new TeslaOAuthError(
        conn?.status === "reauth_required"
          ? "TOKEN_REFRESH_REAUTH_REQUIRED"
          : "CONNECTION_NOT_FOUND",
        "Tesla connection is not active",
        401,
      );
    }

    const targetGen = expectedGeneration ?? conn.tokenGeneration;
    if (conn.tokenGeneration > targetGen) {
      return this.getValidAccessToken(participantId, { forceRefresh: false });
    }

    const nowMs = this.now().getTime();
    const acquired = await this.deps.connectionStore.tryAcquireRefreshLease({
      participantId,
      expectedGeneration: conn.tokenGeneration,
      nowMs,
      leaseDurationMs: REFRESH_LEASE_DURATION_MS,
    });

    if (!acquired) {
      const latest = await this.deps.connectionStore.getConnection(participantId);
      if (
        latest &&
        latest.status === "active" &&
        latest.tokenGeneration > conn.tokenGeneration
      ) {
        const subjectKey = `${latest.participantId}:${latest.connectionId}`;
        const accessToken = await openTokenEnvelope(
          latest.encryptedAccessToken,
          {
            purpose: "vc-oauth-access-token",
            subjectId: subjectKey,
            manufacturer: "tesla",
            generation: latest.tokenGeneration,
          },
          this.deps.keyProvider,
        );
        return {
          accessToken,
          tokenGeneration: latest.tokenGeneration,
          fleetApiBaseUrl: latest.fleetApiBaseUrl,
        };
      }
      throw new TeslaOAuthError(
        "TOKEN_REFRESH_CONFLICT",
        "Concurrent Tesla token refresh in progress; retry shortly",
        409,
      );
    }

    const fetchFn = this.assertExternalHttpApproved();
    const { clientId, clientSecret, config } = await this.deps.secrets.getAppCredentials();
    const subjectKey = `${conn.participantId}:${conn.connectionId}`;

    const currentRefreshToken = await openTokenEnvelope(
      conn.encryptedRefreshToken,
      {
        purpose: "vc-oauth-refresh-token",
        subjectId: subjectKey,
        manufacturer: "tesla",
        generation: conn.tokenGeneration,
      },
      this.deps.keyProvider,
    );

    const form = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: currentRefreshToken,
    });

    const tokenRes = await fetchFn(config.tokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: form.toString(),
    });

    const rawJson = (await tokenRes.json().catch(() => ({}))) as Record<string, unknown>;
    const errField = typeof rawJson.error === "string" ? rawJson.error : "";

    if (
      tokenRes.status === 400 ||
      tokenRes.status === 401 ||
      errField === "invalid_grant" ||
      errField === "login_required"
    ) {
      const nowIso = this.now().toISOString();
      await this.deps.connectionStore.markReauthRequired(
        participantId,
        conn.tokenGeneration,
        nowIso,
      );
      await this.deps.auditSink.emit(
        participantId,
        VEHICLE_CONNECT_AUDIT_EVENT_TYPES.VC_TESLA_TOKEN_REFRESH_REPLAY_OR_INVALID,
        {
          connectionId: conn.connectionId,
          failedGeneration: conn.tokenGeneration,
          upstreamError: errField || `http_${tokenRes.status}`,
        },
      );
      throw new TeslaOAuthError(
        "TOKEN_REFRESH_REAUTH_REQUIRED",
        "Tesla refresh token expired or revoked; participant must re-link",
        401,
      );
    }

    const parsed = teslaTokenResponseSchema.safeParse(rawJson);
    if (!tokenRes.ok || !parsed.success) {
      throw new TeslaOAuthError(
        "TOKEN_EXCHANGE_FAILED",
        `Tesla token refresh failed with HTTP ${tokenRes.status}`,
        502,
      );
    }

    // Refresh must never widen a connection beyond the enrollment scopes. Tesla has already
    // rotated the refresh token at this point, so we cannot keep the old one: fail closed by
    // discarding the new tokens and forcing the participant to re-link.
    const refreshedScopes = parseOAuthScopeString(parsed.data.scope);
    const forbiddenRefreshed = findForbiddenGrantedScopes(refreshedScopes);
    if (forbiddenRefreshed.length > 0) {
      await this.deps.connectionStore.markReauthRequired(
        participantId,
        conn.tokenGeneration,
        this.now().toISOString(),
      );
      await this.deps.auditSink.emit(
        participantId,
        VEHICLE_CONNECT_AUDIT_EVENT_TYPES.VC_TESLA_SCOPE_POLICY_VIOLATION,
        { stage: "token_refresh", offending: forbiddenRefreshed.join(" ") },
      );
      throw new TeslaOAuthError(
        "SCOPE_POLICY_VIOLATION",
        "Tesla returned a token with scopes outside the enrollment policy; re-authorization required",
        502,
      );
    }

    const nextRefreshToken = parsed.data.refresh_token ?? currentRefreshToken;
    const newGeneration = conn.tokenGeneration + 1;

    const [encryptedAccessToken, encryptedRefreshToken] = await Promise.all([
      sealTokenEnvelope(
        parsed.data.access_token,
        {
          purpose: "vc-oauth-access-token",
          subjectId: subjectKey,
          manufacturer: "tesla",
          generation: newGeneration,
        },
        this.deps.keyProvider,
      ),
      sealTokenEnvelope(
        nextRefreshToken,
        {
          purpose: "vc-oauth-refresh-token",
          subjectId: subjectKey,
          manufacturer: "tesla",
          generation: newGeneration,
        },
        this.deps.keyProvider,
      ),
    ]);

    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const updatedScopes =
      refreshedScopes.length > 0 ? filterToEnrollmentScopes(refreshedScopes) : conn.scopes;

    const committed = await this.deps.connectionStore.commitRotatedTokens({
      participantId,
      expectedGeneration: conn.tokenGeneration,
      newGeneration,
      encryptedAccessToken,
      encryptedRefreshToken,
      refreshTokenDigest: sha256Hex(nextRefreshToken),
      accessTokenExpiresAtMs: nowDate.getTime() + parsed.data.expires_in * 1000,
      scopes: updatedScopes,
      refreshedAtIso: nowIso,
    });

    if (!committed) {
      throw new TeslaOAuthError(
        "TOKEN_REFRESH_CONFLICT",
        "Token generation changed concurrently during refresh commit",
        409,
      );
    }

    await this.deps.auditSink.emit(
      participantId,
      VEHICLE_CONNECT_AUDIT_EVENT_TYPES.VC_TESLA_TOKEN_REFRESHED,
      {
        connectionId: conn.connectionId,
        previousGeneration: conn.tokenGeneration,
        newGeneration,
        refreshTokenRotated: nextRefreshToken !== currentRefreshToken,
      },
    );

    return {
      accessToken: parsed.data.access_token,
      tokenGeneration: newGeneration,
      fleetApiBaseUrl: conn.fleetApiBaseUrl,
    };
  }

  async revokeParticipantConnection(participantId: string): Promise<void> {
    const nowIso = this.now().toISOString();
    await this.deps.connectionStore.revokeConnection(participantId, nowIso);
    await this.deps.auditSink.emit(
      participantId,
      VEHICLE_CONNECT_AUDIT_EVENT_TYPES.VC_TESLA_CONNECTION_REVOKED,
      { manufacturer: "tesla" },
    );
  }
}
