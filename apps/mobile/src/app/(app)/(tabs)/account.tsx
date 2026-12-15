import Ionicons from '@expo/vector-icons/Ionicons';
import { router, type Href } from 'expo-router';
import { useState, type ComponentProps } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenTitle } from '@/components/ui/ScreenTitle';
import { useSession } from '@/context/session';
import { colors } from '@/theme';

const ROLE_LABEL = { customer: 'Customer', provider: 'Service provider', admin: 'Admin' } as const;

type IconName = ComponentProps<typeof Ionicons>['name'];

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? '?';
  const last = parts.length > 1 ? parts[parts.length - 1] : undefined;
  return (last ? `${first.charAt(0)}${last.charAt(0)}` : first.slice(0, 2)).toUpperCase();
}

export default function AccountTab() {
  const { user, signOut } = useSession();
  const [busy, setBusy] = useState(false);

  if (!user) return null;
  const isCustomer = user.role === 'customer';

  const confirmSignOut = () => {
    Alert.alert('Sign out?', 'You can sign back in at any time.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          await signOut();
        },
      },
    ]);
  };

  return (
    <Screen edges={['top']} background="#f8fafc">
      <ScreenTitle title="Account" />

      <View style={styles.profile}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initials(user.name)}</Text>
        </View>
        <View style={styles.profileText}>
          <Text style={styles.name} numberOfLines={1}>
            {user.name}
          </Text>
          <Text style={styles.email} numberOfLines={1}>
            {user.email}
          </Text>
          <View style={styles.badges}>
            <Text style={styles.role}>{ROLE_LABEL[user.role]}</Text>
            {user.emailVerified && (
              <View style={styles.verified}>
                <Ionicons name="checkmark-circle" size={14} color={colors.success} />
                <Text style={styles.verifiedText}>Verified</Text>
              </View>
            )}
          </View>
        </View>
      </View>

      <View style={styles.menu}>
        {isCustomer && <MenuRow icon="location-outline" label="Saved addresses" href="/addresses" />}
        {user.role === 'provider' && (
          <>
            <MenuRow icon="briefcase-outline" label="Business profile" href="/business-profile" />
            <MenuRow icon="star-outline" label="Reviews" href="/reviews" />
            <MenuRow icon="card-outline" label="Plan" href="/plan" />
          </>
        )}
        <MenuRow icon="lock-closed-outline" label="Change password" href="/change-password" last />
      </View>

      <Button title="Sign out" variant="outline" loading={busy} style={styles.signOut} onPress={confirmSignOut} />
    </Screen>
  );
}

function MenuRow({ icon, label, href, last = false }: { icon: IconName; label: string; href: Href; last?: boolean }) {
  return (
    <Pressable
      onPress={() => router.push(href)}
      style={({ pressed }) => [styles.menuRow, !last && styles.divider, pressed && styles.pressed]}
      accessibilityRole="button">
      <View style={styles.menuIcon}>
        <Ionicons name={icon} size={20} color={colors.primary} />
      </View>
      <Text style={styles.menuLabel}>{label}</Text>
      <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  profile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primarySoft,
  },
  avatarText: { fontSize: 20, fontWeight: '700', color: colors.primary },
  profileText: { flex: 1, gap: 2 },
  name: { fontSize: 17, fontWeight: '700', color: colors.text },
  email: { fontSize: 14, color: colors.textSecondary },
  badges: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
  role: { fontSize: 12, fontWeight: '600', color: colors.textTertiary },
  verified: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  verifiedText: { fontSize: 12, fontWeight: '600', color: colors.success },
  menu: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surface,
    paddingHorizontal: 16,
  },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.borderSubtle },
  pressed: { opacity: 0.6 },
  menuIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primarySoft,
  },
  menuLabel: { flex: 1, fontSize: 16, fontWeight: '500', color: colors.text },
  signOut: { marginTop: 'auto' },
});
