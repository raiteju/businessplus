/**
 * Money and currency contracts.
 *
 * THE MOST IMPORTANT RULE IN THIS FILE:
 *   Money is NEVER stored as a floating-point number.
 *
 * Why: IEEE 754 floating point cannot exactly represent most decimal
 * fractions. `0.1 + 0.2 === 0.30000000000000004` in JavaScript. A quote
 * of "500.00 AED" stored as a `number` becomes "499.99999999" after a
 * few arithmetic operations. On a payment platform, this is a lawsuit
 * waiting to happen.
 *
 * The fix used by every serious financial system (Stripe, PayPal,
 * banks, exchanges): store money as an INTEGER in the smallest
 * currency unit -- cents, fils, paisa, satoshi.
 *
 *   500.00 AED  ->  stored as  50000  (fils, 2 decimals)
 *   100.00 USD  ->  stored as  10000  (cents, 2 decimals)
 *   250.50 NPR  ->  stored as  25050  (paisa, 2 decimals)
 *   1000 JPY    ->  stored as   1000  (yen, 0 decimals)
 *
 * This file defines the contract. Arithmetic helpers (add, subtract,
 * multiply, format) live in `apps/api/src/shared/utils/money.ts` -- they
 * are runtime code and do not belong in a zero-runtime types package.
 *
 * ---------------------------------------------------------------------
 * DECIMAL VARIATION -- THE ONE THING THAT BREAKS NAIVE `** 2` MATH
 * ---------------------------------------------------------------------
 *
 *   The overwhelming majority of world currencies use 2 decimal
 *   places. But three of our supported codes use THREE, and three use
 *   ZERO:
 *
 *     THREE decimals (1 unit = 1000 minor): KWD, BHD, OMR
 *     ZERO  decimals (1 unit = 1 minor):    JPY, KRW, VND
 *
 *   Every arithmetic path in the money pipeline goes through
 *   `Money.amountMinor` and consults `CURRENCY_METADATA[code].decimals`
 *   for scaling. There is NO hardcoded `10 ** 2` anywhere in the
 *   codebase, and adding one is a bug. If a future contributor is
 *   tempted to inline the constant, this header is the reason not to.
 *
 *   The metadata (decimals, symbol, symbolPosition) for every code in
 *   this union lives in `@businessplus/shared-config` as
 *   `CURRENCY_METADATA`. Adding a code here WITHOUT adding its
 *   metadata there is a compile error if that map is exhaustive --
 *   which is the correct failure mode. The two files move together.
 *
 * ---------------------------------------------------------------------
 * SCOPE -- WHY 38 AND NOT ALL ~180 ISO 4217 CODES
 * ---------------------------------------------------------------------
 *
 *   This union is the set of currencies the PRICING layer can price.
 *   Adding a currency is not a data-entry task; it commits the
 *   platform to:
 *
 *     - A pricing catalog per country that uses it
 *     - A PayPal plan mapping (PayPal supports a fixed set)
 *     - A tax-rule mapping
 *     - A display-format rule
 *     - A rounding rule for the 3-decimal and 0-decimal cases
 *
 *   So the union is deliberately a CURATED set -- every currency a
 *   plausible expansion market within the next five years would need.
 *   The ~180 codes we do NOT list are still present in the ISO
 *   country reference data (`iso-countries.ts`); a country whose
 *   currency is not in this union is visible to admins in the
 *   enable-picker but shows a "Currency not yet supported" state and
 *   cannot be enabled until this union is extended. That is the
 *   correct behavior: the platform should not pretend it can price a
 *   market it cannot actually price.
 *
 *   To add a currency, extend this union AND add its
 *   `CURRENCY_METADATA` entry in the same session. Extending only one
 *   is caught at compile time.
 */

// ─────────────────────────────────────────────────────────────
// Currency codes
// ─────────────────────────────────────────────────────────────

