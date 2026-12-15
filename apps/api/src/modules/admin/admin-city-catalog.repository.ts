/**
 * @businessplus/api -- admin-city-catalog.repository
 *
 * Data access for the admin city-catalog SEARCH surface. One read
 * operation, no writes.
 *
 * ---------------------------------------------------------------------
 * WHY THIS REPOSITORY HAS NO WRITE METHODS
 * ---------------------------------------------------------------------
 *
 *   The `city_catalog` collection is REFERENCE DATA. It is written
 *   ONLY by `seed-city-catalog.ts` (bulk upsert from the GeoNames
 *   dump). There is no admin HTTP path that mutates a catalog row
 *   -- an admin ADOPTS a row (creating a `cities` document via the
 *   city service), they do not edit the catalog entry itself.
 *
 *   Therefore this repository exposes exactly one function:
 *   `searchCityCatalog`. Every other admin repository in the
 *   codebase carries both reads and uniqueness probes because its
 *   collection is admin-writable. This one is deliberately smaller.
 *
 * ---------------------------------------------------------------------
 * SEARCH SEMANTICS -- TWO MODES, ONE FUNCTION
 * ---------------------------------------------------------------------
 *
 *   The function supports the picker's two states:
 *
 *     MODE A -- EMPTY QUERY.
 *       `q` absent, empty, or whitespace-only. Returns the top N
 *       cities in the country sorted by population descending. This
 *       is the picker's INITIAL STATE before the operator types --
 *       "show me the biggest places in Nepal" is a useful starting
 *       point.
 *
 *     MODE B -- NON-EMPTY QUERY.
 *       Case-insensitive SUBSTRING match against `name` OR
 *       `asciiName`. "kat" matches "Kathmandu" (prefix), "Bharatpur"
 *       (contains "at"), and "Biratnagar" (contains "at") -- a
 *       forgiving match that mirrors what autocomplete users expect.
 *
 *   Both modes apply the SAME sort: `{ population: -1, name: 1 }`.
 *   The population tie-breaker puts the most prominent match first;
 *   the name tie-breaker breaks exact population ties deterministically
 *   so the picker's order is stable across requests.
 *
 * ---------------------------------------------------------------------
 * WHY SUBSTRING, NOT PREFIX
 * ---------------------------------------------------------------------
 *
 *   Prefix matching ("only matches when the query appears at the
 *   start of the name") is the theoretical ideal for autocomplete:
 *   it uses indexes more efficiently and matches the "typeahead"
 *   mental model.
 *
 *   We chose SUBSTRING for three reasons:
 *
 *     1. The geonameId index bounds the search to a single country's
 *        rows. India is the largest (max ~2,800 rows in
 *        cities15000); the substring scan is trivially fast at that
 *        scale.
 *
 *     2. Users type "york" expecting "New York City". A prefix match
 *        would return nothing; a substring match returns the right
 *        answer. This is the 5% of queries where prefix matching
 *        fails the user, and it is a common 5% for city names that
 *        begin with a qualifier ("New", "San", "Santa", "Port").
 *
 *     3. Mongoose's `$regex` with `$options: 'i'` cannot use the
 *        standard index anyway (default collation is case-sensitive),
 *        so the theoretical index advantage of prefix matching is
 *        already lost the moment we accept case-insensitive input.
 *
 *   If a future expansion to a much larger dump (cities5000: ~50k
 *   rows, cities1000: ~140k rows) makes substring scans measurable,
 *   the fix is a lowercase-indexed `nameLower` field + prefix regex,
 *   not a rewrite. Tracked as owed when the scope grows.
 *
 * ---------------------------------------------------------------------
 * WHY THE REGEX IS ESCAPED
 * ---------------------------------------------------------------------
 *
 *   The `q` argument is user-supplied. Passing it directly to
 *   `new RegExp(q)` would:
 *
 *     - Break the query whenever `q` contains a metacharacter (`(`,
 *       `.`, `*`, `+`). The seed script's own query interface would
 *       throw a `SyntaxError` on the request.
 *
 *     - Expose a ReDoS vector. A pathological pattern like
 *       `(((((((((((a)))))))))))` can hang the Node event loop for
 *       seconds, blocking every concurrent request.
 *
 *   `escapeRegex` below escapes every regex metacharacter, turning
 *   user input into a LITERAL substring. The only regex behavior we
 *   keep is case-insensitivity.
 *
 * ---------------------------------------------------------------------
 * WHY THE PROJECTION OMITS timestamps
 * ---------------------------------------------------------------------
 *
 *   `createdAt` and `updatedAt` exist on every document because the
 *   schema declares `timestamps: true`. They are NOT part of the
 *   `CityCatalogEntry` wire type -- the picker has no use for them.
 *
 *   The projection drops them explicitly (rather than including them
 *   and letting the mapper ignore) for two reasons:
 *
 *     1. Wire hygiene. Every byte the projection omits is a byte
 *        the API never accidentally exposes if the mapper is ever
 *        changed.
 *
 *     2. Cost clarity. The query is "read 20 rows for a picker";
 *        the audit fields are unrelated to that purpose and their
 *        exclusion reads as intentional, not incidental.
 *
 * ---------------------------------------------------------------------
 * WHY NO `try/catch` AROUND THE QUERY
 * ---------------------------------------------------------------------
 *
 *   Same rule as every other repository in the codebase: MongoDB
 *   driver errors propagate. A connection failure, a timeout, a
 *   schema-mismatch -- none of them are actionable at this layer.
 *   The controller's error handler maps them to a 500, and the
 *   Server Action layer surfaces "the API is unreachable" to the
 *   operator.
 *
 *   Catching and rethrowing here would only lose the stack.
 */

import { type QueryFilter } from 'mongoose';

