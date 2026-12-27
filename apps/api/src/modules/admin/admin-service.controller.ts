/**
 * @businessplus/api -- admin-service controller (HTTP layer)
 *
 * Thin HTTP adapters over `admin-service.service.ts`. Five endpoints:
 *
 *   GET    /api/v1/admin/services        -- list, with denormalized meta
 *   GET    /api/v1/admin/services/:id    -- one service, full body
 *   POST   /api/v1/admin/services        -- create (+ ServiceArea fan-out)
 *   PATCH  /api/v1/admin/services/:id    -- partial update
 *   DELETE /api/v1/admin/services/:id    -- hard delete (+ cascade)
 *
 * ALL ADMIN-ONLY. The `authenticate` + `authorize('admin')` chain is
 * mounted at the router level in `admin-service.routes.ts`.
 *
 * NAMING CONVENTION -- THE `Admin` PREFIX ON HANDLERS
 *
 *   Every exported handler carries an `Admin` prefix
 *   (`listAdminServices`, `createAdminService`, ...). This mirrors
 *   the sibling admin controllers and prevents a name collision with
 *   the PUBLIC catalog controller (`catalog.controller.ts`) which
 *   already exports `listServices` and `getService`.
 *
 * ---------------------------------------------------------------------
 * RESPONSE SHAPE -- UNWRAPPED FOR SINGLE-RESOURCE ENDPOINTS
 * ---------------------------------------------------------------------
 *
 *   - LIST returns a WRAPPED payload keyed by the plural noun:
 *     `{ services: [...] }`.
 *   - SINGLE-RESOURCE endpoints (GET detail, POST create, PATCH
 *     update) return the resource DIRECTLY, unwrapped.
 *   - DELETE returns `sendEmpty` -- no payload at all.
 *
 * ---------------------------------------------------------------------
 * THE TWO WIRE BOUNDARY CASTS
 * ---------------------------------------------------------------------
 *
 *   This controller carries TWO casts from the Zod-validated body
 *   into the service-layer input type:
 *
 *     1. `body.startingPrice.currency as CurrencyCode`
 *     2. `body.formSchema as unknown as FormSchema`
 *
 *   Both are shape-only casts: the Zod schema validates the WIRE
 *   SHAPE, the Service model's validators (`moneySchema` /
 *   `validateFormSchema`) validate the SEMANTIC CONTENT at save
 *   time. See "formSchema VALIDATION -- SHALLOW HERE, DEEP AT THE
 *   MODEL" below for the full reasoning.
 *
 * ---------------------------------------------------------------------
 * STARTING PRICE -- WIRE SHAPE IS MINOR UNITS
 * ---------------------------------------------------------------------
 *
 *   `Money.amountMinor` is INTEGER MINOR UNITS (fils, paisa, cents).
 *   The FRONTEND FORM does the major-unit -> minor-unit conversion.
 *
 * ---------------------------------------------------------------------
 * formSchema VALIDATION -- SHALLOW HERE, DEEP AT THE MODEL
 * ---------------------------------------------------------------------
 *
 *   The Zod schema checks the shallow shape. The DEEP validation
 *   (field `id` uniqueness, `type` in the 7-field union, option-
 *   bearing types carry `options`) lives on the Service model's
 *   `validateFormSchema` custom validator.
 *
 *   The Zod schema uses `.passthrough()` on the field-item shape so
 *   the deep validator on the model receives every key the caller
 *   sent, not just the two it shape-checks.
 *
 *   KNOWN GAP: a formSchema that passes the shallow check but fails
 *   the model's deep check produces a Mongoose `ValidationError`,
 *   which currently maps to a 500 rather than a 422. Tracked
 *   follow-up.
 *
 * ---------------------------------------------------------------------
 * mediaPublicIds -- NOW ON BOTH CREATE AND UPDATE (REVISED FROM v34.0)
 * ---------------------------------------------------------------------
 *
 *   A previous revision of this controller accepted `mediaPublicIds`
 *   on UPDATE only. The create path hardcoded an empty array, and
 *   the ServiceForm rendered its media manager in edit mode only.
 *   That split forced operators into a two-step "create then
 *   re-open to attach" flow for what is fundamentally one authoring
 *   action.
 *
 *   Both endpoints now accept the field:
 *
 *     - CREATE: `mediaPublicIds` is OPTIONAL. Absent or `[]` stores
 *       an empty array (the previous default). A non-empty array
 *       stores those IDs as the service's initial media. The
 *       assets must ALREADY exist in the `media_assets` registry --
 *       the ServiceMediaManager uploads them before submit.
 *
 *     - UPDATE: `mediaPublicIds` retains its THREE-STATE semantics:
 *       absent / `[]` (clear) / non-empty (replace).
 *
 *   The Zod validator (`mediaPublicIdsSchema`) is shared by both
 *   schemas -- a non-empty array of non-empty strings, deduplicated.
 *
 * ---------------------------------------------------------------------
 * WHY THE ObjectId PARAM SCHEMA IS A STRICT 24-HEX REGEX
 * ---------------------------------------------------------------------
 *
 *   `mongoose.Types.ObjectId.isValid()` accepts a broader set of
 *   inputs than the BSON ObjectId constructor emits. The strict
 *   regex rejects malformed ids at the wire with a clean 422
 *   instead of a CastError-driven 500.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendCreated, sendEmpty, sendSuccess } from '../../shared/core/ApiResponse';

import * as serviceService from './admin-service.service';

import type { CurrencyCode, FormSchema } from '@businessplus/shared-types';
import type { RequestHandler } from 'express';

// -----------------------------------------------------------------------------
// Shared sub-schemas
// -----------------------------------------------------------------------------

/**
 * Slug format -- lowercase alphanumeric with single hyphens between
 * segments, 2-120 characters. Mirrors the Service model's slug
 * constraints.
 */
