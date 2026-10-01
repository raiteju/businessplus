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
 *
 * ---------------------------------------------------------------------
 * THE DECIMAL VARIATION WARNING
 * ---------------------------------------------------------------------
 *
 *   Most entries below use `decimals: 2`. Six do not:
 *
 *     THREE decimals (1 unit = 1000 minor): KWD, BHD, OMR
 *     ZERO  decimals (1 unit = 1 minor):    JPY, KRW, VND
 *
 *   A wrong `decimals` value here silently corrupts every displayed
 *   amount -- `500.00` rendered as `50000.00` is not a rounding
 *   error, it is a 100x misstatement. The value MUST match ISO 4217
 *   for the code.
 *
 *   Every arithmetic path in the money pipeline reads this field
 *   instead of hardcoding `10 ** 2`. See the `currency.ts` file
 *   header in shared-types for the full reasoning.
 *
 * ---------------------------------------------------------------------
 * SYMBOL CHOICES -- WHY SOME CODES USE DISAMBIGUATING PREFIXES
 * ---------------------------------------------------------------------
 *
 *   Nine currencies in this set use a form of `$`: USD, CAD, AUD,
 *   NZD, HKD, TWD, SGD, MXN, and -- informally -- BRL. If every one
 *   of them used a bare `'$'`, a formatted string like `$500.00`
 *   would be meaningless without knowing the currency out-of-band.
 *
 *   The disambiguated forms (`CA$`, `A$`, `HK$`, etc.) are the exact
 *   prefixes `Intl.NumberFormat` uses with the `en-US` locale -- the
 *   two are guaranteed to agree when the frontend falls back between
 *   them. USD keeps a bare `'$'` because it is the reference currency
 *   for the `en-US` locale.
 *
 * ---------------------------------------------------------------------
 * SYMBOL POSITION -- MOSTLY `before`, A FEW `after`
 * ---------------------------------------------------------------------
 *
 *   The overwhelming majority of world currencies place the symbol
 *   before the number: `$500.00`, `¥1000`, `₹500`. A handful
 *   conventionally place it after: the Gulf currencies (`500.00 د.إ`),
 *   the Nordic kroner (`500 kr`), and the Vietnamese dong (`500 ₫`).
 *
 *   This field is a FALLBACK. The frontend should prefer
 *   `Intl.NumberFormat(locale, { style: 'currency', currency })`
 *   which resolves both symbol and position from the ICU data. The
 *   fallback is used only where `Intl` is not available -- server-side
 *   string templates for emails, plain-text SMS, PDF receipts.
 */

import type {
  CurrencyCode,
  CurrencyMetadata,
} from '@businessplus/shared-types';

/**
 * The complete metadata for every currency in the launch set.
 *
 * `satisfies` (instead of `:` type annotation) keeps the object
 * literal's exact shape while still verifying that it matches
 * `Record<CurrencyCode, CurrencyMetadata>`. If we add a new
 * `CurrencyCode` to shared-types, this file fails to compile until
 * the matching metadata is added -- no silent omissions.
 */
