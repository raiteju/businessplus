/**
 * @businessplus/api -- blog controller (HTTP layer, PUBLIC read)
 *
 * Thin HTTP adapter over `blog.service.ts` for the TWO public
 * endpoints this module exposes:
 *
 *   GET /api/v1/blogs           (PUBLIC -- paginated list)
 *   GET /api/v1/blogs/:slug     (PUBLIC -- single post by slug)
 *
 * The admin CRUD surface (list, detail, create, update, publish,
 * unpublish, rename, delete) lives in `admin-blog.controller.ts` --
 * a sibling file, not this one. Same public/admin split Page uses;
 * same greppable security boundary: every handler in THIS file is
 * public by definition; every handler in the admin file is behind
 * `authenticate + authorize('admin')`.
 *
 * ---------------------------------------------------------------------
 * WHY BLOG HAS A PUBLIC LIST (AND PAGE DOES NOT)
 * ---------------------------------------------------------------------
 *
 *   Page's public surface is a single endpoint -- the frontend's
 *   catch-all route fetches exactly one page by slug. There is no
 *   public "list all pages" endpoint on the CMS. See
 *   `page.controller.ts` "WHY ONLY ONE ENDPOINT HERE".
 *
 *   Blog is different: `/blog` is a first-class public listing
 *   page. The homepage's `<BlogsRow>` links to it ("Read All
 *   Blogs"), and a listing is the expected shape of a content
 *   marketing surface. That means a public LIST endpoint is a
 *   legitimate consumer need, not a speculative one.
 *
 *   The list endpoint is therefore part of this controller, and it
 *   carries the standard paginated wire envelope. See "WHY THE LIST
 *   ENVELOPE" below.
 *
 * ---------------------------------------------------------------------
 * SHARED RATIONALE WITH PAGE -- REFERENCED, NOT RESTATED
 * ---------------------------------------------------------------------
 *
 *   The following decisions are IDENTICAL to Page's controller and
 *   are documented at length in `page.controller.ts`:
 *
 *     - WHY THE READ IS UNGATED (no `authenticate` middleware).
 *       Legal and informational surfaces must be crawlable,
 *       shareable, and readable by prospective users before signup.
 *       Blog posts are a marketing surface; the same reasoning
 *       applies verbatim.
 *
 *     - WHY A MISSING OR DRAFT POST BOTH RETURN 404. Distinguishing
 *       them leaks the existence of drafts. See page.controller.ts
 *       "WHY A MISSING OR DRAFT PAGE BOTH RETURN 404".
 *
 *     - WHY THE SLUG IS URL-ENCODED IN THE WIRE PATH. Nested slugs
 *       (`guides/pricing-2026`) require `%2F` encoding so Express
 *       delivers the whole value to `:slug`. The frontend fetch
 *       helper is responsible for the encode step.
 *
 *     - WHY NO CACHING AT THE CONTROLLER LAYER. When caching ships,
 *       it belongs in the service (so writes can invalidate it),
 *       not here. See the service header.
 *
 *     - WHY THE PARAM SCHEMA IS PERMISSIVE. Read-path validation
 *       is a cheap upstream guard, not a policy enforcement.
 *       Format policy lives on the write path.
 *
 * ---------------------------------------------------------------------
 * WHY THE LIST ENVELOPE
 * ---------------------------------------------------------------------
 *
 *   The list endpoint returns the standard paginated wire shape
 *   used everywhere in this codebase (see the pagination
 *   convention documented in the master handoff, section 6.6):
 *
 *     {
 *       success: true,
 *       data: {
 *         blogs: [...],   // plural-noun key matching the resource
 *         total: 42,
 *         page: 1,
 *         pageSize: 12,
 *       },
 *       message: 'Blog posts listed',
 *     }
 *
 *   The `blogs` key matches the wire convention: LIST endpoints
 *   wrap in a plural-noun key (`{ categories: [...] }`,
 *   `{ services: [...] }`, `{ banners: [...] }`). SINGLE-RESOURCE
 *   endpoints do NOT wrap -- the detail handler's response is a
 *   bare `BlogView`.
 *
 *   The pagination envelope is constructed here via `sendSuccess`
 *   rather than through a pagination helper. If a `sendPaginated`
 *   helper exists in the shared core (the codebase uses one on
 *   several admin list surfaces), swapping this to it is a one-line
 *   change; the wire shape this handler produces is IDENTICAL
 *   either way.
 *
 * ---------------------------------------------------------------------
 * QUERY PARAMS -- LIST ENDPOINT
 * ---------------------------------------------------------------------
 *
 *   page      -- 1-indexed page number. Default 1. Clamped to
 *                minimum 1 by the service; a caller passing 0 or a
 *                negative number gets page 1.
 *
 *   pageSize  -- items per page. Default `LIST_DEFAULT_PAGE_SIZE`
 *                (12, a 3x4 card grid). Clamped to
 *                `[1, LIST_MAX_PAGE_SIZE]` (100) by the service.
 *
 *   tag       -- optional tag filter. Lowercased by the service
 *                before the repository call so it matches the
 *                lowercase-normalized tags stored on write. A tag
 *                longer than 50 chars is rejected at the boundary
 *                (no stored tag can exceed 50).
 *
 *   No `status` param. The public list is IMPLICITLY status:
 *   'published'. A caller cannot request a draft list from this
 *   surface -- drafts are not public content. The admin list at
 *   `/admin/blogs` is where draft listing lives.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { ApiError } from '../../shared/core/ApiError';

import * as blogService from './blog.service';

import type { RequestHandler } from 'express';

// ---------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------

/**
 * Default page size for the public list. 12 fits a 3-column × 4-row
 * card grid at the widest breakpoint, matching the /blog design
 * reference. The service clamps the MAXIMUM; the DEFAULT lives here
 * because the controller is the layer that knows about the grid.
 */
