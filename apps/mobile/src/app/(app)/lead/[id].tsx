import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { DateFormField, DurationUnit, MediaAsset, ProviderLeadView } from '@businessplus/shared-types';

import { AttachmentGallery } from '@/components/AttachmentGallery';
import { AttachmentPicker } from '@/components/AttachmentPicker';
import { ContactLinks } from '@/components/ContactLinks';
import { FormFieldInput } from '@/components/form/FormFieldInput';
import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { ApiError } from '@/lib/api';
import { formatDateTime, LEAD_STATE } from '@/lib/labels';
import {
  currencyForCity,
  declineLead,
  fetchProviderLead,
  fetchProviderProfile,
  leadLocation,
  submitQuotation,
} from '@/lib/provider';
import { colors, radius } from '@/theme';

/** Limits match the API's quotation schema. */
const MAX_MESSAGE = 2000;
const MAX_DURATION = 365;
const MAX_LIST_ITEMS = 50;
const MAX_LIST_ITEM_LENGTH = 200;
const MAX_PRICE = 10_000_000;
const DEFAULT_VALIDITY_DAYS = 14;

const UNITS: { value: DurationUnit; label: string }[] = [
  { value: 'hours', label: 'Hours' },
  { value: 'days', label: 'Days' },
  { value: 'weeks', label: 'Weeks' },
  { value: 'months', label: 'Months' },
];

/** Reuses the quote form's date picker for "price valid until" (tomorrow or later). */
const VALID_UNTIL_FIELD: DateFormField = {
  id: 'validUntil',
  label: 'Price valid until',
  description: null,
  required: true,
  placeholder: null,
  defaultValue: null,
  type: 'date',
  includeTime: false,
  minDaysFromNow: 1,
};

function dateInDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function lines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

/** The app version of the website's /provider/leads/[id] page. */
export default function LeadDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [lead, setLead] = useState<ProviderLeadView | null>(null);
  const [currency, setCurrency] = useState('AED');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [l, profile] = await Promise.all([fetchProviderLead(id), fetchProviderProfile()]);
      setLead(l);
      setCurrency(await currencyForCity(profile.cityId));
    } catch (err) {
      setLoadError(
        err instanceof ApiError && err.status === 404
          ? 'This lead was not found.'
          : err instanceof Error
            ? err.message
            : 'Could not load this lead.',
      );
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !lead) {
    return (
      <Screen background="#f8fafc">
        <StackHeader title="Lead" />
        <ActivityIndicator style={styles.loader} color={colors.primary} />
      </Screen>
    );
  }
  if (!lead) {
    return (
      <Screen background="#f8fafc">
        <StackHeader title="Lead" />
        <FormError message={loadError} />
        <Button title="Try again" variant="outline" onPress={() => void load()} />
      </Screen>
    );
  }

  const state = LEAD_STATE[lead.state] ?? LEAD_STATE.viewed;
  const details = Object.entries(lead.formData);

  return (
    <Screen background="#f8fafc">
      <StackHeader title={lead.refNumber} />

      <View style={styles.head}>
        <View style={styles.titleRow}>
          <Text style={styles.title} accessibilityRole="header">
            {lead.serviceName}
          </Text>
          <View style={[styles.pill, { backgroundColor: state.background }]}>
            <Text style={[styles.pillText, { color: state.color }]}>{state.label}</Text>
          </View>
        </View>
        <Text style={styles.subtitle}>
          {lead.categoryName} · {leadLocation(lead)}
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Customer request</Text>
        {lead.customerContact ? (
          <View style={styles.contactBox}>
            <Text style={styles.key}>Customer contact</Text>
            <Text style={styles.contactName}>{lead.customerContact.name}</Text>
            <ContactLinks phone={lead.customerContact.phone} email={lead.customerContact.email} />
          </View>
        ) : (
          <Pressable onPress={() => router.push('/plan')} accessibilityRole="link">
            <Text style={styles.help}>
              Customer phone and email are shown on paid plans. <Text style={styles.planLink}>See plans</Text>
            </Text>
          </Pressable>
        )}
        <Field label="Location" value={formatAddress(lead)} />
        {details.length > 0 && (
          <View style={styles.field}>
            <Text style={styles.key}>Details</Text>
            {details.map(([k, v]) => (
              <View key={k} style={styles.detailRow}>
                <Text style={styles.key}>{k}</Text>
                <Text style={[styles.value, styles.detailValue]}>{Array.isArray(v) ? v.join(', ') : String(v)}</Text>
              </View>
            ))}
          </View>
        )}
        {!!lead.customerNote?.trim() && <Field label="Customer note" value={lead.customerNote} />}
        {lead.attachmentCount > 0 && (
          <View style={styles.field}>
            <Text style={styles.key}>Attachments ({lead.attachmentCount})</Text>
            {lead.attachmentPublicIds.length > 0 ? (
              <AttachmentGallery publicIds={lead.attachmentPublicIds} />
            ) : (
              <Text style={styles.value}>Upgrade your plan to view the customer’s photos.</Text>
            )}
          </View>
        )}
        <Row label="Respond by" value={formatDateTime(lead.expiresAt)} />
      </View>

      <ResponseArea lead={lead} currency={currency} onChanged={() => void load()} />
    </Screen>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.key}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.key}>{label}</Text>
      <Text style={[styles.value, styles.detailValue]}>{value}</Text>
    </View>
  );
}

