/**
 * @businessplus/api - geo service (business logic + caching)
 *
 * Sits between the geo repository (data access) and the three
 * consumers of geo data:
 *
 *   1. The `geoContext` middleware (Phase 3 File 4), which needs a
 *      `GeoContextResolver` to build `req.geo` on every request.
 *   2. The `geo` controller (Phase 3 File 8), which serves
 *      `/geo/countries` and `/geo/cities?countryCode=`.
 *   3. The `provider` service, which validates `cityId` changes on
 *      `PATCH /provider/profile` via `findActiveCityById` and derives
 *      the provider's location from the city's center point when the
 *      client did not send one explicitly.
 *
 * RESPONSIBILITIES
 *
 *   - Owns the storage -> wire mapping. `City.center` is stored as
 *     GeoJSON `{ type: 'Point', coordinates: [lng, lat] }` (see
 *     City.model.ts) but the wire contract exposes a plain
 *     `[lng, lat]` tuple (see shared-types/src/geo.ts). This file is
 *     the ONLY place that conversion happens - models do not know
 *     about wire contracts, controllers do not touch storage shapes.
 *
 *   - Owns the resolution chain (steps 1-6 from shared-types/src/geo.ts).
 *     Every step is a lookup; the first hit wins. Steps 1-5 fall
 *     through silently on miss. Step 6 (platform default) is a hard
 *     invariant - if the seeded default city cannot be found, that is
 *     a data-integrity bug and the resolver throws rather than
 *     silently serving a wrong city.
 *
 *   - Owns the Redis cache. Country and City documents are effectively
 *     immutable (seeded, no user writes in Phase 3), so every read
 *     round-trips through a `tryGetRedisClient()`-backed cache with
 *     `GEO_CACHE_TTL_SECONDS`. If Redis is unconfigured or down, the
 *     cache is a silent no-op - the request still succeeds via the DB.
 *     Caching MUST NOT be a correctness dependency.
 *
 * PUBLIC SURFACE -- WHAT OTHER MODULES MAY CALL
 *
 *   `listCountries()`
 *   `listCitiesByCountryCode(code)`
 *   `createGeoContextResolver(deps)`
 *   `findActiveCityById(cityId)`  -- added for the provider module
 *
 *   The last one is the only function that lets another module
 *   resolve a specific city from its ObjectId. It reuses the cached
 *   `loadCityById` path, so the provider PATCH handler pays no
 *   additional DB cost above what the resolver would pay on a
 *   normal request that lands on the same city.
 *
 *   Sibling-module service-to-service calls are the intended shape;
 *   no module imports `geo.repository.ts` from outside this folder.
 *
 * DEPENDENCY INJECTION
 *
 *   The `geoContext` middleware's step 3 requires "the authenticated
 *   user's default saved address." That function lives in
 *   `address.repository.ts` (Phase 3 File 10), which does not exist yet
 *   at the time this file is written, and importing it here would
 *   create a load-order dependency from geo -> address. Instead, the
 *   resolver factory takes a `findDefaultCityIdForUser` callback. The
 *   wiring happens in `routes/index.ts` (Phase 3 File 14) after the
 *   address module is complete.
 *
 *   Same DI discipline as `geoContext.ts` (File 4): the middleware and
 *   service define interfaces; the aggregator wires implementations.
 *
 * CACHE-KEY SCHEMA
 *
 *   bp:geo:country:id:<objectId>          -> Country (wire)
 *   bp:geo:country:code:<ISO-A2>          -> Country (wire)
 *   bp:geo:countries:all                  -> Country[] (wire, name asc)
 *   bp:geo:city:id:<objectId>             -> City (wire)
 *   bp:geo:city:slug:<slug>               -> City (wire)
 *   bp:geo:cities:country:<countryId>     -> City[] (wire, name asc)
 *   bp:geo:country:<countryId>:first-city -> City (wire)
 *
 *   All values are cached in WIRE FORM, not storage form. Rationale:
 *   `LeanCountry._id` is a `Types.ObjectId` instance in memory but a
 *   plain string after JSON round-trip through Redis. Caching the
 *   storage form would silently change the runtime type of `_id` on
 *   cache hits vs misses - a class of bug that surfaces only under
 *   load, never in dev. Caching wire form eliminates the category.
 *
 *   IMPLICATION FOR WIRE-SHAPE CHANGES (learned the hard way --
 *   see "THE skylinePublicId SLICE" below):
 *
 *   A change to the wire shape of `Country` or `City` (adding a
 *   field, renaming one, changing a type) invalidates every cached
 *   entry under the affected key pattern, but Redis does NOT know
 *   that. The old wire shape is served until the TTL expires --
 *   up to `GEO_CACHE_TTL_SECONDS` (10 minutes in prod).
 *
 *   In DEV, Redis is disabled (`tryGetRedisClient()` returns null
 *   when `UPSTASH_REDIS_REST_URL` is unset, which is the local-dev
 *   default), so this file always reads from the DB and a shape
 *   change is visible immediately.
 *
 *   In PROD, a wire-shape migration must flush the affected keys.
 *   Two options at that time:
 *
 *     1. Bump a version segment in `CACHE_PREFIX` (`bp:geo:v2`).
 *        Old keys become unreachable and expire naturally. Zero
 *        operational work, at the cost of duplicated storage for
 *        one TTL window.
 *
 *     2. Run `redis.del` on the affected key patterns during the
 *        deploy. Requires a script and a maintenance window.
 *
 *   Option 1 is the standard approach and is what a future slice
 *   should do the moment a `Country` or `City` wire field changes
 *   in a way that matters to clients. NOT done in the current
 *   skylinePublicId slice because (a) the field was already absent
 *   from the payload, so every cache entry was ALREADY missing it
 *   and would be missing it either way, and (b) the fix adds the
 *   field on the read path, so a stale cache entry just shows the
 *   previous (missing-field) behavior until TTL. No client breakage;
 *   a bounded visual lag.
 *
 * ---------------------------------------------------------------------
 * THE skylinePublicId SLICE -- WHAT WENT WRONG, AND WHY THE FIX
 * IS HERE
 * ---------------------------------------------------------------------
 *
 *   `Country` gained a nullable `skylinePublicId` field (see
 *   shared-types/src/geo.ts "Country.skylinePublicId"). The admin
 *   surface was updated end-to-end: the model, the repository, the
 *   service mapper, the controller Zod schema, the admin form, the
 *   skyline picker, and the public `HeroBanner` resolution chain.
 *
 *   The PUBLIC geo endpoint (`GET /geo/countries`) was missed. Its
 *   mapper -- `toWireCountry` below -- was written as a hand-rolled
 *   object literal BEFORE the field existed, and it did not copy
 *   `skylinePublicId` through. The repository returned the field
 *   (no projection), the controller passed the mapped object
 *   straight through (no second filter), so the only place the
 *   field could vanish was the mapper. It did.
 *
 *   The fix is the one-line addition to `toWireCountry` below. The
 *   lesson -- worth recording because it will recur -- is that a
 *   HAND-WRITTEN WIRE MAPPER is a silent filter. Every field that
 *   should appear on the wire must be listed explicitly; a new
 *   field is invisible until it is added here. The admin service's
 *   mapper carries the same discipline; the difference is that the
 *   admin mapper was updated in the same slice as its field.
 *
 *   A defensive mitigation for the FUTURE (not adopted today,
 *   because it would touch every mapper in the codebase): prefer
 *   `lean` + `Object.assign` over a hand-written literal, so any
 *   new field is copied by default. The tradeoff is that the
 *   mapper no longer documents the wire shape in one place -- the
 *   reader must diff the wire contract against the lean shape to
 *   know what is exposed. Both patterns are legitimate; this
 *   codebase consistently chooses explicit literals, so the fix
 *   here stays consistent with that choice and the awareness note
 *   lives in this header.
 *
 * ---------------------------------------------------------------------
 * CACHE OPERATION TIMEOUT - WHY 500ms AND WHY Promise.race
 * ---------------------------------------------------------------------
 *
 *   A slow Redis read blocks the request pipeline for as long as the
 *   client library's internal timeout allows. Some HTTP-based clients
 *   (Upstash REST) have no default timeout at all - a hung connection
 *   hangs the request until Node's socket timeout fires, typically
 *   2 minutes. That is unacceptable for a cache HINT that the DB can
 *   satisfy directly.
 *
 *   Every cache read and write is wrapped by `withCacheTimeout`, which
 *   races the operation against a 500ms deadline. On timeout the
 *   wrapper logs a warning and returns `null`, which the caller treats
 *   identically to a cache miss. The DB path then runs and the request
 *   completes normally.
 *
 *   Design choice: `Promise.race` over `AbortController`.
 *
 *     - The underlying client library may or may not accept a per-call
 *       `signal`. Passing an unsupported option is silently ignored,
 *       producing a "timeout" that does nothing - worse than useless
 *       because it looks correct.
 *     - `Promise.race` works regardless of the client's API.
 *     - Tradeoff: the raced operation continues running in the
 *       background after the timeout fires. For a cache hint that we
 *       have already moved past, that is acceptable waste. An HTTP
 *       request consumes its own socket until completion; a TCP-based
 *       client (ioredis) drains its pipeline buffer. Neither blocks
 *       the caller.
 *
 *   500ms is generous on purpose: a healthy Upstash round-trip is
 *   well under 50ms, so a 500ms deadline only fires when something is
 *   genuinely wrong. It is short enough that a slow cache never
 *   meaningfully delays a request, and long enough that a warm cache
 *   on a cold Lambda never trips it spuriously.
 *
 *   No `AbortSignal` argument is threaded through. If a future client
 *   gains reliable per-call signal support, the wrapper can be
 *   rewritten to use `AbortController` + `signal` and pass it through
 *   - the wrapper's contract (return value, null-on-timeout, caller
 *   behavior) does not change.
 */