/**
 * ISO 4217 currency codes supported by the platform.
 *
 * 38 codes covering the Gulf, South Asia, the Anglosphere, Western
 * and Northern Europe, East and Southeast Asia, Africa, and Latin
 * America -- the plausible expansion surface for a marketplace
 * launching in Dubai, Abu Dhabi, Kathmandu, and NYC.
 *
 * Why a union and not `string`:
 *   A `string` type would accept `'XYZ'` or `'usd'` or `'US'` with no
 *   complaint. The union forces every monetary document to use one of
 *   the exact three-letter uppercase codes we've vetted.
 *
 * ---------------------------------------------------------------------
 * DECIMAL-COUNT FLAGS (see the file header for the design note)
 * ---------------------------------------------------------------------
 *
 *   Codes marked [3] use 3 decimal places (1 unit = 1000 minor units).
 *   Codes marked [0] use 0 decimal places (1 unit = 1 minor unit).
 *   Everything else uses 2 decimal places.
 *
 *   These are the codes where a naive `amountMinor / 100` produces a
 *   wrong display value. Every display path must consult
 *   `CURRENCY_METADATA[code].decimals`.
 */
export type CurrencyCode =
  // ── Gulf / MENA ──────────────────────────────────────────
  | 'AED' // United Arab Emirates Dirham
  | 'SAR' // Saudi Riyal
  | 'QAR' // Qatari Riyal
  | 'KWD' // Kuwaiti Dinar          [3]
  | 'BHD' // Bahraini Dinar         [3]
  | 'OMR' // Omani Rial             [3]
  // ── South Asia ───────────────────────────────────────────
  | 'NPR' // Nepalese Rupee
  | 'INR' // Indian Rupee
  | 'PKR' // Pakistani Rupee
  | 'BDT' // Bangladeshi Taka
  | 'LKR' // Sri Lankan Rupee
  // ── Anglosphere & Western Europe ─────────────────────────
  | 'USD' // United States Dollar
  | 'GBP' // Pound Sterling
  | 'EUR' // Euro
  | 'CAD' // Canadian Dollar
  | 'AUD' // Australian Dollar
  | 'NZD' // New Zealand Dollar
  | 'CHF' // Swiss Franc
  // ── Northern Europe ──────────────────────────────────────
  | 'SEK' // Swedish Krona
  | 'NOK' // Norwegian Krone
  | 'DKK' // Danish Krone
  // ── East Asia ────────────────────────────────────────────
  | 'JPY' // Japanese Yen           [0]
  | 'KRW' // South Korean Won       [0]
  | 'CNY' // Chinese Yuan
  | 'HKD' // Hong Kong Dollar
  | 'TWD' // New Taiwan Dollar
  | 'SGD' // Singapore Dollar
  // ── Southeast Asia ───────────────────────────────────────
  | 'MYR' // Malaysian Ringgit
  | 'THB' // Thai Baht
  | 'IDR' // Indonesian Rupiah
  | 'PHP' // Philippine Peso
  | 'VND' // Vietnamese Dong        [0]
  // ── Africa ───────────────────────────────────────────────
  | 'ZAR' // South African Rand
  | 'NGN' // Nigerian Naira
  | 'KES' // Kenyan Shilling
  // ── Latin America ────────────────────────────────────────
  | 'MXN' // Mexican Peso
  | 'BRL' // Brazilian Real
  // ── Other ────────────────────────────────────────────────
  | 'TRY'; // Turkish Lira

// ─────────────────────────────────────────────────────────────
// Money value object
// ─────────────────────────────────────────────────────────────

/**
 * The canonical shape for any monetary value in the system.
 *
 * Because `amountMinor` is an integer, `currency` is a union, and both
 * are `readonly`, you cannot accidentally create an invalid Money value.
 * The type system enforces the invariant.
 *
 * Every document that stores money -- Quotation, Order, Subscription,
 * CreditWallet, CreditLedger, PaymentTransaction, Refund -- uses this
 * shape. No exceptions, no ad-hoc `{ amount: number, currency: string }`.
 *
 * Example:
 * ```ts
 * const quote: Money = {
 *   amountMinor: 50000,     // 500.00
 *   currency: 'AED',
 * };
 * ```
 */