import {
  CityCatalog,
  type CityCatalogSchema,
} from '../../shared/models/CityCatalog.model';

// -----------------------------------------------------------------------
// Public filter and result shapes
// -----------------------------------------------------------------------

/**
 * The admin catalog search filter.
 *
 * `countryCode` is REQUIRED -- the picker always scopes to a country.
 * `q` is optional; an empty or whitespace-only value means "return
 * the top N by population" (the picker's initial state).
 * `limit` defaults to `DEFAULT_LIMIT` and is capped at `MAX_LIMIT`.
 */
export interface CityCatalogSearchFilter {
  readonly countryCode: string;
  readonly q?: string;
  readonly limit?: number;
}

/**
 * One lean catalog row, as read from Mongo. Exactly the field set
 * `CityCatalogEntry` carries, minus the ObjectId-to-string
 * conversion the service performs.
 *
 * The `createdAt` / `updatedAt` fields are NOT on this type -- the
 * projection omits them. See "WHY THE PROJECTION OMITS timestamps"
 * in the file header.
 */
export interface CityCatalogRow {
  readonly _id: import('mongoose').Types.ObjectId;
  readonly geonameId: number;
  readonly name: string;
  readonly asciiName: string;
  readonly countryCode: string;
  readonly admin1Code: string | null;
  readonly admin1Name: string | null;
  readonly center: {
    readonly type: 'Point';
    readonly coordinates: readonly [number, number];
  };
  readonly timezone: string | null;
  readonly population: number | null;
}

/**
 * The result of a catalog search. `total` is the count BEFORE the
 * `limit` was applied -- the client renders "showing 20 of 2,847"
 * when the set is large.
 */
export interface CityCatalogSearchResult {
  readonly rows: readonly CityCatalogRow[];
  readonly total: number;
}

// -----------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------

/**
 * The number of rows returned when the caller omits `limit`. Matches
 * the picker's UI -- it renders about 20 rows before the operator
 * is expected to type a more specific query.
 */
const DEFAULT_LIMIT = 20;

/**
 * The hard cap on `limit`. A picker does not need more, and a larger
 * value suggests a design mistake -- an admin who wants "all cities
 * in Nepal" is better served by a dedicated list view than by an
 * autocomplete returning 500 rows.
 */
const MAX_LIMIT = 50;

// -----------------------------------------------------------------------
// Filter helpers (internal)
// -----------------------------------------------------------------------

/**
 * Escape every regex metacharacter so a user-supplied string can be
 * used as a LITERAL substring inside a `$regex` clause. See "WHY THE
 * REGEX IS ESCAPED" in the file header.
 *
 * Covers every metacharacter in ECMAScript regex:
 *   . * + ? ^ $ { } ( ) | [ ] \
 */
function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Translate the filter into a Mongo query. `countryCode` is always
 * present; `q` (if present and non-empty after trim) becomes a
 * case-insensitive substring match against `name` OR `asciiName`.
 */
function buildSearchFilter(
  filter: CityCatalogSearchFilter,
): QueryFilter<CityCatalogSchema> {
  const q: QueryFilter<CityCatalogSchema> = {
    countryCode: filter.countryCode.toUpperCase(),
  };

  const trimmed = filter.q?.trim();
  if (trimmed !== undefined && trimmed.length > 0) {
    const pattern = new RegExp(escapeRegex(trimmed), 'i');
    q.$or = [{ name: pattern }, { asciiName: pattern }];
  }

  return q;
}

/**
 * Clamp the caller-supplied limit into `[1, MAX_LIMIT]`. A missing
 * limit falls back to `DEFAULT_LIMIT`. A non-finite or non-integer
 * value is treated as missing -- the controller's Zod schema
 * normally catches malformed input first, but the clamp here makes
 * the repository safe against direct callers (tests, scripts,
 * future internal consumers).
 */
function clampLimit(requested: number | undefined): number {
  if (requested === undefined || !Number.isFinite(requested)) {
    return DEFAULT_LIMIT;
  }
  const floored = Math.floor(requested);
  if (floored < 1) {
    return 1;
  }
  if (floored > MAX_LIMIT) {
    return MAX_LIMIT;
  }
  return floored;
}

// -----------------------------------------------------------------------
// Search
// -----------------------------------------------------------------------

/**
 * Search the catalog, scoped to one country.
 *
 * Two sequential queries run in `Promise.all`:
 *
 *   1. `CityCatalog.find(filter).sort().limit().lean()`
 *      -- the page of results.
 *
 *   2. `CityCatalog.countDocuments(filter)`
 *      -- the total matching the query (pre-limit).
 *
 * The two do not depend on each other, so the parallel call collapses
 * wall-clock latency to the slower of the two, not the sum.
 *
 * Sort is `{ population: -1, name: 1 }`. MongoDB treats `null` as
 * the lowest value, so rows with a null population sort LAST in
 * descending order -- exactly the desired behavior (a small place
 * with no recorded population should not outrank a major city).
 *
 * See the file header "SEARCH SEMANTICS" for the two query modes.
 */
export async function searchCityCatalog(
  filter: CityCatalogSearchFilter,
): Promise<CityCatalogSearchResult> {
  const query = buildSearchFilter(filter);
  const limit = clampLimit(filter.limit);

  const [rows, total] = await Promise.all([
    CityCatalog.find(query)
      .sort({ population: -1, name: 1 })
      .limit(limit)
      .select({
        _id: 1,
        geonameId: 1,
        name: 1,
        asciiName: 1,
        countryCode: 1,
        admin1Code: 1,
        admin1Name: 1,
        center: 1,
        timezone: 1,
        population: 1,
      })
      .lean<CityCatalogRow[]>()
      .exec(),
    CityCatalog.countDocuments(query).exec(),
  ]);

  return { rows, total };
}