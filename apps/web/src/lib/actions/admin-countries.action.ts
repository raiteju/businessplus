'use server';

/**
 * @businessplus/web -- admin countries Server Actions
 *
 * Server Actions for the admin console's Countries section write
 * path. Two actions, mapping 1:1 to the two mutating endpoints on
 * /admin/countries:
 *
 *   createCountry(input)        POST   /admin/countries
 *   updateCountry(id, input)    PATCH  /admin/countries/:id
 *
 * ---------------------------------------------------------------------
 * WHY THESE LIVE IN A SEPARATE FILE FROM admin-countries.ts
 * ---------------------------------------------------------------------
 *
 *   Same split as the sibling slices (`admin-users.ts` reads vs
 *   `admin-users.action.ts` writes; `admin-providers.ts` reads vs
 *   `admin-providers.action.ts` writes). See those files' headers
 *   for the full rationale. The short version: a Server Component
 *   that imports a `'use server'` file for a read fetcher drags a
 *   Client/Server boundary into a context that does not need one.
 *
 *   Reads: `lib/admin-countries.ts`.
 *   Writes: this file.
 *
 * ---------------------------------------------------------------------
 * WHY CREATE AND UPDATE ARE TWO SEPARATE ACTIONS
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the backend controller's decision to split
 *   the endpoints. Restated at the Web layer because the
 *   consequence is user-visible:
 *
 *     - A generic `upsertCountry(id | null, input)` action would
 *       make the id-or-no-id distinction a runtime branch, which
 *       is exactly the shape that produces silent bugs (a null id
 *       reaching the update path, or an id reaching the create
 *       path). Two named actions force the caller to pick.
 *
 *     - The two actions have DIFFERENT failure code sets. Create
 *       can return `COUNTRY_CODE_CONFLICT` / `COUNTRY_SLUG_CONFLICT`.
 *       Update can return `COUNTRY_CODE_IMMUTABLE` /
 *       `COUNTRY_SLUG_CONFLICT` / `COUNTRY_NOT_FOUND`. Keeping the
 *       actions separate keeps each caller's error handling scoped
 *       to the codes that action can actually produce.
 *
 *     - Create and update hit DIFFERENT HTTP methods (POST vs
 *       PATCH) on DIFFERENT URLs. Modelling them as one action
 *       would mean a method/URL branch inside the action body,
 *       which is a smell.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ACTION CALLS revalidateTag('geo')
 * ---------------------------------------------------------------------
 *
 *   This is the one thing that distinguishes this file from the
 *   sibling Server Actions. The public geo cache (`lib/geo.ts`)
 *   uses `next: { revalidate: 3600, tags: ['geo'] }` on every
 *   read. That cache exists because the geo selector on the
 *   public marketing header needs the countries/cities list, and
 *   the list changes a few times a year at most -- so a 1-hour
 *   SWR window was a good trade.
 *
 *   But a country CRUD write is exactly the "few times a year"
 *   event that the cache was willing to tolerate. When an admin
 *   creates a country or deactivates one, the public picker MUST
 *   reflect the change on the next page load, not in 5 to 60
 *   minutes.
 *
 *   `revalidateTag('geo', 'default')` purges every cached response
 *   tagged with `'geo'` under the default profile across the entire
 *   Web app -- the countries list, every per-country cities list,
 *   and any composed `fetchAllCitiesGrouped` result. One line,
 *   every surface, immediately stale.
 *
 *   The alternative -- waiting for the SWR window to expire -- is
 *   not acceptable for an admin tool. An operator who toggles a
 *   market off and then opens the public site in another tab
 *   expects the market gone.
 *
 *   This is the ONLY place outside `lib/geo.ts` that mentions the
 *   `'geo'` tag. The tag's name is duplicated here (as a string
 *   literal) rather than imported from `lib/geo.ts` because
 *   `lib/geo.ts` is a read module and does not currently export
 *   the tag constant. If a THIRD consumer of the tag ever
 *   appears, promote the constant to a shared location.
 *   Two is a coincidence; three is a pattern.
 *
 *   NOTE ON SCOPE: `revalidateTag` invalidates the PUBLIC geo
 *   cache. It has NO effect on the admin console's own reads --
 *   those use `authedApiFetch` with `cache: 'no-store'` and are
 *   therefore never cached in the first place. The admin list
 *   always shows the truth because it always re-fetches. The tag
 *   is exclusively for the public picker.
 *
 * ---------------------------------------------------------------------
 * WHY 'default' IS THE PROFILE ARGUMENT (NEXT.JS 16 SIGNATURE)
 * ---------------------------------------------------------------------
 *
 *   Next.js 16 changed the `revalidateTag` signature:
 *
 *     // Old (Next <= 15):
 *     revalidateTag(tag: string): undefined;
 *
 *     // New (Next 16+):
 *     revalidateTag(tag: string, profile: string | CacheLifeConfig): undefined;
 *
 *   The `profile` argument tells Next.js WHICH cache profile's
 *   entries to invalidate. Every cached fetch under a tag can
 *   theoretically carry a different profile (some cached with
 *   `cacheLife('hours')`, others with `cacheLife('max')`), and
 *   the API now requires the caller to be explicit.
 *
 *   `lib/geo.ts` does NOT use the newer `cacheLife()` API -- it
 *   uses the older numeric form `next: { revalidate: 3600 }`. When
 *   a fetch is cached with a numeric `revalidate` and no explicit
 *   `cacheLife` profile, Next.js assigns it the DEFAULT profile.
 *   So `'default'` is the profile that matches the geo cache
 *   entries we need to purge.
 *
 *   If the runtime behavior does not match this reasoning (the
 *   picker still shows stale data after a country write), the
 *   fallback is to pass a `CacheLifeConfig` object matching the
 *   geo.ts config exactly:
 *
 *     revalidateTag(GEO_CACHE_TAG, { revalidate: 3600 });
 *
 *   That would invalidate the specific entry shape geo.ts writes.
 *   The string `'default'` is preferred because it is the intent-
 *   revealing form and does not hard-code the numeric value a
 *   second time.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ACTION ALSO CALLS revalidatePath('/', 'layout')
 * ---------------------------------------------------------------------
 *
 *   Same rule as every other Server Action in this codebase (see
 *   `admin-providers.action.ts`, `admin-users.action.ts`). This is
 *   in ADDITION to `revalidateTag('geo', 'default')`, not instead
 *   of it -- the two do different things:
 *
 *     - `revalidateTag('geo', 'default')` purges the fetch-level
 *       cache for anything tagged `'geo'` under the default profile.
 *
 *     - `revalidatePath('/', 'layout')` marks the RSC payload tree
 *       under the root layout as stale, forcing a re-render on the
 *       next navigation. This catches any consumer that reads geo
 *       data through a path OTHER than the tagged fetch -- e.g. a
 *       future Server Component that fetches countries via a
 *       different helper and needs to see the new list.
 *
 *   Broad is correct here. A country write is rare, and the cost
 *   of over-invalidating once is a single uncached render -- well
 *   under the cost of a stale public picker.
 *
 * ---------------------------------------------------------------------
 * THE FAILURE SHAPE (SERVER ACTION LAYER)
 * ---------------------------------------------------------------------
 *
 *   Every action returns a discriminated union:
 *
 *     { success: true, country: AdminCountryView }
 *     { success: false, error: string, code: string | null }
 *
 *   The failure field is 'error', NOT 'message'. This is the Server
 *   Action convention -- see `auth.action.ts`, `admin-pages.action.ts`,
 *   `admin-users.action.ts`, `admin-providers.action.ts`. The API
 *   envelope (one layer below) uses 'message'; the Server Action
 *   layer translates it into 'error' before returning to the
 *   caller.
 *
 *   'code' carries `ApiError.code` verbatim -- e.g.
 *   `COUNTRY_NOT_FOUND`, `COUNTRY_CODE_IMMUTABLE`,
 *   `COUNTRY_CODE_CONFLICT`, `COUNTRY_SLUG_CONFLICT`,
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
 *   module-private. `CreateCountryInput` and `UpdateCountryInput`
 *   come from `@businessplus/shared-types` and are imported with
 *   `import type` -- they erase at compile time and do not violate
 *   the constraint.
 *
 *   Unlike the provider slice, this file does NOT use an indexed
 *   access type (`RejectVerificationInput['reason']`) because both
 *   inputs are passed whole. The caller assembles a full
 *   `CreateCountryInput` / `UpdateCountryInput` object and hands it
 *   to the action -- no field-level unpacking at the boundary.
 *
 * ---------------------------------------------------------------------
 * WHAT THESE ACTIONS DO NOT DO (and why)
 * ---------------------------------------------------------------------
 *
 *   NO DELETE ACTION. There is no delete endpoint. Deactivating a
 *   country (`updateCountry(id, { isActive: false })`) is the
 *   terminal operation. See the shared-types file header
 *   `admin-country.ts` "NO DELETE ENDPOINT" for the full argument.
 *
 *   NO SOFT CASCADE to City documents on `isActive: false`. The
 *   cascade is a READ-layer concern: `fetchAllCitiesGrouped` in
 *   `lib/geo.ts` fans out per ACTIVE country, so an inactive
 *   country's cities never appear in the public picker without a
 *   single City document being touched. See `admin-country.ts`
 *   "COUNTRY vs CITY -- SOFT CASCADE ON isActive" for why.
 */

