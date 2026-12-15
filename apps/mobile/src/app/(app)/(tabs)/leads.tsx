import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { LeadState, ProviderLeadView } from '@businessplus/shared-types';

import { LeadCard } from '@/components/provider/LeadCard';
import { Button } from '@/components/ui/Button';
import { FilterChips, type ChipOption } from '@/components/ui/FilterChips';
import { fetchProviderLeads } from '@/lib/provider';
import { colors } from '@/theme';

const PAGE_SIZE = 20;
type Filter = 'all' | LeadState;
/** Same tabs as the website's /provider/leads page. */
const FILTERS: ChipOption<Filter>[] = [
  { value: 'all', label: 'All' },
  { value: 'assigned', label: 'New' },
  { value: 'viewed', label: 'Viewed' },
  { value: 'quoted', label: 'Quoted' },
  { value: 'won', label: 'Won' },
  { value: 'lost', label: 'Lost' },
];

export default function LeadsTab() {
  const [filter, setFilter] = useState<Filter>('all');
  const [items, setItems] = useState<ProviderLeadView[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async (f: Filter, nextPage: number) => {
    const id = ++requestId.current;
    if (nextPage === 1) setLoading(true);
    else setLoadingMore(true);
    setError(null);
    try {
      const result = await fetchProviderLeads({
        state: f === 'all' ? undefined : f,
        page: nextPage,
        pageSize: PAGE_SIZE,
      });
      if (id !== requestId.current) return; // a newer filter was chosen meanwhile
      setItems((prev) => (nextPage === 1 ? result.items.slice() : [...prev, ...result.items]));
      setPage(nextPage);
      setHasMore(result.hasNextPage);
      setTotal(result.totalItems);
    } catch (err) {
      if (id !== requestId.current) return;
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      if (id === requestId.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load(filter, 1);
    }, [filter, load]),
  );

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">
          Leads
        </Text>
        <Text style={styles.subtitle}>
          {loading && items.length === 0
            ? 'Customer requests matched to you.'
            : `${total} ${total === 1 ? 'lead' : 'leads'}`}
        </Text>
      </View>

      <FilterChips
        options={FILTERS}
        value={filter}
        onChange={(f) => {
          setItems([]);
          setFilter(f);
        }}
        accessibilityLabel="Filter leads by state"
      />

      {loading && items.length === 0 ? (
        <ActivityIndicator style={styles.loader} color={colors.primary} />
      ) : error && items.length === 0 ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <Button title="Try again" variant="outline" onPress={() => void load(filter, 1)} />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(l) => l.leadAssignmentId}
          contentContainerStyle={styles.list}
          refreshing={loading}
          onRefresh={() => void load(filter, 1)}
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (hasMore && !loadingMore && !loading) void load(filter, page + 1);
          }}
          ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.primary} /> : undefined}
          renderItem={({ item }) => (
            <LeadCard
              lead={item}
              onPress={() => router.push({ pathname: '/lead/[id]', params: { id: item.leadAssignmentId } })}
            />
          )}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="file-tray-outline" size={36} color={colors.primary} />
              <Text style={styles.emptyTitle}>{filter === 'all' ? 'No leads yet' : 'No leads here'}</Text>
              <Text style={styles.emptyText}>
                {filter === 'all'
                  ? 'Leads arrive when a customer in your service area requests what you offer.'
                  : 'No leads match this filter.'}
              </Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f8fafc' },
  header: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 4, gap: 6 },
  title: { fontSize: 30, fontWeight: '700', color: colors.text, letterSpacing: -0.5 },
  subtitle: { fontSize: 15, color: colors.textSecondary },
  list: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 24, gap: 12 },
  loader: { paddingTop: 32 },
  errorBox: { padding: 20, gap: 12 },
  errorText: { fontSize: 14, color: colors.danger },
  empty: { alignItems: 'center', gap: 8, paddingTop: 32, paddingHorizontal: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: colors.text },
  emptyText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, textAlign: 'center' },
});
