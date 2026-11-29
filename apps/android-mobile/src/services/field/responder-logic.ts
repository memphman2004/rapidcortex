/**
 * Pure (React-free, native-free) responder helpers: mode resolution, next-step
 * actions, and CAD authority display rules. Unit-tested in responder-logic.test.ts.
 */
import type {
  CadAuthorityMode,
  CadSyncState,
  FieldOperationalMode,
  ResponderAssignment,
  ResponderAssignmentState,
  TransitionTarget,
  UnitAvailabilityState,
} from '../api/responder';
import { deriveMobileIncidentCode, parseMobileIncidentCode } from './mobile-incident-code';

export const MIN_RESPONDER_TOUCH_DP = 56;

/** Priority order used when no server default exists. */
const MODE_PRIORITY: readonly FieldOperationalMode[] = [
  'responder',
  'supervisor',
  'command',
  'installer',
];

export const MODE_LABEL: Record<FieldOperationalMode, string> = {
  responder: 'Responder',
  supervisor: 'Supervisor',
  command: 'Command',
  installer: 'QR & NFC',
};

/**
 * Resolve the active operational mode. A user-selected mode is honored only when
 * the server authorized it; otherwise fall back to the server default, then priority.
 */
export function resolveActiveMode(
  authorized: readonly FieldOperationalMode[],
  defaultMode: FieldOperationalMode | null,
  selected: FieldOperationalMode | null,
): FieldOperationalMode | null {
  if (authorized.length === 0) return null;
  if (selected && authorized.includes(selected)) return selected;
  if (defaultMode && authorized.includes(defaultMode)) return defaultMode;
  return MODE_PRIORITY.find((m) => authorized.includes(m)) ?? authorized[0] ?? null;
}

/** Responder login only admits accounts the server granted responder or supervisor. */
export function hasFieldResponderAccess(modes: readonly FieldOperationalMode[]): boolean {
  return modes.includes('responder') || modes.includes('supervisor');
}

/** Expo Router href for a mode. Returns null when the mode needs a different product path. */
export function hrefForMode(mode: FieldOperationalMode): string {
  switch (mode) {
    case 'responder':
      return '/(responder)';
    case 'supervisor':
      return '/(supervisor)';
    case 'command':
      return '/(command)';
    case 'installer':
      return '/(venue)';
  }
}

export interface AssignmentAction {
  kind: 'acknowledge' | 'transition';
  target?: TransitionTarget;
  label: string;
  requiresReason?: boolean;
  destructive?: boolean;
}

/**
 * Actions an assigned responder may take from `state`. Mirrors the shared state
 * machine (`offered -> acknowledged -> en_route -> on_scene -> cleared`); responders
 * cannot self-cancel.
 */
export function nextAssignmentActions(state: ResponderAssignmentState): AssignmentAction[] {
  switch (state) {
    case 'offered':
      return [
        { kind: 'acknowledge', label: 'ACKNOWLEDGE' },
        { kind: 'transition', target: 'en_route', label: 'EN ROUTE' },
        {
          kind: 'transition',
          target: 'declined',
          label: 'DECLINE',
          requiresReason: true,
          destructive: true,
        },
      ];
    case 'acknowledged':
      return [
        { kind: 'transition', target: 'en_route', label: 'EN ROUTE' },
        { kind: 'transition', target: 'on_scene', label: 'ON SCENE' },
      ];
    case 'en_route':
      return [
        { kind: 'transition', target: 'on_scene', label: 'ON SCENE' },
        { kind: 'transition', target: 'cleared', label: 'CLEAR' },
      ];
    case 'on_scene':
      return [{ kind: 'transition', target: 'cleared', label: 'CLEAR' }];
    default:
      return [];
  }
}

export function isActiveAssignment(state: ResponderAssignmentState): boolean {
  return state === 'offered' || state === 'acknowledged' || state === 'en_route' || state === 'on_scene';
}

export const ASSIGNMENT_STATE_LABEL: Record<ResponderAssignmentState, string> = {
  offered: 'DISPATCHED / OFFERED',
  acknowledged: 'ACKNOWLEDGED',
  en_route: 'EN ROUTE',
  on_scene: 'ON SCENE',
  cleared: 'CLEARED',
  declined: 'DECLINED',
  cancelled: 'CANCELLED',
  reassigned: 'REASSIGNED',
};

export const AVAILABILITY_LABEL: Record<UnitAvailabilityState, string> = {
  available: 'Available',
  unavailable: 'Busy / Unavailable',
  meal_break: 'Meal Break',
  training: 'Training',
  out_of_service: 'Out of Service',
  off_duty: 'Off Duty',
};

export const AVAILABILITY_OPTIONS: readonly UnitAvailabilityState[] = [
  'available',
  'unavailable',
  'meal_break',
  'training',
  'out_of_service',
  'off_duty',
];

export const CAD_MODE_LABEL: Record<CadAuthorityMode, string> = {
  CAD_AUTHORITATIVE: 'CAD AUTHORITATIVE',
  LOCAL_AUTHORITATIVE: 'LOCAL AUTHORITY',
  CAD_READ_ONLY: 'CAD READ-ONLY',
};

/**
 * Badge text for a CAD sync state, or null when nothing needs to be shown.
 * Unconfirmed states are NEVER rendered as delivered / completed.
 */
