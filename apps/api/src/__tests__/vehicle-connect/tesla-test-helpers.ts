/**
 * Shared fixtures for Tesla / Vehicle Connect security tests. Everything here is SIMULATED: no real Tesla
 * credentials, hosts, tokens or vehicles. Fetch is always an injected mock that records its calls.
 */
import { vi } from "vitest";
import {
  DEFAULT_CAPABILITY_REGISTRY,
  TESLA_DEFAULT_PARTICIPANT_SCOPES,
  TESLA_FLEET_API_NA_BASE_URL,
  readVehicleConnectFlags,
  type VehicleConnectCapability,
  type VehicleConnectCapabilityRegistry,
  type VehicleConnectFlags,
  type VehicleConnectGateContext,
} from "rapid-cortex-shared/vehicle-connect";
import {
  InMemoryTeslaConnectionStore,
  InMemoryTeslaOAuthStateStore,
  LocalSimulationDataKeyProvider,
  TeslaFleetOperationExecutor,
  TeslaOAuthService,
  buildCanonicalTeslaOAuthConfig,
  createTeslaAuditEmitter,
  type FetchLike,
  type TeslaRateLimiter,
  type TeslaSecretsProvider,
} from "../../vehicle-connect/index.js";
import { createPlatformAuditWriter } from "../../vehicle-connect/platform/audit/platformAuditWriter.js";
import { MemoryAuditSink } from "../../vehicle-connect/platform/testing/inMemory.js";

export const SIM_SECRET = "test-local-simulation-master-secret-32chars-min";
export const NOW = new Date("2026-11-29T22:00:00.000Z");
export const PARTICIPANT = "participant-ops-0001";
export const INCIDENT = "incident-9001";
export const AGENCY = "agency-alpha";
export const PROD_APPROVAL = "VC-PROD-APPROVAL-2026-11-29-ABC123";
export const DEFAULT_SCOPES: string[] = [...TESLA_DEFAULT_PARTICIPANT_SCOPES];

export const ALL_ON_ENV: Record<string, string> = {
  VEHICLE_CONNECT_ENABLED: "true",
  VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED: "true",
  VEHICLE_CONNECT_REGISTRATION_ENABLED: "true",
  VEHICLE_CONNECT_TESLA_ENABLED: "true",
  VEHICLE_CONNECT_TESLA_OAUTH_LINKING_ENABLED: "true",
  VEHICLE_CONNECT_TESLA_PUBLIC_KEY_ENABLED: "true",
  VEHICLE_CONNECT_MANUFACTURER_LOCATION_ENABLED: "true",
  VEHICLE_CONNECT_LIVE_VIDEO_ENABLED: "true",
  TESLA_EMERGENCY_USE_APPROVED: "true",
  TESLA_TELEMETRY_ENABLED: "true",
  TESLA_LIVE_VIDEO_ENABLED: "true",
  TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED: "true",
  TESLA_LIVE_HTTP_ENABLED: "true",
};

export function flagsFrom(over: Record<string, string> = {}, remove: string[] = []): VehicleConnectFlags {
  const env: Record<string, string> = { ...ALL_ON_ENV, ...over };
  for (const k of remove) delete env[k];
  return readVehicleConnectFlags(env);
}

export const AVAILABLE_TESLA_REGISTRY: VehicleConnectCapabilityRegistry = {
  ...DEFAULT_CAPABILITY_REGISTRY,
  tesla: Object.fromEntries(Object.keys(DEFAULT_CAPABILITY_REGISTRY.tesla).map((k) => [k, "available"])),
};

export function registryWith(over: Partial<Record<VehicleConnectCapability, "available" | "pending_investigation" | "unsupported">>): VehicleConnectCapabilityRegistry {
  return { ...AVAILABLE_TESLA_REGISTRY, tesla: { ...AVAILABLE_TESLA_REGISTRY.tesla, ...over } };
}

