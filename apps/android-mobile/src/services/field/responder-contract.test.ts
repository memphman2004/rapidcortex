/**
 * Guards the Android request shapes against the server's STRICT Zod schemas
 * (packages/shared/src/responder/schemas.ts). If the server contract changes,
 * this fails instead of the app silently getting HTTP 400s in the field.
 */
import {
  acknowledgeAssignmentBodySchema,
  createResponderAssignmentBodySchema,
  batchSyncRequestSchema,
  deriveMobileIncidentCode as sharedDeriveMobileIncidentCode,
  parseMobileIncidentCode as sharedParseMobileIncidentCode,
  notificationReceiptBodySchema,
  putUnitAvailabilityBodySchema,
  registerResponderDeviceBodySchema,
  responderSendMessageBodySchema,
  transitionAssignmentBodySchema,
} from 'rapid-cortex-shared';
import { describe, expect, it } from 'vitest';
import type {
  AcknowledgeBody,
  AvailabilityBody,
  MessageBody,
  NotificationReceiptBody,
  RegisterDeviceBody,
  TransitionBody,
} from '../api/responder';
import { deriveMobileIncidentCode, parseMobileIncidentCode } from './mobile-incident-code';
import { createOutbox, type OutboxStorage } from './outbox-core';
import { newActionId } from './responder-logic';

const now = '2026-01-01T00:00:00.000Z';

const ack: AcknowledgeBody = { actionId: newActionId(), expectedVersion: 2, deviceId: 'and-dev-1', clientTimestamp: now };
const transition: TransitionBody = {
  actionId: newActionId(),
  expectedVersion: 3,
  targetState: 'declined',
  declineReason: 'Unable to respond',
  deviceId: 'and-dev-1',
  clientTimestamp: now,
};
const availability: AvailabilityBody = {
  actionId: newActionId(),
  expectedVersion: 1,
  availability: 'meal_break',
  reason: 'lunch',
  deviceId: 'and-dev-1',
  clientTimestamp: now,
};
const message: MessageBody = { actionId: newActionId(), text: 'On scene', deviceId: 'and-dev-1', clientTimestamp: now };

describe('Android requests satisfy strict server schemas', () => {
  it('acknowledge / transition / availability / message bodies', () => {
    expect(acknowledgeAssignmentBodySchema.safeParse(ack).success).toBe(true);
    expect(transitionAssignmentBodySchema.safeParse(transition).success).toBe(true);
    expect(putUnitAvailabilityBodySchema.safeParse(availability).success).toBe(true);
    expect(responderSendMessageBodySchema.safeParse(message).success).toBe(true);
  });

  it('offer body (incident id travels in the path, not the body)', () => {
    const offer = { actionId: newActionId(), unitId: 'u1', callSign: 'U1', dispatcherNote: 'stage north' };
    expect(createResponderAssignmentBodySchema.safeParse(offer).success).toBe(true);
    expect(createResponderAssignmentBodySchema.safeParse({ ...offer, incidentId: 'inc-1' }).success).toBe(false);
  });

  it('device registration and receipt bodies', () => {
    const device: RegisterDeviceBody = {
      deviceId: 'and-dev-1',
      platform: 'android',
      appBundleId: 'us.rapidcortex.app',
      appVersion: '1.0.0',
      osVersion: '34',
      pushChannel: 'fcm',
      pushToken: 'fcm-token-1234567890',
      biometricEnrolled: true,
      mdmManaged: false,
    };
    const receipt: NotificationReceiptBody = {
      assignmentId: 'asg-1',
      attemptNo: 1,
      deviceId: 'and-dev-1',
      channel: 'fcm',
      clientReceivedAt: now,
    };
    expect(registerResponderDeviceBodySchema.safeParse(device).success).toBe(true);
    expect(notificationReceiptBodySchema.safeParse(receipt).success).toBe(true);
  });

  it('a flushed outbox batch parses as batchSyncRequestSchema', async () => {
    const data = new Map<string, string>();
    const storage: OutboxStorage = {
      getItem: async (k) => data.get(k) ?? null,
      setItem: async (k, v) => void data.set(k, v),
      deleteItem: async (k) => void data.delete(k),
    };
    const box = createOutbox(storage);
    await box.enqueue({ kind: 'acknowledge_assignment', assignmentId: 'asg-1', body: ack });
    await box.enqueue({ kind: 'transition_assignment', assignmentId: 'asg-2', body: transition });
    await box.enqueue({ kind: 'update_unit_availability', unitId: 'u1', body: availability });
    await box.enqueue({ kind: 'send_incident_message', incidentId: 'inc-1', body: message });

    let sent: unknown;
    await box.flush(async (ops) => {
      sent = { deviceId: 'and-dev-1', operations: ops };
      return { deviceId: 'and-dev-1', serverTime: now, results: [] };
    });
    const parsed = batchSyncRequestSchema.safeParse(sent);
    expect(parsed.success).toBe(true);
  });

  it('strict schemas reject unknown fields (why bodies must not carry extras)', () => {
    expect(
      responderSendMessageBodySchema.safeParse({ ...message, assignmentId: 'asg-1' }).success,
    ).toBe(false);
  });
});

describe('mobile incident code parity with the shared implementation', () => {
  // Same fixed vectors as packages/shared/src/responder/mobile-incident-code.test.ts.
  const VECTORS: Array<[string, string]> = [
    ['inc_test-1', 'MI-93F-23J'],
    ['inc_test-2', 'MI-XB0-324'],
    ['inc_6f0c2f43-48b7-4f0f-9a43-2f1d0b7a9e11', 'MI-WSQ-73B'],
    ['inc_00000000-0000-4000-8000-000000000001', 'MI-EWA-KK5'],
    ['inc_ffffffff-ffff-4fff-bfff-ffffffffffff', 'MI-MCM-8J8'],
  ];

  it('derives the pinned codes', () => {
    for (const [id, code] of VECTORS) expect(deriveMobileIncidentCode(id)).toBe(code);
  });

  it('matches the shared derive/parse on many random IDs and inputs', () => {
    for (let i = 0; i < 500; i += 1) {
      const id = `inc_${newActionId()}`;
      const code = deriveMobileIncidentCode(id);
      expect(code).toBe(sharedDeriveMobileIncidentCode(id));
      for (const typed of [code, code.toLowerCase(), code.replace(/-/g, ' '), code.replace(/-/g, '')]) {
        expect(parseMobileIncidentCode(typed)).toBe(sharedParseMobileIncidentCode(typed));
      }
    }
    for (const junk of ['', 'inc_abc', 'MI-7K3', 'MI-7K3-Q9U', '2026-001234', 'mi-oo1-1l0']) {
      expect(parseMobileIncidentCode(junk)).toBe(sharedParseMobileIncidentCode(junk));
    }
  });
});
