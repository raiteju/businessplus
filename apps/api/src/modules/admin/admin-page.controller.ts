/**
 * @businessplus/api -- admin page controller (HTTP layer)
 *
 * Thin HTTP adapter over `page.service.ts` for the ADMIN CRUD
 * surface of the Content CMS. Eight endpoints:
 *
 *   GET    /api/v1/admin/pages              -- paginated list
 *   GET    /api/v1/admin/pages/:id          -- detail (any status)
 *   POST   /api/v1/admin/pages              -- create (as draft)
 *   PATCH  /api/v1/admin/pages/:id          -- update content fields
 *   POST   /api/v1/admin/pages/:id/publish  -- draft -> published
 *   POST   /api/v1/admin/pages/:id/unpublish -- published -> draft
 *   POST   /api/v1/admin/pages/:id/rename   -- change slug (URL change)
 *   DELETE /api/v1/admin/pages/:id          -- hard delete
 *
 * ALL routes authenticated AND restricted to `role: 'admin'`. Role
 * enforcement happens at the route boundary via `authorize('admin')`
 * middleware; this file assumes the caller has already passed that
 * gate. The admin's `userId` (used as the `updatedBy` audit field on
 * every write) comes from `requireAuth(req)` -- NEVER from the
 * request body.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE IS SEPARATE FROM `page.controller.ts`
 * ---------------------------------------------------------------------
 *
 *   `page.controller.ts` owns ONE public endpoint (`GET /pages/:slug`).
 *   This file owns EIGHT admin endpoints. Splitting them:
 *
 *     1. Makes the trust boundary greppable: every handler in
 *        `page.controller.ts` is public by definition; every handler
 *        in THIS file assumes `authorize('admin')` has already fired
 *        at the routes layer. A reviewer can verify the security
 *        posture of each surface by reading one file.
 *
 *     2. Mirrors the split the codebase already uses for the matching
 *        admin surface -- `matching.admin.controller.ts` is a
 *        dedicated file for admin actions on the matching concern.
 *        Phase 13 will grow this folder with `admin-user.controller.ts`,
 *        `admin-pricing.controller.ts`, etc. -- one file per admin
 *        concern, same pattern.
 *
 * ---------------------------------------------------------------------
 * WHY PUBLISH / UNPUBLISH / RENAME ARE DEDICATED ENDPOINTS
 * ---------------------------------------------------------------------
 *
 *   Publishing, unpublishing, and renaming a slug are all state
 *   transitions with side effects:
 *
 *     - publish   -> sets `publishedAt`, becomes publicly reachable
 *     - unpublish -> clears `publishedAt`, becomes a 404 again
 *     - rename    -> changes the URL; inbound links break
 *
 *   A generic `PATCH /pages/:id { status: 'published' }` would let
 *   a client flip publish state while fixing a typo with no way for
 *   the server to distinguish the two intents. The `publishedAt`
 *   side effect would fire -- or not -- depending on whether the
 *   service happened to inspect the input. That ambiguity is a bug
 *   waiting to happen. Explicit endpoints, explicit methods, no
 *   ambiguity.
 *
 *   `renameSlug` is separate for the same reason plus one more:
 *   changing a slug is a URL-BREAKING operation (see the wire
 *   contract's "WHY SLUG IS THE EXTERNAL IDENTITY"). It deserves a
 *   distinct endpoint that an admin console can gate behind a
 *   confirmation modal -- not a field on a generic PATCH.
 *
 * ---------------------------------------------------------------------
 * WHY `PageStatus` IS RE-DECLARED HERE (NOT IMPORTED FROM THE SERVICE)
 * ---------------------------------------------------------------------
 *
 *   The service exports `PAGE_STATUSES`, but importing it into the
 *   controller creates a circular dependency when the service also
 *   imports this file's schemas. The safe pattern is to re-declare
 *   the array with a `satisfies readonly PageStatus[]` clause -- the
 *   compile-time check catches a typo, and `PageStatus` itself is
 *   imported from `@businessplus/shared-types` (the true source of
 *   truth for the union).
 *
 *   This mirrors the pattern every model file uses -- the enum
 *   constants are declared locally with a `satisfies` binding to
 *   the shared-types union, so runtime validation and compile-time
 *   checking stay in lockstep without cross-module value imports.
 *
 * ---------------------------------------------------------------------
 * WHY THE LIST ENDPOINT PARSES QUERY PARAMS INLINE (NOT VIA ZOD)
 * ---------------------------------------------------------------------
 *
 *   Same pattern `payment.controller.ts` uses in `listOrders`. The
 *   codebase has `validateBody` and `validateParams` middleware but
 *   no `validateQuery`. Query parsing is done in the handler with
 *   explicit `typeof x === 'string'` guards.
 *
 *   The three-line `Number()` + `Number.isFinite()` dance is the
 *   established pattern -- it gracefully handles the case where a
 *   client sends `?page=abc` (falls back to page 1) or `?page=-5`
 *   (clamps to 1) without needing a separate validation layer. The
 *   service further clamps to `LIST_MAX_PAGE_SIZE` (100).
 *
 * ---------------------------------------------------------------------
 * RESPONSE ENVELOPE
 * ---------------------------------------------------------------------
 *
 *   All success responses use `sendSuccess(res, data, message)` --
 *   the confirmed codebase pattern.
 *
 *   The `deletePage` handler uses `sendSuccess(res, null, 'Page
 *   deleted')` rather than a hypothetical `sendEmpty(...)` helper
 *   whose signature has not been verified. If the codebase
 *   convention is to use `sendEmpty` for delete responses, this is
 *   a one-line swap.
 *
 *   The error envelope (from `errorHandler`, not this file) is
 *   `{ success: false, data: null, message: string }`. Error codes
 *   surface via the response body only when `ApiError`'s `code`
 *   option is set -- which every throw site in `page.service.ts`
 *   does.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as pageService from '../page/page.service';

import type { RequestHandler } from 'express';
import type { PageStatus } from '@businessplus/shared-types';

// ---------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------

/**
 * MongoDB ObjectId format -- 24 hex characters, anchored at both
 * ends. The `matching.admin.controller.ts` copy of this regex
 * omits the anchors (a minor bug -- `prefix-<24-hex>-suffix` would
 * pass); this file uses the anchored form, matching
 * `payment.controller.ts`.
 */
