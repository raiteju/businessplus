/**
 * Admin category contracts -- the wire shape for the admin CRUD surface
 * over the `categories` collection.
 *
 * WHY THIS FILE EXISTS SEPARATELY FROM `catalog.ts`
 *
 *   `catalog.ts` defines the PUBLIC read shape (`Category`) that the
 *   customer-facing catalog consumes. The admin surface returns a
 *   different shape -- it augments the public shape with admin-only
 *   fields and its inputs are NOT the same as the seed-time shape.
 *   Mixing the two in `catalog.ts` would force the public read code
 *   to import types it never uses.
 *
 *   Same discipline as `admin-country.ts` vs `geo.ts`, and
 *   `admin-city.ts` vs `geo.ts`.
 *
 * WHAT `AdminCategoryView` ADDS OVER `Category`
 *
 *   `serviceCount` -- how many services reference this category. Two
 *   reasons it earns a place on the view:
 *
 *     1. The list view renders a badge ("6 services") so an operator
 *        can see, at a glance, which categories are load-bearing.
 *     2. The delete button is disabled in the UI when `serviceCount
 *        > 0`, mirroring the `CATEGORY_IN_USE` rejection the service
 *        throws. The UI can only grey it out if the count is on the
 *        wire.
 *
 *   The count is computed at read time (one `countDocuments` per row
 *   for the detail endpoint, one aggregation for the list) -- NOT
 *   denormalized onto the Category document. A denormalized count
 *   would be a write-time consistency burden for a value that is
 *   cheap to compute on a collection with ~50 rows.
 *
 *   `createdAt` / `updatedAt` are inherited from `Category` -- unlike
 *   `Country` (public), the public `Category` type already exposes its
 *   timestamps, so no re-declaration is needed.
 *
 * NO `AdminCategorySummary` / `AdminCategoryView` SPLIT
 *
 *   Countries, Cities, and Pricing each split into a `Summary` for
 *   list rows and a `View` for the detail page -- because those
 *   resources are expensive enough (joins, computed pricing state)
 *   that returning the full view on every list row is wasteful.
 *
 *   Categories are three fields of denormalization at most. The
 *   detail page and the list row want the SAME shape. Splitting would
 *   add a type for no reader.
 *
 * ERROR CODES (thrown by the API service, mapped in errorHandler.ts)
 *
 *   - `CATEGORY_NOT_FOUND`         -> 404
 *   - `CATEGORY_SLUG_CONFLICT`     -> 409
 *   - `CATEGORY_IN_USE`            -> 409 (services still reference it)
 *
 *   The wire shape does not carry the codes -- the frontend matches on
 *   the literal `code` string returned in the API envelope. Declaring
 *   them here as constants would be a second source of truth; the
 *   single source is `errorHandler.ts`'s `DOMAIN_ERROR_STATUS` map.
 */

import type { Category } from './catalog';

// -----------------------------------------------------------------------------
// Read shape
// -----------------------------------------------------------------------------

/**
 * The admin read shape for a category.
 *
 * Structurally a superset of the public `Category`: every field the
 * customer-facing catalog exposes is present unchanged, plus
 * `serviceCount` for the admin list badge / delete-guard.
 *
 * The `extends Category` inheritance is deliberate -- if the public
 * `Category` gains a field, the admin view inherits it automatically
 * and every consumer of `AdminCategoryView` sees the new field. The
 * reverse (defining the fields twice) is how drift starts.
 */
export interface AdminCategoryView extends Category {
  /**
   * Number of `services` documents whose `categoryId` equals this
   * category's id. Computed at read time. A non-zero value blocks
   * delete (`CATEGORY_IN_USE`).
   */
  readonly serviceCount: number;
}

// -----------------------------------------------------------------------------
// Write shapes
// -----------------------------------------------------------------------------

/**
 * Request body for `POST /admin/categories`.
 *
 * NO `isActive` FIELD, DELIBERATELY. Matches `CreateCountryInput` and
 * `CreateCityInput` -- a newly created resource defaults to `isActive:
 * true` at the service layer. An operator who wants a draft creates it
 * then flips it via PATCH. This keeps the create path a single
 * conceptual step ("define the category") and the "make it visible"
 * step explicit.
 *
 * NO `serviceCount` -- it is a computed read field, never an input.
 * Sending it would be silently dropped (Zod strips unknown keys) and
 * the caller would see a stale value on the response.
 *
 * `metaTitle` / `metaDescription` are OPTIONAL -- omitting them stores
 * `null`. Explicit `null` is also accepted and equivalent. There is no
 * difference between "not sent" and "sent as null" on create; the
 * distinction only matters on update.
 */
export interface CreateCategoryInput {
  readonly name: string;
  readonly slug: string;
  readonly description: string;
  readonly icon: string;
  readonly order: number;
  readonly metaTitle?: string | null;
  readonly metaDescription?: string | null;
}

/**
 * Request body for `PATCH /admin/categories/:id`.
 *
 * Every field optional -- PATCH semantics, not PUT. Absent keys are
 * not touched; `null` on `metaTitle` / `metaDescription` explicitly
 * CLEARS the override.
 *
 * `slug` IS MUTABLE, unlike Country `code` and City `countryId`. A
 * category slug can legitimately change (rebrand, taxonomy cleanup),
 * and the service re-checks uniqueness against every OTHER category
 * before applying. Setting `slug` to the same value as the current
 * document is a no-op, not a `CATEGORY_SLUG_CONFLICT`.
 *
 * `isActive` IS MUTABLE -- this is the soft-hide / soft-show toggle.
 * It is the reason the admin surface exists: to let an operator retire
 * a category without deleting its services.
 */
export interface UpdateCategoryInput {
  readonly name?: string;
  readonly slug?: string;
  readonly description?: string;
  readonly icon?: string;
  readonly order?: number;
  readonly isActive?: boolean;
  readonly metaTitle?: string | null;
  readonly metaDescription?: string | null;
}