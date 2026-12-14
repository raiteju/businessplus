'use client';

/**
 * @businessplus/web -- provider subscription tiers
 *
 * The interactive island on `/provider/subscription`. Renders a
 * period toggle (monthly / quarterly / yearly) and one card per
 * subscription tier the signed-in provider's country offers. Each
 * card carries its own "Subscribe" button that calls the
 * `createSubscriptionCheckout` Server Action and, on success,
 * redirects the browser to PayPal's hosted approval page.
 *
 * ─────────────────────────────────────────────────────────────
 * PRICES COME FROM PROPS, NOT FROM THIS FILE
 * ─────────────────────────────────────────────────────────────
 *
 *   Before the pricing slice, this file carried a hard-coded table:
 *
 *     const SUBSCRIPTION_PRICING = {
 *       limited: { monthly: 2900, quarterly: 7900, yearly: 29000 },
 *       full:    { monthly: 9900, quarterly: 26900, yearly: 99000 },
 *     };
 *     const PRICING_CURRENCY = 'AED';
 *
 *   Same bug class as the credits form: a Nepal-registered provider
 *   would have seen AED prices. `tiers` and `currency` now arrive as
 *   props from `/provider/subscription/page.tsx`, which fetched them
 *   via `fetchPricingCatalog()`. This file NEVER hard-codes a price
 *   or a currency.
 *
 * ─────────────────────────────────────────────────────────────
 * WHAT REMAINS HARD-CODED (AND WHY THAT IS CORRECT)
 * ─────────────────────────────────────────────────────────────
 *
 *   Two things are still frontend constants:
 *
 *   1. DISPLAY NAMES AND DESCRIPTIONS ("Limited", "Full", plus their
 *      marketing copy). These are UI text, not business data. The
 *      backend catalog carries `tier: 'limited' | 'full'` -- the
 *      stable identifier -- and the frontend maps it to the
 *      human-readable label. Same pattern as `STATUS_LABEL` in
 *      `OrderRow.tsx`.
 *
 *      Localization, when it ships, will move these strings to a
 *      message catalog keyed by tier id. The tier id is the stable
 *      contract; the label is presentation.
 *
 *   2. The period toggle labels and discount hints. Same reasoning
 *      -- the three periods are a fixed set defined by the wire
 *      contract (`PricingBillingPeriod`), and their display strings
 *      are presentation.
 *
 *   Everything else -- every amount, every currency -- is data.
 *
 * ─────────────────────────────────────────────────────────────
 * WHY ONE COMPONENT FOR THE WHOLE MATRIX (NOT PER-CARD BUTTONS)
 * ─────────────────────────────────────────────────────────────
 *
 *   The period toggle is SHARED state between all tier cards. If
 *   each card owned its own toggle, a user switching to Yearly
 *   would have to switch it on every card. Lifting the period to
 *   the page would turn the page into a Client Component and drag
 *   the header + notes into the browser bundle.
 *
 *   One component owns the period, renders all cards, and is the
 *   only thing shipped to the browser.
 *
 * ─────────────────────────────────────────────────────────────
 * EMPTY TIERS -- DEFENSIVE BRANCH (HOOKS-AWARE)
 * ─────────────────────────────────────────────────────────────
 *
 *   The parent page only renders this component when
 *   `catalog.subscription.enabled === true`, and the API's service
 *   layer guarantees a country with subscriptions enabled has both
 *   tiers. So `tiers.length === 0` should not occur.
 *
 *   Defence-in-depth: the empty branch renders a small card. The
 *   empty check runs AFTER all `useState` calls -- see the credits
 *   form for the full reasoning on rules-of-hooks.
 *
 * ─────────────────────────────────────────────────────────────
 * CURRENCY GUARD -- DEFENCE LAYERS, AND WHY THIS COMPONENT HAS NONE
 * ─────────────────────────────────────────────────────────────
 *
 *   Subscriptions require PayPal BILLING PLANS -- one per
 *   (currency, tier, period) combination. Only AED plans exist
 *   today. The system enforces this at two layers:
 *
 *     1. READ PATH -- `pricing.service.resolvePricingForUser` gates
 *        `subscription.enabled` on the catalog's currency being in
 *        `SUBSCRIPTION_SUPPORTED_CURRENCIES`. A non-AED provider
 *        sees `enabled: false` and this component never mounts.
 *
 *     2. WRITE PATH -- `payment.service.createSubscriptionCheckout`
 *        throws `PAYPAL_PLAN_NOT_CONFIGURED` if the currency is not
 *        AED. The Server Action surfaces the error; the form shows
 *        it in the error banner.
 *
 *   A THIRD guard here would be triple redundancy. If the currency
 *   is non-AED, the component never renders. If somehow it did (a
 *   bug in the parent, or a caller that misuses the component), the
 *   Server Action would reject the click and the error banner
 *   would name the cause. Adding a mount-time currency check would
 *   mean shipping a "coming soon" message twice for the same case,
 *   which is worse UX, not better.
 *
 * ─────────────────────────────────────────────────────────────
 * PENDING STATE -- ONE PENDING TIER, ALL BUTTONS DISABLED
 * ─────────────────────────────────────────────────────────────
 *
 *   `pendingTier: PayableSubscriptionTier | null`. When non-null,
 *   ALL buttons are disabled and only the pending one shows the
 *   "Redirecting..." label. This prevents a fast double-click from
 *   firing two checkouts (two Orders, two PayPal resources) during
 *   the brief window between click and redirect.
 *
 *   On success, `pendingTier` is NOT cleared. Same rationale as the
 *   credits form: resetting would re-enable the buttons during the
 *   navigation gap. The page reloads as PayPal's page mounts, which
 *   resets state naturally.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import type {
  BillingPeriod,
  CreateSubscriptionCheckoutInput,
  CurrencyCode,
  Money,
  PayableSubscriptionTier,
  SubscriptionTierPricing,
} from '@businessplus/shared-types';

import {
  changeSubscriptionPlan,
  createSubscriptionCheckout,
} from '../../lib/actions/payment.action';
import { formatMoney } from '../../lib/currency';

import styles from './SubscriptionTiers.module.css';

// ─────────────────────────────────────────────────────────────
// Public props
// ─────────────────────────────────────────────────────────────

/**
 * The plan the provider is on now. When set, the cards switch from
 * "Subscribe" to "Change plan" mode: the current tier + period is
 * shown as "Current plan" and every other option calls the
 * plan-change endpoint instead of starting a new checkout.
 */
