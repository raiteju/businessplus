'use server';

/**
 * @businessplus/web -- admin countries Server Actions
 *
 * Server Actions for the admin console's Countries section write
 * path. Three actions:
 *
 *   createCountry(input)        POST   /admin/countries
 *   updateCountry(id, input)    PATCH  /admin/countries/:id
 *   enableCountry(code)         POST   /admin/countries/enable
 *
 * ---------------------------------------------------------------------
 * WHY THESE LIVE IN A SEPARATE FILE FROM admin-countries.ts
 * ---------------------------------------------------------------------
 *
 *   Same split as the sibling slices (`admin-users.ts` reads vs
 *   `admin-users.action.ts` writes; `admin-providers.ts` reads vs
 *   `admin-providers.action.ts` writes). Reads: `lib/admin-countries.ts`.
 *   Writes: this file.
 *
 * ---------------------------------------------------------------------
 * THE THREE ACTIONS ARE THREE SEPARATE FUNCTIONS
 * ---------------------------------------------------------------------
 *
 *   Each maps 1:1 to a distinct HTTP endpoint. They are not
 *   collapsed into a generic `mutateCountry(...)` because:
 *
 *     - They hit different methods (POST, PATCH, POST) on different
 *       URLs.
 *
 *     - They have DIFFERENT failure code sets. `createCountry` can
 *       return `COUNTRY_CODE_CONFLICT` / `COUNTRY_SLUG_CONFLICT`.
 *       `updateCountry` can return `COUNTRY_CODE_IMMUTABLE` /
 *       `COUNTRY_SLUG_CONFLICT` / `COUNTRY_NOT_FOUND`.
 *       `enableCountry` can return `COUNTRY_NOT_IN_ISO_LIST` /
 *       `COUNTRY_CURRENCY_UNSUPPORTED` / `COUNTRY_ALREADY_ACTIVE`.
 *
 *     - They have DIFFERENT success semantics. `createCountry`
 *       redirects to the new resource; `updateCountry` refreshes the
 *       current page; `enableCountry` redirects to the new-or-now-
 *       active resource.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ACTION CALLS revalidateTag('geo')
 * ---------------------------------------------------------------------
 *
 *   The public geo cache (`lib/geo.ts`) uses
 *   `next: { revalidate: 3600, tags: ['geo'] }` on every read. When
 *   an admin mutates the geo hierarchy, the public picker MUST
 *   reflect the change on the next page load, not in 5 to 60
 *   minutes.
 *
 *   `revalidateTag('geo', 'default')` purges every cached response
 *   tagged with `'geo'` under the default profile across the entire
 *   Web app. One line, every surface, immediately stale.
 *
 *   The tag name is duplicated here (as a string literal) rather
 *   than imported from `lib/geo.ts` because that module does not
 *   currently export the tag constant. If a THIRD consumer appears,
 *   promote it. Two is a coincidence; three is a pattern.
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
 *     { success: true, country: AdminCountryView }
 *     { success: false, error: string, code: string | null }
 *
 *   The failure field is 'error', NOT 'message'. The API envelope
 *   (one layer below) uses 'message'; the Server Action layer
 *   translates it into 'error' before returning to the caller.
 *
 *   'code' carries `ApiError.code` verbatim -- e.g.
 *   `COUNTRY_NOT_FOUND`, `COUNTRY_CODE_IMMUTABLE`,
 *   `COUNTRY_CODE_CONFLICT`, `COUNTRY_SLUG_CONFLICT`,
 *   `COUNTRY_NOT_IN_ISO_LIST`, `COUNTRY_CURRENCY_UNSUPPORTED`,
 *   `COUNTRY_ALREADY_ACTIVE`, `VALIDATION_ERROR`. Callers branch
 *   on 'code' when they need behavior, never on the human-readable
 *   'error' string.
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
 *   module-private. `CreateCountryInput`, `UpdateCountryInput`,
 *   and `EnableCountryInput` come from
 *   `@businessplus/shared-types` and are imported with `import
 *   type` -- they erase at compile time and do not violate the
 *   constraint.
 */

import { revalidatePath, revalidateTag } from 'next/cache';

import type {
  AdminCountryView,
  CreateCountryInput,
  EnableCountryInput,
  UpdateCountryInput,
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
 * Result of createCountry. Success returns the created country so
 * the caller can navigate to the detail page without a follow-up
 * GET.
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
 * because the two are likely to diverge -- the update result might
 * eventually carry a "what changed" payload, the create result a
 * redirect hint.
 */
type UpdateCountryResult =
  | { readonly success: true; readonly country: AdminCountryView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of enableCountry. Distinct type again -- the enable action
 * has its own failure codes (`COUNTRY_NOT_IN_ISO_LIST`,
 * `COUNTRY_CURRENCY_UNSUPPORTED`, `COUNTRY_ALREADY_ACTIVE`) that
 * neither of the other two can produce.
 *
 * The success payload is the same `AdminCountryView` shape, because
 * the caller navigates to the enabled country's detail page
 * regardless of whether the enable created or activated the row.
 */
type EnableCountryResult =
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
 * Create a new country (manual entry -- the low-level create).
 *
 * Body is a full `CreateCountryInput`. `isActive` is NOT settable
 * at create time: new countries are created active.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED           -- no valid admin session
 *   - 403 AUTH_FORBIDDEN          -- signed in but not an admin
 *   - 409 COUNTRY_CODE_CONFLICT   -- a country already owns the code
 *   - 409 COUNTRY_SLUG_CONFLICT   -- a country already owns the slug
 *   - 422 VALIDATION_ERROR        -- malformed body
 *
 * On success, purges the public geo cache and revalidates the root
 * layout. See the file header.
 *
 * NOTE: the enable-picker does NOT use this action -- it uses
 * `enableCountry` below, which takes a code and resolves everything
 * else server-side. This action is kept for a future "advanced
 * manual create" path (e.g. an operator who needs a country row
 * that is not in the ISO reference list). It is exported so it is
 * available if that path is ever built.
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
 * for a specific reason -- the service accepts it only when it
 * equals the current value; a DIFFERING code produces
 * `COUNTRY_CODE_IMMUTABLE`. See the shared-types file header for
 * the full reasoning.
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
 * that only bumps `updatedAt` might have toggled `isActive`.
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

// -----------------------------------------------------------------------------
// enableCountry -- the picker's action
// -----------------------------------------------------------------------------

/**
 * Enable a country by its ISO alpha-2 code. This is the unified
 * "turn this country on" action.
 *
 * The server handles two cases transparently:
 *   - Country not in the DB  -> created from ISO reference data
 *   - Country in DB inactive -> activated
 *
 * The client does not distinguish the cases -- it always calls
 * `enableCountry(code)` and navigates to the returned country's
 * detail page on success.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED                    -- no valid admin session
 *   - 403 AUTH_FORBIDDEN                   -- signed in but not admin
 *   - 400 COUNTRY_NOT_IN_ISO_LIST          -- code not in reference
 *   - 400 COUNTRY_CURRENCY_UNSUPPORTED     -- currency not supported
 *   - 400 COUNTRY_ALREADY_ACTIVE           -- already enabled
 *   - 422 VALIDATION_ERROR                 -- malformed body (code
 *                                              shape)
 *
 * On success, purges the public geo cache and revalidates the root
 * layout so the picker no longer shows the enabled country on the
 * next page load.
 */
export async function enableCountry(
  code: string,
): Promise<EnableCountryResult> {
  try {
    const body: EnableCountryInput = { code };
    const country = await authedApiFetch<AdminCountryView>(
      '/admin/countries/enable',
      {
        method: 'POST',
        body,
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