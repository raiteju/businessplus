/**
 * @businessplus/api -- admin banner routes
 *
 * Express router binding the admin-banner handlers to their URLs.
 * Same discipline as every other feature router: named export,
 * `Router()` from express, middleware per route.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/admin/banners` in
 *   `routes/index.ts`:
 *
 *     routes.use('/admin/banners', adminBannerRouter);
 *
 *   Final URL layout:
 *
 *     GET    /api/v1/admin/banners
 *     POST   /api/v1/admin/banners
 *     GET    /api/v1/admin/banners/:id
 *     PATCH  /api/v1/admin/banners/:id
 *     DELETE /api/v1/admin/banners/:id
 *
 * ---------------------------------------------------------------------
 * ROUTE ORDERING -- COLLECTION BEFORE PARAM
 * ---------------------------------------------------------------------
 *
 *   The rule (handoff §20): static paths MUST be declared before any
 *   `/:param` route that would otherwise swallow them.
 *
 *   In this file:
 *
 *     GET    /      (static -- collection list)
 *     POST   /      (static -- collection create)
 *     GET    /:id   (param  -- detail)
 *     PATCH  /:id   (param  -- update)
 *     DELETE /:id   (param  -- delete)
 *
 *   There are no intermediate static sub-routes on the banner
 *   surface today (no `/picker`, no `/enable`, no `/activate`). The
 *   `isActive` toggle is a plain PATCH body field, not a verb -- so
 *   the router has no static-before-param collision to avoid beyond
 *   the collection-vs-param boundary.
 *
 *   The discipline still applies for future additions: if a future
 *   slice adds `GET /some-static-name`, it MUST be declared ABOVE
 *   `GET /:id`. Same rule, same reason.
 *
 * ---------------------------------------------------------------------
 * WHY THIS ROUTER IS IN `modules/admin/` (NOT `modules/catalog/`)
 * ---------------------------------------------------------------------
 *
 *   `modules/catalog/` owns the PUBLIC banner read surface
 *   (`GET /catalog/banners/:slot`, which resolves the currently-
 *   winning banner for a slot and city). This router is the
 *   opposite -- every route is a write or an admin-only read. Same
 *   split as `admin-page.routes.ts` (admin) vs `page.routes.ts`
 *   (public), and `admin-media.routes.ts` (admin) vs
 *   `upload.routes.ts` (user-scoped).
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   Every endpoint reads or mutates marketing-owned content. The
 *   gate is applied uniformly at the router level, ONCE, not
 *   per-route -- same as `admin-country.routes.ts` and every other
 *   admin router.
 *
 *   Order matters: `authenticate` first (populates `req.user`),
 *   then `authorize('admin')`. Reversing them would reject on a
 *   `req.user` that had not been populated yet.
 *
 * ---------------------------------------------------------------------
 * WHY THE UPDATE ROUTE IS PATCH, NOT PUT
 * ---------------------------------------------------------------------
 *
 *   `PATCH /:id` is a partial update -- every field on the body is
 *   optional, and the service writes only the fields present. Same
 *   discipline as every other admin update route in the codebase.
 *
 *   A `PUT` would imply a full-document replace, which would
 *   require the caller to send every field on every edit. That is
 *   both wasteful and a footgun: a client that forgot to include
 *   `isActive` would either clear it (if the service coalesced) or
 *   fail (if it did not). PATCH's "absent = untouched" contract is
 *   the honest shape for an edit form.
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   This router is mounted directly at `/admin/banners` with no
 *   ancestor params. `mergeParams` would be a no-op. Same reasoning
 *   as `admin-country.routes.ts` "WHY NO `Router({ mergeParams:
 *   true })`".
 *
 *   The service-area sub-router needs `mergeParams` because it is
 *   mounted under `/admin/services/:serviceId/areas` and its
 *   handlers read the parent's `serviceId`. This router has no such
 *   parent param.
 *
 * ---------------------------------------------------------------------
 * ERROR HANDLER DEPENDENCY
 * ---------------------------------------------------------------------
 *
 *   The three error codes this slice introduces need to be mapped to
 *   HTTP statuses by `errorHandler`:
 *
 *     404  BANNER_NOT_FOUND
 *     404  BANNER_CITY_NOT_FOUND
 *     400  BANNER_INVALID_WINDOW
 *
 *   This router does not translate codes; it lets every
 *   `AdminBannerError` propagate unchanged to the error middleware.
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

import * as adminBannerController from './admin-banner.controller';
import {
  adminBannerIdParamSchema,
  createBannerBodySchema,
  updateBannerBodySchema,
} from './admin-banner.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const adminBannerRouter = Router();

// ---------------------------------------------------------------------
// Global middleware for this router
//
// Every route below inherits `authenticate + authorize('admin')`.
// Order matters: `authenticate` first (populates `req.user`), then
// `authorize('admin')`.
// ---------------------------------------------------------------------

adminBannerRouter.use(authenticate);
adminBannerRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Collection routes (STATIC)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/banners`
 *
 * Paginated list of banners, enriched with each banner's target
 * city name and country code. Sorted by `isActive` descending, then
 * `createdAt` descending.
 *
 * Query axes:
 *   page, pageSize, isActive ('true'|'false'), slot, cityId
 *
 * Response is WRAPPED: `{ banners: AdminBannerView[], total, page,
 * pageSize }`.
 */
