import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type {
  ResponderAssignment,
  ResponderIncidentProjection,
  UnitAvailability,
  UnitAvailabilityState,
} from '@/services/api/responder';
import {
  AVAILABILITY_LABEL,
  AVAILABILITY_OPTIONS,
  cadSyncIsPending,
  cadSyncRequiresAttention,
  describeAssignmentProgress,
  nextAssignmentActions,
  type AssignmentAction,
} from '@/services/field/responder-logic';
import { deriveMobileIncidentCode } from '@/services/field/mobile-incident-code';
import { useBootstrapStore, type ActionResult } from '@/stores/bootstrap.store';
import { CadSyncBadge, FieldButton, FieldSheet } from './FieldUi';
import { FIELD_TOUCH_HEIGHT, statusColor, useFieldPalette } from './field-theme';

/** Surface rejected actions; queued/pending states are shown by badges + banner. */
export function reportActionResult(result: ActionResult): void {
  if (result.status === 'rejected') Alert.alert('Not applied', result.message);
}

const DECLINE_REASONS = ['Unable to respond', 'Already committed', 'Out of area', 'Equipment issue'];

export function AssignmentCard({
  assignment,
  onPress,
}: {
  assignment: ResponderAssignment;
  onPress: () => void;
}) {
  const p = useFieldPalette();
  const progress = describeAssignmentProgress(assignment);
  const color = statusColor(assignment.confirmedState, p);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Assignment ${assignment.incidentType ?? 'incident'} ${progress.stateLabel}`}
      style={[styles.card, { backgroundColor: p.surface, borderColor: p.border, borderLeftColor: color }]}
    >
      <Text style={[styles.cardState, { color }]}>{progress.stateLabel}</Text>
      <Text style={[styles.cardTitle, { color: p.textPrimary }]}>
        {assignment.incidentType ?? 'Assignment'}
        {assignment.priority ? `  ·  P${assignment.priority}` : ''}
      </Text>
      <Text style={[styles.cardMeta, { color: p.textSecondary, fontWeight: '700', letterSpacing: 1 }]}>
        {deriveMobileIncidentCode(assignment.incidentId)}
      </Text>
      {assignment.locationSummary ? (
        <Text style={[styles.cardMeta, { color: p.textSecondary }]}>{assignment.locationSummary}</Text>
      ) : null}
      {progress.pendingLabel ? (
        <Text style={[styles.cardMeta, { color: p.warning }]}>{progress.pendingLabel}</Text>
      ) : null}
      <CadSyncBadge state={assignment.cadSyncState} />
    </Pressable>
  );
}

export function UnitAvailabilityCard({ unit }: { unit: UnitAvailability | null }) {
  const p = useFieldPalette();
  const [open, setOpen] = useState(false);
  const setAvailability = useBootstrapStore((s) => s.setAvailability);
  const [busy, setBusy] = useState<UnitAvailabilityState | null>(null);

  if (!unit) {
    return (
      <View style={[styles.panel, { backgroundColor: p.surface, borderColor: p.border }]}>
        <Text style={[styles.panelTitle, { color: p.textPrimary }]}>No unit assigned</Text>
        <Text style={[styles.cardMeta, { color: p.textSecondary }]}>
          Ask your supervisor to link your profile to a unit.
        </Text>
      </View>
    );
  }

  const pick = async (state: UnitAvailabilityState) => {
    setBusy(state);
    const res = await setAvailability(state);
    setBusy(null);
    if (res.status !== 'rejected') setOpen(false);
    reportActionResult(res);
  };

  const color = unit.availability === 'available' ? p.available : p.textSecondary;
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`Unit ${unit.callSign} ${AVAILABILITY_LABEL[unit.availability]}. Change availability`}
        style={[styles.panel, { backgroundColor: p.surface, borderColor: color }]}
      >
        <Text style={[styles.cardState, { color }]}>UNIT AVAILABILITY</Text>
        <Text style={[styles.panelTitle, { color: p.textPrimary }]}>
          {unit.callSign} — {AVAILABILITY_LABEL[unit.availability]}
        </Text>
        <Text style={[styles.cardMeta, { color: p.textSecondary }]}>
          Independent of incident status · {unit.activeAssignmentCount} active
        </Text>
        <CadSyncBadge state={unit.cadSyncState} />
      </Pressable>
      <FieldSheet visible={open} title="Unit availability" onClose={() => setOpen(false)}>
        <View style={{ gap: 10 }}>
          {AVAILABILITY_OPTIONS.map((opt) => (
            <FieldButton
              key={opt}
              title={AVAILABILITY_LABEL[opt]}
              tone={opt === unit.availability ? 'primary' : 'secondary'}
              loading={busy === opt}
              disabled={busy !== null}
              onPress={() => void pick(opt)}
            />
          ))}
        </View>
      </FieldSheet>
    </>
  );
}

/** Large one-handed status controls pinned to the bottom of the detail screen. */
export function StatusBottomDock({ assignment }: { assignment: ResponderAssignment }) {
  const p = useFieldPalette();
  const acknowledge = useBootstrapStore((s) => s.acknowledge);
  const transition = useBootstrapStore((s) => s.transition);
  const [busy, setBusy] = useState<string | null>(null);
  const [declineOpen, setDeclineOpen] = useState(false);
  const [reason, setReason] = useState('');

  const waitingForCad =
    cadSyncIsPending(assignment.cadSyncState) &&
    assignment.requestedState !== undefined &&
    assignment.requestedState !== assignment.confirmedState;
  const needsAttention = cadSyncRequiresAttention(assignment.cadSyncState);
  const actions = nextAssignmentActions(assignment.confirmedState);

  if (actions.length === 0) {
    return (
      <View style={[styles.dock, { backgroundColor: p.surface, borderColor: p.border }]}>
        <Text style={[styles.cardMeta, { color: p.textSecondary, textAlign: 'center' }]}>
          This assignment is closed.
        </Text>
      </View>
    );
  }

  const run = async (action: AssignmentAction, declineReason?: string) => {
    const key = action.target ?? action.kind;
    setBusy(key);
    const res =
      action.kind === 'acknowledge'
        ? await acknowledge(assignment)
        : await transition(assignment, action.target!, { declineReason });
    setBusy(null);
    reportActionResult(res);
  };

  const onAction = (action: AssignmentAction) => {
    if (action.requiresReason) {
      setDeclineOpen(true);
      return;
    }
    void run(action);
  };

  const decline = actions.find((a) => a.target === 'declined');
  const primary = actions.filter((a) => a !== decline);

  return (
    <View style={[styles.dock, { backgroundColor: p.surface, borderColor: p.border }]}>
      {waitingForCad ? (
        <Text style={[styles.cardMeta, { color: p.warning, textAlign: 'center' }]}>
          Waiting for CAD to confirm your last action. Controls resume when CAD responds.
        </Text>
      ) : null}
      {needsAttention ? (
        <Text style={[styles.cardMeta, { color: p.critical, textAlign: 'center' }]}>
          CAD did not confirm this assignment. Contact dispatch to reconcile.
        </Text>
      ) : null}
      <View style={styles.dockRow}>
        {primary.map((a) => (
          <View key={a.label} style={{ flex: 1 }}>
            <FieldButton
              title={a.label}
              tone={a.target === 'cleared' ? 'success' : a.target === 'on_scene' ? 'warning' : 'primary'}
              loading={busy === (a.target ?? a.kind)}
              disabled={busy !== null || waitingForCad || needsAttention}
              onPress={() => onAction(a)}
            />
          </View>
        ))}
      </View>
      {decline ? (
        <FieldButton
          title="DECLINE"
          tone="danger"
          disabled={busy !== null || waitingForCad || needsAttention}
          onPress={() => onAction(decline)}
        />
      ) : null}

      <FieldSheet visible={declineOpen} title="Decline assignment" onClose={() => setDeclineOpen(false)}>
        <View style={{ gap: 10 }}>
          {DECLINE_REASONS.map((r) => (
            <FieldButton key={r} title={r} tone="secondary" onPress={() => setReason(r)} />
          ))}
          <TextInput
            value={reason}
            onChangeText={setReason}
            placeholder="Reason (required)"
            placeholderTextColor={p.textSecondary}
            maxLength={500}
            style={[
              styles.input,
              { color: p.textPrimary, borderColor: p.border, backgroundColor: p.surfaceAlt },
            ]}
          />
          <FieldButton
            title="CONFIRM DECLINE"
            tone="danger"
            disabled={reason.trim().length === 0}
            onPress={() => {
              const r = reason.trim();
              setDeclineOpen(false);
              setReason('');
              if (decline) void run(decline, r);
            }}
          />
        </View>
      </FieldSheet>
    </View>
  );
}

/** Pre-Arrival iQ status. Never shows caller identity — projection already minimized it. */
export function PreArrivalCard({ preArrival }: { preArrival: ResponderIncidentProjection['preArrival'] }) {
  const p = useFieldPalette();
  if (!preArrival.active) return null;
  return (
    <View style={[styles.panel, { backgroundColor: p.surface, borderColor: p.border }]}>
      <Text style={[styles.cardState, { color: p.accent }]}>PRE-ARRIVAL iQ</Text>
      <Text style={[styles.cardMeta, { color: p.textPrimary }]}>
        {preArrival.smsDelivered ? 'Caller SMS delivered' : 'Caller SMS pending'}
        {preArrival.callerTrackingResponder ? ' · Caller is tracking your arrival' : ''}
      </Text>
      <Text style={[styles.cardMeta, { color: p.textSecondary }]}>
        Instructions sent: {preArrival.instructionsSentCount} · Caller replies: {preArrival.callerReplyCount}
        {preArrival.etaMinutes !== undefined ? ` · ETA ${Math.round(preArrival.etaMinutes)} min` : ''}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderLeftWidth: 6,
    borderRadius: 16,
    padding: 16,
    gap: 6,
    minHeight: FIELD_TOUCH_HEIGHT,
  },
  cardState: { fontSize: 12, fontWeight: '800', letterSpacing: 1 },
  cardTitle: { fontSize: 20, fontWeight: '800' },
  cardMeta: { fontSize: 14 },
  panel: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 6 },
  panelTitle: { fontSize: 18, fontWeight: '800' },
  dock: { borderTopWidth: 1, padding: 12, gap: 10 },
  dockRow: { flexDirection: 'row', gap: 10 },
  input: { borderWidth: 1, borderRadius: 12, padding: 14, fontSize: 16, minHeight: FIELD_TOUCH_HEIGHT },
});
