import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { colors } from '@/theme';

/**
 * Covers the screen while it reloads for a new city, like the website's
 * "Switching city…" state, so old results are never mistaken for the new
 * city's. Touches are blocked until it goes away.
 */
export function SwitchingOverlay({ label }: { label: string }) {
  return (
    <View style={styles.cover} accessibilityViewIsModal accessibilityLiveRegion="polite">
      <View style={styles.card} accessible accessibilityRole="progressbar" accessibilityLabel={label}>
        <ActivityIndicator color={colors.primary} />
        <Text style={styles.text}>{label}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  cover: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(248, 250, 252, 0.75)',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 16,
    paddingHorizontal: 20,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    shadowColor: '#0f172a',
    shadowOpacity: 0.12,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  text: { fontSize: 15, fontWeight: '600', color: colors.text },
});