const LIST_DEFAULT_PAGE_SIZE = 12;

/**
 * Maximum tag length accepted at the query boundary. Matches the
 * model's `MAX_TAG_LENGTH` -- a longer tag cannot match any stored
 * tag, so rejecting it early avoids wasting a DB query-planner
 * cycle on an obviously-hopeless lookup.
 */
const MAX_TAG_LENGTH = 50;

// ---------------------------------------------------------------------
// Schemas -- exported for the routes file to wire into validation
// middleware
// ---------------------------------------------------------------------

/**
 * `:slug` path param for `GET /blogs/:slug`.
 *
 * Same posture as `pageSlugParamSchema`: permissive on the read
 * path; format policy is enforced at write time by the service.
 * See page.controller.ts "WHY THE PARAM SCHEMA IS PERMISSIVE".
 *
 * The 200-character cap matches the schema's `slug` maxlength.
 */
export const blogSlugParamSchema = z.object({
  slug: z.string().trim().min(1).max(200),
});

/**
 * Query schema for `GET /blogs`.
 *
 * `.coerce.number()` is used for `page` and `pageSize` because
 * query strings always arrive as strings -- `?page=2` is the
 * string `'2'`, not the number `2`. Zod's coercion parses it,
 * rejects non-numeric input at the boundary, and produces the
 * correct numeric type for the service call.
 *
 * All three fields are `.optional()` -- a request to `GET /blogs`
 * with no query string returns the first page at the default size,
 * unfiltered by tag. That is a legitimate and common request.
 *
 * The `tag` bound (`max 50`) is the storage constraint, not a
 * policy preference -- see `MAX_TAG_LENGTH` above.
 */
export const listBlogsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).optional(),
  tag: z.string().trim().min(1).max(MAX_TAG_LENGTH).optional(),
});

type BlogSlugParam = z.infer<typeof blogSlugParamSchema>;
type ListBlogsQuery = z.infer<typeof listBlogsQuerySchema>;

// ---------------------------------------------------------------------
// Param / query readers
// ---------------------------------------------------------------------

/**
 * Read and unwrap the `:slug` path param. Same pattern as
 * `page.controller.ts`'s `readSlugParam` -- Express has already
 * decoded `%2F` back to `/` before this runs.
 */
