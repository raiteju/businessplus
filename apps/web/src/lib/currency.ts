/**
 * @businessplus/web -- money display formatters
 *
 * Small pure functions for rendering `Money` values as display
 * strings. Every screen that shows a price, subtotal, total, or
 * refund amount imports from here rather than declaring its own
 * formatter.
 *
 * ---------------------------------------------------------------------
 * WHY A DEDICATED MODULE (NOT ADDED TO format.ts)
 * ---------------------------------------------------------------------
 *
 *   `lib/format.ts` exists and declares itself the single source of
 *   truth for DISPLAY FORMATTERS -- but its own file header narrows
 *   the scope: "Small pure functions for rendering TIMESTAMPS
 *   consistently across the Web app." The module is time-scoped.
 *   Its helpers accept `string` and return `string`; it imports
 *   nothing from `@businessplus/shared-types`.
 *
 *   Money formatting is a domain-coupled concern:
 *     - Input is a `Money` object, not a scalar.
 *     - The currency codes are a closed union
 *       (`'AED' | 'USD' | 'NPR'`).
 *     - The output shape is a commercial contract, not a
 *       presentation preference.
 *
 *   Splitting keeps `format.ts` free of domain types (it stays a
 *   general-purpose time module) and keeps money logic in one place
 *   as it grows (parse, symbol lookup, exchange display). The two
 *   modules are peer utilities, not one module -- this is the
 *   correct split for the same reason `lib/catalog.ts` and
 *   `lib/cart.ts` are separate files rather than one `lib/data.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY THE ISO CODE, NOT A SYMBOL
 * ---------------------------------------------------------------------
 *
 *   The marketplace launches in four cities across three currencies:
 *
 *     Dubai / Abu Dhabi  ->  AED
 *     Kathmandu          ->  NPR
 *     New York City      ->  USD
 *
 *   Symbols are ambiguous. Three of the four primary currencies in
 *   this category ($, ₹, ¥) have multiple claimants: `$` is USD,
 *   CAD, AUD, NZD, HKD, SGD, MXN, and a dozen more. `₹` is INR, NPR,
 *   PKR, LKR, and MUR. `¥` is JPY and CNY. A customer glancing at
 *   "NPR 2,500" and "$2,500" needs a code to know which one they
 *   are looking at -- the symbol alone is a trap.
 *
 *   The category standard is the code, not the symbol:
 *   Thumbtack, Angi, Upwork, Fiverr, and Airbnb all render "USD
 *   125.00" (or a code-suffixed variant) whenever the user's
 *   currency might not match the merchant's. For a multi-currency
 *   marketplace the code is the honest answer, and it is what
 *   `Intl.NumberFormat`'s `currencyDisplay: 'code'` produces.
 *
 *   If the product later wants symbols for single-currency locales
 *   (e.g. AED only on the Dubai storefront), that is a locale-aware
 *   variant -- a second function, not a change to this one. This
 *   function's output is stable across environments, which is what
 *   the rest of the app expects.
 *
 * ---------------------------------------------------------------------
 * LOCALE -- FIXED en-US, NOT THE VISITOR'S
 * ---------------------------------------------------------------------
 *
 *   `Intl.NumberFormat` with the visitor's locale would render
 *   "٢٧٥٫٠٠" for an Arabic-locale visitor viewing a $275 order --
 *   technically correct, practically unusable for a marketplace
 *   whose checkout and receipts are legally in English. Worse, the
 *   SERVER does not know the visitor's locale (it is a client
 *   property), so a Server Component render and a Client Component
 *   render of the same order would produce different strings and
 *   hydrate-mismatch.
 *
 *   Fixing the locale to `en-US` makes the output deterministic
 *   across environments -- the same string in the browser, on the
 *   server, and in tests. This matches the design decision already
 *   documented for `formatDateTime` in `lib/format.ts` ("no reliance
 *   on the visitor's OS locale").
 *
 * ---------------------------------------------------------------------
 * CLIENT-SAFE, PURE, ZERO DEPENDENCIES
 * ---------------------------------------------------------------------
 *
 *   Imports only the `Money` TYPE from shared-types (`import type`,
 *   erased at build time). No runtime import. No `next/*`. No Node.
 *   Both Server Components and Client Components can import this
 *   module without pulling the wrong runtime into the bundle.
 *
 *   Same posture as `lib/format.ts`.
 *
 * ---------------------------------------------------------------------
 * GRACEFUL DEGRADATION ON UNKNOWN CURRENCY
 * ---------------------------------------------------------------------
 *
 *   `Money.currency` is a closed union, so the compiler prevents
 *   unknown codes at every internal call site. But the wire is not
 *   typed -- an API regression could send a code outside the union,
 *   and `Intl.NumberFormat` throws a `RangeError` on unrecognised
 *   currency codes. Rather than crash a whole page render on a
 *   malformed amount, this module catches the RangeError and falls
 *   back to a manual `{code} {major}.{minor}` string. The output is
 *   still readable; the failure is silent but safe.
 *
 *   This mirrors the "return empty string for malformed input"
 *   posture of `formatDateTime` -- a bad value degrades, it does not
 *   take the page down.
 */

