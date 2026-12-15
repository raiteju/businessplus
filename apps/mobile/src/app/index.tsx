import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiError, fetchHealth, type HealthInfo } from '@/lib/api';
import { API_ORIGIN } from '@/lib/config';

type CheckState =
  | { kind: 'loading' }
  | { kind: 'ok'; info: HealthInfo; ms: number }
  | { kind: 'error'; message: string };

/**
 * Temporary start screen (M1): confirms the phone can reach the API.
 * It will be replaced by the real home screen.
 */
export default function HomeScreen() {
  const [state, setState] = useState<CheckState>({ kind: 'loading' });

  const runCheck = useCallback(async () => {
    setState({ kind: 'loading' });
    const started = Date.now();
    try {
      const info = await fetchHealth();
      setState({ kind: 'ok', info, ms: Date.now() - started });
    } catch (err) {
      const message = err instanceof ApiError || err instanceof Error ? err.message : 'Unknown error';
      setState({ kind: 'error', message });
    }
  }, []);

  useEffect(() => {
    void runCheck();
  }, [runCheck]);

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.content}>
        <Text style={styles.brand}>BusinessPlus</Text>
        <Text style={styles.subtitle}>Mobile app · connection check</Text>

        <View style={styles.card}>
          <Text style={styles.label}>API address</Text>
          <Text style={styles.value} selectable>
            {API_ORIGIN || 'Not set'}
          </Text>

          <View style={styles.divider} />

          {state.kind === 'loading' && (
            <View style={styles.row}>
              <ActivityIndicator />
              <Text style={styles.value}>Checking…</Text>
            </View>
          )}

          {state.kind === 'ok' && (
            <>
              <Text style={[styles.status, styles.ok]}>● Connected</Text>
              <Text style={styles.detail}>
                Server {state.info.version} · {state.info.env} · {state.ms} ms
              </Text>
            </>
          )}

          {state.kind === 'error' && (
            <>
              <Text style={[styles.status, styles.error]}>● Not connected</Text>
              <Text style={styles.detail}>{state.message}</Text>
            </>
          )}
        </View>

        <Pressable
          onPress={() => void runCheck()}
          style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
          accessibilityRole="button">
          <Text style={styles.buttonText}>Check again</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F6F7F9' },
  content: { flex: 1, justifyContent: 'center', paddingHorizontal: 24, gap: 16 },
  brand: { fontSize: 32, fontWeight: '700', color: '#111827', textAlign: 'center' },
  subtitle: { fontSize: 15, color: '#6B7280', textAlign: 'center', marginBottom: 8 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    gap: 6,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  label: { fontSize: 13, color: '#6B7280' },
  value: { fontSize: 15, color: '#111827' },
  divider: { height: 1, backgroundColor: '#E5E7EB', marginVertical: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  status: { fontSize: 17, fontWeight: '600' },
  ok: { color: '#15803D' },
  error: { color: '#B91C1C' },
  detail: { fontSize: 14, color: '#4B5563' },
  button: {
    backgroundColor: '#111827',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  buttonPressed: { opacity: 0.8 },
  buttonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
});
