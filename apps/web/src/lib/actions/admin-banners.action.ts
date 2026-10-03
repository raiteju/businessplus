'use server';

/**
 * @businessplus/web -- admin banners Server Actions
 *
 * Server Actions for the admin console's Banners section write path.
 * Three actions:
 *
 *   createBanner(input)          POST   /admin/banners
 *   updateBanner(id, input)      PATCH  /admin/banners/:id
 *   deleteBanner(id)             DELETE /admin/banners/:id
 *
 * ---------------------------------------------------------------------
 * WHY THESE LIVE IN A SEPARATE FILE FROM admin-banners.ts
 * ---------------------------------------------------------------------
 *
 *   Same split as every sibling slice (`admin-services.ts` reads vs
 *   `admin-services.action.ts` writes; `admin-categories.ts` reads vs
 *   `admin-categories.action.ts` writes). Reads: `lib/admin-banners.ts`.
 *   Writes: this file.
 *
 * ---------------------------------------------------------------------
 * THREE ACTIONS, THREE SEPARATE FUNCTIONS
 * ---------------------------------------------------------------------
 *
 *   Each maps 1:1 to a distinct HTTP endpoint. They are not collapsed
 *   into a generic `mutateBanner(...)` because:
 *
 *     - They hit different methods (POST, PATCH, DELETE) on different
 *       URLs.
 *
 *     - They have DIFFERENT failure code sets. `createBanner` can
 *       return `BANNER_CITY_NOT_FOUND` / `BANNER_INVALID_WINDOW` /
 *       `VALIDATION_FAILED`. `updateBanner` can return
 *       `BANNER_NOT_FOUND` / `BANNER_CITY_NOT_FOUND` /
 *       `BANNER_INVALID_WINDOW` / `VALIDATION_FAILED`. `deleteBanner`
 *       can return only `BANNER_NOT_FOUND` / `VALIDATION_FAILED`.
 *
 *     - They have DIFFERENT success payloads. Create and update
 *       return the affected `AdminBannerView`; delete returns no
 *       payload (the API responds `sendEmpty` on success).
 *
 * ---------------------------------------------------------------------
 * REVALIDATION -- TWO LAYERS, NOT ONE
 * ---------------------------------------------------------------------
 *
 *   Admin banner writes must purge BOTH of these caches on success:
 *
 *     1. THE RSC TREE under the root layout.
 *        `revalidatePath('/', 'layout')` invalidates the server-side
 *        render tree so any subsequent navigation re-renders.
 *
 *     2. THE TAG-TAGGED FETCH CACHE.
 *        The public catalog fetcher `fetchBannersForSlot(slot,
 *        citySlug?)` in `lib/catalog.ts` opts into Next.js's fetch
 *        cache under the tag:
 *
 *          CATALOG_TAGS.banners(slot)
 *
 *        `revalidatePath('/', 'layout')` does NOT purge tag-tagged
 *        fetch caches (lesson #472 in handoff v35). To purge them,
 *        the admin action must call `revalidateTag(...)` explicitly.
 *        Without it, the public ad slot can serve a stale banner for
 *        up to `REVALIDATE.banners` (60 seconds in prod — the
 *        shortest TTL of any catalog tag).
 *
 *   THE `profile` ARGUMENT:
 *
 *     This codebase's Next.js version declares
 *     `revalidateTag(tag: string, profile: string | CacheLifeConfig)`.
 *     The second argument is NOT optional -- omitting it fails
 *     typecheck against `next/dist/server/web/spec-extension/
 *     revalidate.d.ts`.
 *
 *     The value `'default'` selects the standard revalidation
 *     profile. It matches every other `revalidateTag` call site in
 *     the codebase.
 *
 *   THIS FILE COVERS WHAT THE API RESPONSE ALLOWS:
 *
 *     createBanner  ->  revalidateTag(CATALOG_TAGS.banners(newSlot),
 *                        'default'). The response carries the
 *                        created banner's slot; the public cache
 *                        for that slot is purged immediately.
 *
 *     updateBanner  ->  revalidateTag(CATALOG_TAGS.banners(newSlot),
 *                        'default'). The response carries the fresh
 *                        slot; the public cache for the new slot is
 *                        purged immediately.
 *
 *   THIS FILE CANNOT COVER TWO CASES -- DOCUMENTED, NOT SILENT:
 *
 *     updateBanner  ->  the OLD slot's tag cannot be purged when
 *                        the slot itself changes. The action
 *                        receives the NEW slot from the response;
 *                        the prior slot is not in scope. Moving a
 *                        banner from `home_hero` to `cart_top` may
 *                        leave the `home_hero` slot rendering the
 *                        moved banner for up to 60 seconds. Fix
 *                        requires the caller to pass the prior slot
 *                        alongside the input, or the action to
 *                        re-read the banner before the write.
 *
 *     deleteBanner  ->  CATALOG_TAGS.banners(oldSlot) cannot be
 *                        purged. The action takes only `id`; the
 *                        slot lives on the deleted resource and is
 *                        not returned by the API. The former slot
 *                        may serve a stale banner until the TTL
 *                        expires. Fix requires a signature change
 *                        to `deleteBanner(id, slot)` and a caller
 *                        update.
 *
 *   Both limitations share one shape: an invalidation NARROWER than
 *   the mutation. They are acceptable today because the banner TTL
 *   is the shortest in the catalog (60 seconds) -- the visible lag
 *   is bounded by one minute even when the tag purge misses. They
 *   become non-negotiable only if the banner TTL is ever widened, at
 *   which point the two fixes ship together.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE DOES NOT CALL revalidateTag('geo', 'default')
 * ---------------------------------------------------------------------
 *
 *   Banners are NOT geo-scoped in the caching sense. A banner's
 *   target city is a FILTER on the read, not a cache-partition key.
 *   The public fetcher tags by SLOT (`catalog:banners:<slot>`), not
 *   by city -- one tag covers every city that sees the slot.
 *
 *   The tag invalidation above is the correct scope: a write to any
 *   banner for `home_hero` purges the `home_hero` cache for every
 *   city at once. Over-invalidation on the slot axis, not the city
 *   axis, is exactly the trade-off the design chose.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ACTION CALLS revalidatePath('/', 'layout')
 * ---------------------------------------------------------------------
 *
 *   Same rule as every other Server Action in this codebase. A
 *   banner is referenced by the public hero, the cart, the service
 *   detail sidebar, and the admin list. Invalidating only
 *   `/admin/banners` would leave the public ad slots stale after an
 *   activation change. The tree-wide invalidation is cheap relative
 *   to the correctness it buys.
 *
 *   It is NOT sufficient on its own -- see "REVALIDATION -- TWO
 *   LAYERS, NOT ONE" above for the tag cache that needs purging in
 *   addition.
 *
 * ---------------------------------------------------------------------
 * THE FAILURE SHAPE (SERVER ACTION LAYER)
 * ---------------------------------------------------------------------
 *
 *   Every action returns a discriminated union:
 *
 *     { success: true, banner: AdminBannerView }   (create/update)
 *     { success: true }                            (delete)
 *     { success: false, error: string, code: string | null }
 *
 *   The failure field is 'error', NOT 'message'. The API envelope
 *   (one layer below) uses 'message'; the Server Action layer
 *   translates it into 'error' before returning to the caller.
 *
 *   'code' carries `ApiError.code` verbatim -- e.g.
 *   `BANNER_NOT_FOUND`, `BANNER_CITY_NOT_FOUND`,
 *   `BANNER_INVALID_WINDOW`, `VALIDATION_FAILED`. Callers branch on
 *   'code' when they need behavior, never on the human-readable
 *   'error' string.
 *
 *   Network failures, timeouts, and 5xx responses that do not
 *   produce an `ApiError` are RE-THROWN. The caller's try/catch --
 *   or, more commonly, Next.js's error boundary -- handles them.
 *   Masking them behind a generic "try again" string here would
 *   hide infrastructure failures and make bugs invisible in the
 *   console.
 *
 * ---------------------------------------------------------------------
 * 'USE SERVER' FILE CONSTRAINT - ASYNC FUNCTIONS ONLY
 * ---------------------------------------------------------------------
 *
 *   Next.js enforces that a file marked 'use server' may ONLY
 *   export async functions. Every result type declared here is
 *   module-private. `CreateBannerInput`, `UpdateBannerInput`, and
 *   `AdminBannerView` come from `@businessplus/shared-types` and
 *   are imported with `import type` -- they erase at compile time
 *   and do not violate the constraint.
 *
 *   `CATALOG_TAGS` is a VALUE import from `../catalog`. It is a
 *   frozen `const` object literal. Importing it here does NOT pull
 *   any `'use server'` constraint into play because (a) `catalog.ts`
 *   is not itself a `'use server'` module and (b) the imported
 *   binding is a plain object, not a function. Same pattern as
 *   `admin-services.action.ts` and `admin-service-areas.action.ts`.
 */

