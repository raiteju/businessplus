/**
 * @businessplus/api -- admin category routes
 *
 * Express router binding the admin-category handlers to their URLs.
 * Same discipline as every other feature router: named export,
 * `Router()` from express, middleware per route.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/admin/categories` in
 *   `routes/index.ts`:
 *
 *     routes.use('/admin/categories', adminCategoryRouter);
 *
 *   Final URL layout:
 *
 *     GET    /api/v1/admin/categories
 *     POST   /api/v1/admin/categories
 *     GET    /api/v1/admin/categories/:id
 *     PATCH  /api/v1/admin/categories/:id
 *     DELETE /api/v1/admin/categories/:id
 *
 * ---------------------------------------------------------------------
 * THE DELETE ROUTE -- HOW THIS SLICE DIVERGES FROM CITIES
 * ---------------------------------------------------------------------
 *
 *   The city slice has no DELETE; deactivation is its terminal
 *   operation. The category slice HAS a DELETE, because the semantic
 *   is different: a city is a market boundary with downstream data
 *   (users, providers, orders) hanging off it, while a category is
 *   pure taxonomy that can be removed if nothing references it.
 *
 *   The DELETE endpoint is guarded at the SERVICE layer by
 *   `CATEGORY_IN_USE` -- it refuses to delete when any service in the
 *   `services` collection still has this category as its parent. The
 *   route itself carries no guard: the check requires a count query
 *   against a different collection, which is a service-layer
 *   concern, not a routing one.
 *
 *   Soft-hide is `PATCH { isActive: false }` -- same toggle every
 *   other admin slice offers. DELETE is the destructive path and is
 *   deliberately narrower in what it permits.
 *
 * ---------------------------------------------------------------------
 * NO STATIC-VS-PARAM ORDERING CONSTRAINT THIS SLICE
 * ---------------------------------------------------------------------
 *
 *   Same situation as `admin-city.routes.ts`: the routes are either
 *   collection paths (`GET /`, `POST /`) or `/:id` paths. No static
 *   single-segment route competes with `/:id`.
 *
 *   The collection routes are STILL declared before the param routes,
 *   matching the country and city routers. Not because this slice
 *   needs it -- because keeping the three admin route files
 *   structurally identical means a future contributor scanning any
 *   of them sees the same shape, and adding a static route later is
 *   a one-line insert ABOVE `/:id` rather than a reorganization.
 *
 *   Future static single-segment routes MUST be declared ABOVE
 *   `/:id`. Same rule as the country and city routers.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   Categories are editorial content. Every endpoint reads or
 *   mutates the taxonomy that shapes what customers see in the
 *   catalog. The gate is applied uniformly at the router level,
 *   ONCE, not per-route. Matches the country and city routers.
 *
 * ---------------------------------------------------------------------
 * NO `requireWritablePlatform` GUARD
 * ---------------------------------------------------------------------
 *
 *   Some admin surfaces mount a `requireWritablePlatform` guard that
 *   rejects writes while the platform is in maintenance mode. This
 *   slice does NOT -- and neither does the city router, which is the
 *   reference for this pattern. The admin namespace keeps editing
 *   live during maintenance; the platform-config router is the one
 *   surface that MUST remain writable so an operator can leave
 *   maintenance mode. Mounting the guard on non-config admin routers
 *   would be a different posture than what the codebase already
 *   chose.
 *
 *   If a future slice decides admin writes should freeze during
 *   maintenance, it mounts the guard here in one line --
 *   `adminCategoryRouter.use(requireWritablePlatform)` -- after the
 *   auth chain and before the routes. The absence today is
 *   deliberate, not an oversight.
 *
 * ---------------------------------------------------------------------
 * WHY THE UPDATE ROUTE IS PATCH, NOT PUT
 * ---------------------------------------------------------------------
 *
 *   `PATCH /:id` is a partial update -- every field on the body is
 *   optional, and the service writes only the fields present. An
 *   empty body is a legal no-op: the service detects it and returns
 *   the current state WITHOUT bumping `updatedAt`.
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   This router is mounted directly at `/admin/categories` with no
 *   ancestor params. `mergeParams` would be a no-op. Same as the
 *   country and city routers.
 *
 * ---------------------------------------------------------------------
 * ERROR HANDLER DEPENDENCY
 * ---------------------------------------------------------------------
 *
 *   The three error codes this slice introduces are already mapped
 *   in `errorHandler.ts`:
 *
 *     404  CATEGORY_NOT_FOUND
 *     409  CATEGORY_SLUG_CONFLICT
 *     409  CATEGORY_IN_USE
 *
 *   This router does not translate codes; it lets every
 *   `AdminCategoryError` propagate unchanged to the error middleware.
 *
 *   The 422 VALIDATION_FAILED / PARAMS_VALIDATION_FAILED codes are
 *   raised by the `validate*` middlewares themselves, not by this
 *   slice -- they are the platform-wide validation shape.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import {
  validateBody,
  validateParams,
} from '../../shared/middleware/validate';

import * as adminCategoryController from './admin-category.controller';
import {
  adminCategoryIdParamSchema,
  createCategoryBodySchema,
  updateCategoryBodySchema,
} from './admin-category.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const adminCategoryRouter = Router();

// ---------------------------------------------------------------------
// Global middleware for this router
//
// Every route below inherits `authenticate + authorize('admin')`.
// Order matters: `authenticate` first (populates `req.user`), then
// `authorize('admin')`.
// ---------------------------------------------------------------------

adminCategoryRouter.use(authenticate);
adminCategoryRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Collection routes (STATIC -- declared before all param routes)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/categories`
 *
 * Every category (active and inactive), sorted by editorial `order`
 * ascending then `name` ascending as a stable tiebreaker. Each row is
 * decorated with `serviceCount` -- the admin list badge and the
 * delete-button guard's data source.
 *
 * No pagination, no query filters. Categories are a taxonomy, not a
 * queue -- see `admin-category.repository.ts` for the reasoning.
 */
