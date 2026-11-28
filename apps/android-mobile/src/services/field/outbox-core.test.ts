import { describe, expect, it } from 'vitest';
import type { BatchSyncOperation, BatchSyncResponse } from '../api/responder';
import { createOutbox, OUTBOX_ENTRY_PREFIX, OUTBOX_MAX_ENTRIES, type OutboxStorage, type QueuedOperation } from './outbox-core';

function memoryStorage(): OutboxStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => void data.set(k, v),
    deleteItem: async (k) => void data.delete(k),
  };
}

function ackOp(actionId: string, assignmentId = 'asg-1'): QueuedOperation {
  return {
    kind: 'acknowledge_assignment',
    assignmentId,
    body: { actionId, expectedVersion: 1, clientTimestamp: '2026-01-01T00:00:00Z' },
  };
}

function respond(
  outcomes: Record<string, BatchSyncResponse['results'][number]['outcome']>,
): (ops: BatchSyncOperation[]) => Promise<BatchSyncResponse> {
  return async (ops) => ({
    deviceId: 'dev',
    serverTime: '2026-01-01T00:00:01Z',
    results: ops.map((op) => ({
      seq: op.seq,
      actionId: op.body.actionId,
      outcome: outcomes[op.body.actionId] ?? 'APPLIED',
      statusCode: 200,
      serverTimestamp: '2026-01-01T00:00:01Z',
    })),
  });
}

describe('outbox core', () => {
  it('persists queued actions in order and is idempotent per actionId', async () => {
    const box = createOutbox(memoryStorage());
    expect(await box.enqueue(ackOp('action-0001'))).toBe(true);
    expect(await box.enqueue(ackOp('action-0001'))).toBe(true);
    expect(await box.enqueue(ackOp('action-0002', 'asg-2'))).toBe(true);
    const list = await box.list();
    expect(list.map((e) => e.actionId)).toEqual(['action-0001', 'action-0002']);
    expect(await box.hasPendingForAssignment('asg-2')).toBe(true);
    expect(await box.hasPendingForAssignment('asg-9')).toBe(false);
  });

  it('refuses to queue beyond the cap', async () => {
    const box = createOutbox(memoryStorage());
    for (let i = 0; i < OUTBOX_MAX_ENTRIES; i += 1) {
      expect(await box.enqueue(ackOp(`action-${String(i).padStart(5, '0')}`))).toBe(true);
    }
    expect(await box.enqueue(ackOp('action-overflow'))).toBe(false);
  });

  it('flush removes applied / replayed / pending-CAD entries and reports rejected ones', async () => {
    const box = createOutbox(memoryStorage());
    for (const id of ['action-a001', 'action-b002', 'action-c003', 'action-d004']) {
      await box.enqueue(ackOp(id, `asg-${id}`));
    }
    const out = await box.flush(
      respond({
        'action-a001': 'APPLIED',
        'action-b002': 'DUPLICATE_REPLAY',
        'action-c003': 'PENDING_CAD',
        'action-d004': 'CONFLICT',
      }),
    );
    expect(out.applied).toEqual(['action-a001', 'action-b002']);
    expect(out.pendingCad).toEqual(['action-c003']);
    expect(out.rejected.map((r) => r.actionId)).toEqual(['action-d004']);
    expect(out.remaining).toBe(0);
    expect(await box.count()).toBe(0);
  });

  it('keeps everything queued when the transport fails (never silently "confirmed")', async () => {
    const box = createOutbox(memoryStorage());
    await box.enqueue(ackOp('action-0001'));
    await expect(
      box.flush(async () => {
        throw new Error('Network Error');
      }),
    ).rejects.toThrow('Network Error');
    expect(await box.count()).toBe(1);
  });

  it('keeps entries the server gave no verdict for', async () => {
    const box = createOutbox(memoryStorage());
    await box.enqueue(ackOp('action-0001'));
    await box.enqueue(ackOp('action-0002', 'asg-2'));
    const out = await box.flush(async (ops) => ({
      deviceId: 'dev',
      serverTime: 't',
      results: [
        {
          seq: ops[0]!.seq,
          actionId: ops[0]!.body.actionId,
          outcome: 'APPLIED',
          statusCode: 200,
          serverTimestamp: 't',
        },
      ],
    }));
    expect(out.applied).toEqual(['action-0001']);
    expect(out.remaining).toBe(1);
  });

  it('assigns contiguous seq values and batches in groups of 50', async () => {
    const box = createOutbox(memoryStorage());
    for (let i = 0; i < 60; i += 1) {
      await box.enqueue(ackOp(`action-${String(i).padStart(5, '0')}`, `asg-${i}`));
    }
    const sizes: number[] = [];
    const out = await box.flush(async (ops) => {
      sizes.push(ops.length);
      expect(ops.map((o) => o.seq)).toEqual(ops.map((_, i) => i));
      return respond({})(ops);
    });
    expect(sizes).toEqual([50, 10]);
    expect(out.applied).toHaveLength(60);
  });

  it('clear() wipes every entry (sign-out / revocation)', async () => {
    const storage = memoryStorage();
    const box = createOutbox(storage);
    await box.enqueue(ackOp('action-0001'));
    await box.enqueue(ackOp('action-0002', 'asg-2'));
    await box.clear();
    expect(await box.count()).toBe(0);
    expect([...storage.data.keys()].filter((k) => k.startsWith(OUTBOX_ENTRY_PREFIX))).toEqual([]);
  });
});