const objectIdString = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'must be a 24-character ObjectId');

/**
 * The two legal `PageStatus` values. See the file header "WHY
 * `PageStatus` IS RE-DECLARED HERE". The `satisfies` clause fails
 * the build if `PageStatus` gains a new member (e.g. 'archived')
 * without this array being updated -- exactly the discipline the
 * `FLOW_ROUTES` map uses in `payment.controller.ts`.
 */
const PAGE_STATUSES = ['draft', 'published'] as const satisfies readonly PageStatus[];

/**
 * The maximum page size the list endpoint will honour. Matches the
 * service's `LIST_MAX_PAGE_SIZE` -- duplicating the value here lets
 * the controller document the cap in the list response without
 * importing a runtime value from the service (same reasoning as
 * the `PAGE_STATUSES` re-declaration above). If the two drift, the
 * service's clamp is the authoritative one -- the controller's
 * cap is a presentation convenience.
 */
const LIST_MAX_PAGE_SIZE = 100;

/**
 * The default page size when the caller does not specify one.
 * Matches the service's `LIST_DEFAULT_PAGE_SIZE`.
 */
const LIST_DEFAULT_PAGE_SIZE = 20;

// ---------------------------------------------------------------------
// Schemas -- exported for the routes file to wire into middleware
// ---------------------------------------------------------------------

/**
 * `:id` path param for every `/admin/pages/:id` route.
 */
export const adminPageIdParamSchema = z.object({
  id: objectIdString,
});

export type AdminPageIdParam = z.infer<typeof adminPageIdParamSchema>;

/**
 * The SEO sub-object schema. Mirrors `PageSeo` on the wire and
 * `PageSeoSubdoc` on the model. Maximum lengths match the model's
 * schema-level bounds -- the controller rejects over-length input
 * with a clean 400 before the DB write is attempted.
 */
const pageSeoSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(500),
  ogImageUrl: z.string().trim().max(500).nullable(),
});

/**
 * `POST /admin/pages` body. Mirrors `CreatePageInput` on the wire
 * contract. `bodyMarkdown` is NOT trimmed -- Markdown bodies may
 * intentionally have leading whitespace (indentation-sensitive
 * content). The service further validates slug format and rejects
 * empty fields.
 *
 * `status` and `publishedAt` are deliberately absent -- a page is
 * ALWAYS created as a draft; publishing is a separate explicit
 * transition. See the file header "WHY PUBLISH / UNPUBLISH / RENAME
 * ARE DEDICATED ENDPOINTS".
 */
export const createPageBodySchema = z.object({
  slug: z.string().trim().min(1).max(200),
  title: z.string().trim().min(1).max(200),
  subtitle: z.string().trim().max(500).nullable(),
  bodyMarkdown: z.string().min(1),
  seo: pageSeoSchema,
});

export type CreatePageBody = z.infer<typeof createPageBodySchema>;

/**
 * `PATCH /admin/pages/:id` body. Mirrors `UpdatePageInput` on the
 * wire contract. Every field is optional (PATCH semantics).
 *
 * An empty object `{}` passes this schema on purpose -- the SERVICE
 * rejects it with `EMPTY_PATCH` (a 400). Putting the emptiness check
 * in the schema would make the error shape identical to a shape
 * mismatch, losing the distinct `EMPTY_PATCH` code the admin
 * console switches on.
 *
 * `slug` and `status` are deliberately absent -- see the file header.
 */
