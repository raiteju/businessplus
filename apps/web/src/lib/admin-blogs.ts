/**
 * @businessplus/web -- admin blogs fetcher
 *
 * Server-side read helpers for the admin blog CMS console. Two
 * functions:
 *
 *   fetchAdminBlogs(params)   -- GET /admin/blogs (list, paginated)
 *   fetchAdminBlogById(id)    -- GET /admin/blogs/:id (detail, any status)
 *
 * Both are thin wrappers over `authedApiFetch`. They add nothing
 * structurally -- the auth token, envelope unwrap, timeout, and
 * error class all live in `api.ts`. What they add is:
 *
 *   1. A TYPED CALL SITE. `authedApiFetch<AdminBlogsListResult>(...)`
 *      gives the caller a resolved type; the raw string route is
 *      confined to this file.
 *
 *   2. ONE PLACE TO CHANGE IF THE ROUTE MOVES. Every admin blog
 *      list call goes through `fetchAdminBlogs`. If the mount
 *      prefix ever changes from `/admin/blogs` to something else,
 *      one file is updated.
 *
 *   3. 404 -> null ON THE DETAIL FETCH. "This post id does not
 *      exist" is a normal edit-page outcome (a stale link, a
 *      deleted row, a hand-edited URL). Translating it to `null`
 *      lets the caller render `notFound()` cleanly instead of
 *      wrapping every call site in a try/catch that only cares
 *      about one status code. Same discipline as
 *      `lib/admin-pages.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE MIRRORS lib/admin-pages.ts
 * ---------------------------------------------------------------------
 *
 *   Blog and Page share the same admin read surface: a paginated
 *   list, an any-status detail read, identical pagination envelope
 *   semantics, identical 404 -> null translation on the detail. The
 *   file is a byte-for-byte analogue with three substitutions:
 *
 *     - `/admin/pages` -> `/admin/blogs`
 *     - `pages` (plural key) -> `blogs`
 *     - `PageSummary` / `PageView` -> `BlogSummary` / `BlogView`
 *
 *   The reasoning documented at length in `lib/admin-pages.ts`
 *   (React.cache posture, no-store default, local result types,
 *   status filter) applies verbatim. This file does not restate
 *   it -- see that file's header for the fuller argument.
 *
 * ---------------------------------------------------------------------
 * WHY THESE FETCHERS ARE NOT React.cache-WRAPPED
 * ---------------------------------------------------------------------
 *
 *   Same as `lib/admin-pages.ts`. These fetchers have exactly ONE
 *   consumer each:
 *     - `fetchAdminBlogs`    is called only by the list page.
 *     - `fetchAdminBlogById` is called only by the edit page.
 *
 *   Wrapping them in `React.cache` would add a layer that never
 *   hits. If a future page needs the same data twice on one render,
 *   the cache wrapper goes at the CONSUMER level.
 *
 * ---------------------------------------------------------------------
 * WHY NO CACHING DIRECTIVE
 * ---------------------------------------------------------------------
 *
 *   `authedApiFetch` defaults to `cache: 'no-store'`. For admin
 *   reads that default is exactly correct:
 *
 *     - The list changes when any admin creates, edits, publishes,
 *       or deletes a post. A cached list would show a stale row for
 *       up to N seconds after a mutation, which is the "I just
 *       saved it, why isn't it there?" bug that erodes trust in an
 *       admin tool.
 *
 *     - The detail view MUST reflect the current state of the row,
 *       including changes made in another tab or by another admin.
 *
 *   So we deliberately do NOT pass `next: { revalidate: ... }`. The
 *   PUBLIC blog reads (`lib/blogs.ts`) use a 60-second revalidate
 *   because posts change rarely and are read by anonymous visitors;
 *   admin reads are the opposite on both axes.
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
 *         "blogs": [ { id, slug, title, excerpt, coverImagePublicId,
 *                      authorName, ..., status, publishedAt, updatedAt }, ... ],
 *         "total": 10,
 *         "page": 1,
 *         "pageSize": 20
 *       },
 *       "message": "Blog posts fetched"
 *     }
 *
 *   `authedApiFetch` unwraps `.data` for us, so this file sees:
 *
 *     { blogs, total, page, pageSize }
 *
 *   `page` and `pageSize` echo the EFFECTIVE values (after the
 *   server's clamping). The admin list UI renders its pagination
 *   footer from these values rather than re-clamping in the
 *   frontend -- the server is the single source of truth for "what
 *   page size did you actually get?".
 *
 *   `AdminBlogsListResult` is declared LOCAL to this file, not in
 *   `@businessplus/shared-types`. Same discipline as
 *   `AdminPagesListResult` -- it is a shape only the admin console
 *   consumes. Promote to shared-types if a second consumer appears.
 */