const slugSchema = z
  .string()
  .trim()
  .min(2, 'slug must be at least 2 characters')
  .max(120, 'slug must be at most 120 characters')
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'slug must be lowercase alphanumeric with single hyphens between segments',
  );

/**
 * SEO override field. Non-empty when present, nullable to clear,
 * absent to leave unchanged.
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
 * `Money` sub-document body schema. See "THE TWO WIRE BOUNDARY
 * CASTS" in the file header for the currency validation rationale.
 */
const moneyBodySchema = z.object({
  amountMinor: z
    .number()
    .int('amountMinor must be an integer number of minor units')
    .nonnegative('amountMinor must be >= 0'),
  currency: z
    .string()
    .trim()
    .min(1, 'currency is required')
    .max(8, 'currency must be a short code'),
});

/**
 * Shallow `FormSchema` shape. See "formSchema VALIDATION -- SHALLOW
 * HERE, DEEP AT THE MODEL" in the file header.
 */
const formSchemaShallowSchema = z
  .object({
    version: z
      .number()
      .int('formSchema.version must be an integer')
      .positive('formSchema.version must be >= 1'),
    fields: z
      .array(
        z
          .object({
            id: z.string().min(1, 'each field must have a non-empty id'),
            type: z.string().min(1, 'each field must have a type'),
          })
          .passthrough(),
      ),
  })
  .passthrough();

/**
 * `mediaPublicIds` array schema -- shared by both the create and
 * update body schemas. Each id must be a non-empty string; duplicates
 * are rejected.
 *
 * See "mediaPublicIds -- NOW ON BOTH CREATE AND UPDATE" in the file
 * header for the difference in how the two endpoints USE this
 * schema:
 *
 *   - CREATE: `.optional()` -> absent means "no media"; a present
 *     array is the service's initial media.
 *   - UPDATE: `.optional()` -> absent means "leave untouched"; a
 *     present array (including `[]`) replaces the current one.
 */
