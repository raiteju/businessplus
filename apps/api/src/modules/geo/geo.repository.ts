/**
 * @businessplus/api — geo repository (data access)
 *
 * The ONLY service-layer module that imports the `Country` and `City`
 * Mongoose models. (The seed scripts also touch these models — that's
 * their job and does not violate the boundary. Everything that runs
 * per-request goes through this file.)
 *
 * Return type: `LeanCountry` / `LeanCity` — plain objects, not Mongoose
 * documents. Same rationale as auth.repository.ts: no accidental lazy
 * population, no `.save()` side-effects, no need to strip virtuals at
 * the boundary — the geo service maps to wire contracts.
 *
 * Query discipline:
 *   - Every id argument is validated with `Types.ObjectId.isValid()`
 *     before it reaches Mongoose, so a garbage value returns `null`
 *     instead of throwing `CastError`. Matches auth.repository.ts.
 *   - Public reads (everything here) filter on `isActive: true`.
 *     Inactive countries/cities are invisible to the API by design —
 *     they exist in the DB only so an admin can re-enable them without
 *     re-seeding. The admin surface (Phase 13) will add parallel
 *     `listAll*` functions; we do NOT add them now (YAGNI).
 *   - No `.select()` calls are needed here — Country and City have no
 *     `select: false` fields. Sensitive-field discipline is a User-model
 *     concern only.
 *
 * Determinism:
 *   `listActiveCountries` and `listActiveCitiesByCountryId` are sorted
 *   explicitly. Without a `.sort()`, MongoDB's natural order is not
 *   guaranteed and a UI list would shuffle between requests.
 *   `findFirstActiveCityByCountryId` relies on `createdAt: 1` — the
 *   seed order — to define "the country's primary city." If the seed
 *   ever needs a different priority, that belongs on the City model
 *   as an `isPrimary` flag, not as a re-sort here.
 */

import { Types } from 'mongoose';

import { City } from '../../shared/models/City.model';
import { Country } from '../../shared/models/Country.model';

import type { CitySchema } from '../../shared/models/City.model';
import type { CountrySchema } from '../../shared/models/Country.model';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type LeanCountry = CountrySchema;
export type LeanCity = CitySchema;

// ─────────────────────────────────────────────────────────────────────────────
// Country reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Find an active country by ObjectId.
 *
 * Returns `null` for a malformed ObjectId, a nonexistent country, or
 * a country currently flagged `isActive: false`.
 */
export async function findCountryById(id: string): Promise<LeanCountry | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }
  return Country.findOne({ _id: id, isActive: true })
    .lean<LeanCountry>()
    .exec();
}

/**
 * Find an active country by ISO 3166-1 alpha-2 code.
 *
 * The schema stores `code` uppercased (`uppercase: true`), so we
 * uppercase the input here as well. Otherwise a caller passing `'ae'`
 * would produce zero matches against a stored `'AE'` — a class of bug
 * that has bitten every codebase that stores normalized values but
 * forgets to normalize on the read side.
 */
export async function findCountryByCode(code: string): Promise<LeanCountry | null> {
  return Country.findOne({ code: code.toUpperCase().trim(), isActive: true })
    .lean<LeanCountry>()
    .exec();
}

/**
 * List every active country, alphabetized by display name.
 *
 * This is the public `/geo/countries` payload — small, stable, cached
 * by the service layer via GEO_CACHE_TTL_SECONDS.
 */
export async function listActiveCountries(): Promise<LeanCountry[]> {
  return Country.find({ isActive: true })
    .sort({ name: 1 })
    .lean<LeanCountry[]>()
    .exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// City reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Find an active city by ObjectId.
 *
 * Backs geo middleware resolution step 2 (`x-city-id` header, sent by
 * the mobile app from its persistent city selection). Returns `null`
 * for a malformed id or a city that has been deactivated — the
 * middleware falls through to the next step in the chain rather than
 * erroring, which is the correct behavior for a stale client selection.
 */
export async function findActiveCityById(id: string): Promise<LeanCity | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }
  return City.findOne({ _id: id, isActive: true })
    .lean<LeanCity>()
    .exec();
}

/**
 * Map of city id -> display name for the given ids, active OR inactive.
 * Used to label saved addresses: an address keeps its city even if the
 * city is later deactivated, so the lookup must not filter on isActive.
 * Invalid ids are skipped; missing ids are simply absent from the map.
 */
export async function findCityNamesByIds(
  ids: readonly (Types.ObjectId | string)[],
): Promise<Map<string, string>> {
  const unique = [...new Set(ids.map((id) => id.toString()))].filter((id) =>
    Types.ObjectId.isValid(id),
  );
  if (unique.length === 0) {
    return new Map();
  }
  const rows = await City.find({ _id: { $in: unique } })
    .select({ name: 1 })
    .lean<{ _id: Types.ObjectId; name: string }[]>()
    .exec();
  return new Map(rows.map((row) => [row._id.toString(), row.name]));
}

/**
 * Find an active city by its slug, globally.
 *
 * Backs geo middleware steps 1 (`?city=<slug>`) and 4
 * (`x-vercel-ip-city` after the service normalizes the Vercel-provided
 * display name to slug form).
 *
 * City slugs are unique only *per country* at the schema level
 * (`{ countryId, slug }` unique). In practice our seeded slugs do not
 * collide across countries — if a collision is ever introduced, this
 * function returns an arbitrary match and the bug is a data problem,
 * not a query problem. The sort makes it deterministic rather than
 * random.
 */
export async function findActiveCityBySlug(slug: string): Promise<LeanCity | null> {
  return City.findOne({ slug: slug.toLowerCase().trim(), isActive: true })
    .sort({ createdAt: 1 })
    .lean<LeanCity>()
    .exec();
}

/**
 * List every active city in a country, alphabetized by display name.
 *
 * Backs `/geo/cities?countryCode=AE`. The countryId must already be
 * resolved — this function does not accept a country code because the
 * service layer owns the code→id translation (it can then reuse the
 * resolved country for the response envelope without a second query).
 */
export async function listActiveCitiesByCountryId(
  countryId: string,
): Promise<LeanCity[]> {
  if (!Types.ObjectId.isValid(countryId)) {
    return [];
  }
  return City.find({ countryId, isActive: true })
    .sort({ name: 1 })
    .lean<LeanCity[]>()
    .exec();
}

/**
 * Find the first active city in a country, ordered by `createdAt`
 * ascending (i.e. seed order).
 *
 * Backs geo middleware step 5: Vercel told us the client's *country*
 * but the `x-vercel-ip-city` value did not match any of our city
 * slugs. Falling back to the country's first-seeded city is a
 * deliberate choice — it means a Nepal IP landing on Kathmandu, a
 * UAE IP landing on Dubai — and keeps the user inside a market we
 * actually serve rather than dropping them at the global default.
 *
 * "First-seeded" is the correct priority ordering for launch. If we
 * ever need a per-country primary city that is not the first one, that
 * becomes an explicit `isPrimary` flag on the City model — not a
 * different sort order here.
 */
export async function findFirstActiveCityByCountryId(
  countryId: string,
): Promise<LeanCity | null> {
  if (!Types.ObjectId.isValid(countryId)) {
    return null;
  }
  return City.findOne({ countryId, isActive: true })
    .sort({ createdAt: 1 })
    .lean<LeanCity>()
    .exec();
}