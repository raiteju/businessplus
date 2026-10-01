/**
 * @businessplus/api -- country reference seed
 *
 * Seeds every ISO 3166-1 country from the canonical reference list
 * (`ISO_COUNTRIES` in `@businessplus/shared-config`) into the
 * `countries` collection.
 *
 * ---------------------------------------------------------------------
 * SEMANTICS -- INSERT-ONLY, NOT UPSERT-AND-OVERWRITE
 * ---------------------------------------------------------------------
 *
 *   This is the ONE major difference from `seed-geo.ts`. That script
 *   uses `$set` on every field because, as its header says,
 *   "countries and cities have no user-generated state; all fields
 *   are seed-controlled."
 *
 *   That was true before the Country CRUD slice shipped. It is NOT
 *   true anymore. As of the admin console's `/admin/countries`
 *   surface, an operator can edit `name`, `currency`, `slug`, and
 *   `isActive` on any country. Those are now user-generated state.
 *
 *   Therefore THIS script uses `$setOnInsert` for every field. The
 *   semantics are:
 *
 *     - A country NOT in the DB   -> inserted with seed defaults.
 *     - A country ALREADY in the DB -> left completely untouched.
 *
 *   A re-run cannot clobber an admin's edits. This is what makes the
 *   script safe to run indefinitely -- e.g. after pulling a branch
 *   that added a new country to `ISO_COUNTRIES`, or as part of a
 *   future CI/dev-bootstrap flow.
 *
 *   If a seed-data correction is ever needed (a wrong ISO name, a
 *   mis-cased slug), the correct path is a targeted migration, not a
 *   seed re-run. The seed is not a synchronizer.
 *
 * ---------------------------------------------------------------------
 * LAUNCH-MARKET ACTIVATION
 * ---------------------------------------------------------------------
 *
 *   Inserted rows are `isActive` based on the country code:
 *
 *     AE, US, NP  -> inserted as `isActive: true`
 *     everything else -> inserted as `isActive: false`
 *
 *   The three launch markets match `seed-geo.ts`'s existing
 *   `COUNTRIES` array. The other ~246 countries seed into the DB in
 *   an inactive state -- visible to admins in the picker, invisible
 *   to end users until an admin activates them via the console.
 *
 *   Because we use `$setOnInsert`, this default only applies on
 *   INSERT. If an admin later deactivates AE, a re-run of this seed
 *   does NOT reactivate it. The admin's decision sticks.
 *
 * ---------------------------------------------------------------------
 * CURRENCY COMPATIBILITY GATE
 * ---------------------------------------------------------------------
 *
 *   The `IsoCountry.currency` field is typed as `string` -- the full
 *   ISO 4217 surface (~180 codes), not the 38-code `CurrencyCode`
 *   union the pricing layer supports. See the file header of
 *   `packages/shared-config/src/iso-countries.ts` for the reasoning.
 *
 *   This script SKIPS any country whose currency is not in the
 *   `CurrencyCode` union at seed time. Skipped countries are counted
 *   and reported at the end. They are NOT inserted into the DB -- a
 *   country row with an unsupported currency would break the pricing
 *   layer the moment a customer tried to order anything, and there is
 *   no benefit to having it in the collection.
 *
 *   When a currency is added to the union (a future slice), the next
 *   seed run inserts every country that uses it. This is exactly the
 *   "add a market" workflow: extend the union, re-seed, activate the
 *   country via the console.
 *
 * ---------------------------------------------------------------------
 * INDEXES
 * ---------------------------------------------------------------------
 *
 *   Builds the `countries` collection indexes on first run via
 *   `Country.createIndexes()` -- matching `seed-geo.ts`. With
 *   `autoIndex: false` in production, the seed is the one place that
 *   materializes the declared indexes. `createIndexes()` is
 *   idempotent: safe to re-run.
 *
 *   Declared indexes on `Country` (from the model):
 *     - code     (unique)
 *     - slug     (unique)
 *     - isActive
 *
 * ---------------------------------------------------------------------
 * INTEGRITY CHECK
 * ---------------------------------------------------------------------
 *
 *   At the end, asserts that at least ONE active country exists in
 *   the collection. The platform's `geoContext.ts` requires a default
 *   city (which in turn requires an active country). A seed that
 *   somehow leaves the collection with zero active countries would
 *   take the API down on the very next request -- the check turns
 *   that into a clear seed-time error.
 *
 *   The check does NOT assert specific countries are active. An
 *   admin who intentionally deactivates a launch market (say AE) is
 *   making a legitimate choice; the check only verifies that the
 *   platform still has SOMETHING to fall back to.
 *
 * ---------------------------------------------------------------------
 * CACHE STALENESS
 * ---------------------------------------------------------------------
 *
 *   If Redis is configured, the same 10-minute staleness window that
 *   `seed-geo.ts` warns about applies here. Cached `countries`
 *   responses in Upstash (used by the public geo picker via
 *   `lib/geo.ts`'s `cache: 'force-cache'` and `revalidate: 3600`)
 *   will serve stale data until the TTL expires or the cache is
 *   explicitly invalidated.
 *
 *   In the normal admin flow, invalidation happens automatically:
 *   the Country Server Actions call `revalidateTag('geo', 'default')`
 *   on every successful mutation. But a SEED RUN does not go through
 *   the Server Actions -- it writes directly to Mongo. So a manual
 *   cache flush may be needed after running this script during
 *   development.
 *
 *   The script warns about this but does NOT attempt to invalidate
 *   the cache itself -- same posture as `seed-geo.ts`. See that
 *   script's header for the reasoning (unbounded key space, `KEYS`
 *   is heavy on Upstash REST).
 *
 * ---------------------------------------------------------------------
 * USAGE
 * ---------------------------------------------------------------------
 *
 *   From the repo root:
 *
 *     npm run seed:countries --workspace=@businessplus/api
 *
 *   Or via tsx directly:
 *
 *     npx tsx --env-file=.env apps/api/src/scripts/seed-countries.ts
 *
 *   The npm script must be added to `apps/api/package.json`:
 *
 *     "seed:countries": "tsx --env-file=../../.env src/scripts/seed-countries.ts"
 *
 *   If the script is missing from `package.json`, add it in the same
 *   PR as this file.
 *
 * ---------------------------------------------------------------------
 * ENVIRONMENT VARIABLES
 * ---------------------------------------------------------------------
 *
 *   MONGODB_URI      -- same as the API
 *   MONGODB_DB_NAME  -- same as the API
 *
 * ---------------------------------------------------------------------
 * EXIT CODES
 * ---------------------------------------------------------------------
 *
 *   0 -- success (all inserts complete; integrity check passed)
 *   1 -- fatal error (DB connection failure; integrity check failure)
 */

