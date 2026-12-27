import Ionicons from '@expo/vector-icons/Ionicons';
import { router, type Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState, type ComponentProps } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import type { MediaAsset } from '@businessplus/shared-types';

import { ChoiceSheet, LibrarySheet } from '@/components/AttachmentPicker';
import { Avatar } from '@/components/Avatar';
import { websiteUrl } from '@/components/Markdown';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ScreenTitle } from '@/components/ui/ScreenTitle';
import { useSession } from '@/context/session';
import { updateAvatar } from '@/lib/auth';
import { infoHref } from '@/lib/pages';
import { pickPhotos, uploadPhoto, type PhotoSource } from '@/lib/uploads';
import { colors } from '@/theme';

const NO_SELECTION: readonly MediaAsset[] = [];

const ROLE_LABEL = { customer: 'Customer', provider: 'Service provider', admin: 'Admin' } as const;

type IconName = ComponentProps<typeof Ionicons>['name'];

export default function AccountTab() {
  const { user, signOut, updateUser } = useSession();
  const [busy, setBusy] = useState(false);
  const [photoMenu, setPhotoMenu] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [savingPhoto, setSavingPhoto] = useState(false);

  if (!user) return <GuestAccount />;

  const savePhoto = async (publicId: string | null) => {
    setSavingPhoto(true);
    try {
      updateUser(await updateAvatar(publicId));
    } catch (err) {
      Alert.alert('Photo not saved', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setSavingPhoto(false);
    }
  };

  const fromPhone = async (source: PhotoSource) => {
    try {
      const [picked] = await pickPhotos(source, 1);
      if (!picked) return;
      setSavingPhoto(true);
      const asset = await uploadPhoto(picked);
      await savePhoto(asset.publicId);
    } catch (err) {
      setSavingPhoto(false);
      Alert.alert('Photo not saved', err instanceof Error ? err.message : 'Please try again.');
    }
  };

  // The menu closes first; the picker or sheet opens once it has gone.
  const choose = (action: () => void) => {
    setPhotoMenu(false);
    setTimeout(action, 350);
  };

  const confirmRemove = () => {
    Alert.alert('Remove profile photo?', 'Your initials will be shown instead.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void savePhoto(null) },
    ]);
  };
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
        <Pressable
          onPress={() => setPhotoMenu(true)}
          disabled={savingPhoto}
          style={({ pressed }) => pressed && styles.pressed}
          accessibilityRole="button"
          accessibilityLabel="Change profile photo">
          <Avatar name={user.name} avatarUrl={user.avatarUrl} size={64} />
          {savingPhoto ? (
            <View style={styles.avatarBusy}>
              <ActivityIndicator color={colors.white} />
            </View>
          ) : (
            <View style={styles.cameraBadge}>
              <Ionicons name="camera" size={13} color={colors.white} />
            </View>
          )}
        </Pressable>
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
        <MenuRow icon="person-outline" label="Your name" href="/edit-name" />
        <MenuRow icon="call-outline" label="Phone number" href="/edit-phone" />
        <MenuRow icon="images-outline" label="My uploads" href="/uploads" />
        {isCustomer && <MenuRow icon="location-outline" label="Saved addresses" href="/addresses" />}
        {user.role === 'provider' && (
          <>
            <MenuRow icon="briefcase-outline" label="Business profile" href="/business-profile" />
            <MenuRow icon="star-outline" label="Reviews" href="/reviews" />
            <MenuRow icon="card-outline" label="Plan" href="/plan" />
            <MenuRow icon="receipt-outline" label="Payment history" href="/orders" />
          </>
        )}
        <MenuRow icon="lock-closed-outline" label="Change password" href="/change-password" last />
      </View>

      <HelpSection />

      <Button title="Sign out" variant="outline" loading={busy} style={styles.signOut} onPress={confirmSignOut} />

      <ChoiceSheet
        visible={photoMenu}
        title="Profile photo"
        onClose={() => setPhotoMenu(false)}
        options={[
          { label: 'Take photo', onPress: () => choose(() => void fromPhone('camera')) },
          { label: 'Choose from phone', onPress: () => choose(() => void fromPhone('library')) },
          { label: 'From my uploads', onPress: () => choose(() => setLibraryOpen(true)) },
          ...(user.avatarUrl ? [{ label: 'Remove photo', destructive: true, onPress: () => choose(confirmRemove) }] : []),
        ]}
      />
      <LibrarySheet
        visible={libraryOpen}
        selected={NO_SELECTION}
        max={1}
        onClose={() => setLibraryOpen(false)}
        onDone={(picked) => {
          setLibraryOpen(false);
          if (picked[0]) void savePhoto(picked[0].publicId);
        }}
      />
    </Screen>
  );
}

