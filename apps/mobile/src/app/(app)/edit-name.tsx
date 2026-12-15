import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { TextField } from '@/components/ui/TextField';
import { useSession } from '@/context/session';
import { updateName } from '@/lib/auth';
import { colors } from '@/theme';

/** Same limit as the API. */
const MAX_NAME = 120;

export default function EditNameScreen() {
  const { user, updateUser } = useSession();
  const [name, setName] = useState(user?.name ?? '');
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!user) return null;

  const trimmed = name.trim();
  const unchanged = trimmed === user.name;

  const save = async () => {
    if (busy) return;
    setFormError(null);
    if (!trimmed) {
      setError('Enter your name.');
      return;
    }
    setError(null);
    if (unchanged) {
      router.back();
      return;
    }
    setBusy(true);
    try {
      updateUser(await updateName(trimmed));
      router.back();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save your name.');
      setBusy(false);
    }
  };

  return (
    <Screen>
      <StackHeader title="Your name" />
      <Text style={styles.intro}>
        {user.role === 'provider'
          ? 'Shown to customers on your quotations and public profile.'
          : 'Shown in your account and on the reviews you write.'}
      </Text>
      <TextField
        label="Display name"
        value={name}
        onChangeText={(text) => {
          setName(text);
          setError(null);
        }}
        error={error}
        autoCapitalize="words"
        autoComplete="name"
        textContentType="name"
        returnKeyType="done"
        onSubmitEditing={() => void save()}
        maxLength={MAX_NAME}
      />
      <FormError message={formError} />
      <Button title="Save" onPress={() => void save()} loading={busy} disabled={!trimmed} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  intro: { fontSize: 15, lineHeight: 22, color: colors.textSecondary },
});
