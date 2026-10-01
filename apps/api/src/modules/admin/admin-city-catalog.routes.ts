/**
 * @businessplus/api -- admin city-catalog routes
 *
 * Express router binding the admin city-catalog search handler to
 * its URL. Same discipline as every other feature router: named
 * export, `Router()` from express, middleware applied at the router
 * level when the chain is uniform across routes.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/admin/city-catalog` in
 *   `routes/index.ts`:
 *
 *     routes.use('/admin/city-catalog', adminCityCatalogRouter);
 *
 *   Final URL layout:
 *
 *     GET /api/v1/admin/city-catalog?countryCode=NP&q=kat&limit=20
 *
 *   ONE endpoint. See "WHY ONE ROUTE" below.
 *
 * ---------------------------------------------------------------------
 * WHY ONE ROUTE
 * ---------------------------------------------------------------------
 *
 *   The catalog is REFERENCE DATA with no admin write path. An
 *   operator ADOPTS a catalog row by creating a City document (via
 *   `POST /admin/cities`) -- they never edit the catalog entry
 *   itself. There is no create, no update, no delete, no state
 *   transition, no detail fetch (the picker works from the search
 *   result alone).
 *
 *   Compare the four admin route files:
 *
 *     admin-country.routes     -- 6 routes
 *     admin-user.routes        -- 5 routes
 *     admin-provider.routes    -- 4 routes
 *     admin-city.routes        -- 4 routes
 *     admin-city-catalog.routes -- 1 route
 *
 *   One route is the complete surface. See
 *   `admin-city-catalog.repository.ts` "WHY THIS REPOSITORY HAS NO
 *   WRITE METHODS" and `admin-city-catalog.controller.ts` "WHY THIS
 *   IS THE SMALLEST CONTROLLER IN THE ADMIN CONSOLE" for the same
 *   reasoning at the other two layers.
 *
 * ---------------------------------------------------------------------
 * NO STATIC-VS-PARAM ORDERING CONSTRAINT
 * ---------------------------------------------------------------------
 *
 *   The country and city routers both carry a "STATIC BEFORE PARAM"
 *   note because they declare `/:id` routes that would swallow a
 *   static single-segment path declared later. This router has NO
 *   `/:id` route -- the catalog is searched, never fetched by id
 *   (the picker's result payload is self-contained; there is no
 *   `/admin/city-catalog/:id` detail page). No ordering constraint
 *   exists.
 *
 *   If a future slice ever adds `GET /admin/city-catalog/:id` (e.g.
 *   an "adopt from catalog" screen that resolves a single row by
 *   id), the static-vs-param rule applies and must be documented at
 *   that time. Until then, the single route's position in the file
 *   is irrelevant.
 *
 * ---------------------------------------------------------------------
 * WHY NO validateParams OR validateBody
 * ---------------------------------------------------------------------
 *
 *   Two validator middlewares exist in the codebase:
 *
 *     validateParams(schema)  -- for `/.../:id` route segments
 *     validateBody(schema)    -- for POST/PATCH request bodies
 *
 *   This router uses NEITHER:
 *
 *     - No `:id` segment means no `validateParams`.
 *     - No request body (the route is GET) means no `validateBody`.
 *
 *   Query-string validation (`countryCode`, `q`, `limit`) is
 *   handled INLINE in the controller, mirroring how the country
 *   list endpoint handles its own query params. See
 *   `admin-city-catalog.controller.ts` "WHY MISSING countryCode
 *   RETURNS AN EMPTY RESULT, NOT A 400" for the full reasoning and
 *   the tracked follow-up (a shared `validateQuery` middleware).
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   The catalog is a reference list -- but an admin-only one. A
 *   non-admin (customer, provider, unauthenticated) has no
 *   business calling this endpoint:
 *
 *     - The public geo picker reads from `GET /geo/cities`, NOT
 *       from the catalog. The catalog is the CANDIDATE pool;
 *       adopted cities are the visible markets.
 *
 *     - Exposing the full ~34k-row reference list to public callers
 *       would leak the platform's expansion roadmap (every country
 *       and city we COULD operate in) with no benefit to the user.
 *
 *   The gate is applied uniformly at the router level, ONCE, matching
 *   every other admin router.
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   This router is mounted directly at `/admin/city-catalog` with no
 *   ancestor params. `mergeParams` would be a no-op. Same as every
 *   other admin router.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';

import * as adminCityCatalogController from './admin-city-catalog.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const adminCityCatalogRouter = Router();

// ---------------------------------------------------------------------
// Global middleware for this router
//
// Every route below inherits `authenticate + authorize('admin')`.
// Order matters: `authenticate` first (populates `req.user`), then
// `authorize('admin')`.
// ---------------------------------------------------------------------

adminCityCatalogRouter.use(authenticate);
adminCityCatalogRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Search route
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/city-catalog`
 *
 * Search the reference city catalog, scoped to one country.
 *
 * Query parameters (parsed inline in the controller):
 *   countryCode (required) -- ISO 3166-1 alpha-2
 *   q           (optional) -- free-text substring match
 *   limit       (optional) -- clamped to [1, 50]; default 20
 *
 * A missing or malformed `countryCode` returns an empty result
 * rather than a 400 -- see the controller header for the full
 * reasoning.
 */
adminCityCatalogRouter.get(
  '/',
  adminCityCatalogController.searchAdminCityCatalog,
);