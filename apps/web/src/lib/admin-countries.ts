/**
 * @businessplus/web -- admin countries fetcher
 *
 * Server-side read helpers for the admin console's Countries section.
 * Two functions:
 *
 *   fetchAdminCountries(params)  -- GET /admin/countries (list, paginated)
 *   fetchAdminCountryById(id)    -- GET /admin/countries/:id (detail)
 *
 * Both are thin wrappers over `authedApiFetch`. They add nothing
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
 *   has exactly ONE consumer (the list page and the detail page
 *   respectively). Wrapping them in `React.cache` would add a
 *   layer that never hits.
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
 *     - The detail view MUST reflect the current state of the row.
 *
 *   So we deliberately do NOT pass `next: { revalidate: ... }`.
 *   Same rule `admin-users.ts` and `admin-providers.ts` document
 *   for their own reads.
 *
 *   NOTE ON THE PUBLIC GEO CACHE: `lib/geo.ts` uses
 *   `cache: 'force-cache'` with `revalidate: 3600` for the PUBLIC
 *   geo reads (countries/cities for the picker). That is a
 *   DIFFERENT consumer with DIFFERENT freshness requirements --
 *   the public picker can tolerate an hour of staleness because
 *   markets change a few times a year, and it wants the caching
 *   for performance. The admin console cannot tolerate that
 *   staleness because an operator's whole job here is to make the
 *   change and immediately see it. Two files, two policies, no
 *   contradiction.
 *
 *   When the admin console eventually ships a Server Action that
 *   mutates a country (C-9), that action should call
 *   `revalidateTag('geo')` after a successful write -- the tag is
 *   already declared in `lib/geo.ts` awaiting exactly this call.
 *   That keeps the public picker fresh WITHOUT loosening the admin
 *   console's no-store policy.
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
 *         "total": 3,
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
 *   server's clamping). The admin list UI renders its pagination
 *   footer from these values rather than re-clamping in the
 *   frontend.
 *
 *   `AdminCountriesListResult` is declared LOCAL to this file, not
 *   in `@businessplus/shared-types`. Reason: it is a shape that
 *   only the admin console consumes. Same rule `admin-users.ts`
 *   follows for its `AdminUsersListResult` and `admin-providers.ts`
 *   for its `AdminProvidersListResult`.
 *
 * ---------------------------------------------------------------------
 * THE isActive FILTER IS A LITERAL BOOLEAN, NOT A STRING
 * ---------------------------------------------------------------------
 *
 *   `AdminCountriesListParams.isActive` is typed as `boolean |
 *   undefined`, not `string | undefined`. The fetcher serializes a
 *   `true` or `false` value to the query string as the literal
 *   strings `'true'` / `'false'`, matching the API's inline
 *   parser (`admin-country.controller.ts` accepts exactly those
 *   two spellings).
 *
 *   The API is DELIBERATELY strict here: `?isActive=1`, `?isActive=TRUE`,
 *   and `?isActive=yes` all fall through to "no filter" rather than
 *   being interpreted. The admin console's tabs produce exactly
 *   `'true'` and `'false'`, so a UI-generated URL always round-trips.
 *   A hand-typed URL with a different spelling simply shows the
 *   unfiltered list -- tolerant, but not loose.
 */

import { ApiError, authedApiFetch } from './api';

import type { AdminCountryView } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

/**
 * Parameters for `fetchAdminCountries`. Every field is optional;
 * calling with no arguments returns the first page of the default
 * page size with no active/inactive filter -- which is exactly what
 * the admin console's default view wants.
 *
 * All three params map 1:1 to the query string the API accepts
 * (`?page=`, `?pageSize=`, `?isActive=`). The API clamps `pageSize`
 * to a maximum of 100 and falls back to 20 when the value is
 * absent or unparsable; see `admin-country.controller.ts`'s
 * `listAdminCountries` for the exact rules.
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
   * strings `'true'` / `'false'` on the wire -- see "THE isActive
   * FILTER IS A LITERAL BOOLEAN" in the file header.
   */
  readonly isActive?: boolean;
}

/**
 * The unwrapped shape of a successful `GET /admin/countries`
 * response. See "THE WIRE SHAPE OF THE LIST RESPONSE" in the file
 * header.
 */
export interface AdminCountriesListResult {
  readonly countries: readonly AdminCountryView[];

  /**
   * Total number of documents matching the FILTER, regardless of
   * page size. The pagination footer uses
   * `Math.ceil(total / pageSize)` to compute the page count.
   */
  readonly total: number;

  /**
   * The EFFECTIVE page number the server served. Echoed back so the
   * UI never has to re-derive it from the requested value (which
   * the server may have clamped).
   */
  readonly page: number;

  /**
   * The EFFECTIVE page size the server used. Echoed back for the
   * same reason as `page`.
   */
  readonly pageSize: number;
}

/**
 * Fetch a page of the admin countries list, filtered and sorted by
 * the server (newest-created first). Ownership is not a concept
 * here -- the admin sees every country. See the file header for the
 * caching and shape rationale.
 */
export async function fetchAdminCountries(
  params: AdminCountriesListParams = {},
): Promise<AdminCountriesListResult> {
  // Build the query object conditionally so we never send
  // `?isActive=undefined` or `?page=NaN`. `undefined` entries are
  // dropped by `apiFetch`'s `buildUrl` helper, but being explicit
  // here makes the wire call easy to read in the debugger. Same
  // pattern as `fetchAdminUsers` and `fetchAdminProviders`.
  const query: Record<string, string | number | undefined> = {};

  if (params.page !== undefined) {
    query['page'] = params.page;
  }
  if (params.pageSize !== undefined) {
    query['pageSize'] = params.pageSize;
  }
  if (params.isActive !== undefined) {
    // Serialize the boolean to the API's expected literal strings.
    // See "THE isActive FILTER IS A LITERAL BOOLEAN" in the file
    // header for why not `?isActive=1`.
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
 * `COUNTRY_NOT_FOUND`). Every other failure -- network, timeout,
 * 5xx, malformed response -- propagates as an `ApiError` for the
 * caller to handle.
 *
 * The returned `AdminCountryView` carries the audit pair
 * (`createdAt`, `updatedAt`) in addition to the six business fields
 * on the public `Country` type. See `admin-country.ts` in
 * shared-types for the field-level documentation.
 *
 * @param id - the Country's MongoDB `_id` as a 24-character hex
 *             string. A malformed id is not validated here -- the
 *             API's `adminCountryIdParamSchema` rejects it with a
 *             400, which propagates as an `ApiError`. Callers that
 *             want a friendly "this link is broken" UI should let
 *             that error bubble to Next.js's error boundary.
 */
export async function fetchAdminCountryById(
  id: string,
): Promise<AdminCountryView | null> {
  try {
    return await authedApiFetch<AdminCountryView>(
      `/admin/countries/${id}`,
    );
  } catch (err) {
    // 404 -> null. The caller (`admin/countries/[id]/page.tsx`)
    // maps this to `notFound()`, which renders Next.js's 404 UI.
    // See "404 -> null ON THE DETAIL FETCH" in the file header.
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}