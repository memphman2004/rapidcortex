import type { APIGatewayProxyEventV2, APIGatewayProxyHandlerV2, APIGatewayProxyResultV2 } from "aws-lambda";
import {
  aslUsageQuerySchema,
  canApproveAslAnnouncement,
  canEscalateAslToHuman,
  canManageAslPolicy,
  canStartAslSession,
  canViewAslSession,
  canViewAslUsageAndStatus,
  createAslSessionSchema,
  type UserContext,
} from "rapid-cortex-shared";
import { AuthorizationService, type Permission } from "rapid-cortex-security";
import { ACCOUNT_INACTIVE_MESSAGE, getUserContext, isUserAccountActive } from "../../lib/auth.js";
import { withCorrelationHeaders } from "../../lib/correlation.js";
import { env } from "../../lib/env.js";
import { operationalPasswordBlock } from "../../lib/operationalPasswordGate.js";
import {
  authFailure,
  badRequest,
  badRequestFromZod,
  forbidden,
  jsonStatus,
  ok,
  serverError,
  serviceUnavailable,
} from "../../lib/response.js";
import { logAslEvent } from "../../asl/audit-redactor.js";
import { AslGatewayError, aslGateway } from "../../asl/gateway.js";

const authz = new AuthorizationService();

function parseBody(raw: string | undefined): unknown {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function getPath(event: APIGatewayProxyEventV2): string {
  return event.rawPath ?? event.requestContext?.http?.path ?? "";
}

/**
 * Normalizes both `/api/asl/...`, `/api/v1/asl/...`, and `/v1/asl/...` to route segments.
 */
function getAslSegments(path: string): string[] {
  const normalized = path.replace(/^\/api\/v1\/asl/, "/api/asl").replace(/^\/v1\/asl/, "/api/asl");
  const idx = normalized.indexOf("/api/asl");
  if (idx < 0) return [];
  return normalized
    .slice(idx + "/api/asl".length)
    .split("/")
    .filter(Boolean)
    .map((s) => decodeURIComponent(s));
}

function resolveScopedAgencyId(user: UserContext, requestedAgencyId?: string): string | null {
  const req = requestedAgencyId?.trim();
  if (!req || req === user.agencyId) {
    return user.agencyId || (user.role === "rcsuperadmin" ? "platform" : "");
  }
  // Strict tenant isolation: only rcsuperadmin is exempt from agencyId scoping.
  if (user.role === "rcsuperadmin") {
    return req;
  }
  return null;
}

function hasPermissionOrFallback(
  user: UserContext,
  permission: Permission,
  sharedPredicate: (u: Pick<UserContext, "role" | "agencyId">, agencyId: string) => boolean,
  agencyId: string,
): boolean {
  if (authz.canPerform(user, permission)) return true;
  // Explicit bridge for roles such as VENUE_GUEST_SERVICES / HOSPITAL_COORDINATOR where
  // AuthorizationService matrix intentionally remains minimal while ASL escalation is allowed.
  return sharedPredicate(user, agencyId);
}

async function authenticate(
  event: APIGatewayProxyEventV2,
): Promise<{ user: UserContext } | { response: APIGatewayProxyResultV2 }> {
  const user = await getUserContext(event);
  if (!user) return { response: authFailure(event) };
  if (!isUserAccountActive(user)) return { response: authFailure(event, ACCOUNT_INACTIVE_MESSAGE) };
  const blocked = operationalPasswordBlock(user);
  if (blocked) return { response: blocked };
  if (!env.enableAslTranslation) {
    return { response: serviceUnavailable("NexCort iQ Translate — ASL is disabled.") };
  }
  return { user };
}

function mapGatewayError(err: unknown): APIGatewayProxyResultV2 {
  if (err instanceof AslGatewayError) {
    return jsonStatus(
      {
        error: err.normalized.message,
        code: err.normalized.code,
        provider: err.normalized.provider,
        retryable: err.normalized.retryable,
        accessibilityAlternatives: err.normalized.accessibilityAlternatives,
        details: err.normalized.details,
      },
      err.normalized.statusCode,
    );
  }
  if (err && typeof err === "object" && "name" in err && (err as { name: string }).name === "ZodError") {
    return badRequestFromZod(err as Parameters<typeof badRequestFromZod>[0]);
  }
  logAslEvent(
    "asl.http_unhandled_error",
    { error: err instanceof Error ? err.message : String(err) },
    "error",
  );
  return serverError("Internal ASL gateway error");
}

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  const res = await handleRequest(event);
  return withCorrelationHeaders(event, res);
};

