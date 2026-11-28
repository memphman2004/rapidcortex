import { Stack } from 'expo-router';
import { ScreenErrorBoundary } from '@/components/common/ScreenErrorBoundary';
import { FieldShell } from '@/components/field/FieldShell';

export default function ResponderLayout() {
  return (
    <ScreenErrorBoundary>
      <FieldShell requiredMode="responder" title="Responder">
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: 'transparent' } }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="assignment/[id]" />
        </Stack>
      </FieldShell>
    </ScreenErrorBoundary>
  );
}
