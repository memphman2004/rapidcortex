import { z } from "zod";
import {
  TESLA_DEFAULT_PARTICIPANT_SCOPES,
  TESLA_OAUTH_CALLBACK_PATH,
  TESLA_PUBLIC_KEY_WELL_KNOWN_PATH,
} from "./constants.js";

export const vehicleConnectManufacturerSchema = z.enum([
  "tesla",
  "manual",
  "mock",
]);
export type VehicleConnectManufacturer = z.infer<typeof vehicleConnectManufacturerSchema>;

export const capabilityStateSchema = z.enum([
  "unsupported",
  "pending_investigation",
  "pending_manufacturer_approval",
  "development",
  "testing",
  "available",
  "temporarily_unavailable",
  "disabled",
]);
export type CapabilityState = z.infer<typeof capabilityStateSchema>;

export const vehicleConnectCapabilitySchema = z.enum([
  "accountLinking",
  "vehicleDiscovery",
  "gpsLocation",
  "parkedStatus",
  "fleetTelemetry",
  "liveExteriorVideo",
  "recordedVideoRetrieval",
  "multipleCameraAngles",
  "nativeVehicleNotifications",
  "manufacturerAppNotifications",
]);
export type VehicleConnectCapability = z.infer<typeof vehicleConnectCapabilitySchema>;

/**
 * Dual-control ManufacturerApprovalRecord (ADR-VC-004).
 * Independent of environment feature flags: emergency Tesla operations NEVER execute
 * without an active, unrevoked, unexpired dual-control approval record on file.
 */
export const manufacturerApprovalRecordSchema = z
  .object({
    approvalId: z.string().trim().min(1).max(128),
    manufacturer: vehicleConnectManufacturerSchema,
    capabilities: z.array(vehicleConnectCapabilitySchema).min(1),
    regions: z.array(z.string().trim().min(2).max(32)).min(1),
    emergencyUseAuthorized: z.boolean(),
    /** Manufacturer written authorization reference / contract identifier. */
    agreementRef: z.string().trim().min(3).max(256),
    /** Hex-encoded SHA-256 digest of the signed manufacturer authorization document. */
    agreementSha256: z.string().regex(/^[a-f0-9]{64}$/i, "agreementSha256 must be 64 hex chars"),
    approvedBy: z.string().trim().min(1).max(128),
    secondApprover: z.string().trim().min(1).max(128),
    approvedAt: z.string().datetime(),
    expiresAt: z.string().datetime().nullable().optional(),
    revokedAt: z.string().datetime().nullable().optional(),
    revokedReason: z.string().trim().max(512).nullable().optional(),
    documentationUrl: z.string().url().optional(),
  })
  .refine((r) => r.approvedBy !== r.secondApprover, {
    message: "Dual control requires approvedBy and secondApprover to be distinct principals",
    path: ["secondApprover"],
  });

export type ManufacturerApprovalRecord = z.infer<typeof manufacturerApprovalRecordSchema>;

const httpsOriginSchema = z
  .string()
  .trim()
  .url()
  .refine((val) => {
    const u = new URL(val);
    const isLocalDev =
      u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
    return (
      (u.protocol === "https:" || isLocalDev) &&
      u.pathname === "/" &&
      !val.endsWith("/") &&
      u.search === "" &&
      u.hash === ""
    );
  }, "Allowed origin must be HTTPS (or localhost in dev) with no trailing slash, path, query, or hash");

/**
 * Validates the complete Tesla Fleet API OAuth & Partner configuration and proves internal consistency
 * between Allowed Origin, Redirect URI, Partner Domain, and Public Key `.well-known` endpoint.
 */