import { connectDatabase, disconnectDatabase } from '../config/database';
import { env } from '../config/env';
import { isRedisConfigured } from '../config/redis';
import { Country } from '../shared/models/Country.model';
import { baseLogger } from '../shared/middleware/requestContext';

import {
  ISO_COUNTRIES,
  SUPPORTED_CURRENCY_CODES,
} from '@businessplus/shared-config';

import type { CurrencyCode } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Country codes that seed as ACTIVE. Everything else seeds as
 * INACTIVE.
 *
 * These are the launch markets -- the same three countries seeded by
 * `seed-geo.ts`'s `COUNTRIES` array. Any future expansion market is
 * activated by an admin through the console; the seed does not
 * choose which markets are live.
 */
const LAUNCH_MARKET_CODES: ReadonlySet<string> = new Set([
  'AE', // United Arab Emirates
  'US', // United States
  'NP', // Nepal
]);

/**
 * Runtime set of every supported currency code. Built once from the
 * `SUPPORTED_CURRENCY_CODES` array exported by shared-config.
 *
 * Typed `Set<string>` rather than `Set<CurrencyCode>` so that
 * `set.has(isoCountry.currency)` compiles without a cast --
 * `isoCountry.currency` is a raw string. The membership test is the
 * compatibility gate; the cast to `CurrencyCode` happens only AFTER
 * the test passes (see `seedOneCountry`).
 */
