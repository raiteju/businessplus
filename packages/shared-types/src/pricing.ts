/**
 * Pricing wire contracts.
 *
 * The pricing model is per-COUNTRY, not global. Every country the
 * platform operates in carries its own price book for credit packs
 * and subscription tiers, expressed in that country's currency and
 * with that country's tax treatment.
 *
 * ─────────────────────────────────────────────────────────────
 * WHY PER-COUNTRY PRICING (NOT FX CONVERSION)
 * ─────────────────────────────────────────────────────────────
 *
 *   The obvious-but-wrong design is "one base price per product,
 *   multiply by the current exchange rate to display". It fails for
 *   three reasons every multi-market product has learned:
 *
 *     1. FX rates move daily. A price that was NPR 1,810 yesterday
 *        is NPR 1,795 today. No real business runs on prices that
 *        change every 24 hours because of currency markets.
 *
 *     2. Purchasing power is not proportional. AED 50 is a normal
 *        credit pack in Dubai; the FX-equivalent NPR 1,810 in
 *        Kathmandu is roughly a day's wage. The "correct" NPR price
 *        is not a conversion, it is a market-tuned decision.
 *
 *     3. Tax regimes differ. UAE has 5% VAT. Nepal has 13% VAT.
 *        India has 18% GST. A converted price does not account for
 *        local tax inclusion rules.
 *
 *   Every serious consumer product (Spotify, Netflix, Uber, Airbnb)
 *   runs independent price books per market. This module models the
 *   same shape.
 *
 * ─────────────────────────────────────────────────────────────
 * WHY THE PRICE BOOK IS DATA (NOT TYPESCRIPT CONSTANTS)
 * ─────────────────────────────────────────────────────────────
 *
 *   An earlier draft of this design kept the price book as `const
 *   CREDIT_PACKS = {...}` in `payment.service.ts`. That meant adding
 *   a new country required a developer to edit code, open a PR, and
 *   wait for deploy. The correct model is:
 *
 *     - Admin adds a Country
 *     - Admin fills in prices for that country
 *     - Country goes live
 *
 *   No developer, no deploy. Prices are DATA, stored in MongoDB,
 *   editable by admins. This module declares only the WIRE SHAPE of
 *   that data; the actual numbers live in the PricingCatalog model
 *   on the API side, edited via the admin console.
 *
 * ─────────────────────────────────────────────────────────────
 * NUANCE 1 -- BILLING COUNTRY IS NOT ALWAYS SERVICE COUNTRY
 * ─────────────────────────────────────────────────────────────
 *
 *   Today a provider serves their home city, and their home city's
 *   country determines their billing currency. That is the correct
 *   default and it is what the resolver reads from
 *   `ProviderProfile.cityId` -> `City.countryId`.
 *
 *   But cross-border service is coming. A UAE-registered consultancy
 *   that later serves Nepal-based customers (remote consulting,
 *   software, translation) has a UAE bank account and UAE tax
 *   residency. Their billing currency is still AED regardless of
 *   where their customers sit.
 *
 *   The professional discipline: `ProviderProfile` will eventually
 *   carry an explicit `billingCountryId` field that defaults to the
 *   home city's country but is independently editable. The catalog
 *   resolver prefers `billingCountryId` when present, and falls
 *   back to `cityId` -> `countryId` when absent.
 *
 *   This wire contract carries the resolver's DECISION transparently
 *   via the `resolutionSource` field. The frontend can render
 *   "Billing to United Arab Emirates" without caring HOW the
 *   resolver arrived there, and a future admin override plugs into
 *   the same field without a contract change.
 *
 * ─────────────────────────────────────────────────────────────
 * NUANCE 2 -- TAX IS COUNTRY-SPECIFIC AND FIRST-CLASS
 * ─────────────────────────────────────────────────────────────
 *
 *   UAE charges 5% VAT. Nepal charges 13% VAT. India charges 18%
 *   GST. EU member states range from 17% to 27%. US states have
 *   independent regimes and some (Delaware, Oregon) charge no sales
 *   tax on digital goods at all.
 *
 *   A price of AED 50 is NOT the same product as a price of NPR
 *   1,800 -- one is tax-inclusive by convention, the other may be
 *   tax-exclusive, and the tax rate differs. The catalog carries
 *   three fields to express this without ambiguity:
 *
 *     - `taxMode: 'inclusive' | 'exclusive'` -- does the displayed
 *       amount already contain tax, or is tax added at checkout?
 *
 *     - `taxRateBasisPoints` -- the rate in basis points (100 = 1%).
 *       UAE 5% -> 500. Nepal 13% -> 1300. Lets us represent 0.25%
 *       rates without decimal arithmetic on money.
 *
 *     - `taxLabel` -- the human-facing name of the tax ("VAT", "GST",
 *       "Sales Tax"). Rendered verbatim on receipts and in the
 *       purchase summary.
 *
 *   Consumer-facing products (Apple, Spotify, Netflix) default to
 *   tax-INCLUSIVE pricing -- the displayed price is the exact charge.
 *   B2B products default to tax-EXCLUSIVE. BusinessPlus is
 *   currently consumer-facing, so `'inclusive'` is the seed value
 *   for every launch country. Admin can flip a country to exclusive
 *   when the tax regime requires it.
 *
 * ─────────────────────────────────────────────────────────────
 * NUANCE 3 -- PRICE EDITS ARE VERSIONED, NOT OVERWRITTEN
 * ─────────────────────────────────────────────────────────────
 *
 *   When an admin changes Full tier from AED 99 to AED 129, existing
 *   subscribers must keep paying AED 99 until their next renewal.
 *   New subscribers pay AED 129. If we simply wrote over the price
 *   field, the next scheduled charge would bill AED 129 to every
 *   existing subscriber -- a serious trust and probably legal
 *   problem.
 *
 *   The catalog therefore carries a `version` integer that
 *   monotonically increases on every activation. Orders snapshot the
 *   version at CHECKOUT time (Order.pricingCatalogVersion). When the
 *   webhook fulfils a subscription, it reads the version from the
 *   Order -- NOT from the current live catalog -- and bills against
 *   the snapshotted price.
 *
 *   This module does not itself enforce versioning (that is the
 *   PricingCatalog model's job); it surfaces `version` on the wire
 *   so:
 *     1. The frontend can display "Prices v3 (updated 2026-10-15)"
 *        in a receipt for audit transparency.
 *     2. Support staff can correlate a support ticket to the exact
 *        price book the customer was charged against.
 *     3. A future admin console can diff two versions side by side.
 *
 *   The alternative design (a `pricing_history` collection with one
 *   row per activation) is equally valid and may be adopted when the
 *   admin console ships. This contract is compatible with both --
 *   the wire only promises that a `version` number exists and is
 *   monotonic, not where it is stored.
 *
 * ─────────────────────────────────────────────────────────────
 * WHY DISCRIMINATED UNIONS FOR AVAILABILITY
 * ─────────────────────────────────────────────────────────────
 *
 *   Both `creditPurchase` and `subscription` are typed as a
 *   discriminated union with an `enabled` flag. This gives callers
 *   compile-time guarantees:
 *
 *     if (catalog.subscription.enabled) {
 *       // TS knows: catalog.subscription.tiers exists
 *     } else {
 *       // TS knows: catalog.subscription.tiers is NOT accessible
 *     }
 *
 *   The alternative (an optional `tiers?: readonly ...[]` field)
 *   forces every caller to write a runtime null check that the
 *   compiler cannot verify. The union makes the check mandatory and
 *   exhaustive.
 *
 *   Real-world use case: a country can have credit packs enabled
 *   but subscriptions disabled (e.g. Nepal on day one, where we
 *   want providers to buy credits but not commit to a monthly plan
 *   until we validate pricing there). The union captures that state
 *   cleanly.
 *
 * ─────────────────────────────────────────────────────────────
 * SCALE TO N COUNTRIES
 * ─────────────────────────────────────────────────────────────
 *
 *   Nothing in this contract is hard-coded to AED, USD, or NPR. When
 *   India goes live with INR, the Country model gets an `INR` row,
 *   the PricingCatalog gets an INR price book with the correct GST
 *   treatment, and every endpoint that consumes these types works
 *   unchanged. The only compile-time gate is the `CurrencyCode`
 *   union in `currency.ts` -- adding a new currency there is the
 *   single edit that unlocks a new market.
 */

