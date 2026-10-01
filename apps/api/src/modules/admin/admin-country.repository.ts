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
 *   `$lookup` joins (User for identity, City for display name, User
 *   again for the verifier). The country collection has NO foreign
 *   keys pointing outward -- it is the root of the geo hierarchy.
 *   A Country has:
 *
 *     code, name, currency, slug, isActive, createdAt, updatedAt
 *
 *   ...and that is the entire shape. No `$lookup` is possible or
 *   needed. No `$unwind`. No `$project`. The list is a plain
 *   `.find().sort().skip().limit()`. The detail is a plain
 *   `.findOne()`.
 *
 *   The one complexity this repository DOES carry is the pair of
 *   uniqueness probes (`findCountryByCode`, `findCountryBySlug`)
 *   that the service calls before writing. Those hit the unique
 *   indexes on those two fields -- see the Country model's
 *   `code_unique` and `slug_unique` indexes.
 *
 * ---------------------------------------------------------------------
 * FILTER SEMANTICS
 * ---------------------------------------------------------------------
 *
 *   The only filter axis is `isActive`. The admin list renders two
 *   tabs (All / Active / Inactive), matching the pattern every
 *   other admin list uses.
 *
 *   Undefined means "no filter" -- the caller passes `{}` to get
 *   every row. A `{ isActive: true }` filter hits the `is_active`
 *   index; `{ isActive: false }` also hits it. No filter at all
 *   is a collection scan, which is fine at ~110 rows and remains
 *   fine at a few hundred -- the collection size is bounded by the
 *   number of countries on Earth, not by user activity.
 *
 * ---------------------------------------------------------------------
 * LEAN DOCS, NO HYDRATION
 * ---------------------------------------------------------------------
 *
 *   Every read returns plain lean objects -- no Mongoose documents,
 *   no hydrated models. The service's mapper is therefore a trivial
 *   rename (`_id` -> `id`, `Date` -> ISO string) with zero
 *   awareness of Mongo internals.
 *
 *   The `.lean()` call is explicit on every query. Without it,
 *   Mongoose returns hydrated documents with getters, setters, and
 *   a full prototype chain -- ~10x the memory and CPU cost for a
 *   read path that never mutates the result.
 *
 * ---------------------------------------------------------------------
 * WHY findCountryByCode AND findCountryBySlug RETURN THE FULL ROW
 * ---------------------------------------------------------------------
 *
 *   The service needs more than "does this exist?". It needs to
 *   distinguish three cases when a create or update request comes in:
 *
 *     1. No existing row with that code/slug -> allow the write.
 *     2. Existing row with that code/slug is THE SAME row being
 *        updated (id match) -> allow the write; the request is a
 *        no-op rename-to-self.
 *     3. Existing row with that code/slug is a DIFFERENT row ->
 *        reject with COUNTRY_CODE_CONFLICT / COUNTRY_SLUG_CONFLICT.
 *
 *   Distinguishing (2) from (3) requires the id of the existing row.
 *   A boolean `exists()` probe cannot make that distinction, so the
 *   repository returns the full lean document. The service does the
 *   id comparison; the repository stays dumb.
 *
 * ---------------------------------------------------------------------
 * SORT ORDER -- isActive DESC, name ASC
 * ---------------------------------------------------------------------
 *
 *   `listAdminCountries` sorts by `{ isActive: -1, name: 1 }`. The
 *   intent is to surface the markets an operator is actively running
 *   (the three launch markets today; any future expansion market the
 *   moment it's activated) at the top of the list, then fall into
 *   alphabetical order for the long tail of ~100 pre-seeded-but-
 *   inactive entries.
 *
 *   This matches the pattern every mature admin tool uses for a
 *   "settings" collection with a meaningful state axis:
 *
 *     - Stripe Dashboard:  Enabled countries first, alphabetical below
 *     - Shopify Markets:   Active markets first, alphabetical below
 *     - AWS Console:       Recently-used / active first, then alpha
 *     - Google Cloud:      Same
 *     - Cloudflare Zones:  Same
 *
 *   The sort is DYNAMIC -- it reflects the current `isActive` value,
 *   not a hardcoded list of codes. Activating Germany moves Germany
 *   into the top group on the next page load. Deactivating NP drops
 *   NP into the alphabetical block. No code change is ever needed.
 *
 *   WHY NOT GEO-SORT (distance from operator): a consumer picker
 *   pattern, not an admin tool pattern. Operators think in states
 *   ("what's live?") and names ("where is Germany?"), never in
 *   distances from themselves. See the "SEARCH" note below for the
 *   complementary sort mechanism.
 *
 * ---------------------------------------------------------------------
 * SEARCH -- COMING NEXT
 * ---------------------------------------------------------------------
 *
 *   A search axis is planned for the next slice. When it lands,
 *   `AdminCountryFilter` gains an optional `search?: string` field
 *   and `buildAdminCountryFilter` expands it to a case-insensitive
 *   regex across `name` and `code`. The list page then renders a
 *   search input whose value round-trips through the URL, matching
 *   the existing filter-tab pattern.
 *
 *   The repository interface is DESIGNED to absorb this -- the
 *   filter object is already the single point of query construction,
 *   so the search expansion slots in without touching the public
 *   function signatures.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No write methods of any kind. All mutations are single-field
 *     or multi-field `updateOne` calls that the service performs
 *     directly on the Country model -- they do not need a
 *     projection, a join, or a uniqueness probe. Putting them
 *     behind a repository method would add a hop for no isolation
 *     benefit.
 *
 *   - No auth. Every caller of this file is downstream of
 *     `authenticate + authorize('admin')` at the routes layer.
 *
 *   - No wire-shape construction. The service owns the mapper.
 *
 *   - No `DELETE`. The slice has no delete endpoint -- see the
 *     shared-types file header for why.
 */

import { Types, type FilterQuery } from 'mongoose';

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
 * A `search?: string` field is planned for the next slice -- see
 * "SEARCH -- COMING NEXT" in the file header.
 */
export interface AdminCountryFilter {
  readonly isActive?: boolean;
}

/**
 * One row on the admin list. Exactly the field set the
 * `AdminCountryView` wire shape carries, minus the ObjectId-to-string
 * and Date-to-ISO conversions the service performs.
 *
 * No `summary` / `detail` split -- see the shared-types file header
 * "WHY THERE IS NO AdminCountrySummary / AdminCountryView SPLIT" for
 * why the country shape is flat.
 */
export interface AdminCountryRow {
  readonly _id: Types.ObjectId;
  readonly code: string;
  readonly name: string;
  readonly currency: string;
  readonly slug: string;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * Paginated list result. `total` is the count BEFORE skip/limit was
 * applied -- it drives the pagination control, not the current page
 * length.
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
 *
 * Not exported -- callers pass `AdminCountryFilter` to the public
 * functions and this translation stays an implementation detail.
 *
 * When the `search` axis lands (next slice), this is the single
 * function that changes.
 */
function buildAdminCountryFilter(
  filter: AdminCountryFilter,
): FilterQuery<CountrySchema> {
  const q: FilterQuery<CountrySchema> = {};
  if (filter.isActive !== undefined) {
    q.isActive = filter.isActive;
  }
  return q;
}

// -----------------------------------------------------------------------
// Count
// -----------------------------------------------------------------------

/**
 * Total rows matching the filter. Hits the `is_active` index when a
 * filter is set; collection-scans only when the filter is empty,
 * which is bounded by the number of countries on the platform (a
 * few hundred at most, ever).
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
 * "SORT ORDER" in the file header for the rationale.
 *
 * Returns `items` and the pre-slice `total` in one call. The two
 * queries run in `Promise.all` so wall-clock latency is the slower
 * of the two, not the sum.
 *
 * `page` and `pageSize` are normalized here even though the
 * controller also normalizes. This is the last line of defense
 * before a malformed value reaches `.skip()` and produces a Mongo
 * error. Cheap insurance.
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
 * service treats both as `COUNTRY_NOT_FOUND`, which is what the
 * controller maps to a 404. Distinguishing "bad id format" (400)
 * from "id does not exist" (404) would leak information about
 * which ObjectIds are well-formed -- and neither case is
 * actionable for the client beyond "the URL is wrong".
 *
 * Same discipline as `findAdminProviderById` and
 * `findAdminUserById`.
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
 * The service calls this before CREATE (to reject a duplicate) and
 * before UPDATE (to distinguish "renaming to a code another country
 * owns" from "sending the current code as a no-op").
 *
 * Returns the FULL lean row, not a boolean -- see "WHY
 * findCountryByCode AND findCountryBySlug RETURN THE FULL ROW" in
 * the file header.
 *
 * The `code` argument is compared as-is. The service is responsible
 * for uppercasing it before the call -- the model's schema stores
 * codes uppercase, and the routes layer's Zod schema requires
 * uppercase, so by the time the service sees a `code` from a request
 * it is already normalized. A direct caller of this function must
 * uphold that contract.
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
 * The `slug` argument is compared as-is. The model stores slugs
 * lowercase (schema `lowercase: true`), and the routes layer's Zod
 * schema requires lowercase. The service upholds that contract.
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
 * Return the `code` field of EVERY country currently in the
 * collection, in no particular order.
 *
 * ---------------------------------------------------------------------
 * WHY THIS EXISTS
 * ---------------------------------------------------------------------
 *
 *   The admin enable-picker (a form on `/admin/countries/new`) shows
 *   the operator the full world country list with already-enabled
 *   countries filtered out. To filter client-side, the picker needs
 *   the set of codes already in the DB.
 *
 *   The alternative -- fetching every country via `listAdminCountries`
 *   and extracting codes -- does not work at current scale: the list
 *   endpoint caps `pageSize` at 100, and we already have 108 rows in
 *   the collection. Paginating through multiple calls to accumulate
 *   codes would be both fragile (page-size coupling) and wasteful
 *   (hydrating 108 full rows to throw away every field except one).
 *
 *   `distinct('code')` is the right primitive: a single server-side
 *   projection of one indexed field. The payload is a few kilobytes
 *   even at the theoretical maximum (~250 countries). At 108 rows
 *   today, it is under a kilobyte.
 *
 * ---------------------------------------------------------------------
 * WHY NO PAGINATION
 * ---------------------------------------------------------------------
 *
 *   The result is deliberately unpaginated. The consumer is a Set
 *   membership test in the client, not a browsable list. The
 *   collection is bounded by the number of countries on Earth --
 *   it will never grow past a few hundred rows, and shipping all
 *   codes in one call is cheaper than any pagination contract.
 *
 *   If the collection ever grew past ~1000 rows (it will not --
 *   ISO 3166-1 has 249 codes and that number moves by single digits
 *   per decade), revisit. Until then, the paginated complexity
 *   would be pure YAGNI.
 *
 * ---------------------------------------------------------------------
 * COVERING-INDEX BEHAVIOR
 * ---------------------------------------------------------------------
 *
 *   The `code_unique` index on the Country model covers this query
 *   entirely -- Mongo reads the index only, never touches the
 *   documents. The query planner picks the index automatically
 *   because `distinct` on an indexed field is a canonical case.
 *
 *   No `.lean()` call is needed. `distinct` bypasses Mongoose
 *   hydration entirely; the result is a plain array of primitives.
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
export async function listAllCountryCodes(): Promise<readonly string[]> {
  const codes = await Country.distinct('code').exec();
  return codes as string[];
}