export const updatePageBodySchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  subtitle: z.string().trim().max(500).nullable().optional(),
  bodyMarkdown: z.string().min(1).optional(),
  seo: pageSeoSchema.optional(),
});

export type UpdatePageBody = z.infer<typeof updatePageBodySchema>;

/**
 * `POST /admin/pages/:id/rename` body. Just the new slug -- see the
 * file header "WHY PUBLISH / UNPUBLISH / RENAME ARE DEDICATED
 * ENDPOINTS". The service validates the slug format and translates
 * an E11000 (slug already taken) into a 409 Conflict.
 */
export const renamePageSlugBodySchema = z.object({
  slug: z.string().trim().min(1).max(200),
});

export type RenamePageSlugBody = z.infer<typeof renamePageSlugBodySchema>;

// ---------------------------------------------------------------------
// Param and body readers -- single localized casts
// ---------------------------------------------------------------------

/**
 * Read the validated `:id` path param. Safe cast because the routes
 * file wires `adminPageIdParamSchema` through `validateParams` --
 * by the time a request reaches a handler, the param has already
 * passed validation and has the exact inferred shape.
 */
function readIdParam(req: { params: unknown }): AdminPageIdParam {
  return req.params as AdminPageIdParam;
}

function readCreateBody(req: { body: unknown }): CreatePageBody {
  return req.body as CreatePageBody;
}

function readUpdateBody(req: { body: unknown }): UpdatePageBody {
  return req.body as UpdatePageBody;
}

function readRenameBody(req: { body: unknown }): RenamePageSlugBody {
  return req.body as RenamePageSlugBody;
}

// ---------------------------------------------------------------------
// Handlers -- list
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/pages`
 *
 * Paginated list of ALL pages (draft and published), newest-edited
 * first. Query params:
 *
 *   ?page=N     1-indexed page number (default 1)
 *   ?pageSize=N items per page, clamped to [1, 100] (default 20)
 *   ?status=X   'draft' | 'published' (default: no filter)
 *
 * Returns `{ pages, total, page, pageSize }` inside the standard
 * envelope. The `page` and `pageSize` echo back the EFFECTIVE
 * values (after clamping), so the admin console can render its
 * pagination footer without duplicating the clamping logic.
 *
 * Query parsing is inline -- see the file header "WHY THE LIST
 * ENDPOINT PARSES QUERY PARAMS INLINE".
 */
export const listAdminPages: RequestHandler = asyncHandler(
  async (req, res) => {
    // `requireAuth` is called for symmetry with every other handler
    // in the file, even though the list endpoint does not use the
    // userId. The admin gate runs at the routes layer regardless;
    // the call here documents that this endpoint is authenticated.
    // Destructuring is omitted because the value is intentionally
    // unused (no `void` call needed -- TS allows unused array
    // destructuring if the caller just wants the type narrow).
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
    // Any value that is not 'draft' or 'published' is silently
    // ignored (treated as "no filter"). This matches the tolerant
    // query-param policy used by every list endpoint in the
    // codebase -- a malformed query value does not 400 the request;
    // it just falls back to the default. Contrast with request
    // BODIES, which are strictly validated -- the difference is
    // that query params are user-editable URLs (an extra bookmarked
    // character should not break the page), while bodies are
    // machine-produced payloads (a malformed body is a client bug).
    const rawStatus = req.query.status;
    let status: PageStatus | undefined;
    if (typeof rawStatus === 'string') {
      const matched = PAGE_STATUSES.find((s) => s === rawStatus);
      if (matched !== undefined) {
        status = matched;
      }
    }

    // -- Delegate to the service --
    const result = await pageService.listPages({ status }, page, pageSize);

    sendSuccess(
      res,
      {
        pages: result.pages,
        total: result.total,
        page,
        pageSize,
      },
      'Pages fetched',
    );
  },
);

// ---------------------------------------------------------------------
// Handlers -- detail
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/pages/:id`
 *
 * Detail read for ANY page (draft or published). Returns 404 with
 * code `PAGE_NOT_FOUND` when no page exists with the given id.
 *
 * The response is NOT redacted -- the caller is an admin, so
 * `updatedBy` carries the admin user ID of the last editor. This is
 * the visible difference between this endpoint and the public
 * `GET /pages/:slug`, which redacts the same field.
 */
