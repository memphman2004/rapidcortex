import { useState } from 'react';
import { Linking, Text, TextInput, View } from 'react-native';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import {
  createAslSession,
  escalateAslSession,
  generateAslAvatar,
  terminateAslSession,
  type AslProductSurface,
  type AslSessionDto,
} from '@/services/api/asl';
import { useTheme } from '@/theme';

export function AslFieldCard({
  agencyId,
  surface = 'field',
  incidentId,
}: {
  agencyId: string;
  surface?: AslProductSurface;
  incidentId?: string;
}) {
  const { colors, typography, spacing } = useTheme();
  const palette = colors as {
    textPrimary: string;
    textSecondary: string;
    amber: string;
    border: string;
    surface: string;
  };

  const [session, setSession] = useState<AslSessionDto | null>(null);
  const [textInput, setTextInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleStart = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await createAslSession({
        agencyId,
        surface,
        emergencyClassification: 'emergency',
        incidentId,
        consentGranted: true,
      });
      setSession(res.session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start ASL session');
    } finally {
      setBusy(false);
    }
  };

  const handleSendText = async () => {
    if (!session || !textInput.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await generateAslAvatar(session.sessionId, textInput.trim());
      setSession(res.session);
      setTextInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ASL generation unavailable');
    } finally {
      setBusy(false);
    }
  };

  const handleEscalate = async () => {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const res = await escalateAslSession(
        session.sessionId,
        'Responder requested qualified human ASL interpreter',
      );
      setSession(res.session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to request interpreter');
    } finally {
      setBusy(false);
    }
  };

  const handleEnd = async () => {
    if (!session) return;
    setBusy(true);
    try {
      await terminateAslSession(session.sessionId);
      setSession(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to end ASL session');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ marginTop: spacing['4'] }}>
      <Text style={[typography.h3, { color: palette.textPrimary }]}>
        NexCort iQ Translate — ASL &amp; Human VRI
      </Text>
      <Text
        style={[
          typography.body,
          { color: palette.amber, fontSize: 12, marginTop: 4, marginBottom: spacing['3'] },
        ]}
      >
        Notice: Machine ASL translations are assistive only and are NOT verified statements, legal
        testimony, or evidence.
      </Text>

      {error ? (
        <Text style={{ color: '#f87171', fontSize: 12, marginBottom: spacing['2'] }}>{error}</Text>
      ) : null}

      {!session ? (
        <Button
          title={busy ? 'Starting ASL Session…' : 'Start Field ASL Session'}
          onPress={() => void handleStart()}
          disabled={busy}
          loading={busy}
        />
      ) : (
        <View style={{ gap: 10 }}>
          <Text style={{ color: palette.textSecondary, fontSize: 12 }}>
            State: {session.state} · Interpreter: {session.interpreterState}
          </Text>

          <TextInput
            accessibilityLabel="Text to translate to ASL or display"
            value={textInput}
            onChangeText={setTextInput}
            placeholder="Type English message for Deaf individual..."
            placeholderTextColor={palette.textSecondary}
            style={{
              borderWidth: 1,
              borderColor: palette.border,
              backgroundColor: palette.surface,
              color: palette.textPrimary,
              borderRadius: 8,
              paddingHorizontal: 12,
              paddingVertical: 10,
              fontSize: 14,
            }}
          />

          <Button
            title="Send Text / ASL Avatar"
            onPress={() => void handleSendText()}
            disabled={busy || !textInput.trim()}
          />

          <Button
            title="Request Human ASL Interpreter (Sorenson)"
            variant="secondary"
            onPress={() => void handleEscalate()}
            disabled={busy}
          />

          {session.interpreterManualHandoffUrl ? (
            <Button
              title="Open Approved Sorenson VRI Handoff"
              variant="secondary"
              onPress={() => void Linking.openURL(session.interpreterManualHandoffUrl!)}
            />
          ) : null}

          {session.segments?.map((seg) => (
            <View
              key={seg.segmentId}
              style={{
                borderWidth: 1,
                borderColor: palette.border,
                borderRadius: 8,
                padding: 8,
              }}
            >
              <Text style={{ color: palette.amber, fontSize: 11, fontWeight: '600' }}>
                {seg.speakerRole.toUpperCase()} {seg.aiGenerated ? '· AI-GENERATED' : ''}
              </Text>
              <Text style={{ color: palette.textPrimary, fontSize: 13, marginTop: 2 }}>
                {seg.translatedContent}
              </Text>
            </View>
          ))}

          <Button title="End ASL Session" variant="danger" onPress={() => void handleEnd()} />
        </View>
      )}
    </Card>
  );
}
