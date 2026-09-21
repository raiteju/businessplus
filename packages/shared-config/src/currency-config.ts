/**
 * Currency metadata for every currency the platform supports.
 *
 * The shape of each entry is defined by `CurrencyMetadata` in
 * `@businessplus/shared-types`. This file provides the values.
 *
 * Consumers should not read this map directly. The `formatMoney`
 * helper in the API's `money` utility resolves the metadata and
 * applies the correct decimal scaling and symbol placement. Reading
 * this map directly risks missing a currency (and silently rendering
 * a fallback).
 */

import type { CurrencyCode, CurrencyMetadata } from '@businessplus/shared-types';

/**
 * The complete metadata for every currency in the launch set.
 *
 * `satisfies` (instead of `:` type annotation) keeps the object
 * literal's exact shape while still verifying that it matches
 * `Record<CurrencyCode, CurrencyMetadata>`. If we add a new
 * `CurrencyCode` to shared-types, this file fails to compile until
 * the matching metadata is added — no silent omissions.
 */
export const CURRENCY_METADATA = {
  AED: {
    code: 'AED',
    decimals: 2,
    symbol: 'د.إ',
    symbolPosition: 'after',
  },
  USD: {
    code: 'USD',
    decimals: 2,
    symbol: '$',
    symbolPosition: 'before',
  },
  NPR: {
    code: 'NPR',
    decimals: 2,
    symbol: 'Rs',
    symbolPosition: 'before',
  },
} as const satisfies Record<CurrencyCode, CurrencyMetadata>;

/**
 * Type-safe lookup helper.
 *
 * Returns the metadata entry for a currency code. Because
 * `CURRENCY_METADATA` is exhaustively typed against `CurrencyCode`,
 * this function's return type is always a `CurrencyMetadata` — no
 * `undefined` check needed at the call site.
 */
export function getCurrencyMetadata(code: CurrencyCode): CurrencyMetadata {
  return CURRENCY_METADATA[code];
}

/**
 * Convenience constant: the codes of every supported currency,
 * in the order they should appear in admin dropdowns.
 */
export const SUPPORTED_CURRENCY_CODES: readonly CurrencyCode[] = [
  'AED',
  'USD',
  'NPR',
];