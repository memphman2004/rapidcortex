/**
 * Tesla Fleet API Partner Account Registration & Virtual Key Pairing Preparation.
 *
 * Why Tesla requires partner registration (`POST /api/1/partner_accounts`):
 *   1. After creating the application in developer.tesla.com and hosting the EC `secp256r1`
 *      (`prime256v1`) SPKI public key at:
 *        `https://connect.nexcortiq.us/.well-known/appspecific/com.tesla.3p.public-key.pem`
 *      NexCort iQ must obtain a partner `client_credentials` token and call
 *      `POST https://fleet-api.prd.na.vn.cloud.tesla.com/api/1/partner_accounts`
 *      with `{ "domain": "connect.nexcortiq.us" }` once per Fleet API region.
 *   2. Tesla's backend fetches the `.well-known` PEM during that call and binds the public key
 *      to `connect.nexcortiq.us`.
 *   3. Future Virtual Key pairing (`https://tesla.com/_ak/connect.nexcortiq.us`) relies on that
 *      exact registered domain + public key.
 *
 * SAFETY: All outbound network calls are strictly blocked unless `TESLA_LIVE_HTTP_ENABLED=true`
 * AND an authorized operator explicitly invokes registration. Nothing runs automatically.
 */

import {
  TESLA_HTTP_LIMITS,
  TESLA_PARTNER_CLIENT_CREDENTIALS_SCOPES,
  VC_PLATFORM_AUDIT_EVENT_TYPES,
  assertAllowedTeslaUrl,
  buildTeslaVirtualKeyPairingUrl,
  resolveVehicleConnectGate,
  type TeslaEndpointKind,
  teslaPartnerRegisterRequestSchema,
  teslaPartnerRegisterResponseSchema,
  teslaTokenResponseSchema,
  validateSecp256r1PublicKeyPem,
  type VehicleConnectGateContext,
} from "rapid-cortex-shared/vehicle-connect";
import type { FetchLike } from "./teslaOAuthService.js";
import type { TeslaSecretsProvider } from "./teslaSecrets.js";
import type { TeslaAuditEmitter, TeslaConnectionStore } from "./teslaStores.js";

const EV = VC_PLATFORM_AUDIT_EVENT_TYPES;

/**
 * Every request this service makes goes through here: destination pinned by kind, redirects are errors,
 * hard timeout. Throws a generic error that never embeds the URL, headers or body.
 */
async function pinnedFetch(
  fetchFn: FetchLike,
  kind: TeslaEndpointKind,
  url: string,
  init: RequestInit,
): Promise<Awaited<ReturnType<FetchLike>>> {
  const pinned = assertAllowedTeslaUrl(url, kind);
  try {
    return await fetchFn(pinned.toString(), { ...init, redirect: "error", signal: AbortSignal.timeout(TESLA_HTTP_LIMITS.timeoutMs) });
  } catch {
    throw new Error(`Tesla ${kind} request failed`);
  }
}

export interface TeslaPartnerServiceDeps {
  secrets: TeslaSecretsProvider;
  connectionStore: TeslaConnectionStore;
  audit: TeslaAuditEmitter;
  getGateContext: () => VehicleConnectGateContext;
  fetchImpl?: FetchLike;
  now?: () => Date;
}

export interface PartnerRegistrationReadinessReport {
  readyForLiveRegistration: boolean;
  partnerDomain: string;
  publicKeyUrl: string;
  fleetApiBaseUrl: string;
  keyPairConfigured: boolean;
  publicKeyValidSecp256r1: boolean;
  liveHttpEnabled: boolean;
  virtualKeyPairingUrl: string;
  issues: string[];
}

