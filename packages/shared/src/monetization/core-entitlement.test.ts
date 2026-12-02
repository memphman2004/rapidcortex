import { describe, expect, it } from "vitest";
import { CORE_ENTITLED_PLAN_IDS, CORE_ENTITLED_SUB_STATUSES, isCoreEntitledPlan } from "./entitlements.js";

describe("isCoreEntitledPlan", () => {
  it("exposes exactly the canonical core-entitled plans", () => {
    expect([...CORE_ENTITLED_PLAN_IDS].sort()).toEqual(["command", "enterprise_statewide", "essential"]);
    expect([...CORE_ENTITLED_SUB_STATUSES].sort()).toEqual(["active", "trial"]);
  });

  it.each(["essential", "command", "enterprise_statewide"])("allows canonical plan %s with active status", (plan) => {
    expect(isCoreEntitledPlan(plan, "active")).toBe(true);
  });

  it("is case and whitespace tolerant on plan and status", () => {
    expect(isCoreEntitledPlan("  Essential ", " ACTIVE ")).toBe(true);
  });

  it.each([
    ["non-canonical 'core'", "core", "active"],
    ["non-canonical 'enterprise'", "enterprise", "active"],
    ["API-only rc_lite", "rc_lite", "active"],
    ["unknown plan", "starter_legacy", "active"],
    ["empty plan", "", "active"],
    ["null plan", null, "active"],
    ["canceled", "essential", "canceled"],
    ["past_due (not in allowlist)", "essential", "past_due"],
    ["missing status", "essential", undefined],
    ["empty status", "essential", ""],
  ])("denies %s", (_label, plan, status) => {
    expect(isCoreEntitledPlan(plan, status)).toBe(false);
  });
});
