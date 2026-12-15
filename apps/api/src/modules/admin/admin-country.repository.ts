/**
 * @businessplus/api -- admin-country.repository
 *
 * Data access for the admin /admin/countries slice. Reads and the
 * two uniqueness probes only -- every mutation is a single-document
 * write by _id and lives in the service (which owns the guards).
 *
 * ---------------------------------------------------------------------
 * WHY THIS REPOSITORY IS MUCH SMALLER THAN admin-provider.repository
 * ---------------------------------------------------------------------
 *
 *   The provider repository runs an aggregation pipeline with three
 *   `$lookup` joins. The country collection has NO foreign keys
 *   pointing outward -- it is the root of the geo hierarchy. No
 *   `$lookup`, no `$unwind`, no `$project`. The list is a plain
 *   `.find().sort().skip().limit()`. The detail is a plain
 *   `.findOne()`.
 *
 *   The one complexity this repository DOES carry is the pair of
 *   uniqueness probes (`findCountryByCode`, `findCountryBySlug`)
 *   that the service calls before writing.
 *
 * ---------------------------------------------------------------------
 * NO EXPLICIT PROJECTIONS -- AND WHY THAT MATTERS FOR skylinePublicId
 * ---------------------------------------------------------------------
 *
 *   Every read here uses `.lean<AdminCountryRow>()` with NO
 *   `.select(...)` call. The generic parameter on `.lean<>()` is a
 *   TYPE ASSERTION about the runtime shape MongoDB returns, not a
 *   projection that narrows what the server sends. In practice, the
 *   `.find()` and `.findOne()` calls return every field on the
 *   document.
 *
 *   That means when `Country.model.ts` gained a new field
 *   (`skylinePublicId` in the skyline slice), this repository
 *   STARTED RETURNING IT IMMEDIATELY at runtime -- no query change
 *   was needed. The only change required to make the wire honor the
 *   new field was widening `AdminCountryRow` (below) so the TypeScript
 *   view of the row matched what MongoDB was already sending.
 *
 *   This is a subtle but load-bearing property: the interface
 *   `AdminCountryRow` is the CONTRACT between this repository and
 *   the service's mapper. Every field the mapper needs must appear
 *   on it. Every field on it is guaranteed present at runtime
 *   because there is no projection dropping anything.
 *
 *   The one place this pattern would break is if someone later added
 *   an explicit `.select({ ... })` to narrow the wire payload for a
 *   perf win -- at which point every field listed on
 *   `AdminCountryRow` must ALSO be listed in the `.select()`, or
 *   the mapper would silently receive `undefined` for a field the
 *   type claims is present. Not a concern today (countries are a
 *   small collection and payload size is irrelevant), but the trap
 *   is documented here so the next person who thinks "let's trim
 *   the response" sees it before they trip it.
 *
 * ---------------------------------------------------------------------
 * FILTER SEMANTICS
 * ---------------------------------------------------------------------
 *
 *   The only filter axis is `isActive`. The admin list renders three
 *   tabs (All / Active / Inactive).
 *
 *   Undefined means "no filter" -- the caller passes `{}` to get
 *   every row. A `{ isActive: true }` filter hits the `is_active`
 *   index. No filter at all is a collection scan, bounded by the
 *   number of countries on Earth, not by user activity.
 *
 * ---------------------------------------------------------------------
 * LEAN DOCS, NO HYDRATION
 * ---------------------------------------------------------------------
 *
 *   Every read returns plain lean objects -- no Mongoose documents,
 *   no hydrated models. The `.lean()` call is explicit on every
 *   query. Without it, Mongoose returns hydrated documents with
 *   getters, setters, and a full prototype chain -- ~10x the memory
 *   and CPU cost for a read path that never mutates the result.
 *
 * ---------------------------------------------------------------------
 * WHY findCountryByCode AND findCountryBySlug RETURN THE FULL ROW
 * ---------------------------------------------------------------------
 *
 *   The service needs more than "does this exist?". It needs to
 *   distinguish three cases when a create or update request comes in:
 *
 *     1. No existing row with that code/slug -> allow the write.
 *     2. Existing row is THE SAME row being updated -> allow (no-op).
 *     3. Existing row is a DIFFERENT row -> reject with conflict.
 *
 *   Distinguishing (2) from (3) requires the id of the existing row.
 *   A boolean `exists()` probe cannot make that distinction, so the
 *   repository returns the full lean document.
 *
 * ---------------------------------------------------------------------
 * SORT ORDER -- isActive DESC, name ASC
 * ---------------------------------------------------------------------
 *
 *   `listAdminCountries` sorts by `{ isActive: -1, name: 1 }`. The
 *   intent is to surface the markets an operator is actively running
 *   at the top of the list, then fall into alphabetical order for
 *   the long tail of inactive entries.
 *
 *   This matches the pattern every mature admin tool uses. The sort
 *   is DYNAMIC -- it reflects the current `isActive` value, not a
 *   hardcoded list of codes. Activating Germany moves Germany into
 *   the top group on the next page load. No code change is ever
 *   needed.
 *
 * ---------------------------------------------------------------------
 * ENABLE-PICKER SUPPORT (added in v30)
 * ---------------------------------------------------------------------
 *
 *   The admin enable-picker needs the set of currently ACTIVE country
 *   codes so it can filter the ISO reference list down to "countries
 *   that can still be enabled".
 *
 *   `listActiveCountryCodes` provides that set. It replaces the
 *   earlier `listAllCountryCodes`, which returned ALL codes --
 *   that set is not what the picker needs, because an inactive
 *   country that is already in the DB is exactly what the picker
 *   is meant to show (so the operator can activate it).
 *
 *   The filter is `{ isActive: true }` -- the picker's exclusion
 *   list. Everything NOT in this set is a candidate.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No write methods of any kind. All mutations are performed
 *     directly on the Country model by the service.
 *
 *   - No auth. Every caller of this file is downstream of
 *     `authenticate + authorize('admin')` at the routes layer.
 *
 *   - No wire-shape construction. The service owns the mapper.
 *
 *   - No `DELETE`. The slice has no delete endpoint.
 */

