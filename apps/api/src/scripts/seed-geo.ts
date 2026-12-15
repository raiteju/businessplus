/**
 * @businessplus/api — geo seed (countries + cities)
 *
 * Seeds the four launch cities and their three countries. Run once
 * after a fresh database is provisioned, and again any time the seed
 * data below changes (adjusted radius, corrected coordinate, new city).
 *
 * Unlike seed-admin.ts, this script is UPSERT-BASED, not
 * skip-if-exists. The trade-off is deliberate:
 *
 *   seed-admin  → skip if exists. Overwriting a password from a seed
 *                 script would turn "re-run the seed" into a
 *                 password-reset vector for anyone with .env access.
 *
 *   seed-geo    → upsert and update. Countries and cities have no
 *                 user-generated state; all fields are seed-controlled.
 *                 Tuning a radius or fixing a coordinate SHOULD take
 *                 effect on the next run — otherwise the seed and the
 *                 database silently drift, and every dev has a
 *                 different Dubai.
 *
 * This script also creates the Country and City collection indexes on
 * first run. In production, `autoIndex: false` (see config/database.ts)
 * means Mongoose does NOT build indexes at boot — the seed script is
 * the one place that DOES build them, using `createIndexes()` (adds
 * missing indexes, does not drop extras — safer than `syncIndexes()`
 * for repeated runs).
 *
 * Coverage check at the end verifies that the platform default city
 * (`dubai`) is present and active. `geoContext.ts` hard-fails if the
 * default city cannot be resolved, so a seed that silently omits Dubai
 * would take the entire API down on the next request. The check turns
 * that into a clear error message at seed time instead.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * countryCode AND countryName — WRITE-TIME DENORMALIZATION
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   Each seeded City document now carries BOTH denormalized parent
 *   fields:
 *
 *     countryCode  — the parent Country's ISO 3166-1 alpha-2 code
 *     countryName  — the parent Country's display name
 *
 *   See `City.model.ts` "countryCode AND countryName — WRITE-TIME
 *   DENORMALIZATION" for why the fields exist (they are the sort key
 *   that makes the admin list group countries alphabetically by NAME)
 *   and why they are safe (Country.code is immutable; Country.name is
 *   editable, a trade-off that the model header documents).
 *
 *   WHY THE SEED NEEDS TO SET BOTH:
 *
 *     Without this, a fresh DB seeded from scratch would produce
 *     cities WITHOUT either field, and the operator would have to
 *     remember to run `backfill-city-country-fields.ts` after every
 *     `seed-geo`. That is fragile — the two scripts would drift out
 *     of sequence, and the symptom (cities sorted to the top of the
 *     admin list because the sort key is missing) is easy to
 *     misread as a bug in the sort.
 *
 *     Setting both fields here means a fresh seed produces a correct
 *     state in one command. The backfill script exists for databases
 *     that were seeded before this change.
 *
 *   WHY THEY ARE SAFE IN THE `$set` (NOT `$setOnInsert`):
 *
 *     The values come from the seed data, and the seed data mirrors
 *     the parent Country's fields — the same parent that the seed
 *     itself upserts. So on a re-run, `$set` writes the SAME values
 *     that are already present — a semantic no-op. Using
 *     `$setOnInsert` would be technically equivalent today but would
 *     silently preserve a WRONG value if a bug ever wrote one; the
 *     `$set` version makes the seed the authoritative source on
 *     every run.
 *
 *   WHY THE PARENT OBJECT, NOT JUST THE ID:
 *
 *     An earlier revision of this script passed only `countryId` to
 *     `upsertCity`, requiring a separate lookup for the parent's code
 *     and name. The current shape passes the whole `{ id, name, code }`
 *     record — one field more than the id, but it lets the write
 *     block set all three denormalized values in one shot with no
 *     second query. Same shape the create-time service uses.
 *
 * CACHE NOTE
 *
 *   If Redis is configured, this script logs a warning reminding you
 *   that cached Country/City documents in Upstash will be stale for up
 *   to GEO_CACHE_TTL_SECONDS (10 min). We do NOT scan-and-delete from
 *   the seed script: the key space is unbounded (one key per id, per
 *   slug, per country listing), `KEYS` is a heavy operation on the
 *   Upstash REST transport, and a 10-minute TTL makes manual flush an
 *   unnecessary complication. If you need immediate propagation during
 *   development, flush the `bp:geo:*` prefix from the Upstash console.
 *
 * Usage (from the repo root):
 *
 *   npx tsx --env-file=.env apps/api/src/scripts/seed-geo.ts
 *
 * Or after adding the npm script (next step):
 *
 *   npm run seed:geo --workspace=@businessplus/api
 *
 * Environment variables required:
 *   MONGODB_URI          — same as the API
 *   MONGODB_DB_NAME      — same as the API
 *
 * Exit codes:
 *   0 — success, all countries and cities upserted
 *   1 — fatal error (DB connection failure, integrity check failure)
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { env } from '../config/env';
import { isRedisConfigured } from '../config/redis';
import { City } from '../shared/models/City.model';
import { Country } from '../shared/models/Country.model';
import { baseLogger } from '../shared/middleware/requestContext';

import type { CurrencyCode } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Seed data
//
// All coordinates are GeoJSON order: [longitude, latitude]. Dubai is
// [55.27, 25.20] not [25.20, 55.27] — getting this backwards silently
// puts the city in the Indian Ocean, and every distance query returns
// nonsense. See shared-types/src/geo.ts for the convention.
//
// `serviceRadiusKm` is tuned per city:
//   Dubai     60  — compact, dense, most providers within 30 min drive
//   Abu Dhabi 90  — sprawling between the island and mainland suburbs
//   Kathmandu 25  — dense valley, small geography, tight matching
//   NYC       50  — five boroughs within ~30 mi radius
//
// Countries come first because cities reference them by code (not id) —
// the ids are not known until the upserts complete.
// ─────────────────────────────────────────────────────────────────────────────

interface CountrySeed {
  readonly code: string;
  readonly name: string;
  readonly currency: CurrencyCode;
  readonly slug: string;
}

interface CitySeed {
  readonly countryCode: string;
  readonly name: string;
  readonly slug: string;
  readonly center: {
    readonly type: 'Point';
    readonly coordinates: readonly [number, number];
  };
  readonly serviceRadiusKm: number;
  readonly timezone: string;
}

/**
 * The resolved parent record for a city. Built once during the
 * country-upsert loop and consumed by the city-upsert loop. Carries
 * everything a city write needs to populate its denormalized parent
 * fields -- `countryId`, `countryCode`, and `countryName`.
 *
 * See "countryCode AND countryName — WRITE-TIME DENORMALIZATION" in
 * the file header for why a city stores all three, and why the loop
 * passes the whole record instead of just the id.
 */
