/**
 * @businessplus/api -- admin-category controller (HTTP layer)
 *
 * Thin HTTP adapters over `admin-category.service.ts`. Five endpoints:
 *
 *   GET    /api/v1/admin/categories        -- list, with service counts
 *   GET    /api/v1/admin/categories/:id    -- one category, with count
 *   POST   /api/v1/admin/categories        -- create
 *   PATCH  /api/v1/admin/categories/:id    -- partial update
 *   DELETE /api/v1/admin/categories/:id    -- hard delete (in-use blocked)
 *
 * ALL ADMIN-ONLY. The `authenticate` + `authorize('admin')` chain is
 * mounted at the router level in `admin-category.routes.ts`.
 *
 * NAMING CONVENTION -- THE `Admin` PREFIX ON HANDLERS
 *
 *   Every exported handler carries an `Admin` prefix
 *   (`listAdminCategories`, `createAdminCategory`, ...). This mirrors
 *   `admin-city.controller.ts` and `admin-country.controller.ts`, and
 *   it prevents a name collision with the PUBLIC catalog controller
 *   (`catalog.controller.ts`) which already exports `listCategories`
 *   and `getCategory` for the customer-facing read surface.
 *
 *   The param schema follows the same rule:
 *   `adminCategoryIdParamSchema` (matching `adminCityIdParamSchema`).
 *   Body schemas do NOT carry the prefix -- `createCategoryBodySchema`
 *   / `updateCategoryBodySchema` -- mirroring `createCityBodySchema` /
 *   `updateCityBodySchema`.
 *
 * ---------------------------------------------------------------------
 * RESPONSE SHAPE -- UNWRAPPED FOR SINGLE-RESOURCE ENDPOINTS
 * ---------------------------------------------------------------------
 *
 *   This is the one file in the slice where the envelope shape
 *   carries a real convention, and getting it wrong produced a
 *   silent-empty-render bug the first time this slice ran.
 *
 *   THE RULE, matching every sibling admin controller:
 *
 *     - LIST endpoint returns a WRAPPED payload keyed by the plural
 *       noun: `{ categories: [...] }`. The wrapper exists because a
 *       paginated list would carry `total` / `page` / `pageSize`
 *       alongside the array, and the plural key keeps that shape
 *       stable. Categories today carry no pagination metadata, but
 *       the wrapper is the convention.
 *
 *     - SINGLE-RESOURCE endpoints (GET detail, POST create, PATCH
 *       update) return the resource DIRECTLY, unwrapped. There is
 *       nothing else to group it with, and wrapping it makes the
 *       client's `authedApiFetch<T>(...)` return `{ category: T }`
 *       instead of `T` -- a shape mismatch the TypeScript annotation
 *       cannot catch because the client types `data` generically.
 *
 *     - DELETE returns `sendEmpty` -- no payload at all.
 *
 *   A previous revision of this file wrapped the create / detail /
 *   update responses in `{ category }`, and every consumer silently
 *   read `undefined` for every field: the detail page rendered with
 *   empty inputs, "undefined services", and a spurious "Inactive"
 *   tag; the create form's `result.category.id` was `undefined`. The
 *   fix is exactly this -- the three calls below pass the resource
 *   itself as `data`, matching the sibling controllers.
 *
 * WHAT THIS FILE OWNS
 *
 *   1. Zod schemas for the body and the `:id` param. The routes file
 *      wires them into `validateBody` / `validateParams` before the
 *      handlers run.
 *
 *   2. The response envelope shape for the category endpoints.
 *
 *   3. The translation from service-layer typed errors into the
 *      standard error envelope (delegated to `errorHandler.ts` via
 *      `asyncHandler` -- this file does NOT catch domain errors).
 *
 * WHY THE ObjectId PARAM SCHEMA IS A STRICT 24-HEX REGEX
 *
 *   `mongoose.Types.ObjectId.isValid()` accepts a broader set of
 *   inputs than the BSON ObjectId constructor emits -- notably any
 *   12-byte string. The strict regex rejects malformed ids at the
 *   wire layer with a clean 422 instead of a CastError-driven 500
 *   deeper in the stack.
 *
 * WHY metaTitle / metaDescription REJECT EMPTY STRING
 *
 *   An empty override is semantically meaningless (it is `null` with
 *   extra steps) and it defeats the "clear the override by sending
 *   null" contract the update endpoint documents. The wire layer
 *   rejects `''` with a message that points the caller at `null`.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendCreated, sendEmpty, sendSuccess } from '../../shared/core/ApiResponse';

import * as categoryService from './admin-category.service';

import type { RequestHandler } from 'express';

// -----------------------------------------------------------------------------
// Schemas -- exported for the routes file to wire into middleware
// -----------------------------------------------------------------------------

/**
 * Slug format -- lowercase alphanumeric with single hyphens between
 * segments, 2-80 characters. Mirrors the Category model's slug
 * constraints (maxlength 80 on Category; services use 120).
 */
