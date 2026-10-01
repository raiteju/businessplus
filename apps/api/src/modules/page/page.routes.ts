/**
 * @businessplus/api -- page routes (PUBLIC)
 *
 * Express router binding the PUBLIC page handlers to their URLs.
 * Same discipline as every other feature router: named export,
 * `Router()` from express, middleware per route.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/pages` in `routes/index.ts`:
 *
 *     routes.use('/pages', pageRouter);
 *
 *   Final URL layout:
 *
 *     GET  /api/v1/pages/:slug    (PUBLIC)
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY ONE ROUTE, ONE MIDDLEWARE, NO AUTH
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The public CMS surface is deliberately minimal. See
 *   `page.controller.ts` "WHY ONLY ONE ENDPOINT HERE" for the full
 *   reasoning. Short version: the frontend catch-all route
 *   (`app/(marketing)/[...slug]/page.tsx`) renders any published
 *   page by fetching exactly one thing -- the page whose slug
 *   matches the URL. No public list, no public search, no public
 *   feed exists because no caller needs one.
 *
 *   The single route is PUBLIC -- no `authenticate`, no
 *   `authorize(...)`. These pages (Terms, Privacy, About, FAQ,
 *   Help) must be readable by anonymous visitors, search engine
 *   crawlers, and social share fetchers. See the controller's
 *   header "WHY THE READ IS UNGATED" for the full reasoning.
 *
 *   The middleware chain is therefore:
 *
 *     validateParams(pageSlugParamSchema)  ->  handler
 *
 *   The one validator exists to reject obviously malformed inputs
 *   (empty slug, slug longer than 200 chars) before they reach the
 *   DB query planner. It is NOT the slug FORMAT policy -- see the
 *   controller's `pageSlugParamSchema` JSDoc for why the read path
 *   does not enforce write-time format rules.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THE ADMIN ROUTES ARE A SEPARATE ROUTER (NOT ON THIS ONE)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The admin CRUD surface (list, detail, create, update, publish,
 *   unpublish, rename, delete) is NOT on this router. It lives in
 *   a sibling module:
 *
 *     apps/api/src/modules/admin/admin-page.routes.ts
 *     apps/api/src/modules/admin/admin-page.controller.ts
 *
 *   mounted at `/api/v1/admin/pages` in `routes/index.ts`.
 *
 *   The split mirrors the codebase's existing convention for
 *   admin-namespaced endpoints (`matching.admin.routes.ts` lives
 *   under `modules/admin/`, mounted at `/admin/matching`). Two
 *   benefits:
 *
 *     1. GREPPABLE SECURITY BOUNDARY. Every handler in this file is
 *        public by definition. Every handler in the admin file is
 *        behind `authenticate + authorize('admin')`. A reviewer can
 *        verify the security posture of each surface by reading one
 *        file, not by scanning every route declaration.
 *
 *     2. INDEPENDENT MIDDLEWARE CHAINS. This router has no auth
 *        middleware; the admin router is entirely behind auth. Mixing
 *        them on one router (like `payment.routes.ts` does for its
 *        mixed public/authenticated surface) would work but would
 *        require every reader to check each route's chain to know
 *        its posture. Two files, two postures, no ambiguity.
 *
 *   The `payment.routes.ts` precedent (mixed postures on one prefix)
 *   is correct for THAT feature because all of its endpoints share a
 *   single URL prefix (`/payments`) and cannot be cleanly split by
 *   audience. Pages CAN be cleanly split -- public pages are read
 *   by anyone; admin pages are managed by admins -- so the split is
 *   the right call here.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ROUTE ORDERING -- STATIC BEFORE PARAM
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The rule (see handoff §20): static paths MUST be declared before
 *   any `/:param` route that would otherwise swallow them.
 *
 *   This file has only ONE route:
 *
 *     GET  /:slug     (param)
 *
 *   There is no static route to order it against. The discipline is
 *   documented here for the future case: if a static endpoint is
 *   ever added to this router (e.g. `GET /sitemap` returning a list
 *   of published slugs for a sitemap.xml generator), it MUST be
 *   declared BEFORE `/:slug` -- otherwise `/pages/sitemap` would be
 *   swallowed by the param route and the handler for `/:slug` would
 *   receive `slug === 'sitemap'`.
 *
 *   The `payment.routes.ts` precedent (`/orders` before
 *   `/orders/:id`, `/catalog` before any future `/catalog/:code`)
 *   establishes this pattern across the codebase.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY NO `Router({ mergeParams: true })`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The codebase rule: nested sub-routers whose handlers need to
 *   read params declared on the PARENT route must use
 *   `Router({ mergeParams: true })`. Examples in this codebase:
 *   `quotation-provider.routes.ts`, `matching-lead.routes.ts` --
 *   they read `:qrId`, `:itemId` etc. declared by an ancestor
 *   router.
 *
 *   This router is mounted directly at `/pages` with no ancestor
 *   params. `req.params.slug` is declared entirely by the route on
 *   THIS router. `mergeParams` would be a no-op.
 *
 *   Adding it speculatively (on the theory that it might be needed
 *   later) would be misleading -- a future reader would reasonably
 *   assume there is an ancestor param to merge, and spend time
 *   looking for one. Add it when a nested mount requires it, not
 *   before.
 */

import { Router } from 'express';

import { validateParams } from '../../shared/middleware/validate';

import * as pageController from './page.controller';
import { pageSlugParamSchema } from './page.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const pageRouter = Router();

// ---------------------------------------------------------------------
// Public read
// ---------------------------------------------------------------------
//
// The ONLY public endpoint this module exposes. Public by design --
// no `authenticate`, no `authorize(...)`. See the file header "WHY
// ONE ROUTE, ONE MIDDLEWARE, NO AUTH".
//
// The chain: validateParams -> handler. The validator rejects
// obviously malformed inputs (empty slug, over-length) before they
// reach the DB; the handler delegates to the service, which returns
// `null` for both "no page at this slug" and "page exists but is a
// draft", and the controller maps both cases to a single 404.
//
// The route uses Express's `:slug` param. Nested slugs like
// `legal/terms` arrive here URL-encoded as `legal%2Fterms` and are
// decoded by Express back to `legal/terms` before the handler runs.
// See the controller's header "WHY THE SLUG IS URL-ENCODED IN THE
// WIRE PATH" for the full rationale and the frontend's matching
// encode responsibility.

pageRouter.get(
  '/:slug',
  validateParams(pageSlugParamSchema),
  pageController.getPageBySlug,
);