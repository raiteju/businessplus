/**
 * Subscription lifecycle helpers shared by the entitlement check, the
 * subscription-management endpoints and the PayPal webhook handler.
 *
 * WHY "LAZY" EXPIRY
 *
 *   When a provider cancels, PayPal stops billing straight away, but
 *   the provider has already paid for the current period. So the row
 *   stays `status: 'active'` with `cancelAtPeriodEnd: true` until
 *   `currentPeriodEndsAt`. Instead of a cron job flipping it to
 *   `expired` at the exact moment, every read that matters goes
 *   through `resolveActiveSubscription`, which expires the row the
 *   first time it is read after the period end. No timer to miss,
 *   no worker dependency.
 *
 *   Rows that are NOT cancelled are never expired here: if a renewal
 *   is late, PayPal's own webhooks (`PAYMENT.SALE.COMPLETED`,
 *   `BILLING.SUBSCRIPTION.PAYMENT.FAILED`, `...SUSPENDED`) decide.
 */

import * as subscriptionRepo from './subscription.repository';

import type { BillingPeriod, SubscriptionTier } from '@businessplus/shared-types';
import type { LeanSubscription } from './subscription.repository';

/** Responses per billing period on the Limited tier. */
export const LIMITED_RESPONSE_LIMIT = 3;

/**
 * The provider's subscription that currently grants access, or null.
 * Expires a cancelled subscription whose paid period has ended.
 */
export async function resolveActiveSubscription(
  providerId: string,
): Promise<LeanSubscription | null> {
  const active = await subscriptionRepo.findActiveSubscription(providerId);
  if (active === null) {
    return null;
  }

  const periodOver = active.currentPeriodEndsAt.getTime() <= Date.now();
  if (active.cancelAtPeriodEnd === true && periodOver) {
    await subscriptionRepo.patchSubscription(active._id.toString(), {
      status: 'expired',
      expiresAt: new Date(),
      pendingTier: null,
      pendingBillingPeriod: null,
      pendingChangeStatus: null,
    });
    return null;
  }

  return active;
}

/** End of a billing period that starts at `start`. */
export function computePeriodEnd(start: Date, period: BillingPeriod): Date {
  const end = new Date(start);
  switch (period) {
    case 'monthly':
      end.setMonth(end.getMonth() + 1);
      break;
    case 'quarterly':
      end.setMonth(end.getMonth() + 3);
      break;
    case 'yearly':
      end.setFullYear(end.getFullYear() + 1);
      break;
  }
  return end;
}

/** Response cap for a tier: 3 for Limited, unlimited (null) otherwise. */
export function responseLimitForTier(tier: SubscriptionTier): number | null {
  return tier === 'limited' ? LIMITED_RESPONSE_LIMIT : null;
}

const TIER_RANK: Readonly<Record<SubscriptionTier, number>> = {
  inactive: 0,
  limited: 1,
  full: 2,
};

/** True when moving from `from` to `to` is an upgrade (Limited -> Full). */
export function isTierUpgrade(
  from: SubscriptionTier,
  to: SubscriptionTier,
): boolean {
  return TIER_RANK[to] > TIER_RANK[from];
}
