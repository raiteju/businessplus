/**
 * @businessplus/api -- admin city-catalog controller (HTTP layer)
 *
 * Thin HTTP adapter over `admin-city-catalog.service.ts` for the
 * ADMIN city-catalog search surface. One endpoint:
 *
 *   GET /api/v1/admin/city-catalog?countryCode=NP&q=kat&limit=20
 *
 * Authenticated AND restricted to `role: 'admin'`.
 *
 * ---------------------------------------------------------------------
 * WHY THIS IS THE SMALLEST CONTROLLER IN THE ADMIN CONSOLE
 * ---------------------------------------------------------------------
 *
 *   Compare the four admin controllers:
 *
 *     admin-user.controller        -- 5 routes (list, detail, suspend,
 *                                     reinstate, change role)
 *     admin-provider.controller    -- 4 routes (list, detail, verify,
 *                                     reject)
 *     admin-country.controller     -- 6 routes (list, detail, create,
 *                                     update, picker, enable)
 *     admin-city.controller        -- 4 routes (list, detail, create,
 *                                     update)
 *     admin-city-catalog.controller -- 1 route (search)
 *
 *   The catalog is REFERENCE DATA with no admin write path. An
 *   operator ADOPTS a catalog row by creating a City document (via
 *   `admin-city.controller`) -- they never edit the catalog entry
 *   itself. There is no create, no update, no delete, no state
 *   transition. One search endpoint is the complete surface.
 *
 *   See `admin-city-catalog.repository.ts` "WHY THIS REPOSITORY HAS
 *   NO WRITE METHODS" for the same reasoning applied at the data
 *   layer.
 *
 * ---------------------------------------------------------------------
 * NO CUSTOM ERROR CLASS
 * ---------------------------------------------------------------------
 *
 *   Unlike `admin-country.controller.ts` and `admin-city.controller.ts`,
 *   this controller has no sibling error class to reference.
 *   `admin-city-catalog.service.ts` declares none -- a search
 *   endpoint has no business rules to enforce, so there is nothing
 *   for an error class to encode. The only failure mode this
 *   controller can produce is a MongoDB driver error from the
 *   repository, which propagates through `asyncHandler` to the
 *   global `errorHandler`.
 *
 * ---------------------------------------------------------------------
 * WHY MISSING countryCode RETURNS AN EMPTY RESULT, NOT A 400
 * ---------------------------------------------------------------------
 *
 *   `countryCode` is REQUIRED by the wire contract
 *   (`CityCatalogSearchParams.countryCode`). A caller that omits it
 *   is violating the contract.
 *
 *   Ideally that caller would receive a 400 VALIDATION_ERROR. But
 *   the codebase has NO query-string validation middleware --
 *   `validateBody` and `validateParams` exist (see
 *   `shared/middleware/validate`), but there is no `validateQuery`.
 *   The country controller handles its query params with INLINE
 *   PARSE + SILENT CLAMP (see `listAdminCountries` in
 *   `admin-country.controller.ts`): a malformed `page` falls back
 *   to 1, a malformed `pageSize` to 20, an unrecognized `isActive`
 *   to "no filter". No 400 is ever returned for a query param.
 *
 *   This handler follows the same pattern. A missing or malformed
 *   `countryCode` returns `{ entries: [], total: 0 }` with a
 *   "No matches" message. The client's picker renders the same
 *   empty state it would for a valid country with no catalog rows.
 *
 *   WHY THIS IS ACCEPTABLE:
 *
 *     1. CONSISTENCY. Every other admin list endpoint tolerates a
 *        malformed query param. Introducing a stricter contract on
 *        this ONE endpoint would surprise a caller who has learned
 *        the codebase's conventions.
 *
 *     2. CONTRACT-BOUND CALLER. The picker's TypeScript type is
 *        `CityCatalogSearchParams`, which requires `countryCode`.
 *        The Server Action layer constructs the query string from a
 *        typed object. A correct client never triggers this path.
 *
 *     3. NO ERROR CLASS NEEDED. Returning an empty result avoids
 *        inventing a controller-level error class (the codebase's
 *        error classes live in services, not controllers). Keeping
 *        the pattern intact is worth more than the precision of a
 *        400 on an unreachable path.
 *
 *   TRACKED FOLLOW-UP: if a future slice adds `validateQuery` to
 *   `shared/middleware/validate.ts`, this handler should wire it and
 *   the empty-result fallback should be deleted. The clean design is
 *   a Zod schema for the query string + a shared validator, matching
 *   how `createCityBodySchema` is wired today.
 *
 * ---------------------------------------------------------------------
 * LIMIT CLAMPING
 * ---------------------------------------------------------------------
 *
 *   The client may send `?limit=N`. The controller clamps N to
 *   `[MIN_LIMIT, MAX_LIMIT]` before passing it to the service, which
 *   ALSO clamps (defense in depth). The repository clamps a THIRD
 *   time. This is not redundancy for its own sake -- each layer has
 *   a legitimate reason:
 *
 *     - Controller: keeps the wire-shape honest (the client's
 *       intent, up to the codebase's global limits).
 *
 *     - Service: guarantees the invariant regardless of who calls
 *       it (an internal caller, a script, a future admin tool).
 *
 *     - Repository: guarantees the invariant regardless of who
 *       calls IT (a test, a direct import from a script, a
 *       sibling service).
 *
 *   The three clamps are independent (same limit, three layers) and
 *   each is documented at its own site.
 *
 * ---------------------------------------------------------------------
 * Q LENGTH CAP
 * ---------------------------------------------------------------------
 *
 *   The `q` parameter is capped at `MAX_Q_LENGTH` (100 chars)
 *   BEFORE it reaches the service. Reason: the repository builds a
 *   regex from this string. A pathological 10,000-char query is
 *   never useful (no city name is 100 chars) and grows the regex
 *   for no reason. `escapeRegex` in the repository neutralizes
 *   metacharacters, but the length cap is orthogonal -- it prevents
 *   the pattern from being absurd in the first place.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No validation middleware. See "WHY MISSING countryCode RETURNS
 *     AN EMPTY RESULT" above.
 *   - No direct DB access. All reads go through the service.
 *   - No error class. See "NO CUSTOM ERROR CLASS" above.
 *   - No caching. The catalog changes only when the seed re-runs,
 *     and that is not a runtime concern.
 */

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as adminCityCatalogService from './admin-city-catalog.service';

