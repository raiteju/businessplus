/**
 * Subscription management for providers: read the current plan,
 * cancel it, and change plan (upgrade / downgrade / billing period).
 *
 * HOW PLAN CHANGES WORK (PayPal "revise subscription")
 *
 *   1. `requestPlanChange` asks PayPal to switch the subscription to
 *      the new plan. PayPal answers with an approval link: the
 *      subscriber must re-consent on PayPal. We record the request as
 *      `pendingChangeStatus: 'awaiting_approval'`.
 *   2. PayPal sends the browser to
 *      `GET /payments/subscriptions/change/return/:subscriptionId`,
 *      which calls `confirmPlanChange`. We read the subscription back
 *      from PayPal and only trust the change if PayPal's `plan_id`
 *      now matches the requested plan.
 *   3. Then:
 *        - UPGRADE (Limited -> Full): applied immediately -- the
 *          provider gets Full access now. PayPal bills the new price
 *          from the next billing cycle (it has no proration; this was
 *          a deliberate product decision).
 *        - DOWNGRADE or billing-period change: marked `scheduled`
 *          and applied by the renewal webhook (`PAYMENT.SALE.COMPLETED`)
 *          at the start of the next period, so the provider keeps
 *          what they already paid for.
 *
 * HOW CANCEL WORKS
 *
 *   PayPal cancellation is immediate (no more charges), but the
 *   provider keeps access until `currentPeriodEndsAt`. We set
 *   `cancelAtPeriodEnd: true`; `resolveActiveSubscription` expires the
 *   row once the period is over.
 */

import { ApiError } from '../../shared/core/ApiError';
import {
  isTierUpgrade,
  resolveActiveSubscription,
  responseLimitForTier,
} from '../subscription/subscription-lifecycle';
import * as subscriptionRepo from '../subscription/subscription.repository';

import { resolvePaypalPlanId } from './payment.service';
import * as paypal from './paypal.client';
import * as pricingService from './pricing.service';

import type {
  BillingPeriod,
  ChangeSubscriptionPlanInput,
  ChangeSubscriptionPlanResult,
  CurrentSubscriptionView,
  PayableSubscriptionTier,
} from '@businessplus/shared-types';
import type { MoneySubdoc } from '../../shared/models/money.schema';
import type { LeanSubscription } from '../subscription/subscription.repository';

/** Outcome of the PayPal return after a plan-change approval. */
export type PlanChangeOutcome =
  | 'applied'    // upgrade is live now
  | 'scheduled'  // applies at next renewal
  | 'reverted'   // provider switched back to their current plan
  | 'pending'    // PayPal has not confirmed the new plan yet
  | 'none';      // nothing to confirm (stale or repeated link)

// ─────────────────────────────────────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────────────────────────────────────

export async function getCurrentSubscription(
  userId: string,
): Promise<CurrentSubscriptionView | null> {
  const sub = await resolveActiveSubscription(userId);
  return sub === null ? null : toView(sub);
}

// ─────────────────────────────────────────────────────────────────────────────
// Cancel
// ─────────────────────────────────────────────────────────────────────────────

export async function cancelSubscription(
  userId: string,
): Promise<CurrentSubscriptionView> {
  const sub = await requireActiveSubscription(userId);

  // Idempotent: a second click just returns the current state.
  if (sub.cancelAtPeriodEnd === true) {
    return requireView(sub);
  }

  if (sub.paypalSubscriptionId) {
    try {
      await paypal.cancelSubscription(
        sub.paypalSubscriptionId,
        'Cancelled by the provider in BusinessPlus',
      );
    } catch (err) {
      // 422 = PayPal already considers it cancelled (e.g. the provider
      // cancelled from their PayPal account). Carry on and record it.
      const alreadyCancelled =
        err instanceof paypal.PaypalApiError && err.httpStatus === 422;
      if (!alreadyCancelled) {
        throw toGatewayError(err, 'PayPal could not cancel the subscription.');
      }
    }
  }

  const updated = await subscriptionRepo.patchSubscription(sub._id.toString(), {
    cancelAtPeriodEnd: true,
    cancelledAt: new Date(),
    pendingTier: null,
    pendingBillingPeriod: null,
    pendingChangeStatus: null,
  });

  return requireView(updated ?? sub);
}

// ─────────────────────────────────────────────────────────────────────────────
// Change plan
// ─────────────────────────────────────────────────────────────────────────────