export const CURRENCY_METADATA = {
  // ── Gulf / MENA ──────────────────────────────────────────
  AED: {
    code: 'AED',
    decimals: 2,
    symbol: 'د.إ',
    symbolPosition: 'after',
  },
  SAR: {
    code: 'SAR',
    decimals: 2,
    symbol: 'SR',
    symbolPosition: 'before',
  },
  QAR: {
    code: 'QAR',
    decimals: 2,
    symbol: 'QR',
    symbolPosition: 'before',
  },
  KWD: {
    code: 'KWD',
    decimals: 3,
    symbol: 'KD',
    symbolPosition: 'before',
  },
  BHD: {
    code: 'BHD',
    decimals: 3,
    symbol: 'BD',
    symbolPosition: 'before',
  },
  OMR: {
    code: 'OMR',
    decimals: 3,
    symbol: 'OMR',
    symbolPosition: 'before',
  },

  // ── South Asia ───────────────────────────────────────────
  NPR: {
    code: 'NPR',
    decimals: 2,
    symbol: 'Rs',
    symbolPosition: 'before',
  },
  INR: {
    code: 'INR',
    decimals: 2,
    symbol: '₹',
    symbolPosition: 'before',
  },
  PKR: {
    code: 'PKR',
    decimals: 2,
    symbol: 'Rs',
    symbolPosition: 'before',
  },
  BDT: {
    code: 'BDT',
    decimals: 2,
    symbol: '৳',
    symbolPosition: 'before',
  },
  LKR: {
    code: 'LKR',
    decimals: 2,
    symbol: 'Rs',
    symbolPosition: 'before',
  },

  // ── Anglosphere & Western Europe ─────────────────────────
  USD: {
    code: 'USD',
    decimals: 2,
    symbol: '$',
    symbolPosition: 'before',
  },
  GBP: {
    code: 'GBP',
    decimals: 2,
    symbol: '£',
    symbolPosition: 'before',
  },
  EUR: {
    code: 'EUR',
    decimals: 2,
    symbol: '€',
    symbolPosition: 'before',
  },
  CAD: {
    code: 'CAD',
    decimals: 2,
    symbol: 'CA$',
    symbolPosition: 'before',
  },
  AUD: {
    code: 'AUD',
    decimals: 2,
    symbol: 'A$',
    symbolPosition: 'before',
  },
  NZD: {
    code: 'NZD',
    decimals: 2,
    symbol: 'NZ$',
    symbolPosition: 'before',
  },
  CHF: {
    code: 'CHF',
    decimals: 2,
    symbol: 'CHF',
    symbolPosition: 'before',
  },

  // ── Northern Europe ──────────────────────────────────────
  SEK: {
    code: 'SEK',
    decimals: 2,
    symbol: 'kr',
    symbolPosition: 'after',
  },
  NOK: {
    code: 'NOK',
    decimals: 2,
    symbol: 'kr',
    symbolPosition: 'after',
  },
  DKK: {
    code: 'DKK',
    decimals: 2,
    symbol: 'kr',
    symbolPosition: 'after',
  },

  // ── East Asia ────────────────────────────────────────────
  JPY: {
    code: 'JPY',
    decimals: 0,
    symbol: '¥',
    symbolPosition: 'before',
  },
  KRW: {
    code: 'KRW',
    decimals: 0,
    symbol: '₩',
    symbolPosition: 'before',
  },
  CNY: {
    code: 'CNY',
    decimals: 2,
    symbol: '¥',
    symbolPosition: 'before',
  },
  HKD: {
    code: 'HKD',
    decimals: 2,
    symbol: 'HK$',
    symbolPosition: 'before',
  },
  TWD: {
    code: 'TWD',
    decimals: 2,
    symbol: 'NT$',
    symbolPosition: 'before',
  },
  SGD: {
    code: 'SGD',
    decimals: 2,
    symbol: 'S$',
    symbolPosition: 'before',
  },

  // ── Southeast Asia ───────────────────────────────────────
  MYR: {
    code: 'MYR',
    decimals: 2,
    symbol: 'RM',
    symbolPosition: 'before',
  },
  THB: {
    code: 'THB',
    decimals: 2,
    symbol: '฿',
    symbolPosition: 'before',
  },
  IDR: {
    code: 'IDR',
    decimals: 2,
    symbol: 'Rp',
    symbolPosition: 'before',
  },
  PHP: {
    code: 'PHP',
    decimals: 2,
    symbol: '₱',
    symbolPosition: 'before',
  },
  VND: {
    code: 'VND',
    decimals: 0,
    symbol: '₫',
    symbolPosition: 'after',
  },

  // ── Africa ───────────────────────────────────────────────
  ZAR: {
    code: 'ZAR',
    decimals: 2,
    symbol: 'R',
    symbolPosition: 'before',
  },
  NGN: {
    code: 'NGN',
    decimals: 2,
    symbol: '₦',
    symbolPosition: 'before',
  },
  KES: {
    code: 'KES',
    decimals: 2,
    symbol: 'KSh',
    symbolPosition: 'before',
  },

  // ── Latin America ────────────────────────────────────────
  MXN: {
    code: 'MXN',
    decimals: 2,
    symbol: 'MX$',
    symbolPosition: 'before',
  },
  BRL: {
    code: 'BRL',
    decimals: 2,
    symbol: 'R$',
    symbolPosition: 'before',
  },

  // ── Other ────────────────────────────────────────────────
  TRY: {
    code: 'TRY',
    decimals: 2,
    symbol: '₺',
    symbolPosition: 'before',
  },
} as const satisfies Record<CurrencyCode, CurrencyMetadata>;

/**
 * Type-safe lookup helper.
 *
 * Returns the metadata entry for a currency code. Because
 * `CURRENCY_METADATA` is exhaustively typed against `CurrencyCode`,
 * this function's return type is always a `CurrencyMetadata` -- no
 * `undefined` check needed at the call site.
 */
export function getCurrencyMetadata(code: CurrencyCode): CurrencyMetadata {
  return CURRENCY_METADATA[code];
}

/**
 * Convenience constant: the codes of every supported currency,
 * in the order they should appear in admin dropdowns.
 *
 * Order: the three launch currencies first (AED, USD, NPR) so they
 * appear at the top of any dropdown for quick selection, then the
 * rest grouped by region in the same order they appear in the
 * `CurrencyCode` union in `@businessplus/shared-types/currency.ts`.
 *
 * Keeping this list in the same order as the union means a reader
 * can scroll between the two files and always see matching entries.
 */
export const SUPPORTED_CURRENCY_CODES: readonly CurrencyCode[] = [
  // Launch currencies
  'AED',
  'USD',
  'NPR',
  // Gulf / MENA
  'SAR',
  'QAR',
  'KWD',
  'BHD',
  'OMR',
  // South Asia
  'INR',
  'PKR',
  'BDT',
  'LKR',
  // Anglosphere & Western Europe
  'GBP',
  'EUR',
  'CAD',
  'AUD',
  'NZD',
  'CHF',
  // Northern Europe
  'SEK',
  'NOK',
  'DKK',
  // East Asia
  'JPY',
  'KRW',
  'CNY',
  'HKD',
  'TWD',
  'SGD',
  // Southeast Asia
  'MYR',
  'THB',
  'IDR',
  'PHP',
  'VND',
  // Africa
  'ZAR',
  'NGN',
  'KES',
  // Latin America
  'MXN',
  'BRL',
  // Other
  'TRY',
];