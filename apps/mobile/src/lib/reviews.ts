import type { Paginated, Review, ReviewFlagReason, ReviewSortField } from '@businessplus/shared-types';

import { apiRequest } from '@/lib/api';

/**
 * Provider-side reviews — the same /reviews endpoints the website's
 * /provider/reviews pages use, so replies show on both.
 */

const enc = encodeURIComponent;

/** Same limits as the API (reply 2000, report note 1000). */
export const MAX_REPLY = 2000;
export const MAX_FLAG_NOTE = 1000;

export const FLAG_REASONS: { value: ReviewFlagReason; label: string }[] = [
  { value: 'spam', label: 'Spam or promotional content' },
  { value: 'abuse', label: 'Abusive or offensive language' },
  { value: 'off_topic', label: 'Off-topic / not about the job' },
  { value: 'false_information', label: 'Contains false information' },
  { value: 'conflict_of_interest', label: 'Conflict of interest' },
  { value: 'other', label: 'Other (please describe)' },
];

function toPage(payload: unknown, page: number, pageSize: number): Paginated<Review> {
  const obj = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const inner = (obj.reviews && typeof obj.reviews === 'object' ? obj.reviews : obj) as Record<string, unknown>;
  const items = Array.isArray(payload) ? (payload as Review[]) : Array.isArray(inner.items) ? (inner.items as Review[]) : [];
  return {
    items,
    page: typeof inner.page === 'number' ? inner.page : page,
    pageSize: typeof inner.pageSize === 'number' ? inner.pageSize : pageSize,
    totalItems: typeof inner.totalItems === 'number' ? inner.totalItems : items.length,
    totalPages: typeof inner.totalPages === 'number' ? inner.totalPages : items.length ? 1 : 0,
    hasNextPage: inner.hasNextPage === true,
    hasPrevPage: inner.hasPrevPage === true,
  };
}

/** Reviews about this provider. `providerId` is the provider's user id, as on the website. */
export async function fetchProviderReviews(
  providerUserId: string,
  opts: { sort?: ReviewSortField; page?: number; pageSize?: number } = {},
): Promise<Paginated<Review>> {
  const page = opts.page ?? 1;
  const pageSize = opts.pageSize ?? 20;
  const params = new URLSearchParams({
    providerId: providerUserId,
    page: String(page),
    pageSize: String(pageSize),
    sort: opts.sort ?? 'recent',
  });
  return toPage(await apiRequest<unknown>(`/api/v1/reviews?${params.toString()}`), page, pageSize);
}

function unwrap(payload: unknown): Review {
  if (payload && typeof payload === 'object' && 'review' in payload) return (payload as { review: Review }).review;
  return payload as Review;
}

export async function fetchReview(id: string): Promise<Review> {
  return unwrap(await apiRequest<unknown>(`/api/v1/reviews/${enc(id)}`));
}

export async function replyToReview(id: string, body: string): Promise<Review> {
  return unwrap(await apiRequest<unknown>(`/api/v1/reviews/${enc(id)}/reply`, { method: 'POST', json: { body } }));
}

export async function flagReview(id: string, reason: ReviewFlagReason, note?: string): Promise<void> {
  const trimmed = note?.trim();
  await apiRequest<unknown>(`/api/v1/reviews/${enc(id)}/flag`, {
    method: 'POST',
    json: trimmed ? { reason, note: trimmed } : { reason },
  });
}
