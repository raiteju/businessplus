import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenTitle } from '@/components/ui/ScreenTitle';
import { useSession } from '@/context/session';
import { colors } from '@/theme';

const ROLE_LABEL = { customer: 'Customer', provider: 'Service provider', admin: 'Admin' } as const;

export default function AccountTab() {
  const { user, signOut } = useSession();
  const [busy, setBusy] = useState(false);

  if (!user) return null;

  return (
    <Screen edges={['top']}>
      <ScreenTitle title="Account" />

      <View style={styles.card}>
        <Row label="Name" value={user.name} />
        <Row label="Email" value={user.email} />
        <Row label="Account" value={ROLE_LABEL[user.role]} last />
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

function Row({ label, value, last = false }: { label: string; value: string; last?: boolean }) {
  return (
    <View style={[styles.row, !last && styles.rowDivider]}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderColor: colors.borderSubtle, borderRadius: 16, paddingHorizontal: 16 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 14 },
  rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.borderSubtle },
  rowLabel: { fontSize: 15, color: colors.textTertiary },
  rowValue: { flexShrink: 1, fontSize: 15, fontWeight: '500', color: colors.text },
  signOut: { marginTop: 'auto' },
});