export interface CurrentPlanSelection {
  readonly tier: PayableSubscriptionTier;
  readonly billingPeriod: BillingPeriod;
  /**
   * A change PayPal already approved that starts at the next renewal
   * (downgrade / period change). Its card shows "Scheduled for <date>";
   * the current plan's card becomes "Keep <tier>" so the provider can
   * undo it.
   */
  readonly scheduledChange?: {
    readonly tier: PayableSubscriptionTier;
    readonly billingPeriod: BillingPeriod;
    /** Human-readable date the change starts (e.g. "Jan 14, 2027"). */
    readonly startsOn: string;
  } | null;
}

export interface SubscriptionTiersProps {
  /**
   * The subscription tier pricing for the signed-in provider's
   * country, as fetched server-side from `GET /payments/catalog`.
   *
   * Each entry carries the tier identifier (`'limited' | 'full'`)
   * plus three prices (monthly / quarterly / yearly) in minor units
   * of `currency`.
   *
   * Order matters: cards render in the order received. The API
   * returns them in the order stored on the PricingCatalog document
   * (`limited` then `full`, as seeded).
   */
  readonly tiers: readonly SubscriptionTierPricing[];

  /**
   * The currency every price in `tiers` is expressed in. Comes from
   * the same catalog response.
   *
   * Today the API only returns `subscription.enabled: true` when
   * the currency has PayPal plans provisioned (AED). See "CURRENCY
   * GUARD" in the file header.
   */
  readonly currency: CurrencyCode;

  /** Set when the provider already has a plan (change-plan mode). */
  readonly currentPlan?: CurrentPlanSelection | null;
}

// ─────────────────────────────────────────────────────────────
// Display metadata -- keyed by the tier identifier
//
// The tier identifiers ('limited' | 'full') are the STABLE contract
// carried by the wire. These display strings are presentation.
// Localization moves them to a message catalog keyed by the same
// identifier -- no wire change required.
// ─────────────────────────────────────────────────────────────

interface TierDisplay {
  readonly name: string;
  readonly description: string;
}

const TIER_DISPLAY: Readonly<Record<PayableSubscriptionTier, TierDisplay>> = {
  limited: {
    name: 'Limited',
    description:
      'Respond to up to 3 customer leads per billing period. Best ' +
      'for testing the waters or providers working a small service ' +
      'area.',
  },
  full: {
    name: 'Full',
    description:
      'Unlimited lead responses. Best for providers competing in ' +
      'busy markets or handling multiple service categories.',
  },
};

// ─────────────────────────────────────────────────────────────
// Period toggle metadata
// ─────────────────────────────────────────────────────────────

/**
 * Default period on mount. Monthly is the lowest-commitment entry
 * point and the correct default for a first-time visitor.
 */