function readSlugParam(req: { params: unknown }): BlogSlugParam {
  return req.params as BlogSlugParam;
}

/**
 * Read the query params for the LIST endpoint. The Zod schema
 * above is the runtime validation (applied via `validateQuery` at
 * the routes layer); this cast is the compile-time shape. Same
 * two-source-of-truth pattern as the param reader.
 */
function readListQuery(req: { query: unknown }): ListBlogsQuery {
  return req.query as ListBlogsQuery;
}

// ---------------------------------------------------------------------
// Handlers -- public list
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/blogs`
 *
 * List PUBLISHED blog posts, paginated, optionally filtered by tag.
 * PUBLIC -- no auth middleware.
 *
 * Query params (all optional):
 *   page      -- 1-indexed. Defaults to 1.
 *   pageSize  -- Defaults to `LIST_DEFAULT_PAGE_SIZE` (12). Clamped
 *                by the service to `[1, 100]`.
 *   tag       -- Filter to posts carrying this tag. Case-
 *                insensitive (the service lowercases it before the
 *                repository call).
 *
 * Response: `{ blogs: BlogSummary[], total, page, pageSize }` in
 * the standard success envelope. See "WHY THE LIST ENVELOPE" in
 * the file header.
 *
 * The response's `BlogSummary` items do NOT carry `updatedBy` --
 * BlogSummary does not declare the field, so no redaction is
 * needed at this layer. `BlogView.updatedBy` (returned by the
 * detail endpoint) IS redacted by the service.
 */
export const listBlogs: RequestHandler = asyncHandler(
  async (req, res) => {
    const query = readListQuery(req);

    // Apply the DEFAULT here (the controller owns the presentation
    // default); the service applies the CEILING clamp. See the
    // service header "WHY THE LIST PAGE SIZE CLAMP LIVES HERE, NOT
    // IN THE CALLER".
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? LIST_DEFAULT_PAGE_SIZE;

    // Build the filter object conditionally so an undefined tag is
    // not written as `undefined` on the wire to the service -- the
    // service's own `if (filter.tag !== undefined)` guard needs the
    // distinction between "not asked for" and "asked for empty".
    const filter = query.tag !== undefined ? { tag: query.tag } : {};

    const result = await blogService.listPublishedBlogs(
      filter,
      page,
      pageSize,
    );

    sendSuccess(
      res,
      {
        blogs: result.blogs,
        total: result.total,
        page,
        pageSize,
      },
      'Blog posts listed',
    );
  },
);

// ---------------------------------------------------------------------
// Handlers -- public detail
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/blogs/:slug`
 *
 * Fetch a PUBLISHED blog post by its slug. PUBLIC -- no auth
 * middleware. See the file header (referencing page.controller.ts
 * "WHY THE READ IS UNGATED").
 *
 * Returns 200 with the `BlogView` on success. Returns 404 with code
 * `BLOG_NOT_FOUND` when:
 *
 *   - No post exists at the given slug, OR
 *   - A post exists but is a draft.
 *
 * The two cases are indistinguishable to the caller by design --
 * same information-disclosure posture as page.controller.ts.
 *
 * The response's `updatedBy` field is REDACTED to `null`. The
 * service does the redaction (see `blog.service.ts`'s
 * `getPublishedBlogBySlug` passing `{ redactUpdatedBy: true }`).
 *
 * The response's `tags` array is a fresh copy of the stored array
 * -- the service spreads it in `toBlogView`, so the caller's
 * response body does not share memory with the lean doc.
 *
 * No query params. No body. The slug is the entire input.
 */
export const getBlogBySlug: RequestHandler = asyncHandler(
  async (req, res) => {
    const { slug } = readSlugParam(req);

    const blog = await blogService.getPublishedBlogBySlug(slug);

    if (blog === null) {
      throw ApiError.notFound('Blog post not found.', {
        code: 'BLOG_NOT_FOUND',
      });
    }

    sendSuccess(res, blog, 'Blog post fetched');
  },
);