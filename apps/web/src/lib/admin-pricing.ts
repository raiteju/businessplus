/**
 * @businessplus/web -- admin pricing fetcher
 *
 * Server-side read helpers for the admin console's Pricing section.
 * Two functions:
 *
 *   fetchAdminPricingOverview()           -- GET /admin/pricing
 *   fetchAdminPricingCatalog(countryId)   -- GET /admin/pricing/:countryId
 *
 * Both are thin wrappers over `authedApiFetch`. They add nothing
 * structurally -- the auth token, envelope unwrap, timeout, and
 * error class all live in `api.ts`. What they add is:
 *
 *   1. A TYPED CALL SITE. `authedApiFetch<...>(...)` gives the
 *      caller a resolved type; the raw string route is confined to
 *      this file.
 *
 *   2. ONE PLACE TO CHANGE IF THE ROUTE MOVES. Every admin pricing
 *      read goes through this file.
 *
 *   3. 404 -> null ON THE DETAIL FETCH. "This country has no
 *      pricing catalog" is a NORMAL outcome -- it is the state for
 *      every country during free launch. Translating it to `null`
 *      lets the caller decide whether to redirect (a stale link, a
 *      country the admin has not enabled yet) or render a "not yet
 *      enabled" state, without the fetcher imposing a policy.
 *
 *      Same discipline as `admin-cities.ts`, `admin-countries.ts`,
 *      `admin-users.ts`, `admin-providers.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY THE OVERVIEW FETCHER UNWRAPS `{ countries: [...] }`
 * ---------------------------------------------------------------------
 *
 *   The API's list endpoint returns:
 *
 *     {
 *       "success": true,
 *       "data": { "countries": [ ... ] },
 *       "message": "Pricing overview fetched"
 *     }
 *
 *   `authedApiFetch` unwraps `.data` for us, so this file sees
 *   `{ countries: [...] }` -- which we return as the `countries`
 *   array directly, without a wrapper object. The call site wants
 *   the array, not an object with one key.
 *
 *   Contrast with `fetchAdminCities` (in `admin-cities.ts`), which
 *   KEEPS the wrapper because the list endpoint there returns
 *   pagination metadata (`{ cities, total, page, pageSize }`) the
 *   caller needs. The pricing list is unpaginated -- no metadata to
 *   preserve.
 *
 * ---------------------------------------------------------------------
 * WHY THE LIST IS UNPAGINATED -- AND WHY THE FETCHER HAS NO PARAMS
 * ---------------------------------------------------------------------
 *
 *   The admin pricing list is bounded by the number of ACTIVE
 *   countries the platform operates in (six today, at most 249 by
 *   ISO 3166-1). See `admin-pricing.repository.ts` "WHY THE LIST IS
 *   UNPAGINATED" for the full rationale.
 *
 *   Consequence for this fetcher: no `page`, no `pageSize`, no
 *   `isActive` filter. The API returns every active country with
 *   its pricing state, sorted alphabetically by country name. The
 *   fetcher takes no arguments and returns the full list.
 *
 *   If the platform ever grows past ~50 active countries, pagination
 *   is a mechanical addition -- the fetcher gains a params object,
 *   the caller wires the pagination footer. Not built today because
 *   the workflow does not need it.
 *
 * ---------------------------------------------------------------------
 * WHY THESE FETCHERS ARE NOT React.cache-WRAPPED
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the sibling admin fetchers. Each fetcher has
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
 *   any admin enables, edits, or activates a catalog, and the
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
 *   Both come from `@businessplus/shared-types/admin-pricing.ts`:
 *
 *     AdminPricingCountrySummary  -- one row on the list (used by
 *                                    the overview fetcher)
 *     AdminPricingCatalogView     -- the full catalog (used by the
 *                                    detail fetcher)
 *
 *   The distinction matters: the list row is a SUMMARY (state,
 *   feature flags, version) without the actual prices; the detail
 *   view carries the full `creditPacks` / `subscriptions` / `tax`
 *   payload needed to render the edit form.
 *
 *   Fetching the full catalog for every list row would bloat the
 *   list response by an order of magnitude for zero consumers --
 *   the list shows state, not prices. Same posture as
 *   `admin-provider.repository.ts` "LEAN DOCS, FLATTENED AT THE
 *   PROJECTION LAYER".
 */

import { ApiError, authedApiFetch } from './api';

import type {
  AdminPricingCatalogView,
  AdminPricingCountrySummary,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

/**
 * Fetch every active country with its pricing state.
 *
 * Unpaginated -- see the file header "WHY THE LIST IS UNPAGINATED".
 * Returns a bare `AdminPricingCountrySummary[]` (unwrapped from the
 * API's `{ countries: [...] }` envelope). Sorted alphabetically by
 * country name, descending from the server.
 */
export async function fetchAdminPricingOverview(): Promise<
  readonly AdminPricingCountrySummary[]
> {
  const result = await authedApiFetch<{
    countries: readonly AdminPricingCountrySummary[];
  }>('/admin/pricing');
  return result.countries;
}

// -----------------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------------

/**
 * Fetch one country's pricing catalog (draft or active).
 *
 * Returns `null` when the country has no catalog yet -- the API
 * responds 404 with code `PRICING_CATALOG_NOT_FOUND`. Every other
 * failure propagates as an `ApiError`.
 *
 * The caller (`/admin/pricing/[countryId]` page) treats `null` as
 * "this country's pricing has not been enabled" and renders a
 * "not yet enabled" state or redirects back to the list. The
 * fetcher does not impose a policy -- it reports the fact.
 *
 * @param countryId - the Country's Mongo ObjectId as a string. NOT
 *                    the ISO code -- the API route is
 *                    `/admin/pricing/:countryId`, matching the
 *                    sibling admin routes' ObjectId-in-path
 *                    convention.
 */
export async function fetchAdminPricingCatalog(
  countryId: string,
): Promise<AdminPricingCatalogView | null> {
  try {
    return await authedApiFetch<AdminPricingCatalogView>(
      `/admin/pricing/${countryId}`,
    );
  } catch (err) {
    // 404 -> null. The caller decides the UI response.
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}