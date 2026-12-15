import type {
  CreateReviewInput,
  Paginated,
  Quotation,
  QuoteRequest,
  QuoteRequestStatus,
  QuoteRequestSummary,
  Review,
} from '@businessplus/shared-types';

import { apiRequest } from '@/lib/api';

/**
 * Customer jobs: quote requests, their quotations and reviews.
 * Same endpoints and actions as the website's /dashboard pages.
 */

const enc = encodeURIComponent;

/** Lists come back as a bare array, a Paginated object, or wrapped under a key. */
function toPage<T>(payload: unknown, key: string, page: number, pageSize: number): Paginated<T> {
  const asPage = (items: T[]): Paginated<T> => ({
    items,
    page,
    pageSize,
    totalItems: items.length,
    totalPages: items.length ? 1 : 0,
    hasNextPage: false,
    hasPrevPage: page > 1,
  });
  if (Array.isArray(payload)) return asPage(payload as T[]);
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.items)) return obj as unknown as Paginated<T>;
    const inner = obj[key];
    if (Array.isArray(inner)) return asPage(inner as T[]);
    if (inner && typeof inner === 'object' && Array.isArray((inner as { items?: unknown }).items)) {
      return inner as Paginated<T>;
    }
  }
  return asPage([]);
}

export async function fetchQuoteRequests(
  opts: { status?: QuoteRequestStatus; page?: number; pageSize?: number } = {},
): Promise<Paginated<QuoteRequestSummary>> {
  const page = opts.page ?? 1;
  const pageSize = opts.pageSize ?? 20;
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (opts.status) params.set('status', opts.status);
  const payload = await apiRequest<unknown>(`/api/v1/quote-requests?${params.toString()}`);
  return toPage<QuoteRequestSummary>(payload, 'quoteRequests', page, pageSize);
}

export async function fetchQuoteRequest(id: string): Promise<QuoteRequest> {
  const payload = await apiRequest<unknown>(`/api/v1/quote-requests/${enc(id)}`);
  if (payload && typeof payload === 'object' && 'quoteRequest' in payload) {
    return (payload as { quoteRequest: QuoteRequest }).quoteRequest;
  }
  return payload as QuoteRequest;
}

export async function fetchItemQuotations(quoteRequestId: string, itemId: string): Promise<Quotation[]> {
  const payload = await apiRequest<unknown>(
    `/api/v1/quote-requests/${enc(quoteRequestId)}/items/${enc(itemId)}/quotations?page=1&pageSize=50`,
  );
  return toPage<Quotation>(payload, 'quotations', 1, 50).items.slice();
}

export function markQuotationViewed(id: string): Promise<unknown> {
  return apiRequest(`/api/v1/quotations/${enc(id)}/view`, { method: 'POST' });
}

export function setQuotationBestValue(id: string, isBestValue: boolean): Promise<unknown> {
  return apiRequest(`/api/v1/quotations/${enc(id)}/best-value`, { method: 'PATCH', json: { isBestValue } });
}

export function acceptQuotation(id: string): Promise<unknown> {
  return apiRequest(`/api/v1/quotations/${enc(id)}/accept`, { method: 'POST' });
}

export function rejectQuotation(id: string): Promise<unknown> {
  return apiRequest(`/api/v1/quotations/${enc(id)}/reject`, { method: 'POST', json: {} });
}

export function markItemComplete(quoteRequestId: string, itemId: string): Promise<unknown> {
  return apiRequest(`/api/v1/quote-requests/${enc(quoteRequestId)}/items/${enc(itemId)}/complete`, {
    method: 'POST',
  });
}

/** Quotation ids this customer has already reviewed (removed reviews don't count). */
export async function fetchReviewedQuotationIds(): Promise<Set<string>> {
  const payload = await apiRequest<unknown>('/api/v1/reviews/me?page=1&pageSize=100');
  const reviews = toPage<Review>(payload, 'reviews', 1, 100).items;
  return new Set(reviews.filter((r) => r.status !== 'removed').map((r) => r.quotationId));
}

export function createReview(input: CreateReviewInput): Promise<Review> {
  return apiRequest<Review>('/api/v1/reviews', { method: 'POST', json: input });
}
