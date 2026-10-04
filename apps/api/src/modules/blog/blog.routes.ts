/**
 * @businessplus/api -- blog routes (PUBLIC)
 *
 * Express router binding the PUBLIC blog handlers to their URLs.
 * Same discipline as every other feature router: named export,
 * `Router()` from express, middleware per route.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/blogs` in `routes/index.ts`:
 *
 *     routes.use('/blogs', blogRouter);
 *
 *   Final URL layout:
 *
 *     GET  /api/v1/blogs            (PUBLIC -- paginated list)
 *     GET  /api/v1/blogs/:slug      (PUBLIC -- single post)
 *
 * ---------------------------------------------------------------------
 * WHY TWO ROUTES (UNLIKE PAGE'S ONE)
 * ---------------------------------------------------------------------
 *
 *   Page has a single public endpoint because the CMS serves one
 *   resource at a time -- the frontend's catch-all route fetches
 *   exactly one page by slug. See `page.routes.ts` "WHY ONE ROUTE,
 *   ONE MIDDLEWARE, NO AUTH".
 *
 *   Blog is a first-class content surface with its own listing
 *   page at `/blog`. The homepage's `<BlogsRow>` links there
 *   ("Read All Blogs"), and the list needs to paginate as content
 *   accumulates. Both routes are legitimate consumer needs, not
 *   speculative additions.
 *
 * ---------------------------------------------------------------------
 * WHY NO AUTH ON EITHER ROUTE
 * ---------------------------------------------------------------------
 *
 *   Same posture as `pageRouter`. Blog posts are a marketing
 *   surface -- they must be readable by anonymous visitors,
 *   search engine crawlers, and social share fetchers. See
 *   `page.controller.ts` "WHY THE READ IS UNGATED" for the full
 *   reasoning; it applies verbatim.
 *
 *   The service filters to `status: 'published'` on BOTH routes
 *   -- the list never surfaces a draft; the detail returns `null`
 *   for a draft, and the controller maps that to 404. Draft
 *   content cannot leak through this router by construction.
 *
 * ---------------------------------------------------------------------
 * MIDDLEWARE CHAINS
 * ---------------------------------------------------------------------
 *
 *   GET /            validateQuery(listBlogsQuerySchema) -> handler
 *   GET /:slug       validateParams(blogSlugParamSchema) -> handler
 *
 *   The query validator rejects a non-numeric `page`, a negative
 *   `pageSize`, and an over-length `tag` before the service is
 *   called. It does NOT clamp `pageSize` to the maximum -- that is
 *   the service's job (see `blog.service.ts` "WHY THE LIST PAGE
 *   SIZE CLAMP LIVES HERE, NOT IN THE CALLER"). Two different
 *   concerns, two different layers.
 *
 *   The param validator on the detail route is the same permissive
 *   shape as `pageSlugParamSchema` -- it rejects empty and
 *   over-length values; it does NOT enforce the write-time format
 *   policy. A malformed slug simply matches no document and
 *   produces a natural 404.
 *
 * ---------------------------------------------------------------------
 * ROUTE ORDERING -- STATIC BEFORE PARAM
 * ---------------------------------------------------------------------
 *
 *   The rule (see handoff SS20): static paths MUST be declared
 *   before any `/:param` route that would otherwise swallow them.
 *
 *   The two routes here do NOT collide -- `GET /` matches zero
 *   path segments after the mount prefix; `GET /:slug` matches
 *   exactly one. A request to `GET /blogs` resolves to the list;
 *   a request to `GET /blogs/foo` resolves to the detail.
 *
 *   The ordering (`/` first, `/:slug` second) is nonetheless the
 *   canonical layout and is kept for the same reason it is kept
 *   everywhere: a future reader scanning the file sees the
 *   collection before the item, matching every other router in
 *   this codebase. If a future static route is added (e.g.
 *   `GET /blogs/tags` returning a tag cloud), it MUST be declared
 *   BEFORE `/:slug` -- otherwise `/blogs/tags` would be swallowed
 *   by the param route and the handler for `/:slug` would receive
 *   `slug === 'tags'`.
 *
 * ---------------------------------------------------------------------
 * WHY THE ADMIN ROUTES ARE A SEPARATE ROUTER (NOT ON THIS ONE)
 * ---------------------------------------------------------------------
 *
 *   Same split as Page. The admin CRUD surface (list, detail,
 *   create, update, publish, unpublish, rename, delete) lives in:
 *
 *     apps/api/src/modules/admin/admin-blog.routes.ts
 *     apps/api/src/modules/admin/admin-blog.controller.ts
 *
 *   mounted at `/api/v1/admin/blogs` in `routes/index.ts`.
 *
 *   Two benefits, identical to `page.routes.ts`:
 *
 *     1. GREPPABLE SECURITY BOUNDARY. Every handler in this file
 *        is public; every handler in the admin file is behind
 *        `authenticate + authorize('admin')`.
 *
 *     2. INDEPENDENT MIDDLEWARE CHAINS. This router has no auth
 *        middleware; the admin router is entirely behind auth.
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   This router is mounted directly at `/blogs` with no ancestor
 *   params. `req.params.slug` is declared entirely by the route on
 *   THIS router. `mergeParams` would be a no-op. Same reasoning as
 *   `page.routes.ts` -- see that file's header for the full
 *   rationale on when the flag IS needed (nested sub-routers that
 *   read ancestor params, e.g. `quotation-provider.routes.ts`).
 */

import { Router } from 'express';

import { validateParams, validateQuery } from '../../shared/middleware/validate';

import * as blogController from './blog.controller';
import {
  blogSlugParamSchema,
  listBlogsQuerySchema,
} from './blog.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const blogRouter = Router();

// ---------------------------------------------------------------------
// Public list
// ---------------------------------------------------------------------
//
// Static route -- declared first. See "ROUTE ORDERING" in the file
// header. The list is paginated and supports an optional tag
// filter; the service clamps `pageSize` to a maximum and always
// filters `status: 'published'`.
//
// The query validator rejects malformed inputs at the boundary:
// non-numeric page numbers, negative sizes, over-length tags.
// Defaults for missing params are applied by the controller, not
// by the schema -- see the controller's list handler for why
// "default" and "clamp" live at different layers.

blogRouter.get(
  '/',
  validateQuery(listBlogsQuerySchema),
  blogController.listBlogs,
);

// ---------------------------------------------------------------------
// Public detail
// ---------------------------------------------------------------------
//
// Param route -- declared second. See "ROUTE ORDERING" in the file
// header.
//
// Nested slugs like `guides/pricing-2026` arrive here URL-encoded
// as `guides%2Fpricing-2026` and are decoded by Express back to
// `guides/pricing-2026` before the handler runs. Same convention
// as `pageRouter`. The frontend fetch helper is responsible for
// the encode step; every caller goes through that helper.

blogRouter.get(
  '/:slug',
  validateParams(blogSlugParamSchema),
  blogController.getBlogBySlug,
);