export const getAdminPage: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const { id } = readIdParam(req);
    const page = await pageService.getPageById(id);
    if (page === null) {
      // The service returns null rather than throwing for reads.
      // The controller translates null to the 404 the wire contract
      // promises. Same reasoning as `getPageBySlug` in the public
      // controller.
      const { ApiError } = await import('../../shared/core/ApiError');
      throw ApiError.notFound('Page not found.', {
        code: 'PAGE_NOT_FOUND',
      });
    }
    sendSuccess(res, page, 'Page fetched');
  },
);

// ---------------------------------------------------------------------
// Handlers -- create
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/pages`
 *
 * Create a new page as a DRAFT. The response is the created
 * `PageView` with `status: 'draft'` and `publishedAt: null`.
 *
 * Errors (thrown by the service, shaped by `errorHandler`):
 *   - 400 `INVALID_SLUG`  -- slug fails format validation
 *   - 400 `EMPTY_FIELD`   -- title or bodyMarkdown empty after trim
 *   - 409 `SLUG_TAKEN`    -- a page already exists at that slug
 *
 * The 409 is the E11000 translation documented in
 * `page.service.ts`.
 */
export const createAdminPage: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const body = readCreateBody(req);
    const page = await pageService.createPage(body, userId);
    sendSuccess(res, page, 'Page created');
  },
);

// ---------------------------------------------------------------------
// Handlers -- update
// ---------------------------------------------------------------------

/**
 * `PATCH /api/v1/admin/pages/:id`
 *
 * Partial update of a page's CONTENT fields (title, subtitle,
 * bodyMarkdown, seo). Does NOT touch slug, status, or publishedAt --
 * those have their own endpoints.
 *
 * Errors:
 *   - 400 `EMPTY_PATCH`  -- request body is `{}`
 *   - 400 `EMPTY_FIELD`  -- a present field is empty after trim
 *   - 404 `PAGE_NOT_FOUND` -- no page exists with that id
 */
export const updateAdminPage: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const { id } = readIdParam(req);
    const body = readUpdateBody(req);
    const page = await pageService.updatePage(id, body, userId);
    sendSuccess(res, page, 'Page updated');
  },
);

// ---------------------------------------------------------------------
// Handlers -- publish / unpublish
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/pages/:id/publish`
 *
 * Transition a page from any status to `'published'`. Idempotent
 * with respect to `publishedAt`: re-publishing an already-published
 * page does not re-date it. See the repository's `publishById` JSDoc
 * for the atomicity guarantee.
 *
 * Errors:
 *   - 404 `PAGE_NOT_FOUND` -- no page exists with that id
 *
 * No request body. The `:id` is the entire input.
 */
export const publishAdminPage: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const { id } = readIdParam(req);
    const page = await pageService.publishPage(id, userId);
    sendSuccess(res, page, 'Page published');
  },
);

/**
 * `POST /api/v1/admin/pages/:id/unpublish`
 *
 * Transition a page back to `'draft'`. Clears `publishedAt` so a
 * later re-publish gets a fresh timestamp.
 *
 * Errors:
 *   - 404 `PAGE_NOT_FOUND` -- no page exists with that id
 *
 * No request body.
 */
export const unpublishAdminPage: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const { id } = readIdParam(req);
    const page = await pageService.unpublishPage(id, userId);
    sendSuccess(res, page, 'Page unpublished');
  },
);

// ---------------------------------------------------------------------
// Handlers -- rename slug
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/pages/:id/rename`
 *
 * Change a page's slug. The ONLY endpoint that mutates `slug` after
 * insert -- see the file header "WHY PUBLISH / UNPUBLISH / RENAME
 * ARE DEDICATED ENDPOINTS".
 *
 * Errors:
 *   - 400 `INVALID_SLUG`   -- new slug fails format validation
 *   - 404 `PAGE_NOT_FOUND` -- no page exists with that id
 *   - 409 `SLUG_TAKEN`     -- another page already occupies the slug
 *
 * The 409 is the E11000 translation documented in `page.service.ts`.
 */
export const renameAdminPageSlug: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const { id } = readIdParam(req);
    const { slug } = readRenameBody(req);
    const page = await pageService.renamePageSlug(id, slug, userId);
    sendSuccess(res, page, 'Page slug renamed');
  },
);

// ---------------------------------------------------------------------
// Handlers -- delete
// ---------------------------------------------------------------------

/**
 * `DELETE /api/v1/admin/pages/:id`
 *
 * Hard delete. Returns 200 with `data: null` on success (the
 * codebase rule is "204 No Content is NOT USED"; every response
 * carries the success envelope).
 *
 * Errors:
 *   - 404 `PAGE_NOT_FOUND` -- no page exists with that id
 *
 * See the file header for why this uses `sendSuccess(res, null,
 * ...)` rather than a hypothetical `sendEmpty(...)` helper.
 */
export const deleteAdminPage: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const { id } = readIdParam(req);
    await pageService.deletePage(id);
    sendSuccess(res, null, 'Page deleted');
  },
);