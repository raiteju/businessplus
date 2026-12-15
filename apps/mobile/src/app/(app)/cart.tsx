import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { Address, CartItem, CreateQuoteRequestResult } from '@businessplus/shared-types';

import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { TextField } from '@/components/ui/TextField';
import { useCity } from '@/context/city';
import { useApiData } from '@/hooks/useApiData';
import { createAddress, fetchAddresses } from '@/lib/addresses';
import { fetchCart, removeCartItem } from '@/lib/cart';
import { submitQuoteRequest } from '@/lib/quote-requests';
import { colors, radius } from '@/theme';

/**
 * Quote Cart — the services the customer wants quotes for, the job location
 * and a note, then "Submit Quote Request". Same steps as the website's /cart.
 */
export default function CartScreen() {
  const { city } = useCity();
  const cart = useApiData(() => fetchCart(city.slug), [city.slug]);
  const addresses = useApiData(fetchAddresses, []);
  const [removing, setRemoving] = useState<string | null>(null);

  const [addressId, setAddressId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateQuoteRequestResult | null>(null);

  const cartData = cart.data;
  const cityAddresses = useMemo(
    () => (addresses.data ?? []).filter((a) => !cartData || a.cityId === cartData.cityId),
    [addresses.data, cartData],
  );

  // Pre-select the default address (or the only one).
  useEffect(() => {
    if (addressId || cityAddresses.length === 0) return;
    setAddressId((cityAddresses.find((a) => a.isDefault) ?? cityAddresses[0])?.id ?? null);
  }, [cityAddresses, addressId]);

  const confirmRemove = (item: CartItem) =>
    Alert.alert('Remove service?', `Remove ${item.service.serviceName} from your quote cart?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setRemoving(item.id);
          try {
            await removeCartItem(item.id, city.slug);
            cart.reload();
          } catch (err) {
            Alert.alert('Could not remove', err instanceof Error ? err.message : 'Please try again.');
          } finally {
            setRemoving(null);
          }
        },
      },
    ]);

  const submit = async () => {
    if (submitting) return;
    if (!addressId) {
      setError('Add a job location to submit your request.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const trimmed = note.trim();
      setResult(await submitQuoteRequest({ addressId, ...(trimmed ? { customerNote: trimmed } : {}) }, city.slug));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (result) return <Submitted result={result} />;

  const isEmpty = !cartData || cartData.totalItemCount === 0;

  return (
    <Screen>
      <StackHeader title="Quote Cart" />

      {cart.loading && !cart.data ? (
        <ActivityIndicator style={styles.loader} color={colors.primary} />
      ) : cart.error && !cart.data ? (
        <View style={styles.block}>
          <FormError message={cart.error} />
          <Button title="Try again" variant="outline" onPress={cart.reload} />
        </View>
      ) : isEmpty ? (
        <View style={styles.empty}>
          <Ionicons name="cart-outline" size={40} color={colors.primary} />
          <Text style={styles.emptyTitle}>Your quote cart is empty</Text>
          <Text style={styles.emptyText}>Add the services you need, then submit one request to get quotations.</Text>
          <Button title="Browse services" onPress={() => router.replace('/services')} />
        </View>
      ) : (
        <>
          {cartData.groups.map((group) => (
            <View key={group.categoryId} style={styles.block}>
              <Text style={styles.groupTitle}>{group.categoryName}</Text>
              {group.items.map((item) => (
                <View key={item.id} style={styles.item}>
                  <View style={styles.itemHeader}>
                    <Text style={styles.itemName}>{item.service.serviceName}</Text>
                    <Pressable
                      onPress={() => confirmRemove(item)}
                      disabled={removing === item.id}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${item.service.serviceName}`}>
                      {removing === item.id ? (
                        <ActivityIndicator color={colors.danger} />
                      ) : (
                        <Ionicons name="trash-outline" size={20} color={colors.danger} />
                      )}
                    </Pressable>
                  </View>
                  {item.formDisplay.map((entry) => (
                    <View key={entry.fieldId} style={styles.answer}>
                      <Text style={styles.answerLabel}>{entry.label}</Text>
                      <Text style={styles.answerValue}>{entry.valueLabel || '—'}</Text>
                    </View>
                  ))}
                </View>
              ))}
            </View>
          ))}

          <Button title="Add another service" variant="outline" onPress={() => router.push('/services')} />

          <JobLocation
            loading={addresses.loading && !addresses.data}
            addresses={cityAddresses}
            selectedId={addressId}
            onSelect={setAddressId}
            cityId={cartData.cityId}
            onCreated={(a) => {
              addresses.reload();
              setAddressId(a.id);
            }}
          />

          <View style={styles.block}>
            <Text style={styles.sectionTitle}>Note for providers (optional)</Text>
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder="Anything providers should know about the job?"
              placeholderTextColor={colors.textTertiary}
              maxLength={1000}
              multiline
              textAlignVertical="top"
              style={styles.note}
            />
          </View>

          <View style={styles.block}>
            <FormError message={error} />
            <Button title="Submit Quote Request" onPress={() => void submit()} loading={submitting} />
          </View>
        </>
      )}
    </Screen>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function JobLocation(props: {
  loading: boolean;
  addresses: Address[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  cityId: string;
  onCreated: (a: Address) => void;
}) {
  const [adding, setAdding] = useState(false);
  const showForm = adding || (!props.loading && props.addresses.length === 0);

  return (
    <View style={styles.block}>
      <Text style={styles.sectionTitle}>Job location</Text>
      {props.loading ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        props.addresses.map((a) => {
          const on = a.id === props.selectedId;
          return (
            <Pressable
              key={a.id}
              onPress={() => props.onSelect(a.id)}
              style={[styles.address, on && styles.addressOn]}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}>
              <Ionicons
                name={on ? 'radio-button-on' : 'radio-button-off'}
                size={20}
                color={on ? colors.primary : colors.textTertiary}
              />
              <View style={styles.addressBody}>
                {!!a.label && <Text style={styles.addressLabel}>{a.label}</Text>}
                <Text style={styles.addressLine}>
                  {[a.aptNo, a.buildingName, a.streetAddress].filter(Boolean).join(', ')}
                </Text>
              </View>
            </Pressable>
          );
        })
      )}
      {showForm ? (
        <NewAddressForm
          cityId={props.cityId}
          canCancel={props.addresses.length > 0}
          onCancel={() => setAdding(false)}
          onCreated={(a) => {
            setAdding(false);
            props.onCreated(a);
          }}
        />
      ) : (
        <Button title="+ Add a job location" variant="link" onPress={() => setAdding(true)} />
      )}
    </View>
  );
}

