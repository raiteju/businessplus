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
 * WHY THIS FILE DOES **NOT** CALL revalidateTag('geo')
 * ---------------------------------------------------------------------
 *
 *   Services are NOT geo-scoped in the caching sense. A service
 *   document is defined ONCE globally; its per-city availability
 *   lives in `service_areas`. A service edit changes what customers
 *   see on `/services/<slug>` pages, but it does not change the set
 *   of cities or countries a visitor can select from the picker.
 *
 *   `revalidatePath('/', 'layout')` alone is the correct
 *   invalidation. This matches the pattern §6.5 of the master
 *   handoff documents for non-geo admin slices (categories, pricing,
 *   media, moderation, platform-config).
 *
 *   NOTE: the CREATE path DOES write ServiceArea rows for every
 *   active city. Those rows are not cached on the public side today,
 *   so no cache invalidation is owed. If a future slice adds a
 *   `'catalog'` tag or a city-scoped service cache, that slice adds
 *   the corresponding `revalidateTag` call. Today there is nothing
 *   to invalidate beyond the RSC tree.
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
 */

import { revalidatePath } from 'next/cache';

import type {
  AdminServiceView,
  CreateServiceInput,
  UpdateServiceInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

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
 * service -- see "WHY EVERY ACTION CALLS revalidatePath" in the
 * file header. There is NO `revalidateTag('geo')` call here; see
 * the same header section for why.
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
 * On success, revalidates the root layout and returns the updated
 * service.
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