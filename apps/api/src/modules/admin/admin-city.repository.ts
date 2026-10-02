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
 *   `countryId` and the admin view renders the parent's `name` and
 *   `code` on every row.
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
 * SORT ORDER -- countryName ASC, isActive DESC, name ASC
 * ---------------------------------------------------------------------
 *
 *   The intent is VISUAL CLUSTERING in READABLE ORDER: cities in
 *   the same country sit next to each other, AND the country GROUPS
 *   appear in ALPHABETICAL ORDER BY DISPLAY NAME
 *   (Australia -> Germany -> Nepal -> United Arab Emirates ->
 *   United States).
 *
 *   `countryName` is a WRITE-TIME denormalized field on the City
 *   document -- see `City.model.ts` "countryCode AND countryName
 *   -- WRITE-TIME DENORMALIZATION" for why and how it is populated.
 *   It exists precisely so this sort can be a plain indexed field
 *   sort rather than requiring a join before the sort (which Mongo
 *   cannot express in a single `.find()`).
 *
 *   Backed by the compound index `{ countryName, isActive, name }`
 *   declared on the City schema. Without it the sort runs in memory
 *   once the collection outgrows a page; with it, the sort is an
 *   indexed scan.
 *
 *   HISTORY -- WHY NOT countryCode (the earlier sort key):
 *
 *     An earlier revision of this repository sorted by
 *     `{ countryCode: 1, isActive: -1, name: 1 }`. That was
 *     alphabetically correct by the CODE ('AE' < 'AU' < 'DE' <
 *     'NP' < 'US'), but the admin list renders the country NAME in
 *     the section header -- so "United Arab Emirates" appeared
 *     BEFORE "Australia", which reads as scrambled to any human
 *     scanning top-to-bottom. The code is invisible; the name is
 *     what the operator reads. Sorting by the visible label fixes
 *     the apparent mismatch.
 *
 *   TRADE-OFF -- countryName IS EDITABLE:
 *
 *     Unlike `countryCode` (IMMUTABLE on the parent), `countryName`
 *     can change via `PATCH /admin/countries/:id { name: '...' }`.
 *     A rename leaves every child city with the OLD name -- both
 *     for display AND for the group sort -- until
 *     `backfill-city-country-fields.ts` re-runs.
 *
 *     This is acceptable because:
 *       1. Country renames are a once-per-decade event.
 *       2. The fix is one command, run once per rename.
 *       3. The alternative -- read-time join for the sort key --
 *          is impossible in a single Mongo `.find()`.
 *
 *   TRANSITION-WINDOW FALLBACK:
 *
 *     `City.countryName` is currently OPTIONAL on the schema -- the
 *     field was added after the collection already had rows, and
 *     `backfill-city-country-fields.ts` populates the pre-existing
 *     ones. During the transition:
 *
 *       - Backfilled rows have `countryName` on the document.
 *       - Un-backfilled rows have it missing.
 *       - New rows have it set by `createCity`.
 *
 *     A document with a MISSING sort key sorts to the FRONT of an
 *     ascending sort in MongoDB (null/missing is the lowest value),
 *     not the end. So an un-backfilled row would appear BEFORE
 *     "Australia" -- at the top of the list. This is why the
 *     backfill must run BEFORE the sort change deploys -- see
 *     `backfill-city-country-fields.ts` "ORDER OF OPERATIONS FOR
 *     THE FULL SLICE".
 *
 * ---------------------------------------------------------------------
 * READ-PATH FALLBACK FOR countryCode AND countryName
 * ---------------------------------------------------------------------
 *
 *   `enrichWithCountry` resolves both denormalized fields through
 *   the SAME fallback chain:
 *
 *     1. The raw value on the City document (the normal case).
 *     2. The parent join's value (transition-window rows that
 *        escaped the backfill, or rows created before this slice
 *        but after the schema change).
 *     3. A placeholder ('(unknown)' for name, '' for code) if the
 *        parent does not resolve either.
 *
 *   This makes the read path correct even in the narrow window
 *   where the sort change has deployed but a row escaped the
 *   backfill -- the row renders with the right values, just
 *   possibly in the wrong position of the sort.
 *
 *   It also means a future schema migration that adds a NEW
 *   denormalized field can ship safely: the read path tolerates
 *   missing values everywhere, and the fallback is the parent
 *   lookup that is already being performed.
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
 *   uniqueness is PER COUNTRY, not global.
 *
 * ---------------------------------------------------------------------
 * WHY findCountryParentById IS HERE, NOT IN admin-country.repository
 * ---------------------------------------------------------------------
 *
 *   The service needs three fields of the parent country at create
 *   time: `name` (USED -- for `countryName`), `code` (USED -- for
 *   `countryCode`), `isActive` (the guard). It does NOT need the
 *   audit pair, the currency, or the slug -- and it should NOT
 *   depend on the shape of `AdminCountryRow` because that shape is
 *   owned by the country slice and may grow.
 *
 *   Defining a narrow parent lookup HERE keeps the city slice's
 *   dependency on the country slice DOWN TO ZERO FILES.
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
 * `countryCode` AND `countryName` are on this type -- both are
 * WRITE-TIME denormalized fields stored on the City document
 * itself. Both are OPTIONAL because the transition window is still
 * open; see "TRANSITION-WINDOW FALLBACK" in the file header.
 *
 * Kept non-exported: nothing outside this file has a reason to see
 * the pre-join intermediate.
 */