function NewAddressForm({
  cityId,
  canCancel,
  onCancel,
  onCreated,
}: {
  cityId: string;
  canCancel: boolean;
  onCancel: () => void;
  onCreated: (a: Address) => void;
}) {
  const [label, setLabel] = useState('');
  const [street, setStreet] = useState('');
  const [building, setBuilding] = useState('');
  const [apt, setApt] = useState('');
  const [isDefault, setIsDefault] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (busy) return;
    if (!street.trim()) {
      setError('Street address is required.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const created = await createAddress({
        ...(label.trim() ? { label: label.trim() } : {}),
        streetAddress: street.trim(),
        ...(building.trim() ? { buildingName: building.trim() } : {}),
        ...(apt.trim() ? { aptNo: apt.trim() } : {}),
        cityId,
        isDefault,
      });
      onCreated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the address.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.newAddress}>
      <TextField label="Label (optional)" value={label} onChangeText={setLabel} placeholder="Home, Office…" maxLength={80} />
      <TextField label="Street address" value={street} onChangeText={setStreet} placeholder="123 Marina Walk" maxLength={200} />
      <View style={styles.row}>
        <View style={styles.flex}>
          <TextField label="Building" value={building} onChangeText={setBuilding} placeholder="Marina Tower A" maxLength={120} />
        </View>
        <View style={styles.apt}>
          <TextField label="Apt no." value={apt} onChangeText={setApt} placeholder="2201" maxLength={40} />
        </View>
      </View>
      <Pressable
        onPress={() => setIsDefault((v) => !v)}
        style={styles.checkRow}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: isDefault }}>
        <Ionicons name={isDefault ? 'checkbox' : 'square-outline'} size={22} color={isDefault ? colors.primary : colors.textTertiary} />
        <Text style={styles.checkText}>Set as my default address</Text>
      </Pressable>
      <FormError message={error} />
      <Button title="Save job location" onPress={() => void save()} loading={busy} />
      {canCancel && <Button title="Cancel" variant="link" onPress={onCancel} />}
    </View>
  );
}

