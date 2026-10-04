/**
 * @businessplus/web -- server-side blog fetchers (public Blog CMS)
 *
 * Thin wrappers over `apiFetch` for the TWO public blog endpoints:
 *
 *   GET /api/v1/blogs            -- paginated list
 *   GET /api/v1/blogs/:slug      -- single post by slug
 *
 * Adds exactly the concerns `apiFetch` deliberately does not:
 *
 *   1. URL-encoding the slug for the detail endpoint (same pattern
 *      as `lib/pages.ts` -- see "WHY WE ENCODE THE SLASH" below).
 *
 *   2. The asymmetric 404 posture the two fetchers need:
 *        - Detail: 404 -> `null` (a legitimate "no post here").
 *        - List:   throws on EVERY error, including 404. See
 *                  "WHY THE LIST THROWS ON 404" below.
 *
 * ---------------------------------------------------------------------
 * WHY TWO FETCHERS, NOT ONE
 * ---------------------------------------------------------------------
 *
 *   The Blog CMS exposes two public read shapes:
 *
 *     - A LIST at `/blogs`, paginated, optionally tag-filtered.
 *       Consumed by:
 *         - the homepage's `<BlogsRow>` (first three posts)
 *         - the /blog listing page (paginated grid)
 *
 *     - A DETAIL at `/blogs/:slug`. Consumed by the /blog/[slug]
 *       detail page.
 *
 *   Collapsing them into one function with a mode flag would be a
 *   false economy -- the two have DIFFERENT failure semantics (see
 *   "WHY THE LIST THROWS ON 404") and DIFFERENT return shapes
 *   (a paginated wrapper vs. a single document). Two functions,
 *   two shapes, no ambiguity at the call site.
 *
 * ---------------------------------------------------------------------
 * WHY WE ENCODE THE SLASH -- BORROWED FROM lib/pages.ts
 * ---------------------------------------------------------------------
 *
 *   The wire contract permits nested slugs (`guides/pricing-2026`)
 *   because they read like URL paths. Express's `:slug` param
 *   matches exactly one path segment, so a raw `/` would be
 *   interpreted as a segment boundary. The convention
 *   (documented in `blog.controller.ts`) is that the frontend
 *   URL-encodes `/` as `%2F`; Express decodes it back before the
 *   handler runs.
 *
 *   `encodeURIComponent` also encodes spaces, `#`, `?`, and other
 *   path-significant characters, so a malformed slug (which the API
 *   would have rejected at write time anyway) still produces a
 *   valid URL rather than a broken request.
 *
 * ---------------------------------------------------------------------
 * WHY 404 BECOMES null FOR THE DETAIL, THROWS FOR THE LIST
 * ---------------------------------------------------------------------
 *
 *   The asymmetry is deliberate and reflects the two endpoints'
 *   semantics.
 *
 *   DETAIL -- `fetchPublishedBlogBySlug`:
 *     A 404 means "no published post exists at this slug". Every
 *     slug a visitor types could be wrong -- a typo, a stale link,
 *     a search-engine guess. That is the NORMAL case for a public
 *     read. Returning `null` lets the caller decide:
 *
 *       const post = await fetchPublishedBlogBySlug(slug);
 *       if (post === null) notFound();
 *
 *     Same posture as `lib/pages.ts`'s
 *     `fetchPublishedPageBySlug`. Draft posts also return 404 (the
 *     API hides draft existence from anonymous readers) -- the
 *     fetcher does not distinguish, because the caller should not
 *     either.
 *
 *   LIST -- `fetchPublishedBlogs`:
 *     The list is addressed by COLLECTION, not by an individual
 *     resource. There is no "the list does not exist" state -- an
 *     empty result is a valid `{ blogs: [], total: 0, ... }`, not
 *     a 404. A 404 arriving here would mean the API's route is
 *     misconfigured (the endpoint was renamed, or the mount was
 *     removed), which is a genuine server-side bug that the caller
 *     should NOT be able to render as "no posts yet". Throwing
 *     surfaces the bug through Next.js's error boundary, which is
 *     the correct signal.
 *
 *   If a future deployment ever legitimately serves 404 from the
 *   list (it does not today), the change lands here as a
 *   `if (err.status === 404) return { blogs: [], total: 0, ... }`
 *   branch -- but only after the API contract actually changes.
 *
 * ---------------------------------------------------------------------
 * CACHING -- 60-SECOND REVALIDATE
 * ---------------------------------------------------------------------
 *
 *   Both fetchers use `cache: 'force-cache'` with
 *   `next: { revalidate: 60 }`. Same reasoning as `lib/pages.ts`
 *   "CACHING -- 60-SECOND REVALIDATE" -- summarized:
 *
 *     - Blog posts change rarely (an operator edits on occasion)
 *       and are read often (every homepage load hits `<BlogsRow>`;
 *       every `/blog` visit hits the list; every article link hits
 *       the detail).
 *
 *     - 60 seconds is short enough that a published post shows up
 *       on the homepage within a minute of the operator clicking
 *       Publish, and long enough that a viral homepage does not
 *       hammer the API for a single document.
 *
 *     - No tag-based invalidation yet. When the admin console's
 *       write actions ship (sub-slice 3), adding a
 *       `revalidateTag('blogs:list')` call to those actions is the
 *       natural next step -- same deferred improvement
 *       `lib/pages.ts` documents.
 *
 *   WHY NOT `no-store`: blog posts are identical for every visitor
 *   (unlike cart, orders, reviews/me), so caching across visitors
 *   is not a security concern -- it is the point.
 *
 * ---------------------------------------------------------------------
 * WIRE SHAPE -- THE LIST WRAPPER
 * ---------------------------------------------------------------------
 *
 *   The list response carries a wrapper the shared-types package
 *   does NOT declare as a generic:
 *
 *     {
 *       blogs: BlogSummary[],   // the plural-noun key
 *       total: number,
 *       page: number,
 *       pageSize: number,
 *     }
 *
 *   This is the codebase's list-envelope convention (see handoff
 *   SS6.6): LIST endpoints wrap in a plural-noun key; SINGLE-
 *   RESOURCE endpoints do not. `BlogListResponse` below is declared
 *   locally because it is a WIRE shape, not a domain shape -- the
 *   shared-types package exports `BlogSummary` (the item), not the
 *   envelope around it.
 *
 * ---------------------------------------------------------------------
 * CONSUMERS
 * ---------------------------------------------------------------------
 *
 *   `fetchPublishedBlogs`:
 *     - apps/web/src/app/(marketing)/(homepage)/page.tsx  (top 3)
 *     - apps/web/src/app/(marketing)/(standard)/blog/page.tsx
 *
 *   `fetchPublishedBlogBySlug`:
 *     - apps/web/src/app/(marketing)/(standard)/blog/[slug]/page.tsx
 *
 *   A future admin console at `/admin/blogs` does NOT use these
 *   fetchers -- it talks to the ADMIN endpoints via
 *   `authedApiFetch` (see `lib/admin-blogs.ts`, landed in
 *   sub-slice 3). The public fetchers are exclusively for the
 *   public Web surface.
 */

