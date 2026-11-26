import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { env } from "./env.js";

let cachedSigningKeyBytes: Uint8Array | null = null;
let loadPromise: Promise<Uint8Array> | null = null;

async function loadSigningKey(): Promise<Uint8Array> {
  // SEC-EXTSECRET-001 fix: removed inline fallback.
  // The signing key MUST come from Secrets Manager ARN only.
  // Setting EXTERNAL_API_JWT_SECRET env var directly is no longer supported — it was
  // too easy to accidentally activate the External API stub by setting a bare env var.
  // Hard Rule 3: EXTERNAL_API_JWT_SECRET_ARN must never appear in env-api-dev.sh.
  const arn = env.externalApiJwtSecretArn.trim();
  if (!arn) {
    throw new Error("EXTERNAL_API_JWT_SECRET_NOT_CONFIGURED");
  }
  const sm = new SecretsManagerClient({});
  const out = await sm.send(new GetSecretValueCommand({ SecretId: arn }));
  const secretString = out.SecretString?.trim() ?? "";
  if (!secretString || secretString.length < 32) throw new Error("EXTERNAL_API_JWT_SECRET_INVALID");
  return new TextEncoder().encode(secretString);
}

/** HS256 signing key bytes for `/api/v1` access tokens (cached). */
export function getExternalApiJwtSigningKey(): Promise<Uint8Array> {
  if (cachedSigningKeyBytes) return Promise.resolve(cachedSigningKeyBytes);
  loadPromise ??= loadSigningKey().then((k) => {
    cachedSigningKeyBytes = k;
    return k;
  });
  return loadPromise;
}
