/**
 * Secrets Manager resolution for Tesla Fleet API credentials and EC `prime256v1` key material.
 *
 * Production secrets live exclusively in AWS Secrets Manager:
 *   - `rapid-cortex/vehicle-connect/tesla-oauth-{stage}` (`clientId`, `clientSecret`, URLs)
 *   - `rapid-cortex/vehicle-connect/tesla-ec-keypair-{stage}` (`activeKid`, `publicKeyPem`, `privateKeyPem`)
 *
 * Reuses the shared `getSecret` Secrets Manager client in `src/lib/runtimeSecrets.ts`
 * (5-minute TTL cache) rather than instantiating duplicate AWS SDK clients.
 */

import {
  TESLA_ALLOWED_ORIGIN,
  TESLA_DEFAULT_PARTICIPANT_SCOPES,
  TESLA_FLEET_API_NA_BASE_URL,
  TESLA_OAUTH_AUTHORIZE_URL,
  TESLA_OAUTH_REDIRECT_URI,
  TESLA_OAUTH_TOKEN_URL,
  TESLA_PARTNER_DOMAIN,
  TESLA_PUBLIC_KEY_URL,
  teslaOAuthConfigSchema,
  validateSecp256r1PublicKeyPem,
  type TeslaOAuthConfig,
} from "rapid-cortex-shared/vehicle-connect";
import { getSecret } from "../../lib/runtimeSecrets.js";
import { verifyTeslaSecp256r1KeyPair } from "../crypto/ecKeyPair.js";

export interface TeslaAppCredentials {
  clientId: string;
  clientSecret: string;
  config: TeslaOAuthConfig;
}

export interface TeslaStoredKeyEntry {
  kid: string;
  curve?: string;
  publicKeyPem: string;
  privateKeyPem: string;
  createdAt?: string;
}

export interface TeslaKeyRingSecret {
  activeKid: string;
  curve?: string;
  publicKeyPem?: string;
  privateKeyPem?: string;
  keys?: TeslaStoredKeyEntry[];
}

export interface TeslaSecretsProvider {
  getAppCredentials(): Promise<TeslaAppCredentials>;
  getPublicKeyPem(): Promise<{ kid: string; publicKeyPem: string }>;
  getSigningKeyPair(): Promise<{ kid: string; publicKeyPem: string; privateKeyPem: string }>;
}

interface RawTeslaOAuthSecretJson {
  clientId?: string;
  clientSecret?: string;
  allowedOrigin?: string;
  redirectUri?: string;
  fleetApiBaseUrl?: string;
  publicKeyUrl?: string;
  authorizeUrl?: string;
  tokenUrl?: string;
  partnerDomain?: string;
  scopes?: string[];
}

export function buildCanonicalTeslaOAuthConfig(
  overrides?: Partial<RawTeslaOAuthSecretJson>,
): TeslaOAuthConfig {
  return teslaOAuthConfigSchema.parse({
    allowedOrigin: overrides?.allowedOrigin?.trim() || TESLA_ALLOWED_ORIGIN,
    redirectUri: overrides?.redirectUri?.trim() || TESLA_OAUTH_REDIRECT_URI,
    fleetApiBaseUrl: overrides?.fleetApiBaseUrl?.trim() || TESLA_FLEET_API_NA_BASE_URL,
    publicKeyUrl: overrides?.publicKeyUrl?.trim() || TESLA_PUBLIC_KEY_URL,
    authorizeUrl: overrides?.authorizeUrl?.trim() || TESLA_OAUTH_AUTHORIZE_URL,
    tokenUrl: overrides?.tokenUrl?.trim() || TESLA_OAUTH_TOKEN_URL,
    partnerDomain: overrides?.partnerDomain?.trim() || TESLA_PARTNER_DOMAIN,
    scopes:
      overrides?.scopes && overrides.scopes.length > 0
        ? overrides.scopes
        : [...TESLA_DEFAULT_PARTICIPANT_SCOPES],
  });
}

