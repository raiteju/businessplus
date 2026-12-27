import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useCity } from '@/context/city';
import { useSession } from '@/context/session';
import { fetchCart } from '@/lib/cart';
import { colors } from '@/theme';

/**
 * Cart icon with the number of services in the quote cart. Refreshes when
 * the screen comes into view. A guest has no cart: tapping it opens Sign in.
 */
export function CartButton({ tone = 'onBrand' }: { tone?: 'onBrand' | 'onLight' }) {
  const { city } = useCity();
  const { user } = useSession();
  const signedIn = user !== null;
  const [count, setCount] = useState(0);

  useFocusEffect(
    useCallback(() => {
      if (!signedIn) {
        setCount(0);
        return undefined;
      }
      let active = true;
      fetchCart(city.slug)
        .then((cart) => active && setCount(cart?.totalItemCount ?? 0))
        .catch(() => undefined);
      return () => {
        active = false;
      };
    }, [city.slug, signedIn]),
  );

  const onBrand = tone === 'onBrand';
  return (
    <Pressable
      onPress={() => router.push(signedIn ? '/cart' : '/sign-in')}
      style={({ pressed }) => [styles.button, onBrand ? styles.onBrand : styles.onLight, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={count > 0 ? `Quote cart, ${count} services` : 'Quote cart'}>
      <Ionicons name="cart-outline" size={22} color={onBrand ? colors.white : colors.text} />
      {count > 0 && (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{count > 9 ? '9+' : count}</Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  onBrand: { backgroundColor: '#2a72fa' },
  onLight: { backgroundColor: colors.surfaceSubtle },
  pressed: { opacity: 0.75 },
  badge: {
    position: 'absolute',
    top: 2,
    right: 2,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: '#f59e0b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 11, fontWeight: '700', color: colors.dark },
});
