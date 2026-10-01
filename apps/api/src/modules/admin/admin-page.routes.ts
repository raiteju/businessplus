/**
 * @businessplus/api -- admin page routes (Content CMS, admin CRUD)
 *
 * Express router binding the ADMIN page handlers to their URLs.
 * Same discipline as every other feature router: named export,
 * `Router()` from express, middleware per route.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/admin/pages` in
 *   `routes/index.ts`:
 *
 *     routes.use('/admin/pages', adminPageRouter);
 *
 *   Final URL layout:
 *
 *     GET    /api/v1/admin/pages
 *     POST   /api/v1/admin/pages
 *     GET    /api/v1/admin/pages/:id
 *     PATCH  /api/v1/admin/pages/:id
 *     POST   /api/v1/admin/pages/:id/publish
 *     POST   /api/v1/admin/pages/:id/unpublish
 *     POST   /api/v1/admin/pages/:id/rename
 *     DELETE /api/v1/admin/pages/:id
 *
 * ---------------------------------------------------------------------
 * WHY THIS ROUTER IS IN `modules/admin/` (NOT `modules/page/`)
 * ---------------------------------------------------------------------
 *
 *   The PUBLIC page router lives in `modules/page/page.routes.ts`.
 *   This ADMIN page router lives in `modules/admin/` -- alongside
 *   `matching.admin.routes.ts` -- because that is where the
 *   codebase places every admin-namespaced concern.
 *
 *   The split is intentional, and it mirrors the matching slice's
 *   precedent exactly:
 *
 *     modules/matching/matching.controller.ts        (provider-facing)
 *     modules/admin/matching.admin.controller.ts     (admin-only)
 *
 *     modules/page/page.controller.ts                (public-facing)
 *     modules/admin/admin-page.controller.ts         (admin-only)  <- this file's sibling
 *
 *   Why the controller file is `admin-page.controller.ts` (with the
 *   `admin-` prefix) rather than `page.admin.controller.ts` (with
 *   the `.admin.` infix) is a naming inconsistency inherited from
 *   the matching slice -- `matching.admin.controller.ts` uses the
 *   infix because it was the first admin file, and the folder was
 *   later formalized with `admin-` prefixed names in mind. The two
 *   conventions coexist. Matching the folder-local pattern would be
 *   cleaner, but renaming the matching file is out of scope. This
 *   file follows the SIBLING it was written with
 *   (`admin-page.controller.ts`) -- same slice, same convention.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   Every endpoint in this router mutates or reads CMS content that
 *   is not yet public -- draft pages, unpublished content, the SEO
 *   metadata of a not-yet-released page. An anonymous visitor
 *   calling any of them must get a 401; a signed-in non-admin
 *   (customer or provider) must get a 403.
 *
 *   The gate is applied uniformly, on every route, with no
 *   exceptions. There is no "public read on this admin router"
 *   escape hatch -- the public read lives at `GET /pages/:slug` on
 *   the PUBLIC router (`page.routes.ts`). Two routers, two
 *   audiences, no shared surface.
 *
 *   The `authenticate` middleware populates `req.user` (which the
 *   controller reads via `requireAuth(req)`); the `authorize('admin')`
 *   middleware then rejects any user whose role is not `'admin'`
 *   BEFORE the handler runs. Neither middleware is optional.
 *
 *   Same posture as `matching.admin.routes.ts`, which is the
 *   canonical precedent for admin-namespaced routes in this
 *   codebase.
 *
 * ---------------------------------------------------------------------
 * ROUTE ORDERING -- STATIC BEFORE PARAM
 * ---------------------------------------------------------------------
 *
 *   The rule (see handoff §20): static paths MUST be declared before
 *   any `/:param` route that would otherwise swallow them.
 *
 *   In this file:
 *
 *     GET    /           (static -- list)
 *     POST   /           (static -- create)
 *     GET    /:id        (param -- detail)
 *     PATCH  /:id        (param -- update)
 *     POST   /:id/publish   (param + literal)
 *     POST   /:id/unpublish (param + literal)
 *     POST   /:id/rename    (param + literal)
 *     DELETE /:id        (param -- delete)
 *
 *   The static `/` and `/:id` routes do not collide today (the
 *   collection root vs. a single resource are different segment
 *   counts from Express's perspective). The ordering is discipline
 *   for the FUTURE case: if a route like `GET /count` or
 *   `GET /sitemap` is ever added to this router, it MUST be
 *   declared BEFORE `/:id`, or Express will route the request to
 *   the `getAdminPage` handler with `id === 'count'`, which the
 *   param validator (`adminPageIdParamSchema`) will reject with a
 *   400 -- a confusing error for what should be a valid route.
 *
 *   The `payment.routes.ts` precedent (`/orders` before
 *   `/orders/:id`, `/catalog` before any future `/catalog/:code`)
 *   establishes this pattern across the codebase.
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   The codebase rule: nested sub-routers whose handlers need to
 *   read params declared on the PARENT route must use
 *   `Router({ mergeParams: true })`.
 *
 *   This router is mounted directly at `/admin/pages` with no
 *   ancestor params. `req.params.id` is declared entirely by the
 *   route on THIS router. `mergeParams` would be a no-op.
 *
 *   Same reasoning as `page.routes.ts` -- see that file's header
 *   for the full "why not speculative" argument.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import {
  validateBody,
  validateParams,
} from '../../shared/middleware/validate';

import * as adminPageController from './admin-page.controller';
import {
  adminPageIdParamSchema,
  createPageBodySchema,
  renamePageSlugBodySchema,
  updatePageBodySchema,
} from './admin-page.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const adminPageRouter = Router();

// ---------------------------------------------------------------------
// Global middleware for this router
//
// Every route below inherits `authenticate + authorize('admin')`.
// Applying the gate ONCE here (rather than per-route) is both
// shorter and safer -- a future contributor adding a new route to
// this router cannot forget the gate, because there is no per-route
// gate to forget. This is the same posture `matching.admin.routes.ts`
// uses.
//
// The order matters: `authenticate` first (populates `req.user`),
// then `authorize('admin')` (rejects non-admins using the populated
// user). Reversing them would leave `authorize` with no user to
// inspect.
// ---------------------------------------------------------------------

adminPageRouter.use(authenticate);
adminPageRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Collection routes (STATIC -- declared before any `/:id` route)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/pages`
 *
 * Paginated list of ALL pages (draft and published). Query params:
 * `?page`, `?pageSize`, `?status` -- see the controller's JSDoc for
 * the exact parsing and clamping rules.
 *
 * No `validateParams` -- there are no path params. No `validateBody`
 * -- this is a GET. Query params are parsed inline in the handler
 * (same pattern `payment.controller.ts` uses for its list endpoint).
 */