import { Types, type QueryFilter } from 'mongoose';

import {
  Country,
  type CountrySchema,
} from '../../shared/models/Country.model';

// -----------------------------------------------------------------------
// Public filter and result shapes
// -----------------------------------------------------------------------

/**
 * The admin list filter. One optional axis: `isActive`. Undefined
 * means "no filter on this axis" -- the caller passes `{}` for the
 * "All" tab.
 *
 * A `search?: string` field is planned for a future slice.
 */
export interface AdminCountryFilter {
  readonly isActive?: boolean;
}

/**
 * One row on the admin list. Exactly the field set the
 * `AdminCountryView` wire shape carries, minus the ObjectId-to-string
 * and Date-to-ISO conversions the service performs.
 *
 * Every field declared here is guaranteed present at runtime because
 * the repository uses no explicit projection -- see "NO EXPLICIT
 * PROJECTIONS" in the file header.
 *
 * `skylinePublicId` is `string | null` -- never `undefined`. The
 * model's `default: null` ensures the key is present on every
 * document; the type here mirrors that contract field-for-field.
 */
export interface AdminCountryRow {
  readonly _id: Types.ObjectId;
  readonly code: string;
  readonly name: string;
  readonly currency: string;
  readonly slug: string;
  readonly skylinePublicId: string | null;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * Paginated list result. `total` is the count BEFORE skip/limit was
 * applied.
 */
export interface AdminCountryListResult {
  readonly items: readonly AdminCountryRow[];
  readonly total: number;
}

// -----------------------------------------------------------------------
// Filter builder (internal)
// -----------------------------------------------------------------------

/**
 * Translate the filter into a Mongo query. An undefined axis is
 * omitted entirely so an empty filter produces `{}` (match all)
 * rather than an explicit null comparison.
 */
function buildAdminCountryFilter(
  filter: AdminCountryFilter,
): QueryFilter<CountrySchema> {
  const q: QueryFilter<CountrySchema> = {};
  if (filter.isActive !== undefined) {
    q.isActive = filter.isActive;
  }
  return q;
}

// -----------------------------------------------------------------------
// Count
// -----------------------------------------------------------------------

/**
 * Total rows matching the filter.
 */
export async function countAdminCountries(
  filter: AdminCountryFilter,
): Promise<number> {
  return Country.countDocuments(buildAdminCountryFilter(filter)).exec();
}

// -----------------------------------------------------------------------
// List
// -----------------------------------------------------------------------

/**
 * Paginated list read. Sorted by `{ isActive: -1, name: 1 }` -- see
 * "SORT ORDER" in the file header.
 *
 * Returns `items` and the pre-slice `total` in one call. The two
 * queries run in `Promise.all` so wall-clock latency is the slower
 * of the two, not the sum.
 */
export async function listAdminCountries(
  filter: AdminCountryFilter,
  page: number,
  pageSize: number,
): Promise<AdminCountryListResult> {
  const query = buildAdminCountryFilter(filter);

  const safePage = Math.max(1, Math.floor(page));
  const safeSize = Math.max(1, Math.floor(pageSize));
  const skip = (safePage - 1) * safeSize;

  const [items, total] = await Promise.all([
    Country.find(query)
      .sort({ isActive: -1, name: 1 })
      .skip(skip)
      .limit(safeSize)
      .lean<AdminCountryRow[]>()
      .exec(),
    countAdminCountries(filter),
  ]);

  return { items, total };
}

// -----------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------

/**
 * Single-country read by _id.
 *
 * Returns null on:
 *   - a malformed id string (fails `Types.ObjectId.isValid`)
 *   - a well-formed id that matches no document
 *
 * The two cases are indistinguishable to the caller by design. The
 * service treats both as `COUNTRY_NOT_FOUND`, which the controller
 * maps to a 404. Distinguishing "bad id format" (400) from "id does
 * not exist" (404) would leak information about which ObjectIds are
 * well-formed -- and neither case is actionable for the client
 * beyond "the URL is wrong".
 */
export async function findAdminCountryById(
  id: string,
): Promise<AdminCountryRow | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const row = await Country.findOne({ _id: new Types.ObjectId(id) })
    .lean<AdminCountryRow | null>()
    .exec();