import type { RequestHandler } from 'express';

// ---------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------

/**
 * ISO 3166-1 alpha-2 country code, uppercase. Exactly two letters.
 * Applied AFTER `toUpperCase()`, so a lowercase `?countryCode=ae`
 * normalizes to `AE` and passes.
 */
const COUNTRY_CODE_REGEX = /^[A-Z]{2}$/;

/**
 * Maximum accepted length of the `q` search term. See "Q LENGTH CAP"
 * in the file header.
 */
const MAX_Q_LENGTH = 100;

/**
 * Lower bound for `limit`. A limit of 0 would return no rows, which
 * is indistinguishable from "no matches" -- a confusing result for
 * a caller who meant "give me at least one". The minimum is 1.
 */
const MIN_LIMIT = 1;

/**
 * Upper bound for `limit`. See `admin-city-catalog.repository.ts`
 * "MAX_LIMIT" for the same value and its reasoning.
 */
const MAX_LIMIT = 50;

// ---------------------------------------------------------------------
// Query reader
//
// Safe cast: the handler below performs inline validation on the
// three query fields BEFORE this function is called, so the shape
// it returns is guaranteed at runtime. Same discipline as
// `readIdParam` in `admin-country.controller.ts` -- the cast
// carries the type, the caller guarantees the shape.
// ---------------------------------------------------------------------

interface ParsedQuery {
  readonly countryCode: string;
  readonly q?: string;
  readonly limit?: number;
}

/**
 * Parse and normalize the three query parameters, applying the
 * same silent-clamp discipline the country controller uses for its
 * list endpoint. See "WHY MISSING countryCode RETURNS AN EMPTY
 * RESULT, NOT A 400" in the file header.
 *
 * The `isValid` flag distinguishes "the caller sent an unusable
 * countryCode" (invalid) from "the caller sent a valid query with
 * no matches" (valid + empty). The handler uses `isValid` to decide
 * whether to short-circuit before invoking the service.
 */
function parseQuery(req: { query: unknown }): {
  readonly isValid: boolean;
  readonly parsed: ParsedQuery;
} {
  // Structural cast -- `req.query` is Express's `ParsedQs` at the
  // type level, but every value we care about is a plain string.
  const query = req.query as Record<string, unknown>;

  // -- countryCode --
  const rawCountryCode = query['countryCode'];
  const countryCode =
    typeof rawCountryCode === 'string'
      ? rawCountryCode.trim().toUpperCase()
      : '';

  if (!COUNTRY_CODE_REGEX.test(countryCode)) {
    return {
      isValid: false,
      parsed: { countryCode: '' },
    };
  }

  // -- q --
  const rawQ = query['q'];
  const q =
    typeof rawQ === 'string'
      ? rawQ.trim().slice(0, MAX_Q_LENGTH)
      : undefined;

  // -- limit --
  const rawLimit = query['limit'];
  const parsedLimit =
    typeof rawLimit === 'string' ? Number(rawLimit) : NaN;
  const limit =
    Number.isFinite(parsedLimit)
      ? Math.min(Math.max(Math.floor(parsedLimit), MIN_LIMIT), MAX_LIMIT)
      : undefined;

  return {
    isValid: true,
    parsed: {
      countryCode,
      ...(q !== undefined && q.length > 0 ? { q } : {}),
      ...(limit !== undefined ? { limit } : {}),
    },
  };
}

// ---------------------------------------------------------------------
// Handler -- search
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/city-catalog`
 *
 * Search the reference city catalog, scoped to one country.
 *
 * Query parameters:
 *   countryCode (required) -- ISO 3166-1 alpha-2, uppercase or mixed case
 *   q           (optional) -- free-text substring match against name
 *                             and asciiName; empty/absent returns the
 *                             top N by population
 *   limit       (optional) -- max rows; clamped to [1, 50]; default 20
 *
 * On a missing or malformed `countryCode`, returns an empty result
 * rather than a 400 -- see the file header "WHY MISSING countryCode
 * RETURNS AN EMPTY RESULT".
 *
 * On success returns:
 *   {
 *     "success": true,
 *     "data": { "entries": [...], "total": 123 },
 *     "message": "Catalog search complete"
 *   }
 */
export const searchAdminCityCatalog: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);

    const { isValid, parsed } = parseQuery(req);

    if (!isValid) {
      // Unusable query -- see "WHY MISSING countryCode RETURNS AN
      // EMPTY RESULT, NOT A 400" in the file header.
      sendSuccess(
        res,
        { entries: [], total: 0 },
        'No matches',
      );
      return;
    }

    const result = await adminCityCatalogService.searchCatalog({
      countryCode: parsed.countryCode,
      ...(parsed.q !== undefined ? { q: parsed.q } : {}),
      ...(parsed.limit !== undefined ? { limit: parsed.limit } : {}),
    });

    sendSuccess(res, result, 'Catalog search complete');
  },
);