adminCategoryRouter.get(
  '/',
  adminCategoryController.listAdminCategories,
);

/**
 * `POST /api/v1/admin/categories`
 *
 * Create a new category. Body validated by `createCategoryBodySchema`.
 *
 * `isActive` is deliberately absent from the body -- a newly created
 * category defaults to `true` at the service layer. An operator who
 * wants a draft creates it then flips via PATCH.
 */
adminCategoryRouter.post(
  '/',
  validateBody(createCategoryBodySchema),
  adminCategoryController.createAdminCategory,
);

// ---------------------------------------------------------------------
// Single-resource routes (PARAM -- declared after all statics)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/categories/:id`
 *
 * Detail read for any category, including its service count. The
 * `:id` is validated as a strict 24-hex ObjectId before the handler
 * runs -- a malformed id is a 422, not a CastError-driven 500.
 */
adminCategoryRouter.get(
  '/:id',
  validateParams(adminCategoryIdParamSchema),
  adminCategoryController.getAdminCategory,
);

/**
 * `PATCH /api/v1/admin/categories/:id`
 *
 * Partial update. Body validated by `updateCategoryBodySchema` --
 * every field is optional; an empty body is a legal no-op.
 *
 * `slug` is mutable and uniqueness is re-checked against OTHER
 * categories at the service layer. `metaTitle` / `metaDescription`
 * accept explicit `null` to clear.
 */
adminCategoryRouter.patch(
  '/:id',
  validateParams(adminCategoryIdParamSchema),
  validateBody(updateCategoryBodySchema),
  adminCategoryController.updateAdminCategory,
);

/**
 * `DELETE /api/v1/admin/categories/:id`
 *
 * Hard delete. Refused with 409 `CATEGORY_IN_USE` when any service in
 * the `services` collection still references this category.
 *
 * This is the destructive path -- `PATCH { isActive: false }` is the
 * soft-hide. See the file header for why this slice has a DELETE
 * while the city slice does not.
 */
adminCategoryRouter.delete(
  '/:id',
  validateParams(adminCategoryIdParamSchema),
  adminCategoryController.deleteAdminCategory,
);