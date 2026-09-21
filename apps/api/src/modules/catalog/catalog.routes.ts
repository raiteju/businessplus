/**
 * @businessplus/api — catalog routes
 *
 * Express router binding the catalog handlers to their URLs, plus the
 * per-route validation chain. Mirrors the shape of `auth.routes.ts` /
 * `geo.routes.ts` / `address.routes.ts`: named export, `Router()` from
 * express, inline middleware per route, controller imported as a
 * namespace.
 *
 * Mounting in the app (see routes/index.ts):
 *   router.use('/catalog', catalogRouter);   // router aggregator
 *   app.use('/api/v1', routes);              // app.ts
 *
 * Final URL layout (with the /api/v1 prefix):
 *
 *   GET /api/v1/catalog/categories              (public)
 *   GET /api/v1/catalog/categories/:slug        (public, slug validated)
 *   GET /api/v1/catalog/services                (public, query validated)
 *   GET /api/v1/catalog/services/:slug          (public, slug validated)
 *   GET /api/v1/catalog/banners/:slot           (public, slot enum validated)
 *
 * EVERY route is public. No `authenticate` — the browsable catalog
 * renders before login. Auth is required only when a visitor adds to
 * cart (Phase 5) or posts a quote request (Phase 5–6).
 *
 * NO `geoContext` HERE EITHER. It is already mounted globally at the
 * `/api/v1` prefix in `routes/index.ts`. Handlers that need `req.geo`
 * read it directly (see catalog.controller.ts). Mounting it again here
 * would double JWT verifies and duplicate geo lookups for no benefit.
 *
 * ⚠️ ROUTE ORDERING — STATIC PATHS BEFORE PARAM PATHS
 *
 *   Express matches top-to-bottom, first-match wins. This file declares:
 *
 *     /categories          BEFORE  /categories/:slug
 *     /services            BEFORE  /services/:slug
 *
 *   A visitor hitting `GET /catalog/services` must hit `listServices`
 *   (collection), not `getService` with `:slug = 'services'`. If the
 *   `:slug` route were declared first, `GET /services` would match it,
 *   the slug validator would reject 'services' as a valid slug (it IS
 *   a valid slug format actually — this is the exact bug we're avoiding),
 *   and the request would 404 when the service called 'services' doesn't
 *   exist. That is one of the nastier bugs to debug because the wrong
 *   handler runs with plausible-looking input.
 *
 *   The same trap exists in address.routes.ts (`/addresses` collection
 *   vs `/addresses/:id`) and we got it right there too. It is a
 *   permanent Express rule, not a Phase-4 detail.
 *
 * MIDDLEWARE ORDER
 *
 *   validateParams(schema)  OR  validateQuery(schema)  →  handler
 *
 *   Validation always runs BEFORE the handler. A malformed slug is
 *   rejected with 422 before any service-layer or DB work happens.
 *   The handler then reads `req.params.slug` (guaranteed to be a valid
 *   slug-shaped string) with a single cast and no defensive checks.
 */

import { Router } from 'express';

import { validateParams, validateQuery } from '../../shared/middleware/validate';

import * as catalogController from './catalog.controller';
import {
  bannerSlotParamSchema,
  categorySlugParamSchema,
  listServicesQuerySchema,
  serviceSlugParamSchema,
} from './catalog.controller';

// ─────────────────────────────────────────────────────────────────────────────
// Router
// ─────────────────────────────────────────────────────────────────────────────

export const catalogRouter = Router();

// ── Categories ──────────────────────────────────────────────────────────────
//
// Static route first, param route second — see file header for the
// ordering rule.

catalogRouter.get(
  '/categories',
  catalogController.listCategories,
);

catalogRouter.get(
  '/categories/:slug',
  validateParams(categorySlugParamSchema),
  catalogController.getCategory,
);

// ── Services ────────────────────────────────────────────────────────────────
//
// Same ordering rule: collection before item. `GET /services` must
// resolve to `listServices`, not to `getService` with slug='services'.

catalogRouter.get(
  '/services',
  validateQuery(listServicesQuerySchema),
  catalogController.listServices,
);

catalogRouter.get(
  '/services/:slug',
  validateParams(serviceSlugParamSchema),
  catalogController.getService,
);

// ── Banners ─────────────────────────────────────────────────────────────────
//
// `:slot` is validated against a fixed enum (BANNER_SLOTS). A request
// for an unknown slot is a 422, not a 404 — the resource cannot exist
// because the slot set is fixed and enforced by the schema.

catalogRouter.get(
  '/banners/:slot',
  validateParams(bannerSlotParamSchema),
  catalogController.getBanner,
);