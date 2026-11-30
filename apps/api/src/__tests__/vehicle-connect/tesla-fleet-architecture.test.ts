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
  manufacturerApprovalRecordSchema,
  readVehicleConnectEnvFlags,
  resolveVehicleConnectGate,
  teslaOAuthConfigSchema,
  teslaOAuthStartRequestSchema,
  validateSecp256r1PublicKeyPem,
  type ManufacturerApprovalRecord,
  type VehicleConnectGateContext,
} from "rapid-cortex-shared/vehicle-connect";
import {
  DEFAULT_TESLA_CAPABILITY_STATES,
  InMemoryTeslaConnectionStore,
  InMemoryTeslaOAuthStateStore,
  InMemoryVehicleConnectPlatformAuditSink,
  LocalSimulationDataKeyProvider,
  SecretsManagerTeslaSecretsProvider,
  TeslaOAuthService,
  TeslaPartnerService,
  TeslaVehicleAdapter,
  buildCanonicalTeslaOAuthConfig,
  createVehicleConnectTeslaHttpHandler,
  generateTeslaSecp256r1KeyPair,
  openTokenEnvelope,
  sealTokenEnvelope,
  verifyTeslaSecp256r1KeyPair,
  type TeslaSecretsProvider,
} from "../../vehicle-connect/index.js";
import { resolvePublicKeyResponse } from "../../../../vehicle-connect/app/.well-known/appspecific/com.tesla.3p.public-key.pem/route.js";
import { handleTeslaOAuthStart } from "../../../../vehicle-connect/app/api/auth/tesla/start/route.js";
import { handleTeslaOAuthCallback } from "../../../../vehicle-connect/app/api/auth/tesla/callback/route.js";

const TEST_SIM_MASTER_SECRET = "test-local-simulation-master-secret-32chars-min";

function createTestSecretsProvider(): {
  provider: TeslaSecretsProvider;
  keyPair: ReturnType<typeof generateTeslaSecp256r1KeyPair>;
} {
  const keyPair = generateTeslaSecp256r1KeyPair("test-p256-key-1");
  const config = buildCanonicalTeslaOAuthConfig();
  const provider: TeslaSecretsProvider = {
    async getAppCredentials() {
      return {
        clientId: "tesla-client-id-test-12345",
        clientSecret: "tesla-client-secret-test-67890",
        config,
      };
    },
    async getPublicKeyPem() {
      return { kid: keyPair.kid, publicKeyPem: keyPair.publicKeyPem };
    },
    async getSigningKeyPair() {
      return {
        kid: keyPair.kid,
        publicKeyPem: keyPair.publicKeyPem,
        privateKeyPem: keyPair.privateKeyPem,
      };
    },
  };
  return { provider, keyPair };
}

function makeOAuthEnabledGateContext(
  overrides: Partial<VehicleConnectGateContext["envFlags"]> = {},
): VehicleConnectGateContext {
  const baseFlags = readVehicleConnectEnvFlags({
    VEHICLE_CONNECT_ENABLED: "true",
    VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED: "true",
    VEHICLE_CONNECT_TESLA_ENABLED: "true",
    VEHICLE_CONNECT_TESLA_OAUTH_LINKING_ENABLED: "true",
    VEHICLE_CONNECT_TESLA_PUBLIC_KEY_ENABLED: "true",
  });
  return {
    deploymentStage: "staging",
    envFlags: { ...baseFlags, ...overrides },
    manufacturer: "tesla",
  };
}

