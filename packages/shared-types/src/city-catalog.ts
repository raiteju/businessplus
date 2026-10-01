/**
 * @businessplus/shared-types -- City catalog wire contracts
 *
 * DTOs for the REFERENCE city catalog -- the searchable list of
 * ~25,000 cities worldwide (population >= 15,000) seeded from the
 * GeoNames `cities15000.txt` dump. The catalog is the "candidate
 * pool" an admin searches when adopting a new market; it is NOT
 * the list of markets the platform operates in.
 *
 * ---------------------------------------------------------------------
 * CATALOG vs. CITY -- TWO DIFFERENT CONCEPTS
 * ---------------------------------------------------------------------
 *
 *   The `City` type in `./geo.ts` describes an ADOPTED MARKET -- a
 *   city the platform operates in, with a provider base, a
 *   service radius, and a public picker entry.
 *
 *   `CityCatalogEntry` describes a REFERENCE ROW -- a place that
 *   exists in the world, sourced from GeoNames, with coordinates
 *   and a timezone but no operational meaning until an admin
 *   adopts it.
 *
 *   These are the same words in English ("city") but different
 *   concepts in the system. The names on the wire reflect that:
 *   `City` is a market, `CityCatalogEntry` is a candidate.
 *
 *   See `apps/api/data/README.md` and the Session A slice plan for
 *   the full architectural rationale (two collections, seed-once,
 *   read-from-MongoDB-forever).
 *
 * ---------------------------------------------------------------------
 * WHY geonameId IS ON THE WIRE
 * ---------------------------------------------------------------------
 *
 *   The Mongo `_id` (surfaced as `id`) is an INTERNAL identifier --
 *   it exists because MongoDB needs a primary key, not because
 *   anyone outside the API should care.
 *
 *   `geonameId` is the EXTERNAL stable identifier from GeoNames.
 *   It survives re-seeds: when we re-run `seed-city-catalog.ts`
 *   against a newer dump, the upsert keys on `geonameId`, so the
 *   same row updates in place rather than duplicating. The Mongo
 *   `_id` also survives in practice (upsert by geonameId is a
 *   match-and-update), but only `geonameId` is guaranteed by the
 *   external source.
 *
 *   The wire exposes BOTH because they serve different purposes:
 *
 *     - `id` is what the client passes back when creating a city
 *       with a `catalogRef` -- it's the FK to this row.
 *
 *     - `geonameId` is what a client logs when reporting a data
 *       issue, so the fix can be verified against GeoNames.
 *
 * ---------------------------------------------------------------------
 * WHY center IS [longitude, latitude] -- THE ORDERING TRAP
 * ---------------------------------------------------------------------
 *
 *   GeoNames stores coordinates as two columns: LATITUDE first
 *   (column 5), LONGITUDE second (column 6). The GeoJSON convention
 *   -- and this codebase's -- is the OPPOSITE: `[longitude,
 *   latitude]`.
 *
 *   The seed script swaps these at parse time (lat col -> tuple
 *   index 1, lng col -> tuple index 0). By the time the value
 *   reaches this wire type, it is already in the correct order.
 *   The client never sees GeoNames column ordering.
 *
 *   This is the SAME trap documented in the City model header and
 *   the CityForm component header. Getting it wrong silently puts
 *   the point in the ocean. The swap happens exactly ONCE, in the
 *   seed script, and is asserted by the model's coordinate-range
 *   validator on the way out.
 *
 * ---------------------------------------------------------------------
 * WHY admin1Code AND admin1Name ARE BOTH PRESENT
 * ---------------------------------------------------------------------
 *
 *   GeoNames ships `admin1Code` (e.g. 'Bagmati' is stored as a
 *   short code) but does NOT ship the human-readable name of the
 *   region in the cities15000 dump -- that lives in a SEPARATE
 *   dump (`admin1CodesASCII.txt`) that we may or may not adopt in
 *   a future slice.
 *
 *   Until that slice lands, the seed script denormalizes
 *   `admin1Name` from a small inlined mapping for the countries
 *   we currently support (AE, US, NP, DE, AU, AX). For countries
 *   outside that set, `admin1Name` is `null` -- the picker falls
 *   back to rendering just the code.
 *
 *   Both fields are exposed so the client can render the best
 *   available disambiguator without branching on availability:
 *   show the name when present, the code when not, nothing when
 *   both are null.
 *
 *   The alternative -- denormalize only `admin1Name`, dropping the
 *   code -- would lose the ability to display "Bagmati" if a
 *   future localization translates names but preserves codes.
 *   Keeping both costs nothing (the code is short).
 *
 * ---------------------------------------------------------------------
 * WHY timezone AND population ARE NULLABLE
 * ---------------------------------------------------------------------
 *
 *   The GeoNames dump is community-maintained and NOT 100% complete:
 *
 *     - Timezone is absent for roughly 2% of rows. When absent,
 *       the admin form falls back to the parent country's default
 *       timezone (a field on the Country model that will be added
 *       in a future slice). See the seed script's handling notes.
 *
 *     - Population is absent for many smaller places (GeoNames
 *       uses blank, not 0). When absent, the picker simply omits
 *       the population from the disambiguation label.
 *
 *   Null on the wire is the honest representation. A `0` would lie
 *   -- "this place has zero people" -- and would also collide with
 *   the legitimate value of a real city whose census reports 0
 *   for a specific reason (rare but possible for disputed areas).
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE IS SEPARATE FROM CityCatalog.model.ts
 * ---------------------------------------------------------------------
 *
 *   Same rule every other slice follows: the wire type lives here,
 *   the Mongoose schema lives in the API. They are not the same
 *   file because they are not the same contract -- the Mongoose
 *   schema carries internal fields (`alternateNames` for search,
 *   `_meta` provenance markers, timestamps) that never reach the
 *   client.
 *
 *   The mapper in `admin-city-catalog.service.ts` is the boundary
 *   between the two.
 */

