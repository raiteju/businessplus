/**
 * @businessplus/web -- admin banners fetcher
 *
 * Server-side read helpers for the admin console's Banners section.
 * Two functions:
 *
 *   fetchAdminBanners(query?)  -- GET /admin/banners
 *   fetchAdminBannerById(id)   -- GET /admin/banners/:id
 *
 * Both are thin wrappers over `authedApiFetch`. They add nothing
 * structurally -- the auth token, envelope unwrap, timeout, and
 * error class all live in `api.ts`. What they add is:
 *
 *   1. A TYPED CALL SITE. `authedApiFetch<...>(...)` gives the
 *      caller a resolved type; the raw string route is confined to
 *      this file.
 *
 *   2. ONE PLACE TO CHANGE IF THE ROUTE MOVES. Every admin banner
 *      read goes through this file.
 *
 *   3. 404 -> null ON THE DETAIL FETCH. "This banner does not
 *      exist" is a NORMAL outcome -- a stale link, an id from a
 *      deleted banner, a hand-crafted URL. Translating it to
 *      `null` lets the caller decide whether to redirect or render
 *      a "not found" state, without the fetcher imposing a policy.
 *
 *   Same discipline as `admin-media.ts`, `admin-pricing.ts`,
 *   `admin-cities.ts`, `admin-countries.ts`, `admin-users.ts`,
 *   `admin-providers.ts`, `admin-moderation.ts`.
 *
 * ---------------------------------------------------------------------
 * WIRE-TO-SHARED FIELD TRANSLATION -- totalItems, NOT total
 * ---------------------------------------------------------------------
 *
 *   The API's list envelope wraps the array under a resource-named
 *   key and exposes the pre-pagination count as `total`:
 *
 *     { banners: AdminBannerView[], total, page, pageSize }
 *
 *   The shared-types `Paginated<T>` contract uses a DIFFERENT name
 *   for the same number: `totalItems`. This is the same translation
 *   every sibling admin fetcher performs -- the API's `total` on the
 *   wire becomes `totalItems` on the shared type, so the SAME shape
 *   reaches every consumer regardless of which endpoint produced it.
 *
 *   WHY THE WIRE DOES NOT JUST USE `totalItems`:
 *
 *     The `total` name matches the sibling `admin-country` list
 *     envelope, which is the older shape (the country slice shipped
 *     before the shared `Paginated<T>` type was finalized). Changing
 *     the wire name to match would break the country controller's
 *     response for every existing client of that endpoint. Instead,
 *     the fetcher layer translates -- one line, one place, no wire
 *     breakage.
 *
 *   Same discipline as the moderation fetcher: the shared type is
 *   the CONSUMER contract; the fetcher reconciles the wire to it.
 *
 * ---------------------------------------------------------------------
 * WHY THE LIST FETCHER DERIVES THE PAGINATED ENVELOPE
 * ---------------------------------------------------------------------
 *
 *   The admin-banner controller returns FOUR fields:
 *
 *     { banners, total, page, pageSize }
 *
 *   The shared-types `Paginated<T>` contract declares SEVEN:
 *
 *     { items, page, pageSize, totalItems, totalPages,
 *       hasNextPage, hasPrevPage }
 *
 *   The three derived fields (`totalPages`, `hasNextPage`,
 *   `hasPrevPage`) are computed HERE rather than on the server.
 *
 *   WHY DERIVE ON THE CLIENT:
 *
 *     - The three fields are cheap arithmetic on numbers the API
 *       already ships. Doing it here keeps the API's list response
 *       identical to the sibling admin-country response -- one
 *       envelope convention across admin list endpoints that wrap
 *       in a resource-named key.
 *
 *     - The fetcher's RETURN TYPE is `Paginated<AdminBannerView>`
 *       regardless of the API's envelope. Callers see one shape;
 *       the derivation is an implementation detail of this file.
 *
 *   IF THE API LATER MOVES TO SENDING THE FULL SHAPE:
 *
 *     Delete the derivation block and change the `authedApiFetch`
 *     type parameter to `Paginated<AdminBannerView>` directly. The
 *     function signature and every caller stay identical -- exactly
 *     the kind of change the fetcher-boundary pattern is designed
 *     to localize.
 *
 * ---------------------------------------------------------------------
 * WHY NO React.cache AND NO CACHING DIRECTIVE
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the sibling admin fetchers:
 *
 *     - Each fetcher has exactly ONE consumer today
 *       (`/admin/banners/page.tsx` and
 *       `/admin/banners/[id]/page.tsx` respectively). Wrapping in
 *       `React.cache` would add a layer that never hits.
 *
 *     - `authedApiFetch` defaults to `cache: 'no-store'`. For admin
 *       reads that default is exactly correct: the banner list
 *       changes on every admin write, and the detail view must
 *       reflect the current `updatedAt` on every render.
 */

