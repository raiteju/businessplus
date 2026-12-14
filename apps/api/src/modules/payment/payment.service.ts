/**
 * @businessplus/api -- payment service
 *
 * Orchestration for the payment subsystem. Composes three primitives:
 *
 *   - `payment.repository.ts`  -- the audit trail (Order, Transaction,
 *                                 WebhookEvent)
 *   - `paypal.client.ts`       -- outbound HTTP to PayPal
 *   - `pricing.service.ts`     -- resolves the caller's country price
 *                                 book and currency
 *
 * This file's PUBLIC surface is the two checkout-initiation functions
 * (`createCreditPurchaseCheckout`, `createSubscriptionCheckout`) plus
 * two reads (`getOrderForUser`, `listOrdersForUser`). FULFILLMENT --
 * the side effects that turn `Order.status: 'paid'` into an active
 * Subscription or a credited wallet -- lives in
 * `paypal-webhook.service.ts`, because fulfillment is triggered by
 * webhook, not by the synchronous checkout return.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE TWO-PHASE FLOW (WHY CHECKOUT AND FULFILLMENT ARE SEPARATE FILES)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Phase A -- CHECKOUT (this file):
 *
 *     1. Provider clicks "Buy 10 credits" (or "Subscribe to Full").
 *     2. POST /credits/purchase hits this service.
 *     3. We create an Order (`status: 'pending'`) with a snapshot of
 *        the pricing catalog version that priced it.
 *     4. We create a PaymentTransaction (`status: 'pending'`).
 *     5. We call PayPal to create the order / subscription.
 *     6. We attach PayPal's ID to our Order + mark the transaction
 *        completed.
 *     7. We return `{ approvalUrl }` to the frontend.
 *     8. Frontend redirects the provider to PayPal.
 *
 *   Phase B -- FULFILLMENT (`paypal-webhook.service.ts`):
 *
 *     9. Provider approves on PayPal.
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
 *     - If the provider closes the tab before approving -> Order stays
 *       `pending`, no side effect. Reconciliation cancels it after N
 *       hours.
 *     - If the provider approves but our webhook handler is down ->
 *       the webhook is stored verbatim (never lost), and a replay
 *       sweep fulfills when the handler is back up.
 *     - If our checkout call succeeds but our own DB write fails ->
 *       the Order is `pending` with no paypalOrderId, the
 *       transaction is `completed` with PayPal's ID. A reconciliation
 *       job uses the transaction's providerPayload to back-fill the
 *       order.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PRICING IS DATA, NOT CODE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The credit pack catalog and subscription tier pricing live in
 *   the `pricing_catalogs` MongoDB collection (one document per
 *   country, admin-editable). The two checkout functions below NO
 *   LONGER hold price data. They:
 *
 *     1. Call `pricingService.getActiveCatalogForProviderOrThrow(...)`
 *        to resolve which catalog applies to the caller.
 *     2. Read the specific pack / tier from that catalog.
 *     3. Create the Order with the catalog's currency and amount.
 *
 *   This means the price the customer sees on the checkout page
 *   (from `GET /payments/catalog`) and the price the Order records
 *   BOTH come from the same DB row. No more "frontend constant and
 *   backend constant must stay in sync" hazard.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PRICING CATALOG VERSION -- SNAPSHOTTED ON THE ORDER
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Prices are mutable. An admin can edit a country's pack prices or
 *   tier pricing at any time. When that happens, the correct
 *   commercial behavior is:
 *
 *     - Existing orders keep their price (already recorded on
 *       `Order.items[].unitPrice` at checkout).
 *     - New orders pay the new price.
 *     - Support can prove WHICH price book applied to any order.
 *
 *   The first two points were always true (Order snapshots prices).
 *   The third point is why both `insertOrder` calls below write
 *   `pricingCatalogVersion: catalog.version` -- a monotonic integer
 *   copied from `PricingCatalog.version` at the moment of checkout.
 *
 *   See `Order.model.ts` "PRICING SNAPSHOT" for the full design and
 *   `InsertOrderInput` in `payment.repository.ts` for why the field
 *   is required rather than optional (so the compiler rejects any
 *   future caller that forgets it).
 *
 * ═════════════════════════════════════════════════════════════════════
 * FEATURE GATES ARE ENFORCED HERE, NOT IN THE READ PATH
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The catalog carries `creditPurchaseEnabled` and
 *   `subscriptionEnabled` booleans (see the model header for why
 *   these are per-country). The READ path
 *   (`pricing.service.resolvePricingForUser`) maps a `false` to a
 *   UI "coming soon" state. The WRITE path here maps a `false` to a
 *   hard 400 -- because a checkout that reaches this service with
 *   the feature disabled means either:
 *
 *     - The client is circumventing the UI (direct API call), OR
 *     - An admin disabled the feature in the seconds between page
 *       render and click.
 *
 *   Both cases must FAIL, not silently charge.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SUBSCRIPTIONS ARE UAE-ONLY TODAY -- CURRENCY GUARD
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `createSubscriptionCheckout` enforces a hard AED-only guard.
 *   Subscriptions require PayPal BILLING PLANS -- one plan per
 *   (currency, tier, period) combination -- and the PayPal dashboard
 *   has only been provisioned with AED plans.
 *
 *   The seed (`seed-pricing.ts`) reflects this: Nepal and USA
 *   catalogs ship with `subscriptionEnabled: false`. When those
 *   markets activate, an admin must FIRST provision the NPR / USD
 *   plans in PayPal, set the corresponding env vars, and only THEN
 *   flip the country's `subscriptionEnabled` to true.
 *
 *   The guard in this file catches the case where the two are out
 *   of step: a catalog with `subscriptionEnabled: true` but a
 *   currency other than AED. That would mean "admin enabled subs
 *   for a country whose PayPal plans do not exist", which would
 *   fail at the PayPal API call. We fail earlier with a clearer
 *   error.
 *
 *   The READ path carries a matching guard in `pricing.service.ts`
 *   (`SUBSCRIPTION_SUPPORTED_CURRENCIES`), so the frontend never
 *   even renders the Subscribe button for a non-supported currency.
 *   Both paths agree by construction; if either is edited without
 *   the other, the mismatch is visible.
 *
 * ═════════════════════════════════════════════════════════════════════
 * IDEMPOTENCY -- NAMESPACED KEYS (Locked Decision #67)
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
 *   For Phase 10 we use the SAME string for both -- one UUID per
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
 * WRITE ORDER ON SUCCESS -- TRANSACTION FIRST, THEN ORDER
 * ═════════════════════════════════════════════════════════════════════
 *
 *   After a successful PayPal call, two DB writes are needed:
 *
 *     1. Update the PaymentTransaction -- status: 'completed',
 *        providerPayload: rawResponse.
 *     2. Update the Order -- attach PayPal's ID, status: 'pending'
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
 *   that no transaction audit confirms -- the audit trail would be
 *   misleading, which is exactly the failure mode the whole
 *   three-collection design exists to prevent.
 *
 * ESM import note:
 *   `Types` is imported as a value because this service constructs
 *   ObjectIds at runtime. See Lesson #16.
 */

