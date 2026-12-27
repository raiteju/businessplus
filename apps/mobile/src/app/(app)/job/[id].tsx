import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { Quotation, QuoteRequest, QuoteRequestItem } from '@businessplus/shared-types';

import { AttachmentGallery } from '@/components/AttachmentGallery';
import { ContactLinks } from '@/components/ContactLinks';
import { StatusPill } from '@/components/StatusPill';
import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { useApiData } from '@/hooks/useApiData';
import { formatMoney } from '@/lib/format';
import {
  acceptQuotation,
  createReview,
  fetchItemQuotations,
  fetchQuoteRequest,
  fetchReviewedQuotationIds,
  markItemComplete,
  markQuotationViewed,
  rejectQuotation,
  setQuotationBestValue,
} from '@/lib/jobs';
import { ITEM_STATUS, formatDateTime, formatDuration } from '@/lib/labels';
import { colors, radius } from '@/theme';

type JobData = {
  request: QuoteRequest;
  quotations: Record<string, Quotation[]>;
  reviewed: Set<string>;
};

const TERMINAL = new Set(['accepted', 'rejected', 'withdrawn', 'expired']);
const REVIEW_MAX = 4000;

async function loadJob(id: string): Promise<JobData> {
  const [request, reviewed] = await Promise.all([fetchQuoteRequest(id), fetchReviewedQuotationIds().catch(() => new Set<string>())]);
  const lists = await Promise.all(request.items.map((item) => fetchItemQuotations(request.id, item.id).catch(() => [])));
  const quotations: Record<string, Quotation[]> = {};
  request.items.forEach((item, i) => {
    quotations[item.id] = lists[i] ?? [];
  });
  return { request, quotations, reviewed };
}

/** One quote request: its services, the quotations received, and the customer's actions. */
export default function JobScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const job = useApiData(() => loadJob(id), [id]);
  const viewedOnce = useRef(new Set<string>());

  // Like the website: opening the job marks new quotations as viewed (fire-and-forget).
  useEffect(() => {
    if (!job.data) return;
    for (const list of Object.values(job.data.quotations)) {
      for (const q of list) {
        if (q.status === 'submitted' && !viewedOnce.current.has(q.id)) {
          viewedOnce.current.add(q.id);
          void markQuotationViewed(q.id).catch(() => undefined);
        }
      }
    }
  }, [job.data]);

  const request = job.data?.request;

  return (
    <Screen>
      <StackHeader title={request?.refNumber ?? 'Job'} />
      {job.loading && !job.data ? (
        <ActivityIndicator style={styles.loader} color={colors.primary} />
      ) : job.error && !job.data ? (
        <View style={styles.block}>
          <FormError message={job.error} />
          <Button title="Try again" variant="outline" onPress={job.reload} />
        </View>
      ) : request && job.data ? (
        <>
          <View style={styles.summary}>
            <StatusPill status={request.status} />
            <Text style={styles.meta}>Posted {formatDateTime(request.createdAt)}</Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardLabel}>Job location</Text>
            <Text style={styles.cardText}>
              {[request.address.aptNo, request.address.buildingName, request.address.streetAddress, request.address.cityName]
                .filter(Boolean)
                .join(', ')}
            </Text>
            {!!request.customerNote && (
              <>
                <Text style={[styles.cardLabel, styles.spaced]}>Your note</Text>
                <Text style={styles.cardText}>{request.customerNote}</Text>
              </>
            )}
          </View>

          {request.items.map((item) => (
            <ItemSection
              key={item.id}
              request={request}
              item={item}
              quotations={job.data?.quotations[item.id] ?? []}
              reviewed={job.data?.reviewed ?? new Set()}
              onChanged={job.reload}
            />
          ))}
        </>
      ) : null}
    </Screen>
  );
}

function ItemSection({
  request,
  item,
  quotations,
  reviewed,
  onChanged,
}: {
  request: QuoteRequest;
  item: QuoteRequestItem;
  quotations: Quotation[];
  reviewed: Set<string>;
  onChanged: () => void;
}) {
  const accepted = quotations.find((q) => q.status === 'accepted');
  const isCompleted = item.status === 'completed';
  const [completing, setCompleting] = useState(false);

  const complete = () =>
    Alert.alert('Mark this job as complete?', 'Confirm that the provider has finished this work.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Yes, mark complete',
        onPress: async () => {
          setCompleting(true);
          try {
            await markItemComplete(request.id, item.id);
            onChanged();
          } catch (err) {
            Alert.alert('Could not complete', err instanceof Error ? err.message : 'Please try again.');
          } finally {
            setCompleting(false);
          }
        },
      },
    ]);

  return (
    <View style={styles.block}>
      <View style={styles.itemHeader}>
        <Text style={styles.itemTitle}>{item.service.serviceName}</Text>
        <Text style={styles.itemStatus}>{ITEM_STATUS[item.status] ?? item.status}</Text>
      </View>

      {quotations.length === 0 ? (
        <Text style={styles.waiting}>No quotations yet. You’ll be notified when providers respond.</Text>
      ) : (
        quotations.map((q) => (
          <QuotationCard key={q.id} quotation={q} locked={!!accepted || isCompleted} onChanged={onChanged} />
        ))
      )}

      {accepted && !isCompleted && <Button title="Mark as complete" onPress={complete} loading={completing} />}
      {accepted && isCompleted && !reviewed.has(accepted.id) && (
        <ReviewBox quotationId={accepted.id} providerName={accepted.provider.businessName} onDone={onChanged} />
      )}
      {accepted && isCompleted && reviewed.has(accepted.id) && (
        <Text style={styles.reviewed}>Thanks — you reviewed {accepted.provider.businessName}.</Text>
      )}
    </View>
  );
}

