'use server';

/**
 * @businessplus/web -- admin categories Server Actions
 *
 * Server Actions for the admin console's Categories section write
 * path. Three actions:
 *
 *   createCategory(input)        POST    /admin/categories
 *   updateCategory(id, input)    PATCH   /admin/categories/:id
 *   deleteCategory(id)           DELETE  /admin/categories/:id
 *
 * ---------------------------------------------------------------------
 * WHY THESE LIVE IN A SEPARATE FILE FROM admin-categories.ts
 * ---------------------------------------------------------------------
 *
 *   Same split as the sibling slices (`admin-countries.ts` reads vs
 *   `admin-countries.action.ts` writes; `admin-cities.ts` reads vs
 *   `admin-cities.action.ts` writes; `admin-users.ts` reads vs
 *   `admin-users.action.ts` writes). Reads: `lib/admin-categories.ts`.
 *   Writes: this file.
 *
 * ---------------------------------------------------------------------
 * THREE ACTIONS, THREE SEPARATE FUNCTIONS
 * ---------------------------------------------------------------------
 *
 *   Each maps 1:1 to a distinct HTTP endpoint. They are not
 *   collapsed into a generic `mutateCategory(...)` because:
 *
 *     - They hit different methods (POST, PATCH, DELETE) on different
 *       URLs.
 *
 *     - They have DIFFERENT failure code sets. `createCategory` can
 *       return `CATEGORY_SLUG_CONFLICT` / `VALIDATION_FAILED`.
 *       `updateCategory` can return `CATEGORY_NOT_FOUND` /
 *       `CATEGORY_SLUG_CONFLICT` / `VALIDATION_FAILED`.
 *       `deleteCategory` can return `CATEGORY_NOT_FOUND` /
 *       `CATEGORY_IN_USE` / `VALIDATION_FAILED`.
 *
 *     - They have DIFFERENT success payloads. `createCategory` and
 *       `updateCategory` return the affected `AdminCategoryView`
 *       (the caller may navigate to the detail page with the id,
 *       or reconcile local state against the fresh values).
 *       `deleteCategory` returns no payload -- the API responds
 *       `sendEmpty` on success, and the resource no longer exists
 *       to hand back.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE DOES **NOT** CALL revalidateTag('geo')
 * ---------------------------------------------------------------------
 *
 *   The country and city action files both call
 *   `revalidateTag('geo', 'default')` because those slices mutate
 *   the geographic hierarchy that `lib/geo.ts` caches under the
 *   `'geo'` tag. Categories are NOT geo-scoped. The `Category`
 *   document has no `cityId` or `countryId` -- the taxonomy is
 *   global, and city-scoping happens one level down on
 *   `ServiceArea`. A category edit changes what a customer sees on
 *   `/services/<slug>` pages, but it does not change the set of
 *   cities or countries a visitor can select from the picker.
 *
 *   `revalidatePath('/', 'layout')` alone is the correct
 *   invalidation. This matches the pattern §6.5 of the master
 *   handoff documents for the non-geo admin slices (pricing,
 *   media, moderation, platform-config) -- all four also call
 *   `revalidatePath('/', 'layout')` and nothing else.
 *
 *   If a future slice adds a caching layer to the public catalog
 *   reads (e.g. a `'catalog'` tag on `lib/catalog.ts`), the
 *   category actions gain a second `revalidateTag` call at that
 *   time. The tag does not exist today; adding the call
 *   speculatively would be dead code.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ACTION CALLS revalidatePath('/', 'layout')
 * ---------------------------------------------------------------------
 *
 *   Same rule as every other Server Action in this codebase. A
 *   category is referenced by the customer-facing catalog, the
 *   admin list, the admin detail, and any surface that groups
 *   services by category. Invalidating only `/admin/categories`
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
 *     { success: true, category: AdminCategoryView }   (create/update)
 *     { success: true }                                (delete)
 *     { success: false, error: string, code: string | null }
 *
 *   The failure field is 'error', NOT 'message'. The API envelope
 *   (one layer below) uses 'message'; the Server Action layer
 *   translates it into 'error' before returning to the caller.
 *
 *   'code' carries `ApiError.code` verbatim -- e.g. `CATEGORY_NOT_FOUND`,
 *   `CATEGORY_SLUG_CONFLICT`, `CATEGORY_IN_USE`, `VALIDATION_FAILED`.
 *   Callers branch on 'code' when they need behavior, never on the
 *   human-readable 'error' string.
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
 *   module-private. `CreateCategoryInput` and `UpdateCategoryInput`
 *   come from `@businessplus/shared-types` and are imported with
 *   `import type` -- they erase at compile time and do not violate
 *   the constraint.
 *
 *   The `AdminCategoryView` import is ALSO `import type` -- it
 *   appears only in the success-half of two module-private result
 *   unions, never as a runtime value. Same discipline as the
 *   country and city action files.
 */

import { revalidatePath } from 'next/cache';

