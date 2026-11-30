import { describe, expect, it } from "vitest";
import {
  ADDON_CATALOG,
  addonCatalogPriceCents,
  getAddonByKey,
  isAddonActiveForTenant,
  isAddonIncludedInPlan,
  isAddonPurchasable,
} from "./addon-catalog.js";
import { ADDON_KEYS } from "./addon-types.js";
import { entitledMonthlyInvoiceAddons } from "./entitlement-invoice-addons.js";
import type { AddonKey, TenantAddonState } from "./addon-types.js";

const KEY: AddonKey = "vision.vehicle_connect";
const PLANS = ["essential", "professional", "command", "enterprise", "statewide", "starter", "unknown"];

describe("vision.vehicle_connect catalog entry", () => {
  const def = getAddonByKey(KEY);

  it("is registered exactly once in ADDON_KEYS and ADDON_CATALOG", () => {
    expect(ADDON_KEYS.filter((k) => k === KEY)).toHaveLength(1);
    expect(ADDON_CATALOG.filter((d) => d.key === KEY)).toHaveLength(1);
  });

  it("is unpriced and non-purchasable", () => {
    expect(def.pricingStatus).toBe("unpriced");
    expect(def.purchasable).toBe(false);
    expect(isAddonPurchasable(def)).toBe(false);
    expect(addonCatalogPriceCents(def)).toBe(0);
    expect(def.oneTimePrice).toBe(0);
  });

  it("is not included in any plan, so it is never auto-activated", () => {
    expect(def.planAvailability).toEqual([]);
    for (const plan of PLANS) {
      expect(isAddonIncludedInPlan(def, plan)).toBe(false);
      expect(isAddonActiveForTenant(def, plan, undefined)).toBe(false);
      expect(isAddonActiveForTenant(def, plan, { enabled: false })).toBe(false);
    }
  });

  it("never produces an invoice line, even if a state row says enabled", () => {
    const addons = { [KEY]: { key: KEY, enabled: true, enabledAt: "2026-11-30T00:00:00Z" } } as Record<
      AddonKey,
      TenantAddonState
    >;
    for (const plan of PLANS) {
      const lines = entitledMonthlyInvoiceAddons({ plan, addons }, "2026-11-30T00:00:00Z");
      expect(lines.find((l) => l.key === KEY)).toBeUndefined();
    }
  });

  it("does not satisfy the iQ Vision key and is a distinct key", () => {
    expect(KEY).not.toBe("vision.iq_vision");
    expect(KEY.startsWith("vision.iq_vision")).toBe(false);
  });

  it("leaves iQ Vision and every other existing entry purchasable with unchanged pricing", () => {
    const vision = getAddonByKey("vision.iq_vision");
    expect(vision.monthlyPrice).toBe(3500);
    expect(vision.planAvailability).toEqual(["professional", "command", "enterprise"]);
    expect(isAddonPurchasable(vision)).toBe(true);
    const others = ADDON_CATALOG.filter((d) => d.key !== KEY);
    expect(others.every(isAddonPurchasable)).toBe(true);
  });
});
