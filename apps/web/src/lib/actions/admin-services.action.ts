'use server';

/**
 * @businessplus/web -- admin services Server Actions
 *
 * Server Actions for the admin console's Services section write path.
 * Three actions:
 *
 *   createService(input)         POST    /admin/services
 *   updateService(id, input)     PATCH   /admin/services/:id
 *   deleteService(id)            DELETE  /admin/services/:id
 *
 * ---------------------------------------------------------------------
 * WHY THESE LIVE IN A SEPARATE FILE FROM admin-services.ts
 * ---------------------------------------------------------------------
 *
 *   Same split as the sibling slices (`admin-categories.ts` reads vs
 *   `admin-categories.action.ts` writes; `admin-cities.ts` reads vs
 *   `admin-cities.action.ts` writes). Reads: `lib/admin-services.ts`.
 *   Writes: this file.
 *
 * ---------------------------------------------------------------------
 * THREE ACTIONS, THREE SEPARATE FUNCTIONS
 * ---------------------------------------------------------------------
 *
 *   Each maps 1:1 to a distinct HTTP endpoint. They are not
 *   collapsed into a generic `mutateService(...)` because:
 *
 *     - They hit different methods (POST, PATCH, DELETE) on different
 *       URLs.
 *
 *     - They have DIFFERENT failure code sets. `createService` can
 *       return `SERVICE_SLUG_CONFLICT` / `SERVICE_CATEGORY_NOT_FOUND`
 *       / `SERVICE_CATEGORY_INACTIVE` / `VALIDATION_FAILED`.
 *       `updateService` can return `SERVICE_NOT_FOUND` /
 *       `SERVICE_SLUG_CONFLICT` / `SERVICE_CATEGORY_NOT_FOUND` /
 *       `VALIDATION_FAILED` (but NOT `SERVICE_CATEGORY_INACTIVE` --
 *       that check is create-only, see the API's
 *       `admin-service.service.ts` for why).
 *       `deleteService` can return `SERVICE_NOT_FOUND` /
 *       `VALIDATION_FAILED`.
 *
 *     - They have DIFFERENT success payloads. `createService` and
 *       `updateService` return the affected `AdminServiceView` (the
 *       full detail shape, so the caller can navigate with the id or
 *       reconcile local state against the fresh values).
 *       `deleteService` returns no payload -- the API responds
 *       `sendEmpty` on success, and the resource no longer exists
 *       to hand back.
 *
 * ---------------------------------------------------------------------
 * THE SERVICEAREA SIDE EFFECTS ARE TRANSPARENT TO THIS LAYER
 * ---------------------------------------------------------------------
 *
 *   Two server-side operations ride along with the service mutations
 *   and the client does NOT need to know about either:
 *
 *     1. On CREATE, the API auto-fans-out one ServiceArea row per
 *        ACTIVE city (matching the seed script's behavior).
 *
 *     2. On DELETE, the API cascades every ServiceArea row for the
 *        service BEFORE deleting the service itself.
 *
 *   Both are orchestrated inside `admin-service.service.ts`. This
 *   file sends the same single HTTP request it would for any other
 *   resource; the response shape and failure modes are unaffected
 *   by the side effects. That is the correct boundary: the client
 *   owns the service lifecycle at the SERVICE level, and the API
 *   owns the service's subordinate-row bookkeeping.
 *
 *   The only user-visible manifestation is on the CREATE response:
 *   the returned `AdminServiceView` carries the correct `cityCount`
 *   (the fan-out has completed by the time the response is sent). If
 *   the fan-out failed, the response carries `cityCount: 0` -- a
 *   stale state the operator can recover from via a subsequent
 *   update (which re-runs the same fan-out). See the API's
 *   "THE CREATE FAN-OUT -- ORCHESTRATION" for the recovery
 *   semantics.
 *
 * ---------------------------------------------------------------------
 * REVALIDATION -- TWO LAYERS, NOT ONE
 * ---------------------------------------------------------------------
 *
 *   Admin service writes must purge BOTH of these caches on success:
 *
 *     1. THE RSC TREE under the root layout.
 *        `revalidatePath('/', 'layout')` invalidates the server-side
 *        render tree so any subsequent navigation re-renders. Every
 *        admin write in this codebase does this; see "WHY EVERY
 *        ACTION CALLS revalidatePath('/', 'layout')" below.
 *
 *     2. THE TAG-TAGGED FETCH CACHE.
 *        The public catalog fetchers in `lib/catalog.ts` opt into
 *        Next.js's fetch cache with tags:
 *
 *          CATALOG_TAGS.service(slug)        -- /services/<slug> detail
 *          CATALOG_TAGS.services(citySlug)   -- city-scoped service list
 *
 *        `revalidatePath('/', 'layout')` does NOT purge tag-tagged
 *        fetch caches (lesson #472 in handoff v35). To purge them,
 *        the admin action must call `revalidateTag(...)` explicitly.
 *        Without it, the public detail page can serve a stale fetch
 *        for up to `REVALIDATE.service` (5 minutes in prod).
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
 *     the codebase -- the geo actions in
 *     `admin-countries.action.ts` and `admin-cities.action.ts` both
 *     call `revalidateTag('geo', 'default')`.
 *
 *     A future slice that wants a different profile (e.g. `'max'`
 *     for a stricter cache) is a per-call-site change, not a
 *     signature change.
 *
 *   THIS FILE COVERS WHAT THE API RESPONSE ALLOWS:
 *
 *     updateService  ->  revalidateTag(CATALOG_TAGS.service(newSlug), 'default')
 *                        on success. The response carries the fresh
 *                        slug, so the detail-page tag is purgeable.
 *
 *   THIS FILE CANNOT COVER THREE CASES -- DOCUMENTED, NOT SILENT:
 *
 *     createService  ->  CATALOG_TAGS.services(citySlug) cannot be
 *                        purged for the affected cities. The create
 *                        response carries `cityCount` but NOT the
 *                        list of city slugs. A new service may take
 *                        up to 5 minutes to appear in a city's
 *                        public listing. Fix requires widening the
 *                        API create response to include the fan-out
 *                        city slugs (or passing the admin's known
 *                        active-city slugs through the caller).
 *                        Tracked as a follow-up slice.
 *
 *     updateService  ->  the OLD slug's tag cannot be purged when the
 *                        slug itself changes. The action receives the
 *                        NEW slug from the response; the prior slug
 *                        is not in scope. A renamed service's former
 *                        URL may serve a stale page for up to
 *                        5 minutes. Fix requires the caller to pass
 *                        the prior slug alongside the input.
 *
 *     deleteService  ->  CATALOG_TAGS.service(oldSlug) cannot be
 *                        purged. The action takes only `id`; the
 *                        slug lives on the deleted resource and is
 *                        not returned by the API. The former page
 *                        may serve a stale render until the TTL
 *                        expires. Fix requires a signature change
 *                        to `deleteService(id, slug)` and a caller
 *                        update. Tracked as a follow-up slice.
 *
 *   All three limitations share one shape: an invalidation NARROWER
 *   than the mutation. They are acceptable today because the TTLs
 *   are short (5 minutes) and public catalog traffic is low during
 *   the launch-free phase. They become non-negotiable when a market
 *   flips to monetized and every stale listing is revenue-visible
 *   lag. The three fixes ship together in a single follow-up slice
 *   so the "invalidate what you changed" invariant is restored in
 *   one place.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE DOES **NOT** CALL revalidateTag('geo', 'default')
 * ---------------------------------------------------------------------
 *
 *   Services are NOT geo-scoped in the caching sense. A service
 *   document is defined ONCE globally; its per-city availability
 *   lives in `service_areas`. A service edit changes what customers
 *   see on `/services/<slug>` pages, but it does NOT change the set
 *   of cities or countries a visitor can select from the picker.
 *
 *   Country and city mutations call `revalidateTag('geo', 'default')`
 *   because they alter the picker's geo hierarchy. Service mutations
 *   do not. The `CATALOG_TAGS.service(...)` invalidation above is a
 *   separate cache (the service page fetch), not the geo hierarchy.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ACTION CALLS revalidatePath('/', 'layout')
 * ---------------------------------------------------------------------
 *
 *   Same rule as every other Server Action in this codebase. A
 *   service is referenced by the customer-facing catalog, the
 *   admin list, the admin detail, and any surface that groups
 *   services by category. Invalidating only `/admin/services`
 *   would leave the public catalog stale after an activation
 *   change. The tree-wide invalidation is cheap relative to the
 *   correctness it buys.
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
 *     { success: true, service: AdminServiceView }   (create/update)
 *     { success: true }                              (delete)
 *     { success: false, error: string, code: string | null }
 *
 *   The failure field is 'error', NOT 'message'. The API envelope
 *   (one layer below) uses 'message'; the Server Action layer
 *   translates it into 'error' before returning to the caller.
 *
 *   'code' carries `ApiError.code` verbatim -- e.g. `SERVICE_NOT_FOUND`,
 *   `SERVICE_SLUG_CONFLICT`, `SERVICE_CATEGORY_NOT_FOUND`,
 *   `SERVICE_CATEGORY_INACTIVE`, `VALIDATION_FAILED`. Callers branch
 *   on 'code' when they need behavior, never on the human-readable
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
 *   module-private. `CreateServiceInput`, `UpdateServiceInput`, and
 *   `AdminServiceView` come from `@businessplus/shared-types` and
 *   are imported with `import type` -- they erase at compile time
 *   and do not violate the constraint.
 *
 *   `CATALOG_TAGS` is a VALUE import from `../catalog`. It is a
 *   frozen `const` object literal. Importing it here does NOT pull
 *   any `'use server'` constraint into play because (a) `catalog.ts`
 *   is not itself a `'use server'` module and (b) the imported
 *   binding is a plain object, not a function. The catalog module
 *   is server-side-safe (its fetchers use `apiFetch` which is
 *   server-only), so this import does not change its reachability.
 */

