'use server';

/**
 * @businessplus/web -- admin cities Server Actions
 *
 * Server Actions for the admin console's Cities section write path.
 * Two actions:
 *
 *   createCity(input)        POST   /admin/cities
 *   updateCity(id, input)    PATCH  /admin/cities/:id
 *
 * ---------------------------------------------------------------------
 * WHY THESE LIVE IN A SEPARATE FILE FROM admin-cities.ts
 * ---------------------------------------------------------------------
 *
 *   Same split as the sibling slices (`admin-countries.ts` reads vs
 *   `admin-countries.action.ts` writes; `admin-users.ts` reads vs
 *   `admin-users.action.ts` writes; `admin-providers.ts` reads vs
 *   `admin-providers.action.ts` writes). Reads: `lib/admin-cities.ts`.
 *   Writes: this file.
 *
 * ---------------------------------------------------------------------
 * TWO ACTIONS, NOT THREE -- NO ENABLE
 * ---------------------------------------------------------------------
 *
 *   Unlike `admin-countries.action.ts`, this file has NO enable
 *   action. Cities are NOT drawn from a canonical world list --
 *   there is no "enable Germany" equivalent for a city, because
 *   there is no ISO 3166-3 list of cities. New cities are created
 *   via `createCity(...)` directly.
 *
 *   The country slice's enable action exists because the set of
 *   countries is closed (ISO 3166-1); the picker shows what is
 *   available. The city slice has no closed set to draw from, so
 *   the operator types each city by hand.
 *
 *   See `admin-city.controller.ts` "NO PICKER, NO ENABLE" for the
 *   server-side expression of the same decision.
 *
 * ---------------------------------------------------------------------
 * THE TWO ACTIONS ARE TWO SEPARATE FUNCTIONS
 * ---------------------------------------------------------------------
 *
 *   Each maps 1:1 to a distinct HTTP endpoint. They are not
 *   collapsed into a generic `mutateCity(...)` because:
 *
 *     - They hit different methods (POST, PATCH) on different
 *       URLs.
 *
 *     - They have DIFFERENT failure code sets. `createCity` can
 *       return `PARENT_COUNTRY_NOT_FOUND` / `PARENT_COUNTRY_NOT_ACTIVE`
 *       / `CITY_SLUG_CONFLICT`. `updateCity` can return
 *       `CITY_NOT_FOUND` / `CITY_COUNTRY_IMMUTABLE` /
 *       `CITY_SLUG_CONFLICT`.
 *
 *     - They have DIFFERENT success semantics. `createCity`
 *       redirects to the new resource; `updateCity` refreshes the
 *       current page.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ACTION CALLS revalidateTag('geo', 'default')
 * ---------------------------------------------------------------------
 *
 *   The public geo cache (`lib/geo.ts`) uses
 *   `next: { revalidate: 3600, tags: ['geo'] }` on every read.
 *   When an admin creates or updates a city, the public picker
 *   MUST reflect the change on the next page load, not in 5 to 60
 *   minutes.
 *
 *   The city slice's mutation effect on the public picker is
 *   STRONGER than the country slice's: a city that is newly
 *   created and active APPEARS in the picker immediately (countries
 *   only become visible once they have cities). And a city that is
 *   deactivated DISAPPEARS. Both directions matter.
 *
 *   `revalidateTag('geo', 'default')` purges every cached response
 *   tagged with `'geo'` under the default profile across the
 *   entire Web app. One line, every surface, immediately stale.
 *
 *   The tag name is duplicated here (as a string literal) rather
 *   than imported from `lib/geo.ts` because that module does not
 *   currently export the tag constant. If a THIRD consumer appears,
 *   promote it. Two is a coincidence; three is a pattern. Same
 *   posture as `admin-countries.action.ts`.
 *
 *   Second argument `'default'` is required by Next.js 16's
 *   `revalidateTag` signature. See "WHY 'default' IS THE PROFILE
 *   ARGUMENT" below.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ACTION ALSO CALLS revalidatePath('/', 'layout')
 * ---------------------------------------------------------------------
 *
 *   Same rule as every other Server Action in this codebase. This
 *   is in ADDITION to `revalidateTag('geo', 'default')`, not
 *   instead of it -- the two do different things:
 *
 *     - `revalidateTag('geo', 'default')` purges the fetch-level
 *       cache for anything tagged `'geo'` under the default profile.
 *
 *     - `revalidatePath('/', 'layout')` marks the RSC payload tree
 *       under the root layout as stale, forcing a re-render on the
 *       next navigation.
 *
 * ---------------------------------------------------------------------
 * WHY 'default' IS THE PROFILE ARGUMENT (NEXT.JS 16 SIGNATURE)
 * ---------------------------------------------------------------------
 *
 *   Next.js 16 changed the `revalidateTag` signature to require a
 *   second `profile` argument:
 *
 *     // Old (Next <= 15):
 *     revalidateTag(tag: string): undefined;
 *
 *     // New (Next 16+):
 *     revalidateTag(tag: string, profile: string | CacheLifeConfig): undefined;
 *
 *   `lib/geo.ts` uses the older numeric `next: { revalidate: 3600 }`
 *   form, which Next.js assigns to the DEFAULT profile. So
 *   `'default'` is the profile that matches the geo cache entries
 *   we need to purge.
 *
 * ---------------------------------------------------------------------
 * THE FAILURE SHAPE (SERVER ACTION LAYER)
 * ---------------------------------------------------------------------
 *
 *   Every action returns a discriminated union:
 *
 *     { success: true, city: AdminCityView }
 *     { success: false, error: string, code: string | null }
 *
 *   The failure field is 'error', NOT 'message'. The API envelope
 *   (one layer below) uses 'message'; the Server Action layer
 *   translates it into 'error' before returning to the caller.
 *
 *   'code' carries `ApiError.code` verbatim -- e.g. `CITY_NOT_FOUND`,
 *   `CITY_COUNTRY_IMMUTABLE`, `CITY_SLUG_CONFLICT`,
 *   `PARENT_COUNTRY_NOT_FOUND`, `PARENT_COUNTRY_NOT_ACTIVE`,
 *   `VALIDATION_ERROR`. Callers branch on 'code' when they need
 *   behavior, never on the human-readable 'error' string.
 *
 *   Network failures, timeouts, and 5xx responses that do not
 *   produce an `ApiError` are RE-THROWN. The caller's try/catch --
 *   or, more commonly, Next.js's error boundary -- handles them.
 *
 * ---------------------------------------------------------------------
 * 'USE SERVER' FILE CONSTRAINT - ASYNC FUNCTIONS ONLY
 * ---------------------------------------------------------------------
 *
 *   Next.js enforces that a file marked 'use server' may ONLY
 *   export async functions. Every result type declared here is
 *   module-private. `CreateCityInput` and `UpdateCityInput` come
 *   from `@businessplus/shared-types` and are imported with `import
 *   type` -- they erase at compile time and do not violate the
 *   constraint.
 */

