import { useRouter } from 'expo-router';
import { type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { selectActiveMode, useBootstrapStore } from '@/stores/bootstrap.store';
import { useAuthStore } from '@/stores/auth.store';
import { useFieldPreferencesStore } from '@/stores/field-preferences.store';
import {
  APPEARANCE_OPTIONS,
  cadSyncRequiresAttention,
  CAD_MODE_LABEL,
  hrefForMode,
  MODE_LABEL,
} from '@/services/field/responder-logic';
import type { CadAuthorityMode, CadSyncState, FieldOperationalMode } from '@/services/api/responder';
import { cadSyncBadge } from '@/services/field/responder-logic';
import { FIELD_TOUCH_HEIGHT, useFieldPalette } from './field-theme';

/** Primary action button — always >= 56dp tall. */
export function FieldButton({
  title,
  onPress,
  tone = 'primary',
  disabled,
  loading,
  testID,
}: {
  title: string;
  onPress: () => void;
  tone?: 'primary' | 'secondary' | 'danger' | 'success' | 'warning';
  disabled?: boolean;
  loading?: boolean;
  testID?: string;
}) {
  const p = useFieldPalette();
  const bg =
    tone === 'danger'
      ? p.critical
      : tone === 'success'
        ? p.available
        : tone === 'warning'
          ? p.onScene
          : tone === 'secondary'
            ? p.surfaceAlt
            : p.accent;
  const fg = tone === 'secondary' ? p.textPrimary : p.onAccent;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: Boolean(disabled || loading) }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: bg,
          borderColor: tone === 'secondary' ? p.border : bg,
          opacity: disabled ? 0.45 : pressed ? 0.85 : 1,
        },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <Text style={[styles.buttonText, { color: fg }]}>{title}</Text>
      )}
    </Pressable>
  );
}

/** CAD authority mode chip (always visible so responders know who is authoritative). */
export function AuthorityModeChip({ mode }: { mode: CadAuthorityMode }) {
  const p = useFieldPalette();
  const color = mode === 'CAD_AUTHORITATIVE' ? p.accent : mode === 'CAD_READ_ONLY' ? p.warning : p.available;
  return (
    <View style={[styles.chip, { borderColor: color }]}>
      <Text style={[styles.chipText, { color }]}>{CAD_MODE_LABEL[mode]}</Text>
    </View>
  );
}

/** Per-record CAD sync badge. Renders nothing for NOT_APPLICABLE. */
export function CadSyncBadge({ state }: { state: CadSyncState }) {
  const p = useFieldPalette();
  const label = cadSyncBadge(state);
  if (!label) return null;
  const color = cadSyncRequiresAttention(state)
    ? p.critical
    : state === 'CAD_CONFIRMED'
      ? p.available
      : p.warning;
  return (
    <View style={[styles.chip, { borderColor: color, backgroundColor: `${color}22` }]}>
      <Text style={[styles.chipText, { color }]}>{label}</Text>
    </View>
  );
}

