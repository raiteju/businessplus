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
 *     POST   /api/v1/admin/countries
 *     GET    /api/v1/admin/countries/picker
 *     POST   /api/v1/admin/countries/enable
 *     GET    /api/v1/admin/countries/:id
 *     PATCH  /api/v1/admin/countries/:id
 *
 *   NO DELETE. Deactivation is the terminal operation.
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
 *     GET    /           (static -- collection list)
 *     POST   /           (static -- collection create)
 *     GET    /picker     (static -- MUST be before /:id)
 *     POST   /enable     (static -- MUST be before /:id)
 *     GET    /:id        (param  -- detail)
 *     PATCH  /:id        (param  -- update)
 *
 *   `/picker` and `/:id` are BOTH single-segment GET paths under
 *   the router's mount point. Express matches them in REGISTRATION
 *   order, not by specificity:
 *
 *     - Declaring `/picker` FIRST means a request for
 *       `/admin/countries/picker` lands in `listAdminCountryPicker`.
 *
 *     - Declaring `/picker` AFTER `/:id` would make that same
 *       request land in `getAdminCountry` with `id === 'picker'`,
 *       and the param validator would reject 'picker' as a
 *       malformed ObjectId with a 400.
 *
 *   `/enable` is POST, and there is no POST /:id route -- but the
 *   static-before-param discipline applies regardless. Keeping the
 *   two static paths above `/:id` means a future `POST /:id/...`
 *   cannot accidentally shadow `/enable`, and it makes the
 *   ordering rule visible to a reader scanning the file.
 *
 *   Future static single-segment routes MUST also be declared ABOVE
 *   `/:id`. Same rule, same reason.
 *
 * ---------------------------------------------------------------------
 * WHY THIS ROUTER IS IN `modules/admin/` (NOT `modules/geo/`)
 * ---------------------------------------------------------------------
 *
 *   `modules/geo/` owns the PUBLIC geo read surface. This router is
 *   the opposite -- every route is a write or an admin-only read.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   Every endpoint reads or mutates the platform's geographic
 *   hierarchy. The gate is applied uniformly at the router level,
 *   ONCE, not per-route.
 *
 * ---------------------------------------------------------------------
 * WHY THE UPDATE ROUTE IS PATCH, NOT PUT
 * ---------------------------------------------------------------------
 *
 *   `PATCH /:id` is a partial update -- every field on the body is
 *   optional, and the service writes only the fields present.
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   This router is mounted directly at `/admin/countries` with no
 *   ancestor params. `mergeParams` would be a no-op.
 *
 * ---------------------------------------------------------------------
 * ERROR HANDLER DEPENDENCY
 * ---------------------------------------------------------------------
 *
 *   The seven error codes this slice introduces need to be mapped to
 *   HTTP statuses by `errorHandler`:
 *
 *     404  COUNTRY_NOT_FOUND
 *     400  COUNTRY_CODE_IMMUTABLE
 *     409  COUNTRY_CODE_CONFLICT
 *     409  COUNTRY_SLUG_CONFLICT
 *     400  COUNTRY_NOT_IN_ISO_LIST          (enable only)
 *     400  COUNTRY_CURRENCY_UNSUPPORTED     (enable only)
 *     400  COUNTRY_ALREADY_ACTIVE           (enable only)
 *
 *   This router does not translate codes; it lets every
 *   `AdminCountryError` propagate unchanged.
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
  enableCountryBodySchema,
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
// `authorize('admin')`.
// ---------------------------------------------------------------------

adminCountryRouter.use(authenticate);
adminCountryRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Collection routes (STATIC)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/countries`
 *
 * Paginated list of ALL countries, sorted by `isActive` (active
 * first) then by `name` ascending.
 */
adminCountryRouter.get(
  '/',
  adminCountryController.listAdminCountries,
);

/**
 * `POST /api/v1/admin/countries`
 *
 * Create a new country. Body validated by
 * `createCountryBodySchema`.
 */
adminCountryRouter.post(
  '/',
  validateBody(createCountryBodySchema),
  adminCountryController.createAdminCountry,
);

// ---------------------------------------------------------------------
// Enable-picker routes (STATIC -- MUST be declared before /:id)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/countries/picker`
 *
 * Returns the enable-picker catalog: every ISO country that is NOT
 * currently active, each annotated with a `currencySupported` flag.
 * Used by the `/admin/countries/new` picker screen.
 *
 * CRITICAL ORDERING: this route MUST be declared BEFORE the `/:id`
 * detail route below. See the file header "ROUTE ORDERING".
 */
adminCountryRouter.get(
  '/picker',
  adminCountryController.listAdminCountryPicker,
);

/**
 * `POST /api/v1/admin/countries/enable`
 *
 * The unified "turn this country on" action. Body validated by
 * `enableCountryBodySchema`.
 *
 * The service handles both cases transparently -- creating the
 * country if it is not yet in the DB, or activating it if it is.
 *
 * CRITICAL ORDERING: this route MUST be declared BEFORE the `/:id`
 * routes below.
 */
adminCountryRouter.post(
  '/enable',
  validateBody(enableCountryBodySchema),
  adminCountryController.enableAdminCountry,
);

// ---------------------------------------------------------------------
// Single-resource routes (PARAM -- declared after all statics)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/countries/:id`
 *
 * Detail read for any country.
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
 */
adminCountryRouter.patch(
  '/:id',
  validateParams(adminCountryIdParamSchema),
  validateBody(updateCountryBodySchema),
  adminCountryController.updateAdminCountry,
);