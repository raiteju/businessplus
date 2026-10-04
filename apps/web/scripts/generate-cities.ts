#!/usr/bin/env tsx
/**
 * @businessplus/web -- launch-city snapshot generator
 *
 * Queries the API for active countries and their active cities, then
 * writes `apps/web/src/lib/generated-cities.ts` -- the raw
 * (slug, name, countryCode) triple for every live market. That file is
 * imported statically by `apps/web/src/lib/cities.ts`, which overlays
 * hand-curated aliases and the per-country preferred-city reorder.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A SNAPSHOT, NOT A LIVE FETCH
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The consumer is the Next.js Edge-runtime proxy that validates the
 *   `bp_city` cookie. It runs on every request and cannot afford a
 *   network round-trip to the API on the critical path. The city list
 *   changes at most a few times a year, so it is snapshotted at build
 *   time and committed to the repo.
 *
 *   That commitment means two things this script must honour:
 *
 *     1. The output is DETERMINISTIC. Same input data produces a
 *        byte-identical file, so re-running the generator against an
 *        unchanged API produces a clean `git diff`. To that end: no
 *        timestamps in the header, explicit sorting (countryCode
 *        ascending, then slug ascending), and a stable column
 *        alignment computed from the data.
 *
 *     2. Network failure does NOT break the build. When the API is
 *        unreachable (offline dev, CI without a running backend, DNS
 *        blip), the script exits 0 and leaves the previous snapshot
 *        on disk. The alternative -- failing the build -- would mean
 *        no one can deploy when the backend is down, for data that
 *        changes a few times a year.
 *
 *   The trade-off: a stale snapshot ships silently. To make that
 *   visible, a failed run prints a loud stderr warning naming the
 *   cause, and a successful run prints the country and city counts.
 *   The warning is the signal to run the generator manually against
 *   a live API.
 *
 * ═════════════════════════════════════════════════════════════════════
 * API BASE URL RESOLUTION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Different conventions across the monorepo use different variable
 *   names. The script tries them in order of specificity and falls
 *   back to the local dev API on 127.0.0.1:5000 -- matching the
 *   browser-side convention documented in handoff §6.9. If a new
 *   convention lands, add it to `BASE_URL_CANDIDATES` below.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ENVELOPE SHAPE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The geo endpoints return the standard API envelope:
 *     { success: true, data: { countries: [...] }, message: string }
 *     { success: true, data: { cities:    [...] }, message: string }
 *
 *   `expectArrayAt` walks the envelope by dot-path and throws a
 *   SPECIFIC error naming the failing segment when the shape does not
 *   match. A generic "cannot read properties of undefined" would cost
 *   a round-trip to diagnose; the explicit error is a one-line fix.
 */

import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// ─────────────────────────────────────────────────────────────────────────────
// Paths
// ─────────────────────────────────────────────────────────────────────────────

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_PATH = resolve(HERE, '..', 'src', 'lib', 'generated-cities.ts');

// ─────────────────────────────────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Environment variables probed for the API base URL, in order. First
 * non-empty value wins. Add new conventions here rather than
 * hardcoding a name at the use site.
 */
const BASE_URL_CANDIDATES: readonly string[] = [
  'API_BASE_URL',
  'NEXT_PUBLIC_API_BASE_URL',
  'NEXT_PUBLIC_API_URL',
  'WEB_API_URL',
];

/** Local-dev fallback, matching handoff §6.9. */
const DEFAULT_BASE_URL = 'http://127.0.0.1:5000';

/** Path prefix for every public API endpoint (see handoff §3.5). */
const API_PREFIX = '/api/v1';

// ─────────────────────────────────────────────────────────────────────────────
// Types (minimal shapes -- only the fields this script reads)
// ─────────────────────────────────────────────────────────────────────────────

interface RawCountry {
  readonly code: string;
  readonly name: string;
  readonly isActive: boolean;
}

interface RawCity {
  readonly slug: string;
  readonly name: string;
  readonly isActive: boolean;
}

