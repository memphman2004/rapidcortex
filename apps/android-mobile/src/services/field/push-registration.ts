/**
 * Field v2 push: FCM device registration (SNS GCM platform endpoint on the server),
 * a PRIVATE lock-screen channel, and the `deviceReceivedAt` delivery receipt.
 *
 * The server never puts address / caller / narrative in the push body — the app
 * must fetch details after unlock. `deviceReceivedAt` is only reported from the
 * device (here), so "delivered" in the UI means a device actually received it.
 */
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import {
  registerResponderDevice,
  sendNotificationReceipt,
} from '../api/responder';
import { getFieldDeviceId } from './outbox';

export const FIELD_ANDROID_BUNDLE_ID = 'us.rapidcortex.app';
export const FIELD_ASSIGNMENT_CHANNEL_ID = 'field-assignments';
export const FIELD_OFFER_KIND = 'responder_assignment_offer';

export interface AssignmentOfferPush {
  assignmentId: string;
  incidentId?: string;
  attemptNo: number;
}

/** Parse the data envelope the server sends (all values are strings on FCM). */
export function parseAssignmentOfferData(data: unknown): AssignmentOfferPush | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.kind !== FIELD_OFFER_KIND) return null;
  const assignmentId = typeof d.assignmentId === 'string' ? d.assignmentId : '';
  if (!assignmentId) return null;
  const attempt = Number.parseInt(String(d.attemptNo ?? '1'), 10);
  return {
    assignmentId,
    incidentId: typeof d.incidentId === 'string' ? d.incidentId : undefined,
    attemptNo: Number.isFinite(attempt) && attempt > 0 ? attempt : 1,
  };
}

async function ensureAssignmentChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(FIELD_ASSIGNMENT_CHANNEL_ID, {
    name: 'Field assignments',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 400, 200, 400],
    // Lock screen shows only the generic title; details require unlock.
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    enableVibrate: true,
    bypassDnd: false,
  });
}

/** Register this device (FCM token) with the field backend. Safe to call repeatedly. */
export async function registerFieldDevice(biometricEnrolled: boolean): Promise<boolean> {
  try {
    await ensureAssignmentChannel();
    const permission = await Notifications.getPermissionsAsync();
    let granted = permission.status === 'granted';
    if (!granted) {
      granted = (await Notifications.requestPermissionsAsync()).status === 'granted';
    }

    let pushToken: string | undefined;
    if (granted) {
      try {
        // Raw FCM token (not an Expo token): SNS GCM endpoints require it.
        const device = await Notifications.getDevicePushTokenAsync();
        if (typeof device.data === 'string' && device.data.length >= 8) pushToken = device.data;
      } catch {
        // No google-services / Play services — register without push; WS still works.
      }
    }

    await registerResponderDevice({
      deviceId: await getFieldDeviceId(),
      platform: 'android',
      appBundleId: FIELD_ANDROID_BUNDLE_ID,
      appVersion: Constants.expoConfig?.version,
      osVersion: String(Platform.Version),
      pushChannel: pushToken ? 'fcm' : undefined,
      pushToken,
      biometricEnrolled,
      mdmManaged: false,
    });
    return Boolean(pushToken);
  } catch {
    return false;
  }
}

const receiptsSent = new Set<string>();

/** Report that this device received an assignment push. De-duplicated per assignment+attempt. */
export async function acknowledgeOfferReceipt(offer: AssignmentOfferPush): Promise<void> {
  const key = `${offer.assignmentId}#${offer.attemptNo}`;
  if (receiptsSent.has(key)) return;
  receiptsSent.add(key);
  try {
    await sendNotificationReceipt({
      assignmentId: offer.assignmentId,
      attemptNo: offer.attemptNo,
      deviceId: await getFieldDeviceId(),
      channel: 'fcm',
      clientReceivedAt: new Date().toISOString(),
    });
  } catch {
    receiptsSent.delete(key); // allow a retry on the next delivery/open
  }
}
