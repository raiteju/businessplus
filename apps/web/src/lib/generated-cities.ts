/**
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
 * validates the `bp_city` cookie) imports this module statically. The
 * generator exits 0 on network failure and leaves the previous snapshot
 * in place -- see scripts/generate-cities.ts.
 */

export interface GeneratedCity {
  /** URL-safe identifier. Matches the API's `City.slug`. */
  readonly slug: string;

  /** Human-readable name. Matches the API's `City.name`. */
  readonly name: string;

  /** ISO 3166-1 alpha-2. Matches the API's `Country.code`. */
  readonly countryCode: string;
}

export const GENERATED_CITIES: readonly GeneratedCity[] = [
  { slug: 'abu-dhabi',       name: 'Abu Dhabi',      countryCode: 'AE' },
  { slug: 'dubai',           name: 'Dubai',          countryCode: 'AE' },
  { slug: 'sharjah',         name: 'Sharjah',        countryCode: 'AE' },
  { slug: 'sydney',          name: 'Sydney',         countryCode: 'AU' },
  { slug: 'toronto',         name: 'Toronto',        countryCode: 'CA' },
  { slug: 'berlin',          name: 'Berlin',         countryCode: 'DE' },
  { slug: 'dhankuta',        name: 'Dhankuta',       countryCode: 'NP' },
  { slug: 'kathmandu',       name: 'Kathmandu',      countryCode: 'NP' },
  { slug: 'los-angeles-ca',  name: 'Los Angeles',    countryCode: 'US' },
  { slug: 'nyc',             name: 'New York City',  countryCode: 'US' },
  { slug: 'test-xyz',        name: 'test-xyz',       countryCode: 'US' },
];
