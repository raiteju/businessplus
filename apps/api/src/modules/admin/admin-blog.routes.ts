/**
 * @businessplus/api -- admin blog routes (Blog CMS, admin CRUD)
 *
 * Express router binding the ADMIN blog handlers to their URLs.
 * Same discipline as every other feature router: named export,
 * `Router()` from express, middleware per route.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/admin/blogs` in
 *   `routes/index.ts`:
 *
 *     routes.use('/admin/blogs', adminBlogRouter);
 *
 *   Final URL layout:
 *
 *     GET    /api/v1/admin/blogs
 *     POST   /api/v1/admin/blogs
 *     GET    /api/v1/admin/blogs/:id
 *     PATCH  /api/v1/admin/blogs/:id
 *     POST   /api/v1/admin/blogs/:id/publish
 *     POST   /api/v1/admin/blogs/:id/unpublish
 *     POST   /api/v1/admin/blogs/:id/rename
 *     DELETE /api/v1/admin/blogs/:id
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE MIRRORS admin-page.routes.ts
 * ---------------------------------------------------------------------
 *
 *   Blog and Page share the same admin routing shape. Every
 *   convention the page admin router settled is COPIED verbatim:
 *
 *     - THE `admin-` PREFIX (not the `.admin.` infix). Blog follows
 *       the sibling it was written with (`admin-page.routes.ts`,
 *       `admin-page.controller.ts`). See admin-page.routes.ts "WHY
 *       THIS ROUTER IS IN `modules/admin/`" for the naming-history
 *       note (the `matching.admin.routes.ts` precedent uses the
 *       infix because it was the first admin file; the folder has
 *       since standardized on the prefix).
 *
 *     - EVERY ROUTE BEHIND `authenticate + authorize('admin')`, applied
 *       at the ROUTER level via `router.use(...)`, not per-route. A
 *       future contributor adding a route to this router cannot
 *       forget the gate, because there is no per-route gate to
 *       forget. Same posture as `admin-page.routes.ts` and
 *       `matching.admin.routes.ts`.
 *
 *     - STATIC BEFORE PARAM. The collection root (`/`) is declared
 *       before the param routes (`/:id`). See the file's "ROUTE
 *       ORDERING" section below.
 *
 *     - PUBLISH / UNPUBLISH / RENAME AS DEDICATED POST ROUTES. Each
 *       is a `POST /:id/<action>` with no request body except
 *       rename. Publishing is a state transition with side effects
 *       on `publishedAt`; renaming is URL-breaking. Neither belongs
 *       on a generic PATCH.
 *
 *     - NO `Router({ mergeParams: true })`. This router is mounted
 *       directly at `/admin/blogs` with no ancestor params, so
 *       `mergeParams` would be a no-op. Same reasoning as every
 *       other top-level admin router.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `admin-page.routes.ts`. Every endpoint in
 *   this router mutates or reads content that is not yet public --
 *   drafts, unpublished posts, SEO metadata of an unreleased
 *   article. An anonymous visitor calling any of them must get a
 *   401; a signed-in non-admin (customer or provider) must get a
 *   403.
 *
 *   The public read surface for blogs lives at
 *   `GET /blogs` and `GET /blogs/:slug` on the PUBLIC router
 *   (`modules/blog/blog.routes.ts`). Two routers, two audiences,
 *   no shared surface -- the same split the Content CMS uses.
 *
 *   The `authenticate` middleware populates `req.user` (which the
 *   controller reads via `requireAuth(req)`); the `authorize('admin')`
 *   middleware then rejects any user whose role is not `'admin'`
 *   BEFORE the handler runs. Neither middleware is optional.
 *
 * ---------------------------------------------------------------------
 * ROUTE ORDERING -- STATIC BEFORE PARAM
 * ---------------------------------------------------------------------
 *
 *   The rule (see handoff SS20): static paths MUST be declared
 *   before any `/:param` route that would otherwise swallow them.
 *
 *   In this file:
 *
 *     GET    /              (static -- list)
 *     POST   /              (static -- create)
 *     GET    /:id           (param -- detail)
 *     PATCH  /:id           (param -- update)
 *     POST   /:id/publish   (param + literal)
 *     POST   /:id/unpublish (param + literal)
 *     POST   /:id/rename    (param + literal)
 *     DELETE /:id           (param -- delete)
 *
 *   The static `/` and `/:id` routes do not collide today (the
 *   collection root vs. a single resource are different segment
 *   counts from Express's perspective). The ordering is discipline
 *   for the FUTURE case: if a static route like `GET /count` or
 *   `GET /popular` is ever added, it MUST be declared BEFORE
 *   `/:id`, or Express will route the request to `getAdminBlog`
 *   with `id === 'count'`, which the param validator will reject
 *   with a 400 -- a confusing error for what should be a valid
 *   route.
 *
 *   The three `/:id/<action>` routes (`publish`, `unpublish`,
 *   `rename`) do not conflict with each other -- each is a distinct
 *   literal segment after the param. Order among them is
 *   cosmetic; the alphabetical arrangement above matches
 *   `admin-page.routes.ts`'s ordering.
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   This router is mounted directly at `/admin/blogs` with no
 *   ancestor params. `req.params.id` is declared entirely by the
 *   routes on THIS router. `mergeParams` would be a no-op.
 *
 *   The flag IS needed by nested sub-routers that read ancestor
 *   params (`quotation-provider.routes.ts`, `matching-lead.routes.ts`
 *   are the examples in this codebase). This router is not one of
 *   those.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import {
  validateBody,
  validateParams,
} from '../../shared/middleware/validate';

import * as adminBlogController from './admin-blog.controller';
import {
  adminBlogIdParamSchema,
  createBlogBodySchema,
  renameBlogSlugBodySchema,
  updateBlogBodySchema,
} from './admin-blog.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const adminBlogRouter = Router();

// ---------------------------------------------------------------------
// Global middleware for this router
//
// Every route below inherits `authenticate + authorize('admin')`.
// Applying the gate ONCE here (rather than per-route) is both
// shorter and safer -- a future contributor adding a new route to
// this router cannot forget the gate, because there is no per-route
// gate to forget. Same posture as `admin-page.routes.ts`.
//
// The order matters: `authenticate` first (populates `req.user`),
// then `authorize('admin')` (rejects non-admins using the populated
// user). Reversing them would leave `authorize` with no user to
// inspect.
// ---------------------------------------------------------------------

adminBlogRouter.use(authenticate);
adminBlogRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Collection routes (STATIC -- declared before any `/:id` route)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/blogs`
 *
 * Paginated list of ALL blog posts (draft and published). Query
 * params: `?page`, `?pageSize`, `?status` -- see the controller's
 * JSDoc for the exact parsing and clamping rules.
 *
 * No `validateParams` -- there are no path params. No `validateBody`
 * -- this is a GET. Query params are parsed inline in the handler
 * (same pattern `admin-page.controller.ts` uses for its list
 * endpoint).
 */
