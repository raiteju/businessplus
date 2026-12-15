import { StyleSheet, Text, View } from 'react-native';

import { BackButton } from '@/components/ui/BackButton';
import { colors } from '@/theme';

/** Back button + title for screens opened on top of the tabs. */
export function StackHeader({ title }: { title: string }) {
  return (
    <View style={styles.row}>
      <BackButton fallback="/" />
      <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.spacer} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 8 },
  title: { flex: 1, fontSize: 18, fontWeight: '700', color: colors.text, textAlign: 'center' },
  spacer: { width: 44 },
});
