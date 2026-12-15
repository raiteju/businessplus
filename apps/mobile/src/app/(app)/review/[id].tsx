import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { Review, ReviewFlagReason } from '@businessplus/shared-types';

import { Stars } from '@/components/Stars';
import { Button } from '@/components/ui/Button';
import { FormError } from '@/components/ui/FormError';
import { Screen } from '@/components/ui/Screen';
import { StackHeader } from '@/components/ui/StackHeader';
import { formatDateTime } from '@/lib/labels';
import { FLAG_REASONS, fetchReview, flagReview, MAX_FLAG_NOTE, MAX_REPLY, replyToReview } from '@/lib/reviews';
import { colors, radius } from '@/theme';

/** The app version of the website's /provider/reviews/[id] page. */
export default function ReviewDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [review, setReview] = useState<Review | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setReview(await fetchReview(id));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load this review.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!review) {
    return (
      <Screen background="#f8fafc">
        <StackHeader title="Review" />
        {loading ? (
          <ActivityIndicator style={styles.loader} color={colors.primary} />
        ) : (
          <>
            <FormError message={loadError ?? 'Could not load this review.'} />
            <Button title="Try again" variant="outline" onPress={() => void load()} />
          </>
        )}
      </Screen>
    );
  }

  return (
    <Screen background="#f8fafc">
      <StackHeader title={review.refNumber} />

      <View style={styles.card}>
        <View style={styles.top}>
          <Stars rating={review.rating} size={20} />
          <Text style={styles.date}>{formatDateTime(review.createdAt)}</Text>
        </View>
        <Text style={styles.service}>{review.serviceName}</Text>
        <Text style={styles.customer}>by {review.customerName}</Text>
        {review.body?.trim() ? (
          <Text style={styles.body}>{review.body.trim()}</Text>
        ) : (
          <Text style={styles.muted}>The customer left a rating without a comment.</Text>
        )}
        {review.status !== 'published' && (
          <Text style={styles.statusNote}>
            {review.status === 'flagged'
              ? 'This review has been reported and is being checked by our team.'
              : review.status === 'pending'
                ? 'This review is not public yet.'
                : 'This review is hidden from your public profile.'}
          </Text>
        )}
      </View>

      {review.hasProviderReply && review.providerReply ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Your reply</Text>
          <Text style={styles.body}>{review.providerReply.body}</Text>
          <Text style={styles.date}>{formatDateTime(review.providerReply.createdAt)}</Text>
        </View>
      ) : (
        <ReplyForm reviewId={review.id} onReplied={setReview} />
      )}

      {review.status === 'published' && <ReportSection reviewId={review.id} onReported={() => void load()} />}
    </Screen>
  );
}

function ReplyForm({ reviewId, onReplied }: { reviewId: string; onReplied: (r: Review) => void }) {
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = () => {
    const text = body.trim();
    if (!text) {
      setError('Write a reply first.');
      return;
    }
    Alert.alert('Post this reply?', 'You can reply only once, and it will be public on your profile.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Post reply',
        onPress: async () => {
          setBusy(true);
          setError(null);
          try {
            onReplied(await replyToReview(reviewId, text));
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not post your reply.');
            setBusy(false);
          }
        },
      },
    ]);
  };

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Reply to this review</Text>
      <Text style={styles.help}>Your reply is public. You can reply once.</Text>
      <TextInput
        value={body}
        onChangeText={setBody}
        placeholder="Thank the customer or respond to their feedback…"
        placeholderTextColor={colors.textTertiary}
        multiline
        maxLength={MAX_REPLY}
        textAlignVertical="top"
        style={styles.textarea}
        accessibilityLabel="Your reply"
      />
      <Text style={styles.counter}>
        {body.length} / {MAX_REPLY}
      </Text>
      <FormError message={error} />
      <Button title="Post reply" onPress={send} loading={busy} />
    </View>
  );
}

function ReportSection({ reviewId, onReported }: { reviewId: string; onReported: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReviewFlagReason | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) {
    return (
      <Pressable onPress={() => setOpen(true)} style={styles.reportLink} accessibilityRole="button" hitSlop={6}>
        <Ionicons name="flag-outline" size={16} color={colors.textTertiary} />
        <Text style={styles.reportLinkText}>Report this review</Text>
      </Pressable>
    );
  }

  const submit = async () => {
    if (!reason) {
      setError('Choose a reason.');
      return;
    }
    if (reason === 'other' && !note.trim()) {
      setError('Please describe the problem.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await flagReview(reviewId, reason, note);
      Alert.alert('Report sent', 'Our team will review it.');
      onReported();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send your report.');
      setBusy(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Report this review</Text>
      <Text style={styles.help}>Tell us why this review breaks the rules. Our team checks every report.</Text>
      {FLAG_REASONS.map((r) => {
        const on = reason === r.value;
        return (
          <Pressable
            key={r.value}
            onPress={() => setReason(r.value)}
            style={styles.radioRow}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}>
            <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? colors.primary : colors.textTertiary} />
            <Text style={styles.radioText}>{r.label}</Text>
          </Pressable>
        );
      })}
      <TextInput
        value={note}
        onChangeText={setNote}
        placeholder={reason === 'other' ? 'Explain the problem (required)' : 'Additional details (optional)'}
        placeholderTextColor={colors.textTertiary}
        multiline
        maxLength={MAX_FLAG_NOTE}
        textAlignVertical="top"
        style={[styles.textarea, styles.noteInput]}
        accessibilityLabel="Report details"
      />
      <FormError message={error} />
      <Button title="Send report" variant="outline" onPress={() => void submit()} loading={busy} />
      <Button title="Cancel" variant="link" onPress={() => setOpen(false)} disabled={busy} />
    </View>
  );
}

const styles = StyleSheet.create({
  loader: { paddingTop: 32 },
  card: {
    gap: 10,
    padding: 16,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  date: { fontSize: 13, color: colors.textTertiary },
  service: { fontSize: 18, fontWeight: '700', color: colors.text },
  customer: { fontSize: 14, color: colors.textSecondary, marginTop: -4 },
  body: { fontSize: 15, lineHeight: 22, color: colors.text },
  muted: { fontSize: 14, color: colors.textTertiary, fontStyle: 'italic' },
  statusNote: {
    fontSize: 13,
    lineHeight: 18,
    color: '#78350f',
    backgroundColor: '#fffbeb',
    padding: 10,
    borderRadius: 10,
    overflow: 'hidden',
  },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  help: { fontSize: 13, lineHeight: 18, color: colors.textTertiary },
  textarea: {
    minHeight: 120,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 12,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.field,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  noteInput: { minHeight: 84 },
  counter: { alignSelf: 'flex-end', fontSize: 12, color: colors.textTertiary },
  reportLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 8 },
  reportLinkText: { fontSize: 14, fontWeight: '600', color: colors.textTertiary },
  radioRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  radioText: { flex: 1, fontSize: 15, color: colors.text },
});
