import { createHash, createHmac, generateKeyPairSync } from "node:crypto";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import {
  TESLA_ALLOWED_ORIGIN,
  TESLA_FLEET_API_NA_BASE_URL,
  TESLA_OAUTH_REDIRECT_URI,
  TESLA_OAUTH_TOKEN_URL,
  TESLA_PARTNER_DOMAIN,
  TESLA_PUBLIC_KEY_URL,
  VC_SESSION_COOKIE,
  VC_TESLA_OAUTH_BINDING_COOKIE,
  buildTeslaVirtualKeyPairingUrl,
  readVehicleConnectFlags,
  teslaOAuthConfigSchema,
  teslaOAuthStartRequestSchema,
  validateSecp256r1PublicKeyPem,
} from "rapid-cortex-shared/vehicle-connect";
import {
  InMemoryTeslaConnectionStore,
  InMemoryTeslaOAuthStateStore,
  LocalSimulationDataKeyProvider,
  SecretsManagerTeslaSecretsProvider,
  TeslaOAuthService,
  TeslaPartnerService,
  buildCanonicalTeslaOAuthConfig,
  createTeslaAuditEmitter,
  createVehicleConnectTeslaHttpHandler,
  generateTeslaSecp256r1KeyPair,
  openTokenEnvelope,
  sealTokenEnvelope,
  verifyTeslaSecp256r1KeyPair,
  type TeslaSecretsProvider,
} from "../../vehicle-connect/index.js";
import { createPlatformAuditWriter } from "../../vehicle-connect/platform/audit/platformAuditWriter.js";
import { MemoryAuditSink } from "../../vehicle-connect/platform/testing/inMemory.js";
import { resolvePublicKeyResponse } from "../../../../vehicle-connect/app/.well-known/appspecific/com.tesla.3p.public-key.pem/route.js";
import { handleTeslaOAuthStart } from "../../../../vehicle-connect/lib/server/teslaOAuthStartHandler.js";
import { handleTeslaOAuthCallback } from "../../../../vehicle-connect/lib/server/teslaOAuthCallbackHandler.js";
import {
  DEFAULT_SCOPES,
  SIM_SECRET as TEST_SIM_MASTER_SECRET,
  accessTokenWithScopes,
  createTestSecretsProvider as createTestSecretsProviderBase,
  flagsFrom,
  gateContext,
  httpResponse,
  makeOAuthHarness,
  tokenResponse,
} from "./tesla-test-helpers.js";

function createTestSecretsProvider(): {
  provider: TeslaSecretsProvider;
  keyPair: ReturnType<typeof generateTeslaSecp256r1KeyPair>;
} {
  const keyPair = generateTeslaSecp256r1KeyPair("test-p256-key-1");
  const base = createTestSecretsProviderBase();
  const provider: TeslaSecretsProvider = {
    getAppCredentials: () => base.getAppCredentials(),
    async getPublicKeyPem() {
      return { kid: keyPair.kid, publicKeyPem: keyPair.publicKeyPem };
    },
    async getSigningKeyPair() {
      return { kid: keyPair.kid, publicKeyPem: keyPair.publicKeyPem, privateKeyPem: keyPair.privateKeyPem };
    },
  } as TeslaSecretsProvider;
  return { provider, keyPair };
}

function mintParticipantCookie(claims: Record<string, unknown>, secret = "test-vc-session-signing-secret-32chars"): string {
  const payloadB64 = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(payloadB64, "utf8").digest("hex");
  return `${payloadB64}.${sig}`;
}