export function cadSyncBadge(state: CadSyncState): string | null {
  switch (state) {
    case 'NOT_APPLICABLE':
      return null;
    case 'READ_ONLY_NO_WRITEBACK':
      return 'LOCAL ONLY (NO CAD WRITE-BACK)';
    case 'PENDING_CAD_CONFIRMATION':
      return 'PENDING CAD CONFIRMATION';
    case 'BRIDGE_ACCEPTED':
      return 'SENT TO CAD BRIDGE — AWAITING CAD';
    case 'CAD_CONFIRMED':
      return 'CAD CONFIRMED';
    case 'CAD_REJECTED':
      return 'CAD REJECTED';
    case 'CAD_TIMEOUT':
      return 'CAD TIMEOUT — RECONCILE';
    case 'RECONCILIATION_REQUIRED':
      return 'RECONCILIATION REQUIRED';
  }
}

export function cadSyncRequiresAttention(state: CadSyncState): boolean {
  return state === 'CAD_REJECTED' || state === 'CAD_TIMEOUT' || state === 'RECONCILIATION_REQUIRED';
}

export function cadSyncIsPending(state: CadSyncState): boolean {
  return state === 'PENDING_CAD_CONFIRMATION' || state === 'BRIDGE_ACCEPTED';
}

/**
 * What state label to show a responder. When a transition is requested but CAD
 * has not confirmed it, show the confirmed state plus a pending badge, not the
 * requested state as if it had happened.
 */
export function describeAssignmentProgress(a: ResponderAssignment): {
  stateLabel: string;
  pendingLabel: string | null;
  badge: string | null;
  needsAttention: boolean;
} {
  const pendingLabel =
    a.requestedState && a.requestedState !== a.confirmedState && cadSyncIsPending(a.cadSyncState)
      ? `Requested: ${ASSIGNMENT_STATE_LABEL[a.requestedState]}`
      : null;
  return {
    stateLabel: ASSIGNMENT_STATE_LABEL[a.confirmedState],
    pendingLabel,
    badge: cadSyncBadge(a.cadSyncState),
    needsAttention: cadSyncRequiresAttention(a.cadSyncState),
  };
}

export function sortAssignmentsForDisplay<T extends ResponderAssignment>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const aActive = isActiveAssignment(a.confirmedState) ? 0 : 1;
    const bActive = isActiveAssignment(b.confirmedState) ? 0 : 1;
    if (aActive !== bActive) return aActive - bActive;
    return b.offeredAt.localeCompare(a.offeredAt);
  });
}

/** RFC4122 v4 id. Uses crypto.getRandomValues when available (react-native-get-random-values). */
export function newActionId(): string {
  const bytes = new Uint8Array(16);
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } })
    .crypto;
  if (cryptoObj?.getRandomValues) {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** True when the app has been idle (or backgrounded) for at least `inactivitySec`. */
export function shouldLockForInactivity(params: {
  lastActiveAtMs: number;
  nowMs: number;
  inactivitySec: number;
}): boolean {
  const { lastActiveAtMs, nowMs, inactivitySec } = params;
  if (!(inactivitySec > 0)) return false;
  return nowMs - lastActiveAtMs >= inactivitySec * 1000;
}

export type AppearancePreference = 'system' | 'light' | 'dark';

export const APPEARANCE_OPTIONS: ReadonlyArray<{ value: AppearancePreference; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export function parseAppearancePreference(raw: string | null | undefined): AppearancePreference {
  return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system';
}

/** Resolve the effective scheme. Unknown system scheme defaults to dark (night-shift safe). */
export function resolveFieldScheme(
  preference: AppearancePreference,
  system: 'light' | 'dark' | null | undefined,
): 'light' | 'dark' {
  if (preference === 'light' || preference === 'dark') return preference;
  return system === 'light' ? 'light' : 'dark';
}

/** Offer form validation (incident + unit required; ids are trimmed). */
export function validateOfferInput(input: {
  incidentId: string;
  unitId: string;
  note: string;
}): { ok: true; incidentId: string; unitId: string; note?: string } | { ok: false; message: string } {
  const incidentId = input.incidentId.trim();
  const unitId = input.unitId.trim();
  const note = input.note.trim();
  if (!incidentId) return { ok: false, message: 'Incident ID is required.' };
  if (!unitId) return { ok: false, message: 'Select a unit.' };
  if (note.length > 2000) return { ok: false, message: 'Note is too long (max 2000 characters).' };
  return { ok: true, incidentId, unitId, ...(note ? { note } : {}) };
}

export type IncidentCodeMatch =
  | { kind: 'empty' }
  | { kind: 'incomplete' }
  | { kind: 'none'; code: string }
  | { kind: 'ambiguous'; code: string }
  | { kind: 'match'; code: string; incidentId: string };

/**
 * Resolve what a supervisor typed into the "Mobile code" box against the loaded picker list.
 * Looks tolerant (case, spaces, dashes, O/0 and I/L/1 confusion) but never guesses: a code that
 * matches two incidents is reported as ambiguous so the supervisor picks from the list.
 */
export function matchIncidentCodeInput(
  incidents: ReadonlyArray<{ incidentId: string }>,
  input: string,
): IncidentCodeMatch {
  if (!input.trim()) return { kind: 'empty' };
  const code = parseMobileIncidentCode(input);
  if (!code) return { kind: 'incomplete' };
  const hits = incidents.filter((i) => deriveMobileIncidentCode(i.incidentId) === code);
  if (hits.length === 0) return { kind: 'none', code };
  if (hits.length > 1) return { kind: 'ambiguous', code };
  return { kind: 'match', code, incidentId: hits[0]!.incidentId };
}