interface GeneratedCity {
  readonly slug: string;
  readonly name: string;
  readonly countryCode: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Base URL resolution
// ─────────────────────────────────────────────────────────────────────────────

function resolveBaseUrl(): { url: string; source: string } {
  for (const name of BASE_URL_CANDIDATES) {
    const value = process.env[name];
    if (value !== undefined && value.length > 0) {
      return { url: value.replace(/\/+$/, ''), source: name };
    }
  }
  return { url: DEFAULT_BASE_URL, source: 'default fallback' };
}

// ─────────────────────────────────────────────────────────────────────────────
// Fetching
// ─────────────────────────────────────────────────────────────────────────────

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText} -- ${url}`);
  }
  return (await res.json()) as unknown;
}

/**
 * Walk `payload` by dot-path and assert the result is an array. The
 * error message names the exact segment that broke, so a shape change
 * on the API side produces a one-line fix rather than a debugging
 * session.
 */
function expectArrayAt<T>(payload: unknown, path: string): T[] {
  let cursor: unknown = payload;
  const segments = path.split('.');
  for (const seg of segments) {
    if (cursor === null || typeof cursor !== 'object') {
      throw new Error(
        `Response did not match expected shape: ` +
          `missing path '${path}' (stopped at '${seg}', parent is ${typeof cursor})`,
      );
    }
    cursor = (cursor as Record<string, unknown>)[seg];
  }
  if (!Array.isArray(cursor)) {
    throw new Error(
      `Response did not match expected shape: ` +
        `path '${path}' is ${cursor === null ? 'null' : typeof cursor}, expected array`,
    );
  }
  return cursor as T[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Composition
// ─────────────────────────────────────────────────────────────────────────────

async function collectCities(baseUrl: string): Promise<GeneratedCity[]> {
  const countriesPayload = await fetchJson(`${baseUrl}${API_PREFIX}/geo/countries`);
  const countries = expectArrayAt<RawCountry>(countriesPayload, 'data.countries');

  const activeCountries = countries.filter((c) => c.isActive === true);

  // Fetch every active country's city list in parallel. Serial fetches
  // against ~6 countries would be fine, but parallel is free and the
  // count will grow as markets are added.
  const perCountry = await Promise.all(
    activeCountries.map(async (country) => {
      const url = `${baseUrl}${API_PREFIX}/geo/cities?countryCode=${encodeURIComponent(
        country.code,
      )}`;
      const citiesPayload = await fetchJson(url);
      const cities = expectArrayAt<RawCity>(citiesPayload, 'data.cities');
      const active = cities.filter((c) => c.isActive === true);
      return { countryCode: country.code, cities: active };
    }),
  );

  const out: GeneratedCity[] = [];
  for (const { countryCode, cities } of perCountry) {
    for (const city of cities) {
      out.push({
        slug: city.slug,
        name: city.name,
        countryCode,
      });
    }
  }

  // Deterministic order: countryCode ascending, then slug ascending.
  out.sort((a, b) => {
    if (a.countryCode !== b.countryCode) {
      return a.countryCode < b.countryCode ? -1 : 1;
    }
    if (a.slug !== b.slug) {
      return a.slug < b.slug ? -1 : 1;
    }
    return 0;
  });

  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Rendering
// ─────────────────────────────────────────────────────────────────────────────

function escapeSingleQuotes(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Render the whole file as a single string. Byte-stable given a fixed
 * city list: column widths are computed from the data, no timestamp is
 * written, and the only variable input is the city array itself.
 */
function renderFile(cities: readonly GeneratedCity[]): string {
  const header = `/**
 * @businessplus/web -- generated launch-city data
 *
 * AUTO-GENERATED. Do not edit by hand.
 * Regenerate: npm run gen:cities --workspace=apps/web
 *
 * Source: {API_BASE_URL}/api/v1/geo/countries plus
 *         /api/v1/geo/cities?countryCode=<code>
 * Filter: countries AND cities with isActive: true.
 * Sort:   countryCode ascending, then slug ascending. Deterministic --
 *         unchanged input produces a byte-identical file.
 *
 * This file is PURE DATA. Hand-curated aliases and the per-country
 * preferred-city reorder live in ./cities.ts, not here -- so
 * regeneration can never clobber them.
 *
 * Committed to git because the consumer (the Edge-runtime proxy that
 * validates the \`bp_city\` cookie) imports this module statically. The
 * generator exits 0 on network failure and leaves the previous snapshot
 * in place -- see scripts/generate-cities.ts.
 */

