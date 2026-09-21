/**
 * @businessplus/web — launch cities
 *
 * The list of cities where the platform is currently operating. Used
 * by two consumers:
 *
 *   1. `middleware.ts` — validates a `bp_city` cookie against this
 *      list before trusting it; matches IP-derived city names against
 *      the aliases when the cookie is absent.
 *
 *   2. The `<CityPicker>` component (lands in a later file) — renders
 *      the list as the user's manual override options.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THIS IS HARDCODED (FOR NOW)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The authoritative list lives in the API's `cities` collection. It
 *   is populated by the `seed:geo` script and edited by an admin.
 *
 *   `middleware.ts` runs in the Next.js Edge runtime. Fetching the
 *   list from the API on every request would add an edge-network
 *   round-trip to the critical path of every page render — for data
 *   that changes at most a few times a year.
 *
 *   The plan (future file):
 *
 *     `apps/web/scripts/generate-cities.ts` — queries the API at build
 *     time, writes `apps/web/src/lib/generated-cities.ts`. That
 *     generated file becomes the source of truth for both consumers.
 *
 *   Until the generator ships, this file IS the source of truth. The
 *   risk: an admin adds a city to the API and the frontend doesn't
 *   know about it until the next deploy. For a POC with four launch
 *   markets, that gap is acceptable — city additions and the code
 *   changes that follow them ship together anyway.
 *
 *   This file also carries the DEFAULT_CITY_SLUG constant. That slug
 *   must match `PlatformConfig.defaultCitySlug` on the API side (see
 *   handoff §9 — currently 'dubai'). Drift here would send the
 *   customer to a city the API doesn't recognise.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SHAPE — WHY `aliases`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Vercel's IP geolocation header (`x-vercel-ip-city`) returns the
 *   user's city as a free-form string — capitalisation, accents, and
 *   punctuation all vary by source. `'New York'`, `'New York City'`,
 *   `'Manhattan'`, `'NYC'` all describe the same service area and all
 *   appear in real traffic.
 *
 *   Rather than a fuzzy-matching pass (Levenshtein, phonetic, etc.)
 *   that would be slow and unpredictable in an edge function, each
 *   city carries an explicit list of the aliases the platform
 *   recognises. The matching is a normalise-then-lookup — cheap,
 *   deterministic, and easy to extend.
 *
 *   Aliases are stored PRE-NORMALISED (lowercase, no accents, no
 *   punctuation) to match the middleware's normalisation output
 *   directly. A new alias must be added in that same form.
 *
 *   Note: the borough list for New York (Manhattan, Brooklyn, etc.)
 *   is deliberate — Vercel's IP city can return any of them, and the
 *   platform treats them all as "NYC" for service-area purposes.
 *   This is a launch-market decision, not a general pattern; other
 *   cities don't need borough aliases.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface LaunchCity {
  /** URL-safe identifier. Matches the API's `City.slug`. */
  readonly slug: string;

  /** Human-readable name for display. Matches the API's `City.name`. */
  readonly name: string;

  /** ISO 3166-1 alpha-2. Matches the API's `Country.code`. */
  readonly countryCode: 'AE' | 'US' | 'NP';

  /**
   * Lowercase, accent-stripped, punctuation-free strings that resolve
   * to this city. Compared against `normalizeCityName()` output from
   * the IP header. See the file header "SHAPE — WHY `aliases`".
   */
  readonly aliases: readonly string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Data
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The four launch markets. Keep in sync with `seed:geo` on the API
 * side (see handoff §9 for the seeded slugs and cities).
 *
 * Order is display order — the picker renders them in this sequence
 * when the list view is not alphabetical.
 */
export const LAUNCH_CITIES: readonly LaunchCity[] = [
  {
    slug: 'dubai',
    name: 'Dubai',
    countryCode: 'AE',
    aliases: ['dubai'],
  },
  {
    slug: 'abu-dhabi',
    name: 'Abu Dhabi',
    countryCode: 'AE',
    aliases: ['abu dhabi', 'abudhabi', 'abu-dhabi', 'abudabi'],
  },
  {
    slug: 'kathmandu',
    name: 'Kathmandu',
    countryCode: 'NP',
    aliases: ['kathmandu', 'katmandu'],
  },
  {
    slug: 'nyc',
    name: 'New York',
    countryCode: 'US',
    // Vercel's IP city can return the city name OR any of the five
    // boroughs. All five are treated as one service area.
    aliases: [
      'new york',
      'new york city',
      'nyc',
      'manhattan',
      'brooklyn',
      'queens',
      'bronx',
      'staten island',
    ],
  },
] as const;

/**
 * The fallback city when neither a valid cookie nor a matchable IP
 * location is available. Must match `PlatformConfig.defaultCitySlug`
 * on the API (handoff §9 — currently `'dubai'`).
 */
export const DEFAULT_CITY_SLUG = 'dubai';

// ─────────────────────────────────────────────────────────────────────────────
// Normalisation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Normalise a raw city name to the alias form.
 *
 *   'New York'       → 'new york'
 *   'New-York'       → 'new york'
 *   'São Paulo'      → 'sao paulo'
 *   '  Kathmandu  '  → 'kathmandu'
 *
 * Pipeline:
 *   1. `String.normalize('NFD')` decomposes accented characters into
 *      base + combining mark (e.g. `'ã'` → `'a'` + combining tilde).
 *   2. Strip combining marks with a Unicode property regex.
 *   3. Lowercase.
 *   4. Replace every character that is not a-z, 0-9, or space with a
 *      space. This collapses hyphens, apostrophes, periods, and any
 *      other punctuation into the same separator.
 *   5. Collapse multiple spaces, trim ends.
 *
 * The output is one canonical form the middleware compares against
 * `aliases`. Both sides must use the same normaliser — a fact the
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
 * slug — the middleware treats a null return as "this cookie is not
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
 * through `normalizeCityName` before comparing — so callers pass the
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
 * when the IP city name doesn't match but the IP country does — a
 * user in Al Ain (UAE, not a launch city) still belongs to the UAE
 * market and should default to Dubai rather than to the platform-wide
 * fallback.
 *
 * When multiple launch cities share a country code (Dubai and Abu
 * Dhabi share `AE`), the FIRST one in `LAUNCH_CITIES` wins. The order
 * of that array is therefore a decision, not incidental — Dubai is
 * the AE default.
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
 * The unconditional fallback — used when neither the cookie, the IP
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
  // Defensive — DEFAULT_CITY_SLUG is misconfigured. This should be
  // caught at code review, but a runtime fallback is cheaper than a
  // 500 on every request.
  const fallback = LAUNCH_CITIES[0];
  if (fallback === undefined) {
    // LAUNCH_CITIES is empty — a build-time error no runtime
    // recovery can reasonably handle. Throwing is the honest
    // response: the platform has no cities and cannot operate.
    throw new Error(
      'cities: LAUNCH_CITIES is empty and DEFAULT_CITY_SLUG does not resolve. ' +
        'At least one launch city is required.',
    );
  }
  return fallback;
}