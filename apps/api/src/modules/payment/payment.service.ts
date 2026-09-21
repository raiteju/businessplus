/**
 * @businessplus/api — payment service
 *
 * Orchestration for the payment subsystem. Composes three primitives:
 *
 *   - `payment.repository.ts`  — the audit trail (Order, Transaction,
 *                                 WebhookEvent)
 *   - `paypal.client.ts`       — outbound HTTP to PayPal
 *   - `subscription.repository.ts` (Phase 8.4) — the side effects
 *                                 that fulfillment applies
 *
 * This file's PUBLIC surface is the two checkout-initiation functions
 * (`createCreditPurchaseCheckout`, `createSubscriptionCheckout`) plus
 * two reads (`getOrderForUser`, `listOrdersForUser`). FULFILLMENT —
 * the side effects that turn `Order.status: 'paid'` into an active
 * Subscription or a credited wallet — lives in
 * `paypal-webhook.service.ts`, because fulfillment is triggered by
 * webhook, not by the synchronous checkout return.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE TWO-PHASE FLOW (WHY CHECKOUT AND FULFILLMENT ARE SEPARATE FILES)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Phase A — CHECKOUT (this file):
 *
 *     1. Customer clicks "Buy 10 credits" (or "Subscribe to Full").
 *     2. POST /credits/purchase hits this service.
 *     3. We create an Order (`status: 'pending'`).
 *     4. We create a PaymentTransaction (`status: 'pending'`).
 *     5. We call PayPal to create the order / subscription.
 *     6. We attach PayPal's ID to our Order + mark the transaction
 *        completed.
 *     7. We return `{ approvalUrl }` to the frontend.
 *     8. Frontend redirects the customer to PayPal.
 *
 *   Phase B — FULFILLMENT (`paypal-webhook.service.ts`):
 *
 *     9. Customer approves on PayPal.
 *    10. PayPal sends `PAYMENT.CAPTURE.COMPLETED` (or
 *        `BILLING.SUBSCRIPTION.ACTIVATED`) webhook.
 *    11. `paypal-webhook.service` finds the Order by
 *        `paypalOrderId`, fires the side effect
 *        (`grantCredits` / `createSubscription`), marks the Order
 *        `fulfilled`.
 *
 *   Splitting the two phases is what makes the SYSTEM tolerant of
 *   failure:
 *
 *     - If the customer closes the tab before approving → Order stays
 *       `pending`, no side effect. Reconciliation cancels it after N
 *       hours.
 *     - If the customer approves but our webhook handler is down →
 *       the webhook is stored verbatim (never lost), and a replay
 *       sweep fulfills when the handler is back up.
 *     - If our checkout call succeeds but our own DB write fails →
 *       the Order is `pending` with no paypalOrderId, the
 *       transaction is `completed` with PayPal's ID. A reconciliation
 *       job uses the transaction's providerPayload to back-fill the
 *       order.
 *
 * ═════════════════════════════════════════════════════════════════════
 * `subscriptionId` IN SubscriptionCheckoutResult — WHAT IT MEANS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The wire contract declares `SubscriptionCheckoutResult.subscriptionId:
 *   string`. Ambiguity: is it OUR future Subscription._id (which does
 *   not exist yet — it is created on webhook fulfillment) or PayPal's
 *   subscription ID?
 *
 *   DECISION: our Order._id. Rationale:
 *
 *     - Parallels `PurchaseCreditsResult.orderId` — both fields are
 *       "our internal ID of the resource that will fulfill the
 *       payment".
 *     - The frontend can use it to query `GET /payments/orders/:id`
 *       and check `Order.status` to see whether fulfillment has
 *       landed.
 *     - PayPal's subscription ID is retrievable as `Order.paypalOrderId`
 *       if the frontend ever needs it.
 *
 *   Both IDs identify "the thing the customer is paying for right
 *   now". Our ID is the one that persists across the approval
 *   boundary and can be used to look up the eventual Subscription
 *   after fulfillment completes.
 *
 * ═════════════════════════════════════════════════════════════════════
 * IDEMPOTENCY — NAMESPACED KEYS (Locked Decision #67)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Every outbound write carries two distinct idempotency keys:
 *
 *     `PaymentTransaction.idempotencyKey` (our DB)
 *       Prevents a retried call from recording a second transaction
 *       row. The insert path catches E11000 and returns the existing
 *       row instead.
 *
 *     `PayPal-Request-Id` (their API)
 *       Prevents a retried call from creating a second PayPal
 *       resource. Only effective within PayPal's 72-hour dedup
 *       window.
 *
 *   For Phase 10 we use the SAME string for both — one UUID per
 *   logical operation. If the two ever need to diverge (e.g. PayPal
 *   requires UUID format but our internal convention allows longer
 *   strings), split them here.
 *
 *   Namespaces in use:
 *
 *     `paypal-create-order-{orderId}`      (credit purchase checkout)
 *     `paypal-create-subscription-{orderId}` (subscription checkout)
 *
 * ═════════════════════════════════════════════════════════════════════
 * WRITE ORDER ON SUCCESS — TRANSACTION FIRST, THEN ORDER
 * ═════════════════════════════════════════════════════════════════════
 *
 *   After a successful PayPal call, two DB writes are needed:
 *
 *     1. Update the PaymentTransaction — status: 'completed',
 *        providerPayload: rawResponse.
 *     2. Update the Order — attach PayPal's ID, status: 'pending'
 *        stays (fulfillment is still pending the webhook).
 *
 *   The transaction write runs FIRST. Rationale: the transaction row
 *   is the audit of "did the call succeed?", and its state must
 *   reflect reality the moment the call returns. If the order update
 *   then fails (crashed worker, DB blip), a reconciliation sweep can
 *   still find the completed transaction and back-fill the order's
 *   `paypalOrderId` from `transaction.providerPayload`.
 *
 *   Reverse order would leave an Order pointing at a PayPal resource
 *   that no transaction audit confirms — the audit trail would be
 *   misleading, which is exactly the failure mode the whole
 *   three-collection design exists to prevent.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PRICING AND PLAN IDS — PHASE 10 CONSTANTS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Two pricing decisions live here as module constants:
 *
 *     `CREDIT_PACKS`               — pack size → price in minor units
 *     `PAYPAL_PLAN_IDS`            — (tier, period) → PayPal plan ID
 *
 *   Both are Phase 10 static. Moving them to `PlatformConfig` is a
 *   Phase 11+ refinement (admin-tunable pricing) — flagged here so the
 *   follow-up is not lost.
 *
 *   The plan IDs read from `process.env` directly (not via
 *   `config/env.ts`) because they are PayPal-feature-specific and
 *   should fail at CALL time, not boot time. A deployment that never
 *   enables subscriptions must not be forced to set them. Same
 *   rationale as `PAYPAL_CLIENT_ID` being declared `.optional()` in
 *   env.ts. A follow-up turn will consolidate all three into env.ts
 *   with the same optional pattern; for now they live here.
 *
 * ESM import note:
 *   `Types` is imported as a value because this service constructs
 *   ObjectIds at runtime. See Lesson #16.
 */

