/**
 * requireAiGate — per-agency operational AI feature gate enforcement (G14).
 *
 * Purpose
 * ───────
 * The AI Gate toggle panel (aiGateHttp.ts) lets supervisors and admins enable /
 * disable individual AI features per agency. This middleware enforces those toggles
 * on every protected API handler so the toggle panel has actual effect.
 *
 * Without this middleware the toggle only controls the web UI; the API still
 * accepted requests for disabled features, rendering the gate meaningless.
 *
 * Usage
 * ─────
 *   export const handler = async (event) => {
 *     const user = extractCallerFromToken(event);
 *     if (!user) return unauthorized();
 *
 *     // Enforce billing addon first, then operational gate:
 *     const addonDenial = await requireAddon("ai.triage.basic")(event, user);
 *     if (addonDenial) return addonDenial;
 *
 *     // Enforce the per-agency AI Gate operational toggle:
 *     const gateDenial = await requireAiGate("callHandling")(event, user);
 *     if (gateDenial) return gateDenial;
 *
 *     // ... business logic
 *   };
 *
 * RC-internal operators (rcsuperadmin, rcadmin) bypass the gate so support
 * staff can diagnose issues without needing to enable features first.
 *
 * Fail-open: if DynamoDB lookup throws, the request proceeds and an error is
 * logged — an availability blip must never block 911 operations.
 *
 * TRANSFER_911 and RCS safety paths are NEVER gated. See engineering-decisions.md.
 */

import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { type AIGateFeatureKey, defaultAIGateConfig, isAIGateFeatureOn } from "rapid-cortex-shared";
import { isRcInternalOperator, isRcsuperadmin } from "rapid-cortex-shared/tenancy/principal";
import type { UserContext } from "rapid-cortex-shared/types";
import { AIGateRepository } from "../repositories/aiGateRepository.js";
import { jsonStatus } from "../lib/response.js";

type LambdaMiddleware = (
  event: APIGatewayProxyEventV2,
  user: UserContext,
) => Promise<APIGatewayProxyResultV2 | null>;

const repo = new AIGateRepository();

/**
 * Returns a middleware that enforces the per-agency AI feature gate for `feature`.
 *
 * Returns `null` (allow) when:
 *   - the user is rcsuperadmin or any RC internal operator
 *   - the agency gate config has the feature enabled
 *   - the DynamoDB lookup throws (fail-open to avoid blocking live calls)
 *
 * Returns HTTP 403 `{ error: "ai_feature_disabled", feature }` when the
 * agency gate has explicitly disabled the feature or the master AI toggle is off.
 */
export function requireAiGate(feature: AIGateFeatureKey): LambdaMiddleware {
  return async (_event, user) => {
    // RC internal operators are never blocked by agency-level toggles.
    if (isRcsuperadmin(user) || isRcInternalOperator(user.role)) return null;

    let config = defaultAIGateConfig(user.agencyId);
    try {
      config = await repo.getConfig(user.agencyId);
    } catch (err) {
      // Fail-open: a DynamoDB error must not block 911 operations.
      console.error(
        JSON.stringify({
          type: "ai_gate.config_lookup_failed",
          agencyId: user.agencyId,
          feature,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      return null;
    }

    if (isAIGateFeatureOn(config, feature)) return null;

    return jsonStatus(
      {
        error: "ai_feature_disabled",
        feature,
        agencyId: user.agencyId,
        // Include the master toggle so the client can surface a helpful message.
        masterAiEnabled: config.aiEnabled,
      },
      403,
    );
  };
}
