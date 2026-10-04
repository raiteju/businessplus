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
 *        Next.js's fetch cache with tags. Every service read
 *        registers BOTH a specific tag and a root catch-all:
 *
 *          CATALOG_TAGS.services(citySlug)   -- city-scoped service list
 *          CATALOG_TAGS.service(slug)        -- /services/<slug> detail
 *          CATALOG_TAGS.servicesAll          -- catch-all (both of the above)
 *
 *        `revalidatePath('/', 'layout')` does NOT purge tag-tagged
 *        fetch caches (lesson #472 in handoff v35). To purge them,
 *        the admin action must call `revalidateTag(...)` explicitly.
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
 * ---------------------------------------------------------------------
 * WHY EVERY ACTION PURGES THE ROOT `catalog:services` TAG
 * ---------------------------------------------------------------------
 *
 *   Every action calls `revalidateTag(CATALOG_TAGS.servicesAll, 'default')`.
 *   That tag is registered on BOTH `fetchServicesForCity` and
 *   `fetchServiceBySlug` -- see `lib/catalog.ts` "THE TWO-TAG SCHEME
 *   FOR SERVICES". Purging it clears EVERY cached service entry: all
 *   city-scoped lists and all detail pages.
 *
 *   WHY THIS OVER-INVALIDATES (AND WHY THAT IS CORRECT):
 *
 *     The narrower alternative -- purge only the specific entries a
 *     write affected -- requires data the API responses do not
 *     carry:
 *
 *       createService  -- the fan-out touched N cities; the response
 *                         has `cityCount: N` but no slug list, so
 *                         `CATALOG_TAGS.services(citySlug)` is
 *                         uncomputable for each affected city.
 *
 *       updateService  -- the response carries the NEW slug; when a
 *                         rename occurred, the OLD slug's tag is
 *                         uncomputable (the prior slug was never in
 *                         scope of this call).
 *
 *       deleteService  -- the signature is `(id)`. The slug lives on
 *                         the deleted resource and the API does not
 *                         return it, so `CATALOG_TAGS.service(slug)`
 *                         is uncomputable.
 *
 *     Widening three API responses to carry Web-only plumbing, or
 *     paying one extra round trip per write to fetch the missing
 *     data before the mutation, are both worse than a broad purge
 *     at the current scale (10 cities x 6 services).
 *
 *   THE SPECIFIC TAGS ARE STILL REGISTERED -- AND STILL PURGED
 *   WHERE POSSIBLE. `updateService` keeps its existing targeted
 *   purge of `CATALOG_TAGS.service(service.slug)` in ADDITION to the
 *   root purge. The specific tags exist so a future narrowing pass
 *   can swap one broad purge for a set of targeted ones without
 *   touching `lib/catalog.ts`.
 *
 *   See `lib/catalog.ts` "THE TWO-TAG SCHEME FOR SERVICES" for the
 *   fetcher-side half of this reasoning, including the "when to
 *   narrow" note.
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
 *   do not. The `catalog:*` invalidation above is a separate cache
 *   (the service page fetch), not the geo hierarchy.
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
 * TAG-CACHE: on success this action purges
 * `CATALOG_TAGS.servicesAll` -- the root catch-all covering every
 * cached service entry (city lists and detail pages). The create
 * response carries `cityCount`, not the affected city slugs, so a
 * targeted purge is not computable. See file header "WHY EVERY
 * ACTION PURGES THE ROOT `catalog:services` TAG".
 *
 * The `'default'` profile argument is REQUIRED by this codebase's
 * Next.js version -- it matches the pattern every other
 * `revalidateTag` call site uses.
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
 * On success, revalidates the root layout, purges the services tag,
 * and returns the created service.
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
    revalidateTag(CATALOG_TAGS.servicesAll, 'default');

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
 * TAG-CACHE: on success this action purges BOTH:
 *
 *   1. `CATALOG_TAGS.service(service.slug)` -- the specific detail-
 *      page tag for the returned (NEW) slug. This is the targeted
 *      purge: when the slug did not change, it is redundant with the
 *      root purge below but costs nothing; when the slug DID change,
 *      it is the ONLY purge that covers the new slug's page (the
 *      root purge covers it too, but the specific tag is the hook
 *      a future narrowing pass will use).
 *
 *   2. `CATALOG_TAGS.servicesAll` -- the root catch-all. This
 *      covers every case the specific purge cannot:
 *        - the OLD slug's page when a rename occurred (the prior
 *          slug is not in scope of this call);
 *        - every city-scoped list the service now appears in.
 *
 *   See file header "WHY EVERY ACTION PURGES THE ROOT
 *   `catalog:services` TAG" for the reasoning and the deferred
 *   narrowing plan.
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
 * On success, revalidates the root layout, purges both tags, and
 * returns the updated service.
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
    revalidateTag(CATALOG_TAGS.servicesAll, 'default');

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
 * TAG-CACHE: on success this action purges
 * `CATALOG_TAGS.servicesAll` -- the root catch-all. A targeted
 * purge of `CATALOG_TAGS.service(slug)` is not computable because
 * the action's signature is `(id)` and the API does not return the
 * deleted slug. The root purge covers the former detail page AND
 * every city-scoped list the service used to appear in. See file
 * header "WHY EVERY ACTION PURGES THE ROOT `catalog:services` TAG".
 *
 * THE SIGNATURE STAYS `(id)`. The tracked alternative -- widen it to
 * `(id, slug)` and update every caller -- is a legitimate narrowing
 * pass for the day the broad purge becomes measurable. Until then,
 * the caller-change cost is not worth the invalidation savings.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED      -- no valid admin session
 *   - 403 AUTH_FORBIDDEN     -- signed in but not an admin
 *   - 404 SERVICE_NOT_FOUND  -- no service with that id
 *   - 422 VALIDATION_FAILED  -- id failed the API's Zod schema
 *                               (malformed ObjectId)
 *
 * On success, revalidates the root layout and purges the services
 * tag. The success-half carries NO payload -- see
 * `DeleteServiceResult`'s JSDoc.
 */
export async function deleteService(
  id: string,
): Promise<DeleteServiceResult> {
  try {
    await authedApiFetch(`/admin/services/${id}`, {
      method: 'DELETE',
    });

    revalidatePath('/', 'layout');
    revalidateTag(CATALOG_TAGS.servicesAll, 'default');

    return { success: true };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}