import { Types } from 'mongoose';

import { ApiError } from '../../shared/core/ApiError';
import {
  PLATFORM_CONFIG_SINGLETON_ID,
  PlatformConfig,
} from '../../shared/models/PlatformConfig.model';

import * as repo from './payment.repository';
import * as paypal from './paypal.client';

import type {
  BillingPeriod,
  CurrencyCode,
  Order as WireOrder,
  OrderItem as WireOrderItem,
  Paginated,
  PurchaseCreditsResult,
  SubscriptionCheckoutResult,
  SubscriptionTier,
} from '@businessplus/shared-types';
import type {
  OrderItemSubdoc,
  OrderSchema as LeanOrder,
} from '../../shared/models/Order.model';
import type { PlatformConfigSchema } from '../../shared/models/PlatformConfig.model';
import type { CreateSubscriptionCheckoutInput } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Constants — pricing and plan IDs (Phase 10 static)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Credit pack catalog: pack size → price in MINOR units of the
 * platform's default currency. Currency resolution happens at call
 * time from `PlatformConfig.defaultCurrency` — the same (documented)
 * Phase 9 limitation that everything else uses.
 *
 * The prices assume AED minor units (fils) since Dubai is the launch
 * city. When per-city currency lands, this table becomes a function of
 * `(cityId, packSize)`.
 */
