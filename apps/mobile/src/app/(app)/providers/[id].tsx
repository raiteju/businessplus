import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { useApiData } from '@/hooks/useApiData';
import { fetchPublicProvider } from '@/lib/providers';
import { colors } from '@/theme';

/**
 * The app version of the website's /providers/[id] page: the trust
 * signals a customer checks before accepting a quotation. Like the
 * website, it shows no tier, exact location or status (ProviderPublicView).
 */
export default function ProviderProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const load = useCallback(async () => ({ provider: await fetchPublicProvider(id) }), [id]);
  const { data, error, loading, reload } = useApiData(load, [load]);

  if (!data) {
    return (
      <Screen background="#f8fafc">
        <StackHeader title="Provider" />
        {loading ? (
          <ActivityIndicator style={styles.loader} color={colors.primary} />
        ) : (
          <View style={styles.block}>
            <FormError message={error ?? 'Could not load this provider.'} />
            <Button title="Try again" variant="outline" onPress={reload} />
          </View>
        )}
      </Screen>
    );
  }

  const p = data.provider;
  if (!p) {
    return (
      <Screen background="#f8fafc">
        <StackHeader title="Provider" />
        <View style={styles.empty}>
          <Ionicons name="person-outline" size={40} color={colors.textTertiary} />
          <Text style={styles.emptyTitle}>Provider not available</Text>
          <Text style={styles.emptyText}>This profile no longer exists or isn’t public.</Text>
          <Button title="Go back" variant="outline" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
        </View>
      </Screen>
    );
  }

  const hasRating = p.rating > 0;
  const reviewsLabel = p.ratingCount === 1 ? '1 review' : `${p.ratingCount} reviews`;
  const jobsWord = p.completedJobs === 1 ? 'job' : 'jobs';

  return (
    <Screen background="#f8fafc">
      <StackHeader title="Provider" />

      <View style={styles.head}>
        <Avatar name={p.name} avatarUrl={p.avatarUrl} size={88} />
        <Text style={styles.name} accessibilityRole="header">
          {p.name}
        </Text>
        {p.cityName.length > 0 && (
          <View style={styles.cityRow}>
            <Ionicons name="location-outline" size={16} color={colors.textSecondary} />
            <Text style={styles.city}>Based in {p.cityName}</Text>
          </View>
        )}
      </View>

      <View style={styles.stats}>
        <View style={styles.stat} accessible accessibilityLabel={hasRating ? `Rated ${p.rating.toFixed(1)} out of 5, ${reviewsLabel}` : `No rating yet, ${reviewsLabel}`}>
          <View style={styles.statValueRow}>
            <Text style={styles.statValue}>{hasRating ? p.rating.toFixed(1) : '–'}</Text>
            {hasRating && <Ionicons name="star" size={20} color="#f59e0b" />}
          </View>
          <Text style={styles.statLabel}>{reviewsLabel}</Text>
        </View>
        <View style={styles.stat} accessible accessibilityLabel={`${p.completedJobs} ${jobsWord} completed`}>
          <Text style={styles.statValue}>{p.completedJobs}</Text>
          <Text style={styles.statLabel}>Jobs completed</Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>About this provider</Text>
        <Text style={styles.body}>
          This provider has successfully completed {p.completedJobs} {jobsWord} through the BusinessPlus platform. They are
          based in the registered city above and serve customers within their designated service radius.
        </Text>
      </View>
    </Screen>
  );
}

const card = {
  borderRadius: 16,
  backgroundColor: colors.surface,
  borderWidth: 1,
  borderColor: colors.borderSubtle,
} as const;

const styles = StyleSheet.create({
  loader: { paddingTop: 32 },
  block: { gap: 12 },
  empty: { alignItems: 'center', gap: 10, paddingTop: 40 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: colors.text },
  emptyText: { fontSize: 15, lineHeight: 22, color: colors.textSecondary, textAlign: 'center', marginBottom: 6 },
  head: { alignItems: 'center', gap: 8 },
  name: { fontSize: 24, fontWeight: '700', color: colors.text, textAlign: 'center', letterSpacing: -0.3, marginTop: 4 },
  cityRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  city: { fontSize: 15, color: colors.textSecondary },
  stats: { flexDirection: 'row', gap: 12 },
  stat: { ...card, flex: 1, alignItems: 'center', gap: 4, paddingVertical: 18, paddingHorizontal: 12 },
  statValueRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statValue: { fontSize: 26, fontWeight: '700', color: colors.text },
  statLabel: { fontSize: 13, color: colors.textSecondary },
  card: { ...card, gap: 8, padding: 16 },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  body: { fontSize: 15, lineHeight: 22, color: colors.textSecondary },
});
