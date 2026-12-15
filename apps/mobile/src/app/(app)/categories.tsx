import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CategoryIcon } from '@/components/CategoryIcon';
import { Button } from '@/components/ui/Button';
import { StackHeader } from '@/components/ui/StackHeader';
import { useApiData } from '@/hooks/useApiData';
import { fetchCategories } from '@/lib/catalog';
import { colors } from '@/theme';

/** Every active category, in Admin order. Tapping one lists its services. */
export default function CategoriesScreen() {
  const categories = useApiData(fetchCategories, []);

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <StackHeader title="All categories" />
      {categories.loading && !categories.data ? (
        <ActivityIndicator style={styles.loader} color={colors.primary} />
      ) : categories.error && !categories.data ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{categories.error}</Text>
          <Button title="Try again" variant="outline" onPress={categories.reload} />
        </View>
      ) : (
        <FlatList
          data={categories.data ?? []}
          keyExtractor={(c) => c.id}
          contentContainerStyle={styles.list}
          onRefresh={categories.reload}
          refreshing={categories.loading}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => router.push({ pathname: '/services', params: { category: item.slug } })}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              accessibilityRole="button">
              <View style={styles.icon}>
                <CategoryIcon icon={item.icon} slug={item.slug} size={22} color={colors.primary} />
              </View>
              <View style={styles.body}>
                <Text style={styles.name}>{item.name}</Text>
                {!!item.description && (
                  <Text style={styles.description} numberOfLines={2}>
                    {item.description}
                  </Text>
                )}
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} />
            </Pressable>
          )}
          ListEmptyComponent={<Text style={styles.empty}>No categories yet.</Text>}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f8fafc' },
  list: { padding: 20, gap: 10 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  pressed: { opacity: 0.75 },
  icon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { flex: 1, gap: 2 },
  name: { fontSize: 16, fontWeight: '600', color: colors.text },
  description: { fontSize: 13, lineHeight: 18, color: colors.textSecondary },
  loader: { paddingTop: 32 },
  errorBox: { padding: 20, gap: 12 },
  errorText: { fontSize: 14, color: colors.danger },
  empty: { padding: 20, fontSize: 14, color: colors.textSecondary },
});
