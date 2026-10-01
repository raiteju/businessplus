/**
 * @businessplus/api -- city catalog seed
 *
 * Seeds the `city_catalog` collection from the GeoNames
 * `cities15000.txt` dump -- the GeoNames corpus of ~34,000 places
 * worldwide (population >= 15,000, plus capitals and administrative
 * seats regardless of population). The collection is REFERENCE
 * DATA, not operational data: it is the searchable candidate pool
 * an admin draws from when adopting a new market, NEVER a list of
 * markets the platform operates in.
 *
 * ---------------------------------------------------------------------
 * SEED-GEO vs. SEED-CATALOG vs. THIS SCRIPT
 * ---------------------------------------------------------------------
 *
 *   The three seed scripts follow the SAME upsert-based discipline
 *   (mirroring seed-geo.ts, not seed-admin.ts), but differ in
 *   scale and source:
 *
 *     seed-admin    -- tiny, inlined data, skip-if-exists
 *     seed-geo      -- small, inlined data, upsert by (country, slug)
 *     seed-catalog  -- small, inlined data, upsert by slug
 *     THIS SCRIPT   -- LARGE (~34k rows), EXTERNAL file, upsert by geonameId
 *
 *   The new axis is the external file. The dump lives at
 *   `apps/api/data/cities15000.txt`, is gitignored, and must be
 *   downloaded manually per `apps/api/data/README.md` before the
 *   first run. The script FAILS LOUDLY if the file is missing
 *   rather than silently skipping -- a silent skip would leave the
 *   catalog empty and the picker broken with no obvious cause.
 *
 * ---------------------------------------------------------------------
 * THE GEONAMES FORMAT -- TAB-SEPARATED, 19 COLUMNS
 * ---------------------------------------------------------------------
 *
 *   Each line of `cities15000.txt` has 19 tab-separated columns.
 *   Column indices this script reads (0-indexed):
 *
 *     0   geonameId         (integer, unique, the upsert key)
 *     1   name              (UTF-8 display name)
 *     2   asciiName         (ASCII-normalized, search-only)
 *     3   alternateNames    (SKIPPED -- see "WHY NO ALTERNATE NAMES")
 *     4   latitude          (decimal degrees)
 *     5   longitude         (decimal degrees)
 *     6   featureClass      ('P' for populated place)
 *     7   featureCode       ('PPL', 'PPLA', 'PPLA2', etc.)
 *     8   countryCode       (ISO 3166-1 alpha-2, uppercase)
 *     9   cc2               (alternate country code, IGNORED)
 *     10  admin1Code        (region / state / province code)
 *     11  admin2Code        (IGNORED -- sub-region, not exposed)
 *     12  admin3Code        (IGNORED)
 *     13  admin4Code        (IGNORED)
 *     14  population        (integer or empty)
 *     15  elevation         (IGNORED)
 *     16  dem               (IGNORED)
 *     17  timezone          (IANA identifier or empty)
 *     18  modificationDate  (IGNORED)
 *
 *   Example line (Andorra la Vella):
 *
 *     3040051<TAB>les Escaldes<TAB>les Escaldes<TAB><TAB>42.50729<TAB>1.53414<TAB>P<TAB>PPLA<TAB>AD<TAB><TAB>08<TAB><TAB><TAB><TAB>15853<TAB><TAB>1308<TAB>Europe/Andorra<TAB>2010-06-08
 *
 * ---------------------------------------------------------------------
 * THE COORDINATE SWAP -- THE #1 BUG THIS SCRIPT MUST AVOID
 * ---------------------------------------------------------------------
 *
 *   GeoNames stores LATITUDE first (column 4), LONGITUDE second
 *   (column 5). GeoJSON -- and every model, wire type, and form in
 *   this codebase -- uses the OPPOSITE order: [longitude, latitude].
 *
 *   The swap happens EXACTLY ONCE, in `parseLine` below. Every
 *   downstream consumer sees the correct [lng, lat] order.
 *
 *   Getting this wrong silently puts every city in the ocean and
 *   produces nonsense distance results with no visible symptom. The
 *   sanity check at the end of the seed (`SANITY_CHECKS`) catches
 *   it: each entry declares a bounding box the city must fall
 *   inside, and a swapped tuple lands ~30 degrees outside it.
 *
 * ---------------------------------------------------------------------
 * WHY THE SANITY CHECK USES A BOUNDING BOX, NOT EXACT COORDINATES
 * ---------------------------------------------------------------------
 *
 *   An earlier revision of this script compared each sanity-check
 *   city's coordinates against a single hardcoded [lng, lat] pair
 *   with a tight epsilon. That design was WRONG for two reasons:
 *
 *     1. GeoNames ships MULTIPLE rows with the same name in the
 *        same country. "Dubai" in AE is the main city plus a
 *        handful of sub-localities; "Springfield" in the US is
 *        dozens of cities. A `findOne` without a sort returns
 *        whichever row the index hits first -- NOT necessarily the
 *        primary city, and NOT necessarily the same row across
 *        re-seeds or GeoNames releases.
 *
 *     2. GeoNames updates coordinates between releases. A city
 *        centroid can shift by a few kilometers between dumps
 *        (a municipality annexes a suburb, a boundary is
 *        corrected, a geocoder bug is fixed). Exact-match
 *        comparisons turn those into seed failures with no
 *        actionable cause.
 *
 *   The bounding box catches what the check is actually FOR -- the
 *   coordinate-order swap, which produces a ~30-degree error -- while
 *   tolerating the sub-locality ambiguity and centroid drift that
 *   are normal properties of the data.
 *
 *   The check ALSO sorts by population descending, so when a city
 *   name is ambiguous it examines the MOST POPULOUS match -- the
 *   primary city in every realistic case.
 *
 * ---------------------------------------------------------------------
 * WHY NO ALTERNATE NAMES
 * ---------------------------------------------------------------------
 *
 *   GeoNames ships column 3 (`alternateNames`) containing dozens of
 *   translations, historical names, and colloquial spellings per
 *   row. It is useful for search -- a Greek user searching "Athens"
 *   should find Αθήνα.
 *
 *   We DO NOT store it in v1. See the CityCatalog model header
 *   "WHY alternateNames IS NOT STORED" for the full reasoning.
 *   Short version: it grows the collection from ~8 MB to ~30+ MB,
 *   drags an array into every search query, and the 95% case is
 *   name-based search in the operator's own language.
 *
 *   Adding it later is a schema addition + re-run of this script.
 *   Zero risk -- the upsert-by-geonameId handles it idempotently.
 *
 * ---------------------------------------------------------------------
 * WHY admin1Name IS DENORMALIZED FOR US ONLY (v1)
 * ---------------------------------------------------------------------
 *
 *   GeoNames ships `admin1Code` (e.g. 'CA', 'NY') but NOT the
 *   human-readable region name. The name lives in a SEPARATE dump
 *   (`admin1CodesASCII.txt`) that we have not adopted.
 *
 *   The correct long-term solution is: download that second dump,
 *   load it into a `admin1_names` collection at seed time, and join.
 *   That is a future slice -- it adds a second file to manage and a
 *   second collection to sync.
 *
 *   For v1, this script ships a small INLINE map covering US states
 *   ONLY -- 51 entries (50 states + DC) whose codes are defined by
 *   ISO 3166-2:US and are 100% verifiable without cross-checking the
 *   dump. Every other country's `admin1Name` is `null` in v1.
 *
 *   Why US specifically: New York City is a launch market, US is our
 *   largest English-language market, and the state codes are the one
 *   set I can ship without guessing at GeoNames' internal coding
 *   scheme for other countries.
 *
 *   The picker falls back gracefully: when `admin1Name` is null, it
 *   renders just the `admin1Code` (or nothing if that's null too).
 *   "Kathmandu (BA)" reads acceptably; the improved version reads
 *   "Kathmandu (Bagmati)". Both work; the second waits for the
 *   second dump.
 *
 * ---------------------------------------------------------------------
 * WHY WE LOAD ALL COUNTRIES, NOT JUST ENABLED ONES
 * ---------------------------------------------------------------------
 *
 *   An alternative design would filter the dump to countries whose
 *   Country row is currently active, shrinking the collection to a
 *   handful of launch markets.
 *
 *   We deliberately do NOT filter. Reasons:
 *
 *     1. Enabling a new country tomorrow should not require
 *        re-seeding the catalog. If Germany's cities are already
 *        present, enabling DE is a one-click operation.
 *
 *     2. The full catalog is bounded at ~34,000 rows. Mongo
 *        handles that trivially. Filtering to save 20 MB of
 *        storage is a false economy.
 *
 *     3. The picker scopes searches by `countryCode`, so an
 *        admin searching Nepal never sees Indian rows -- the
 *        presence of other countries' data costs nothing at
 *        query time.
 *
 * ---------------------------------------------------------------------
 * WHY WE DO NOT DELETE ON RE-SEED
 * ---------------------------------------------------------------------
 *
 *   When GeoNames drops a place from a newer dump (rare but
 *   possible), or when a row is removed for any reason, we do NOT
 *   delete it from `city_catalog`.
 *
 *   Reason: an adopted City document may still reference it via
 *   `catalogRef`. The catalog row is the historical provenance of
 *   an operational market; deleting it would orphan that reference
 *   and lose the data lineage.
 *
 *   Orphan catalog rows are harmless: they simply don't appear in
 *   picker searches, because the picker's default query sorts by
 *   population descending and any place GeoNames removed is by
 *   definition absent from the next seed.
 *
 * ---------------------------------------------------------------------
 * USAGE
 * ---------------------------------------------------------------------
 *
 *   From the repo root:
 *
 *     npx tsx --env-file=.env apps/api/src/scripts/seed-city-catalog.ts
 *
 *   Requires `apps/api/data/cities15000.txt` to be present. See
 *   `apps/api/data/README.md` for the download command.
 *
 *   Environment variables required:
 *     MONGODB_URI          -- same as the API
 *     MONGODB_DB_NAME      -- same as the API
 *
 *   Exit codes:
 *     0 -- success, all rows upserted
 *     1 -- fatal error (missing dump, DB failure, parse failure
 *          rate exceeded, bounding-box sanity check failed)
 *
 * ---------------------------------------------------------------------
 * IDEMPOTENCE
 * ---------------------------------------------------------------------
 *
 *   `bulkWrite` uses `updateOne` with `upsert: true` keyed on
 *   `geonameId`. Running this script multiple times against the
 *   same dump produces the same collection state. Running it
 *   against a NEWER dump updates changed rows in place and inserts
 *   rows that are new. It NEVER touches the `cities` collection
 *   (the adopted markets) -- see the CityCatalog model header
 *   "THE COLLECTION IS RE-SEEDABLE; ADOPTED MARKETS ARE NOT".
 */