const CREDIT_PACKS = {
  10: 5000, //  50.00 AED
  25: 11000, // 110.00 AED  (small bulk discount)
  50: 20000, // 200.00 AED
} as const;

type CreditPackSize = keyof typeof CREDIT_PACKS;

/**
 * PayPal billing plan IDs, one per (tier, period) pair. Read from
 * `process.env` at module load — an absent value is surfaced as a
 * `PaypalConfigError` at call time (see `resolvePaypalPlanId`).
 *
 * The `inactive` row is declared for completeness so the `Record` type
 * is total; subscription checkout never accepts `inactive` (validated
 * by the input type — `CreateSubscriptionCheckoutInput.tier` is
 * `Exclude<SubscriptionTier, 'inactive'>`).
 */
const PAYPAL_PLAN_IDS: Record<
  SubscriptionTier,
  Record<BillingPeriod, string | undefined>
> = {
  inactive: {
    monthly: undefined,
    quarterly: undefined,
    yearly: undefined,
  },
  limited: {
    monthly: process.env.PAYPAL_PLAN_ID_LIMITED_MONTHLY,
    quarterly: process.env.PAYPAL_PLAN_ID_LIMITED_QUARTERLY,
    yearly: process.env.PAYPAL_PLAN_ID_LIMITED_YEARLY,
  },
  full: {
    monthly: process.env.PAYPAL_PLAN_ID_FULL_MONTHLY,
    quarterly: process.env.PAYPAL_PLAN_ID_FULL_QUARTERLY,
    yearly: process.env.PAYPAL_PLAN_ID_FULL_YEARLY,
  },
};

/**
 * Subscription display pricing — used to populate the Order's line
 * item and total. The ACTUAL recurring amount is enforced by PayPal's
 * billing plan; this table is what we show the user before they leave
 * our site. Keep them in sync with the plan definitions in the PayPal
 * dashboard.
 */
