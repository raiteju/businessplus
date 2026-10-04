/**
 * @businessplus/api -- admin blog controller (HTTP layer)
 *
 * Thin HTTP adapter over `blog.service.ts` for the ADMIN CRUD
 * surface of the Blog CMS. Eight endpoints:
 *
 *   GET    /api/v1/admin/blogs              -- paginated list
 *   GET    /api/v1/admin/blogs/:id          -- detail (any status)
 *   POST   /api/v1/admin/blogs              -- create (as draft)
 *   PATCH  /api/v1/admin/blogs/:id          -- update content fields
 *   POST   /api/v1/admin/blogs/:id/publish  -- draft -> published
 *   POST   /api/v1/admin/blogs/:id/unpublish -- published -> draft
 *   POST   /api/v1/admin/blogs/:id/rename   -- change slug (URL change)
 *   DELETE /api/v1/admin/blogs/:id          -- hard delete
 *
 * ALL routes authenticated AND restricted to `role: 'admin'`. Role
 * enforcement happens at the route boundary via `authorize('admin')`
 * middleware; this file assumes the caller has already passed that
 * gate. The admin's `userId` (used as the `updatedBy` audit field on
 * every write) comes from `requireAuth(req)` -- NEVER from the
 * request body.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE MIRRORS admin-page.controller.ts
 * ---------------------------------------------------------------------
 *
 *   Blog and Page share the same admin shape. Every convention the
 *   page admin controller settled is COPIED verbatim:
 *
 *     - The EIGHT endpoints (list, detail, create, update, publish,
 *       unpublish, rename, delete) with identical URL shapes.
 *
 *     - PUBLISH / UNPUBLISH / RENAME AS DEDICATED ENDPOINTS. See
 *       admin-page.controller.ts "WHY PUBLISH / UNPUBLISH / RENAME
 *       ARE DEDICATED ENDPOINTS" -- publishing is a state
 *       transition with side effects on `publishedAt`, and renaming
 *       is URL-breaking. Neither belongs on a generic PATCH body.
 *
 *     - `BLOG_STATUSES` RE-DECLARED LOCALLY (not imported from the
 *       service). The circular-dependency reasoning is identical to
 *       admin-page.controller.ts "WHY `PageStatus` IS RE-DECLARED
 *       HERE".
 *
 *     - INLINE QUERY PARAM PARSING (no `validateQuery` middleware).
 *       See admin-page.controller.ts "WHY THE LIST ENDPOINT PARSES
 *       QUERY PARAMS INLINE".
 *
 *     - `sendSuccess(res, null, ...)` FOR DELETE. Same posture as
 *       admin-page.controller.ts.
 *
 *   Where Blog DIVERGES from Page is where the domain diverges:
 *   four extra create/update fields (excerpt, coverImagePublicId,
 *   authorName, authorBio, authorAvatarPublicId), a tags array
 *   with normalization policy, and three three-state nullable
 *   fields instead of one.
 *
 * ---------------------------------------------------------------------
 * WHY TAGS ARE VALIDATED AT THE BOUNDARY AND NORMALIZED IN THE SERVICE
 * ---------------------------------------------------------------------
 *
 *   The Zod schema below enforces the RAW shape of the input:
 *
 *     - Each tag is a trimmed, non-empty string of 1-50 characters.
 *     - The array has at most 100 entries (a generous raw cap; the
 *       service enforces the real limit of 20 AFTER dedup).
 *
 *   The boundary does NOT:
 *
 *     - Lowercase. That is normalization, and it belongs in the
 *       service so seed scripts and internal tools that bypass the
 *       HTTP layer get the same treatment.
 *     - Dedupe. Same reasoning -- the "20 unique tags" constraint
 *       cannot be expressed at the boundary because dedup runs in
 *       the service.
 *
 *   The 100-entry RAW cap exists only to prevent a client from
 *   sending a 10 MB array. The service rejects anything that is
 *   still over 20 after dedup with a clean `INVALID_TAGS` error.
 *
 *   This is the same two-layer split the codebase uses everywhere:
 *   the boundary rejects garbage shapes; the service enforces
 *   policy.
 *
 * ---------------------------------------------------------------------
 * WHY THE THREE THREE-STATE FIELDS USE `.nullable().optional()`
 * ---------------------------------------------------------------------
 *
 *   Three fields -- `coverImagePublicId`, `authorBio`,
 *   `authorAvatarPublicId` -- carry three-state semantics on the
 *   PATCH body:
 *
 *     key absent   -- passes `.optional()`; the service leaves the
 *                     current value untouched
 *     key = null   -- passes `.nullable()`; the service CLEARS the
 *                     value (revert to placeholder for images,
 *                     omit the byline bio text)
 *     key = string -- passes the string constraints; the service
 *                     sets the value
 *
 *   The composition order is CANONICAL -- see
 *   admin-homepage-config.controller.ts "THE ONE NULLABLE FIELD" for
 *   the full reasoning. The short version: `.nullable()` must be
 *   applied AFTER the string constraints, or `null` would be fed
 *   through `.trim()` and blow up at parse time.
 *
 *   The `.min(1)` on the string branch is LOAD-BEARING. It rejects
 *   the empty string and whitespace-only strings, forcing the client
 *   to use `null` as the unambiguous "clear" signal. Without it, `''`
 *   would be a legal payload that stored an empty public ID -- a
 *   value that is neither a valid Cloudinary reference nor a clean
 *   null, and that the renderer would have to special-case.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';
import { ApiError } from '../../shared/core/ApiError';

import * as blogService from '../blog/blog.service';

import type { RequestHandler } from 'express';
import type { BlogStatus } from '@businessplus/shared-types';

// ---------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------

/**
 * MongoDB ObjectId format -- 24 hex characters, anchored at both
 * ends. Same as `admin-page.controller.ts`.
 */
