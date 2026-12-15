import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { QuotationProviderRow, QuotationStatus } from '@businessplus/shared-types';

import { Button } from '@/components/ui/Button';
import { FilterChips, type ChipOption } from '@/components/ui/FilterChips';
import { formatMoney } from '@/lib/format';
import { formatDateTime, QUOTATION_STATUS } from '@/lib/labels';
import { fetchProviderQuotations } from '@/lib/provider';
import { colors } from '@/theme';

const PAGE_SIZE = 20;
type Filter = 'all' | QuotationStatus;
/** Same tabs as the website's /provider/quotations page. */
const FILTERS: ChipOption<Filter>[] = [
  { value: 'all', label: 'All' },
  { value: 'submitted', label: 'Submitted' },
  { value: 'viewed', label: 'Viewed' },
  { value: 'shortlisted', label: 'Shortlisted' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'rejected', label: 'Rejected' },
];

export default function QuotationsTab() {
  const [filter, setFilter] = useState<Filter>('all');
  const [items, setItems] = useState<QuotationProviderRow[]>([]);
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
      const result = await fetchProviderQuotations({
        status: f === 'all' ? undefined : f,
        page: nextPage,
        pageSize: PAGE_SIZE,
      });
      if (id !== requestId.current) return;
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
          Quotations
        </Text>
        <Text style={styles.subtitle}>
          {loading && items.length === 0
            ? 'Prices you have sent to customers.'
            : `${total} ${total === 1 ? 'quotation' : 'quotations'}`}
        </Text>
      </View>

      <FilterChips
        options={FILTERS}
        value={filter}
        onChange={(f) => {
          setItems([]);
          setFilter(f);
        }}
        accessibilityLabel="Filter quotations by status"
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
          keyExtractor={(q) => q.id}
          contentContainerStyle={styles.list}
          refreshing={loading}
          onRefresh={() => void load(filter, 1)}
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (hasMore && !loadingMore && !loading) void load(filter, page + 1);
          }}
          ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.primary} /> : undefined}
          renderItem={({ item }) => <QuotationCard quotation={item} />}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="document-text-outline" size={36} color={colors.primary} />
              <Text style={styles.emptyTitle}>{filter === 'all' ? 'No quotations yet' : 'Nothing here'}</Text>
              <Text style={styles.emptyText}>
                {filter === 'all'
                  ? 'Open a lead and send a price — your quotations will appear here.'
                  : 'No quotations match this filter.'}
              </Text>
              {filter === 'all' && <Button title="See leads" onPress={() => router.push('/leads')} />}
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

function QuotationCard({ quotation: q }: { quotation: QuotationProviderRow }) {
  const s = QUOTATION_STATUS[q.status] ?? QUOTATION_STATUS.submitted;
  const sent = formatDateTime(q.submittedAt);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/quotation/[id]', params: { id: q.id } })}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${q.serviceName}, ${formatMoney(q.amount)}, ${s.label}`}>
      <View style={styles.top}>
        <Text style={styles.ref}>{q.refNumber}</Text>
        <View style={[styles.pill, { backgroundColor: s.background }]}>
          <Text style={[styles.pillText, { color: s.color }]}>{s.label}</Text>
        </View>
      </View>
      <Text style={styles.service} numberOfLines={2}>
        {q.serviceName}
      </Text>
      <View style={styles.meta}>
        <Text style={styles.amount}>{formatMoney(q.amount)}</Text>
        <Text style={styles.metaText} numberOfLines={1}>
          {q.customerCityName}
          {sent ? ` · Sent ${sent}` : ''}
        </Text>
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
  card: {
    gap: 6,
    padding: 14,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  pressed: { opacity: 0.75 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  ref: { fontSize: 13, fontWeight: '700', color: colors.textTertiary, letterSpacing: 0.5 },
  pill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  pillText: { fontSize: 12, fontWeight: '600' },
  service: { fontSize: 16, fontWeight: '600', color: colors.text },
  meta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 },
  amount: { fontSize: 15, fontWeight: '700', color: colors.text },
  metaText: { flexShrink: 1, fontSize: 13, color: colors.textSecondary, textAlign: 'right' },
  loader: { paddingTop: 32 },
  errorBox: { padding: 20, gap: 12 },
  errorText: { fontSize: 14, color: colors.danger },
  empty: { alignItems: 'center', gap: 8, paddingTop: 32, paddingHorizontal: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: colors.text },
  emptyText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, textAlign: 'center', marginBottom: 8 },
});
