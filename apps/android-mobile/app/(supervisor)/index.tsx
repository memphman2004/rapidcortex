import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFieldPalette } from '@/components/field/field-theme';
import { CadSyncBadge, FieldButton, FieldSettingsCard, FieldSheet } from '@/components/field/FieldUi';
import {
  extractApiErrorMessage,
  isNetworkFailure,
  listOfferableIncidents,
  listResponderAssignments,
  listResponderUnits,
  offerAssignment,
  reassignAssignment,
  type ResponderAssignment,
  type ResponderIncidentSummary,
  type UnitAvailability,
} from '@/services/api/responder';
import {
  AVAILABILITY_LABEL,
  cadSyncRequiresAttention,
  describeAssignmentProgress,
  isActiveAssignment,
  matchIncidentCodeInput,
  newActionId,
  sortAssignmentsForDisplay,
  validateOfferInput,
} from '@/services/field/responder-logic';
import { deriveMobileIncidentCode } from '@/services/field/mobile-incident-code';
import { useAuth } from '@/hooks/useAuth';
import { useBootstrapStore } from '@/stores/bootstrap.store';

/**
 * SupervisorHomeScreen — unit board + agency assignments with reassignment.
 * Read-heavy; reassignment is online-only (never queued offline) because it
 * mutates two assignments atomically on the server.
 */
