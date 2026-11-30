/**
 * KMS Envelope Encryption (`AES-256-GCM` + `AAD` + KMS `EncryptionContext`) for
 * Vehicle Connect participant OAuth tokens and PKCE verifiers (ADR-VC-003 §4 & §9).
 *
 * Security properties:
 *   1. Unique 256-bit data key per encryption via AWS KMS `GenerateDataKey` (bound with `EncryptionContext`).
 *   2. Unique 96-bit random IV + 128-bit GCM authentication tag.
 *   3. Canonical Additional Authenticated Data (AAD) binds every ciphertext to its exact
 *      `(domain, purpose, subjectId, manufacturer, generation)` tuple — copying an encrypted
 *      blob across participants, connections, or token generations fails decryption immediately.
 *   4. Plaintext data-key buffers are zeroed (`fill(0)`) in `finally` blocks.
 */

import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto";
import {
  DecryptCommand,
  GenerateDataKeyCommand,
  KMSClient,
} from "@aws-sdk/client-kms";

const AES_ALGO = "aes-256-gcm" as const;
const IV_BYTE_LENGTH = 12;

export interface EnvelopeAadContext {
  purpose: "vc-oauth-access-token" | "vc-oauth-refresh-token" | "vc-oauth-pkce-verifier";
  subjectId: string;
  manufacturer: "tesla";
  generation?: number;
}

export interface EncryptedTokenEnvelope {
  v: 1;
  keyId: string;
  encryptedDataKeyB64: string;
  ivB64: string;
  ciphertextB64: string;
  tagB64: string;
  purpose: EnvelopeAadContext["purpose"];
  manufacturer: EnvelopeAadContext["manufacturer"];
  generation: number;
}

export interface DataKeyProvider {
  generateDataKey(encryptionContext: Record<string, string>): Promise<{
    plaintextKey: Buffer;
    encryptedDataKey: Buffer;
    keyId: string;
  }>;
  decryptDataKey(
    encryptedDataKey: Buffer,
    encryptionContext: Record<string, string>,
  ): Promise<Buffer>;
}

function buildEncryptionContext(aad: EnvelopeAadContext): Record<string, string> {
  return {
    domain: "vehicle-connect",
    purpose: aad.purpose,
    subjectId: aad.subjectId,
    manufacturer: aad.manufacturer,
    generation: String(aad.generation ?? 0),
  };
}

function serializeCanonicalAad(ctx: Record<string, string>): Buffer {
  const ordered = Object.keys(ctx)
    .sort()
    .map((k) => `${k}=${ctx[k]}`)
    .join("|");
  return Buffer.from(ordered, "utf8");
}

export class AwsKmsDataKeyProvider implements DataKeyProvider {
  private readonly kms: KMSClient;

  constructor(
    private readonly kmsKeyArn: string,
    kmsClient?: KMSClient,
  ) {
    if (!kmsKeyArn.trim()) {
      throw new Error("VEHICLE_CONNECT_TOKENS_KMS_KEY_ARN is required for AwsKmsDataKeyProvider");
    }
    this.kms = kmsClient ?? new KMSClient({ region: process.env.AWS_REGION ?? "us-east-1" });
  }

  async generateDataKey(encryptionContext: Record<string, string>) {
    const out = await this.kms.send(
      new GenerateDataKeyCommand({
        KeyId: this.kmsKeyArn,
        KeySpec: "AES_256",
        EncryptionContext: encryptionContext,
      }),
    );
    if (!out.Plaintext || !out.CiphertextBlob) {
      throw new Error("KMS GenerateDataKey returned empty key material");
    }
    return {
      plaintextKey: Buffer.from(out.Plaintext),
      encryptedDataKey: Buffer.from(out.CiphertextBlob),
      keyId: out.KeyId ?? this.kmsKeyArn,
    };
  }

  async decryptDataKey(
    encryptedDataKey: Buffer,
    encryptionContext: Record<string, string>,
  ): Promise<Buffer> {
    const out = await this.kms.send(
      new DecryptCommand({
        CiphertextBlob: encryptedDataKey,
        KeyId: this.kmsKeyArn,
        EncryptionContext: encryptionContext,
      }),
    );
    if (!out.Plaintext) {
      throw new Error("KMS Decrypt returned empty plaintext key");
    }
    return Buffer.from(out.Plaintext);
  }
}

/**
 * Deterministic in-memory KMS simulator for unit tests and local simulation ONLY.
 * Wraps per-envelope random data keys with AES-256-GCM keyed by HKDF/HMAC over `masterSecret` + `EncryptionContext`
 * so `EncryptionContext` mismatches fail identically to AWS KMS.
 */
