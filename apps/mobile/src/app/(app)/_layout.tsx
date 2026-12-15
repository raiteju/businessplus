import { Redirect, Stack } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/Button';
import { useSession } from '@/context/session';
import { colors } from '@/theme';

/** Screens for signed-in users. Signed-out users are sent to Welcome. */
export default function AppLayout() {
  const { state, retry } = useSession();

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
  if (state.status === 'signedOut') return <Redirect href="/welcome" />;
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