interface RawCityLean {
  readonly _id: Types.ObjectId;
  readonly countryId: Types.ObjectId;
  readonly countryCode?: string;
  readonly countryName?: string;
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
 * `countryCode` AND `countryName` are ALWAYS strings here -- the
 * mapper resolves each through its fallback chain (raw field ->
 * parent join -> placeholder). See "READ-PATH FALLBACK FOR
 * countryCode AND countryName" in the file header.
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
 *   - `name` and `code` are FALLBACKS for the write-time
 *     denormalized fields on rows that have not yet been
 *     backfilled. Normally both values come off the City document
 *     itself. See "READ-PATH FALLBACK FOR countryCode AND
 *     countryName" in the file header.
 *
 *   - The row's `countryName` and `countryCode` are also used
 *     indirectly by the sort post-fetch ordering (not at all --
 *     sorting happens in Mongo; the join values are used only for
 *     display correctness on un-backfilled rows).
 *
 * Missing parents (a countryId that no longer resolves) are simply
 * absent from the map. Callers handle the miss with a placeholder --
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
 * Attach the read-time parent context to a raw lean city row, with
 * a fallback chain for BOTH `countryCode` and `countryName`.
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
 * `countryName` resolution: same chain, with '(unknown)' as the
 * final placeholder instead of ''.
 *
 * See "READ-PATH FALLBACK FOR countryCode AND countryName" in the
 * file header for the reasoning.
 */
function enrichWithCountry(
  raw: RawCityLean,
  countryMap: Map<string, { name: string; code: string }>,
): AdminCityRow {
  const ctx = countryMap.get(raw.countryId.toString());

  // Fallback chain for countryCode.
  const resolvedCountryCode =
    raw.countryCode !== undefined && raw.countryCode.length > 0
      ? raw.countryCode
      : (ctx?.code ?? '');

  // Fallback chain for countryName. The final placeholder is
  // '(unknown)' rather than '' so a missing parent is visible in
  // the UI -- the operator sees a name-shaped marker, not a blank
  // space that reads as a rendering bug. Same posture the earlier
  // revision used for the always-joined name.
  const resolvedCountryName =
    raw.countryName !== undefined && raw.countryName.length > 0
      ? raw.countryName
      : (ctx?.name ?? '(unknown)');

  return {
    _id: raw._id,
    countryId: raw.countryId,
    countryName: resolvedCountryName,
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
 * `{ countryName: 1, isActive: -1, name: 1 }` -- see "SORT ORDER" in
 * the file header for the visual-clustering and alphabetical-group
 * rationale, the country-rename trade-off, and the transition-window
 * fallback.
 *
 * Two sequential queries:
 *
 *   1. `City.find(filter).sort().skip().limit().lean()`
 *   2. `Country.find({ _id IN <distinct countryIds> })`
 *
 * The second query is a FALLBACK path -- in the steady state (after
 * backfill + service deploy), both denormalized fields come off the
 * City document and the join is only used when a field is missing.
 *
 * The second query depends on the first (it needs the distinct
 * countryIds from the page). They cannot run in parallel the way
 * `countAdminCities` and `City.find` do -- the count does not depend
 * on the page, so it runs in `Promise.all` with the city query.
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
      .sort({ countryName: 1, isActive: -1, name: 1 })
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
 * Single-city read by _id, with the parent context attached.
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
 * Narrow projection of a Country used at create time for three
 * purposes:
 *
 *   1. Validate the parent (`isActive` guard; existence check).
 *   2. Supply `code` for the new City's `countryCode` field.
 *   3. Supply `name` for the new City's `countryName` field.
 *
 * See `admin-city.service.ts` "WRITE-TIME DENORMALIZATION OF
 * countryCode AND countryName" for the create-path wiring, and
 * "WHY findCountryParentById IS HERE" in the file header.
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