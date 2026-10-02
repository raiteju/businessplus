/**
 * @businessplus/api -- admin-city.repository
 *
 * Data access for the admin /admin/cities slice. Reads and the two
 * uniqueness probes only -- every mutation is a single-document
 * write by _id and lives in the service (which owns the guards).
 *
 * ---------------------------------------------------------------------
 * WHY THIS REPOSITORY IS BIGGER THAN admin-country.repository
 * ---------------------------------------------------------------------
 *
 *   Country is the ROOT of the geo hierarchy -- it has no outbound
 *   foreign keys, so the country list is a plain
 *   `.find().sort().skip().limit()`. City is a LEAF -- it carries
 *   `countryId` and the admin view denormalizes the parent's `name`
 *   and `code` onto every row.
 *
 *   That denormalization has to happen somewhere. The two
 *   candidate homes are:
 *
 *     (A) An aggregation pipeline with a single `$lookup` join.
 *     (B) A second bounded query, merged in JS.
 *
 *   This file uses (B). Reasons:
 *
 *     1. Pagination happens BEFORE the join. `$lookup` on a
 *        paginated cursor still runs after `$skip`/`$limit` -- the
 *        pipeline is correct -- but the pipeline reads as one
 *        longer script instead of two obvious steps.
 *
 *     2. The second query is bounded by PAGE SIZE, not collection
 *        size. A 25-row page fetches at most 25 distinct countries
 *        (usually 1-3). The `_id` index covers it entirely.
 *
 *     3. The country repo already set the precedent of plain
 *        `.find()` + `.lean()` and parallel `Promise.all`. Matching
 *        that shape keeps the two admin repositories readable
 *        side-by-side, which is worth more than saving one round
 *        trip on a read path an admin hits a few times a day.
 *
 *   The `admin-provider.repository` DOES use a pipeline with three
 *   `$lookup` joins -- but that is a different shape: it joins on
 *   fields that are NOT `_id`-indexed from the caller side and the
 *   aggregation expresses a filter that cannot be pushed into a
 *   single `.find()`. Neither of those is true here.
 *
 * ---------------------------------------------------------------------
 * FILTER SEMANTICS
 * ---------------------------------------------------------------------
 *
 *   Two optional axes:
 *
 *     countryId  -- scope to one country. Arrives as a string from
 *                   the query string; validated via
 *                   `Types.ObjectId.isValid` before the query. An
 *                   INVALID id is treated as "no matches" (empty
 *                   list), NOT as "ignore the filter" -- the
 *                   alternative silently broadens a query the
 *                   operator explicitly narrowed, which is worse
 *                   than an empty result.
 *
 *     isActive   -- three tabs (All / Active / Inactive). Undefined
 *                   means "no filter on this axis".
 *
 *   An empty filter is `{}` -- a collection scan, bounded by the
 *   number of cities the platform operates in, not by user activity.
 *
 * ---------------------------------------------------------------------
 * SORT ORDER -- countryCode ASC, isActive DESC, name ASC
 * ---------------------------------------------------------------------
 *
 *   The intent is VISUAL CLUSTERING: cities in the same country sit
 *   next to each other on the list, AND the country GROUPS appear
 *   in ALPHABETICAL order (Germany -> Nepal -> UAE -> US).
 *
 *   `countryCode` is a WRITE-TIME denormalized field on the City
 *   document -- see `City.model.ts` "countryCode -- WRITE-TIME
 *   DENORMALIZATION" for why and how it is populated. It exists
 *   precisely so this sort can be a plain indexed field sort rather
 *   than requiring a join before the sort (which Mongo cannot
 *   express in a single `.find()`).
 *
 *   Backed by the compound index `{ countryCode, isActive, name }`
 *   declared on the City schema. Without it the sort runs in memory
 *   once the collection outgrows a page; with it, the sort is an
 *   indexed scan.
 *
 *   HISTORY -- WHY NOT countryId:
 *
 *     An earlier version of this repository sorted by
 *     `{ countryId: 1, isActive: -1, name: 1 }`. That clustered
 *     cities correctly (all rows under the same parent were
 *     adjacent) but ordered the GROUPS by ObjectId -- effectively
 *     random. The operator saw all Nepal cities together and all
 *     Germany cities together, but "Germany" could appear before
 *     "Nepal" on one page load and after on the next. The alphabetical
 *     `countryCode` sort replaces that.
 *
 *   TRANSITION-WINDOW FALLBACK:
 *
 *     `City.countryCode` is currently OPTIONAL on the schema -- the
 *     field was added after the collection already had rows, and a
 *     backfill script (`backfill-city-country-codes.ts`) populates
 *     the pre-existing ones. During the transition:
 *
 *       - Backfilled rows have `countryCode` on the document.
 *       - Un-backfilled rows have it missing.
 *       - New rows have it set by `createCity`.
 *
 *     A document with a MISSING sort key sorts to the FRONT of an
 *     ascending sort in MongoDB (null/missing is the lowest value),
 *     not the end. So an un-backfilled row would appear BEFORE
 *     'AE' -- at the top of the list, ahead of every German city.
 *     This is why the backfill must run BEFORE the sort change
 *     deploys -- see `backfill-city-country-codes.ts` "ORDER OF
 *     OPERATIONS FOR THE FULL SLICE".
 *
 *     Once the schema flips to `required: true`, the fallback stops
 *     mattering -- but the code stays because the read-path
 *     mapper's fallback (below) is what makes the transition safe.
 *
 * ---------------------------------------------------------------------
 * READ-PATH FALLBACK FOR countryCode
 * ---------------------------------------------------------------------
 *
 *   `enrichWithCountry` prefers the value stored on the City
 *   document and falls back to the parent join's `code` when the
 *   field is missing. This makes the read path correct even in the
 *   narrow window where the sort change has deployed but a row
 *   escaped the backfill -- the row renders with the right country
 *   code, just possibly in the wrong position of the sort.
 *
 *   It also means a future schema migration that adds a NEW
 *   denormalized field can ship safely: the read path tolerates
 *   missing values everywhere, and the fallback is the parent
 *   lookup that is already being performed for `countryName`.
 *
 * ---------------------------------------------------------------------
 * LEAN DOCS, NO HYDRATION
 * ---------------------------------------------------------------------
 *
 *   Every read returns plain lean objects. `.lean()` is explicit on
 *   every query, same as the country repository. The read path never
 *   mutates the result, so hydration is pure waste.
 *
 * ---------------------------------------------------------------------
 * WHY findCityByCountryAndSlug RETURNS THE FULL ROW
 * ---------------------------------------------------------------------
 *
 *   Same reason as `findCountryByCode` in the country repo: the
 *   service needs to distinguish "no existing row" from "the same
 *   row being updated" from "a different row owns that slug". A
 *   boolean `exists()` cannot make that distinction, so the probe
 *   returns the full lean document.
 *
 *   The compound `{ countryId, slug }` argument shape matches the
 *   model's unique index name (`country_slug_unique`). Slug
 *   uniqueness is PER COUNTRY, not global -- see the City model
 *   header.
 *
 * ---------------------------------------------------------------------
 * WHY findCountryParentById IS HERE, NOT IN admin-country.repository
 * ---------------------------------------------------------------------
 *
 *   The service needs three fields of the parent country at create
 *   time: `name` (unused, but cheap), `code` (now USED -- see
 *   `admin-city.service.ts` "WRITE-TIME DENORMALIZATION OF
 *   countryCode"), `isActive` (the guard). It does NOT need the
 *   audit pair, the currency, or the slug -- and it should NOT
 *   depend on the shape of `AdminCountryRow` because that shape is
 *   owned by the country slice and may grow.
 *
 *   Defining a narrow parent lookup HERE keeps the city slice's
 *   dependency on the country slice DOWN TO ZERO FILES. The only
 *   cross-slice import is the `Country` model itself, which is a
 *   schema, not a repository. If the country repository were ever
 *   restructured, this file would be unaffected.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No write methods. All mutations are performed directly on the
 *     City model by the service.
 *
 *   - No auth. Every caller is downstream of
 *     `authenticate + authorize('admin')`.
 *
 *   - No wire-shape construction. The service owns the mapper.
 *
 *   - No `DELETE`. The slice has no delete endpoint.
 */

