import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFieldPalette } from '@/components/field/field-theme';
import { CadSyncBadge, FieldButton } from '@/components/field/FieldUi';
import {
  PreArrivalCard,
  reportActionResult,
  StatusBottomDock,
} from '@/components/field/ResponderParts';
import {
  fetchResponderIncident,
  fetchResponderTranscript,
  isNetworkFailure,
  listResponderMessages,
  type ResponderAssignment,
  type ResponderIncidentDetail,
  type ResponderMessage,
  type ResponderTranscriptTurn,
} from '@/services/api/responder';
import { describeAssignmentProgress } from '@/services/field/responder-logic';
import { useBootstrapStore } from '@/stores/bootstrap.store';
import { deriveMobileIncidentCode } from '@/services/field/mobile-incident-code';

/** AssignmentDetailScreen — server-minimized incident projection + status dock. */
export default function AssignmentDetailScreen() {
  const p = useFieldPalette();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const assignmentId = String(id ?? '');
  const live = useBootstrapStore((s) =>
    s.bootstrap?.activeAssignments.find((a) => a.assignmentId === assignmentId),
  );
  const permissions = useBootstrapStore((s) => s.bootstrap?.permissionsGranted ?? []);
  const sendMessage = useBootstrapStore((s) => s.sendMessage);

  const [detail, setDetail] = useState<ResponderIncidentDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ResponderMessage[]>([]);
  const [transcript, setTranscript] = useState<ResponderTranscriptTurn[] | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  const assignment: ResponderAssignment | undefined = useMemo(
    () => live ?? detail?.assignments.find((a) => a.assignmentId === assignmentId),
    [live, detail, assignmentId],
  );

  const canMessage = permissions.includes('responder.messages.send');
  const canTranscript = permissions.includes('responder.transcripts.view');

  const loadDetail = useCallback(async () => {
    if (!assignment?.incidentId) return;
    try {
      const d = await fetchResponderIncident(assignment.incidentId);
      setDetail(d);
      setDetailError(null);
      setMessages(await listResponderMessages(assignment.incidentId).catch(() => []));
    } catch (err) {
      setDetailError(
        isNetworkFailure(err)
          ? 'Offline — showing the assignment summary only.'
          : 'Incident details are not available for your access level.',
      );
    }
  }, [assignment?.incidentId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  if (!assignment) {
    return (
      <View style={styles.pad}>
        <Text style={[styles.heading, { color: p.textPrimary }]}>Assignment not found</Text>
        <FieldButton title="BACK" tone="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  const incident = detail?.incident;
  const progress = describeAssignmentProgress(assignment);
  const lat = incident?.location.latitude;
  const lng = incident?.location.longitude;

  const onSend = async () => {
    setSending(true);
    const res = await sendMessage(assignment.incidentId, draft);
    setSending(false);
    if (res.status === 'confirmed') {
      setDraft('');
      void loadDetail();
    } else if (res.status === 'queued') {
      setDraft('');
    }
    reportActionResult(res);
  };

  return (
    <View style={styles.fill}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.state, { color: p.accent }]}>{progress.stateLabel}</Text>
        {progress.pendingLabel ? (
          <Text style={[styles.meta, { color: p.warning }]}>{progress.pendingLabel}</Text>
        ) : null}
        <CadSyncBadge state={assignment.cadSyncState} />

        <Text style={[styles.heading, { color: p.textPrimary }]}>
          {incident?.incidentType ?? assignment.incidentType ?? 'Incident'}
        </Text>
        <Text style={[styles.meta, { color: p.textSecondary }]}>
          {incident?.mobileCode ?? deriveMobileIncidentCode(assignment.incidentId)}
          {(incident?.incidentNumber ?? assignment.incidentNumber)
            ? `  ·  CAD ${incident?.incidentNumber ?? assignment.incidentNumber}`
            : ''}
          {(incident?.priority ?? assignment.priority) ? `  ·  Priority ${incident?.priority ?? assignment.priority}` : ''}
        </Text>

        {detailError ? <Text style={[styles.meta, { color: p.warning }]}>{detailError}</Text> : null}

        <View style={[styles.panel, { backgroundColor: p.surface, borderColor: p.border }]}>
          <Text style={[styles.label, { color: p.textSecondary }]}>LOCATION</Text>
          <Text style={[styles.value, { color: p.textPrimary }]}>
            {incident?.location.addressLine ?? assignment.locationSummary ?? 'Location withheld'}
          </Text>
          {[incident?.location.crossStreets, incident?.location.building, incident?.location.floor]
            .filter(Boolean)
            .map((line) => (
              <Text key={line} style={[styles.meta, { color: p.textSecondary }]}>
                {line}
              </Text>
            ))}
          {lat !== undefined && lng !== undefined ? (
            <FieldButton
              title="NAVIGATE"
              tone="secondary"
              onPress={() => void Linking.openURL(`geo:${lat},${lng}?q=${lat},${lng}`)}
            />
          ) : null}
        </View>

        {incident?.safetyAlerts.length ? (
          <View style={[styles.panel, { backgroundColor: p.surface, borderColor: p.critical }]}>
            <Text style={[styles.label, { color: p.critical }]}>SAFETY ALERTS</Text>
            {incident.safetyAlerts.map((a) => (
              <Text key={a} style={[styles.value, { color: p.textPrimary }]}>
                • {a}
              </Text>
            ))}
          </View>
        ) : null}

        {assignment.dispatcherNote ? (
          <View style={[styles.panel, { backgroundColor: p.surface, borderColor: p.border }]}>
            <Text style={[styles.label, { color: p.textSecondary }]}>DISPATCH NOTE</Text>
            <Text style={[styles.value, { color: p.textPrimary }]}>{assignment.dispatcherNote}</Text>
          </View>
        ) : null}

        {incident?.dispatcherNotes.map((n) => (
          <View key={n.noteId} style={[styles.panel, { backgroundColor: p.surface, borderColor: p.border }]}>
            <Text style={[styles.label, { color: p.textSecondary }]}>
              {(n.authorLabel ?? 'DISPATCH').toUpperCase()}
            </Text>
            <Text style={[styles.value, { color: p.textPrimary }]}>{n.text}</Text>
          </View>
        ))}

        {incident ? <PreArrivalCard preArrival={incident.preArrival} /> : null}

        {/* Caller fields only render when the server included them (explicit grants + CJI fence). */}
        {incident?.callerIdentity || incident?.callerContact ? (
          <View style={[styles.panel, { backgroundColor: p.surface, borderColor: p.border }]}>
            <Text style={[styles.label, { color: p.textSecondary }]}>CALLER</Text>
            {incident.callerIdentity ? (
              <Text style={[styles.value, { color: p.textPrimary }]}>{incident.callerIdentity.name ?? 'Unknown'}</Text>
            ) : null}
            {incident.callerContact?.callbackPhone ? (
              <FieldButton
                title={`CALL ${incident.callerContact.callbackPhone}`}
                tone="secondary"
                onPress={() => void Linking.openURL(`tel:${incident.callerContact?.callbackPhone}`)}
              />
            ) : null}
          </View>
        ) : null}

        {incident?.assignedUnits.length ? (
          <View style={[styles.panel, { backgroundColor: p.surface, borderColor: p.border }]}>
            <Text style={[styles.label, { color: p.textSecondary }]}>UNITS ON THIS INCIDENT</Text>
            {incident.assignedUnits.map((u) => (
              <Text key={u.assignmentId} style={[styles.value, { color: p.textPrimary }]}>
                {u.callSign ?? u.unitId} — {u.confirmedState.replace('_', ' ').toUpperCase()}
                {u.isCurrentUserUnit ? '  (you)' : ''}
              </Text>
            ))}
          </View>
        ) : null}

        {canTranscript ? (
          <View style={[styles.panel, { backgroundColor: p.surface, borderColor: p.border }]}>
            <Text style={[styles.label, { color: p.textSecondary }]}>CALL TRANSCRIPT</Text>
            {transcript === null ? (
              <FieldButton
                title="VIEW TRANSCRIPT"
                tone="secondary"
                onPress={() =>
                  void fetchResponderTranscript(assignment.incidentId)
                    .then(setTranscript)
                    .catch(() => setTranscript([]))
                }
              />
            ) : transcript.length === 0 ? (
              <Text style={[styles.meta, { color: p.textSecondary }]}>No transcript available.</Text>
            ) : (
              transcript.map((t) => (
                <Text key={t.sequence} style={[styles.value, { color: p.textPrimary }]}>
                  <Text style={{ fontWeight: '800' }}>{t.speaker.toUpperCase()}: </Text>
                  {t.text}
                </Text>
              ))
            )}
          </View>
        ) : null}

        {messages.length > 0 ? (
          <View style={[styles.panel, { backgroundColor: p.surface, borderColor: p.border }]}>
            <Text style={[styles.label, { color: p.textSecondary }]}>MESSAGES</Text>
            {messages.map((m) => (
              <Text key={m.messageId} style={[styles.value, { color: p.textPrimary }]}>
                {m.text}
              </Text>
            ))}
          </View>
        ) : null}

        {canMessage ? (
          <View style={{ gap: 10 }}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="Message dispatch"
              placeholderTextColor={p.textSecondary}
              maxLength={2000}
              multiline
              style={[
                styles.input,
                { color: p.textPrimary, borderColor: p.border, backgroundColor: p.surfaceAlt },
              ]}
            />
            <FieldButton
              title="SEND"
              loading={sending}
              disabled={draft.trim().length === 0}
              onPress={() => void onSend()}
            />
          </View>
        ) : null}
      </ScrollView>
      <StatusBottomDock assignment={assignment} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  pad: { padding: 24, gap: 12 },
  content: { padding: 16, gap: 12 },
  state: { fontSize: 13, fontWeight: '800', letterSpacing: 1 },
  heading: { fontSize: 24, fontWeight: '800' },
  meta: { fontSize: 14 },
  panel: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 6 },
  label: { fontSize: 12, fontWeight: '800', letterSpacing: 1 },
  value: { fontSize: 16 },
  input: { borderWidth: 1, borderRadius: 12, padding: 14, fontSize: 16, minHeight: 56 },
});
