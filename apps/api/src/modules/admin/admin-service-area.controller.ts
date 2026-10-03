/**
 * @businessplus/api -- admin-service-area controller (HTTP layer)
 *
 * Thin HTTP adapters over `admin-service-area.service.ts`. Four
 * endpoints, all scoped to a parent service:
 *
 *   GET    /api/v1/admin/services/:serviceId/areas                  -- list
 *   GET    /api/v1/admin/services/:serviceId/areas/:areaId          -- one
 *   POST   /api/v1/admin/services/:serviceId/areas/:areaId/pause    -- pause
 *   POST   /api/v1/admin/services/:serviceId/areas/:areaId/unpause  -- unpause
 *
 * ALL ADMIN-ONLY. The `authenticate` + `authorize('admin')` chain is
 * mounted at the SERVICE router level (see `admin-service.routes.ts`);
 * this sub-router inherits the gate.
 *
 * ---------------------------------------------------------------------
 * MOUNTING -- THIS ROUTER USES `mergeParams: true`
 * ---------------------------------------------------------------------
 *
 *   This controller's routes are declared with `:serviceId` IN THEIR
 *   SCHEMAS, but the `:serviceId` segment is NOT declared here -- it
 *   comes from the parent router's mount path:
 *
 *     adminServiceRouter.use('/:serviceId/areas', adminServiceAreaRouter);
 *
 *   Express normally does NOT expose ancestor route params to a
 *   sub-router's handlers. The sub-router must opt in with
 *   `Router({ mergeParams: true })` (see the routes file). With that
 *   flag set, `req.params` inside every handler in this file includes
 *   `serviceId` merged in from the parent's match.
 *
 *   THE CONSEQUENCE FOR THE PARAM SCHEMAS BELOW: the list route's
 *   schema only declares `{ serviceId }` (there is no `areaId` on
 *   that route), while the single/pause/unpause routes declare
 *   `{ serviceId, areaId }`. Zod's default object parsing STRIPS
 *   keys not in the schema, so a future ancestor param added to the
 *   mount path (unlikely, but possible) would not break these
 *   validators -- it would simply be dropped before the handler runs.
 *
 * ---------------------------------------------------------------------
 * WHY pause AND unpause ARE SEPARATE POSTs, NOT ONE PATCH
 * ---------------------------------------------------------------------
 *
 *   The two operations differ by a single boolean, so a single
 *   endpoint -- `PATCH /areas/:areaId { isPaused: true }` -- would
 *   save one route declaration and one handler. It is the wrong
 *   shape for three reasons:
 *
 *     1. THE UI HAS TWO AFFORDANCES, NOT ONE. In the toggle grid,
 *        checking a box means "unpause this" and unchecking it
 *        means "pause this". Two distinct user intentions. A PATCH
 *        would require the client to compute "what does the current
 *        state say I should send?" before every interaction --
 *        fragile, and it puts domain knowledge in the UI that the
 *        endpoints should carry.
 *
 *     2. IT MIRRORS THE PRICING SLICE. `POST /admin/pricing/:countryId/activate`
 *        and `/deactivate` are the same shape: two idempotent verbs
 *        for two states. A caller that knows its intent does not
 *        have to know the current state.
 *
 *     3. IDEMPOTENCE. Calling `pause` on an already-paused row is a
 *        legal no-op (see `admin-service-area.service.ts` "WHY
 *        SAME-VALUE TOGGLING PASSES THROUGH"). Same for `unpause`.
 *        A PATCH cannot make that promise -- it would have to
 *        compare against the current state, which is exactly the
 *        "read-then-write" pattern this shape avoids.
 *
 *   The cost is one extra route declaration and one extra handler.
 *   The benefit is a caller-side contract with no state-dependency.
 *
 * ---------------------------------------------------------------------
 * RESPONSE SHAPE -- UNWRAPPED FOR SINGLE-RESOURCE ENDPOINTS
 * ---------------------------------------------------------------------
 *
 *   THE RULE, matching every sibling admin controller:
 *
 *     - LIST returns a WRAPPED payload keyed by the plural noun:
 *       `{ areas: AdminServiceAreaView[] }`.
 *
 *     - SINGLE-RESOURCE endpoints (GET one, POST pause, POST
 *       unpause) return the resource DIRECTLY, unwrapped. There is
 *       nothing to group it with, and wrapping makes the client's
 *       `authedApiFetch<T>(...)` return `{ area: T }` instead of
 *       `T` -- a shape mismatch the client's TypeScript cannot
 *       catch because it types `data` generically.
 *
 *   The category slice learned this the hard way (a previous
 *   revision wrapped and every consumer silently read `undefined`
 *   for every field). This controller gets it right from the start.
 *
 * ---------------------------------------------------------------------
 * ERROR CODES (thrown by the service, mapped in errorHandler.ts)
 * ---------------------------------------------------------------------
 *
 *   - `SERVICE_NOT_FOUND`      -> 404 -- the parent service is gone.
 *   - `SERVICE_AREA_NOT_FOUND` -> 404 -- no such row, OR the row
 *                                        belongs to a different
 *                                        service (indistinguishable
 *                                        by design).
 *
 *   The 422 VALIDATION_FAILED / PARAMS_VALIDATION_FAILED codes are
 *   raised by the `validate*` middlewares themselves, not by this
 *   slice -- they are the platform-wide validation shape.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';

import * as serviceAreaService from './admin-service-area.service';

import type { RequestHandler } from 'express';

// -----------------------------------------------------------------------------
// Schemas -- exported for the routes file to wire into middleware
// -----------------------------------------------------------------------------

/**
 * `:serviceId` param, present on every route in this file. The value
 * arrives via the parent router's mount path (see "MOUNTING" in the
 * file header); this schema validates its shape only -- existence is
 * the service layer's job.
 */
