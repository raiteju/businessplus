/**
 * @businessplus/api -- admin country routes
 *
 * Express router binding the admin-country handlers to their URLs.
 * Same discipline as every other feature router: named export,
 * `Router()` from express, middleware per route.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/admin/countries` in
 *   `routes/index.ts`:
 *
 *     routes.use('/admin/countries', adminCountryRouter);
 *
 *   Final URL layout:
 *
 *     GET    /api/v1/admin/countries
 *     GET    /api/v1/admin/countries/codes
 *     GET    /api/v1/admin/countries/:id
 *     POST   /api/v1/admin/countries
 *     PATCH  /api/v1/admin/countries/:id
 *
 *   NO DELETE. See the controller header and the shared-types file
 *   header for why deactivation is the terminal operation.
 *
 * ---------------------------------------------------------------------
 * ROUTE ORDERING -- STATIC BEFORE PARAM (CRITICAL)
 * ---------------------------------------------------------------------
 *
 *   The rule (handoff §20): static paths MUST be declared before
 *   any `/:param` route that would otherwise swallow them.
 *
 *   In this file:
 *
 *     GET    /        (static -- collection list)
 *     POST   /        (static -- collection create)
 *     GET    /codes   (static -- codes-only list; MUST be before /:id)
 *     GET    /:id     (param  -- detail)
 *     PATCH  /:id     (param  -- update)
 *
 *   `/codes` and `/:id` are BOTH single-segment paths under the
 *   router's mount point. Express matches them in REGISTRATION
 *   order, not by specificity:
 *
 *     - Declaring `/codes` FIRST means a request for
 *       `/admin/countries/codes` lands in `listAdminCountryCodes`.
 *
 *     - Declaring `/codes` AFTER `/:id` would make that same
 *       request land in `getAdminCountry` with `id === 'codes'`.
 *       The param validator (`adminCountryIdParamSchema`) would
 *       then reject 'codes' as a malformed ObjectId with a 400 --
 *       a confusing error for what is actually a valid route.
 *
 *   The two collection routes (`/`) and the two resource-level
 *   routes (`/:id`) do not collide today. The `/codes` order
 *   matters and is enforced by the comment above that route, not
 *   by luck.
 *
 *   Future static single-segment routes (e.g. `/active`, `/by-slug`)
 *   MUST also be declared ABOVE `/:id`. Same rule, same reason.
 *
 * ---------------------------------------------------------------------
 * WHY THIS ROUTER IS IN `modules/admin/` (NOT `modules/geo/`)
 * ---------------------------------------------------------------------
 *
 *   `modules/geo/` owns the PUBLIC geo read surface. This router is
 *   the opposite -- every route is a write or an admin-only read.
 *   Different trust boundary, same folder as the other admin
 *   surfaces.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   Every endpoint reads or mutates the platform's geographic
 *   hierarchy. An anonymous visitor calling any of them must get a
 *   401; a signed-in non-admin must get a 403.
 *
 *   The gate is applied uniformly at the router level, ONCE, not
 *   per-route -- a future contributor adding a new endpoint cannot
 *   forget the gate, because there is no per-route gate to forget.
 *
 * ---------------------------------------------------------------------
 * WHY THE UPDATE ROUTE IS PATCH, NOT PUT
 * ---------------------------------------------------------------------
 *
 *   `PATCH /:id` is a partial update -- every field on the body is
 *   optional, and the service writes only the fields present. A
 *   `PUT /:id` would imply a full replacement. Same rule as the
 *   sibling admin routes.
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   This router is mounted directly at `/admin/countries` with no
 *   ancestor params. `req.params.id` is declared entirely by the
 *   routes on THIS router. `mergeParams` would be a no-op.
 *
 * ---------------------------------------------------------------------
 * ERROR HANDLER DEPENDENCY
 * ---------------------------------------------------------------------
 *
 *   The four error codes this slice introduces
 *   (`COUNTRY_NOT_FOUND`, `COUNTRY_CODE_IMMUTABLE`,
 *   `COUNTRY_CODE_CONFLICT`, `COUNTRY_SLUG_CONFLICT`) need to be
 *   mapped to HTTP statuses by `errorHandler`:
 *
 *     404  COUNTRY_NOT_FOUND
 *     400  COUNTRY_CODE_IMMUTABLE
 *     409  COUNTRY_CODE_CONFLICT
 *     409  COUNTRY_SLUG_CONFLICT
 *
 *   If `errorHandler` does not know a code, its default behavior
 *   applies. This router does not translate codes; it lets every
 *   `AdminCountryError` propagate unchanged, matching the sibling
 *   slices.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import {
  validateBody,
  validateParams,
} from '../../shared/middleware/validate';

import * as adminCountryController from './admin-country.controller';
import {
  adminCountryIdParamSchema,
  createCountryBodySchema,
  updateCountryBodySchema,
} from './admin-country.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const adminCountryRouter = Router();

// ---------------------------------------------------------------------
// Global middleware for this router
//
// Every route below inherits `authenticate + authorize('admin')`.
// Order matters: `authenticate` first (populates `req.user`), then
// `authorize('admin')` (rejects non-admins using the populated
// user). Reversing them would leave `authorize` with no user to
// inspect.
// ---------------------------------------------------------------------

adminCountryRouter.use(authenticate);
adminCountryRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Collection routes (STATIC -- declared before any `/:id` route)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/countries`
 *
 * Paginated list of ALL countries, sorted by `isActive` (active
 * first) then by `name` ascending. Query params: `?page`,
 * `?pageSize`, `?isActive` -- see the controller's
 * `listAdminCountries` JSDoc for the exact parsing and clamping
 * rules.
 *
 * No `validateParams` -- there are no path params. No
 * `validateBody` -- this is a GET. Query params are parsed inline
 * in the handler.
 */
