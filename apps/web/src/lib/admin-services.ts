/**
 * @businessplus/web -- admin services fetcher
 *
 * Server-side read helpers for the admin console's Services section.
 * Two functions:
 *
 *   fetchAdminServices()       -- GET /admin/services (full list)
 *   fetchAdminServiceById(id)  -- GET /admin/services/:id (detail)
 *
 * Both are thin wrappers over `authedApiFetch`. They add nothing
 * structurally -- the auth token, envelope unwrap, timeout, and
 * error class all live in `api.ts`. What they add is:
 *
 *   1. A TYPED CALL SITE. `authedApiFetch<AdminServicesListResult>(
 *      ...)` gives the caller a resolved type; the raw string route
 *      is confined to this file.
 *
 *   2. ONE PLACE TO CHANGE IF THE ROUTE MOVES. Every admin service
 *      read goes through this file.
 *
 *   3. NOT-FOUND AND MALFORMED-ID TRANSLATION TO null ON THE DETAIL
 *      FETCH. Same discipline as `admin-categories.ts` -- see that
 *      file's header for the full reasoning on why both 404 AND 422
 *      `PARAMS_VALIDATION_FAILED` collapse to `null`.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE HAS NO `Params` INTERFACE
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `admin-categories.ts`: services are not
 *   paginated and take no query filters. The service list is bounded
 *   by the taxonomy (dozens, not thousands), and every service in
 *   the catalog is worth showing to an operator regardless of
 *   `isActive` state.
 *
 *   The backend makes the same call in `admin-service.repository.ts`
 *   "Reads -- Service" (no pagination, no filter axes).
 *
 *   If a future product decision makes the service catalog large
 *   enough to need paging or filtering, the params interface gets
 *   added here and the corresponding query support on the backend.
 *   Both sides change together; today neither exists.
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
 *   service, and the detail view must reflect the current
 *   `cityCount` / `pausedCityCount` and `updatedAt` on every render.
 *
 *   So we deliberately do NOT pass `next: { revalidate: ... }`.
 *   Same rule the sibling fetchers document.
 *
 * ---------------------------------------------------------------------
 * THE WIRE SHAPES -- TWO SHAPES, NOT ONE
 * ---------------------------------------------------------------------
 *
 *   LIST (GET /admin/services) unwraps to:
 *
 *     { services: AdminServiceSummary[] }
 *
 *   Payload key is `services` (plural), matching the `categories` /
 *   `countries` / `cities` convention in the sibling fetcher files.
 *   Each entry is a SUMMARY -- the light row shape WITHOUT
 *   `description`, `formSchema`, `mediaPublicIds`, or the meta
 *   overrides. See `admin-service.ts` (shared-types) "WHY THE
 *   SUMMARY / VIEW SPLIT".
 *
 *   DETAIL (GET /admin/services/:id) unwraps to:
 *
 *     AdminServiceView          (the resource itself, UNWRAPPED)
 *
 *   `AdminServiceView extends AdminServiceSummary` -- it carries
 *   every summary field PLUS the four heavy body fields. The detail
 *   fetcher returns the view DIRECTLY, not `{ service: view }` --
 *   matching the post-fix category controller convention (see the
 *   category slice's tracker note about wrapping-vs-unwrapped
 *   responses).
 *
 *   The two shapes are deliberately different types. A consumer
 *   that has an `AdminServiceSummary` from the list CANNOT
 *   accidentally treat it as a full `AdminServiceView` and read
 *   `formSchema` off it -- TypeScript rejects the access, because
 *   the summary does not carry the field.
 */

import { ApiError, authedApiFetch } from './api';

import type {
  AdminServiceSummary,
  AdminServiceView,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

/**
 * The unwrapped shape of a successful `GET /admin/services`
 * response.
 *
 * No pagination fields -- the endpoint returns the full set. See
 * "WHY THIS FILE HAS NO `Params` INTERFACE" in the file header.
 */
export interface AdminServicesListResult {
  readonly services: readonly AdminServiceSummary[];
}

/**
 * Fetch every service, sorted by editorial `order` ascending then
 * `name` ascending as a stable tiebreaker. Each row is decorated
 * with its denormalized category meta (`categoryName`,
 * `categorySlug`) and its city counts (`cityCount`,
 * `pausedCityCount`) -- all three computed at the API layer via
 * batch queries, not by the client.
 *
 * The list includes INACTIVE services. `isActive` is the soft-hide
 * toggle, not a filter on the admin surface -- an operator needs to
 * see and un-hide hidden services, which means the admin list must
 * show them.
 *
 * The returned summaries do NOT carry the heavy body fields
 * (`description`, `formSchema`, `mediaPublicIds`, meta overrides).
 * A caller that needs those must call `fetchAdminServiceById(id)`.
 */
export async function fetchAdminServices(): Promise<AdminServicesListResult> {
  return authedApiFetch<AdminServicesListResult>('/admin/services');
}

// -----------------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------------

/**
 * Fetch a single service by id, with the full detail shape
 * (`AdminServiceView` -- every summary field PLUS `description`,
 * `formSchema`, `mediaPublicIds`, `metaTitle`, `metaDescription`).
 *
 * Returns `null` for BOTH of the two failure classes that mean "no
 * service lives at this URL":
 *
 *   - 404 SERVICE_NOT_FOUND         -- valid id, no document.
 *   - 422 PARAMS_VALIDATION_FAILED  -- the id is not a 24-hex
 *                                      ObjectId (malformed URL).
 *
 * Everything else propagates as an `ApiError`. See
 * `admin-categories.ts` "NOT-FOUND AND MALFORMED-ID TRANSLATION TO
 * null" for the full reasoning on why both failure classes are
 * treated as the same outcome at this layer.
 */
export async function fetchAdminServiceById(
  id: string,
): Promise<AdminServiceView | null> {
  try {
    return await authedApiFetch<AdminServiceView>(
      `/admin/services/${id}`,
    );
  } catch (err) {
    if (err instanceof ApiError) {
      // 404 -> the resource does not exist.
      if (err.status === 404) {
        return null;
      }
      // 422 PARAMS_VALIDATION_FAILED -> the URL carried an id that
      // is not a 24-hex ObjectId. The API's `validateParams`
      // middleware rejected it before the service ran.
      //
      // The detail page treats this the same as 404 -- a malformed
      // URL is a URL that does not point at a service. Rendering
      // the 404 boundary is the correct answer; crashing with an
      // error overlay is not.
      if (err.status === 422 && err.code === 'PARAMS_VALIDATION_FAILED') {
        return null;
      }
    }
    throw err;
  }
}