import { GEO_CACHE_TTL_SECONDS } from '@businessplus/shared-config';

import { tryGetRedisClient } from '../../config/redis';
import * as repo from './geo.repository';

import type {
  City,
  Country,
  GeoContext,
  GeoResolutionSource,
} from '@businessplus/shared-types';
import type {
  GeoContextResolver,
  GeoResolutionInput,
} from '../../shared/middleware/geoContext';
import type { LeanCity, LeanCountry } from './geo.repository';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

const CACHE_PREFIX = 'bp:geo';

/**
 * Per-operation deadline for Redis cache reads and writes. See the
 * file header section "CACHE OPERATION TIMEOUT" for the rationale
 * behind the value and the choice of `Promise.race` over
 * `AbortController`.
 *
 * Not env-configurable today. If the operational need to tune it
 * arises (e.g. an unusual Redis network topology), promote to
 * `env.GEO_CACHE_TIMEOUT_MS` with a default of 500 and update this
 * constant to read from it.
 */
const GEO_CACHE_TIMEOUT_MS = 500;

// -----------------------------------------------------------------------------
// Dependency contracts
// -----------------------------------------------------------------------------

/**
 * Step 3 of the resolution chain: "the authenticated user's default
 * saved address -> that address's cityId."
 *
 * Injected so this file does not import from the address module. The
 * actual implementation is `findDefaultCityIdForUser` in
 * `address.repository.ts`; `routes/index.ts` wires the two together.
 *
 * MUST return `null` - never throw - when the user has no addresses,
 * no default, or the userId is malformed. The resolver treats `null`
 * as "fall through to the next step."
 */