adminCountryRouter.get(
  '/',
  adminCountryController.listAdminCountries,
);

/**
 * `POST /api/v1/admin/countries`
 *
 * Create a new country. Body validated by
 * `createCountryBodySchema`. The service enforces the two
 * uniqueness guards (`COUNTRY_CODE_CONFLICT`,
 * `COUNTRY_SLUG_CONFLICT`).
 */
adminCountryRouter.post(
  '/',
  validateBody(createCountryBodySchema),
  adminCountryController.createAdminCountry,
);

// ---------------------------------------------------------------------
// Codes-only route (STATIC -- MUST be declared before /:id)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/countries/codes`
 *
 * Returns every country `code` currently in the collection, used
 * by the admin enable-picker to filter the canonical ISO list down
 * to "countries not yet enabled".
 *
 * CRITICAL ORDERING: this route MUST be declared BEFORE the `/:id`
 * detail route below. Express matches single-segment paths in
 * registration order, not by specificity. If `/:id` came first, a
 * request for `/codes` would be routed to `getAdminCountry` with
 * `id === 'codes'`, and the param validator would reject it with a
 * 400. See the file header "ROUTE ORDERING".
 *
 * No path params, no query params, no body. The response is
 * `{ codes: [...] }`.
 */
adminCountryRouter.get(
  '/codes',
  adminCountryController.listAdminCountryCodes,
);

// ---------------------------------------------------------------------
// Single-resource routes (PARAM -- declared after all statics)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/countries/:id`
 *
 * Detail read for any country. Returns 404 with code
 * `COUNTRY_NOT_FOUND` when no country exists with the given id
 * (including malformed ObjectId).
 */
adminCountryRouter.get(
  '/:id',
  validateParams(adminCountryIdParamSchema),
  adminCountryController.getAdminCountry,
);

/**
 * `PATCH /api/v1/admin/countries/:id`
 *
 * Update an existing country. Body validated by
 * `updateCountryBodySchema` -- every field is optional; an empty
 * body is a legal no-op.
 *
 * The service enforces:
 *   - `COUNTRY_NOT_FOUND`      (404) -- no country with that id
 *   - `COUNTRY_CODE_IMMUTABLE` (400) -- body carries a differing code
 *   - `COUNTRY_SLUG_CONFLICT`  (409) -- new slug owned by another row
 */
adminCountryRouter.patch(
  '/:id',
  validateParams(adminCountryIdParamSchema),
  validateBody(updateCountryBodySchema),
  adminCountryController.updateAdminCountry,
);