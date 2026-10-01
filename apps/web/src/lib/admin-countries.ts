/**
 * @businessplus/web -- admin countries fetcher
 *
 * Server-side read helpers for the admin console's Countries section.
 * Three functions:
 *
 *   fetchAdminCountries(params)   -- GET /admin/countries (list, paginated)
 *   fetchAdminCountryById(id)     -- GET /admin/countries/:id (detail)
 *   fetchAdminCountryPicker()     -- GET /admin/countries/picker (catalog)
 *
 * All three are thin wrappers over `authedApiFetch`. They add nothing
 * structurally -- the auth token, envelope unwrap, timeout, and
 * error class all live in `api.ts`. What they add is:
 *
 *   1. A TYPED CALL SITE. `authedApiFetch<AdminCountriesListResult>(
 *      ...)` gives the caller a resolved type; the raw string route
 *      is confined to this file.
 *
 *   2. ONE PLACE TO CHANGE IF THE ROUTE MOVES. Every admin country
 *      call goes through this file.
 *
 *   3. 404 -> null ON THE DETAIL FETCH. "This country id does not
 *      exist" is a normal detail-page outcome (a stale link, a
 *      hand-edited URL, a bookmark after cleanup). Translating it
 *      to `null` lets the caller render `notFound()` cleanly.
 *      Same discipline as `admin-users.ts` and
 *      `admin-providers.ts`.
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
 *   reads that default is exactly correct:
 *
 *     - The list changes when any admin creates or updates a
 *       country.
 *
 *     - The picker catalog changes when any admin enables a
 *       country -- the newly-enabled entry must disappear from
 *       the picker on the next page load.
 *
 *   So we deliberately do NOT pass `next: { revalidate: ... }`.
 *   Same rule the sibling fetchers document.
 *
 *   NOTE ON THE PUBLIC GEO CACHE: `lib/geo.ts` uses
 *   `cache: 'force-cache'` with `revalidate: 3600` for the PUBLIC
 *   geo reads. That is a DIFFERENT consumer with DIFFERENT
 *   freshness requirements -- the public picker can tolerate an
 *   hour of staleness. The admin console cannot.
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
 *         "countries": [ ... ],
 *         "total": 108,
 *         "page": 1,
 *         "pageSize": 20
 *       },
 *       "message": "Countries fetched"
 *     }
 *
 *   `authedApiFetch` unwraps `.data` for us, so this file sees:
 *
 *     { countries, total, page, pageSize }
 *
 * ---------------------------------------------------------------------
 * THE WIRE SHAPE OF THE PICKER RESPONSE
 * ---------------------------------------------------------------------
 *
 *   The `/picker` endpoint returns:
 *
 *     {
 *       "success": true,
 *       "data": {
 *         "entries": [
 *           { code, name, currency, currencySupported },
 *           ...
 *         ]
 *       },
 *       "message": "Picker catalog fetched"
 *     }
 *
 *   `authedApiFetch` unwraps `.data`, so this file sees
 *   `{ entries: [...] }` -- which we return as the entries array
 *   directly, without a wrapper, because the caller (the enable-
 *   picker form) wants the array, not an object.
 *
 *   The fetch function does the unwrap. Returning the array
 *   directly keeps the call site clean:
 *
 *     const entries = await fetchAdminCountryPicker();
 *
 *   vs. a wrapper-returning shape that forces every caller to
 *   write `result.entries` -- a small friction that compounds.
 *
 *   `entries` is sorted ALPHABETICALLY BY NAME server-side. The
 *   client relies on that order -- it does not re-sort. If the
 *   server's sort changes, the client's visual order changes with
 *   it, which is the correct coupling.
 *
 * ---------------------------------------------------------------------
 * WHY THE isActive FILTER IS A LITERAL BOOLEAN, NOT A STRING
 * ---------------------------------------------------------------------
 *
 *   `AdminCountriesListParams.isActive` is typed as `boolean |
 *   undefined`, not `string | undefined`. The fetcher serializes a
 *   `true` or `false` value to the query string as the literal
 *   strings `'true'` / `'false'`, matching the API's inline
 *   parser.
 *
 *   The API is DELIBERATELY strict here: `?isActive=1`, `?isActive=TRUE`,
 *   and `?isActive=yes` all fall through to "no filter".
 */

import { ApiError, authedApiFetch } from './api';

import type {
  AdminCountryPickerEntry,
  AdminCountryView,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

/**
 * Parameters for `fetchAdminCountries`. Every field is optional.
 */
export interface AdminCountriesListParams {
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
   * Filter by active state. `true` returns only active countries;
   * `false` returns only inactive ones; `undefined` (the default)
   * returns every country.
   */
  readonly isActive?: boolean;
}

/**
 * The unwrapped shape of a successful `GET /admin/countries`
 * response.
 */
export interface AdminCountriesListResult {
  readonly countries: readonly AdminCountryView[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

/**
 * Fetch a page of the admin countries list, sorted by `isActive`
 * (active first) then by `name` ascending.
 */
export async function fetchAdminCountries(
  params: AdminCountriesListParams = {},
): Promise<AdminCountriesListResult> {
  const query: Record<string, string | number | undefined> = {};

  if (params.page !== undefined) {
    query['page'] = params.page;
  }
  if (params.pageSize !== undefined) {
    query['pageSize'] = params.pageSize;
  }
  if (params.isActive !== undefined) {
    query['isActive'] = params.isActive ? 'true' : 'false';
  }

  return authedApiFetch<AdminCountriesListResult>('/admin/countries', {
    query,
  });
}

// -----------------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------------

/**
 * Fetch a single country by id. Returns `null` when the id does not
 * resolve to a document (the API responds 404 with code
 * `COUNTRY_NOT_FOUND`). Every other failure propagates as an
 * `ApiError`.
 */
export async function fetchAdminCountryById(
  id: string,
): Promise<AdminCountryView | null> {
  try {
    return await authedApiFetch<AdminCountryView>(
      `/admin/countries/${id}`,
    );
  } catch (err) {
    // 404 -> null. The caller maps this to `notFound()`.
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// Enable-picker catalog
// -----------------------------------------------------------------------------

/**
 * Fetch the enable-picker's catalog: every ISO country that is NOT
 * currently active, each annotated with a `currencySupported` flag.
 *
 * Used by the `/admin/countries/new` picker screen. The list is
 * sorted alphabetically by name server-side; the client renders it
 * in that order (with an optional in-memory search filter).
 *
 * Returns a bare `AdminCountryPickerEntry[]`, not a wrapper object.
 * The fetch function unwraps the API's `{ entries: [...] }`
 * envelope -- see "THE WIRE SHAPE OF THE PICKER RESPONSE" in the
 * file header for why this returns the array directly.
 *
 * The array is small (~246 entries today, bounded by the ISO
 * 3166-1 list size) and stable across the session -- an entry is
 * only removed when its country gets enabled. The picker does not
 * need pagination or delta updates; a full fetch on page load is
 * the right shape.
 */
export async function fetchAdminCountryPicker(): Promise<
  readonly AdminCountryPickerEntry[]
> {
  const result = await authedApiFetch<{
    entries: readonly AdminCountryPickerEntry[];
  }>('/admin/countries/picker');
  return result.entries;
}