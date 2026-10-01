/**
 * @businessplus/api -- admin city routes
 *
 * Express router binding the admin-city handlers to their URLs.
 * Same discipline as every other feature router: named export,
 * `Router()` from express, middleware per route.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/admin/cities` in
 *   `routes/index.ts`:
 *
 *     routes.use('/admin/cities', adminCityRouter);
 *
 *   Final URL layout:
 *
 *     GET    /api/v1/admin/cities
 *     POST   /api/v1/admin/cities
 *     GET    /api/v1/admin/cities/:id
 *     PATCH  /api/v1/admin/cities/:id
 *
 *   NO DELETE. Deactivation is the terminal operation.
 *
 * ---------------------------------------------------------------------
 * NO STATIC-VS-PARAM ORDERING CONSTRAINT THIS SLICE
 * ---------------------------------------------------------------------
 *
 *   The country slice's router carries a "STATIC BEFORE PARAM" note
 *   because `/picker` (GET) and `/enable` (POST) are single-segment
 *   static paths that would be swallowed by `/:id` if declared
 *   later. Express matches in REGISTRATION order, not by
 *   specificity -- the note there is load-bearing.
 *
 *   This slice has NO equivalent collision. The four routes are
 *   either collection paths (`GET /`, `POST /`) or `/:id` paths.
 *   No static single-segment route competes with `/:id`.
 *
 *   The collection routes are STILL declared before the param
 *   routes, in the same order the country slice uses. Not because
 *   this slice needs it -- because keeping the two admin route
 *   files structurally identical means a future contributor
 *   scanning either file sees the same shape, and adding a static
 *   route to this one later is a one-line insert ABOVE `/:id`
 *   rather than a reorganization.
 *
 *   Future static single-segment routes MUST be declared ABOVE
 *   `/:id`. Same rule as the country router.
 *
 * ---------------------------------------------------------------------
 * WHY THIS ROUTER IS IN `modules/admin/` (NOT `modules/geo/`)
 * ---------------------------------------------------------------------
 *
 *   `modules/geo/` owns the PUBLIC geo read surface. This router is
 *   the opposite -- every route is a write or an admin-only read.
 *   Same placement rationale as `admin-country.routes.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   Every endpoint reads or mutates the platform's geographic
 *   hierarchy. The gate is applied uniformly at the router level,
 *   ONCE, not per-route. Matches the country router.
 *
 * ---------------------------------------------------------------------
 * WHY THE UPDATE ROUTE IS PATCH, NOT PUT
 * ---------------------------------------------------------------------
 *
 *   `PATCH /:id` is a partial update -- every field on the body is
 *   optional, and the service writes only the fields present. An
 *   empty body is a legal no-op.
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   This router is mounted directly at `/admin/cities` with no
 *   ancestor params. `mergeParams` would be a no-op. Same as the
 *   country router.
 *
 * ---------------------------------------------------------------------
 * ERROR HANDLER DEPENDENCY
 * ---------------------------------------------------------------------
 *
 *   The five error codes this slice introduces need to be mapped to
 *   HTTP statuses by `errorHandler`:
 *
 *     404  CITY_NOT_FOUND
 *     400  CITY_COUNTRY_IMMUTABLE
 *     409  CITY_SLUG_CONFLICT
 *     404  PARENT_COUNTRY_NOT_FOUND
 *     400  PARENT_COUNTRY_NOT_ACTIVE
 *
 *   This router does not translate codes; it lets every
 *   `AdminCityError` propagate unchanged. If `errorHandler` does
 *   not know a code, its default behavior applies -- see the
 *   controller header's "TRACKED DEPENDENCY" note.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import {
  validateBody,
  validateParams,
} from '../../shared/middleware/validate';

import * as adminCityController from './admin-city.controller';
import {
  adminCityIdParamSchema,
  createCityBodySchema,
  updateCityBodySchema,
} from './admin-city.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const adminCityRouter = Router();

// ---------------------------------------------------------------------
// Global middleware for this router
//
// Every route below inherits `authenticate + authorize('admin')`.
// Order matters: `authenticate` first (populates `req.user`), then
// `authorize('admin')`.
// ---------------------------------------------------------------------

adminCityRouter.use(authenticate);
adminCityRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Collection routes (STATIC)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/cities`
 *
 * Paginated list of cities, sorted by `isActive` (active first)
 * then by `name` ascending.
 *
 * Two optional query filters, parsed in the controller:
 *   ?countryId=<ObjectId>   -- scope to one country
 *   ?isActive=true|false    -- three tabs
 */
adminCityRouter.get(
  '/',
  adminCityController.listAdminCities,
);

/**
 * `POST /api/v1/admin/cities`
 *
 * Create a new city under an active parent country. Body validated
 * by `createCityBodySchema`.
 */
adminCityRouter.post(
  '/',
  validateBody(createCityBodySchema),
  adminCityController.createAdminCity,
);

// ---------------------------------------------------------------------
// Single-resource routes (PARAM -- declared after all statics)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/cities/:id`
 *
 * Detail read for any city.
 */
adminCityRouter.get(
  '/:id',
  validateParams(adminCityIdParamSchema),
  adminCityController.getAdminCity,
);

/**
 * `PATCH /api/v1/admin/cities/:id`
 *
 * Update an existing city. Body validated by
 * `updateCityBodySchema` -- every field is optional; an empty body
 * is a legal no-op.
 */
adminCityRouter.patch(
  '/:id',
  validateParams(adminCityIdParamSchema),
  validateBody(updateCityBodySchema),
  adminCityController.updateAdminCity,
);