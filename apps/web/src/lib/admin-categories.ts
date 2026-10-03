/**
 * @businessplus/web -- admin categories fetcher
 *
 * Server-side read helpers for the admin console's Categories
 * section. Two functions:
 *
 *   fetchAdminCategories()       -- GET /admin/categories (full list)
 *   fetchAdminCategoryById(id)   -- GET /admin/categories/:id (detail)
 *
 * Both are thin wrappers over `authedApiFetch`. They add nothing
 * structurally -- the auth token, envelope unwrap, timeout, and
 * error class all live in `api.ts`. What they add is:
 *
 *   1. A TYPED CALL SITE. `authedApiFetch<AdminCategoriesListResult>(
 *      ...)` gives the caller a resolved type; the raw string route
 *      is confined to this file.
 *
 *   2. ONE PLACE TO CHANGE IF THE ROUTE MOVES. Every admin category
 *      read goes through this file.
 *
 *   3. NOT-FOUND AND MALFORMED-ID TRANSLATION TO null ON THE DETAIL
 *      FETCH. Two failure classes that both mean "there is no
 *      category at this URL" arrive here and become `null`, so the
 *      caller renders `notFound()` in one place:
 *
 *        - 404 CATEGORY_NOT_FOUND      -- a valid id that resolves to
 *                                         no document (deleted after
 *                                         the operator's bookmark
 *                                         was saved).
 *
 *        - 422 PARAMS_VALIDATION_FAILED -- the id in the URL is not a
 *                                         24-hex ObjectId. The API's
 *                                         Zod param schema rejects it
 *                                         before the service runs.
 *                                         A stale bookmark, a
 *                                         hand-typed URL, or a link
 *                                         built from a slug all
 *                                         produce this. It is NOT
 *                                         a "server is broken"
 *                                         error -- it is "this URL
 *                                         does not point at a
 *                                         category" and the correct
 *                                         response is the same 404
 *                                         boundary.
 *
 *      Same discipline as `admin-countries.ts`, `admin-cities.ts`,
 *      `admin-users.ts`, and `admin-providers.ts`, extended to cover
 *      the param-shape class they currently do not.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE HAS NO `Params` INTERFACE
 * ---------------------------------------------------------------------
 *
 *   `admin-countries.ts` and `admin-cities.ts` each export a
 *   `*ListParams` interface because their list endpoints are
 *   paginated AND filterable. This file has NO equivalent, because
 *   the category list endpoint takes NO QUERY PARAMETERS.
 *
 *   Categories are a taxonomy, not a queue. Three to fifty rows
 *   forever. There is no "page 2 of categories" workflow an operator
 *   needs, and there is no filter axis that helps -- an operator who
 *   wants "just the inactive ones" can sort by eye in a list this
 *   size. Adding pagination to a collection that will never exceed a
 *   screenful would be ceremony.
 *
 *   The backend makes the same call in `admin-category.repository.ts`
 *   "NO PAGINATION -- CATEGORIES ARE SMALL ENOUGH TO RETURN IN FULL".
 *
 *   If a future product decision makes the taxonomy big enough to
 *   need paging, the params interface gets added here and the
 *   corresponding query support on the backend. Both sides change
 *   together; today neither exists.
 *
 * ---------------------------------------------------------------------
 * WHY THESE FETCHERS ARE NOT React.cache-WRAPPED
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the sibling fetcher files. Each fetcher has
 *   exactly ONE consumer (the list page and the detail page
 *   respectively). Wrapping them in `React.cache` would add a layer
 *   that never hits.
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
 *   any admin creates, updates, activates, or deactivates a
 *   category, and the detail view must reflect the current
 *   `serviceCount` and `updatedAt` on every render.
 *
 *   So we deliberately do NOT pass `next: { revalidate: ... }`.
 *   Same rule the sibling fetchers document.
 *
 * ---------------------------------------------------------------------
 * THE WIRE SHAPE OF THE LIST RESPONSE
 * ---------------------------------------------------------------------
 *
 *   The API returns the standard envelope:
 *
 *     {
 *       "success": true,
 *       "data": {
 *         "categories": [ ... ]
 *       },
 *       "message": "Categories fetched"
 *     }
 *
 *   `authedApiFetch` unwraps `.data` for us, so this file sees
 *   `{ categories: [...] }`. The payload key is `categories` --
 *   matching the `countries` / `cities` convention in the sibling
 *   fetcher files.
 *
 *   NOTE: no `total`, `page`, or `pageSize` fields. The endpoint
 *   returns the full set, not a page -- see "WHY THIS FILE HAS NO
 *   Params INTERFACE" above.
 *
 * ---------------------------------------------------------------------
 * THE WIRE SHAPE OF THE DETAIL RESPONSE
 * ---------------------------------------------------------------------
 *
 *   The detail endpoint returns:
 *
 *     {
 *       "success": true,
 *       "data": {
 *         "category": { id, name, slug, ..., serviceCount }
 *       },
 *       "message": "Category fetched"
 *     }
 *
 *   `authedApiFetch` unwraps `.data`, so this file sees
 *   `{ category: {...} }`. This fetcher returns the INNER object
 *   directly, not the wrapper -- the caller wants the category, not
 *   a one-key envelope around it. Same shape the sibling detail
 *   fetchers use.
 */

