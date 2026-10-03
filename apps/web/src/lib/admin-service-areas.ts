/**
 * @businessplus/web -- admin service-areas fetcher
 *
 * Server-side read helpers for the per-city availability toggle on a
 * service. Two functions:
 *
 *   fetchAdminServiceAreas(serviceId)          -- GET .../areas (list)
 *   fetchAdminServiceAreaById(areaId, serviceId) -- GET .../areas/:areaId
 *
 * Both are thin wrappers over `authedApiFetch`. They add nothing
 * structurally -- the auth token, envelope unwrap, timeout, and
 * error class all live in `api.ts`. What they add is:
 *
 *   1. A TYPED CALL SITE. `authedApiFetch<AdminServiceAreasListResult>(
 *      ...)` gives the caller a resolved type; the raw string route
 *      is confined to this file.
 *
 *   2. ONE PLACE TO CHANGE IF THE ROUTE MOVES. Every admin
 *      service-area read goes through this file.
 *
 *   3. NOT-FOUND AND MALFORMED-ID TRANSLATION TO null ON THE SINGLE
 *      FETCH. Same discipline as `admin-categories.ts`,
 *      `admin-services.ts`, and every sibling admin fetcher -- see
 *      that file's header for the full reasoning on why both 404
 *      AND 422 `PARAMS_VALIDATION_FAILED` collapse to `null`.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE IS SEPARATE FROM admin-services.ts
 * ---------------------------------------------------------------------
 *
 *   `admin-services.ts` covers the SERVICE resource -- list, detail,
 *   create, update, delete. This file covers its NESTED resource,
 *   the per-city availability rows.
 *
 *   Two structural reasons for the split:
 *
 *     1. THE URLS ARE DIFFERENT. `/admin/services/:serviceId/areas/*`
 *        is a nested path, not a flat one. Keeping those URLs in a
 *        file called `admin-services.ts` would force every future
 *        reader to scan past them when looking for the flat service
 *        reads.
 *
 *     2. THE WIRE SHAPES ARE DIFFERENT. `AdminServiceAreaView` is
 *        NOT `AdminServiceView` -- it describes a (service, city)
 *        join row, not a service. TypeScript would not catch a
 *        misuse if both shapes lived in one file with similar names;
 *        a separate file makes the boundary physical.
 *
 *   Same discipline as `admin-city-catalog.ts` (a companion read
 *   surface to `admin-cities.ts`) and `admin-pricing.ts`'s split
 *   from its own list/detail pair.
 *
 * ---------------------------------------------------------------------
 * THE TWO WIRE SHAPES
 * ---------------------------------------------------------------------
 *
 *   LIST (GET .../areas) unwraps to:
 *
 *     { areas: AdminServiceAreaView[] }
 *
 *   Payload key is `areas` (plural), matching the `services` /
 *   `categories` / `countries` convention in the sibling fetcher
 *   files.
 *
 *   SINGLE (GET .../areas/:areaId) unwraps to:
 *
 *     AdminServiceAreaView            (the resource itself, UNWRAPPED)
 *
 *   The single fetcher returns the view DIRECTLY, not
 *   `{ area: view }` -- matching the post-fix convention every
 *   sibling admin fetcher follows. See the category slice's
 *   tracker note about the wrapping bug.
 *
 *   The single fetcher's contract does NOT include a `Params`
 *   interface because the endpoint takes no query params. Both
 *   fetchers take positional arguments (ids), not an options object.
 *
 * ---------------------------------------------------------------------
 * WHY THESE FETCHERS ARE NOT React.cache-WRAPPED
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the sibling fetcher files. Each fetcher has
 *   exactly ONE consumer today:
 *
 *     - `fetchAdminServiceAreas`      -- the ServiceAreaPanel in the
 *                                        service detail page.
 *     - `fetchAdminServiceAreaById`   -- no consumer yet. Kept
 *                                        because the API has the
 *                                        endpoint and the fetcher is
 *                                        the boundary that owns the
 *                                        URL. A future slice (an
 *                                        "area detail" page, or an
 *                                        audit log that resolves a
 *                                        row by id) will find it.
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
 *   any admin pauses or unpauses a row, and the panel must reflect
 *   the current state on every render.
 *
 *   So we deliberately do NOT pass `next: { revalidate: ... }`.
 *   Same rule the sibling fetchers document.
 *
 * ---------------------------------------------------------------------
 * WHY THE IDS ARE NOT URL-ENCODED
 * ---------------------------------------------------------------------
 *
 *   Both ids are 24-character hexadecimal ObjectIds -- a fixed
 *   alphabet with no characters that require percent-encoding.
 *   Encoding them would be a no-op that obscures the pattern.
 *
 *   If the ids were user-supplied free text (they are not), this
 *   decision would be wrong. The controller's Zod param schemas
 *   reject malformed ids with a 422, so the fetcher's job is to
 *   pass the id through and let the API decide. A malformed id
 *   becomes a `null` return on the single fetcher (via the 422
 *   translation) rather than a client-side throw.
 */

