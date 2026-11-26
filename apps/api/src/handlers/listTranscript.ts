import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { AUDIT_EVENT_TYPES } from "rapid-cortex-security";
import { ACCOUNT_INACTIVE_MESSAGE, getUserContext, isUserAccountActive } from "../lib/auth.js";
import { makeId } from "../lib/ids.js";
import { badRequest, forbidden, ok, serverError, unauthorized } from "../lib/response.js";
import { AuditRepository } from "../repositories/auditRepository.js";
import { TranscriptService } from "../services/transcriptService.js";

const service = new TranscriptService();
const auditRepo = new AuditRepository();

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const incidentId = event.pathParameters?.id;
    if (!incidentId) return badRequest("Incident ID required");

    const user = await getUserContext(event);
    if (!user) return unauthorized();
    if (!isUserAccountActive(user)) return unauthorized(ACCOUNT_INACTIVE_MESSAGE);
    const items = await service.list(incidentId, user);

    try {
      await auditRepo.create({
        eventId: makeId("audit"),
        agencyId: user.agencyId,
        incidentId,
        actorId: user.userId,
        type: AUDIT_EVENT_TYPES.TRANSCRIPT_VIEWED,
        details: { incidentId, segmentCount: items.length, method: "GET" },
        createdAt: new Date().toISOString(),
        resourceType: "transcript",
        resourceId: incidentId,
      });
    } catch {
      /* never fail the read on audit */
    }

    return ok({ items });
  } catch (error) {
    if (error instanceof Error && error.message === "FORBIDDEN") {
      return forbidden();
    }
    return serverError();
  }
};