import type { CurrencyCode, Money } from './currency';

// ─────────────────────────────────────────────────────────────
// Tax
// ─────────────────────────────────────────────────────────────

/**
 * Whether displayed prices INCLUDE tax or tax is added at checkout.
 *
 *   'inclusive' -- the displayed amount IS the charge. Used by every
 *                  consumer-facing product (Apple App Store, Netflix,
 *                  Spotify, Uber). Standard for marketplace credit
 *                  purchases and consumer subscriptions.
 *
 *   'exclusive' -- the displayed amount EXCLUDES tax; tax is added
 *                  as a separate line at checkout. Used for B2B
 *                  products where the customer is a registered
 *                  business and needs itemized tax. Also used in
 *                  jurisdictions that require explicit tax display
 *                  (some US states, parts of Canada).
 *
 * BusinessPlus seeds every launch country with 'inclusive'. Admin
 * can flip a country when the tax regime requires it, without a
 * schema change.
 */
export type TaxMode = 'inclusive' | 'exclusive';

/**
 * Tax configuration for one country's catalog.
 *
 * All three fields are required when the catalog is active. A
 * country with genuinely zero tax (rare but real: Delaware,
 * Oregon on digital goods) sets `taxRateBasisPoints: 0` and
 * `taxLabel: 'No tax'` (or a regional equivalent).
 */
