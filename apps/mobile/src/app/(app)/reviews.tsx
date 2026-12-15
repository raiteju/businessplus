import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { Review, ReviewSortField } from '@businessplus/shared-types';

import { Stars } from '@/components/Stars';
import { Button } from '@/components/ui/Button';
import { FilterChips, type ChipOption } from '@/components/ui/FilterChips';
import { StackHeader } from '@/components/ui/StackHeader';
import { useSession } from '@/context/session';
import { formatDateTime } from '@/lib/labels';
import { fetchProviderReviews } from '@/lib/reviews';
import { colors } from '@/theme';

const PAGE_SIZE = 20;
/** Same sorts as the website's /provider/reviews page. */
const SORTS: ChipOption<ReviewSortField>[] = [
  { value: 'recent', label: 'Recent' },
  { value: 'rating_high', label: 'Highest rated' },
  { value: 'rating_low', label: 'Lowest rated' },
];

export default function ReviewsScreen() {
  const { user } = useSession();
  const [sort, setSort] = useState<ReviewSortField>('recent');
  const [items, setItems] = useState<Review[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const userId = user?.id ?? '';

  const load = useCallback(
    async (s: ReviewSortField, nextPage: number) => {
      if (!userId) return;
      const id = ++requestId.current;
      if (nextPage === 1) setLoading(true);
      else setLoadingMore(true);
      setError(null);
      try {
        const result = await fetchProviderReviews(userId, { sort: s, page: nextPage, pageSize: PAGE_SIZE });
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
    },
    [userId],
  );

  useFocusEffect(
    useCallback(() => {
      void load(sort, 1);
    }, [sort, load]),
  );

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
      <StackHeader title="Reviews" />
      <Text style={styles.subtitle}>
        {loading && items.length === 0 ? 'What customers said about your work.' : `${total} ${total === 1 ? 'review' : 'reviews'}`}
      </Text>

      <FilterChips
        options={SORTS}
        value={sort}
        onChange={(s) => {
          setItems([]);
          setSort(s);
        }}
        accessibilityLabel="Sort reviews"
      />

      {loading && items.length === 0 ? (
        <ActivityIndicator style={styles.loader} color={colors.primary} />
      ) : error && items.length === 0 ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <Button title="Try again" variant="outline" onPress={() => void load(sort, 1)} />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(r) => r.id}
          contentContainerStyle={styles.list}
          refreshing={loading}
          onRefresh={() => void load(sort, 1)}
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (hasMore && !loadingMore && !loading) void load(sort, page + 1);
          }}
          ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.primary} /> : undefined}
          renderItem={({ item }) => <ReviewCard review={item} />}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="star-outline" size={36} color={colors.primary} />
              <Text style={styles.emptyTitle}>No reviews yet</Text>
              <Text style={styles.emptyText}>Customers can review you after you complete a job.</Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

function ReviewCard({ review: r }: { review: Review }) {
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/review/[id]', params: { id: r.id } })}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${r.rating} stars from ${r.customerName}, ${r.serviceName}`}>
      <View style={styles.top}>
        <Stars rating={r.rating} />
        <View style={[styles.pill, r.hasProviderReply ? styles.pillDone : styles.pillTodo]}>
          <Text style={[styles.pillText, r.hasProviderReply ? styles.pillTextDone : styles.pillTextTodo]}>
            {r.hasProviderReply ? 'Replied' : 'Needs reply'}
          </Text>
        </View>
      </View>
      <Text style={styles.service} numberOfLines={2}>
        {r.serviceName}
      </Text>
      {!!r.body?.trim() && (
        <Text style={styles.body} numberOfLines={3}>
          “{r.body.trim()}”
        </Text>
      )}
      <View style={styles.meta}>
        <Text style={styles.metaText} numberOfLines={1}>
          {r.customerName} · {r.refNumber}
        </Text>
        <Text style={styles.metaText}>{formatDateTime(r.createdAt)}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f8fafc' },
  subtitle: { paddingHorizontal: 20, paddingTop: 4, fontSize: 15, color: colors.textSecondary },
  list: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 24, gap: 12 },
  card: {
    gap: 8,
    padding: 14,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  pressed: { opacity: 0.75 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  pill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  pillDone: { backgroundColor: '#dcfce7' },
  pillTodo: { backgroundColor: '#fffbeb' },
  pillText: { fontSize: 12, fontWeight: '600' },
  pillTextDone: { color: colors.success },
  pillTextTodo: { color: '#b45309' },
  service: { fontSize: 16, fontWeight: '600', color: colors.text },
  body: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  meta: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  metaText: { flexShrink: 1, fontSize: 13, color: colors.textTertiary },
  loader: { paddingTop: 32 },
  errorBox: { padding: 20, gap: 12 },
  errorText: { fontSize: 14, color: colors.danger },
  empty: { alignItems: 'center', gap: 8, paddingTop: 32, paddingHorizontal: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: colors.text },
  emptyText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, textAlign: 'center' },
});