function formatAddress(lead: ProviderLeadView): string {
  const a = lead.address;
  return [a.streetAddress, a.buildingName, a.aptNo ? `Apt ${a.aptNo}` : null, a.area, a.cityName]
    .filter((p): p is string => !!p)
    .join(', ');
}

function ResponseArea({
  lead,
  currency,
  onChanged,
}: {
  lead: ProviderLeadView;
  currency: string;
  onChanged: () => void;
}) {
  if (lead.state === 'quoted' || lead.state === 'shortlisted' || lead.state === 'won' || lead.state === 'lost') {
    const title =
      lead.state === 'won'
        ? 'You won this job'
        : lead.state === 'lost'
          ? 'This job was awarded to another provider'
          : 'You have sent a quotation for this lead';
    return (
      <View style={[styles.notice, styles.noticeInfo]}>
        <Text style={styles.noticeTitle}>{title}</Text>
        <Text style={styles.noticeText}>See its current status on the Quotations tab.</Text>
        <Button title="Go to quotations" variant="outline" onPress={() => router.push('/quotations')} />
      </View>
    );
  }
  if (lead.state === 'declined') {
    return (
      <View style={[styles.notice, styles.noticeMuted]}>
        <Text style={styles.noticeTitle}>You declined this lead</Text>
      </View>
    );
  }
  if (!lead.canRespond) {
    return (
      <View style={[styles.notice, styles.noticeWarn]}>
        <Text style={styles.noticeTitle}>Cannot respond</Text>
        <Text style={styles.noticeText}>
          {lead.cannotRespondReason ?? 'This lead is not currently open for responses.'}
        </Text>
      </View>
    );
  }
  return <QuotationForm lead={lead} currency={currency} onChanged={onChanged} />;
}