adminBlogRouter.get(
  '/',
  adminBlogController.listAdminBlogs,
);

/**
 * `POST /api/v1/admin/blogs`
 *
 * Create a new blog post as a DRAFT. The body carries `slug`,
 * `title`, `excerpt`, `coverImagePublicId`, author fields, `tags`,
 * `bodyMarkdown`, and the `seo` sub-object.
 *
 * The service validates slug format, non-emptiness of required
 * fields, and normalizes + validates tags. It translates the
 * E11000 duplicate-key error on `slug` into a 409 Conflict with
 * code `SLUG_TAKEN`.
 */
adminBlogRouter.post(
  '/',
  validateBody(createBlogBodySchema),
  adminBlogController.createAdminBlog,
);

// ---------------------------------------------------------------------
// Single-resource routes (PARAM -- declared after the collection)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/blogs/:id`
 *
 * Detail read for ANY post (draft or published). The response is
 * NOT redacted -- `updatedBy` carries the admin user ID of the last
 * editor, unlike the public read.
 */
adminBlogRouter.get(
  '/:id',
  validateParams(adminBlogIdParamSchema),
  adminBlogController.getAdminBlog,
);

/**
 * `PATCH /api/v1/admin/blogs/:id`
 *
 * Partial update of a blog post's CONTENT fields (title, excerpt,
 * cover, author fields, tags, bodyMarkdown, seo). Does NOT touch
 * slug, status, or publishedAt -- those have their own endpoints.
 *
 * An empty body `{}` passes the schema but is rejected by the
 * service with `EMPTY_PATCH` (400). See the controller's JSDoc for
 * why the emptiness check is a service concern, not a schema one.
 *
 * The three three-state fields (`coverImagePublicId`, `authorBio`,
 * `authorAvatarPublicId`) accept `null` to clear; the schema
 * validates the composition (`.nullable()` applied after the string
 * constraints), and the service's patch builder uses `!== undefined`
 * checks to preserve the "leave untouched" semantics for absent
 * keys.
 */
adminBlogRouter.patch(
  '/:id',
  validateParams(adminBlogIdParamSchema),
  validateBody(updateBlogBodySchema),
  adminBlogController.updateAdminBlog,
);

/**
 * `POST /api/v1/admin/blogs/:id/publish`
 *
 * Transition a post from any status to `'published'`. Idempotent
 * with respect to `publishedAt`. No request body -- the `:id` is
 * the entire input.
 */
adminBlogRouter.post(
  '/:id/publish',
  validateParams(adminBlogIdParamSchema),
  adminBlogController.publishAdminBlog,
);

/**
 * `POST /api/v1/admin/blogs/:id/unpublish`
 *
 * Transition a post back to `'draft'`. Clears `publishedAt`. No
 * request body.
 */
adminBlogRouter.post(
  '/:id/unpublish',
  validateParams(adminBlogIdParamSchema),
  adminBlogController.unpublishAdminBlog,
);

/**
 * `POST /api/v1/admin/blogs/:id/rename`
 *
 * Change a blog post's slug. The ONLY endpoint that mutates `slug`
 * after insert. Body is `{ slug: string }`.
 *
 * The service validates the new slug's format and translates the
 * E11000 duplicate-key error into a 409 Conflict with code
 * `SLUG_TAKEN` (the slug is already occupied by another post).
 */
adminBlogRouter.post(
  '/:id/rename',
  validateParams(adminBlogIdParamSchema),
  validateBody(renameBlogSlugBodySchema),
  adminBlogController.renameAdminBlogSlug,
);

/**
 * `DELETE /api/v1/admin/blogs/:id`
 *
 * Hard delete. Returns 200 with `data: null` -- the codebase rule is
 * "204 No Content is NOT USED"; every response carries the success
 * envelope. No request body.
 */
adminBlogRouter.delete(
  '/:id',
  validateParams(adminBlogIdParamSchema),
  adminBlogController.deleteAdminBlog,
);