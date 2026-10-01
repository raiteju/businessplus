/**
 * @businessplus/web -- admin pages fetcher
 *
 * Server-side read helpers for the admin CMS console. Two functions:
 *
 *   fetchAdminPages(params)  -- GET /admin/pages (list, paginated)
 *   fetchAdminPageById(id)   -- GET /admin/pages/:id (detail, any status)
 *
 * Both are thin wrappers over `authedApiFetch`. They add nothing
 * structurally -- the auth token, envelope unwrap, timeout, and
 * error class all live in `api.ts`. What they add is:
 *
 *   1. A TYPED CALL SITE. `authedApiFetch<AdminPagesListResult>(...)`
 *      gives the caller a resolved type; the raw string route is
 *      confined to this file.
 *
 *   2. ONE PLACE TO CHANGE IF THE ROUTE MOVES. Every admin page
 *      list call goes through `fetchAdminPages`. If the mount
 *      prefix ever changes from `/admin/pages` to something else,
 *      one file is updated.
 *
 *   3. 404 -> null ON THE DETAIL FETCH. "This page id does not
 *      exist" is a normal edit-page outcome (a stale link, a
 *      deleted row, a hand-edited URL). Translating it to `null`
 *      lets the caller render `notFound()` cleanly instead of
 *      wrapping every call site in a try/catch that only cares
 *      about one status code. Same discipline as
 *      `lib/pages.ts`'s public fetcher.
 *
 * ---------------------------------------------------------------------
 * WHY THESE FETCHERS ARE NOT React.cache-WRAPPED
 * ---------------------------------------------------------------------
 *
 *   `getCurrentUser` (in `lib/auth.ts`) is cache-wrapped because it
 *   is called from many components on the same request and would
 *   otherwise fire duplicate `/auth/me` calls.
 *
 *   These fetchers have exactly ONE consumer each:
 *     - `fetchAdminPages`     is called only by the list page.
 *     - `fetchAdminPageById`  is called only by the edit page.
 *
 *   Wrapping them in `React.cache` would add a layer that never
 *   hits. If a future page needs the same data twice on one
 *   render (e.g. a metadata export plus the page body), the cache
 *   wrapper goes at the CONSUMER level -- see how the catch-all
 *   renderer wraps `fetchPublishedPageBySlug` in
 *   `app/(marketing)/(standard)/[...slug]/page.tsx`.
 *
 * ---------------------------------------------------------------------
 * WHY NO CACHING DIRECTIVE
 * ---------------------------------------------------------------------
 *
 *   `authedApiFetch` defaults to `cache: 'no-store'`. For admin
 *   reads that default is exactly correct:
 *
 *     - The list changes when any admin creates, edits, or deletes
 *       a page. A cached list would show a stale row for up to N
 *       seconds after a mutation, which is exactly the kind of
 *       "I just saved it, why isn't it there?" bug that erodes
 *       trust in an admin tool.
 *
 *     - The detail view MUST reflect the current state of the row
 *       -- including any change that happened between the admin
 *       opening the row and another tab opening the same row.
 *
 *   So we deliberately do NOT pass `next: { revalidate: ... }`.
 *   The public read (`lib/pages.ts`) uses a 60-second revalidate
 *   because public pages change rarely and are read by anonymous
 *   visitors; admin reads are the opposite on both axes.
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
 *         "pages": [ { id, slug, title, status, updatedAt, publishedAt }, ... ],
 *         "total": 10,
 *         "page": 1,
 *         "pageSize": 20
 *       },
 *       "message": "Pages fetched"
 *     }
 *
 *   `authedApiFetch` unwraps `.data` for us, so this file sees:
 *
 *     { pages, total, page, pageSize }
 *
 *   `page` and `pageSize` echo the EFFECTIVE values (after the
 *   server's clamping). The admin list UI renders its pagination
 *   footer from these values rather than re-clamping in the
 *   frontend -- the server is the single source of truth for "what
 *   page size did you actually get?".
 *
 *   `AdminPagesListResult` is declared LOCAL to this file, not in
 *   `@businessplus/shared-types`. Reason: it is a shape that only
 *   the admin console consumes, and the codebase discipline is to
 *   put a type in shared-types when it crosses a trust boundary
 *   (API <-> third parties, API <-> multiple distinct frontends).
 *   If a second consumer appears (mobile admin, ops dashboard),
 *   promote it then.
 */