adminPageRouter.get(
  '/',
  adminPageController.listAdminPages,
);

/**
 * `POST /api/v1/admin/pages`
 *
 * Create a new page as a DRAFT. `slug`, `title`, `subtitle`,
 * `bodyMarkdown`, and the `seo` sub-object are all in the body.
 *
 * The service validates slug format and emptiness, and translates
 * the E11000 duplicate-key error on `slug` into a 409 Conflict with
 * code `SLUG_TAKEN`.
 */
adminPageRouter.post(
  '/',
  validateBody(createPageBodySchema),
  adminPageController.createAdminPage,
);

// ---------------------------------------------------------------------
// Single-resource routes (PARAM -- declared after the collection)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/pages/:id`
 *
 * Detail read for ANY page (draft or published). The response is
 * NOT redacted -- `updatedBy` carries the admin user ID of the last
 * editor, unlike the public read.
 */
adminPageRouter.get(
  '/:id',
  validateParams(adminPageIdParamSchema),
  adminPageController.getAdminPage,
);

/**
 * `PATCH /api/v1/admin/pages/:id`
 *
 * Partial update of a page's CONTENT fields (title, subtitle,
 * bodyMarkdown, seo). Does NOT touch slug, status, or publishedAt --
 * those have their own endpoints.
 *
 * An empty body `{}` passes the schema but is rejected by the
 * service with `EMPTY_PATCH` (400). See the controller's JSDoc for
 * why the emptiness check is a service concern, not a schema one.
 */
adminPageRouter.patch(
  '/:id',
  validateParams(adminPageIdParamSchema),
  validateBody(updatePageBodySchema),
  adminPageController.updateAdminPage,
);

/**
 * `POST /api/v1/admin/pages/:id/publish`
 *
 * Transition a page from any status to `'published'`. Idempotent
 * with respect to `publishedAt`. No request body -- the `:id` is
 * the entire input.
 */
adminPageRouter.post(
  '/:id/publish',
  validateParams(adminPageIdParamSchema),
  adminPageController.publishAdminPage,
);

/**
 * `POST /api/v1/admin/pages/:id/unpublish`
 *
 * Transition a page back to `'draft'`. Clears `publishedAt`. No
 * request body.
 */
adminPageRouter.post(
  '/:id/unpublish',
  validateParams(adminPageIdParamSchema),
  adminPageController.unpublishAdminPage,
);

/**
 * `POST /api/v1/admin/pages/:id/rename`
 *
 * Change a page's slug. The ONLY endpoint that mutates `slug` after
 * insert. Body is `{ slug: string }`.
 *
 * The service validates the new slug's format and translates the
 * E11000 duplicate-key error into a 409 Conflict with code
 * `SLUG_TAKEN` (the slug is already occupied by another page).
 */
adminPageRouter.post(
  '/:id/rename',
  validateParams(adminPageIdParamSchema),
  validateBody(renamePageSlugBodySchema),
  adminPageController.renameAdminPageSlug,
);

/**
 * `DELETE /api/v1/admin/pages/:id`
 *
 * Hard delete. Returns 200 with `data: null` -- the codebase rule is
 * "204 No Content is NOT USED"; every response carries the success
 * envelope. No request body.
 */
adminPageRouter.delete(
  '/:id',
  validateParams(adminPageIdParamSchema),
  adminPageController.deleteAdminPage,
);