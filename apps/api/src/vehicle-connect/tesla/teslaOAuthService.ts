/**
 * Tesla Fleet API OAuth 2.0 Authorization Code + PKCE + Refresh-Token Rotation Service.
 *
 * Enforces:
 *   - ADR-VC-001: Tesla OAuth links a manufacturer connection to an existing authenticated
 *     participant after step-up (`auth_time` recency). Never creates a participant or session.
 *   - ADR-VC-003: Tokens are envelope-encrypted via KMS + AAD and isolated in `vc-participants`.
 *   - ADR-VC-004: Strictly fail-closed behind `resolveVehicleConnectGate` AND `TESLA_LIVE_HTTP_ENABLED`.
 *     Zero outbound network requests occur until explicitly authorized.
 *
 * Network discipline (every outbound request): destination pinned to the approved Tesla token host
 * (`assertAllowedTeslaUrl`), `redirect: "error"`, hard timeout, bounded response size. Nothing user-controlled
 * ever reaches a URL.
 *
 * Scope discipline: granted scopes come from the access token's `scp` claim (Tesla FAQ; the token response
 * documents no `scope` field). If they cannot be determined, or contain a forbidden / unexpected scope, or
 * omit a required scope, NOTHING is persisted and the tokens are discarded. An omitted scope field is never
 * treated as "unchanged".
 *
 * Secrets discipline: authorization codes, access tokens, refresh tokens, PKCE verifiers and client secrets
 * never appear in audit details, errors or logs.
 */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  TESLA_ALLOWED_FLEET_API_BASES,
  TESLA_HTTP_LIMITS,
  TESLA_OAUTH_STATE_TTL_SECONDS,
  TeslaNetworkPolicyError,
  TeslaScopePolicyError,
  VC_PLATFORM_AUDIT_EVENT_TYPES,
  VC_STEP_UP_MAX_AGE_SECONDS,
  assertAllowedTeslaUrl,
  determineGrantedScopes,
  evaluateGrantedScopes,
  resolveTeslaAuthorizationScopes,
  resolveVehicleConnectGate,
  teslaOAuthCallbackQuerySchema,
  teslaOAuthStartRequestSchema,
  teslaTokenResponseSchema,
  type VehicleConnectGateContext,
} from "rapid-cortex-shared/vehicle-connect";
import { openTokenEnvelope, sealTokenEnvelope, type DataKeyProvider } from "../crypto/tokenEnvelope.js";
import type { TeslaSecretsProvider } from "./teslaSecrets.js";
import {
  sha256Hex,
  type StoredTeslaConnection,
  type TeslaAuditEmitter,
  type TeslaConnectionStore,
  type TeslaOAuthStateStore,
} from "./teslaStores.js";

const EV = VC_PLATFORM_AUDIT_EVENT_TYPES;

export type TeslaOAuthErrorCode =
  | "FEATURE_DISABLED"
  | "EXTERNAL_HTTP_DISABLED"
  | "REAUTH_REQUIRED"
  | "INVALID_REQUEST"
  | "INVALID_OR_EXPIRED_STATE"
  | "PARTICIPANT_MISMATCH"
  | "UPSTREAM_OAUTH_DENIED"
  | "UPSTREAM_UNAVAILABLE"
  | "UPSTREAM_RATE_LIMITED"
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
  audit: TeslaAuditEmitter;
  getGateContext: () => VehicleConnectGateContext;
  fetchImpl?: FetchLike;
  now?: () => Date;
  stepUpMaxAgeSeconds?: number;
}

const REFRESH_LEASE_DURATION_MS = 15_000;
const ACCESS_TOKEN_EXPIRY_SKEW_MS = 60_000;
/** Upstream error codes that mean the refresh token / authorization is permanently unusable. */
const PERMANENT_REFRESH_ERRORS = new Set(["invalid_grant", "login_required", "invalid_token", "invalid_auth_code"]);

function base64UrlEncode(bytes: Buffer): string {
  return bytes.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = base64UrlEncode(randomBytes(32));
  const codeChallenge = base64UrlEncode(createHash("sha256").update(codeVerifier, "ascii").digest());
  return { codeVerifier, codeChallenge };
}

/** Upstream error identifiers are short snake_case tokens; anything else is not echoed into audit. */
function safeUpstreamError(value: unknown): string {
  return typeof value === "string" && /^[a-z0-9_]{1,64}$/.test(value) ? value : "unknown";
}