function isPlaceholderValue(val: string | undefined): boolean {
  const v = (val ?? "").trim();
  return (
    !v ||
    v === "PLACEHOLDER" ||
    v === "UNINITIALIZED" ||
    v === "REPLACE_ME" ||
    v.startsWith("UNINITIALIZED_")
  );
}

export class SecretsManagerTeslaSecretsProvider implements TeslaSecretsProvider {
  constructor(
    private readonly opts: {
      oauthSecretArn: string;
      ecKeyPairSecretArn: string;
      readJsonSecret?: <T>(secretId: string) => Promise<T>;
    },
  ) {}

  private readSecret<T>(secretId: string): Promise<T> {
    const fn = this.opts.readJsonSecret ?? getSecret;
    return fn<T>(secretId);
  }

  async getAppCredentials(): Promise<TeslaAppCredentials> {
    const arn = this.opts.oauthSecretArn.trim();
    if (!arn) {
      throw new Error("TESLA_OAUTH_SECRET_ARN is not configured");
    }
    const raw = await this.readSecret<RawTeslaOAuthSecretJson>(arn);
    const clientId = raw.clientId?.trim() ?? "";
    const clientSecret = raw.clientSecret?.trim() ?? "";
    if (isPlaceholderValue(clientId) || isPlaceholderValue(clientSecret)) {
      throw new Error("Tesla OAuth credentials secret contains uninitialized placeholder values");
    }
    const config = buildCanonicalTeslaOAuthConfig(raw);
    return { clientId, clientSecret, config };
  }

  async getPublicKeyPem(): Promise<{ kid: string; publicKeyPem: string }> {
    const arn = this.opts.ecKeyPairSecretArn.trim();
    if (!arn) {
      throw new Error("TESLA_EC_KEYPAIR_SECRET_ARN is not configured");
    }
    const raw = await this.readSecret<TeslaKeyRingSecret>(arn);
    const active =
      raw.keys?.find((k) => k.kid === raw.activeKid) ??
      (raw.publicKeyPem
        ? { kid: raw.activeKid, publicKeyPem: raw.publicKeyPem, privateKeyPem: "" }
        : undefined);
    if (!active || isPlaceholderValue(active.kid) || !active.publicKeyPem?.trim()) {
      throw new Error("Tesla EC key pair secret is uninitialized");
    }
    const check = validateSecp256r1PublicKeyPem(active.publicKeyPem);
    if (!check.valid) {
      throw new Error(`Invalid Tesla public key in Secrets Manager: ${check.reason}`);
    }
    return { kid: active.kid, publicKeyPem: check.normalizedPem };
  }

  async getSigningKeyPair(): Promise<{
    kid: string;
    publicKeyPem: string;
    privateKeyPem: string;
  }> {
    const arn = this.opts.ecKeyPairSecretArn.trim();
    if (!arn) {
      throw new Error("TESLA_EC_KEYPAIR_SECRET_ARN is not configured");
    }
    const raw = await this.readSecret<TeslaKeyRingSecret>(arn);
    const active =
      raw.keys?.find((k) => k.kid === raw.activeKid) ??
      (raw.publicKeyPem && raw.privateKeyPem
        ? {
            kid: raw.activeKid,
            publicKeyPem: raw.publicKeyPem,
            privateKeyPem: raw.privateKeyPem,
          }
        : undefined);
    if (
      !active ||
      isPlaceholderValue(active.kid) ||
      !active.publicKeyPem?.trim() ||
      !active.privateKeyPem?.trim()
    ) {
      throw new Error("Tesla EC signing key pair is uninitialized");
    }
    const check = verifyTeslaSecp256r1KeyPair(active.publicKeyPem, active.privateKeyPem);
    if (!check.valid) {
      throw new Error(`Invalid Tesla EC key pair in Secrets Manager: ${check.reason}`);
    }
    return {
      kid: active.kid,
      publicKeyPem: check.normalizedPublicKeyPem,
      privateKeyPem: active.privateKeyPem,
    };
  }
}
