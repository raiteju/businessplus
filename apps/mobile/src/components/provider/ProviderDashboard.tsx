import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { setStatusBarStyle } from 'expo-status-bar';
import { useCallback, useRef, type ComponentProps } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ProviderStatus, SubscriptionTier } from '@businessplus/shared-types';

import { LeadCard } from '@/components/provider/LeadCard';
import { Button } from '@/components/ui/Button';
import { useApiData } from '@/hooks/useApiData';
import { fetchProviderLeads, fetchProviderProfile, fetchProviderQuotations } from '@/lib/provider';
import { colors } from '@/theme';

const RECENT_LEADS = 5;

const STATUS: Record<ProviderStatus, { label: string; dot: string }> = {
  active: { label: 'Active', dot: '#4ade80' },
  paused: { label: 'Paused', dot: '#fbbf24' },
  suspended: { label: 'Suspended', dot: '#f87171' },
};

type IconName = ComponentProps<typeof Ionicons>['name'];

async function loadDashboard() {
  // Same three calls as the website's provider dashboard, in parallel.
  const [profile, leads, quotations] = await Promise.all([
    fetchProviderProfile(),
    fetchProviderLeads({ pageSize: RECENT_LEADS }),
    fetchProviderQuotations({ pageSize: 1 }),
  ]);
  return { profile, leads, quotationsSent: quotations.totalItems };
}

/** The app version of the website's /provider dashboard. */
export function ProviderDashboard({ firstName }: { firstName: string }) {
  const insets = useSafeAreaInsets();
  const data = useApiData(loadDashboard, []);
  const firstFocus = useRef(true);

  // White status bar over the blue header; reload when coming back to the tab.
  useFocusEffect(
    useCallback(() => {
      setStatusBarStyle('light');
      if (firstFocus.current) firstFocus.current = false;
      else data.reload();
      return () => setStatusBarStyle('dark');
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );

  const d = data.data;
  const status = STATUS[d?.profile.status ?? 'active'];
  const tier: SubscriptionTier = d?.profile.tier ?? 'full';
  const ratingCount = d?.profile.ratingCount ?? 0;
  const recent = d?.leads.items.slice(0, RECENT_LEADS) ?? [];

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={data.loading && !!d} onRefresh={data.reload} tintColor={colors.white} />
      }>
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <View style={styles.headerRow}>
          <Text style={styles.welcome}>Welcome back,</Text>
          {d && (
            <View style={styles.statusPill} accessibilityLabel={`Account status: ${status.label}`}>
              <View style={[styles.dot, { backgroundColor: status.dot }]} />
              <Text style={styles.statusText}>{status.label}</Text>
            </View>
          )}
        </View>
        <Text style={styles.name} accessibilityRole="header" numberOfLines={1}>
          {firstName || 'there'}
        </Text>
        <Text style={styles.subtitle}>Here is how your business is doing.</Text>
      </View>

      {!d && data.loading ? (
        <ActivityIndicator style={styles.loader} color={colors.primary} />
      ) : !d ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{data.error ?? 'Could not load your dashboard.'}</Text>
          <Button title="Try again" variant="outline" onPress={data.reload} />
        </View>
      ) : (
        <>
          <View style={styles.section}>
            {tier !== 'full' && <TierBanner tier={tier} />}
            <View style={styles.grid}>
              <Kpi icon="file-tray-outline" value={d.leads.totalItems.toLocaleString()} label="Leads received" />
              <Kpi icon="document-text-outline" value={d.quotationsSent.toLocaleString()} label="Quotations sent" />
            </View>
            <View style={styles.grid}>
              <Kpi icon="ribbon-outline" value={d.profile.completedJobs.toLocaleString()} label="Jobs completed" />
              <Kpi
                icon="star-outline"
                value={ratingCount > 0 ? d.profile.rating.toFixed(1) : '–'}
                label={
                  ratingCount > 0 ? `Rating · ${ratingCount} ${ratingCount === 1 ? 'review' : 'reviews'}` : 'No rating yet'
                }
              />
            </View>
          </View>

          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Recent leads</Text>
              <Pressable onPress={() => router.push('/leads')} hitSlop={8} accessibilityRole="link">
                <Text style={styles.seeAll}>See all</Text>
              </Pressable>
            </View>
            {recent.length === 0 ? (
              <View style={styles.empty}>
                <Ionicons name="file-tray-outline" size={32} color={colors.primary} />
                <Text style={styles.emptyTitle}>No leads yet</Text>
                <Text style={styles.emptyText}>
                  Leads arrive when a customer in your service area requests what you offer. Keep your services and
                  location up to date to get more matches.
                </Text>
              </View>
            ) : (
              recent.map((lead) => (
                <LeadCard
                  key={lead.leadAssignmentId}
                  lead={lead}
                  onPress={() => router.push({ pathname: '/lead/[id]', params: { id: lead.leadAssignmentId } })}
                />
              ))
            )}
          </View>
        </>
      )}
    </ScrollView>
  );
}

function TierBanner({ tier }: { tier: SubscriptionTier }) {
  const text =
    tier === 'inactive'
      ? 'Your plan is not active. You won’t receive new leads until you activate a plan.'
      : 'You’re on the Limited plan. Some lead details are hidden and a response limit applies.';
  return (
    <View style={styles.banner} accessibilityRole="alert">
      <Ionicons name="information-circle-outline" size={18} color="#b45309" />
      <Text style={styles.bannerText}>{text}</Text>
    </View>
  );
}

function Kpi({ icon, value, label }: { icon: IconName; value: string; label: string }) {
  return (
    <View style={styles.kpi}>
      <View style={styles.kpiIcon}>
        <Ionicons name={icon} size={20} color={colors.primary} />
      </View>
      <View>
        <Text style={styles.kpiValue}>{value}</Text>
        <Text style={styles.kpiLabel} numberOfLines={1}>
          {label}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f8fafc' },
  content: { paddingBottom: 32 },
  header: {
    backgroundColor: colors.brand,
    paddingHorizontal: 20,
    paddingBottom: 24,
    gap: 6,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  welcome: { fontSize: 15, color: colors.primarySoft },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 26,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: '#2a72fa',
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { fontSize: 12, fontWeight: '600', color: colors.white },
  name: { fontSize: 26, lineHeight: 32, fontWeight: '700', color: colors.white, letterSpacing: -0.4 },
  subtitle: { fontSize: 14, color: '#dbe6ff' },
  loader: { paddingTop: 32 },
  errorBox: { padding: 20, gap: 12 },
  errorText: { fontSize: 14, color: colors.danger },
  section: { paddingTop: 20, paddingHorizontal: 20, gap: 12 },
  banner: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-start',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: '#fffbeb',
    borderWidth: 1,
    borderColor: '#fde68a',
  },
  bannerText: { flex: 1, fontSize: 13, lineHeight: 18, color: '#78350f' },
  grid: { flexDirection: 'row', gap: 12 },
  kpi: {
    flex: 1,
    gap: 10,
    padding: 14,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  kpiIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primarySoft,
  },
  kpiValue: { fontSize: 24, fontWeight: '700', color: colors.text },
  kpiLabel: { fontSize: 13, color: colors.textSecondary },
  sectionHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: colors.text },
  seeAll: { fontSize: 14, fontWeight: '600', color: colors.primary },
  empty: {
    alignItems: 'center',
    gap: 8,
    padding: 20,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  emptyText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, textAlign: 'center' },
});