import { revalidatePath, revalidateTag } from 'next/cache';

import type {
  AdminCityView,
  CreateCityInput,
  UpdateCityInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * The cache tag used by the public geo reads in `lib/geo.ts`.
 * Repeated here as a string literal -- see "WHY EVERY ACTION CALLS
 * revalidateTag('geo')" in the file header.
 */
const GEO_CACHE_TAG = 'geo';

/**
 * The cache profile argument required by Next.js 16's
 * `revalidateTag` signature.
 */
const GEO_CACHE_PROFILE = 'default';

// -----------------------------------------------------------------------------
// Result types (module-private)
// -----------------------------------------------------------------------------

/**
 * Result of createCity. Success returns the created city so the
 * caller can navigate to the detail page without a follow-up GET.
 */
type CreateCityResult =
  | { readonly success: true; readonly city: AdminCityView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of updateCity. Distinct type from `CreateCityResult`
 * because the two are likely to diverge -- the update result might
 * eventually carry a "what changed" payload, the create result a
 * redirect hint.
 */
type UpdateCityResult =
  | { readonly success: true; readonly city: AdminCityView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// createCity
// -----------------------------------------------------------------------------

/**
 * Create a new city under an active parent country.
 *
 * Body is a full `CreateCityInput`. `isActive` is NOT settable at
 * create time: new cities are created active. To stage a city as
 * hidden, create it, then PATCH `{ isActive: false }` via
 * `updateCity`.
 *
 * The parent country MUST be active. If it is not, the server
 * rejects with `PARENT_COUNTRY_NOT_ACTIVE` -- the city would be
 * invisible to the public picker regardless of its own `isActive`
 * flag, because its parent is hidden. See
 * `admin-city.service.ts` "WHY CREATE REQUIRES AN ACTIVE PARENT".
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED                 -- no valid admin session
 *   - 403 AUTH_FORBIDDEN                -- signed in but not an admin
 *   - 404 PARENT_COUNTRY_NOT_FOUND      -- countryId does not resolve
 *   - 400 PARENT_COUNTRY_NOT_ACTIVE     -- parent country is inactive
 *   - 409 CITY_SLUG_CONFLICT            -- slug already used in that
 *                                          country
 *   - 422 VALIDATION_ERROR              -- malformed body
 *
 * On success, purges the public geo cache and revalidates the root
 * layout. The invalidation is unconditional -- a newly-created
 * active city appears in the public picker on the next page load.
 */
export async function createCity(
  input: CreateCityInput,
): Promise<CreateCityResult> {
  try {
    const city = await authedApiFetch<AdminCityView>('/admin/cities', {
      method: 'POST',
      body: input,
    });

    revalidateTag(GEO_CACHE_TAG, GEO_CACHE_PROFILE);
    revalidatePath('/', 'layout');

    return { success: true, city };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// updateCity
// -----------------------------------------------------------------------------

/**
 * Update an existing city. Every field on `input` is optional -- a
 * PATCH may touch any subset. An empty object is a legal no-op (the
 * service short-circuits without a write).
 *
 * The `countryId` field is present on `UpdateCityInput` as optional
 * for a specific reason -- the service accepts it only when it
 * equals the current value; a DIFFERING `countryId` produces
 * `CITY_COUNTRY_IMMUTABLE`. See the shared-types file header for
 * the full reasoning.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED              -- no valid admin session
 *   - 403 AUTH_FORBIDDEN             -- signed in but not an admin
 *   - 404 CITY_NOT_FOUND             -- no city with that id
 *   - 400 CITY_COUNTRY_IMMUTABLE     -- body carries a differing
 *                                       countryId
 *   - 409 CITY_SLUG_CONFLICT         -- new slug owned by another
 *                                       city in the same country
 *   - 422 VALIDATION_ERROR           -- malformed body
 *
 * On success, invalidates the public geo cache and revalidates the
 * root layout. The invalidation is UNCONDITIONAL -- even a PATCH
 * that only bumps `updatedAt` might have toggled `isActive`, and
 * the public picker's membership depends on that flag.
 */
export async function updateCity(
  id: string,
  input: UpdateCityInput,
): Promise<UpdateCityResult> {
  try {
    const city = await authedApiFetch<AdminCityView>(
      `/admin/cities/${id}`,
      {
        method: 'PATCH',
        body: input,
      },
    );

    revalidateTag(GEO_CACHE_TAG, GEO_CACHE_PROFILE);
    revalidatePath('/', 'layout');

    return { success: true, city };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}