/**
 * @businessplus/api -- admin service routes
 *
 * Express router binding the admin-service handlers to their URLs.
 * Same discipline as every other feature router: named export,
 * `Router()` from express, middleware per route.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/admin/services` in
 *   `routes/index.ts`:
 *
 *     routes.use('/admin/services', adminServiceRouter);
 *
 *   Final URL layout:
 *
 *     GET    /api/v1/admin/services
 *     POST   /api/v1/admin/services
 *     GET    /api/v1/admin/services/:id
 *     PATCH  /api/v1/admin/services/:id
 *     DELETE /api/v1/admin/services/:id
 *
 * ---------------------------------------------------------------------
 * THE DELETE ROUTE
 * ---------------------------------------------------------------------
 *
 *   Like the category router and unlike the country / city routers,
 *   this slice HAS a DELETE endpoint. A service is a leaf resource --
 *   nothing else references it structurally (QuoteRequestItem and
 *   CartItem hold SNAPSHOTS, not hard FKs). Deleting a service is
 *   therefore safe once its own subordinate rows are cascaded:
 *
 *     - The SERVICE layer cascades `ServiceArea` rows before deleting
 *       the service itself (see "THE DELETE CASCADE -- ORDER MATTERS"
 *       in `admin-service.service.ts`).
 *
 *     - There is NO `SERVICE_IN_USE` equivalent of
 *       `CATEGORY_IN_USE`, because nothing downstream structurally
 *       references a service. Snapshots are the point -- they survive
 *       the deletion.
 *
 *   Soft-hide is `PATCH { isActive: false }`. DELETE is the
 *   destructive path.
 *
 * ---------------------------------------------------------------------
 * NO STATIC-VS-PARAM ORDERING CONSTRAINT THIS SLICE
 * ---------------------------------------------------------------------
 *
 *   Same situation as the country, city, and category routers: the
 *   routes are either collection paths (`GET /`, `POST /`) or
 *   `/:id` paths. No static single-segment route competes with
 *   `/:id`.
 *
 *   The collection routes are STILL declared before the param
 *   routes, matching every sibling admin router. Not because this
 *   slice needs it -- because keeping the admin route files
 *   structurally identical means a future contributor scanning any
 *   of them sees the same shape, and adding a static route later is
 *   a one-line insert ABOVE `/:id` rather than a reorganization.
 *
 *   Future static single-segment routes MUST be declared ABOVE
 *   `/:id`. Same rule as every other admin router.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   Services are the customer-facing catalog. Every endpoint reads
 *   or mutates the taxonomy that shapes what customers see. The
 *   gate is applied uniformly at the router level, ONCE, not
 *   per-route. Matches every sibling admin router.
 *
 * ---------------------------------------------------------------------
 * NO `requireWritablePlatform` GUARD
 * ---------------------------------------------------------------------
 *
 *   Same posture as the category router (and the country, city,
 *   pricing, media, and moderation routers): this slice does NOT
 *   mount a maintenance-mode guard. The admin namespace keeps
 *   editing live during maintenance; the platform-config router is
 *   the one surface that MUST remain writable so an operator can
 *   leave maintenance mode, and mounting the guard only on non-
 *   config admin routers would be a different posture than what the
 *   codebase already chose.
 *
 *   If a future decision freezes admin writes during maintenance,
 *   it mounts here in one line -- `adminServiceRouter.use(
 *   requireWritablePlatform)` -- after the auth chain and before
 *   the routes. The absence today is deliberate.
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
 *   This router is mounted directly at `/admin/services` with no
 *   ancestor params. `mergeParams` would be a no-op. Same as every
 *   sibling admin router.
 *
 * ---------------------------------------------------------------------
 * ERROR HANDLER DEPENDENCY
 * ---------------------------------------------------------------------
 *
 *   The four error codes this slice introduces are mapped in
 *   `errorHandler.ts`:
 *
 *     404  SERVICE_NOT_FOUND
 *     409  SERVICE_SLUG_CONFLICT
 *     404  SERVICE_CATEGORY_NOT_FOUND
 *     400  SERVICE_CATEGORY_INACTIVE
 *
 *   This router does not translate codes; it lets every
 *   `AdminServiceError` propagate unchanged to the error middleware.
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

import * as adminServiceController from './admin-service.controller';
import {
  adminServiceIdParamSchema,
  createServiceBodySchema,
  updateServiceBodySchema,
} from './admin-service.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const adminServiceRouter = Router();

// ---------------------------------------------------------------------
// Global middleware for this router
//
// Every route below inherits `authenticate + authorize('admin')`.
// Order matters: `authenticate` first (populates `req.user`), then
// `authorize('admin')`.
// ---------------------------------------------------------------------

adminServiceRouter.use(authenticate);
adminServiceRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Collection routes (STATIC -- declared before all param routes)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/services`
 *
 * Every service (active and inactive), sorted by editorial `order`
 * ascending then `name` ascending as a stable tiebreaker. Each row
 * is decorated with its denormalized category meta
 * (`categoryName`, `categorySlug`) and city counts
 * (`cityCount`, `pausedCityCount`).
 *
 * No pagination, no query filters. Services are bounded by the
 * taxonomy (dozens, not thousands) -- see `admin-service.repository.ts`
 * for the sizing reasoning.
 */