interface UpstreamTokenResult {
  status: number;
  body: Record<string, unknown>;
}

export class TeslaOAuthService {
  constructor(private readonly deps: TeslaOAuthServiceDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private assertOAuthLinkingEnabled(): void {
    const gate = resolveVehicleConnectGate("tesla_account_linking", this.deps.getGateContext());
    if (!gate.allowed) {
      throw new TeslaOAuthError("FEATURE_DISABLED", `Tesla OAuth account linking is disabled (${gate.deniedBy})`, 403);
    }
  }

  /** Gate + explicit live-HTTP flag. Called BEFORE any lease, decrypt, or network activity. */
  private assertExternalHttpApproved(): FetchLike {
    this.assertOAuthLinkingEnabled();
    if (!this.deps.getGateContext().flags.TESLA_LIVE_HTTP_ENABLED) {
      throw new TeslaOAuthError(
        "EXTERNAL_HTTP_DISABLED",
        "External Tesla HTTP calls are disabled until explicitly approved (TESLA_LIVE_HTTP_ENABLED=false)",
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
      throw new TeslaOAuthError("REAUTH_REQUIRED", "Recent authentication required before linking a manufacturer account", 401);
    }
    if (session.mfaEnrolled && !session.mfaVerifiedInSession) {
      throw new TeslaOAuthError("REAUTH_REQUIRED", "Second-factor verification required before linking a manufacturer account", 401);
    }
  }

  /**
   * The ONLY outbound request this service makes: a form POST to Tesla's token endpoint. Destination is
   * pinned, redirects are errors, the call times out, and the response size is bounded.
   */
  private async postTokenRequest(fetchFn: FetchLike, tokenUrl: string, form: URLSearchParams): Promise<UpstreamTokenResult> {
    let pinned: URL;
    try {
      pinned = assertAllowedTeslaUrl(tokenUrl, "token");
    } catch (err) {
      if (err instanceof TeslaNetworkPolicyError) {
        throw new TeslaOAuthError("UPSTREAM_UNAVAILABLE", "Tesla token endpoint is not an approved destination", 500);
      }
      throw err;
    }
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await fetchFn(pinned.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: form.toString(),
        redirect: "error",
        signal: AbortSignal.timeout(TESLA_HTTP_LIMITS.timeoutMs),
      });
    } catch {
      // Timeout, unexpected redirect, DNS/TLS failure. Never echo the underlying error (may embed the URL/body).
      throw new TeslaOAuthError("UPSTREAM_UNAVAILABLE", "Tesla token endpoint unavailable", 502);
    }
    let body: Record<string, unknown> = {};
    try {
      const text = await res.text();
      if (text.length <= TESLA_HTTP_LIMITS.maxResponseBytes) {
        const parsed: unknown = JSON.parse(text);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
      }
    } catch {
      body = {};
    }
    return { status: res.status, body };
  }

  private async sealPair(subjectKey: string, generation: number, access: string, refresh: string): Promise<[string, string]> {
    return Promise.all([
      sealTokenEnvelope(access, { purpose: "vc-oauth-access-token", subjectId: subjectKey, manufacturer: "tesla", generation }, this.deps.keyProvider),
      sealTokenEnvelope(refresh, { purpose: "vc-oauth-refresh-token", subjectId: subjectKey, manufacturer: "tesla", generation }, this.deps.keyProvider),
    ]);
  }

  private openAccess(conn: Pick<StoredTeslaConnection, "participantId" | "connectionId" | "encryptedAccessToken" | "tokenGeneration">): Promise<string> {
    return openTokenEnvelope(
      conn.encryptedAccessToken,
      { purpose: "vc-oauth-access-token", subjectId: `${conn.participantId}:${conn.connectionId}`, manufacturer: "tesla", generation: conn.tokenGeneration },
      this.deps.keyProvider,
    );
  }