import { Types } from 'mongoose';

import { ApiError } from '../../shared/core/ApiError';
import { resolveActiveSubscription } from '../subscription/subscription-lifecycle';

import * as repo from './payment.repository';
import * as paypal from './paypal.client';
import * as pricingService from './pricing.service';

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
import type { CreateSubscriptionCheckoutInput } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Constants -- PayPal plan IDs (Phase 10 static, unchanged from v25)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * PayPal billing plan IDs, one per (tier, period) pair. Read from
 * `process.env` at module load -- an absent value is surfaced as a
 * `PaypalConfigError` at call time (see `resolvePaypalPlanId`).
 *
 * ── WHY THIS IS STILL AED-ONLY ──
 *
 *   The catalog can now be priced in any currency, but PayPal
 *   subscriptions require pre-provisioned billing plans in PayPal's
 *   dashboard -- one per (currency, tier, period). The launch slice
 *   only provisions AED plans. Nepal / USA subscriptions activate
 *   in a future slice (see the file header "SUBSCRIPTIONS ARE
 *   UAE-ONLY TODAY").
 *
 *   When a second currency activates, this map becomes:
 *
 *     Record<CurrencyCode, Record<SubscriptionTier,
 *       Record<BillingPeriod, string | undefined>>>
 *
 *   with env vars named `PAYPAL_PLAN_ID_{CURRENCY}_{TIER}_{PERIOD}`
 *   (e.g. `PAYPAL_PLAN_ID_NPR_LIMITED_MONTHLY`). That refactor is
 *   deliberately deferred until the NPR/USD plans exist in PayPal,
 *   so this file does not carry dead env-var scaffolding.
 *
 * The `inactive` row is declared for completeness so the `Record` type
 * is total; subscription checkout never accepts `inactive` (validated
 * by the input type -- `CreateSubscriptionCheckoutInput.tier` is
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
 * The only currency for which PayPal subscription billing plans are
 * provisioned today. Enforced as a hard guard in
 * `createSubscriptionCheckout` -- see the file header "SUBSCRIPTIONS
 * ARE UAE-ONLY TODAY".
 *
 * Mirrors `SUBSCRIPTION_SUPPORTED_CURRENCIES` in `pricing.service.ts`
 * (the read path). When NPR/USD plans ship, both constants broaden
 * together.
 */
// USD since 2026-12: PayPal rejects AED (CURRENCY_NOT_SUPPORTED), so
// UAE is billed in USD -- see billing-currency.ts.
const SUBSCRIPTION_SUPPORTED_CURRENCY: CurrencyCode = 'USD';

// ─────────────────────────────────────────────────────────────────────────────
// Public API -- credit purchase checkout
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Initiate a credit-pack purchase. Resolves the caller's pricing
 * catalog, validates the pack size against it, creates an Order +
 * PaymentTransaction, calls PayPal to create the order, and returns
 * the approval URL.
 *
 * The credits are NOT granted here. They land when the
 * `PAYMENT.CAPTURE.COMPLETED` webhook fires and
 * `paypal-webhook.service` calls
 * `grantCredits(providerId, packSize, 'purchase', ...)`.
 *
 * Throws:
 *   - 400 `INVALID_INPUT`            -- malformed userId.
 *   - 400 `PRICING_NOT_CONFIGURED`   -- no active catalog for the
 *                                       provider's country.
 *   - 400 `CREDIT_PURCHASE_DISABLED` -- catalog exists, but the
 *                                       admin toggled credit
 *                                       purchase off for the
 *                                       country.
 *   - 400 `INVALID_PACK_SIZE`        -- packSize not in the catalog.
 *   - 500 `PAYPAL_CONFIG_MISSING`    -- credentials absent.
 *   - 502 `PAYPAL_API_ERROR`         -- PayPal returned a non-2xx.
 *   - 502 `PAYPAL_NO_APPROVAL_URL`   -- PayPal returned an order
 *                                       with no link.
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

  // ── 2. Resolve the caller's pricing catalog ──
  //
  // `getActiveCatalogForProviderOrThrow` walks
  // ProviderProfile -> City -> Country -> PricingCatalog and throws
  // `PRICING_NOT_CONFIGURED` if any link is missing. This is the
  // write-path entry -- the read path (used by the credits page
  // render) never throws.
  const { catalog, currency } =
    await pricingService.getActiveCatalogForProviderOrThrow(userId);

  // ── 3. Check the credit-purchase feature flag ──
  //
  // A country can have a live catalog (subscriptions enabled) but
  // credit purchase disabled -- e.g. a future "subscription-only"
  // market. Fail with a distinct code so the frontend can render a
  // specific message.
  if (!catalog.creditPurchaseEnabled) {
    throw ApiError.badRequest(
      'Credit purchases are not enabled in your region.',
      { code: 'CREDIT_PURCHASE_DISABLED' },
    );
  }

  // ── 4. Find the requested pack in the catalog ──
  //
  // The wire request carries `packSize` (a bare number); the
  // catalog carries the authoritative price for that size. If the
  // admin removed a pack (or the client sent a stale size), we fail
  // with the same code the old constant-based validator used, so
  // the frontend error handling does not need to change.
  const pack = catalog.creditPacks.find((p) => p.size === packSize);
  if (pack === undefined) {
    const available = catalog.creditPacks
      .map((p) => p.size)
      .join(', ');
    throw ApiError.badRequest(
      `Unknown credit pack size. Supported in your region: ${available}.`,
      { code: 'INVALID_PACK_SIZE' },
    );
  }

  const amountMinor = pack.amountMinor;

  // ── 5. Insert the Order (status: 'pending') ──
  //
  // The Order is created BEFORE we talk to PayPal. If the PayPal
  // call fails, the Order stays `pending` and is cleaned up by the
  // reconciliation sweep. That trade-off is intentional: an Order
  // row with a failed PayPal call is BETTER AUDIT than no row at
  // all.
  //
  // `pricingCatalogVersion` snapshots the version of the price book
  // that produced `amountMinor`. See "PRICING CATALOG VERSION" in
  // the file header.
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
    pricingCatalogVersion: catalog.version,
  });

  // ── 6. Insert the PaymentTransaction (status: 'pending') ──
  //
  // The transaction's idempotency key is namespaced and Order-scoped.
  // It doubles as the `PayPal-Request-Id` on the outbound call --
  // see the file header ("IDEMPOTENCY -- NAMESPACED KEYS").
  const transactionKey = `paypal-create-order-${order._id.toString()}`;
  const txInsert = await repo.insertPaymentTransaction({
    orderId: order._id.toString(),
    type: 'capture',
    amount: { amountMinor, currency },
    idempotencyKey: transactionKey,
  });

  // ── 7. Call PayPal ──
  //
  // Return URL points at the API (not the web UI) so the API can
  // perform a server-side confirmation read, then redirect the
  // browser to the frontend. Same for cancel. See
  // `payment.controller.ts` for the receiving endpoints.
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
          description: `BusinessPlus credit pack -- ${packSize} credits`,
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
      throw ApiError.badGateway('PayPal rejected the checkout request.', {
        code: 'PAYPAL_API_ERROR',
        metadata: {
          paypalErrorName: err.paypalErrorName,
          httpStatus: err.httpStatus,
          ...paypalErrorDetail(err),
        },
      });
    }
    // Config error or unexpected throw -- surface as 500. The
    // transaction row stays `pending`, which is honest: we do not
    // know what PayPal's state is.
    if (err instanceof paypal.PaypalConfigError) {
      throw ApiError.internal(err.message, {
        code: 'PAYPAL_CONFIG_MISSING',
      });
    }
    throw err;
  }

  // ── 8. Persist PayPal's result -- TRANSACTION FIRST, THEN ORDER ──
  //
  // See "WRITE ORDER ON SUCCESS" in the file header.
  await repo.updateTransactionStatus(txInsert.transaction._id.toString(), {
    status: 'completed',
    paypalTransactionId: paypalOrder.id,
    providerPayload: paypalOrder.rawResponse,
  });

  await repo.attachPaypalOrderId(order._id.toString(), paypalOrder.id);

  // ── 9. Return the wire result ──
  if (paypalOrder.approvalUrl === null) {
    // PayPal returned no `approve` link -- the provider cannot pay.
    // This is a PayPal-side anomaly (rare but real: their API has
    // returned orders without links on several occasions). Surface it
    // as 502 so the frontend shows an error and the provider can retry.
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
// Public API -- subscription checkout
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Initiate a subscription purchase. Resolves the caller's pricing
 * catalog, validates the tier against it, creates an Order +
 * PaymentTransaction, calls PayPal to create the subscription, and
 * returns the approval URL.
 *
 * The Subscription row is NOT created here. It lands when the
 * `BILLING.SUBSCRIPTION.ACTIVATED` webhook fires and
 * `paypal-webhook.service` calls `createSubscription(...)` from the
 * Phase 8.4 repository.
 *
 * Throws:
 *   - 400 `INVALID_INPUT`               -- malformed userId.
 *   - 400 `PRICING_NOT_CONFIGURED`      -- no active catalog for
 *                                          the provider's country.
 *   - 400 `SUBSCRIPTION_DISABLED`       -- catalog exists, but the
 *                                          admin toggled
 *                                          subscriptions off for
 *                                          the country.
 *   - 500 `PAYPAL_PLAN_NOT_CONFIGURED`  -- the plan ID for the
 *                                          requested (tier, period)
 *                                          is absent, OR the
 *                                          caller's currency is not
 *                                          AED (see "SUBSCRIPTIONS
 *                                          ARE UAE-ONLY TODAY").
 *   - 500 `PAYPAL_CONFIG_MISSING`       -- credentials absent.
 *   - 502 `PAYPAL_API_ERROR`            -- PayPal returned a
 *                                          non-2xx.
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

  // ── 0. One plan per provider ──
  //
  // A provider can hold only one active subscription (enforced by the
  // `active_provider_unique` index). Without this check PayPal would
  // happily bill a second plan whose activation we then cannot store.
  // Plan changes go through `POST /subscriptions/change` instead.
  const existing = await resolveActiveSubscription(userId);
  if (existing !== null) {
    throw ApiError.conflict(
      existing.cancelAtPeriodEnd === true
        ? `Your current plan is cancelled and stays active until ${existing.currentPeriodEndsAt.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}. You can subscribe again after that date.`
        : 'You already have an active plan. Use "Change plan" to upgrade or downgrade.',
      { code: 'SUBSCRIPTION_ALREADY_ACTIVE' },
    );
  }

  // ── 1. Resolve the caller's pricing catalog ──
  const { catalog, currency } =
    await pricingService.getActiveCatalogForProviderOrThrow(userId);

  // ── 2. Check the subscription feature flag ──
  if (!catalog.subscriptionEnabled) {
    throw ApiError.badRequest(
      'Subscriptions are not enabled in your region yet.',
      { code: 'SUBSCRIPTION_DISABLED' },
    );
  }

  // ── 3. Currency guard (UAE-only subscriptions today) ──
  //
  // See "SUBSCRIPTIONS ARE UAE-ONLY TODAY" in the file header. If
  // an admin enables subscriptions for a non-AED country before
  // provisioning PayPal plans for that currency, we fail here with
  // a clear code rather than letting the PayPal API call fail with
  // an opaque error.
  if (currency !== SUBSCRIPTION_SUPPORTED_CURRENCY) {
    throw ApiError.internal(
      `Subscriptions are not yet configured for ${currency}. ` +
        `PayPal billing plans must be provisioned for this currency ` +
        `before subscriptions can be enabled.`,
      { code: 'PAYPAL_PLAN_NOT_CONFIGURED' },
    );
  }

  // ── 4. Find the requested tier in the catalog ──
  //
  // `input.tier` excludes `'inactive'` at the type level, so we
  // know it is 'limited' or 'full'. The find should always succeed
  // (the catalog was validated by the service layer to have both
  // tiers when subscriptionEnabled is true) -- but we check
  // defensively so a manual DB edit cannot produce a silent bad
  // Order.
  const tier = catalog.subscriptions.find((t) => t.tier === input.tier);
  if (tier === undefined) {
    throw ApiError.internal(
      `Subscription tier '${input.tier}' is missing from the ` +
        `pricing catalog for ${currency}. Contact support.`,
      { code: 'PRICING_NOT_CONFIGURED' },
    );
  }

  // Read the period price from the tier. `input.billingPeriod` is a
  // `BillingPeriod` union and the tier's fields are named after the
  // same three values, so this is a direct property read -- no
  // conditional, no lookup table, no string parsing.
  const amountMinor = tier[input.billingPeriod];

  // ── 5. Resolve the PayPal plan ID ──
  //
  // Fails with a clear 500 BEFORE we touch the DB if the plan is
  // not configured. That is deliberate: we do not want to leave an
  // Order row for a subscription that cannot possibly be created.
  const planId = resolvePaypalPlanId(input.tier, input.billingPeriod);

  // ── 6. Insert the Order ──
  //
  // `pricingCatalogVersion` snapshots the version of the price book
  // that produced `amountMinor`. See "PRICING CATALOG VERSION" in
  // the file header.
  const items: readonly OrderItemSubdoc[] = [
    {
      id: new Types.ObjectId().toString(),
      description: `${input.tier} tier -- ${input.billingPeriod}`,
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
    pricingCatalogVersion: catalog.version,
  });

  // ── 7. Insert the PaymentTransaction ──
  //
  // The transaction type is `authorization` rather than `capture`:
  // the provider's approval on PayPal activates a billing mandate,
  // which is closer to an authorization than a one-time capture. The
  // actual charges recur on PayPal's side; each one produces its own
  // webhook (`PAYMENT.SALE.COMPLETED`) that our handler records but
  // does NOT create a new Order for -- Orders track the
  // CUSTOMER-FACING purchase, not every recurring charge.
  const transactionKey = `paypal-create-subscription-${order._id.toString()}`;
  const txInsert = await repo.insertPaymentTransaction({
    orderId: order._id.toString(),
    type: 'authorization',
    amount: { amountMinor, currency },
    idempotencyKey: transactionKey,
  });

  // ── 8. Call PayPal ──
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
      throw ApiError.badGateway('PayPal rejected the subscription request.', {
        code: 'PAYPAL_API_ERROR',
        metadata: {
          paypalErrorName: err.paypalErrorName,
          httpStatus: err.httpStatus,
          ...paypalErrorDetail(err),
        },
      });
    }
    if (err instanceof paypal.PaypalConfigError) {
      throw ApiError.internal(err.message, {
        code: 'PAYPAL_CONFIG_MISSING',
      });
    }
    throw err;
  }

  // ── 9. Persist PayPal's result -- TRANSACTION FIRST, THEN ORDER ──
  await repo.updateTransactionStatus(txInsert.transaction._id.toString(), {
    status: 'completed',
    paypalTransactionId: paypalSubscription.id,
    providerPayload: paypalSubscription.rawResponse,
  });

  await repo.attachPaypalOrderId(order._id.toString(), paypalSubscription.id);

  // ── 10. Return the wire result ──
  //
  // `subscriptionId` is OUR Order._id, NOT PayPal's -- the wire
  // contract documents this decision (see
  // `packages/shared-types/src/payment.ts`'s
  // `SubscriptionCheckoutResult` comment).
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
// Public API -- reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch one of the caller's own Orders. Ownership is enforced by
 * comparing `order.userId` against the authenticated `userId`. A
 * foreign Order yields 404 -- same discipline as every other scoped
 * read in the codebase.
 *
 * Also used by the return_url flow (the frontend after PayPal
 * redirects back) so the provider can see "did my payment succeed?".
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
    // 404 not 403 -- same ownership discipline as the rest of the API.
    throw ApiError.notFound('Order not found.', { code: 'ORDER_NOT_FOUND' });
  }

  return toOrderView(order);
}