export class LocalSimulationDataKeyProvider implements DataKeyProvider {
  private readonly masterKey: Buffer;

  constructor(masterSecret: string) {
    if (masterSecret.length < 32) {
      throw new Error("LocalSimulationDataKeyProvider requires a >=32 character master secret");
    }
    if (
      ["dev", "prod", "pilot", "production"].includes(
        (process.env.DEPLOYMENT_STAGE ?? "").trim().toLowerCase(),
      ) &&
      process.env.VITEST !== "true"
    ) {
      throw new Error("LocalSimulationDataKeyProvider is forbidden in production-class stages");
    }
    this.masterKey = createHmac("sha256", "vc-local-kek").update(masterSecret, "utf8").digest();
  }

  async generateDataKey(encryptionContext: Record<string, string>) {
    const plaintextKey = randomBytes(32);
    const wrapIv = randomBytes(IV_BYTE_LENGTH);
    const aad = serializeCanonicalAad(encryptionContext);
    const cipher = createCipheriv(AES_ALGO, this.masterKey, wrapIv);
    cipher.setAAD(aad);
    const body = Buffer.concat([cipher.update(plaintextKey), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      plaintextKey,
      encryptedDataKey: Buffer.concat([wrapIv, tag, body]),
      keyId: "local-sim-kek-v1",
    };
  }

  async decryptDataKey(
    encryptedDataKey: Buffer,
    encryptionContext: Record<string, string>,
  ): Promise<Buffer> {
    if (encryptedDataKey.length < IV_BYTE_LENGTH + 16 + 32) {
      throw new Error("Malformed wrapped data key");
    }
    const wrapIv = encryptedDataKey.subarray(0, IV_BYTE_LENGTH);
    const tag = encryptedDataKey.subarray(IV_BYTE_LENGTH, IV_BYTE_LENGTH + 16);
    const body = encryptedDataKey.subarray(IV_BYTE_LENGTH + 16);
    const aad = serializeCanonicalAad(encryptionContext);
    const decipher = createDecipheriv(AES_ALGO, this.masterKey, wrapIv);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]);
  }
}

export async function sealTokenEnvelope(
  plaintext: string,
  aadContext: EnvelopeAadContext,
  keyProvider: DataKeyProvider,
): Promise<string> {
  if (!plaintext) {
    throw new Error("Refusing to encrypt empty token value");
  }
  const encCtx = buildEncryptionContext(aadContext);
  const aadBytes = serializeCanonicalAad(encCtx);
  const { plaintextKey, encryptedDataKey, keyId } = await keyProvider.generateDataKey(encCtx);
  try {
    const iv = randomBytes(IV_BYTE_LENGTH);
    const cipher = createCipheriv(AES_ALGO, plaintextKey, iv);
    cipher.setAAD(aadBytes);
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    const envelope: EncryptedTokenEnvelope = {
      v: 1,
      keyId,
      encryptedDataKeyB64: encryptedDataKey.toString("base64"),
      ivB64: iv.toString("base64"),
      ciphertextB64: ciphertext.toString("base64"),
      tagB64: tag.toString("base64"),
      purpose: aadContext.purpose,
      manufacturer: aadContext.manufacturer,
      generation: aadContext.generation ?? 0,
    };
    return JSON.stringify(envelope);
  } finally {
    plaintextKey.fill(0);
  }
}

export async function openTokenEnvelope(
  serializedEnvelope: string,
  expectedAadContext: EnvelopeAadContext,
  keyProvider: DataKeyProvider,
): Promise<string> {
  const parsed = JSON.parse(serializedEnvelope) as EncryptedTokenEnvelope;
  if (
    parsed.v !== 1 ||
    parsed.purpose !== expectedAadContext.purpose ||
    parsed.manufacturer !== expectedAadContext.manufacturer ||
    parsed.generation !== (expectedAadContext.generation ?? 0)
  ) {
    throw new Error("Token envelope metadata mismatch");
  }

  const encCtx = buildEncryptionContext(expectedAadContext);
  const aadBytes = serializeCanonicalAad(encCtx);
  const plaintextKey = await keyProvider.decryptDataKey(
    Buffer.from(parsed.encryptedDataKeyB64, "base64"),
    encCtx,
  );
  try {
    const decipher = createDecipheriv(
      AES_ALGO,
      plaintextKey,
      Buffer.from(parsed.ivB64, "base64"),
    );
    decipher.setAAD(aadBytes);
    decipher.setAuthTag(Buffer.from(parsed.tagB64, "base64"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(parsed.ciphertextB64, "base64")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  } finally {
    plaintextKey.fill(0);
  }
}