function Submitted({ result }: { result: CreateQuoteRequestResult }) {
  return (
    <Screen>
      <View style={styles.done}>
        <View style={styles.doneIcon}>
          <Ionicons name="checkmark" size={32} color={colors.success} />
        </View>
        <Text style={styles.doneTitle}>Quote request posted</Text>
        <View style={styles.ref}>
          <Text style={styles.refLabel}>Reference</Text>
          <Text style={styles.refValue}>{result.refNumber}</Text>
        </View>
        <Text style={styles.doneText}>
          {result.matchedProviderCount > 0
            ? `We sent your request to ${result.matchedProviderCount} ${
                result.matchedProviderCount === 1 ? 'provider' : 'providers'
              }. You’ll be notified when quotations arrive.`
            : 'We’re finding providers for your request. You’ll be notified when quotations arrive.'}
        </Text>
        {result.warnings.map((w, i) => (
          <Text key={`${w.code}-${i}`} style={styles.warning}>
            {w.serviceName ? `${w.serviceName}: ` : ''}
            {w.message}
          </Text>
        ))}
      </View>
      <View style={styles.block}>
        <Button title="View my jobs" onPress={() => router.replace('/jobs')} />
        <Button title="Back to home" variant="outline" onPress={() => router.dismissAll()} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  loader: { paddingTop: 32 },
  block: { gap: 12 },
  empty: { alignItems: 'center', gap: 10, paddingTop: 32 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: colors.text },
  emptyText: { fontSize: 15, lineHeight: 22, color: colors.textSecondary, textAlign: 'center', marginBottom: 8 },
  groupTitle: { fontSize: 13, fontWeight: '600', color: colors.primary, textTransform: 'uppercase' },
  item: { gap: 8, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.borderSubtle },
  itemHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  itemName: { flex: 1, fontSize: 16, fontWeight: '600', color: colors.text },
  answer: { gap: 2 },
  answerLabel: { fontSize: 13, color: colors.textTertiary },
  answerValue: { fontSize: 15, color: colors.text },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: colors.text },
  address: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-start',
    padding: 14,
    borderRadius: radius.field,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  addressOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  addressBody: { flex: 1, gap: 2 },
  addressLabel: { fontSize: 15, fontWeight: '600', color: colors.text },
  addressLine: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  newAddress: { gap: 14, padding: 14, borderRadius: 16, backgroundColor: '#f8fafc' },
  row: { flexDirection: 'row', gap: 10 },
  flex: { flex: 1 },
  apt: { width: 110 },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  checkText: { fontSize: 15, color: colors.text },
  note: {
    minHeight: 110,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.field,
    padding: 14,
    fontSize: 16,
    color: colors.text,
  },
  done: { alignItems: 'center', gap: 12, paddingTop: 40 },
  doneIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#dcfce7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneTitle: { fontSize: 22, fontWeight: '700', color: colors.text },
  ref: { alignItems: 'center', paddingVertical: 10, paddingHorizontal: 20, borderRadius: 12, backgroundColor: '#f8fafc' },
  refLabel: { fontSize: 12, color: colors.textTertiary },
  refValue: { fontSize: 20, fontWeight: '700', color: colors.text, letterSpacing: 1 },
  doneText: { fontSize: 15, lineHeight: 22, color: colors.textSecondary, textAlign: 'center' },
  warning: { fontSize: 13, lineHeight: 19, color: '#92400e', textAlign: 'center' },
});
