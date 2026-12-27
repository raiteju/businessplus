import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { useApiData } from '@/hooks/useApiData';
import { formatMoney } from '@/lib/format';
import { formatDateTime } from '@/lib/labels';
import { fetchOrder, ORDER_KIND, ORDER_STATUS, orderRef } from '@/lib/payments';
import { colors } from '@/theme';

const PROVIDER_NAME: Record<string, string> = { paypal: 'PayPal' };

/** The app version of the website's /account/orders/[id] receipt page. */
export default function OrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const load = useCallback(async () => ({ order: await fetchOrder(id) }), [id]);
  const { data, error, loading, reload } = useApiData(load, [load]);

  if (!data) {
    return (
      <Screen background="#f8fafc">
        <StackHeader title="Order" />
        {loading ? (
          <ActivityIndicator style={styles.loader} color={colors.primary} />
        ) : (
          <View style={styles.block}>
            <FormError message={error ?? 'Could not load this order.'} />
            <Button title="Try again" variant="outline" onPress={reload} />
          </View>
        )}
      </Screen>
    );
  }

  const order = data.order;
  if (!order) {
    return (
      <Screen background="#f8fafc">
        <StackHeader title="Order" />
        <View style={styles.empty}>
          <Ionicons name="receipt-outline" size={40} color={colors.textTertiary} />
          <Text style={styles.emptyTitle}>Order not found</Text>
          <Button title="Go back" variant="outline" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
        </View>
      </Screen>
    );
  }

  const s = ORDER_STATUS[order.status] ?? ORDER_STATUS.pending;

  return (
    <Screen background="#f8fafc">
      <StackHeader title={`Order ${orderRef(order.id)}`} />

      <View style={styles.head}>
        <View style={styles.titleRow}>
          <Text style={styles.total} accessibilityRole="header">
            {formatMoney(order.total)}
          </Text>
          <View style={[styles.pill, { backgroundColor: s.background }]}>
            <Text style={[styles.pillText, { color: s.color }]}>{s.label}</Text>
          </View>
        </View>
        <Text style={styles.subtitle}>
          {ORDER_KIND[order.kind] ?? order.kind} · Placed {formatDateTime(order.createdAt)}
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Order details</Text>
        {order.items.map((item, i) => (
          <View key={item.id} style={[styles.item, i > 0 && styles.divider]}>
            <View style={styles.itemInfo}>
              <Text style={styles.itemName}>{item.description}</Text>
              <Text style={styles.itemMeta}>
                Qty {item.quantity} · {formatMoney(item.unitPrice)} each
              </Text>
            </View>
            <Text style={styles.itemSubtotal}>{formatMoney(item.subtotal)}</Text>
          </View>
        ))}
        <View style={[styles.totalRow, styles.divider]}>
          <Text style={styles.totalLabel}>Total</Text>
          <Text style={styles.totalValue}>{formatMoney(order.total)}</Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Payment information</Text>
        <Row label="Payment provider" value={PROVIDER_NAME[order.paymentProvider] ?? order.paymentProvider} />
        <Row label="PayPal order ID" value={order.paypalOrderId ?? '—'} selectable />
        <Row label="Paid at" value={order.paidAt ? formatDateTime(order.paidAt) : '—'} />
        <Row label="Fulfilled at" value={order.fulfilledAt ? formatDateTime(order.fulfilledAt) : '—'} last />
      </View>
    </Screen>
  );
}

function Row({ label, value, last = false, selectable = false }: { label: string; value: string; last?: boolean; selectable?: boolean }) {
  return (
    <View style={[styles.row, !last && styles.rowDivider]}>
      <Text style={styles.key}>{label}</Text>
      <Text style={styles.value} selectable={selectable}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  loader: { paddingTop: 32 },
  block: { gap: 12 },
  empty: { alignItems: 'center', gap: 12, paddingTop: 40 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: colors.text },
  head: { gap: 6 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  total: { flexShrink: 1, fontSize: 28, fontWeight: '700', color: colors.text, letterSpacing: -0.4 },
  pill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  pillText: { fontSize: 12, fontWeight: '600' },
  subtitle: { fontSize: 14, color: colors.textSecondary },
  card: {
    gap: 10,
    padding: 16,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  item: { flexDirection: 'row', gap: 12, paddingTop: 4 },
  divider: { paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle },
  itemInfo: { flex: 1, gap: 2 },
  itemName: { fontSize: 15, fontWeight: '500', color: colors.text },
  itemMeta: { fontSize: 13, color: colors.textTertiary },
  itemSubtotal: { fontSize: 15, fontWeight: '600', color: colors.text },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between' },
  totalLabel: { fontSize: 16, fontWeight: '700', color: colors.text },
  totalValue: { fontSize: 16, fontWeight: '700', color: colors.text },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 4 },
  rowDivider: { paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.borderSubtle },
  key: { fontSize: 14, color: colors.textTertiary },
  value: { flexShrink: 1, fontSize: 15, fontWeight: '500', color: colors.text, textAlign: 'right' },
});