const DEFAULT_PERIOD: BillingPeriod = 'monthly';

/**
 * Months per period. Used to derive the "effective per-month" rate
 * shown on quarterly and yearly cards.
 */
const PERIOD_MONTHS: Readonly<Record<BillingPeriod, number>> = {
  monthly: 1,
  quarterly: 3,
  yearly: 12,
};

/**
 * Human suffix for the price line, per period. `Record` form so a
 * new period added to the union fails the compile.
 */
const PERIOD_SUFFIX: Readonly<Record<BillingPeriod, string>> = {
  monthly: 'per month',
  quarterly: 'per quarter',
  yearly: 'per year',
};

/**
 * Period toggle options. Fixed set -- the union `BillingPeriod` has
 * three members by wire contract, and they do not vary by country.
 */
interface PeriodMeta {
  readonly id: BillingPeriod;
  readonly label: string;

  /**
   * Short discount callout shown beside the period label. `null`
   * for the monthly rate, which is the baseline every other period
   * is measured against.
   *
   * The percentages are the same across all launch countries because
   * the discount curve (roughly 10% quarterly, 17% yearly) was
   * designed that way. If an admin later customizes per-country
   * discount curves, the label becomes data (computed from
   * `tier[period] / tier.monthly / months`) rather than a constant.
   */
  readonly discountLabel: string | null;
}

const PERIODS: readonly PeriodMeta[] = [
  { id: 'monthly', label: 'Monthly', discountLabel: null },
  { id: 'quarterly', label: 'Quarterly', discountLabel: 'Save ~10%' },
  { id: 'yearly', label: 'Yearly', discountLabel: 'Save ~17%' },
];

// ─────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────

