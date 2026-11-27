import { describe, expect, it } from "vitest";
import {
  evaluateAuthorityTransition,
  isTerminalAssignmentState,
  mapAssignmentStateToApcoCode,
  mapAssignmentStateToCadBridgeStatus,
  mapCadBridgeStatusToAssignmentState,
  mapUnitAvailabilityToCadBridgeStatus,
  validateAssignmentTransition,
} from "./state-machine.js";

describe("responder assignment state machine", () => {
  it("allows canonical responder lifecycle transitions in order", () => {
    expect(
      validateAssignmentTransition({
        fromState: "offered",
        targetState: "acknowledged",
        actorKind: "assigned_responder",
      }),
    ).toEqual({ ok: true, implicitAck: false });

    expect(
      validateAssignmentTransition({
        fromState: "acknowledged",
        targetState: "en_route",
        actorKind: "assigned_responder",
      }),
    ).toEqual({ ok: true, implicitAck: false });

    expect(
      validateAssignmentTransition({
        fromState: "en_route",
        targetState: "on_scene",
        actorKind: "assigned_responder",
      }),
    ).toEqual({ ok: true, implicitAck: false });

    expect(
      validateAssignmentTransition({
        fromState: "on_scene",
        targetState: "cleared",
        actorKind: "assigned_responder",
      }),
    ).toEqual({ ok: true, implicitAck: false });
  });

  it("allows responder decline with reason from offered and supports implicitAck on offered -> en_route", () => {
    expect(
      validateAssignmentTransition({
        fromState: "offered",
        targetState: "declined",
        actorKind: "assigned_responder",
      }).ok,
    ).toBe(false); // missing declineReason

    expect(
      validateAssignmentTransition({
        fromState: "offered",
        targetState: "declined",
        actorKind: "assigned_responder",
        declineReason: "Unit mechanical failure",
      }),
    ).toEqual({ ok: true, implicitAck: false });

    expect(
      validateAssignmentTransition({
        fromState: "offered",
        targetState: "en_route",
        actorKind: "assigned_responder",
      }),
    ).toEqual({ ok: true, implicitAck: true });
  });

  it("rejects out-of-order jumps and transitions out of terminal states", () => {
    const skipToScene = validateAssignmentTransition({
      fromState: "offered",
      targetState: "on_scene",
      actorKind: "assigned_responder",
    });
    expect(skipToScene.ok).toBe(false);

    for (const terminal of ["cleared", "declined", "cancelled", "reassigned"] as const) {
      expect(isTerminalAssignmentState(terminal)).toBe(true);
      const fromTerminal = validateAssignmentTransition({
        fromState: terminal,
        targetState: "en_route",
        actorKind: "supervisor",
      });
      expect(fromTerminal.ok).toBe(false);
    }
  });

  it("restricts cancelled and reassigned transitions to supervisor/dispatcher/cad_ingest actors", () => {
    expect(
      validateAssignmentTransition({
        fromState: "en_route",
        targetState: "cancelled",
        actorKind: "assigned_responder",
      }).ok,
    ).toBe(false);

    expect(
      validateAssignmentTransition({
        fromState: "en_route",
        targetState: "cancelled",
        actorKind: "supervisor",
      }).ok,
    ).toBe(true);

    expect(
      validateAssignmentTransition({
        fromState: "acknowledged",
        targetState: "reassigned",
        actorKind: "dispatcher",
      }).ok,
    ).toBe(true);
  });

  it("evaluates CAD authority modes without ever conflating local and CAD authority", () => {
    expect(
      evaluateAuthorityTransition({
        authorityMode: "LOCAL_AUTHORITATIVE",
        origin: "rc_actor",
        priorConfirmedState: "acknowledged",
        targetState: "en_route",
      }),
    ).toEqual({
      ok: true,
      httpStatus: 200,
      confirmedState: "en_route",
      requestedState: undefined,
      authorityScope: "RC_LOCAL",
      cadSyncState: "NOT_APPLICABLE",
      enqueueCadOutbox: false,
    });

    expect(
      evaluateAuthorityTransition({
        authorityMode: "CAD_READ_ONLY",
        origin: "rc_actor",
        priorConfirmedState: "acknowledged",
        targetState: "en_route",
      }),
    ).toEqual({
      ok: true,
      httpStatus: 200,
      confirmedState: "en_route",
      requestedState: undefined,
      authorityScope: "RC_LOCAL",
      cadSyncState: "READ_ONLY_NO_WRITEBACK",
      enqueueCadOutbox: false,
    });

    expect(
      evaluateAuthorityTransition({
        authorityMode: "CAD_AUTHORITATIVE",
        origin: "rc_actor",
        priorConfirmedState: "acknowledged",
        targetState: "en_route",
      }),
    ).toEqual({
      ok: true,
      httpStatus: 202,
      confirmedState: "acknowledged",
      requestedState: "en_route",
      authorityScope: "CAD",
      cadSyncState: "PENDING_CAD_CONFIRMATION",
      enqueueCadOutbox: true,
    });
  });

  it("maps canonical responder and unit availability states to CAD Bridge and APCO codes", () => {
    expect(mapAssignmentStateToCadBridgeStatus("offered")).toBe("DISPATCHED");
    expect(mapAssignmentStateToCadBridgeStatus("en_route")).toBe("ENROUTE");
    expect(mapAssignmentStateToCadBridgeStatus("on_scene")).toBe("ONSCENE");
    expect(mapAssignmentStateToCadBridgeStatus("cleared")).toBe("CLEARED");
    expect(mapCadBridgeStatusToAssignmentState("ONSCENE")).toBe("on_scene");
    expect(mapCadBridgeStatusToAssignmentState("CLEARED")).toBe("cleared");
    expect(mapAssignmentStateToApcoCode("en_route")).toBe("EN_ROUTE");
    expect(mapUnitAvailabilityToCadBridgeStatus("available")).toBe("AVAILABLE");
    expect(mapUnitAvailabilityToCadBridgeStatus("meal_break")).toBe("UNAVAILABLE");
  });
});
