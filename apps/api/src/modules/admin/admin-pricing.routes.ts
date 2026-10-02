/**
 * @businessplus/api -- admin pricing routes
 *
 * Express router binding the admin-pricing handlers to their URLs.
 * Same discipline as every other feature router: named export,
 * `Router()` from express, middleware applied at the router level
 * when the chain is uniform across routes.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/admin/pricing` in
 *   `routes/index.ts`:
 *
 *     routes.use('/admin/pricing', adminPricingRouter);
 *
 *   Final URL layout:
 *
 *     GET    /api/v1/admin/pricing
 *     GET    /api/v1/admin/pricing/:countryId
 *     POST   /api/v1/admin/pricing/:countryId/enable
 *     PATCH  /api/v1/admin/pricing/:countryId
 *     POST   /api/v1/admin/pricing/:countryId/activate
 *     POST   /api/v1/admin/pricing/:countryId/deactivate
 *
 * ---------------------------------------------------------------------
 * NO STATIC-VS-PARAM ORDERING CONSTRAINT
 * ---------------------------------------------------------------------
 *
 *   Unlike `admin-country.routes` and `admin-city.routes`, this
 *   router has NO single-segment static routes that would compete
 *   with `/:countryId`. The only static route is `GET /` (the list),
 *   which has zero path segments after the mount prefix and cannot
 *   collide with any `/:countryId`-rooted route.
 *
 *   The three state-transition routes (`/:countryId/enable`,
 *   `/:countryId/activate`, `/:countryId/deactivate`) are two-segment
 *   paths whose first segment is `:countryId`. Express matches them
 *   correctly against the one-segment `GET /:countryId` and
 *   `PATCH /:countryId` routes without any ordering discipline --
 *   a two-segment path never matches a one-segment route pattern.
 *
 *   No "STATIC BEFORE PARAM" note is owed here. Same posture as
 *   `admin-city.routes.ts`, `admin-city-catalog.routes.ts`, and
 *   `admin-pricing`'s own list route.
 *
 * ---------------------------------------------------------------------
 * WHY THE STATE-TRANSITION ROUTES ARE SUB-PATHS (NOT BODY VERBS)
 * ---------------------------------------------------------------------
 *
 *   `enable`, `activate`, and `deactivate` are mounted as
 *   `POST /:countryId/<verb>`, not as top-level actions like the
 *   country slice's `POST /enable`.
 *
 *   Reasoning: those operations act on an EXISTING country resource
 *   (identified by `:countryId` in the path), whereas the country
 *   slice's `/enable` acts on a country identified by a code in the
 *   body because the country might not exist in the DB yet. The two
 *   cases are different: one is "create from a known external list",
 *   the other is "transition an existing resource".
 *
 *   The sub-path shape matches every other state transition in the
 *   codebase -- `/admin/users/:id/suspend`, `/admin/providers/:id/verify`,
 *   etc. Consistency across the admin surface is worth more than
 *   any micro-optimization of URL length.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   The pricing catalog is a REFERENCE-ADJACENT resource -- it is
 *   not user data, but it is not public either. It carries business
 *   decisions (price points per market) that must never leak to
 *   providers or customers through an admin endpoint.
 *
 *   The gate is applied uniformly at the router level, ONCE,
 *   matching every other admin router. A future need to expose a
 *   read-only pricing view to a non-admin role would mount a
 *   SEPARATE router under the corresponding module -- it would not
 *   relax this gate. The trust boundary is admin-only, and keeping
 *   it greppable at one line is the point.
 *
 * ---------------------------------------------------------------------
 * MIDDLEWARE CHAIN PER ROUTE
 * ---------------------------------------------------------------------
 *
 *   Both the param validator and the body validator come from
 *   `../../shared/middleware/validate`. They run AFTER the auth
 *   chain (registered via `router.use`) but BEFORE the handler --
 *   the ordering matters because `authenticate` populates
 *   `req.user`, which the handler reads through `requireAuth`.
 *
 *   The chain for each route:
 *
 *     GET /                              → handler only
 *     GET /:countryId                    → validateParams + handler
 *     POST /:countryId/enable            → validateParams + handler
 *     PATCH /:countryId                  → validateParams + validateBody + handler
 *     POST /:countryId/activate          → validateParams + handler
 *     POST /:countryId/deactivate        → validateParams + handler
 *
 *   Only the PATCH route carries `validateBody` -- the other three
 *   writes (`enable`, `activate`, `deactivate`) take no body and
 *   identify their target entirely through the path param.
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   This router is mounted directly at `/admin/pricing` with no
 *   ancestor params. `mergeParams` would be a no-op. Same as every
 *   other admin router.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import {
  validateBody,
  validateParams,
} from '../../shared/middleware/validate';

import * as adminPricingController from './admin-pricing.controller';
import {
  adminPricingCountryIdParamSchema,
  updatePricingBodySchema,
} from './admin-pricing.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const adminPricingRouter = Router();

// ---------------------------------------------------------------------
// Global middleware for this router
//
// Every route below inherits `authenticate + authorize('admin')`.
// Order matters: `authenticate` first (populates `req.user`), then
// `authorize('admin')`.
// ---------------------------------------------------------------------

adminPricingRouter.use(authenticate);
adminPricingRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Collection routes (STATIC)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/pricing`
 *
 * List every country with its pricing state. Unpaginated -- bounded
 * by the number of countries in the platform.
 *
 * Response: `{ countries: AdminPricingCountrySummary[] }`.
 */
