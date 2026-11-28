import { Stack } from 'expo-router';
import { ScreenErrorBoundary } from '@/components/common/ScreenErrorBoundary';
import { FieldShell } from '@/components/field/FieldShell';

export default function SupervisorLayout() {
  return (
    <ScreenErrorBoundary>
      <FieldShell requiredMode="supervisor" title="Supervisor">
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: 'transparent' } }}>
          <Stack.Screen name="index" />
        </Stack>
      </FieldShell>
    </ScreenErrorBoundary>
  );
}