import { revalidatePath, revalidateTag } from 'next/cache';

import type {
  AdminBannerView,
  CreateBannerInput,
  UpdateBannerInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';
import { CATALOG_TAGS } from '../catalog';

// -----------------------------------------------------------------------------
// Result types (module-private)
// -----------------------------------------------------------------------------

/**
 * Result of createBanner. Success returns the created banner so the
 * caller can navigate to the detail page without a follow-up GET.
 *
 * The success-half shape is IDENTICAL to `UpdateBannerResult` today,
 * but the two are declared as SEPARATE types -- same discipline as
 * the service, category, city, and country action files. If the
 * create flow ever needs a redirect hint, or the update flow a
 * "what changed" payload, the two diverge without touching the
 * other.
 */
type CreateBannerResult =
  | { readonly success: true; readonly banner: AdminBannerView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of updateBanner. Distinct type from `CreateBannerResult` --
 * see that type's JSDoc for the rationale.
 */
type UpdateBannerResult =
  | { readonly success: true; readonly banner: AdminBannerView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of deleteBanner. NO success payload -- the API responds
 * `sendEmpty` on success and the resource no longer exists to hand
 * back. The caller navigates away after `{ success: true }` resolves.
 */
type DeleteBannerResult =
  | { readonly success: true }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// createBanner
// -----------------------------------------------------------------------------

/**
 * Create a new banner.
 *
 * `isActive` is NOT settable at create time: new banners are created
 * active. To stage a banner as hidden, create it, then PATCH
 * `{ isActive: false }` via `updateBanner`. Same rule as services,
 * categories, and countries.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED              -- no valid admin session
 *   - 403 AUTH_FORBIDDEN             -- signed in but not an admin
 *   - 404 BANNER_CITY_NOT_FOUND      -- `cityId` (when present and
 *                                       non-null) does not resolve
 *                                       to an active City
 *   - 400 BANNER_INVALID_WINDOW      -- `startsAt >= endsAt`
 *   - 422 VALIDATION_FAILED          -- malformed body (bad ISO
 *                                       datetime, missing altText,
 *                                       unrecognized slot, etc.)
 *
 * On success, revalidates the root layout, purges the newly-created
 * slot's tag, and returns the created banner. See "REVALIDATION --
 * TWO LAYERS, NOT ONE" in the file header.
 */
export async function createBanner(
  input: CreateBannerInput,
): Promise<CreateBannerResult> {
  try {
    const banner = await authedApiFetch<AdminBannerView>(
      '/admin/banners',
      {
        method: 'POST',
        body: input,
      },
    );

    revalidatePath('/', 'layout');
    revalidateTag(CATALOG_TAGS.banners(banner.slot), 'default');

    return { success: true, banner };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// updateBanner
// -----------------------------------------------------------------------------

/**
 * Update an existing banner. Every field on `input` is optional -- a
 * PATCH may touch any subset. An empty object is a legal no-op (the
 * service short-circuits without a write).
 *
 * `slot` and `imagePublicId` ARE mutable; nothing downstream holds a
 * hard reference to a banner by any of its non-id fields. The public
 * read path re-queries the winning row on every request, so an edit
 * takes effect immediately (modulo the tag-cache layer -- see the
 * header).
 *
 * Three fields carry three-state semantics (`cityId`, `linkUrl`,
 * `campaignTag`): absent = untouched, `null` = clear, value = set.
 * See `UpdateBannerInput`'s shared-types file header.
 *
 * TAG-CACHE: on success this action purges the affected
 * `catalog:banners:<slot>` fetch via
 * `revalidateTag(CATALOG_TAGS.banners(banner.slot), 'default')`.
 * The response carries the fresh slot; see file header "REVALIDATION
 * -- TWO LAYERS, NOT ONE".
 *
 * TAG-CACHE LIMITATION: if `input.slot` moves the banner to a new
 * slot, the OLD slot's tag is NOT purged -- the action does not
 * receive the prior slot. The former slot may serve a stale banner
 * for up to `REVALIDATE.banners` (60 seconds in prod). Documented;
 * fix requires a caller change to pass the prior slot. Not in this
 * slice's scope.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED              -- no valid admin session
 *   - 403 AUTH_FORBIDDEN             -- signed in but not an admin
 *   - 404 BANNER_NOT_FOUND           -- no banner with that id
 *   - 404 BANNER_CITY_NOT_FOUND      -- a `cityId` change points at a
 *                                       city that does not exist or
 *                                       is inactive
 *   - 400 BANNER_INVALID_WINDOW      -- the combined-effective
 *                                       window (new + existing side)
 *                                       is not strictly increasing
 *   - 422 VALIDATION_FAILED          -- malformed body
 *
 * On success, revalidates the root layout, purges the current
 * slot's tag, and returns the updated banner.
 */
export async function updateBanner(
  id: string,
  input: UpdateBannerInput,
): Promise<UpdateBannerResult> {
  try {
    const banner = await authedApiFetch<AdminBannerView>(
      `/admin/banners/${id}`,
      {
        method: 'PATCH',
        body: input,
      },
    );

    revalidatePath('/', 'layout');
    revalidateTag(CATALOG_TAGS.banners(banner.slot), 'default');

    return { success: true, banner };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// deleteBanner
// -----------------------------------------------------------------------------

/**
 * Hard-delete a banner.
 *
 * There is NO `BANNER_IN_USE` guard: nothing downstream holds a hard
 * reference to a banner. The public read path re-queries the winning
 * row on every request, so a deleted banner simply stops being a
 * candidate.
 *
 * `isActive: false` is the soft-hide (via update); this action is
 * the destructive path. Callers MUST present a confirm step before
 * invoking it.
 *
 * TAG-CACHE LIMITATION (see file header "REVALIDATION -- TWO
 * LAYERS, NOT ONE"): this action CANNOT purge
 * `CATALOG_TAGS.banners(oldSlot)` for the deleted banner. The action
 * takes only `id`; the slot is on the deleted resource's identity
 * and is not returned by the API. The former slot may serve a stale
 * banner for up to `REVALIDATE.banners` (60 seconds in prod).
 * Documented; fix requires changing the signature to
 * `deleteBanner(id, slot)` and updating every caller. Not in this
 * slice's scope.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED      -- no valid admin session
 *   - 403 AUTH_FORBIDDEN     -- signed in but not an admin
 *   - 404 BANNER_NOT_FOUND   -- no banner with that id
 *   - 422 VALIDATION_FAILED  -- id failed the API's Zod schema
 *                               (malformed ObjectId)
 *
 * On success, revalidates the root layout. The success-half carries
 * NO payload -- see `DeleteBannerResult`'s JSDoc.
 */
export async function deleteBanner(
  id: string,
): Promise<DeleteBannerResult> {
  try {
    await authedApiFetch(`/admin/banners/${id}`, {
      method: 'DELETE',
    });

    revalidatePath('/', 'layout');

    return { success: true };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}