import type { GeoPoint } from './geo';

// -----------------------------------------------------------------------
// Read view -- one catalog row
// -----------------------------------------------------------------------

/**
 * One candidate city in the reference catalog.
 *
 * Every field describes a place in the world. None of them are
 * operational -- adopting a catalog entry copies a subset of these
 * fields into a new `City` document (see `./admin-city.ts`
 * `CreateCityInput.catalogRef`).
 */
export interface CityCatalogEntry {
  /**
   * MongoDB primary key of the catalog row, as a string. The FK
   * target when a city is created from this entry -- passed back
   * as `CreateCityInput.catalogRef`.
   */
  readonly id: string;

  /**
   * GeoNames stable identifier. Survives re-seeds (the seed script
   * upserts on this field). Useful for cross-referencing a data
   * issue with the GeoNames project.
   */
  readonly geonameId: number;

  /**
   * Display name in UTF-8. This is the value the operator will
   * recognize -- 'Kathmandu', 'Munchen', 'New York City'. It is
   * what gets prefilled into the city form's `name` field on
   * adoption.
   */
  readonly name: string;

  /**
   * ASCII-normalized form of the name. Search-only -- the picker
   * matches against both `name` and `asciiName` so a user typing
   * 'Munchen' finds a row whose `name` is 'Munchen' (with an
   * umlaut) after normalization. Not displayed.
   */
  readonly asciiName: string;

  /**
   * ISO 3166-1 alpha-2 country code, uppercase. Scopes the row to
   * a country -- the same code the parent country row carries.
   */
  readonly countryCode: string;

  /**
   * GeoNames admin1 code -- the state / province / region
   * identifier. Null when GeoNames has no admin1 assignment for
   * the row (rare). Used for:
   *
   *   - Slug collision auto-suffixing: a second "Springfield" in
   *     the same country gets a slug like 'springfield-il'.
   *   - Disambiguation on the picker.
   */
  readonly admin1Code: string | null;

  /**
   * Human-readable name of the admin1 region ('Bagmati',
   * 'California'). Denormalized at seed time from a small inlined
   * mapping for supported countries. Null when unavailable -- see
   * the file header "WHY admin1Code AND admin1Name ARE BOTH
   * PRESENT".
   */
  readonly admin1Name: string | null;

  /**
   * Geographic center, in GeoJSON order: `[longitude, latitude]`.
   * See the file header "WHY center IS [longitude, latitude]" for
   * the ordering trap and where the swap happens.
   */
  readonly center: GeoPoint;

  /**
   * IANA timezone identifier ('Asia/Kathmandu'). Null when the
   * GeoNames row omits it (~2% of rows). The picker falls back to
   * the parent country's default timezone when null.
   */
  readonly timezone: string | null;

  /**
   * Population from GeoNames. Null when the row omits it (common
   * for smaller places). Used for:
   *
   *   - Disambiguation: 'Springfield (1.4M)' vs. 'Springfield
   *     (20k)'.
   *   - Radius suggestion: the picker suggests a service radius
   *     tier from the population band, which the operator can
   *     override.
   */
  readonly population: number | null;
}

// -----------------------------------------------------------------------
// Search request shape
// -----------------------------------------------------------------------

/**
 * Parameters for a catalog search.
 *
 * Every search is scoped to a SINGLE country. This is the primary
 * design constraint: the picker's flow is "choose country, then
 * search" -- not "search the whole world". Scoping by country:
 *
 *   1. Reduces the candidate set dramatically (Nepal: ~80 rows;
 *      India: ~2,800 rows; whole world: ~25,000).
 *   2. Matches the operator's mental model -- "I am adopting a
 *      city for the Nepal market".
 *   3. Makes the search index queryable by `{ countryCode, name }`
 *      rather than a global text index.
 *
 * `q` is optional. An empty search returns the top-N rows by
 * population (the picker's initial state before the operator
 * types).
 */
export interface CityCatalogSearchParams {
  /**
   * ISO 3166-1 alpha-2 country code, uppercase. Required.
   */
  readonly countryCode: string;

  /**
   * Free-text search term. Matched against `name`, `asciiName`,
   * and (internally) alternate names. Case-insensitive,
   * accent-insensitive. Empty or absent means "return the top-N
   * by population" -- the picker's initial state.
   */
  readonly q?: string;

  /**
   * Maximum rows to return. Defaults to 20 server-side. Hard-capped
   * at 50 -- a picker does not need more, and a larger value
   * suggests a design mistake (a full-table dump instead of a
   * search).
   */
  readonly limit?: number;
}

// -----------------------------------------------------------------------
// Search response shape
// -----------------------------------------------------------------------

/**
 * The result of a catalog search.
 *
 * Unlike every other list endpoint in this codebase, this response
 * has NO pagination cursor. Reason: the picker is an autocomplete,
 * not a browsable list. The operator types a more specific query
 * to narrow the set; they do not page through 2,800 Indian cities.
 *
 * `total` is the count MATCHING the query (before the `limit` was
 * applied), so the client can display "showing 20 of 2,847
 * matches -- refine your search" when the set is large.
 *
 * A future paginated endpoint (e.g. an admin "browse the entire
 * catalog" tool) would live at a different route with a different
 * shape. This one stays autocomplete-shaped.
 */
export interface CityCatalogSearchResult {
  readonly entries: readonly CityCatalogEntry[];

  /**
   * Total rows matching the query, before the limit was applied.
   */
  readonly total: number;
}