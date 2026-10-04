/**
 * @businessplus/web -- launch cities
 *
 * The list of cities where the platform is currently operating. Used
 * by two consumers:
 *
 *   1. `proxy.ts` -- validates a `bp_city` cookie against this list
 *      before trusting it; matches IP-derived city names against the
 *      aliases when the cookie is absent.
 *
 *   2. The `<CityPicker>` component -- renders the list as the user's
 *      manual override options.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THERE ARE TWO LAYERS (generated + overlay)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The authoritative list lives in the API's `cities` collection. It
 *   is populated by the `seed:geo` script and edited by an admin.
 *
 *   `proxy.ts` runs in the Next.js Edge runtime. Fetching the list
 *   from the API on every request would add an edge-network round-trip
 *   to the critical path of every page render -- for data that changes
 *   at most a few times a year.
 *
 *   The compromise:
 *
 *     `apps/web/scripts/generate-cities.ts` queries the API at build
 *     time and writes `./generated-cities.ts` -- the raw active
 *     (slug, name, countryCode) triple for every live market. That
 *     file is committed so `next build` succeeds even when the API is
 *     unreachable.
 *
 *     THIS file takes the generated snapshot and overlays the two
 *     things that are policy, not data:
 *
 *       a. Per-slug aliases (boroughs, misspellings, historical
 *          names). Curated entries override the slug-derived default.
 *
 *       b. A per-country preferred city -- the city that wins when
 *          `matchCityByCountry` finds a country match but no city
 *          match. Dubai is the AE default; NYC is the US default;
 *          Kathmandu is the NP default; etc.
 *
 *     Regenerating `generated-cities.ts` NEVER touches this file. The
 *     overlay lives here because it is human judgement, not scraped
 *     data.
 *
 *   This file also carries DEFAULT_CITY_SLUG. That slug must match
 *   `PlatformConfig.defaultCitySlug` on the API side (handoff §9 --
 *   currently 'dubai'). Drift here would send the customer to a city
 *   the API doesn't recognise.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SHAPE -- WHY `aliases`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Vercel's IP geolocation header (`x-vercel-ip-city`) returns the
 *   user's city as a free-form string -- capitalisation, accents, and
 *   punctuation all vary by source. `'New York'`, `'New York City'`,
 *   `'Manhattan'`, `'NYC'` all describe the same service area and all
 *   appear in real traffic.
 *
 *   Rather than a fuzzy-matching pass (Levenshtein, phonetic, etc.)
 *   that would be slow and unpredictable in an edge function, each
 *   city carries an explicit list of the aliases the platform
 *   recognises. The matching is a normalise-then-lookup -- cheap,
 *   deterministic, and easy to extend.
 *
 *   Aliases are stored PRE-NORMALISED (lowercase, no accents, no
 *   punctuation) to match `normalizeCityName()` output directly. A
 *   new alias must be added in that same form.
 *
 *   Note: the borough list for New York (Manhattan, Brooklyn, etc.)
 *   is deliberate -- Vercel's IP city can return any of them, and the
 *   platform treats them all as "NYC" for service-area purposes.
 *   This is a launch-market decision, not a general pattern; other
 *   cities don't need borough aliases.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SLUG DRIFT -- WHY THIS FILE NEEDS A MANUAL REVIEW AFTER REGENERATION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The keys in `ALIASES_BY_SLUG` must match the ACTUAL slug the API
 *   stores -- not the slug the operator assumed. This bit us once:
 *   the Los Angeles city landed in the DB with slug `los-angeles-ca`,
 *   not `los-angeles`, and the curated alias entry silently missed
 *   (slug-derived fallback ran instead, producing the wrong alias set).
 *
 *   The rule: after every `npm run gen:cities`, `git diff` the
 *   generated file and confirm every curated key in this file still
 *   corresponds to a slug that exists. A curated key with no matching
 *   slug is a dead entry -- add a temporary check if this becomes a
 *   recurring problem.
 */