  /**
   * Step 1: Initiates the Tesla OAuth 2.0 Authorization Code + PKCE S256 flow for an
   * already-authenticated participant who passed step-up verification.
   */
  async startOAuthLinking(
    session: AuthenticatedParticipantSession,
    rawBody: unknown = {},
  ): Promise<{ authorizeUrl: string; browserBindingCookieValue: string; expiresInSeconds: number }> {
    this.assertOAuthLinkingEnabled();

    const nowDate = this.now();
    const nowEpochSec = Math.floor(nowDate.getTime() / 1000);
    this.assertParticipantStepUp(session, nowEpochSec);

    const bodyParsed = teslaOAuthStartRequestSchema.safeParse(rawBody ?? {});
    if (!bodyParsed.success) {
      throw new TeslaOAuthError("INVALID_REQUEST", "Invalid OAuth start request parameters", 400);
    }

    const { clientId, config } = await this.deps.secrets.getAppCredentials();

    // Participant enrollment NEVER requests `vehicle_cmds`. Scopes come from the server-side allowlist
    // only; nothing client-supplied reaches this point (the start schema is strict).
    let enrollmentScopes: string[];
    try {
      enrollmentScopes = resolveTeslaAuthorizationScopes({ purpose: "enrollment", configuredScopes: config.scopes });
    } catch (err) {
      if (err instanceof TeslaScopePolicyError) {
        await this.deps.audit.emit(session.participantId, EV.TESLA_SCOPE_POLICY_VIOLATION, {
          stage: "oauth_start",
          policyCode: err.code,
          offending: err.offendingScopes.join(" "),
        });
        throw new TeslaOAuthError("SCOPE_POLICY_VIOLATION", "Tesla scope configuration violates the enrollment policy", 500);
      }
      throw err;
    }

    let authorizeBase: URL;
    try {
      authorizeBase = assertAllowedTeslaUrl(config.authorizeUrl, "authorize");
    } catch {
      throw new TeslaOAuthError("UPSTREAM_UNAVAILABLE", "Tesla authorize endpoint is not an approved destination", 500);
    }

    const rawState = base64UrlEncode(randomBytes(32));
    const stateHash = sha256Hex(rawState);
    const browserBindingCookieValue = base64UrlEncode(randomBytes(32));
    const browserBindingHash = sha256Hex(browserBindingCookieValue);
    const { codeVerifier, codeChallenge } = generatePkcePair();

    const encryptedCodeVerifier = await sealTokenEnvelope(
      codeVerifier,
      { purpose: "vc-oauth-pkce-verifier", subjectId: stateHash, manufacturer: "tesla", generation: 0 },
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

    const authorizeUrl = new URL(authorizeBase.toString());
    authorizeUrl.searchParams.set("response_type", "code");
    authorizeUrl.searchParams.set("client_id", clientId);
    authorizeUrl.searchParams.set("redirect_uri", config.redirectUri);
    authorizeUrl.searchParams.set("scope", enrollmentScopes.join(" "));
    authorizeUrl.searchParams.set("state", rawState);
    authorizeUrl.searchParams.set("code_challenge", codeChallenge);
    authorizeUrl.searchParams.set("code_challenge_method", "S256");
    // Tesla documents these two parameters so omitted scopes are re-prompted / refused rather than silently dropped.
    authorizeUrl.searchParams.set("prompt_missing_scopes", "true");
    authorizeUrl.searchParams.set("require_requested_scopes", "true");

    await this.deps.audit.emit(session.participantId, EV.TESLA_OAUTH_STARTED, {
      manufacturer: "tesla",
      redirectUriHost: new URL(config.redirectUri).host,
      scopeCount: enrollmentScopes.length,
    });

    return { authorizeUrl: authorizeUrl.toString(), browserBindingCookieValue, expiresInSeconds: TESLA_OAUTH_STATE_TTL_SECONDS };
  }

  /**
   * Step 2: Validates the single-use `state` + `__Host-vc_tesla_state` browser-binding cookie, exchanges the
   * authorization `code` + PKCE `code_verifier` server-side at Tesla's token endpoint, verifies the granted
   * scopes, and persists KMS-envelope-encrypted tokens with a bumped `tokenGeneration`.
   *
   * `expectedParticipantId` (the participant from the session cookie, when one accompanies the callback)
   * must match the participant bound to the state; a mismatch aborts BEFORE any token exchange.
   */
  async handleOAuthCallback(params: {
    query: Record<string, string | undefined>;
    browserBindingCookieValue: string | undefined;
    expectedParticipantId?: string;
  }): Promise<{ participantId: string; connectionId: string; returnPath: string; virtualKeyPairingRecommended: boolean }> {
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
          await this.deps.audit.emit(consumed.participantId, EV.TESLA_OAUTH_FAILED, {
            reason: "upstream_denied",
            upstreamError: safeUpstreamError(upstreamError),
          });
        }
      }
      throw new TeslaOAuthError("UPSTREAM_OAUTH_DENIED", "Tesla authorization was cancelled or denied", 400);
    }

    if (!code || !state || !params.browserBindingCookieValue) {
      throw new TeslaOAuthError("INVALID_OR_EXPIRED_STATE", "Missing authorization code, state, or browser-binding cookie", 400);
    }

    const nowDate = this.now();
    const nowEpochSec = Math.floor(nowDate.getTime() / 1000);
    // Single-use: consumed (deleted) BEFORE anything else, so a replayed callback finds nothing.
    const stateRecord = await this.deps.stateStore.consumePendingState({
      rawState: state,
      rawBrowserBindingToken: params.browserBindingCookieValue,
      nowEpochSeconds: nowEpochSec,
    });

    if (!stateRecord) {
      await this.deps.audit.emit("PLATFORM", EV.TESLA_OAUTH_FAILED, { reason: "invalid_expired_or_replayed_state" });
      throw new TeslaOAuthError("INVALID_OR_EXPIRED_STATE", "Invalid, expired, or already-used OAuth state", 400);
    }

    if (params.expectedParticipantId !== undefined && params.expectedParticipantId !== stateRecord.participantId) {
      await this.deps.audit.emit(stateRecord.participantId, EV.TESLA_OAUTH_FAILED, { reason: "participant_mismatch" });
      throw new TeslaOAuthError("PARTICIPANT_MISMATCH", "OAuth callback does not belong to the signed-in participant", 403);
    }

    // Gate + HTTP flag checked before the verifier is decrypted or any network call is attempted.
    const fetchFn = this.assertExternalHttpApproved();

    const codeVerifier = await openTokenEnvelope(
      stateRecord.encryptedCodeVerifier,
      { purpose: "vc-oauth-pkce-verifier", subjectId: stateRecord.stateHash, manufacturer: "tesla", generation: 0 },
      this.deps.keyProvider,
    );

    const { clientId, clientSecret, config } = await this.deps.secrets.getAppCredentials();
    if (!TESLA_ALLOWED_FLEET_API_BASES.includes(config.fleetApiBaseUrl)) {
      throw new TeslaOAuthError("UPSTREAM_UNAVAILABLE", "Fleet API base URL is not an approved destination", 500);
    }

    const upstream = await this.postTokenRequest(
      fetchFn,
      config.tokenUrl,
      new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        client_secret: clientSecret,
        code,
        code_verifier: codeVerifier,
        redirect_uri: stateRecord.redirectUri,
        audience: config.fleetApiBaseUrl,
      }),
    );

    const tokenParsed = teslaTokenResponseSchema.safeParse(upstream.body);
    const tokenOk = upstream.status >= 200 && upstream.status < 300;
    if (!tokenOk || !tokenParsed.success || !tokenParsed.data.refresh_token) {
      await this.deps.audit.emit(stateRecord.participantId, EV.TESLA_OAUTH_FAILED, {
        reason: tokenOk ? "token_response_invalid" : "token_exchange_failed",
        upstreamStatus: upstream.status,
        // e.g. `invalid_auth_code` = expired/used authorization code.
        errCode: safeUpstreamError(upstream.body.error),
      });
      if (upstream.status === 429) {
        throw new TeslaOAuthError("UPSTREAM_RATE_LIMITED", "Tesla rate limit reached; retry later", 503);
      }
      throw new TeslaOAuthError("TOKEN_EXCHANGE_FAILED", "Failed to complete server-side Tesla OAuth token exchange", 502);
    }

    // Scope verification BEFORE anything is persisted. `scp` claim first; undeterminable => fail closed.
    const granted = determineGrantedScopes({ accessToken: tokenParsed.data.access_token, responseScope: tokenParsed.data.scope });
    if (!granted) {
      await this.deps.audit.emit(stateRecord.participantId, EV.TESLA_SCOPE_POLICY_VIOLATION, { stage: "oauth_callback", reason: "scopes_undeterminable" });
      throw new TeslaOAuthError("SCOPE_POLICY_VIOLATION", "Granted Tesla scopes could not be verified; connection not stored", 502);
    }
    const verdict = evaluateGrantedScopes(granted);
    if (!verdict.ok) {
      await this.deps.audit.emit(stateRecord.participantId, EV.TESLA_SCOPE_POLICY_VIOLATION, {
        stage: "oauth_callback",
        reason: verdict.reason,
        offending: verdict.offending.join(" "),
      });
      throw new TeslaOAuthError("SCOPE_POLICY_VIOLATION", "Tesla granted scopes outside the enrollment policy; connection not stored", 502);
    }

    const existing = await this.deps.connectionStore.getConnection(stateRecord.participantId);
    const connectionId = existing?.connectionId ?? randomUUID();
    const initialGeneration = (existing?.tokenGeneration ?? 0) + 1;
    const [encryptedAccessToken, encryptedRefreshToken] = await this.sealPair(
      `${stateRecord.participantId}:${connectionId}`,
      initialGeneration,
      tokenParsed.data.access_token,
      tokenParsed.data.refresh_token,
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
      scopes: verdict.scopes,
      fleetApiBaseUrl: config.fleetApiBaseUrl,
      virtualKeyStatus: existing?.virtualKeyStatus === "paired" ? "paired" : "unpaired",
      linkedAt: nowIso,
      lastRefreshedAt: nowIso,
      revokedAt: null,
    });

    await this.deps.audit.emit(stateRecord.participantId, EV.TESLA_OAUTH_LINKED, {
      connectionId,
      generation: initialGeneration,
      scopeCount: verdict.scopes.length,
    });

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
      throw new TeslaOAuthError("TOKEN_REFRESH_REAUTH_REQUIRED", "Tesla connection requires participant re-authorization", 401);
    }

    const nowMs = this.now().getTime();
    if (!opts?.forceRefresh && conn.accessTokenExpiresAtMs - ACCESS_TOKEN_EXPIRY_SKEW_MS > nowMs) {
      return { accessToken: await this.openAccess(conn), tokenGeneration: conn.tokenGeneration, fleetApiBaseUrl: conn.fleetApiBaseUrl };
    }
    return this.refreshRotatingTokens(participantId, conn.tokenGeneration);
  }

  /**
   * Rotation-safe refresh-token exchange:
   *   1. Gate + HTTP flag checked first (denied => no lease, no decrypt, no network).
   *   2. Acquires a short-lived lease on `expectedGeneration` so concurrent workers never replay the same
   *      single-use Tesla refresh token.
   *   3. If another worker already rotated, re-reads the rotated generation instead of calling Tesla twice.
   *   4. Granted scopes are re-verified; any violation discards the new tokens and forces re-linking.
   *   5. Atomically replaces BOTH tokens under `expectedGeneration + 1`.
   *   6. 401 / `invalid_grant` / `login_required` (expired, revoked, cycled, password reset) => `reauth_required`.
   *      429 and 5xx/timeouts are transient and never mark the connection.
   */
  async refreshRotatingTokens(
    participantId: string,
    expectedGeneration?: number,
  ): Promise<{ accessToken: string; tokenGeneration: number; fleetApiBaseUrl: string }> {
    const fetchFn = this.assertExternalHttpApproved();

    const conn = await this.deps.connectionStore.getConnection(participantId);
    if (!conn || conn.status !== "active") {
      throw new TeslaOAuthError(
        conn?.status === "reauth_required" ? "TOKEN_REFRESH_REAUTH_REQUIRED" : "CONNECTION_NOT_FOUND",
        "Tesla connection is not active",
        401,
      );
    }

    const targetGen = expectedGeneration ?? conn.tokenGeneration;
    if (conn.tokenGeneration > targetGen) {
      return this.getValidAccessToken(participantId, { forceRefresh: false });
    }

    const acquired = await this.deps.connectionStore.tryAcquireRefreshLease({
      participantId,
      expectedGeneration: conn.tokenGeneration,
      nowMs: this.now().getTime(),
      leaseDurationMs: REFRESH_LEASE_DURATION_MS,
    });

    if (!acquired) {
      const latest = await this.deps.connectionStore.getConnection(participantId);
      if (latest && latest.status === "active" && latest.tokenGeneration > conn.tokenGeneration) {
        return { accessToken: await this.openAccess(latest), tokenGeneration: latest.tokenGeneration, fleetApiBaseUrl: latest.fleetApiBaseUrl };
      }
      throw new TeslaOAuthError("TOKEN_REFRESH_CONFLICT", "Concurrent Tesla token refresh in progress; retry shortly", 409);
    }

    const { clientId, clientSecret, config } = await this.deps.secrets.getAppCredentials();
    const subjectKey = `${conn.participantId}:${conn.connectionId}`;
    const currentRefreshToken = await openTokenEnvelope(
      conn.encryptedRefreshToken,
      { purpose: "vc-oauth-refresh-token", subjectId: subjectKey, manufacturer: "tesla", generation: conn.tokenGeneration },
      this.deps.keyProvider,
    );

    const upstream = await this.postTokenRequest(
      fetchFn,
      config.tokenUrl,
      new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: currentRefreshToken,
      }),
    );

    const errField = safeUpstreamError(upstream.body.error);
    if (upstream.status === 429) {
      await this.deps.audit.emit(participantId, EV.TESLA_OPERATION_RATE_LIMITED, { stage: "token_refresh" });
      throw new TeslaOAuthError("UPSTREAM_RATE_LIMITED", "Tesla rate limit reached; retry later", 503);
    }
    if (upstream.status === 401 || PERMANENT_REFRESH_ERRORS.has(errField)) {
      await this.deps.connectionStore.markReauthRequired(participantId, conn.tokenGeneration, this.now().toISOString());
      await this.deps.audit.emit(participantId, EV.TESLA_TOKEN_REFRESH_INVALID, {
        connectionId: conn.connectionId,
        failedGeneration: conn.tokenGeneration,
        upstreamError: errField === "unknown" ? `http_${upstream.status}` : errField,
      });
      throw new TeslaOAuthError("TOKEN_REFRESH_REAUTH_REQUIRED", "Tesla refresh token expired or revoked; participant must re-link", 401);
    }

    const parsed = teslaTokenResponseSchema.safeParse(upstream.body);
    if (upstream.status < 200 || upstream.status >= 300 || !parsed.success) {
      throw new TeslaOAuthError("TOKEN_EXCHANGE_FAILED", `Tesla token refresh failed with HTTP ${upstream.status}`, 502);
    }

    // Refresh must never widen (or silently change) the connection. Tesla has already rotated the refresh
    // token, so the old one cannot be kept: fail closed, discard the new tokens, force a re-link.
    const granted = determineGrantedScopes({ accessToken: parsed.data.access_token, responseScope: parsed.data.scope });
    const verdict = granted ? evaluateGrantedScopes(granted) : null;
    if (!granted || !verdict || !verdict.ok) {
      await this.deps.connectionStore.markReauthRequired(participantId, conn.tokenGeneration, this.now().toISOString());
      await this.deps.audit.emit(participantId, EV.TESLA_SCOPE_POLICY_VIOLATION, {
        stage: "token_refresh",
        reason: !granted ? "scopes_undeterminable" : verdict && !verdict.ok ? verdict.reason : "unknown",
        offending: verdict && !verdict.ok ? verdict.offending.join(" ") : "",
      });
      throw new TeslaOAuthError("SCOPE_POLICY_VIOLATION", "Tesla returned a token outside the enrollment policy; re-authorization required", 502);
    }

    const nextRefreshToken = parsed.data.refresh_token ?? currentRefreshToken;
    const newGeneration = conn.tokenGeneration + 1;
    const [encryptedAccessToken, encryptedRefreshToken] = await this.sealPair(subjectKey, newGeneration, parsed.data.access_token, nextRefreshToken);

    const nowDate = this.now();
    const committed = await this.deps.connectionStore.commitRotatedTokens({
      participantId,
      expectedGeneration: conn.tokenGeneration,
      newGeneration,
      encryptedAccessToken,
      encryptedRefreshToken,
      refreshTokenDigest: sha256Hex(nextRefreshToken),
      accessTokenExpiresAtMs: nowDate.getTime() + parsed.data.expires_in * 1000,
      scopes: verdict.scopes,
      refreshedAtIso: nowDate.toISOString(),
    });
    if (!committed) {
      throw new TeslaOAuthError("TOKEN_REFRESH_CONFLICT", "Token generation changed concurrently during refresh commit", 409);
    }

    await this.deps.audit.emit(participantId, EV.TESLA_TOKEN_REFRESHED, {
      connectionId: conn.connectionId,
      previousGeneration: conn.tokenGeneration,
      newGeneration,
      rotated: nextRefreshToken !== currentRefreshToken,
    });

    return { accessToken: parsed.data.access_token, tokenGeneration: newGeneration, fleetApiBaseUrl: conn.fleetApiBaseUrl };
  }

  async revokeParticipantConnection(participantId: string): Promise<void> {
    await this.deps.connectionStore.revokeConnection(participantId, this.now().toISOString());
    await this.deps.audit.emit(participantId, EV.TESLA_CONNECTION_REVOKED, { manufacturer: "tesla" });
  }
}
