import axios from 'axios';
import { create } from 'zustand';
import {
  acknowledgeAssignment,
  batchSyncOperations,
  extractApiErrorMessage,
  fetchFieldBootstrap,
  isNetworkFailure,
  sendResponderMessage,
  transitionAssignment,
  updateUnitAvailability,
  type FieldBootstrap,
  type FieldOperationalMode,
  type ResponderAssignment,
  type TransitionTarget,
  type UnitAvailability,
  type UnitAvailabilityState,
} from '../services/api/responder';
import { setFieldSessionEpoch } from '../services/field/field-session';
import { fieldOutbox, getFieldDeviceId } from '../services/field/outbox';
import type { QueuedOperation } from '../services/field/outbox-core';
import {
  cadSyncIsPending,
  newActionId,
  resolveActiveMode,
} from '../services/field/responder-logic';
import { useAuthStore } from './auth.store';

/**
 * Result of a responder action. Only `confirmed` may be rendered as done:
 * - `pending_cad`: server accepted; CAD has not confirmed (HTTP 202).
 * - `queued`: offline; NOT sent. Shown as "will sync", never as delivered.
 * - `rejected`: server refused (conflict / forbidden / validation).
 */
export type ActionResult =
  | { status: 'confirmed' }
  | { status: 'pending_cad' }
  | { status: 'queued' }
  | { status: 'rejected'; message: string };

interface BootstrapState {
  bootstrap: FieldBootstrap | null;
  selectedMode: FieldOperationalMode | null;
  isLoading: boolean;
  error: string | null;
  queuedCount: number;
  /** Banner text after a background sync (rejected actions, etc). */
  syncNotice: string | null;
  isSyncing: boolean;
  isOffline: boolean;

  load: () => Promise<void>;
  refreshAssignmentsFromBootstrap: () => Promise<void>;
  selectMode: (mode: FieldOperationalMode) => void;
  flushOutbox: () => Promise<void>;
  clearSyncNotice: () => void;
  acknowledge: (assignment: ResponderAssignment) => Promise<ActionResult>;
  transition: (
    assignment: ResponderAssignment,
    target: TransitionTarget,
    options?: { declineReason?: string },
  ) => Promise<ActionResult>;
  setAvailability: (state: UnitAvailabilityState, reason?: string) => Promise<ActionResult>;
  sendMessage: (incidentId: string, text: string) => Promise<ActionResult>;
  reset: () => void;
}

const initial = {
  bootstrap: null,
  selectedMode: null,
  isLoading: false,
  error: null,
  queuedCount: 0,
  syncNotice: null,
  isSyncing: false,
  isOffline: false,
} as const;

function replaceAssignment(
  list: ResponderAssignment[],
  next: ResponderAssignment,
): ResponderAssignment[] {
  const idx = list.findIndex((a) => a.assignmentId === next.assignmentId);
  if (idx === -1) return [next, ...list];
  const copy = list.slice();
  copy[idx] = next;
  return copy;
}

function rejectionMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    if (err.response?.status === 409) {
      return 'This assignment changed on the server. Refreshed — review and try again.';
    }
    if (err.response?.status === 403) {
      return extractApiErrorMessage(err) ?? 'You do not have permission to do this.';
    }
  }
  return extractApiErrorMessage(err) ?? 'The action could not be completed.';
}