interface ParentRecord {
  readonly id: Types.ObjectId;
  readonly name: string;
  readonly code: string;
}

const COUNTRIES: readonly CountrySeed[] = [
  {
    code: 'AE',
    name: 'United Arab Emirates',
    currency: 'AED',
    slug: 'united-arab-emirates',
  },
  {
    code: 'US',
    name: 'United States',
    currency: 'USD',
    slug: 'united-states',
  },
  {
    code: 'NP',
    name: 'Nepal',
    currency: 'NPR',
    slug: 'nepal',
  },
];

const CITIES: readonly CitySeed[] = [
  {
    countryCode: 'AE',
    name: 'Dubai',
    slug: 'dubai',
    center: { type: 'Point', coordinates: [55.2708, 25.2048] },
    serviceRadiusKm: 60,
    timezone: 'Asia/Dubai',
  },
  {
    countryCode: 'AE',
    name: 'Abu Dhabi',
    slug: 'abu-dhabi',
    center: { type: 'Point', coordinates: [54.3773, 24.4539] },
    serviceRadiusKm: 90,
    timezone: 'Asia/Dubai',
  },
  {
    countryCode: 'NP',
    name: 'Kathmandu',
    slug: 'kathmandu',
    center: { type: 'Point', coordinates: [85.3240, 27.7172] },
    serviceRadiusKm: 25,
    timezone: 'Asia/Kathmandu',
  },
  {
    countryCode: 'US',
    name: 'New York City',
    slug: 'nyc',
    center: { type: 'Point', coordinates: [-74.0060, 40.7128] },
    serviceRadiusKm: 50,
    timezone: 'America/New_York',
  },
];