  return row ?? null;
}

// -----------------------------------------------------------------------
// Uniqueness probes (used by the service before writes)
// -----------------------------------------------------------------------

/**
 * Find a country by its ISO alpha-2 code.
 *
 * Used by the service:
 *   - before CREATE (to reject a duplicate)
 *   - before UPDATE (to distinguish "renaming to a code another
 *     country owns" from "sending the current code as a no-op")
 *   - by the ENABLE action (to check whether the country exists in
 *     the DB yet -- if it does, activate; if not, create)
 *
 * Returns the FULL lean row, not a boolean -- see "WHY
 * findCountryByCode AND findCountryBySlug RETURN THE FULL ROW" in
 * the file header.
 *
 * The `code` argument is compared as-is. The service is responsible
 * for uppercasing it before the call.
 */
export async function findCountryByCode(
  code: string,
): Promise<AdminCountryRow | null> {
  const row = await Country.findOne({ code })
    .lean<AdminCountryRow | null>()
    .exec();

  return row ?? null;
}

/**
 * Find a country by its slug.
 *
 * Same shape and same usage pattern as `findCountryByCode`. The
 * service calls this before CREATE (to reject a duplicate slug) and
 * before UPDATE (to distinguish "renaming to a slug another country
 * owns" from "sending the current slug as a no-op").
 *
 * The `slug` argument is compared as-is (lowercase).
 */
export async function findCountryBySlug(
  slug: string,
): Promise<AdminCountryRow | null> {
  const row = await Country.findOne({ slug })
    .lean<AdminCountryRow | null>()
    .exec();

  return row ?? null;
}

// -----------------------------------------------------------------------
// Codes-only read (used by the admin enable-picker)
// -----------------------------------------------------------------------

/**
 * Return the `code` field of every ACTIVE country in the collection.
 *
 * ---------------------------------------------------------------------
 * WHY THIS EXISTS
 * ---------------------------------------------------------------------
 *
 *   The admin enable-picker shows every ISO country that CAN still
 *   be enabled -- i.e., every country that is NOT currently active.
 *   To filter the world list down to that set, the picker needs the
 *   set of currently-active codes.
 *
 *   `listActiveCountryCodes` returns exactly that set. Everything
 *   NOT in it is a picker candidate.
 *
 *   Note this is the ACTIVE set, not the "all codes" set. An earlier
 *   version of this function returned every code regardless of
 *   status; that was the wrong shape -- the picker must show INACTIVE
 *   countries (to let the operator activate them), so the exclusion
 *   set must be exactly the active ones.
 *
 * ---------------------------------------------------------------------
 * WHY `distinct` AND NOT `find(...).select('code')`
 * ---------------------------------------------------------------------
 *
 *   `distinct('code', { isActive: true })` is a single server-side
 *   projection of one indexed field. Mongo reads the index only --
 *   never touches the documents. The `code_unique` index covers
 *   this query entirely.
 *
 *   `find({ isActive: true }).select('code')` would return an array
 *   of `{ _id, code }` objects, requiring a client-side map step and
 *   transferring the `_id` field that nobody wants. `distinct` gives
 *   a plain array of primitives in one round-trip.
 *
 * ---------------------------------------------------------------------
 * WHY NO PAGINATION
 * ---------------------------------------------------------------------
 *
 *   The result is deliberately unpaginated. The consumer is a Set
 *   membership test in the client, not a browsable list. The
 *   collection is bounded by the number of countries on Earth --
 *   it will never grow past a few hundred rows, and shipping all
 *   active codes in one call is cheaper than any pagination
 *   contract.
 *
 *   If the collection ever grew past ~1000 rows (it will not -- ISO
 *   3166-1 has 249 codes), revisit. Until then, paginated
 *   complexity would be pure YAGNI.
 *
 * ---------------------------------------------------------------------
 * RETURN TYPE
 * ---------------------------------------------------------------------
 *
 *   `Promise<readonly string[]>` -- matches the codebase's
 *   preference for readonly collections in public API surfaces.
 *   The cast inside the function is defensive: Mongoose's `distinct`
 *   return type is generically typed, and the schema declares
 *   `code: string` -- but the explicit cast ensures the caller sees
 *   exactly the shape it expects regardless of Mongoose version
 *   differences in the return-type inference.
 */
export async function listActiveCountryCodes(): Promise<
  readonly string[]
> {
  const codes = await Country.distinct('code', {
    isActive: true,
  }).exec();
  return codes as string[];
}