adminBannerRouter.get(
  '/',
  adminBannerController.listAdminBanners,
);

/**
 * `POST /api/v1/admin/banners`
 *
 * Create a new banner. Body validated by `createBannerBodySchema`.
 * `isActive` is NOT accepted on create -- new banners land active
 * (see `admin-banner.ts` "WHY CreateBannerInput OMITS isActive").
 *
 * Response is UNWRAPPED with status 201: the created
 * `AdminBannerView`.
 */
adminBannerRouter.post(
  '/',
  validateBody(createBannerBodySchema),
  adminBannerController.createAdminBanner,
);

// ---------------------------------------------------------------------
// Single-resource routes (PARAM -- declared after all statics)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/banners/:id`
 *
 * Detail read for any banner. Response is UNWRAPPED.
 */
adminBannerRouter.get(
  '/:id',
  validateParams(adminBannerIdParamSchema),
  adminBannerController.getAdminBanner,
);

/**
 * `PATCH /api/v1/admin/banners/:id`
 *
 * Update an existing banner. Body validated by
 * `updateBannerBodySchema` -- every field is optional; an empty
 * body is a legal no-op.
 *
 * Three fields (`cityId`, `linkUrl`, `campaignTag`) accept explicit
 * `null` to clear their value. See `admin-banner.ts` "THREE-STATE
 * SEMANTICS ON UpdateBannerInput".
 *
 * The `isActive` kill switch is a PATCH body field, not a separate
 * endpoint -- unlike the pricing slice's `/activate` and
 * `/deactivate` verbs. There is no state machine to enforce: a
 * banner is either live or not, with no intermediate state and no
 * version history. A boolean PATCH is the honest shape.
 *
 * Response is UNWRAPPED: the updated `AdminBannerView`.
 */
adminBannerRouter.patch(
  '/:id',
  validateParams(adminBannerIdParamSchema),
  validateBody(updateBannerBodySchema),
  adminBannerController.updateAdminBanner,
);

/**
 * `DELETE /api/v1/admin/banners/:id`
 *
 * Hard-delete a banner. There is no `BANNER_IN_USE` guard -- nothing
 * downstream holds a hard reference to a banner.
 *
 * Response has NO payload -- `sendEmpty` on success.
 */
adminBannerRouter.delete(
  '/:id',
  validateParams(adminBannerIdParamSchema),
  adminBannerController.deleteAdminBanner,
);