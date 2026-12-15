import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ServiceListItem } from '@/components/ServiceListItem';
import { BackButton } from '@/components/ui/BackButton';
import { Button } from '@/components/ui/Button';
import { useCity } from '@/context/city';
import { useApiData } from '@/hooks/useApiData';
import { fetchCategories, fetchServicesForCity, matchesQuery } from '@/lib/catalog';
import { colors } from '@/theme';

/**
 * Search and browse services in the selected city — the app version of the
 * website's /catalog page. Opened from Home search, a category, or "See all".
 * Params: q (search text), category (slug), focus=1 (open the keyboard).
 */
export default function ServicesScreen() {
  const params = useLocalSearchParams<{ q?: string; category?: string; focus?: string }>();
  const { city } = useCity();
  const [query, setQuery] = useState(params.q ?? '');
  const [category, setCategory] = useState(params.category ?? '');

  const services = useApiData(() => fetchServicesForCity(city.slug), [city.slug]);
  const categories = useApiData(fetchCategories, []);

  const results = useMemo(
    () =>
      (services.data ?? []).filter(
        (s) => (!category || s.categorySlug === category) && matchesQuery(s, query),
      ),
    [services.data, category, query],
  );

  const summary = query.trim()
    ? `${results.length} result${results.length === 1 ? '' : 's'} for “${query.trim()}” in ${city.name}`
    : `${results.length} service${results.length === 1 ? '' : 's'} in ${city.name}`;

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <View style={styles.top}>
        <BackButton fallback="/" />
        <View style={styles.search}>
          <Ionicons name="search" size={18} color={colors.textTertiary} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search services"
            placeholderTextColor={colors.textTertiary}
            style={styles.searchInput}
            autoFocus={params.focus === '1'}
            autoCorrect={false}
            returnKeyType="search"
            clearButtonMode="while-editing"
            accessibilityLabel="Search services"
          />
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.chipsScroll}
        contentContainerStyle={styles.chips}
        keyboardShouldPersistTaps="handled">
        <Chip label="All" selected={!category} onPress={() => setCategory('')} />
        {(categories.data ?? []).map((c) => (
          <Chip key={c.id} label={c.name} selected={category === c.slug} onPress={() => setCategory(c.slug)} />
        ))}
      </ScrollView>

      {services.loading && !services.data ? (
        <ActivityIndicator style={styles.loader} color={colors.primary} />
      ) : services.error && !services.data ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{services.error}</Text>
          <Button title="Try again" variant="outline" onPress={services.reload} />
        </View>
      ) : (
        <FlatList
          data={results}
          keyExtractor={(s) => s.id}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          onRefresh={services.reload}
          refreshing={services.loading}
          ListHeaderComponent={<Text style={styles.summary}>{summary}</Text>}
          renderItem={({ item }) => (
            <ServiceListItem
              service={item}
              onPress={() => router.push({ pathname: '/service/[slug]', params: { slug: item.slug } })}
            />
          )}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>No services found</Text>
              <Text style={styles.emptyText}>Try a different search, pick another category, or change your city.</Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.chip, selected && styles.chipSelected]}
      accessibilityRole="button"
      accessibilityState={{ selected }}>
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f8fafc' },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingTop: 8 },
  search: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 48,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  searchInput: { flex: 1, fontSize: 16, color: colors.text },
  chipsScroll: { flexGrow: 0 },
  chips: { gap: 8, paddingHorizontal: 20, paddingVertical: 14 },
  chip: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 14, fontWeight: '600', color: colors.label },
  chipTextSelected: { color: colors.white },
  list: { paddingHorizontal: 20, paddingBottom: 32, gap: 10 },
  summary: { fontSize: 13, color: colors.textTertiary, marginBottom: 2 },
  loader: { paddingTop: 32 },
  errorBox: { padding: 20, gap: 12 },
  errorText: { fontSize: 14, color: colors.danger },
  emptyBox: { paddingVertical: 32, gap: 6, alignItems: 'center' },
  emptyTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
  emptyText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, textAlign: 'center' },
});