import { ApiError, authedApiFetch } from './api';

import type {
  BlogStatus,
  BlogSummary,
  BlogView,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

/**
 * Parameters for `fetchAdminBlogs`. Every field is optional; calling
 * with no arguments returns the first page of the default page size
 * with no status filter -- which is exactly what the admin console's
 * default view wants.
 *
 * All three params map 1:1 to the query string the API accepts
 * (`?page=`, `?pageSize=`, `?status=`). The API clamps `pageSize`
 * to a maximum of 100 and falls back to 20 when the value is
 * absent or unparsable; see `admin-blog.controller.ts`'s
 * `listAdminBlogs` for the exact rules.
 */
export interface AdminBlogsListParams {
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
   * published posts. This is what the admin console's
   * "All / Published / Drafts" tab strip toggles.
   */
  readonly status?: BlogStatus;
}

/**
 * The unwrapped shape of a successful `GET /admin/blogs` response.
 * See "THE WIRE SHAPE OF THE LIST RESPONSE" in the file header.
 */
export interface AdminBlogsListResult {
  readonly blogs: readonly BlogSummary[];

  /**
   * Total number of documents matching the FILTER, regardless of
   * page size. The pagination footer uses `Math.ceil(total /
   * pageSize)` to compute the page count.
   */
  readonly total: number;

  /**
   * The EFFECTIVE page number the server served. Echoed back so
   * the UI never has to re-derive it from the requested value
   * (which the server may have clamped).
   */
  readonly page: number;

  /**
   * The EFFECTIVE page size the server used. Echoed back for the
   * same reason as `page`.
   */
  readonly pageSize: number;
}

/**
 * Fetch a page of the admin blog list, filtered and sorted by the
 * server (newest-edited first). Ownership is not a concept here --
 * the admin sees every post, draft or published. See the file
 * header for the caching and shape rationale.
 */
export async function fetchAdminBlogs(
  params: AdminBlogsListParams = {},
): Promise<AdminBlogsListResult> {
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

  return authedApiFetch<AdminBlogsListResult>('/admin/blogs', { query });
}

// -----------------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------------

/**
 * Fetch a single blog post by id -- ANY status, including drafts.
 * This is the edit-page read.
 *
 * Returns `null` when the id does not resolve to a document (the
 * API responds 404 with code `BLOG_NOT_FOUND`). Every other failure
 * -- network, timeout, 5xx, malformed response -- propagates as an
 * `ApiError` for the caller to handle.
 *
 * The returned `BlogView` carries `updatedBy` because the caller is
 * an admin -- the API does not redact on the admin route. See
 * `admin-blog.controller.ts`'s `getAdminBlog` for the contrast
 * with the public route.
 *
 * @param id - the post's MongoDB `_id` as a 24-character hex
 *             string. A malformed id is not validated here -- the
 *             API's `adminBlogIdParamSchema` rejects it with a 400,
 *             which propagates as an `ApiError`. Callers that want
 *             a friendly "this link is broken" UI should let that
 *             error bubble to Next.js's error boundary.
 */
export async function fetchAdminBlogById(
  id: string,
): Promise<BlogView | null> {
  try {
    return await authedApiFetch<BlogView>(`/admin/blogs/${id}`);
  } catch (err) {
    // 404 -> null. The caller (`admin/blogs/[id]/page.tsx`) maps
    // this to `notFound()`, which renders Next.js's 404 UI. See
    // "404 -> null ON THE DETAIL FETCH" in the file header.
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}