/**
 * requireProduct — product tier / license entitlement middleware (G14).
 *
 * Purpose
 * ───────
 * NexCort iQ is segmented into product SKUs (Core, CAD, RMS, Responder).
 * Without this middleware any authenticated agency can reach product endpoints
 * regardless of their licensed tier — the admin toggle panel has no backend
 * enforcement on the API layer.
 *
 * Usage
 * ─────
 *   export const handler = async (event) => {
 *     const user = extractCallerFromToken(event);
 *     if (!user) return unauthorized();
 *
 *     // 1. Coarse product gate first:
 *     const productDenial = await requireProduct("NEXCORT_CAD")(event, user);
 *     if (productDenial) return productDenial;
 *
 *     // 2. Fine-grained addon gate second:
 *     const addonDenial = await requireAddon("cad.readonly")(event, user);
 *     if (addonDenial) return addonDenial;
 *
 *     // ... business logic
 *   };
 *
 * Product SKUs and their enforcement rules
 * ─────────────────────────────────────────
 *
 *  NEXCORT_CORE
 *    JWT-only: planId in CORE_ENTITLED_PLAN_IDS (monetization/entitlements.ts) AND
 *    custom:subStatus active|trial. Fails closed on any other plan or status.
 *
 *  NEXCORT_CAD
 *    Fast path: JWT `custom:addons` contains `cad_integration`.
 *    Fallback: DynamoDB agencies table `addons[]` contains `cad_integration`.
 *    The prefix form (`cad.*`) is no longer accepted; no live agency record carries it.
 *
 *  NEXCORT_RMS
 *    JWT `custom:entitlements` contains `records_management` or `rms_access`.
 *    DynamoDB fallback: agency `addons[]` contains any `rms.*` key.
 *
 *  NEXCORT_RESPONDER
 *    JWT `custom:entitlements` contains `responder_access`.
 *    DynamoDB fallback: agency `addons[]` contains any `responder.*` key.
 *
 * Bypass
 * ───────
 * RC internal operators (rcsuperadmin, rcadmin, rcitadmin) bypass ALL product
 * gates.  They operate on behalf of agencies and must not be blocked by billing
 * entitlements they don't hold for themselves.
 *
 * Cache
 * ─────
 * DynamoDB lookups are cached in-memory for 60 seconds to avoid per-request DDB hits.
 * Lambda cold starts clear the cache.  Under normal Lambda concurrency this provides
 * a ~95% cache hit rate on a hot function.
 *
 * Fail posture
 * ────────────
 * DynamoDB errors → 503 (service unavailable). Unlike requireAiGate (which fails open),
 * product licensing is a billing hard gate: a DDB failure must not silently grant
 * access to paid product tiers.
 */

import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import {
  isCoreEntitledPlan,
  parseEntitlementsClaim,
  type UserContext,
} from "rapid-cortex-shared";
import { isRcInternalOperator } from "rapid-cortex-shared";
import { AgencyRepository } from "../repositories/agencyRepository.js";
import { AuditRepository } from "../repositories/auditRepository.js";
import { getVerifiedJwtClaims } from "../lib/auth.js";
import { makeId } from "../lib/ids.js";
import { jsonStatus } from "../lib/response.js";
import { parseClaimAddons } from "./requireAddon.js";

// ── Types ────────────────────────────────────────────────────────────────────

export type NexCortiQProduct =
  | "NEXCORT_CORE"
  | "NEXCORT_CAD"
  | "NEXCORT_RMS"
  | "NEXCORT_RESPONDER";

type LambdaMiddleware = (
  event: APIGatewayProxyEventV2,
  user: UserContext,
) => Promise<APIGatewayProxyResultV2 | null>;

// ── In-memory DynamoDB cache ─────────────────────────────────────────────────

interface CachedAgency {
  addons: string[];
  planId: string | null;
  exp: number;
}

const cache = new Map<string, CachedAgency>();
const CACHE_TTL_MS = 60_000;

const agencyRepo = new AgencyRepository();
const auditRepo = new AuditRepository();

async function cachedAgencyAddons(agencyId: string): Promise<CachedAgency> {
  const hit = cache.get(agencyId);
  if (hit && Date.now() < hit.exp) return hit;

  const agency = await agencyRepo.get(agencyId);
  const entry: CachedAgency = {
    addons: (agency?.addons ?? []).map((k: string) => k.trim()).filter(Boolean),
    planId: agency?.monetizationPlanId ?? agency?.planId ?? null,
    exp: Date.now() + CACHE_TTL_MS,
  };
  cache.set(agencyId, entry);
  return entry;
}

// ── Per-product entitlement resolvers ────────────────────────────────────────

/**
 * NEXCORT_CORE: canonical core-entitled plan (essential | command | enterprise_statewide) with
 * `custom:subStatus` active/trial. JWT-only, no DynamoDB call. Anything else fails closed.
 * Deliberately does not use hasRapidCortexDashboardAccess, which accepts any non-empty planId.
 */
function hasCore(user: UserContext, claims: Record<string, unknown> | null | undefined): boolean {
  const rawSub = claims?.["custom:subStatus"];
  return isCoreEntitledPlan(user.planId, typeof rawSub === "string" ? rawSub : undefined);
}

