/**
 * @businessplus/web - review read fetchers
 *
 * Server-Component-safe read fetchers for review endpoints. Parallel
 * to `lib/quotation.ts` and `lib/quote-request.ts`: this file is the
 * single boundary between the Web app and the review reads.
 * Components import from here; they never call `authedApiFetch` for
 * `/reviews/*` directly.
 *
 * ---------------------------------------------------------------------
 * SCOPE - READS ONLY
 * ---------------------------------------------------------------------
 *
 *   This file exposes THREE fetchers:
 *
 *     fetchReview(id)                  GET /reviews/:id
 *                                      one review by id (any auth)
 *
 *     fetchMyReviews()                 GET /reviews/me
 *                                      the caller's own history (customer)
 *
 *     fetchProviderReviews(providerId) GET /reviews?providerId=<id>
 *                                      a provider's received reviews (public)
 *
 *   The review mutations -- create, edit, delete, reply, flag -- do
 *   not live here. They belong in `lib/actions/review.action.ts` as
 *   Server Actions, matching the established pattern
 *   (`lib/cart.ts` reads, `lib/actions/cart.action.ts` mutates).
 *
 * ---------------------------------------------------------------------
 * ENDPOINT SHAPES
 * ---------------------------------------------------------------------
 *
 *   GET /reviews/:id
 *
 *     Handler:  `review.controller.ts` -> `getReviewHandler`.
 *     Auth:     `authenticate` (any signed-in user).
 *     Service:  `reviewService.getReviewForUser(reviewId, userId, role)`
 *               resolves ownership by role:
 *                 admin    -> always allowed
 *                 customer -> must own the review
 *                 provider -> must be the review's subject
 *               A foreign review yields 404 (never 403 -- codebase-
 *               wide ownership rule, handoff section 20).
 *
 *     Response: `{ success: true, data: { Review }, message: "..." }`
 *
 *   GET /reviews/me
 *
 *     Handler:  `review.controller.ts` -> `listMyReviewsHandler`.
 *     Auth:     `authenticate` + `authorize('customer')` -- the
 *               customer's own review history. A provider or admin
 *               calling this hits a 403.
 *     Service:  `reviewService.listMyReviews(userId, query)` -- no
 *               status filter; a customer sees their own pending /
 *               flagged / rejected / removed reviews.
 *
 *     Response: a `Paginated<Review>` envelope (via `sendPaginated`).
 *
 *   GET /reviews?providerId=<id>
 *
 *     Handler:  `review.controller.ts` -> `listProviderReviewsHandler`.
 *     Auth:     NONE -- this is the public provider review surface.
 *               The route has no `authenticate` middleware. The
 *               service forces `status: 'published'` on the query so
 *               the endpoint has no way to leak a pending / flagged
 *               / rejected / removed review.
 *     Service:  `reviewService.listProviderReviews(providerId, query)`
 *
 *     Response: a `Paginated<Review>` envelope (via `sendPaginated`).
 *
 *     The provider reviews page uses this endpoint to load its list.
 *     Because the endpoint forces `status: 'published'`, the list
 *     shows only reviews the provider can reply to -- which matches
 *     the `replyToReview` service precondition ("cannot reply to
 *     non-published review"). No new endpoint needed.
 *
 * ---------------------------------------------------------------------
 * WHY THE FETCHERS RETURN NULL FOR 401 AND 404
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `lib/quotation.ts` and `lib/quote-request.ts`:
 *
 *     401 -- visitor is signed out. The consuming pages guard with
 *            `requireSession()`; a 401 at this layer means the
 *            session dropped mid-render. Render a signed-out shell
 *            rather than crash.
 *
 *     404 -- the review does not exist, was removed by its author
 *            (`status: 'removed'`), was rejected by an admin, or does
 *            not belong to the caller. The wire intentionally cannot
 *            distinguish these (a foreign review is indistinguishable
 *            from a nonexistent one).
 *
 *   Every other failure throws. Silent swallowing of a 500 would hide
 *   real bugs.
 *
 * ---------------------------------------------------------------------
 * WHAT THESE FETCHERS DO NOT DO
 * ---------------------------------------------------------------------
 *
 *   - Do NOT load the provider's display name or avatar. The `Review`
 *     DTO carries `providerId` (a User ObjectId), not a resolved
 *     `providerName`. The list pages render `serviceName` in the
 *     primary title slot; enriching the DTO with `providerName` is a
 *     future API change (see handoff).
 *
 *   - Do NOT load the customer's display name. Same reasoning -- the
 *     customer already knows who they are.
 *
 *   - Do NOT resolve Cloudinary public IDs into URLs. The Cloudinary
 *     URL builder for reads does not exist yet (handoff Known Issue K);
 *     `photoPublicIds` are carried through verbatim.
 *
 *   - Do NOT fetch the review's comments thread. `ReviewComment` is a
 *     separate collection with its own future fetcher.
 *
 * ---------------------------------------------------------------------
 * NO React.cache()
 * ---------------------------------------------------------------------
 *
 *   Review data is user-scoped and mutates as customers edit or
 *   providers reply. Same discipline as `lib/cart.ts` and
 *   `lib/quotation.ts`. See handoff Lesson #199.
 */