describe("Vehicle Connect — Tesla Fleet API Registration & Security Architecture", () => {
  it("validates proposed Tesla Developer Portal URLs and rejects cross-origin mismatches", () => {
    expect(TESLA_ALLOWED_ORIGIN).toBe("https://connect.nexcortiq.us");
    expect(TESLA_OAUTH_REDIRECT_URI).toBe("https://connect.nexcortiq.us/api/auth/tesla/callback");
    expect(TESLA_FLEET_API_NA_BASE_URL).toBe("https://fleet-api.prd.na.vn.cloud.tesla.com");
    expect(TESLA_PUBLIC_KEY_URL).toBe(
      "https://connect.nexcortiq.us/.well-known/appspecific/com.tesla.3p.public-key.pem",
    );

    const canonical = buildCanonicalTeslaOAuthConfig();
    expect(teslaOAuthConfigSchema.safeParse(canonical).success).toBe(true);

    // Redirect URI on wrong host must fail schema validation
    expect(
      teslaOAuthConfigSchema.safeParse({
        ...canonical,
        redirectUri: "https://app.rapidcortex.us/api/auth/tesla/callback",
      }).success,
    ).toBe(false);

    // Open-redirect attempts in returnPath must fail schema validation
    expect(
      teslaOAuthStartRequestSchema.safeParse({ returnPath: "//evil.example/steal" }).success,
    ).toBe(false);
    expect(
      teslaOAuthStartRequestSchema.safeParse({ returnPath: "https://evil.example" }).success,
    ).toBe(false);
    expect(
      teslaOAuthStartRequestSchema.safeParse({ returnPath: "/vehicles/connect/tesla" }).success,
    ).toBe(true);
  });

  it("generates EC secp256r1 (prime256v1) key pairs and rejects private keys, placeholders, or wrong curves", async () => {
    const generated = generateTeslaSecp256r1KeyPair("key-2026-p256");
    expect(generated.curve).toBe("prime256v1");
    expect(generated.publicKeyPem).toContain("-----BEGIN PUBLIC KEY-----");
    expect(generated.publicKeyPem).not.toContain("PRIVATE KEY");
    expect(verifyTeslaSecp256r1KeyPair(generated.publicKeyPem, generated.privateKeyPem).valid).toBe(
      true,
    );

    const validCheck = validateSecp256r1PublicKeyPem(generated.publicKeyPem);
    expect(validCheck.valid).toBe(true);

    // Must reject private key PEMs immediately
    expect(validateSecp256r1PublicKeyPem(generated.privateKeyPem).valid).toBe(false);

    // Must reject P-384 (secp384r1) public keys
    const p384 = generateKeyPairSync("ec", {
      namedCurve: "secp384r1",
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    expect(validateSecp256r1PublicKeyPem(p384.publicKey).valid).toBe(false);

    // SecretsManagerTeslaSecretsProvider must reject UNINITIALIZED_* sentinel values
    const uninitializedSm = new SecretsManagerTeslaSecretsProvider({
      oauthSecretArn: "arn:aws:secretsmanager:us-east-1:158961537080:secret:vc-oauth",
      ecKeyPairSecretArn: "arn:aws:secretsmanager:us-east-1:158961537080:secret:vc-keypair",
      readJsonSecret: async () =>
        ({
          clientId: "UNINITIALIZED_TESLA_CLIENT_ID",
          clientSecret: "UNINITIALIZED_TESLA_CLIENT_SECRET",
          activeKid: "UNINITIALIZED_KEY_ID",
        }) as never,
    });
    await expect(uninitializedSm.getAppCredentials()).rejects.toThrow(/uninitialized/i);
    await expect(uninitializedSm.getPublicKeyPem()).rejects.toThrow(/uninitialized/i);
  });

  it("seals tokens with AES-256-GCM + KMS AAD and blocks cross-participant or generation swaps", async () => {
    const keyProvider = new LocalSimulationDataKeyProvider(TEST_SIM_MASTER_SECRET);
    const envelope = await sealTokenEnvelope(
      "rt_secret_tesla_token_v1",
      {
        purpose: "vc-oauth-refresh-token",
        subjectId: "part-111:conn-aaa",
        manufacturer: "tesla",
        generation: 1,
      },
      keyProvider,
    );

    expect(envelope).not.toContain("rt_secret_tesla_token_v1");

    const opened = await openTokenEnvelope(
      envelope,
      {
        purpose: "vc-oauth-refresh-token",
        subjectId: "part-111:conn-aaa",
        manufacturer: "tesla",
        generation: 1,
      },
      keyProvider,
    );
    expect(opened).toBe("rt_secret_tesla_token_v1");

    // Cross-participant substitution must fail GCM authentication
    await expect(
      openTokenEnvelope(
        envelope,
        {
          purpose: "vc-oauth-refresh-token",
          subjectId: "part-222:conn-bbb",
          manufacturer: "tesla",
          generation: 1,
        },
        keyProvider,
      ),
    ).rejects.toThrow();

    // Generation rollback must fail GCM authentication
    await expect(
      openTokenEnvelope(
        envelope,
        {
          purpose: "vc-oauth-refresh-token",
          subjectId: "part-111:conn-aaa",
          manufacturer: "tesla",
          generation: 2,
        },
        keyProvider,
      ),
    ).rejects.toThrow();
  });


  it("defaults all Vehicle Connect and Tesla flags strictly to false and blocks unapproved external HTTP", async () => {
    const defaults = readVehicleConnectFlags({});
    expect(Object.values(defaults).every((v) => v === false)).toBe(true);

    // OAuth enabled, but TESLA_LIVE_HTTP_ENABLED remains false -> callback must NOT call fetch.
    const h = makeOAuthHarness({ flags: flagsFrom({}, ["TESLA_LIVE_HTTP_ENABLED"]) });
    const s = await h.start();
    await expect(
      h.service.handleOAuthCallback({ query: { code: "auth_code_1234567890", state: s.state }, browserBindingCookieValue: s.cookie }),
    ).rejects.toMatchObject({ code: "EXTERNAL_HTTP_DISABLED" });
    expect(h.fetchMock).not.toHaveBeenCalled();
  });

  it("enforces step-up auth, PKCE S256, single-use state + cookie binding, server-side exchange, and refresh-token rotation", async () => {
    let capturedCodeChallenge = "";
    const fetchImpl = async (_url: string | URL, init?: RequestInit) => {
      const body = new URLSearchParams(String(init?.body ?? ""));
      if (body.get("grant_type") === "authorization_code") {
        const verifier = body.get("code_verifier") ?? "";
        expect(createHash("sha256").update(verifier, "ascii").digest("base64url")).toBe(capturedCodeChallenge);
        expect(body.get("redirect_uri")).toBe(TESLA_OAUTH_REDIRECT_URI);
        expect(body.get("audience")).toBe(TESLA_FLEET_API_NA_BASE_URL);
        expect(body.get("client_secret")).toBe("tesla-client-secret-test-67890");
        return tokenResponse({ access: accessTokenWithScopes(DEFAULT_SCOPES, { n: 1 }), refresh: "rt_gen1_tesla" });
      }
      if (body.get("grant_type") === "refresh_token") {
        if (body.get("refresh_token") === "rt_gen1_tesla") {
          return tokenResponse({ access: accessTokenWithScopes(DEFAULT_SCOPES, { n: 2 }), refresh: "rt_gen2_tesla_rotated" });
        }
        return httpResponse(400, { error: "invalid_grant" });
      }
      throw new Error("unexpected grant_type");
    };
    const h = makeOAuthHarness({ fetchImpl });
    const id = "participant-77777777";

    // 1. Stale step-up (> 10 min old) must be rejected (ADR-VC-001).
    await expect(
      h.service.startOAuthLinking({ participantId: id, authTimeEpochSeconds: Math.floor(NOW_MS() / 1000) - 900 }),
    ).rejects.toMatchObject({ code: "REAUTH_REQUIRED", statusCode: 401 });

    // 2. Wrong cookie binding burns the state and is rejected.
    const wrong = await h.start(id);
    await expect(
      h.service.handleOAuthCallback({ query: { code: "valid_authorization_code_123", state: wrong.state }, browserBindingCookieValue: "wrong-cookie-binding-value-attacker-session" }),
    ).rejects.toMatchObject({ code: "INVALID_OR_EXPIRED_STATE" });

    // 3. Legitimate flow exchanges the code server-side.
    const good = await h.start(id);
    expect(good.url.origin + good.url.pathname).toBe("https://auth.tesla.com/oauth2/v3/authorize");
    expect(good.url.searchParams.get("redirect_uri")).toBe(TESLA_OAUTH_REDIRECT_URI);
    expect(good.url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(good.url.searchParams.get("require_requested_scopes")).toBe("true");
    capturedCodeChallenge = good.url.searchParams.get("code_challenge")!;
    const cb = await h.service.handleOAuthCallback({ query: { code: "valid_authorization_code_123", state: good.state }, browserBindingCookieValue: good.cookie });
    expect(cb.participantId).toBe(id);
    expect(cb.virtualKeyPairingRecommended).toBe(true);

    // 4. Replaying the same state fails and makes no further network call.
    const callsBeforeReplay = h.fetchMock.mock.calls.length;
    await expect(
      h.service.handleOAuthCallback({ query: { code: "valid_authorization_code_123", state: good.state }, browserBindingCookieValue: good.cookie }),
    ).rejects.toMatchObject({ code: "INVALID_OR_EXPIRED_STATE" });
    expect(h.fetchMock.mock.calls.length).toBe(callsBeforeReplay);

    // 5. Generation 1 token is served without refresh.
    const gen1 = await h.service.getValidAccessToken(id);
    expect(gen1.tokenGeneration).toBe(1);
    expect(h.fetchMock).toHaveBeenCalledTimes(1);

    // 6. Past expiry -> rotation to generation 2.
    h.setNow(new Date("2026-11-29T23:05:00Z"));
    const gen2 = await h.service.getValidAccessToken(id);
    expect(gen2.tokenGeneration).toBe(2);
    expect(h.fetchMock).toHaveBeenCalledTimes(2);

    // 7. invalid_grant -> reauth_required.
    h.setNow(new Date("2026-11-30T00:15:00Z"));
    await expect(h.service.getValidAccessToken(id)).rejects.toMatchObject({ code: "TOKEN_REFRESH_REAUTH_REQUIRED" });
    // (rt_gen2 is unknown to the mock -> invalid_grant)
    expect((await h.connectionStore.getConnection(id))?.status).toBe("reauth_required");
  });

  it("prepares partner account registration (`POST /api/1/partner_accounts`) and Virtual Key pairing", async () => {
    const { provider, keyPair } = createTestSecretsProvider();
    const connectionStore = new InMemoryTeslaConnectionStore();
    const audit = createTeslaAuditEmitter(createPlatformAuditWriter({ platformSink: new MemoryAuditSink() }));
    const calls: string[] = [];

    const partnerFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url === TESLA_PUBLIC_KEY_URL) return { ...httpResponse(200, keyPair.publicKeyPem), text: async () => keyPair.publicKeyPem };
      if (url === TESLA_OAUTH_TOKEN_URL) {
        const form = new URLSearchParams(String(init?.body ?? ""));
        expect(form.get("grant_type")).toBe("client_credentials");
        expect(form.get("audience")).toBe(TESLA_FLEET_API_NA_BASE_URL);
        return httpResponse(200, { access_token: "partner_client_credentials_jwt", expires_in: 3600, token_type: "Bearer" });
      }
      if (url === `${TESLA_FLEET_API_NA_BASE_URL}/api/1/partner_accounts`) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { domain?: string };
        expect(body.domain).toBe(TESLA_PARTNER_DOMAIN);
        return httpResponse(200, { response: { domain: TESLA_PARTNER_DOMAIN, public_key: keyPair.publicKeyPem } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const partnerService = new TeslaPartnerService({
      secrets: provider,
      connectionStore,
      audit,
      getGateContext: () => gateContext(),
      fetchImpl: partnerFetch,
    });

    const readiness = await partnerService.evaluateReadiness();
    expect(readiness.readyForLiveRegistration).toBe(true);
    expect(readiness.virtualKeyPairingUrl).toBe("https://tesla.com/_ak/connect.nexcortiq.us");

    const regResult = await partnerService.registerPartnerAccount({ operatorId: "rcsuperadmin:founder-1" });
    expect(regResult.domain).toBe("connect.nexcortiq.us");
    expect(calls).toEqual([`GET ${TESLA_PUBLIC_KEY_URL}`, `POST ${TESLA_OAUTH_TOKEN_URL}`, `POST ${TESLA_FLEET_API_NA_BASE_URL}/api/1/partner_accounts`]);

    const keyProvider = new LocalSimulationDataKeyProvider(TEST_SIM_MASTER_SECRET);
    const dummyEnv = await sealTokenEnvelope("tok", { purpose: "vc-oauth-access-token", subjectId: "part-vk:conn-vk", manufacturer: "tesla", generation: 1 }, keyProvider);
    await connectionStore.upsertInitialConnection({
      connectionId: "conn-vk",
      participantId: "part-vk",
      manufacturer: "tesla",
      status: "active",
      tokenGeneration: 1,
      encryptedAccessToken: dummyEnv,
      encryptedRefreshToken: dummyEnv,
      refreshTokenDigest: "abc",
      accessTokenExpiresAtMs: Date.now() + 3600_000,
      scopes: ["openid", "vehicle_device_data"],
      fleetApiBaseUrl: TESLA_FLEET_API_NA_BASE_URL,
      virtualKeyStatus: "unpaired",
      linkedAt: new Date().toISOString(),
      lastRefreshedAt: new Date().toISOString(),
      revokedAt: null,
    });
    const vk = await partnerService.initiateVirtualKeyPairing("part-vk");
    expect(vk.pairingUrl).toBe(buildTeslaVirtualKeyPairingUrl("connect.nexcortiq.us"));
    expect((await connectionStore.getConnection("part-vk"))?.virtualKeyStatus).toBe("pairing_initiated");
  });

  it("partner registration makes ZERO requests while live HTTP, the gate, or a production approval is missing", async () => {
    const { provider } = createTestSecretsProvider();
    const audit = createTeslaAuditEmitter(createPlatformAuditWriter({ platformSink: new MemoryAuditSink() }));
    const spy = vi.fn();
    const cases = [
      gateContext({ flags: flagsFrom({}, ["TESLA_LIVE_HTTP_ENABLED"]) }),
      gateContext({ flags: flagsFrom({}, ["VEHICLE_CONNECT_TESLA_PUBLIC_KEY_ENABLED"]) }),
      gateContext({ killSwitches: { global: true } }),
      gateContext({ killSwitches: { manufacturers: { tesla: true } } }),
      // dev IS live production: needs a human-issued production approval reference.
      gateContext({ deploymentStage: "dev" }),
      gateContext({ deploymentStage: "prod", productionApprovalId: "approved" }),
    ];
    for (const ctx of cases) {
      const svc = new TeslaPartnerService({ secrets: provider, connectionStore: new InMemoryTeslaConnectionStore(), audit, getGateContext: () => ctx, fetchImpl: spy });
      await expect(svc.registerPartnerAccount({ operatorId: "rcsuperadmin:founder-1", verifyHostedPublicKeyFirst: false })).rejects.toThrow(/Refusing/);
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it("verifies apps/vehicle-connect Route Handlers (.well-known PEM, /api/auth/tesla/start, /api/auth/tesla/callback)", async () => {
    const { provider, keyPair } = createTestSecretsProvider();
    const keyProvider = new LocalSimulationDataKeyProvider(TEST_SIM_MASTER_SECRET);
    const stateStore = new InMemoryTeslaOAuthStateStore();
    const connectionStore = new InMemoryTeslaConnectionStore();
    const audit = createTeslaAuditEmitter(createPlatformAuditWriter({ platformSink: new MemoryAuditSink() }));
    const bffHmacSecret = "bff-internal-hmac-secret-test-value-64chars";

    const oauthService = new TeslaOAuthService({
      secrets: provider,
      keyProvider,
      stateStore,
      connectionStore,
      audit,
      getGateContext: () => gateContext(),
      fetchImpl: async () => tokenResponse({ access: accessTokenWithScopes(DEFAULT_SCOPES), refresh: "rt_from_route_test" }),
    });
    const partnerService = new TeslaPartnerService({
      secrets: provider,
      connectionStore,
      audit,
      getGateContext: () => gateContext({ flags: flagsFrom({}, ["TESLA_LIVE_HTTP_ENABLED"]) }),
    });

    const lambdaHandler = createVehicleConnectTeslaHttpHandler({
      oauthService,
      partnerService,
      secrets: provider,
      getBffHmacSecret: async () => bffHmacSecret,
      getGateContext: () => gateContext(),
    });

    const bridgeFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const res = await lambdaHandler({
        version: "2.0",
        routeKey: "$default",
        rawPath: url.pathname,
        rawQueryString: url.searchParams.toString(),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        requestContext: {
          http: {
            method: init?.method ?? "GET",
            path: url.pathname,
            protocol: "HTTP/1.1",
            sourceIp: "127.0.0.1",
            userAgent: "vitest",
          },
        } as never,
        body: typeof init?.body === "string" ? init.body : undefined,
        isBase64Encoded: false,
      });
      const obj = typeof res === "string" ? { statusCode: 200, body: res } : res;
      return new Response(obj.body ?? "", {
        status: obj.statusCode ?? 200,
        headers: obj.headers as Record<string, string>,
      });
    };

    const routeEnv: Record<string, string> = {
      DEPLOYMENT_STAGE: "staging",
      VC_PORTAL_ORIGIN: "https://connect.nexcortiq.us",
      VC_INTERNAL_API_BASE_URL: "https://internal-vc-api.local",
      VC_BFF_HMAC_SECRET: bffHmacSecret,
      VC_SESSION_SIGNING_SECRET: "test-vc-session-signing-secret-32chars",
      VC_PARTICIPANT_USER_POOL_ID: "us-east-1_VcPartPool99",
      VEHICLE_CONNECT_ENABLED: "true",
      VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED: "true",
      VEHICLE_CONNECT_REGISTRATION_ENABLED: "true",
      VEHICLE_CONNECT_TESLA_ENABLED: "true",
      VEHICLE_CONNECT_TESLA_OAUTH_LINKING_ENABLED: "true",
      VEHICLE_CONNECT_TESLA_PUBLIC_KEY_ENABLED: "true",
    };

    // A. `.well-known` returns 404 when disabled, 200 SPKI PEM when enabled, and 503 if private key injected
    const pkDisabled = await resolvePublicKeyResponse("GET", {
      env: { ...routeEnv, VEHICLE_CONNECT_TESLA_PUBLIC_KEY_ENABLED: "false" },
      fetchImpl: bridgeFetch,
    });
    expect(pkDisabled.status).toBe(404);

    const pkEnabled = await resolvePublicKeyResponse("GET", {
      env: routeEnv,
      fetchImpl: bridgeFetch,
    });
    expect(pkEnabled.status).toBe(200);
    expect(pkEnabled.headers.get("content-type")).toContain("application/x-pem-file");
    expect(await pkEnabled.text()).toBe(keyPair.publicKeyPem);

    const pkPrivateRejected = await resolvePublicKeyResponse("GET", {
      env: { ...routeEnv, TESLA_PUBLIC_KEY_PEM: keyPair.privateKeyPem },
      fetchImpl: bridgeFetch,
    });
    expect(pkPrivateRejected.status).toBe(503);

    // B. `/api/auth/tesla/start` MUST reject PSAP Cognito pool (`us-east-1_0z6tA6WBs`) tokens!
    const nowSec = Math.floor(Date.now() / 1000);
    const forbiddenPsapCookie = mintParticipantCookie({
      sub: "dispatcher-user-1",
      iss: "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_0z6tA6WBs",
      auth_time: nowSec - 10,
      exp: nowSec + 3600,
    });
    const psapReq = new NextRequest("https://connect.nexcortiq.us/api/auth/tesla/start", {
      method: "POST",
      headers: {
        origin: "https://connect.nexcortiq.us",
        cookie: `${VC_SESSION_COOKIE}=${forbiddenPsapCookie}`,
      },
    });
    const psapStartRes = await handleTeslaOAuthStart(psapReq, {
      env: routeEnv,
      fetchImpl: bridgeFetch,
    });
    expect(psapStartRes.status).toBe(401);

    // C. Legitimate Vehicle Connect participant starts OAuth & completes `/api/auth/tesla/callback`
    const validVcCookie = mintParticipantCookie({
      sub: "vc-participant-99999",
      iss: "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_VcPartPool99",
      auth_time: nowSec - 15,
      exp: nowSec + 3600,
    });
    const startReq = new NextRequest("https://connect.nexcortiq.us/api/auth/tesla/start", {
      method: "POST",
      headers: {
        origin: "https://connect.nexcortiq.us",
        "content-type": "application/json",
        cookie: `${VC_SESSION_COOKIE}=${validVcCookie}`,
      },
      body: JSON.stringify({ returnPath: "/vehicles/connect/tesla" }),
    });
    const startRes = await handleTeslaOAuthStart(startReq, {
      env: routeEnv,
      fetchImpl: bridgeFetch,
    });
    expect(startRes.status).toBe(200);
    const bindingCookie = startRes.cookies.get(VC_TESLA_OAUTH_BINDING_COOKIE)?.value;
    expect(bindingCookie).toBeTruthy();

    const { authorizeUrl } = (await startRes.json()) as { authorizeUrl: string };
    const stateFromStart = new URL(authorizeUrl).searchParams.get("state")!;

    // Simulate cross-site top-level GET redirect from `https://auth.tesla.com` (no `__Host-vc_session` sent because SameSite=Strict!)
    const cbUrl = new URL(TESLA_OAUTH_REDIRECT_URI);
    cbUrl.searchParams.set("code", "tesla_auth_code_callback_987654");
    cbUrl.searchParams.set("state", stateFromStart);

    const callbackReq = new NextRequest(cbUrl.toString(), {
      method: "GET",
      headers: {
        cookie: `${VC_TESLA_OAUTH_BINDING_COOKIE}=${bindingCookie}`,
      },
    });
    const callbackRes = await handleTeslaOAuthCallback(callbackReq, {
      env: routeEnv,
      fetchImpl: bridgeFetch,
    });

    expect(callbackRes.status).toBe(303);
    expect(callbackRes.headers.get("location")).toBe(
      "https://connect.nexcortiq.us/vehicles/connect/tesla?status=linked&pairKey=recommended",
    );
    expect(callbackRes.headers.get("cache-control")).toContain("no-store");
    expect(callbackRes.headers.get("referrer-policy")).toBe("no-referrer");
    expect(callbackRes.cookies.get(VC_TESLA_OAUTH_BINDING_COOKIE)?.value).toBe("");
  });
});

function NOW_MS(): number {
  return new Date("2026-11-29T22:00:00.000Z").getTime();
}