export type FindDefaultCityIdForUser = (userId: string) => Promise<string | null>;

export interface GeoResolverDeps {
  readonly findDefaultCityIdForUser: FindDefaultCityIdForUser;
}

// -----------------------------------------------------------------------------
// Storage -> wire mappers
//
// Private. Do not export - the wire contract belongs to shared-types;
// exposing these would tempt callers to leak storage shapes.
//
// FIELD-BY-FIELD DISCIPLINE: every field on the wire contract MUST
// appear in the corresponding literal below. A field that exists on
// the model but is not listed here is invisible to every client of
// the public geo endpoints. See "THE skylinePublicId SLICE" in the
// file header for the concrete case that motivated this reminder.
// -----------------------------------------------------------------------------

function toWireCity(city: LeanCity): City {
  const [longitude, latitude] = city.center.coordinates;
  return {
    id: city._id.toString(),
    countryId: city.countryId.toString(),
    name: city.name,
    slug: city.slug,
    center: [longitude, latitude] as const,
    serviceRadiusKm: city.serviceRadiusKm,
    timezone: city.timezone,
    isActive: city.isActive,
  };
}

function toWireCountry(country: LeanCountry): Country {
  return {
    id: country._id.toString(),
    code: country.code,
    name: country.name,
    currency: country.currency,
    slug: country.slug,
    skylinePublicId: country.skylinePublicId,
    isActive: country.isActive,
  };
}

// -----------------------------------------------------------------------------
// Cache operation timeout
//
// See "CACHE OPERATION TIMEOUT" in the file header for the full
// rationale. One primitive, used by both cachedSingle and cachedList.
// -----------------------------------------------------------------------------

