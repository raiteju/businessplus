/**
 * @businessplus/api -- admin media routes
 *
 * Express router binding the admin-media handlers to their URLs.
 * Same discipline as every other feature router: named export,
 * `Router()` from express, middleware applied at the router level
 * when the chain is uniform across routes.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/admin/media` in
 *   `routes/index.ts`:
 *
 *     routes.use('/admin/media', adminMediaRouter);
 *
 *   Final URL layout:
 *
 *     GET    /api/v1/admin/media
 *     GET    /api/v1/admin/media/:id
 *     DELETE /api/v1/admin/media/:id
 *
 * ---------------------------------------------------------------------
 * NO STATIC-VS-PARAM ORDERING CONSTRAINT
 * ---------------------------------------------------------------------
 *
 *   Unlike `admin-country.routes` and `admin-city.routes`, this
 *   router has NO single-segment static routes that would compete
 *   with `/:id`. The only static route is `GET /` (the list), which
 *   has zero path segments after the mount prefix and cannot collide
 *   with the two-segment `/:id` routes.
 *
 *   The user-scoped sibling (`upload.routes.ts`) DOES have this
 *   constraint -- it declares `/sign`, `/record`, and `/mine` before
 *   `/:id` -- and the discipline is documented there. Here there is
 *   nothing to order, so no note is owed.
 *
 * ---------------------------------------------------------------------
 * WHY THE DELETE IS A HARD DELETE ON THE ROUTE (SOFT IN THE SERVICE)
 * ---------------------------------------------------------------------
 *
 *   The HTTP verb is `DELETE`. There is no `POST /:id/soft-delete`
 *   or `PATCH /:id { deletedAt }`. The endpoint's user-facing
 *   contract is "the asset is gone from the platform" -- the
 *   difference between hard-delete and soft-delete is an
 *   implementation detail of how we keep the audit trail.
 *
 *   Concretely, the service:
 *
 *     1. Destroys the bytes on Cloudinary (irreversible).
 *     2. Sets `deletedAt` on the Mongo row (soft, for audit).
 *
 *   A worker sweep hard-deletes the Mongo row past a grace window
 *   (see `MediaAsset.model.ts` header point 4). The HTTP contract
 *   is unchanged by that internal lifecycle.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   The media asset registry spans EVERY user on the platform. The
 *   user-scoped `/uploads/*` endpoints already serve "show me MY
 *   assets"; the `/admin/media/*` endpoints serve "show me
 *   ANYONE'S assets". The two are the same collection read under
 *   different ownership predicates -- and the ONLY thing that
 *   distinguishes them at the boundary is the admin role.
 *
 *   The gate is applied uniformly at the router level, ONCE,
 *   matching every other admin router. A future need to expose a
 *   read-only view to a non-admin role would mount a SEPARATE
 *   router under the corresponding module -- it would not relax
 *   this gate.
 *
 * ---------------------------------------------------------------------
 * MIDDLEWARE CHAIN PER ROUTE
 * ---------------------------------------------------------------------
 *
 *   Both the query validator and the param validator come from
 *   `../../shared/middleware/validate`. They run AFTER the auth
 *   chain (registered via `router.use`) but BEFORE the handler --
 *   the ordering matters because `authenticate` populates
 *   `req.user`, which the handler reads through `requireAuth`.
 *
 *   The chain for each route:
 *
 *     GET    /       → validateQuery + handler
 *     GET    /:id    → validateParams + handler
 *     DELETE /:id    → validateParams + handler
 *
 *   Only the LIST route carries `validateQuery`. The two param
 *   routes carry `validateParams` only. No route carries
 *   `validateBody` -- there are no request bodies in this slice
 *   (the DELETE identifies its target entirely through the path,
 *   and the reads take no payload).
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   This router is mounted directly at `/admin/media` with no
 *   ancestor params. `mergeParams` would be a no-op. Same as every
 *   other admin router.
 */

import { z } from 'zod';
import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import {
  validateParams,
  validateQuery,
} from '../../shared/middleware/validate';

import {
  deleteMediaHandler,
  getMediaHandler,
  listMediaHandler,
  adminMediaListQuerySchema,
} from './admin-media.controller';

// ---------------------------------------------------------------------
// Param schema
//
// `:id` on the two param routes is a MediaAsset `_id` -- a 24-char
// hexadecimal ObjectId. Validated at the edge so a malformed value
// rejects with a clean 422 rather than reaching the repository and
// producing an empty result for the wrong reason.
//
// Same pattern as `mediaIdParamSchema` in `upload.routes.ts`, and
// `adminPricingCountryIdParamSchema` in `admin-pricing.routes.ts`.
// Declared inline here (not exported from the controller) because
// the param shape is a route-surface concern, not a service
// concern -- same split as the sibling admin routes files.
// ---------------------------------------------------------------------

const mediaIdParamSchema = z.object({
  id: z
    .string()
    .regex(/^[a-f0-9]{24}$/i, 'Invalid id format'),
});

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const adminMediaRouter = Router();

// ---------------------------------------------------------------------
// Global middleware for this router
//
// Every route below inherits `authenticate + authorize('admin')`.
// Order matters: `authenticate` first (populates `req.user`), then
// `authorize('admin')`.
// ---------------------------------------------------------------------

adminMediaRouter.use(authenticate);
adminMediaRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Collection route (STATIC)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/media`
 *
 * Platform-wide paginated list of media assets, filtered by
 * `status` (live | deleted | all), `resourceTypes` (comma-separated
 * image | video | raw), and `ownerId` (24-hex ObjectId). Owner
 * display fields are joined into every row.
 *
 * Defaults when omitted: `page=1`, `pageSize=24`, `status='live'`,
 * no resource-type filter, no owner filter. Applied by the service,
 * not by the route -- see `admin-media.controller.ts` "parseListQuery".
 *
 * Response: `Paginated<AdminMediaAssetSummary>` in the success
 * envelope.
 */
adminMediaRouter.get(
  '/',
  validateQuery(adminMediaListQuerySchema),
  listMediaHandler,
);

// ---------------------------------------------------------------------
// Single-resource routes (PARAM)
//
// Both routes act on the asset identified by `:id`. No static
// single-segment routes exist in this router, so no declaration
// order is required between them -- see the file header
// "NO STATIC-VS-PARAM ORDERING CONSTRAINT".
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/media/:id`
 *
 * Fetch one asset for the admin detail view. INCLUDES soft-deleted
 * assets -- the audit workflow needs to render a row after the
 * delete action completes; filtering here would make the
 * post-delete redirect a 404.
 *
 * 404s via `MEDIA_NOT_FOUND` when the id is malformed or no
 * document matches.
 */
adminMediaRouter.get(
  '/:id',
  validateParams(mediaIdParamSchema),
  getMediaHandler,
);

/**
 * `DELETE /api/v1/admin/media/:id`
 *
 * Destroy the bytes on Cloudinary and soft-delete the registry row.
 * See `admin-media.service.ts` "deleteMediaById" for the ordering
 * and failure-mode reasoning.
 *
 * Returns `AdminMediaDeleteResult` (`{ id, deletedAt }`) so the
 * frontend can render the "deleted at HH:MM" toast without a
 * re-fetch.
 *
 * 404s via `MEDIA_NOT_FOUND` when the id is malformed, no document
 * matches, or the row is already soft-deleted. 502s via the
 * `CLOUDINARY_*` codes when the byte destroy fails -- the row is
 * left live in that case, so the admin can retry.
 */
adminMediaRouter.delete(
  '/:id',
  validateParams(mediaIdParamSchema),
  deleteMediaHandler,
);