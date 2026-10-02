/**
 * @businessplus/api -- backfill: city.countryCode + city.countryName
 *
 * One-shot migration that populates the `countryCode` and
 * `countryName` fields on every existing City document, reading both
 * values from each city's parent Country. Part of the "write-time
 * denormalization" slice -- see `City.model.ts` "countryCode AND
 * countryName -- WRITE-TIME DENORMALIZATION" for the full rationale.
 *
 * ---------------------------------------------------------------------
 * WHY THIS EXISTS
 * ---------------------------------------------------------------------
 *
 *   Both fields were added as WRITE-TIME denormalized columns after
 *   the `cities` collection already had rows. New rows are
 *   populated by `createCity` (see `admin-city.service.ts`), but
 *   pre-existing rows have no values. This script closes that gap.
 *
 *   The end state is: both fields become `required: true` on the
 *   schema (a separate follow-up slice, run after this backfill and
 *   after `createCity` has been deployed).
 *
 * ---------------------------------------------------------------------
 * THIS SCRIPT REPLACES backfill-city-country-codes.ts
 * ---------------------------------------------------------------------
 *
 *   An earlier version of this script (`backfill-city-country-codes.ts`)
 *   populated only `countryCode`. That script has been superseded --
 *   the name "codes" no longer describes the scope, and a script that
 *   handles one field today would need a rename tomorrow when a third
 *   denormalized column lands.
 *
 *   The old file is deleted as part of this slice. Its logic lives
 *   on here, extended for the second field.
 *
 * ---------------------------------------------------------------------
 * PER-FIELD PARTITION
 * ---------------------------------------------------------------------
 *
 *   A row is not "populated" or "unpopulated" -- each FIELD is
 *   independently populated or not. The partition logic reflects
 *   that:
 *
 *     For each City, build a `$set` containing the fields that are
 *     currently missing on THIS row. A row that already has
 *     `countryCode` from the earlier backfill run but not
 *     `countryName` contributes `{ $set: { countryName: ... } }` --
 *     it does NOT re-write `countryCode`.
 *
 *   This matters for the transition sequence. When this script runs
 *   against a database that was already processed by the earlier
 *   `backfill-city-country-codes.ts`, every row has `countryCode`
 *   and no `countryName`. A per-row (not per-field) partition would
 *   either re-write the code unnecessarily or, worse, skip the row
 *   entirely -- leaving `countryName` null and breaking the sort.
 *
 *   The per-field approach also makes the script trivially
 *   extensible: a future denormalized column adds one entry to the
 *   `buildSetForCity` helper and one entry to the verification
 *   loop. Nothing else changes.
 *
 * ---------------------------------------------------------------------
 * IDEMPOTENCE -- POPULATE MISSING ONLY, VERIFY EXISTING
 * ---------------------------------------------------------------------
 *
 *   Two phases:
 *
 *     PHASE 1 -- POPULATE
 *       For every City, set each missing field from the parent
 *       Country. Fields already present are untouched.
 *
 *     PHASE 2 -- VERIFY
 *       For every City that already has values, check that they
 *       match the parent Country's current values. A mismatch is
 *       logged as a WARN with the city id, name, field, stored
 *       value, and expected value.
 *
 *   Phase 1 makes the script idempotent: re-running it after a
 *   successful pass finds nothing to populate and exits cleanly.
 *
 *   Phase 2 exists because a mismatch would mean one of three
 *   things:
 *
 *     (a) `createCity` wrote a wrong value (a bug in the service).
 *     (b) Someone manually edited the document outside the service.
 *     (c) A country was renamed after the child city was created.
 *
 *   (a) and (b) are bugs. (c) is a KNOWN trade-off of write-time
 *   denormalization -- see `City.model.ts` "countryCode AND
 *   countryName -- WRITE-TIME DENORMALIZATION". A (c) mismatch is
 *   expected behavior, not a data integrity failure, and the
 *   remediation is "re-run this script after the rename".
 *
 *   Phase 2 does NOT auto-correct mismatches. Correcting them
 *   silently would hide (a) and (b) and leave the operator unaware
 *   that something went wrong upstream. The warning tells them
 *   where to look.
 *
 *   Note: since `Country.code` is IMMUTABLE, a `countryCode`
 *   mismatch can ONLY be (a) or (b) -- never (c). A `countryName`
 *   mismatch is usually (c). The warning message distinguishes
 *   these two cases in the log line so the operator knows which
 *   playbook to reach for.
 *
 * ---------------------------------------------------------------------
 * WHY A SINGLE JOIN QUERY, NOT N PER-ROW LOOKUPS
 * ---------------------------------------------------------------------
 *
 *   The script loads every City row in one query and every
 *   referenced parent Country in a second `$in` query, then does
 *   all the updates as a single `bulkWrite`.
 *
 *   Three round trips total, regardless of collection size:
 *
 *     1. `City.find({}).select(...)`             -- read all cities
 *     2. `Country.find({ _id: { $in: [...] } })` -- read all parents
 *     3. `City.bulkWrite([...])`                 -- write all updates
 *
 *   With a handful of rows today, a per-row approach would also
 *   work. But the script ships unchanged into production where the
 *   collection will eventually be hundreds or thousands of rows,
 *   and the batched shape is no more complex to write than the
 *   loop.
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
 *   corrupted. Both need investigation before the schema fields
 *   become `required: true`.
 *
 * ---------------------------------------------------------------------
 * RUNNING
 * ---------------------------------------------------------------------
 *
 *   From the repo root:
 *
 *     npx tsx --env-file=.env apps/api/src/scripts/backfill-city-country-fields.ts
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
 *     The write-time denormalization slice ships in this order:
 *
 *       1. `City.model.ts` declares the fields as optional.
 *       2. THIS SCRIPT populates existing rows.
 *       3. `admin-city.service.ts` sets the fields on new creates.
 *       4. `admin-city.repository.ts` sorts by the fields.
 *       5. (follow-up) `City.model.ts` flips to `required: true`.
 *
 *     Steps 1-4 ship as one commit. Step 5 is a separate slice run
 *     after production has been verified to write the fields on
 *     every new row.
 *
 *     This script (step 2) MUST run before step 4 is deployed. If
 *     the repository starts sorting by `countryName` while rows are
 *     still missing the field, Mongo treats those rows as null and
 *     sorts them to the FRONT of an ascending sort -- a visible
 *     "my cities disappeared to the top" symptom that is easy to
 *     misread as a bug in the sort.
 */