const objectIdString = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'must be a 24-character ObjectId');

/**
 * The two legal `BlogStatus` values. See "WHY THIS FILE MIRRORS
 * admin-page.controller.ts" in the file header -- the `satisfies`
 * clause fails the build if `BlogStatus` gains a new member without
 * this array being updated.
 */
const BLOG_STATUSES = ['draft', 'published'] as const satisfies readonly BlogStatus[];

/**
 * The maximum page size the list endpoint will honour. Matches the
 * service's `LIST_MAX_PAGE_SIZE`. See admin-page.controller.ts for
 * the "duplicate value, presentation convenience" reasoning.
 */
const LIST_MAX_PAGE_SIZE = 100;

/**
 * The default page size when the caller does not specify one. A
 * blog list is denser than a pages list -- 20 rows fit an admin
 * table comfortably, matching the pages controller's default.
 */
const LIST_DEFAULT_PAGE_SIZE = 20;

/**
 * The RAW maximum tag length permitted at the boundary. The service
 * enforces a tighter cap (50, matching the model) AFTER trim. This
 * raw cap exists only to bound the request size -- see "WHY TAGS
 * ARE VALIDATED AT THE BOUNDARY AND NORMALIZED IN THE SERVICE".
 */
const MAX_RAW_TAG_LENGTH = 100;

/**
 * The RAW maximum tag count permitted at the boundary. The service
 * enforces the real limit of 20 AFTER dedup. See the file header.
 */
const MAX_RAW_TAG_COUNT = 100;

// ---------------------------------------------------------------------
// Schemas -- exported for the routes file to wire into middleware
// ---------------------------------------------------------------------

/**
 * `:id` path param for every `/admin/blogs/:id` route.
 */
export const adminBlogIdParamSchema = z.object({
  id: objectIdString,
});

export type AdminBlogIdParam = z.infer<typeof adminBlogIdParamSchema>;

