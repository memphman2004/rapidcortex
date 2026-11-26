import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { patchIncidentDispatcherSchema } from "rapid-cortex-shared";
import { ACCOUNT_INACTIVE_MESSAGE, getUserContext, isUserAccountActive } from "../lib/auth.js";
import { requireCad } from "../middleware/requireProduct.js";
import { operationalPasswordBlock } from "../lib/operationalPasswordGate.js";
import {
  badRequest,
  forbidden,
  ok,
  serverError,
  unauthorized,
  badRequestFromZod,
} from "../lib/response.js";
import { IncidentService } from "../services/incidentService.js";

const service = new IncidentService();

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const incidentId = event.pathParameters?.id;
    if (!incidentId) return badRequest("Incident ID required");

    let rawBody: unknown;
    try { rawBody = JSON.parse(event.body ?? "{}"); } catch { return badRequest("Invalid JSON body"); }
    const parsed = patchIncidentDispatcherSchema.safeParse(rawBody);
    if (!parsed.success) return badRequestFromZod(parsed.error);

    const user = await getUserContext(event);
    if (!user) return unauthorized();
    if (!isUserAccountActive(user)) return unauthorized(ACCOUNT_INACTIVE_MESSAGE);
    // G14 — product gate: CAD module must be licensed.
    const productGate = await requireCad(event, user);
    if (productGate) return productGate;
    const pwd = operationalPasswordBlock(user);
    if (pwd) return pwd;

    const updated = await service.patchDispatch(incidentId, parsed.data, user);
    if (!updated) return forbidden("Incident not found or access denied");

    return ok(updated);
  } catch (error) {
    if (error instanceof Error && error.message === "FORBIDDEN") {
      return forbidden();
    }
    return serverError();
  }
};
