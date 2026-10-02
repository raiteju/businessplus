/**
 * @businessplus/api -- backfill: city.countryCode
 *
 * One-shot migration that populates the `countryCode` field on every
 * existing City document, reading the value from each city's parent
 * Country. Part of the "countryCode denormalization" slice -- see
 * `City.model.ts` "countryCode -- WRITE-TIME DENORMALIZATION" for
 * the full rationale.
 *
 * ---------------------------------------------------------------------
 * WHY THIS EXISTS
 * ---------------------------------------------------------------------
 *
 *   `City.countryCode` was added as a WRITE-TIME denormalized field
 *   after the `cities` collection already had rows. New rows are
 *   populated by `createCity` (see `admin-city.service.ts`), but
 *   the pre-existing rows have no value. This script closes that
 *   gap.
 *
 *   The end state is: `countryCode` becomes a `required: true`
 *   schema field (a separate follow-up slice, run after this
 *   backfill and after `createCity` has been deployed).
 *
 * ---------------------------------------------------------------------
 * WHY THIS IS A SCRIPT, NOT A MIGRATION FRAMEWORK
 * ---------------------------------------------------------------------
 *
 *   The codebase does not use a migration framework. Every schema
 *   change so far has been handled by a one-shot script following
 *   the `seed-*.ts` conventions:
 *
 *     - Connect via `config/database.ts` (shared retry, structured
 *       logging, DB-name selection).
 *     - Log a start banner, per-item progress, and a summary.
 *     - Exit non-zero on fatal error so CI catches it.
 *     - Always disconnect in a `finally` block.
 *
 *   Adding a migration framework (migrate-mongo, umzug) is a real
 *   decision that affects every future schema change. It has not
 *   been made, and this single backfill does not justify making it.
 *   If the codebase accumulates a dozen such scripts, revisit.
 *
 * ---------------------------------------------------------------------
 * IDEMPOTENCE -- POPULATE MISSING ONLY, VERIFY EXISTING
 * ---------------------------------------------------------------------
 *
 *   The script runs in two phases:
 *
 *     PHASE 1 -- POPULATE
 *       For every City where `countryCode` is missing (null,
 *       undefined, or empty string), set it to the parent
 *       Country's `code`.
 *
 *     PHASE 2 -- VERIFY
 *       For every City that already has a `countryCode`, check
 *       that it matches the parent Country's current `code`. A
 *       mismatch is logged as a WARN with the city id, name, and
 *       both codes.
 *
 *   Phase 1 makes the script idempotent: re-running it after the
 *   first successful pass finds nothing to populate and exits
 *   cleanly.
 *
 *   Phase 2 exists because a mismatch would mean one of two things:
 *
 *     (a) `createCity` wrote a wrong value (a bug in the service).
 *     (b) Someone manually edited the document outside the service.
 *
 *   Both are worth knowing about. Since `Country.code` is IMMUTABLE
 *   (guarded by `COUNTRY_CODE_IMMUTABLE` in `admin-country.service.ts`),
 *   a legitimate `countryCode` can never go stale. So a mismatch is
 *   always an anomaly, never a race with a recent rename.
 *
 *   Phase 2 does NOT auto-correct mismatches. Correcting them silently
 *   would hide the underlying bug and leave the operator unaware that
 *   something went wrong upstream. The warning tells them where to
 *   look.
 *
 * ---------------------------------------------------------------------
 * WHY A SINGLE JOIN QUERY, NOT N PER-ROW LOOKUPS
 * ---------------------------------------------------------------------
 *
 *   The script loads every City row in one query and every referenced
 *   parent Country in a second `$in` query. Then it does all the
 *   updates as a single `bulkWrite`.
 *
 *   Three round trips total, regardless of collection size:
 *
 *     1. `City.find({}).select(...)`             -- read all cities
 *     2. `Country.find({ _id: { $in: [...] } })` -- read all parents
 *     3. `City.bulkWrite([...])`                 -- write all updates
 *
 *   With 7 rows today, a per-row approach would also work. But the
 *   script ships unchanged into production where the collection will
 *   eventually be hundreds or thousands of rows, and the batched
 *   shape is no more complex to write than the loop. Same discipline
 *   as `seed-city-catalog.ts`'s `bulkWrite` batching.
 *
 * ---------------------------------------------------------------------
 * FAIL-LOUD ON UNRESOLVED PARENTS
 * ---------------------------------------------------------------------
 *
 *   If a City's `countryId` does not resolve to a Country document,
 *   this script aborts with a non-zero exit code and a message that
 *   names the offending city.
 *
 *   The alternative -- skip the orphan row, log a warning, and
 *   continue -- was considered and rejected. Orphans indicate a
 *   data-integrity failure: either the Country row was deleted
 *   outside the API (no code path allows it), or the City row was
 *   corrupted. Both need investigation before the schema field
 *   becomes `required: true`. The read layer's `(unknown)` fallback
 *   (see `admin-city.repository.ts` `enrichWithCountry`) exists for
 *   browsing; the backfill exists for correctness.
 *
 * ---------------------------------------------------------------------
 * RUNNING
 * ---------------------------------------------------------------------
 *
 *   From the repo root:
 *
 *     npx tsx --env-file=.env apps/api/src/scripts/backfill-city-country-codes.ts
 *
 *   Or add an npm script:
 *
 *     npm run backfill:city-country-codes --workspace=@businessplus/api
 *
 *   Environment variables required:
 *     MONGODB_URI          -- same as the API
 *     MONGODB_DB_NAME      -- same as the API
 *
 *   Exit codes:
 *     0 -- success (including "nothing to do" on a second run)
 *     1 -- fatal error (DB connection, unresolved parent, write failure)
 *
 *   ---------------------------------------------------------------------
 *   ORDER OF OPERATIONS FOR THE FULL SLICE
 *   ---------------------------------------------------------------------
 *
 *     The countryCode denormalization slice ships in this order:
 *
 *       1. `City.model.ts` declares `countryCode` as optional.
 *       2. THIS SCRIPT populates existing rows.
 *       3. `admin-city.service.ts` sets the field on new creates.
 *       4. `admin-city.repository.ts` sorts by the field.
 *       5. (follow-up) `City.model.ts` flips to `required: true`.
 *
 *     Steps 1-4 ship as one commit. Step 5 is a separate slice run
 *     after production has been verified to write the field on every
 *     new row.
 *
 *     This script (step 2) MUST run before step 4 is deployed. If the
 *     repository starts sorting by `countryCode` while rows are still
 *     missing the field, Mongo treats those rows as null and sorts
 *     them to the END of the list -- a visible "my cities
 *     disappeared" symptom that is easy to misread as a bug in the
 *     sort.
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { env } from '../config/env';
import { City } from '../shared/models/City.model';
import { Country } from '../shared/models/Country.model';
import { baseLogger } from '../shared/middleware/requestContext';

// ---------------------------------------------------------------------
// Helpers (mirror seed-geo.ts, seed-pages.ts, and seed-city-catalog.ts)
// ---------------------------------------------------------------------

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

// ---------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------

/**
 * The projection this script reads from City. Narrower than the full
 * schema -- the backfill has no use for `center`, `serviceRadiusKm`,
 * `timezone`, or `isActive`, and pulling them into memory for a
 * collection-wide scan is waste.
 */
