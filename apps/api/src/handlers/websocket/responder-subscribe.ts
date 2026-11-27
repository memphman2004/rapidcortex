import type { APIGatewayProxyEventV2, APIGatewayProxyWebsocketHandlerV2 } from "aws-lambda";
import {
  FIELD_RESPONDER_ROLE,
  isFieldResponderProductRole,
  responderSubscribeBodySchema,
  type UserContext,
} from "rapid-cortex-shared";
import {
  responderAuthzService,
  ResponderForbiddenError,
} from "../../field/responder/authz.js";
import { env } from "../../lib/env.js";
import { resolveIncidentRead } from "../../lib/incidentReadAccess.js";
import { requireResponder } from "../../middleware/requireProduct.js";
import { ResponderConnectionsRepository } from "../../repositories/responderConnectionsRepository.js";
import { responderOpsRepository } from "../../repositories/responderOpsRepository.js";
import { WebSocketConnectionRepository } from "../../repositories/websocketConnectionRepository.js";

const connections = new WebSocketConnectionRepository();
const responders = new ResponderConnectionsRepository();

export const handler: APIGatewayProxyWebsocketHandlerV2 = async (event) => {
  try {
    if (!env.responderConnectionsTable) {
      return { statusCode: 503, body: "Responder connections unavailable" };
    }

    const connectionId = event.requestContext.connectionId;
    if (!connectionId) return { statusCode: 400, body: "Missing connectionId" };

    const row = await connections.findByConnectionId(connectionId);
    if (!row) return { statusCode: 401, body: "Unknown connection" };

    let body: unknown = {};
    try {
      body = JSON.parse(event.body ?? "{}");
    } catch {
      return { statusCode: 400, body: "Invalid JSON" };
    }
    const parsed = responderSubscribeBodySchema.safeParse(body);
    if (!parsed.success) return { statusCode: 400, body: "Invalid subscribe body" };

    const userContext: UserContext = {
      userId: row.userId,
      role: row.role as UserContext["role"],
      agencyId: row.agencyId,
      email: "",
      displayName: row.displayName,
    };

    // Layer 2 — Product entitlement gate (`NEXCORT_CORE` + `NEXCORT_RESPONDER`).
    const syntheticHttpEvent = {
      headers: {},
      requestContext: { http: { method: "POST", path: "/ws/responder-subscribe" } },
    } as unknown as APIGatewayProxyEventV2;
    const productDenial = await requireResponder(syntheticHttpEvent, userContext);
    if (productDenial) {
      const status =
        typeof productDenial === "object" && productDenial !== null && "statusCode" in productDenial
          ? (productDenial.statusCode ?? 403)
          : 403;
      return {
        statusCode: status,
        body: "Responder module is not licensed for this agency",
      };
    }

    // Layers 1, 3, 4, 5 — Server-side membership, base role, subtype & `responder.assignments.view`.
    if (responderOpsRepository.isConfigured()) {
      const principal = await responderAuthzService.resolvePrincipal({
        user: userContext,
      });
      await responderAuthzService.requirePermission(principal, "responder.assignments.view", {
        incidentId: parsed.data.incidentId,
      });

      const resolved = await resolveIncidentRead(parsed.data.incidentId, userContext);
      if (!resolved) return { statusCode: 403, body: "Forbidden" };

      const incidentAssignments = await responderOpsRepository.listAssignmentsByIncident(
        principal.agencyId,
        parsed.data.incidentId,
      );
      await responderAuthzService.assertCanAccessIncident({
        principal,
        incident: resolved.incident,
        incidentAssignments,
      });

      await responders.put({
        connectionId,
        incidentId: parsed.data.incidentId,
        userId: row.userId,
        userRole: principal.subtype ?? FIELD_RESPONDER_ROLE,
        agencyId: resolved.incident.agencyId,
        displayName: row.displayName,
      });

      return { statusCode: 200, body: JSON.stringify({ ok: true, audioAuthorized: false }) };
    }

    // Fallback when ResponderOpsTable is not yet provisioned in older test harnesses.
    if (!isFieldResponderProductRole(row.role) && row.role !== FIELD_RESPONDER_ROLE) {
      return { statusCode: 403, body: "field_responder role required" };
    }

    const resolved = await resolveIncidentRead(parsed.data.incidentId, userContext);
    if (!resolved) return { statusCode: 403, body: "Forbidden" };
    if (row.agencyId !== resolved.incident.agencyId && row.role !== "rcsuperadmin") {
      return { statusCode: 403, body: "Agency mismatch" };
    }

    await responders.put({
      connectionId,
      incidentId: parsed.data.incidentId,
      userId: row.userId,
      userRole: "field_responder",
      agencyId: resolved.incident.agencyId,
      displayName: row.displayName,
    });

    return { statusCode: 200, body: JSON.stringify({ ok: true, audioAuthorized: false }) };
  } catch (error) {
    if (error instanceof ResponderForbiddenError) {
      return { statusCode: 403, body: error.message };
    }
    console.error(
      JSON.stringify({
        type: "responder.subscribe_error",
        error: String(error),
      }),
    );
    return { statusCode: 500, body: "Internal error" };
  }
};
