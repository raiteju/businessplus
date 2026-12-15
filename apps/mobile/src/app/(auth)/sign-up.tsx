import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { RegisterInput } from '@businessplus/shared-types';

import { BackButton } from '@/components/ui/BackButton';
import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { SocialButtons } from '@/components/ui/SocialButtons';
import { TextField, type TextFieldHandle } from '@/components/ui/TextField';
import { useSession } from '@/context/session';
import { ApiError } from '@/lib/api';
import { colors } from '@/theme';

type Role = RegisterInput['role'];

const ROLE_COPY: Record<Role, { subtitle: string; nameLabel: string; namePlaceholder: string }> = {
  customer: {
    subtitle: 'Join to post requests and receive quotations.',
    nameLabel: 'Full name',
    namePlaceholder: 'Your name',
  },
  provider: {
    subtitle: 'Join as a service provider and grow your business.',
    nameLabel: 'Business or full name',
    namePlaceholder: 'e.g. Aisha Cleaning Services',
  },
};

const MIN_PASSWORD = 8;

export default function SignUpScreen() {
  const { signUp } = useSession();
  const emailRef = useRef<TextFieldHandle>(null);
  const passwordRef = useRef<TextFieldHandle>(null);
  const [role, setRole] = useState<Role>('customer');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const copy = ROLE_COPY[role];

  const submit = async () => {
    if (busy) return;
    if (!name.trim() || !email.trim() || !password) {
      setError('Please fill in all fields.');
      return;
    }
    if (password.length < MIN_PASSWORD) {
      setError(`Password must be at least ${MIN_PASSWORD} characters.`);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await signUp({ role, name: name.trim(), email: email.trim(), password });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
      setBusy(false);
    }
  };

  return (
    <Screen>
      <BackButton />
      <View style={styles.heading}>
        <Text style={styles.title}>Create your account</Text>
        <Text style={styles.subtitle}>{copy.subtitle}</Text>
      </View>

      <View style={styles.segment} accessibilityRole="radiogroup" accessibilityLabel="Account type">
        <RoleOption label="I need a service" selected={role === 'customer'} onPress={() => setRole('customer')} />
        <RoleOption label="I’m a provider" selected={role === 'provider'} onPress={() => setRole('provider')} />
      </View>

      <View style={styles.fields}>
        <TextField
          label={copy.nameLabel}
          value={name}
          onChangeText={setName}
          placeholder={copy.namePlaceholder}
          autoComplete="name"
          textContentType="name"
          returnKeyType="next"
          onSubmitEditing={() => emailRef.current?.focus()}
          editable={!busy}
        />
        <TextField
          ref={emailRef}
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
          placeholder={`At least ${MIN_PASSWORD} characters`}
          secureToggle
          autoCapitalize="none"
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
          editable={!busy}
        />
      </View>

      <View style={styles.actions}>
        <FormError message={error} />
        <Button title="Create account" onPress={() => void submit()} loading={busy} />
        <SocialButtons label="or sign up with" />
      </View>

      <Text style={styles.footer}>
        Already have an account?{' '}
        <Text style={styles.footerLink} onPress={() => router.replace('/sign-in')}>
          Sign in
        </Text>
      </Text>
    </Screen>
  );
}

function RoleOption({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={[styles.option, selected && styles.optionSelected]}>
      <Text style={[styles.optionText, selected && styles.optionTextSelected]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  heading: { gap: 6 },
  title: { fontSize: 28, fontWeight: '700', color: colors.text, letterSpacing: -0.4 },
  subtitle: { fontSize: 15, lineHeight: 22, color: colors.textSecondary },
  segment: { flexDirection: 'row', padding: 4, gap: 4, borderRadius: 14, backgroundColor: colors.surfaceSubtle },
  option: { flex: 1, height: 44, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  optionSelected: {
    backgroundColor: colors.surface,
    shadowColor: '#0f172a',
    shadowOpacity: 0.12,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  optionText: { fontSize: 15, fontWeight: '600', color: colors.textSecondary },
  optionTextSelected: { color: colors.text },
  fields: { gap: 14 },
  actions: { gap: 12 },
  footer: { marginTop: 'auto', fontSize: 15, color: colors.textSecondary, textAlign: 'center', paddingVertical: 8 },
  footerLink: { color: colors.primary, fontWeight: '600' },
});
