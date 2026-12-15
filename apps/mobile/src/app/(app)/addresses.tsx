import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/Button';
import { StackHeader } from '@/components/ui/StackHeader';
import { deleteAddress, fetchAddresses, setDefaultAddress, type SavedAddress } from '@/lib/addresses';
import { colors } from '@/theme';

/** Saved job locations — the same list the website shows and the cart uses. */
export default function AddressesScreen() {
  const [items, setItems] = useState<SavedAddress[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchAddresses();
      // Default first, then newest.
      setItems(
        list.slice().sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || b.createdAt.localeCompare(a.createdAt)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load your addresses.');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const makeDefault = async (a: SavedAddress) => {
    setBusyId(a.id);
    try {
      await setDefaultAddress(a.id);
      await load();
    } catch (err) {
      Alert.alert('Could not update', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  const remove = (a: SavedAddress) => {
    Alert.alert('Delete this address?', addressTitle(a), [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setBusyId(a.id);
          try {
            await deleteAddress(a.id);
            setItems((prev) => prev.filter((x) => x.id !== a.id));
          } catch (err) {
            Alert.alert('Could not delete', err instanceof Error ? err.message : 'Please try again.');
          } finally {
            setBusyId(null);
          }
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
      <StackHeader title="Saved addresses" />

      {loading && items.length === 0 ? (
        <ActivityIndicator style={styles.loader} color={colors.primary} />
      ) : error && items.length === 0 ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <Button title="Try again" variant="outline" onPress={() => void load()} />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(a) => a.id}
          contentContainerStyle={styles.list}
          refreshing={loading}
          onRefresh={() => void load()}
          renderItem={({ item }) => (
            <AddressCard
              address={item}
              busy={busyId === item.id}
              onEdit={() => router.push({ pathname: '/address-form', params: { id: item.id } })}
              onDelete={() => remove(item)}
              onMakeDefault={() => void makeDefault(item)}
            />
          )}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="location-outline" size={36} color={colors.primary} />
              <Text style={styles.emptyTitle}>No saved addresses</Text>
              <Text style={styles.emptyText}>Add a job location to make requesting quotes faster.</Text>
            </View>
          }
        />
      )}

      <View style={styles.footer}>
        <Button title="Add address" onPress={() => router.push('/address-form')} />
      </View>
    </SafeAreaView>
  );
}

function addressTitle(a: SavedAddress): string {
  return a.label?.trim() || a.streetAddress;
}

function addressLines(a: SavedAddress): string {
  const parts = [a.aptNo, a.buildingName, a.label?.trim() ? a.streetAddress : null, a.cityName];
  return parts.filter((p): p is string => !!p && p.trim().length > 0).join(', ');
}

function AddressCard({
  address: a,
  busy,
  onEdit,
  onDelete,
  onMakeDefault,
}: {
  address: SavedAddress;
  busy: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onMakeDefault: () => void;
}) {
  const details = addressLines(a);
  return (
    <View style={[styles.card, a.isDefault && styles.cardDefault]}>
      <View style={styles.cardTop}>
        <Ionicons name="location" size={18} color={a.isDefault ? colors.primary : colors.textTertiary} />
        <Text style={styles.cardTitle} numberOfLines={1}>
          {addressTitle(a)}
        </Text>
        {a.isDefault && <Text style={styles.defaultPill}>Default</Text>}
      </View>
      {details.length > 0 && <Text style={styles.cardText}>{details}</Text>}
      <View style={styles.actions}>
        {busy ? (
          <ActivityIndicator color={colors.primary} />
        ) : (
          <>
            {!a.isDefault && <Action label="Set as default" onPress={onMakeDefault} />}
            <Action label="Edit" onPress={onEdit} />
            <Action label="Delete" onPress={onDelete} danger />
          </>
        )}
      </View>
    </View>
  );
}

function Action({ label, onPress, danger = false }: { label: string; onPress: () => void; danger?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [styles.action, pressed && styles.pressed]}
      accessibilityRole="button">
      <Text style={[styles.actionText, danger && styles.actionDanger]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f8fafc' },
  list: { flexGrow: 1, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16, gap: 12 },
  card: {
    gap: 8,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
  cardDefault: { borderColor: '#c7d7fe' },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { flex: 1, fontSize: 16, fontWeight: '600', color: colors.text },
  defaultPill: {
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  cardText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    minHeight: 28,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
  },
  action: { paddingVertical: 4 },
  pressed: { opacity: 0.6 },
  actionText: { fontSize: 14, fontWeight: '600', color: colors.primary },
  actionDanger: { color: colors.danger },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
  loader: { paddingTop: 32 },
  errorBox: { padding: 20, gap: 12 },
  errorText: { fontSize: 14, color: colors.danger },
  empty: { alignItems: 'center', gap: 8, paddingTop: 32, paddingHorizontal: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: colors.text },
  emptyText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, textAlign: 'center' },
});
