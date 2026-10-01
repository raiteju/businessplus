/**
 * @businessplus/api -- admin country controller (HTTP layer)
 *
 * Thin HTTP adapter over `admin-country.service.ts` for the ADMIN
 * country management surface. Five endpoints:
 *
 *   GET    /api/v1/admin/countries         -- paginated list
 *   GET    /api/v1/admin/countries/codes   -- codes-only list (picker)
 *   GET    /api/v1/admin/countries/:id     -- detail
 *   POST   /api/v1/admin/countries         -- create
 *   PATCH  /api/v1/admin/countries/:id     -- update
 *
 * ALL routes authenticated AND restricted to `role: 'admin'`. Role
 * enforcement happens at the route boundary via `authorize('admin')`
 * middleware; this file assumes the caller has already passed that
 * gate.
 *
 * ---------------------------------------------------------------------
 * ROUTE ORDERING -- /codes MUST BE REGISTERED BEFORE /:id
 * ---------------------------------------------------------------------
 *
 *   `/codes` and `/:id` are both single-segment paths under
 *   `/admin/countries`. Express matches them in REGISTRATION order,
 *   not by specificity -- a request for `/codes` will route to the
 *   `:id` handler with `id === 'codes'` unless `/codes` is declared
 *   FIRST.
 *
 *   The `:id` handler's param validator (`adminCountryIdParamSchema`)
 *   would then reject `'codes'` with a 400 (not a 24-character
 *   ObjectId), producing a confusing error for what should be a
 *   valid route.
 *
 *   The route-ordering fix lives in `admin-country.routes.ts` -- this
 *   controller file just provides the handlers. See that file's
 *   "ROUTE ORDERING" note for the registration order.
 *
 * ---------------------------------------------------------------------
 * NO DELETE ENDPOINT
 * ---------------------------------------------------------------------
 *
 *   Unlike the user and provider slices, this router has NO delete
 *   route. Deactivating (`PATCH { isActive: false }`) is the
 *   terminal operation. See the shared-types file header "NO DELETE
 *   ENDPOINT" for the reasoning.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE IS SEPARATE FROM `geo.controller.ts`
 * ---------------------------------------------------------------------
 *
 *   `modules/geo/` owns the PUBLIC geo read surface. This file is
 *   the OPPOSITE -- every handler assumes an admin has already
 *   passed `authorize('admin')`. Different trust boundary, same
 *   folder as the other admin surfaces. Same split as
 *   `admin-page.*` vs `page.*`.
 *
 * ---------------------------------------------------------------------
 * WHY THE LIST ENDPOINT PARSES QUERY PARAMS INLINE (NOT VIA ZOD)
 * ---------------------------------------------------------------------
 *
 *   The codebase has `validateBody` and `validateParams` middleware
 *   but no `validateQuery`. Query parsing is done in the handler
 *   with explicit `typeof x === 'string'` guards.
 *
 *   The tolerant-query policy applies: an unrecognized
 *   `?isActive=` value is silently ignored (treated as "no filter"),
 *   not a 400.
 *
 * ---------------------------------------------------------------------
 * THE isActive FILTER QUERY PARAM IS A STRING, NOT A BOOLEAN
 * ---------------------------------------------------------------------
 *
 *   The list endpoint accepts `?isActive=true` or `?isActive=false`
 *   as LITERAL STRINGS. Any other value (including `'TRUE'`, `'1'`,
 *   `'yes'`) is treated as "no filter". The admin console's tab
 *   strip produces exactly `'true'` / `'false'`; matching that
 *   spelling exactly keeps the contract tight.
 *
 * ---------------------------------------------------------------------
 * RESPONSE ENVELOPE
 * ---------------------------------------------------------------------
 *
 *   All success responses use `sendSuccess(res, data, message)`.
 *   Error responses are shaped by `errorHandler`; the `code` field
 *   surfaces from every `AdminCountryError` throw site in
 *   `admin-country.service.ts`.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as adminCountryService from './admin-country.service';

import type { RequestHandler } from 'express';
import type { CurrencyCode } from '@businessplus/shared-types';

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
 * The maximum page size the list endpoint will honour. Matches the
 * sibling controllers' clamp.
 */
const LIST_MAX_PAGE_SIZE = 100;

/**
 * The default page size when the caller does not specify one.
 * Matches the sibling controllers' default.
 */
const LIST_DEFAULT_PAGE_SIZE = 20;

/**
 * ISO 3166-1 alpha-2 country code, uppercase. Exactly two
 * uppercase letters.
 */
const countryCodeString = z
  .string()
  .trim()
  .regex(/^[A-Z]{2}$/, 'must be a 2-letter uppercase ISO country code');