export async function requestPlanChange(
  userId: string,
  input: ChangeSubscriptionPlanInput,
): Promise<ChangeSubscriptionPlanResult> {
  const sub = await requireActiveSubscription(userId);

  if (sub.cancelAtPeriodEnd === true) {
    throw ApiError.conflict(
      `Your plan is cancelled and ends on ${formatDate(sub.currentPeriodEndsAt)}. ` +
        'You can subscribe to a new plan after that date.',
      { code: 'SUBSCRIPTION_CANCELLED' },
    );
  }
  if (!sub.paypalSubscriptionId) {
    throw ApiError.conflict(
      'This plan was not set up through PayPal and cannot be changed here. Please contact support.',
      { code: 'SUBSCRIPTION_NOT_PAYPAL' },
    );
  }

  const isCurrentPlan =
    input.tier === sub.tier && input.billingPeriod === sub.billingPeriod;
  if (isCurrentPlan && !sub.pendingChangeStatus) {
    throw ApiError.badRequest('You are already on this plan.', {
      code: 'SAME_PLAN',
    });
  }

  const planId = resolvePaypalPlanId(input.tier, input.billingPeriod);
  const subscriptionId = sub._id.toString();

  let approvalUrl: string | null;
  try {
    const result = await paypal.reviseSubscription({
      subscriptionId: sub.paypalSubscriptionId,
      planId,
      returnUrl: buildChangeUrl('return', subscriptionId),
      cancelUrl: buildChangeUrl('cancel', subscriptionId),
    });
    approvalUrl = result.approvalUrl;
  } catch (err) {
    throw toGatewayError(err, 'PayPal could not change the plan.');
  }

  const updated = await subscriptionRepo.patchSubscription(subscriptionId, {
    pendingTier: input.tier,
    pendingBillingPeriod: input.billingPeriod,
    pendingChangeStatus: 'awaiting_approval',
  });

  // No consent step needed (card subscribers): PayPal already switched.
  if (approvalUrl === null && updated !== null) {
    await applyApprovedChange(updated);
  }

  return { approvalUrl };
}

/**
 * Called when PayPal redirects back after the provider approved a plan
 * change. Verifies against PayPal before changing anything.
 * Never throws -- the caller always redirects the browser.
 */
export async function confirmPlanChange(
  subscriptionId: string,
): Promise<PlanChangeOutcome> {
  try {
    const sub = await subscriptionRepo.findSubscriptionById(subscriptionId);
    if (
      sub === null ||
      sub.status !== 'active' ||
      sub.pendingChangeStatus !== 'awaiting_approval' ||
      !isPayableTier(sub.pendingTier) ||
      !sub.pendingBillingPeriod ||
      !sub.paypalSubscriptionId
    ) {
      return 'none';
    }

    const expectedPlanId = resolvePaypalPlanId(
      sub.pendingTier,
      sub.pendingBillingPeriod,
    );
    const paypalSub = await paypal.getSubscription(sub.paypalSubscriptionId);
    if (paypalSub.rawResponse.plan_id !== expectedPlanId) {
      return 'pending';
    }

    return await applyApprovedChange(sub);
  } catch (err) {
    console.warn('[subscription] plan change confirmation failed', {
      subscriptionId,
      message: err instanceof Error ? err.message : String(err),
    });
    return 'pending';
  }
}

/**
 * The provider backed out on PayPal's approval page. PayPal keeps the
 * old plan, so we just forget the request. Never throws.
 */