const slugSchema = z
  .string()
  .trim()
  .min(2, 'slug must be at least 2 characters')
  .max(80, 'slug must be at most 80 characters')
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'slug must be lowercase alphanumeric with single hyphens between segments',
  );

/**
 * SEO override field. Non-empty when present, nullable to clear, and
 * absent for "do not touch". The three states matter:
 *
 *   - absent (undefined) -- leave the current value alone
 *   - null               -- explicitly clear the override
 *   - string             -- set the override
 */
function metaOverrideSchema(field: string, maxLength: number) {
  return z
    .string()
    .trim()
    .min(
      1,
      `${field} cannot be empty -- send null to clear the override, or omit it to leave it unchanged`,
    )
    .max(maxLength, `${field} must be at most ${maxLength} characters`)
    .nullable();
}

/**
 * `POST /admin/categories` request body. `isActive` is deliberately
 * absent -- a newly created category defaults to `true` at the
 * service layer.
 */
export const createCategoryBodySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'name is required')
    .max(120, 'name must be at most 120 characters'),
  slug: slugSchema,
  description: z
    .string()
    .trim()
    .min(1, 'description is required')
    .max(2000, 'description must be at most 2000 characters'),
  icon: z
    .string()
    .trim()
    .min(1, 'icon is required')
    .max(60, 'icon must be at most 60 characters'),
  order: z
    .number()
    .int('order must be an integer')
    .min(0, 'order must be >= 0'),
  metaTitle: metaOverrideSchema('metaTitle', 200).optional(),
  metaDescription: metaOverrideSchema('metaDescription', 500).optional(),
});

export type CreateCategoryBody = z.infer<typeof createCategoryBodySchema>;

/**
 * `PATCH /admin/categories/:id` request body. Every field optional --
 * PATCH semantics, not PUT. An empty object is legal: the service
 * short-circuits the write and returns the current state unchanged.
 */
export const updateCategoryBodySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'name is required')
    .max(120, 'name must be at most 120 characters')
    .optional(),
  slug: slugSchema.optional(),
  description: z
    .string()
    .trim()
    .min(1, 'description is required')
    .max(2000, 'description must be at most 2000 characters')
    .optional(),
  icon: z
    .string()
    .trim()
    .min(1, 'icon is required')
    .max(60, 'icon must be at most 60 characters')
    .optional(),
  order: z
    .number()
    .int('order must be an integer')
    .min(0, 'order must be >= 0')
    .optional(),
  isActive: z.boolean().optional(),
  metaTitle: metaOverrideSchema('metaTitle', 200).optional(),
  metaDescription: metaOverrideSchema('metaDescription', 500).optional(),
});

export type UpdateCategoryBody = z.infer<typeof updateCategoryBodySchema>;

/**
 * `:id` param for the detail / update / delete endpoints. Strict
 * 24-hex-char ObjectId.
 */
export const adminCategoryIdParamSchema = z.object({
  id: z
    .string()
    .regex(/^[a-f\d]{24}$/i, 'id must be a 24-character hex ObjectId'),
});

