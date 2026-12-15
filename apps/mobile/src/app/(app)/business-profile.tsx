import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { ProviderProfileView, ServiceCardData, UpdateProviderProfileInput } from '@businessplus/shared-types';

import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { fetchServicesForCity } from '@/lib/catalog';
import { fetchCities, fetchCountries } from '@/lib/geo';
import { fetchProviderProfile, updateProviderProfile } from '@/lib/provider';
import { colors, radius } from '@/theme';

/** Same range as the API's provider profile schema. */
const MAX_RADIUS_KM = 500;

type EditableStatus = 'active' | 'paused';
type CityOption = { id: string; name: string; slug: string };
type CityGroup = { country: string; cities: CityOption[] };

async function loadCityGroups(): Promise<CityGroup[]> {
  const countries = (await fetchCountries()).filter((c) => c.isActive);
  const lists = await Promise.all(countries.map((c) => fetchCities(c.code).catch(() => [])));
  return countries
    .map((c, i) => ({
      country: c.name,
      cities: (lists[i] ?? []).filter((city) => city.isActive).map((city) => ({ id: city.id, name: city.name, slug: city.slug })),
    }))
    .filter((g) => g.cities.length > 0);
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((x) => set.has(x));
}

/** The app version of the website's /provider/profile form (photo comes with M4 uploads). */
export default function BusinessProfileScreen() {
  const [saved, setSaved] = useState<ProviderProfileView | null>(null);
  const [groups, setGroups] = useState<CityGroup[]>([]);
  const [cityId, setCityId] = useState('');
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [radiusText, setRadiusText] = useState('');
  const [status, setStatus] = useState<EditableStatus>('active');
  const [services, setServices] = useState<ServiceCardData[]>([]);
  const [loadingServices, setLoadingServices] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [radiusError, setRadiusError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const servicesRequest = useRef(0);

  const resetFrom = (p: ProviderProfileView) => {
    setSaved(p);
    setCityId(p.cityId);
    setServiceIds([...p.services]);
    setRadiusText(p.serviceRadiusKm === null ? '' : String(p.serviceRadiusKm));
    setStatus(p.status === 'active' ? 'active' : 'paused');
  };

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [profile, cityGroups] = await Promise.all([fetchProviderProfile(), loadCityGroups()]);
      setGroups(cityGroups);
      resetFrom(profile);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load your profile.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const city = useMemo(() => groups.flatMap((g) => g.cities).find((c) => c.id === cityId) ?? null, [groups, cityId]);

  // Services offered in the chosen city. When the city changes, drop
  // selections the new city does not offer (same as the website).
  useEffect(() => {
    if (!city) {
      setServices([]);
      return;
    }
    const id = ++servicesRequest.current;
    setLoadingServices(true);
    fetchServicesForCity(city.slug)
      .then((list) => {
        if (id !== servicesRequest.current) return;
        setServices(list);
        const available = new Set(list.map((s) => s.id));
        setServiceIds((prev) => prev.filter((sid) => available.has(sid)));
      })
      .catch(() => {
        if (id === servicesRequest.current) setServices([]);
      })
      .finally(() => {
        if (id === servicesRequest.current) setLoadingServices(false);
      });
  }, [city]);

  const parsedRadius = (): number | null | 'invalid' => {
    const t = radiusText.trim();
    if (!t) return null;
    const n = Number(t);
    return Number.isInteger(n) && n >= 0 && n <= MAX_RADIUS_KM ? n : 'invalid';
  };

  const patch = useMemo((): UpdateProviderProfileInput => {
    if (!saved) return {};
    const p: { cityId?: string; services?: string[]; serviceRadiusKm?: number | null; status?: EditableStatus } = {};
    if (cityId !== saved.cityId) p.cityId = cityId;
    if (!sameSet(serviceIds, saved.services)) p.services = serviceIds;
    const r = parsedRadius();
    if (r !== 'invalid' && r !== saved.serviceRadiusKm) p.serviceRadiusKm = r;
    if (saved.status !== 'suspended' && status !== saved.status) p.status = status;
    return p;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, cityId, serviceIds, radiusText, status]);

  const dirty = Object.keys(patch).length > 0 || parsedRadius() === 'invalid';

  const save = async () => {
    if (busy || !saved) return;
    const r = parsedRadius();
    if (r === 'invalid') {
      setRadiusError(`Enter a whole number from 0 to ${MAX_RADIUS_KM}, or leave it empty.`);
      return;
    }
    setRadiusError(null);
    if (serviceIds.length === 0) {
      setError('Choose at least one service, or you won’t receive any leads.');
      return;
    }
    setError(null);
    if (Object.keys(patch).length === 0) return;
    setBusy(true);
    try {
      resetFrom(await updateProviderProfile(patch));
      Alert.alert('Profile saved', 'Your changes are live on the website and the app.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your profile.');
    } finally {
      setBusy(false);
    }
  };

  if (loading || !saved) {
    return (
      <Screen background="#f8fafc">
        <StackHeader title="Business profile" />
        {loading ? (
          <ActivityIndicator style={styles.loader} color={colors.primary} />
        ) : (
          <>
            <FormError message={loadError ?? 'Could not load your profile.'} />
            <Button title="Try again" variant="outline" onPress={() => void load()} />
          </>
        )}
      </Screen>
    );
  }

  const suspended = saved.status === 'suspended';

  return (
    <Screen background="#f8fafc">
      <StackHeader title="Business profile" />

      {suspended && (
        <View style={styles.warn} accessibilityRole="alert">
          <Ionicons name="alert-circle-outline" size={18} color={colors.danger} />
          <Text style={styles.warnText}>
            Your provider account is suspended. You won’t receive leads. Please contact support.
          </Text>
        </View>
      )}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>City</Text>
        <Text style={styles.help}>Leads come from customers in this city.</Text>
        {groups.map((g) => (
          <View key={g.country} style={styles.group}>
            {groups.length > 1 && <Text style={styles.groupTitle}>{g.country}</Text>}
            <View style={styles.chips}>
              {g.cities.map((c) => {
                const on = c.id === cityId;
                return (
                  <Pressable
                    key={c.id}
                    onPress={() => setCityId(c.id)}
                    style={[styles.chip, on && styles.chipOn]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}>
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{c.name}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Services offered</Text>
        <Text style={styles.help}>You get leads only for the services you tick.</Text>
        {loadingServices ? (
          <ActivityIndicator color={colors.primary} />
        ) : services.length === 0 ? (
          <Text style={styles.help}>No services are offered in this city yet.</Text>
        ) : (
          services.map((s) => {
            const on = serviceIds.includes(s.id);
            return (
              <Pressable
                key={s.id}
                onPress={() => setServiceIds((prev) => (on ? prev.filter((x) => x !== s.id) : [...prev, s.id]))}
                style={styles.checkRow}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}>
                <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.primary : colors.textTertiary} />
                <View style={styles.checkText}>
                  <Text style={styles.serviceName}>{s.name}</Text>
                  <Text style={styles.serviceCategory}>{s.categoryName}</Text>
                </View>
              </Pressable>
            );
          })
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Service radius</Text>
        <Text style={styles.help}>How far you travel, in km. Leave empty to use the city’s default.</Text>
        <View style={styles.radiusRow}>
          <TextInput
            value={radiusText}
            onChangeText={(t) => setRadiusText(t.replace(/[^0-9]/g, ''))}
            placeholder="City default"
            placeholderTextColor={colors.textTertiary}
            keyboardType="number-pad"
            maxLength={3}
            style={[styles.input, !!radiusError && styles.inputError]}
            accessibilityLabel="Service radius in kilometres"
          />
          <Text style={styles.unit}>km</Text>
        </View>
        {!!radiusError && <Text style={styles.errorText}>{radiusError}</Text>}
      </View>

      {!suspended && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Availability</Text>
          <Text style={styles.help}>While paused you won’t receive new leads. Existing leads stay open.</Text>
          <View style={styles.segment} accessibilityRole="radiogroup">
            {(['active', 'paused'] as const).map((v) => {
              const on = status === v;
              return (
                <Pressable
                  key={v}
                  onPress={() => setStatus(v)}
                  style={[styles.segmentItem, on && styles.segmentOn]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}>
                  <View style={[styles.dot, { backgroundColor: v === 'active' ? colors.success : '#f59e0b' }]} />
                  <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{v === 'active' ? 'Active' : 'Paused'}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}

      <FormError message={error} />
      <Button title="Save changes" onPress={() => void save()} loading={busy} disabled={!dirty} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  loader: { paddingTop: 32 },
  warn: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-start',
    padding: 14,
    borderRadius: 14,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  warnText: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.danger },
  card: {
    gap: 10,
    padding: 16,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  help: { fontSize: 13, lineHeight: 18, color: colors.textTertiary },
  group: { gap: 8 },
  groupTitle: { fontSize: 13, fontWeight: '600', color: colors.label },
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
  chipOn: { borderColor: colors.primary, backgroundColor: colors.primary },
  chipText: { fontSize: 14, fontWeight: '600', color: colors.text },
  chipTextOn: { color: colors.white },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  checkText: { flex: 1, gap: 2 },
  serviceName: { fontSize: 15, fontWeight: '500', color: colors.text },
  serviceCategory: { fontSize: 13, color: colors.textTertiary },
  radiusRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  input: {
    width: 140,
    height: 48,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.field,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  inputError: { borderColor: colors.danger },
  unit: { fontSize: 15, color: colors.textSecondary },
  errorText: { fontSize: 13, color: colors.danger },
  segment: {
    flexDirection: 'row',
    height: 48,
    padding: 3,
    gap: 3,
    borderRadius: radius.field,
    backgroundColor: colors.surfaceSubtle,
  },
  segmentItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 9,
  },
  segmentOn: {
    backgroundColor: colors.surface,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  segmentText: { fontSize: 15, fontWeight: '600', color: colors.textSecondary },
  segmentTextOn: { color: colors.text },
});
