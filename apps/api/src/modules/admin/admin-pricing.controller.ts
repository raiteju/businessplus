/**
 * @businessplus/api -- admin pricing controller (HTTP layer)
 *
 * Thin HTTP adapter over `admin-pricing.service.ts` for the ADMIN
 * pricing management surface. Six endpoints:
 *
 *   GET    /api/v1/admin/pricing                     -- list all
 *                                                       countries with
 *                                                       pricing state
 *   GET    /api/v1/admin/pricing/:countryId          -- one catalog
 *                                                       (draft or
 *                                                       active)
 *   POST   /api/v1/admin/pricing/:countryId/enable   -- create draft
 *   PATCH  /api/v1/admin/pricing/:countryId          -- edit draft
 *   POST   /api/v1/admin/pricing/:countryId/activate -- publish
 *   POST   /api/v1/admin/pricing/:countryId/deactivate -- unpublish
 *
 * ALL routes authenticated AND restricted to `role: 'admin'`.
 *
 * ---------------------------------------------------------------------
 * WHY THE ACTIONS ARE SUB-PATHS (NOT TOP-LEVEL VERBS)
 * ---------------------------------------------------------------------
 *
 *   The three state transitions (`enable`, `activate`, `deactivate`)
 *   are mounted as `POST /:countryId/<verb>`, not as
 *   `POST /<verb>/:countryId`.
 *
 *   Reasoning: the operation acts on ONE specific resource -- the
 *   catalog for one country. The countryId is the resource
 *   identifier, and the verb describes the transition being applied
 *   to it. This is the same shape as:
 *
 *     POST /admin/users/:id/suspend
 *     POST /admin/users/:id/reinstate
 *     POST /admin/providers/:id/verify
 *     POST /admin/providers/:id/reject
 *     POST /admin/countries/enable   ← different shape; see below
 *
 *   The country `/enable` endpoint is the one exception in the
 *   codebase -- it takes the country code in the BODY, not as a
 *   path segment, because the "enable a country" operation is
 *   "create this well-known country from the ISO list", not "act on
 *   an existing country resource". That distinction does not apply
 *   here: the pricing enable acts on an EXISTING country (already in
 *   the DB), so the countryId is a legitimate path parameter.
 *
 * ---------------------------------------------------------------------
 * THE COUNTRYID PARAM IS A MONGO OBJECTID, NOT A COUNTRY CODE
 * ---------------------------------------------------------------------
 *
 *   All six routes use the Country's Mongo ObjectId, not its ISO
 *   alpha-2 code. The reasoning:
 *
 *     1. The service resolves the parent Country by `_id` (via
 *        `findCountryById`), then the catalog by `countryId`. Using
 *        the code would require an extra lookup to convert code →
 *        id inside every handler.
 *
 *     2. The admin list view already returns `countryId` as the row
 *        key, so the Web layer has the id in hand without needing
 *        to know the code.
 *
 *     3. `admin-city.routes` uses the same pattern for its
 *        `/admin/cities/:id` routes; consistency across the admin
 *        surface means an operator scanning a URL can always assume
 *        `/admin/<resource>/<objectId>`.
 *
 * ---------------------------------------------------------------------
 * THE ZOD SCHEMAS MIRROR THE WIRE CONTRACT EXACTLY
 * ---------------------------------------------------------------------
 *
 *   `updatePricingBodySchema` validates the shape declared in
 *   `packages/shared-types/src/admin-pricing.ts`
 *   (`UpdatePricingCatalogInput`). Every field is optional; an
 *   empty body `{}` is a legal no-op.
 *
 *   The nested `creditPacks`, `subscriptions`, and `tax` objects
 *   are validated with `.strict()` sub-schemas -- a client sending
 *   an unexpected field gets a 422 rather than the field being
 *   silently stripped. This matters because the pricing data is
 *   money: a stray `discountPercent` field being silently ignored
 *   would mean the admin THINKS they set a discount and the catalog
 *   has no such field.
 *
 *   ARRAY SEMANTICS (see the wire contract for the full argument):
 *   `creditPacks` and `subscriptions` follow whole-array
 *   replacement. Sending the array replaces the current array;
 *   sending nothing leaves it alone. There is no per-element patch
 *   command -- the admin form always sends the full array from its
 *   current state.
 *
 * ---------------------------------------------------------------------
 * WHY NO SEPARATE BODY SCHEMA FOR ENABLE / ACTIVATE / DEACTIVATE
 * ---------------------------------------------------------------------
 *
 *   Those three endpoints carry NO body. They identify their target
 *   entirely through the `:countryId` path parameter.
 *
 *   `validateParams(adminPricingCountryIdParamSchema)` is the only
 *   middleware each needs. The service applies the state-machine
 *   guards; the controller does no additional parsing.
 *
 * ---------------------------------------------------------------------
 * ROUTE ORDERING
 * ---------------------------------------------------------------------
 *
 *   The three sub-path routes (`/:countryId/enable`,
 *   `/:countryId/activate`, `/:countryId/deactivate`) are two-segment
 *   paths whose FIRST segment is `:countryId`. The single-segment
 *   `PATCH /:countryId` and `GET /:countryId` routes are NOT in
 *   competition with them -- Express matches by path length and
 *   segment count, and a two-segment POST never matches a
 *   one-segment PATCH.
 *
 *   There is NO static-before-param constraint on this router: the
 *   only static route is `GET /` (the list), which has zero
 *   competing params. Same "no ordering constraint owed" posture as
 *   `admin-city.routes.ts`.
 *
 *   The routes file declares them in reading order (list, detail,
 *   enable, update, activate, deactivate) rather than by Express
 *   matching priority, because matching priority does not vary
 *   between them.
 *
 * ---------------------------------------------------------------------
 * RESPONSE ENVELOPE
 * ---------------------------------------------------------------------
 *
 *   All success responses use `sendSuccess(res, data, message)`.
 *   The list wraps its payload as `{ countries: [...] }` -- no
 *   pagination envelope, because the list is unpaginated by design
 *   (bounded by the number of countries in the platform).
 *
 *   Error responses are shaped by `errorHandler`; the `code` field
 *   surfaces from every `AdminPricingError` throw site in
 *   `admin-pricing.service.ts`. See that file's "TRACKED
 *   FOLLOW-UPS" for the one outstanding task on `errorHandler`
 *   (adding the PRICING_* codes to its DOMAIN_ERROR_STATUS map).
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - NO business logic. Every guard is enforced in the service.
 *     The controller parses, invokes, and serializes.
 *
 *   - NO Zod schema for the response body. The service returns
 *     `AdminPricingCountrySummary` / `AdminPricingCatalogView`
 *     directly, and TypeScript guarantees the shape. Zod is for
 *     INPUT validation -- the outbound side is typed end-to-end.
 *
 *   - NO cache invalidation. The Web Server Actions handle
 *     `revalidatePath('/', 'layout')`. The admin API is stateless.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as adminPricingService from './admin-pricing.service';

import type { RequestHandler } from 'express';

// ---------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------

/**
 * MongoDB ObjectId format -- 24 hex characters, anchored at both
 * ends. Same regex as the sibling admin controllers.
 */
