/**
 * @businessplus/web -- admin countries fetcher
 *
 * Server-side read helpers for the admin console's Countries section.
 * Three functions:
 *
 *   fetchAdminCountries(params)   -- GET /admin/countries (list, paginated)
 *   fetchAdminCountryById(id)     -- GET /admin/countries/:id (detail)
 *   fetchAdminCountryCodes()      -- GET /admin/countries/codes (picker)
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
 *      list call goes through `fetchAdminCountries`. If the mount
 *      prefix ever changes from `/admin/countries` to something
 *      else, one file is updated.
 *
 *   3. 404 -> null ON THE DETAIL FETCH. "This country id does not
 *      exist" is a normal detail-page outcome (a stale link, a
 *      hand-edited URL, a bookmark after cleanup). Translating it
 *      to `null` lets the caller render `notFound()` cleanly
 *      instead of wrapping every call site in a try/catch that
 *      only cares about one status code. Same discipline as
 *      `admin-users.ts`'s `fetchAdminUserById` and
 *      `admin-providers.ts`'s `fetchAdminProviderById`.
 *
 * ---------------------------------------------------------------------
 * WHY THESE FETCHERS ARE NOT React.cache-WRAPPED
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `admin-users.ts` and `admin-providers.ts` --
 *   see those files' headers for the full argument. Each fetcher
 *   has exactly ONE consumer (the list page, the detail page, the
 *   enable-picker form respectively). Wrapping them in `React.cache`
 *   would add a layer that never hits.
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
 *       country. A cached list would show stale `isActive` badges
 *       for up to N seconds after a mutation, which is exactly the
 *       kind of "I just deactivated them, why does the row still
 *       say active?" bug that erodes trust in an admin tool.
 *
 *     - The codes list changes when any admin enables a new
 *       country. If the picker cached codes, a second operator
 *       opening the picker in another tab could see a stale
 *       "already enabled" filter and offer a country that is
 *       actually already in the DB.
 *
 *   So we deliberately do NOT pass `next: { revalidate: ... }`.
 *   Same rule `admin-users.ts` and `admin-providers.ts` document
 *   for their own reads.
 *
 *   NOTE ON THE PUBLIC GEO CACHE: `lib/geo.ts` uses
 *   `cache: 'force-cache'` with `revalidate: 3600` for the PUBLIC
 *   geo reads. That is a DIFFERENT consumer with DIFFERENT
 *   freshness requirements -- the public picker can tolerate an
 *   hour of staleness. The admin console cannot. Two files, two
 *   policies, no contradiction.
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
 *         "countries": [
 *           { id, code, name, currency, slug, isActive,
 *             createdAt, updatedAt },
 *           ...
 *         ],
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
 *   `page` and `pageSize` echo the EFFECTIVE values (after the
 *   server's clamping).
 *
 * ---------------------------------------------------------------------
 * THE WIRE SHAPE OF THE CODES RESPONSE
 * ---------------------------------------------------------------------
 *
 *   The `/codes` endpoint returns:
 *
 *     {
 *       "success": true,
 *       "data": { "codes": ["AE", "US", "NP", ...] },
 *       "message": "Country codes fetched"
 *     }
 *
 *   `authedApiFetch` unwraps `.data`, so this file sees
 *   `{ codes: [...] }` -- which we return as `readonly string[]`
 *   directly, without a wrapper, because the caller (the enable-
 *   picker form) wants the array, not an object.
 *
 *   The fetch function does the unwrap. Returning the array
 *   directly keeps the call site clean:
 *
 *     const enabled = await fetchAdminCountryCodes();
 *     const alreadyEnabled = new Set(enabled);
 *
 *   vs. a wrapper-returning shape that forces every caller to write
 *   `result.codes` -- a small friction that compounds.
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
 *   and `?isActive=yes` all fall through to "no filter" rather than
 *   being interpreted.
 */

import { ApiError, authedApiFetch } from './api';

import type { AdminCountryView } from '@businessplus/shared-types';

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
   *
   * This is what the admin console's "All / Active / Inactive" tab
   * strip toggles. The serializer below produces the literal
   * strings `'true'` / `'false'` on the wire.
   */
  readonly isActive?: boolean;
}

/**
 * The unwrapped shape of a successful `GET /admin/countries`
 * response.
 */
export interface AdminCountriesListResult {
  readonly countries: readonly AdminCountryView[];

  /**
   * Total number of documents matching the FILTER, regardless of
   * page size.
   */
  readonly total: number;

  /**
   * The EFFECTIVE page number the server served.
   */
  readonly page: number;

  /**
   * The EFFECTIVE page size the server used.
   */
  readonly pageSize: number;
}

/**
 * Fetch a page of the admin countries list, sorted by `isActive`
 * (active first) then by `name` ascending.
 */
export async function fetchAdminCountries(
  params: AdminCountriesListParams = {},
): Promise<AdminCountriesListResult> {
  // Build the query object conditionally so we never send
  // `?isActive=undefined` or `?page=NaN`. Same pattern as the
  // sibling fetchers.
  const query: Record<string, string | number | undefined> = {};

  if (params.page !== undefined) {
    query['page'] = params.page;
  }
  if (params.pageSize !== undefined) {
    query['pageSize'] = params.pageSize;
  }
  if (params.isActive !== undefined) {
    // Serialize the boolean to the API's expected literal strings.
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
// Codes-only (used by the admin enable-picker)
// -----------------------------------------------------------------------------

/**
 * Fetch the `code` of every country currently in the collection.
 *
 * Used by the admin enable-picker to filter the canonical ISO list
 * down to "countries not yet enabled". The list is unsorted -- the
 * picker sorts by name client-side using the ISO reference data.
 *
 * Returns a bare `readonly string[]`, not a wrapper object. The
 * fetch function unwraps the API's `{ codes: [...] }` envelope --
 * see "THE WIRE SHAPE OF THE CODES RESPONSE" in the file header for
 * why this returns the array directly rather than the wrapper.
 *
 * The array is small -- ~110 codes today, bounded by ~250 ever --
 * and is intended to be used as `new Set(codes)` for O(1) membership
 * tests. Callers that pass the array around without converting to a
 * Set pay O(n) per lookup; at 110 entries this is fine but the
 * obvious consumer (the picker) uses a Set.
 */
export async function fetchAdminCountryCodes(): Promise<
  readonly string[]
> {
  const result = await authedApiFetch<{ codes: readonly string[] }>(
    '/admin/countries/codes',
  );
  return result.codes;
}