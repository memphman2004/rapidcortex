import { describe, expect, it } from "vitest";
import { AUDIT_EVENT_TYPES } from "./audit-schema.js";
import { AuthorizationService } from "./authorization-service.js";
import { ROLE_ACCESS_MATRIX_V2 } from "./role-access-matrix-v2.js";

describe("ASL RBAC permissions and audit event types", () => {
  const authz = new AuthorizationService();

  it("grants operational ASL permissions to authorized dispatch/campus/venue/transit/call-assist roles", () => {
    for (const role of [
      "dispatcher",
      "supervisor",
      "agencyadmin",
      "CAMPUS_DISPATCH",
      "VENUE_OPERATOR",
      "TRANSIT_OPERATOR",
      "CALL_ASSIST_OPERATOR",
      "HOSPITAL_STAFF",
      "rcsuperadmin",
    ]) {
      const user = { userId: "u1", agencyId: "a1", role, email: "u1@example.com" };
      expect(authz.canPerform(user, "asl.session.create")).toBe(true);
      expect(authz.canPerform(user, "asl.interpreter.request")).toBe(true);
      expect(authz.canPerform(user, "asl.escalate")).toBe(true);
    }
  });

  it("denies policy management and session creation for read-only/unauthorized roles", () => {
    const dispatcher = { userId: "u1", agencyId: "a1", role: "dispatcher", email: "d@a1.example" };
    const analyst = { userId: "u2", agencyId: "a1", role: "analyst", email: "an@a1.example" };
    const auditor = { userId: "u3", agencyId: "a1", role: "auditor", email: "au@a1.example" };

    expect(authz.canPerform(dispatcher, "asl.policy.manage")).toBe(false);
    expect(authz.canPerform(dispatcher, "asl.announcements.approve")).toBe(false);

    expect(authz.canPerform(analyst, "asl.session.create")).toBe(false);
    expect(authz.canPerform(analyst, "asl.usage.view")).toBe(true);

    expect(authz.canPerform(auditor, "asl.session.create")).toBe(false);
    expect(authz.canPerform(auditor, "asl.session.view")).toBe(true);
  });

  it("preserves minimal venue_guest permissions in ROLE_ACCESS_MATRIX_V2", () => {
    expect(ROLE_ACCESS_MATRIX_V2.venue_guest).toEqual(["venue.dashboard.view"]);
  });

  it("registers all required ASL audit event types", () => {
    expect(AUDIT_EVENT_TYPES.ASL_SESSION_CREATED).toBe("asl.session.created");
    expect(AUDIT_EVENT_TYPES.ASL_POLICY_DENIED).toBe("asl.policy.denied");
    expect(AUDIT_EVENT_TYPES.ASL_INTERPRETER_REQUESTED).toBe("asl.interpreter.requested");
    expect(AUDIT_EVENT_TYPES.ASL_ESCALATION_TRIGGERED).toBe("asl.escalation.triggered");
    expect(AUDIT_EVENT_TYPES.ASL_POLICY_UPDATED).toBe("asl.policy.updated");
    expect(AUDIT_EVENT_TYPES.ASL_ANNOUNCEMENT_APPROVED).toBe("asl.announcement.approved");
    expect(AUDIT_EVENT_TYPES.ASL_CIRCUIT_OPENED).toBe("asl.circuit.opened");
    expect(AUDIT_EVENT_TYPES.ASL_TEXT_FALLBACK_SENT).toBe("asl.text_fallback.sent");
  });
});