export const teslaOAuthConfigSchema = z
  .object({
    allowedOrigin: httpsOriginSchema,
    redirectUri: z.string().trim().url(),
    fleetApiBaseUrl: httpsOriginSchema,
    publicKeyUrl: z.string().trim().url(),
    authorizeUrl: z.string().trim().url(),
    tokenUrl: z.string().trim().url(),
    partnerDomain: z
      .string()
      .trim()
      .min(3)
      .max(253)
      .regex(/^[a-z0-9.-]+$/i, "partnerDomain must be a bare hostname"),
    // Participant enrollment scopes must be a subset of the minimum-privilege allowlist.
    // A Secrets Manager override can therefore never inject `vehicle_cmds` or any other scope.
    scopes: z
      .array(z.string().trim().min(1))
      .min(1)
      .refine(
        (scopes) =>
          scopes.every((s) =>
            (TESLA_DEFAULT_PARTICIPANT_SCOPES as readonly string[]).includes(s),
          ),
        "scopes must be a subset of the participant enrollment allowlist (vehicle_cmds is not permitted)",
      ),
  })
  .superRefine((cfg, ctx) => {
    const originUrl = new URL(cfg.allowedOrigin);
    const redirectUrl = new URL(cfg.redirectUri);
    const pubKeyUrl = new URL(cfg.publicKeyUrl);

    if (redirectUrl.origin !== originUrl.origin) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["redirectUri"],
        message: `redirectUri origin (${redirectUrl.origin}) must match allowedOrigin (${originUrl.origin})`,
      });
    }
    if (redirectUrl.pathname !== TESLA_OAUTH_CALLBACK_PATH) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["redirectUri"],
        message: `redirectUri path must be ${TESLA_OAUTH_CALLBACK_PATH}`,
      });
    }
    if (pubKeyUrl.origin !== originUrl.origin) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["publicKeyUrl"],
        message: `publicKeyUrl origin (${pubKeyUrl.origin}) must match allowedOrigin (${originUrl.origin})`,
      });
    }
    if (pubKeyUrl.pathname !== TESLA_PUBLIC_KEY_WELL_KNOWN_PATH) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["publicKeyUrl"],
        message: `publicKeyUrl path must be ${TESLA_PUBLIC_KEY_WELL_KNOWN_PATH}`,
      });
    }
    if (cfg.partnerDomain.toLowerCase() !== originUrl.hostname.toLowerCase()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["partnerDomain"],
        message: `partnerDomain (${cfg.partnerDomain}) must match allowedOrigin hostname (${originUrl.hostname})`,
      });
    }
  });

export type TeslaOAuthConfig = z.infer<typeof teslaOAuthConfigSchema>;

/**
 * Strict: a client can never supply `scope`/`scopes` (or anything else). Scopes are chosen
 * server-side from the allowlist only.
 */
export const teslaOAuthStartRequestSchema = z
  .object({
    returnPath: z
      .string()
      .trim()
      .max(256)
      .refine(
        (p) => p.startsWith("/") && !p.startsWith("//") && !p.includes("\\"),
        "returnPath must be a relative same-origin path",
      )
      .optional(),
  })
  .strict();
export type TeslaOAuthStartRequest = z.infer<typeof teslaOAuthStartRequestSchema>;

export const teslaOAuthCallbackQuerySchema = z.object({
  code: z.string().trim().min(1).max(4096).optional(),
  state: z.string().trim().min(16).max(512).optional(),
  error: z.string().trim().max(128).optional(),
  error_description: z.string().trim().max(512).optional(),
  issuer: z.string().trim().url().optional(),
});
export type TeslaOAuthCallbackQuery = z.infer<typeof teslaOAuthCallbackQuerySchema>;

export const teslaTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  id_token: z.string().min(1).optional(),
  expires_in: z.number().int().positive(),
  token_type: z.string().min(1).default("Bearer"),
  scope: z.string().optional(),
});
export type TeslaTokenResponse = z.infer<typeof teslaTokenResponseSchema>;

export const teslaVirtualKeyStatusSchema = z.enum([
  "unpaired",
  "pairing_initiated",
  "paired",
  "revoked",
]);
export type TeslaVirtualKeyStatus = z.infer<typeof teslaVirtualKeyStatusSchema>;

export const teslaConnectionStatusSchema = z.enum([
  "active",
  "reauth_required",
  "revoked",
]);
export type TeslaConnectionStatus = z.infer<typeof teslaConnectionStatusSchema>;

