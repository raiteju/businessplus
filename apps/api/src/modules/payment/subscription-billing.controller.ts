/**
 * HTTP handlers for subscription management (current plan, cancel,
 * change plan). Business rules live in `subscription-billing.service.ts`.
 *
 *   GET   /api/v1/payments/subscriptions/current                  provider
 *   POST  /api/v1/payments/subscriptions/cancel                   provider
 *   POST  /api/v1/payments/subscriptions/change                   provider
 *   GET   /api/v1/payments/subscriptions/change/return/:id        public (PayPal redirect)
 *   GET   /api/v1/payments/subscriptions/change/cancel/:id        public (PayPal redirect)
 *
 * The two redirect endpoints are public because PayPal sends the
 * browser there. They change nothing unless PayPal itself confirms
 * the new plan (`confirmPlanChange` reads the subscription back from
 * PayPal), so a forged request cannot switch anyone's plan.
 */

import { z } from 'zod';

import { env } from '../../config/env';
import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as billingService from './subscription-billing.service';

import type { RequestHandler } from 'express';
import type {
  ChangeSubscriptionPlanInput,
  CurrentSubscriptionResponse,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Schemas
// ─────────────────────────────────────────────────────────────────────────────

export const changeSubscriptionPlanBodySchema = z.object({
  tier: z.enum(['limited', 'full']),
  billingPeriod: z.enum(['monthly', 'quarterly', 'yearly']),
});

export const subscriptionIdParamSchema = z.object({
  subscriptionId: z
    .string()
    .trim()
    .regex(/^[a-fA-F0-9]{24}$/, 'must be a 24-character ObjectId'),
});

// ─────────────────────────────────────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────────────────────────────────────

export const getCurrentSubscription: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const subscription = await billingService.getCurrentSubscription(userId);
    const body: CurrentSubscriptionResponse = { subscription };
    sendSuccess(res, body, 'Current subscription fetched');
  },
);

export const cancelSubscription: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const subscription = await billingService.cancelSubscription(userId);
    const body: CurrentSubscriptionResponse = { subscription };
    sendSuccess(res, body, 'Subscription cancelled');
  },
);

export const changeSubscriptionPlan: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const parsed = req.body as z.infer<typeof changeSubscriptionPlanBodySchema>;
    const input: ChangeSubscriptionPlanInput = {
      tier: parsed.tier,
      billingPeriod: parsed.billingPeriod,
    };
    const result = await billingService.requestPlanChange(userId, input);
    sendSuccess(res, result, 'Plan change requested');
  },
);

/** PayPal sends the browser here after the provider approves a plan change. */
export const handlePlanChangeReturn: RequestHandler = asyncHandler(
  async (req, res) => {
    const { subscriptionId } = req.params as z.infer<
      typeof subscriptionIdParamSchema
    >;
    const outcome = await billingService.confirmPlanChange(subscriptionId);
    res.redirect(302, buildSubscriptionPageUrl(outcome));
  },
);

/** PayPal sends the browser here if the provider backs out. */
export const handlePlanChangeCancel: RequestHandler = asyncHandler(
  async (req, res) => {
    const { subscriptionId } = req.params as z.infer<
      typeof subscriptionIdParamSchema
    >;
    await billingService.abandonPlanChange(subscriptionId);
    res.redirect(302, buildSubscriptionPageUrl('cancelled'));
  },
);

function buildSubscriptionPageUrl(
  outcome: billingService.PlanChangeOutcome | 'cancelled',
): string {
  const params = new URLSearchParams({ change: outcome });
  return `${env.WEB_BASE_URL}/provider/subscription?${params.toString()}`;
}
