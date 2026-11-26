import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { AUDIT_EVENT_TYPES } from "rapid-cortex-security";
import { ACCOUNT_INACTIVE_MESSAGE, getUserContext, isUserAccountActive } from "../lib/auth.js";
import { requireCad } from "../middleware/requireProduct.js";
import { operationalPasswordBlock } from "../lib/operationalPasswordGate.js";
import { withCorrelationHeaders } from "../lib/correlation.js";
import { makeId } from "../lib/ids.js";
import { forbidden, notFound, ok, serverError, unauthorized } from "../lib/response.js";
import { AuditRepository } from "../repositories/auditRepository.js";
import { IncidentService } from "../services/incidentService.js";

const service = new IncidentService();
const auditRepo = new AuditRepository();

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const incidentId = event.pathParameters?.id;
    if (!incidentId) return withCorrelationHeaders(event, notFound("Incident ID is required"));

    const user = await getUserContext(event);
    if (!user) return withCorrelationHeaders(event, unauthorized());
    if (!isUserAccountActive(user))
      return withCorrelationHeaders(event, unauthorized(ACCOUNT_INACTIVE_MESSAGE));
    // G14 — product gate: CAD module must be licensed.
    const productGate = await requireCad(event, user);
    if (productGate) return withCorrelationHeaders(event, productGate);
    const pwd = operationalPasswordBlock(user);
    if (pwd) return withCorrelationHeaders(event, pwd);
    const incident = await service.get(incidentId, user);
    if (!incident)
      return withCorrelationHeaders(event, forbidden("Incident not found or access denied"));

    try {
      await auditRepo.create({
        eventId: makeId("audit"),
        agencyId: incident.agencyId ?? user.agencyId,
        incidentId,
        actorId: user.userId,
        type: AUDIT_EVENT_TYPES.INCIDENT_VIEWED,
        details: { incidentId, method: "GET" },
        createdAt: new Date().toISOString(),
        resourceType: "incident",
        resourceId: incidentId,
      });
    } catch {
      /* never fail the read on audit */
    }

    return withCorrelationHeaders(event, ok(incident));
  } catch {
    return withCorrelationHeaders(event, serverError());
  }
};