adminServiceRouter.get(
  '/',
  adminServiceController.listAdminServices,
);

/**
 * `POST /api/v1/admin/services`
 *
 * Create a new service. Body validated by `createServiceBodySchema`.
 *
 * Side effect: a ServiceArea row is auto-fanned-out for every ACTIVE
 * city. The operator does not pick cities on create; hiding a
 * service in a specific city is a pause action on the detail page
 * (a follow-up slice).
 *
 * `isActive` is deliberately absent from the body -- a new service
 * defaults to `true` at the service layer.
 */
adminServiceRouter.post(
  '/',
  validateBody(createServiceBodySchema),
  adminServiceController.createAdminService,
);

// ---------------------------------------------------------------------
// Single-resource routes (PARAM -- declared after all statics)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/services/:id`
 *
 * Detail read for any service, including its full body
 * (`description`, `formSchema`, `mediaPublicIds`, meta overrides)
 * and its denormalized city counts. The `:id` is validated as a
 * strict 24-hex ObjectId before the handler runs -- a malformed id
 * is a 422, not a CastError-driven 500.
 */
adminServiceRouter.get(
  '/:id',
  validateParams(adminServiceIdParamSchema),
  adminServiceController.getAdminService,
);

/**
 * `PATCH /api/v1/admin/services/:id`
 *
 * Partial update. Body validated by `updateServiceBodySchema` --
 * every field is optional; an empty body is a legal no-op.
 *
 * `slug` and `categoryId` are mutable and re-validated at the
 * service layer (`SERVICE_SLUG_CONFLICT` on a slug collision;
 * `SERVICE_CATEGORY_NOT_FOUND` on a missing new category). Note that
 * `SERVICE_CATEGORY_INACTIVE` is NOT thrown here -- a service under
 * a now-inactive category can be edited freely, so the operator is
 * not trapped.
 *
 * `startingPrice`, `metaTitle`, `metaDescription` accept explicit
 * `null` to clear. `mediaPublicIds` accepts three-state semantics
 * (absent / `[]` / non-empty array).
 */
adminServiceRouter.patch(
  '/:id',
  validateParams(adminServiceIdParamSchema),
  validateBody(updateServiceBodySchema),
  adminServiceController.updateAdminService,
);

/**
 * `DELETE /api/v1/admin/services/:id`
 *
 * Hard delete. Cascades ServiceArea rows BEFORE deleting the service
 * itself (see `admin-service.service.ts` "THE DELETE CASCADE --
 * ORDER MATTERS").
 *
 * This is the destructive path -- `PATCH { isActive: false }` is the
 * soft-hide. The DELETE endpoint has NO `SERVICE_IN_USE` guard
 * because nothing downstream holds a hard reference; downstream
 * collections snapshot the service at submission time and survive
 * the deletion by design.
 */
adminServiceRouter.delete(
  '/:id',
  validateParams(adminServiceIdParamSchema),
  adminServiceController.deleteAdminService,
);