import { Types, type FilterQuery } from 'mongoose';

import { City, type CitySchema } from '../../shared/models/City.model';
import { Country } from '../../shared/models/Country.model';

// -----------------------------------------------------------------------
// Public filter and result shapes
// -----------------------------------------------------------------------

/**
 * The admin list filter. Two optional axes: `countryId` and
 * `isActive`. Undefined means "no filter on this axis".
 *
 * `countryId` arrives as a string from the query string. Validation
 * happens inside the query builder -- see "FILTER SEMANTICS" in the
 * file header for why an invalid id is "no matches", not "ignore".
 */
export interface AdminCityFilter {
  readonly countryId?: string;
  readonly isActive?: boolean;
}

/**
 * The raw lean shape of a City document as read from Mongo. Distinct
 * from `AdminCityRow` (below) because it does NOT carry the
 * read-time-joined parent fields -- those are added after the second
 * query resolves.
 *
 * `countryCode` IS on this type -- it is a WRITE-TIME denormalized
 * field stored on the City document itself, not a read-time join.
 * It is OPTIONAL because the transition window is still open; see
 * "TRANSITION-WINDOW FALLBACK" in the file header.
 *
 * Kept non-exported: nothing outside this file has a reason to see
 * the pre-join intermediate.
 */
interface RawCityLean {
  readonly _id: Types.ObjectId;
  readonly countryId: Types.ObjectId;
  readonly countryCode?: string;
  readonly name: string;
  readonly slug: string;
  readonly center: {
    readonly type: 'Point';
    readonly coordinates: readonly [number, number];
  };
  readonly serviceRadiusKm: number;
  readonly timezone: string;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * One row on the admin list and the admin detail view. Exactly the
 * field set `AdminCityView` carries, minus the ObjectId-to-string and
 * Date-to-ISO conversions the service performs.
 *
 * `countryCode` is ALWAYS a string here -- the mapper resolves the
 * fallback chain (raw field -> parent join -> empty string). See
 * "READ-PATH FALLBACK FOR countryCode" in the file header.
 *
 * `countryName` is read-time-only and sourced from the parent join.
 */
export interface AdminCityRow {
  readonly _id: Types.ObjectId;
  readonly countryId: Types.ObjectId;
  readonly countryName: string;
  readonly countryCode: string;
  readonly name: string;
  readonly slug: string;
  readonly center: {
    readonly type: 'Point';
    readonly coordinates: readonly [number, number];
  };
  readonly serviceRadiusKm: number;
  readonly timezone: string;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * Paginated list result. `total` is the count BEFORE skip/limit was
 * applied.
 */
export interface AdminCityListResult {
  readonly items: readonly AdminCityRow[];
  readonly total: number;
}

/**
 * The narrow projection the service needs when validating a city's
 * parent country at create time. See "WHY findCountryParentById IS
 * HERE" in the file header.
 */
export interface CountryParentLean {
  readonly _id: Types.ObjectId;
  readonly name: string;
  readonly code: string;
  readonly isActive: boolean;
}

// -----------------------------------------------------------------------
// Filter builder (internal)
// -----------------------------------------------------------------------

/**
 * Translate the filter into a Mongo query. An undefined axis is
 * omitted entirely so an empty filter produces `{}` (match all)
 * rather than an explicit null comparison.
 *
 * A malformed `countryId` string short-circuits to a filter that
 * matches nothing. See "FILTER SEMANTICS" in the file header.
 */
function buildAdminCityFilter(
  filter: AdminCityFilter,
): FilterQuery<CitySchema> | null {
  const q: FilterQuery<CitySchema> = {};

  if (filter.countryId !== undefined) {
    if (!Types.ObjectId.isValid(filter.countryId)) {
      // Sentinel: caller sent a malformed id. Return null so the
      // list function can short-circuit to an empty result without
      // issuing a query that would return the whole collection.
      return null;
    }
    q.countryId = new Types.ObjectId(filter.countryId);
  }

  if (filter.isActive !== undefined) {
    q.isActive = filter.isActive;
  }

  return q;
}

// -----------------------------------------------------------------------
// Country context (internal)
// -----------------------------------------------------------------------

/**
 * Given a set of parent country ObjectIds, fetch their `name` and
 * `code` in one bounded query and return a Map keyed by the string
 * form of the id.
 *
 * The `_id IN (...)` clause is fully covered by the `_id` index. The
 * result set is bounded by the number of DISTINCT parents in the
 * page -- typically 1, occasionally a handful.
 *
 * USED FOR TWO PURPOSES:
 *
 *   - `name` supplies the read-time `countryName` on every row.
 *     `Country.name` is EDITABLE, so it must be joined at read time
 *     to reflect renames immediately.
 *
 *   - `code` is a FALLBACK for `countryCode` on rows that have not
 *     yet been backfilled. Normally the code comes off the City
 *     document itself. See "READ-PATH FALLBACK FOR countryCode" in
 *     the file header.
 *
 * Missing parents (a countryId that no longer resolves) are simply
 * absent from the map. Callers handle the miss with a fallback --
 * see `enrichWithCountry` below.
 */
async function loadCountryContext(
  countryIds: readonly Types.ObjectId[],
): Promise<Map<string, { name: string; code: string }>> {
  const map = new Map<string, { name: string; code: string }>();

  if (countryIds.length === 0) {
    return map;
  }

  const rows = await Country.find({ _id: { $in: countryIds } })
    .select({ _id: 1, name: 1, code: 1 })
    .lean<readonly { _id: Types.ObjectId; name: string; code: string }[]>()
    .exec();

  for (const row of rows) {
    map.set(row._id.toString(), { name: row.name, code: row.code });
  }

  return map;
}

/**
 * Attach the read-time parent context to a raw lean city row, with a
 * fallback chain for `countryCode`.
 *
 * `countryCode` resolution:
 *
 *   1. `raw.countryCode` if present and non-empty (the write-time
 *      denormalized value -- the normal case).
 *   2. `ctx.code` from the parent join if the raw field is missing
 *      (transition-window rows that escaped the backfill).
 *   3. `''` if the parent does not resolve either (defensive; the
 *      backfill script fails loudly if this state ever exists in
 *      production).
 *
 * `countryName` resolution is unchanged -- always from the join,
 * because it is a read-time field by design (see "SORT ORDER" in
 * the file header for the asymmetry rationale).
 *
 * ---------------------------------------------------------------------
 * WHY THE FALLBACK IS A PLACEHOLDER, NOT AN ERROR
 * ---------------------------------------------------------------------
 *
 *   In practice a missing parent is unreachable: Country has no
 *   delete endpoint (see `./admin-country`), and `countryId` on a
 *   City is required at the schema level. But the read path should
 *   NOT crash if a future migration ever leaves a dangling
 *   reference -- an admin browsing the list should see the city
 *   with a visible "unknown" marker, not a 500.
 *
 *   The placeholder is `'(unknown)'` for the name and `''` for the
 *   code. A dash-like glyph is avoided because the file header
 *   rule forbids non-ASCII punctuation in delivered source.
 */
function enrichWithCountry(
  raw: RawCityLean,
  countryMap: Map<string, { name: string; code: string }>,
): AdminCityRow {
  const ctx = countryMap.get(raw.countryId.toString());

  // Fallback chain for countryCode -- see "READ-PATH FALLBACK FOR
  // countryCode" in the file header.
  const resolvedCountryCode =
    raw.countryCode !== undefined && raw.countryCode.length > 0
      ? raw.countryCode
      : (ctx?.code ?? '');

  return {
    _id: raw._id,
    countryId: raw.countryId,
    countryName: ctx?.name ?? '(unknown)',
    countryCode: resolvedCountryCode,
    name: raw.name,
    slug: raw.slug,
    center: raw.center,
    serviceRadiusKm: raw.serviceRadiusKm,
    timezone: raw.timezone,
    isActive: raw.isActive,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

// -----------------------------------------------------------------------
// Count
// -----------------------------------------------------------------------

/**
 * Total rows matching the filter. A malformed `countryId` yields 0
 * without issuing a query -- consistent with the list's short
 * circuit.
 */
export async function countAdminCities(
  filter: AdminCityFilter,
): Promise<number> {
  const query = buildAdminCityFilter(filter);
  if (query === null) {
    return 0;
  }
  return City.countDocuments(query).exec();
}

// -----------------------------------------------------------------------
// List
// -----------------------------------------------------------------------

/**
 * Paginated list read. Sorted by
 * `{ countryCode: 1, isActive: -1, name: 1 }` -- see "SORT ORDER" in
 * the file header for the visual-clustering and alphabetical-group
 * rationale, the transition-window fallback, and why `countryId` is
 * no longer the sort key.
 *
 * Two sequential queries:
 *
 *   1. `City.find(filter).sort().skip().limit().lean()`
 *   2. `Country.find({ _id IN <distinct countryIds> })`
 *
 * The second query depends on the first (it needs the distinct
 * countryIds from the page). They cannot run in parallel the way
 * `countAdminCities` and `City.find` do -- the count does not depend
 * on the page, so it runs in `Promise.all` with the city query.
 *
 * The parent query still runs because `countryName` is joined at
 * read time. `countryCode` normally comes off the City document
 * itself; the join's `code` is a fallback for un-backfilled rows.
 *
 * A malformed `countryId` short-circuits to `{ items: [], total: 0 }`
 * without issuing any query.
 */
export async function listAdminCities(
  filter: AdminCityFilter,
  page: number,
  pageSize: number,
): Promise<AdminCityListResult> {
  const query = buildAdminCityFilter(filter);
  if (query === null) {
    return { items: [], total: 0 };
  }

  const safePage = Math.max(1, Math.floor(page));
  const safeSize = Math.max(1, Math.floor(pageSize));
  const skip = (safePage - 1) * safeSize;

  const [rawItems, total] = await Promise.all([
    City.find(query)
      .sort({ countryCode: 1, isActive: -1, name: 1 })
      .skip(skip)
      .limit(safeSize)
      .lean<RawCityLean[]>()
      .exec(),
    countAdminCities(filter),
  ]);

  // Distinct parent ids in the page -- typically 1, never more than
  // the page size. A Set collapses duplicates so the parent query
  // reads the smallest possible id list.
  const distinctCountryIds = Array.from(
    new Set(rawItems.map((r) => r.countryId.toString())),
  ).map((s) => new Types.ObjectId(s));

  const countryMap = await loadCountryContext(distinctCountryIds);

  const items = rawItems.map((raw) => enrichWithCountry(raw, countryMap));

  return { items, total };
}

// -----------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------

/**
 * Single-city read by _id, with the parent country context attached.
 *
 * Returns null on:
 *   - a malformed id string (fails `Types.ObjectId.isValid`)
 *   - a well-formed id that matches no document
 *
 * Same two-cases-indistinguishable design as
 * `findAdminCountryById`. The service maps both to `CITY_NOT_FOUND`,
 * which the controller turns into a 404.
 */
export async function findAdminCityById(
  id: string,
): Promise<AdminCityRow | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const raw = await City.findOne({ _id: new Types.ObjectId(id) })
    .lean<RawCityLean | null>()
    .exec();

  if (raw === null) {
    return null;
  }

  const countryMap = await loadCountryContext([raw.countryId]);
  return enrichWithCountry(raw, countryMap);
}

// -----------------------------------------------------------------------
// Uniqueness probe (used by the service before writes)
// -----------------------------------------------------------------------

/**
 * Find a city by its `(countryId, slug)` composite key.
 *
 * Used by the service:
 *   - before CREATE (to reject a duplicate slug within the target
 *     country)
 *   - before UPDATE (to distinguish "renaming to a slug another
 *     city in the same country owns" from "sending the current
 *     slug as a no-op")
 *
 * Slug uniqueness is PER COUNTRY, not global. Two cities in
 * DIFFERENT countries may share a slug -- see the City model header.
 * The query therefore scopes by countryId first.
 *
 * Returns the FULL lean row (minus the parent read-time context --
 * callers of this probe never render it). See "WHY
 * findCityByCountryAndSlug RETURNS THE FULL ROW" in the file header.
 *
 * The `slug` argument is compared as-is (lowercase). The service is
 * responsible for lowercasing it before the call.
 */
export async function findCityByCountryAndSlug(
  countryId: string,
  slug: string,
): Promise<RawCityLean | null> {
  if (!Types.ObjectId.isValid(countryId)) {
    return null;
  }

  const row = await City.findOne({
    countryId: new Types.ObjectId(countryId),
    slug,
  })
    .lean<RawCityLean | null>()
    .exec();

  return row ?? null;
}

// -----------------------------------------------------------------------
// Parent lookup (used by the service at create time)
// -----------------------------------------------------------------------

/**
 * Narrow projection of a Country used at create time for two
 * purposes:
 *
 *   1. Validate the parent (`isActive` guard; existence check).
 *   2. Supply `code` for the new City's `countryCode` field. See
 *      `admin-city.service.ts` "WRITE-TIME DENORMALIZATION OF
 *      countryCode".
 *
 * See "WHY findCountryParentById IS HERE" in the file header.
 *
 * Returns null on a malformed id and on a well-formed id that
 * matches no document. The service maps both to `COUNTRY_NOT_FOUND`
 * (the create path treats a missing parent the same as an invalid
 * one -- the URL/body is wrong either way).
 */
export async function findCountryParentById(
  countryId: string,
): Promise<CountryParentLean | null> {
  if (!Types.ObjectId.isValid(countryId)) {
    return null;
  }

  const row = await Country.findOne({ _id: new Types.ObjectId(countryId) })
    .select({ _id: 1, name: 1, code: 1, isActive: 1 })
    .lean<CountryParentLean | null>()
    .exec();

  return row ?? null;
}