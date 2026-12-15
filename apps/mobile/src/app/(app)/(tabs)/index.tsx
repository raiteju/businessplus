import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { setStatusBarStyle } from 'expo-status-bar';
import { useCallback } from 'react';
import { ActivityIndicator, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Category, ServiceCardData } from '@businessplus/shared-types';

import { CartButton } from '@/components/CartButton';
import { CategoryIcon } from '@/components/CategoryIcon';
import { Button } from '@/components/ui/Button';
import { ComingSoon } from '@/components/ui/ComingSoon';
import { Screen } from '@/components/ui/Screen';
import { ScreenTitle } from '@/components/ui/ScreenTitle';
import { useCity } from '@/context/city';
import { useSession } from '@/context/session';
import { useApiData } from '@/hooks/useApiData';
import { fetchCategories, fetchHomepageConfig, fetchServicesForCity, serviceMeta } from '@/lib/catalog';
import { colors } from '@/theme';

/** Same defaults as Admin → Homepage on the website. */
const DEFAULT_HEADLINE = 'Get genuine quotations directly from verified service providers in {city}';
const DEFAULT_PLACEHOLDER = 'What are you looking for?';
const HOME_CATEGORY_COUNT = 3;

export default function HomeTab() {
  const { user } = useSession();
  if (user?.role === 'provider') return <ProviderDashboard firstName={firstNameOf(user.name)} />;
  return <CustomerHome firstName={firstNameOf(user?.name ?? '')} />;
}

function firstNameOf(name: string): string {
  return name.split(' ')[0] ?? '';
}

// ─────────────────────────────────────────────────────────────────────────────
// Customer home
// ─────────────────────────────────────────────────────────────────────────────

function CustomerHome({ firstName }: { firstName: string }) {
  const insets = useSafeAreaInsets();
  const { city } = useCity();

  const config = useApiData(fetchHomepageConfig, []);
  const categories = useApiData(fetchCategories, []);
  const services = useApiData(() => fetchServicesForCity(city.slug), [city.slug]);

  // White status bar text over the blue header while this tab is shown.
  useFocusEffect(
    useCallback(() => {
      setStatusBarStyle('light');
      return () => setStatusBarStyle('dark');
    }, []),
  );

  const headline = (config.data?.heroHeadlineTemplate || DEFAULT_HEADLINE).replace(/\{city\}/g, city.name);
  const placeholder = config.data?.heroSearchPlaceholder || DEFAULT_PLACEHOLDER;
  const refreshing = (categories.loading || services.loading) && !!(categories.data || services.data);

  const refresh = () => {
    config.reload();
    categories.reload();
    services.reload();
  };

  const openServices = (params: { category?: string; focus?: string } = {}) =>
    router.push({ pathname: '/services', params });
  const openService = (slug: string) => router.push({ pathname: '/service/[slug]', params: { slug } });

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.white} />}>
      {/* Blue header */}
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <View style={styles.headerRow}>
        <Pressable
          onPress={() => router.push('/city-picker')}
          style={({ pressed }) => [styles.cityButton, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={`City: ${city.name}. Change city`}>
          <Ionicons name="location-outline" size={16} color={colors.white} />
          <Text style={styles.cityText}>{city.name}</Text>
          <Ionicons name="chevron-down" size={14} color={colors.white} />
        </Pressable>
        <CartButton />
        </View>

        <View style={styles.greeting}>
          {!!firstName && <Text style={styles.hi}>Hi, {firstName}</Text>}
          <Text style={styles.headline} accessibilityRole="header">
            {headline}
          </Text>
        </View>

        <Pressable
          onPress={() => openServices({ focus: '1' })}
          style={styles.search}
          accessibilityRole="search"
          accessibilityLabel="Search services">
          <Ionicons name="search" size={20} color={colors.textTertiary} />
          <Text style={styles.searchText} numberOfLines={1}>
            {placeholder}
          </Text>
        </Pressable>
      </View>

      {/* Categories */}
      <View style={styles.section}>
        <SectionHeader title="Categories" onSeeAll={() => router.push('/categories')} />
        <CategoryGrid
          loading={categories.loading && !categories.data}
          error={categories.error}
          items={categories.data ?? []}
          onRetry={categories.reload}
          onOpen={(c) => openServices({ category: c.slug })}
          onAll={() => router.push('/categories')}
        />
      </View>

      {/* Popular services in the city */}
      <View style={styles.section}>
        <SectionHeader title={`Popular in ${city.name}`} onSeeAll={() => openServices()} />
        <ServiceRow
          loading={services.loading && !services.data}
          error={services.error}
          items={services.data ?? []}
          cityName={city.name}
          onRetry={services.reload}
          onOpen={(s) => openService(s.slug)}
        />
      </View>
    </ScrollView>
  );
}

function SectionHeader({ title, onSeeAll }: { title: string; onSeeAll: () => void }) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {title}
      </Text>
      <Pressable onPress={onSeeAll} hitSlop={10} accessibilityRole="link">
        <Text style={styles.seeAll}>See all</Text>
      </Pressable>
    </View>
  );
}

function InlineError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <View style={styles.inlineError}>
      <Text style={styles.inlineErrorText}>{message}</Text>
      <Button title="Try again" variant="outline" onPress={onRetry} style={styles.retry} />
    </View>
  );
}