export function approval(capabilities: VehicleConnectCapability[], over: Record<string, unknown> = {}) {
  return {
    approvalId: "appr-1",
    manufacturer: "tesla",
    capabilities,
    regions: ["US"],
    useCases: ["emergency incident assistance"],
    emergencyUseAuthorized: true,
    agreementRef: "TESLA-AGREEMENT-2026-001",
    agreementSha256: "c".repeat(64),
    documentationRef: "DOC-2026-001",
    effectiveAt: "2026-11-01T00:00:00.000Z",
    expiresAt: "2027-11-01T00:00:00.000Z",
    technicalVerificationStatus: "verified",
    technicalVerificationRef: "TV-2026-001",
    approvedBy: "rcsuperadmin:founder",
    approvedAt: "2026-11-01T00:00:00.000Z",
    secondApprover: "rcsuperadmin:counsel",
    secondApprovedAt: "2026-11-02T00:00:00.000Z",
    revokedAt: null,
    history: [],
    ...over,
  };
}

export function gateContext(over: Partial<VehicleConnectGateContext> = {}): VehicleConnectGateContext {
  return {
    flags: flagsFrom(),
    deploymentStage: "staging",
    registry: AVAILABLE_TESLA_REGISTRY,
    approvalRecords: [],
    agencyId: AGENCY,
    agencyEntitled: true,
    region: "US",
    manufacturer: "tesla",
    now: NOW,
    ...over,
  };
}

export function incidentConsent(over: Record<string, unknown> = {}) {
  return {
    consentId: "consent-1",
    participantId: PARTICIPANT,
    incidentId: INCIDENT,
    capabilities: ["gpsLocation", "liveExteriorVideo"],
    grantedAt: "2026-11-29T21:50:00.000Z",
    expiresAt: "2026-11-29T23:00:00.000Z",
    revokedAt: null,
    ...over,
  };
}

export function purposeConsent(purposes: string[] = ["manufacturer_data_access", "live_video_sharing"], granted = true, participantId = PARTICIPANT) {
  return purposes.map((purpose) => ({
    participantId,
    purpose,
    granted,
    textVersion: "v1",
    recordedAt: "2026-11-29T21:00:00.000Z",
    source: "portal",
  }));
}

// ---- token + HTTP fakes ---------------------------------------------------------------------

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");

/** Unsigned JWT-shaped access token carrying an `scp` claim (Tesla's documented scope source). */
export function accessTokenWithScopes(scopes: string[] | null, extra: Record<string, unknown> = {}): string {
  const claims: Record<string, unknown> = { sub: "simulated-subject", ...extra };
  if (scopes) claims.scp = scopes;
  return `${b64({ alg: "none", typ: "JWT" })}.${b64(claims)}.sig`;
}

export function httpResponse(status: number, body: unknown) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return JSON.parse(text) as unknown;
    },
    async text() {
      return text;
    },
  };
}

export function tokenResponse(opts: { scopes?: string[] | null; bodyScope?: string; access?: string; refresh?: string | null; expiresIn?: number } = {}) {
  const scopes = opts.scopes === undefined ? DEFAULT_SCOPES : opts.scopes;
  return httpResponse(200, {
    access_token: opts.access ?? accessTokenWithScopes(scopes, { jti: Math.random().toString(36) }),
    ...(opts.refresh === null ? {} : { refresh_token: opts.refresh ?? `rt_${Math.random().toString(36).slice(2)}_simulated` }),
    expires_in: opts.expiresIn ?? 3600,
    token_type: "Bearer",
    ...(opts.bodyScope ? { scope: opts.bodyScope } : {}),
  });
}

export function createTestSecretsProvider(): TeslaSecretsProvider {
  const config = buildCanonicalTeslaOAuthConfig();
  return {
    async getAppCredentials() {
      return { clientId: "tesla-client-id-test-12345", clientSecret: "tesla-client-secret-test-67890", config };
    },
    async getPublicKeyPem() {
      throw new Error("not used");
    },
    async getSigningKeyPair() {
      throw new Error("not used");
    },
  } as unknown as TeslaSecretsProvider;
}

// ---- OAuth harness --------------------------------------------------------------------------

export interface OAuthHarnessOptions {
  flags?: VehicleConnectFlags;
  gate?: Partial<VehicleConnectGateContext>;
  fetchImpl?: FetchLike;
}