/** Single CAD entitlement key. Canonical SKU id from the monetization catalog. */
const CAD_ENTITLEMENT_KEY = "cad_integration";

function hasCadFromJwt(addons: string[]): boolean {
  return addons.includes(CAD_ENTITLEMENT_KEY);
}

function hasCadFromAgency(agencyAddons: string[]): boolean {
  return agencyAddons.includes(CAD_ENTITLEMENT_KEY);
}

function hasRmsFromJwt(ents: Set<string>, addons: string[]): boolean {
  return ents.has("records_management") || ents.has("rms_access") || addons.some((a) => a.startsWith("rms."));
}

function hasRmsFromAgency(agencyAddons: string[]): boolean {
  return agencyAddons.some((a) => a.startsWith("rms."));
}

function hasResponderFromJwt(ents: Set<string>, addons: string[]): boolean {
  return ents.has("responder_access") || addons.some((a) => a.startsWith("responder."));
}

function hasResponderFromAgency(agencyAddons: string[]): boolean {
  return agencyAddons.some((a) => a.startsWith("responder."));
}

// ── Core middleware factory ───────────────────────────────────────────────────

/**
 * Returns a middleware that checks the given product SKUs.
 * ALL listed SKUs must be satisfied (AND semantics).
 */
export function requireProduct(...products: NexCortiQProduct[]): LambdaMiddleware {
  return async (event, user) => {
    // RC internal operators bypass all product gates.
    if (isRcInternalOperator(user.role)) return null;

    // Collect JWT claims once.
    const claims = await getVerifiedJwtClaims(event);
    const rawAddons = claims?.["custom:addons"];
    const rawEnts = claims?.["custom:entitlements"];
    const jwtAddons = parseClaimAddons(typeof rawAddons === "string" ? rawAddons : undefined);
    const jwtEnts = parseEntitlementsClaim(typeof rawEnts === "string" ? rawEnts : undefined);

    const missing: NexCortiQProduct[] = [];

    for (const product of products) {
      if (product === "NEXCORT_CORE") {
        if (!hasCore(user, claims)) missing.push(product);
        continue;
      }

      // For CAD / RMS / Responder — fast path from JWT addons/entitlements.
      if (product === "NEXCORT_CAD" && hasCadFromJwt(jwtAddons)) continue;
      if (product === "NEXCORT_RMS" && hasRmsFromJwt(jwtEnts, jwtAddons)) continue;
      if (product === "NEXCORT_RESPONDER" && hasResponderFromJwt(jwtEnts, jwtAddons)) continue;

      // JWT miss → authoritative DynamoDB check.
      let agencyData: CachedAgency;
      try {
        agencyData = await cachedAgencyAddons(user.agencyId);
      } catch (err) {
        console.error(
          JSON.stringify({
            type: "product_gate.agency_lookup_failed",
            agencyId: user.agencyId,
            product,
            err: err instanceof Error ? err.message : String(err),
          }),
        );
        // Hard gate: DDB failure means we cannot confirm entitlement → 503.
        return jsonStatus(
          {
            error: "Service unavailable",
            code: "ENTITLEMENT_LOOKUP_FAILED",
            product,
          },
          503,
        );
      }

      let satisfied = false;
      if (product === "NEXCORT_CAD") satisfied = hasCadFromAgency(agencyData.addons);
      if (product === "NEXCORT_RMS") satisfied = hasRmsFromAgency(agencyData.addons);
      if (product === "NEXCORT_RESPONDER") satisfied = hasResponderFromAgency(agencyData.addons);

      if (!satisfied) missing.push(product);
    }

    if (missing.length === 0) return null; // All products satisfied.

    // Write audit event — product denial is security-relevant.
    try {
      await auditRepo.create({
        eventId: makeId("audit"),
        agencyId: user.agencyId,
        actorId: user.userId,
        type: "auth.product_denied",
        details: {
          required: products,
          missing,
          path: event.rawPath ?? "",
          method: event.requestContext.http?.method ?? "UNKNOWN",
          actorRole: user.role,
        },
        createdAt: new Date().toISOString(),
        resourceType: "agency",
        resourceId: user.agencyId,
      });
    } catch {
      // Never mask the 403 with an audit write failure.
    }

    return jsonStatus(
      {
        error: "Product not licensed",
        code: "PRODUCT_NOT_LICENSED",
        required: products,
        missing,
      },
      403,
    );
  };
}

// ── Convenience wrappers ─────────────────────────────────────────────────────

/** Gate: active NexCort iQ platform subscription (dashboard access). */
export const requireCore: LambdaMiddleware = requireProduct("NEXCORT_CORE");

/** Gate: NEXCORT_CORE + CAD integration addon (`cad_integration`). */
export const requireCad: LambdaMiddleware = requireProduct("NEXCORT_CORE", "NEXCORT_CAD");

/** Gate: NEXCORT_CORE + RMS module (rms.* addon or records_management entitlement). */
export const requireRms: LambdaMiddleware = requireProduct("NEXCORT_CORE", "NEXCORT_RMS");

/** Gate: NEXCORT_CORE + Responder mobile module (responder.* addon or responder_access entitlement). */
export const requireResponder: LambdaMiddleware = requireProduct("NEXCORT_CORE", "NEXCORT_RESPONDER");
