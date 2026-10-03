/**
 * @businessplus/web -- admin moderation fetcher
 *
 * Server-side read helpers for the admin console's Moderation
 * section. Two functions:
 *
 *   fetchAdminModerationOverview(query?)  -- GET /admin/moderation
 *   fetchAdminModerationLog(id)           -- GET /admin/moderation/:id
 *
 * Both are thin wrappers over `authedApiFetch`. They add nothing
 * structurally -- the auth token, envelope unwrap, timeout, and
 * error class all live in `api.ts`. What they add is:
 *
 *   1. A TYPED CALL SITE. `authedApiFetch<...>(...)` gives the
 *      caller a resolved type; the raw string route is confined to
 *      this file.
 *
 *   2. ONE PLACE TO CHANGE IF THE ROUTE MOVES. Every admin
 *      moderation read goes through this file.
 *
 *   3. 404 -> null ON THE DETAIL FETCH. "This log does not exist"
 *      is a NORMAL outcome -- a stale link, an id from a purged log,
 *      a hand-crafted URL. Translating it to `null` lets the caller
 *      decide whether to redirect or render a "not found" state,
 *      without the fetcher imposing a policy.
 *
 *      Same discipline as `admin-media.ts`, `admin-pricing.ts`,
 *      `admin-cities.ts`, `admin-countries.ts`, `admin-users.ts`,
 *      `admin-providers.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY THE OVERVIEW FETCHER KEEPS THE PAGINATED ENVELOPE
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `admin-media.ts` "WHY THE OVERVIEW FETCHER
 *   KEEPS THE PAGINATED ENVELOPE". Short version: the list endpoint
 *   returns the canonical `Paginated<AdminModerationSummary>` --
 *   seven fields including the derived `totalPages` /
 *   `hasNextPage` / `hasPrevPage`. The fetcher returns that whole
 *   shape, NOT just the `items` array. The caller needs the
 *   pagination metadata to render the page controls.
 *
 * ---------------------------------------------------------------------
 * WHY THE OVERVIEW FETCHER ACCEPTS A QUERY OBJECT
 * ---------------------------------------------------------------------
 *
 *   Seven filters matter to the operator:
 *
 *     - status: 'pending' | 'reviewed' | 'all'
 *     - action: 'allowed' | 'redacted' | 'rejected' | 'flagged'
 *     - surface: one of the nine ModerationSurface values
 *     - maxSeverity: 'low' | 'medium' | 'high'
 *     - userId: a User's Mongo ObjectId
 *     - page, pageSize (pagination)
 *
 *   The wire type `AdminModerationListQuery` declares all seven as
 *   OPTIONAL. The fetcher mirrors that shape: it takes an optional
 *   query object, forwards only the fields the caller supplied, and
 *   lets the API apply its own defaults.
 *
 *   See `admin-media.ts` "WHY THE OVERVIEW FETCHER ACCEPTS A QUERY
 *   OBJECT" for why this is an object param and not seven positional
 *   arguments.
 *
 * ---------------------------------------------------------------------
 * WHY NO React.cache AND NO CACHING DIRECTIVE
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the sibling admin fetchers:
 *
 *     - Each fetcher has exactly ONE consumer today
 *       (`/admin/moderation/page.tsx` and
 *       `/admin/moderation/[id]/page.tsx` respectively). Wrapping in
 *       `React.cache` would add a layer that never hits.
 *
 *     - `authedApiFetch` defaults to `cache: 'no-store'`. For admin
 *       reads that default is exactly correct: the queue changes on
 *       every content submission (any user, any surface) and the
 *       detail view must reflect the current `reviewedAt` on every
 *       render.
 *
 * ---------------------------------------------------------------------
 * THE TWO WIRE SHAPES
 * ---------------------------------------------------------------------
 *
 *   Both come from `@businessplus/shared-types/admin-moderation.ts`:
 *
 *     AdminModerationSummary  -- one row on the list (used by the
 *                                overview fetcher)
 *     AdminModerationView     -- the full log (used by the detail
 *                                fetcher). Carries `original`,
 *                                `sanitized`, `findings`, and
 *                                `reviewNote` -- fields the summary
 *                                deliberately omits.
 *
 *   The distinction is preserved here for the same reason it is
 *   preserved on the API side -- if a future detail field lands, the
 *   type split already exists and no caller changes.
 */