export const useBootstrapStore = create<BootstrapState>((set, get) => {
  async function refreshQueuedCount(): Promise<void> {
    try {
      set({ queuedCount: await fieldOutbox.count() });
    } catch {
      // keep previous count
    }
  }

  async function enqueue(op: QueuedOperation): Promise<ActionResult> {
    const ok = await fieldOutbox.enqueue(op);
    await refreshQueuedCount();
    if (!ok) {
      return {
        status: 'rejected',
        message: 'Offline queue is full. Reconnect before sending more actions.',
      };
    }
    set({ isOffline: true });
    return { status: 'queued' };
  }

  async function handleMutationFailure(err: unknown): Promise<ActionResult> {
    if (axios.isAxiosError(err) && err.response?.status === 409) {
      await get().load().catch(() => undefined);
    }
    return { status: 'rejected', message: rejectionMessage(err) };
  }

  return {
    ...initial,

    load: async () => {
      if (get().isLoading) return;
      set({ isLoading: true, error: null });
      try {
        const bootstrap = await fetchFieldBootstrap();
        setFieldSessionEpoch(bootstrap.sessionEpoch);
        set({ bootstrap, isLoading: false, isOffline: false, error: null });
        await refreshQueuedCount();
        if (get().queuedCount > 0) void get().flushOutbox();
      } catch (err) {
        set({
          isLoading: false,
          isOffline: isNetworkFailure(err),
          error: isNetworkFailure(err)
            ? 'Offline — showing last known data.'
            : (extractApiErrorMessage(err) ?? 'Unable to load field data.'),
        });
      }
    },

    refreshAssignmentsFromBootstrap: async () => {
      try {
        const fresh = await fetchFieldBootstrap();
        setFieldSessionEpoch(fresh.sessionEpoch);
        set({ bootstrap: fresh, isOffline: false });
      } catch (err) {
        if (isNetworkFailure(err)) set({ isOffline: true });
      }
    },

    selectMode: (mode) => {
      const modes = get().bootstrap?.authorizedModes ?? [];
      if (modes.includes(mode)) set({ selectedMode: mode });
    },

    flushOutbox: async () => {
      if (get().isSyncing) return;
      if ((await fieldOutbox.count()) === 0) {
        set({ queuedCount: 0 });
        return;
      }
      set({ isSyncing: true });
      try {
        const deviceId = await getFieldDeviceId();
        const outcome = await fieldOutbox.flush((ops) => batchSyncOperations(deviceId, ops));
        set({ isOffline: false });
        if (outcome.rejected.length > 0) {
          set({
            syncNotice: `${outcome.rejected.length} queued action(s) were NOT applied (server rejected them). Review your assignments.`,
          });
        } else if (outcome.pendingCad.length > 0) {
          set({ syncNotice: 'Queued actions sent — awaiting CAD confirmation.' });
        }
        await refreshQueuedCount();
        await get().refreshAssignmentsFromBootstrap();
      } catch (err) {
        if (isNetworkFailure(err)) set({ isOffline: true });
      } finally {
        set({ isSyncing: false });
      }
    },

    clearSyncNotice: () => set({ syncNotice: null }),

    acknowledge: async (assignment) => {
      if (await fieldOutbox.hasPendingForAssignment(assignment.assignmentId)) {
        return { status: 'rejected', message: 'An earlier action for this assignment is still waiting to sync.' };
      }
      const body = {
        actionId: newActionId(),
        expectedVersion: assignment.version,
        deviceId: await getFieldDeviceId(),
        clientTimestamp: new Date().toISOString(),
      };
      try {
        const out = await acknowledgeAssignment(assignment.assignmentId, body);
        set((s) =>
          s.bootstrap
            ? {
                isOffline: false,
                bootstrap: {
                  ...s.bootstrap,
                  activeAssignments: replaceAssignment(s.bootstrap.activeAssignments, out.assignment),
                },
              }
            : { isOffline: false },
        );
        return out.httpStatus === 202 || cadSyncIsPending(out.cadSyncState)
          ? { status: 'pending_cad' }
          : { status: 'confirmed' };
      } catch (err) {
        if (isNetworkFailure(err)) {
          return enqueue({
            kind: 'acknowledge_assignment',
            assignmentId: assignment.assignmentId,
            body,
          });
        }
        return handleMutationFailure(err);
      }
    },

    transition: async (assignment, target, options) => {
      if (await fieldOutbox.hasPendingForAssignment(assignment.assignmentId)) {
        return { status: 'rejected', message: 'An earlier action for this assignment is still waiting to sync.' };
      }
      const body = {
        actionId: newActionId(),
        expectedVersion: assignment.version,
        targetState: target,
        ...(options?.declineReason ? { declineReason: options.declineReason } : {}),
        deviceId: await getFieldDeviceId(),
        clientTimestamp: new Date().toISOString(),
      };
      try {
        const out = await transitionAssignment(assignment.assignmentId, body);
        set((s) =>
          s.bootstrap
            ? {
                isOffline: false,
                bootstrap: {
                  ...s.bootstrap,
                  activeAssignments: replaceAssignment(s.bootstrap.activeAssignments, out.assignment),
                },
              }
            : { isOffline: false },
        );
        return out.httpStatus === 202 || cadSyncIsPending(out.cadSyncState)
          ? { status: 'pending_cad' }
          : { status: 'confirmed' };
      } catch (err) {
        if (isNetworkFailure(err)) {
          return enqueue({
            kind: 'transition_assignment',
            assignmentId: assignment.assignmentId,
            body,
          });
        }
        return handleMutationFailure(err);
      }
    },

    setAvailability: async (availability, reason) => {
      const unit = get().bootstrap?.unitAvailability;
      if (!unit) {
        return { status: 'rejected', message: 'No unit is assigned to your profile.' };
      }
      if (await fieldOutbox.hasPendingForUnit(unit.unitId)) {
        return { status: 'rejected', message: 'An earlier availability change is still waiting to sync.' };
      }
      const body = {
        actionId: newActionId(),
        expectedVersion: unit.version,
        availability,
        ...(reason ? { reason } : {}),
        deviceId: await getFieldDeviceId(),
        clientTimestamp: new Date().toISOString(),
      };
      try {
        const out = await updateUnitAvailability(unit.unitId, body);
        set((s) =>
          s.bootstrap
            ? {
                isOffline: false,
                bootstrap: { ...s.bootstrap, unitAvailability: out.unitAvailability as UnitAvailability },
              }
            : { isOffline: false },
        );
        return out.httpStatus === 202 || cadSyncIsPending(out.cadSyncState)
          ? { status: 'pending_cad' }
          : { status: 'confirmed' };
      } catch (err) {
        if (isNetworkFailure(err)) {
          return enqueue({ kind: 'update_unit_availability', unitId: unit.unitId, body });
        }
        return handleMutationFailure(err);
      }
    },

    sendMessage: async (incidentId, text) => {
      const body = {
        actionId: newActionId(),
        text: text.trim(),
        deviceId: await getFieldDeviceId(),
        clientTimestamp: new Date().toISOString(),
      };
      if (!body.text) return { status: 'rejected', message: 'Message is empty.' };
      try {
        await sendResponderMessage(incidentId, body);
        set({ isOffline: false });
        return { status: 'confirmed' };
      } catch (err) {
        if (isNetworkFailure(err)) {
          return enqueue({ kind: 'send_incident_message', incidentId, body });
        }
        return handleMutationFailure(err);
      }
    },

    reset: () => {
      setFieldSessionEpoch(null);
      set({ ...initial });
    },
  };
});

/** Active mode derived from server authorization (never from local role guesses). */
export function selectActiveMode(state: BootstrapState): FieldOperationalMode | null {
  const b = state.bootstrap;
  if (!b) return null;
  return resolveActiveMode(b.authorizedModes, b.defaultMode, state.selectedMode);
}

// Sign-out / revocation clears all cached field data.
useAuthStore.subscribe((state, prev) => {
  if (prev.session && !state.session) {
    useBootstrapStore.getState().reset();
  }
});
