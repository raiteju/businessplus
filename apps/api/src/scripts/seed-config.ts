/**
 * @businessplus/api — platform config seed (singleton)
 *
 * Creates the `platform_config` singleton document with launch-mode
 * defaults. Run once after a fresh database is provisioned, and again
 * any time you need to recover from an accidental deletion of the
 * singleton.
 *
 * IDEMPOTENT — CREATE-ONLY
 *
 *   If the singleton already exists, this script does nothing. It
 *   NEVER overwrites an existing config. Rationale:
 *
 *     - The singleton holds live runtime state. An admin who flipped
 *       to `monetized` yesterday must not have that decision silently
 *       reverted by a well-meaning teammate re-running `seed:config`.
 *
 *     - Mirrors the `seed-admin.ts` discipline — a seed script must
 *       never be a destructive-operation vector.
 *
 *   Uses `findOneAndUpdate` with `$setOnInsert` (upsert) as the atomic
 *   primitive: the insert only fires if the document does not already
 *   exist. Concurrent runs are safe — MongoDB's atomicity on the
 *   `_id: 'singleton'` key guarantees exactly one winner.
 *
 * SCHEMA DEFAULTS FILL THE FLAGS
 *
 *   The seed supplies only the REQUIRED fields (those with no default
 *   in the schema). The three platform-mode flags
 *   (`isQuoteRequestFree`, `subscriptionEnabled`, `creditSystemEnabled`)
 *   and the three feature flags (`enableOcrScan`,
 *   `enableGuestQuoteRequests`, `autoApproveProviders`) are left
 *   undefined, so the schema's own defaults apply.
 *
 *   This is deliberate. The model header documents that its defaults
 *   ARE the launch preset. Duplicating those values here would create
 *   two sources of truth — a schema-default change would silently
 *   diverge from a seed-default change. Letting the schema own the
 *   launch preset means one place to update.
 *
 *   If `PLATFORM_MODE_PRESETS` is ever exported from
 *   `@businessplus/shared-config` as a runtime map, the service layer
 *   (not this seed) is where it should be consulted. The seed's job is
 *   to establish a valid initial state, not to encode the mode
 *   machine.
 *
 * CHOOSING `defaultCitySlug` AND `defaultCurrency`
 *
 *   Dubai / AED for two reasons:
 *
 *     1. It matches the seed data — `seed-geo.ts` creates Dubai as an
 *        active city with `AED` as the country currency. The
 *        `defaultCitySlug` must resolve to a live city; if it doesn't,
 *        `geoContext` falls through further than it should.
 *
 *     2. It's the launch market. The first real customer request will
 *        originate from Dubai; having the fallback point there means
 *        the geo resolution chain has a sensible terminus.
 *
 *   If the launch market ever changes, this is the file to edit.
 *
 * DEPENDENCIES — RUN seed-geo FIRST
 *
 *   The `defaultCitySlug` references a `City` document by its slug.
 *   The seed verifies the referenced city exists before inserting the
 *   singleton; if it doesn't, the script exits with a message telling
 *   you to run `seed:geo` first. This is a soft check — the field is
 *   just a string, and MongoDB won't enforce the reference. But
 *   failing here beats shipping a config that points at a ghost city.
 *
 * Usage (from the repo root):
 *
 *   npm run seed:config --workspace=@businessplus/api
 *
 * Environment variables required:
 *   MONGODB_URI, MONGODB_DB_NAME — same as the API.
 *
 * Exit codes:
 *   0 — success (created, or already existed)
 *   1 — fatal error (DB failure, missing referenced city)
 */

import { connectDatabase, disconnectDatabase } from '../config/database';
import { env } from '../config/env';
import { DEFAULT_MATCHING_WEIGHTS } from '@businessplus/shared-config';
import { City } from '../shared/models/City.model';
import {
  PLATFORM_CONFIG_SINGLETON_ID,
  PlatformConfig,
} from '../shared/models/PlatformConfig.model';
import { baseLogger } from '../shared/middleware/requestContext';

// ─────────────────────────────────────────────────────────────────────────────
// Seed constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The city every geo-fallback resolves to when nothing else works.
 * Must match the slug of an active `City` document (from `seed-geo.ts`).
 */
const DEFAULT_CITY_SLUG = 'dubai';

/**
 * ISO 4217 currency code. Must match the country of `DEFAULT_CITY_SLUG`.
 * Uppercase — the schema uppercases it too, but writing it correctly
 * here means the log line shows the canonical form.
 */
const DEFAULT_CURRENCY = 'AED';

/**
 * What we tell customers to expect per item ("You will receive up to
 * N quotes"). Matches `MATCH_TARGET_SIZE` in the matching service.
 * If the matching target ever changes, update both — but they're
 * deliberately decoupled because they answer different questions
 * ("what should we advertise?" vs. "how many providers do we assign?").
 */
const EXPECTED_QUOTE_COUNT = 3;