export class TeslaPartnerService {
  constructor(private readonly deps: TeslaPartnerServiceDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  /**
   * Offline preflight inspection (zero external network calls).
   * Confirms Secrets Manager config, URL alignment, and EC `secp256r1` public key validity.
   */
  async evaluateReadiness(): Promise<PartnerRegistrationReadinessReport> {
    const issues: string[] = [];
    let partnerDomain = "connect.nexcortiq.us";
    let publicKeyUrl = "https://connect.nexcortiq.us/.well-known/appspecific/com.tesla.3p.public-key.pem";
    let fleetApiBaseUrl = "https://fleet-api.prd.na.vn.cloud.tesla.com";

    try {
      const creds = await this.deps.secrets.getAppCredentials();
      partnerDomain = creds.config.partnerDomain;
      publicKeyUrl = creds.config.publicKeyUrl;
      fleetApiBaseUrl = creds.config.fleetApiBaseUrl;
    } catch (err) {
      issues.push(err instanceof Error ? err.message : "Tesla OAuth credentials unavailable");
    }

    let keyPairConfigured = false;
    let publicKeyValidSecp256r1 = false;
    try {
      const pub = await this.deps.secrets.getPublicKeyPem();
      keyPairConfigured = true;
      const valid = validateSecp256r1PublicKeyPem(pub.publicKeyPem);
      publicKeyValidSecp256r1 = valid.valid;
      if (!valid.valid) issues.push(valid.reason);
    } catch (err) {
      issues.push(err instanceof Error ? err.message : "Tesla EC key pair unavailable");
    }

    const liveHttpEnabled = this.deps.getGateContext().flags.TESLA_LIVE_HTTP_ENABLED;
    if (!liveHttpEnabled) {
      issues.push("TESLA_LIVE_HTTP_ENABLED is false (expected until live registration is approved)");
    }

    return {
      readyForLiveRegistration:
        issues.length === 0 && keyPairConfigured && publicKeyValidSecp256r1 && liveHttpEnabled,
      partnerDomain,
      publicKeyUrl,
      fleetApiBaseUrl,
      keyPairConfigured,
      publicKeyValidSecp256r1,
      liveHttpEnabled,
      virtualKeyPairingUrl: buildTeslaVirtualKeyPairingUrl(partnerDomain),
      issues,
    };
  }

  /**
   * Registers the NexCort iQ partner account in the North America Tesla Fleet API region
   * (`POST /api/1/partner_accounts`).
   *
   * Refuses to execute unless `TESLA_LIVE_HTTP_ENABLED=true`, EC `secp256r1` public key is valid,
   * and (unless skipped in unit tests) the hosted `.well-known` endpoint serves the exact same PEM.
   */
  async registerPartnerAccount(opts: {
    operatorId: string;
    verifyHostedPublicKeyFirst?: boolean;
    partnerScopes?: readonly string[];
  }): Promise<{ domain: string; fleetApiBaseUrl: string; registeredAt: string }> {
    if (!opts.operatorId?.trim()) {
      throw new Error("operatorId is required to audit partner registration");
    }
    const gateCtx = this.deps.getGateContext();
    if (!gateCtx.flags.TESLA_LIVE_HTTP_ENABLED) {
      throw new Error("Refusing external Tesla partner registration while TESLA_LIVE_HTTP_ENABLED=false");
    }
    // Unified gate (kill switches, parent + Tesla + public-key flags, production approval in production-class
    // stages), evaluated BEFORE any secret is read or request is built.
    const gate = resolveVehicleConnectGate("tesla_partner_registration", gateCtx);
    if (!gate.allowed) {
      throw new Error(`Refusing external Tesla partner registration (${gate.deniedBy})`);
    }

    const fetchFn = (this.deps.fetchImpl ?? globalThis.fetch) as FetchLike;
    const [{ clientId, clientSecret, config }, { publicKeyPem }] = await Promise.all([
      this.deps.secrets.getAppCredentials(),
      this.deps.secrets.getPublicKeyPem(),
    ]);

    const registerBody = teslaPartnerRegisterRequestSchema.parse({
      domain: config.partnerDomain,
    });

    if (opts.verifyHostedPublicKeyFirst !== false) {
      const hostedRes = await pinnedFetch(fetchFn, "public_key", config.publicKeyUrl, { method: "GET" });
      const hostedPem = await hostedRes.text();
      const hostedCheck = validateSecp256r1PublicKeyPem(hostedPem);
      if (
        !hostedRes.ok ||
        !hostedCheck.valid ||
        hostedCheck.normalizedPem !== publicKeyPem
      ) {
        throw new Error(
          `Hosted public key at ${config.publicKeyUrl} does not match Secrets Manager active EC secp256r1 key`,
        );
      }
    }

    const scopes = opts.partnerScopes ?? TESLA_PARTNER_CLIENT_CREDENTIALS_SCOPES;
    const tokenForm = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
      scope: scopes.join(" "),
      audience: config.fleetApiBaseUrl,
    });

    const tokenRes = await pinnedFetch(fetchFn, "partner_token", config.tokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: tokenForm.toString(),
    });
    const tokenJson = await tokenRes.json();
    const partnerToken = teslaTokenResponseSchema.safeParse(tokenJson);
    if (!tokenRes.ok || !partnerToken.success) {
      throw new Error(`Partner client_credentials token request failed (HTTP ${tokenRes.status})`);
    }

    const regRes = await pinnedFetch(fetchFn, "partner_register", `${config.fleetApiBaseUrl}/api/1/partner_accounts`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${partnerToken.data.access_token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(registerBody),
    });

    const regJson = await regRes.json();
    const regParsed = teslaPartnerRegisterResponseSchema.safeParse(regJson);
    if (!regRes.ok || !regParsed.success) {
      throw new Error(`Tesla POST /api/1/partner_accounts failed (HTTP ${regRes.status})`);
    }

    const registeredAt = this.now().toISOString();
    await this.deps.audit.emit(
      "PLATFORM",
      EV.TESLA_PARTNER_REGISTERED,
      {
        operatorId: opts.operatorId,
        domain: regParsed.data.response.domain,
        fleetApiBaseUrl: config.fleetApiBaseUrl,
      },
    );

    return {
      domain: regParsed.data.response.domain,
      fleetApiBaseUrl: config.fleetApiBaseUrl,
      registeredAt,
    };
  }

  /**
   * Prepares Virtual Key pairing for a participant who already linked their Tesla account.
   * Virtual Key pairing (`https://tesla.com/_ak/connect.nexcortiq.us`) is required by Tesla
   * before signed commands or Fleet Telemetry streams can be configured in later phases.
   */
  async initiateVirtualKeyPairing(participantId: string): Promise<{
    pairingUrl: string;
    partnerDomain: string;
  }> {
    const conn = await this.deps.connectionStore.getConnection(participantId);
    if (!conn || conn.status !== "active") {
      throw new Error("Active Tesla OAuth connection is required before Virtual Key pairing");
    }

    const { config } = await this.deps.secrets.getAppCredentials();
    const pairingUrl = buildTeslaVirtualKeyPairingUrl(config.partnerDomain);
    const nowIso = this.now().toISOString();

    await this.deps.connectionStore.updateVirtualKeyStatus(
      participantId,
      "pairing_initiated",
      nowIso,
    );

    await this.deps.audit.emit(
      participantId,
      EV.TESLA_VIRTUAL_KEY_PAIRING_INITIATED,
      {
        connectionId: conn.connectionId,
        partnerDomain: config.partnerDomain,
      },
    );

    return {
      pairingUrl,
      partnerDomain: config.partnerDomain,
    };
  }
}
