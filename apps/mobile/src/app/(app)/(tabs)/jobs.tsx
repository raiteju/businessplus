import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { QuoteRequestStatus, QuoteRequestSummary } from '@businessplus/shared-types';

import { StatusPill } from '@/components/StatusPill';
import { Button } from '@/components/ui/Button';
import { FilterChips, type ChipOption } from '@/components/ui/FilterChips';
import { ApiError } from '@/lib/api';
import { fetchQuoteRequests } from '@/lib/jobs';
import { formatDateTime } from '@/lib/labels';
import { colors } from '@/theme';

const PAGE_SIZE = 20;
type Filter = 'all' | QuoteRequestStatus;
const FILTERS: ChipOption<Filter>[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'in_review', label: 'In Review' },
  { value: 'awarded', label: 'Awarded' },
  { value: 'completed', label: 'Completed' },
];

/** All of the customer's quote requests — the app version of the website's "All Jobs". */
export default function JobsTab() {
  const [filter, setFilter] = useState<Filter>('all');
  const [items, setItems] = useState<QuoteRequestSummary[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async (f: Filter, nextPage: number) => {
    const status = f === 'all' ? undefined : f;
    const id = ++requestId.current;
    if (nextPage === 1) setLoading(true);
    else setLoadingMore(true);
    setError(null);
    try {
      const result = await fetchQuoteRequests({ status, page: nextPage, pageSize: PAGE_SIZE });
      if (id !== requestId.current) return; // a newer filter was chosen meanwhile
      setItems((prev) => (nextPage === 1 ? result.items.slice() : [...prev, ...result.items]));
      setPage(nextPage);
      setHasMore(result.hasNextPage);
    } catch (err) {
      if (id !== requestId.current) return;
      setError(err instanceof ApiError || err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      if (id === requestId.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  // Reload whenever the tab is shown, so new quotations and statuses appear.
  useFocusEffect(
    useCallback(() => {
      void load(filter, 1);
    }, [filter, load]),
  );

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">
          My jobs
        </Text>
        <Text style={styles.subtitle}>Your requests and the quotations you receive.</Text>
      </View>

      <FilterChips
        options={FILTERS}
        value={filter}
        onChange={(f) => {
          // Clear the old list so results from the previous filter never show under the new one.
          setItems([]);
          setFilter(f);
        }}
        accessibilityLabel="Filter jobs by status"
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
          keyExtractor={(j) => j.id}
          contentContainerStyle={styles.list}
          refreshing={loading}
          onRefresh={() => void load(filter, 1)}
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (hasMore && !loadingMore && !loading) void load(filter, page + 1);
          }}
          ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.primary} /> : undefined}
          renderItem={({ item }) => <JobRow job={item} />}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="briefcase-outline" size={36} color={colors.primary} />
              <Text style={styles.emptyTitle}>No jobs yet</Text>
              <Text style={styles.emptyText}>Request a quote for a service and your jobs will appear here.</Text>
              <Button title="Find a service" onPress={() => router.push('/services')} />
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

function JobRow({ job }: { job: QuoteRequestSummary }) {
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/job/[id]', params: { id: job.id } })}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      accessibilityRole="button">
      <View style={styles.rowTop}>
        <Text style={styles.ref}>{job.refNumber}</Text>
        <StatusPill status={job.status} />
      </View>
      <Text style={styles.jobTitle} numberOfLines={2}>
        {job.title}
      </Text>
      <View style={styles.rowMeta}>
        <Text style={styles.meta}>
          {job.itemCount} {job.itemCount === 1 ? 'service' : 'services'} · {job.totalQuotationCount}{' '}
          {job.totalQuotationCount === 1 ? 'quotation' : 'quotations'}
        </Text>
        <Text style={styles.meta}>{formatDateTime(job.createdAt)}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f8fafc' },
  header: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 4, gap: 6 },
  title: { fontSize: 30, fontWeight: '700', color: colors.text, letterSpacing: -0.5 },
  subtitle: { fontSize: 15, color: colors.textSecondary },
  list: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 24, gap: 12 },
  row: {
    gap: 8,
    padding: 14,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  pressed: { opacity: 0.75 },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  ref: { fontSize: 13, fontWeight: '700', color: colors.textTertiary, letterSpacing: 0.5 },
  jobTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
  rowMeta: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  meta: { fontSize: 13, color: colors.textSecondary },
  loader: { paddingTop: 32 },
  errorBox: { padding: 20, gap: 12 },
  errorText: { fontSize: 14, color: colors.danger },
  empty: { alignItems: 'center', gap: 8, paddingTop: 32 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: colors.text },
  emptyText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, textAlign: 'center', marginBottom: 8 },
});