export interface GeneratedCity {
  /** URL-safe identifier. Matches the API's \`City.slug\`. */
  readonly slug: string;

  /** Human-readable name. Matches the API's \`City.name\`. */
  readonly name: string;

  /** ISO 3166-1 alpha-2. Matches the API's \`Country.code\`. */
  readonly countryCode: string;
}
`;

  if (cities.length === 0) {
    return `${header}\nexport const GENERATED_CITIES: readonly GeneratedCity[] = [];\n`;
  }

  // Column widths: the longest literal in each column, so every entry
  // aligns on the `name:` and `countryCode:` tokens. One trailing
  // space guarantees a separator even at the widest entry.
  const slugLiterals = cities.map((c) => `'${escapeSingleQuotes(c.slug)}',`);
  const nameLiterals = cities.map((c) => `'${escapeSingleQuotes(c.name)}',`);
  const slugWidth = Math.max(...slugLiterals.map((s) => s.length)) + 1;
  const nameWidth = Math.max(...nameLiterals.map((s) => s.length)) + 1;

  const lines: string[] = [];
  lines.push('export const GENERATED_CITIES: readonly GeneratedCity[] = [');
  for (const city of cities) {
    const slugLiteral = `'${escapeSingleQuotes(city.slug)}',`;
    const nameLiteral = `'${escapeSingleQuotes(city.name)}',`;
    const codeLiteral = `'${city.countryCode}'`;
    lines.push(
      `  { slug: ${slugLiteral.padEnd(slugWidth)} name: ${nameLiteral.padEnd(
        nameWidth,
      )} countryCode: ${codeLiteral} },`,
    );
  }
  lines.push('];');

  return `${header}\n${lines.join('\n')}\n`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const { url: baseUrl, source: baseUrlSource } = resolveBaseUrl();

  console.log(`[gen:cities] API base URL: ${baseUrl} (from ${baseUrlSource})`);

  let cities: GeneratedCity[];
  try {
    cities = await collectCities(baseUrl);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(
      `[gen:cities] SKIPPED -- could not reach or parse the API.\n` +
        `             reason: ${message}\n` +
        `             keeping existing snapshot at ${OUT_PATH}\n` +
        `             run manually against a live API to refresh.`,
    );
    // Exit 0: a network failure or shape mismatch must not break the
    // build. See the file header for the reasoning.
    process.exit(0);
  }

  const next = renderFile(cities);
  const previous = existsSync(OUT_PATH) ? readFileSync(OUT_PATH, 'utf8') : null;

  if (previous === next) {
    console.log(
      `[gen:cities] unchanged -- ${cities.length} cit${
        cities.length === 1 ? 'y' : 'ies'
      } across ${new Set(cities.map((c) => c.countryCode)).size} countries.`,
    );
    return;
  }

  writeFileSync(OUT_PATH, next, 'utf8');

  const countryCount = new Set(cities.map((c) => c.countryCode)).size;
  console.log(
    `[gen:cities] wrote ${cities.length} cit${
      cities.length === 1 ? 'y' : 'ies'
    } across ${countryCount} countr${countryCount === 1 ? 'y' : 'ies'} -> ${OUT_PATH}`,
  );
}

main().catch((err: unknown) => {
  // Anything reaching here is a bug in this script, not an API or
  // network problem -- those are caught inside main. Fail loudly so
  // it is obvious the generator needs a fix, not a retry.
  const message = err instanceof Error ? (err.stack ?? err.message) : String(err);
  console.error(`[gen:cities] UNEXPECTED FAILURE:\n${message}`);
  process.exit(1);
});