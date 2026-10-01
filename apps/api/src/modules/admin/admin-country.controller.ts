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
 * THE CURRENCY ENUM IS IMPORTED, NOT REDECLARED
 * ---------------------------------------------------------------------
 *
 *   Earlier versions of this file declared a local `CURRENCY_CODES`
 *   const listing only the three launch currencies (AED, USD, NPR).
 *   That local list was correct when the platform supported three
 *   currencies and no more.
 *
 *   It became a bug the moment we expanded the `CurrencyCode` union
 *   to 38 codes: any country whose currency was NOT one of those
 *   three failed validation on save with a generic
 *   `VALIDATION_ERROR`, even though the ISO reference had assigned
 *   it a valid currency and the picker had enabled it correctly.
 *
 *   The fix is to import `SUPPORTED_CURRENCY_CODES` from
 *   `@businessplus/shared-config` -- the same array the picker and
 *   the shared-config metadata use. One source of truth, 38 codes,
 *   no drift possible between the wire union, the metadata, the
 *   picker, and this validator.
 *
 * ---------------------------------------------------------------------
 * THE ZOD `as unknown as` CAST
 * ---------------------------------------------------------------------
 *
 *   `SUPPORTED_CURRENCY_CODES` is typed `readonly CurrencyCode[]`.
 *   `z.enum()` expects a mutable tuple `[CurrencyCode, ...CurrencyCode[]]`.
 *   The double cast widens past the readonly modifier.
 *
 *   This is the same pattern the sibling controllers use for their
 *   enum-style arrays. It is not a code smell -- it is the shape Zod
 *   requires and TypeScript cannot infer on its own.
 *
 * ---------------------------------------------------------------------
 * ROUTE ORDERING -- /picker AND /enable MUST PRECEDE /:id
 * ---------------------------------------------------------------------
 *
 *   Both `/picker` (GET) and `/enable` (POST) are single-segment
 *   static paths. Express matches them in REGISTRATION order. The
 *   ordering fix lives in `admin-country.routes.ts`.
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

import { SUPPORTED_CURRENCY_CODES } from '@businessplus/shared-config';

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
 * The `currency` field accepts any code in `SUPPORTED_CURRENCY_CODES`
 * (imported from `@businessplus/shared-config`) -- not just the
 * three launch currencies.
 */
export const createCountryBodySchema = z.object({
  code: countryCodeString,
  name: z
    .string()
    .trim()
    .min(1, 'name cannot be empty')
    .max(120, 'name must be at most 120 characters'),
  currency: z.enum(
    SUPPORTED_CURRENCY_CODES as unknown as [
      CurrencyCode,
      ...CurrencyCode[],
    ],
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
      SUPPORTED_CURRENCY_CODES as unknown as [
        CurrencyCode,
        ...CurrencyCode[],
      ],
    )
    .optional(),
  slug: slugString.optional(),
  isActive: z.boolean().optional(),
});

export type UpdateCountryBody = z.infer<typeof updateCountryBodySchema>;

/**
 * `POST /admin/countries/enable` body. Mirrors the wire contract's
 * `EnableCountryInput`.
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
 * Read the validated create body.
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
 * first) then by `name` ascending.
 */
export const listAdminCountries: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);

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
 * Returns the enable-picker catalog: every ISO country that is NOT
 * currently active, each annotated with a `currencySupported` flag.
 *
 * ROUTE ORDERING NOTE: this route MUST be registered BEFORE `/:id`.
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
 * Create a new country. Body validated by `createCountryBodySchema`.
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
 * The unified "turn this country on" action.
 *
 * ROUTE ORDERING NOTE: this route MUST be registered BEFORE `/:id`.
 */
export const enableAdminCountry: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const body = readEnableBody(req);
    const country = await adminCountryService.enableCountry(body.code);
    sendSuccess(res, country, 'Country enabled');
  },
);