export interface TaxConfiguration {
  readonly mode: TaxMode;

  /**
   * The tax rate in BASIS POINTS. 100 bp = 1%.
   *
   *   UAE VAT 5%    ->  500
   *   Nepal VAT 13% -> 1300
   *   India GST 18% -> 1800
   *   Germany VAT 19% -> 1900
   *   Delaware 0%   ->    0
   *
   * Basis points (not a decimal percentage) because money math must
   * never use floats. `(amountMinor * rateBps) / 10000` is exact
   * integer arithmetic for every supported rate.
   */
  readonly rateBasisPoints: number;

  /**
   * The human-facing name of the tax. Rendered verbatim on the
   * purchase summary and on receipts.
   *
   *   UAE    -> 'VAT'
   *   Nepal  -> 'VAT'
   *   India  -> 'GST'
   *   US     -> 'Sales tax'
   *   Germany -> 'MwSt'
   *
   * Kept free-form (not an enum) so a country can carry its native
   * abbreviation without a contract update.
   */
  readonly label: string;
}

// ─────────────────────────────────────────────────────────────
// Credit packs
// ─────────────────────────────────────────────────────────────

/**
 * One credit pack available for purchase in a given country.
 *
 * `size` must match a key the API's pricing service recognises (it
 * is the value sent to `POST /payments/credits/purchase`).
 * `amountMinor` is in the country's `currency` (see the catalog
 * response's top-level `currency` field) -- not in AED or any other
 * fixed base.
 */
export interface CreditPackOption {
  /**
   * The number of credits granted on successful payment. Must be a
   * positive integer. Sent verbatim as `packSize` in the checkout
   * request body.
   */
  readonly size: number;

  /**
   * Price in MINOR units of the catalog's currency (fils, paisa,
   * cents). ALWAYS an integer -- see `shared-types/src/currency.ts`
   * for why.
   *
   * When `tax.mode === 'inclusive'`, this amount already contains
   * tax. When `'exclusive'`, tax is added at checkout as a separate
   * line item.
   */
  readonly amountMinor: number;

