/**
 * @businessplus/web -- admin media fetcher
 *
 * Server-side read helpers for the admin console's Media section.
 * Two functions:
 *
 *   fetchAdminMediaOverview(query?)   -- GET /admin/media
 *   fetchAdminMediaAsset(id)          -- GET /admin/media/:id
 *
 * Both are thin wrappers over `authedApiFetch`. They add nothing
 * structurally -- the auth token, envelope unwrap, timeout, and
 * error class all live in `api.ts`. What they add is:
 *
 *   1. A TYPED CALL SITE. `authedApiFetch<...>(...)` gives the
 *      caller a resolved type; the raw string route is confined to
 *      this file.
 *
 *   2. ONE PLACE TO CHANGE IF THE ROUTE MOVES. Every admin media
 *      read goes through this file.
 *
 *   3. 404 -> null ON THE DETAIL FETCH. "This asset does not exist"
 *      is a NORMAL outcome -- a stale link, an id from a deleted
 *      asset, a hand-crafted URL. Translating it to `null` lets the
 *      caller decide whether to redirect or render a "not found"
 *      state, without the fetcher imposing a policy.
 *
 *      Same discipline as `admin-pricing.ts`, `admin-cities.ts`,
 *      `admin-countries.ts`, `admin-users.ts`, `admin-providers.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY THE OVERVIEW FETCHER KEEPS THE PAGINATED ENVELOPE
 * ---------------------------------------------------------------------
 *
 *   The API's list endpoint returns the canonical
 *   `Paginated<AdminMediaAssetSummary>` -- seven fields including
 *   the derived `totalPages` / `hasNextPage` / `hasPrevPage`. The
 *   fetcher returns that whole shape, NOT just the `items` array.
 *
 *   This is the KEY DIVERGENCE from `admin-pricing.ts`
 *   (`fetchAdminPricingOverview`): pricing is UNPAGINATED (six
 *   countries, always one screen), so its fetcher unwraps the
 *   envelope and returns a bare array. The media list is paginated
 *   -- an operator can scroll through thousands of assets -- so the
 *   caller needs the pagination metadata to render the page
 *   controls. Returning just the array would force every caller to
 *   re-implement the page navigation math.
 *
 *   Same posture as `fetchAdminCities` / `fetchAdminUsers` /
 *   `fetchAdminProviders`, which also keep the paginated envelope.
 *
 * ---------------------------------------------------------------------
 * WHY THE OVERVIEW FETCHER ACCEPTS A QUERY OBJECT
 * ---------------------------------------------------------------------
 *
 *   Three filters matter to the operator:
 *
 *     - status: 'live' | 'deleted' | 'all'
 *     - resourceTypes: image | video | raw
 *     - ownerId: a User's Mongo ObjectId
 *
 *   Plus pagination (`page`, `pageSize`).
 *
 *   The wire type `AdminMediaListQuery` (see
 *   `@businessplus/shared-types/admin-media.ts`) declares all five
 *   as OPTIONAL. The fetcher mirrors that shape: it takes an
 *   optional query object, forwards only the fields the caller
 *   supplied, and lets the API apply its own defaults.
 *
 *   The alternative -- a fetcher with five positional parameters --
 *   would be unreadable at the call site (`fetchAdminMediaOverview(
 *   'live', ['image'], null, 1, 24)` tells the reader nothing) and
 *   brittle to adding a sixth filter. An object param is the honest
 *   shape.
 *
 * ---------------------------------------------------------------------
 * WHY THE OVERVIEW FETCHER DOES NOT UNWRAP `.items`
 * ---------------------------------------------------------------------
 *
 *   See "WHY THE OVERVIEW FETCHER KEEPS THE PAGINATED ENVELOPE"
 *   above. `authedApiFetch` unwraps the API's outer `{ success,
 *   data, message }` envelope, so this file sees the
 *   `Paginated<T>` body directly. That body IS the return value --
 *   no further unwrapping.
 *
 * ---------------------------------------------------------------------
 * WHY THESE FETCHERS ARE NOT React.cache-WRAPPED
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the sibling admin fetchers. Each fetcher has
 *   exactly ONE consumer today:
 *
 *     - `fetchAdminMediaOverview` -- `/admin/media/page.tsx`
 *     - `fetchAdminMediaAsset`    -- `/admin/media/[id]/page.tsx`
 *                                    (Phase B; not built in this
 *                                    slice)
 *
 *   Wrapping them in `React.cache` would add a layer that never
 *   hits. If a future page needs the same data twice on one render,
 *   the cache wrapper goes at the CONSUMER level.
 *
 * ---------------------------------------------------------------------
 * WHY NO CACHING DIRECTIVE
 * ---------------------------------------------------------------------
 *
 *   `authedApiFetch` defaults to `cache: 'no-store'`. For admin
 *   reads that default is exactly correct: the list changes when
 *   any user uploads, registers, or deletes an asset, and the
 *   detail view must reflect the current `updatedAt` on every
 *   render.
 *
 *   So we deliberately do NOT pass `next: { revalidate: ... }`.
 *   Same rule the sibling fetchers document.
 *
 * ---------------------------------------------------------------------
 * THE TWO WIRE SHAPES
 * ---------------------------------------------------------------------
 *
 *   Both come from `@businessplus/shared-types/admin-media.ts`:
 *
 *     AdminMediaAssetSummary  -- one row on the list (used by the
 *                                overview fetcher)
 *     AdminMediaAssetView     -- the full asset (used by the detail
 *                                fetcher). Currently identical to
 *                                the summary plus `updatedAt`.
 *
 *   The distinction is preserved here for the same reason it is
 *   preserved on the API side -- if a future detail field lands
 *   (transform history, usage locations), the type split already
 *   exists and no caller changes.
 */

