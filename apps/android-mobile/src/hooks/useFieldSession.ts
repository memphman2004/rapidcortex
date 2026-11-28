import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import {
  acknowledgeOfferReceipt,
  parseAssignmentOfferData,
  registerFieldDevice,
} from '@/services/field/push-registration';
import { useAuthStore } from '@/stores/auth.store';
import { useBootstrapStore } from '@/stores/bootstrap.store';

const POLL_MS = 20_000;
const SYNC_RETRY_MS = 15_000;

/**
 * Keeps the field session fresh while a responder/supervisor surface is mounted:
 * bootstrap load + poll, outbox retry, FCM device registration, and the
 * `deviceReceivedAt` receipt when an assignment push arrives or is opened.
 */
export function useFieldSession(): void {
  const router = useRouter();
  const load = useBootstrapStore((s) => s.load);
  const refresh = useBootstrapStore((s) => s.refreshAssignmentsFromBootstrap);
  const flush = useBootstrapStore((s) => s.flushOutbox);
  const isAuthed = useAuthStore((s) => Boolean(s.session?.accessToken.jwtToken));
  const biometricEnabled = useAuthStore((s) => s.biometricEnabled);
  const registered = useRef(false);

  useEffect(() => {
    if (!isAuthed) return;
    void load();

    const poll = setInterval(() => {
      if (AppState.currentState === 'active') void refresh();
    }, POLL_MS);
    const retry = setInterval(() => {
      if (AppState.currentState === 'active' && useBootstrapStore.getState().queuedCount > 0) {
        void flush();
      }
    }, SYNC_RETRY_MS);
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        void refresh();
        if (useBootstrapStore.getState().queuedCount > 0) void flush();
      }
    });

    return () => {
      clearInterval(poll);
      clearInterval(retry);
      appState.remove();
    };
  }, [isAuthed, load, refresh, flush]);

  useEffect(() => {
    if (!isAuthed || registered.current) return;
    registered.current = true;
    void registerFieldDevice(biometricEnabled);
  }, [isAuthed, biometricEnabled]);

  useEffect(() => {
    if (!isAuthed) return;
    const received = Notifications.addNotificationReceivedListener((n) => {
      const offer = parseAssignmentOfferData(n.request.content.data);
      if (!offer) return;
      void acknowledgeOfferReceipt(offer);
      void refresh();
    });
    const opened = Notifications.addNotificationResponseReceivedListener((r) => {
      const offer = parseAssignmentOfferData(r.notification.request.content.data);
      if (!offer) return;
      void acknowledgeOfferReceipt(offer);
      void refresh();
      router.push(`/(responder)/assignment/${offer.assignmentId}` as never);
    });
    return () => {
      received.remove();
      opened.remove();
    };
  }, [isAuthed, refresh, router]);
}