function CategoryGrid(props: {
  loading: boolean;
  error: string | null;
  items: Category[];
  onRetry: () => void;
  onOpen: (c: Category) => void;
  onAll: () => void;
}) {
  if (props.loading) return <ActivityIndicator style={styles.loader} color={colors.primary} />;
  if (props.error && props.items.length === 0) return <InlineError message={props.error} onRetry={props.onRetry} />;

  return (
    <View style={styles.grid}>
      {props.items.slice(0, HOME_CATEGORY_COUNT).map((c) => (
        <Pressable
          key={c.id}
          onPress={() => props.onOpen(c)}
          style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
          accessibilityRole="button">
          <View style={styles.tileIcon}>
            <CategoryIcon icon={c.icon} slug={c.slug} size={22} color={colors.primary} />
          </View>
          <Text style={styles.tileText} numberOfLines={1}>
            {c.name}
          </Text>
        </Pressable>
      ))}
      <Pressable onPress={props.onAll} style={({ pressed }) => [styles.tile, pressed && styles.pressed]} accessibilityRole="button">
        <View style={[styles.tileIcon, styles.tileIconMuted]}>
          <Ionicons name="ellipsis-horizontal" size={22} color={colors.label} />
        </View>
        <Text style={styles.tileText}>All</Text>
      </Pressable>
    </View>
  );
}

function ServiceRow(props: {
  loading: boolean;
  error: string | null;
  items: ServiceCardData[];
  cityName: string;
  onRetry: () => void;
  onOpen: (s: ServiceCardData) => void;
}) {
  if (props.loading) return <ActivityIndicator style={styles.loader} color={colors.primary} />;
  if (props.error && props.items.length === 0) return <InlineError message={props.error} onRetry={props.onRetry} />;
  if (props.items.length === 0) {
    return <Text style={styles.empty}>No services are available in {props.cityName} yet.</Text>;
  }

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.serviceRow}>
      {props.items.map((s) => (
        <Pressable
          key={s.id}
          onPress={() => props.onOpen(s)}
          style={({ pressed }) => [styles.card, pressed && styles.pressed]}
          accessibilityRole="button">
          {s.thumbnailUrl ? (
            <Image source={{ uri: s.thumbnailUrl }} style={styles.cardImage} resizeMode="cover" />
          ) : (
            <View style={[styles.cardImage, styles.cardImageEmpty]}>
              <Ionicons name="image-outline" size={28} color={colors.primary} />
            </View>
          )}
          <View style={styles.cardBody}>
            <Text style={styles.cardTitle} numberOfLines={1}>
              {s.name}
            </Text>
            <Text style={styles.cardMeta} numberOfLines={1}>
              {serviceMeta(s)}
            </Text>
          </View>
        </Pressable>
      ))}
    </ScrollView>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Provider dashboard (built in M3)
// ─────────────────────────────────────────────────────────────────────────────

function ProviderDashboard({ firstName }: { firstName: string }) {
  return (
    <Screen edges={['top']}>
      <ScreenTitle title={`Hi, ${firstName}`} subtitle="Your leads, credits and plan at a glance." />
      <ComingSoon
        icon="grid-outline"
        title="Dashboard"
        text="Your lead stats, credit balance and subscription will show here, like the website dashboard."
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f8fafc' },
  content: { paddingBottom: 32 },
  header: {
    backgroundColor: colors.brand,
    paddingHorizontal: 20,
    paddingBottom: 24,
    gap: 16,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cityButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 20,
    backgroundColor: '#2a72fa',
  },
  cityText: { color: colors.white, fontSize: 15, fontWeight: '600' },
  greeting: { gap: 4 },
  hi: { fontSize: 15, color: colors.primarySoft },
  headline: { fontSize: 24, lineHeight: 30, fontWeight: '700', color: colors.white, letterSpacing: -0.4 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 52,
    paddingHorizontal: 16,
    borderRadius: 14,
    backgroundColor: colors.white,
  },
  searchText: { flex: 1, fontSize: 16, color: colors.textTertiary },
  section: { paddingTop: 24, paddingHorizontal: 20, gap: 14 },
  sectionHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: colors.text },
  seeAll: { fontSize: 14, fontWeight: '600', color: colors.primary },
  grid: { flexDirection: 'row', gap: 10 },
  tile: {
    flex: 1,
    alignItems: 'center',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 4,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  tileIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileIconMuted: { backgroundColor: colors.surfaceSubtle },
  tileText: { fontSize: 13, fontWeight: '500', color: colors.text },
  serviceRow: { gap: 12, paddingRight: 20 },
  card: {
    width: 220,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  cardImage: { width: '100%', height: 120 },
  cardImageEmpty: { backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  cardBody: { padding: 12, gap: 4 },
  cardTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  cardMeta: { fontSize: 13, color: colors.textSecondary },
  loader: { paddingVertical: 24 },
  empty: { fontSize: 14, color: colors.textSecondary },
  inlineError: { gap: 10 },
  inlineErrorText: { fontSize: 14, color: colors.danger },
  retry: { alignSelf: 'flex-start', height: 44 },
  pressed: { opacity: 0.75 },
});
