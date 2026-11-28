/**
 * Offline outbox core for responder actions.
 *
 * - Storage is injected (Android: Keystore-backed expo-secure-store; tests: in-memory).
 * - An action is only ever "confirmed" after the server returns an outcome for its
 *   actionId. Anything still in the queue is UNSENT and must be shown as pending.
 * - Entries the server rejects (CONFLICT / FORBIDDEN / ...) are removed and reported
 *   back as `rejected` so the UI can tell the responder the action did NOT apply.
 */
import type {
  BatchSyncOperation,
  BatchSyncOutcome,
  BatchSyncResponse,
} from '../api/responder';

export interface OutboxStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

/** Operation without `seq` (assigned at flush time). */
export type QueuedOperation =
  | Omit<Extract<BatchSyncOperation, { kind: 'acknowledge_assignment' }>, 'seq'>
  | Omit<Extract<BatchSyncOperation, { kind: 'transition_assignment' }>, 'seq'>
  | Omit<Extract<BatchSyncOperation, { kind: 'update_unit_availability' }>, 'seq'>
  | Omit<Extract<BatchSyncOperation, { kind: 'send_incident_message' }>, 'seq'>;

export interface OutboxEntry {
  actionId: string;
  enqueuedAt: string;
  op: QueuedOperation;
}

export interface FlushOutcome {
  applied: string[];
  pendingCad: string[];
  rejected: Array<{ actionId: string; outcome: BatchSyncOutcome; message?: string; errorCode?: string }>;
  remaining: number;
}

export const OUTBOX_INDEX_KEY = 'rc_field_outbox_index';
export const OUTBOX_ENTRY_PREFIX = 'rc_field_outbox_';
export const OUTBOX_MAX_ENTRIES = 200;
const BATCH_SIZE = 50;

const SAFE_KEY = /[^A-Za-z0-9._-]/g;

function entryKey(actionId: string): string {
  return `${OUTBOX_ENTRY_PREFIX}${actionId.replace(SAFE_KEY, '_')}`;
}

export function actionIdOf(op: QueuedOperation): string {
  return op.body.actionId;
}

export function createOutbox(storage: OutboxStorage, now: () => Date = () => new Date()) {
  async function readIndex(): Promise<string[]> {
    const raw = await storage.getItem(OUTBOX_INDEX_KEY);
    if (!raw) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  }

  async function writeIndex(ids: string[]): Promise<void> {
    if (ids.length === 0) {
      await storage.deleteItem(OUTBOX_INDEX_KEY);
      return;
    }
    await storage.setItem(OUTBOX_INDEX_KEY, JSON.stringify(ids));
  }

  async function readEntry(actionId: string): Promise<OutboxEntry | null> {
    const raw = await storage.getItem(entryKey(actionId));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as OutboxEntry;
    } catch {
      return null;
    }
  }

  /** Serialize storage mutations so concurrent enqueue/flush cannot corrupt the index. */
  let chain: Promise<unknown> = Promise.resolve();
  function serialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = chain.then(fn, fn);
    chain = next.catch(() => undefined);
    return next;
  }

  async function listUnlocked(): Promise<OutboxEntry[]> {
    const ids = await readIndex();
    const entries: OutboxEntry[] = [];
    const live: string[] = [];
    for (const id of ids) {
      const entry = await readEntry(id);
      if (entry) {
        entries.push(entry);
        live.push(id);
      }
    }
    if (live.length !== ids.length) await writeIndex(live);
    return entries;
  }

  return {
    list: () => serialized(listUnlocked),

    count: () => serialized(async () => (await listUnlocked()).length),

    /** Returns false (and does not queue) when full or the actionId is already queued. */
    enqueue: (op: QueuedOperation) =>
      serialized(async () => {
        const ids = await readIndex();
        const actionId = actionIdOf(op);
        if (ids.includes(actionId)) return true;
        if (ids.length >= OUTBOX_MAX_ENTRIES) return false;
        const entry: OutboxEntry = { actionId, enqueuedAt: now().toISOString(), op };
        await storage.setItem(entryKey(actionId), JSON.stringify(entry));
        await writeIndex([...ids, actionId]);
        return true;
      }),

    hasPendingForAssignment: (assignmentId: string) =>
      serialized(async () => {
        const entries = await listUnlocked();
        return entries.some(
          (e) =>
            (e.op.kind === 'acknowledge_assignment' || e.op.kind === 'transition_assignment') &&
            e.op.assignmentId === assignmentId,
        );
      }),

    hasPendingForUnit: (unitId: string) =>
      serialized(async () => {
        const entries = await listUnlocked();
        return entries.some((e) => e.op.kind === 'update_unit_availability' && e.op.unitId === unitId);
      }),

    remove: (actionId: string) =>
      serialized(async () => {
        const ids = await readIndex();
        await storage.deleteItem(entryKey(actionId));
        await writeIndex(ids.filter((id) => id !== actionId));
      }),

    /** Wipe everything (sign-out, session revoked, device revoked). */
    clear: () =>
      serialized(async () => {
        const ids = await readIndex();
        for (const id of ids) await storage.deleteItem(entryKey(id));
        await storage.deleteItem(OUTBOX_INDEX_KEY);
      }),

    /**
     * Send queued actions in order, in batches of 50. A transport failure (the
     * `send` callback throws) leaves the queue untouched and rethrows. Server
     * outcomes remove the entry; rejected ones are reported, never retried.
     */
    flush: (send: (ops: BatchSyncOperation[]) => Promise<BatchSyncResponse>) =>
      serialized(async (): Promise<FlushOutcome> => {
        const outcome: FlushOutcome = { applied: [], pendingCad: [], rejected: [], remaining: 0 };
        let entries = await listUnlocked();

        while (entries.length > 0) {
          const batch = entries.slice(0, BATCH_SIZE);
          const ops = batch.map((e, seq) => ({ ...e.op, seq }) as BatchSyncOperation);
          const response = await send(ops);
          const byAction = new Map(response.results.map((r) => [r.actionId, r]));

          const idsBefore = await readIndex();
          const toRemove = new Set<string>();
          for (const entry of batch) {
            const result = byAction.get(entry.actionId);
            if (!result) continue; // no verdict → keep queued
            toRemove.add(entry.actionId);
            if (result.outcome === 'APPLIED' || result.outcome === 'DUPLICATE_REPLAY') {
              outcome.applied.push(entry.actionId);
            } else if (result.outcome === 'PENDING_CAD') {
              outcome.pendingCad.push(entry.actionId);
            } else {
              outcome.rejected.push({
                actionId: entry.actionId,
                outcome: result.outcome,
                message: result.message,
                errorCode: result.errorCode,
              });
            }
          }
          if (toRemove.size === 0) break; // server returned nothing usable; avoid a hot loop
          for (const id of toRemove) await storage.deleteItem(entryKey(id));
          await writeIndex(idsBefore.filter((id) => !toRemove.has(id)));
          entries = entries.filter((e) => !toRemove.has(e.actionId));
          if (toRemove.size < batch.length) break; // some unresolved → stop, retry later
        }

        outcome.remaining = entries.length;
        return outcome;
      }),
  };
}

export type Outbox = ReturnType<typeof createOutbox>;
