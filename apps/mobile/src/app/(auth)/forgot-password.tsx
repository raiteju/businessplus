import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { BackButton } from '@/components/ui/BackButton';
import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { TextField } from '@/components/ui/TextField';
import { ApiError } from '@/lib/api';
import { requestPasswordReset } from '@/lib/auth';
import { colors } from '@/theme';

export default function ForgotPasswordScreen() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    if (!email.trim()) {
      setError('Enter the email you registered with.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await requestPasswordReset(email.trim());
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <BackButton fallback="/sign-in" />
      <View style={styles.iconBox}>
        <Ionicons name={sent ? 'mail-outline' : 'lock-closed-outline'} size={26} color={colors.primary} />
      </View>

      {sent ? (
        <View style={styles.block}>
          <View style={styles.heading}>
            <Text style={styles.title}>Check your inbox</Text>
            <Text style={styles.subtitle}>
              If that email is registered, we’ve sent a password reset link. The link expires in 30 minutes.
            </Text>
          </View>
          <Button title="Back to sign in" onPress={() => router.replace('/sign-in')} />
          <Button title="Use a different email" variant="link" onPress={() => setSent(false)} />
        </View>
      ) : (
        <View style={styles.block}>
          <View style={styles.heading}>
            <Text style={styles.title}>Reset your password</Text>
            <Text style={styles.subtitle}>Enter the email you registered with and we’ll send a reset link.</Text>
          </View>
          <TextField
            label="Email"
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            returnKeyType="send"
            onSubmitEditing={() => void submit()}
            editable={!busy}
          />
          <FormError message={error} />
          <Button title="Send reset link" onPress={() => void submit()} loading={busy} />
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  iconBox: {
    width: 56,
    height: 56,
    borderRadius: 16,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  block: { gap: 24 },
  heading: { gap: 8 },
  title: { fontSize: 28, fontWeight: '700', color: colors.text, letterSpacing: -0.4 },
  subtitle: { fontSize: 15, lineHeight: 22, color: colors.textSecondary },
});