import { revalidatePath, revalidateTag } from 'next/cache';

import type {
  AdminCountryView,
  CreateCountryInput,
  UpdateCountryInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * The cache tag used by the public geo reads in `lib/geo.ts`.
 * Repeated here as a string literal -- see "WHY EVERY ACTION CALLS
 * revalidateTag('geo')" in the file header for why this is not
 * imported.
 */
const GEO_CACHE_TAG = 'geo';

/**
 * The cache profile argument required by Next.js 16's
 * `revalidateTag` signature. See "WHY 'default' IS THE PROFILE
 * ARGUMENT (NEXT.JS 16 SIGNATURE)" in the file header for the
 * reasoning behind this value and the fallback if the runtime
 * behavior does not match.
 */
const GEO_CACHE_PROFILE = 'default';

// -----------------------------------------------------------------------------
// Result types (module-private)
// -----------------------------------------------------------------------------

/**
 * Result of createCountry. Success returns the created country so
 * the caller can navigate to the detail page (or push it into a
 * local list) without a follow-up GET.
 */
type CreateCountryResult =
  | { readonly success: true; readonly country: AdminCountryView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of updateCountry. Distinct type from `CreateCountryResult`
 * even though the shape is identical today, because the two are
 * likely to diverge -- the update result might eventually carry a
 * "what changed" payload for an audit trail, and the create result
 * might carry a redirect hint. Keeping them separate now avoids a
 * rename-refactor later.
 *
 * Same reasoning `admin-providers.action.ts` gives for keeping
 * `VerifyProviderResult` and `RejectVerificationResult` as two
 * types.
 */
type UpdateCountryResult =
  | { readonly success: true; readonly country: AdminCountryView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// createCountry
// -----------------------------------------------------------------------------

/**
 * Create a new country.
 *
 * Body is a full `CreateCountryInput` -- `code`, `name`, `currency`,
 * and `slug` are all required. `isActive` is NOT settable at create
 * time: new countries are created active (schema default), and a
 * two-step create-then-PATCH is the explicit way to reach a
 * non-default state. See the shared-types file header for the
 * reasoning.
 *
 * Failure modes the caller may branch on:
 *   - 401 AUTH_REQUIRED           -- no valid admin session
 *   - 403 AUTH_FORBIDDEN          -- signed in but not an admin
 *   - 409 COUNTRY_CODE_CONFLICT   -- a country already owns the code
 *   - 409 COUNTRY_SLUG_CONFLICT   -- a country already owns the slug
 *   - 422 VALIDATION_ERROR        -- malformed body (code format,
 *                                    slug format, name length,
 *                                    currency enum)
 *
 * On success, invalidates the public geo cache and revalidates the
 * root layout so the admin console and the public picker both
 * reflect the change immediately. See "WHY EVERY ACTION CALLS
 * revalidateTag('geo')" in the file header.
 */
export async function createCountry(
  input: CreateCountryInput,
): Promise<CreateCountryResult> {
  try {
    const country = await authedApiFetch<AdminCountryView>(
      '/admin/countries',
      {
        method: 'POST',
        body: input,
      },
    );

    // Purge the public geo cache. See the file header for the
    // reasoning behind this call being the one distinctive line in
    // this file relative to the sibling Server Actions. The second
    // argument ('default') is required by Next.js 16's revalidateTag
    // signature -- see "WHY 'default' IS THE PROFILE ARGUMENT".
    revalidateTag(GEO_CACHE_TAG, GEO_CACHE_PROFILE);

    revalidatePath('/', 'layout');

    return { success: true, country };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// updateCountry
// -----------------------------------------------------------------------------

/**
 * Update an existing country. Every field on `input` is optional --
 * a PATCH may touch any subset. An empty object is a legal no-op
 * (the service short-circuits without a write).
 *
 * The `code` field is present on `UpdateCountryInput` as optional
 * for a specific reason -- see the shared-types file header "THE
 * `code` FIELD IS IMMUTABLE AFTER CREATE". The service accepts it
 * only when it equals the current value; a DIFFERING code produces
 * `COUNTRY_CODE_IMMUTABLE`.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED              -- no valid admin session
 *   - 403 AUTH_FORBIDDEN             -- signed in but not an admin
 *   - 404 COUNTRY_NOT_FOUND          -- no country with that id
 *   - 400 COUNTRY_CODE_IMMUTABLE     -- body carries a differing code
 *   - 409 COUNTRY_SLUG_CONFLICT      -- new slug owned by another row
 *   - 422 VALIDATION_ERROR           -- malformed body
 *
 * On success, invalidates the public geo cache and revalidates the
 * root layout. The invalidation is UNCONDITIONAL -- even a PATCH
 * that only bumps `updatedAt` might have toggled `isActive`, and
 * determining which fields changed would require reading the
 * response body and branching. The cost of an unnecessary tag
 * purge is negligible; the cost of a missed one is a stale picker.
 */
export async function updateCountry(
  id: string,
  input: UpdateCountryInput,
): Promise<UpdateCountryResult> {
  try {
    const country = await authedApiFetch<AdminCountryView>(
      `/admin/countries/${id}`,
      {
        method: 'PATCH',
        body: input,
      },
    );

    revalidateTag(GEO_CACHE_TAG, GEO_CACHE_PROFILE);

    revalidatePath('/', 'layout');

    return { success: true, country };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}