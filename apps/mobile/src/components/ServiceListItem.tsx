import Ionicons from '@expo/vector-icons/Ionicons';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import type { ServiceCardData } from '@businessplus/shared-types';

import { serviceMeta } from '@/lib/catalog';
import { colors } from '@/theme';

/** One service in a list (search results, category). */
export function ServiceListItem({ service, onPress }: { service: ServiceCardData; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${service.name}. ${serviceMeta(service)}`}>
      {service.thumbnailUrl ? (
        <Image source={{ uri: service.thumbnailUrl }} style={styles.thumb} resizeMode="cover" />
      ) : (
        <View style={[styles.thumb, styles.thumbEmpty]}>
          <Ionicons name="image-outline" size={22} color={colors.primary} />
        </View>
      )}
      <View style={styles.body}>
        <Text style={styles.category} numberOfLines={1}>
          {service.categoryName}
        </Text>
        <Text style={styles.name} numberOfLines={1}>
          {service.name}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {serviceMeta(service)}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  pressed: { opacity: 0.75 },
  thumb: { width: 64, height: 64, borderRadius: 12 },
  thumbEmpty: { backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, gap: 2 },
  category: { fontSize: 12, fontWeight: '600', color: colors.primary, textTransform: 'uppercase' },
  name: { fontSize: 16, fontWeight: '600', color: colors.text },
  meta: { fontSize: 13, color: colors.textSecondary },
});