/**
 * The slug that `geoContext.ts` uses as the platform default fallback.
 * Kept in sync with `DEFAULT_CITY_SLUG_FALLBACK` in that file (which
 * will be replaced by `PlatformConfig.defaultCitySlug` in Phase 13).
 *
 * The end-of-run integrity check below asserts this city exists and is
 * active — a seed that drops it would take the API down on the very
 * next request.
 */
const PLATFORM_DEFAULT_CITY_SLUG = 'dubai';

// ─────────────────────────────────────────────────────────────────────────────
// Helpers (mirror seed-admin.ts)
// ─────────────────────────────────────────────────────────────────────────────

function log(message: string, data?: Record<string, unknown>): void {
  baseLogger.info(data ?? {}, message);
}

function warn(message: string, data?: Record<string, unknown>): void {
  baseLogger.warn(data ?? {}, message);
}

function fail(message: string, err?: unknown): never {
  if (err) {
    baseLogger.error({ err }, message);
  } else {
    baseLogger.error(message);
  }
  process.exit(1);
}

// ─────────────────────────────────────────────────────────────────────────────
// Upsert primitives
//
// Both use `findOneAndUpdate({ upsert: true, returnDocument: 'after' })` so a single
// round-trip returns the resulting document with its `_id` — the city
// upsert needs the country's id, and a two-step "upsert then findOne"
// would double the round-trips and introduce a race under concurrent
// seed runs.
//
// `$set` (not `$setOnInsert`) is what makes re-runs apply seed changes.
// If we ever need to protect admin edits from being overwritten, swap
// to `$setOnInsert` — but that is not a POC concern, and the wrong
// default would cause silent drift between seed and DB.
// ─────────────────────────────────────────────────────────────────────────────

