/**
 * Subscription tier limits, credit costs, and pricing constants.
 *
 * These are the default values shipped with the platform. They can be
 * overridden per-deployment by updating `PlatformConfig` in the
 * database — but changing them here is the source of truth for a
 * fresh install.
 */

import type { SubscriptionTier } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────
// Quota limits
// ─────────────────────────────────────────────────────────────

/**
 * The number of quotation responses a `limited` tier provider can
 * submit per billing period.
 *
 * This is the "3 responses total across active job references"
 * mentioned in the spec. Resets on each successful subscription
 * renewal.
 */
export const LIMITED_TIER_RESPONSE_QUOTA = 3;

/**
 * The number of quotation responses a `full` tier provider can
 * submit per billing period.
 *
 * `null` means unlimited. Kept as a named constant instead of
 * inlining `null` everywhere so the intent is documented.
 */
export const FULL_TIER_RESPONSE_QUOTA: null = null;

/**
 * The number of quotation responses an `inactive` provider can
 * submit. Zero by definition — they're not subscribed.
 */
export const INACTIVE_TIER_RESPONSE_QUOTA = 0;

/**
 * Maps each tier to its response quota. Used by `entitlement.service`
 * to answer "how many responses does this provider have left?"
 * without a chain of if-statements.
 */
export const TIER_RESPONSE_QUOTAS: Record<
  SubscriptionTier,
  number | null
> = {
  inactive: INACTIVE_TIER_RESPONSE_QUOTA,
  limited: LIMITED_TIER_RESPONSE_QUOTA,
  full: FULL_TIER_RESPONSE_QUOTA,
};

// ─────────────────────────────────────────────────────────────
// Credit costs
// ─────────────────────────────────────────────────────────────

/**
 * Number of credits deducted from a provider's wallet for each
 * quotation submitted when the credit system is enabled and
 * `isQuoteRequestFree` is false.
 *
 * One credit = one response. Simple by design — no tiered pricing
 * based on service value or city, because complexity here creates
 * support burden and provider confusion.
 */
export const CREDITS_PER_QUOTATION = 1;

/**
 * The pack sizes a provider can purchase in a single transaction.
 *
 * Bigger packs offer a small per-credit discount. Values chosen so
 * that each pack is roughly one month of typical activity for a
 * small, medium, or large provider.
 */
export const CREDIT_PACK_SIZES: readonly number[] = [10, 50, 100];

/**
 * Discount multipliers applied to each pack (before currency-specific
 * pricing). A multiplier of `0.95` means "5% off the per-credit price."
 *
 * The key is the pack size; the value is the discount multiplier.
 * Missing keys default to `1.0` (no discount).
 */
export const CREDIT_PACK_DISCOUNTS: Readonly<Record<number, number>> = {
  10: 1.0,
  50: 0.95,
  100: 0.9,
};

// ─────────────────────────────────────────────────────────────
// Subscription pricing (in minor units, per currency)
// ─────────────────────────────────────────────────────────────

/**
 * The base price of a subscription, expressed in USD minor units
 * (cents). Used as the anchor for currency conversion.
 *
 * `limited` is intentionally affordable — it's the entry point to
 * monetization. `full` is priced to be appealing for established
 * providers who win a meaningful volume of jobs.
 */
export const SUBSCRIPTION_BASE_PRICE_USD_CENTS = {
  limited: 1999, // $19.99
  full: 4999, // $49.99
} as const;

/**
 * The multiplier applied to the base price for each billing period.
 * Monthly is 1.0; longer periods offer discounts to encourage
 * retention and reduce payment processing overhead.
 */
export const BILLING_PERIOD_MULTIPLIERS = {
  monthly: 1.0,
  quarterly: 2.7,  // 3 months at 10% off
  yearly: 10.0,    // 12 months at ~17% off
} as const;

/**
 * The number of months each billing period covers. Used to compute
 * renewal dates and prorated credits.
 */
export const BILLING_PERIOD_MONTHS = {
  monthly: 1,
  quarterly: 3,
  yearly: 12,
} as const;

// ─────────────────────────────────────────────────────────────
// Tier capabilities
// ─────────────────────────────────────────────────────────────

/**
 * What each tier can see and do. Used as a single lookup so that
 * entitlement decisions are data-driven rather than hardcoded in
 * multiple services.
 */
export interface TierCapabilities {
  readonly canViewFullLead: boolean;
  readonly canViewContactDetails: boolean;
  readonly canRespondToLeads: boolean;
  readonly unlimitedResponses: boolean;
  readonly displayLabel: string;
  readonly displayDescription: string;
}

/**
 * Capability definitions per tier.
 *
 * `inactive` providers still see leads (so they can see the value
 * they're missing), but with masked client data. This is the
 * primary conversion lever — "upgrade to see who's asking."
 */
export const TIER_CAPABILITIES: Record<SubscriptionTier, TierCapabilities> = {
  inactive: {
    canViewFullLead: false,
    canViewContactDetails: false,
    canRespondToLeads: false,
    unlimitedResponses: false,
    displayLabel: 'Inactive',
    displayDescription: 'Upgrade to respond to leads and see client details.',
  },
  limited: {
    canViewFullLead: true,
    canViewContactDetails: false,
    canRespondToLeads: true,
    unlimitedResponses: false,
    displayLabel: 'Limited Access',
    displayDescription: `Respond to up to ${LIMITED_TIER_RESPONSE_QUOTA} leads per period.`,
  },
  full: {
    canViewFullLead: true,
    canViewContactDetails: true,
    canRespondToLeads: true,
    unlimitedResponses: true,
    displayLabel: 'Full Access',
    displayDescription: 'Unlimited responses within your region.',
  },
};

// ─────────────────────────────────────────────────────────────
// Expiry windows
// ─────────────────────────────────────────────────────────────

/**
 * Days before a subscription's `currentPeriodEndsAt` when the
 * "subscription expiring soon" notification fires.
 */
export const SUBSCRIPTION_EXPIRY_WARNING_DAYS = 7;

/**
 * Number of credits below which the "credits low" notification fires.
 * Set so providers have time to top up before they run out and miss
 * leads.
 */
export const LOW_CREDITS_THRESHOLD = 3;

/**
 * When a subscription lapses and enters `past_due`, this many days
 * of grace period are given before the tier drops to `inactive`.
 * Prevents a missed payment from instantly locking out an active
 * provider.
 */
export const SUBSCRIPTION_GRACE_PERIOD_DAYS = 3;