import { GENERATED_CITIES } from './generated-cities';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface LaunchCity {
  /** URL-safe identifier. Matches the API's `City.slug`. */
  readonly slug: string;

  /** Human-readable name for display. Matches the API's `City.name`. */
  readonly name: string;

  /**
   * ISO 3166-1 alpha-2. Matches the API's `Country.code`.
   *
   * Widened from the old `'AE' | 'US' | 'NP'` union -- the platform
   * now operates in six active countries (AE, AU, CA, DE, NP, US) and
   * the union was already a lie. The generated snapshot carries the
   * authoritative value straight from the API.
   */
  readonly countryCode: string;

  /**
   * Lowercase, accent-stripped, punctuation-free strings that resolve
   * to this city. Compared against `normalizeCityName()` output from
   * the IP header. See the file header "SHAPE -- WHY `aliases`".
   */
  readonly aliases: readonly string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Overlay data (hand-curated -- never touched by the generator)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Per-slug aliases. Curated entries override the slug-derived default
 * (see `resolveAliases`). Every entry is PRE-NORMALISED: lowercase,
 * no accents, no punctuation -- the exact form `normalizeCityName`
 * emits.
 *
 * Add an entry only when the slug-derived default is wrong or
 * insufficient (boroughs, common misspellings, historical names).
 * For most cities the default is correct and no entry is needed.
 *
 * KEYS MUST MATCH THE ACTUAL API SLUG -- see "SLUG DRIFT" in the
 * file header.
 */
const ALIASES_BY_SLUG: Record<string, readonly string[]> = {
  'abu-dhabi': ['abu dhabi', 'abudhabi', 'abu-dhabi', 'abudabi'],
  kathmandu: ['kathmandu', 'katmandu'],
  'los-angeles-ca': ['los angeles', 'los-angeles', 'la'],
  // Vercel's IP city can return the city name OR any of the five
  // boroughs. All five are treated as one service area.
  nyc: [
    'new york',
    'new york city',
    'nyc',
    'manhattan',
    'brooklyn',
    'queens',
    'bronx',
    'staten island',
  ],
};

/**
 * Per-country preferred city. When the IP yields a country match but
 * no city match (e.g. Al Ain -> AE), the middleware falls back to
 * this city rather than the platform-wide default.
 *
 * The preferred city is moved to the FRONT of its country's slice in
 * `LAUNCH_CITIES`, so `matchCityByCountry` (which returns the first
 * match) resolves correctly without a second lookup table.
 */
const PREFERRED_BY_COUNTRY: Record<string, string> = {
  AE: 'dubai',
  AU: 'sydney',
  CA: 'toronto',
  DE: 'berlin',
  NP: 'kathmandu',
  US: 'nyc',
};

// ─────────────────────────────────────────────────────────────────────────────
// Composition
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Return the alias list for a slug: the curated entry when one
 * exists, otherwise a slug-derived default (`'los-angeles-ca'` ->
 * `['los angeles ca', 'los-angeles-ca']`). Both forms are included in
 * the default so an admin-added city is immediately matchable by its
 * display form as well as its raw slug.
 */
function resolveAliases(slug: string): readonly string[] {
  const curated = ALIASES_BY_SLUG[slug];
  if (curated !== undefined) {
    return curated;
  }
  const spaced = slug.replace(/-/g, ' ');
  if (spaced === slug) {
    return [slug];
  }
  return [spaced, slug];
}

/**
 * Turn the generated snapshot into `LAUNCH_CITIES`:
 *
 *   1. Attach aliases (curated or slug-derived).
 *   2. Group by country, preserving the generated file's order within
 *      each group (which is slug-ascending by generator contract).
 *   3. Move each country's preferred city to the front of its group.
 *   4. Flatten, country-code ascending.
 *
 * Output is deterministic given a fixed generated snapshot -- the
 * only nondeterminism would be a change to the overlay constants
 * above, which is exactly the point.
 */
function buildLaunchCities(): readonly LaunchCity[] {
  const withAliases: LaunchCity[] = [];
  for (const entry of GENERATED_CITIES) {
    withAliases.push({
      slug: entry.slug,
      name: entry.name,
      countryCode: entry.countryCode,
      aliases: resolveAliases(entry.slug),
    });
  }

  const byCountry = new Map<string, LaunchCity[]>();
  for (const city of withAliases) {
    const bucket = byCountry.get(city.countryCode);
    if (bucket === undefined) {
      byCountry.set(city.countryCode, [city]);
    } else {
      bucket.push(city);
    }
  }

  const countryCodes = [...byCountry.keys()].sort();
  const out: LaunchCity[] = [];

  for (const code of countryCodes) {
    const bucket = byCountry.get(code);
    if (bucket === undefined) {
      continue;
    }

    const preferredSlug = PREFERRED_BY_COUNTRY[code];
    if (preferredSlug !== undefined) {
      const idx = bucket.findIndex((c) => c.slug === preferredSlug);
      if (idx > 0) {
        const removed = bucket.splice(idx, 1);
        const first = removed[0];
        if (first !== undefined) {
          bucket.unshift(first);
        }
      }
    }

    for (const city of bucket) {
      out.push(city);
    }
  }

  return out;
}

/**
 * The launch markets, composed from the generated snapshot plus the
 * hand-curated overlay above. Keep `generated-cities.ts` fresh via
 * `npm run gen:cities --workspace=apps/web` (wired into `prebuild`).
 *
 * Order is display order AND the tie-break order for
 * `matchCityByCountry` -- see the note on `PREFERRED_BY_COUNTRY`.
 */
export const LAUNCH_CITIES: readonly LaunchCity[] = buildLaunchCities();

/**
 * The fallback city when neither a valid cookie nor a matchable IP
 * location is available. Must match `PlatformConfig.defaultCitySlug`
 * on the API (handoff §9 -- currently `'dubai'`).
 */
export const DEFAULT_CITY_SLUG = 'dubai';

// ─────────────────────────────────────────────────────────────────────────────
// Normalisation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Normalise a raw city name to the alias form.
 *
 *   'New York'       -> 'new york'
 *   'New-York'       -> 'new york'
 *   'Sao Paulo'      -> 'sao paulo'
 *   '  Kathmandu  '  -> 'kathmandu'
 *
 * Pipeline:
 *   1. `String.normalize('NFD')` decomposes accented characters into
 *      base + combining mark (e.g. `'a'` + combining tilde).
 *   2. Strip combining marks with a Unicode property regex.
 *   3. Lowercase.
 *   4. Replace every character that is not a-z, 0-9, or space with a
 *      space. This collapses hyphens, apostrophes, periods, and any
 *      other punctuation into the same separator.
 *   5. Collapse multiple spaces, trim ends.
 *
 * The output is one canonical form the middleware compares against
 * `aliases`. Both sides must use the same normaliser -- a fact the
 * middleware's doc comment calls out.
 */
export function normalizeCityName(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ─────────────────────────────────────────────────────────────────────────────
// Lookups
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch a launch city by its slug. Returns `null` on any unknown
 * slug -- the middleware treats a null return as "this cookie is not
 * trustworthy, resolve from scratch."
 *
 * Case-sensitive on purpose: slugs are lowercase by contract, and a
 * case-mismatched slug is a signal that something wrote a bad value
 * rather than a legitimate variation to tolerate.
 */
export function findCityBySlug(slug: string): LaunchCity | null {
  for (const city of LAUNCH_CITIES) {
    if (city.slug === slug) {
      return city;
    }
  }
  return null;
}

/**
 * Fetch a launch city by any of its aliases. Runs the raw input
 * through `normalizeCityName` before comparing -- so callers pass the
 * raw value from the IP header, not a pre-normalised string.
 *
 * Returns `null` when the input doesn't match any launch market.
 * That is a normal outcome: a user in Saskatoon reaches the site,
 * their city isn't in our list, and the middleware falls back to
 * showing the raw city name.
 */
export function matchCityByName(rawName: string): LaunchCity | null {
  const normalized = normalizeCityName(rawName);
  if (normalized.length === 0) {
    return null;
  }
  for (const city of LAUNCH_CITIES) {
    for (const alias of city.aliases) {
      if (alias === normalized) {
        return city;
      }
    }
  }
  return null;
}

/**
 * Fetch a launch city by ISO country code. Used as a weaker fallback
 * when the IP city name doesn't match but the IP country does -- a
 * user in Al Ain (UAE, not a launch city) still belongs to the UAE
 * market and should default to Dubai rather than to the platform-wide
 * fallback.
 *
 * When multiple launch cities share a country code, the FIRST one in
 * `LAUNCH_CITIES` wins. `buildLaunchCities` moves each country's
 * preferred city to the front of its slice, so this returns the
 * preferred city without a second lookup -- see the note on
 * `PREFERRED_BY_COUNTRY`.
 */
export function matchCityByCountry(countryCode: string): LaunchCity | null {
  const upper = countryCode.toUpperCase();
  for (const city of LAUNCH_CITIES) {
    if (city.countryCode === upper) {
      return city;
    }
  }
  return null;
}

/**
 * The unconditional fallback -- used when neither the cookie, the IP
 * city, nor the IP country yields a match. Reads
 * `DEFAULT_CITY_SLUG`, looks it up, and returns it. If the slug is
 * misconfigured and doesn't resolve, returns the first city in
 * `LAUNCH_CITIES` as a last resort.
 *
 * The second fallback exists so a config typo doesn't 500 every page.
 * The bug is worth surfacing loudly in dev, but the runtime should
 * degrade to a working state.
 */
export function getDefaultCity(): LaunchCity {
  const fromSlug = findCityBySlug(DEFAULT_CITY_SLUG);
  if (fromSlug !== null) {
    return fromSlug;
  }
  // Defensive -- DEFAULT_CITY_SLUG is misconfigured. This should be
  // caught at code review, but a runtime fallback is cheaper than a
  // 500 on every request.
  const fallback = LAUNCH_CITIES[0];
  if (fallback === undefined) {
    // LAUNCH_CITIES is empty -- a build-time error no runtime
    // recovery can reasonably handle. Throwing is the honest
    // response: the platform has no cities and cannot operate.
    throw new Error(
      'cities: LAUNCH_CITIES is empty and DEFAULT_CITY_SLUG does not resolve. ' +
        'At least one launch city is required.',
    );
  }
  return fallback;
}