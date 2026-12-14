/**
 * Subscription, tier, and credit contracts.
 *
 * Tiers gate what a provider can see and do. Credits are the
 * currency of the per-quotation fee (when the platform is monetized).
 *
 * The entire subsystem is toggled by `PlatformConfig.subscriptionEnabled`.
 * In `launch` mode, every provider behaves as if they have `full` tier
 * and credits are irrelevant.
 */

import type { Money } from './currency';

// ─────────────────────────────────────────────────────────────
// Tiers
// ─────────────────────────────────────────────────────────────

/**
 * Provider access tier.
 *
 * - `inactive` — no subscription; leads visible but blurred
 * - `limited`  — up to 3 responses total across active jobs
 * - `full`     — unlimited responses within region
 */
export type SubscriptionTier = 'inactive' | 'limited' | 'full';

/**
 * Subscription lifecycle status.
 */
export type SubscriptionStatus =
  | 'active'
  | 'past_due'
  | 'cancelled'
  | 'expired';

/**
 * Billing period for the subscription plan.
 */
export type BillingPeriod = 'monthly' | 'quarterly' | 'yearly';

// ─────────────────────────────────────────────────────────────
// Subscription
// ─────────────────────────────────────────────────────────────

/**
 * A provider's active or past subscription.
 *
 * Only one subscription per provider can be `active` at a time.
 * Historical subscriptions are kept with `status: 'expired'` or
 * `'cancelled'` for audit purposes.
 */
export interface Subscription {
  readonly id: string;
  readonly providerId: string;
  readonly tier: SubscriptionTier;
  readonly status: SubscriptionStatus;
  readonly billingPeriod: BillingPeriod;

  /**
   * Amount charged per billing period. Null in `launch` mode or for
   * providers who received a comp subscription.
   */
  readonly pricePerPeriod: Money | null;

  /**
   * How many quotation responses this subscription has consumed in
   * its current period. Only meaningful for `limited` tier — resets
   * on every successful renewal. Ignored for `full` tier.
   */
  readonly responsesUsed: number;

  /**
   * The maximum allowed by the tier. For `limited` this is 3. For
   * `full` this is `null` (unlimited). Denormalized from tier config
   * at creation time so changing the tier limit later doesn't
   * retroactively alter existing subscriptions.
   */
  readonly responseLimit: number | null;

  /**
   * PayPal subscription ID for auto-renewal. Null for comp subscriptions.
   */
  readonly paypalSubscriptionId: string | null;

  readonly startedAt: string;
  readonly currentPeriodEndsAt: string;
  readonly cancelledAt: string | null;
  readonly expiresAt: string | null;

  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Credit wallet
// ─────────────────────────────────────────────────────────────

/**
 * A provider's credit wallet.
 *
 * Credits are an alternative to subscriptions for providers who
 * prefer pay-per-quotation. One credit = one quotation submission
 * when `isQuoteRequestFree` is false.
 *
 * The wallet stores only the current balance. Every change is
 * recorded in `CreditLedger` for audit and dispute resolution.
 */
export interface CreditWallet {
  readonly id: string;
  readonly providerId: string;

  /**
   * Current credit balance. Never negative — the service layer
   * rejects debits that would take it below zero.
   */
  readonly balance: number;

  /**
   * Lifetime credits purchased (for reporting only).
   */
  readonly totalPurchased: number;

  /**
   * Lifetime credits consumed (for reporting only).
   */
  readonly totalConsumed: number;

  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * Reasons a credit ledger entry was created.
 */
export type CreditLedgerReason =
  | 'purchase'          // Provider bought credits
  | 'quotation_charge'  // Credit deducted for submitting a quotation
  | 'refund'            // Refund for a failed or withdrawn quotation
  | 'admin_adjustment'  // Manual grant or correction by an admin
  | 'promotional_grant'; // Free credits as part of a promotion

/**
 * An immutable audit entry for every wallet balance change.
 *
 * Append-only. Never updated, never deleted. Corrections are made
 * by inserting a compensating entry.
 */
export interface CreditLedger {
  readonly id: string;
  readonly walletId: string;
  readonly providerId: string;
  readonly reason: CreditLedgerReason;

  /**
   * Signed delta applied to the wallet. Positive for credits added,
   * negative for credits consumed.
   */
  readonly delta: number;

  /**
   * Snapshot of the balance after this entry was applied. Denormalized
   * so we can reconstruct history without replaying every entry.
   */
  readonly balanceAfter: number;

  /**
   * What triggered this entry. `null` for purchases and admin actions.
   * Set to the quotation ID for `quotation_charge` and `refund`.
   */
  readonly referenceType: string | null;
  readonly referenceId: string | null;