/**
 * Race `op` against `GEO_CACHE_TIMEOUT_MS`. Returns the operation's
 * value on success, or `null` on timeout. Never throws on timeout -
 * the caller treats `null` exactly as a cache miss.
 *
 * If `op` rejects before the deadline, that rejection propagates -
 * callers already wrap these calls in try/catch and log cache
 * failures without failing the request. `Promise.race` internally
 * attaches a rejection handler to every input, so a late rejection
 * from the racing operation does not surface as an unhandled promise
 * rejection.
 *
 * `label` is included in the timeout warning so a burst of timeouts
 * is diagnosable without correlating by cache key alone.
 */
async function withCacheTimeout<T>(
  op: Promise<T>,
  label: string,
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      console.warn('[geo] cache operation timed out', {
        label,
        timeoutMs: GEO_CACHE_TIMEOUT_MS,
      });
      resolve(null);
    }, GEO_CACHE_TIMEOUT_MS);
  });

  try {
    return await Promise.race([op, timeout]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

// -----------------------------------------------------------------------------
// Cache helpers
//
// The cache is a HINT, never a source of truth. Both read and write are
// wrapped so that a Redis outage degrades to "every request hits the DB"
// rather than "every request 500s." The 10-minute TTL (see
// GEO_CACHE_TTL_SECONDS) bounds staleness if the seed script reseeds
// without flushing.
//
// Every Redis call is additionally bounded by withCacheTimeout - a
// slow-but-alive Redis is indistinguishable from a hung Redis to the
// request pipeline, and both must fall through to the DB.
// -----------------------------------------------------------------------------

/**
 * Cache a single-object lookup. `null` (miss) is never cached - an
 * absent entity is a data bug we want surfaced on the next read, not
 * papered over with a 10-minute window.
 */
async function cachedSingle<T>(
  key: string,
  load: () => Promise<T | null>,
): Promise<T | null> {
  const redis = tryGetRedisClient();

  if (redis) {
    try {
      const hit = await withCacheTimeout(
        redis.get<T>(key),
        `single:get ${key}`,
      );
      if (hit !== null && hit !== undefined) {
        return hit;
      }
    } catch (err) {
      console.error('[geo] cache read failed', { key, err });
    }
  }

  const fresh = await load();

  if (redis && fresh !== null) {
    try {
      await withCacheTimeout(
        redis.set(key, fresh, { ex: GEO_CACHE_TTL_SECONDS }),
        `single:set ${key}`,
      );
    } catch (err) {
      console.error('[geo] cache write failed', { key, err });
    }
  }

  return fresh;
}

/**
 * Cache a list lookup. Empty lists ARE cached - "no cities in this
 * country" is a legitimate state (e.g. a soft-launched market before
 * cities are seeded) and caching it prevents a repeated hot query
 * against an index scan that returns nothing.
 */
async function cachedList<T>(
  key: string,
  load: () => Promise<T[]>,
): Promise<T[]> {
  const redis = tryGetRedisClient();

  if (redis) {
    try {
      const hit = await withCacheTimeout(
        redis.get<T[]>(key),
        `list:get ${key}`,
      );
      if (Array.isArray(hit)) {
        return hit;
      }
    } catch (err) {
      console.error('[geo] cache read failed', { key, err });
    }
  }

  const fresh = await load();

  if (redis) {
    try {
      await withCacheTimeout(
        redis.set(key, fresh, { ex: GEO_CACHE_TTL_SECONDS }),
        `list:set ${key}`,
      );
    } catch (err) {
      console.error('[geo] cache write failed', { key, err });
    }
  }

  return fresh;
}

// -----------------------------------------------------------------------------
// Cached loaders (wire-form output)
// -----------------------------------------------------------------------------

async function loadCountryById(id: string): Promise<Country | null> {
  return cachedSingle(`${CACHE_PREFIX}:country:id:${id}`, async () => {
    const lean = await repo.findCountryById(id);
    return lean ? toWireCountry(lean) : null;
  });
}

async function loadCountryByCode(code: string): Promise<Country | null> {
  const normalized = code.toUpperCase().trim();
  return cachedSingle(`${CACHE_PREFIX}:country:code:${normalized}`, async () => {
    const lean = await repo.findCountryByCode(normalized);
    return lean ? toWireCountry(lean) : null;
  });
}

async function loadCityById(id: string): Promise<City | null> {
  return cachedSingle(`${CACHE_PREFIX}:city:id:${id}`, async () => {
    const lean = await repo.findActiveCityById(id);
    return lean ? toWireCity(lean) : null;
  });
}

async function loadCityBySlug(slug: string): Promise<City | null> {
  const normalized = slug.toLowerCase().trim();
  return cachedSingle(`${CACHE_PREFIX}:city:slug:${normalized}`, async () => {
    const lean = await repo.findActiveCityBySlug(normalized);
    return lean ? toWireCity(lean) : null;
  });
}

async function loadFirstCityByCountryId(countryId: string): Promise<City | null> {
  return cachedSingle(
    `${CACHE_PREFIX}:country:${countryId}:first-city`,
    async () => {
      const lean = await repo.findFirstActiveCityByCountryId(countryId);
      return lean ? toWireCity(lean) : null;
    },
  );
}

// -----------------------------------------------------------------------------
// Public read functions
// -----------------------------------------------------------------------------

/**
 * All active countries, alphabetized. Backs `GET /api/v1/geo/countries`.
 *
 * Every returned `Country` carries `skylinePublicId` (string or null)
 * via `toWireCountry`. See the file header "THE skylinePublicId
 * SLICE" for the earlier miss that this file now corrects.
 */
export async function listCountries(): Promise<Country[]> {
  return cachedList(`${CACHE_PREFIX}:countries:all`, async () => {
    const lean = await repo.listActiveCountries();
    return lean.map(toWireCountry);
  });
}

/**
 * All active cities in the country identified by its ISO alpha-2 code.
 * Backs `GET /api/v1/geo/cities?countryCode=<ISO>`.
 *
 * Returns `[]` for an unknown or inactive country - the controller
 * decides whether that is a 200-with-empty-list or a 404. (Current
 * choice: 200 with an empty list. The client already knows the code
 * it sent; echoing it back as "no cities" is friendlier than a
 * resource-not-found error for a filtered collection.)
 */
export async function listCitiesByCountryCode(code: string): Promise<City[]> {
  const country = await loadCountryByCode(code);
  if (!country) {
    return [];
  }
  return cachedList(
    `${CACHE_PREFIX}:cities:country:${country.id}`,
    async () => {
      const lean = await repo.listActiveCitiesByCountryId(country.id);
      return lean.map(toWireCity);
    },
  );
}

/**
 * Public lookup: find an active city by its ObjectId.
 *
 * Added for the provider module. When a provider changes their
 * `cityId` on `PATCH /provider/profile`, the provider service uses
 * this to:
 *   1. Verify the target city exists and is active before persisting.
 *   2. Get the city's center point, so `location` can be derived
 *      when the client did not send one explicitly.
 *
 * Returns `null` for "not found" and "inactive" alike -- both are
 * indistinguishable to the caller and both mean "this city is not a
 * valid target for a provider". The provider service maps `null` to
 * a 422 with code `PROVIDER_CITY_NOT_FOUND`.
 *
 * Cache behaviour: identical to the internal `loadCityById` -- shares
 * the `bp:geo:city:id:<objectId>` key, so a request that has already
 * resolved this city (via `geoContext` or the resolver) pays zero
 * extra DB or Redis cost for this lookup.
 *
 * Read-only. Safe to call from any Server Action, Route Handler, or
 * other service module.
 */
export async function findActiveCityById(
  cityId: string,
): Promise<City | null> {
  return loadCityById(cityId);
}

// -----------------------------------------------------------------------------
// Resolver factory
// -----------------------------------------------------------------------------

/**
 * Build the `GeoContextResolver` consumed by `createGeoContextMiddleware`
 * (Phase 3 File 4). One resolver instance is created per app boot in
 * `routes/index.ts` and reused for every request - it is stateless, so
 * there is nothing per-request to reset.
 *
 * The resolver NEVER returns null. Every branch terminates in either a
 * resolved context or a thrown error at step 6.
 */
export function createGeoContextResolver(deps: GeoResolverDeps): GeoContextResolver {
  return async function resolve(input: GeoResolutionInput): Promise<GeoContext> {
    // -- Step 1: explicit `?city=<slug>` --------------------------------
    if (input.citySlugFromQuery) {
      const city = await loadCityBySlug(input.citySlugFromQuery);
      const ctx = await assemble(city, 'query_param', false, input.resolvedFromIp);
      if (ctx) {
        return ctx;
      }
    }

    // -- Step 2: `x-city-id` header (mobile persistent selection) ------
    if (input.cityIdFromHeader) {
      const city = await loadCityById(input.cityIdFromHeader);
      const ctx = await assemble(city, 'header', false, input.resolvedFromIp);
      if (ctx) {
        return ctx;
      }
    }

    // -- Step 3: authenticated user's default saved address ------------
    if (input.userId) {
      const cityId = await deps.findDefaultCityIdForUser(input.userId);
      if (cityId) {
        const city = await loadCityById(cityId);
        const ctx = await assemble(city, 'user_default', false, input.resolvedFromIp);
        if (ctx) {
          return ctx;
        }
      }
    }

    // -- Step 4: Vercel `x-vercel-ip-city` -> slug match ----------------
    if (input.ipCity) {
      const slug = normalizeVercelCityToSlug(input.ipCity);
      if (slug) {
        const city = await loadCityBySlug(slug);
        const ctx = await assemble(city, 'ip_city', false, input.resolvedFromIp);
        if (ctx) {
          return ctx;
        }
      }
    }

    // -- Step 5: Vercel `x-vercel-ip-country` -> first city in country --
    if (input.ipCountry) {
      const country = await loadCountryByCode(input.ipCountry);
      if (country) {
        const city = await loadFirstCityByCountryId(country.id);
        if (city) {
          // Country is already loaded - skip the redundant load inside
          // `assemble` and construct the context directly.
          return {
            city,
            country,
            source: 'ip_country',
            isFallback: false,
            resolvedFromIp: input.resolvedFromIp,
          };
        }
      }
    }

    // -- Step 6: platform default (HARD INVARIANT) ---------------------
    //
    // If this lookup fails, the seed script did not run - the platform
    // cannot serve ANY request without a default city. Throwing here
    // produces a loud 500 with an actionable message, which is far
    // better than silently serving the wrong city or letting a null
    // propagate into every downstream consumer.
    const fallbackCity = await loadCityBySlug(input.defaultCitySlug);
    if (!fallbackCity) {
      throw new Error(
        `[geo] platform default city slug "${input.defaultCitySlug}" not found ` +
          `or is inactive. Run scripts/seed-geo.ts to seed the geo data.`,
      );
    }
    const fallbackCtx = await assemble(
      fallbackCity,
      'platform_default',
      true,
      input.resolvedFromIp,
    );
    if (!fallbackCtx) {
      throw new Error(
        `[geo] platform default city "${input.defaultCitySlug}" has no active ` +
          `country - data integrity violation in the seed.`,
      );
    }
    return fallbackCtx;
  };
}

// -----------------------------------------------------------------------------
// Internal helpers
// -----------------------------------------------------------------------------

/**
 * Given a candidate city (or null) and the resolution source, load its
 * country and assemble the GeoContext. Returns `null` if the city is
 * absent OR its country is missing/inactive.
 *
 * The country check is important: a user's default address could point
 * at a city in a market we have since deactivated. Falling through to
 * the next step is the correct behavior - the user should see the
 * platform default city, not a stale city in a paused market.
 */
async function assemble(
  city: City | null,
  source: GeoResolutionSource,
  isFallback: boolean,
  resolvedFromIp: string | null,
): Promise<GeoContext | null> {
  if (!city) {
    return null;
  }
  const country = await loadCountryById(city.countryId);
  if (!country) {
    return null;
  }
  return {
    city,
    country,
    source,
    isFallback,
    resolvedFromIp,
  };
}

/**
 * Normalize a Vercel-supplied city name (URL-encoded, human-formatted,
 * possibly with diacritics) into the lowercase-hyphenated slug form
 * used by the City schema.
 *
 *   "Dubai"          -> "dubai"
 *   "Abu%20Dhabi"    -> "abu-dhabi"
 *   "New%20York"     -> "new-york"
 *   "Sao Paulo"      -> "sao-paulo"
 *
 * Returns `null` for a value that decodes to an empty string or that
 * contains only punctuation. Bad percent-encoding also returns `null` -
 * a header we cannot parse is a header we cannot match, so we fall
 * through.
 *
 * NOTE on `new-york`: our seeded slug for that market is `nyc` (per
 * the Phase 3 seed list). Vercel's "New York" therefore will NOT match
 * at step 4 and will fall through to step 5 (country = US -> first
 * seeded city = NYC). This is intentional and correct - step 5 exists
 * precisely for cases where the IP-city string does not match our
 * slug convention. If we ever want step-4 precision for NYC, the fix
 * is to seed an alias table, not to broaden slugification here.
 */
function normalizeVercelCityToSlug(raw: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }

  const slug = decoded
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return slug.length > 0 ? slug : null;
}