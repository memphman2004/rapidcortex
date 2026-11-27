import type { CadAdapterCapabilities, UnitStatus } from "../cad-bridge/schemas.js";
import {
  TERMINAL_ASSIGNMENT_STATES,
  type AuthorityScope,
  type CadAuthorityMode,
  type CadSyncState,
  type ResponderAssignmentState,
  type UnitAvailabilityState,
} from "./schemas.js";

export type TransitionActorKind =
  | "assigned_responder"
  | "supervisor"
  | "dispatcher"
  | "cad_ingest";

export type TransitionValidationErrorCode =
  | "TERMINAL_ASSIGNMENT_IMMUTABLE"
  | "INVALID_STATE_TRANSITION"
  | "ACTOR_NOT_PERMITTED_FOR_TRANSITION"
  | "DECLINE_REASON_REQUIRED"
  | "ADAPTER_CAPABILITY_UNSUPPORTED";

export type TransitionValidationResult =
  | { ok: true; implicitAck: boolean }
  | { ok: false; code: TransitionValidationErrorCode; message: string };

const ALLOWED_TARGETS_BY_SOURCE: Record<
  Exclude<ResponderAssignmentState, "cleared" | "declined" | "cancelled" | "reassigned">,
  readonly ResponderAssignmentState[]
> = {
  offered: ["acknowledged", "declined", "en_route", "cancelled", "reassigned"],
  acknowledged: ["en_route", "on_scene", "cleared", "cancelled", "reassigned"],
  en_route: ["on_scene", "cleared", "cancelled", "reassigned"],
  on_scene: ["cleared", "cancelled", "reassigned"],
};

export function isTerminalAssignmentState(state: ResponderAssignmentState): boolean {
  return (TERMINAL_ASSIGNMENT_STATES as readonly string[]).includes(state);
}

/**
 * Deterministic server-side state machine guard.
 * Enforces `offered -> acknowledged -> en_route -> on_scene -> cleared`
 * plus terminal branches `declined`, `cancelled`, and `reassigned`.
 */
export function validateAssignmentTransition(params: {
  fromState: ResponderAssignmentState;
  targetState: ResponderAssignmentState;
  actorKind: TransitionActorKind;
  declineReason?: string;
}): TransitionValidationResult {
  const { fromState, targetState, actorKind, declineReason } = params;

  if (isTerminalAssignmentState(fromState)) {
    return {
      ok: false,
      code: "TERMINAL_ASSIGNMENT_IMMUTABLE",
      message: `Assignment in terminal state '${fromState}' cannot transition to '${targetState}'.`,
    };
  }

  const allowedTargets =
    ALLOWED_TARGETS_BY_SOURCE[
      fromState as keyof typeof ALLOWED_TARGETS_BY_SOURCE
    ] ?? [];

  if (!allowedTargets.includes(targetState)) {
    // Authoritative CAD ingest may force backward correction (e.g., on_scene -> en_route),
    // which callers record with a reconciliation audit flag.
    if (
      actorKind === "cad_ingest" &&
      (targetState === "offered" ||
        targetState === "acknowledged" ||
        targetState === "en_route" ||
        targetState === "on_scene")
    ) {
      return { ok: true, implicitAck: false };
    }
    return {
      ok: false,
      code: "INVALID_STATE_TRANSITION",
      message: `Transition from '${fromState}' to '${targetState}' is not allowed.`,
    };
  }

  if (targetState === "cancelled" && actorKind === "assigned_responder") {
    return {
      ok: false,
      code: "ACTOR_NOT_PERMITTED_FOR_TRANSITION",
      message: "Responders cannot self-cancel an assignment; decline while offered or request dispatch cancellation.",
    };
  }

  if (targetState === "reassigned" && actorKind === "assigned_responder") {
    return {
      ok: false,
      code: "ACTOR_NOT_PERMITTED_FOR_TRANSITION",
      message: "Only dispatchers, supervisors, or CAD ingest can reassign a unit.",
    };
  }

  if (targetState === "declined") {
    if (actorKind !== "assigned_responder" && actorKind !== "supervisor") {
      return {
        ok: false,
        code: "ACTOR_NOT_PERMITTED_FOR_TRANSITION",
        message: "Only the assigned responder or supervisor may decline an offered assignment.",
      };
    }
    if (!declineReason || !declineReason.trim()) {
      return {
        ok: false,
        code: "DECLINE_REASON_REQUIRED",
        message: "declineReason is required when declining an offered assignment.",
      };
    }
  }

  const implicitAck = fromState === "offered" && targetState === "en_route";
  return { ok: true, implicitAck };
}

export type AuthorityEvaluationResult =
  | {
      ok: true;
      httpStatus: 200 | 202;
      confirmedState: ResponderAssignmentState;
      requestedState?: ResponderAssignmentState;
      authorityScope: AuthorityScope;
      cadSyncState: CadSyncState;
      enqueueCadOutbox: boolean;
    }
  | {
      ok: false;
      code: TransitionValidationErrorCode;
      message: string;
    };

/**
 * Evaluates how a validated transition applies under the agency's configured CAD authority mode.
 *
 * - `LOCAL_AUTHORITATIVE`: commits `confirmedState = targetState` immediately (`RC_LOCAL`).
 * - `CAD_READ_ONLY`: commits `confirmedState = targetState` under `RC_LOCAL` (`READ_ONLY_NO_WRITEBACK`)
 *   and never claims CAD confirmation.
 * - `CAD_AUTHORITATIVE`: if origin is `cad_ingest`, commits `CAD_CONFIRMED` immediately; otherwise
 *   keeps `confirmedState = priorConfirmedState`, sets `requestedState = targetState`, and sets
 *   `cadSyncState = 'PENDING_CAD_CONFIRMATION'` (HTTP 202) without ever falling back to local authority.
 */