export const teslaPartnerRegisterRequestSchema = z.object({
  domain: z
    .string()
    .trim()
    .min(3)
    .max(253)
    .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i, "domain must be a valid FQDN without scheme or path"),
});
export type TeslaPartnerRegisterRequest = z.infer<typeof teslaPartnerRegisterRequestSchema>;

export const teslaPartnerRegisterResponseSchema = z.object({
  response: z
    .object({
      client_id: z.string().optional(),
      name: z.string().optional(),
      domain: z.string(),
      public_key: z.string().optional(),
      created_at: z.string().optional(),
      updated_at: z.string().optional(),
    })
    .passthrough(),
});
export type TeslaPartnerRegisterResponse = z.infer<typeof teslaPartnerRegisterResponseSchema>;

/**
 * ASN.1 DER prefix for an uncompressed EC `secp256r1` (`prime256v1` / NIST P-256) SubjectPublicKeyInfo:
 *   30 59                                 SEQUENCE (89 bytes)
 *     30 13                               SEQUENCE (19 bytes)
 *       06 07 2a 86 48 ce 3d 02 01        OID 1.2.840.10045.2.1 (id-ecPublicKey)
 *       06 08 2a 86 48 ce 3d 03 01 07     OID 1.2.840.10045.3.1.7 (prime256v1 / secp256r1)
 *     03 42 00 04                         BIT STRING (66 bytes, 0 unused bits, 0x04 uncompressed point)
 *   followed by 64 bytes (X || Y, 32 bytes each) => total 91 DER bytes.
 *
 * Pure byte-level validation works identically in Node.js Lambdas and Edge/Web runtimes
 * without requiring native OpenSSL bindings, and guarantees we NEVER accidentally host
 * a private key, RSA key, or wrong curve (e.g., secp384r1 / secp256k1).
 */
const SECP256R1_SPKI_DER_PREFIX = new Uint8Array([
  0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01,
  0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
  0x04,
]);
const SECP256R1_SPKI_DER_LENGTH = 91;

function decodeBase64Strict(b64: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) {
    return null;
  }
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export type PublicKeyValidationResult =
  | { valid: true; normalizedPem: string }
  | { valid: false; reason: string };

/**
 * Validates that a PEM string is strictly a single PEM-encoded EC `secp256r1` (`prime256v1`)
 * uncompressed SPKI public key, and never contains private-key blocks.
 */
export function validateSecp256r1PublicKeyPem(pem: string): PublicKeyValidationResult {
  const trimmed = pem.trim();
  if (!trimmed) {
    return { valid: false, reason: "Public key PEM is empty" };
  }
  if (/PRIVATE KEY/i.test(trimmed)) {
    return { valid: false, reason: "Refusing PEM containing PRIVATE KEY material" };
  }
  const match = /^-----BEGIN PUBLIC KEY-----\r?\n([A-Za-z0-9+/=\r\n]+)\r?\n-----END PUBLIC KEY-----$/.exec(
    trimmed,
  );
  if (!match) {
    return {
      valid: false,
      reason: "PEM must have exact -----BEGIN PUBLIC KEY----- / -----END PUBLIC KEY----- framing",
    };
  }
  const b64 = match[1].replace(/[\r\n]/g, "");
  const der = decodeBase64Strict(b64);
  if (!der || der.length !== SECP256R1_SPKI_DER_LENGTH) {
    return {
      valid: false,
      reason: `Expected ${SECP256R1_SPKI_DER_LENGTH}-byte uncompressed P-256 SPKI DER, got ${der?.length ?? "invalid base64"}`,
    };
  }
  for (let i = 0; i < SECP256R1_SPKI_DER_PREFIX.length; i += 1) {
    if (der[i] !== SECP256R1_SPKI_DER_PREFIX[i]) {
      return {
        valid: false,
        reason: "SPKI algorithm/curve OID is not uncompressed EC prime256v1 (secp256r1)",
      };
    }
  }
  const lines = b64.match(/.{1,64}/g) ?? [b64];
  const normalizedPem = `-----BEGIN PUBLIC KEY-----\n${lines.join("\n")}\n-----END PUBLIC KEY-----\n`;
  return { valid: true, normalizedPem };
}