const SUPPORTED_CURRENCIES: ReadonlySet<string> = new Set(
  SUPPORTED_CURRENCY_CODES,
);

// ─────────────────────────────────────────────────────────────────────────────
// Helpers (mirror seed-geo.ts)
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
// Upsert primitive
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Result of one country's seed attempt.
 *
 * Three outcomes, each counted separately at the end:
 *
 *   'inserted'          -- the country was not in the DB and was
 *                          inserted with seed defaults.
 *   'preserved'         -- the country was already in the DB and was
 *                          left untouched (`$setOnInsert` no-op).
 *   'skipped_currency'  -- the country's currency is not in the
 *                          `CurrencyCode` union. Not inserted.
 */
type SeedOutcome = 'inserted' | 'preserved' | 'skipped_currency';

/**
 * Seed one country, applying the currency gate and the launch-market
 * default.
 *
 * Uses `Country.updateOne({ code }, { $setOnInsert: {...} }, { upsert: true })`:
 *
 *   - `updateOne` with `upsert: true` inserts when the filter matches
 *     nothing, updates when it matches. It returns a result object
 *     with `upsertedCount` and `modifiedCount` counts -- we read
 *     `upsertedCount` to distinguish "inserted" from "preserved".
 *
 *   - `$setOnInsert` is a no-op on update. If the country already
 *     exists, nothing is written, `updatedAt` is not bumped, and the
 *     admin's edits are preserved. This is the entire point of the
 *     script's semantics (see the file header).
 *
 *   - We do NOT use `findOneAndUpdate` because we do not need the
 *     resulting document -- we already know the code (the filter
 *     key). `updateOne` is the cheaper primitive for a write whose
 *     outcome is a boolean.
 *
 * The `isActive` default is derived from the launch-market set and
 * applied ONLY on insert. A re-run against a DB where an admin has
 * toggled a launch market off will preserve that decision -- the
 * seed does not fight the admin.
 */