type AdminCategoryIdParam = z.infer<typeof adminCategoryIdParamSchema>;

// -----------------------------------------------------------------------------
// Param reader (single localized cast per handler)
// -----------------------------------------------------------------------------

function readCategoryId(req: { params: unknown }): string {
  const { id } = req.params as AdminCategoryIdParam;
  return id;
}

// -----------------------------------------------------------------------------
// Handlers
// -----------------------------------------------------------------------------

/**
 * `GET /api/v1/admin/categories`
 * Admin. Every category (active and inactive), sorted by editorial
 * `order`, each decorated with its service count.
 *
 * Response is WRAPPED: `{ categories: [...] }`. See "RESPONSE SHAPE"
 * in the file header.
 */
export const listAdminCategories: RequestHandler = asyncHandler(async (_req, res) => {
  const categories = await categoryService.listCategories();
  sendSuccess(res, { categories }, 'Categories fetched');
});

/**
 * `GET /api/v1/admin/categories/:id`
 * Admin. One category, decorated with its service count.
 *
 * Response is UNWRAPPED: the category itself is the `data` payload.
 * See "RESPONSE SHAPE" in the file header for why wrapping here
 * caused a silent empty render on the first slice pass.
 *
 * Errors:
 *   - 422 VALIDATION_FAILED -- `:id` is not a 24-hex ObjectId
 *   - 404 CATEGORY_NOT_FOUND -- no category with that id
 */
export const getAdminCategory: RequestHandler = asyncHandler(async (req, res) => {
  const category = await categoryService.getCategoryById(readCategoryId(req));
  sendSuccess(res, category, 'Category fetched');
});

/**
 * `POST /api/v1/admin/categories`
 * Admin. Creates a new category. `isActive` defaults to `true`.
 *
 * Response is UNWRAPPED: the created category is the `data` payload.
 * The client's `result.category.id` reads from this -- a wrapped
 * response made that id `undefined` on the first slice pass.
 *
 * Errors:
 *   - 422 VALIDATION_FAILED -- body failed schema
 *   - 409 CATEGORY_SLUG_CONFLICT -- another category owns the slug
 */
export const createAdminCategory: RequestHandler = asyncHandler(async (req, res) => {
  const body = req.body as CreateCategoryBody;
  const category = await categoryService.createCategory(body);
  sendCreated(res, category, 'Category created');
});

/**
 * `PATCH /api/v1/admin/categories/:id`
 * Admin. Partial update. Absent keys are untouched; explicit `null`
 * on `metaTitle` / `metaDescription` clears the override.
 *
 * Response is UNWRAPPED: the updated category is the `data` payload.
 *
 * Errors:
 *   - 422 VALIDATION_FAILED -- `:id` malformed, or body failed schema
 *   - 404 CATEGORY_NOT_FOUND -- no category with that id
 *   - 409 CATEGORY_SLUG_CONFLICT -- the new slug is owned by another row
 */
export const updateAdminCategory: RequestHandler = asyncHandler(async (req, res) => {
  const body = req.body as UpdateCategoryBody;
  const category = await categoryService.updateCategoryById(
    readCategoryId(req),
    body,
  );
  sendSuccess(res, category, 'Category updated');
});

/**
 * `DELETE /api/v1/admin/categories/:id`
 * Admin. Hard delete. Blocked when any service still references the
 * category.
 *
 * No response payload (`sendEmpty`).
 *
 * Errors:
 *   - 422 VALIDATION_FAILED -- `:id` is not a 24-hex ObjectId
 *   - 404 CATEGORY_NOT_FOUND -- no category with that id
 *   - 409 CATEGORY_IN_USE -- one or more services reference this category
 */
export const deleteAdminCategory: RequestHandler = asyncHandler(async (req, res) => {
  await categoryService.deleteCategoryById(readCategoryId(req));
  sendEmpty(res, 'Category deleted');
});