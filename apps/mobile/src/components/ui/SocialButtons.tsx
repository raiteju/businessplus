import { Alert, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { colors } from '@/theme';

/** "or continue with" + Apple / Google. Wired up in the full app build (M4). */
export function SocialButtons({ label = 'or continue with' }: { label?: string }) {
  const notYet = (name: string) =>
    Alert.alert(`${name} sign-in`, `${name} sign-in will work in the installed BusinessPlus app. For now, please use email.`);

  return (
    <View style={styles.wrap}>
      <View style={styles.dividerRow}>
        <View style={styles.line} />
        <Text style={styles.dividerText}>{label}</Text>
        <View style={styles.line} />
      </View>
      <View style={styles.row}>
        <Button title="Apple" variant="dark" onPress={() => notYet('Apple')} style={styles.half} />
        <Button title="Google" variant="outline" onPress={() => notYet('Google')} style={styles.half} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  line: { flex: 1, height: 1, backgroundColor: colors.borderSubtle },
  dividerText: { fontSize: 13, color: colors.textTertiary },
  row: { flexDirection: 'row', gap: 12 },
  half: { flex: 1 },
});
