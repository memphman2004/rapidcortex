import { Redirect } from 'expo-router';
import { type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/hooks/useAuth';
import { useFieldSession } from '@/hooks/useFieldSession';
import { hrefForMode } from '@/services/field/responder-logic';
import type { FieldOperationalMode } from '@/services/api/responder';
import { useBootstrapStore } from '@/stores/bootstrap.store';
import { loginHrefForProduct } from '@/utils/auth-routes';
import { AuthorityModeChip, FieldButton, ModeSwitcher, SyncConnectivityBanner } from './FieldUi';
import { FieldLockGate } from './FieldLockGate';
import { useFieldPalette } from './field-theme';

/**
 * Shared chrome for the Responder and Supervisor groups. Authorization comes from
 * the server (`GET /api/field/bootstrap` → `authorizedModes`), never from the
 * client's own role guess; the UI simply has no entry point for modes that were
 * not granted.
 */
export function FieldShell({
  requiredMode,
  title,
  children,
}: {
  requiredMode: Extract<FieldOperationalMode, 'responder' | 'supervisor'>;
  title: string;
  children: ReactNode;
}) {
  const p = useFieldPalette();
  const { isAuthenticated, signOut } = useAuth();
  useFieldSession();
  const bootstrap = useBootstrapStore((s) => s.bootstrap);
  const isLoading = useBootstrapStore((s) => s.isLoading);
  const error = useBootstrapStore((s) => s.error);
  const load = useBootstrapStore((s) => s.load);

  if (!isAuthenticated) {
    return <Redirect href={loginHrefForProduct('responder') as never} />;
  }

  if (!bootstrap) {
    return (
      <SafeAreaView style={[styles.center, { backgroundColor: p.background }]}>
        {isLoading || !error ? (
          <ActivityIndicator size="large" color={p.accent} />
        ) : (
          <View style={styles.pad}>
            <Text style={[styles.heading, { color: p.textPrimary }]}>Unable to load field data</Text>
            <Text style={[styles.body, { color: p.textSecondary }]}>{error}</Text>
            <FieldButton title="TRY AGAIN" onPress={() => void load()} />
            <FieldButton title="SIGN OUT" tone="secondary" onPress={() => void signOut()} />
          </View>
        )}
      </SafeAreaView>
    );
  }

  if (!bootstrap.authorizedModes.includes(requiredMode)) {
    const fallback = bootstrap.authorizedModes.find(
      (m) => m === 'responder' || m === 'supervisor',
    );
    if (fallback) return <Redirect href={hrefForMode(fallback) as never} />;
    return (
      <SafeAreaView style={[styles.center, { backgroundColor: p.background }]}>
        <View style={styles.pad}>
          <Text style={[styles.heading, { color: p.textPrimary }]}>No field access</Text>
          <Text style={[styles.body, { color: p.textSecondary }]}>
            Your account is not authorized for responder or supervisor tools. Contact your agency
            administrator.
          </Text>
          <FieldButton title="SIGN OUT" onPress={() => void signOut()} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <FieldLockGate>
      <SafeAreaView edges={['top']} style={[styles.fill, { backgroundColor: p.background }]}>
        <View style={styles.header}>
          <Text style={[styles.title, { color: p.textPrimary }]}>{title}</Text>
          <AuthorityModeChip mode={bootstrap.agencyAuthorityMode} />
        </View>
        <ModeSwitcher />
        <SyncConnectivityBanner />
        <View style={styles.fill}>{children}</View>
      </SafeAreaView>
    </FieldLockGate>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pad: { padding: 24, gap: 14, alignSelf: 'stretch' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  title: { fontSize: 24, fontWeight: '800' },
  heading: { fontSize: 22, fontWeight: '800' },
  body: { fontSize: 15 },
});
