/**
 * @businessplus/api -- admin country controller (HTTP layer)
 *
 * Thin HTTP adapter over `admin-country.service.ts` for the ADMIN
 * country management surface. Four endpoints:
 *
 *   GET    /api/v1/admin/countries         -- paginated list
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
 * NO DELETE ENDPOINT
 * ---------------------------------------------------------------------
 *
 *   Unlike the user and provider slices, this router has NO delete
 *   route. Deactivating (`PATCH { isActive: false }`) is the
 *   terminal operation. See the shared-types file header "NO DELETE
 *   ENDPOINT" for the reasoning -- a hard delete orphans the
 *   country's cities, and `isActive: false` already serves the
 *   market-retirement use case.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE IS SEPARATE FROM `geo.controller.ts`
 * ---------------------------------------------------------------------
 *
 *   `modules/geo/` owns the PUBLIC geo read surface
 *   (`GET /geo/countries`, `GET /geo/cities?countryCode=`). Every
 *   handler in `geo.controller.ts` is unauthenticated -- the
 *   geo-selector is a public picker and the data must be
 *   crawlable.
 *
 *   This file is the opposite: every handler assumes an admin has
 *   already passed `authorize('admin')`. Different trust boundary,
 *   same folder as the other admin surfaces (`admin-page.*`,
 *   `admin-user.*`, `admin-provider.*`, `matching.admin.*`).
 *
 *   The split mirrors `admin-page.*` vs `page.*` and `admin-user.*`
 *   vs `auth.*`. Same principle: the security boundary is
 *   greppable -- one folder contains only public handlers, the
 *   other only admin handlers.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE HAS NO UNIQUE-VALUE ARRAYS
 * ---------------------------------------------------------------------
 *
 *   `admin-user.controller.ts` imports `USER_ROLES` and
 *   `USER_STATUSES` from its service. `admin-provider.controller.ts`
 *   re-declares `PROVIDER_VERIFICATION_STATUSES` and
 *   `PROVIDER_STATUSES` locally with `satisfies` guards because its
 *   service does not export them.
 *
 *   This file needs ONE enum-like array: the currency codes. That
 *   array lives in the Country model as a `satisfies`-guarded const
 *   -- it is not exported (module-private). Re-declaring it here
 *   with a `satisfies readonly CurrencyCode[]` guard mirrors the
 *   provider controller's approach. Drift between the wire union
 *   (`CurrencyCode`) and this array is a compile error.
 *
 *   TRACKED DEBT: exporting the currency array from the model (or
 *   from a shared API constants module) would give the controller
 *   a single import instead of a re-declaration. The refactor is a
 *   one-line export change in `Country.model.ts` plus swapping the
 *   two blocks below for imports. Not done in this slice to keep
 *   the change count bounded.
 *
 * ---------------------------------------------------------------------
 * WHY THE LIST ENDPOINT PARSES QUERY PARAMS INLINE (NOT VIA ZOD)
 * ---------------------------------------------------------------------
 *
 *   Same pattern as `admin-page.controller.ts`,
 *   `admin-user.controller.ts`, and `admin-provider.controller.ts`.
 *   The codebase has `validateBody` and `validateParams`
 *   middleware but no `validateQuery`. Query parsing is done in
 *   the handler with explicit `typeof x === 'string'` guards.
 *
 *   The tolerant-query policy applies: an unrecognized
 *   `?isActive=` value is silently ignored (treated as "no
 *   filter"), not a 400. Query params are user-editable URLs; a
 *   stray bookmarked character should not break the page. Request
 *   BODIES are the opposite -- a malformed create/update body is a
 *   client bug and is strictly validated.
 *
 * ---------------------------------------------------------------------
 * THE isActive FILTER QUERY PARAM IS A STRING, NOT A BOOLEAN
 * ---------------------------------------------------------------------
 *
 *   The list endpoint accepts `?isActive=true` or `?isActive=false`
 *   as LITERAL STRINGS. The parser converts them to a boolean.
 *   Any other value (including `'TRUE'`, `'1'`, `'yes'`) is
 *   treated as "no filter" -- same tolerant policy as the
 *   `?status=` and `?role=` filters on the sibling controllers.
 *
 *   Why not accept `?isActive=1`? Because the admin console's tab
 *   strip produces the URL, and its tabs render `'true'` and
 *   `'false'` as the query values (see the Web list page). Matching
 *   that spelling exactly keeps the contract tight -- a URL that
 *   was produced by the UI always round-trips; a hand-typed URL
 *   with a different spelling simply falls back to "All".
 *
 * ---------------------------------------------------------------------
 * RESPONSE ENVELOPE
 * ---------------------------------------------------------------------
 *
 *   All success responses use `sendSuccess(res, data, message)` --
 *   the confirmed codebase pattern. Error responses are shaped by
 *   `errorHandler`; the `code` field surfaces from every
 *   `AdminCountryError` throw site in `admin-country.service.ts`.
 *
 *   The `AdminCountryError` class carries a `code` string union
 *   (COUNTRY_NOT_FOUND | COUNTRY_CODE_IMMUTABLE |
 *   COUNTRY_CODE_CONFLICT | COUNTRY_SLUG_CONFLICT). The
 *   errorHandler maps these to HTTP status codes the same way it
 *   maps the sibling slices' codes. This controller does NOT
 *   translate them -- it lets them propagate.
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
 * ends. Same regex as `admin-user.controller.ts`,
 * `admin-page.controller.ts`, and `admin-provider.controller.ts`.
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
 * uppercase letters. The Country model stores codes uppercase
 * (schema `uppercase: true`); this schema rejects any other shape
 * before the service sees it.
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
 * Canonical currency values, mirroring the wire union. See "WHY
 * THIS FILE HAS NO UNIQUE-VALUE ARRAYS" in the file header for why
 * this is not imported from the model.
 *
 * The order is the model's order: primary launch markets first.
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
 * `:id` path param for every `/admin/countries/:id` route. Same
 * shape as the sibling slices' param schemas -- field name is `id`
 * because the routes declare `:id`.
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
 * All four fields are REQUIRED at create time:
 *
 *   - `code` -- the immutable lookup key, format-validated here
 *   - `name` -- the display name, 1-120 chars
 *   - `currency` -- one of the `CurrencyCode` union values
 *   - `slug` -- the URL-safe identifier, format-validated here
 *
 * `isActive` is deliberately absent. New countries are created
 * active (matching the model's default); a two-step
 * create-then-PATCH is the explicit way to reach a non-default
 * state. See the shared-types file header for the reasoning.
 *
 * The `code` regex requires UPPERCASE. The model stores codes
 * uppercase via schema `uppercase: true`, so a lowercase 'ae' would
 * be normalized by Mongoose anyway -- but rejecting it at the
 * boundary makes the contract explicit and prevents a client from
 * believing it stored lowercase.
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
 * Every field is optional -- a PATCH may touch any subset. An empty
 * body `{}` is legal and produces a no-op (see the service's
 * short-circuit).
 *
 * The `code` field is present as OPTIONAL for a specific reason --
 * see "THE `code` FIELD IS IMMUTABLE AFTER CREATE" in the
 * shared-types file header. The service accepts it only when it
 * equals the current value; a DIFFERING code produces
 * `COUNTRY_CODE_IMMUTABLE`.
 *
 * Why not just OMIT `code` from the update schema? Because the
 * service needs to distinguish "client did not send a code" from
 * "client sent a DIFFERING code" in order to produce a specific
 * error. If Zod silently stripped it, an operator who mistakenly
 * renamed AE to AE2 would see a 200 with no visible change -- worse
 * than a loud 400.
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
 * Paginated list of ALL countries, newest-created first. Query
 * params:
 *
 *   ?page=N          1-indexed page number (default 1)
 *   ?pageSize=N      items per page, clamped to [1, 100] (default 20)
 *   ?isActive=true   filter to active countries
 *   ?isActive=false  filter to inactive countries
 *                   (default: no filter -- every country)
 *
 * Returns `{ countries, total, page, pageSize }` inside the
 * standard envelope. The `page` and `pageSize` echo back the
 * EFFECTIVE values (after clamping), so the admin console can
 * render its pagination footer without duplicating the clamping
 * logic.
 *
 * Query parsing is inline -- see "WHY THE LIST ENDPOINT PARSES
 * QUERY PARAMS INLINE" in the file header.
 */