/**
 * The SEO sub-object schema. Mirrors `BlogSeo` on the wire and
 * `BlogSeoSubdoc` on the model. Maximum lengths match the model's
 * schema-level bounds.
 */
const blogSeoSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(500),
  ogImageUrl: z.string().trim().max(500).nullable(),
});

/**
 * A single tag at the boundary. The `.trim()` runs BEFORE `.min()`
 * and `.max()`, so `"  plumbing  "` is validated as `plumbing`.
 * Same two-layer discipline as every bounded string in this file.
 */
const tagSchema = z.string().trim().min(1).max(MAX_RAW_TAG_LENGTH);

/**
 * `POST /admin/blogs` body. Mirrors `CreateBlogInput` on the wire
 * contract.
 *
 * `bodyMarkdown` is NOT trimmed -- Markdown bodies may intentionally
 * have leading whitespace. Same posture as `createPageBodySchema`.
 *
 * `status` and `publishedAt` are deliberately absent -- a post is
 * ALWAYS created as a draft; publishing is a separate explicit
 * transition.
 *
 * THREE NULLABLE FIELDS: `coverImagePublicId`, `authorBio`,
 * `authorAvatarPublicId`. On CREATE, these are direct values (not
 * three-state) -- the caller either provides a value or `null`; there
 * is no "leave untouched" semantic because there is no prior state.
 */
export const createBlogBodySchema = z.object({
  slug: z.string().trim().min(1).max(200),
  title: z.string().trim().min(1).max(200),
  excerpt: z.string().trim().min(1).max(500),
  coverImagePublicId: z.string().trim().min(1).max(300).nullable(),
  authorName: z.string().trim().min(1).max(200),
  authorBio: z.string().trim().min(1).max(1000).nullable(),
  authorAvatarPublicId: z.string().trim().min(1).max(300).nullable(),
  tags: z.array(tagSchema).max(MAX_RAW_TAG_COUNT),
  bodyMarkdown: z.string().min(1),
  seo: blogSeoSchema,
});

export type CreateBlogBody = z.infer<typeof createBlogBodySchema>;

/**
 * `PATCH /admin/blogs/:id` body. Mirrors `UpdateBlogInput` on the
 * wire contract. Every field is optional (PATCH semantics).
 *
 * An empty object `{}` passes this schema on purpose -- the SERVICE
 * rejects it with `EMPTY_PATCH` (a 400). Putting the emptiness check
 * in the schema would make the error shape identical to a shape
 * mismatch, losing the distinct `EMPTY_PATCH` code the admin
 * console switches on. Same posture as `updatePageBodySchema`.
 *
 * THREE THREE-STATE FIELDS. The composition order on
 * `coverImagePublicId`, `authorBio`, and `authorAvatarPublicId` is
 * `.string().trim().min(1).max(N).nullable().optional()` -- the
 * `.nullable()` must come AFTER the string constraints. See "WHY
 * THE THREE THREE-STATE FIELDS USE `.nullable().optional()`" in the
 * file header.
 *
 * `slug` and `status` are deliberately absent -- they have their own
 * dedicated endpoints.
 */
export const updateBlogBodySchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  excerpt: z.string().trim().min(1).max(500).optional(),
  coverImagePublicId: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .nullable()
    .optional(),
  authorName: z.string().trim().min(1).max(200).optional(),
  authorBio: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .nullable()
    .optional(),
  authorAvatarPublicId: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .nullable()
    .optional(),
  tags: z.array(tagSchema).max(MAX_RAW_TAG_COUNT).optional(),
  bodyMarkdown: z.string().min(1).optional(),
  seo: blogSeoSchema.optional(),
});

export type UpdateBlogBody = z.infer<typeof updateBlogBodySchema>;

/**
 * `POST /admin/blogs/:id/rename` body. Just the new slug -- see the
 * file header (referencing admin-page.controller.ts) for why rename
 * is a dedicated endpoint.
 */