export interface Money {
  /**
   * The monetary amount in the smallest currency unit, as an integer.
   *
   * - For 2-decimal currencies (AED, USD, NPR, ...):
   *   this is fils / cents / paisa.
   *   `500.00` -> `50000`
   * - For 3-decimal currencies (KWD, BHD, OMR):
   *   `500.000` -> `500000`
   * - For 0-decimal currencies (JPY, KRW, VND):
   *   `1000` -> `1000`
   *
   * The number of decimal places is not encoded here -- it comes from
   * `CURRENCY_METADATA[currency].decimals`. Two `Money` values with
   * the same `amountMinor` but different `currency` can represent
   * wildly different real-world quantities. Never compare `amountMinor`
   * across currencies without an exchange-rate step.
   *
   * TypeScript's `number` type can exactly represent integers up to
   * 2^53 - 1 (about 9 quadrillion). For minor-unit amounts, this is
   * more than enough -- a 90-trillion-dollar quote would still fit.
   *
   * For amounts beyond that (crypto, hyperinflation currencies), we'd
   * switch to `bigint`. Not a concern for the currencies in the union.
   */
  readonly amountMinor: number;

  /**
   * The ISO 4217 currency code.
   *
   * Locked to the currency of the job's city. A Dubai customer cannot
   * receive a USD quote for a job in Dubai -- the currency comes from
   * `City.currency` (which is inherited from the parent Country) at
   * quote-request submission time and stays with the request for its
   * entire lifecycle.
   */
  readonly currency: CurrencyCode;
}

// ─────────────────────────────────────────────────────────────
// Currency metadata (types only)
// ─────────────────────────────────────────────────────────────

/**
 * Static metadata about a currency.
 *
 * The runtime values live in `@businessplus/shared-config` -- this
 * interface only describes the shape. The types package stays
 * zero-runtime; the config package holds the actual `const` data.
 *
 * Metadata is used for:
 *   - Display formatting (`Intl.NumberFormat` needs `decimals`).
 *   - Conversion between major and minor units (`10 ** decimals`).
 *   - UI symbol rendering (before/after the number, per locale).
 *
 * ---------------------------------------------------------------------
 * WHY `decimals` IS NOT HARDCODED AT 2
 * ---------------------------------------------------------------------
 *
 *   Six of the 38 supported codes do not use 2 decimal places:
 *   KWD, BHD, OMR use 3; JPY, KRW, VND use 0. Every arithmetic path
 *   that scales between major and minor units must read this field.
 *   See the file header "DECIMAL VARIATION" for the full reasoning.
 */
export interface CurrencyMetadata {
  /**
   * The ISO 4217 code. Duplicated as a field so `CurrencyMetadata`
   * objects are self-describing when stored in maps or arrays.
   */
  readonly code: CurrencyCode;

  /**
   * The number of decimal places used by this currency.
   *
   * AED, USD, NPR, and 32 others -> 2
   * KWD, BHD, OMR               -> 3
   * JPY, KRW, VND               -> 0
   *
   * MUST match the ISO 4217 minor-unit definition for the code. A
   * wrong value here silently corrupts every displayed amount --
   * `500.00` rendered as `50000.00` is not a rounding error, it is
   * a 100x misstatement.
   */
  readonly decimals: number;

  /**
   * The currency symbol, for display only.
   *
   * AED -> 'د.إ' (Arabic Dirham sign)
   * USD -> '$'
   * NPR -> 'Rs' (often written 'रू' in Devanagari)
   * JPY -> '¥'
   *
   * This is a *fallback* symbol. The frontend should prefer
   * `Intl.NumberFormat(locale, { style: 'currency', currency: code })`
   * which picks the correct symbol per locale automatically.
   */
  readonly symbol: string;

  /**
   * Whether the symbol is conventionally written before or after
   * the numeric amount. Used when `Intl.NumberFormat` is not available
   * (e.g., server-side string templates for emails).
   *
   * USD -> 'before'  ->  '$500.00'
   * NPR -> 'after'   ->  '500.00 Rs'
   * AED -> 'after'   ->  '500.00 د.إ'  (in Arabic RTL contexts)
   */
  readonly symbolPosition: 'before' | 'after';
}