const objectIdString = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'must be a 24-character ObjectId');

/**
 * Tax mode values. Mirrors `TaxMode` in shared-types.
 */
const TAX_MODES = ['inclusive', 'exclusive'] as const;

/**
 * Purchasable subscription tiers. Mirrors `PayableSubscriptionTier`
 * in shared-types. `'inactive'` is NOT included -- it is a sentinel
 * state, not a purchasable tier.
 */
const PAYABLE_TIERS = ['limited', 'full'] as const;

// ---------------------------------------------------------------------
// Schemas -- exported for the routes file to wire into middleware
// ---------------------------------------------------------------------

/**
 * `:countryId` path param for every `/admin/pricing/:countryId` route.
 */
export const adminPricingCountryIdParamSchema = z.object({
  countryId: objectIdString,
});

export type AdminPricingCountryIdParam = z.infer<
  typeof adminPricingCountryIdParamSchema
>;

/**
 * One credit pack. `.strict()` rejects unknown fields -- see the
 * file header "THE ZOD SCHEMAS MIRROR THE WIRE CONTRACT EXACTLY"
 * for the reasoning.
 *
 * `size` must be a positive integer (min 1, integer check).
 * `amountMinor` must be a non-negative integer (money is always
 * integer minor units).
 * `popular` is a required boolean; the service enforces "at most
 * one pack marked popular" as a cross-array rule.
 */