export const adminServiceIdOnlyParamSchema = z.object({
  serviceId: z
    .string()
    .regex(/^[a-f\d]{24}$/i, 'serviceId must be a 24-character hex ObjectId'),
});

/**
 * `:serviceId` + `:areaId` params, used by the single-read and toggle
 * routes. Same strict 24-hex validation as everywhere in the codebase
 * -- a malformed id rejects at the wire with a clean 422 instead of a
 * CastError-driven 500 deeper in the stack.
 */
export const adminServiceAreaIdParamSchema = z.object({
  serviceId: z
    .string()
    .regex(/^[a-f\d]{24}$/i, 'serviceId must be a 24-character hex ObjectId'),
  areaId: z
    .string()
    .regex(/^[a-f\d]{24}$/i, 'areaId must be a 24-character hex ObjectId'),
});

type ServiceIdOnlyParam = z.infer<typeof adminServiceIdOnlyParamSchema>;
type ServiceAreaIdParam = z.infer<typeof adminServiceAreaIdParamSchema>;

// -----------------------------------------------------------------------------
// Param readers (single localized cast per handler)
//
// `noUncheckedIndexedAccess` widens `req.params.X` to `string |
// undefined`. The validators have already rejected a malformed shape
// by the time a handler runs, so the casts are safe.
// -----------------------------------------------------------------------------

function readServiceId(req: { params: unknown }): string {
  const { serviceId } = req.params as ServiceIdOnlyParam;
  return serviceId;
}

function readAreaId(req: { params: unknown }): string {
  const { areaId } = req.params as ServiceAreaIdParam;
  return areaId;
}

// -----------------------------------------------------------------------------
// Handlers
// -----------------------------------------------------------------------------

/**
 * `GET /api/v1/admin/services/:serviceId/areas`
 * Admin. Every area row for one service, enriched with city and
 * country, sorted by country then city.
 *
 * Response is WRAPPED: `{ areas: AdminServiceAreaView[] }`.
 *
 * Errors:
 *   - 422 VALIDATION_FAILED -- `:serviceId` is not a 24-hex ObjectId
 *   - 404 SERVICE_NOT_FOUND -- no service with that id
 */
export const listAdminServiceAreas: RequestHandler = asyncHandler(
  async (req, res) => {
    const serviceId = readServiceId(req);
    const areas = await serviceAreaService.listAreasForService(serviceId);
    sendSuccess(res, { areas }, 'Service areas fetched');
  },
);

/**
 * `GET /api/v1/admin/services/:serviceId/areas/:areaId`
 * Admin. One area row.
 *
 * Response is UNWRAPPED.
 *
 * Errors:
 *   - 422 VALIDATION_FAILED -- one of the params is malformed
 *   - 404 SERVICE_NOT_FOUND -- the parent service does not exist
 *   - 404 SERVICE_AREA_NOT_FOUND -- no such row under that service
 */
export const getAdminServiceArea: RequestHandler = asyncHandler(
  async (req, res) => {
    const serviceId = readServiceId(req);
    const areaId = readAreaId(req);
    const area = await serviceAreaService.getAreaById(areaId, serviceId);
    sendSuccess(res, area, 'Service area fetched');
  },
);

/**
 * `POST /api/v1/admin/services/:serviceId/areas/:areaId/pause`
 * Admin. Sets `isPaused: true` on the row -- the service stops
 * appearing in that city.
 *
 * IDEMPOTENT: pausing an already-paused row is a legal no-op that
 * refreshes `updatedAt`. See the service file's "WHY SAME-VALUE
 * TOGGLING PASSES THROUGH".
 *
 * Response is UNWRAPPED. Carries the updated row so the caller can
 * reconcile local state without a follow-up GET.
 *
 * Errors:
 *   - 422 VALIDATION_FAILED -- one of the params is malformed
 *   - 404 SERVICE_NOT_FOUND -- the parent service does not exist
 *   - 404 SERVICE_AREA_NOT_FOUND -- no such row under that service
 */
export const pauseAdminServiceArea: RequestHandler = asyncHandler(
  async (req, res) => {
    const serviceId = readServiceId(req);
    const areaId = readAreaId(req);
    const area = await serviceAreaService.setAreaPaused(
      areaId,
      serviceId,
      true,
    );
    sendSuccess(res, area, 'Service area paused');
  },
);

/**
 * `POST /api/v1/admin/services/:serviceId/areas/:areaId/unpause`
 * Admin. Sets `isPaused: false` on the row -- the service becomes
 * available in that city again.
 *
 * IDEMPOTENT: unpausing an already-available row is a legal no-op
 * that refreshes `updatedAt`.
 *
 * Response is UNWRAPPED.
 *
 * Errors:
 *   - 422 VALIDATION_FAILED -- one of the params is malformed
 *   - 404 SERVICE_NOT_FOUND -- the parent service does not exist
 *   - 404 SERVICE_AREA_NOT_FOUND -- no such row under that service
 */
export const unpauseAdminServiceArea: RequestHandler = asyncHandler(
  async (req, res) => {
    const serviceId = readServiceId(req);
    const areaId = readAreaId(req);
    const area = await serviceAreaService.setAreaPaused(
      areaId,
      serviceId,
      false,
    );
    sendSuccess(res, area, 'Service area unpaused');
  },
);