import fs from 'node:fs';
import path from 'node:path';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { env } from '../config/env';
import { CityCatalog } from '../shared/models/CityCatalog.model';
import { baseLogger } from '../shared/middleware/requestContext';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The dump filename inside `apps/api/data/`. Resolved at run time by
 * `resolveDumpPath()` below, which tries multiple candidate parent
 * directories to support both "run from repo root" (the documented
 * pattern) and "run from apps/api workspace root" (if someone adds
 * a `seed:city-catalog` npm script).
 */
const DUMP_FILENAME = 'cities15000.txt';

/**
 * Number of upsert operations per `bulkWrite` call. 1000 balances
 * round-trip overhead against per-batch memory: at ~1 KB per
 * document, one batch peaks at ~1 MB, well below any driver limit.
 * Mongo's hard cap on a single `bulkWrite` is driver-dependent and
 * far above 1000.
 */
const BATCH_SIZE = 1000;

/**
 * Minimum number of parsed rows below which we treat the dump as
 * suspect and abort. The current dump ships ~34,000 rows; a healthy
 * parse will be well above this. If the count falls below, either
 * the download was truncated or the parse is dropping rows.
 *
 * This is a sanity floor, not a validation of correctness. It
 * catches the "everything failed to parse" case (mis-encoded file,
 * wrong delimiter) without being brittle to GeoNames adding or
 * removing a few thousand rows between releases.
 */