export const renameBlogSlugBodySchema = z.object({
  slug: z.string().trim().min(1).max(200),
});

export type RenameBlogSlugBody = z.infer<typeof renameBlogSlugBodySchema>;

// ---------------------------------------------------------------------
// Param and body readers -- single localized casts
// ---------------------------------------------------------------------

function readIdParam(req: { params: unknown }): AdminBlogIdParam {
  return req.params as AdminBlogIdParam;
}

function readCreateBody(req: { body: unknown }): CreateBlogBody {
  return req.body as CreateBlogBody;
}

function readUpdateBody(req: { body: unknown }): UpdateBlogBody {
  return req.body as UpdateBlogBody;
}

function readRenameBody(req: { body: unknown }): RenameBlogSlugBody {
  return req.body as RenameBlogSlugBody;
}

// ---------------------------------------------------------------------
// Handlers -- list
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/blogs`
 *
 * Paginated list of ALL blog posts (draft and published), newest-
 * edited first. Query params:
 *
 *   ?page=N     1-indexed page number (default 1)
 *   ?pageSize=N items per page, clamped to [1, 100] (default 20)
 *   ?status=X   'draft' | 'published' (default: no filter)
 *
 * Returns `{ blogs, total, page, pageSize }` inside the standard
 * envelope. The `page` and `pageSize` echo back the EFFECTIVE
 * values (after clamping).
 *
 * Inline query parsing -- see admin-page.controller.ts "WHY THE
 * LIST ENDPOINT PARSES QUERY PARAMS INLINE" for the reasoning.
 */
export const listAdminBlogs: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);

    // -- Parse and clamp query params --
    const rawPage =
      typeof req.query.page === 'string' ? Number(req.query.page) : NaN;
    const rawPageSize =
      typeof req.query.pageSize === 'string' ? Number(req.query.pageSize) : NaN;
    const page =
      Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const pageSize =
      Number.isFinite(rawPageSize) && rawPageSize >= 1
        ? Math.min(Math.floor(rawPageSize), LIST_MAX_PAGE_SIZE)
        : LIST_DEFAULT_PAGE_SIZE;

    // -- Parse status filter --
    // Malformed values silently fall back to "no filter". See
    // admin-page.controller.ts for the tolerant-query-param
    // rationale.
    const rawStatus = req.query.status;
    let status: BlogStatus | undefined;
    if (typeof rawStatus === 'string') {
      const matched = BLOG_STATUSES.find((s) => s === rawStatus);
      if (matched !== undefined) {
        status = matched;
      }
    }

    // -- Delegate to the service --
    const result = await blogService.listBlogs({ status }, page, pageSize);

    sendSuccess(
      res,
      {
        blogs: result.blogs,
        total: result.total,
        page,
        pageSize,
      },
      'Blog posts fetched',
    );
  },
);

// ---------------------------------------------------------------------
// Handlers -- detail
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/blogs/:id`
 *
 * Detail read for ANY post (draft or published). Returns 404 with
 * code `BLOG_NOT_FOUND` when no post exists with the given id.
 *
 * The response is NOT redacted -- the caller is an admin, so
 * `updatedBy` carries the admin user ID of the last editor.
 */
export const getAdminBlog: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const { id } = readIdParam(req);
    const blog = await blogService.getBlogById(id);
    if (blog === null) {
      throw ApiError.notFound('Blog post not found.', {
        code: 'BLOG_NOT_FOUND',
      });
    }
    sendSuccess(res, blog, 'Blog post fetched');
  },
);

