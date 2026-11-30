/**
 * Participant identity (ADR-VC-001). Participant tokens come ONLY from the participant API Gateway JWT
 * authorizer (dedicated user pool + app client). Claims are read from `requestContext.authorizer.jwt.claims`;
 * raw Authorization headers are never parsed here. Agency users and agency tokens are never participants.
 */
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { jwtClaimsOf } from "./http.js";

export interface ParticipantIdentity {
  participantId: string;
}

export interface ParticipantAuthConfig {
  /** `https://cognito-idp.<region>.amazonaws.com/<participantPoolId>` */
  issuer: string;
  clientId: string;
}

export type ParticipantAuthResult = { ok: true; identity: ParticipantIdentity } | { ok: false; status: 401 | 403; reason: string };

export function authenticateParticipant(event: APIGatewayProxyEventV2, config: ParticipantAuthConfig | undefined): ParticipantAuthResult {
  if (!config?.issuer || !config.clientId) return { ok: false, status: 401, reason: "PARTICIPANT_AUTH_NOT_CONFIGURED" };
  const claims = jwtClaimsOf(event);
  if (!claims || typeof claims.sub !== "string" || !claims.sub) return { ok: false, status: 401, reason: "NO_CLAIMS" };
  if (claims.iss !== config.issuer) return { ok: false, status: 403, reason: "WRONG_ISSUER" };
  const audience = claims.client_id ?? claims.aud;
  if (audience !== config.clientId) return { ok: false, status: 403, reason: "WRONG_CLIENT" };
  // Agency/RC role attributes must never appear on a participant token.
  if (claims["custom:role"] !== undefined || claims["custom:agencyId"] !== undefined) return { ok: false, status: 403, reason: "AGENCY_CLAIMS_PRESENT" };
  return { ok: true, identity: { participantId: claims.sub } };
}

/** True if the verified claims were issued by the participant pool (used by agency routes as defense in depth). */
export function isParticipantToken(event: APIGatewayProxyEventV2, participantIssuer: string | undefined): boolean {
  const claims = jwtClaimsOf(event);
  return Boolean(claims && participantIssuer && claims.iss === participantIssuer);
}