function mintParticipantCookie(
  claims: Record<string, unknown>,
  secret = "test-vc-session-signing-secret-32chars",
): string {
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
    const defaults = readVehicleConnectEnvFlags({});
    expect(Object.values(defaults).every((v) => v === false)).toBe(true);

    const { provider } = createTestSecretsProvider();
    const keyProvider = new LocalSimulationDataKeyProvider(TEST_SIM_MASTER_SECRET);
    const stateStore = new InMemoryTeslaOAuthStateStore();
    const connectionStore = new InMemoryTeslaConnectionStore();
    const auditSink = new InMemoryVehicleConnectPlatformAuditSink();
    const spyFetch = vi.fn();

    // OAuth enabled, but `teslaLiveHttpEnabled` remains false -> callback must NOT call fetch!
    const oauthService = new TeslaOAuthService({
      secrets: provider,
      keyProvider,
      stateStore,
      connectionStore,
      auditSink,
      getGateContext: () => makeOAuthEnabledGateContext({ teslaLiveHttpEnabled: false }),
      fetchImpl: spyFetch,
      now: () => new Date("2026-11-29T22:00:00Z"),
    });

    const authTime = Math.floor(new Date("2026-11-29T21:58:00Z").getTime() / 1000);
    const started = await oauthService.startOAuthLinking({
      participantId: "participant-alpha-01",
      authTimeEpochSeconds: authTime,
    });
    const stateParam = new URL(started.authorizeUrl).searchParams.get("state")!;

    await expect(
      oauthService.handleOAuthCallback({
        query: { code: "auth_code_1234567890", state: stateParam },
        browserBindingCookieValue: started.browserBindingCookieValue,
      }),
    ).rejects.toMatchObject({ code: "EXTERNAL_HTTP_DISABLED" });

    expect(spyFetch).not.toHaveBeenCalled();
  });

  it("enforces step-up auth, PKCE S256, single-use state + cookie binding, server-side exchange, and refresh-token rotation", async () => {
    const { provider } = createTestSecretsProvider();
    const keyProvider = new LocalSimulationDataKeyProvider(TEST_SIM_MASTER_SECRET);
    const stateStore = new InMemoryTeslaOAuthStateStore();
    const connectionStore = new InMemoryTeslaConnectionStore();
    const auditSink = new InMemoryVehicleConnectPlatformAuditSink();
    let currentTime = new Date("2026-11-29T22:00:00Z");

    let capturedCodeChallenge = "";
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const bodyParams = new URLSearchParams(String(init?.body ?? ""));
      const grantType = bodyParams.get("grant_type");

      if (grantType === "authorization_code") {
        const verifier = bodyParams.get("code_verifier") ?? "";
        const recomputedChallenge = createHash("sha256")
          .update(verifier, "ascii")
          .digest("base64url");
        expect(recomputedChallenge).toBe(capturedCodeChallenge);
        expect(bodyParams.get("redirect_uri")).toBe(TESLA_OAUTH_REDIRECT_URI);
        expect(bodyParams.get("audience")).toBe(TESLA_FLEET_API_NA_BASE_URL);
        expect(bodyParams.get("client_secret")).toBe("tesla-client-secret-test-67890");

        return {
          ok: true,
          status: 200,
          async json() {
            return {
              access_token: "at_gen1_tesla",
              refresh_token: "rt_gen1_tesla",
              expires_in: 3600,
              token_type: "Bearer",
              scope: "openid offline_access vehicle_device_data vehicle_location",
            };
          },
          async text() {
            return "";
          },
        };
      }

      if (grantType === "refresh_token") {
        const usedRt = bodyParams.get("refresh_token");
        if (usedRt === "rt_gen1_tesla") {
          return {
            ok: true,
            status: 200,
            async json() {
              return {
                access_token: "at_gen2_tesla_rotated",
                refresh_token: "rt_gen2_tesla_rotated",
                expires_in: 3600,
                token_type: "Bearer",
              };
            },
            async text() {
              return "";
            },
          };
        }
        return {
          ok: false,
          status: 400,
          async json() {
            return { error: "invalid_grant" };
          },
          async text() {
            return "";
          },
        };
      }

      throw new Error(`Unexpected grant_type: ${grantType}`);
    });

    const oauthService = new TeslaOAuthService({
      secrets: provider,
      keyProvider,
      stateStore,
      connectionStore,
      auditSink,
      getGateContext: () => makeOAuthEnabledGateContext({ teslaLiveHttpEnabled: true }),
      fetchImpl: fetchMock,
      now: () => currentTime,
    });

    // 1. Stale step-up (> 10 min old) must be rejected (`ADR-VC-001`)
    const staleAuthSec = Math.floor(currentTime.getTime() / 1000) - 900;
    await expect(
      oauthService.startOAuthLinking({
        participantId: "participant-77777777",
        authTimeEpochSeconds: staleAuthSec,
      }),
    ).rejects.toMatchObject({ code: "REAUTH_REQUIRED", statusCode: 401 });

    // 2. Fresh step-up succeeds (start #1 used to prove wrong cookie binding burns/rejects state)
    const freshAuthSec = Math.floor(currentTime.getTime() / 1000) - 60;
    const wrongCookieAttempt = await oauthService.startOAuthLinking({
      participantId: "participant-77777777",
      authTimeEpochSeconds: freshAuthSec,
    });
    const wrongAttemptState = new URL(wrongCookieAttempt.authorizeUrl).searchParams.get("state")!;

    await expect(
      oauthService.handleOAuthCallback({
        query: { code: "valid_authorization_code_123", state: wrongAttemptState },
        browserBindingCookieValue: "wrong-cookie-binding-value-attacker-session",
      }),
    ).rejects.toMatchObject({ code: "INVALID_OR_EXPIRED_STATE" });

    // 3. Fresh legitimate OAuth start + callback succeeds and exchanges code server-side
    const startRes = await oauthService.startOAuthLinking({
      participantId: "participant-77777777",
      authTimeEpochSeconds: freshAuthSec,
    });
    const authUrl = new URL(startRes.authorizeUrl);
    expect(authUrl.origin + authUrl.pathname).toBe("https://auth.tesla.com/oauth2/v3/authorize");
    expect(authUrl.searchParams.get("redirect_uri")).toBe(TESLA_OAUTH_REDIRECT_URI);
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    capturedCodeChallenge = authUrl.searchParams.get("code_challenge")!;
    const rawState = authUrl.searchParams.get("state")!;

    const callbackRes = await oauthService.handleOAuthCallback({
      query: { code: "valid_authorization_code_123", state: rawState },
      browserBindingCookieValue: startRes.browserBindingCookieValue,
    });
    expect(callbackRes.participantId).toBe("participant-77777777");
    expect(callbackRes.virtualKeyPairingRecommended).toBe(true);

    // 4. Replaying the exact same `state` a second time MUST fail
    await expect(
      oauthService.handleOAuthCallback({
        query: { code: "valid_authorization_code_123", state: rawState },
        browserBindingCookieValue: startRes.browserBindingCookieValue,
      }),
    ).rejects.toMatchObject({ code: "INVALID_OR_EXPIRED_STATE" });

    // 5. Access token is valid at generation 1 without hitting refresh
    const validGen1 = await oauthService.getValidAccessToken("participant-77777777");
    expect(validGen1.accessToken).toBe("at_gen1_tesla");
    expect(validGen1.tokenGeneration).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 6. Advance clock past 1-hour access-token expiry -> rotates refresh_token to generation 2
    currentTime = new Date("2026-11-29T23:05:00Z");
    const rotatedGen2 = await oauthService.getValidAccessToken("participant-77777777");
    expect(rotatedGen2.accessToken).toBe("at_gen2_tesla_rotated");
    expect(rotatedGen2.tokenGeneration).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // 7. Next refresh receives `invalid_grant` -> marks `reauth_required`
    currentTime = new Date("2026-11-30T00:15:00Z");
    await expect(
      oauthService.getValidAccessToken("participant-77777777"),
    ).rejects.toMatchObject({ code: "TOKEN_REFRESH_REAUTH_REQUIRED" });

    const connAfterInvalidGrant = await connectionStore.getConnection("participant-77777777");
    expect(connAfterInvalidGrant?.status).toBe("reauth_required");
  });

  it("prepares partner account registration (`POST /api/1/partner_accounts`) and Virtual Key pairing", async () => {
    const { provider, keyPair } = createTestSecretsProvider();
    const connectionStore = new InMemoryTeslaConnectionStore();
    const auditSink = new InMemoryVehicleConnectPlatformAuditSink();
    const calls: string[] = [];

    const partnerFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);

      if (url === TESLA_PUBLIC_KEY_URL) {
        return {
          ok: true,
          status: 200,
          async text() {
            return keyPair.publicKeyPem;
          },
          async json() {
            return {};
          },
        };
      }
      if (url === TESLA_OAUTH_TOKEN_URL) {
        const form = new URLSearchParams(String(init?.body ?? ""));
        expect(form.get("grant_type")).toBe("client_credentials");
        expect(form.get("audience")).toBe(TESLA_FLEET_API_NA_BASE_URL);
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              access_token: "partner_client_credentials_jwt",
              expires_in: 3600,
              token_type: "Bearer",
            };
          },
          async text() {
            return "";
          },
        };
      }
      if (url === `${TESLA_FLEET_API_NA_BASE_URL}/api/1/partner_accounts`) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { domain?: string };
        expect(body.domain).toBe(TESLA_PARTNER_DOMAIN);
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              response: {
                domain: TESLA_PARTNER_DOMAIN,
                public_key: keyPair.publicKeyPem,
              },
            };
          },
          async text() {
            return "";
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const partnerService = new TeslaPartnerService({
      secrets: provider,
      connectionStore,
      auditSink,
      getGateContext: () => makeOAuthEnabledGateContext({ teslaLiveHttpEnabled: true }),
      fetchImpl: partnerFetch,
    });

    const readiness = await partnerService.evaluateReadiness();
    expect(readiness.readyForLiveRegistration).toBe(true);
    expect(readiness.virtualKeyPairingUrl).toBe("https://tesla.com/_ak/connect.nexcortiq.us");

    const regResult = await partnerService.registerPartnerAccount({
      operatorId: "rcsuperadmin:founder-1",
    });
    expect(regResult.domain).toBe("connect.nexcortiq.us");
    expect(calls).toEqual([
      `GET ${TESLA_PUBLIC_KEY_URL}`,
      `POST ${TESLA_OAUTH_TOKEN_URL}`,
      `POST ${TESLA_FLEET_API_NA_BASE_URL}/api/1/partner_accounts`,
    ]);

    const keyProvider = new LocalSimulationDataKeyProvider(TEST_SIM_MASTER_SECRET);
    const dummyEnv = await sealTokenEnvelope(
      "tok",
      {
        purpose: "vc-oauth-access-token",
        subjectId: "part-vk:conn-vk",
        manufacturer: "tesla",
        generation: 1,
      },
      keyProvider,
    );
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
    expect((await connectionStore.getConnection("part-vk"))?.virtualKeyStatus).toBe(
      "pairing_initiated",
    );
  });

  it("keeps Tesla emergency integration hard-disabled until dual-control written manufacturer authorization exists", async () => {
    const auditSink = new InMemoryVehicleConnectPlatformAuditSink();
    let approvalRecords: ManufacturerApprovalRecord[] = [];
    let gpsCapabilityState: "pending_manufacturer_approval" | "available" =
      "pending_manufacturer_approval";

    const allFlagsTrue = readVehicleConnectEnvFlags({
      VEHICLE_CONNECT_ENABLED: "true",
      VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED: "true",
      VEHICLE_CONNECT_MANUFACTURER_LOCATION_ENABLED: "true",
      VEHICLE_CONNECT_RECORDED_VIDEO_ENABLED: "true",
      VEHICLE_CONNECT_LIVE_VIDEO_ENABLED: "true",
      VEHICLE_CONNECT_TESLA_ENABLED: "true",
      VEHICLE_CONNECT_TESLA_OAUTH_LINKING_ENABLED: "true",
      TESLA_EMERGENCY_USE_APPROVED: "true",
      TESLA_TELEMETRY_ENABLED: "true",
      TESLA_RECORDED_VIDEO_API_ENABLED: "true",
      TESLA_LIVE_VIDEO_ENABLED: "true",
      TESLA_LIVE_HTTP_ENABLED: "true",
    });

    const adapter = new TeslaVehicleAdapter({
      getBaseGateContext: () => ({
        deploymentStage: "staging",
        envFlags: allFlagsTrue,
      }),
      getCapabilityStates: async () => ({
        ...DEFAULT_TESLA_CAPABILITY_STATES,
        gpsLocation: gpsCapabilityState,
      }),
      getApprovalRecords: async () => approvalRecords,
      auditSink,
    });

    const ctx = {
      participantId: "part-911-test",
      connectionId: "conn-1",
      vehicleId: "veh-1",
      environment: "production" as const,
      agencyId: "agency-alpha",
      requestId: "req-1",
      recipientId: "rec-1",
      incidentConsentVerified: true,
      region: "NA",
      now: () => new Date("2026-11-29T22:00:00Z"),
    };

    // 1. Capability still `pending_manufacturer_approval` -> blocked
    const res1 = await adapter.getVehicleLocation(ctx);
    expect(res1.supported).toBe(false);
    if (!res1.supported) {
      expect(res1.code).toBe("CAPABILITY_NOT_AVAILABLE");
    }

    // 2. Capability marked `available`, but NO `ManufacturerApprovalRecord` -> blocked with MANUFACTURER_APPROVAL_REQUIRED
    gpsCapabilityState = "available";
    const res2 = await adapter.getVehicleLocation(ctx);
    expect(res2.supported).toBe(false);
    if (!res2.supported) {
      expect(res2.code).toBe("MANUFACTURER_APPROVAL_REQUIRED");
      expect(res2.deniedBy).toBe("MANUFACTURER_APPROVAL_RECORD_MISSING");
    }

    // 3. Self-approval (`approvedBy === secondApprover`) must be rejected by Zod
    expect(
      manufacturerApprovalRecordSchema.safeParse({
        approvalId: "appr-self-invalid",
        manufacturer: "tesla",
        capabilities: ["gpsLocation"],
        regions: ["NA"],
        emergencyUseAuthorized: true,
        agreementRef: "TESLA-EMG-2026-001",
        agreementSha256: "a".repeat(64),
        approvedBy: "admin-same",
        secondApprover: "admin-same",
        approvedAt: "2026-11-01T00:00:00Z",
        expiresAt: null,
        revokedAt: null,
      }).success,
    ).toBe(false);

    // 4. Valid dual-control ManufacturerApprovalRecord passes the approval gate
    approvalRecords = [
      {
        approvalId: "appr-tesla-na-2026-001",
        manufacturer: "tesla",
        capabilities: ["gpsLocation"],
        regions: ["NA"],
        emergencyUseAuthorized: true,
        agreementRef: "TESLA-EMG-2026-001",
        agreementSha256: "b".repeat(64),
        approvedBy: "rcsuperadmin:founder",
        secondApprover: "rcsuperadmin:general-counsel",
        approvedAt: "2026-11-01T00:00:00Z",
        expiresAt: "2027-11-01T00:00:00Z",
        revokedAt: null,
      },
    ];
    const gatePass = resolveVehicleConnectGate("tesla_emergency_location", {
      deploymentStage: "staging",
      envFlags: allFlagsTrue,
      manufacturer: "tesla",
      region: "NA",
      capabilityState: "available",
      approvalRecords,
      now: new Date("2026-11-29T22:00:00Z"),
    });
    expect(gatePass.allowed).toBe(true);
  });

  it("verifies apps/vehicle-connect Route Handlers (.well-known PEM, /api/auth/tesla/start, /api/auth/tesla/callback)", async () => {
    const { provider, keyPair } = createTestSecretsProvider();
    const keyProvider = new LocalSimulationDataKeyProvider(TEST_SIM_MASTER_SECRET);
    const stateStore = new InMemoryTeslaOAuthStateStore();
    const connectionStore = new InMemoryTeslaConnectionStore();
    const auditSink = new InMemoryVehicleConnectPlatformAuditSink();
    const bffHmacSecret = "bff-internal-hmac-secret-test-value-64chars";

    const oauthService = new TeslaOAuthService({
      secrets: provider,
      keyProvider,
      stateStore,
      connectionStore,
      auditSink,
      getGateContext: () => makeOAuthEnabledGateContext({ teslaLiveHttpEnabled: true }),
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            access_token: "at_from_route_test",
            refresh_token: "rt_from_route_test",
            expires_in: 3600,
            token_type: "Bearer",
          };
        },
        async text() {
          return "";
        },
      }),
    });
    const partnerService = new TeslaPartnerService({
      secrets: provider,
      connectionStore,
      auditSink,
      getGateContext: () => makeOAuthEnabledGateContext({ teslaLiveHttpEnabled: false }),
    });

    const lambdaHandler = createVehicleConnectTeslaHttpHandler({
      oauthService,
      partnerService,
      secrets: provider,
      getBffHmacSecret: async () => bffHmacSecret,
      getGateContext: () => makeOAuthEnabledGateContext({ teslaLiveHttpEnabled: true }),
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