// ---------------------------------------------------------------------
// Handlers -- create
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/blogs`
 *
 * Create a new blog post as a DRAFT. The response is the created
 * `BlogView` with `status: 'draft'` and `publishedAt: null`.
 *
 * Errors (thrown by the service, shaped by `errorHandler`):
 *   - 400 `INVALID_SLUG`  -- slug fails format validation
 *   - 400 `EMPTY_FIELD`   -- title/excerpt/authorName/bodyMarkdown
 *                            empty after trim
 *   - 400 `INVALID_TAGS`  -- tags array malformed after normalization
 *   - 409 `SLUG_TAKEN`    -- a post already exists at that slug
 */
export const createAdminBlog: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const body = readCreateBody(req);
    const blog = await blogService.createBlog(body, userId);
    sendSuccess(res, blog, 'Blog post created');
  },
);

// ---------------------------------------------------------------------
// Handlers -- update
// ---------------------------------------------------------------------

/**
 * `PATCH /api/v1/admin/blogs/:id`
 *
 * Partial update of a blog post's CONTENT fields (title, excerpt,
 * cover, author fields, tags, bodyMarkdown, seo). Does NOT touch
 * slug, status, or publishedAt -- those have their own endpoints.
 *
 * Errors:
 *   - 400 `EMPTY_PATCH`   -- request body is `{}`
 *   - 400 `EMPTY_FIELD`   -- a present field is empty after trim
 *   - 400 `INVALID_TAGS`  -- tags array malformed after normalization
 *   - 404 `BLOG_NOT_FOUND` -- no post exists with that id
 */
export const updateAdminBlog: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const { id } = readIdParam(req);
    const body = readUpdateBody(req);
    const blog = await blogService.updateBlog(id, body, userId);
    sendSuccess(res, blog, 'Blog post updated');
  },
);

// ---------------------------------------------------------------------
// Handlers -- publish / unpublish
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/blogs/:id/publish`
 *
 * Transition a post from any status to `'published'`. Idempotent
 * with respect to `publishedAt`: re-publishing an already-published
 * post does not re-date it.
 *
 * Errors:
 *   - 404 `BLOG_NOT_FOUND` -- no post exists with that id
 */
export const publishAdminBlog: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const { id } = readIdParam(req);
    const blog = await blogService.publishBlog(id, userId);
    sendSuccess(res, blog, 'Blog post published');
  },
);

/**
 * `POST /api/v1/admin/blogs/:id/unpublish`
 *
 * Transition a post back to `'draft'`. Clears `publishedAt` so a
 * later re-publish gets a fresh timestamp.
 *
 * Errors:
 *   - 404 `BLOG_NOT_FOUND` -- no post exists with that id
 */
export const unpublishAdminBlog: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const { id } = readIdParam(req);
    const blog = await blogService.unpublishBlog(id, userId);
    sendSuccess(res, blog, 'Blog post unpublished');
  },
);

// ---------------------------------------------------------------------
// Handlers -- rename slug
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/blogs/:id/rename`
 *
 * Change a blog post's slug. The ONLY endpoint that mutates `slug`
 * after insert.
 *
 * Errors:
 *   - 400 `INVALID_SLUG`   -- new slug fails format validation
 *   - 404 `BLOG_NOT_FOUND` -- no post exists with that id
 *   - 409 `SLUG_TAKEN`     -- another post already occupies the slug
 */
export const renameAdminBlogSlug: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const { id } = readIdParam(req);
    const { slug } = readRenameBody(req);
    const blog = await blogService.renameBlogSlug(id, slug, userId);
    sendSuccess(res, blog, 'Blog post slug renamed');
  },
);

// ---------------------------------------------------------------------
// Handlers -- delete
// ---------------------------------------------------------------------

/**
 * `DELETE /api/v1/admin/blogs/:id`
 *
 * Hard delete. Returns 200 with `data: null` on success (the
 * codebase rule is "204 No Content is NOT USED"; every response
 * carries the success envelope).
 *
 * Errors:
 *   - 404 `BLOG_NOT_FOUND` -- no post exists with that id
 */
export const deleteAdminBlog: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const { id } = readIdParam(req);
    await blogService.deleteBlog(id);
    sendSuccess(res, null, 'Blog post deleted');
  },
);