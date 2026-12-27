import { Redirect, Stack, useSegments } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/Button';
import { useSession } from '@/context/session';
import { colors } from '@/theme';

/**
 * Screens a guest may open while browsing without an account — the same
 * public pages a visitor can see on the website. Everything else needs an
 * account, so a guest who reaches it is sent to Sign in.
 */
const GUEST_SCREENS = new Set(['categories', 'services', 'service', 'providers', 'city-picker']);
const GUEST_TABS = new Set([undefined, 'index', 'account']);

/** Screens for signed-in users (and guests browsing services). Other visitors are sent to Welcome. */
export default function AppLayout() {
  const { state, retry, guest } = useSession();
  const segments = useSegments() as string[];

  if (state.status === 'loading') return null;
  if (state.status === 'offline') {
    return (
      <SafeAreaView style={styles.offline}>
        <View style={styles.offlineBody}>
          <Text style={styles.title}>You’re offline</Text>
          <Text style={styles.text}>We couldn’t reach BusinessPlus. Check your connection and try again.</Text>
          <Button title="Try again" onPress={retry} />
        </View>
      </SafeAreaView>
    );
  }
  if (state.status === 'signedOut') {
    if (!guest) return <Redirect href="/welcome" />;
    // Only screens of this group are checked: Sign in and the info pages
    // live outside it and open on top of it.
    if (segments[0] === '(app)') {
      const screen = segments[1];
      const allowed = screen === '(tabs)' ? GUEST_TABS.has(segments[2]) : screen === undefined || GUEST_SCREENS.has(screen);
      if (!allowed) return <Redirect href="/sign-in" />;
    }
  }
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="city-picker" options={{ presentation: 'modal' }} />
    </Stack>
  );
}

const styles = StyleSheet.create({
  offline: { flex: 1, backgroundColor: colors.surface },
  offlineBody: { flex: 1, justifyContent: 'center', padding: 24, gap: 16 },
  title: { fontSize: 24, fontWeight: '700', color: colors.text },
  text: { fontSize: 15, lineHeight: 22, color: colors.textSecondary },
});