import { ApiError, authedApiFetch } from './api';

import type { AdminServiceAreaView } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

/**
 * The unwrapped shape of a successful `GET
 * /admin/services/:serviceId/areas` response.
 *
 * No pagination fields -- the endpoint returns the full set. The
 * maximum size of this list is "number of active cities", which is
 * bounded and small.
 */
export interface AdminServiceAreasListResult {
  readonly areas: readonly AdminServiceAreaView[];
}

/**
 * Fetch every area row for one service, sorted by country then city
 * (the API owns the sort; the client does not re-sort).
 *
 * Each row is enriched with the city's name, slug, country name,
 * country code, and city active state -- all denormalized by the
 * API's join, not computed here.
 *
 * The list includes PAUSED rows. `isPaused` is the toggle state,
 * not a filter -- the panel renders both paused and unpaused rows
 * as a unified grid.
 *
 * Throws when the parent service does not exist (the API responds
 * 404 `SERVICE_NOT_FOUND`). A service with no area rows returns an
 * empty list -- that is a valid state, not an error.
 */
export async function fetchAdminServiceAreas(
  serviceId: string,
): Promise<AdminServiceAreasListResult> {
  return authedApiFetch<AdminServiceAreasListResult>(
    `/admin/services/${serviceId}/areas`,
  );
}

// -----------------------------------------------------------------------------
// Single
// -----------------------------------------------------------------------------

/**
 * Fetch a single area row by its id, scoped to its parent service.
 *
 * Returns `null` for BOTH of the two failure classes that mean "no
 * area row lives at this URL":
 *
 *   - 404 SERVICE_AREA_NOT_FOUND   -- no row, foreign row, or
 *                                     already-deleted row.
 *   - 422 PARAMS_VALIDATION_FAILED -- one of the ids is not a
 *                                     24-hex ObjectId (malformed
 *                                     URL).
 *
 * Everything else propagates as an `ApiError`. See
 * `admin-categories.ts` "NOT-FOUND AND MALFORMED-ID TRANSLATION TO
 * null" for the full reasoning on why both failure classes are
 * treated as the same outcome at this layer.
 *
 * No consumer today -- see "WHY THESE FETCHERS ARE NOT
 * React.cache-WRAPPED" in the file header. Kept because the endpoint
 * exists and this is the boundary that owns the URL.
 */
export async function fetchAdminServiceAreaById(
  areaId: string,
  serviceId: string,
): Promise<AdminServiceAreaView | null> {
  try {
    return await authedApiFetch<AdminServiceAreaView>(
      `/admin/services/${serviceId}/areas/${areaId}`,
    );
  } catch (err) {
    if (err instanceof ApiError) {
      // 404 -> the resource does not exist.
      if (err.status === 404) {
        return null;
      }
      // 422 PARAMS_VALIDATION_FAILED -> one of the ids in the URL is
      // not a 24-hex ObjectId. The API's `validateParams` middleware
      // rejected it before the service ran.
      if (err.status === 422 && err.code === 'PARAMS_VALIDATION_FAILED') {
        return null;
      }
    }
    throw err;
  }
}