/**
 * Android-bound outbox + device identity.
 *
 * `expo-secure-store` on Android encrypts every value with an AES-GCM key held in
 * the Android Keystore, so queued actions are encrypted at rest and wiped on sign-out.
 */
import * as SecureStore from 'expo-secure-store';
import { newActionId } from './responder-logic';
import { createOutbox, type OutboxStorage } from './outbox-core';

const DEVICE_ID_KEY = 'rc_field_device_id';

const secureStorage: OutboxStorage = {
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value),
  deleteItem: (key) => SecureStore.deleteItemAsync(key),
};

export const fieldOutbox = createOutbox(secureStorage);

let cachedDeviceId: string | null = null;

/** Stable per-install device id (Keystore-backed). Revoked server-side via DEVICE_REVOKED. */
export async function getFieldDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  try {
    const existing = await SecureStore.getItemAsync(DEVICE_ID_KEY);
    if (existing) {
      cachedDeviceId = existing;
      return existing;
    }
  } catch {
    // fall through and mint a new id
  }
  const created = `and-${newActionId()}`;
  cachedDeviceId = created;
  try {
    await SecureStore.setItemAsync(DEVICE_ID_KEY, created);
  } catch {
    // non-fatal; id lives for this process
  }
  return created;
}

/** Wipe queued actions on sign-out / revocation. Device id is kept (server already knows it). */
export async function wipeFieldOutbox(): Promise<void> {
  try {
    await fieldOutbox.clear();
  } catch {
    // best effort
  }
}