import type {
  Paginated,
  Review,
  ReviewSortField,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from './api';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Default page size for list fetchers. Matches `/dashboard/jobs`,
 * `/provider/leads`, and `/provider/notifications`.
 */
const DEFAULT_PAGE_SIZE = 20;

// -----------------------------------------------------------------------------
// Query types
// -----------------------------------------------------------------------------

/**
 * Query options for `fetchMyReviews`. Mirrors the subset of
 * `ReviewListQuery` that makes sense for the customer's own history.
 *
 * `providerId` / `customerId` are omitted -- the endpoint implicitly
 * scopes to the caller.
 */
export interface FetchMyReviewsQuery {
  /** 1-based page number. Defaults to 1. */
  readonly page?: number;

  /** Rows per page. Defaults to `DEFAULT_PAGE_SIZE`. */
  readonly pageSize?: number;

  /** Sort order. Defaults to the API's `'recent'`. */
  readonly sort?: ReviewSortField;

  /** Narrow by minimum rating (1-5). */
  readonly minRating?: number;

  /** Narrow by maximum rating (1-5). */
  readonly maxRating?: number;

  /** Narrow to a single service by its slug. */
  readonly serviceSlug?: string;
}

/**
 * Query options for `fetchProviderReviews`. Same shape as
 * `FetchMyReviewsQuery` minus the fields that only make sense for
 * the caller's own history.
 *
 * `providerId` is required -- passed as a separate argument.
 */
export interface FetchProviderReviewsQuery {
  /** 1-based page number. Defaults to 1. */
  readonly page?: number;

  /** Rows per page. Defaults to `DEFAULT_PAGE_SIZE`. */
  readonly pageSize?: number;

  /** Sort order. Defaults to the API's `'recent'`. */
  readonly sort?: ReviewSortField;

  /** Narrow by minimum rating (1-5). */
  readonly minRating?: number;

  /** Narrow by maximum rating (1-5). */
  readonly maxRating?: number;

  /** Narrow to a single service by its slug. */
  readonly serviceSlug?: string;
}

// -----------------------------------------------------------------------------
// Shared query builder
// -----------------------------------------------------------------------------

/**
 * Build the query object for a paginated review list. Used by both
 * `fetchMyReviews` and `fetchProviderReviews` -- the two endpoints
 * accept the same query params; only the URL differs.
 *
 * `undefined` fields are dropped rather than serialized as
 * `?sort=undefined`.
 */
function buildListQuery(
  query: FetchMyReviewsQuery | FetchProviderReviewsQuery,
): Record<string, string | number> {
  const params: Record<string, string | number> = {
    page: query.page ?? 1,
    pageSize: query.pageSize ?? DEFAULT_PAGE_SIZE,
  };
  if (query.sort !== undefined) {
    params.sort = query.sort;
  }
  if (query.minRating !== undefined) {
    params.minRating = query.minRating;
  }
  if (query.maxRating !== undefined) {
    params.maxRating = query.maxRating;
  }
  if (query.serviceSlug !== undefined && query.serviceSlug.length > 0) {
    params.serviceSlug = query.serviceSlug;
  }
  return params;
}

/**
 * Adapt an unknown payload into a `Paginated<Review>`. Shared by both
 * list fetchers -- the API returns the same envelope shape from
 * `/reviews/me` and `/reviews?providerId=<id>`.
 *
 * Defense in depth against an envelope change upstream -- the
 * fallback fields preserve a stable shape for the caller.
 */
function adaptPaginatedReviews(
  payload: unknown,
): Paginated<Review> | null {
  if (payload === null || typeof payload !== 'object') {
    return null;
  }

  if (
    'items' in payload &&
    Array.isArray((payload as { items: unknown }).items)
  ) {
    const asRecord = payload as Record<string, unknown>;
    const items = asRecord.items as readonly Review[];
    return {
      items,
      page: typeof asRecord.page === 'number' ? asRecord.page : 1,
      pageSize:
        typeof asRecord.pageSize === 'number'
          ? asRecord.pageSize
          : DEFAULT_PAGE_SIZE,
      totalItems:
        typeof asRecord.totalItems === 'number'
          ? asRecord.totalItems
          : items.length,
      totalPages:
        typeof asRecord.totalPages === 'number' ? asRecord.totalPages : 1,
      hasNextPage:
        typeof asRecord.hasNextPage === 'boolean'
          ? asRecord.hasNextPage
          : false,
      hasPrevPage:
        typeof asRecord.hasPrevPage === 'boolean'
          ? asRecord.hasPrevPage
          : false,
    };
  }

  return null;
}

// -----------------------------------------------------------------------------
// Reads -- single review
// -----------------------------------------------------------------------------

/**
 * Fetch a single review by its ObjectId.
 *
 * Returns `null` when the visitor is signed out (401), the review
 * does not exist (404), or the review exists but does not belong to
 * the caller (404, indistinguishable from nonexistence by contract).
 *
 * NOT wrapped in `React.cache()` -- see the file header.
 */
export async function fetchReview(id: string): Promise<Review | null> {
  const path = `/reviews/${encodeURIComponent(id)}`;

  try {
    const payload = await authedApiFetch<Review>(path);
    if (payload === null || typeof payload !== 'object') {
      return null;
    }
    return payload;
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.status === 401 || err.status === 404)
    ) {
      return null;
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// Reads -- caller's history
// -----------------------------------------------------------------------------

/**
 * Fetch a page of the caller's own reviews, newest first.
 *
 * Returns `null` when the visitor is signed out (401), is not a
 * customer (403), or the payload shape is unrecognizable. Callers
 * treat null as "render an empty list".
 *
 * NOT wrapped in `React.cache()` -- see the file header.
 */
export async function fetchMyReviews(
  query: FetchMyReviewsQuery = {},
): Promise<Paginated<Review> | null> {
  try {
    const payload = await authedApiFetch<unknown>('/reviews/me', {
      query: buildListQuery(query),
    });
    return adaptPaginatedReviews(payload);
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.status === 401 || err.status === 403)
    ) {
      return null;
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// Reads -- a provider's received reviews
// -----------------------------------------------------------------------------

/**
 * Fetch a page of a provider's received reviews. The endpoint is
 * public -- the caller does not need to be signed in -- but the
 * service forces `status: 'published'`, so only reviews the provider
 * can reply to are returned.
 *
 * `providerId` is the provider's User ObjectId as a hex string.
 *
 * Returns `null` on an unrecognizable payload. Unlike the other
 * fetchers, there is no 401/403 to collapse -- the endpoint has no
 * auth middleware. A 404 (provider does not exist) is also treated
 * as `null` for consistency with the other list fetchers.
 *
 * NOT wrapped in `React.cache()` -- see the file header.
 */
export async function fetchProviderReviews(
  providerId: string,
  query: FetchProviderReviewsQuery = {},
): Promise<Paginated<Review> | null> {
  const params = buildListQuery(query);
  params.providerId = providerId;

  try {
    const payload = await authedApiFetch<unknown>('/reviews', {
      query: params,
    });
    return adaptPaginatedReviews(payload);
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.status === 401 || err.status === 403 || err.status === 404)
    ) {
      return null;
    }
    throw err;
  }
}