import { ApiError, authedApiFetch } from './api';

import type {
  AdminMediaAssetSummary,
  AdminMediaAssetView,
  AdminMediaListQuery,
  Paginated,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

/**
 * Fetch one page of the platform's media assets.
 *
 * Returns the canonical `Paginated<AdminMediaAssetSummary>` -- seven
 * fields including the derived `totalPages` / `hasNextPage` /
 * `hasPrevPage`. See the file header "WHY THE OVERVIEW FETCHER
 * KEEPS THE PAGINATED ENVELOPE".
 *
 * The query is optional. Omitting it lets the API apply its own
 * defaults (`page=1`, `pageSize=24`, `status='live'`, no filters).
 * A caller that supplies a partial query (`{ status: 'deleted' }`)
 * inherits the API's defaults for the omitted fields.
 *
 * ---------------------------------------------------------------------
 * QUERY SERIALIZATION -- WHY WE BUILD THE URL HERE
 * ---------------------------------------------------------------------
 *
 *   `authedApiFetch` takes a path string, not a params object. So
 *   this function must translate the query object into a
 *   `?key=value&...` string before calling it.
 *
 *   Rules applied:
 *
 *     1. OMITTED FIELDS are omitted from the URL -- we do NOT
 *        serialize `undefined` as an empty value. This matters
 *        because the API treats "omitted" and "empty" differently
 *        for some fields (`status=all` vs no status), and the wire
 *        contract is explicit about defaults being applied by the
 *        API layer, not the client.
 *
 *     2. `resourceTypes` IS SERIALIZED AS A COMMA-SEPARATED LIST.
 *        The wire contract declares the query param as
 *        `image,raw` (comma-joined), not repeated `resourceTypes=`
 *        pairs. `URLSearchParams` would produce the repeat form --
 *        we join by hand and append the single token.
 *
 *     3. `ownerId` and `status` are passed through verbatim. Both
 *        are validated at the API edge (24-hex ObjectId regex, and
 *        the `live|deleted|all` union respectively), so a caller
 *        that supplies a bad value gets a 422 -- not a silent
 *        empty list.
 *
 *     4. NUMBERS are stringified via `String(n)`. `URLSearchParams`
 *        would do the same; we are explicit here because the
 *        `Page`/`pageSize` values go through a regex-validated
 *        numeric string check on the API side, and a fractional
 *        `1.5` would be rejected there -- which is the correct
 *        behavior, and it starts with an honest stringify here.
 */
export async function fetchAdminMediaOverview(
  query: AdminMediaListQuery = {},
): Promise<Paginated<AdminMediaAssetSummary>> {
  const params = new URLSearchParams();

  if (query.page !== undefined) {
    params.set('page', String(query.page));
  }
  if (query.pageSize !== undefined) {
    params.set('pageSize', String(query.pageSize));
  }
  if (query.status !== undefined) {
    params.set('status', query.status);
  }
  if (query.ownerId !== undefined) {
    params.set('ownerId', query.ownerId);
  }
  if (
    query.resourceTypes !== undefined &&
    query.resourceTypes.length > 0
  ) {
    // Comma-separated, NOT repeated. See "QUERY SERIALIZATION" in
    // the function JSDoc.
    params.set('resourceTypes', query.resourceTypes.join(','));
  }

  const qs = params.toString();
  const path = qs.length > 0 ? `/admin/media?${qs}` : '/admin/media';

  return await authedApiFetch<Paginated<AdminMediaAssetSummary>>(path);
}

// -----------------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------------

/**
 * Fetch one media asset by id.
 *
 * INCLUDES SOFT-DELETED ASSETS. The API's detail endpoint returns
 * rows regardless of `deletedAt` state -- the admin audit workflow
 * needs to render a soft-deleted asset (with a "deleted at" badge)
 * after the delete action. This fetcher does not filter; the caller
 * decides how to render a deleted row.
 *
 * Returns `null` when the asset does not exist -- the API responds
 * 404 with code `MEDIA_NOT_FOUND` (malformed id OR no matching
 * document, both indistinguishable to the caller by design). Every
 * other failure propagates as an `ApiError`.
 *
 * The caller (`/admin/media/[id]` page, Phase B) treats `null` as
 * "this asset does not exist" and calls Next.js's `notFound()`. The
 * fetcher does not impose a policy -- it reports the fact.
 *
 * @param id - the MediaAsset's Mongo ObjectId as a string. NOT the
 *             Cloudinary publicId -- the API route is
 *             `/admin/media/:id`, and `id` is our primary key.
 */
export async function fetchAdminMediaAsset(
  id: string,
): Promise<AdminMediaAssetView | null> {
  try {
    return await authedApiFetch<AdminMediaAssetView>(
      `/admin/media/${id}`,
    );
  } catch (err) {
    // 404 -> null. The caller decides the UI response.
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}