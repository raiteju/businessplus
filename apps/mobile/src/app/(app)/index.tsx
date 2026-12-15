import { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { useSession } from '@/context/session';
import { colors } from '@/theme';

const ROLE_LABEL = { customer: 'Customer', provider: 'Service provider', admin: 'Admin' } as const;

/**
 * Temporary signed-in home (M1). It proves sign-in works end to end;
 * the real customer and provider home screens replace it in M2 / M3.
 */
export default function HomeScreen() {
  const { user, signOut } = useSession();
  const [busy, setBusy] = useState(false);

  if (!user) return null;

  return (
    <Screen>
      <Image source={require('@/assets/images/logo.png')} style={styles.logo} resizeMode="contain" accessibilityLabel="BusinessPlus" />

      <View style={styles.heading}>
        <Text style={styles.title}>Hi, {user.name.split(' ')[0]}</Text>
        <Text style={styles.subtitle}>You’re signed in to BusinessPlus.</Text>
      </View>

      <View style={styles.card}>
        <Row label="Name" value={user.name} />
        <Row label="Email" value={user.email} />
        <Row label="Account" value={ROLE_LABEL[user.role]} />
      </View>

      <Button
        title="Sign out"
        variant="outline"
        loading={busy}
        style={styles.signOut}
        onPress={async () => {
          setBusy(true);
          await signOut();
        }}
      />
    </Screen>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  logo: { width: 117, height: 41, marginTop: 8 },
  heading: { gap: 6 },
  title: { fontSize: 28, fontWeight: '700', color: colors.text, letterSpacing: -0.4 },
  subtitle: { fontSize: 15, color: colors.textSecondary },
  card: {
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: 16,
    paddingHorizontal: 16,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  rowLabel: { fontSize: 15, color: colors.textTertiary },
  rowValue: { flexShrink: 1, fontSize: 15, fontWeight: '500', color: colors.text },
  signOut: { marginTop: 'auto' },
});