const MIN_EXPECTED_ROWS = 10_000;

/**
 * Maximum acceptable fraction of unparseable lines. The GeoNames
 * dump is community-maintained and occasionally contains a
 * malformed row; dropping a single line is not a reason to abort a
 * 34,000-row seed. But a spike above 1% indicates a systematic
 * problem (encoding, wrong file, partial download) and must fail.
 */
const MAX_PARSE_FAILURE_RATE = 0.01;

/**
 * US state / district codes -> human-readable names.
 *
 * Coverage is intentionally US-only for v1. See the file header
 * "WHY admin1Name IS DENORMALIZED FOR US ONLY (v1)" for the full
 * reasoning. Other countries get `admin1Name: null` and the picker
 * falls back to rendering just the code.
 *
 * Keyed by `${countryCode}:${admin1Code}` so a future expansion to
 * other countries is a matter of adding keys, not restructuring
 * the map.
 */
const ADMIN1_NAMES: ReadonlyMap<string, string> = new Map([
  ['US:AL', 'Alabama'],
  ['US:AK', 'Alaska'],
  ['US:AZ', 'Arizona'],
  ['US:AR', 'Arkansas'],
  ['US:CA', 'California'],
  ['US:CO', 'Colorado'],
  ['US:CT', 'Connecticut'],
  ['US:DE', 'Delaware'],
  ['US:DC', 'District of Columbia'],
  ['US:FL', 'Florida'],
  ['US:GA', 'Georgia'],
  ['US:HI', 'Hawaii'],
  ['US:ID', 'Idaho'],
  ['US:IL', 'Illinois'],
  ['US:IN', 'Indiana'],
  ['US:IA', 'Iowa'],
  ['US:KS', 'Kansas'],
  ['US:KY', 'Kentucky'],
  ['US:LA', 'Louisiana'],
  ['US:ME', 'Maine'],
  ['US:MD', 'Maryland'],
  ['US:MA', 'Massachusetts'],
  ['US:MI', 'Michigan'],
  ['US:MN', 'Minnesota'],
  ['US:MS', 'Mississippi'],
  ['US:MO', 'Missouri'],
  ['US:MT', 'Montana'],
  ['US:NE', 'Nebraska'],
  ['US:NV', 'Nevada'],
  ['US:NH', 'New Hampshire'],
  ['US:NJ', 'New Jersey'],
  ['US:NM', 'New Mexico'],
  ['US:NY', 'New York'],
  ['US:NC', 'North Carolina'],
  ['US:ND', 'North Dakota'],
  ['US:OH', 'Ohio'],
  ['US:OK', 'Oklahoma'],
  ['US:OR', 'Oregon'],
  ['US:PA', 'Pennsylvania'],
  ['US:RI', 'Rhode Island'],
  ['US:SC', 'South Carolina'],
  ['US:SD', 'South Dakota'],
  ['US:TN', 'Tennessee'],
  ['US:TX', 'Texas'],
  ['US:UT', 'Utah'],
  ['US:VT', 'Vermont'],
  ['US:VA', 'Virginia'],
  ['US:WA', 'Washington'],
  ['US:WV', 'West Virginia'],
  ['US:WI', 'Wisconsin'],
  ['US:WY', 'Wyoming'],
]);

