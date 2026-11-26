import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { ACCOUNT_INACTIVE_MESSAGE, getUserContext, isUserAccountActive } from "../lib/auth.js";
import { requireCad } from "../middleware/requireProduct.js";
import { operationalPasswordBlock } from "../lib/operationalPasswordGate.js";
import { badRequest, ok, serverError, unauthorized } from "../lib/response.js";
import { IncidentService } from "../services/incidentService.js";

const service = new IncidentService();
export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const user = await getUserContext(event);
    if (!user) return unauthorized();
    if (!isUserAccountActive(user)) return unauthorized(ACCOUNT_INACTIVE_MESSAGE);
    const pwd = operationalPasswordBlock(user);
    if (pwd) return pwd;
    // G14 — product gate: incident read requires NEXCORT_CAD license.
    const productGate = await requireCad(event, user);
    if (productGate) return productGate;
    const agencyId = event.queryStringParameters?.agencyId ?? undefined;
    const incidents = await service.list(user, agencyId);
    return ok({ items: incidents });
  } catch (error) {
    if (error instanceof Error && error.message === "AGENCY_QUERY_REQUIRED") {
      return badRequest('RC Super Admin ("rcsuperadmin") must pass agencyId query parameter');
    }
    return serverError();
  }
};