interface CityRow {
  readonly _id: Types.ObjectId;
  readonly name: string;
  readonly countryId: Types.ObjectId;
  readonly countryCode?: string | null;
}

/**
 * The projection this script reads from Country. Only `code` matters
 * for the backfill; the join is done purely by `_id`.
 */
interface CountryRow {
  readonly _id: Types.ObjectId;
  readonly code: string;
}

// ---------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------

async function main(): Promise<void> {
  const startedAt = Date.now();

  log('backfill:city-country-codes starting', {
    env: env.NODE_ENV,
    db: env.MONGODB_DB_NAME,
  });

  // ── 1. Connect ────────────────────────────────────────────────────────

  try {
    await connectDatabase();
    log('MongoDB connected');
  } catch (err) {
    fail('MongoDB connection failed', err);
  }

  // ── 2. Ensure indexes exist ───────────────────────────────────────────
  //
  // The `country_code_active_name` index is declared on the schema in
  // this slice. `createIndexes()` is idempotent and adds the missing
  // index without touching the existing ones. It is the same call the
  // seed scripts make.
  //
  // Running this here (rather than relying on the next `seed-geo`
  // run) means the admin list sort is indexed immediately after the
  // backfill completes -- not after some later seed.

  try {
    await City.createIndexes();
    log('City indexes ensured');
  } catch (err) {
    fail('Failed to create City indexes', err);
  }

  // ── 3. Load all cities ────────────────────────────────────────────────

  let cities: readonly CityRow[];
  try {
    cities = await City.find({})
      .select({ _id: 1, name: 1, countryId: 1, countryCode: 1 })
      .lean<CityRow[]>()
      .exec();
  } catch (err) {
    fail('Failed to read City collection', err);
  }

  log('Cities loaded', { count: cities.length });

  if (cities.length === 0) {
    log('No cities to process. Nothing to do.');
    return;
  }

  // ── 4. Load all parent countries in one query ─────────────────────────

  const distinctCountryIds = Array.from(
    new Set(cities.map((c) => c.countryId.toString())),
  ).map((s) => new Types.ObjectId(s));

  let countries: readonly CountryRow[];
  try {
    countries = await Country.find({ _id: { $in: distinctCountryIds } })
      .select({ _id: 1, code: 1 })
      .lean<CountryRow[]>()
      .exec();
  } catch (err) {
    fail('Failed to read parent Country collection', err);
  }

  const codeByCountryId = new Map<string, string>();
  for (const country of countries) {
    codeByCountryId.set(country._id.toString(), country.code);
  }

  log('Parent countries loaded', {
    distinct: distinctCountryIds.length,
    resolved: countries.length,
  });

  // ── 5. Partition cities into "needs code" vs "already has code" ───────

  const needsBackfill: CityRow[] = [];
  const hasCode: CityRow[] = [];
  const orphans: CityRow[] = [];

  for (const city of cities) {
    const parentCode = codeByCountryId.get(city.countryId.toString());

    if (parentCode === undefined) {
      orphans.push(city);
      continue;
    }

    if (
      city.countryCode === undefined ||
      city.countryCode === null ||
      city.countryCode.length === 0
    ) {
      needsBackfill.push(city);
    } else {
      hasCode.push(city);
    }
  }

  // ── 6. Fail loudly on orphans ─────────────────────────────────────────
  //
  // An orphan is a City whose `countryId` does not resolve to a
  // Country. This should be unreachable in a healthy database, but
  // the script treats it as a hard error -- see "FAIL-LOUD ON
  // UNRESOLVED PARENTS" in the file header.

  if (orphans.length > 0) {
    const orphanDetails = orphans
      .map(
        (o) =>
          `  - id=${o._id.toString()} name="${o.name}" countryId=${o.countryId.toString()}`,
      )
      .join('\n');
    fail(
      `Found ${orphans.length} city(ies) whose parent Country does not ` +
        `resolve. Refusing to backfill until the data is fixed:\n${orphanDetails}`,
    );
  }

  log('Partition complete', {
    needsBackfill: needsBackfill.length,
    alreadyHasCode: hasCode.length,
  });

  // ── 7. PHASE 1 -- Populate missing codes ──────────────────────────────

  if (needsBackfill.length === 0) {
    log(
      'PHASE 1: nothing to do -- every city already has a countryCode.',
    );
  } else {
    const operations = needsBackfill.map((city) => {
      // The parentCode lookup above already guaranteed this is
      // defined; the assertion here just satisfies the type system.
      const parentCode = codeByCountryId.get(city.countryId.toString());
      if (parentCode === undefined) {
        // Unreachable -- we filtered orphans out above. Kept as a
        // defensive guard so a future refactor that reorders the
        // checks cannot silently write undefined.
        fail(
          `Internal invariant violated: parentCode undefined for city ` +
            `id=${city._id.toString()} after orphan filter.`,
        );
      }
      return {
        updateOne: {
          filter: { _id: city._id },
          update: { $set: { countryCode: parentCode } },
        },
      };
    });

    let result;
    try {
      result = await City.bulkWrite(operations, { ordered: false });
    } catch (err) {
      fail('bulkWrite failed during PHASE 1 (populate)', err);
    }

    log('PHASE 1 complete', {
      updated: result.modifiedCount,
      matched: result.matchedCount,
      attempted: needsBackfill.length,
    });
  }

  // ── 8. PHASE 2 -- Verify existing codes match their parents ───────────

  const mismatches: {
    city: CityRow;
    expected: string;
    actual: string;
  }[] = [];

  for (const city of hasCode) {
    const parentCode = codeByCountryId.get(city.countryId.toString());
    if (parentCode === undefined) {
      // Filtered out earlier; unreachable.
      continue;
    }
    if (city.countryCode !== parentCode) {
      mismatches.push({
        city,
        expected: parentCode,
        actual: city.countryCode ?? '',
      });
    }
  }

  if (mismatches.length === 0) {
    log('PHASE 2 complete: all existing codes match their parents.');
  } else {
    warn(
      `PHASE 2 found ${mismatches.length} mismatch(es). These are NOT ` +
        `auto-corrected -- they indicate either a bug in createCity or ` +
        `a manual edit outside the service. Investigate before ` +
        `flipping the schema to required:`,
    );
    for (const m of mismatches) {
      warn(
        `  - id=${m.city._id.toString()} name="${m.city.name}" ` +
          `stored="${m.actual}" expected="${m.expected}"`,
      );
    }
  }

  // ── 9. Summary ────────────────────────────────────────────────────────

  const elapsedMs = Date.now() - startedAt;
  log('backfill:city-country-codes complete', {
    elapsedMs,
    total: cities.length,
    populated: needsBackfill.length,
    verified: hasCode.length,
    mismatched: mismatches.length,
    orphans: orphans.length,
  });
}

// ---------------------------------------------------------------------
// Entry point
//
// Wrapped so an unexpected throw exits non-zero with a clear message
// rather than an unhandled-rejection stack trace. CI pipelines read
// the exit code; a human reads the message.
// ---------------------------------------------------------------------

(async () => {
  try {
    await main();
  } catch (err) {
    fail('Unexpected error during backfill', err);
  } finally {
    try {
      await disconnectDatabase();
      log('[db] disconnected');
    } catch (err) {
      baseLogger.error({ err }, 'error disconnecting MongoDB');
    }
    process.exit(0);
  }
})();