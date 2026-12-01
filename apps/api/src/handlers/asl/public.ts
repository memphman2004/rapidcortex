import type { APIGatewayProxyEventV2, APIGatewayProxyHandlerV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { withCorrelationHeaders } from "../../lib/correlation.js";
import { env } from "../../lib/env.js";
import { badRequest, badRequestFromZod, jsonStatus, ok, serverError, serviceUnavailable } from "../../lib/response.js";
import { logAslEvent } from "../../asl/audit-redactor.js";
import { AslGatewayError, aslGateway } from "../../asl/gateway.js";

function getPath(event: APIGatewayProxyEventV2): string {
  return event.rawPath ?? event.requestContext?.http?.path ?? "";
}

function getSegments(path: string): string[] {
  const idx = path.indexOf("/api/public/asl");
  if (idx < 0) return [];
  return path
    .slice(idx + "/api/public/asl".length)
    .split("/")
    .filter(Boolean)
    .map((s) => decodeURIComponent(s));
}

function mapError(err: unknown): APIGatewayProxyResultV2 {
  if (err instanceof AslGatewayError) {
    return jsonStatus(
      {
        error: err.normalized.message,
        code: err.normalized.code,
        accessibilityAlternatives: err.normalized.accessibilityAlternatives,
      },
      err.normalized.statusCode,
    );
  }
  if (err && typeof err === "object" && "name" in err && (err as { name: string }).name === "ZodError") {
    return badRequestFromZod(err as Parameters<typeof badRequestFromZod>[0]);
  }
  logAslEvent(
    "asl.public_unhandled_error",
    { error: err instanceof Error ? err.message : String(err) },
    "error",
  );
  return serverError("Internal public ASL endpoint error");
}

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  const res = await handlePublic(event);
  return withCorrelationHeaders(event, res);
};

async function handlePublic(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  if (!env.enableAslTranslation) {
    return serviceUnavailable("NexCort iQ Translate — ASL is disabled.");
  }

  const method = (event.requestContext?.http?.method ?? "GET").toUpperCase();
  const segments = getSegments(getPath(event));

  try {
    // POST /api/public/asl/webhooks/sorenson
    if (method === "POST" && segments[0] === "webhooks" && segments[1] === "sorenson") {
      if (!event.body) return badRequest("Missing webhook body");
      const headers = event.headers ?? {};
      const signatureHeader =
        headers["x-sorenson-signature"] ?? headers["X-Sorenson-Signature"];
      const timestampHeader =
        headers["x-sorenson-timestamp"] ?? headers["X-Sorenson-Timestamp"];
      const result = await aslGateway.processSorensonWebhook({
        rawBody: event.body,
        signatureHeader,
        timestampHeader,
      });
      return ok(result);
    }

    // GET/POST /api/public/asl/sessions/:token
    if (segments[0] === "sessions" && segments[1]) {
      const token = segments[1];
      if (method === "GET") {
        const resolved = await aslGateway.resolvePublicCallerSession(token);
        return ok({ session: resolved.view });
      }
      if (method === "POST") {
        let body: unknown = {};
        try {
          body = JSON.parse(event.body ?? "{}");
        } catch {
          return badRequest("Invalid JSON body");
        }
        const view = await aslGateway.executePublicCallerAction(token, body);
        return ok({ session: view });
      }
    }

    return badRequest("Unsupported public ASL route");
  } catch (err) {
    return mapError(err);
  }
}
