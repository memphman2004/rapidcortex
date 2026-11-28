import { describe, expect, it } from 'vitest';
import type { ResponderAssignment } from '../api/responder';
import {
  cadSyncBadge,
  cadSyncRequiresAttention,
  describeAssignmentProgress,
  newActionId,
  nextAssignmentActions,
  resolveActiveMode,
  shouldLockForInactivity,
  sortAssignmentsForDisplay,
} from './responder-logic';

function assignment(over: Partial<ResponderAssignment>): ResponderAssignment {
  return {
    agencyId: 'a1',
    assignmentId: 'asg-1',
    incidentId: 'inc-1',
    unitId: 'u1',
    assignedUserIds: [],
    confirmedState: 'offered',
    authorityMode: 'CAD_AUTHORITATIVE',
    authorityScope: 'CAD',
    cadSyncState: 'NOT_APPLICABLE',
    offeredAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    version: 1,
    ...over,
  };
}

describe('resolveActiveMode', () => {
  it('returns null when no mode is authorized', () => {
    expect(resolveActiveMode([], 'responder', 'responder')).toBeNull();
  });
  it('honors a selection only if authorized', () => {
    expect(resolveActiveMode(['responder', 'supervisor'], 'responder', 'supervisor')).toBe(
      'supervisor',
    );
    expect(resolveActiveMode(['responder'], 'responder', 'supervisor')).toBe('responder');
  });
  it('falls back to server default, then priority order', () => {
    expect(resolveActiveMode(['command', 'supervisor'], 'command', null)).toBe('command');
    expect(resolveActiveMode(['installer', 'command'], null, null)).toBe('command');
  });
});

describe('nextAssignmentActions', () => {
  it('never offers self-cancel and offers nothing for terminal states', () => {
    for (const s of ['offered', 'acknowledged', 'en_route', 'on_scene'] as const) {
      expect(nextAssignmentActions(s).some((a) => (a.target as string) === 'cancelled')).toBe(false);
    }
    for (const s of ['cleared', 'declined', 'cancelled', 'reassigned'] as const) {
      expect(nextAssignmentActions(s)).toEqual([]);
    }
  });
  it('requires a reason to decline', () => {
    const decline = nextAssignmentActions('offered').find((a) => a.target === 'declined');
    expect(decline?.requiresReason).toBe(true);
  });
});

describe('CAD authority display', () => {
  it('shows a badge for every non-trivial sync state and none for NOT_APPLICABLE', () => {
    expect(cadSyncBadge('NOT_APPLICABLE')).toBeNull();
    expect(cadSyncBadge('PENDING_CAD_CONFIRMATION')).toMatch(/PENDING/);
    expect(cadSyncBadge('BRIDGE_ACCEPTED')).toMatch(/AWAITING CAD/);
    expect(cadSyncBadge('READ_ONLY_NO_WRITEBACK')).toMatch(/NO CAD WRITE-BACK/);
  });
  it('flags timeouts and reconciliation as needing attention', () => {
    expect(cadSyncRequiresAttention('CAD_TIMEOUT')).toBe(true);
    expect(cadSyncRequiresAttention('RECONCILIATION_REQUIRED')).toBe(true);
    expect(cadSyncRequiresAttention('CAD_CONFIRMED')).toBe(false);
  });
  it('does not present a requested state as the confirmed state while CAD is pending', () => {
    const p = describeAssignmentProgress(
      assignment({
        confirmedState: 'acknowledged',
        requestedState: 'en_route',
        cadSyncState: 'PENDING_CAD_CONFIRMATION',
      }),
    );
    expect(p.stateLabel).toBe('ACKNOWLEDGED');
    expect(p.pendingLabel).toMatch(/EN ROUTE/);
    expect(p.badge).toMatch(/PENDING CAD/);
  });
});

describe('sortAssignmentsForDisplay', () => {
  it('puts active assignments first, newest first', () => {
    const sorted = sortAssignmentsForDisplay([
      assignment({ assignmentId: 'old-clear', confirmedState: 'cleared', offeredAt: '2026-01-03T00:00:00Z' }),
      assignment({ assignmentId: 'active-old', offeredAt: '2026-01-01T00:00:00Z' }),
      assignment({ assignmentId: 'active-new', offeredAt: '2026-01-02T00:00:00Z' }),
    ]);
    expect(sorted.map((a) => a.assignmentId)).toEqual(['active-new', 'active-old', 'old-clear']);
  });
});

describe('newActionId', () => {
  it('is a unique v4 uuid long enough for the server (min 8 chars)', () => {
    const a = newActionId();
    const b = newActionId();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });
});

describe('shouldLockForInactivity', () => {
  it('locks only once the agency inactivity window has elapsed', () => {
    const base = { lastActiveAtMs: 1_000, inactivitySec: 900 };
    expect(shouldLockForInactivity({ ...base, nowMs: 1_000 + 899_000 })).toBe(false);
    expect(shouldLockForInactivity({ ...base, nowMs: 1_000 + 900_000 })).toBe(true);
  });
  it('never locks with a non-positive window', () => {
    expect(shouldLockForInactivity({ lastActiveAtMs: 0, nowMs: 10_000_000, inactivitySec: 0 })).toBe(false);
  });
});