  /**
   * Idempotency key for the originating request. Prevents double-charging
   * if a request is retried. Unique per ledger entry.
   */
  readonly idempotencyKey: string;

  readonly createdAt: string;
}

// ─────────────────────────────────────────────────────────────
// Entitlement view
// ─────────────────────────────────────────────────────────────

/**
 * The computed access state for a provider.
 *
 * Returned by `entitlement.service` on every gate check. Combines
 * subscription, wallet, platform mode, and quota into a single
 * decision-ready shape.
 */
export interface Entitlement {
  readonly providerId: string;
  readonly tier: SubscriptionTier;
  readonly canViewLeads: boolean;
  readonly canRespond: boolean;

  /**
   * Responses remaining in the current period. `null` means unlimited
   * (i.e., `full` tier or subscription system disabled).
   */
  readonly responsesRemaining: number | null;

  /**
   * Credits available for per-quotation charges. `null` when the
   * credit system is disabled (`isQuoteRequestFree: true`).
   */
  readonly creditBalance: number | null;

  /**
   * Human-readable explanation of what the provider needs to do to
   * upgrade (e.g., "Subscribe to respond", "Buy credits"). Null when
   * no upgrade is needed.
   */
  readonly upgradePrompt: string | null;
}

// ─────────────────────────────────────────────────────────────
// Input DTOs
// ─────────────────────────────────────────────────────────────

/**
 * Request body for `POST /subscriptions/checkout` — provider initiates
 * a subscription purchase via PayPal.
 */
export interface CreateSubscriptionCheckoutInput {
  readonly tier: Exclude<SubscriptionTier, 'inactive'>;
  readonly billingPeriod: BillingPeriod;
}

/**
 * Response from `POST /subscriptions/checkout`.
 */
export interface SubscriptionCheckoutResult {
  readonly subscriptionId: string;
  readonly approvalUrl: string;
}

/**
 * Request body for `POST /credits/purchase` — provider buys a credit pack.
 */
export interface PurchaseCreditsInput {
  readonly packSize: number;
}

/**
 * Response from `POST /credits/purchase`.
 */
export interface PurchaseCreditsResult {
  readonly orderId: string;
  readonly approvalUrl: string;
  readonly amount: Money;
  readonly credits: number;
}

// ---------------------------------------------------------------------------
// Subscription management (current plan, cancel, change plan)
// ---------------------------------------------------------------------------

/**
 * A plan change the provider requested but that is not live yet.
 *
 *   awaiting_approval -- we asked PayPal to switch plans; the provider
 *                        has not re-consented on PayPal yet.
 *   scheduled         -- PayPal approved; the change applies at the
 *                        next renewal (downgrades and period changes).
 *
 * Upgrades (Limited -> Full) never sit in `scheduled`: they apply the
 * moment PayPal confirms, and the new price bills from the next renewal.
 */
export type PendingPlanChangeStatus = 'awaiting_approval' | 'scheduled';

export interface PendingPlanChange {
  readonly tier: Exclude<SubscriptionTier, 'inactive'>;
  readonly billingPeriod: BillingPeriod;
  readonly status: PendingPlanChangeStatus;
}

/**
 * The provider's live subscription, shaped for the subscription page.
 * Returned by `GET /payments/subscriptions/current`.
 */
export interface CurrentSubscriptionView {
  readonly id: string;
  readonly tier: Exclude<SubscriptionTier, 'inactive'>;
  readonly status: SubscriptionStatus;
  readonly billingPeriod: BillingPeriod;
  readonly pricePerPeriod: Money | null;
  readonly responsesUsed: number;
  readonly responseLimit: number | null;
  readonly startedAt: string;
  readonly currentPeriodEndsAt: string;
  /** True once the provider cancelled: access continues until `currentPeriodEndsAt`, then the plan expires. */
  readonly cancelAtPeriodEnd: boolean;
  readonly cancelledAt: string | null;
  readonly pendingChange: PendingPlanChange | null;
}

export interface CurrentSubscriptionResponse {
  readonly subscription: CurrentSubscriptionView | null;
}

/** Body of `POST /payments/subscriptions/change`. */
export interface ChangeSubscriptionPlanInput {
  readonly tier: Exclude<SubscriptionTier, 'inactive'>;
  readonly billingPeriod: BillingPeriod;
}

/**
 * Result of a plan-change request. PayPal requires the subscriber to
 * re-consent, so `approvalUrl` is normally set and the browser must be
 * sent there. It is null only when PayPal applied the change without
 * a consent step.
 */
export interface ChangeSubscriptionPlanResult {
  readonly approvalUrl: string | null;
}