export const listAdminCountries: RequestHandler = asyncHandler(
  async (req, res) => {
    // Same discipline as the sibling list handlers: `requireAuth` is
    // called for symmetry even though the list does not use the
    // userId. The admin gate runs at the routes layer regardless.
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

    // -- Build the filter conditionally so we never pass
    //    `{ isActive: undefined }` into the repository --
    const filter: { isActive?: boolean } = {};
    if (isActive !== undefined) {
      filter.isActive = isActive;
    }

    // -- Delegate to the service --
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
// Handlers -- detail
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/countries/:id`
 *
 * Detail read for any country. The service throws
 * `AdminCountryError` with code `COUNTRY_NOT_FOUND` when no country
 * exists with the given id (including malformed ObjectId -- the
 * repository returns null for both, and the service maps null to
 * 404, not 400). The error propagates to `errorHandler`, which
 * inspects `.code` to select the HTTP status.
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
 *
 * The PATCH shape (not POST) matches the codebase convention for a
 * partial update of named fields. See `admin-user.controller.ts`
 * "WHY THE CHANGE-ROLE ROUTE IS PATCH, NOT POST" for the parallel
 * argument -- though here the PATCH operates on the entity itself
 * rather than a named sub-field, because every writable field is
 * part of the resource's core shape.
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