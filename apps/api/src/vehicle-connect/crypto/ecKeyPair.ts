/**
 * EC `secp256r1` (`prime256v1` / NIST P-256) key-pair generation and verification
 * for the Tesla Fleet API third-party application public key (`/.well-known/appspecific/com.tesla.3p.public-key.pem`)
 * and future Vehicle Command Protocol / Virtual Key signing.
 *
 * IMPORTANT: Key generation is NEVER executed automatically at module load or server startup.
 * Production key pairs are generated only via `scripts/bootstrap-tesla-fleet-keypair.sh`
 * with explicit operator authorization and stored in AWS Secrets Manager (`rapid-cortex/vehicle-connect/tesla-ec-keypair-{stage}`).
 */

import {
  createPrivateKey,
  createPublicKey,
  createSign,
  createVerify,
  generateKeyPairSync,
  randomBytes,
} from "node:crypto";
import { validateSecp256r1PublicKeyPem } from "rapid-cortex-shared/vehicle-connect";

export interface TeslaEcKeyPair {
  kid: string;
  curve: "prime256v1";
  /** SPKI PEM (`-----BEGIN PUBLIC KEY-----`) — safe to publish at `/.well-known/appspecific/com.tesla.3p.public-key.pem`. */
  publicKeyPem: string;
  /** PKCS#8 PEM (`-----BEGIN PRIVATE KEY-----`) — NEVER log, serialize to responses, or store outside Secrets Manager. */
  privateKeyPem: string;
  createdAt: string;
}

/**
 * Generates a fresh EC `prime256v1` (`secp256r1`) key pair and runs a round-trip
 * SPKI + ECDSA-SHA256 verification before returning.
 */
export function generateTeslaSecp256r1KeyPair(kid?: string): TeslaEcKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  const verification = verifyTeslaSecp256r1KeyPair(publicKey, privateKey);
  if (!verification.valid) {
    throw new Error(`Generated EC key pair failed self-verification: ${verification.reason}`);
  }

  const now = new Date();
  const resolvedKid =
    kid?.trim() ||
    `tesla-p256-${now.toISOString().slice(0, 10)}-${randomBytes(3).toString("hex")}`;

  return {
    kid: resolvedKid,
    curve: "prime256v1",
    publicKeyPem: verification.normalizedPublicKeyPem,
    privateKeyPem: privateKey,
    createdAt: now.toISOString(),
  };
}

export type KeyPairVerificationResult =
  | { valid: true; normalizedPublicKeyPem: string }
  | { valid: false; reason: string };

/**
 * Verifies that `publicKeyPem` is a valid uncompressed EC `prime256v1` (`secp256r1`) SPKI public key,
 * `privateKeyPem` is a matching EC `prime256v1` private key, and an ECDSA-SHA256 signature round-trips.
 */
export function verifyTeslaSecp256r1KeyPair(
  publicKeyPem: string,
  privateKeyPem: string,
): KeyPairVerificationResult {
  const pubCheck = validateSecp256r1PublicKeyPem(publicKeyPem);
  if (!pubCheck.valid) {
    return { valid: false, reason: pubCheck.reason };
  }

  try {
    const privObj = createPrivateKey({ key: privateKeyPem, format: "pem" });
    if (privObj.asymmetricKeyType !== "ec") {
      return { valid: false, reason: `Private key must be EC, got ${privObj.asymmetricKeyType ?? "unknown"}` };
    }
    const curve = privObj.asymmetricKeyDetails?.namedCurve;
    if (curve !== "prime256v1") {
      return { valid: false, reason: `Private key curve must be prime256v1, got ${curve ?? "unknown"}` };
    }

    const derivedPubPem = createPublicKey(privObj)
      .export({ type: "spki", format: "pem" })
      .toString();
    const derivedCheck = validateSecp256r1PublicKeyPem(derivedPubPem);
    if (!derivedCheck.valid || derivedCheck.normalizedPem !== pubCheck.normalizedPem) {
      return { valid: false, reason: "Public key PEM does not match private key" };
    }

    const challenge = randomBytes(32);
    const signer = createSign("SHA256");
    signer.update(challenge);
    signer.end();
    const sig = signer.sign(privObj);

    const verifier = createVerify("SHA256");
    verifier.update(challenge);
    verifier.end();
    if (!verifier.verify(pubCheck.normalizedPem, sig)) {
      return { valid: false, reason: "ECDSA-SHA256 signature verification failed" };
    }

    return { valid: true, normalizedPublicKeyPem: pubCheck.normalizedPem };
  } catch (err) {
    return {
      valid: false,
      reason: err instanceof Error ? err.message : "Invalid EC key pair",
    };
  }
}