async function upsertCountry(seed: CountrySeed): Promise<Types.ObjectId> {
  const doc = await Country.findOneAndUpdate(
    { code: seed.code },
    {
      $set: {
        code: seed.code,
        name: seed.name,
        currency: seed.currency,
        slug: seed.slug,
        isActive: true,
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  )
    .select('_id')
    .lean<{ _id: Types.ObjectId }>()
    .exec();

  if (!doc) {
    throw new Error(`upsertCountry returned null for code=${seed.code}`);
  }
  return doc._id;
}

/**
 * Upsert one city under the given parent.
 *
 * Writes BOTH denormalized parent fields on every run:
 *
 *   countryCode  -- the parent's ISO 3166-1 alpha-2 code
 *   countryName  -- the parent's display name
 *
 * See "countryCode AND countryName — WRITE-TIME DENORMALIZATION" in
 * the file header for the reasoning. Both fields come off the
 * `parent` record, which was built during the country-upsert loop.
 */
async function upsertCity(
  seed: CitySeed,
  parent: ParentRecord,
): Promise<Types.ObjectId> {
  const doc = await City.findOneAndUpdate(
    { countryId: parent.id, slug: seed.slug },
    {
      $set: {
        countryId: parent.id,
        countryCode: parent.code,
        countryName: parent.name,
        name: seed.name,
        slug: seed.slug,
        center: {
          type: 'Point',
          coordinates: seed.center.coordinates,
        },
        serviceRadiusKm: seed.serviceRadiusKm,
        timezone: seed.timezone,
        isActive: true,
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  )
    .select('_id')
    .lean<{ _id: Types.ObjectId }>()
    .exec();

  if (!doc) {
    throw new Error(
      `upsertCity returned null for slug=${seed.slug} in countryId=${parent.id.toString()}`,
    );
  }
  return doc._id;
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  log('seed:geo starting', {
    env: env.NODE_ENV,
    db: env.MONGODB_DB_NAME,
    redisConfigured: isRedisConfigured(),
  });

  // ── 1. Connect to MongoDB ──────────────────────────────────────────────

  try {
    await connectDatabase();
    log('MongoDB connected');
  } catch (err) {
    fail('MongoDB connection failed', err);
  }

  // ── 2. Ensure indexes exist ────────────────────────────────────────────
  //
  // `createIndexes()` is idempotent. Declared indexes:
  //   Country: code (unique), slug (unique), isActive
  //   City:    { countryId, slug } (unique), countryId, isActive,
  //            center (2dsphere), { countryName, isActive, name }

  try {
    await Country.createIndexes();
    log('Country indexes ensured');
  } catch (err) {
    fail('Failed to create Country indexes', err);
  }

  try {
    await City.createIndexes();
    log('City indexes ensured');
  } catch (err) {
    fail('Failed to create City indexes', err);
  }

  // ── 3. Upsert countries ────────────────────────────────────────────────
  //
  // The map value carries the full parent record, not just the id --
  // the city loop needs the name and code too, so the country loop
  // stashes all three in one place. See "countryCode AND countryName
  // — WRITE-TIME DENORMALIZATION" in the file header.

  const countryByCode = new Map<string, ParentRecord>();

  for (const seed of COUNTRIES) {
    try {
      const id = await upsertCountry(seed);
      countryByCode.set(seed.code, {
        id,
        name: seed.name,
        code: seed.code,
      });
      log('Country upserted', {
        code: seed.code,
        slug: seed.slug,
        id: id.toString(),
      });
    } catch (err) {
      fail(`Failed to upsert country code=${seed.code}`, err);
    }
  }

  // ── 4. Upsert cities ───────────────────────────────────────────────────

  for (const seed of CITIES) {
    const parent = countryByCode.get(seed.countryCode);
    if (!parent) {
      fail(
        `City slug=${seed.slug} references unknown country code=${seed.countryCode}. ` +
          'This is a bug in the seed data — the country must be in the COUNTRIES array above.',
      );
    }
    try {
      const id = await upsertCity(seed, parent);
      log('City upserted', {
        slug: seed.slug,
        countryCode: parent.code,
        countryName: parent.name,
        id: id.toString(),
      });
    } catch (err) {
      fail(`Failed to upsert city slug=${seed.slug}`, err);
    }
  }

  // ── 5. Integrity check: platform default city must exist and be active ─
  //
  // `geoContext.ts` hard-fails at runtime if this city cannot be
  // resolved — the entire API returns 500 on every request. Catching
  // the same condition here turns a runtime outage into a seed-time
  // error with a clear message.

  const fallback = await City.findOne({
    slug: PLATFORM_DEFAULT_CITY_SLUG,
    isActive: true,
  })
    .select('_id name')
    .lean<{ _id: Types.ObjectId; name: string }>()
    .exec();

  if (!fallback) {
    fail(
      `Platform default city slug="${PLATFORM_DEFAULT_CITY_SLUG}" is missing ` +
        'or inactive after the seed. geoContext.ts will 500 on every request ' +
        'until this is resolved. Check the CITIES array above.',
    );
  }

  log('Integrity check passed', {
    defaultCitySlug: PLATFORM_DEFAULT_CITY_SLUG,
    defaultCityId: fallback._id.toString(),
    defaultCityName: fallback.name,
  });

  // ── 6. Cache staleness notice ──────────────────────────────────────────

  if (isRedisConfigured()) {
    warn(
      'Redis is configured — cached Country/City documents may be stale for ' +
        'up to GEO_CACHE_TTL_SECONDS (10 min). To force immediate propagation, ' +
        'flush the "bp:geo:*" key prefix from the Upstash console.',
    );
  }

  log('seed:geo complete', {
    countries: COUNTRIES.length,
    cities: CITIES.length,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Entrypoint (mirrors seed-admin.ts)
// ─────────────────────────────────────────────────────────────────────────────

(async () => {
  try {
    await main();
  } catch (err) {
    fail('Unexpected error during seed', err);
  } finally {
    try {
      await disconnectDatabase();
    } catch (err) {
      baseLogger.error({ err }, 'error disconnecting MongoDB');
    }
    process.exit(0);
  }
})();