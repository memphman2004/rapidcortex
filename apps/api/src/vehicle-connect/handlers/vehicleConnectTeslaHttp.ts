/**
 * Internal BFF-to-API Lambda handler for Vehicle Connect Tesla OAuth & Public Key endpoints.
 *
 * Routes (invoked server-to-server from `apps/vehicle-connect` BFF over TLS + HMAC assertion,
 * never directly from browsers):
 *   - `GET  /api/internal/vehicle-connect/tesla/public-key.pem`
 *   - `POST /api/internal/vehicle-connect/tesla/oauth/start`
 *   - `POST /api/internal/vehicle-connect/tesla/oauth/callback`
 *   - `POST /api/internal/vehicle-connect/tesla/virtual-key/initiate`
 *   - `POST /api/internal/vehicle-connect/tesla/revoke`
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { z } from "zod";
import {
  readVehicleConnectFlags,
  resolveVehicleConnectGate,
  type VehicleConnectGateContext,
} from "rapid-cortex-shared/vehicle-connect";
import { TeslaOAuthError, type TeslaOAuthService } from "../tesla/teslaOAuthService.js";
import type { TeslaPartnerService } from "../tesla/teslaPartnerService.js";
import type { TeslaSecretsProvider } from "../tesla/teslaSecrets.js";

const bffParticipantSessionSchema = z
  .object({
    participantId: z.string().min(8).max(128),
    authTimeEpochSeconds: z.number().int().positive(),
    mfaEnrolled: z.boolean().optional(),
    mfaVerifiedInSession: z.boolean().optional(),
  })
  .strict();

const bffStartBodySchema = z
  .object({
    session: bffParticipantSessionSchema,
    returnPath: z.string().optional(),
  })
  .strict();

const bffCallbackBodySchema = z
  .object({
    query: z.record(z.string().optional()),
    browserBindingCookieValue: z.string().min(16).max(512).optional(),
    /** Participant from the signed-in session cookie, when one accompanies the callback. Must match the state's participant. */
    sessionParticipantId: z.string().min(8).max(128).optional(),
  })
  .strict();

const bffParticipantOnlyBodySchema = z
  .object({
    participantId: z.string().min(8).max(128),
  })
  .strict();

export interface VehicleConnectTeslaHttpDeps {
  oauthService: TeslaOAuthService;
  partnerService: TeslaPartnerService;
  secrets: TeslaSecretsProvider;
  getBffHmacSecret: () => Promise<string>;
  getGateContext?: () => VehicleConnectGateContext;
}

function jsonResponse(statusCode: number, body: Record<string, unknown>): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
    body: JSON.stringify(body),
  };
}

export function verifyBffHmacSignature(params: {
  secret: string;
  timestampHeader: string | undefined;
  signatureHeader: string | undefined;
  method: string;
  path: string;
  rawBody: string;
  nowEpochSeconds?: number;
}): boolean {
  const { secret, timestampHeader, signatureHeader, method, path, rawBody } = params;
  if (!secret || !timestampHeader || !signatureHeader) return false;

  const ts = Number(timestampHeader);
  const nowSec = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isInteger(ts) || Math.abs(nowSec - ts) > 60) return false;

  const canonical = `${ts}.${method.toUpperCase()}.${path}.${rawBody}`;
  const expectedHex = createHmac("sha256", secret).update(canonical, "utf8").digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "utf8");
  const providedBuf = Buffer.from(signatureHeader.trim().toLowerCase(), "utf8");
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

export function createVehicleConnectTeslaHttpHandler(deps: VehicleConnectTeslaHttpDeps) {
  const resolveCtx = (): VehicleConnectGateContext =>
    deps.getGateContext
      ? deps.getGateContext()
      : {
          deploymentStage: process.env.DEPLOYMENT_STAGE ?? process.env.STAGE ?? "dev",
          flags: readVehicleConnectFlags(process.env),
          manufacturer: "tesla",
        };

  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
    const method = event.requestContext.http.method.toUpperCase();
    const path = event.rawPath;
    const rawBody = event.body ?? "";

    // Public-key read path still requires internal BFF HMAC so only `connect.nexcortiq.us` BFF calls it.
    const hmacSecret = await deps.getBffHmacSecret().catch(() => "");
    const headersLower = Object.fromEntries(
      Object.entries(event.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
    );
    const sigOk = verifyBffHmacSignature({
      secret: hmacSecret,
      timestampHeader: headersLower["x-vc-bff-timestamp"],
      signatureHeader: headersLower["x-vc-bff-signature"],
      method,
      path,
      rawBody,
    });
    if (!sigOk) {
      return jsonResponse(401, { error: "UNAUTHORIZED_BFF_CALLER" });
    }

    try {
      if (method === "GET" && path === "/api/internal/vehicle-connect/tesla/public-key.pem") {
        const pubGate = resolveVehicleConnectGate("tesla_public_key_hosting", resolveCtx());
        if (!pubGate.allowed) {
          return jsonResponse(404, { error: "PUBLIC_KEY_HOSTING_DISABLED" });
        }
        const { publicKeyPem } = await deps.secrets.getPublicKeyPem();
        return {
          statusCode: 200,
          headers: {
            "Content-Type": "application/x-pem-file; charset=utf-8",
            "Cache-Control": "public, max-age=300",
          },
          body: publicKeyPem,
        };
      }

      const parsedJson = rawBody ? (JSON.parse(rawBody) as unknown) : {};

      if (method === "POST" && path === "/api/internal/vehicle-connect/tesla/oauth/start") {
        const parsed = bffStartBodySchema.safeParse(parsedJson);
        if (!parsed.success) {
          return jsonResponse(400, { error: "INVALID_REQUEST" });
        }
        const result = await deps.oauthService.startOAuthLinking(parsed.data.session, {
          returnPath: parsed.data.returnPath,
        });
        return jsonResponse(200, result);
      }

      if (method === "POST" && path === "/api/internal/vehicle-connect/tesla/oauth/callback") {
        const parsed = bffCallbackBodySchema.safeParse(parsedJson);
        if (!parsed.success) {
          return jsonResponse(400, { error: "INVALID_REQUEST" });
        }
        const result = await deps.oauthService.handleOAuthCallback({
          query: parsed.data.query,
          browserBindingCookieValue: parsed.data.browserBindingCookieValue,
          expectedParticipantId: parsed.data.sessionParticipantId,
        });
        return jsonResponse(200, result);
      }

      if (method === "POST" && path === "/api/internal/vehicle-connect/tesla/virtual-key/initiate") {
        const parsed = bffParticipantOnlyBodySchema.safeParse(parsedJson);
        if (!parsed.success) {
          return jsonResponse(400, { error: "INVALID_REQUEST" });
        }
        const result = await deps.partnerService.initiateVirtualKeyPairing(
          parsed.data.participantId,
        );
        return jsonResponse(200, result);
      }

      if (method === "POST" && path === "/api/internal/vehicle-connect/tesla/revoke") {
        const parsed = bffParticipantOnlyBodySchema.safeParse(parsedJson);
        if (!parsed.success) {
          return jsonResponse(400, { error: "INVALID_REQUEST" });
        }
        await deps.oauthService.revokeParticipantConnection(parsed.data.participantId);
        return jsonResponse(200, { revoked: true });
      }

      return jsonResponse(404, { error: "NOT_FOUND" });
    } catch (err) {
      if (err instanceof TeslaOAuthError) {
        return jsonResponse(err.statusCode, {
          error: err.code,
          message: err.message,
        });
      }
      return jsonResponse(500, { error: "INTERNAL_ERROR" });
    }
  };
}
