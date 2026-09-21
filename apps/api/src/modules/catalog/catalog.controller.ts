/**
 * @businessplus/api — catalog controller (HTTP layer)
 *
 * Thin HTTP adapters over `catalog.service.ts`. Five public endpoints:
 *
 *   GET /api/v1/catalog/categories                 — list active categories
 *   GET /api/v1/catalog/categories/:slug           — category by slug
 *   GET /api/v1/catalog/services                   — services in this city
 *   GET /api/v1/catalog/services/:slug             — service detail (city-scoped)
 *   GET /api/v1/catalog/banners/:slot              — current banner for slot
 *
 * ALL PUBLIC. No `authenticate` — the entire browsable catalog renders
 * before login.
 *
 * THE `req.geo` CONTRACT
 *
 *   Every handler that returns city-scoped data reads `req.geo`. The
 *   `geoContext` middleware is mounted ONCE globally at `/api/v1` in
 *   `routes/index.ts`, so `req.geo` is populated on EVERY request that
 *   reaches this controller. Its resolver ALWAYS falls back to the
 *   platform default city — `req.geo.city` is never null.
 *
 *   `req.geo` is accessed with `req.geo!` because the type is declared
 *   optional (Express.Request.geo?) — see `shared/types/express.d.ts`
 *   for why optional-in-type / always-in-practice is the correct
 *   trade-off. The non-null assertion is at each site rather than
 *   hidden in a helper, so a reader knows exactly what the invariant is.
 *
 * WHAT THIS FILE OWNS
 *
 *   1. Query/param Zod schemas. `:slug` params are validated for shape
 *      by the routes file before reaching the handler, so the service
 *      layer never has to defensively check "is this a slug or garbage?".
 *
 *   2. The response envelope for the catalog endpoints. Payloads use
 *      object keys (`{ categories }`, `{ services }`, `{ service,
 *      category, city }`, `{ banner }`) — additive growth without
 *      breaking clients.
 *
 *   3. The `BannerSlot` enum validator on `GET /catalog/banners/:slot`.
 *      A bad slot is a 422 (via `validateParams`), not a 404 — the
 *      resource (a banner for a nonexistent slot) cannot exist because
 *      the slot is a fixed set.
 *
 * WHAT THIS FILE DOES NOT DO
 *
 *   - No DB access. Service layer only.
 *   - No cache logic. Service layer only.
 *   - No async try/catch. `asyncHandler` forwards rejections.
 *   - No manual 404s. Service throws `ApiError.notFound(...)`.
 *   - No wire mapping. Service owns storage→wire.
 *   - No middleware imports. Validation middleware is composed in the
 *     routes file — this file exports the schemas, the routes file
 *     wires them. Keeping the controller free of `validateBody` /
 *     `validateQuery` imports means the controller has exactly one
 *     dependency: the service.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';

import * as catalogService from './catalog.service';

import type { RequestHandler } from 'express';
import type { BannerSlot } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Shared validators
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Slug format — lowercase letters, digits, hyphens, 2–120 chars.
 * Matches the schema constraint on Category.slug and Service.slug so a
 * request never reaches the DB with a value that could not have been
 * stored. Leading/trailing hyphens are rejected: technically legal in
 * our schema but never produced by our seed, so a client error.
 */
const slugParam = z
  .string()
  .trim()
  .min(2, 'slug must be at least 2 characters')
  .max(120, 'slug must be at most 120 characters')
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'slug must be lowercase alphanumeric with single hyphens between segments',
  );

/**
 * The 7 legal banner slots, mirroring BannerSlot from
 * @businessplus/shared-types/catalog.ts. `satisfies` makes adding a
 * slot to the union without adding it here a compile error.
 */
const BANNER_SLOTS = [
  'home_hero',
  'home_row_cta',
  'service_detail_top',
  'service_detail_side',
  'cart_top',
  'cart_bottom',
  'dashboard_banner',
] as const satisfies readonly BannerSlot[];

// ─────────────────────────────────────────────────────────────────────────────
// Schemas — exported for the routes file to wire into middleware
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `GET /catalog/services?category=<slug>`
 * Both params optional. Absent `category` = all services in this city.
 */
export const listServicesQuerySchema = z.object({
  category: slugParam.optional(),
});

export type ListServicesQuery = z.infer<typeof listServicesQuerySchema>;

export const categorySlugParamSchema = z.object({
  slug: slugParam,
});

export const serviceSlugParamSchema = z.object({
  slug: slugParam,
});

export const bannerSlotParamSchema = z.object({
  slot: z.enum(BANNER_SLOTS),
});

type CategorySlugParam = z.infer<typeof categorySlugParamSchema>;
type ServiceSlugParam = z.infer<typeof serviceSlugParamSchema>;
type BannerSlotParam = z.infer<typeof bannerSlotParamSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Param readers (single localized cast per handler)
//
// Express guarantees the param exists when the route declares it, but
// `noUncheckedIndexedAccess` widens the type to `string | undefined`.
// Each reader isolates the cast in one place.
// ─────────────────────────────────────────────────────────────────────────────

function readCategorySlug(req: { params: unknown }): string {
  const { slug } = req.params as CategorySlugParam;
  return slug;
}

function readServiceSlug(req: { params: unknown }): string {
  const { slug } = req.params as ServiceSlugParam;
  return slug;
}

function readBannerSlot(req: { params: unknown }): BannerSlot {
  const { slot } = req.params as BannerSlotParam;
  return slot;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `GET /api/v1/catalog/categories`
 * Public. All active categories, ordered by editorial `order` ascending.
 */
export const listCategories: RequestHandler = asyncHandler(async (_req, res) => {
  const categories = await catalogService.listCategories();
  sendSuccess(res, { categories }, 'Categories fetched');
});

/**
 * `GET /api/v1/catalog/categories/:slug`
 * Public. 404 if the slug is unknown or the category is inactive.
 */
export const getCategory: RequestHandler = asyncHandler(async (req, res) => {
  const category = await catalogService.getCategoryBySlug(
    readCategorySlug(req),
  );
  sendSuccess(res, { category }, 'Category fetched');
});

/**
 * `GET /api/v1/catalog/services?category=<slug>`
 * Public. City-scoped via `req.geo.city`.
 */
export const listServices: RequestHandler = asyncHandler(async (req, res) => {
  const { category } = req.query as ListServicesQuery;
  const services = await catalogService.listServicesInCity(req.geo!.city, {
    categorySlug: category,
  });
  sendSuccess(res, { services }, 'Services fetched');
});

/**
 * `GET /api/v1/catalog/services/:slug`
 * Public. Full service + parent category + resolved city.
 * 404 when the service does not exist, is inactive, OR is not offered
 * in the caller's city — same status for all three, deliberately.
 */
export const getService: RequestHandler = asyncHandler(async (req, res) => {
  const result = await catalogService.getServiceWithMetaBySlug(
    readServiceSlug(req),
    req.geo!.city,
  );
  sendSuccess(
    res,
    { service: result.service, category: result.category, city: result.city },
    'Service fetched',
  );
});

/**
 * `GET /api/v1/catalog/banners/:slot`
 * Public. Current banner for a slot in this city, or `{ banner: null }`.
 * 200 with a null payload (not 404) when nothing matches — an empty
 * slot is a normal state, not an error.
 */
export const getBanner: RequestHandler = asyncHandler(async (req, res) => {
  const banner = await catalogService.getCurrentBanner(
    readBannerSlot(req),
    req.geo!.city.id,
  );
  sendSuccess(res, { banner }, 'Banner fetched');
});