/**
 * Paginated list of a user's Orders, newest first. The dashboard's
 * "Payment history" tab.
 *
 * The `statuses` filter is not exposed on this read -- the UI shows
 * every order the user has ever placed. Admin tooling (Phase 13)
 * will add its own filtered variant.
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
 * Resolve the PayPal plan ID for a (tier, period) pair. Throws 500
 * with a clear code when the plan is not configured -- the operator
 * must create the plan in PayPal's dashboard and set the env var.
 *
 * `CreateSubscriptionCheckoutInput.tier` is
 * `Exclude<SubscriptionTier, 'inactive'>`, so `inactive` is
 * unreachable here. The type system enforces that at the call site.
 *
 * Currency is NOT a parameter: this function is only called from
 * `createSubscriptionCheckout` AFTER the currency guard has already
 * confirmed AED. When multi-currency subscriptions activate, this
 * function gains a currency parameter and the `PAYPAL_PLAN_IDS`
 * map is restructured -- see the constant's comment for the plan.
 */
export function resolvePaypalPlanId(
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
 * own receiving endpoint -- see `payment.controller.ts`. The API
 * performs a server-side confirmation read, then redirects the
 * browser to the frontend.
 *
 * `flow` distinguishes credit vs. subscription (the receiving
 * endpoint has different follow-up work for each). `orderId` is our
 * Order._id, used as the correlation key.
 */
/**
 * Capture an approved credit-pack order. Called from the PayPal
 * `return_url` handler once the provider has approved on PayPal.
 *
 * WHY THIS IS NEEDED
 *
 *   Credit orders are created with intent CAPTURE. PayPal only takes
 *   the money -- and only then sends PAYMENT.CAPTURE.COMPLETED, the
 *   webhook that grants the credits -- after the merchant calls
 *   POST /v2/checkout/orders/{id}/capture. Without this call an
 *   approved order sits in `pending` forever.
 *
 * Fulfilment still happens ONLY on the webhook; this function just
 * triggers the capture. It never throws: a failure is logged and the
 * browser still lands on the "confirming" page, where the order shows
 * as pending (the reconciliation sweep can retry later).
 *
 * Idempotent: the PayPal-Request-Id is derived from our order id, so a
 * refresh of the return URL re-sends the same request and PayPal
 * returns the original result instead of capturing twice. Orders that
 * are no longer `pending` are skipped.
 */
export async function captureApprovedCreditOrder(orderId: string): Promise<void> {
  try {
    const order = await repo.findOrderById(orderId);
    if (
      order === null ||
      order.kind !== 'credit_purchase' ||
      order.status !== 'pending' ||
      !order.paypalOrderId
    ) {
      return;
    }
    const result = await paypal.captureOrder({
      orderId: order.paypalOrderId,
      requestId: `capture-${orderId}`,
    });
    console.info('[payment] credit order captured', {
      orderId,
      paypalStatus: result.status,
      captureId: result.captureId,
    });
  } catch (err) {
    console.warn('[payment] capture on return failed -- order stays pending', {
      orderId,
      ...(err instanceof paypal.PaypalApiError ? paypalErrorDetail(err) : {}),
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Pull PayPal's own explanation out of an API error body so it shows
 * up in the API log. PayPal's `name` (e.g. UNPROCESSABLE_ENTITY) is
 * generic; the real reason lives in `details[].issue` (e.g.
 * CURRENCY_NOT_SUPPORTED) and `debug_id` is what PayPal support asks
 * for. Neither contains credentials or buyer data.
 */
function paypalErrorDetail(err: paypal.PaypalApiError): {
  paypalIssues: string[];
  paypalDebugId: string | null;
} {
  const body = err.rawBody;
  const details = Array.isArray(body.details) ? body.details : [];
  const paypalIssues = details
    .map((d: unknown) => {
      if (typeof d !== 'object' || d === null) return null;
      const rec = d as Record<string, unknown>;
      const issue = typeof rec.issue === 'string' ? rec.issue : 'UNKNOWN';
      const field = typeof rec.field === 'string' ? ` at ${rec.field}` : '';
      const desc = typeof rec.description === 'string' ? ` - ${rec.description}` : '';
      return `${issue}${field}${desc}`;
    })
    .filter((x): x is string => x !== null);
  const paypalDebugId = typeof body.debug_id === 'string' ? body.debug_id : null;
  return { paypalIssues, paypalDebugId };
}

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
 * Storage -> wire conversions:
 *   - ObjectId -> hex string (every reference field).
 *   - Date -> ISO 8601 string (every timestamp).
 *   - Nullable Dates -> null preserved.
 *   - `items[].{unitPrice, subtotal}` are MoneySubdocs already; the
 *     contract's Money shape is structurally identical, so no deep
 *     transform is needed.
 *   - `pricingCatalogVersion` is an integer-or-null scalar; it
 *     passes through verbatim. Its nullability rules are the same
 *     on both sides of the boundary (see `Order.model.ts` "PRICING
 *     SNAPSHOT" and `shared-types/src/payment.ts`).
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
    // Passes through as-is. See the function JSDoc for why no
    // conversion is required -- both sides type it `number | null`.
    pricingCatalogVersion: o.pricingCatalogVersion,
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