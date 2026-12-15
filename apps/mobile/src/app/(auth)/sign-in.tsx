import { Link, router } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { BackButton } from '@/components/ui/BackButton';
import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { SocialButtons } from '@/components/ui/SocialButtons';
import { TextField, type TextFieldHandle } from '@/components/ui/TextField';
import { useSession } from '@/context/session';
import { ApiError } from '@/lib/api';
import { colors } from '@/theme';

export default function SignInScreen() {
  const { signIn } = useSession();
  const passwordRef = useRef<TextFieldHandle>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await signIn({ email: email.trim(), password });
      // The (auth) layout sends the signed-in user into the app.
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
      setBusy(false);
    }
  };

  return (
    <Screen>
      <BackButton />
      <View style={styles.heading}>
        <Text style={styles.title}>Sign in</Text>
        <Text style={styles.subtitle}>Welcome back. Enter your details to continue.</Text>
      </View>

      <View style={styles.fields}>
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
          returnKeyType="next"
          onSubmitEditing={() => passwordRef.current?.focus()}
          editable={!busy}
        />
        <TextField
          ref={passwordRef}
          label="Password"
          value={password}
          onChangeText={setPassword}
          placeholder="Your password"
          secureToggle
          autoCapitalize="none"
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
          editable={!busy}
        />
        <Link href="/forgot-password" style={styles.forgot}>
          Forgot password?
        </Link>
      </View>

      <View style={styles.actions}>
        <FormError message={error} />
        <Button title="Sign in" onPress={() => void submit()} loading={busy} />
        <SocialButtons />
      </View>

      <Text style={styles.footer}>
        Don’t have an account?{' '}
        <Text style={styles.footerLink} onPress={() => router.replace('/sign-up')}>
          Create account
        </Text>
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { gap: 8 },
  title: { fontSize: 28, fontWeight: '700', color: colors.text, letterSpacing: -0.4 },
  subtitle: { fontSize: 15, lineHeight: 22, color: colors.textSecondary },
  fields: { gap: 16 },
  forgot: { alignSelf: 'flex-end', fontSize: 14, fontWeight: '500', color: colors.primary, paddingVertical: 6 },
  actions: { gap: 12 },
  footer: { marginTop: 'auto', fontSize: 15, color: colors.textSecondary, textAlign: 'center', paddingVertical: 8 },
  footerLink: { color: colors.primary, fontWeight: '600' },
});
