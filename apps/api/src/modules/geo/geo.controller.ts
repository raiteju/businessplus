/**
 * @businessplus/api — geo controller (HTTP layer)
 *
 * Thin HTTP adapters over `geo.service.ts`. Two public endpoints:
 *
 *   GET /api/v1/geo/countries                 — list active countries
 *   GET /api/v1/geo/cities?countryCode=<ISO>  — list active cities in a country
 *
 * Both are public (no `authenticate` middleware) — they back the
 * city-switcher UI on web and mobile, which must render before login.
 *
 * WHAT THIS FILE OWNS
 *
 *   1. The `countryCode` query schema. It lives here, not in a
 *      separate `validators/` file, because the file list for Phase 3
 *      does not include one and the controller is the single consumer
 *      of this schema. If address or another module later needs the
 *      same shape, extract it then — not pre-emptively.
 *
 *   2. The response envelope for these endpoints. Payloads are wrapped
 *      in an object key (`{ countries }`, `{ cities }`) rather than
 *      returned as bare arrays. Rationale: adding metadata later
 *      (pagination, cache hints) is a non-breaking change with a
 *      wrapper; a bare array cannot grow without breaking every client.
 *
 * WHAT THIS FILE DOES NOT DO
 *
 *   - No DB access. Repository is reached only through the service.
 *   - No cache logic. `geo.service.ts` owns that.
 *   - No async try/catch. `asyncHandler` forwards rejections to the
 *     central error middleware; controllers never see `next(err)`.
 *   - No manual 404s. `listCities` with an unknown/inactive country
 *     code returns 200 with an empty array — the service already made
 *     that choice, and the controller does not second-guess it. A
 *     client that sent `?countryCode=ZZ` gets an empty list, which is
 *     the same answer as `?countryCode=AE` on a day the AE cities
 *     happen to be deactivated. Uniform is better here than a
 *     404 that leaks "this country code has never existed."
 *
 * HANDLER WRAPPING
 *
 *   Handlers are exported already wrapped in `asyncHandler` and typed
 *   as `RequestHandler`. This keeps the routes file (File 9) as pure
 *   wiring — no `asyncHandler` import noise there, no risk of a route
 *   author forgetting to wrap. If a future route needs to compose
 *   additional middleware before the handler, it does so by listing
 *   them in the routes file: `validateQuery(schema), listCities`.
 *
 * CAST DISCIPLINE
 *
 *   `validateQuery` replaces `req.query` at runtime but TypeScript
 *   cannot carry that replacement through the middleware signature.
 *   The handler casts once, immediately after the destructure, using
 *   the inferred schema output type. The cast is localized, verifiable
 *   by reading the schema three lines up, and cannot leak — `req` is
 *   not passed further down the call stack.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';

import * as geoService from './geo.service';

import type { RequestHandler } from 'express';

// ─────────────────────────────────────────────────────────────────────────────
// Query schemas
//
// Exported so `geo.routes.ts` can pass them to `validateQuery` without
// importing zod itself. Keeping the schema next to its handler means
// the "what input does this endpoint accept?" answer lives one screen
// above the "what does it do?" answer — not in a distant file.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Schema for `GET /geo/cities`.
 *
 * Enforces a 2-letter ISO 3166-1 alpha-2 country code, case-insensitive
 * on input, normalized to uppercase before validation. The normalization
 * matters: a client sending `?countryCode=ae` should get the same result
 * as `?countryCode=AE`, and the repository's `findCountryByCode` also
 * uppercases before query. Doing it in the schema means the wrong-cased
 * value never even reaches the service — one layer earlier to catch.
 *
 * Checks are applied in declaration order, so `.toUpperCase()` runs
 * before `.length(2)` and the regex. Reversing them would fail `"ae"`
 * at the regex even though the input is semantically valid.
 *
 * Unknown query params are stripped by Zod's default object behavior.
 * The controller therefore sees exactly `{ countryCode }` and cannot
 * be surprised by extras like `?_t=1726...` (cache busters) or a
 * future param this handler has not been updated to consider.
 */
export const listCitiesQuerySchema = z.object({
  countryCode: z
    .string({
      error: (issue) =>
        issue.input === undefined ? 'countryCode is required' : undefined,
    })
    .trim()
    .toUpperCase()
    .length(2, 'countryCode must be exactly 2 characters')
    .regex(/^[A-Z]{2}$/, 'countryCode must be a 2-letter ISO 3166-1 alpha-2 code'),
});

export type ListCitiesQuery = z.infer<typeof listCitiesQuerySchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `GET /api/v1/geo/countries`
 *
 * Returns every active country, alphabetized by display name (order is
 * guaranteed by the service/repository). Public — no auth required.
 *
 * Response:
 *   { success: true, data: { countries: Country[] }, message: '...' }
 */
export const listCountries: RequestHandler = asyncHandler(async (_req, res) => {
  const countries = await geoService.listCountries();
  sendSuccess(res, { countries }, 'Countries fetched');
});

/**
 * `GET /api/v1/geo/cities?countryCode=<ISO-A2>`
 *
 * Returns every active city in the given country, alphabetized by
 * display name. Public.
 *
 * Requires `validateQuery(listCitiesQuerySchema)` to be mounted BEFORE
 * this handler in `geo.routes.ts`. Without that middleware, the cast
 * below lies and `countryCode` is `undefined` at runtime — the service
 * would return `[]` rather than crash, but silently. The route file is
 * the enforcement point; TypeScript cannot see the coupling.
 *
 * Response:
 *   { success: true, data: { cities: City[] }, message: '...' }
 */
export const listCities: RequestHandler = asyncHandler(async (req, res) => {
  const { countryCode } = req.query as unknown as ListCitiesQuery;
  const cities = await geoService.listCitiesByCountryCode(countryCode);
  sendSuccess(res, { cities }, 'Cities fetched');
});