export function SubscriptionTiers({
  tiers,
  currency,
  currentPlan = null,
}: SubscriptionTiersProps) {
  // ALL hooks must be called unconditionally, before any early
  // return. See "EMPTY TIERS -- DEFENSIVE BRANCH (HOOKS-AWARE)".
  const router = useRouter();
  const [period, setPeriod] = useState<BillingPeriod>(
    currentPlan?.billingPeriod ?? DEFAULT_PERIOD,
  );
  const [pendingTier, setPendingTier] = useState<PayableSubscriptionTier | null>(
    null,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // ── Defensive: no tiers ──
  if (tiers.length === 0) {
    return <EmptyCatalogState />;
  }

  async function handleSubscribe(
    tier: PayableSubscriptionTier,
  ): Promise<void> {
    // Defensive -- the disabled buttons already prevent this, but a
    // scripted submit bypasses them.
    if (pendingTier !== null) {
      return;
    }

    setErrorMessage(null);
    setPendingTier(tier);

    const input: CreateSubscriptionCheckoutInput = {
      tier,
      billingPeriod: period,
    };

    // Change-plan mode: switch the existing subscription (PayPal revise).
    if (currentPlan !== null) {
      let change: Awaited<ReturnType<typeof changeSubscriptionPlan>>;
      try {
        change = await changeSubscriptionPlan(input);
      } catch {
        setErrorMessage(
          'Could not reach the server. Please check your connection and try again.',
        );
        setPendingTier(null);
        return;
      }
      if (!change.success) {
        setErrorMessage(change.message);
        setPendingTier(null);
        return;
      }
      if (change.approvalUrl !== null) {
        window.location.href = change.approvalUrl;
        return;
      }
      setPendingTier(null);
      router.refresh();
      return;
    }

    // The Server Action wraps its own errors and always resolves to
    // a result union. The outer try/catch guards against
    // transport-level failures that bypass the action's internal
    // catch.
    let result: Awaited<ReturnType<typeof createSubscriptionCheckout>>;
    try {
      result = await createSubscriptionCheckout(input);
    } catch {
      setErrorMessage(
        'Could not reach the server. Please check your connection and try again.',
      );
      setPendingTier(null);
      return;
    }

    if (!result.success) {
      setErrorMessage(result.message);
      setPendingTier(null);
      return;
    }

    // Success. Full-page cross-origin navigation to PayPal. Do NOT
    // reset `pendingTier` -- see the file header for why.
    window.location.href = result.approvalUrl;
  }

  const anyPending = pendingTier !== null;

  return (
    <div className={styles.wrapper}>
      {/* -- Period toggle -- */}
      <fieldset className={styles.periodFieldset} disabled={anyPending}>
        <legend className={styles.periodLegend}>Billing period</legend>

        <div className={styles.periodRow}>
          {PERIODS.map((p) => {
            const isSelected = period === p.id;
            const optionClass = isSelected
              ? `${styles.periodOption} ${styles.periodOptionSelected}`
              : styles.periodOption;

            return (
              <label key={p.id} className={optionClass}>
                <input
                  type="radio"
                  name="billingPeriod"
                  value={p.id}
                  checked={isSelected}
                  onChange={() => {
                    setPeriod(p.id);
                  }}
                  className={styles.periodInput}
                />
                <span className={styles.periodLabel}>{p.label}</span>
                {p.discountLabel !== null && (
                  <span className={styles.periodDiscount}>
                    {p.discountLabel}
                  </span>
                )}
              </label>
            );
          })}
        </div>
      </fieldset>

      {/* -- Error banner -- */}
      {errorMessage !== null && (
        <div className={styles.errorBanner} role="alert">
          {errorMessage}
        </div>
      )}

      {/* -- Tier cards -- */}
      <div className={styles.tierGrid}>
        {tiers.map((tierPricing) => {
          const display = TIER_DISPLAY[tierPricing.tier];
          const amountMinor = tierPricing[period];
          const priceMoney: Money = {
            amountMinor,
            currency,
          };

          // Effective per-month rate, shown only on non-monthly
          // periods to reduce sticker shock. The "~" prefix is
          // honest about the fact that the rate is rounded -- the
          // actual charge is the period price, not 12x this number.
          const monthsInPeriod = PERIOD_MONTHS[period];
          const effectiveMonthlyMinor = Math.round(
            amountMinor / monthsInPeriod,
          );
          const effectiveMonthlyMoney: Money = {
            amountMinor: effectiveMonthlyMinor,
            currency,
          };

          const isPending = pendingTier === tierPricing.tier;
          const scheduled = currentPlan?.scheduledChange ?? null;
          const isScheduledTarget =
            scheduled !== null &&
            scheduled.tier === tierPricing.tier &&
            scheduled.billingPeriod === period;
          const matchesCurrent =
            currentPlan !== null &&
            currentPlan.tier === tierPricing.tier &&
            currentPlan.billingPeriod === period;
          // With a scheduled change, the current plan's button undoes it.
          const isCurrent = matchesCurrent && scheduled === null;
          const isInert = isCurrent || isScheduledTarget;
          const idleLabel =
            currentPlan === null
              ? `Subscribe to ${display.name}`
              : isScheduledTarget
                ? `Scheduled for ${scheduled?.startsOn ?? 'next renewal'}`
                : isCurrent
                ? 'Current plan'
                : matchesCurrent
                  ? `Keep ${display.name}`
                : currentPlan.tier === tierPricing.tier
                  ? `Switch to ${PERIODS.find((p) => p.id === period)?.label ?? period} billing`
                  : tierPricing.tier === 'full'
                    ? `Upgrade to ${display.name}`
                    : `Downgrade to ${display.name}`;

          return (
            <article key={tierPricing.tier} className={styles.tierCard}>
              <header className={styles.tierHeader}>
                <h3 className={styles.tierName}>{display.name}</h3>
                <p className={styles.tierPrice}>
                  {formatMoney(priceMoney)}
                </p>
                <p className={styles.tierPeriodSuffix}>
                  {PERIOD_SUFFIX[period]}
                </p>
                {period !== 'monthly' && (
                  <p className={styles.tierEffectiveMonthly}>
                    ~{formatMoney(effectiveMonthlyMoney)} / month
                    effective
                  </p>
                )}
              </header>

              <p className={styles.tierDescription}>
                {display.description}
              </p>

              <button
                type="button"
                onClick={() => {
                  void handleSubscribe(tierPricing.tier);
                }}
                disabled={anyPending || isInert}
                aria-busy={isPending}
                className={
                  isInert
                    ? `${styles.tierButton} ${styles.tierButtonCurrent}`
                    : styles.tierButton
                }
              >
                {isPending ? 'Redirecting to PayPal...' : idleLabel}
              </button>
            </article>
          );
        })}
      </div>

      <p className={styles.termsNote}>
        {currentPlan === null
          ? 'Your subscription renews automatically on the period you selected. You can cancel any time from this page -- your plan stays active until the end of the current period.'
          : 'Upgrades apply immediately; the new price is billed from your next renewal. Downgrades and billing-period changes start at your next renewal. PayPal will ask you to confirm the change.'}
      </p>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Empty catalog state
//
// Defensive branch -- see "EMPTY TIERS -- DEFENSIVE BRANCH
// (HOOKS-AWARE)" in the file header.
// ─────────────────────────────────────────────────────────────

function EmptyCatalogState() {
  return (
    <div className={styles.errorBanner} role="alert">
      Subscription pricing is temporarily unavailable for your
      account. Please refresh the page in a moment, or contact
      support if the problem continues.
    </div>
  );
}