/**
 * URL-safe slug. Lowercase alphanumerics with single hyphens
 * between them. Matches the Country model's `slug` schema validator
 * exactly -- keep the two in sync if either changes.
 */
const slugString = z
  .string()
  .trim()
  .min(2, 'slug must be at least 2 characters')
  .max(80, 'slug must be at most 80 characters')
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'slug must contain only lowercase letters, numbers, and single hyphens',
  );

/**
 * Canonical currency values, mirroring the wire union. The order is
 * the model's order: primary launch markets first.
 */
const CURRENCY_CODES = [
  'AED',
  'USD',
  'NPR',
] as const satisfies readonly CurrencyCode[];

// ---------------------------------------------------------------------
// Schemas -- exported for the routes file to wire into middleware
// ---------------------------------------------------------------------

/**
 * `:id` path param for every `/admin/countries/:id` route.
 */
export const adminCountryIdParamSchema = z.object({
  id: objectIdString,
});

export type AdminCountryIdParam = z.infer<
  typeof adminCountryIdParamSchema
>;

/**
 * `POST /admin/countries` body. Mirrors the wire contract's
 * `CreateCountryInput`.
 *
 * All four fields are REQUIRED at create time. `isActive` is
 * deliberately absent -- new countries are created active; a
 * two-step create-then-PATCH is the explicit way to reach a
 * non-default state.
 */
export const createCountryBodySchema = z.object({
  code: countryCodeString,
  name: z
    .string()
    .trim()
    .min(1, 'name cannot be empty')
    .max(120, 'name must be at most 120 characters'),
  currency: z.enum(
    CURRENCY_CODES as unknown as [CurrencyCode, ...CurrencyCode[]],
  ),
  slug: slugString,
});

export type CreateCountryBody = z.infer<typeof createCountryBodySchema>;

/**
 * `PATCH /admin/countries/:id` body. Mirrors the wire contract's
 * `UpdateCountryInput`.
 *
 * Every field is optional -- an empty body `{}` is a legal no-op.
 *
 * The `code` field is present as OPTIONAL so the service can
 * distinguish "client did not send a code" from "client sent a
 * DIFFERING code" and produce a specific `COUNTRY_CODE_IMMUTABLE`
 * error in the latter case. If Zod stripped it, an operator who
 * mistakenly tried to rename AE would see a silent 200.
 */
export const updateCountryBodySchema = z.object({
  code: countryCodeString.optional(),
  name: z
    .string()
    .trim()
    .min(1, 'name cannot be empty')
    .max(120, 'name must be at most 120 characters')
    .optional(),
  currency: z
    .enum(
      CURRENCY_CODES as unknown as [CurrencyCode, ...CurrencyCode[]],
    )
    .optional(),
  slug: slugString.optional(),
  isActive: z.boolean().optional(),
});

export type UpdateCountryBody = z.infer<typeof updateCountryBodySchema>;

// ---------------------------------------------------------------------
// Param and body readers -- single localized casts
// ---------------------------------------------------------------------

/**
 * Read the validated `:id` path param. Safe cast because the routes
 * file wires `adminCountryIdParamSchema` through `validateParams`.
 */
function readIdParam(req: { params: unknown }): AdminCountryIdParam {
  return req.params as AdminCountryIdParam;
}

/**
 * Read the validated create body. Safe cast because the routes file
 * wires `createCountryBodySchema` through `validateBody`.
 */
function readCreateBody(req: { body: unknown }): CreateCountryBody {
  return req.body as CreateCountryBody;
}

/**
 * Read the validated update body. Safe cast for the same reason as
 * `readCreateBody`.
 */
function readUpdateBody(req: { body: unknown }): UpdateCountryBody {
  return req.body as UpdateCountryBody;
}