const creditPackSchema = z
  .object({
    size: z
      .number()
      .int('credit pack size must be a whole number')
      .min(1, 'credit pack size must be at least 1'),
    amountMinor: z
      .number()
      .int('amountMinor must be a whole number (minor units)')
      .min(0, 'amountMinor must be non-negative'),
    popular: z.boolean(),
  })
  .strict();

/**
 * One subscription tier's pricing. `.strict()` rejects unknown
 * fields.
 *
 * All three period prices are required -- the codebase does not
 * support hiding individual periods yet (see the wire contract's
 * `SubscriptionTierPricing` docstring).
 */
const subscriptionTierSchema = z
  .object({
    tier: z.enum(PAYABLE_TIERS),
    monthly: z
      .number()
      .int('monthly price must be a whole number (minor units)')
      .min(0, 'monthly price must be non-negative'),
    quarterly: z
      .number()
      .int('quarterly price must be a whole number (minor units)')
      .min(0, 'quarterly price must be non-negative'),
    yearly: z
      .number()
      .int('yearly price must be a whole number (minor units)')
      .min(0, 'yearly price must be non-negative'),
  })
  .strict();

/**
 * Tax configuration. `.strict()` rejects unknown fields.
 *
 * `rateBasisPoints` upper bound (10000 = 100%) is a data-entry guard
 * -- see the PricingCatalog model header for the reasoning.
 * `label` is a short human-readable string ("VAT", "GST", "Sales
 * tax") rendered verbatim on receipts; length is bounded by the
 * model's own max.
 */
const taxSchema = z
  .object({
    mode: z.enum(TAX_MODES),
    rateBasisPoints: z
      .number()
      .int('rateBasisPoints must be a whole number')
      .min(0, 'rateBasisPoints must be non-negative')
      .max(10000, 'rateBasisPoints must be at most 10000 (100%)'),
    label: z
      .string()
      .trim()
      .min(1, 'tax label cannot be empty')
      .max(40, 'tax label must be at most 40 characters'),
  })
  .strict();

/**
 * `PATCH /admin/pricing/:countryId` body. Every field is optional;
 * an empty body `{}` is a legal no-op.
 *
 * The `.strict()` on the OUTER object rejects unknown top-level
 * fields -- a client sending `{ foo: 'bar' }` gets a 422, not a
 * silent no-op write. The nested objects also use `.strict()`
 * via their own schemas.
 */
export const updatePricingBodySchema = z
  .object({
    creditPurchaseEnabled: z.boolean().optional(),
    subscriptionEnabled: z.boolean().optional(),
    creditPacks: z.array(creditPackSchema).optional(),
    subscriptions: z.array(subscriptionTierSchema).optional(),
    tax: taxSchema.optional(),
  })
  .strict();

export type UpdatePricingBody = z.infer<typeof updatePricingBodySchema>;

// ---------------------------------------------------------------------
// Param and body readers -- single localized casts
// ---------------------------------------------------------------------

/**
 * Read the validated `:countryId` path param. Safe cast because the
 * routes file wires `adminPricingCountryIdParamSchema` through
 * `validateParams`.
 */
function readCountryIdParam(req: {
  params: unknown;
}): AdminPricingCountryIdParam {
  return req.params as AdminPricingCountryIdParam;
}

/**
 * Read the validated update body. Safe cast because the routes file
 * wires `updatePricingBodySchema` through `validateBody`.
 */
function readUpdateBody(req: { body: unknown }): UpdatePricingBody {
  return req.body as UpdatePricingBody;
}

/**
 * Extract the acting admin's User id from the authenticated request.
 * Used by every write handler to populate `updatedBy` on the
 * catalog.
 *
 * `requireAuth` throws if no user is attached; every write handler
 * calls it first thing, so this function's `userId` access is safe
 * after that call.
 */
function readActorUserId(req: unknown): string {
  const user = requireAuth(req as Parameters<typeof requireAuth>[0]);
  return user.userId;
}