import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { env } from '../config/env';
import { City } from '../shared/models/City.model';
import { Country } from '../shared/models/Country.model';
import { baseLogger } from '../shared/middleware/requestContext';

// ---------------------------------------------------------------------
// Helpers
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

interface CityRow {
  readonly _id: Types.ObjectId;
  readonly name: string;
  readonly countryId: Types.ObjectId;
  readonly countryCode?: string | null;
  readonly countryName?: string | null;
}

interface CountryRow {
  readonly _id: Types.ObjectId;
  readonly code: string;
  readonly name: string;
}

/**
 * The parsed parent values for one city. Both fields are guaranteed
 * present -- the caller filters orphans out before constructing this.
 */
interface ParentValues {
  readonly code: string;
  readonly name: string;
}

// ---------------------------------------------------------------------
// Per-field helpers
// ---------------------------------------------------------------------

/**
 * Does the city have a non-empty value for the given field?
 *
 * A blank string is treated as missing -- the schema validators
 * reject an empty string on write, but a manual edit outside the
 * API (or a failed migration) could leave one behind. Treating it
 * as missing means the backfill will heal it.
 */
function hasValue(v: string | null | undefined): boolean {
  return v !== undefined && v !== null && v.length > 0;
}

/**
 * Build a `$set` containing only the fields that are currently
 * MISSING on the city. Returns `null` when nothing needs backfilling
 * -- the caller uses that to skip the row entirely from the bulk
 * write.
 *
 * See "PER-FIELD PARTITION" in the file header for the reasoning.
 */
function buildSetForCity(
  city: CityRow,
  parent: ParentValues,
): Record<string, string> | null {
  const set: Record<string, string> = {};

  if (!hasValue(city.countryCode)) {
    set.countryCode = parent.code;
  }
  if (!hasValue(city.countryName)) {
    set.countryName = parent.name;
  }

  return Object.keys(set).length > 0 ? set : null;
}

// ---------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------