  /**
   * Whether this pack should render the "Most popular" badge. At
   * most one pack per country should be marked; the frontend
   * tolerates zero or one, and renders no badge if none are marked.
   *
   * Set by admin per country. Different countries may anchor on
   * different pack sizes depending on local buying patterns.
   */
  readonly popular: boolean;
}

// ─────────────────────────────────────────────────────────────
// Subscriptions
// ─────────────────────────────────────────────────────────────

/**
 * The purchasable subscription tiers. `'inactive'` is a sentinel
 * state, not a purchasable tier -- mirrors
 * `CreateSubscriptionCheckoutInput.tier`.
 */
export type PayableSubscriptionTier = 'limited' | 'full';

/**
 * The three billing periods. Mirrors the existing checkout input.
 */
export type PricingBillingPeriod = 'monthly' | 'quarterly' | 'yearly';

/**
 * Per-tier pricing for one country. All three periods are required
 * -- a country with subscription enabled must offer all three, even
 * if the discount curve differs from other countries.
 *
 * If a country wants to hide a period (e.g. no yearly plan), that is
 * a future extension: add an optional `yearly: number | null` and
 * have the UI skip null periods. Not modelled today because no
 * market has asked for it.
 */
export interface SubscriptionTierPricing {
  readonly tier: PayableSubscriptionTier;

  /**
   * Prices in minor units of the catalog's currency. Tax treatment
   * follows the catalog's `tax` configuration -- do not attempt to
   * bake tax into these numbers when `mode === 'exclusive'`.
   */
  readonly monthly: number;
  readonly quarterly: number;
  readonly yearly: number;
}

// ─────────────────────────────────────────────────────────────
// Availability unions
// ─────────────────────────────────────────────────────────────

/**
 * Whether credit-purchase is available in the calling user's country.
 *
 * The `enabled: true` branch carries the packs; the `enabled: false`
 * branch carries a machine-readable reason and a human-readable
 * message. The frontend switches on `enabled` and renders either the
 * purchase form or a "coming soon" state with the message.
 */
export type CreditPurchaseAvailability =
  | {
      readonly enabled: true;
      readonly packs: readonly CreditPackOption[];
    }
  | {
      readonly enabled: false;
      readonly reason: PricingUnavailableReason;
      readonly message: string;
    };

/**
 * Whether subscription is available in the calling user's country.
 * Same union shape as `CreditPurchaseAvailability` -- see that type
 * for the design rationale.
 */
export type SubscriptionAvailability =
  | {
      readonly enabled: true;
      readonly tiers: readonly SubscriptionTierPricing[];
    }
  | {
      readonly enabled: false;
      readonly reason: PricingUnavailableReason;
      readonly message: string;
    };

/**
 * Machine-readable reasons why a pricing feature is unavailable in
 * the caller's country. Frontend uses the reason to pick an
 * appropriate icon / CTA; the human-readable `message` is rendered
 * verbatim.
 *
 * `COUNTRY_NOT_CONFIGURED`  -- no Country row exists for the caller's
 *                              city (data integrity issue; will not
 *                              happen in production but useful for
 *                              staging / dev)
 *
 * `CATALOG_MISSING`         -- Country exists but no active
 *                              PricingCatalog was seeded / activated
 *
 * `FEATURE_DISABLED`        -- PricingCatalog exists and is active,
 *                              but the admin has toggled this
 *                              specific feature off for the country
 *                              (e.g. Nepal on day one: credits yes,
 *                              subscriptions no)
 */
export type PricingUnavailableReason =
  | 'COUNTRY_NOT_CONFIGURED'
  | 'CATALOG_MISSING'
  | 'FEATURE_DISABLED';

// ─────────────────────────────────────────────────────────────
// Resolution source -- Nuance 1
// ─────────────────────────────────────────────────────────────