export function makeOAuthHarness(opts: OAuthHarnessOptions = {}) {
  let currentTime = new Date(NOW);
  const stateStore = new InMemoryTeslaOAuthStateStore();
  const connectionStore = new InMemoryTeslaConnectionStore();
  const auditSink = new MemoryAuditSink();
  const fetchMock = vi.fn(opts.fetchImpl ?? (async () => tokenResponse()));
  const service = new TeslaOAuthService({
    secrets: createTestSecretsProvider(),
    keyProvider: new LocalSimulationDataKeyProvider(SIM_SECRET),
    stateStore,
    connectionStore,
    audit: createTeslaAuditEmitter(createPlatformAuditWriter({ platformSink: auditSink })),
    getGateContext: () => gateContext({ flags: opts.flags ?? flagsFrom(), ...opts.gate, now: currentTime }),
    fetchImpl: fetchMock as unknown as FetchLike,
    now: () => currentTime,
  });
  const session = (id = PARTICIPANT) => ({ participantId: id, authTimeEpochSeconds: Math.floor(currentTime.getTime() / 1000) - 30 });

  async function start(id = PARTICIPANT) {
    const started = await service.startOAuthLinking(session(id));
    const url = new URL(started.authorizeUrl);
    return { started, url, state: url.searchParams.get("state")!, cookie: started.browserBindingCookieValue };
  }
  async function link(id = PARTICIPANT, code = "auth_code_simulated_0001") {
    const s = await start(id);
    const result = await service.handleOAuthCallback({ query: { code, state: s.state }, browserBindingCookieValue: s.cookie });
    return { ...s, result };
  }
  return {
    service,
    stateStore,
    connectionStore,
    auditSink,
    fetchMock,
    start,
    link,
    session,
    setNow: (d: Date) => {
      currentTime = d;
    },
    advanceMs: (ms: number) => {
      currentTime = new Date(currentTime.getTime() + ms);
    },
    auditTypes: () => auditSink.events.map((e) => e.eventType),
  };
}

export async function seedConnection(store: InMemoryTeslaConnectionStore, scopes: string[], participantId = PARTICIPANT) {
  await store.upsertInitialConnection({
    connectionId: "conn-ops",
    participantId,
    manufacturer: "tesla",
    status: "active",
    tokenGeneration: 1,
    encryptedAccessToken: "x",
    encryptedRefreshToken: "x",
    refreshTokenDigest: "x",
    accessTokenExpiresAtMs: NOW.getTime() + 3_600_000,
    scopes,
    fleetApiBaseUrl: TESLA_FLEET_API_NA_BASE_URL,
    virtualKeyStatus: "unpaired",
    linkedAt: NOW.toISOString(),
    lastRefreshedAt: NOW.toISOString(),
    revokedAt: null,
  });
}

// ---- executor harness -----------------------------------------------------------------------

export interface ExecutorOptions {
  flags?: ReturnType<typeof flagsFrom>;
  registry?: ReturnType<typeof registryWith>;
  approvals?: unknown[];
  fetchImpl?: FetchLike;
  rateLimiter?: TeslaRateLimiter;
  gate?: Parameters<typeof gateContext>[0];
}

export function makeExecutor(opts: ExecutorOptions = {}) {
  const connectionStore = new InMemoryTeslaConnectionStore();
  const sink = new MemoryAuditSink();
  const fetchImpl = vi.fn(opts.fetchImpl ?? (async () => httpResponse(200, { response: [] })));
  const getValidAccessToken = vi.fn(async () => ({ accessToken: "at_test_token", tokenGeneration: 1, fleetApiBaseUrl: TESLA_FLEET_API_NA_BASE_URL }));
  const executor = new TeslaFleetOperationExecutor({
    oauthService: { getValidAccessToken },
    connectionStore,
    audit: createTeslaAuditEmitter(createPlatformAuditWriter({ platformSink: sink })),
    getBaseGateContext: () => gateContext({ flags: opts.flags ?? flagsFrom(), ...opts.gate }),
    getRegistry: async () => opts.registry ?? AVAILABLE_TESLA_REGISTRY,
    getApprovalRecords: async () => opts.approvals ?? [],
    rateLimiter: opts.rateLimiter,
    fetchImpl: fetchImpl as unknown as FetchLike,
  });
  return { executor, connectionStore, sink, fetchImpl, getValidAccessToken };
}

export const ctxBase = {
  participantId: PARTICIPANT,
  agencyId: AGENCY,
  agencyEntitled: true,
  incidentId: INCIDENT,
  requestId: "req-1",
  region: "US",
  now: () => NOW,
  purposeConsentRecords: purposeConsent(),
};

