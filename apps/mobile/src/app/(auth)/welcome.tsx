import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, type ComponentProps } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/Button';
import { useSession } from '@/context/session';
import { infoHref } from '@/lib/pages';
import { colors, radius } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

const BENEFITS: { icon: IconName; text: string }[] = [
  { icon: 'checkmark', text: 'Free quotes from verified providers' },
  { icon: 'chatbubble-outline', text: 'Message providers and track every job' },
  { icon: 'trending-up', text: 'Providers: get new leads in your city' },
];

export default function WelcomeScreen() {
  const { guest, browseAsGuest } = useSession();

  // Open the app once guest browsing is on (after the state update, so the
  // signed-in area lets the guest in instead of sending them back here).
  useEffect(() => {
    if (guest) router.replace('/');
  }, [guest]);

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      <SafeAreaView edges={['top']} style={styles.top}>
        <ScrollView contentContainerStyle={styles.topContent} showsVerticalScrollIndicator={false}>
          <Image
            source={require('@/assets/images/logo-white.png')}
            style={styles.logo}
            resizeMode="contain"
            accessibilityLabel="BusinessPlus"
          />
          <View style={styles.intro}>
            <Text style={styles.headline}>Get the job done by trusted local pros.</Text>
            <Text style={styles.lead}>Post a request, compare quotations and hire with confidence, all from your phone.</Text>
          </View>
          <View style={styles.benefits}>
            {BENEFITS.map((b) => (
              <View key={b.text} style={styles.benefit}>
                <View style={styles.benefitIcon}>
                  <Ionicons name={b.icon} size={18} color={colors.white} />
                </View>
                <Text style={styles.benefitText}>{b.text}</Text>
              </View>
            ))}
          </View>
        </ScrollView>
      </SafeAreaView>

      <SafeAreaView edges={['bottom']} style={styles.sheet}>
        <Button title="Create account" onPress={() => router.push('/sign-up')} />
        <Button title="Sign in" variant="outline" onPress={() => router.push('/sign-in')} />
        <Button title="Browse services without an account" variant="link" onPress={browseAsGuest} />
        <Text style={styles.legal}>
          By continuing you agree to our{' '}
          <Text style={styles.legalLink} onPress={() => router.push(infoHref('legal/terms'))} accessibilityRole="link">
            Terms
          </Text>{' '}
          and{' '}
          <Text style={styles.legalLink} onPress={() => router.push(infoHref('legal/privacy'))} accessibilityRole="link">
            Privacy Policy
          </Text>
          .
        </Text>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.brand },
  top: { flex: 1 },
  topContent: { paddingHorizontal: 28, paddingTop: 32, paddingBottom: 24, gap: 28 },
  logo: { width: 164, height: 57 },
  intro: { gap: 12 },
  headline: { fontSize: 34, lineHeight: 39, fontWeight: '700', color: colors.white, letterSpacing: -0.6 },
  lead: { fontSize: 16, lineHeight: 24, color: colors.primarySoft },
  benefits: { gap: 14 },
  benefit: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  benefitIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#2a72fa',
    alignItems: 'center',
    justifyContent: 'center',
  },
  benefitText: { flex: 1, fontSize: 15, color: colors.white },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 12,
    gap: 12,
  },
  legal: { fontSize: 12, lineHeight: 18, color: colors.textTertiary, textAlign: 'center', paddingBottom: 8 },
  legalLink: { color: colors.primary, fontWeight: '600' },
});