/**
 * How the API resolved the caller's billing country.
 *
 *   'provider_billing_country' -- the profile carries an explicit
 *                                 `billingCountryId` (the future
 *                                 cross-border case). Highest
 *                                 precedence.
 *
 *   'provider_home_city'       -- the profile's `cityId` was resolved
 *                                 to its country. Today's default
 *                                 path for every provider.
 *
 *   'user_city'                -- a non-provider (customer) whose
 *                                 session carries a resolved city.
 *
 *   'platform_default'         -- resolution failed entirely; the
 *                                 API fell back to
 *                                 `PlatformConfig.defaultCitySlug`'s
 *                                 country. Only happens in dev /
 *                                 staging; production has a real
 *                                 country for every request.
 *
 * Surfaced on the wire so the frontend can display "Billing to UAE"
 * with confidence, and so support staff can see WHY a particular
 * currency was charged in a given case.
 */
export type PricingResolutionSource =
  | 'provider_billing_country'
  | 'provider_home_city'
  | 'user_city'
  | 'platform_default';

// ─────────────────────────────────────────────────────────────
// Catalog response
// ─────────────────────────────────────────────────────────────

/**
 * The complete pricing catalog for the CALLING USER'S COUNTRY.
 *
 * The API resolves the caller's country from their provider profile
 * (billingCountryId OR cityId -> countryId) and returns that
 * country's price book. The frontend NEVER asks for a specific
 * country's catalog directly -- it asks "what can I buy?" and the
 * server answers based on identity.
 *
 * This is the correct pattern for a services marketplace where:
 *   - The provider's billing currency is fixed by their business
 *     location (not their IP, not a session picker)
 *   - Tax and legal compliance follow the business entity
 *   - A provider browsing from another country still pays in their
 *     home currency
 *
 * When a customer (non-provider) calls this endpoint, the response
 * is built from their city resolution instead -- the shape is
 * identical, with `resolutionSource: 'user_city'`.
 */
export interface PricingCatalogResponse {
  /**
   * ISO 3166-1 alpha-2 country code of the resolved country. `null`
   * when the caller's city could not be resolved to a country (data
   * integrity issue -- both availability unions will be `enabled:
   * false` with `COUNTRY_NOT_CONFIGURED`).
   */
  readonly countryCode: string | null;

  /**
   * Human-readable country name for display ("United Arab Emirates",
   * "Nepal", "United States"). `null` in the same failure case as
   * `countryCode`.
   */
  readonly countryName: string | null;

  /**
   * The billing currency for this country's catalog. Every
   * `amountMinor` in this response is expressed in this currency.
   * `null` when the caller's country cannot be resolved.
   */
  readonly currency: CurrencyCode | null;

  /**
   * How the resolver arrived at the country above. See
   * `PricingResolutionSource` for the four possible values.
   *
   * Always populated, even when `countryCode` is null -- in that
   * case it reads `'platform_default'`.
   */
  readonly resolutionSource: PricingResolutionSource;

  /**
   * Tax configuration for this country. `null` only when the country
   * could not be resolved. When non-null, the fields describe how to
   * render prices and how to display the tax line on the receipt.
   */
  readonly tax: TaxConfiguration | null;

  /**
   * Monotonically increasing version of this country's price book.
   * Starts at 1 for the initial seed; bumped by the admin console on
   * every activation. Orders snapshot this value at checkout time so
   * a mid-flight price change never rewrites an existing agreement.
   *
   * `null` when the country could not be resolved.
   */
  readonly version: number | null;

  /**
   * ISO 8601 timestamp of when this version of the catalog was
   * activated. Displayed in receipts and used by support to
   * correlate charges to a specific price book. `null` in the same
   * failure case as `version`.
   */
  readonly activatedAt: string | null;

  /**
   * Whether credit packs can be purchased right now.
   * See `CreditPurchaseAvailability`.
   */
  readonly creditPurchase: CreditPurchaseAvailability;

