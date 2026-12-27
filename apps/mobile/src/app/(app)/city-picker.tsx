import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { City, Country } from '@businessplus/shared-types';

import { Button } from '@/components/ui/Button';
import { useCity } from '@/context/city';
import { useApiData } from '@/hooks/useApiData';
import { fetchCities, fetchCountries } from '@/lib/geo';
import { colors } from '@/theme';

/** Choose the city to browse services in (same lists as the website's city picker). */
export default function CityPickerScreen() {
  const { city, setCity } = useCity();
  const [countryCode, setCountryCode] = useState(city.countryCode);
  const [choosingCountry, setChoosingCountry] = useState(false);
  const [query, setQuery] = useState('');

  const countries = useApiData(fetchCountries, []);
  // Tagged with the country it was loaded for, so the old country's cities
  // are never shown under the new country's heading while loading.
  const cities = useApiData(async () => ({ code: countryCode, items: await fetchCities(countryCode) }), [countryCode]);
  const citiesReady = cities.data?.code === countryCode;

  const country = countries.data?.find((c) => c.code === countryCode) ?? null;
  const q = query.trim().toLowerCase();

  const visibleCities = useMemo(
    () => (citiesReady ? (cities.data?.items ?? []) : []).filter((c) => !q || c.name.toLowerCase().includes(q)),
    [cities.data, citiesReady, q],
  );
  const visibleCountries = useMemo(
    () => (countries.data ?? []).filter((c) => !q || c.name.toLowerCase().includes(q)),
    [countries.data, q],
  );

  const pickCity = (c: City) => {
    setCity({ slug: c.slug, name: c.name, countryCode });
    router.back();
  };

  const pickCountry = (c: Country) => {
    setCountryCode(c.code);
    setChoosingCountry(false);
    setQuery('');
  };

  const loadingList = choosingCountry ? countries.loading && !countries.data : !citiesReady && cities.loading;
  const listError = choosingCountry ? (countries.data ? null : countries.error) : citiesReady ? null : cities.error;
  const retryList = choosingCountry ? countries.reload : cities.reload;

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
      <View style={styles.header}>
        {choosingCountry ? (
          <Pressable onPress={() => setChoosingCountry(false)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={24} color={colors.text} />
          </Pressable>
        ) : (
          <View style={styles.headerSpacer} />
        )}
        <Text style={styles.title} accessibilityRole="header">
          {choosingCountry ? 'Choose country' : 'Choose your city'}
        </Text>
        <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
          <Ionicons name="close" size={24} color={colors.text} />
        </Pressable>
      </View>

      <View style={styles.searchWrap}>
        <Ionicons name="search" size={18} color={colors.textTertiary} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={choosingCountry ? 'Search countries' : 'Search cities'}
          placeholderTextColor={colors.textTertiary}
          style={styles.searchInput}
          autoCorrect={false}
          clearButtonMode="while-editing"
        />
      </View>

      {!choosingCountry && (
        <View style={styles.countryRow}>
          <Text style={styles.countryLabel}>Cities in {country?.name ?? countryCode}</Text>
          <Pressable onPress={() => { setChoosingCountry(true); setQuery(''); }} hitSlop={8} accessibilityRole="button">
            <Text style={styles.link}>Change country</Text>
          </Pressable>
        </View>
      )}

      {loadingList ? (
        <View style={styles.loading} accessibilityLiveRegion="polite">
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.loadingText}>
            {choosingCountry ? 'Loading countries…' : `Loading cities in ${country?.name ?? countryCode}…`}
          </Text>
        </View>
      ) : listError ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{listError}</Text>
          <Button title="Try again" variant="outline" onPress={retryList} />
        </View>
      ) : choosingCountry ? (
        <FlatList
          data={visibleCountries}
          keyExtractor={(c) => c.id}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => (
            <Row label={item.name} selected={item.code === countryCode} onPress={() => pickCountry(item)} />
          )}
          ListEmptyComponent={<Text style={styles.empty}>No countries match “{query}”.</Text>}
        />
      ) : (
        <FlatList
          data={visibleCities}
          keyExtractor={(c) => c.id}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => (
            <Row label={item.name} selected={item.slug === city.slug} onPress={() => pickCity(item)} />
          )}
          ListEmptyComponent={
            <Text style={styles.empty}>{q ? `No cities match “${query}”.` : 'No cities available in this country yet.'}</Text>
          }
        />
      )}
    </SafeAreaView>
  );
}

function Row({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      accessibilityRole="button"
      accessibilityState={{ selected }}>
      <Text style={[styles.rowText, selected && styles.rowTextSelected]}>{label}</Text>
      {selected && <Ionicons name="checkmark" size={20} color={colors.primary} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  headerSpacer: { width: 24 },
  title: { fontSize: 17, fontWeight: '700', color: colors.text },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 20,
    height: 48,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: colors.surfaceSubtle,
  },
  searchInput: { flex: 1, fontSize: 16, color: colors.text },
  countryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 8,
  },
  countryLabel: { fontSize: 13, fontWeight: '600', color: colors.textTertiary, textTransform: 'uppercase' },
  link: { fontSize: 14, fontWeight: '600', color: colors.primary },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 52,
    paddingHorizontal: 20,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  rowPressed: { backgroundColor: colors.surfaceSubtle },
  rowText: { fontSize: 16, color: colors.text },
  rowTextSelected: { fontWeight: '600', color: colors.primary },
  loading: { alignItems: 'center', gap: 10, paddingTop: 32 },
  loadingText: { fontSize: 14, color: colors.textSecondary },
  errorBox: { padding: 20, gap: 12 },
  errorText: { fontSize: 14, color: colors.danger },
  empty: { padding: 20, fontSize: 14, color: colors.textSecondary },
});