const mediaPublicIdsSchema = z
  .array(z.string().trim().min(1, 'each mediaPublicId must be non-empty'))
  .superRefine((ids, ctx) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate mediaPublicId "${id}"`,
          path: [ids.indexOf(id)],
        });
        return;
      }
      seen.add(id);
    }
  });

// -----------------------------------------------------------------------------
// Body schemas -- exported for the routes file to wire into middleware
// -----------------------------------------------------------------------------

/**
 * `POST /admin/services` request body. Matches `CreateServiceInput`
 * EXCEPT that `startingPrice.currency` and `formSchema` are typed
 * loosely by Zod -- both are cast at the handler boundary.
 */
export const createServiceBodySchema = z.object({
  categoryId: z
    .string()
    .regex(/^[a-f\d]{24}$/i, 'categoryId must be a 24-character hex ObjectId'),
  name: z
    .string()
    .trim()
    .min(1, 'name is required')
    .max(200, 'name must be at most 200 characters'),
  slug: slugSchema,
  shortDescription: z
    .string()
    .trim()
    .min(1, 'shortDescription is required')
    .max(280, 'shortDescription must be at most 280 characters'),
  description: z
    .string()
    .trim()
    .min(1, 'description is required')
    .max(20000, 'description must be at most 20000 characters'),
  startingPrice: moneyBodySchema.optional(),
  extraStartingPrices: z.array(moneyBodySchema).max(20).optional(),
  formSchema: formSchemaShallowSchema,
  mediaPublicIds: mediaPublicIdsSchema.optional(),
  metaTitle: metaOverrideSchema('metaTitle', 200).optional(),
  metaDescription: metaOverrideSchema('metaDescription', 500).optional(),
  order: z
    .number()
    .int('order must be an integer')
    .min(0, 'order must be >= 0'),
});

export type CreateServiceBody = z.infer<typeof createServiceBodySchema>;

/**
 * `PATCH /admin/services/:id` request body. Same loose-type notes as
 * `createServiceBodySchema`.
 */
export const updateServiceBodySchema = z.object({
  categoryId: z
    .string()
    .regex(/^[a-f\d]{24}$/i, 'categoryId must be a 24-character hex ObjectId')
    .optional(),
  name: z
    .string()
    .trim()
    .min(1, 'name is required')
    .max(200, 'name must be at most 200 characters')
    .optional(),
  slug: slugSchema.optional(),
  shortDescription: z
    .string()
    .trim()
    .min(1, 'shortDescription is required')
    .max(280, 'shortDescription must be at most 280 characters')
    .optional(),
  description: z
    .string()
    .trim()
    .min(1, 'description is required')
    .max(20000, 'description must be at most 20000 characters')
    .optional(),
  startingPrice: moneyBodySchema.nullable().optional(),
  extraStartingPrices: z.array(moneyBodySchema).max(20).optional(),
  formSchema: formSchemaShallowSchema.optional(),
  mediaPublicIds: mediaPublicIdsSchema.optional(),
  metaTitle: metaOverrideSchema('metaTitle', 200).optional(),
  metaDescription: metaOverrideSchema('metaDescription', 500).optional(),
  isActive: z.boolean().optional(),
  order: z
    .number()
    .int('order must be an integer')
    .min(0, 'order must be >= 0')
    .optional(),
});

export type UpdateServiceBody = z.infer<typeof updateServiceBodySchema>;

/**
 * `:id` param for the detail / update / delete endpoints.
 */
export const adminServiceIdParamSchema = z.object({
  id: z
    .string()
    .regex(/^[a-f\d]{24}$/i, 'id must be a 24-character hex ObjectId'),
});

type AdminServiceIdParam = z.infer<typeof adminServiceIdParamSchema>;

// -----------------------------------------------------------------------------
// Param reader
// -----------------------------------------------------------------------------

function readServiceId(req: { params: unknown }): string {
  const { id } = req.params as AdminServiceIdParam;
  return id;
}

// -----------------------------------------------------------------------------
// Handlers
// -----------------------------------------------------------------------------

/**
 * `GET /api/v1/admin/services`
 * Admin. Every service (active and inactive), sorted by editorial
 * `order`, each decorated with its denormalized category meta and
 * city counts.
 *
 * Response is WRAPPED: `{ services: [...] }`.
 */
export const listAdminServices: RequestHandler = asyncHandler(async (_req, res) => {
  const services = await serviceService.listServices();
  sendSuccess(res, { services }, 'Services fetched');
});

/**
 * `GET /api/v1/admin/services/:id`
 * Admin. One service, full body plus the denormalized meta.
 *
 * Response is UNWRAPPED.
 *
 * Errors:
 *   - 422 VALIDATION_FAILED -- `:id` is not a 24-hex ObjectId
 *   - 404 SERVICE_NOT_FOUND -- no service with that id
 */
export const getAdminService: RequestHandler = asyncHandler(async (req, res) => {
  const service = await serviceService.getServiceById(readServiceId(req));
  sendSuccess(res, service, 'Service fetched');
});

/**
 * `POST /api/v1/admin/services`
 * Admin. Creates a new service AND fans out a ServiceArea row for
 * every active city. `isActive` defaults to `true`.
 *
 * `mediaPublicIds` is OPTIONAL: absent/empty means "no media yet"; a
 * non-empty array attaches those (already-registered) assets. See
 * "mediaPublicIds -- NOW ON BOTH CREATE AND UPDATE" in the file
 * header.
 *
 * Response is UNWRAPPED. Carries the correct `cityCount` (the
 * fan-out has completed by the time the response is sent) and the
 * media array as stored.
 *
 * Errors:
 *   - 422 VALIDATION_FAILED           -- body failed schema
 *   - 409 SERVICE_SLUG_CONFLICT       -- another service owns the slug
 *   - 404 SERVICE_CATEGORY_NOT_FOUND  -- categoryId does not resolve
 *   - 400 SERVICE_CATEGORY_INACTIVE   -- the category exists but is
 *                                        not active
 */
export const createAdminService: RequestHandler = asyncHandler(async (req, res) => {
  const body = req.body as CreateServiceBody;

  const service = await serviceService.createService({
    categoryId: body.categoryId,
    name: body.name,
    slug: body.slug,
    shortDescription: body.shortDescription,
    description: body.description,
    startingPrice: body.startingPrice
      ? {
          amountMinor: body.startingPrice.amountMinor,
          currency: body.startingPrice.currency as CurrencyCode,
        }
      : undefined,
    extraStartingPrices: body.extraStartingPrices?.map((p) => ({
      amountMinor: p.amountMinor,
      currency: p.currency as CurrencyCode,
    })),
    formSchema: body.formSchema as unknown as FormSchema,
    mediaPublicIds: body.mediaPublicIds ?? [],
    metaTitle: body.metaTitle,
    metaDescription: body.metaDescription,
    order: body.order,
  });

  sendCreated(res, service, 'Service created');
});

/**
 * `PATCH /api/v1/admin/services/:id`
 * Admin. Partial update. Absent keys are untouched; explicit `null`
 * on `startingPrice` / `metaTitle` / `metaDescription` clears.
 * `mediaPublicIds` accepts three-state semantics.
 *
 * Response is UNWRAPPED.
 *
 * Errors:
 *   - 422 VALIDATION_FAILED           -- `:id` malformed, or body
 *                                        failed schema
 *   - 404 SERVICE_NOT_FOUND           -- no service with that id
 *   - 409 SERVICE_SLUG_CONFLICT       -- the new slug is owned by
 *                                        another service
 *   - 404 SERVICE_CATEGORY_NOT_FOUND  -- a categoryId change points
 *                                        at a missing category
 *
 * NOTE: `SERVICE_CATEGORY_INACTIVE` is NOT thrown on update -- the
 * check is create-only.
 */
export const updateAdminService: RequestHandler = asyncHandler(async (req, res) => {
  const body = req.body as UpdateServiceBody;

  const startingPricePatch =
    body.startingPrice === undefined
      ? undefined
      : body.startingPrice === null
        ? null
        : {
            amountMinor: body.startingPrice.amountMinor,
            currency: body.startingPrice.currency as CurrencyCode,
          };

  const formSchemaPatch =
    body.formSchema === undefined
      ? undefined
      : (body.formSchema as unknown as FormSchema);

  const service = await serviceService.updateServiceById(
    readServiceId(req),
    {
      categoryId: body.categoryId,
      name: body.name,
      slug: body.slug,
      shortDescription: body.shortDescription,
      description: body.description,
      startingPrice: startingPricePatch,
      extraStartingPrices: body.extraStartingPrices?.map((p) => ({
        amountMinor: p.amountMinor,
        currency: p.currency as CurrencyCode,
      })),
      formSchema: formSchemaPatch,
      mediaPublicIds: body.mediaPublicIds,
      metaTitle: body.metaTitle,
      metaDescription: body.metaDescription,
      isActive: body.isActive,
      order: body.order,
    },
  );

  sendSuccess(res, service, 'Service updated');
});

/**
 * `DELETE /api/v1/admin/services/:id`
 * Admin. Hard delete. Cascades ServiceArea rows BEFORE deleting the
 * service itself.
 *
 * No response payload (`sendEmpty`).
 *
 * Errors:
 *   - 422 VALIDATION_FAILED -- `:id` is not a 24-hex ObjectId
 *   - 404 SERVICE_NOT_FOUND -- no service with that id
 */
export const deleteAdminService: RequestHandler = asyncHandler(async (req, res) => {
  await serviceService.deleteServiceById(readServiceId(req));
  sendEmpty(res, 'Service deleted');
});