  /**
   * Whether subscriptions can be purchased right now.
   * See `SubscriptionAvailability`.
   */
  readonly subscription: SubscriptionAvailability;
}

// ─────────────────────────────────────────────────────────────
// Helpers for wire-shape consumers
// ─────────────────────────────────────────────────────────────

/**
 * Narrow a `PricingCatalogResponse` to a fully-resolved state where
 * country, currency, tax, and version are all known. Frontend
 * callers use this to safely access those fields before rendering
 * prices (the base type allows nulls for the unresolved case).
 *
 * Returns `true` when the caller can render a currency-formatted
 * price with a tax label. Returns `false` when the caller must
 * render the "coming soon" / error state instead.
 */
export function isCatalogResolved(
  catalog: PricingCatalogResponse,
): catalog is PricingCatalogResponse & {
  readonly countryCode: string;
  readonly countryName: string;
  readonly currency: CurrencyCode;
  readonly tax: TaxConfiguration;
  readonly version: number;
  readonly activatedAt: string;
} {
  return (
    catalog.countryCode !== null &&
    catalog.countryName !== null &&
    catalog.currency !== null &&
    catalog.tax !== null &&
    catalog.version !== null &&
    catalog.activatedAt !== null
  );
}

/**
 * Build a `Money` value from a minor-units number and a catalog
 * currency, for passing to `formatMoney`. Convenience over
 * hand-constructing `{ amountMinor, currency }` at every call site
 * -- the shape is small but re-typing it invites typos.
 *
 * Does NOT validate `amountMinor`; the caller is responsible for
 * having sourced it from a `CreditPackOption` or
 * `SubscriptionTierPricing`, both of which carry integers by
 * contract.
 */
export function moneyFromCatalog(
  amountMinor: number,
  currency: CurrencyCode,
): Money {
  return { amountMinor, currency };
}

/**
 * Compute the tax component of an amount, in minor units. Uses exact
 * integer arithmetic -- never floats.
 *
 *   - When `tax.mode === 'inclusive'`, the amount ALREADY contains
 *     tax. This function returns the tax portion of that amount, so
 *     the UI can show "AED 50.00 (VAT 5%: AED 2.38)" on a receipt.
 *
 *   - When `tax.mode === 'exclusive'`, the amount EXCLUDES tax.
 *     This function returns 0 -- use `computeTaxToAdd` for the
 *     separate line item that will be added at checkout.
 *
 * Rounds half-up to the nearest minor unit, which matches how every
 * tax authority expects tax to be computed on digital goods. The
 * alternative (banker's rounding) produces penny-discrepancies that
 * show up on audits.
 */
export function computeIncludedTax(
  amountMinor: number,
  tax: TaxConfiguration,
): number {
  if (tax.mode !== 'inclusive' || tax.rateBasisPoints === 0) {
    return 0;
  }
  // Derivation: amount = base * (1 + rate); tax = amount - base.
  // Solving for tax directly: tax = amount * rate / (10000 + rate).
  // Integer-safe because rate is a basis-points integer and the
  // divisor is a constant.
  const numerator = amountMinor * tax.rateBasisPoints;
  const denominator = 10000 + tax.rateBasisPoints;
  return Math.round(numerator / denominator);
}

/**
 * Compute the tax to ADD to a pre-tax amount, in minor units.
 * Mirror of `computeIncludedTax` for the exclusive-tax case.
 *
 * Returns 0 when `tax.mode === 'inclusive'` (tax already in the
 * amount) or when the rate is zero.
 */
export function computeTaxToAdd(
  amountMinor: number,
  tax: TaxConfiguration,
): number {
  if (tax.mode !== 'exclusive' || tax.rateBasisPoints === 0) {
    return 0;
  }
  const numerator = amountMinor * tax.rateBasisPoints;
  return Math.round(numerator / 10000);
}