function QuotationForm({
  lead,
  currency,
  onChanged,
}: {
  lead: ProviderLeadView;
  currency: string;
  onChanged: () => void;
}) {
  const [price, setPrice] = useState('');
  const [duration, setDuration] = useState('');
  const [unit, setUnit] = useState<DurationUnit>('days');
  const [validUntil, setValidUntil] = useState(() => dateInDays(DEFAULT_VALIDITY_DAYS));
  const [message, setMessage] = useState('');
  const [included, setIncluded] = useState('');
  const [excluded, setExcluded] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [attachments, setAttachments] = useState<MediaAsset[]>([]);
  const [uploading, setUploading] = useState(false);

  const validate = (): string | null => {
    const amount = Number.parseFloat(price.replace(',', '.').trim());
    if (!Number.isFinite(amount) || amount <= 0) return 'Enter a price greater than zero.';
    if (amount > MAX_PRICE) return 'That price is too high.';
    if (!message.trim()) return 'Please write a message to the customer.';
    if (!validUntil || new Date(`${validUntil}T23:59:59`).getTime() <= Date.now()) {
      return 'The validity date must be in the future.';
    }
    if (duration.trim()) {
      const n = Number(duration.trim());
      if (!Number.isInteger(n) || n < 1 || n > MAX_DURATION) return `Duration must be between 1 and ${MAX_DURATION}.`;
    }
    for (const [name, list] of [
      ['What’s included', lines(included)],
      ['Not included', lines(excluded)],
    ] as const) {
      if (list.length > MAX_LIST_ITEMS) return `${name}: at most ${MAX_LIST_ITEMS} lines.`;
      if (list.some((l) => l.length > MAX_LIST_ITEM_LENGTH)) {
        return `${name}: each line can be at most ${MAX_LIST_ITEM_LENGTH} characters.`;
      }
    }
    return null;
  };

  const send = async () => {
    if (busy) return;
    if (uploading) {
      setError('Please wait until your photos finish uploading.');
      return;
    }
    const problem = validate();
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      const inc = lines(included);
      const exc = lines(excluded);
      await submitQuotation({
        quoteRequestId: lead.quoteRequestId,
        itemId: lead.itemId,
        amountMinor: Math.round(Number.parseFloat(price.replace(',', '.').trim()) * 100),
        message: message.trim(),
        validUntil,
        ...(duration.trim() ? { estimatedDuration: { value: Number(duration.trim()), unit } } : {}),
        ...(inc.length ? { inclusions: inc } : {}),
        ...(exc.length ? { exclusions: exc } : {}),
        ...(attachments.length ? { attachmentPublicIds: attachments.map((a) => a.publicId) } : {}),
      });
      Alert.alert('Quotation sent', 'The customer has been notified.');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send your quotation.');
      setBusy(false);
    }
  };

  const decline = () => {
    Alert.alert('Decline this lead?', 'You won’t be able to send a quotation for it afterwards.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Decline',
        style: 'destructive',
        onPress: async () => {
          setDeclining(true);
          try {
            await declineLead(lead.leadAssignmentId);
            onChanged();
          } catch (err) {
            Alert.alert('Could not decline', err instanceof Error ? err.message : 'Please try again.');
            setDeclining(false);
          }
        },
      },
    ]);
  };

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Your quotation</Text>

      <View style={styles.formField}>
        <Text style={styles.label}>Your price</Text>
        <View style={styles.priceBox}>
          <Text style={styles.prefix}>{currency}</Text>
          <TextInput
            value={price}
            onChangeText={setPrice}
            placeholder="0.00"
            placeholderTextColor={colors.textTertiary}
            keyboardType="decimal-pad"
            style={styles.priceInput}
            accessibilityLabel={`Your price in ${currency}`}
            maxLength={12}
          />
        </View>
      </View>

      <View style={styles.formField}>
        <Text style={styles.label}>Estimated duration (optional)</Text>
        <View style={styles.durationRow}>
          <TextInput
            value={duration}
            onChangeText={(t) => setDuration(t.replace(/[^0-9]/g, ''))}
            placeholder="e.g. 4"
            placeholderTextColor={colors.textTertiary}
            keyboardType="number-pad"
            style={[styles.input, styles.durationInput]}
            accessibilityLabel="Estimated duration"
            maxLength={3}
          />
          <View style={styles.segment} accessibilityRole="radiogroup">
            {UNITS.map((u) => {
              const on = u.value === unit;
              return (
                <Pressable
                  key={u.value}
                  onPress={() => setUnit(u.value)}
                  style={[styles.segmentItem, on && styles.segmentOn]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}>
                  <Text
                    style={[styles.segmentText, on && styles.segmentTextOn]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.85}>
                    {u.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>

      <FormFieldInput
        field={VALID_UNTIL_FIELD}
        value={validUntil}
        onChange={(v) => setValidUntil(Array.isArray(v) ? (v[0] ?? '') : v)}
      />

      <View style={styles.formField}>
        <Text style={styles.label}>Message to the customer</Text>
        <TextInput
          value={message}
          onChangeText={setMessage}
          placeholder="Tell the customer why they should pick you…"
          placeholderTextColor={colors.textTertiary}
          multiline
          maxLength={MAX_MESSAGE}
          style={[styles.input, styles.textarea]}
          textAlignVertical="top"
          accessibilityLabel="Message to the customer"
        />
        <Text style={styles.counter}>
          {message.length} / {MAX_MESSAGE}
        </Text>
      </View>

      <ListField label="What’s included (optional)" value={included} onChange={setIncluded} placeholder="All supplies included" />
      <ListField label="Not included (optional)" value={excluded} onChange={setExcluded} placeholder="Heavy furniture moving" />

      <AttachmentPicker
        value={attachments}
        onChange={setAttachments}
        onBusyChange={setUploading}
        label="Attachments (optional)"
        help="Add up to 10 site photos or sketches. Take a photo, choose from your phone, or reuse your uploads."
      />

      <FormError message={error} />
      <Button title="Send quotation" onPress={() => void send()} loading={busy} disabled={declining || uploading} />
      <Pressable
        onPress={decline}
        disabled={busy || declining}
        style={({ pressed }) => [styles.declineButton, (pressed || declining) && styles.pressed]}
        accessibilityRole="button">
        {declining ? (
          <ActivityIndicator color={colors.danger} />
        ) : (
          <Text style={styles.declineText}>Decline this lead</Text>
        )}
      </Pressable>
    </View>
  );
}

function ListField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <View style={styles.formField}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.help}>One item per line.</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.textTertiary}
        multiline
        style={[styles.input, styles.listInput]}
        textAlignVertical="top"
        accessibilityLabel={label}
        maxLength={MAX_LIST_ITEMS * (MAX_LIST_ITEM_LENGTH + 1)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  loader: { paddingTop: 32 },
  head: { gap: 6 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  title: { flex: 1, fontSize: 24, lineHeight: 30, fontWeight: '700', color: colors.text },
  pill: { marginTop: 4, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  pillText: { fontSize: 12, fontWeight: '600' },
  subtitle: { fontSize: 14, color: colors.textSecondary },
  card: {
    gap: 14,
    padding: 16,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  contactBox: {
    gap: 6,
    padding: 14,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: '#c7d7fe',
  },
  contactName: { fontSize: 16, fontWeight: '600', color: colors.text },
  planLink: { color: colors.primary, fontWeight: '600' },
  field: { gap: 6 },
  key: { fontSize: 13, color: colors.textTertiary },
  value: { fontSize: 15, lineHeight: 21, color: colors.text },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  detailValue: { flexShrink: 1, textAlign: 'right' },
  notice: { gap: 8, padding: 16, borderRadius: 16, borderWidth: 1 },
  noticeInfo: { backgroundColor: colors.primarySoft, borderColor: '#c7d7fe' },
  noticeWarn: { backgroundColor: '#fffbeb', borderColor: '#fde68a' },
  noticeMuted: { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
  noticeTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  noticeText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  formField: { gap: 6 },
  label: { fontSize: 14, fontWeight: '500', color: colors.label },
  help: { fontSize: 13, color: colors.textTertiary },
  input: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.field,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  priceBox: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.field,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  prefix: {
    height: '100%',
    paddingHorizontal: 12,
    textAlignVertical: 'center',
    lineHeight: 46,
    fontSize: 15,
    fontWeight: '600',
    color: colors.label,
    backgroundColor: colors.surfaceSubtle,
    borderRightWidth: 1,
    borderRightColor: colors.border,
  },
  priceInput: { flex: 1, height: '100%', paddingHorizontal: 14, fontSize: 16, color: colors.text },
  durationRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  durationInput: { width: 72, height: 48 },
  segment: {
    flex: 1,
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    gap: 2,
    borderRadius: radius.field,
    backgroundColor: colors.surfaceSubtle,
  },
  segmentItem: { flex: 1, height: 42, paddingHorizontal: 2, alignItems: 'center', justifyContent: 'center', borderRadius: 9 },
  segmentOn: {
    backgroundColor: colors.surface,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  segmentText: { fontSize: 13, lineHeight: 16, fontWeight: '600', color: colors.textSecondary, textAlign: 'center' },
  segmentTextOn: { color: colors.text },
  textarea: { minHeight: 110, paddingTop: 12, paddingBottom: 12 },
  listInput: { minHeight: 84, paddingTop: 12, paddingBottom: 12 },
  counter: { alignSelf: 'flex-end', fontSize: 12, color: colors.textTertiary },
  declineButton: { height: 44, alignItems: 'center', justifyContent: 'center' },
  declineText: { fontSize: 15, fontWeight: '600', color: colors.danger },
  pressed: { opacity: 0.6 },
});
