/**
 * Vehicle Connect agency entitlement (Phase 1 decision §8).
 *
 * Vehicle Connect is an iQ Vision capability with its OWN agency-level entitlement. It reuses the existing
 * tenant add-on system (`vision.vehicle_connect` add-on key) for the on/off decision and layers capability
 * and limit details on top. Nothing is enabled by default and iQ Vision subscribers are NOT auto-enrolled.
 * No pricing lives here: final agency pricing is not part of Phase 1. Participant registration is free.
 */
import { z } from "zod";

export const VC_ADDON_KEY = "vision.vehicle_connect" as const;
/** The parent iQ Vision add-on that must also be active. */
export const VC_PARENT_ADDON_KEY = "vision.iq_vision" as const;

export const vehicleConnectAgencyEntitlementSchema = z.object({
  agencyId: z.string().min(1),
  /** Master switch for the agency. Default false. */
  enabled: z.boolean().default(false),
  accessMode: z.enum(["none", "pilot", "full"]).default("none"),
  pilotExpiresAt: z.string().datetime().nullable().optional(),
  capabilities: z
    .object({
      recordedFootage: z.boolean().default(false),
      liveVideo: z.boolean().default(false),
      manufacturerIntegrations: z.array(z.string()).default([]),
      responderSharing: z.boolean().default(false),
    })
    .default({}),
  limits: z
    .object({
      assistanceRequestsPerMonth: z.number().int().min(0).default(0),
      storageGb: z.number().min(0).default(0),
    })
    .default({}),
  updatedAt: z.string().datetime().optional(),
  updatedBy: z.string().optional(),
});
export type VehicleConnectAgencyEntitlement = z.infer<typeof vehicleConnectAgencyEntitlementSchema>;

/** Used when no entitlement record exists. Everything denied. */
export function defaultDisabledEntitlement(agencyId: string): VehicleConnectAgencyEntitlement {
  return vehicleConnectAgencyEntitlementSchema.parse({ agencyId });
}

export type VehicleConnectEntitlementNeed =
  | { kind: "access" }
  | { kind: "recordedFootage" }
  | { kind: "liveVideo" }
  | { kind: "responderSharing" }
  | { kind: "manufacturer"; manufacturer: string }
  | { kind: "assistanceRequest"; usedThisMonth: number }
  | { kind: "storage"; usedGb: number; additionalGb: number };

export type VehicleConnectEntitlementDecision =
  | { allowed: true }
  | {
      allowed: false;
      reason:
        | "ADDON_NOT_ENABLED"
        | "PARENT_ADDON_NOT_ENABLED"
        | "ENTITLEMENT_MISSING"
        | "ENTITLEMENT_DISABLED"
        | "PILOT_EXPIRED"
        | "CAPABILITY_NOT_ENTITLED"
        | "LIMIT_EXCEEDED";
    };

/**
 * Pure entitlement decision.
 * `addonEnabled` / `parentAddonEnabled` come from the existing tenant add-on state (`requireAddon` path).
 */
export function evaluateAgencyEntitlement(params: {
  addonEnabled: boolean | undefined;
  parentAddonEnabled: boolean | undefined;
  entitlement: unknown;
  need: VehicleConnectEntitlementNeed;
  now?: Date;
}): VehicleConnectEntitlementDecision {
  if (params.addonEnabled !== true) return { allowed: false, reason: "ADDON_NOT_ENABLED" };
  if (params.parentAddonEnabled !== true) return { allowed: false, reason: "PARENT_ADDON_NOT_ENABLED" };
  if (!params.entitlement) return { allowed: false, reason: "ENTITLEMENT_MISSING" };
  const parsed = vehicleConnectAgencyEntitlementSchema.safeParse(params.entitlement);
  if (!parsed.success) return { allowed: false, reason: "ENTITLEMENT_MISSING" };
  const e = parsed.data;
  if (!e.enabled || e.accessMode === "none") return { allowed: false, reason: "ENTITLEMENT_DISABLED" };
  if (e.accessMode === "pilot") {
    const exp = e.pilotExpiresAt ? Date.parse(e.pilotExpiresAt) : NaN;
    if (Number.isNaN(exp) || exp <= (params.now ?? new Date()).getTime()) {
      return { allowed: false, reason: "PILOT_EXPIRED" };
    }
  }
  const need = params.need;
  switch (need.kind) {
    case "access":
      return { allowed: true };
    case "recordedFootage":
      return e.capabilities.recordedFootage ? { allowed: true } : { allowed: false, reason: "CAPABILITY_NOT_ENTITLED" };
    case "liveVideo":
      return e.capabilities.liveVideo ? { allowed: true } : { allowed: false, reason: "CAPABILITY_NOT_ENTITLED" };
    case "responderSharing":
      return e.capabilities.responderSharing ? { allowed: true } : { allowed: false, reason: "CAPABILITY_NOT_ENTITLED" };
    case "manufacturer":
      return e.capabilities.manufacturerIntegrations.includes(need.manufacturer)
        ? { allowed: true }
        : { allowed: false, reason: "CAPABILITY_NOT_ENTITLED" };
    case "assistanceRequest":
      return need.usedThisMonth < e.limits.assistanceRequestsPerMonth ? { allowed: true } : { allowed: false, reason: "LIMIT_EXCEEDED" };
    case "storage":
      return need.usedGb + need.additionalGb <= e.limits.storageGb ? { allowed: true } : { allowed: false, reason: "LIMIT_EXCEEDED" };
  }
}
