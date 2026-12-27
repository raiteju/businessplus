import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useCallback } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { Markdown, websiteUrl } from '@/components/Markdown';
import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { useApiData } from '@/hooks/useApiData';
import { fetchPage } from '@/lib/pages';
import { colors } from '@/theme';

/** Slugs are lowercase words joined by "-" and "/" (same rule as the API). */
const SLUG = /^[a-z0-9]+(?:[-/][a-z0-9]+)*$/;

/**
 * The app version of the website's CMS pages (/about, /legal/terms,
 * /legal/privacy, /help, /faq, /contact…). Outside the signed-in and
 * signed-out groups, so Terms and Privacy open from the Welcome screen
 * as well as from Account.
 */
export default function InfoPageScreen() {
  const params = useLocalSearchParams<{ slug: string | string[] }>();
  const slug = (Array.isArray(params.slug) ? params.slug : [params.slug ?? '']).join('/').toLowerCase();
  const valid = SLUG.test(slug);

  const load = useCallback(async () => ({ page: valid ? await fetchPage(slug) : null }), [slug, valid]);
  const { data, error, loading, reload } = useApiData(load, [load]);

  if (!data) {
    return (
      <Screen>
        <StackHeader title="" />
        {loading ? (
          <ActivityIndicator style={styles.loader} color={colors.primary} />
        ) : (
          <View style={styles.block}>
            <FormError message={error ?? 'Could not load this page.'} />
            <Button title="Try again" variant="outline" onPress={reload} />
          </View>
        )}
      </Screen>
    );
  }

  const page = data.page;
  if (!page) {
    return (
      <Screen>
        <StackHeader title="" />
        <View style={styles.empty}>
          <Ionicons name="document-text-outline" size={40} color={colors.textTertiary} />
          <Text style={styles.emptyTitle}>Page not available</Text>
          <Text style={styles.emptyText}>This page isn’t in the app. You can open it on the BusinessPlus website.</Text>
          {valid && (
            <Button title="Open on website" variant="outline" onPress={() => void WebBrowser.openBrowserAsync(websiteUrl(slug))} />
          )}
          <Button title="Go back" variant="link" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <StackHeader title="" />
      <View style={styles.head}>
        <Text style={styles.title} accessibilityRole="header">
          {page.title}
        </Text>
        {!!page.subtitle && <Text style={styles.subtitle}>{page.subtitle}</Text>}
      </View>
      <Markdown source={page.bodyMarkdown} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  loader: { paddingTop: 32 },
  block: { gap: 12 },
  empty: { alignItems: 'center', gap: 10, paddingTop: 40 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: colors.text },
  emptyText: { fontSize: 15, lineHeight: 22, color: colors.textSecondary, textAlign: 'center', marginBottom: 6 },
  head: { gap: 8 },
  title: { fontSize: 28, lineHeight: 34, fontWeight: '700', color: colors.text, letterSpacing: -0.4 },
  subtitle: { fontSize: 16, lineHeight: 24, color: colors.textSecondary },
});
