/**
 * @businessplus/api -- admin city controller (HTTP layer)
 *
 * Thin HTTP adapter over `admin-city.service.ts` for the ADMIN city
 * management surface. Four endpoints:
 *
 *   GET    /api/v1/admin/cities          -- paginated list
 *   GET    /api/v1/admin/cities/:id      -- detail
 *   POST   /api/v1/admin/cities          -- create
 *   PATCH  /api/v1/admin/cities/:id      -- update
 *
 * ALL routes authenticated AND restricted to `role: 'admin'`.
 *
 * ---------------------------------------------------------------------
 * NO PICKER, NO ENABLE
 * ---------------------------------------------------------------------
 *
 *   Unlike the country slice, the city slice has NO picker catalog
 *   and NO unified enable action. Reason: cities are NOT drawn from
 *   a canonical world list. The operator types each city by hand,
 *   because "Munich", "Munchen", and "Muenchen" are all the same
 *   city under different transliterations -- and the choice of
 *   spelling is a display decision, not a reference-data lookup.
 *
 *   New cities are created directly via POST /admin/cities. The
 *   country slice's picker exists because ISO 3166-1 is a closed
 *   list; the city slice has no equivalent closed list to draw from.
 *
 * ---------------------------------------------------------------------
 * ROUTE ORDERING
 * ---------------------------------------------------------------------
 *
 *   This slice has NO static single-segment routes competing with
 *   /:id, unlike the country slice's /picker and /enable. Every
 *   route is either a collection path (POST or GET with no id) or
 *   a /:id path. No ordering constraint is owed.
 *
 * ---------------------------------------------------------------------
 * GEOJSON ORDERING -- center IS [longitude, latitude]
 * ---------------------------------------------------------------------
 *
 *   The Zod tuple schema below validates the ORDER and RANGE of the
 *   coordinate pair. Getting the order backwards silently puts the
 *   city in the ocean and produces nonsense distance queries -- the
 *   `[lng, lat]` convention is documented in the City model header
 *   and repeated here in the schema's error message, because this
 *   file is the LAST line of defense before the tuple reaches the
 *   service and the model.
 *
 * ---------------------------------------------------------------------
 * RESPONSE ENVELOPE
 * ---------------------------------------------------------------------
 *
 *   All success responses use `sendSuccess(res, data, message)`.
 *   The list wraps its payload in `{ cities, total, page, pageSize }`
 *   -- mirroring the country controller's `{ countries, total, ... }`
 *   shape, so the admin Web list pages can share a pagination
 *   helper.
 *
 *   Error responses are shaped by `errorHandler`; the `code` field
 *   surfaces from every `AdminCityError` throw site in
 *   `admin-city.service.ts`.
 *
 * ---------------------------------------------------------------------
 * TRACKED DEPENDENCY -- errorHandler status mapping
 * ---------------------------------------------------------------------
 *
 *   Same class of dependency as the country slice's. `errorHandler`
 *   must map the five new codes to HTTP statuses:
 *
 *     CITY_NOT_FOUND                 -> 404
 *     CITY_COUNTRY_IMMUTABLE         -> 400
 *     CITY_SLUG_CONFLICT             -> 409
 *     PARENT_COUNTRY_NOT_FOUND       -> 404
 *     PARENT_COUNTRY_NOT_ACTIVE      -> 400
 *
 *   If `errorHandler` does not know a code, its default behavior
 *   applies. This controller does NOT carry its own status mapping
 *   -- the country controller does not, and duplicating the table
 *   here would be the wrong direction. If the mapping is missing,
 *   fix it in `errorHandler`, once, for both slices.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as adminCityService from './admin-city.service';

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
 * The maximum page size the list endpoint will honour. Matches the
 * sibling controllers' clamp.
 */
const LIST_MAX_PAGE_SIZE = 100;

/**
 * The default page size when the caller does not specify one.
 */
const LIST_DEFAULT_PAGE_SIZE = 20;

/**
 * URL-safe slug. Lowercase alphanumerics with single hyphens
 * between them. Same shape as the Country controller's slugString.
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
 * GeoJSON coordinate tuple. The Zod tuple enforces ARITY (exactly
 * two elements); the `.refine()` enforces ORDER + RANGE on the pair.
 *
 * See "GEOJSON ORDERING" in the file header for why the order
 * matters and why the error message spells out the convention
 * explicitly.
 */
const geoPointSchema = z
  .tuple([z.number(), z.number()])
  .refine(
    ([lng, lat]) =>
      Number.isFinite(lng) &&
      Number.isFinite(lat) &&
      lng >= -180 &&
      lng <= 180 &&
      lat >= -90 &&
      lat <= 90,
    {
      message:
        'center must be [longitude, latitude] with longitude in [-180, 180] ' +
        'and latitude in [-90, 90]',
    },
  );

// ---------------------------------------------------------------------
// Schemas -- exported for the routes file to wire into middleware
// ---------------------------------------------------------------------

/**
 * `:id` path param for every `/admin/cities/:id` route.
 */
export const adminCityIdParamSchema = z.object({
  id: objectIdString,
});

export type AdminCityIdParam = z.infer<typeof adminCityIdParamSchema>;

/**
 * `POST /admin/cities` body. Mirrors the wire contract's
 * `CreateCityInput`.
 *
 * `countryId` is validated as an ObjectId shape here. Whether the
 * id resolves to an ACTIVE country is a business rule enforced by
 * the service (`PARENT_COUNTRY_NOT_FOUND` / `PARENT_COUNTRY_NOT_ACTIVE`),
 * not by this schema.
 *
 * `isActive` is deliberately absent -- new cities are created
 * active (matching the model's default). To stage a city as
 * hidden, create it, then PATCH `{ isActive: false }`.
 */