async function main(): Promise<void> {
  const startedAt = Date.now();

  log('backfill:city-country-fields starting', {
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
  // The `country_name_active_name` index is declared on the schema in
  // this slice. `createIndexes()` is idempotent and adds the missing
  // index without touching the existing ones.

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
      .select({
        _id: 1,
        name: 1,
        countryId: 1,
        countryCode: 1,
        countryName: 1,
      })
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
      .select({ _id: 1, code: 1, name: 1 })
      .lean<CountryRow[]>()
      .exec();
  } catch (err) {
    fail('Failed to read parent Country collection', err);
  }

  const parentByCountryId = new Map<string, ParentValues>();
  for (const country of countries) {
    parentByCountryId.set(country._id.toString(), {
      code: country.code,
      name: country.name,
    });
  }

  log('Parent countries loaded', {
    distinct: distinctCountryIds.length,
    resolved: countries.length,
  });

  // ── 5. Partition ──────────────────────────────────────────────────────

  const toPopulate: {
    readonly city: CityRow;
    readonly set: Record<string, string>;
  }[] = [];
  const toVerify: {
    readonly city: CityRow;
    readonly parent: ParentValues;
  }[] = [];
  const orphans: CityRow[] = [];

  for (const city of cities) {
    const parent = parentByCountryId.get(city.countryId.toString());

    if (parent === undefined) {
      orphans.push(city);
      continue;
    }

    const set = buildSetForCity(city, parent);
    if (set !== null) {
      toPopulate.push({ city, set });
    } else {
      toVerify.push({ city, parent });
    }
  }

  // ── 6. Fail loudly on orphans ─────────────────────────────────────────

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
    toPopulate: toPopulate.length,
    toVerify: toVerify.length,
  });

  // ── 7. PHASE 1 -- Populate missing fields ─────────────────────────────

  if (toPopulate.length === 0) {
    log('PHASE 1: nothing to do -- every city has both fields.');
  } else {
    let codePopulated = 0;
    let namePopulated = 0;

    const operations = toPopulate.map(({ city, set }) => {
      if (set.countryCode !== undefined) codePopulated += 1;
      if (set.countryName !== undefined) namePopulated += 1;

      return {
        updateOne: {
          filter: { _id: city._id },
          update: { $set: set },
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
      rowsTouched: result.modifiedCount,
      matched: result.matchedCount,
      attempted: toPopulate.length,
      codePopulated,
      namePopulated,
    });
  }

  // ── 8. PHASE 2 -- Verify existing values match their parents ──────────

  const mismatches: {
    readonly city: CityRow;
    readonly field: 'countryCode' | 'countryName';
    readonly stored: string;
    readonly expected: string;
  }[] = [];

  for (const { city, parent } of toVerify) {
    // countryCode is compared against the parent's current code. Since
    // `Country.code` is IMMUTABLE, a mismatch here is always an
    // anomaly (bug in createCity or a manual edit).
    const storedCode = city.countryCode ?? '';
    if (storedCode !== parent.code) {
      mismatches.push({
        city,
        field: 'countryCode',
        stored: storedCode,
        expected: parent.code,
      });
    }

    // countryName is compared against the parent's current name. A
    // mismatch here is USUALLY a country rename -- expected behavior
    // of write-time denormalization, fixed by re-running this script.
    const storedName = city.countryName ?? '';
    if (storedName !== parent.name) {
      mismatches.push({
        city,
        field: 'countryName',
        stored: storedName,
        expected: parent.name,
      });
    }
  }

  if (mismatches.length === 0) {
    log('PHASE 2 complete: all stored values match their parents.');
  } else {
    const codeMismatchCount = mismatches.filter(
      (m) => m.field === 'countryCode',
    ).length;
    const nameMismatchCount = mismatches.filter(
      (m) => m.field === 'countryName',
    ).length;

    warn(
      `PHASE 2 found ${mismatches.length} mismatch(es). NOT ` +
        `auto-corrected -- inspect each below.`,
      {
        countryCodeMismatches: codeMismatchCount,
        countryNameMismatches: nameMismatchCount,
      },
    );

    for (const m of mismatches) {
      // Distinguish the two cases in the log message so the operator
      // knows which playbook applies.
      const hint =
        m.field === 'countryCode'
          ? '(countryCode is immutable on the parent -- this is a ' +
            'bug in createCity or a manual edit; investigate)'
          : '(countryName is editable on the parent -- this is ' +
            'usually a country rename; re-run this script to heal)';
      warn(
        `  - id=${m.city._id.toString()} name="${m.city.name}" ` +
          `field=${m.field} stored="${m.stored}" ` +
          `expected="${m.expected}" ${hint}`,
      );
    }
  }

  // ── 9. Summary ────────────────────────────────────────────────────────

  const elapsedMs = Date.now() - startedAt;
  log('backfill:city-country-fields complete', {
    elapsedMs,
    total: cities.length,
    populated: toPopulate.length,
    verified: toVerify.length,
    mismatched: mismatches.length,
    orphans: orphans.length,
  });
}

// ---------------------------------------------------------------------
// Entry point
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