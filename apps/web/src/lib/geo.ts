/**
 * @businessplus/web - geo read fetchers
 *
 * Server-Component-safe read fetchers for the geo surface (countries
 * and cities). Parallel to `lib/provider.ts` and `lib/quote-request.ts`:
 * this file is the single boundary between the Web app and the
 * public `/geo/*` endpoints.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE EXISTS
 * ---------------------------------------------------------------------
 *
 *   The provider profile editor needs a grouped city picker:
 *   countries as visual groups, cities as selectable options. That
 *   requires loading every active city, grouped by its parent country.
 *
 *   The API exposes cities per-country only:
 *
 *     GET /geo/countries              -> Country[]
 *     GET /geo/cities?countryCode=AE  -> City[] (single country)
 *
 *   There is no `GET /geo/cities` (all cities) endpoint. Rather than
 *   add one for a single caller, this file composes the per-country
 *   calls into a grouped result with `Promise.all`.
 *
 *   Cost at launch: 3 launch markets (AE, US, NP) = 4 total calls
 *   (1 for countries + 3 in parallel for cities), completed in the
 *   time of the slowest single call. The responses are cached at the
 *   fetch layer (`next: { revalidate }`), so subsequent loads are
 *   free.
 *
 *   If more markets are added and the parallel fan-out becomes a
 *   problem, the fix is a new bulk endpoint (`GET /geo/cities` with
 *   no filter). The `fetchAllCitiesGrouped` function below is the
 *   single call site that would change.
 *
 * ---------------------------------------------------------------------
 * RETURN CONVENTIONS -- SAME AS THE REST OF THE CODEBASE
 * ---------------------------------------------------------------------
 *
 *   Reads that can legitimately have no result return `T | null` or
 *   `T[]`. The public geo endpoints are unauthenticated, so 401 does
 *   not occur in practice; the defensive branch exists for symmetry
 *   with the other fetcher modules.
 *
 *   Every other failure -- 500, timeout, malformed envelope -- throws
 *   `ApiError`.
 *
 * ---------------------------------------------------------------------
 * CACHING -- FORCE-CACHE, GEO DATA IS ESSENTIALLY IMMUTABLE
 * ---------------------------------------------------------------------
 *
 *   Countries and cities are seeded and change a few times a year at
 *   most (a new market launch). Unlike cart or provider data, they
 *   are identical for every visitor and safe to cache aggressively.
 *
 *   `next: { revalidate: 3600 }` -- 1 hour stale-while-revalidate.
 *   On the client side, the picker fetches once per page load; on
 *   the server side, every Server Component that needs the list
 *   shares one cached response for an hour.
 *
 *   The `apiFetch` default is `cache: 'no-store'`. This file opts in
 *   to caching explicitly. See the header of `lib/api.ts` for the
 *   "opt-in is the safe default" rationale.
 */

import type { City, Country } from '@businessplus/shared-types';

import { ApiError, apiFetch } from './api';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

const GEO_COUNTRIES_PATH = '/geo/countries';
const GEO_CITIES_PATH = '/geo/cities';

/**
 * Cache TTL for geo reads, in seconds. See "CACHING" in the file
 * header for the rationale behind 1 hour.
 */
const GEO_REVALIDATE_SECONDS = 3600;

/**
 * Cache tags for on-demand invalidation. A future admin action that
 * adds a city or country calls `revalidateTag('geo')` and every
 * cached geo response is invalidated at once. No tag invalidation
 * call sites exist today -- the tag is declared so the future slice
 * does not need to change this file.
 */
const GEO_CACHE_TAG = 'geo';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

/**
 * A country with its active cities. The natural shape for a grouped
 * picker: each entry renders as an `<optgroup>` with its `cities` as
 * `<option>` children.
 *
 * Not in shared-types because this is a CLIENT-SIDE composition of
 * two separate wire responses. The wire contract exposes `Country`
 * and `City` individually; grouping them into a hierarchy is a
 * presentation concern, not a contract concern.
 */
export interface CityGroup {
  readonly country: Country;
  readonly cities: readonly City[];
}

// -----------------------------------------------------------------------------
// Unwrap helpers
// -----------------------------------------------------------------------------