import { ApiError, authedApiFetch } from './api';

import type {
  AdminModerationListQuery,
  AdminModerationSummary,
  AdminModerationView,
  Paginated,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

/**
 * Fetch one page of the platform's moderation logs.
 *
 * Returns the canonical `Paginated<AdminModerationSummary>` -- seven
 * fields including the derived `totalPages` / `hasNextPage` /
 * `hasPrevPage`. See the file header "WHY THE OVERVIEW FETCHER KEEPS
 * THE PAGINATED ENVELOPE".
 *
 * The query is optional. Omitting it lets the API apply its own
 * defaults (`page=1`, `pageSize=24`, `status='pending'`, no other
 * filters). A caller that supplies a partial query (e.g.
 * `{ status: 'all' }`) inherits the API's defaults for the omitted
 * fields.
 *
 * ---------------------------------------------------------------------
 * QUERY SERIALIZATION
 * ---------------------------------------------------------------------
 *
 *   `authedApiFetch` takes a path string, not a params object. So
 *   this function translates the query object into a
 *   `?key=value&...` string before calling it.
 *
 *   Rules applied:
 *
 *     1. OMITTED FIELDS are omitted from the URL -- we do NOT
 *        serialize `undefined` as an empty value. This matters
 *        because the API treats "omitted" and "empty" differently
 *        for `status` (an explicit `status=all` is a different
 *        request than an omitted status that defaults to 'pending').
 *
 *     2. NO COMMA-SEPARATED LISTS. Unlike the media list (which has
 *        a `resourceTypes` array), every moderation filter is a
 *        scalar. `URLSearchParams` would handle the whole
 *        serialization; we build the params object explicitly for
 *        symmetry with the media fetcher and to keep the "omitted
 *        vs empty" discipline visible in one place.
 *
 *     3. `userId` is passed through verbatim. Validated at the API
 *        edge (24-hex ObjectId regex), so a caller that supplies a
 *        bad value gets a 422 -- not a silent empty list.
 *
 *     4. NUMBERS are stringified via `String(n)`. Same as media.
 */
export async function fetchAdminModerationOverview(
  query: AdminModerationListQuery = {},
): Promise<Paginated<AdminModerationSummary>> {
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
  if (query.action !== undefined) {
    params.set('action', query.action);
  }
  if (query.surface !== undefined) {
    params.set('surface', query.surface);
  }
  if (query.maxSeverity !== undefined) {
    params.set('maxSeverity', query.maxSeverity);
  }
  if (query.userId !== undefined) {
    params.set('userId', query.userId);
  }

  const qs = params.toString();
  const path =
    qs.length > 0 ? `/admin/moderation?${qs}` : '/admin/moderation';

  return await authedApiFetch<Paginated<AdminModerationSummary>>(path);
}

// -----------------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------------

/**
 * Fetch one moderation log by id.
 *
 * INCLUDES REVIEWED AND PENDING LOGS. The API's detail endpoint
 * returns rows regardless of `reviewedByAdmin` state -- the admin
 * audit workflow needs to render an already-reviewed log (with its
 * decision and note) after the review action. This fetcher does not
 * filter; the caller decides how to render.
 *
 * Returns `null` when the log does not exist -- the API responds
 * 404 with code `MODERATION_LOG_NOT_FOUND` (malformed id OR no
 * matching document, both indistinguishable to the caller by
 * design). Every other failure propagates as an `ApiError`.
 *
 * The caller (`/admin/moderation/[id]` page) treats `null` as "this
 * log does not exist" and calls Next.js's `notFound()`. The fetcher
 * does not impose a policy -- it reports the fact.
 *
 * @param id - the ModerationLog's Mongo ObjectId as a string.
 */
export async function fetchAdminModerationLog(
  id: string,
): Promise<AdminModerationView | null> {
  try {
    return await authedApiFetch<AdminModerationView>(
      `/admin/moderation/${id}`,
    );
  } catch (err) {
    // 404 -> null. The caller decides the UI response.
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}