import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text } from 'react-native';

import { composePhone, dialCodeFor, phoneInputValue, type OwnProfile } from '@businessplus/shared-types';

import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { TextField } from '@/components/ui/TextField';
import { useCity } from '@/context/city';
import { useApiData } from '@/hooks/useApiData';
import { fetchOwnProfile, updatePhone } from '@/lib/auth';
import { colors } from '@/theme';

/**
 * Optional phone number. The session only holds the public user, so the
 * current number is loaded from /auth/me. Clearing the field and saving
 * removes it.
 *
 * The country code comes from the selected city (Dubai -> +971) and is
 * shown as a fixed prefix, so people type only their local number. A
 * number typed with + or 00 is used as-is (e.g. a UK number).
 */
export default function EditPhoneScreen() {
  const { data, error, loading, reload } = useApiData(fetchOwnProfile, []);

  return (
    <Screen>
      <StackHeader title="Phone number" />
      {data ? (
        <PhoneForm profile={data} />
      ) : loading ? (
        <ActivityIndicator style={styles.loader} color={colors.primary} />
      ) : (
        <>
          <FormError message={error ?? 'Could not load your profile.'} />
          <Button title="Try again" variant="outline" onPress={reload} />
        </>
      )}
    </Screen>
  );
}

function PhoneForm({ profile }: { profile: OwnProfile }) {
  const { city } = useCity();
  const dialCode = dialCodeFor(city.countryCode);
  const saved = profile.phone ?? '';
  const [phone, setPhone] = useState(() => phoneInputValue(profile.phone, dialCode));
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const value = composePhone(dialCode, phone);
  const typedInternational = /^\s*(\+|00)/.test(phone);

  const save = async () => {
    if (busy) return;
    setFormError(null);
    if (value.replace(/[\s().-]/g, '') === saved) {
      router.back();
      return;
    }
    setBusy(true);
    try {
      await updatePhone(value);
      router.back();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save your phone number.');
      setBusy(false);
    }
  };

  return (
    <>
      <Text style={styles.intro}>
        {profile.role === 'provider'
          ? 'Optional. While you are on a paid plan, customers see it (with your email) on your quotations.'
          : 'Optional. Shared, with your email, only with providers on a paid plan who receive your request.'}
      </Text>
      <TextField
        label="Phone number"
        value={phone}
        onChangeText={(text) => {
          setPhone(text);
          setFormError(null);
        }}
        prefix={dialCode !== null && !typedInternational ? `+${dialCode}` : null}
        placeholder={dialCode !== null ? '50 123 4567' : '+971 50 123 4567'}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        returnKeyType="done"
        onSubmitEditing={() => void save()}
        maxLength={30}
      />
      <Text style={styles.hint}>
        {dialCode !== null
          ? `Country code from ${city.name}. For another country, start with + and its code. Leave it empty to remove your number.`
          : 'Include the country code. Leave it empty to remove your number.'}
      </Text>
      <FormError message={formError} />
      <Button title="Save" onPress={() => void save()} loading={busy} />
    </>
  );
}

const styles = StyleSheet.create({
  intro: { fontSize: 15, lineHeight: 22, color: colors.textSecondary },
  hint: { fontSize: 13, lineHeight: 18, color: colors.textTertiary },
  loader: { marginTop: 32 },
});
