/**
 * @businessplus/api -- admin-city-catalog.service
 *
 * Thin wire-mapper layer over `admin-city-catalog.repository`. The
 * repository owns the query semantics; this service owns the boundary
 * between internal types (Mongo `_id`, GeoJSON `center` subdoc,
 * Date fields) and wire types (string `id`, bare `[lng, lat]` tuple,
 * ISO strings).
 *
 * ---------------------------------------------------------------------
 * WHY THIS SERVICE HAS NO ERROR CLASS
 * ---------------------------------------------------------------------
 *
 *   Unlike `admin-country.service.ts` (which carries
 *   `AdminCountryError` with 8 codes) or `admin-city.service.ts`
 *   (which carries `AdminCityError` with 5 codes), this service has
 *   NO custom error class.
 *
 *   Reason: a search endpoint has NO business rules to enforce.
 *
 *     - Every input that reaches this layer has already passed the
 *       controller's Zod schema. A malformed body never reaches
 *       here.
 *
 *     - A query that returns zero rows is a VALID result, not an
 *       error. The picker renders "no matches" cleanly.
 *
 *     - The only failure mode this service can produce is a
 *       MongoDB driver error (connection lost, timeout, malformed
 *       query). That is not actionable at this layer -- it means
 *       "the database is unreachable", which the controller's
 *       `errorHandler` maps to a 500 and the Server Action surfaces
 *       as "the API is unreachable".
 *
 *   Custom error classes earn their keep when they encode business
 *   rules that the controller maps to specific HTTP statuses. A
 *   pure read with no rules has zero such mappings, so an error
 *   class would be dead weight.
 *
 * ---------------------------------------------------------------------
 * WHY TWO TYPES NAMED `CityCatalogSearchResult` EXIST
 * ---------------------------------------------------------------------
 *
 *   The repository exports a `CityCatalogSearchResult` whose `rows`
 *   field holds lean Mongo rows. The shared-types package exports a
 *   `CityCatalogSearchResult` whose `entries` field holds wire
 *   entries.
 *
 *   Both names are CORRECT in their own layer:
 *
 *     - Repository layer: "the result of a catalog search operation
 *       performed against Mongo" -- the rows are the internal shape.
 *
 *     - Wire layer: "the result of a catalog search as the client
 *       sees it" -- the entries are the wire shape.
 *
 *   The service imports the repository one under the alias
 *   `CityCatalogRepoResult` so the wire-type name stays canonical.
 *   Same pattern as `admin-country.service.ts` (which imports
 *   `AdminCountryRow` from the repository and `AdminCountryView`
 *   from shared-types -- two contracts, two names, no collision).
 *
 * ---------------------------------------------------------------------
 * WIRE SHAPE MAPPING
 * ---------------------------------------------------------------------
 *
 *   The repository returns lean Mongo rows. The mapper converts:
 *
 *     _id                -> id            (via `.toString()`)
 *     center.{type,coords} -> center      (bare tuple, subdoc dropped)
 *
 *   The GeoJSON-to-tuple conversion is the one non-obvious step.
 *   GeoJSON wraps coordinates in `{ type: 'Point', coordinates:
 *   [lng, lat] }`; the wire type declares `center` as a bare
 *   `GeoPoint` tuple (`readonly [number, number]`). The mapper
 *   unwraps.
 *
 *   No date conversions are needed -- the repository's projection
 *   omits `createdAt` and `updatedAt` because the wire type carries
 *   neither. See `admin-city-catalog.repository.ts` "WHY THE
 *   PROJECTION OMITS timestamps".
 *
 *   Every other field is a straight pass-through with no
 *   normalization -- the repository returns them in their stored
 *   form, and the wire type expects exactly that.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No queries. All reads go through the repository.
 *   - No validation. The controller's Zod schema enforces shape
 *     before this service is called.
 *   - No caching. `cache: 'no-store'` on the Web side and no
 *     server-side cache -- the catalog changes only when the seed
 *     re-runs, but the seed is not a runtime concern.
 *   - No auth. Every caller is downstream of
 *     `authenticate + authorize('admin')` at the routes layer.
 */

import type {
  CityCatalogEntry,
  CityCatalogSearchParams,
  CityCatalogSearchResult,
} from '@businessplus/shared-types';

import {
  searchCityCatalog,
  type CityCatalogRow,
  type CityCatalogSearchResult as CityCatalogRepoResult,
} from './admin-city-catalog.repository';

// -----------------------------------------------------------------------
// Wire-shape mapper
// -----------------------------------------------------------------------

/**
 * Map a repository row to the `CityCatalogEntry` wire shape.
 *
 * Two conversions, both trivial:
 *   - `_id.toString()` -> `id`
 *   - `center.coordinates` -> `center` (subdoc dropped, bare tuple
 *     extracted)
 *
 * Every other field is a straight pass-through. See "WIRE SHAPE
 * MAPPING" in the file header.
 */
function toCityCatalogEntry(row: CityCatalogRow): CityCatalogEntry {
  return {
    id: row._id.toString(),
    geonameId: row.geonameId,
    name: row.name,
    asciiName: row.asciiName,
    countryCode: row.countryCode,
    admin1Code: row.admin1Code,
    admin1Name: row.admin1Name,
    center: row.center.coordinates,
    timezone: row.timezone,
    population: row.population,
  };
}

// -----------------------------------------------------------------------
// Search
// -----------------------------------------------------------------------

/**
 * Search the reference city catalog, scoped to one country.
 *
 * The controller invokes this with the parsed query-string params;
 * the service forwards them to the repository and maps the result
 * to the wire shape. No business logic in between -- a search that
 * returns zero rows is a valid response, not an error.
 *
 * The `params` argument is the wire-shape request (from
 * `@businessplus/shared-types`). The repository expects its own
 * filter shape (`CityCatalogSearchFilter`) -- they are structurally
 * identical today, but the two types are declared separately so a
 * future divergence (e.g. the wire adds a `sort` option the
 * repository does not yet support) does not force a coordinated
 * change.
 */
export async function searchCatalog(
  params: CityCatalogSearchParams,
): Promise<CityCatalogSearchResult> {
  const result: CityCatalogRepoResult = await searchCityCatalog({
    countryCode: params.countryCode,
    ...(params.q !== undefined ? { q: params.q } : {}),
    ...(params.limit !== undefined ? { limit: params.limit } : {}),
  });

  return {
    entries: result.rows.map(toCityCatalogEntry),
    total: result.total,
  };
}