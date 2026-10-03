/**
 * @businessplus/api -- admin service area routes
 *
 * Sub-router for the per-city availability toggle. Mounted by the
 * parent service router at `/:serviceId/areas`:
 *
 *   adminServiceRouter.use('/:serviceId/areas', adminServiceAreaRouter);
 *
 * URL layout (with the full prefix):
 *
 *   GET    /api/v1/admin/services/:serviceId/areas                  -- list
 *   GET    /api/v1/admin/services/:serviceId/areas/:areaId          -- one
 *   POST   /api/v1/admin/services/:serviceId/areas/:areaId/pause    -- pause
 *   POST   /api/v1/admin/services/:serviceId/areas/:areaId/unpause  -- unpause
 *
 * ---------------------------------------------------------------------
 * WHY A SUB-ROUTER (NOT FOUR ROUTES IN THE PARENT SERVICE ROUTER)
 * ---------------------------------------------------------------------
 *
 *   Two structural reasons:
 *
 *     1. FILE SIZE. The parent router already declares five routes
 *        (list, create, detail, update, delete). Adding four more
 *        would push it past the readability ceiling every sibling
 *        admin router has. The sub-router keeps each file's
 *        responsibility single-purpose.
 *
 *     2. PARAM OWNERSHIP. The `:serviceId` param is a route PREFIX,
 *        not a per-route declaration. With `router.use('/:serviceId/areas', ...)`,
 *        Express matches the prefix once and merges `serviceId`
 *        into every sub-route's `req.params`. Without this, every
 *        route declaration in the parent would repeat `/:serviceId/areas`
 *        in its path string -- duplication that grows stale the
 *        moment the mount path changes.
 *
 *   The sub-router is the canonical Express pattern for nested
 *   resources. Same posture as `quotationProviderRouter` mounted
 *   under `/provider/quotations/*` and `matchingLeadRouter` under
 *   `/provider/leads/*`.
 *
 * ---------------------------------------------------------------------
 * WHY `Router({ mergeParams: true })` IS REQUIRED
 * ---------------------------------------------------------------------
 *
 *   By default, Express does NOT expose the parent router's route
 *   params to a sub-router. Without the `mergeParams` option,
 *   `req.params` inside every handler in this file would contain
 *   ONLY `areaId` (the sub-router's own param) and NOT `serviceId`
 *   (the parent's param). The handlers would receive `undefined` for
 *   `serviceId` and the param validator would reject with a 422 on
 *   every request.
 *
 *   With `mergeParams: true`, Express merges the parent's match into
 *   every downstream route's `req.params`. The result: handlers see
 *   BOTH `serviceId` (from the parent) and `areaId` (from this
 *   router's route).
 *
 *   This is documented Express behaviour, not a quirk. It is also
 *   why the controller's param schemas declare `serviceId` even
 *   though no route IN THIS FILE declares that segment -- the
 *   controller validates the merged shape, not the local shape.
 *
 * ---------------------------------------------------------------------
 * WHY NO AUTH MIDDLEWARE HERE
 * ---------------------------------------------------------------------
 *
 *   The parent service router mounts `authenticate` +
 *   `authorize('admin')` at the router level:
 *
 *     adminServiceRouter.use(authenticate);
 *     adminServiceRouter.use(authorize('admin'));
 *
 *   Every route in that router -- including every route this
 *   sub-router adds -- inherits both gates. Re-mounting them here
 *   would be redundant (double JWT verifies) and would risk a
 *   future contributor removing them from the parent and thinking
 *   the child still has them.
 *
 *   Same discipline as every sub-router in the codebase: only the
 *   ROOT of a feature tree owns the auth gate.
 *
 * ---------------------------------------------------------------------
 * STATIC-BEFORE-PARAM ORDERING
 * ---------------------------------------------------------------------
 *
 *   The routes are declared in this order:
 *
 *     1. GET  /                     -- collection (no params)
 *     2. GET  /:areaId              -- single resource (one param)
 *     3. POST /:areaId/pause        -- action (one param + literal)
 *     4. POST /:areaId/unpause      -- action (one param + literal)
 *
 *   Express matches in registration order. For TODAY's route set
 *   there is no collision -- the single-resource route is `GET`,
 *   the action routes are `POST`. But the order matters if a future
 *   slice adds, say, `GET /:areaId/something` -- which would be
 *   shadowed by `GET /:areaId` if the single route were declared
 *   first with a looser matcher.
 *
 *   The discipline is borrowed from `admin-country.routes.ts` and
 *   `admin-city.routes.ts`: declare the more specific path FIRST
 *   when the method is ambiguous, then the broader paths. Keeping
 *   the collection at the top matches the codebase's uniform layout
 *   across every admin router.
 *
 * ---------------------------------------------------------------------
 * WHY pause AND unpause ARE POSTs, NOT GETs
 * ---------------------------------------------------------------------
 *
 *   Both endpoints MUTATE state -- they flip `isPaused`. GET is
 *   defined as a safe, idempotent, cacheable method; using it for a
 *   mutation violates every layer of the HTTP contract (CDN caching,
 *   prefetch, browser history) and would produce phantom state
 *   changes when a crawler or a link preview follows the URL.
 *
 *   POST is correct: the operation has side effects, and the client
 *   does not need the response to be cached.
 *
 *   Same reasoning `/admin/pricing/:countryId/activate` uses for its
 *   POST verbs.
 *
 * ---------------------------------------------------------------------
 * ERROR HANDLER DEPENDENCY
 * ---------------------------------------------------------------------
 *
 *   The two error codes this slice introduces are mapped in
 *   `errorHandler.ts`:
 *
 *     404  SERVICE_NOT_FOUND       -- reused from admin-service.
 *     404  SERVICE_AREA_NOT_FOUND  -- NEW in this slice.
 *
 *   This router does not translate codes; it lets every
 *   `AdminServiceAreaError` propagate unchanged to the error
 *   middleware.
 *
 *   The 422 VALIDATION_FAILED / PARAMS_VALIDATION_FAILED codes are
 *   raised by the `validate*` middlewares themselves, not by this
 *   slice -- they are the platform-wide validation shape.
 */