const SUBSCRIPTION_PRICING = {
  limited: { monthly: 2900, quarterly: 7900, yearly: 29000 },
  full: { monthly: 9900, quarterly: 26900, yearly: 99000 },
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Public API — credit purchase checkout
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Initiate a credit-pack purchase. Creates an Order + PaymentTransaction,
 * calls PayPal to create the order, and returns the approval URL.
 *
 * The credits are NOT granted here. They land when the
 * `PAYMENT.CAPTURE.COMPLETED` webhook fires and `paypal-webhook.service`
 * calls `grantCredits(providerId, packSize, 'purchase', ...)`.
 *
 * Throws:
 *   - 400 `INVALID_PACK_SIZE`    — packSize is not one of the known
 *                                   pack sizes.
 *   - 500 `PLATFORM_CONFIG_MISSING` — config singleton absent.
 *   - 500 `PAYPAL_CONFIG_MISSING` — PAYPAL_CLIENT_ID / SECRET absent.
 *   - 502 `PAYPAL_API_ERROR`     — PayPal returned a non-2xx.
 */
export async function createCreditPurchaseCheckout(
  userId: string,
  packSize: number,
): Promise<PurchaseCreditsResult> {
  // ── 1. Validate user identity ──
  if (!Types.ObjectId.isValid(userId)) {
    throw ApiError.badRequest('Invalid user identity.', {
      code: 'INVALID_INPUT',
    });
  }

  // ── 2. Validate pack size against the catalog ──
  if (!isKnownCreditPack(packSize)) {
    throw ApiError.badRequest(
      `Unknown credit pack size. Supported: ${Object.keys(CREDIT_PACKS).join(', ')}.`,
      { code: 'INVALID_PACK_SIZE' },
    );
  }

  const amountMinor = CREDIT_PACKS[packSize];
  const currency = await resolveDefaultCurrency();

  // ── 3. Insert the Order (status: 'pending') ──
  //
  // The Order is created BEFORE we talk to PayPal. If the PayPal call
  // fails, the Order stays `pending` and is cleaned up by the
  // reconciliation sweep. That trade-off is intentional: an Order row
  // with a failed PayPal call is BETTER AUDIT than no row at all.
  const items: readonly OrderItemSubdoc[] = [
    {
      id: new Types.ObjectId().toString(),
      description: `${packSize}-credit pack`,
      quantity: 1,
      unitPrice: { amountMinor, currency },
      subtotal: { amountMinor, currency },
      referenceType: 'credit_pack',
      referenceId: String(packSize),
    },
  ];

  const order = await repo.insertOrder({
    userId,
    guestEmail: null,
    kind: 'credit_purchase',
    items,
    total: { amountMinor, currency },
  });

  // ── 4. Insert the PaymentTransaction (status: 'pending') ──
  //
  // The transaction's idempotency key is namespaced and Order-scoped.
  // It doubles as the `PayPal-Request-Id` on the outbound call — see
  // the file header ("IDEMPOTENCY — NAMESPACED KEYS").
  const transactionKey = `paypal-create-order-${order._id.toString()}`;
  const txInsert = await repo.insertPaymentTransaction({
    orderId: order._id.toString(),
    type: 'capture',
    amount: { amountMinor, currency },
    idempotencyKey: transactionKey,
  });

  // ── 5. Call PayPal ──
  //
  // Return URL points at the API (not the web UI) so the API can
  // perform a server-side confirmation read, then redirect the browser
  // to the frontend. Same for cancel. See `payment.controller.ts` for
  // the receiving endpoints (Phase 10, a later file).
  const returnUrl = buildReturnUrl('credit', order._id.toString());
  const cancelUrl = buildCancelUrl('credit', order._id.toString());

  let paypalOrder: paypal.PaypalOrderResult;
  try {
    paypalOrder = await paypal.createOrder({
      items: [
        {
          name: `${packSize} credits`,
          quantity: 1,
          unitAmountMinor: amountMinor,
          currency,
          description: `BusinessPlus credit pack — ${packSize} credits`,
        },
      ],
      currency,
      referenceId: order._id.toString(),
      returnUrl,
      cancelUrl,
      requestId: transactionKey,
    });
  } catch (err) {
    // The transaction exists in `pending`. Mark it failed with the
    // PayPal error details so the audit trail captures the attempt.
    if (err instanceof paypal.PaypalApiError) {
      await repo.updateTransactionStatus(txInsert.transaction._id.toString(), {
        status: 'failed',
        providerPayload: err.rawBody,
        failureReason: err.message,
      });
      throw ApiError.badGateway(
        'PayPal rejected the checkout request.',
        {
          code: 'PAYPAL_API_ERROR',
          metadata: {
            paypalErrorName: err.paypalErrorName,
            httpStatus: err.httpStatus,
          },
        },
      );
    }
    // Config error or unexpected throw — surface as 500. The
    // transaction row stays `pending`, which is honest: we do not
    // know what PayPal's state is.
    if (err instanceof paypal.PaypalConfigError) {
      throw ApiError.internal(err.message, {
        code: 'PAYPAL_CONFIG_MISSING',
      });
    }
    throw err;
  }

  // ── 6. Persist PayPal's result — TRANSACTION FIRST, THEN ORDER ──
  //
  // See "WRITE ORDER ON SUCCESS" in the file header.
  await repo.updateTransactionStatus(txInsert.transaction._id.toString(), {
    status: 'completed',
    paypalTransactionId: paypalOrder.id,
    providerPayload: paypalOrder.rawResponse,
  });

  await repo.attachPaypalOrderId(order._id.toString(), paypalOrder.id);

  // ── 7. Return the wire result ──
  if (paypalOrder.approvalUrl === null) {
    // PayPal returned no `approve` link — the customer cannot pay.
    // This is a PayPal-side anomaly (rare but real: their API has
    // returned orders without links on several occasions). Surface it
    // as 502 so the frontend shows an error and the customer can retry.
    throw ApiError.badGateway(
      'PayPal did not return an approval URL. Please try again.',
      { code: 'PAYPAL_NO_APPROVAL_URL' },
    );
  }

  return {
    orderId: order._id.toString(),
    approvalUrl: paypalOrder.approvalUrl,
    amount: { amountMinor, currency },
    credits: packSize,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — subscription checkout
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Initiate a subscription purchase. Creates an Order + PaymentTransaction,
 * calls PayPal to create the subscription, and returns the approval URL.
 *
 * The Subscription row is NOT created here. It lands when the
 * `BILLING.SUBSCRIPTION.ACTIVATED` webhook fires and
 * `paypal-webhook.service` calls `createSubscription(...)` from the
 * Phase 8.4 repository.
 *
 * Throws:
 *   - 400 `INVALID_INPUT`        — malformed userId.
 *   - 500 `PLATFORM_CONFIG_MISSING` — config singleton absent.
 *   - 500 `PAYPAL_PLAN_NOT_CONFIGURED` — the plan ID for the requested
 *                                         (tier, period) is absent
 *                                         from the environment.
 *   - 500 `PAYPAL_CONFIG_MISSING` — PAYPAL_CLIENT_ID / SECRET absent.
 *   - 502 `PAYPAL_API_ERROR`     — PayPal returned a non-2xx.
 */
export async function createSubscriptionCheckout(
  userId: string,
  input: CreateSubscriptionCheckoutInput,
): Promise<SubscriptionCheckoutResult> {
  if (!Types.ObjectId.isValid(userId)) {
    throw ApiError.badRequest('Invalid user identity.', {
      code: 'INVALID_INPUT',
    });
  }

  // ── 1. Resolve the PayPal plan ID ──
  //
  // If this deployment has not provisioned the plans, the call fails
  // here with a clear 500 BEFORE we touch the DB. That is deliberate:
  // we do not want to leave an Order row for a subscription that
  // cannot possibly be created.
  const planId = resolvePaypalPlanId(input.tier, input.billingPeriod);

  // ── 2. Resolve display pricing + currency ──
  const amountMinor =
    SUBSCRIPTION_PRICING[input.tier][input.billingPeriod];
  const currency = await resolveDefaultCurrency();

  // ── 3. Insert the Order ──
  const items: readonly OrderItemSubdoc[] = [
    {
      id: new Types.ObjectId().toString(),
      description: `${input.tier} tier — ${input.billingPeriod}`,
      quantity: 1,
      unitPrice: { amountMinor, currency },
      subtotal: { amountMinor, currency },
      referenceType: 'subscription_tier',
      referenceId: `${input.tier}:${input.billingPeriod}`,
    },
  ];

  const order = await repo.insertOrder({
    userId,
    guestEmail: null,
    kind: 'subscription',
    items,
    total: { amountMinor, currency },
  });

  // ── 4. Insert the PaymentTransaction ──
  //
  // The transaction type is `authorization` rather than `capture`:
  // the customer's approval on PayPal activates a billing mandate,
  // which is closer to an authorization than a one-time capture. The
  // actual charges recur on PayPal's side; each one produces its own
  // webhook (`PAYMENT.SALE.COMPLETED`) that our handler records but
  // does NOT create a new Order for — Orders track the CUSTOMER-FACING
  // purchase, not every recurring charge.
  const transactionKey = `paypal-create-subscription-${order._id.toString()}`;
  const txInsert = await repo.insertPaymentTransaction({
    orderId: order._id.toString(),
    type: 'authorization',
    amount: { amountMinor, currency },
    idempotencyKey: transactionKey,
  });

  // ── 5. Call PayPal ──
  const returnUrl = buildReturnUrl('subscription', order._id.toString());
  const cancelUrl = buildCancelUrl('subscription', order._id.toString());

  let paypalSubscription: paypal.PaypalSubscriptionResult;
  try {
    paypalSubscription = await paypal.createSubscription({
      planId,
      returnUrl,
      cancelUrl,
      requestId: transactionKey,
    });
  } catch (err) {
    if (err instanceof paypal.PaypalApiError) {
      await repo.updateTransactionStatus(txInsert.transaction._id.toString(), {
        status: 'failed',
        providerPayload: err.rawBody,
        failureReason: err.message,
      });
      throw ApiError.badGateway(
        'PayPal rejected the subscription request.',
        {
          code: 'PAYPAL_API_ERROR',
          metadata: {
            paypalErrorName: err.paypalErrorName,
            httpStatus: err.httpStatus,
          },
        },
      );
    }
    if (err instanceof paypal.PaypalConfigError) {
      throw ApiError.internal(err.message, {
        code: 'PAYPAL_CONFIG_MISSING',
      });
    }
    throw err;
  }

  // ── 6. Persist PayPal's result — TRANSACTION FIRST, THEN ORDER ──
  await repo.updateTransactionStatus(txInsert.transaction._id.toString(), {
    status: 'completed',
    paypalTransactionId: paypalSubscription.id,
    providerPayload: paypalSubscription.rawResponse,
  });

  await repo.attachPaypalOrderId(order._id.toString(), paypalSubscription.id);

  // ── 7. Return the wire result ──
  //
  // `subscriptionId` is OUR Order._id, NOT PayPal's — see the file
  // header ("`subscriptionId` IN SubscriptionCheckoutResult").
  if (paypalSubscription.approvalUrl === null) {
    throw ApiError.badGateway(
      'PayPal did not return an approval URL. Please try again.',
      { code: 'PAYPAL_NO_APPROVAL_URL' },
    );
  }

  return {
    subscriptionId: order._id.toString(),
    approvalUrl: paypalSubscription.approvalUrl,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch one of the caller's own Orders. Ownership is enforced by
 * comparing `order.userId` against the authenticated `userId`. A
 * foreign Order yields 404 — same discipline as every other scoped
 * read in the codebase.
 *
 * Also used by the return_url flow (the frontend after PayPal
 * redirects back) so the customer can see "did my payment succeed?".
 */
export async function getOrderForUser(
  orderId: string,
  userId: string,
): Promise<WireOrder> {
  if (!Types.ObjectId.isValid(orderId)) {
    throw ApiError.notFound('Order not found.', { code: 'ORDER_NOT_FOUND' });
  }

  const order = await repo.findOrderById(orderId);
  if (order === null) {
    throw ApiError.notFound('Order not found.', { code: 'ORDER_NOT_FOUND' });
  }

  if (order.userId === null || order.userId.toString() !== userId) {
    // 404 not 403 — same ownership discipline as the rest of the API.
    throw ApiError.notFound('Order not found.', { code: 'ORDER_NOT_FOUND' });
  }

  return toOrderView(order);
}

/**
 * Paginated list of a user's Orders, newest first. The dashboard's
 * "Payment history" tab.
 *
 * The `statuses` filter is not exposed on this read — the UI shows
 * every order the user has ever placed. Admin tooling (Phase 13) will
 * add its own filtered variant.
 */
export async function listOrdersForUser(
  userId: string,
  page: number,
  pageSize: number,
): Promise<Paginated<WireOrder>> {
  if (!Types.ObjectId.isValid(userId)) {
    return {
      items: [],
      page,
      pageSize,
      totalItems: 0,
      totalPages: 1,
      hasNextPage: false,
      hasPrevPage: false,
    };
  }

  const result = await repo.listOrdersByUser(userId, { page, pageSize });
  const totalPages = Math.max(1, Math.ceil(result.totalItems / pageSize));

  return {
    items: result.items.map(toOrderView),
    page,
    pageSize,
    totalItems: result.totalItems,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Private helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Type guard — is `size` one of the known credit pack sizes?
 *
 * Uses `Object.prototype.hasOwnProperty` on the numeric keys of the
 * `CREDIT_PACKS` const object rather than `in` so a hypothetical
 * inherited key (e.g. `toString`) is not treated as a pack size.
 */
function isKnownCreditPack(size: number): size is CreditPackSize {
  if (!Number.isInteger(size) || size <= 0) {
    return false;
  }
  return Object.prototype.hasOwnProperty.call(CREDIT_PACKS, size);
}

/**
 * Resolve the platform's default currency. Same contract as the
 * private helper in `entitlement.service.ts` and
 * `quotation.service.ts` — throws 500 on a missing document rather
 * than silently defaulting.
 *
 * The returned value is cast to `CurrencyCode` because the
 * `PlatformConfig.defaultCurrency` field is a plain string at the
 * schema level (the currency enum lives only on `moneySchema`). The
 * money sub-schema's own enum validator is the last line of defense
 * if the cast is ever wrong.
 */
async function resolveDefaultCurrency(): Promise<CurrencyCode> {
  const config = await loadPlatformConfigOrThrow();
  return config.defaultCurrency as CurrencyCode;
}

/**
 * Load the PlatformConfig singleton.
 */
async function loadPlatformConfigOrThrow(): Promise<PlatformConfigSchema> {
  const config = await PlatformConfig.findById(PLATFORM_CONFIG_SINGLETON_ID)
    .lean<PlatformConfigSchema>()
    .exec();
  if (config === null) {
    throw ApiError.internal(
      'Platform configuration is missing. An administrator must run ' +
        'the config seed to restore service.',
      { code: 'PLATFORM_CONFIG_MISSING' },
    );
  }
  return config;
}

/**
 * Resolve the PayPal plan ID for a (tier, period) pair. Throws 500
 * with a clear code when the plan is not configured — the operator
 * must create the plan in PayPal's dashboard and set the env var.
 *
 * `CreateSubscriptionCheckoutInput.tier` is
 * `Exclude<SubscriptionTier, 'inactive'>`, so `inactive` is
 * unreachable here. The type system enforces that at the call site.
 */
function resolvePaypalPlanId(
  tier: SubscriptionTier,
  billingPeriod: BillingPeriod,
): string {
  const planId = PAYPAL_PLAN_IDS[tier][billingPeriod];
  if (planId === undefined || planId.length === 0) {
    throw ApiError.internal(
      `PayPal plan ID not configured for tier '${tier}' and period ` +
        `'${billingPeriod}'. Set PAYPAL_PLAN_ID_${tier.toUpperCase()}_${billingPeriod.toUpperCase()} in the environment.`,
      { code: 'PAYPAL_PLAN_NOT_CONFIGURED' },
    );
  }
  return planId;
}

/**
 * Build the PayPal `return_url` for a checkout. Points at the API's
 * own receiving endpoint — see `payment.controller.ts` (a later
 * Phase 10 file). The API performs a server-side confirmation read,
 * then redirects the browser to the frontend.
 *
 * `flow` distinguishes credit vs. subscription (the receiving
 * endpoint has different follow-up work for each). `orderId` is our
 * Order._id, used as the correlation key.
 */
function buildReturnUrl(flow: 'credit' | 'subscription', orderId: string): string {
  const base = process.env.API_BASE_URL ?? 'http://localhost:5000';
  return `${base}/api/v1/payments/return/${flow}/${orderId}`;
}

function buildCancelUrl(flow: 'credit' | 'subscription', orderId: string): string {
  const base = process.env.API_BASE_URL ?? 'http://localhost:5000';
  return `${base}/api/v1/payments/cancel/${flow}/${orderId}`;
}

/**
 * Map a lean Order document to the wire contract shape.
 *
 * Storage → wire conversions:
 *   - ObjectId → hex string (every reference field).
 *   - Date → ISO 8601 string (every timestamp).
 *   - Nullable Dates → null preserved.
 *   - `items[].{unitPrice, subtotal}` are MoneySubdocs already; the
 *     contract's Money shape is structurally identical, so no deep
 *     transform is needed.
 */
function toOrderView(o: LeanOrder): WireOrder {
  return {
    id: o._id.toString(),
    userId: o.userId !== null ? o.userId.toString() : null,
    guestEmail: o.guestEmail,
    kind: o.kind,
    status: o.status,
    items: o.items.map(toOrderItemView),
    total: {
      amountMinor: o.total.amountMinor,
      currency: o.total.currency,
    },
    paymentProvider: o.paymentProvider,
    paypalOrderId: o.paypalOrderId,
    fulfillmentReferenceId:
      o.fulfillmentReferenceId !== null
        ? o.fulfillmentReferenceId.toString()
        : null,
    paidAt: o.paidAt !== null ? o.paidAt.toISOString() : null,
    fulfilledAt: o.fulfilledAt !== null ? o.fulfilledAt.toISOString() : null,
    refundedAt: o.refundedAt !== null ? o.refundedAt.toISOString() : null,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
  };
}

function toOrderItemView(item: OrderItemSubdoc): WireOrderItem {
  return {
    id: item.id,
    description: item.description,
    quantity: item.quantity,
    unitPrice: {
      amountMinor: item.unitPrice.amountMinor,
      currency: item.unitPrice.currency,
    },
    subtotal: {
      amountMinor: item.subtotal.amountMinor,
      currency: item.subtotal.currency,
    },
    referenceType: item.referenceType,
    referenceId: item.referenceId,
  };
}