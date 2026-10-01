/**
 * @businessplus/shared-config — barrel export
 *
 * Single entry point for all runtime configuration constants shared across
 * the BusinessPlus monorepo (API, worker, web, mobile).
 *
 * Contract:
 *  - This package is runtime code. Consumers `import { X } from
 *    '@businessplus/shared-config'` — never reach into `src/` paths.
 *  - Types live in `@businessplus/shared-types`. This package depends on
 *    shared-types, never the reverse.
 *  - Every export here is a `const` value, `as const` literal, or a pure
 *    function. No I/O, no side effects, no environment reads.
 *  - Sub-barrels are flat — no nested re-exports, no renaming, no aliasing.
 *    If two modules ever collide on an identifier, resolve the collision at
 *    the source module, not here.
 *
 * MODULES RE-EXPORTED HERE
 *
 *   constants           — env-agnostic runtime constants
 *   currency-config     — CURRENCY_METADATA, SUPPORTED_CURRENCY_CODES,
 *                          getCurrencyMetadata
 *   iso-countries       — ISO_COUNTRIES, ISO_COUNTRIES_BY_CODE,
 *                          getIsoCountry, IsoCountry (type)
 *   matching-weights    — matching engine weight configuration
 *   tier-limits         — subscription tier caps
 *   platform-modes      — platformMode enums and helpers
 *   pagination          — pagination defaults
 *   moderation-patterns — moderation rule patterns
 *
 *   The list is not alphabetically sorted. It has grown organically
 *   and reordering it would be a churn-only change; the entries are
 *   grouped by relatedness where that was obvious (currency-config
 *   and iso-countries sit together because country records reference
 *   currency codes) and appended elsewhere. If a future cleanup
 *   alphabetizes the whole barrel, nothing functional changes.
 *
 * NEW MODULE — `iso-countries`
 *
 *   Added alongside the Country CRUD slice. Exports the canonical
 *   ISO 3166-1 alpha-2 country list and its lookup helpers. Consumed
 *   by the country seed script (`apps/api/src/scripts/seed-countries.ts`)
 *   and, in a future slice, by the admin enable-picker.
 *
 *   The `IsoCountry` type lives in this package (not shared-types)
 *   because it is internal reference data, not a wire contract --
 *   see the file header of `iso-countries.ts` for the full reasoning.
 */

export * from './constants';
export * from './currency-config';
export * from './iso-countries';
export * from './matching-weights';
export * from './tier-limits';
export * from './platform-modes';
export * from './pagination';
export * from './moderation-patterns';