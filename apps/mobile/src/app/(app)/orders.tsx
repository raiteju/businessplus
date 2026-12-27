import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Order } from '@businessplus/shared-types';

import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { useApiData } from '@/hooks/useApiData';
import { formatMoney } from '@/lib/format';
import { formatDateTime } from '@/lib/labels';
import { fetchOrders, ORDER_KIND, ORDER_STATUS, ORDERS_PAGE_SIZE, orderRef } from '@/lib/payments';
import { colors } from '@/theme';

function describeItems(order: Order): string {
  const first = order.items[0];
  if (!first) return 'No items';
  return order.items.length === 1 ? first.description : `${first.description} + ${order.items.length - 1} more`;
}

/** The app version of the website's /account/orders page (payment history). */
export default function OrdersScreen() {
  const load = useCallback(() => fetchOrders(1), []);
  const first = useApiData(load, [load]);
  const [more, setMore] = useState<Order[]>([]);
  const [page, setPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);

  // A fresh first page replaces anything loaded before.
  useEffect(() => {
    setMore([]);
    setPage(1);
  }, [first.data]);

  const total = first.data?.totalItems ?? 0;
  const items = [...(first.data?.items ?? []), ...more];
  const hasMore = items.length < total;

  const loadMore = async () => {
    if (loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const next = await fetchOrders(page + 1);
      const seen = new Set(items.map((o) => o.id));
      setMore((m) => [...m, ...next.items.filter((o) => !seen.has(o.id))]);
      setPage((p) => p + 1);
    } catch (err) {
      setMoreError(err instanceof Error ? err.message : 'Could not load more orders.');
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <Screen background="#f8fafc">
      <StackHeader title="Payment history" />

      {!first.data ? (
        first.loading ? (
          <ActivityIndicator style={styles.loader} color={colors.primary} />
        ) : (
          <View style={styles.block}>
            <FormError message={first.error ?? 'Could not load your orders.'} />
            <Button title="Try again" variant="outline" onPress={first.reload} />
          </View>
        )
      ) : items.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="receipt-outline" size={40} color={colors.textTertiary} />
          <Text style={styles.emptyTitle}>No orders yet</Text>
          <Text style={styles.emptyText}>When you buy credits or start a subscription, your receipt will appear here.</Text>
        </View>
      ) : (
        <View style={styles.block}>
          <Text style={styles.summary}>
            {total.toLocaleString('en-US')} {total === 1 ? 'order' : 'orders'} on record
          </Text>
          <View style={styles.list}>
            {items.map((order, i) => {
              const s = ORDER_STATUS[order.status] ?? ORDER_STATUS.pending;
              return (
                <Pressable
                  key={order.id}
                  onPress={() => router.push({ pathname: '/order/[id]', params: { id: order.id } })}
                  style={({ pressed }) => [styles.row, i > 0 && styles.divider, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel={`Order ${orderRef(order.id)}, ${formatMoney(order.total)}, ${s.label}`}>
                  <View style={styles.info}>
                    <View style={styles.titleLine}>
                      <Text style={styles.ref}>{orderRef(order.id)}</Text>
                      <Text style={styles.kind}>{ORDER_KIND[order.kind] ?? order.kind}</Text>
                    </View>
                    <Text style={styles.description} numberOfLines={2}>
                      {describeItems(order)}
                    </Text>
                    <Text style={styles.date}>{formatDateTime(order.createdAt)}</Text>
                  </View>
                  <View style={styles.side}>
                    <Text style={styles.amount}>{formatMoney(order.total)}</Text>
                    <View style={[styles.pill, { backgroundColor: s.background }]}>
                      <Text style={[styles.pillText, { color: s.color }]}>{s.label}</Text>
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>
          <FormError message={moreError} />
          {hasMore && (
            <Button
              title={`Show more (${Math.min(ORDERS_PAGE_SIZE, total - items.length)})`}
              variant="outline"
              loading={loadingMore}
              onPress={() => void loadMore()}
            />
          )}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  loader: { paddingTop: 32 },
  block: { gap: 12 },
  empty: { alignItems: 'center', gap: 10, paddingTop: 40 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: colors.text },
  emptyText: { fontSize: 15, lineHeight: 22, color: colors.textSecondary, textAlign: 'center' },
  summary: { fontSize: 14, color: colors.textSecondary },
  list: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surface,
    paddingHorizontal: 16,
  },
  row: { flexDirection: 'row', gap: 12, paddingVertical: 14 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle },
  pressed: { opacity: 0.6 },
  info: { flex: 1, gap: 3 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  ref: { fontSize: 15, fontWeight: '700', color: colors.text },
  kind: { fontSize: 13, color: colors.textTertiary },
  description: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  date: { fontSize: 12, color: colors.textTertiary },
  side: { alignItems: 'flex-end', gap: 6 },
  amount: { fontSize: 15, fontWeight: '700', color: colors.text },
  pill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  pillText: { fontSize: 12, fontWeight: '600' },
});