import type {
  AdminCategoryView,
  CreateCategoryInput,
  UpdateCategoryInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Result types (module-private)
// -----------------------------------------------------------------------------

/**
 * Result of createCategory. Success returns the created category so
 * the caller can navigate to the detail page without a follow-up
 * GET.
 *
 * The success-half shape is IDENTICAL to `UpdateCategoryResult`
 * today, but the two are declared as SEPARATE types -- same
 * discipline as the country and city action files. If the create
 * flow ever needs a redirect hint, or the update flow a "what
 * changed" payload, the two diverge without touching the other.
 */
type CreateCategoryResult =
  | { readonly success: true; readonly category: AdminCategoryView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of updateCategory. Distinct type from
 * `CreateCategoryResult` -- see that type's JSDoc for the
 * rationale.
 */
type UpdateCategoryResult =
  | { readonly success: true; readonly category: AdminCategoryView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of deleteCategory. NO success payload -- the API responds
 * `sendEmpty` on success and the resource no longer exists to hand
 * back. The caller navigates away after `{ success: true }`
 * resolves.
 */
type DeleteCategoryResult =
  | { readonly success: true }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// createCategory
// -----------------------------------------------------------------------------

/**
 * Create a new category.
 *
 * `isActive` is NOT settable at create time: new categories are
 * created active. To stage a category as hidden, create it, then
 * PATCH `{ isActive: false }` via `updateCategory`.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED               -- no valid admin session
 *   - 403 AUTH_FORBIDDEN              -- signed in but not an admin
 *   - 409 CATEGORY_SLUG_CONFLICT      -- a category already owns the
 *                                        slug
 *   - 422 VALIDATION_FAILED           -- malformed body
 *
 * On success, revalidates the root layout and returns the created
 * category -- see "WHY EVERY ACTION CALLS revalidatePath" in the
 * file header. There is NO `revalidateTag('geo')` call here; see
 * the same header section for why.
 */
export async function createCategory(
  input: CreateCategoryInput,
): Promise<CreateCategoryResult> {
  try {
    const category = await authedApiFetch<AdminCategoryView>(
      '/admin/categories',
      {
        method: 'POST',
        body: input,
      },
    );

    revalidatePath('/', 'layout');

    return { success: true, category };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// updateCategory
// -----------------------------------------------------------------------------

/**
 * Update an existing category. Every field on `input` is optional --
 * a PATCH may touch any subset. An empty object is a legal no-op
 * (the service short-circuits without a write).
 *
 * `slug` IS mutable, unlike Country `code` and City `countryId`. A
 * category slug can legitimately change (rebrand, taxonomy
 * cleanup), and the service re-checks uniqueness against every
 * OTHER category before applying. Sending the same slug back is a
 * no-op, not a conflict.
 *
 * `metaTitle` / `metaDescription` accept explicit `null` to CLEAR
 * the override. Absent keys are untouched. See the input's
 * shared-types file header for the three-state contract.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED               -- no valid admin session
 *   - 403 AUTH_FORBIDDEN              -- signed in but not an admin
 *   - 404 CATEGORY_NOT_FOUND          -- no category with that id
 *   - 409 CATEGORY_SLUG_CONFLICT      -- new slug owned by another
 *                                        row
 *   - 422 VALIDATION_FAILED           -- malformed body
 *
 * On success, revalidates the root layout and returns the updated
 * category.
 */
export async function updateCategory(
  id: string,
  input: UpdateCategoryInput,
): Promise<UpdateCategoryResult> {
  try {
    const category = await authedApiFetch<AdminCategoryView>(
      `/admin/categories/${id}`,
      {
        method: 'PATCH',
        body: input,
      },
    );

    revalidatePath('/', 'layout');

    return { success: true, category };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// deleteCategory
// -----------------------------------------------------------------------------

/**
 * Hard-delete a category. No undo, no tombstone.
 *
 * The API refuses the delete with 409 `CATEGORY_IN_USE` when any
 * service still references the category. The detail-page UI
 * disables the delete button when `serviceCount > 0`, but the
 * action's failure path still needs to cover the case where the
 * guard was bypassed (a stale page, a hand-rolled fetch, two
 * admins racing): the API is the actual gate, and its refusal
 * surfaces here as `{ success: false, code: 'CATEGORY_IN_USE' }`.
 *
 * `isActive: false` is the soft-hide; this action is the
 * destructive path. Callers MUST present a confirm step before
 * invoking it.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED               -- no valid admin session
 *   - 403 AUTH_FORBIDDEN              -- signed in but not an admin
 *   - 404 CATEGORY_NOT_FOUND          -- no category with that id
 *   - 409 CATEGORY_IN_USE             -- one or more services
 *                                        reference the category
 *   - 422 VALIDATION_FAILED           -- id failed the API's Zod
 *                                        schema (malformed ObjectId)
 *
 * On success, revalidates the root layout. The success-half carries
 * NO payload -- see `DeleteCategoryResult`'s JSDoc.
 */
export async function deleteCategory(
  id: string,
): Promise<DeleteCategoryResult> {
  try {
    await authedApiFetch(`/admin/categories/${id}`, {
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