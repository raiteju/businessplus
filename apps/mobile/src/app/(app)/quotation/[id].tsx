import { useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { useApiData } from '@/hooks/useApiData';
import { formatMoney } from '@/lib/format';
import { formatDuration, QUOTATION_STATUS } from '@/lib/labels';
import { fetchProviderQuotation } from '@/lib/provider';
import { colors } from '@/theme';

function formatDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The app version of the website's /provider/quotations/[id] page. */
export default function QuotationDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const load = useCallback(() => fetchProviderQuotation(id), [id]);
  const { data: q, error, loading, reload } = useApiData(load, [load]);

  if (!q) {
    return (
      <Screen background="#f8fafc">
        <StackHeader title="Quotation" />
        {loading ? (
          <ActivityIndicator style={styles.loader} color={colors.primary} />
        ) : (
          <>
            <FormError message={error ?? 'Could not load this quotation.'} />
            <Button title="Try again" variant="outline" onPress={reload} />
          </>
        )}
      </Screen>
    );
  }

  const s = QUOTATION_STATUS[q.status] ?? QUOTATION_STATUS.submitted;
  const sent = formatDate(q.createdAt);

  return (
    <Screen background="#f8fafc">
      <StackHeader title={q.refNumber} />

      <View style={styles.head}>
        <View style={styles.titleRow}>
          <Text style={styles.amountBig} accessibilityRole="header">
            {formatMoney(q.amount)}
          </Text>
          <View style={[styles.pill, { backgroundColor: s.background }]}>
            <Text style={[styles.pillText, { color: s.color }]}>{s.label}</Text>
          </View>
        </View>
        {!!sent && <Text style={styles.subtitle}>Sent {sent}</Text>}
      </View>

      <View style={styles.card}>
        <Row label="Estimated duration" value={q.estimatedDuration ? formatDuration(q.estimatedDuration.value, q.estimatedDuration.unit) : 'Not specified'} />
        <Row label="Proposed start" value={formatDate(q.proposedStartDate) || 'Flexible'} />
        <Row label="Valid until" value={formatDate(q.validUntil) || '–'} last />
      </View>

      {!!q.message.trim() && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Message</Text>
          <Text style={styles.body}>{q.message}</Text>
        </View>
      )}

      {q.attachmentPublicIds.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Attachments</Text>
          <Text style={styles.body}>
            {q.attachmentPublicIds.length} {q.attachmentPublicIds.length === 1 ? 'file' : 'files'} attached
          </Text>
        </View>
      )}

      {q.inclusions.length > 0 && <BulletCard title="What’s included" items={q.inclusions} />}
      {q.exclusions.length > 0 && <BulletCard title="Not included" items={q.exclusions} />}
    </Screen>
  );
}

function Row({ label, value, last = false }: { label: string; value: string; last?: boolean }) {
  return (
    <View style={[styles.row, !last && styles.divider]}>
      <Text style={styles.key}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

function BulletCard({ title, items }: { title: string; items: readonly string[] }) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{title}</Text>
      <View style={styles.bullets}>
        {items.map((item, i) => (
          <View key={i} style={styles.bulletRow}>
            <Text style={styles.bulletDot}>•</Text>
            <Text style={styles.body}>{item}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  loader: { paddingTop: 32 },
  head: { gap: 6 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  amountBig: { flexShrink: 1, fontSize: 28, fontWeight: '700', color: colors.text, letterSpacing: -0.4 },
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
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 4 },
  divider: { paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.borderSubtle },
  key: { fontSize: 14, color: colors.textTertiary },
  value: { flexShrink: 1, fontSize: 15, fontWeight: '500', color: colors.text, textAlign: 'right' },
  body: { flexShrink: 1, fontSize: 15, lineHeight: 22, color: colors.textSecondary },
  bullets: { gap: 6 },
  bulletRow: { flexDirection: 'row', gap: 8 },
  bulletDot: { fontSize: 15, lineHeight: 22, color: colors.primary },
});
