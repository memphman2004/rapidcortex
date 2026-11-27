import { describe, expect, it } from "vitest";
import { RESPONDER_SUBTYPES } from "rapid-cortex-shared";
import {
  RESPONDER_SUBTYPE_DEFAULT_PERMISSIONS,
  resolveEffectiveResponderPermissions,
} from "./responder-subtype-permissions.js";

describe("responder subtype permissions & CJI fence", () => {
  it("defines default permission templates for all 12 canonical responder subtypes", () => {
    for (const subtype of RESPONDER_SUBTYPES) {
      const defaults = RESPONDER_SUBTYPE_DEFAULT_PERMISSIONS[subtype];
      expect(Array.isArray(defaults)).toBe(true);
      expect(defaults.length).toBeGreaterThan(0);
      expect(defaults).toContain("responder.assignments.view");
    }
  });

  it("grants supervisor capabilities to field_supervisor and requires explicitGrants for sensitive camera/PII permissions", () => {
    const sup = resolveEffectiveResponderPermissions({
      baseRolePermissions: [],
      subtype: "field_supervisor",
    });
    expect(sup.has("responder.supervisor.view")).toBe(true);
    expect(sup.has("responder.assignments.manage")).toBe(true);

    const venueDefault = resolveEffectiveResponderPermissions({
      baseRolePermissions: [],
      subtype: "venue_security",
    });
    expect(venueDefault.has("responder.supervisor.view")).toBe(false);
    expect(venueDefault.has("responder.assignments.manage")).toBe(false);
    expect(venueDefault.has("responder.cameras.facility.view")).toBe(false);
    expect(venueDefault.has("responder.caller.identity.view")).toBe(false);

    const venueWithExplicitCamera = resolveEffectiveResponderPermissions({
      baseRolePermissions: [],
      subtype: "venue_security",
      explicitGrants: ["responder.cameras.facility.view"],
    });
    expect(venueWithExplicitCamera.has("responder.cameras.facility.view")).toBe(true);
  });

  it("enforces explicitDenies over both subtype defaults and explicitGrants", () => {
    const perms = resolveEffectiveResponderPermissions({
      baseRolePermissions: [],
      subtype: "law_enforcement",
      explicitGrants: ["responder.transcripts.view", "responder.video.live.view"],
      explicitDenies: ["responder.assignments.acknowledge", "responder.video.live.view"],
    });
    expect(perms.has("responder.transcripts.view")).toBe(true);
    expect(perms.has("responder.assignments.acknowledge")).toBe(false);
    expect(perms.has("responder.video.live.view")).toBe(false);
  });

  it("blocks responder.cji.view unless BOTH subtype is CJI-eligible AND cjiAddendumSigned is true", () => {
    const unsignedLe = resolveEffectiveResponderPermissions({
      baseRolePermissions: [],
      subtype: "law_enforcement",
      explicitGrants: ["responder.cji.view"],
      cjiAddendumSigned: false,
    });
    expect(unsignedLe.has("responder.cji.view")).toBe(false);

    const signedVenue = resolveEffectiveResponderPermissions({
      baseRolePermissions: [],
      subtype: "venue_security",
      explicitGrants: ["responder.cji.view"],
      cjiAddendumSigned: true,
    });
    expect(signedVenue.has("responder.cji.view")).toBe(false);

    const signedLe = resolveEffectiveResponderPermissions({
      baseRolePermissions: [],
      subtype: "law_enforcement",
      explicitGrants: ["responder.cji.view"],
      cjiAddendumSigned: true,
    });
    expect(signedLe.has("responder.cji.view")).toBe(true);
  });
});
