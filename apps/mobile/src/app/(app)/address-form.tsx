import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { TextField } from '@/components/ui/TextField';
import { useCity } from '@/context/city';
import {
  createAddress,
  fetchAddress,
  updateAddress,
  type AddressPatch,
  type SavedAddress,
} from '@/lib/addresses';
import { fetchCities } from '@/lib/geo';
import { colors } from '@/theme';

/** Limits match the API's address rules. */
const MAX = { label: 60, street: 240, building: 120, apt: 40 } as const;

type CityOption = { id: string; name: string; slug?: string };

/** Add a new address, or edit one when opened with ?id=. */
export default function AddressFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const editing = typeof id === 'string' && id.length > 0;
  const { city } = useCity();

  const [original, setOriginal] = useState<SavedAddress | null>(null);
  const [cities, setCities] = useState<CityOption[]>([]);
  const [label, setLabel] = useState('');
  const [street, setStreet] = useState('');
  const [building, setBuilding] = useState('');
  const [apt, setApt] = useState('');
  const [cityId, setCityId] = useState<string | null>(null);
  const [isDefault, setIsDefault] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [streetError, setStreetError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [cityList, existing] = await Promise.all([
          fetchCities(city.countryCode),
          editing ? fetchAddress(id) : Promise.resolve(null),
        ]);
        if (!active) return;
        const options: CityOption[] = cityList.map((c) => ({ id: c.id, name: c.name, slug: c.slug }));
        if (existing) {
          // The address may be in a city of another country; keep it selectable.
          if (!options.some((o) => o.id === existing.cityId)) {
            options.unshift({ id: existing.cityId, name: existing.cityName || 'Current city' });
          }
          setOriginal(existing);
          setLabel(existing.label ?? '');
          setStreet(existing.streetAddress);
          setBuilding(existing.buildingName ?? '');
          setApt(existing.aptNo ?? '');
          setCityId(existing.cityId);
          setIsDefault(existing.isDefault);
        } else {
          setCityId(options.find((o) => o.slug === city.slug)?.id ?? options[0]?.id ?? null);
        }
        setCities(options);
      } catch (err) {
        if (active) setLoadError(err instanceof Error ? err.message : 'Could not load this address.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [editing, id, city.countryCode, city.slug]);

  const save = async () => {
    if (busy) return;
    const s = street.trim();
    setStreetError(s ? null : 'Street address is required.');
    setFormError(null);
    if (!s) return;
    if (!cityId) {
      setFormError('Choose a city.');
      return;
    }
    setBusy(true);
    try {
      if (original) {
        const patch = buildPatch(original, { label, street: s, building, apt, cityId, isDefault });
        if (Object.keys(patch).length > 0) await updateAddress(original.id, patch);
      } else {
        await createAddress({
          ...(label.trim() ? { label: label.trim() } : {}),
          streetAddress: s,
          ...(building.trim() ? { buildingName: building.trim() } : {}),
          ...(apt.trim() ? { aptNo: apt.trim() } : {}),
          cityId,
          isDefault,
        });
      }
      router.back();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save the address.');
      setBusy(false);
    }
  };

  const title = editing ? 'Edit address' : 'Add address';

  if (loading || loadError) {
    return (
      <Screen>
        <StackHeader title={title} />
        {loading ? (
          <ActivityIndicator style={styles.loader} color={colors.primary} />
        ) : (
          <FormError message={loadError} />
        )}
      </Screen>
    );
  }

  return (
    <Screen>
      <StackHeader title={title} />

      <TextField
        label="Label (optional)"
        value={label}
        onChangeText={setLabel}
        placeholder="Home, Office…"
        maxLength={MAX.label}
      />
      <TextField
        label="Street address"
        value={street}
        onChangeText={setStreet}
        error={streetError}
        placeholder="123 Marina Walk"
        maxLength={MAX.street}
      />
      <View style={styles.row}>
        <View style={styles.flex}>
          <TextField
            label="Building (optional)"
            value={building}
            onChangeText={setBuilding}
            placeholder="Marina Tower A"
            maxLength={MAX.building}
          />
        </View>
        <View style={styles.apt}>
          <TextField label="Apt no." value={apt} onChangeText={setApt} placeholder="2201" maxLength={MAX.apt} />
        </View>
      </View>

      <View style={styles.cityBlock}>
        <Text style={styles.label}>City</Text>
        <View style={styles.chips}>
          {cities.map((c) => {
            const selected = c.id === cityId;
            return (
              <Pressable
                key={c.id}
                onPress={() => setCityId(c.id)}
                style={[styles.chip, selected && styles.chipSelected]}
                accessibilityRole="radio"
                accessibilityState={{ selected }}>
                <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{c.name}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {!original?.isDefault && (
        <Pressable
          onPress={() => setIsDefault((v) => !v)}
          style={styles.checkRow}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: isDefault }}>
          <Ionicons
            name={isDefault ? 'checkbox' : 'square-outline'}
            size={22}
            color={isDefault ? colors.primary : colors.textTertiary}
          />
          <Text style={styles.checkText}>Set as my default address</Text>
        </Pressable>
      )}

      <FormError message={formError} />
      <Button title={editing ? 'Save changes' : 'Save address'} onPress={() => void save()} loading={busy} />
    </Screen>
  );
}

/** Only send what changed; cleared optional fields are sent as null. */
function buildPatch(
  o: SavedAddress,
  v: { label: string; street: string; building: string; apt: string; cityId: string; isDefault: boolean },
): AddressPatch {
  const patch: AddressPatch = {};
  const opt = (s: string) => (s.trim() ? s.trim() : null);
  if (opt(v.label) !== (o.label ?? null)) patch.label = opt(v.label);
  if (v.street !== o.streetAddress) patch.streetAddress = v.street;
  if (opt(v.building) !== (o.buildingName ?? null)) patch.buildingName = opt(v.building);
  if (opt(v.apt) !== (o.aptNo ?? null)) patch.aptNo = opt(v.apt);
  if (v.cityId !== o.cityId) patch.cityId = v.cityId;
  if (v.isDefault && !o.isDefault) patch.isDefault = true;
  return patch;
}

const styles = StyleSheet.create({
  loader: { paddingTop: 32 },
  row: { flexDirection: 'row', gap: 12 },
  flex: { flex: 1 },
  apt: { width: 110 },
  cityBlock: { gap: 8 },
  label: { fontSize: 14, fontWeight: '500', color: colors.label },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    height: 36,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipSelected: { borderColor: colors.primary, backgroundColor: colors.primary },
  chipText: { fontSize: 14, fontWeight: '600', color: colors.text },
  chipTextSelected: { color: colors.white },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  checkText: { fontSize: 15, color: colors.text },
});