/**
 * Normalize a country list response into `Country[]`. Handles both
 * the flat contract shape and a defensive `{ countries: [...] }`
 * wrapper.
 */
function unwrapCountries(payload: unknown): Country[] {
  if (Array.isArray(payload)) {
    return payload as Country[];
  }
  if (payload !== null && typeof payload === 'object') {
    const wrapper = (payload as { countries?: unknown }).countries;
    if (Array.isArray(wrapper)) {
      return wrapper as Country[];
    }
  }
  // eslint-disable-next-line no-console
  console.warn(
    '[geo] Unexpected countries payload shape. First 300 chars: ' +
      JSON.stringify(payload).slice(0, 300),
  );
  return [];
}

/**
 * Normalize a city list response into `City[]`. Same defensive shape
 * handling as `unwrapCountries`.
 */
function unwrapCities(payload: unknown): City[] {
  if (Array.isArray(payload)) {
    return payload as City[];
  }
  if (payload !== null && typeof payload === 'object') {
    const wrapper = (payload as { cities?: unknown }).cities;
    if (Array.isArray(wrapper)) {
      return wrapper as City[];
    }
  }
  // eslint-disable-next-line no-console
  console.warn(
    '[geo] Unexpected cities payload shape. First 300 chars: ' +
      JSON.stringify(payload).slice(0, 300),
  );
  return [];
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/**
 * Fetch all active countries.
 *
 * Cached for `GEO_REVALIDATE_SECONDS`. See "CACHING" in the file
 * header.
 */
export async function fetchCountries(): Promise<Country[]> {
  try {
    const payload = await apiFetch<unknown>(GEO_COUNTRIES_PATH, {
      cache: 'force-cache',
      next: {
        revalidate: GEO_REVALIDATE_SECONDS,
        tags: [GEO_CACHE_TAG],
      },
    });
    return unwrapCountries(payload);
  } catch (err) {
    // 401 on a public endpoint is a contract violation, but treat it
    // as "no data" rather than crashing the page. Same posture as
    // the other fetchers.
    if (err instanceof ApiError && err.status === 401) {
      return [];
    }
    throw err;
  }
}

/**
 * Fetch all active cities in one country, identified by its ISO
 * alpha-2 code.
 *
 * Cached for `GEO_REVALIDATE_SECONDS`.
 */
export async function fetchCitiesForCountry(
  countryCode: string,
): Promise<City[]> {
  try {
    const payload = await apiFetch<unknown>(GEO_CITIES_PATH, {
      query: { countryCode },
      cache: 'force-cache',
      next: {
        revalidate: GEO_REVALIDATE_SECONDS,
        tags: [GEO_CACHE_TAG],
      },
    });
    return unwrapCities(payload);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return [];
    }
    throw err;
  }
}

/**
 * Fetch every active city, grouped by its parent country. The shape
 * the profile picker consumes.
 *
 * Implementation: one call to `fetchCountries`, then `Promise.all`
 * over the per-country city fetches. See "WHY THIS FILE EXISTS" in
 * the file header for the composition rationale and the future
 * bulk-endpoint fallback.
 *
 * Order: countries are returned in the order the API sends them
 * (alphabetical by name per the API's wire contract). Cities within
 * each group follow the same alphabetical order.
 *
 * Defensive: a country whose city fetch fails returns an empty city
 * array for that group rather than aborting the whole composition.
 * The picker then shows the country as a group with no selectable
 * options, which is honest -- either the country genuinely has no
 * active cities, or the fetch failed. In both cases the operator sees
 * the state and can act.
 */
export async function fetchAllCitiesGrouped(): Promise<CityGroup[]> {
  const countries = await fetchCountries();

  if (countries.length === 0) {
    return [];
  }

  const citiesPerCountry = await Promise.all(
    countries.map(async (country) => {
      try {
        return await fetchCitiesForCountry(country.code);
      } catch {
        // See "Defensive" in the JSDoc above.
        return [];
      }
    }),
  );

  return countries.map((country, index) => ({
    country,
    cities: citiesPerCountry[index] ?? [],
  }));
}