export async function abandonPlanChange(subscriptionId: string): Promise<void> {
  try {
    const sub = await subscriptionRepo.findSubscriptionById(subscriptionId);
    if (sub !== null && sub.pendingChangeStatus === 'awaiting_approval') {
      await subscriptionRepo.patchSubscription(subscriptionId, {
        pendingTier: null,
        pendingBillingPeriod: null,
        pendingChangeStatus: null,
      });
    }
  } catch (err) {
    console.warn('[subscription] abandon plan change failed', {
      subscriptionId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Private helpers
// ─────────────────────────────────────────────────────────────────────────────

async function applyApprovedChange(
  sub: LeanSubscription,
): Promise<PlanChangeOutcome> {
  const subscriptionId = sub._id.toString();
  const targetTier = sub.pendingTier;
  const targetPeriod = sub.pendingBillingPeriod;
  if (!isPayableTier(targetTier) || !targetPeriod) {
    return 'none';
  }

  const clearPending = {
    pendingTier: null,
    pendingBillingPeriod: null,
    pendingChangeStatus: null,
  } as const;

  // Switched back to the plan they are already on: drop the change.
  if (targetTier === sub.tier && targetPeriod === sub.billingPeriod) {
    await subscriptionRepo.patchSubscription(subscriptionId, clearPending);
    return 'reverted';
  }

  if (isTierUpgrade(sub.tier, targetTier)) {
    const price = await lookupPrice(
      sub.providerId.toString(),
      targetTier,
      targetPeriod,
    );
    await subscriptionRepo.patchSubscription(subscriptionId, {
      tier: targetTier,
      billingPeriod: targetPeriod,
      responseLimit: responseLimitForTier(targetTier),
      ...(price !== null ? { pricePerPeriod: price } : {}),
      ...clearPending,
    });
    return 'applied';
  }

  await subscriptionRepo.patchSubscription(subscriptionId, {
    pendingChangeStatus: 'scheduled',
  });
  return 'scheduled';
}

async function requireActiveSubscription(
  userId: string,
): Promise<LeanSubscription> {
  const sub = await resolveActiveSubscription(userId);
  if (sub === null) {
    throw ApiError.notFound('You do not have an active subscription.', {
      code: 'NO_ACTIVE_SUBSCRIPTION',
    });
  }
  return sub;
}

/** Price of a tier/period in the provider's catalog, or null if unavailable. */
async function lookupPrice(
  providerId: string,
  tier: PayableSubscriptionTier,
  period: BillingPeriod,
): Promise<MoneySubdoc | null> {
  try {
    const { catalog, currency } =
      await pricingService.getActiveCatalogForProviderOrThrow(providerId);
    const pricing = catalog.subscriptions.find((t) => t.tier === tier);
    return pricing === undefined
      ? null
      : { amountMinor: pricing[period], currency };
  } catch {
    return null;
  }
}

function isPayableTier(
  tier: string | null | undefined,
): tier is PayableSubscriptionTier {
  return tier === 'limited' || tier === 'full';
}

function toView(sub: LeanSubscription): CurrentSubscriptionView | null {
  if (!isPayableTier(sub.tier)) {
    return null;
  }
  const pendingChange =
    sub.pendingChangeStatus &&
    isPayableTier(sub.pendingTier) &&
    sub.pendingBillingPeriod
      ? {
          tier: sub.pendingTier,
          billingPeriod: sub.pendingBillingPeriod,
          status: sub.pendingChangeStatus,
        }
      : null;

  return {
    id: sub._id.toString(),
    tier: sub.tier,
    status: sub.status,
    billingPeriod: sub.billingPeriod,
    pricePerPeriod:
      sub.pricePerPeriod === null
        ? null
        : {
            amountMinor: sub.pricePerPeriod.amountMinor,
            currency: sub.pricePerPeriod.currency,
          },
    responsesUsed: sub.responsesUsed,
    responseLimit: sub.responseLimit,
    startedAt: sub.startedAt.toISOString(),
    currentPeriodEndsAt: sub.currentPeriodEndsAt.toISOString(),
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd === true,
    cancelledAt: sub.cancelledAt ? sub.cancelledAt.toISOString() : null,
    pendingChange,
  };
}

function requireView(sub: LeanSubscription): CurrentSubscriptionView {
  const view = toView(sub);
  if (view === null) {
    throw ApiError.internal('Subscription has an invalid tier.', {
      code: 'SUBSCRIPTION_INVALID_TIER',
    });
  }
  return view;
}

function buildChangeUrl(kind: 'return' | 'cancel', subscriptionId: string): string {
  const base = process.env.API_BASE_URL ?? 'http://localhost:5000';
  return `${base}/api/v1/payments/subscriptions/change/${kind}/${subscriptionId}`;
}

function formatDate(date: Date): string {
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function toGatewayError(err: unknown, message: string): unknown {
  if (err instanceof paypal.PaypalApiError) {
    return ApiError.badGateway(message, {
      code: 'PAYPAL_API_ERROR',
      metadata: {
        paypalErrorName: err.paypalErrorName,
        httpStatus: err.httpStatus,
      },
    });
  }
  if (err instanceof paypal.PaypalConfigError) {
    return ApiError.internal(err.message, { code: 'PAYPAL_CONFIG_MISSING' });
  }
  return err;
}