import { ApiError, authedApiFetch } from './api';

import type { AdminCategoryView } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

/**
 * The unwrapped shape of a successful `GET /admin/categories`
 * response.
 *
 * No pagination fields -- the endpoint returns the full set. See
 * "WHY THIS FILE HAS NO `Params` INTERFACE" in the file header.
 */
export interface AdminCategoriesListResult {
  readonly categories: readonly AdminCategoryView[];
}

/**
 * Fetch every category, sorted by editorial `order` ascending then
 * `name` ascending as a stable tiebreaker. Each row is decorated
 * with `serviceCount` -- the count of services whose `categoryId`
 * points at this category.
 *
 * The list includes INACTIVE categories. `isActive` is the
 * soft-hide toggle, not a filter on the admin surface -- an
 * operator needs to see and un-hide hidden categories, which means
 * the admin list must show them.
 */
export async function fetchAdminCategories(): Promise<AdminCategoriesListResult> {
  return authedApiFetch<AdminCategoriesListResult>('/admin/categories');
}

// -----------------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------------

/**
 * Fetch a single category by id. Returns `null` for BOTH of the
 * two failure classes that mean "no category lives at this URL":
 *
 *   - 404 CATEGORY_NOT_FOUND        -- valid id, no document.
 *   - 422 PARAMS_VALIDATION_FAILED  -- the id is not a 24-hex
 *                                      ObjectId (malformed URL).
 *
 * Everything else propagates as an `ApiError`. See the file header
 * section "NOT-FOUND AND MALFORMED-ID TRANSLATION TO null" for why
 * the two are treated as the same outcome at this layer.
 *
 * The returned view carries `serviceCount` -- the count of services
 * whose `categoryId` points at this category. That count drives the
 * delete-button guard in the detail UI: `serviceCount > 0` disables
 * the delete button and matches the API's `CATEGORY_IN_USE` refusal
 * if a caller bypasses the guard.
 */
export async function fetchAdminCategoryById(
  id: string,
): Promise<AdminCategoryView | null> {
  try {
    return await authedApiFetch<AdminCategoryView>(
      `/admin/categories/${id}`,
    );
  } catch (err) {
    if (err instanceof ApiError) {
      // 404 -> the resource does not exist.
      if (err.status === 404) {
        return null;
      }
      // 422 PARAMS_VALIDATION_FAILED -> the URL carried an id that
      // is not a 24-hex ObjectId. The API's `validateParams`
      // middleware rejected it before the service ran, and the code
      // is the marker for THAT specific rejection (as opposed to a
      // 422 body-validation failure, which is a different code and
      // a caller bug we WANT to surface).
      //
      // The detail page treats this the same as 404 -- a malformed
      // URL is a URL that does not point at a category. Rendering
      // the 404 boundary is the correct answer; crashing with an
      // error overlay is not.
      if (err.status === 422 && err.code === 'PARAMS_VALIDATION_FAILED') {
        return null;
      }
    }
    throw err;
  }
}