import { Router } from 'express';

import { validateParams } from '../../shared/middleware/validate';

import * as adminServiceAreaController from './admin-service-area.controller';
import {
  adminServiceAreaIdParamSchema,
  adminServiceIdOnlyParamSchema,
} from './admin-service-area.controller';

// ---------------------------------------------------------------------
// Router
//
// `mergeParams: true` is REQUIRED -- see "WHY `Router({ mergeParams:
// true })` IS REQUIRED" in the file header. Without it, `:serviceId`
// (declared on the parent's mount path) would never reach these
// handlers.
// ---------------------------------------------------------------------

export const adminServiceAreaRouter = Router({ mergeParams: true });

// ---------------------------------------------------------------------
// Collection route
//
// `GET /api/v1/admin/services/:serviceId/areas`
//
// The `:serviceId` param lives on the parent's mount path; the
// validator here validates only that segment, not a nonexistent
// `:areaId` (which would be `undefined` on this route).
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/services/:serviceId/areas`
 *
 * Every area row for one service, enriched with city and country,
 * sorted by country then city.
 *
 * Response is WRAPPED: `{ areas: AdminServiceAreaView[] }`.
 */
adminServiceAreaRouter.get(
  '/',
  validateParams(adminServiceIdOnlyParamSchema),
  adminServiceAreaController.listAdminServiceAreas,
);

// ---------------------------------------------------------------------
// Single-resource route
//
// `GET /api/v1/admin/services/:serviceId/areas/:areaId`
//
// The two-param validator narrows both segments. `:serviceId` comes
// from the parent router (merged via `mergeParams`); `:areaId` comes
// from this route's path.
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/services/:serviceId/areas/:areaId`
 *
 * One area row.
 *
 * Response is UNWRAPPED.
 */
adminServiceAreaRouter.get(
  '/:areaId',
  validateParams(adminServiceAreaIdParamSchema),
  adminServiceAreaController.getAdminServiceArea,
);

// ---------------------------------------------------------------------
// Action routes
//
// `POST /api/v1/admin/services/:serviceId/areas/:areaId/pause`
// `POST /api/v1/admin/services/:serviceId/areas/:areaId/unpause`
//
// Two separate verbs for two distinct UI affordances -- see
// "WHY pause AND unpause ARE SEPARATE POSTs" in the controller file
// header. Both are idempotent: calling `pause` on an already-paused
// row is a legal no-op that refreshes `updatedAt`.
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/services/:serviceId/areas/:areaId/pause`
 *
 * Sets `isPaused: true` on the row -- the service stops appearing in
 * that city.
 *
 * Response is UNWRAPPED. Carries the updated row so the caller can
 * reconcile local state without a follow-up GET.
 */
adminServiceAreaRouter.post(
  '/:areaId/pause',
  validateParams(adminServiceAreaIdParamSchema),
  adminServiceAreaController.pauseAdminServiceArea,
);

/**
 * `POST /api/v1/admin/services/:serviceId/areas/:areaId/unpause`
 *
 * Sets `isPaused: false` on the row -- the service becomes available
 * in that city again.
 *
 * Response is UNWRAPPED.
 */
adminServiceAreaRouter.post(
  '/:areaId/unpause',
  validateParams(adminServiceAreaIdParamSchema),
  adminServiceAreaController.unpauseAdminServiceArea,
);