import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import type { MediaAsset } from '@businessplus/shared-types';

import { AttachmentPicker } from '@/components/AttachmentPicker';

import { FormFieldInput, initialValue, validateField, type FieldValue } from '@/components/form/FormFieldInput';
import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { useCity } from '@/context/city';
import { useApiData } from '@/hooks/useApiData';
import { ApiError } from '@/lib/api';
import { addToCart } from '@/lib/cart';
import { fetchService } from '@/lib/catalog';
import { colors } from '@/theme';

/**
 * The service's questions (from Admin → Services) → "Add to quote cart".
 * Same flow as the form on the website's service page.
 * Up to 5 photos can be attached, the same limit the API uses for cart items.
 */
const MAX_QUOTE_PHOTOS = 5;

export default function QuoteFormScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { city } = useCity();
  const detail = useApiData(() => fetchService(slug, city.slug), [slug, city.slug]);
  const service = detail.data?.service;
  const fields = service?.formSchema.fields ?? [];

  const [values, setValues] = useState<Record<string, FieldValue>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);
  const [photos, setPhotos] = useState<MediaAsset[]>([]);
  const [uploading, setUploading] = useState(false);

  // Fill in each field's default once the form loads.
  useEffect(() => {
    if (!service) return;
    setValues(Object.fromEntries(service.formSchema.fields.map((f) => [f.id, initialValue(f)])));
  }, [service]);

  const submit = async () => {
    if (!service || busy) return;
    if (uploading) {
      setError('Please wait until your photos finish uploading.');
      return;
    }
    const errors: Record<string, string> = {};
    for (const f of fields) {
      const message = validateField(f, values[f.id] ?? initialValue(f));
      if (message) errors[f.id] = message;
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setError('Please check the highlighted answers.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await addToCart(
        {
          serviceId: service.id,
          formData: values,
          ...(photos.length ? { attachmentPublicIds: photos.map((p) => p.publicId) } : {}),
        },
        city.slug,
      );
      setAdded(true);
    } catch (err) {
      if (err instanceof ApiError && err.details.length > 1) setError(err.details.join('\n'));
      else setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (added && service) {
    return (
      <Screen>
        <StackHeader title="Added" />
        <View style={styles.done}>
          <View style={styles.doneIcon}>
            <Ionicons name="checkmark" size={32} color={colors.success} />
          </View>
          <Text style={styles.doneTitle}>{service.name} added to your quote cart</Text>
          <Text style={styles.doneText}>
            Add more services if you need them, then submit one request. Providers in {city.name} will send you
            quotations.
          </Text>
        </View>
        <View style={styles.actions}>
          <Button title="View quote cart" onPress={() => router.replace('/cart')} />
          <Button title="Add another service" variant="outline" onPress={() => router.dismissAll()} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <StackHeader title="Request a quote" />
      {detail.loading && !detail.data ? (
        <ActivityIndicator style={styles.loader} color={colors.primary} />
      ) : detail.error && !detail.data ? (
        <View style={styles.actions}>
          <FormError message={detail.error} />
          <Button title="Try again" variant="outline" onPress={detail.reload} />
        </View>
      ) : service ? (
        <>
          <View style={styles.heading}>
            <Text style={styles.title}>{service.name}</Text>
            <Text style={styles.subtitle}>Answer a few questions so providers in {city.name} can quote accurately.</Text>
          </View>

          <View style={styles.fields}>
            {fields.map((f) => (
              <FormFieldInput
                key={f.id}
                field={f}
                value={values[f.id] ?? initialValue(f)}
                error={fieldErrors[f.id]}
                onChange={(v) => {
                  setValues((prev) => ({ ...prev, [f.id]: v }));
                  if (fieldErrors[f.id]) setFieldErrors(({ [f.id]: _removed, ...rest }) => rest);
                }}
              />
            ))}
          </View>

          <AttachmentPicker
            value={photos}
            onChange={setPhotos}
            onBusyChange={setUploading}
            max={MAX_QUOTE_PHOTOS}
            label="Photos (optional)"
            help={`Add up to ${MAX_QUOTE_PHOTOS} photos so providers can see the job and quote accurately.`}
          />

          <View style={styles.actions}>
            <FormError message={error} />
            <Button title="Add to quote cart" onPress={() => void submit()} loading={busy} disabled={uploading} />
          </View>
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  loader: { paddingTop: 32 },
  heading: { gap: 6 },
  title: { fontSize: 24, fontWeight: '700', color: colors.text, letterSpacing: -0.4 },
  subtitle: { fontSize: 15, lineHeight: 22, color: colors.textSecondary },
  fields: { gap: 22 },
  actions: { gap: 12 },
  done: { alignItems: 'center', gap: 10, paddingTop: 24 },
  doneIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#dcfce7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneTitle: { fontSize: 20, fontWeight: '700', color: colors.text, textAlign: 'center' },
  doneText: { fontSize: 15, lineHeight: 22, color: colors.textSecondary, textAlign: 'center' },
});
