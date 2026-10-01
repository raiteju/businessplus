/**
 * @businessplus/api -- admin country controller (HTTP layer)
 *
 * Thin HTTP adapter over `admin-country.service.ts` for the ADMIN
 * country management surface. Six endpoints:
 *
 *   GET    /api/v1/admin/countries          -- paginated list
 *   GET    /api/v1/admin/countries/picker   -- enable-picker catalog
 *   GET    /api/v1/admin/countries/:id      -- detail
 *   POST   /api/v1/admin/countries          -- create (manual)
 *   PATCH  /api/v1/admin/countries/:id      -- update
 *   POST   /api/v1/admin/countries/enable   -- enable a country
 *
 * ALL routes authenticated AND restricted to `role: 'admin'`.
 *
 * ---------------------------------------------------------------------
 * ROUTE ORDERING -- /picker AND /enable MUST PRECEDE /:id
 * ---------------------------------------------------------------------
 *
 *   Both `/picker` (GET) and `/enable` (POST) are single-segment
 *   static paths under `/admin/countries`. Express matches them in
 *   REGISTRATION order, not by specificity. If `/:id` were declared
 *   first, a request for `/picker` would route to `getAdminCountry`
 *   with `id === 'picker'`, and the param validator would reject it
 *   with a 400.
 *
 *   The controller provides the handlers; the ROUTE ORDERING fix
 *   lives in `admin-country.routes.ts`. See that file's "ROUTE
 *   ORDERING" note for the exact registration order.
 *
 * ---------------------------------------------------------------------
 * WHY THE `enable` HANDLER TAKES THE CODE IN THE BODY, NOT THE URL
 * ---------------------------------------------------------------------
 *
 *   `POST /admin/countries/enable` with body `{ code: "DE" }`,
 *   not `POST /admin/countries/DE/enable`.
 *
 *   Two reasons:
 *
 *     1. The `code` is NOT a resource identifier in the URL sense.
 *        The operation is "perform the enable transition for this
 *        well-known country", not "act on a resource identified by
 *        `DE`". The user-slice precedent is the same: `POST
 *        /admin/users/:id/suspend` names the transition on a
 *        specific resource; here the target is looked up by a
 *        natural key (the ISO code), not the internal `_id`.
 *
 *     2. The enable operation may CREATE the resource. A POST to
 *        `/:id/enable` implies the resource already exists; the
 *        whole point of this endpoint is that it might not.
 *
 *   The response shape is the same `AdminCountryView` the detail
 *   endpoint returns, so a client can navigate to the newly-created
 *   or newly-activated country's edit page directly.
 *
 * ---------------------------------------------------------------------
 * WHY THE LIST ENDPOINT PARSES QUERY PARAMS INLINE (NOT VIA ZOD)
 * ---------------------------------------------------------------------
 *
 *   The codebase has `validateBody` and `validateParams` middleware
 *   but no `validateQuery`. Query parsing is done in the handler
 *   with explicit `typeof x === 'string'` guards.
 *
 *   The tolerant-query policy applies: an unrecognized `?isActive=`
 *   value is silently ignored (treated as "no filter"), not a 400.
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
 * between them.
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
 * deliberately absent -- new countries are created active.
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

/**
 * `POST /admin/countries/enable` body. Mirrors the wire contract's
 * `EnableCountryInput`.
 *
 * A single field: the ISO alpha-2 code of the country to enable.
 * The server resolves everything else from the ISO reference list
 * and current DB state.
 */
export const enableCountryBodySchema = z.object({
  code: countryCodeString,
});

export type EnableCountryBody = z.infer<typeof enableCountryBodySchema>;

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
 * Read the validated update body.
 */
function readUpdateBody(req: { body: unknown }): UpdateCountryBody {
  return req.body as UpdateCountryBody;
}

/**
 * Read the validated enable body.
 */
function readEnableBody(req: { body: unknown }): EnableCountryBody {
  return req.body as EnableCountryBody;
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

    // -- Parse isActive filter (tolerant) --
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
// Handlers -- enable-picker catalog
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/countries/picker`
 *
 * Returns the enable-picker's catalog: every ISO country that is
 * NOT currently active, each annotated with a `currencySupported`
 * flag. Used by the `/admin/countries/new` picker screen.
 *
 * No query params, no pagination, no filters. The response is small
 * (~246 entries today, bounded by the ISO 3166-1 list size) and
 * always returns the full set -- the picker needs ALL candidates
 * to render its search-and-filter UI.
 *
 * Response shape: `{ entries: [...] }` inside the standard
 * envelope. Wrapped in an object (not a bare array) for envelope
 * consistency with every other endpoint -- see the sibling
 * patterns in the codebase.
 *
 * ROUTE ORDERING NOTE: this route MUST be registered BEFORE the
 * `/:id` detail route in `admin-country.routes.ts`. See the file
 * header "ROUTE ORDERING".
 */
export const listAdminCountryPicker: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const entries = await adminCountryService.listPickerCatalog();
    sendSuccess(res, { entries }, 'Picker catalog fetched');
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
 * exists with the given id (including malformed ObjectId).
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
 * Create a new country. Body validated by `createCountryBodySchema`
 * at the routes layer. The service enforces the two uniqueness
 * guards.
 *
 * Errors thrown by the service:
 *   - 409 `COUNTRY_CODE_CONFLICT`
 *   - 409 `COUNTRY_SLUG_CONFLICT`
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
 * `updateCountryBodySchema`.
 *
 * Errors thrown by the service:
 *   - 404 `COUNTRY_NOT_FOUND`
 *   - 400 `COUNTRY_CODE_IMMUTABLE`
 *   - 409 `COUNTRY_SLUG_CONFLICT`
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

// ---------------------------------------------------------------------
// Handlers -- enable (the picker's action)
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/countries/enable`
 *
 * The unified "turn this country on" action. Handles both cases:
 *   - The country is not in the DB -> created from ISO reference
 *     data with `isActive: true`.
 *   - The country is in the DB as inactive -> activated.
 *
 * The operator never chooses; the server branches transparently.
 * See `admin-country.service.ts` "THE ENABLE ACTION" for the full
 * reasoning.
 *
 * Body validated by `enableCountryBodySchema` at the routes layer.
 *
 * Errors thrown by the service:
 *   - 400 `COUNTRY_NOT_IN_ISO_LIST`
 *   - 400 `COUNTRY_CURRENCY_UNSUPPORTED`
 *   - 400 `COUNTRY_ALREADY_ACTIVE`
 *
 * On success, returns the enabled `AdminCountryView` -- a client
 * can navigate directly to the country's edit page from the
 * response body (which is what the picker's success flow does).
 *
 * ROUTE ORDERING NOTE: this route MUST be registered BEFORE the
 * `/:id` routes. See the file header "ROUTE ORDERING".
 */
export const enableAdminCountry: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const body = readEnableBody(req);
    const country = await adminCountryService.enableCountry(body.code);
    sendSuccess(res, country, 'Country enabled');
  },
);