/** Offline / queued / sync notice banner. Queued actions are never shown as sent. */
export function SyncConnectivityBanner() {
  const p = useFieldPalette();
  const isOffline = useBootstrapStore((s) => s.isOffline);
  const queuedCount = useBootstrapStore((s) => s.queuedCount);
  const isSyncing = useBootstrapStore((s) => s.isSyncing);
  const syncNotice = useBootstrapStore((s) => s.syncNotice);
  const flush = useBootstrapStore((s) => s.flushOutbox);
  const clearSyncNotice = useBootstrapStore((s) => s.clearSyncNotice);

  if (!isOffline && queuedCount === 0 && !syncNotice && !isSyncing) return null;

  const lines: string[] = [];
  if (isOffline) lines.push('OFFLINE — showing last known data.');
  if (queuedCount > 0) {
    lines.push(`${queuedCount} action(s) queued on this device — NOT yet sent to dispatch.`);
  }
  if (isSyncing) lines.push('Syncing…');

  return (
    <View
      accessibilityRole="alert"
      style={[styles.banner, { backgroundColor: p.warning + '33', borderColor: p.warning }]}
    >
      {lines.map((l) => (
        <Text key={l} style={[styles.bannerText, { color: p.textPrimary }]}>
          {l}
        </Text>
      ))}
      {syncNotice ? (
        <Pressable onPress={clearSyncNotice} accessibilityRole="button" hitSlop={8}>
          <Text style={[styles.bannerText, { color: p.textPrimary }]}>{syncNotice}  (tap to dismiss)</Text>
        </Pressable>
      ) : null}
      {queuedCount > 0 && !isSyncing ? (
        <Pressable
          onPress={() => void flush()}
          accessibilityRole="button"
          style={styles.bannerRetry}
          hitSlop={8}
        >
          <Text style={[styles.bannerText, { color: p.accent, fontWeight: '800' }]}>RETRY SYNC</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * Mode switcher — shown only when the server authorized more than one mode.
 * Product-path gated modes (command / installer) set the matching product first.
 */
export function ModeSwitcher() {
  const p = useFieldPalette();
  const router = useRouter();
  const active = useBootstrapStore(selectActiveMode);
  const modes = useBootstrapStore((s) => s.bootstrap?.authorizedModes ?? []);
  const selectMode = useBootstrapStore((s) => s.selectMode);
  const setProductPath = useAuthStore((s) => s.setProductPath);

  if (modes.length < 2) return null;

  const go = async (mode: FieldOperationalMode) => {
    selectMode(mode);
    if (mode === 'command') await setProductPath('command');
    else if (mode === 'installer') await setProductPath('venue');
    else await setProductPath('responder');
    router.replace(hrefForMode(mode) as never);
  };

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.modeRow}
      accessibilityRole="tablist"
    >
      {modes.map((mode) => {
        const isActive = mode === active;
        return (
          <Pressable
            key={mode}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive }}
            onPress={() => void go(mode)}
            style={[
              styles.modeChip,
              {
                backgroundColor: isActive ? p.accent : p.surfaceAlt,
                borderColor: isActive ? p.accent : p.border,
              },
            ]}
          >
            <Text style={{ color: isActive ? p.onAccent : p.textPrimary, fontWeight: '700' }}>
              {MODE_LABEL[mode]}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** Appearance (System / Light / Dark) + lock-now. Shown on the responder and supervisor home screens. */
export function FieldSettingsCard() {
  const p = useFieldPalette();
  const appearance = useFieldPreferencesStore((s) => s.appearance);
  const setAppearance = useFieldPreferencesStore((s) => s.setAppearance);
  const requestLockNow = useFieldPreferencesStore((s) => s.requestLockNow);
  return (
    <View style={[styles.settings, { backgroundColor: p.surface, borderColor: p.border }]}>
      <Text style={[styles.settingsLabel, { color: p.textSecondary }]}>APPEARANCE</Text>
      <View style={styles.segmentRow} accessibilityRole="radiogroup">
        {APPEARANCE_OPTIONS.map((opt) => {
          const selected = appearance === opt.value;
          return (
            <Pressable
              key={opt.value}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              onPress={() => void setAppearance(opt.value)}
              style={[
                styles.segment,
                {
                  backgroundColor: selected ? p.accent : p.surfaceAlt,
                  borderColor: selected ? p.accent : p.border,
                },
              ]}
            >
              <Text style={{ color: selected ? p.onAccent : p.textPrimary, fontWeight: '700' }}>
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <FieldButton title="LOCK FIELD SESSION NOW" tone="secondary" onPress={requestLockNow} />
    </View>
  );
}

/** Bottom sheet built on the field palette (supports light + dark). */
export function FieldSheet({
  visible,
  title,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const p = useFieldPalette();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <SafeAreaView
          edges={['bottom']}
          style={[styles.sheet, { backgroundColor: p.surface, borderColor: p.border }]}
        >
          <Text style={[styles.sheetTitle, { color: p.textPrimary }]}>{title}</Text>
          <ScrollView keyboardShouldPersistTaps="handled">{children}</ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: FIELD_TOUCH_HEIGHT,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  buttonText: { fontSize: 17, fontWeight: '800', letterSpacing: 0.5 },
  chip: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  chipText: { fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
  banner: { borderWidth: 1, borderRadius: 12, padding: 12, marginHorizontal: 16, marginTop: 8, gap: 4 },
  bannerText: { fontSize: 13, fontWeight: '600' },
  bannerRetry: { minHeight: 44, justifyContent: 'center' },
  modeRow: { paddingHorizontal: 16, paddingVertical: 8, gap: 8 },
  modeChip: {
    minHeight: 44,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settings: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 12 },
  settingsLabel: { fontSize: 12, fontWeight: '800', letterSpacing: 1 },
  segmentRow: { flexDirection: 'row', gap: 8 },
  segment: {
    flex: 1,
    minHeight: FIELD_TOUCH_HEIGHT,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    padding: 20,
    maxHeight: '85%',
  },
  sheetTitle: { fontSize: 20, fontWeight: '800', marginBottom: 12 },
});