import { ApiError, apiFetch } from './api';

import type { BlogSummary, BlogView } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Wire shapes
// -----------------------------------------------------------------------------

/**
 * The list endpoint's wire envelope. See "WIRE SHAPE -- THE LIST
 * WRAPPER" in the file header for why this is declared locally
 * rather than imported from shared-types.
 */
export interface BlogListResponse {
  readonly blogs: readonly BlogSummary[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

/**
 * Options accepted by `fetchPublishedBlogs`. All optional -- a
 * no-args call returns the first page at the API's default page
 * size (12), unfiltered by tag.
 */
export interface FetchPublishedBlogsOptions {
  /** 1-indexed page number. Defaults to 1. */
  readonly page?: number;

  /**
   * Items per page. Defaults to the API's server-side default
   * (`LIST_DEFAULT_PAGE_SIZE` = 12). The API clamps to
   * `[1, LIST_MAX_PAGE_SIZE]` (100) server-side.
   */
  readonly pageSize?: number;

  /**
   * Filter to posts carrying this tag. Case-insensitive -- the
   * service lowercases it before the query (see
   * `blog.service.ts` "WHY THE TAG FILTER IS LOWERCASED ON THE
   * PUBLIC LIST"). A tag that matches no posts returns an empty
   * `blogs` array with `total: 0`, NOT a 404.
   */
  readonly tag?: string;
}

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

/**
 * Fetch a page of PUBLISHED blog posts.
 *
 * Returns `{ blogs, total, page, pageSize }` on success. THROWS
 * `ApiError` on EVERY failure -- including a 404, which for the
 * list endpoint means the API's route is misconfigured. See "WHY
 * 404 BECOMES null FOR THE DETAIL, THROWS FOR THE LIST" in the
 * file header.
 *
 * An empty result (`{ blogs: [], total: 0, ... }`) is NOT an error.
 * It is the correct response when no posts have been published
 * yet, or when the tag filter matches nothing. The caller decides
 * whether to render an empty state.
 *
 * @param options - pagination and filter options. All optional.
 *                  `undefined` values are dropped by `apiFetch`
 *                  before the wire (see `ApiFetchOptions` docblock
 *                  "undefined entries are dropped so conditional
 *                  filters do not pollute the wire with empty
 *                  strings").
 */
export async function fetchPublishedBlogs(
  options: FetchPublishedBlogsOptions = {},
): Promise<BlogListResponse> {
  const query: Record<string, string | number | undefined> = {};
  if (options.page !== undefined) {
    query['page'] = options.page;
  }
  if (options.pageSize !== undefined) {
    query['pageSize'] = options.pageSize;
  }
  if (options.tag !== undefined && options.tag.length > 0) {
    query['tag'] = options.tag;
  }

  return await apiFetch<BlogListResponse>('/blogs', {
    ...(Object.keys(query).length > 0 ? { query } : {}),
    cache: 'force-cache',
    next: { revalidate: 60 },
  });
}

// -----------------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------------

/**
 * Fetch a PUBLISHED blog post by slug.
 *
 * Returns `null` when no PUBLISHED post exists at the given slug
 * (including the case of a DRAFT post, which the API treats as 404
 * for anonymous readers).
 *
 * THROWS `ApiError` for every other failure -- network drop,
 * timeout, 5xx, malformed response. Callers who want to render an
 * error boundary around the fetch should NOT catch here; the
 * exception is the correct signal.
 *
 * @param slug - the URL path relative to the frontend route. May
 *               contain `/` (nested slugs like
 *               `guides/pricing-2026`). Will be URL-encoded for the
 *               wire -- see "WHY WE ENCODE THE SLASH" in the file
 *               header.
 */
export async function fetchPublishedBlogBySlug(
  slug: string,
): Promise<BlogView | null> {
  try {
    const post = await apiFetch<BlogView>(
      `/blogs/${encodeURIComponent(slug)}`,
      {
        cache: 'force-cache',
        next: { revalidate: 60 },
      },
    );
    return post;
  } catch (err) {
    // A 404 is a valid state ("no published post at this URL").
    // Every other failure is a genuine error and must propagate.
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}