import { ApiError, authedApiFetch } from './api';

import type {
  AdminBannerView,
  BannerSlot,
  Paginated,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Query type
// -----------------------------------------------------------------------------

/**
 * The optional query object accepted by `fetchAdminBanners`. Every
 * field maps 1:1 to a query param on `GET /admin/banners`.
 *
 * Omitted fields are omitted from the URL -- the API applies its own
 * defaults (`page=1`, `pageSize=20`, no filter on the other three
 * axes).
 */
export interface FetchAdminBannersQuery {
  readonly page?: number;
  readonly pageSize?: number;
  readonly isActive?: boolean;
  readonly slot?: BannerSlot;
  readonly cityId?: string;
}

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

/**
 * Fetch one page of the platform's banners.
 *
 * Returns the canonical `Paginated<AdminBannerView>` -- seven fields
 * including the derived `totalPages` / `hasNextPage` / `hasPrevPage`.
 * See the file header "WHY THE LIST FETCHER DERIVES THE PAGINATED
 * ENVELOPE".
 *
 * SORT ORDER: the API returns banners sorted by `isActive`
 * descending, then `createdAt` descending -- active banners first,
 * newest within each group. The sort is server-side; the fetcher
 * does not re-order.
 *
 * Throws `ApiError` on any non-2xx response. Unlike the detail
 * fetcher, there is no 404-means-null case here -- a list endpoint
 * that returns 404 is a bug, not a legitimate empty result (the
 * empty case is `{ banners: [], total: 0 }` with a 200).
 */
export async function fetchAdminBanners(
  query: FetchAdminBannersQuery = {},
): Promise<Paginated<AdminBannerView>> {
  const params = new URLSearchParams();

  if (query.page !== undefined) {
    params.set('page', String(query.page));
  }
  if (query.pageSize !== undefined) {
    params.set('pageSize', String(query.pageSize));
  }
  if (query.isActive !== undefined) {
    // The API parses 'true' / 'false' as strings. Anything else
    // (including omitted) means "no filter on this axis".
    params.set('isActive', query.isActive ? 'true' : 'false');
  }
  if (query.slot !== undefined) {
    params.set('slot', query.slot);
  }
  if (query.cityId !== undefined) {
    params.set('cityId', query.cityId);
  }

  const qs = params.toString();
  const path = qs.length > 0 ? `/admin/banners?${qs}` : '/admin/banners';

  const raw = await authedApiFetch<{
    banners: AdminBannerView[];
    total: number;
    page: number;
    pageSize: number;
  }>(path);

  // Derive the three Paginated metadata fields the API does not
  // ship. See "WHY THE LIST FETCHER DERIVES THE PAGINATED
  // ENVELOPE" in the file header.
  //
  // `Math.max(1, ...)` guards the empty-result case: `total = 0`
  // would otherwise produce `totalPages = 0`, and page 1 of 0 pages
  // is a nonsense state for the pagination UI to render. The empty
  // list renders as "page 1 of 1" with zero items, which is honest.
  const totalPages = Math.max(1, Math.ceil(raw.total / raw.pageSize));

  return {
    items: raw.banners,
    page: raw.page,
    pageSize: raw.pageSize,
    // Wire field `total` -> shared-contract field `totalItems`. See
    // "WIRE-TO-SHARED FIELD TRANSLATION" in the file header for why
    // the names differ and why the translation lives here.
    totalItems: raw.total,
    totalPages,
    hasNextPage: raw.page < totalPages,
    hasPrevPage: raw.page > 1,
  };
}

// -----------------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------------

/**
 * Fetch one banner by id.
 *
 * Returns `null` when the banner does not exist -- the API responds
 * 404 with code `BANNER_NOT_FOUND` (malformed id OR no matching
 * document, both indistinguishable to the caller by design). Every
 * other failure propagates as an `ApiError`.
 *
 * The caller (`/admin/banners/[id]` page) treats `null` as "this
 * banner does not exist" and calls Next.js's `notFound()`. The
 * fetcher does not impose a policy -- it reports the fact.
 *
 * @param id - the Banner's Mongo ObjectId as a string.
 */
export async function fetchAdminBannerById(
  id: string,
): Promise<AdminBannerView | null> {
  try {
    return await authedApiFetch<AdminBannerView>(
      `/admin/banners/${id}`,
    );
  } catch (err) {
    // 404 -> null. The caller decides the UI response.
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}