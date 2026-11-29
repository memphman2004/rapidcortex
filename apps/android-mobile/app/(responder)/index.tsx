import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFieldPalette } from '@/components/field/field-theme';
import { AssignmentCard, UnitAvailabilityCard } from '@/components/field/ResponderParts';
import { FieldButton, FieldSettingsCard } from '@/components/field/FieldUi';
import { isActiveAssignment, sortAssignmentsForDisplay } from '@/services/field/responder-logic';
import { useAuth } from '@/hooks/useAuth';
import { useBootstrapStore } from '@/stores/bootstrap.store';

/** ResponderHomeScreen — my unit, my assignments. No caller data on this list. */
export default function ResponderHomeScreen() {
  const p = useFieldPalette();
  const router = useRouter();
  const { signOut } = useAuth();
  const bootstrap = useBootstrapStore((s) => s.bootstrap);
  const load = useBootstrapStore((s) => s.load);
  const [refreshing, setRefreshing] = useState(false);

  const { active, recent } = useMemo(() => {
    const sorted = sortAssignmentsForDisplay(bootstrap?.activeAssignments ?? []);
    return {
      active: sorted.filter((a) => isActiveAssignment(a.confirmedState)),
      recent: sorted.filter((a) => !isActiveAssignment(a.confirmedState)).slice(0, 5),
    };
  }, [bootstrap?.activeAssignments]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const open = (assignmentId: string) => router.push(`/(responder)/assignment/${assignmentId}` as never);

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} />}
    >
      <UnitAvailabilityCard unit={bootstrap?.unitAvailability ?? null} />

      <Text style={[styles.section, { color: p.textSecondary }]}>ACTIVE ASSIGNMENTS</Text>
      {active.length === 0 ? (
        <View style={[styles.empty, { borderColor: p.border }]}>
          <Text style={[styles.emptyText, { color: p.textSecondary }]}>
            No active assignments. You will be notified when dispatch assigns you.
          </Text>
        </View>
      ) : (
        active.map((a) => <AssignmentCard key={a.assignmentId} assignment={a} onPress={() => open(a.assignmentId)} />)
      )}

      {recent.length > 0 ? (
        <>
          <Text style={[styles.section, { color: p.textSecondary }]}>RECENT</Text>
          {recent.map((a) => (
            <AssignmentCard key={a.assignmentId} assignment={a} onPress={() => open(a.assignmentId)} />
          ))}
        </>
      ) : null}

      <FieldSettingsCard />

      <View style={{ marginTop: 16 }}>
        <FieldButton title="SIGN OUT" tone="secondary" onPress={() => void signOut()} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12 },
  section: { fontSize: 12, fontWeight: '800', letterSpacing: 1, marginTop: 8 },
  empty: { borderWidth: 1, borderStyle: 'dashed', borderRadius: 16, padding: 20 },
  emptyText: { fontSize: 15, textAlign: 'center' },
});
