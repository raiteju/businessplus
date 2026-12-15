import { useRef, useState } from 'react';
import { Alert, StyleSheet, Text } from 'react-native';

import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { TextField, type TextFieldHandle } from '@/components/ui/TextField';
import { useSession } from '@/context/session';
import { ApiError } from '@/lib/api';
import { changePassword } from '@/lib/auth';
import { colors } from '@/theme';

/** Same rules as the API: 8–72 characters, different from the current one. */
const MIN = 8;
const MAX = 72;

type Errors = { current?: string; next?: string; confirm?: string };

export default function ChangePasswordScreen() {
  const { signOut } = useSession();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nextRef = useRef<TextFieldHandle>(null);
  const confirmRef = useRef<TextFieldHandle>(null);

  const validate = (): Errors => {
    const e: Errors = {};
    if (!current) e.current = 'Enter your current password.';
    if (next.length < MIN) e.next = `Use at least ${MIN} characters.`;
    else if (next.length > MAX) e.next = `Use at most ${MAX} characters.`;
    else if (current && next === current) e.next = 'Choose a password different from your current one.';
    if (confirm !== next) e.confirm = 'Passwords do not match.';
    return e;
  };

  const submit = async () => {
    if (busy) return;
    const e = validate();
    setErrors(e);
    setFormError(null);
    if (Object.keys(e).length > 0) return;
    setBusy(true);
    try {
      await changePassword(current, next);
      // The server has signed this account out everywhere, so sign out here too.
      Alert.alert('Password changed', 'Please sign in again with your new password.', [
        { text: 'OK', onPress: () => void signOut() },
      ]);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setErrors({ current: 'Your current password is incorrect.' });
      } else {
        setFormError(err instanceof Error ? err.message : 'Could not change your password.');
      }
      setBusy(false);
    }
  };

  return (
    <Screen>
      <StackHeader title="Change password" />
      <Text style={styles.intro}>
        After changing your password you’ll be signed out on all devices, including the website.
      </Text>
      <TextField
        label="Current password"
        value={current}
        onChangeText={setCurrent}
        error={errors.current}
        secureToggle
        secureTextEntry
        autoCapitalize="none"
        autoComplete="current-password"
        textContentType="password"
        returnKeyType="next"
        onSubmitEditing={() => nextRef.current?.focus()}
        maxLength={MAX}
      />
      <TextField
        ref={nextRef}
        label="New password"
        value={next}
        onChangeText={setNext}
        error={errors.next}
        secureToggle
        secureTextEntry
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="next"
        onSubmitEditing={() => confirmRef.current?.focus()}
        maxLength={MAX}
      />
      <TextField
        ref={confirmRef}
        label="Confirm new password"
        value={confirm}
        onChangeText={setConfirm}
        error={errors.confirm}
        secureToggle
        secureTextEntry
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="done"
        onSubmitEditing={() => void submit()}
        maxLength={MAX}
      />
      <FormError message={formError} />
      <Button title="Change password" onPress={() => void submit()} loading={busy} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  intro: { fontSize: 15, lineHeight: 22, color: colors.textSecondary },
});
