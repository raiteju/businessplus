/**
 * @businessplus/api -- public homepage-config routes
 *
 * Express router exposing the SINGLE public read of the
 * homepage-config singleton. One route, no middleware chain, no
 * router-level gate.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/homepage-config` in
 *   `routes/index.ts`:
 *
 *     routes.use('/homepage-config', homepageConfigRouter);
 *
 *   Final URL layout:
 *
 *     GET    /api/v1/homepage-config
 *
 *   The ADMIN sibling (`adminHomepageConfigRouter`) remains mounted
 *   at `/api/v1/admin/homepage-config` and keeps its full
 *   `authenticate + authorize('admin')` gate.
 *
 * ---------------------------------------------------------------------
 * WHY THIS ROUTER EXISTS -- THE 401 BUG
 * ---------------------------------------------------------------------
 *
 *   The admin router's `router.use(authenticate)` applies to every
 *   route on that router, GET included. The public homepage called
 *   the admin GET, so anonymous visitors received a 401 and signed-in
 *   customers received a 403. The homepage was only ever verified
 *   from a signed-in admin tab, so the bug shipped silently with the
 *   v36 slice.
 *
 *   The fix is the SAME SPLIT the Content CMS uses:
 *
 *     pageRouter               at /pages               -- PUBLIC read
 *     adminPageRouter          at /admin/pages         -- ADMIN CRUD
 *
 *     homepageConfigRouter     at /homepage-config     -- PUBLIC read
 *     adminHomepageConfigRouter at /admin/homepage-config -- ADMIN CRUD
 *
 *   See `page.routes.ts` for the original precedent. The security
 *   boundary stays greppable: everything under `/admin/*` is
 *   admin-only, and this router is the single public read of the
 *   same data.
 *
 * ---------------------------------------------------------------------
 * WHY ONLY ONE ROUTE
 * ---------------------------------------------------------------------
 *
 *   The resource is a singleton. There is no list, no `:id`, no
 *   DELETE, and no PATCH on this surface -- those belong to the admin
 *   router. The public read is the only verb a public visitor needs.
 *
 *   The admin surface's PATCH is NOT exposed here. A public PATCH
 *   would let anyone rewrite the marketing copy of the homepage
 *   without authenticating. The public surface is READ-ONLY by
 *   construction: one route, one verb, one handler.
 *
 * ---------------------------------------------------------------------
 * WHY NO MIDDLEWARE
 * ---------------------------------------------------------------------
 *
 *   No `authenticate` -- see "WHY THIS ROUTER EXISTS".
 *
 *   No `authorize` -- same.
 *
 *   No `requireWritablePlatform` -- this is a read. Reads are never
 *   gated by maintenance mode; the platform being in maintenance
 *   means writes stop, not that the site goes dark.
 *
 *   No `validateParams` / `validateQuery` / `validateBody` -- the
 *   route carries no path params, no query string, and no body. The
 *   resource is addressed by URL alone.
 *
 *   No `geoContext` -- it is already mounted globally at the
 *   `/api/v1` prefix in `routes/index.ts`. The handler does not read
 *   `req.geo` (the config has no city-scoped fields), so even if the
 *   middleware ran it would be a no-op for this route. Mounting it
 *   again here would duplicate a JWT verify and a geo lookup for
 *   zero benefit. Same rule as every other feature router.
 *
 *   The result is a bare Express route: one path, one handler.
 *
 * ---------------------------------------------------------------------
 * WHY `Router()` WITHOUT `mergeParams`
 * ---------------------------------------------------------------------
 *
 *   This router is mounted at a bare prefix (`/homepage-config`) with
 *   no ancestor path params. `mergeParams: true` would be a no-op.
 *   Same as every other top-level feature router in the codebase.
 */

import { Router } from 'express';

import * as homepageConfigController from './homepage-config.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const homepageConfigRouter = Router();

// ---------------------------------------------------------------------
// Public read
//
// One route, one verb, one handler. See "WHY ONLY ONE ROUTE" and
// "WHY NO MIDDLEWARE" above for what is deliberately absent.
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/homepage-config`
 *
 * Return the singleton homepage-config document. Anonymous access.
 *
 * The same data the admin console edits, exposed without a token so
 * the marketing homepage renders for signed-out visitors.
 *
 * Response: `HomepageConfig` in the success envelope.
 *
 * Errors: 500 `HOMEPAGE_CONFIG_NOT_FOUND` when the seed script has
 *         not run. The code is a 500 on BOTH surfaces (public and
 *         admin) -- the singleton's absence is a boot-time invariant
 *         violation, not a runtime "resource was deleted" state.
 *         See `homepage-config.controller.ts` for the full reasoning.
 */
homepageConfigRouter.get(
  '/',
  homepageConfigController.getPublicHomepageConfigHandler,
);