// ---------------------------------------------------------------------
// Handlers -- list
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/countries`
 *
 * Paginated list of ALL countries, sorted by `isActive` (active
 * first) then by `name` ascending. Query params:
 *
 *   ?page=N          1-indexed page number (default 1)
 *   ?pageSize=N      items per page, clamped to [1, 100] (default 20)
 *   ?isActive=true   filter to active countries
 *   ?isActive=false  filter to inactive countries
 *                   (default: no filter -- every country)
 *
 * Returns `{ countries, total, page, pageSize }` inside the
 * standard envelope.
 */
export const listAdminCountries: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);

    // -- Parse and clamp pagination --
    const rawPage =
      typeof req.query.page === 'string' ? Number(req.query.page) : NaN;
    const rawPageSize =
      typeof req.query.pageSize === 'string'
        ? Number(req.query.pageSize)
        : NaN;
    const page =
      Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const pageSize =
      Number.isFinite(rawPageSize) && rawPageSize >= 1
        ? Math.min(Math.floor(rawPageSize), LIST_MAX_PAGE_SIZE)
        : LIST_DEFAULT_PAGE_SIZE;

    // -- Parse isActive filter (tolerant -- unrecognized values
    //    ignored, treated as "no filter") --
    const rawIsActive = req.query.isActive;
    let isActive: boolean | undefined;
    if (rawIsActive === 'true') {
      isActive = true;
    } else if (rawIsActive === 'false') {
      isActive = false;
    }

    const filter: { isActive?: boolean } = {};
    if (isActive !== undefined) {
      filter.isActive = isActive;
    }

    const result = await adminCountryService.listCountries(
      filter,
      page,
      pageSize,
    );

    sendSuccess(
      res,
      {
        countries: result.items,
        total: result.total,
        page,
        pageSize,
      },
      'Countries fetched',
    );
  },
);

// ---------------------------------------------------------------------
// Handlers -- codes-only list (used by the admin enable-picker)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/countries/codes`
 *
 * Returns every country `code` currently in the collection, unsorted.
 * Used by the admin enable-picker to filter the canonical ISO list
 * down to "countries not yet enabled".
 *
 * No query params, no pagination, no filters. The response is small
 * (~110 codes today, bounded by ~250 ever) and always returns the
 * full set -- the picker needs ALL of them to run its
 * filter-the-world-list operation.
 *
 * Response shape: `{ codes: ["AE", "US", ...] }` inside the standard
 * envelope. Wrapped in an object rather than returned as a bare
 * array for two reasons:
 *
 *   1. Envelope consistency -- every other admin endpoint returns
 *      an object as the `data` payload. A bare array would be the
 *      one exception, and exceptions force every consumer to
 *      remember the shape is different here.
 *
 *   2. Forward compatibility -- if a future version wants to add a
 *      `total` field or a `count` field alongside the codes, the
 *      object wrapper accommodates the addition without a breaking
 *      change to the response shape.
 *
 * ROUTE ORDERING NOTE: this handler's route MUST be registered
 * BEFORE the `/:id` detail route in `admin-country.routes.ts`.
 * Express matches single-segment paths in registration order, not
 * by specificity. A request for `/codes` would otherwise be routed
 * to `getAdminCountry` with `id === 'codes'`, and the param
 * validator would reject it with a 400. See the file header
 * "ROUTE ORDERING".
 */
export const listAdminCountryCodes: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const codes = await adminCountryService.listCountryCodes();
    sendSuccess(res, { codes }, 'Country codes fetched');
  },
);

// ---------------------------------------------------------------------
// Handlers -- detail
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/countries/:id`
 *
 * Detail read for any country. The service throws
 * `AdminCountryError` with code `COUNTRY_NOT_FOUND` when no country
 * exists with the given id (including malformed ObjectId). The error
 * propagates to `errorHandler`, which inspects `.code` to select the
 * HTTP status.
 */
export const getAdminCountry: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const { id } = readIdParam(req);
    const country = await adminCountryService.getCountryById(id);
    sendSuccess(res, country, 'Country fetched');
  },
);

// ---------------------------------------------------------------------
// Handlers -- create
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/countries`
 *
 * Create a new country. Body validated by
 * `createCountryBodySchema` at the routes layer. The service
 * enforces the two uniqueness guards.
 *
 * Errors thrown by the service (shaped by `errorHandler`):
 *   - 409 `COUNTRY_CODE_CONFLICT` -- the code is already owned
 *   - 409 `COUNTRY_SLUG_CONFLICT` -- the slug is already owned
 */
export const createAdminCountry: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const body = readCreateBody(req);
    const country = await adminCountryService.createCountry(body);
    sendSuccess(res, country, 'Country created');
  },
);

// ---------------------------------------------------------------------
// Handlers -- update
// ---------------------------------------------------------------------

/**
 * `PATCH /api/v1/admin/countries/:id`
 *
 * Update an existing country. Body validated by
 * `updateCountryBodySchema` at the routes layer. The service
 * enforces the code-immutability guard and the slug-uniqueness
 * probe.
 *
 * Errors thrown by the service:
 *   - 404 `COUNTRY_NOT_FOUND`      -- no country with that id
 *   - 400 `COUNTRY_CODE_IMMUTABLE` -- body carries a differing code
 *   - 409 `COUNTRY_SLUG_CONFLICT`  -- new slug owned by another row
 */
export const updateAdminCountry: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const { id } = readIdParam(req);
    const body = readUpdateBody(req);
    const country = await adminCountryService.updateCountry(id, body);
    sendSuccess(res, country, 'Country updated');
  },
);