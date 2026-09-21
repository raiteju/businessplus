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
 * currency unit — cents, fils, paisa, satoshi.
 *
 *   500.00 AED  →  stored as  50000  (fils, 2 decimals)
 *   100.00 USD  →  stored as  10000  (cents, 2 decimals)
 *   250.50 NPR  →  stored as  25050  (paisa, 2 decimals)
 *   1000 JPY    →  stored as   1000  (yen, 0 decimals)
 *
 * This file defines the contract. Arithmetic helpers (add, subtract,
 * multiply, format) live in `apps/api/src/shared/utils/money.ts` — they
 * are runtime code and do not belong in a zero-runtime types package.
 */

// ─────────────────────────────────────────────────────────────
// Currency codes
// ─────────────────────────────────────────────────────────────

/**
 * ISO 4217 currency codes supported by the platform.
 *
 * We start with only the currencies in our four launch markets.
 * Adding a new currency means extending this union AND adding a
 * matching entry to `CURRENCY_METADATA` in `@businessplus/shared-config`.
 *
 * Why a union and not `string`:
 *   A `string` type would accept `'XYZ'` or `'usd'` or `'US'` with no
 *   complaint. The union forces every monetary document to use one of
 *   the exact three-letter uppercase codes we've vetted.
 */
export type CurrencyCode =
  | 'AED' // United Arab Emirates Dirham
  | 'USD' // United States Dollar
  | 'NPR'; // Nepalese Rupee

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
 * Every document that stores money — Quotation, Order, Subscription,
 * CreditWallet, CreditLedger, PaymentTransaction, Refund — uses this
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
   * - For AED, USD, NPR: this is fils / cents / paisa (2 decimal places).
   *   `500.00` → `50000`
   * - For JPY (if we ever add it): this is yen (0 decimal places).
   *   `1000` → `1000`
   *
   * TypeScript's `number` type can exactly represent integers up to
   * 2^53 - 1 (about 9 quadrillion). For minor-unit amounts, this is
   * more than enough — a 90-trillion-dollar quote would still fit.
   *
   * For amounts beyond that (crypto, hyperinflation currencies), we'd
   * switch to `bigint`. Not a concern for fiat AED/USD/NPR.
   */
  readonly amountMinor: number;

  /**
   * The ISO 4217 currency code.
   *
   * Locked to the currency of the job's city. A Dubai customer cannot
   * receive a USD quote for a job in Dubai — the currency comes from
   * `City.currency` at quote-request submission time and stays with
   * the request for its entire lifecycle.
   */
  readonly currency: CurrencyCode;
}

// ─────────────────────────────────────────────────────────────
// Currency metadata (types only)
// ─────────────────────────────────────────────────────────────

/**
 * Static metadata about a currency.
 *
 * The runtime values live in `@businessplus/shared-config` — this
 * interface only describes the shape. The types package stays
 * zero-runtime; the config package holds the actual `const` data.
 *
 * Metadata is used for:
 *   - Display formatting (`Intl.NumberFormat` needs `decimals`).
 *   - Conversion between major and minor units (`10 ** decimals`).
 *   - UI symbol rendering (before/after the number, per locale).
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
   * AED, USD, NPR → 2
   * (JPY → 0, KWD → 3 — examples only; not in our launch set)
   */
  readonly decimals: number;

  /**
   * The currency symbol, for display only.
   *
   * AED → 'د.إ' (Arabic Dirham sign)
   * USD → '$'
   * NPR → 'Rs' (often written 'रू' in Devanagari)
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
   * USD → 'before'  →  '$500.00'
   * NPR → 'after'   →  '500.00 Rs'
   * AED → 'after'   →  '500.00 د.إ'  (in Arabic RTL contexts)
   */
  readonly symbolPosition: 'before' | 'after';
}