/** What a guest (browsing without an account) sees on the Account tab. */
function GuestAccount() {
  return (
    <Screen edges={['top']} background="#f8fafc">
      <ScreenTitle title="Account" />
      <View style={styles.guest}>
        <View style={styles.guestIcon}>
          <Ionicons name="person-outline" size={28} color={colors.primary} />
        </View>
        <Text style={styles.guestTitle}>You’re browsing as a guest</Text>
        <Text style={styles.guestText}>
          Create a free account or sign in to request quotations, compare providers and track your jobs.
        </Text>
        <View style={styles.guestButtons}>
          <Button title="Create account" onPress={() => router.push('/sign-up')} />
          <Button title="Sign in" variant="outline" onPress={() => router.push('/sign-in')} />
        </View>
      </View>
      <HelpSection />
    </Screen>
  );
}

function HelpSection() {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>Help & legal</Text>
      <View style={styles.menu}>
        <MenuRow icon="bulb-outline" label="Tips & guides" url={websiteUrl('blog')} />
        <MenuRow icon="help-buoy-outline" label="Help desk" href={infoHref('help')} />
        <MenuRow icon="chatbubbles-outline" label="FAQ" href={infoHref('faq')} />
        <MenuRow icon="mail-outline" label="Contact us" href={infoHref('contact')} />
        <MenuRow icon="information-circle-outline" label="About BusinessPlus" href={infoHref('about')} />
        <MenuRow icon="document-text-outline" label="Terms of use" href={infoHref('legal/terms')} />
        <MenuRow icon="shield-checkmark-outline" label="Privacy policy" href={infoHref('legal/privacy')} last />
      </View>
    </View>
  );
}

/** A menu row that opens an app screen (`href`) or a website page (`url`, shown in the in-app browser). */
function MenuRow({
  icon,
  label,
  href,
  url,
  last = false,
}: {
  icon: IconName;
  label: string;
  href?: Href;
  url?: string;
  last?: boolean;
}) {
  const open = () => {
    if (url) void WebBrowser.openBrowserAsync(url);
    else if (href) router.push(href);
  };
  return (
    <Pressable
      onPress={open}
      style={({ pressed }) => [styles.menuRow, !last && styles.divider, pressed && styles.pressed]}
      accessibilityRole="button">
      <View style={styles.menuIcon}>
        <Ionicons name={icon} size={20} color={colors.primary} />
      </View>
      <Text style={styles.menuLabel}>{label}</Text>
      <Ionicons name={url ? 'open-outline' : 'chevron-forward'} size={18} color={colors.textTertiary} />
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
  cameraBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    borderWidth: 2,
    borderColor: colors.surface,
  },
  avatarBusy: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(17, 24, 39, 0.45)',
  },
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
  section: { gap: 8 },
  guest: {
    alignItems: 'center',
    gap: 10,
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
  guestIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primarySoft,
  },
  guestTitle: { fontSize: 18, fontWeight: '700', color: colors.text, textAlign: 'center' },
  guestText: { fontSize: 15, lineHeight: 22, color: colors.textSecondary, textAlign: 'center' },
  guestButtons: { alignSelf: 'stretch', gap: 10, marginTop: 6 },
  sectionTitle: { fontSize: 13, fontWeight: '600', color: colors.textTertiary, textTransform: 'uppercase', paddingHorizontal: 4 },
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