function QuotationCard({ quotation: q, locked, onChanged }: { quotation: Quotation; locked: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState<'accept' | 'reject' | 'best' | null>(null);
  const [expanded, setExpanded] = useState(false);
  const canAct = !TERMINAL.has(q.status) && !locked;

  const run = async (kind: 'accept' | 'reject' | 'best', action: () => Promise<unknown>) => {
    setBusy(kind);
    try {
      await action();
      onChanged();
    } catch (err) {
      Alert.alert('Something went wrong', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const confirmAccept = () =>
    Alert.alert(
      'Accept this quotation?',
      `${q.provider.businessName} · ${formatMoney(q.amount)}. Other quotations for this service will be closed.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Accept', onPress: () => void run('accept', () => acceptQuotation(q.id)) },
      ],
    );

  const confirmReject = () =>
    Alert.alert('Reject this quotation?', `${q.provider.businessName} will be told you’ve declined.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Reject', style: 'destructive', onPress: () => void run('reject', () => rejectQuotation(q.id)) },
    ]);

  return (
    <View style={[styles.quote, q.status === 'accepted' && styles.quoteAccepted]}>
      <View style={styles.quoteTop}>
        <View style={styles.flex}>
          <Pressable
            onPress={() => router.push({ pathname: '/providers/[id]', params: { id: q.provider.providerId } })}
            hitSlop={6}
            style={({ pressed }) => [styles.providerRow, pressed && styles.pressed]}
            accessibilityRole="link"
            accessibilityLabel={`View ${q.provider.businessName}’s profile`}>
            <Text style={styles.provider} numberOfLines={1}>
              {q.provider.businessName}
            </Text>
            {q.provider.verified && <Ionicons name="checkmark-circle" size={16} color={colors.primary} accessibilityLabel="Verified" />}
            <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
          </Pressable>
          <Text style={styles.rating}>
            ★ {q.provider.rating.toFixed(1)} ({q.provider.reviewCount}) · {q.provider.completedJobCount} jobs done
          </Text>
        </View>
        <View style={styles.priceBox}>
          <Text style={styles.price}>{formatMoney(q.amount)}</Text>
          {!!q.estimatedDuration && (
            <Text style={styles.duration}>{formatDuration(q.estimatedDuration.value, q.estimatedDuration.unit)}</Text>
          )}
        </View>
      </View>

      <View style={styles.tags}>
        {q.isBestValue && <Text style={[styles.tag, styles.tagBest]}>Best Value</Text>}
        {q.status === 'accepted' && <Text style={[styles.tag, styles.tagAccepted]}>Accepted</Text>}
        {q.status === 'rejected' && <Text style={styles.tag}>Rejected</Text>}
        {q.status === 'withdrawn' && <Text style={styles.tag}>Withdrawn</Text>}
        {q.status === 'expired' && <Text style={styles.tag}>Expired</Text>}
      </View>

      {!!q.message && (
        <Pressable onPress={() => setExpanded((v) => !v)} accessibilityRole="button" accessibilityLabel="Show full message">
          <Text style={styles.message} numberOfLines={expanded ? undefined : 3}>
            {q.message}
          </Text>
          {q.message.length > 140 && <Text style={styles.more}>{expanded ? 'Show less' : 'Read more'}</Text>}
        </Pressable>
      )}

      {q.providerContact ? (
        <View style={styles.contactBox}>
          <Text style={styles.contactTitle}>Contact provider</Text>
          <ContactLinks phone={q.providerContact.phone} email={q.providerContact.email} />
        </View>
      ) : q.contactLocked ? (
        <Text style={styles.contactLocked}>Contact details are shared after you accept this quotation.</Text>
      ) : null}

      {q.attachmentPublicIds.length > 0 && (
        <View style={styles.attachments}>
          <Text style={styles.attachmentsTitle}>Attachments ({q.attachmentPublicIds.length})</Text>
          <AttachmentGallery publicIds={q.attachmentPublicIds} />
        </View>
      )}

      {expanded && (q.inclusions.length > 0 || q.exclusions.length > 0) && (
        <View style={styles.lists}>
          {q.inclusions.map((x) => (
            <Text key={`in-${x}`} style={styles.listItem}>✓ {x}</Text>
          ))}
          {q.exclusions.map((x) => (
            <Text key={`ex-${x}`} style={styles.listItem}>✕ {x}</Text>
          ))}
        </View>
      )}

      {canAct && (
        <View style={styles.actions}>
          <Pressable
            onPress={() => void run('best', () => setQuotationBestValue(q.id, !q.isBestValue))}
            disabled={busy !== null}
            style={styles.bestButton}
            accessibilityRole="button"
            accessibilityState={{ selected: q.isBestValue }}>
            <Ionicons name={q.isBestValue ? 'star' : 'star-outline'} size={18} color={colors.primary} />
            <Text style={styles.bestText}>{q.isBestValue ? 'Best value' : 'Mark best value'}</Text>
          </Pressable>
          <View style={styles.actionRow}>
            <Button title="Reject" variant="outline" onPress={confirmReject} loading={busy === 'reject'} disabled={busy !== null} style={styles.flex} />
            <Button title="Accept" onPress={confirmAccept} loading={busy === 'accept'} disabled={busy !== null} style={styles.flex} />
          </View>
        </View>
      )}
    </View>
  );
}

function ReviewBox({ quotationId, providerName, onDone }: { quotationId: string; providerName: string; onDone: () => void }) {
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (busy || rating < 1) return;
    setBusy(true);
    setError(null);
    try {
      const text = body.trim();
      await createReview({ quotationId, rating, ...(text ? { body: text } : {}) });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send your review.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.review}>
      <Text style={styles.reviewTitle}>Leave a review for {providerName}</Text>
      <View style={styles.stars} accessibilityRole="radiogroup" accessibilityLabel="Star rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable
            key={n}
            onPress={() => setRating(n)}
            hitSlop={6}
            accessibilityRole="radio"
            accessibilityState={{ selected: rating === n }}
            accessibilityLabel={`${n} star${n === 1 ? '' : 's'}`}>
            <Ionicons name={n <= rating ? 'star' : 'star-outline'} size={32} color="#f59e0b" />
          </Pressable>
        ))}
      </View>
      <TextInput
        value={body}
        onChangeText={setBody}
        placeholder="Describe your experience with this provider. What went well? What could be better?"
        placeholderTextColor={colors.textTertiary}
        maxLength={REVIEW_MAX}
        multiline
        textAlignVertical="top"
        style={styles.reviewInput}
      />
      <FormError message={error} />
      <Button title="Submit review" onPress={() => void submit()} loading={busy} disabled={rating < 1} />
    </View>
  );
}

