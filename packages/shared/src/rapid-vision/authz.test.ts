import { describe, expect, it } from "vitest";
import { canAdminVision, canVerifyVisionObservation, canViewVision, canViewVisionSupervisorDashboard } from "./authz.js";
import type { UserContext } from "../types.js";

function user(role: string, agencyId = "a1"): UserContext {
  return { userId: "u1", agencyId, role } as UserContext;
}

describe("NexCort Vision™ authz", () => {
  it("lets dispatchers view and verify in the same agency", () => {
    expect(canViewVision(user("dispatcher"), "a1")).toBe(true);
    expect(canVerifyVisionObservation(user("dispatcher"), "a1")).toBe(true);
    expect(canAdminVision(user("dispatcher"), "a1")).toBe(false);
  });

  it("lets supervisors open the Scene Intelligence dashboard, not dispatchers", () => {
    expect(canViewVisionSupervisorDashboard(user("supervisor"), "a1")).toBe(true);
    expect(canViewVisionSupervisorDashboard(user("dispatcher"), "a1")).toBe(false);
    expect(canViewVisionSupervisorDashboard(user("auditor"), "a1")).toBe(true);
  });

  it("blocks cross-agency access", () => {
    expect(canViewVision(user("dispatcher"), "other")).toBe(false);
  });

  it("does not grant guest services Vision", () => {
    expect(canViewVision(user("VENUE_GUEST_SERVICES"), "a1")).toBe(false);
  });
});
