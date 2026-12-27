import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CartButton } from '@/components/CartButton';
import { Markdown } from '@/components/Markdown';
import { BackButton } from '@/components/ui/BackButton';
import { Button } from '@/components/ui/Button';
import { useCity } from '@/context/city';
import { useSession } from '@/context/session';
import { useApiData } from '@/hooks/useApiData';
import { fetchService, fetchServicesForCity } from '@/lib/catalog';
import { formatMoney } from '@/lib/format';
import { colors } from '@/theme';

/** One service in the selected city, with "Request a quote". */
export default function ServiceScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { city } = useCity();
  const { guest } = useSession();

  const detail = useApiData(() => fetchService(slug, city.slug), [slug, city.slug]);
  // The card data carries the photo URL and the live provider count for this city.
  const cards = useApiData(() => fetchServicesForCity(city.slug), [city.slug]);
  const card = cards.data?.find((c) => c.slug === slug) ?? null;

  const notOffered = detail.error && !detail.data;
  const service = detail.data?.service;
  const category = detail.data?.category;

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          {card?.thumbnailUrl ? (
            <Image source={{ uri: card.thumbnailUrl }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          ) : (
            <Ionicons name="image-outline" size={40} color={colors.primary} />
          )}
          <SafeAreaView edges={['top']} style={styles.heroBar}>
            <BackButton fallback="/" />
            <CartButton tone="onLight" />
          </SafeAreaView>
        </View>

        {detail.loading && !detail.data ? (
          <ActivityIndicator style={styles.loader} color={colors.primary} />
        ) : notOffered ? (
          <View style={styles.body}>
            <Text style={styles.title}>Not available in {city.name}</Text>
            <Text style={styles.text}>
              {detail.error && /not found|404/i.test(detail.error)
                ? `This service isn’t offered in ${city.name} yet. Try another city from Home.`
                : detail.error}
            </Text>
            <Button title="Try again" variant="outline" onPress={detail.reload} />
          </View>
        ) : service ? (
          <View style={styles.body}>
            {!!category && <Text style={styles.category}>{category.name}</Text>}
            <Text style={styles.title} accessibilityRole="header">
              {service.name}
            </Text>
            {!!service.shortDescription && <Text style={styles.lead}>{service.shortDescription}</Text>}

            <View style={styles.facts}>
              <Fact icon="pricetag-outline" label="Starting price" value={service.startingPrice ? formatMoney(service.startingPrice) : 'On quotation'} />
              <Fact
                icon="people-outline"
                label={`Providers in ${city.name}`}
                value={card ? String(card.providerCount) : '—'}
              />
            </View>

            {!!service.description && (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>About this service</Text>
                <Markdown source={service.description} />
              </View>
            )}
          </View>
        ) : null}
      </ScrollView>

      {!!service && (
        <SafeAreaView edges={['bottom']} style={styles.footer}>
          <Button
            title={guest ? 'Sign in to request a quote' : 'Request a quote'}
            onPress={() => (guest ? router.push('/sign-in') : router.push({ pathname: '/quote/[slug]', params: { slug } }))}
          />
        </SafeAreaView>
      )}
    </View>
  );
}

function Fact({ icon, label, value }: { icon: 'pricetag-outline' | 'people-outline'; label: string; value: string }) {
  return (
    <View style={styles.fact}>
      <Ionicons name={icon} size={20} color={colors.primary} />
      <View style={styles.factBody}>
        <Text style={styles.factLabel}>{label}</Text>
        <Text style={styles.factValue}>{value}</Text>
      </View>
    </View>
  );
}


const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  content: { paddingBottom: 24 },
  hero: {
    height: 260,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  heroBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 20,
    paddingTop: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  loader: { paddingTop: 32 },
  body: { padding: 20, gap: 12 },
  category: { fontSize: 13, fontWeight: '600', color: colors.primary, textTransform: 'uppercase' },
  title: { fontSize: 26, fontWeight: '700', color: colors.text, letterSpacing: -0.4 },
  lead: { fontSize: 16, lineHeight: 24, color: colors.textSecondary },
  facts: { flexDirection: 'row', gap: 10, marginTop: 4 },
  fact: {
    flex: 1,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  factBody: { flex: 1 },
  factLabel: { fontSize: 12, color: colors.textTertiary },
  factValue: { fontSize: 15, fontWeight: '600', color: colors.text },
  section: { gap: 8, marginTop: 8 },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: colors.text },
  text: { fontSize: 15, lineHeight: 23, color: colors.textSecondary },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
});