// ---------------------------------------------------------------------
// Handlers -- list
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/pricing`
 *
 * List every country with its pricing state. Unpaginated -- see the
 * service header "WHY THE LIST IS UNPAGINATED".
 *
 * Response shape:
 *   {
 *     "success": true,
 *     "data": { "countries": [...] },
 *     "message": "Pricing overview fetched"
 *   }
 */
export const listAdminPricing: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const countries = await adminPricingService.listCountriesWithPricingState();
    sendSuccess(res, { countries }, 'Pricing overview fetched');
  },
);

// ---------------------------------------------------------------------
// Handlers -- detail
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/pricing/:countryId`
 *
 * Fetch one country's catalog (draft or active).
 *
 * 404s via `PRICING_CATALOG_NOT_FOUND` when no catalog exists for
 * the country -- the Web app's `notFound()` renders.
 */
export const getAdminPricingCatalog: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const { countryId } = readCountryIdParam(req);
    const catalog = await adminPricingService.getCatalogByCountryId(
      countryId,
    );
    sendSuccess(res, catalog, 'Pricing catalog fetched');
  },
);

// ---------------------------------------------------------------------
// Handlers -- enable (create draft)
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/pricing/:countryId/enable`
 *
 * Create the initial DRAFT catalog for a country. The created
 * catalog has both feature flags off, empty arrays, and a
 * placeholder tax config -- see the service header "WHY ENABLE
 * CREATES A DRAFT" for the reasoning.
 *
 * No body. The country is identified by the path param; the acting
 * admin by the auth context.
 */
export const enableAdminPricing: RequestHandler = asyncHandler(
  async (req, res) => {
    const actorUserId = readActorUserId(req);
    const { countryId } = readCountryIdParam(req);
    const catalog = await adminPricingService.enablePricingForCountry(
      countryId,
      actorUserId,
    );
    sendSuccess(res, catalog, 'Pricing enabled (draft created)');
  },
);

// ---------------------------------------------------------------------
// Handlers -- update (draft-edit PATCH)
// ---------------------------------------------------------------------

/**
 * `PATCH /api/v1/admin/pricing/:countryId`
 *
 * Apply a partial patch to a DRAFT catalog. Rejects live catalogs
 * with `PRICING_CATALOG_NOT_DRAFT` -- see the service header "WHY
 * PATCH IS DRAFT-ONLY" for the reasoning.
 *
 * Body validated by `updatePricingBodySchema`. An empty body `{}` is
 * a legal no-op.
 */
export const updateAdminPricingCatalog: RequestHandler = asyncHandler(
  async (req, res) => {
    const actorUserId = readActorUserId(req);
    const { countryId } = readCountryIdParam(req);
    const body = readUpdateBody(req);
    const catalog = await adminPricingService.updateDraftCatalog(
      countryId,
      body,
      actorUserId,
    );
    sendSuccess(res, catalog, 'Pricing catalog updated');
  },
);

// ---------------------------------------------------------------------
// Handlers -- activate (draft → active)
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/pricing/:countryId/activate`
 *
 * Transition a DRAFT catalog to ACTIVE. Bumps the version and sets
 * `activatedAt` to now. Validates publishability -- at least one
 * feature must be enabled.
 *
 * No body.
 */
export const activateAdminPricing: RequestHandler = asyncHandler(
  async (req, res) => {
    const actorUserId = readActorUserId(req);
    const { countryId } = readCountryIdParam(req);
    const catalog = await adminPricingService.activateCatalog(
      countryId,
      actorUserId,
    );
    sendSuccess(res, catalog, 'Pricing catalog activated');
  },
);

// ---------------------------------------------------------------------
// Handlers -- deactivate (active → draft)
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/pricing/:countryId/deactivate`
 *
 * Transition an ACTIVE catalog back to DRAFT. Preserves the version,
 * clears `activatedAt`. This is the "I need to change these prices"
 * first step.
 *
 * No body.
 */
export const deactivateAdminPricing: RequestHandler = asyncHandler(
  async (req, res) => {
    const actorUserId = readActorUserId(req);
    const { countryId } = readCountryIdParam(req);
    const catalog = await adminPricingService.deactivateCatalog(
      countryId,
      actorUserId,
    );
    sendSuccess(res, catalog, 'Pricing catalog deactivated');
  },
);