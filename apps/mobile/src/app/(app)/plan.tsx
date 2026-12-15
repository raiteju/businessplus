import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';

import type { BillingPeriod, CurrentSubscriptionView, SubscriptionTier } from '@businessplus/shared-types';

import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { useApiData } from '@/hooks/useApiData';
import { formatMoney } from '@/lib/format';
import { cancelSubscription, fetchCurrentSubscription } from '@/lib/payments';
import { fetchProviderProfile } from '@/lib/provider';
import { colors } from '@/theme';

const TIER_NAME: Record<'limited' | 'full', string> = { limited: 'Limited', full: 'Full' };
const PERIOD_NAME: Record<BillingPeriod, string> = { monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' };
const PERIOD_SUFFIX: Record<BillingPeriod, string> = { monthly: '/ month', quarterly: '/ quarter', yearly: '/ year' };

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

async function loadPlan(): Promise<{ sub: CurrentSubscriptionView | null; tier: SubscriptionTier }> {
  const [sub, profile] = await Promise.all([fetchCurrentSubscription(), fetchProviderProfile()]);
  return { sub, tier: profile.tier };
}

/** The app version of the website's "Current plan" card (/provider/subscription). */
export default function PlanScreen() {
  const load = useCallback(loadPlan, []);
  const { data, error, loading, reload } = useApiData(load, [load]);

  if (!data) {
    return (
      <Screen background="#f8fafc">
        <StackHeader title="Plan" />
        {loading ? (
          <ActivityIndicator style={styles.loader} color={colors.primary} />
        ) : (
          <>
            <FormError message={error ?? 'Could not load your plan.'} />
            <Button title="Try again" variant="outline" onPress={reload} />
          </>
        )}
      </Screen>
    );
  }

  return (
    <Screen background="#f8fafc">
      <StackHeader title="Plan" />
      {data.sub ? <CurrentPlan sub={data.sub} onChanged={reload} /> : <NoPlan tier={data.tier} />}
      <View style={styles.info}>
        <Ionicons name="information-circle-outline" size={18} color={colors.textTertiary} />
        <Text style={styles.infoText}>
          Buying credits and changing plans in the app is coming soon. Your plan works the same on the website and in
          the app.
        </Text>
      </View>
    </Screen>
  );
}

function NoPlan({ tier }: { tier: SubscriptionTier }) {
  return (
    <View style={styles.card}>
      <Text style={styles.eyebrow}>Current plan</Text>
      <Text style={styles.planName}>No paid plan</Text>
      <Text style={styles.notice}>
        {tier === 'inactive'
          ? 'Your account is not active, so you won’t receive new leads.'
          : tier === 'limited'
            ? 'You have limited access: some lead details are hidden and a response limit applies.'
            : 'You currently have full access to leads.'}
      </Text>
    </View>
  );
}

function CurrentPlan({ sub, onChanged }: { sub: CurrentSubscriptionView; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endDate = formatDate(sub.currentPeriodEndsAt);
  const cancelled = sub.cancelAtPeriodEnd;
  const pastDue = sub.status === 'past_due';
  const badge = cancelled
    ? { label: 'Cancelled', color: colors.textSecondary, bg: colors.surfaceSubtle }
    : pastDue
      ? { label: 'Payment issue', color: '#b45309', bg: '#fffbeb' }
      : { label: 'Active', color: colors.success, bg: '#dcfce7' };

  const confirmCancel = () => {
    Alert.alert(
      'Cancel your plan?',
      `Billing stops now. You keep full access until ${endDate}.`,
      [
        { text: 'Keep plan', style: 'cancel' },
        {
          text: 'Cancel plan',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            setError(null);
            try {
              await cancelSubscription();
              onChanged();
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Could not cancel your plan.');
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  };

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <View style={styles.flex}>
          <Text style={styles.eyebrow}>Current plan</Text>
          <Text style={styles.planName}>
            {TIER_NAME[sub.tier]}
            <Text style={styles.planPeriod}> · {PERIOD_NAME[sub.billingPeriod]}</Text>
          </Text>
        </View>
        <View style={[styles.badge, { backgroundColor: badge.bg }]}>
          <Text style={[styles.badgeText, { color: badge.color }]}>{badge.label}</Text>
        </View>
      </View>

      <View style={styles.facts}>
        {sub.pricePerPeriod && (
          <Fact label="Price" value={`${formatMoney(sub.pricePerPeriod)} ${PERIOD_SUFFIX[sub.billingPeriod]}`} />
        )}
        <Fact label={cancelled ? 'Access until' : 'Renews on'} value={endDate} />
        <Fact
          label="Lead responses"
          value={sub.responseLimit === null ? 'Unlimited' : `${sub.responsesUsed} of ${sub.responseLimit} used`}
          last
        />
      </View>

      {cancelled && (
        <Text style={styles.notice}>
          Your plan is cancelled. You won’t be charged again and you keep access until {endDate}.
        </Text>
      )}
      {pastDue && (
        <Text style={[styles.notice, styles.noticeWarn]}>
          PayPal could not take your last payment. Please check your payment method in PayPal — it will retry
          automatically.
        </Text>
      )}
      {!cancelled && sub.pendingChange && (
        <Text style={styles.notice}>
          {sub.pendingChange.status === 'scheduled'
            ? `Changing to ${TIER_NAME[sub.pendingChange.tier]} (${PERIOD_NAME[sub.pendingChange.billingPeriod]}) on ${endDate}. Until then your current plan stays as it is.`
            : `A change to ${TIER_NAME[sub.pendingChange.tier]} (${PERIOD_NAME[sub.pendingChange.billingPeriod]}) is waiting for your confirmation on PayPal.`}
        </Text>
      )}

      <FormError message={error} />
      {!cancelled && <Button title="Cancel plan" variant="outline" onPress={confirmCancel} loading={busy} />}
    </View>
  );
}

function Fact({ label, value, last = false }: { label: string; value: string; last?: boolean }) {
  return (
    <View style={[styles.fact, !last && styles.divider]}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={styles.factValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  loader: { paddingTop: 32 },
  flex: { flex: 1 },
  card: {
    gap: 12,
    padding: 16,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  topRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  eyebrow: { fontSize: 12, fontWeight: '600', color: colors.textTertiary, textTransform: 'uppercase', letterSpacing: 0.6 },
  planName: { marginTop: 2, fontSize: 22, fontWeight: '700', color: colors.text },
  planPeriod: { fontSize: 16, fontWeight: '500', color: colors.textSecondary },
  badge: { marginTop: 2, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999 },
  badgeText: { fontSize: 12, fontWeight: '700' },
  facts: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle },
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 10 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.borderSubtle },
  factLabel: { fontSize: 14, color: colors.textTertiary },
  factValue: { flexShrink: 1, fontSize: 15, fontWeight: '500', color: colors.text, textAlign: 'right' },
  notice: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.textSecondary,
    backgroundColor: colors.surfaceSubtle,
    padding: 12,
    borderRadius: 10,
    overflow: 'hidden',
  },
  noticeWarn: { color: '#78350f', backgroundColor: '#fffbeb' },
  info: { flexDirection: 'row', gap: 8, paddingHorizontal: 4 },
  infoText: { flex: 1, fontSize: 13, lineHeight: 18, color: colors.textTertiary },
});