import { ApiError, authedApiFetch } from './api';

import type {
  PageStatus,
  PageSummary,
  PageView,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

/**
 * Parameters for `fetchAdminPages`. Every field is optional; calling
 * with no arguments returns the first page of the default page size
 * with no status filter -- which is exactly what the admin console's
 * default view wants.
 *
 * All three params map 1:1 to the query string the API accepts
 * (`?page=`, `?pageSize=`, `?status=`). The API clamps `pageSize`
 * to a maximum of 100 and falls back to 20 when the value is
 * absent or unparsable; see `admin-page.controller.ts`'s
 * `listAdminPages` for the exact rules.
 */
export interface AdminPagesListParams {
  /**
   * 1-indexed page number. Omit for page 1. Values below 1 are
   * clamped to 1 by the API.
   */
  readonly page?: number;

  /**
   * Items per page. Omit for the server default (20). Values above
   * 100 are clamped to 100 by the API.
   */
  readonly pageSize?: number;

  /**
   * Filter by lifecycle state. Omit to list BOTH drafts and
   * published pages. This is what the admin console's "All /
   * Published / Drafts" tab strip toggles.
   */
  readonly status?: PageStatus;
}

/**
 * The unwrapped shape of a successful `GET /admin/pages` response.
 * See "THE WIRE SHAPE OF THE LIST RESPONSE" in the file header.
 */
export interface AdminPagesListResult {
  readonly pages: readonly PageSummary[];

  /**
   * Total number of documents matching the FILTER, regardless of
   * page size. The pagination footer uses `Math.ceil(total /
   * pageSize)` to compute the page count.
   */
  readonly total: number;

  /**
   * The EFFECTIVE page number the server served. Echoed back so the
   * UI never has to re-derive it from the requested value (which
   * the server may have clamped).
   */
  readonly page: number;

  /**
   * The EFFECTIVE page size the server used. Echoed back for the
   * same reason as `page`.
   */
  readonly pageSize: number;
}

/**
 * Fetch a page of the admin CMS list, filtered and sorted by the
 * server (newest-edited first). Ownership is not a concept here --
 * the admin sees every page. See the file header for the caching
 * and shape rationale.
 */
export async function fetchAdminPages(
  params: AdminPagesListParams = {},
): Promise<AdminPagesListResult> {
  // Build the query object conditionally so we never send
  // `?status=undefined` or `?page=NaN`. `undefined` entries are
  // dropped by `apiFetch`'s `buildUrl` helper, but being explicit
  // here makes the wire call easy to read in the debugger.
  const query: Record<string, string | number | undefined> = {};

  if (params.page !== undefined) {
    query['page'] = params.page;
  }
  if (params.pageSize !== undefined) {
    query['pageSize'] = params.pageSize;
  }
  if (params.status !== undefined) {
    query['status'] = params.status;
  }

  return authedApiFetch<AdminPagesListResult>('/admin/pages', { query });
}

// -----------------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------------

/**
 * Fetch a single page by id -- ANY status, including drafts. This is
 * the edit-page read.
 *
 * Returns `null` when the id does not resolve to a document (the
 * API responds 404 with code `PAGE_NOT_FOUND`). Every other failure
 * -- network, timeout, 5xx, malformed response -- propagates as an
 * `ApiError` for the caller to handle.
 *
 * The returned `PageView` carries `updatedBy` because the caller is
 * an admin -- the API does not redact on the admin route. See
 * `admin-page.controller.ts`'s `getAdminPage` for the contrast with
 * the public route.
 *
 * @param id - the page's MongoDB `_id` as a 24-character hex
 *             string. A malformed id is not validated here -- the
 *             API's `adminPageIdParamSchema` rejects it with a 400,
 *             which propagates as an `ApiError`. Callers that want
 *             a friendly "this link is broken" UI should let that
 *             error bubble to Next.js's error boundary.
 */
export async function fetchAdminPageById(
  id: string,
): Promise<PageView | null> {
  try {
    return await authedApiFetch<PageView>(`/admin/pages/${id}`);
  } catch (err) {
    // 404 -> null. The caller (`admin/pages/[id]/page.tsx`) maps
    // this to `notFound()`, which renders Next.js's 404 UI. See
    // "404 -> null ON THE DETAIL FETCH" in the file header.
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}