export default function SupervisorHomeScreen() {
  const p = useFieldPalette();
  const { signOut } = useAuth();
  const canManage = useBootstrapStore((s) =>
    Boolean(s.bootstrap?.permissionsGranted.includes('responder.assignments.manage')),
  );
  const [units, setUnits] = useState<UnitAvailability[]>([]);
  const [assignments, setAssignments] = useState<ResponderAssignment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [target, setTarget] = useState<ResponderAssignment | null>(null);
  const [reason, setReason] = useState('');
  const [busyUnit, setBusyUnit] = useState<string | null>(null);
  const [offerOpen, setOfferOpen] = useState(false);
  const [offerIncidentId, setOfferIncidentId] = useState('');
  const [offerCode, setOfferCode] = useState('');
  const [incidents, setIncidents] = useState<ResponderIncidentSummary[]>([]);
  const [incidentsLoading, setIncidentsLoading] = useState(false);
  const [incidentsError, setIncidentsError] = useState<string | null>(null);
  const [offerUnitId, setOfferUnitId] = useState('');
  const [offerNote, setOfferNote] = useState('');
  const [offerBusy, setOfferBusy] = useState(false);
  const [offerError, setOfferError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [u, a] = await Promise.all([listResponderUnits(), listResponderAssignments(false)]);
      setUnits(u);
      setAssignments(a.items);
      setError(null);
    } catch (err) {
      setError(
        isNetworkFailure(err)
          ? 'Offline — supervisor board needs a connection.'
          : (extractApiErrorMessage(err) ?? 'Unable to load supervisor data.'),
      );
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 20_000);
    return () => clearInterval(id);
  }, [load]);

  const active = useMemo(
    () => sortAssignmentsForDisplay(assignments).filter((a) => isActiveAssignment(a.confirmedState)),
    [assignments],
  );
  const attention = active.filter((a) => cadSyncRequiresAttention(a.cadSyncState));
  const availableUnits = units.filter((u) => u.availability === 'available');

  const sortedUnits = useMemo(
    () =>
      [...units].sort((a, b) => {
        const aFree = a.availability === 'available' ? 0 : 1;
        const bFree = b.availability === 'available' ? 0 : 1;
        return aFree - bFree || a.callSign.localeCompare(b.callSign);
      }),
    [units],
  );

  const loadIncidents = useCallback(async () => {
    setIncidentsLoading(true);
    setIncidentsError(null);
    try {
      setIncidents(await listOfferableIncidents());
    } catch (err) {
      setIncidentsError(
        isNetworkFailure(err)
          ? 'Offline — the incident list needs a connection.'
          : (extractApiErrorMessage(err) ?? 'Unable to load incidents.'),
      );
    } finally {
      setIncidentsLoading(false);
    }
  }, []);

  const codeMatch = useMemo(() => matchIncidentCodeInput(incidents, offerCode), [incidents, offerCode]);
  const selectedIncident = useMemo(
    () => incidents.find((i) => i.incidentId === offerIncidentId) ?? null,
    [incidents, offerIncidentId],
  );

  const onCodeChange = (text: string) => {
    setOfferCode(text);
    setOfferError(null);
    const m = matchIncidentCodeInput(incidents, text);
    if (m.kind === 'match') setOfferIncidentId(m.incidentId);
    else if (text.trim()) setOfferIncidentId('');
  };

  const pickIncident = (incident: ResponderIncidentSummary) => {
    setOfferIncidentId(incident.incidentId);
    setOfferCode(incident.mobileCode);
    setOfferError(null);
  };

  const submitOffer = async () => {
    const input = validateOfferInput({
      incidentId: offerIncidentId,
      unitId: offerUnitId,
      note: offerNote,
    });
    if (!input.ok) {
      setOfferError(input.message);
      return;
    }
    const unit = units.find((u) => u.unitId === input.unitId);
    setOfferBusy(true);
    setOfferError(null);
    try {
      const out = await offerAssignment(input.incidentId, {
        actionId: newActionId(),
        unitId: input.unitId,
        ...(unit?.callSign ? { callSign: unit.callSign } : {}),
        ...(input.note ? { dispatcherNote: input.note } : {}),
      });
      setOfferOpen(false);
      setOfferIncidentId('');
      setOfferCode('');
      setOfferUnitId('');
      setOfferNote('');
      Alert.alert(
        'Offer sent',
        out.httpStatus === 202 || out.cadSyncState === 'PENDING_CAD_CONFIRMATION'
          ? 'Sent to the unit. Waiting for CAD to confirm the assignment.'
          : 'The unit has been notified.',
      );
      await load();
    } catch (err) {
      setOfferError(
        isNetworkFailure(err)
          ? 'Offline — offers need a connection and are never queued.'
          : (extractApiErrorMessage(err) ?? 'The offer could not be sent.'),
      );
    } finally {
      setOfferBusy(false);
    }
  };

  const doReassign = async (unit: UnitAvailability) => {
    if (!target) return;
    setBusyUnit(unit.unitId);
    try {
      await reassignAssignment(target.assignmentId, {
        actionId: newActionId(),
        expectedVersion: target.version,
        replacementUnitId: unit.unitId,
        replacementCallSign: unit.callSign,
        reason: reason.trim(),
        clientTimestamp: new Date().toISOString(),
      });
      setTarget(null);
      setReason('');
      await load();
    } catch (err) {
      Alert.alert('Not reassigned', extractApiErrorMessage(err) ?? 'The reassignment failed.');
      await load();
    } finally {
      setBusyUnit(null);
    }
  };

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void load().finally(() => setRefreshing(false));
          }}
        />
      }
    >
      {error ? <Text style={[styles.meta, { color: p.warning }]}>{error}</Text> : null}

      <View style={styles.stats}>
        <Stat label="Active" value={active.length} color={p.accent} />
        <Stat label="Units free" value={availableUnits.length} color={p.available} />
        <Stat label="Needs attention" value={attention.length} color={attention.length ? p.critical : p.textSecondary} />
      </View>

      {canManage ? (
        <FieldButton
          title="OFFER ASSIGNMENT"
          onPress={() => {
            setOfferError(null);
            setOfferOpen(true);
            void loadIncidents();
          }}
        />
      ) : null}

      <Text style={[styles.section, { color: p.textSecondary }]}>ACTIVE ASSIGNMENTS</Text>
      {active.length === 0 ? (
        <Text style={[styles.meta, { color: p.textSecondary }]}>No active assignments.</Text>
      ) : (
        active.map((a) => {
          const progress = describeAssignmentProgress(a);
          return (
            <View key={a.assignmentId} style={[styles.card, { backgroundColor: p.surface, borderColor: p.border }]}>
              <Text style={[styles.state, { color: p.accent }]}>{progress.stateLabel}</Text>
              <Text style={[styles.title, { color: p.textPrimary }]}>
                {a.callSign ?? a.unitId} · {a.incidentType ?? 'Incident'}
              </Text>
              <Text style={[styles.code, { color: p.textSecondary }]}>{deriveMobileIncidentCode(a.incidentId)}</Text>
              {a.locationSummary ? (
                <Text style={[styles.meta, { color: p.textSecondary }]}>{a.locationSummary}</Text>
              ) : null}
              {progress.pendingLabel ? (
                <Text style={[styles.meta, { color: p.warning }]}>{progress.pendingLabel}</Text>
              ) : null}
              <CadSyncBadge state={a.cadSyncState} />
              {canManage ? (
                <FieldButton title="REASSIGN" tone="secondary" onPress={() => setTarget(a)} />
              ) : null}
            </View>
          );
        })
      )}

      <Text style={[styles.section, { color: p.textSecondary }]}>UNITS</Text>
      {units.map((u) => (
        <View key={u.unitId} style={[styles.card, { backgroundColor: p.surface, borderColor: p.border }]}>
          <Text style={[styles.title, { color: p.textPrimary }]}>{u.callSign}</Text>
          <Text
            style={[
              styles.meta,
              { color: u.availability === 'available' ? p.available : p.textSecondary },
            ]}
          >
            {AVAILABILITY_LABEL[u.availability]} · {u.activeAssignmentCount} active
          </Text>
          <CadSyncBadge state={u.cadSyncState} />
        </View>
      ))}

      <FieldSettingsCard />

      <View style={{ marginTop: 16 }}>
        <FieldButton title="SIGN OUT" tone="secondary" onPress={() => void signOut()} />
      </View>

      <FieldSheet visible={offerOpen} title="Offer assignment" onClose={() => setOfferOpen(false)}>
        <View style={{ gap: 10 }}>
          <Text style={[styles.section, { color: p.textSecondary }]}>INCIDENT</Text>
          <TextInput
            value={offerCode}
            onChangeText={onCodeChange}
            placeholder="Mobile code (MI-XXX-XXX)"
            placeholderTextColor={p.textSecondary}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={16}
            accessibilityLabel="Mobile incident code"
            style={[styles.input, { color: p.textPrimary, borderColor: p.border, backgroundColor: p.surfaceAlt }]}
          />
          {codeMatch.kind === 'none' ? (
            <Text style={[styles.meta, { color: p.warning }]}>
              {incidentsLoading ? 'Loading incidents…' : `No active incident with code ${codeMatch.code}.`}
            </Text>
          ) : null}
          {codeMatch.kind === 'ambiguous' ? (
            <Text style={[styles.meta, { color: p.warning }]}>
              {codeMatch.code} matches more than one incident. Pick it from the list.
            </Text>
          ) : null}
          {codeMatch.kind === 'incomplete' ? (
            <Text style={[styles.meta, { color: p.textSecondary }]}>
              Codes look like MI-7K3-Q9X. Or pick an incident below.
            </Text>
          ) : null}
          {incidentsError ? (
            <Text style={[styles.meta, { color: p.critical }]}>{incidentsError}</Text>
          ) : null}
          {incidentsLoading && incidents.length === 0 ? (
            <Text style={[styles.meta, { color: p.textSecondary }]}>Loading incidents…</Text>
          ) : null}
          {!incidentsLoading && !incidentsError && incidents.length === 0 ? (
            <Text style={[styles.meta, { color: p.textSecondary }]}>No active incidents.</Text>
          ) : null}
          {incidents.map((i) => {
            const selected = i.incidentId === offerIncidentId;
            return (
              <Pressable
                key={i.incidentId}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => pickIncident(i)}
                style={[
                  styles.pick,
                  {
                    backgroundColor: selected ? p.surfaceAlt : p.surface,
                    borderColor: selected ? p.accent : p.border,
                  },
                ]}
              >
                <Text style={[styles.pickCode, { color: p.accent }]}>
                  {i.mobileCode}
                  {i.incidentNumber ? `  ·  CAD ${i.incidentNumber}` : ''}
                </Text>
                <Text style={[styles.title, { color: p.textPrimary }]}>
                  {i.priority} · {i.incidentType}
                </Text>
                {i.addressLine ? (
                  <Text style={[styles.meta, { color: p.textSecondary }]}>{i.addressLine}</Text>
                ) : null}
                <Text style={[styles.meta, { color: i.assignedUnitCount === 0 ? p.warning : p.textSecondary }]}>
                  {i.assignedUnitCount === 0
                    ? 'No unit assigned'
                    : `${i.assignedUnitCount} unit${i.assignedUnitCount === 1 ? '' : 's'} assigned`}
                </Text>
              </Pressable>
            );
          })}
          <Text style={[styles.section, { color: p.textSecondary }]}>UNIT</Text>
          {sortedUnits.length === 0 ? (
            <Text style={[styles.meta, { color: p.textSecondary }]}>No units loaded. Pull to refresh.</Text>
          ) : (
            sortedUnits.map((u) => (
              <FieldButton
                key={u.unitId}
                title={`${u.callSign} · ${AVAILABILITY_LABEL[u.availability]}`}
                tone={offerUnitId === u.unitId ? 'primary' : 'secondary'}
                onPress={() => setOfferUnitId(u.unitId)}
              />
            ))
          )}
          <TextInput
            value={offerNote}
            onChangeText={setOfferNote}
            placeholder="Note for the responder (optional)"
            placeholderTextColor={p.textSecondary}
            maxLength={2000}
            multiline
            style={[styles.input, { color: p.textPrimary, borderColor: p.border, backgroundColor: p.surfaceAlt }]}
          />
          {offerError ? <Text style={[styles.meta, { color: p.critical }]}>{offerError}</Text> : null}
          {selectedIncident ? (
            <Text style={[styles.meta, { color: p.textPrimary }]}>
              Offering to {selectedIncident.mobileCode} · {selectedIncident.incidentType}
              {selectedIncident.addressLine ? ` · ${selectedIncident.addressLine}` : ''}
            </Text>
          ) : null}
          {selectedIncident ? (
            <Text style={[styles.meta, { color: p.textPrimary }]}>
              Offering to {selectedIncident.mobileCode} · {selectedIncident.incidentType}
              {selectedIncident.addressLine ? ` · ${selectedIncident.addressLine}` : ''}
            </Text>
          ) : null}
          <FieldButton
            title="SEND OFFER"
            loading={offerBusy}
            disabled={offerIncidentId.trim().length === 0 || offerUnitId.length === 0}
            onPress={() => void submitOffer()}
          />
        </View>
      </FieldSheet>

      <FieldSheet visible={target !== null} title="Reassign to available unit" onClose={() => setTarget(null)}>
        <View style={{ gap: 10 }}>
          <TextInput
            value={reason}
            onChangeText={setReason}
            placeholder="Reason (required)"
            placeholderTextColor={p.textSecondary}
            maxLength={500}
            style={[styles.input, { color: p.textPrimary, borderColor: p.border, backgroundColor: p.surfaceAlt }]}
          />
          {availableUnits.filter((u) => u.unitId !== target?.unitId).length === 0 ? (
            <Text style={[styles.meta, { color: p.textSecondary }]}>No other units are available.</Text>
          ) : (
            availableUnits
              .filter((u) => u.unitId !== target?.unitId)
              .map((u) => (
                <FieldButton
                  key={u.unitId}
                  title={u.callSign}
                  disabled={reason.trim().length === 0 || busyUnit !== null}
                  loading={busyUnit === u.unitId}
                  onPress={() => void doReassign(u)}
                />
              ))
          )}
        </View>
      </FieldSheet>
    </ScrollView>
  );
}

function Stat({ label, value, color }: { label: string; value: number; color: string }) {
  const p = useFieldPalette();
  return (
    <View style={[styles.stat, { backgroundColor: p.surface, borderColor: p.border }]}>
      <Text style={[styles.statValue, { color }]}>{value}</Text>
      <Text style={[styles.meta, { color: p.textSecondary }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12 },
  stats: { flexDirection: 'row', gap: 10 },
  stat: { flex: 1, borderWidth: 1, borderRadius: 16, padding: 14, alignItems: 'center' },
  statValue: { fontSize: 28, fontWeight: '800' },
  section: { fontSize: 12, fontWeight: '800', letterSpacing: 1, marginTop: 8 },
  card: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 6 },
  state: { fontSize: 12, fontWeight: '800', letterSpacing: 1 },
  title: { fontSize: 18, fontWeight: '800' },
  meta: { fontSize: 14 },
  input: { borderWidth: 1, borderRadius: 12, padding: 14, fontSize: 16, minHeight: 56 },
  code: { fontSize: 13, fontWeight: '700', letterSpacing: 1 },
  pick: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 4, minHeight: 56 },
  pickCode: { fontSize: 13, fontWeight: '800', letterSpacing: 1 },
});
