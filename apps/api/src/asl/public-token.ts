import crypto from "crypto";
import { env } from "../lib/env.js";
import { resolvePlainOrSecretArn } from "../lib/runtimeSecrets.js";

export interface AslPublicCallerTokenClaims {
  jti: string;
  agencyId: string;
  sessionId: string;
  scope: "asl_caller";
  exp: number;
  iat: number;
}

function base64UrlEncode(buf: Buffer | string): string {
  const raw = typeof buf === "string" ? Buffer.from(buf, "utf8") : buf;
  return raw.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(str: string): Buffer {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, "base64");
}

async function resolveSigningSecret(): Promise<string> {
  const fromArn = await resolvePlainOrSecretArn(undefined, env.aslPublicTokenSecretArn, {
    preferredField: "secret",
  });
  if (fromArn) return fromArn;
  if (env.aslMock || process.env.NODE_ENV === "test") {
    return "nexcort-asl-local-test-signing-key-32b";
  }
  throw new Error("ASL_PUBLIC_TOKEN_SECRET_ARN is not configured");
}

export function hashAslPublicTokenId(jti: string): string {
  return crypto.createHash("sha256").update(jti).digest("hex");
}

export async function signAslPublicCallerToken(params: {
  jti: string;
  agencyId: string;
  sessionId: string;
  ttlSeconds: number;
}): Promise<{ token: string; expiresAt: string; tokenHash: string }> {
  const secret = await resolveSigningSecret();
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + Math.max(60, Math.min(10_800, params.ttlSeconds));
  const claims: AslPublicCallerTokenClaims = {
    jti: params.jti,
    agencyId: params.agencyId,
    sessionId: params.sessionId,
    scope: "asl_caller",
    iat,
    exp,
  };
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64UrlEncode(JSON.stringify(claims));
  const mac = crypto.createHmac("sha256", secret).update(`${header}.${payload}`).digest();
  return {
    token: `${header}.${payload}.${base64UrlEncode(mac)}`,
    expiresAt: new Date(exp * 1000).toISOString(),
    tokenHash: hashAslPublicTokenId(params.jti),
  };
}

export async function verifyAslPublicCallerToken(
  token: string,
): Promise<AslPublicCallerTokenClaims | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts as [string, string, string];
    const secret = await resolveSigningSecret();
    const expected = crypto.createHmac("sha256", secret).update(`${header}.${payload}`).digest();
    const actual = base64UrlDecode(sig);
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
      return null;
    }
    const claims = JSON.parse(base64UrlDecode(payload).toString("utf8")) as Partial<AslPublicCallerTokenClaims>;
    if (
      claims.scope !== "asl_caller" ||
      !claims.jti ||
      !claims.agencyId ||
      !claims.sessionId ||
      typeof claims.exp !== "number"
    ) {
      return null;
    }
    if (claims.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }
    return claims as AslPublicCallerTokenClaims;
  } catch {
    return null;
  }
}