async function seedOneCountry(
  isoCountry: typeof ISO_COUNTRIES[number],
): Promise<SeedOutcome> {
  // Currency compatibility gate. A country whose currency is not in
  // the CurrencyCode union cannot be priced by the platform, so it
  // must not enter the DB. See the file header.
  if (!SUPPORTED_CURRENCIES.has(isoCountry.currency)) {
    return 'skipped_currency';
  }

  const isLaunchMarket = LAUNCH_MARKET_CODES.has(isoCountry.code);

  const result = await Country.updateOne(
    { code: isoCountry.code },
    {
      $setOnInsert: {
        code: isoCountry.code,
        name: isoCountry.name,
        // Safe cast: SUPPORTED_CURRENCIES.has() guarantees this
        // string is a member of the union. TypeScript cannot infer
        // that from a Set<string>.has() check, so the cast is
        // required -- but it is a narrowing, not a runtime assertion.
        currency: isoCountry.currency as CurrencyCode,
        slug: isoCountry.slug,
        isActive: isLaunchMarket,
      },
    },
    { upsert: true },
  );

  // `upsertedCount === 1` means the document did not exist and was
  // just created. `upsertedCount === 0` means the document existed
  // and was matched; `$setOnInsert` made no changes, so
  // `modifiedCount` is also 0. Either way, the row is now in the
  // correct state for the outcome we return.
  return result.upsertedCount > 0 ? 'inserted' : 'preserved';
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  log('seed:countries starting', {
    env: env.NODE_ENV,
    db: env.MONGODB_DB_NAME,
    redisConfigured: isRedisConfigured(),
    isoCountriesAvailable: ISO_COUNTRIES.length,
    supportedCurrencies: SUPPORTED_CURRENCY_CODES.length,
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
  // `createIndexes()` is idempotent -- adds missing indexes, does not
  // drop extras. Safer than `syncIndexes()` for repeated runs.

  try {
    await Country.createIndexes();
    log('Country indexes ensured');
  } catch (err) {
    fail('Failed to create Country indexes', err);
  }

  // ── 3. Seed every ISO country ──────────────────────────────────────────

  const inserted: string[] = [];
  const preserved: string[] = [];
  const skippedByCurrency: string[] = [];
  const failed: { code: string; err: unknown }[] = [];

  for (const isoCountry of ISO_COUNTRIES) {
    try {
      const outcome = await seedOneCountry(isoCountry);
      if (outcome === 'inserted') {
        inserted.push(isoCountry.code);
      } else if (outcome === 'preserved') {
        preserved.push(isoCountry.code);
      } else {
        skippedByCurrency.push(isoCountry.code);
      }
    } catch (err) {
      // A single country's upsert failing should not abort the whole
      // seed -- collect the failure, continue, and report at the end.
      // The most common cause is a transient network blip; a duplicate
      // key error should be impossible because the filter is `code`
      // and the model's `code` field is uniquely indexed.
      failed.push({ code: isoCountry.code, err });
      baseLogger.error(
        { err, code: isoCountry.code },
        'Country seed failed',
      );
    }
  }

  // ── 4. Report ──────────────────────────────────────────────────────────

  log('Country seed summary', {
    total: ISO_COUNTRIES.length,
    inserted: inserted.length,
    preserved: preserved.length,
    skippedByCurrency: skippedByCurrency.length,
    failed: failed.length,
  });

  if (inserted.length > 0) {
    log('Inserted countries', { codes: inserted.join(', ') });
  }

  if (skippedByCurrency.length > 0) {
    // Not an error. The skipped countries can be enabled later by
    // extending the CurrencyCode union (a separate slice) and
    // re-running the seed. Report the codes so a reader knows why
    // the DB has fewer rows than the reference list has entries.
    warn(
      'Some countries skipped -- their currency is not in the ' +
        'CurrencyCode union. Extend the union and re-seed to include ' +
        'them.',
      {
        count: skippedByCurrency.length,
        codes: skippedByCurrency.join(', '),
      },
    );
  }

  if (failed.length > 0) {
    fail(
      `Country seed aborted: ${failed.length} upsert(s) failed. See the ` +
        'error logs above for details.',
    );
  }

  // ── 5. Integrity check: at least one active country exists ─────────────
  //
  // The platform's geoContext requires at least one active country
  // (via at least one active default city). A seed that leaves the
  // collection empty of active rows would take the API down on the
  // next request. The check does not assert SPECIFIC countries are
  // active -- an admin who intentionally deactivates a launch market
  // is making a legitimate choice. It only verifies the platform
  // still has SOMETHING to fall back to.

  const activeCount = await Country.countDocuments({ isActive: true });
  if (activeCount === 0) {
    fail(
      'No active countries after seed. The platform cannot operate ' +
        'without at least one active market. Check the LAUNCH_MARKET_CODES ' +
        'set in this script and any recent admin edits.',
    );
  }
  log('Integrity check passed', { activeCountryCount: activeCount });

  // ── 6. Cache staleness notice ──────────────────────────────────────────

  if (isRedisConfigured()) {
    warn(
      'Redis is configured -- cached Country responses may be stale ' +
        'for up to GEO_CACHE_TTL_SECONDS (10 min) AND any Next.js-cached ' +
        'geo responses (cache: force-cache, revalidate: 3600 in lib/geo.ts) ' +
        'will remain stale until their own TTL expires. This seed writes ' +
        'directly to MongoDB and does NOT go through the Server Actions, ' +
        'so revalidateTag(\'geo\', \'default\') is not called. To force ' +
        'immediate propagation during development, flush the "bp:geo:*" ' +
        'prefix in the Upstash console AND hard-refresh the browser.',
    );
  }

  log('seed:countries complete');
}

// ─────────────────────────────────────────────────────────────────────────────
// Entrypoint (mirrors seed-geo.ts)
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