adminPricingRouter.get(
  '/',
  adminPricingController.listAdminPricing,
);

// ---------------------------------------------------------------------
// Single-resource routes (PARAM)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/pricing/:countryId`
 *
 * Fetch one country's catalog (draft or active).
 *
 * 404s when no catalog exists for the country -- the Web app's
 * `notFound()` renders the standard 404 UI.
 */
adminPricingRouter.get(
  '/:countryId',
  validateParams(adminPricingCountryIdParamSchema),
  adminPricingController.getAdminPricingCatalog,
);

// ---------------------------------------------------------------------
// State-transition routes (PARAM, sub-path)
//
// The three actions operate on the catalog for the country named in
// the path. None of them takes a body -- the target is fully
// identified by `:countryId`.
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/pricing/:countryId/enable`
 *
 * Create the initial DRAFT catalog for a country. The admin then
 * fills in tax config, credit packs, and subscription tiers, before
 * calling `/activate`.
 *
 * 409s via `PRICING_CATALOG_ALREADY_EXISTS` when a catalog already
 * exists for the country -- the admin should be editing the
 * existing one, not re-enabling.
 */
adminPricingRouter.post(
  '/:countryId/enable',
  validateParams(adminPricingCountryIdParamSchema),
  adminPricingController.enableAdminPricing,
);

/**
 * `PATCH /api/v1/admin/pricing/:countryId`
 *
 * Apply a partial patch to a DRAFT catalog. Rejects live catalogs
 * with `PRICING_CATALOG_NOT_DRAFT` -- the admin must deactivate
 * first.
 *
 * Body validated by `updatePricingBodySchema`. Every field is
 * optional; an empty body `{}` is a legal no-op.
 */
adminPricingRouter.patch(
  '/:countryId',
  validateParams(adminPricingCountryIdParamSchema),
  validateBody(updatePricingBodySchema),
  adminPricingController.updateAdminPricingCatalog,
);

/**
 * `POST /api/v1/admin/pricing/:countryId/activate`
 *
 * Transition a DRAFT catalog to ACTIVE. Bumps the version and sets
 * `activatedAt`. Validates publishability -- at least one feature
 * must be enabled.
 *
 * 400s via `PRICING_CATALOG_ALREADY_ACTIVE` when the catalog is
 * already live, or `PRICING_VALIDATION_ERROR` when the state is not
 * publishable.
 */
adminPricingRouter.post(
  '/:countryId/activate',
  validateParams(adminPricingCountryIdParamSchema),
  adminPricingController.activateAdminPricing,
);

/**
 * `POST /api/v1/admin/pricing/:countryId/deactivate`
 *
 * Transition an ACTIVE catalog back to DRAFT. Preserves the
 * version, clears `activatedAt`. This is the first step of the
 * "change prices on a live market" workflow.
 *
 * 400s via `PRICING_CATALOG_NOT_ACTIVE` when the catalog is already
 * a draft.
 */
adminPricingRouter.post(
  '/:countryId/deactivate',
  validateParams(adminPricingCountryIdParamSchema),
  adminPricingController.deactivateAdminPricing,
);