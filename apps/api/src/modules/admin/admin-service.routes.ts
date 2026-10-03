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
 *   Final URL layout (INCLUDING the sub-router):
 *
 *     GET    /api/v1/admin/services
 *     POST   /api/v1/admin/services
 *     GET    /api/v1/admin/services/:id
 *     PATCH  /api/v1/admin/services/:id
 *     DELETE /api/v1/admin/services/:id
 *
 *     GET    /api/v1/admin/services/:serviceId/areas
 *     GET    /api/v1/admin/services/:serviceId/areas/:areaId
 *     POST   /api/v1/admin/services/:serviceId/areas/:areaId/pause
 *     POST   /api/v1/admin/services/:serviceId/areas/:areaId/unpause
 *
 *   The last four are declared in `admin-service-area.routes.ts` and
 *   mounted here via `adminServiceRouter.use('/:serviceId/areas', ...)`.
 *   See "THE SERVICE-AREA SUB-ROUTER" below.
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
 * THE SERVICE-AREA SUB-ROUTER
 * ---------------------------------------------------------------------
 *
 *   The four `/areas/*` endpoints live in a separate router file
 *   (`admin-service-area.routes.ts`) and are mounted as a
 *   sub-router:
 *
 *     adminServiceRouter.use('/:serviceId/areas', adminServiceAreaRouter);
 *
 *   WHY A SUB-ROUTER:
 *
 *     1. THE MOUNT PATH CARRIES A PARAM. `:serviceId` is a route
 *        PREFIX for four endpoints. Express's nested-resource
 *        pattern is `parentRouter.use('/:parentId/child', childRouter)`
 *        -- the parent router matches the prefix once and merges
 *        the param into the child's `req.params` (with
 *        `mergeParams: true` on the child -- see below). The
 *        alternative -- declaring `/:serviceId/areas/*` on every
 *        route -- would repeat the prefix four times and go stale
 *        the moment the mount path changes.
 *
 *     2. FILE SIZE. This router already declares five routes.
 *        Adding four more would push it past the readability
 *        ceiling the sibling admin routers maintain.
 *
 *   WHY `mergeParams: true` IS ON THE CHILD, NOT THE PARENT:
 *
 *     `mergeParams` merges the parent's matched params into the
 *     child's `req.params`. The CHILD is the one that needs the
 *     merge -- it's the router whose handlers read `req.params.serviceId`.
 *     The parent has no ancestors of its own, so `mergeParams` there
 *     would be a no-op (same reasoning this file's own "WHY NO
 *     `Router({ mergeParams: true })`" section below documents).
 *
 *   THE ORDERING: DECLARED AFTER COLLECTION, BEFORE SINGLE-RESOURCE.
 *
 *     Express matches in registration order. The sub-router mount
 *     (`router.use('/:serviceId/areas', ...)`) matches by PREFIX
 *     -- any path starting with `/:serviceId/areas`. The
 *     single-resource routes (`GET /:id`, `PATCH /:id`,
 *     `DELETE /:id`) match a SINGLE SEGMENT -- `/:id` matches
 *     `/abc123` but NOT `/abc123/areas`.
 *
 *     The two patterns cannot collide today because Express
 *     distinguishes them by segment count. The mount is placed
 *     AFTER the collection routes (which have no params) and
 *     BEFORE the single-resource routes (which have one param) to
 *     preserve the "more specific path first" discipline the
 *     country and city routers follow, and to keep the natural
 *     collection → nested-collection → resource grouping.
 *
 *     A future contributor adding a route like
 *     `GET /:id/something` would need to place it ABOVE the
 *     sub-router mount, or the sub-router's prefix match would
 *     shadow it. Documented here so that trap is not discovered
 *     the hard way.
 *
 * ---------------------------------------------------------------------
 * NO STATIC-VS-PARAM ORDERING CONSTRAINT THIS SLICE
 * ---------------------------------------------------------------------
 *
 *   Same situation as the country, city, and category routers: the
 *   routes are either collection paths (`GET /`, `POST /`) or
 *   `/:id` paths (plus the sub-router mount above). No static
 *   single-segment route competes with `/:id`.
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
 *   per-route. Matches every sibling admin router -- INCLUDING the
 *   sub-router, which inherits this gate because it is mounted
 *   UNDER this router (Express applies the parent's router-level
 *   middleware to every request the sub-router handles).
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
 *   The sub-router inherits this absence -- it does not mount the
 *   guard either.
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
 * WHY NO `Router({ mergeParams: true })` ON THIS ROUTER
 * ---------------------------------------------------------------------
 *
 *   This router is mounted directly at `/admin/services` with no
 *   ancestor params. `mergeParams` would be a no-op. Same as every
 *   sibling admin router.
 *
 *   NOTE ON THE SUB-ROUTER: the SUB-router (mounted at
 *   `/:serviceId/areas`) DOES use `mergeParams: true`, because it
 *   has an ancestor param to merge. See "THE SERVICE-AREA
 *   SUB-ROUTER" above and `admin-service-area.routes.ts`'s own
 *   header for the sub-router's version of this note.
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
 *   The sub-router adds one more code:
 *
 *     404  SERVICE_AREA_NOT_FOUND
 *
 *   This router does not translate codes; it lets every
 *   `AdminServiceError` or `AdminServiceAreaError` propagate
 *   unchanged to the error middleware.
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

import { adminServiceAreaRouter } from './admin-service-area.routes';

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
//
// The sub-router mounted further down inherits BOTH gates because
// Express applies router-level middleware to every request the
// sub-router handles.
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
 * taxonomy (dozens, not thousands) -- see
 * `admin-service.repository.ts` for the sizing reasoning.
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
 * Side effects:
 *   - A ServiceArea row is auto-fanned-out for every ACTIVE city.
 *   - The `mediaPublicIds` array is stored verbatim (assets must
 *     already exist in the media registry).
 *
 * The operator does not pick cities on create; hiding a service in
 * a specific city is a pause action on the detail page (see the
 * sub-router below).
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
// Service-area sub-router
//
// Mounted at `/:serviceId/areas`. The sub-router declares the four
// `/areas/*` endpoints; `mergeParams: true` on the sub-router pulls
// `:serviceId` down into its handlers' `req.params`.
//
// See "THE SERVICE-AREA SUB-ROUTER" in the file header for the
// placement rationale and the collision-avoidance discipline.
// ---------------------------------------------------------------------

adminServiceRouter.use('/:serviceId/areas', adminServiceAreaRouter);

// ---------------------------------------------------------------------
// Single-resource routes (PARAM -- declared after all statics and
// the sub-router mount)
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