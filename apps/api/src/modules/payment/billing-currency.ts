/**
 * @businessplus/api -- billing currency rule
 *
 * Which currency the platform CHARGES providers in (credit packs and
 * subscriptions).
 *
 * BUSINESS RULE (2026-12): every market is billed in USD.
 *
 *   - Each country still has its OWN pricing catalog, and the admin
 *     sets that country's prices separately, matched to local
 *     purchasing power (e.g. a 25-credit pack can be USD 29.99 in
 *     the UAE and USD 4.99 in Nepal). Prices are never auto-converted
 *     from one country to another.
 *   - Only the currency is standardised. One billing currency means
 *     one set of PayPal subscription plans and no exchange-rate drift.
 *   - PayPal cannot take AED or NPR anyway (CURRENCY_NOT_SUPPORTED).
 *
 *   Jobs and quotations are unaffected: customers and providers keep
 *   seeing their own country's currency (Country.currency) there.
 */

import type { CurrencyCode } from '@businessplus/shared-types';

/** The single currency all credit packs and subscriptions are charged in. */
export const BILLING_CURRENCY: CurrencyCode = 'USD';

/**
 * The currency a pricing catalog for a country uses. Takes the
 * country's currency so a future per-market exception is a one-line
 * change here, but today every country bills in USD.
 */
export function billingCurrencyFor(_countryCurrency: CurrencyCode): CurrencyCode {
  return BILLING_CURRENCY;
}
