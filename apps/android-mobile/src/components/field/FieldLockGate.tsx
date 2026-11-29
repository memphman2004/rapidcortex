import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { authenticate } from '@/services/biometric';
import { shouldLockForInactivity } from '@/services/field/responder-logic';
import { useAuthStore } from '@/stores/auth.store';
import { useBootstrapStore } from '@/stores/bootstrap.store';
import { useFieldPreferencesStore } from '@/stores/field-preferences.store';
import { FieldButton } from './FieldUi';
import { useFieldPalette } from './field-theme';

const CHECK_MS = 10_000;
const DEFAULT_LOCK_SEC = 900;

/**
 * Locks the field UI after the agency's `inactivityLockSec` of no touches, or after
 * the app was backgrounded for that long. Unlock uses biometric / device credential.
 * Content is not rendered while locked (nothing readable in the app switcher either
 * once locked).
 */
export function FieldLockGate({ children }: { children: ReactNode }) {
  const p = useFieldPalette();
  const lockSec = useBootstrapStore((s) => s.bootstrap?.inactivityLockSec ?? DEFAULT_LOCK_SEC);
  const signOut = useAuthStore((s) => s.signOut);
  const [locked, setLocked] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [failed, setFailed] = useState(false);
  const lastActiveAt = useRef(Date.now());
  const backgroundedAt = useRef<number | null>(null);

  const touch = useCallback(() => {
    lastActiveAt.current = Date.now();
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background' || next === 'inactive') {
        backgroundedAt.current ??= Date.now();
        return;
      }
      const left = backgroundedAt.current;
      backgroundedAt.current = null;
      if (
        left !== null &&
        shouldLockForInactivity({ lastActiveAtMs: left, nowMs: Date.now(), inactivitySec: lockSec })
      ) {
        setLocked(true);
      } else {
        touch();
      }
    });
    const timer = setInterval(() => {
      if (
        shouldLockForInactivity({
          lastActiveAtMs: lastActiveAt.current,
          nowMs: Date.now(),
          inactivitySec: lockSec,
        })
      ) {
        setLocked(true);
      }
    }, CHECK_MS);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [lockSec, touch]);

  const lockNonce = useFieldPreferencesStore((s) => s.lockNonce);
  const seenNonce = useRef(lockNonce);
  useEffect(() => {
    if (lockNonce !== seenNonce.current) {
      seenNonce.current = lockNonce;
      setLocked(true);
    }
  }, [lockNonce]);

  const unlock = useCallback(async () => {
    if (unlocking) return;
    setUnlocking(true);
    setFailed(false);
    try {
      const ok = await authenticate('Unlock NexCort iQ Field');
      if (ok) {
        touch();
        setLocked(false);
      } else {
        setFailed(true);
      }
    } catch {
      setFailed(true);
    } finally {
      setUnlocking(false);
    }
  }, [touch, unlocking]);

  useEffect(() => {
    if (locked) void unlock();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locked]);

  if (locked) {
    return (
      <SafeAreaView style={[styles.lock, { backgroundColor: p.background }]}>
        <View style={styles.lockBody}>
          <Text style={[styles.title, { color: p.textPrimary }]}>Session locked</Text>
          <Text style={[styles.sub, { color: p.textSecondary }]}>
            Locked after inactivity. Authenticate to continue.
          </Text>
          {failed ? (
            <Text style={[styles.sub, { color: p.critical }]}>Authentication failed. Try again.</Text>
          ) : null}
          <FieldButton title="UNLOCK" onPress={() => void unlock()} loading={unlocking} />
          <FieldButton title="SIGN OUT" tone="secondary" onPress={() => void signOut()} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <View style={styles.fill} onTouchStart={touch}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  lock: { flex: 1 },
  lockBody: { flex: 1, justifyContent: 'center', padding: 24, gap: 16 },
  title: { fontSize: 28, fontWeight: '800' },
  sub: { fontSize: 15 },
});