import type { Money } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

/**
 * The currency codes `Money` carries. Derived from the shared type
 * rather than re-declared, so a fourth currency on the wire requires
 * no change here -- the compiler follows the shared-types source.
 */
type CurrencyCode = Money['currency'];

// -----------------------------------------------------------------------------
// Public formatter
// -----------------------------------------------------------------------------

/**
 * Format a `Money` value as a display string:
 *
 *   { amountMinor: 27500, currency: 'AED' }  ->  "AED 275.00"
 *   { amountMinor: 250000, currency: 'NPR' } ->  "NPR 2,500.00"
 *   { amountMinor: 999, currency: 'USD' }    ->  "USD 9.99"
 *   { amountMinor: 0, currency: 'USD' }      ->  "USD 0.00"
 *
 * Negative amounts render with a leading minus:
 *   { amountMinor: -27500, currency: 'AED' } ->  "-AED 275.00"
 *
 * `Intl.NumberFormat` handles the thousands separator, decimal
 * placement, and sign automatically. The locale is fixed to en-US
 * and the display style is `'code'` -- see the file header for why.
 *
 * Accepts the WHOLE `Money` object rather than `(amountMinor,
 * currency)`. Every call site already holds a `Money` value (from
 * `Order.total`, `OrderItem.subtotal`, `PaymentTransaction.amount`);
 * passing the object keeps call sites short and eliminates the
 * argument-order mistake that a two-arg signature invites. Same
 * discipline as passing `Order` to `OrderRow` instead of destructuring
 * at the call site.
 */
export function formatMoney(money: Money): string {
  // Convert minor units to major. All three launch currencies are
  // two-decimal (AED, USD, NPR), matching the `decimalStringToMinor`
  // helper in the API's webhook service. If a zero-decimal currency
  // (JPY, KRW) ever joins the union, this conversion and the
  // `Money` contract itself both need revisiting -- flag it then,
  // do not pre-optimise for it now.
  const major = money.amountMinor / 100;

  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: money.currency,
      currencyDisplay: 'code',
      // Pin the fraction digits so a whole-dollar amount renders
      // "USD 275.00", not the short "USD 275". Consistency in a
      // receipt-like context matters more than terseness -- and the
      // API always carries minor units, so the "no cents" shortcut
      // would be a UI-side opinion about a wire-side fact.
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(major);
  } catch {
    // RangeError from an unknown currency code. Fall back to a
    // manual, locale-agnostic string. See "GRACEFUL DEGRADATION ON
    // UNKNOWN CURRENCY" in the file header.
    return `${money.currency} ${formatMajorFallback(major)}`;
  }
}

// -----------------------------------------------------------------------------
// Private helpers
// -----------------------------------------------------------------------------

/**
 * Manual two-decimal rendering for the RangeError fallback path.
 *
 * Not a general-purpose formatter -- no thousands separator, no
 * locale awareness. It exists purely so an unknown-currency render
 * produces SOMETHING readable instead of a thrown error. Every
 * well-typed call site will route through `Intl.NumberFormat`;
 * this branch only runs when the wire broke the union.
 */
function formatMajorFallback(major: number): string {
  // `toFixed(2)` gives "-0.00" for negative zero. Normalise to
  // "0.00" so the fallback never renders a signed zero.
  if (Object.is(major, -0)) {
    return '0.00';
  }
  return major.toFixed(2);
}

// -----------------------------------------------------------------------------
// Type re-export -- for call sites that only need the currency union
// -----------------------------------------------------------------------------

/**
 * Re-exported so consumers can type a `Money['currency']` value
 * without reaching into `@businessplus/shared-types` themselves.
 * Common in component props that take a currency code but not a
 * full `Money` object (e.g. an amount-input's currency selector).
 *
 * Same rationale as the shared `ACCESS_TOKEN_COOKIE` constant in
 * `lib/api.ts` -- one module owns the value, every consumer imports
 * from that module.
 */
export type { CurrencyCode };