export function evaluateAuthorityTransition(params: {
  authorityMode: CadAuthorityMode;
  origin: "rc_actor" | "cad_ingest";
  priorConfirmedState: ResponderAssignmentState;
  targetState: ResponderAssignmentState;
  adapterCapabilities?: Partial<CadAdapterCapabilities>;
}): AuthorityEvaluationResult {
  const { authorityMode, origin, priorConfirmedState, targetState, adapterCapabilities } = params;

  if (authorityMode === "LOCAL_AUTHORITATIVE") {
    return {
      ok: true,
      httpStatus: 200,
      confirmedState: targetState,
      requestedState: undefined,
      authorityScope: "RC_LOCAL",
      cadSyncState: "NOT_APPLICABLE",
      enqueueCadOutbox: false,
    };
  }

  if (authorityMode === "CAD_READ_ONLY") {
    if (origin === "cad_ingest") {
      return {
        ok: true,
        httpStatus: 200,
        confirmedState: targetState,
        requestedState: undefined,
        authorityScope: "CAD",
        cadSyncState: "CAD_CONFIRMED",
        enqueueCadOutbox: false,
      };
    }
    return {
      ok: true,
      httpStatus: 200,
      confirmedState: targetState,
      requestedState: undefined,
      authorityScope: "RC_LOCAL",
      cadSyncState: "READ_ONLY_NO_WRITEBACK",
      enqueueCadOutbox: false,
    };
  }

  // CAD_AUTHORITATIVE
  if (origin === "cad_ingest") {
    return {
      ok: true,
      httpStatus: 200,
      confirmedState: targetState,
      requestedState: undefined,
      authorityScope: "CAD",
      cadSyncState: "CAD_CONFIRMED",
      enqueueCadOutbox: false,
    };
  }

  // Validate adapter capability when capabilities metadata is supplied.
  if (adapterCapabilities) {
    if (targetState === "acknowledged" && adapterCapabilities.supportsUnitAcknowledge === false) {
      // Acknowledge is recorded locally as human receipt while CAD unit state stays DISPATCHED.
      return {
        ok: true,
        httpStatus: 200,
        confirmedState: "acknowledged",
        requestedState: undefined,
        authorityScope: "RC_LOCAL",
        cadSyncState: "NOT_APPLICABLE",
        enqueueCadOutbox: false,
      };
    }
    if (targetState === "en_route" && adapterCapabilities.supportsUnitEnRoute === false) {
      return {
        ok: false,
        code: "ADAPTER_CAPABILITY_UNSUPPORTED",
        message: "Configured CAD adapter does not support ENROUTE status updates.",
      };
    }
    if (targetState === "on_scene" && adapterCapabilities.supportsUnitOnScene === false) {
      return {
        ok: false,
        code: "ADAPTER_CAPABILITY_UNSUPPORTED",
        message: "Configured CAD adapter does not support ONSCENE status updates.",
      };
    }
    if (targetState === "cleared" && adapterCapabilities.supportsUnitClear === false) {
      return {
        ok: false,
        code: "ADAPTER_CAPABILITY_UNSUPPORTED",
        message: "Configured CAD adapter does not support CLEARED status updates.",
      };
    }
  }

  return {
    ok: true,
    httpStatus: 202,
    confirmedState: priorConfirmedState,
    requestedState: targetState,
    authorityScope: "CAD",
    cadSyncState: "PENDING_CAD_CONFIRMATION",
    enqueueCadOutbox: true,
  };
}

export function mapAssignmentStateToCadBridgeStatus(
  state: ResponderAssignmentState,
): UnitStatus | null {
  switch (state) {
    case "offered":
    case "acknowledged":
      return "DISPATCHED";
    case "en_route":
      return "ENROUTE";
    case "on_scene":
      return "ONSCENE";
    case "cleared":
      return "CLEARED";
    case "cancelled":
    case "declined":
    case "reassigned":
      return "AVAILABLE";
    default:
      return null;
  }
}

export function mapCadBridgeStatusToAssignmentState(
  status: UnitStatus,
): ResponderAssignmentState | null {
  switch (status) {
    case "DISPATCHED":
      return "offered";
    case "ENROUTE":
      return "en_route";
    case "ONSCENE":
    case "TRANSPORTING":
      return "on_scene";
    case "CLEARED":
    case "AVAILABLE":
      return "cleared";
    default:
      return null;
  }
}

export function mapAssignmentStateToApcoCode(state: ResponderAssignmentState): string {
  switch (state) {
    case "offered":
    case "acknowledged":
      return "DISPATCHED";
    case "en_route":
      return "EN_ROUTE";
    case "on_scene":
      return "ON_SCENE";
    case "cleared":
    case "cancelled":
    case "declined":
    case "reassigned":
      return "CLEARED";
  }
}

export function mapUnitAvailabilityToCadBridgeStatus(
  availability: UnitAvailabilityState,
): UnitStatus {
  switch (availability) {
    case "available":
      return "AVAILABLE";
    case "unavailable":
    case "meal_break":
    case "training":
      return "UNAVAILABLE";
    case "out_of_service":
    case "off_duty":
      return "OUT_OF_SERVICE";
  }
}
