import { useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/common/Button';
import { Input } from '@/components/common/Input';
import { useAuth } from '@/hooks/useAuth';
import { extractApiErrorMessage, fetchFieldBootstrap } from '@/services/api/responder';
import { hasFieldResponderAccess, hrefForMode } from '@/services/field/responder-logic';
import { setFieldSessionEpoch } from '@/services/field/field-session';
import { useAuthStore } from '@/stores/auth.store';
import { useBootstrapStore } from '@/stores/bootstrap.store';
import { ThemeProvider, useTheme } from '@/theme';
import { Strings } from '@/utils/strings';
import { validateEmail, validateRequired } from '@/utils/validation';

function ResponderLoginContent() {
  const router = useRouter();
  const { colors, typography, spacing } = useTheme();
  const palette = colors as { textPrimary: string; textSecondary: string; amber: string };
  const { signIn, signOut, error, clearError } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const goBack = () => {
    void useAuthStore.getState().clearProductPath();
    router.replace('/');
  };

  const handleSignIn = async () => {
    if (submitting) return;
    setFieldError(null);
    clearError();
    const emailResult = validateEmail(email);
    if (!emailResult.valid) return setFieldError(emailResult.error ?? null);
    const passwordResult = validateRequired(password, 'Password');
    if (!passwordResult.valid) return setFieldError(passwordResult.error ?? null);

    setSubmitting(true);
    try {
      await signIn(email, password);
      // Server decides which modes this account may use — not the client role string.
      const bootstrap = await fetchFieldBootstrap();
      if (!hasFieldResponderAccess(bootstrap.authorizedModes)) {
        await signOut();
        setFieldError(Strings.auth.errors.responderAccessDenied);
        return;
      }
      setFieldSessionEpoch(bootstrap.sessionEpoch);
      useBootstrapStore.setState({ bootstrap, error: null });
      await useAuthStore.getState().setProductPath('responder');
      const mode = bootstrap.defaultMode === 'supervisor' || !bootstrap.authorizedModes.includes('responder')
        ? 'supervisor'
        : 'responder';
      router.replace(hrefForMode(mode) as never);
    } catch (err) {
      if (useAuthStore.getState().session) {
        await signOut();
        setFieldError(extractApiErrorMessage(err) ?? Strings.auth.errors.responderAccessDenied);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const displayedError = fieldError ?? error;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: spacing['5'], flexGrow: 1 }} keyboardShouldPersistTaps="handled">
          <Pressable onPress={goBack} hitSlop={12} accessibilityRole="button" style={{ alignSelf: 'flex-start', marginBottom: spacing['4'] }}>
            <Text style={[typography.label, { color: palette.textSecondary }]}>{Strings.auth.backToProducts}</Text>
          </Pressable>
          <View style={{ marginBottom: spacing['8'] }}>
            <Text style={[typography.label, { color: palette.amber, letterSpacing: 1 }]}>
              {Strings.auth.responderTools.toUpperCase()}
            </Text>
            <Text style={[typography.display, { color: palette.textPrimary, marginTop: spacing['2'] }]}>
              {Strings.productSelection.responderTitle}
            </Text>
            <Text style={[typography.body, { color: palette.textSecondary, marginTop: spacing['2'] }]}>
              {Strings.productSelection.responderSubtitle}
            </Text>
          </View>
          <View style={{ gap: spacing['4'] }}>
            <Input label={Strings.auth.email} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" placeholder="you@agency.gov" />
            <Input label={Strings.auth.password} value={password} onChangeText={setPassword} secureTextEntry passwordToggle />
            {displayedError ? <Text style={[typography.caption, { color: '#EF4444' }]}>{displayedError}</Text> : null}
            <Button title={Strings.auth.signIn} onPress={() => void handleSignIn()} loading={submitting} />
            <Text style={[typography.caption, { color: palette.textSecondary, textAlign: 'center' }]}>
              {Strings.auth.noAccountContactAdmin}
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export default function ResponderLoginScreen() {
  return (
    <ThemeProvider product="campus">
      <ResponderLoginContent />
    </ThemeProvider>
  );
}