async function handleRequest(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const auth = await authenticate(event);
  if ("response" in auth) return auth.response;
  const { user } = auth;

  const method = (event.requestContext?.http?.method ?? "GET").toUpperCase();
  const segments = getAslSegments(getPath(event));
  const query = event.queryStringParameters ?? {};

  try {
    // GET /api/asl/providers/status
    if (method === "GET" && segments[0] === "providers" && segments[1] === "status") {
      const agencyId = resolveScopedAgencyId(user, query.agencyId);
      if (!agencyId) return forbidden("Cross-tenant ASL provider status denied");
      if (
        !hasPermissionOrFallback(
          user,
          "asl.usage.view",
          (u, a) => canViewAslUsageAndStatus(u, a) || canViewAslSession(u, a),
          agencyId,
        )
      ) {
        return forbidden();
      }
      const providers = await aslGateway.getProvidersStatus(agencyId);
      return ok({ agencyId, providers });
    }

    // GET /api/asl/usage
    if (method === "GET" && segments[0] === "usage") {
      const parsed = aslUsageQuerySchema.safeParse({
        agencyId: query.agencyId,
        period: query.period,
      });
      if (!parsed.success) return badRequestFromZod(parsed.error);
      const agencyId = resolveScopedAgencyId(user, parsed.data.agencyId);
      if (!agencyId) return forbidden("Cross-tenant ASL usage access denied");
      if (!hasPermissionOrFallback(user, "asl.usage.view", canViewAslUsageAndStatus, agencyId)) {
        return forbidden();
      }
      const usage = await aslGateway.getUsageSummary(agencyId, parsed.data.period);
      return ok({ usage });
    }

    // GET/PUT /api/asl/admin/policy
    if (segments[0] === "admin" && segments[1] === "policy") {
      if (method === "GET") {
        const agencyId = resolveScopedAgencyId(user, query.agencyId);
        if (!agencyId) return forbidden("Cross-tenant ASL policy access denied");
        if (
          !hasPermissionOrFallback(
            user,
            "asl.usage.view",
            (u, a) => canManageAslPolicy(u, a) || canViewAslUsageAndStatus(u, a),
            agencyId,
          )
        ) {
          return forbidden();
        }
        return ok({ policy: await aslGateway.getPolicy(agencyId) });
      }
      if (method === "PUT" || method === "PATCH") {
        const body = parseBody(event.body);
        if (body === null || typeof body !== "object") return badRequest("Invalid JSON body");
        const requestedAgency = (body as { agencyId?: string }).agencyId ?? query.agencyId;
        const agencyId = resolveScopedAgencyId(user, requestedAgency);
        if (!agencyId) return forbidden("Cross-tenant ASL policy mutation denied");
        if (!hasPermissionOrFallback(user, "asl.policy.manage", canManageAslPolicy, agencyId)) {
          return forbidden();
        }
        const policy = await aslGateway.updatePolicy(agencyId, user, body);
        return ok({ policy });
      }
    }

    // GET/PUT /api/asl/admin/providers
    if (segments[0] === "admin" && segments[1] === "providers") {
      if (method === "GET") {
        const agencyId = resolveScopedAgencyId(user, query.agencyId);
        if (!agencyId) return forbidden("Cross-tenant ASL provider config access denied");
        if (
          !hasPermissionOrFallback(
            user,
            "asl.usage.view",
            (u, a) => canManageAslPolicy(u, a) || canViewAslUsageAndStatus(u, a),
            agencyId,
          )
        ) {
          return forbidden();
        }
        const config = await aslGateway.getProviderConfig(agencyId);
        return ok({ config });
      }
      if (method === "PUT" || method === "PATCH") {
        const body = parseBody(event.body);
        if (body === null || typeof body !== "object") return badRequest("Invalid JSON body");
        const requestedAgency = (body as { agencyId?: string }).agencyId ?? query.agencyId;
        const agencyId = resolveScopedAgencyId(user, requestedAgency);
        if (!agencyId) return forbidden("Cross-tenant ASL provider mutation denied");
        if (!hasPermissionOrFallback(user, "asl.policy.manage", canManageAslPolicy, agencyId)) {
          return forbidden();
        }
        const config = await aslGateway.updateProviderConfig(agencyId, user, body);
        return ok({ config });
      }
    }

    // Announcements: GET/POST /api/asl/announcements, POST /api/asl/announcements/:id/approve
    if (segments[0] === "announcements") {
      if (method === "GET" && segments.length === 1) {
        const agencyId = resolveScopedAgencyId(user, query.agencyId);
        if (!agencyId) return forbidden("Cross-tenant ASL announcements denied");
        if (!hasPermissionOrFallback(user, "asl.session.view", canViewAslSession, agencyId)) {
          return forbidden();
        }
        return ok({ announcements: await aslGateway.listAnnouncements(agencyId) });
      }
      if (method === "POST" && segments.length === 1) {
        const body = parseBody(event.body);
        if (body === null || typeof body !== "object") return badRequest("Invalid JSON body");
        const agencyId = resolveScopedAgencyId(user, (body as { agencyId?: string }).agencyId ?? query.agencyId);
        if (!agencyId) return forbidden("Cross-tenant ASL announcement creation denied");
        if (!hasPermissionOrFallback(user, "asl.session.create", canStartAslSession, agencyId)) {
          return forbidden();
        }
        const announcement = await aslGateway.createAnnouncement(agencyId, user, body);
        return ok({ announcement }, 201);
      }
      if (method === "POST" && segments.length === 3 && segments[2] === "approve") {
        const body = parseBody(event.body);
        if (body === null || typeof body !== "object") return badRequest("Invalid JSON body");
        const agencyId = resolveScopedAgencyId(user, (body as { agencyId?: string }).agencyId ?? query.agencyId);
        if (!agencyId) return forbidden("Cross-tenant ASL announcement approval denied");
        if (!hasPermissionOrFallback(user, "asl.announcements.approve", canApproveAslAnnouncement, agencyId)) {
          return forbidden();
        }
        const announcement = await aslGateway.approveAnnouncement(agencyId, segments[1]!, user, body);
        return ok({ announcement });
      }
    }

    // Sessions root: GET /api/asl/sessions, POST /api/asl/sessions
    if (segments[0] === "sessions" && segments.length === 1) {
      if (method === "GET") {
        const agencyId = resolveScopedAgencyId(user, query.agencyId);
        if (!agencyId) return forbidden("Cross-tenant ASL session list denied");
        if (!hasPermissionOrFallback(user, "asl.session.view", canViewAslSession, agencyId)) {
          return forbidden();
        }
        const sessions = await aslGateway.listSessions(agencyId);
        return ok({ sessions });
      }
      if (method === "POST") {
        const body = parseBody(event.body);
        if (body === null || typeof body !== "object") return badRequest("Invalid JSON body");
        const parsed = createAslSessionSchema.safeParse(body);
        if (!parsed.success) return badRequestFromZod(parsed.error);
        const agencyId = resolveScopedAgencyId(user, parsed.data.agencyId ?? query.agencyId);
        if (!agencyId) return forbidden("Cross-tenant ASL session creation denied");
        if (
          !hasPermissionOrFallback(
            user,
            "asl.session.create",
            (u, a) => canStartAslSession(u, a) || canEscalateAslToHuman(u, a),
            agencyId,
          )
        ) {
          return forbidden();
        }
        const created = await aslGateway.createSession(agencyId, user, parsed.data);
        return ok(created, 201);
      }
    }

    // Session item & sub-resources: /api/asl/sessions/:sessionId/...
    if (segments[0] === "sessions" && segments.length >= 2) {
      const sessionId = segments[1]!;
      const sub = segments[2];
      const agencyId = resolveScopedAgencyId(user, query.agencyId);
      if (!agencyId) return forbidden("Cross-tenant ASL session access denied");

      if (!sub && method === "GET") {
        if (
          !hasPermissionOrFallback(
            user,
            "asl.session.view",
            (u, a) => canViewAslSession(u, a) || canEscalateAslToHuman(u, a),
            agencyId,
          )
        ) {
          return forbidden();
        }
        const session = await aslGateway.getSession(agencyId, sessionId);
        return ok({ session });
      }

      if (!sub && method === "DELETE") {
        if (!hasPermissionOrFallback(user, "asl.session.manage", canStartAslSession, agencyId)) {
          return forbidden();
        }
        const session = await aslGateway.terminateSession(agencyId, sessionId, user.userId);
        return ok({ session });
      }

      if (sub === "consent" && method === "POST") {
        if (
          !hasPermissionOrFallback(
            user,
            "asl.session.create",
            (u, a) => canStartAslSession(u, a) || canEscalateAslToHuman(u, a),
            agencyId,
          )
        ) {
          return forbidden();
        }
        const body = parseBody(event.body);
        if (body === null) return badRequest("Invalid JSON body");
        const session = await aslGateway.recordConsent(agencyId, sessionId, user.userId, body);
        return ok({ session });
      }

      if (sub === "recognize" && method === "POST") {
        if (!hasPermissionOrFallback(user, "asl.session.create", canStartAslSession, agencyId)) {
          return forbidden();
        }
        const body = parseBody(event.body);
        if (body === null) return badRequest("Invalid JSON body");
        const result = await aslGateway.recognizeSign(agencyId, sessionId, user.userId, body);
        return ok(result);
      }

      if (sub === "generate" && method === "POST") {
        if (!hasPermissionOrFallback(user, "asl.session.create", canStartAslSession, agencyId)) {
          return forbidden();
        }
        const body = parseBody(event.body);
        if (body === null) return badRequest("Invalid JSON body");
        const result = await aslGateway.generateAvatar(agencyId, sessionId, user.userId, body);
        return ok(result);
      }

      if (sub === "speech" && method === "POST") {
        if (!hasPermissionOrFallback(user, "asl.session.create", canStartAslSession, agencyId)) {
          return forbidden();
        }
        const body = parseBody(event.body);
        if (body === null) return badRequest("Invalid JSON body");
        const result = await aslGateway.processSpeechPipeline(agencyId, sessionId, user.userId, body);
        return ok(result);
      }

      if (sub === "stream" && method === "POST") {
        if (!hasPermissionOrFallback(user, "asl.session.create", canStartAslSession, agencyId)) {
          return forbidden();
        }
        const body = parseBody(event.body);
        if (body === null) return badRequest("Invalid JSON body");
        const result = await aslGateway.controlStream(agencyId, sessionId, user.userId, body);
        return ok(result);
      }

      if (sub === "interpreter" && method === "POST") {
        if (
          !hasPermissionOrFallback(
            user,
            "asl.interpreter.request",
            (u, a) => canStartAslSession(u, a) || canEscalateAslToHuman(u, a),
            agencyId,
          )
        ) {
          return forbidden();
        }
        const body = parseBody(event.body);
        if (body === null) return badRequest("Invalid JSON body");
        const session = await aslGateway.handleInterpreterAction(
          agencyId,
          sessionId,
          user.userId,
          body,
        );
        return ok({ session });
      }

      if (sub === "escalate" && method === "POST") {
        if (!hasPermissionOrFallback(user, "asl.escalate", canEscalateAslToHuman, agencyId)) {
          return forbidden();
        }
        const body = parseBody(event.body);
        if (body === null) return badRequest("Invalid JSON body");
        const session = await aslGateway.escalateSession(agencyId, sessionId, user.userId, body);
        return ok({ session });
      }

      if (sub === "text" && method === "POST") {
        if (
          !hasPermissionOrFallback(
            user,
            "asl.session.view",
            (u, a) => canStartAslSession(u, a) || canEscalateAslToHuman(u, a),
            agencyId,
          )
        ) {
          return forbidden();
        }
        const body = parseBody(event.body);
        if (body === null) return badRequest("Invalid JSON body");
        const segment = await aslGateway.addAccessibleTextFallback(
          agencyId,
          sessionId,
          user.userId,
          body,
        );
        return ok({ segment });
      }

      if (sub === "transcript" && method === "GET") {
        if (
          !hasPermissionOrFallback(
            user,
            "asl.session.view",
            (u, a) => canViewAslSession(u, a) || canEscalateAslToHuman(u, a),
            agencyId,
          )
        ) {
          return forbidden();
        }
        const segments = await aslGateway.getTranscript(agencyId, sessionId);
        return ok({ sessionId, segments });
      }
    }

    return badRequest(`Unsupported ASL endpoint: ${method} ${getPath(event)}`);
  } catch (err) {
    return mapGatewayError(err);
  }
}