/**
 * Sanity check cities, each with a bounding box. The seed verifies
 * that the most-populous catalog row matching `(name, countryCode)`
 * falls inside its box.
 *
 * The boxes are ~2 degrees on a side (roughly 200 km) -- wide enough
 * to tolerate GeoNames centroid drift between releases and to accept
 * any plausible sub-locality GeoNames might return for an ambiguous
 * name; tight enough that the coordinate-order swap (which produces
 * a ~30-degree error) fails every single one.
 *
 * See the file header "WHY THE SANITY CHECK USES A BOUNDING BOX,
 * NOT EXACT COORDINATES" for the full reasoning.
 *
 * Bounds are inclusive. Longitude ranges are given as [min, max];
 * for Western-hemisphere cities (e.g. NYC) `lngMin` is the more
 * negative value.
 */
const SANITY_CHECKS: readonly {
  readonly name: string;
  readonly countryCode: string;
  readonly lngMin: number;
  readonly lngMax: number;
  readonly latMin: number;
  readonly latMax: number;
}[] = [
  // Dubai -- United Arab Emirates. Real coordinates ~[55.3, 25.2].
  // A swap would give [25.2, 55.3], latitude 55.3 > 26, FAILS.
  {
    name: 'Dubai',
    countryCode: 'AE',
    lngMin: 54,
    lngMax: 57,
    latMin: 24,
    latMax: 26.5,
  },
  // Kathmandu -- Nepal. Real coordinates ~[85.3, 27.7].
  // A swap would give [27.7, 85.3], latitude 85.3 > 29, FAILS.
  {
    name: 'Kathmandu',
    countryCode: 'NP',
    lngMin: 84,
    lngMax: 87,
    latMin: 26,
    latMax: 29,
  },
  // New York City -- United States. Real coordinates ~[-74.0, 40.7].
  // A swap would give [40.7, -74.0], longitude 40.7 > -72, FAILS.
  {
    name: 'New York City',
    countryCode: 'US',
    lngMin: -76,
    lngMax: -72,
    latMin: 39.5,
    latMax: 42,
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// Helpers (mirror seed-geo.ts and seed-catalog.ts)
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
// Dump path resolution
//
// Two supported invocation styles produce two different CWDs:
//
//   npx tsx --env-file=.env apps/api/src/scripts/seed-city-catalog.ts
//     (from repo root -- CWD = businessplus/)
//
//   npm run seed:city-catalog --workspace=@businessplus/api
//     (from workspace -- CWD = apps/api/)
//
// Rather than guess, we try both candidates and pick the first that
// exists. The error message lists ALL attempted paths so a reader
// who hits the failure knows exactly where the file is expected.
// ─────────────────────────────────────────────────────────────────────────────

function resolveDumpPath(): string {
  const candidates = [
    path.join(process.cwd(), 'apps', 'api', 'data', DUMP_FILENAME),
    path.join(process.cwd(), 'data', DUMP_FILENAME),
    path.join(process.cwd(), '..', '..', 'data', DUMP_FILENAME),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  fail(
    `GeoNames dump "${DUMP_FILENAME}" not found. Tried:\n` +
      candidates.map((p) => `  - ${p}`).join('\n') +
      '\n\nDownload it first. See apps/api/data/README.md for the exact command.',
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Line parser
//
// Parses one line of the GeoNames dump into the shape CityCatalog
// expects. Returns null on any malformed row -- the caller counts
// failures and enforces MAX_PARSE_FAILURE_RATE.
//
// CRITICAL: latitude is column 4, longitude is column 5, and the
// OUTPUT tuple is [longitude, latitude]. See the file header "THE
// COORDINATE SWAP" for why this is the single most important line
// in the script.
// ─────────────────────────────────────────────────────────────────────────────

interface ParsedRow {
  readonly geonameId: number;
  readonly name: string;
  readonly asciiName: string;
  readonly countryCode: string;
  readonly admin1Code: string | null;
  readonly admin1Name: string | null;
  readonly center: {
    readonly type: 'Point';
    readonly coordinates: readonly [number, number];
  };
  readonly timezone: string | null;
  readonly population: number | null;
}

function parseLine(line: string): ParsedRow | null {
  // The dump uses `\t` as its delimiter. Anything else is malformed.
  const cols = line.split('\t');
  if (cols.length < 18) {
    return null;
  }

  const rawGeonameId = cols[0];
  const rawName = cols[1];
  const rawAsciiName = cols[2];
  const rawLat = cols[4];
  const rawLng = cols[5];
  const rawCountryCode = cols[8];
  const rawAdmin1Code = cols[10];
  const rawPopulation = cols[14];
  const rawTimezone = cols[17];

  if (
    rawGeonameId === undefined ||
    rawName === undefined ||
    rawAsciiName === undefined ||
    rawLat === undefined ||
    rawLng === undefined ||
    rawCountryCode === undefined
  ) {
    return null;
  }

  const geonameId = Number.parseInt(rawGeonameId, 10);
  if (!Number.isInteger(geonameId) || geonameId <= 0) {
    return null;
  }

  const name = rawName.trim();
  if (name.length === 0) {
    return null;
  }

  const asciiName =
    rawAsciiName.trim().length > 0 ? rawAsciiName.trim() : name;

  const lat = Number.parseFloat(rawLat);
  const lng = Number.parseFloat(rawLng);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }

  const countryCode = rawCountryCode.trim().toUpperCase();
  if (countryCode.length !== 2) {
    return null;
  }

  const admin1Code =
    rawAdmin1Code !== undefined && rawAdmin1Code.trim().length > 0
      ? rawAdmin1Code.trim()
      : null;

  const admin1Name =
    admin1Code !== null
      ? ADMIN1_NAMES.get(`${countryCode}:${admin1Code}`) ?? null
      : null;

  const population =
    rawPopulation !== undefined && rawPopulation.trim().length > 0
      ? Number.parseInt(rawPopulation, 10)
      : null;
  const sanitizedPopulation =
    population !== null && Number.isInteger(population) && population >= 0
      ? population
      : null;

  const timezone =
    rawTimezone !== undefined && rawTimezone.trim().length > 0
      ? rawTimezone.trim()
      : null;

  return {
    geonameId,
    name,
    asciiName,
    countryCode,
    admin1Code,
    admin1Name,
    // THE SWAP: GeoNames col[4]=lat, col[5]=lng; our tuple is [lng, lat].
    center: { type: 'Point', coordinates: [lng, lat] },
    timezone,
    population: sanitizedPopulation,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// File reader
//
// Reads the whole file into memory. At ~8.5 MB this is trivially
// fine; streaming would only earn its keep above ~100 MB.
//
// Handles both Unix (`\n`) and Windows (`\r\n`) line endings by
// splitting on `\n` and trimming trailing `\r` per line.
// ─────────────────────────────────────────────────────────────────────────────

function readDumpLines(dumpPath: string): string[] {
  const content = fs.readFileSync(dumpPath, 'utf-8');
  const rawLines = content.split('\n');

  // Drop trailing empty line produced by a file ending in `\n`, and
  // strip `\r` from any Windows-style line ending.
  const lines: string[] = [];
  for (const raw of rawLines) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line.length > 0) {
      lines.push(line);
    }
  }
  return lines;
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  log('seed:city-catalog starting', {
    env: env.NODE_ENV,
    db: env.MONGODB_DB_NAME,
  });

  // ── 1. Resolve the dump path before touching the DB ────────────────────
  //
  // Failing on a missing file BEFORE opening a DB connection means a
  // developer who forgot the download gets a clear error message
  // without leaving an open connection behind.

  const dumpPath = resolveDumpPath();
  log('GeoNames dump resolved', { path: dumpPath });

  // ── 2. Read + parse the dump ───────────────────────────────────────────

  let lines: string[];
  try {
    lines = readDumpLines(dumpPath);
  } catch (err) {
    fail(`Failed to read "${dumpPath}"`, err);
  }

  log('Dump read', { lines: lines.length });

  const parsed: ParsedRow[] = [];
  const seenGeonameIds = new Set<number>();
  let parseFailures = 0;
  let duplicateGeonameIds = 0;

  for (const line of lines) {
    const row = parseLine(line);
    if (row === null) {
      parseFailures += 1;
      continue;
    }

    // The geonameId index is unique. If the dump ever contained a
    // duplicate (should not happen -- geonameId is a primary key in
    // GeoNames), bulkWrite with upsert would silently collapse the
    // two rows into one. Deduplicating here makes the count honest
    // and surfaces the anomaly in the log.
    if (seenGeonameIds.has(row.geonameId)) {
      duplicateGeonameIds += 1;
      continue;
    }
    seenGeonameIds.add(row.geonameId);
    parsed.push(row);
  }

  const totalAttempted = lines.length;
  const failureRate = totalAttempted > 0 ? parseFailures / totalAttempted : 0;

  log('Parse complete', {
    parsed: parsed.length,
    parseFailures,
    duplicateGeonameIds,
    failureRate: Number(failureRate.toFixed(4)),
  });

  if (parseFailures > 0) {
    warn(
      `Skipped ${parseFailures} malformed line(s). This is expected ` +
        'occasionally from the community-maintained GeoNames dump; ' +
        `the failure rate is ${(failureRate * 100).toFixed(2)}%.`,
    );
  }

  if (duplicateGeonameIds > 0) {
    warn(
      `Skipped ${duplicateGeonameIds} duplicate geonameId(s). GeoNames ` +
        'treats geonameId as a primary key, so a duplicate indicates ' +
        'either a dump anomaly or a bug in the download.',
    );
  }

  if (failureRate > MAX_PARSE_FAILURE_RATE) {
    fail(
      `Parse failure rate ${(failureRate * 100).toFixed(2)}% exceeds the ` +
        `maximum of ${(MAX_PARSE_FAILURE_RATE * 100).toFixed(2)}%. This ` +
        'usually means a truncated download, an encoding mismatch, or the ' +
        'wrong file. Check the source and retry.',
    );
  }

  if (parsed.length < MIN_EXPECTED_ROWS) {
    fail(
      `Parsed only ${parsed.length} rows; expected at least ` +
        `${MIN_EXPECTED_ROWS}. The dump may be truncated or the parse ` +
        'may be dropping rows. Check the source.',
    );
  }

  // ── 3. Connect to MongoDB ──────────────────────────────────────────────

  try {
    await connectDatabase();
    log('MongoDB connected');
  } catch (err) {
    fail('MongoDB connection failed', err);
  }

  // ── 4. Ensure indexes exist ────────────────────────────────────────────
  //
  // `createIndexes()` is idempotent. Declared indexes on
  // CityCatalog: geonameId (unique), { countryCode, population },
  // { countryCode, name }.
  //
  // Building the indexes BEFORE the bulk writes means the upserts
  // can use the unique geonameId index directly. Building them
  // after would force every batch to fall back to a collection
  // scan.

  try {
    await CityCatalog.createIndexes();
    log('CityCatalog indexes ensured');
  } catch (err) {
    fail('Failed to create CityCatalog indexes', err);
  }

  // ── 5. Bulk upsert in batches ──────────────────────────────────────────
  //
  // `bulkWrite` with `updateOne` + `upsert: true` keyed on
  // `geonameId` is idempotent: re-running against the same dump is
  // a no-op at the collection level; re-running against a newer
  // dump updates changed rows in place.

  let inserted = 0;
  let updated = 0;
  let batches = 0;

  for (let i = 0; i < parsed.length; i += BATCH_SIZE) {
    const batch = parsed.slice(i, i + BATCH_SIZE);
    batches += 1;

    const operations = batch.map((row) => ({
      updateOne: {
        filter: { geonameId: row.geonameId },
        update: { $set: row },
        upsert: true,
      },
    }));

    let result;
    try {
      result = await CityCatalog.bulkWrite(operations, { ordered: false });
    } catch (err) {
      fail(`bulkWrite failed on batch ${batches} (offset ${i})`, err);
    }

    inserted += result.upsertedCount;
    updated += result.modifiedCount;

    log(`Batch ${batches} complete`, {
      size: batch.length,
      upserted: result.upsertedCount,
      modified: result.modifiedCount,
      matched: result.matchedCount,
    });
  }

  log('Bulk upsert complete', {
    batches,
    inserted,
    updated,
    total: parsed.length,
  });

  // ── 6. Bounding-box sanity check ───────────────────────────────────────
  //
  // Verifies the coordinate-order bug is absent. A swapped tuple
  // lands each city ~30 degrees outside its bounding box; the check
  // catches that without the brittleness of exact-value comparison.
  // See the file header "WHY THE SANITY CHECK USES A BOUNDING BOX".
  //
  // The query sorts by population descending so that an ambiguous
  // name ("Dubai" matches multiple rows in AE) resolves to the
  // primary city, not to an arbitrary sub-locality.

  for (const check of SANITY_CHECKS) {
    const row = await CityCatalog.findOne({
      name: check.name,
      countryCode: check.countryCode,
    })
      .sort({ population: -1 })
      .select('center name countryCode population')
      .lean<{
        center: { coordinates: [number, number] };
        name: string;
        countryCode: string;
        population: number | null;
      } | null>()
      .exec();

    if (row === null) {
      fail(
        `Sanity check failed: "${check.name}" (${check.countryCode}) is ` +
          'missing from the catalog after the seed. This indicates a ' +
          'truncated dump or a parse bug.',
      );
    }

    const [lng, lat] = row.center.coordinates;
    const inBox =
      lng >= check.lngMin &&
      lng <= check.lngMax &&
      lat >= check.latMin &&
      lat <= check.latMax;

    if (!inBox) {
      fail(
        `Sanity check failed: "${check.name}" (${check.countryCode}) ` +
          `coordinates are [${lng}, ${lat}] but must fall inside ` +
          `lng [${check.lngMin}, ${check.lngMax}] and ` +
          `lat [${check.latMin}, ${check.latMax}]. ` +
          'This is almost certainly the coordinate-order bug: GeoNames ' +
          'stores latitude first, GeoJSON stores [lng, lat]. Check the ' +
          'parseLine swap.',
      );
    }

    log('Sanity check passed', {
      name: row.name,
      countryCode: row.countryCode,
      coordinates: [lng, lat],
      population: row.population,
    });
  }

  // ── 7. Summary ─────────────────────────────────────────────────────────

  const total = await CityCatalog.countDocuments().exec();
  log('seed:city-catalog complete', {
    collectionTotal: total,
    thisRunParsed: parsed.length,
    thisRunUpserted: inserted,
    thisRunUpdated: updated,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Entrypoint (mirrors seed-geo.ts and seed-catalog.ts)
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