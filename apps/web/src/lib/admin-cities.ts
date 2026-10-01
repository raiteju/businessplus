/**
 * @businessplus/web -- admin cities fetcher
 *
 * Server-side read helpers for the admin console's Cities section.
 * Two functions:
 *
 *   fetchAdminCities(params)     -- GET /admin/cities (list, paginated)
 *   fetchAdminCityById(id)       -- GET /admin/cities/:id (detail)
 *
 * Both are thin wrappers over `authedApiFetch`. They add nothing
 * structurally -- the auth token, envelope unwrap, timeout, and
 * error class all live in `api.ts`. What they add is:
 *
 *   1. A TYPED CALL SITE. `authedApiFetch<AdminCitiesListResult>(
 *      ...)` gives the caller a resolved type; the raw string route
 *      is confined to this file.
 *
 *   2. ONE PLACE TO CHANGE IF THE ROUTE MOVES. Every admin city
 *      call goes through this file.
 *
 *   3. 404 -> null ON THE DETAIL FETCH. "This city id does not
 *      exist" is a normal detail-page outcome (a stale link, a
 *      hand-edited URL, a bookmark after cleanup). Translating it
 *      to `null` lets the caller render `notFound()` cleanly.
 *      Same discipline as `admin-countries.ts`, `admin-users.ts`,
 *      and `admin-providers.ts`.
 *
 * ---------------------------------------------------------------------
 * NO PICKER, NO ENABLE
 * ---------------------------------------------------------------------
 *
 *   Unlike `admin-countries.ts`, this file has NO picker fetcher
 *   and NO enable action. Cities are NOT drawn from a canonical
 *   world list -- the operator types each city by hand, because
 *   "Munich", "Munchen", and "Muenchen" are the same city under
 *   different transliterations, and the choice of spelling is a
 *   display decision, not a reference-data lookup.
 *
 *   See `admin-city.controller.ts` "NO PICKER, NO ENABLE" for the
 *   server-side expression of the same decision.
 *
 * ---------------------------------------------------------------------
 * WHY THESE FETCHERS ARE NOT React.cache-WRAPPED
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the sibling fetcher files. Each fetcher has
 *   exactly ONE consumer. Wrapping them in `React.cache` would add
 *   a layer that never hits.
 *
 *   If a future page needs the same data twice on one render, the
 *   cache wrapper goes at the CONSUMER level.
 *
 * ---------------------------------------------------------------------
 * WHY NO CACHING DIRECTIVE
 * ---------------------------------------------------------------------
 *
 *   `authedApiFetch` defaults to `cache: 'no-store'`. For admin
 *   reads that default is exactly correct: the list changes when
 *   any admin creates, updates, or deactivates a city, and the
 *   detail view must reflect the current `updatedAt` on every
 *   render.
 *
 *   So we deliberately do NOT pass `next: { revalidate: ... }`.
 *   Same rule the sibling fetchers document.
 *
 * ---------------------------------------------------------------------
 * THE WIRE SHAPE OF THE LIST RESPONSE
 * ---------------------------------------------------------------------
 *
 *   The API returns the standard envelope:
 *
 *     {
 *       "success": true,
 *       "data": {
 *         "cities": [ ... ],
 *         "total": 4,
 *         "page": 1,
 *         "pageSize": 20
 *       },
 *       "message": "Cities fetched"
 *     }
 *
 *   `authedApiFetch` unwraps `.data` for us, so this file sees:
 *
 *     { cities, total, page, pageSize }
 *
 *   The payload key is `cities` (not `items`), mirroring the
 *   country wrapper's `countries`. Consistency across the two
 *   fetcher files means the admin list pages can share a
 *   pagination-render helper without a per-feature key argument.
 *
 * ---------------------------------------------------------------------
 * WHY countryId IS A LITERAL STRING, NOT A NUMBER OR OBJECTID
 * ---------------------------------------------------------------------
 *
 *   `AdminCitiesListParams.countryId` is typed as `string | undefined`
 *   and serialized to the query string as-is. The API's repository
 *   validates ObjectId shape internally and short-circuits a
 *   malformed id to an EMPTY RESULT -- see
 *   `admin-city.repository.ts` "FILTER SEMANTICS" for why that is
 *   "no matches", not "ignore the filter".
 *
 *   A caller that has a country id in hand (from
 *   `fetchAdminCountryById`, from a `?countryId=` deep link, from
 *   the country detail page's "View cities" link) passes the
 *   string straight through.
 *
 * ---------------------------------------------------------------------
 * WHY isActive IS A LITERAL BOOLEAN, NOT A STRING
 * ---------------------------------------------------------------------
 *
 *   `AdminCitiesListParams.isActive` is typed as `boolean |
 *   undefined`, not `string | undefined`. The fetcher serializes a
 *   `true` or `false` value to the query string as the literal
 *   strings `'true'` / `'false'`, matching the API's inline
 *   parser.
 *
 *   The API is DELIBERATELY strict here: `?isActive=1`,
 *   `?isActive=TRUE`, and `?isActive=yes` all fall through to
 *   "no filter". Same posture as the country list endpoint.
 */

import { ApiError, authedApiFetch } from './api';

import type { AdminCityView } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

/**
 * Parameters for `fetchAdminCities`. Every field is optional.
 */
export interface AdminCitiesListParams {
  /**
   * 1-indexed page number. Omit for page 1. Values below 1 are
   * clamped to 1 by the API.
   */
  readonly page?: number;

  /**
   * Items per page. Omit for the server default (20). Values above
   * 100 are clamped to 100 by the API.
   */
  readonly pageSize?: number;

  /**
   * Scope to one country's cities. Omit for the unfiltered list.
   *
   * A malformed ObjectId string yields an EMPTY result, not an
   * unfiltered one -- see "WHY countryId IS A LITERAL STRING" in
   * the file header.
   */
  readonly countryId?: string;

  /**
   * Filter by active state. `true` returns only active cities;
   * `false` returns only inactive ones; `undefined` (the default)
   * returns every city.
   */
  readonly isActive?: boolean;
}

/**
 * The unwrapped shape of a successful `GET /admin/cities` response.
 */
export interface AdminCitiesListResult {
  readonly cities: readonly AdminCityView[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

/**
 * Fetch a page of the admin cities list, sorted by `isActive`
 * (active first) then by `name` ascending.
 *
 * Two optional filter axes: `countryId` (scope to one country) and
 * `isActive` (three tabs: All / Active / Inactive).
 */
export async function fetchAdminCities(
  params: AdminCitiesListParams = {},
): Promise<AdminCitiesListResult> {
  const query: Record<string, string | number | undefined> = {};

  if (params.page !== undefined) {
    query['page'] = params.page;
  }
  if (params.pageSize !== undefined) {
    query['pageSize'] = params.pageSize;
  }
  if (params.countryId !== undefined) {
    query['countryId'] = params.countryId;
  }
  if (params.isActive !== undefined) {
    query['isActive'] = params.isActive ? 'true' : 'false';
  }

  return authedApiFetch<AdminCitiesListResult>('/admin/cities', {
    query,
  });
}

// -----------------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------------

/**
 * Fetch a single city by id. Returns `null` when the id does not
 * resolve to a document (the API responds 404 with code
 * `CITY_NOT_FOUND`). Every other failure propagates as an
 * `ApiError`.
 */
export async function fetchAdminCityById(
  id: string,
): Promise<AdminCityView | null> {
  try {
    return await authedApiFetch<AdminCityView>(`/admin/cities/${id}`);
  } catch (err) {
    // 404 -> null. The caller maps this to `notFound()`.
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}