const styles = StyleSheet.create({
  contactBox: {
    gap: 6,
    padding: 12,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: '#c7d7fe',
  },
  contactTitle: { fontSize: 13, fontWeight: '600', color: colors.text },
  contactLocked: { fontSize: 13, lineHeight: 18, color: colors.textTertiary },
  attachments: { gap: 8 },
  attachmentsTitle: { fontSize: 14, fontWeight: '600', color: colors.label },
  loader: { paddingTop: 32 },
  flex: { flex: 1 },
  block: { gap: 12 },
  summary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  meta: { fontSize: 13, color: colors.textSecondary },
  card: { padding: 14, borderRadius: 16, backgroundColor: '#f8fafc', borderWidth: 1, borderColor: colors.borderSubtle },
  cardLabel: { fontSize: 12, fontWeight: '600', color: colors.textTertiary, textTransform: 'uppercase' },
  cardText: { fontSize: 15, lineHeight: 22, color: colors.text, marginTop: 4 },
  spaced: { marginTop: 12 },
  itemHeader: { gap: 2 },
  itemTitle: { fontSize: 18, fontWeight: '700', color: colors.text },
  itemStatus: { fontSize: 13, color: colors.textSecondary },
  waiting: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  quote: { gap: 10, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.borderSubtle, backgroundColor: colors.surface },
  quoteAccepted: { borderColor: colors.success, borderWidth: 1.5 },
  quoteTop: { flexDirection: 'row', gap: 12 },
  providerRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pressed: { opacity: 0.6 },
  provider: { flexShrink: 1, fontSize: 16, fontWeight: '600', color: colors.text },
  rating: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
  priceBox: { alignItems: 'flex-end' },
  price: { fontSize: 17, fontWeight: '700', color: colors.text },
  duration: { fontSize: 12, color: colors.textSecondary },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
    backgroundColor: colors.surfaceSubtle,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    overflow: 'hidden',
  },
  tagBest: { color: '#92400e', backgroundColor: '#fef3c7' },
  tagAccepted: { color: colors.success, backgroundColor: '#dcfce7' },
  message: { fontSize: 14, lineHeight: 21, color: colors.textSecondary },
  more: { fontSize: 13, fontWeight: '600', color: colors.primary, marginTop: 2 },
  lists: { gap: 4 },
  listItem: { fontSize: 14, color: colors.text },
  actions: { gap: 10 },
  bestButton: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', minHeight: 36 },
  bestText: { fontSize: 14, fontWeight: '600', color: colors.primary },
  actionRow: { flexDirection: 'row', gap: 10 },
  review: { gap: 12, padding: 14, borderRadius: 16, backgroundColor: '#f8fafc' },
  reviewTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
  stars: { flexDirection: 'row', gap: 8 },
  reviewInput: {
    minHeight: 110,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.field,
    padding: 14,
    fontSize: 15,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  reviewed: { fontSize: 14, color: colors.success },
});
