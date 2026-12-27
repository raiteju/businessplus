import Ionicons from '@expo/vector-icons/Ionicons';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { colors } from '@/theme';

/**
 * Tap-to-call and tap-to-email rows, used for paid-plan contact sharing
 * (customer contact on a lead, provider contact on a quotation).
 * The phone row is hidden when no number was given.
 */
export function ContactLinks({ phone, email }: { phone: string | null; email: string }) {
  const open = (url: string) => {
    Linking.openURL(url).catch(() => Alert.alert('Could not open', 'This device cannot open that link.'));
  };
  return (
    <View style={styles.list}>
      {!!phone && (
        <Pressable
          onPress={() => open(`tel:${phone}`)}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          accessibilityRole="link"
          accessibilityLabel={`Call ${phone}`}>
          <Ionicons name="call-outline" size={18} color={colors.primary} />
          <Text style={styles.link}>{phone}</Text>
        </Pressable>
      )}
      <Pressable
        onPress={() => open(`mailto:${email}`)}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        accessibilityRole="link"
        accessibilityLabel={`Email ${email}`}>
        <Ionicons name="mail-outline" size={18} color={colors.primary} />
        <Text style={styles.link} numberOfLines={1}>
          {email}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  link: { flexShrink: 1, fontSize: 15, fontWeight: '500', color: colors.primary },
  pressed: { opacity: 0.6 },
});