import { revalidatePath, revalidateTag } from 'next/cache';

import type {
  AdminServiceView,
  CreateServiceInput,
  UpdateServiceInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';
import { CATALOG_TAGS } from '../catalog';

// -----------------------------------------------------------------------------
// Result types (module-private)
// -----------------------------------------------------------------------------

/**
 * Result of createService. Success returns the created service so
 * the caller can navigate to the detail page without a follow-up
 * GET. The returned view carries the correct `cityCount` -- the
 * API has already fanned out the ServiceArea rows by the time the
 * response is sent.
 *
 * The success-half shape is IDENTICAL to `UpdateServiceResult`
 * today, but the two are declared as SEPARATE types -- same
 * discipline as the country, city, and category action files. If
 * the create flow ever needs a redirect hint, or the update flow a
 * "what changed" payload, the two diverge without touching the
 * other.
 */
type CreateServiceResult =
  | { readonly success: true; readonly service: AdminServiceView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of updateService. Distinct type from
 * `CreateServiceResult` -- see that type's JSDoc for the
 * rationale.
 */
type UpdateServiceResult =
  | { readonly success: true; readonly service: AdminServiceView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of deleteService. NO success payload -- the API responds
 * `sendEmpty` on success and the resource no longer exists to hand
 * back. The caller navigates away after `{ success: true }`
 * resolves.
 *
 * The API has already cascaded the service's ServiceArea rows by
 * the time this succeeds -- there is nothing left to clean up on
 * the client side.
 */
type DeleteServiceResult =
  | { readonly success: true }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// createService
// -----------------------------------------------------------------------------

/**
 * Create a new service.
 *
 * `isActive` is NOT settable at create time: new services are
 * created active. To stage a service as hidden, create it, then
 * PATCH `{ isActive: false }` via `updateService`.
 *
 * `cityIds` is NOT a field on the input -- the API auto-fans-out
 * ServiceArea rows for every active city. See the file header
 * "THE SERVICEAREA SIDE EFFECTS ARE TRANSPARENT TO THIS LAYER".
 *
 * TAG-CACHE LIMITATION (see file header "REVALIDATION -- TWO
 * LAYERS, NOT ONE"): this action CANNOT purge
 * `CATALOG_TAGS.services(citySlug)` for the cities the new service
 * now appears in. The API response carries `cityCount`, not the
 * city slugs. A new service may therefore take up to
 * `REVALIDATE.services` (5 minutes in prod) to show up in a city's
 * public listing. The RSC tree is invalidated immediately by
 * `revalidatePath` below -- only the tag-tagged fetch cache lags.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED                -- no valid admin session
 *   - 403 AUTH_FORBIDDEN               -- signed in but not an admin
 *   - 409 SERVICE_SLUG_CONFLICT        -- a service already owns the
 *                                         slug
 *   - 404 SERVICE_CATEGORY_NOT_FOUND   -- categoryId does not resolve
 *   - 400 SERVICE_CATEGORY_INACTIVE    -- the category exists but is
 *                                         not active; create requires
 *                                         an active parent
 *   - 422 VALIDATION_FAILED            -- malformed body
 *
 * On success, revalidates the root layout and returns the created
 * service.
 */
export async function createService(
  input: CreateServiceInput,
): Promise<CreateServiceResult> {
  try {
    const service = await authedApiFetch<AdminServiceView>(
      '/admin/services',
      {
        method: 'POST',
        body: input,
      },
    );

    revalidatePath('/', 'layout');

    return { success: true, service };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// updateService
// -----------------------------------------------------------------------------

/**
 * Update an existing service. Every field on `input` is optional --
 * a PATCH may touch any subset. An empty object is a legal no-op
 * (the service short-circuits without a write).
 *
 * `slug` and `categoryId` ARE mutable, unlike Country `code` and
 * City `countryId`. A service can rebrand its slug or move between
 * categories; the URL identity is `/services/<slug>`, not
 * `/categories/<c>/services/<slug>`, so a category move does not
 * break inbound links. The service re-checks slug uniqueness
 * against every OTHER service, and category existence on every
 * `categoryId` change.
 *
 * `startingPrice`, `metaTitle`, `metaDescription` accept explicit
 * `null` to CLEAR the value. Absent keys are untouched. See the
 * input's shared-types file header for the three-state contract.
 *
 * `mediaPublicIds` accepts the same three-state semantics:
 *   - absent      -- leave the existing array untouched
 *   - `[]`        -- clear the array (remove all media)
 *   - non-empty   -- replace the array with this one
 *
 * NOTE: `SERVICE_CATEGORY_INACTIVE` is NOT returned by this action
 * -- the check is create-only. A service under a now-inactive
 * category can be edited freely; see the API's
 * `admin-service.service.ts` "WHY `SERVICE_CATEGORY_INACTIVE` IS
 * CREATE-ONLY".
 *
 * TAG-CACHE: on success this action purges the affected
 * `/services/<slug>` detail-page fetch via
 * `revalidateTag(CATALOG_TAGS.service(newSlug), 'default')`. The
 * response carries the fresh slug; see file header "REVALIDATION
 * -- TWO LAYERS, NOT ONE". The `'default'` profile argument is
 * REQUIRED by this codebase's Next.js version -- it matches the
 * pattern every other `revalidateTag` call site uses.
 *
 * TAG-CACHE LIMITATION: if `input.slug` renames the service, the
 * OLD slug's tag is NOT purged -- the action does not receive the
 * prior slug. The former URL may serve a stale render for up to
 * `REVALIDATE.service` (5 minutes in prod). Documented; fix
 * requires a caller change to pass the prior slug. Not in this
 * slice's scope.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED                -- no valid admin session
 *   - 403 AUTH_FORBIDDEN               -- signed in but not an admin
 *   - 404 SERVICE_NOT_FOUND            -- no service with that id
 *   - 409 SERVICE_SLUG_CONFLICT        -- new slug owned by another
 *                                         row
 *   - 404 SERVICE_CATEGORY_NOT_FOUND   -- a categoryId change points
 *                                         at a missing category
 *   - 422 VALIDATION_FAILED            -- malformed body
 *
 * On success, revalidates the root layout, purges the detail-page
 * tag, and returns the updated service.
 */
export async function updateService(
  id: string,
  input: UpdateServiceInput,
): Promise<UpdateServiceResult> {
  try {
    const service = await authedApiFetch<AdminServiceView>(
      `/admin/services/${id}`,
      {
        method: 'PATCH',
        body: input,
      },
    );

    revalidatePath('/', 'layout');
    revalidateTag(CATALOG_TAGS.service(service.slug), 'default');

    return { success: true, service };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// deleteService
// -----------------------------------------------------------------------------

/**
 * Hard-delete a service. The API cascades every ServiceArea row for
 * the service BEFORE deleting the service itself -- see the file
 * header "THE SERVICEAREA SIDE EFFECTS ARE TRANSPARENT TO THIS
 * LAYER".
 *
 * There is NO `SERVICE_IN_USE` guard: nothing downstream holds a
 * hard reference to a service. `CartItem` and `QuoteRequestItem`
 * snapshot the service at submission time and survive the deletion
 * by design.
 *
 * `isActive: false` is the soft-hide (via update); this action is
 * the destructive path. Callers MUST present a confirm step before
 * invoking it.
 *
 * TAG-CACHE LIMITATION (see file header "REVALIDATION -- TWO
 * LAYERS, NOT ONE"): this action CANNOT purge
 * `CATALOG_TAGS.service(oldSlug)` for the deleted service. The
 * action takes only `id`; the slug is on the deleted resource's
 * identity and is not returned by the API. The former page may
 * serve a stale render for up to `REVALIDATE.service` (5 minutes
 * in prod). Documented; fix requires changing the signature to
 * `deleteService(id, slug)` and updating every caller. Not in this
 * slice's scope.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED      -- no valid admin session
 *   - 403 AUTH_FORBIDDEN     -- signed in but not an admin
 *   - 404 SERVICE_NOT_FOUND  -- no service with that id
 *   - 422 VALIDATION_FAILED  -- id failed the API's Zod schema
 *                               (malformed ObjectId)
 *
 * On success, revalidates the root layout. The success-half carries
 * NO payload -- see `DeleteServiceResult`'s JSDoc.
 */
export async function deleteService(
  id: string,
): Promise<DeleteServiceResult> {
  try {
    await authedApiFetch(`/admin/services/${id}`, {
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