/**
 * How long a lead stays active before auto-expiring. 72 hours is the
 * launch default — enough for a provider to notice the lead and
 * respond, short enough that stale assignments don't accumulate.
 */
const LEAD_EXPIRY_HOURS = 72;

/**
 * How long a submitted quotation remains valid by default. 14 days is
 * the launch default — matches typical service-marketplace norms and
 * gives the customer a bounded window to accept.
 */
const QUOTATION_VALIDITY_DAYS = 14;

// ─────────────────────────────────────────────────────────────────────────────
// Helpers (mirror seed-admin.ts / seed-catalog.ts)
// ─────────────────────────────────────────────────────────────────────────────

function log(message: string, data?: Record<string, unknown>): void {
  baseLogger.info(data ?? {}, message);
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
// Prerequisite lookups
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Confirm the referenced default city actually exists and is active.
 * Fails with an actionable message if not — pointing at `seed:geo` as
 * the fix.
 *
 * This is not a hard DB-level FK (MongoDB has none), just a smoke test
 * to catch the common first-run ordering mistake.
 */
async function assertDefaultCityExists(slug: string): Promise<void> {
  const city = await City.findOne({ slug, isActive: true })
    .select('_id')
    .lean<{ _id: unknown } | null>()
    .exec();

  if (!city) {
    fail(
      `City with slug '${slug}' not found or inactive. Run ` +
        '"npm run seed:geo" first — PlatformConfig.defaultCitySlug ' +
        'must reference a live city.',
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  log('seed:config starting', {
    env: env.NODE_ENV,
    db: env.MONGODB_DB_NAME,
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
  // PlatformConfig has no custom indexes, but `createIndexes()` is
  // still called for symmetry with the other seed scripts and so the
  // default `_id_` index is guaranteed to exist (it always does, but
  // the call is harmless).

  try {
    await PlatformConfig.createIndexes();
    log('PlatformConfig indexes ensured');
  } catch (err) {
    fail('Failed to create PlatformConfig indexes', err);
  }

  // ── 3. Verify the default city exists (seed-geo prerequisite) ──────────

  await assertDefaultCityExists(DEFAULT_CITY_SLUG);
  log('Default city verified', { slug: DEFAULT_CITY_SLUG });

  // ── 4. Upsert the singleton with $setOnInsert ─────────────────────────
  //
  // `$setOnInsert` means: only apply these values on insert. If the
  // document already exists, MongoDB's `findOneAndUpdate` with
  // `upsert: true` matches the existing row and — because there are no
  // update operators besides `$setOnInsert` — leaves it untouched.
  //
  // The return value tells us whether we inserted or matched. The
  // `includeResultMetadata: true` option (Mongoose 8) surfaces the
  // underlying driver result, which carries `lastErrorObject.updated
  // Existing` — the canonical "did we insert?" flag.

  let created = false;

  try {
    const result = await PlatformConfig.findOneAndUpdate(
      { _id: PLATFORM_CONFIG_SINGLETON_ID },
      {
        $setOnInsert: {
          _id: PLATFORM_CONFIG_SINGLETON_ID,
          platformMode: 'launch',
          defaultCitySlug: DEFAULT_CITY_SLUG,
          defaultCurrency: DEFAULT_CURRENCY,
          expectedQuoteCount: EXPECTED_QUOTE_COUNT,
          leadExpiryHours: LEAD_EXPIRY_HOURS,
          quotationValidityDays: QUOTATION_VALIDITY_DAYS,
          matchingWeights: DEFAULT_MATCHING_WEIGHTS,
          // ── Omitted intentionally ──
          //
          // The three platform-mode flags and three feature flags are
          // NOT set here. The schema's defaults fill them in with the
          // launch-mode preset. See the file header for why.
        },
      },
      {
        upsert: true,
        returnDocument: 'after',
        setDefaultsOnInsert: true,
        includeResultMetadata: true,
      },
    );

    // The driver's `lastErrorObject.updatedExisting` is `true` when
    // the upsert matched an existing row, `false` when it inserted.
    // See the comment block above for why this is the reliable signal.
    const metadata = (
      result as unknown as {
        lastErrorObject?: { updatedExisting?: boolean };
      }
    ).lastErrorObject;
    created = metadata?.updatedExisting === false;
  } catch (err) {
    fail('Failed to upsert PlatformConfig singleton', err);
  }

  // ── 5. Report ──────────────────────────────────────────────────────────

  if (created) {
    log('PlatformConfig singleton created', {
      mode: 'launch',
      defaultCitySlug: DEFAULT_CITY_SLUG,
      defaultCurrency: DEFAULT_CURRENCY,
    });
  } else {
    log('PlatformConfig singleton already exists — no changes applied', {
      _id: PLATFORM_CONFIG_SINGLETON_ID,
    });
  }

  log('seed:config complete');
}

// ─────────────────────────────────────────────────────────────────────────────
// Entrypoint (mirrors seed-admin.ts / seed-catalog.ts / seed-providers.ts)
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