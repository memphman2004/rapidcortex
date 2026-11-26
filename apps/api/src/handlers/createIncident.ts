import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { AuthorizationService } from "rapid-cortex-security";
import { ACCOUNT_INACTIVE_MESSAGE, getUserContext, isUserAccountActive } from "../lib/auth.js";
import { requireCad } from "../middleware/requireProduct.js";
import { operationalPasswordBlock } from "../lib/operationalPasswordGate.js";
import { badRequest, badRequestFromZod, forbidden, ok, serverError, unauthorized } from "../lib/response.js";
import { IncidentService } from "../services/incidentService.js";
import { createIncidentSchema } from "rapid-cortex-shared";

const service = new IncidentService();
const authz = new AuthorizationService();

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const user = await getUserContext(event);
    if (!user) return unauthorized();
    if (!isUserAccountActive(user)) return unauthorized(ACCOUNT_INACTIVE_MESSAGE);
    const pwd = operationalPasswordBlock(user);
    if (pwd) return pwd;
    // G14 — product gate: incident creation requires NEXCORT_CAD license.
    const productGate = await requireCad(event, user);
    if (productGate) return productGate;
    // INTENTIONAL: Role Access Matrix v2.0 has no specific "create incident"
    // permission — incident creation is a core operational action defined by
    // role capability (canDispatch) with auditor explicitly excluded as read-only.
    if (!authz.canDispatch(user) || user.role === "auditor") {
      return forbidden("Role cannot create incidents");
    }

    let rawBody: unknown;
    try { rawBody = JSON.parse(event.body ?? "{}"); } catch { return badRequest("Invalid JSON body"); }
    const parsed = createIncidentSchema.safeParse(rawBody);
    if (!parsed.success) return badRequestFromZod(parsed.error);

    const d = parsed.data;
    const incident = await service.create(d.title, d.source, user, {
      callerAddressLine: d.callerAddressLine ?? d.cadLocation,
      summary: d.summary,
      cadNatureCode: d.cadNatureCode,
      cadPriority: d.cadPriority,
      cadLocation: d.cadLocation ?? d.callerAddressLine,
      cadCoordinates: d.cadCoordinates,
      cadCallerName: d.cadCallerName ?? undefined,
      callerCallback: d.callerCallback,
      assignedTo: d.assignedTo,
    });

    return ok(incident, 201);
  } catch {
    return serverError();
  }
};
