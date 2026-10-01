/**
 * @businessplus/web -- admin city-catalog fetcher
 *
 * Server-side read helper for the admin city-catalog SEARCH endpoint.
 * One function:
 *
 *   searchAdminCityCatalog(params)  -- GET /admin/city-catalog
 *
 * A thin wrapper over `authedApiFetch`. It adds nothing structurally
 * -- the auth token, envelope unwrap, timeout, and error class all
 * live in `api.ts`. What it adds is:
 *
 *   1. A TYPED CALL SITE. `authedApiFetch<CityCatalogSearchResult>(
 *      ...)` gives the caller a resolved type; the raw string route
 *      is confined to this file.
 *
 *   2. ONE PLACE TO CHANGE IF THE ROUTE MOVES. Every catalog search
 *      call goes through this file.
 *
 *   3. NO 404 -> null PATH. Unlike `admin-countries.ts` and
 *      `admin-cities.ts`, this fetcher has no 404 branch. There is
 *      no "fetch by id" operation on the catalog -- the picker
 *      works from the search result alone. A search always returns
 *      200 with `{ entries, total }`; a network failure propagates
 *      as an `ApiError`.
 *
 * ---------------------------------------------------------------------
 * WHY THE PARAMS AND RESULT TYPES COME FROM shared-types
 * ---------------------------------------------------------------------
 *
 *   The sibling `admin-countries.ts` declares `AdminCountriesListParams`
 *   and `AdminCountriesListResult` LOCALLY, because those shapes are
 *   the WEB app's view of the API response -- the API's list endpoint
 *   returns `{ countries, total, page, pageSize }` and the Web fetcher
 *   presents that as-is, in a Web-scoped shape.
 *
 *   The catalog fetcher has no such divergence. The API accepts
 *   exactly `CityCatalogSearchParams` and returns exactly
 *   `CityCatalogSearchResult`, both declared in
 *   `@businessplus/shared-types/src/city-catalog.ts`. Declaring
 *   parallel shapes here would be pure duplication -- two names for
 *   the same wire contract.
 *
 *   So this file imports the wire types directly. If the contract
 *   ever changes, the change lands in shared-types once, and this
 *   file (and every other consumer) picks it up.
 *
 * ---------------------------------------------------------------------
 * WHY NO React.cache
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the sibling admin fetchers. The fetcher has
 *   exactly ONE consumer (the picker's `CityCatalogSearch` Client
 *   Component), which calls it on demand from a `useEffect`-driven
 *   debounced search -- NOT from a Server Component render.
 *
 *   `React.cache` would be a no-op: it caches within a single
 *   server render pass, and this fetcher never runs during a
 *   server render.
 *
 * ---------------------------------------------------------------------
 * WHY NO CACHING DIRECTIVE
 * ---------------------------------------------------------------------
 *
 *   `authedApiFetch` defaults to `cache: 'no-store'`, which is
 *   correct: the catalog changes only when the seed re-runs, and
 *   the operator's search must reflect the current collection on
 *   every keystroke. There is no sensible revalidate window for an
 *   autocomplete.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE IS TINY
 * ---------------------------------------------------------------------
 *
 *   The picker's debounce, abort-on-unmount, and stale-response
 *   guard all live in `CityCatalogSearch.tsx` -- they are
 *   COMPONENT concerns, not fetcher concerns. The fetcher's job is
 *   to make one round-trip and return the result or throw. That is
 *   a two-line function.
 */

import { authedApiFetch } from './api';

import type {
  CityCatalogSearchParams,
  CityCatalogSearchResult,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Search
// -----------------------------------------------------------------------------

/**
 * Search the reference city catalog, scoped to one country.
 *
 * The API endpoint is `GET /admin/city-catalog`. Query parameters:
 *
 *   countryCode (required) -- ISO 3166-1 alpha-2
 *   q           (optional) -- free-text substring match; empty/absent
 *                             returns the top N by population
 *   limit       (optional) -- clamped server-side to [1, 50]; default 20
 *
 * Returns the wire-shaped `{ entries, total }`. On success `entries`
 * is ordered by population descending (with a name tie-break).
 *
 * A missing or malformed `countryCode` produces a VALID response with
 * `{ entries: [], total: 0 }` -- the server treats it as "no matches",
 * not a 400. The picker renders the empty state the same way it
 * would for a country with no catalog rows. See
 * `admin-city-catalog.controller.ts` for the reasoning.
 */
export async function searchAdminCityCatalog(
  params: CityCatalogSearchParams,
): Promise<CityCatalogSearchResult> {
  const query: Record<string, string | number | undefined> = {
    countryCode: params.countryCode,
  };

  if (params.q !== undefined && params.q.length > 0) {
    query['q'] = params.q;
  }
  if (params.limit !== undefined) {
    query['limit'] = params.limit;
  }

  return authedApiFetch<CityCatalogSearchResult>('/admin/city-catalog', {
    query,
  });
}