export const createCityBodySchema = z.object({
  countryId: objectIdString,
  name: z
    .string()
    .trim()
    .min(1, 'name cannot be empty')
    .max(120, 'name must be at most 120 characters'),
  slug: slugString,
  center: geoPointSchema,
  serviceRadiusKm: z
    .number()
    .int('serviceRadiusKm must be a whole number')
    .min(1, 'serviceRadiusKm must be at least 1')
    .max(500, 'serviceRadiusKm must be 500 or fewer'),
  timezone: z
    .string()
    .trim()
    .min(1, 'timezone cannot be empty')
    .max(64, 'timezone must be at most 64 characters'),
});

export type CreateCityBody = z.infer<typeof createCityBodySchema>;

/**
 * `PATCH /admin/cities/:id` body. Mirrors the wire contract's
 * `UpdateCityInput`.
 *
 * Every field is optional -- an empty body `{}` is a legal no-op.
 *
 * `countryId` is present as OPTIONAL for the same reason the
 * country slice keeps `code` optional: a client that tries to
 * re-parent a city should receive a loud 400, not a silent 200. The
 * service rejects a DIFFERING `countryId` with `CITY_COUNTRY_IMMUTABLE`.
 */
export const updateCityBodySchema = z.object({
  countryId: objectIdString.optional(),
  name: z
    .string()
    .trim()
    .min(1, 'name cannot be empty')
    .max(120, 'name must be at most 120 characters')
    .optional(),
  slug: slugString.optional(),
  center: geoPointSchema.optional(),
  serviceRadiusKm: z
    .number()
    .int('serviceRadiusKm must be a whole number')
    .min(1, 'serviceRadiusKm must be at least 1')
    .max(500, 'serviceRadiusKm must be 500 or fewer')
    .optional(),
  timezone: z
    .string()
    .trim()
    .min(1, 'timezone cannot be empty')
    .max(64, 'timezone must be at most 64 characters')
    .optional(),
  isActive: z.boolean().optional(),
});

export type UpdateCityBody = z.infer<typeof updateCityBodySchema>;

// ---------------------------------------------------------------------
// Param and body readers -- single localized casts
// ---------------------------------------------------------------------

/**
 * Read the validated `:id` path param. Safe cast because the routes
 * file wires `adminCityIdParamSchema` through `validateParams`.
 */
function readIdParam(req: { params: unknown }): AdminCityIdParam {
  return req.params as AdminCityIdParam;
}

/**
 * Read the validated create body.
 */
function readCreateBody(req: { body: unknown }): CreateCityBody {
  return req.body as CreateCityBody;
}

/**
 * Read the validated update body.
 */
function readUpdateBody(req: { body: unknown }): UpdateCityBody {
  return req.body as UpdateCityBody;
}

// ---------------------------------------------------------------------
// Handlers -- list
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/cities`
 *
 * Paginated list of cities, sorted by `isActive` (active first) then
 * by `name` ascending.
 *
 * Two optional filters:
 *
 *   ?countryId=<ObjectId>  -- scope to one country's cities. The
 *                             repository treats a malformed id as
 *                             "no matches", not as "ignore filter".
 *
 *   ?isActive=true|false   -- three tabs (All / Active / Inactive).
 *                             Absent means "All".
 *
 * Response shape mirrors the country list: `{ cities, total, page,
 * pageSize }`. See "RESPONSE ENVELOPE" in the file header.
 */
export const listAdminCities: RequestHandler = asyncHandler(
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

    // countryId is passed through as a raw string when present. The
    // repository validates ObjectId shape and short-circuits a
    // malformed id to an empty result -- see the repository header
    // "FILTER SEMANTICS".
    const countryId =
      typeof req.query.countryId === 'string'
        ? req.query.countryId
        : undefined;

    const filter: { countryId?: string; isActive?: boolean } = {};
    if (countryId !== undefined) {
      filter.countryId = countryId;
    }
    if (isActive !== undefined) {
      filter.isActive = isActive;
    }

    const result = await adminCityService.listCities(
      filter,
      page,
      pageSize,
    );

    sendSuccess(
      res,
      {
        cities: result.items,
        total: result.total,
        page,
        pageSize,
      },
      'Cities fetched',
    );
  },
);

// ---------------------------------------------------------------------
// Handlers -- detail
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/cities/:id`
 */
export const getAdminCity: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const { id } = readIdParam(req);
    const city = await adminCityService.getCityById(id);
    sendSuccess(res, city, 'City fetched');
  },
);

// ---------------------------------------------------------------------
// Handlers -- create
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/cities`
 *
 * Create a new city under an active parent country. Body validated
 * by `createCityBodySchema`.
 */
export const createAdminCity: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const body = readCreateBody(req);
    const city = await adminCityService.createCity(body);
    sendSuccess(res, city, 'City created');
  },
);

// ---------------------------------------------------------------------
// Handlers -- update
// ---------------------------------------------------------------------

/**
 * `PATCH /api/v1/admin/cities/:id`
 *
 * Update an existing city. Body validated by
 * `updateCityBodySchema`.
 */
export const updateAdminCity: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const { id } = readIdParam(req);
    const body = readUpdateBody(req);
    const city = await adminCityService.updateCity(id, body);
    sendSuccess(res, city, 'City updated');
  },
);