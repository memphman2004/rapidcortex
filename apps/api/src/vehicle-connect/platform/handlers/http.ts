/** Small HTTP helpers local to Vehicle Connect handlers (JSON envelope, safe route matching, correlation headers). */
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { newCorrelationId } from "rapid-cortex-shared/vehicle-connect/platform";

export function json(statusCode: number, body: unknown, correlationId: string): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Correlation-Id": correlationId,
    },
    body: JSON.stringify(body),
  };
}

export const ok = (data: unknown, cid: string) => json(200, { success: true, data }, cid);
export const created = (data: unknown, cid: string) => json(201, { success: true, data }, cid);
export const fail = (status: number, error: string, cid: string, extra?: Record<string, unknown>) =>
  json(status, { success: false, error, ...extra }, cid);

export function correlationIdFrom(event: APIGatewayProxyEventV2): string {
  const header = event.headers?.["x-correlation-id"] ?? event.headers?.["X-Correlation-Id"];
  // Accept a caller-supplied id only if it is a well-formed vc- id; otherwise mint one.
  return header && /^vc-[A-Za-z0-9-]{8,64}$/.test(header) ? header : newCorrelationId();
}

export function parseJsonBody(event: APIGatewayProxyEventV2): { ok: true; value: unknown } | { ok: false } {
  if (!event.body) return { ok: true, value: {} };
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

/** Returns the path after `prefix` (without leading/trailing slashes), or null if the path is outside the prefix. */
export function subPath(event: APIGatewayProxyEventV2, prefix: string): string | null {
  const raw = event.rawPath ?? event.requestContext?.http?.path ?? "";
  const path = raw.replace(/\/+$/, "");
  if (path === prefix) return "";
  if (!path.startsWith(`${prefix}/`)) return null;
  const rest = path.slice(prefix.length + 1);
  // Reject traversal-ish or encoded separators outright.
  if (/(^|\/)\.\.?(\/|$)/.test(rest) || /%2f|%5c/i.test(rest)) return null;
  return rest;
}

export function methodOf(event: APIGatewayProxyEventV2): string {
  return (event.requestContext?.http?.method ?? "GET").toUpperCase();
}

export function jwtClaimsOf(event: APIGatewayProxyEventV2): Record<string, unknown> | null {
  const claims = (event.requestContext as { authorizer?: { jwt?: { claims?: Record<string, unknown> } } } | undefined)?.authorizer?.jwt?.claims;
  return claims && typeof claims === "object" ? claims : null;
}
