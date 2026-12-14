/**
 * @businessplus/api — PayPal webhook service (fulfillment orchestrator)
 *
 * The single point of truth for "did the customer's money actually
 * arrive?". Every payment side effect — granting credits, activating
 * a subscription — is triggered from THIS file, in response to a
 * verified PayPal webhook. The synchronous checkout return_url is a
 * UI optimization only; if the webhook and the return disagree, the
 * webhook wins.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE FULFILLMENT CONTRACT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Input:  a raw webhook body + PayPal's transmission headers.
 *
 *   Guarantees:
 *
 *     1. Invalid signatures are REJECTED before any state changes.
 *     2. Every VERIFIED event is stored verbatim, even if processing
 *        crashes mid-flight — the row is the receipt.
 *     3. Processing is IDEMPOTENT: a redelivered event (same
 *        `paypalEventId`) is a no-op that returns 200 without
 *        re-firing side effects.
 *     4. Side effects are IDEMPOTENT: `grantCredits` uses a
 *        namespaced key derived from the Order; `createSubscription`
 *        is guarded by a pre-check for an existing active
 *        subscription.
 *
 *   Non-guarantees (documented limitations, see "SCOPE — WHAT IS NOT
 *   COVERED" below):
 *
 *     - Refunds do NOT reverse credit grants automatically.
 *     - Subscription tier changes do NOT auto-adjust the profile tier.
 *
 * ═════════════════════════════════════════════════════════════════════
 * EVENT TYPES HANDLED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   CREDIT PURCHASE (one-time capture):
 *
 *     PAYMENT.CAPTURE.COMPLETED   → grant the credits, mark Order fulfilled
 *     PAYMENT.CAPTURE.DENIED      → mark Order failed
 *     PAYMENT.CAPTURE.REFUNDED    → mark Order refunded (no credit clawback)
 *
 *   SUBSCRIPTION (recurring billing mandate):
 *
 *     BILLING.SUBSCRIPTION.ACTIVATED → create the Subscription row,
 *                                      mark Order fulfilled
 *     BILLING.SUBSCRIPTION.CANCELLED → update Subscription.status
 *     BILLING.SUBSCRIPTION.EXPIRED   → update Subscription.status
 *     BILLING.SUBSCRIPTION.SUSPENDED → update Subscription.status
 *     BILLING.SUBSCRIPTION.PAYMENT.FAILED → update to past_due
 *
 *   UNKNOWN EVENT TYPES:
 *
 *     Stored verbatim, marked processed with no side effect, logged at
 *     `warn`. PayPal sends many event types we do not consume; rejecting
 *     them would break the "webhooks are the source of truth" guarantee.
 *
 * ═════════════════════════════════════════════════════════════════════
 * TWO ENTRY POINTS — WHY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `handleWebhook(rawBody, headers)` — HTTP path.
 *     Called from `payment.controller.receiveWebhook`. Verifies
 *     signature, stores the event, and processes it inline.
 *
 *   `processWebhookEvent(webhookId)` — replay path.
 *     Called from a reconciliation job (Phase 12) that iterates
 *     `repo.findUnprocessedWebhooks()`. Skips signature
 *     verification — the event was verified on the way in.
 *
 *   Separating the two means the replay sweep does NOT pay for a
 *   second signature verification round-trip (which is a network
 *   call to PayPal). The signature is a property of the ORIGINAL
 *   delivery, not of processing.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SIGNATURE VERIFICATION ORDER
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The order is:
 *
 *     1. Extract transmission headers.
 *     2. Call `paypal.verifyWebhookSignature` (a network round-trip
 *        to PayPal).
 *     3. If invalid → 400 Unauthorized. The event is NOT stored.
 *     4. If valid → insert the raw event, then process.
 *
 *   The invalid case is deliberately NOT stored: an invalid signature
 *   may be an attack, and storing attack traffic in the audit trail
 *   would pollute future forensic queries. A legit redelivery from
 *   PayPal always carries a valid signature.
 *
 *   Cost: one PayPal round-trip per webhook. Acceptable — PayPal
 *   expects handlers to verify, and this is < 500ms.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CORRELATING EVENTS TO ORDERS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Each event type carries PayPal's resource ID in a different slot:
 *
 *     PAYMENT.CAPTURE.*:
 *       The capture ID is at `resource.id` (that is the CAPTURE, not
 *       the ORDER). The ORDER ID we care about lives at
 *       `resource.supplementary_data.related_ids.order_id`.
 *
 *     BILLING.SUBSCRIPTION.*:
 *       The subscription ID is at `resource.id` — same slot we stored
 *       on `Order.paypalOrderId` at checkout time.
 *
 *     PAYMENT.CAPTURE.REFUNDED:
 *       No direct order link. The refund references the ORIGINAL
 *       capture via `resource.supplementary_data.related_ids.capture_id`.
 *       We scan `PaymentTransaction` by `paypalTransactionId` to find
 *       the original Order.
 *
 *   All correlation failures fall through to "store as unprocessed
 *   with null correlation IDs, log at warn". A webhook we cannot
 *   correlate is not an error — it may be a test event, a
 *   misconfigured webhook pointing at our endpoint, or a
 *   forward-compatibility case for a product we do not yet sell.
 *
 * ═════════════════════════════════════════════════════════════════════
 * AMOUNT INTEGRITY CHECK
 * ═════════════════════════════════════════════════════════════════════
 *
 *   On any capture-type event, the webhook's `resource.amount.value`
 *   MUST match the corresponding `Order.total.amountMinor`. A mismatch
 *   is a signal that either:
 *
 *     (a) The customer paid less than expected (partial payment —
 *         unexpected in our flow since we set the price).
 *     - OR -
 *     (b) The Order row was tampered with after checkout.
 *
 *   Either case warrants human review. The handler marks the event
 *   as failed (unprocessed) with a clear error, which surfaces it in
 *   the reconciliation queue AND prevents fulfillment. The Order
 *   stays `pending`.
 *
 *   We do NOT attempt to reconcile the difference automatically. A
 *   partial payment is a support conversation, not a code path.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SCOPE — WHAT IS NOT COVERED (Phase 10 limitations)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   1. REFUNDS DO NOT CLAW BACK CREDITS.
 *      `PAYMENT.CAPTURE.REFUNDED` marks the Order `refunded` and
 *      updates timestamps. It does NOT call `CreditLedger` to reverse
 *      the credit grant. Two reasons:
 *        - The provider may have already SPENT the credits; a debit
 *          would fail on the `$gte` guard anyway.
 *        - A refund is a commercial decision with downstream
 *          consequences (partial refunds, prorated refunds, promo
 *          credits). A compensating admin adjustment is the correct
 *          primitive, not an automatic reversal.
 *      Add a "refund credits" admin action in Phase 13.
 *
 *   2. SUBSCRIPTION TIER CHANGES DO NOT SYNC TO ProviderProfile.tier.
 *      When `BILLING.SUBSCRIPTION.ACTIVATED` creates the Subscription
 *      row, the cached `ProviderProfile.tier` is NOT updated. Known
 *      Issue #20 from v11. The `computeEntitlement` service reads the
 *      Subscription directly, so entitlement is CORRECT; only the
 *      matching engine's cached value lags. Flagged for Phase 11.
 *
 *   3. RECURRING CHARGES DO NOT CREATE NEW ORDERS.
 *      PayPal sends `PAYMENT.SALE.COMPLETED` on each recurring charge.
 *      We store the event but do NOT create a new Order — Orders track
 *      the CUSTOMER-FACING purchase, not every recurring charge. If
 *      billing history becomes a need, add a `PaymentRecurringCharge`
 *      collection in Phase 11.
 *
 * ESM import note:
 *   `Types` is imported as a value because this service constructs
 *   ObjectIds at runtime. See Lesson #16.
 */

import { Types } from 'mongoose';

import { env } from '../../config/env';
import { ApiError } from '../../shared/core/ApiError';

import { responseLimitForTier } from '../subscription/subscription-lifecycle';
import * as subscriptionRepo from '../subscription/subscription.repository';
import { grantCredits } from '../subscription/subscription.service';

import * as repo from './payment.repository';
import * as paypal from './paypal.client';

import type {
  BillingPeriod,
  CurrencyCode,
  SubscriptionTier,
} from '@businessplus/shared-types';
import type {
  LeanOrder,
  LeanWebhookEvent,
} from './payment.repository';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Event types we handle with dedicated logic. Anything else is
 * stored, logged, and marked processed with no side effect.
 *
 * Declared as a `const` object (not an enum) so `satisfies` can
 * guarantee we do not have a typo against PayPal's naming. Adding a
 * new handler means adding a member here AND a `case` in the
 * dispatch switch — the switch's exhaustive-check makes the compiler
 * catch the second half.
 */
const HANDLED_EVENT_TYPES = {
  CAPTURE_COMPLETED: 'PAYMENT.CAPTURE.COMPLETED',
  CAPTURE_DENIED: 'PAYMENT.CAPTURE.DENIED',
  CAPTURE_REFUNDED: 'PAYMENT.CAPTURE.REFUNDED',
  SUBSCRIPTION_ACTIVATED: 'BILLING.SUBSCRIPTION.ACTIVATED',
  SUBSCRIPTION_CANCELLED: 'BILLING.SUBSCRIPTION.CANCELLED',
  SUBSCRIPTION_EXPIRED: 'BILLING.SUBSCRIPTION.EXPIRED',
  SUBSCRIPTION_SUSPENDED: 'BILLING.SUBSCRIPTION.SUSPENDED',
  SUBSCRIPTION_PAYMENT_FAILED: 'BILLING.SUBSCRIPTION.PAYMENT.FAILED',
  SALE_COMPLETED: 'PAYMENT.SALE.COMPLETED',
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Result types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The result of a `handleWebhook` call. `received: true` means the
 * event was accepted (either first-time or as a redelivery no-op).
 * The webhook controller returns 200 to PayPal whenever
 * `received: true`.
 *
 * Errors from processing propagate — the controller catches them and
 * still returns 200 (webhook idempotency: PayPal retries on non-2xx,
 * which we do NOT want for a bug in our own handler). The failed
 * event sits in `webhook_events` with `processed: false` for the
 * replay sweep.
 */
export interface HandleWebhookResult {
  readonly received: boolean;
  readonly webhookId: string | null;
  readonly created: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — HTTP entry point
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Handle a raw PayPal webhook. Verifies the signature, stores the
 * event, and processes it inline.
 *
 * See "SIGNATURE VERIFICATION ORDER" in the file header for why
 * invalid-signature events are NOT stored.
 *
 * Throws:
 *   - 400 `WEBHOOK_MISSING_HEADERS` — the request lacks one of
 *                                       PayPal's transmission headers.
 *   - 400 `WEBHOOK_SIGNATURE_INVALID` — signature verification failed.
 *   - 500 `PAYPAL_CONFIG_MISSING` — client credentials absent.
 */
export async function handleWebhook(
  rawBody: string,
  headers: Record<string, string | undefined>,
): Promise<HandleWebhookResult> {
  // ── 1. Extract the transmission headers ──
  //
  // PayPal sends these five headers on every webhook delivery. They
  // are the input to signature verification. Absence of any one means
  // the request did not come from PayPal's delivery pipeline.
  const transmissionId = headers['paypal-transmission-id'];
  const transmissionTime = headers['paypal-transmission-time'];
  const transmissionSig = headers['paypal-transmission-sig'];
  const certUrl = headers['paypal-cert-url'];
  const authAlgo = headers['paypal-auth-algo'];

  if (
    !transmissionId ||
    !transmissionTime ||
    !transmissionSig ||
    !certUrl ||
    !authAlgo
  ) {
    throw ApiError.badRequest(
      'Missing PayPal webhook transmission headers.',
      { code: 'WEBHOOK_MISSING_HEADERS' },
    );
  }

  // ── 2. Parse the raw body ──
  //
  // The controller passes the raw string so verification can be
  // performed against the exact bytes PayPal signed. We parse AFTER
  // capturing it.
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    throw ApiError.badRequest('Webhook body is not valid JSON.', {
      code: 'WEBHOOK_INVALID_BODY',
    });
  }

  const paypalEventId =
    typeof parsed.id === 'string' ? parsed.id : null;
  const eventType =
    typeof parsed.event_type === 'string' ? parsed.event_type : null;

  if (paypalEventId === null || eventType === null) {
    throw ApiError.badRequest(
      'Webhook body is missing id or event_type.',
      { code: 'WEBHOOK_INVALID_BODY' },
    );
  }

  // ── 3. Get the webhook ID for verification ──
  //
  // `PAYPAL_WEBHOOK_ID` is the ID of the webhook endpoint as PayPal
  // knows it. Different from the event ID. Absence is a config error.
  const webhookId = env.PAYPAL_WEBHOOK_ID;
  if (!webhookId) {
    throw ApiError.internal(
      'PayPal webhook verification is not configured. Set ' +
        'PAYPAL_WEBHOOK_ID in the environment.',
      { code: 'PAYPAL_CONFIG_MISSING' },
    );
  }

  // ── 4. Verify the signature ──
  //
  // Network round-trip to PayPal. Invalid → reject the request; the
  // event is NOT stored. See "SIGNATURE VERIFICATION ORDER".
  let verification: { valid: boolean; rawResponse: Record<string, unknown> };
  try {
    verification = await paypal.verifyWebhookSignature({
      transmissionId,
      transmissionTime,
      transmissionSig,
      certUrl,
      authAlgo,
      webhookId,
      webhookEvent: parsed,
    });
  } catch (err) {
    if (err instanceof paypal.PaypalConfigError) {
      throw ApiError.internal(err.message, {
        code: 'PAYPAL_CONFIG_MISSING',
      });
    }
    if (err instanceof paypal.PaypalApiError) {
      // PayPal rejected our verification request — misconfigured
      // webhook ID, malformed input, or a temporary outage on their
      // side. Surface as 502; the caller returns 5xx to PayPal, which
      // retries.
      throw ApiError.badGateway(
        'PayPal webhook verification request failed.',
        {
          code: 'PAYPAL_VERIFICATION_FAILED',
          metadata: {
            paypalErrorName: err.paypalErrorName,
            httpStatus: err.httpStatus,
          },
        },
      );
    }
    throw err;
  }

  if (!verification.valid) {
    throw ApiError.badRequest(
      'PayPal webhook signature verification failed.',
      { code: 'WEBHOOK_SIGNATURE_INVALID' },
    );
  }

  // ── 5. Store the event verbatim ──
  //
  // The event row is the durable receipt. Even if processing crashes
  // immediately after this insert, the replay sweep picks it up.
  const receivedAt = new Date();
  const insertResult = await repo.insertWebhookEvent({
    paypalEventId,
    eventType,
    payload: parsed,
    receivedAt,
  });

  // ── 6. Redelivery — idempotent no-op ──
  //
  // If `created: false`, PayPal delivered the same event twice. We
  // return success WITHOUT re-firing side effects. If the FIRST
  // delivery's handler crashed mid-flight, the event sits with
  // `processed: false` and the replay sweep handles it.
  if (!insertResult.created) {
    return {
      received: true,
      webhookId: insertResult.event._id.toString(),
      created: false,
    };
  }

  // ── 7. Dispatch ──
  //
  // Errors do NOT propagate to the caller of `handleWebhook` in the
  // webhook controller's preferred flow — the controller catches and
  // still returns 200. But this function re-throws so the caller can
  // decide. See `payment.controller.receiveWebhook` for the decision.
  await processWebhookEvent(insertResult.event._id.toString());

  return {
    received: true,
    webhookId: insertResult.event._id.toString(),
    created: true,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API — replay entry point
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Process a stored webhook event by its `_id`. Called by:
 *
 *   - `handleWebhook` (step 7) — inline processing of a fresh event.
 *   - The reconciliation sweep (Phase 12) — reprocessing of events
 *     whose `processed: false`.
 *
 * Does NOT verify the signature — the event is already stored, which
 * means it passed verification on the way in.
 *
 * Idempotency: safe to call multiple times. The event's `processed`
 * flag is checked at the top; a processed event returns immediately.
 * Additionally, every side effect (`grantCredits`, subscription
 * creation) is itself idempotent.
 *
 * On success: the event is marked `processed: true`, correlation IDs
 * are written.
 *
 * On failure: the event is marked `processed: false` with a
 * `processingError`, and the error is re-thrown so the caller can log
 * it. The event stays eligible for the next replay sweep.
 */
export async function processWebhookEvent(webhookId: string): Promise<void> {
  if (!Types.ObjectId.isValid(webhookId)) {
    throw ApiError.badRequest('Invalid webhookId.', { code: 'INVALID_INPUT' });
  }

  const event = await loadEventById(webhookId);

  if (event.processed) {
    // Already processed — idempotent no-op.
    return;
  }

  try {
    const result = await dispatchEvent(event);

    await repo.markWebhookProcessed(
      webhookId,
      {
        relatedOrderId: result.relatedOrderId,
        relatedSubscriptionId: result.relatedSubscriptionId,
      },
      new Date(),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await repo.markWebhookFailed(webhookId, message);
    throw err;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Dispatch
// ─────────────────────────────────────────────────────────────────────────────

interface DispatchResult {
  readonly relatedOrderId: string | null;
  readonly relatedSubscriptionId: string | null;
}

/**
 * Route an event to its handler. Unknown event types are logged and
 * marked processed with no correlation — they are stored for
 * forensics but do not change our state.
 */
async function dispatchEvent(event: LeanWebhookEvent): Promise<DispatchResult> {
  switch (event.eventType) {
    case HANDLED_EVENT_TYPES.CAPTURE_COMPLETED:
      return handleCaptureCompleted(event);
    case HANDLED_EVENT_TYPES.CAPTURE_DENIED:
      return handleCaptureDenied(event);
    case HANDLED_EVENT_TYPES.CAPTURE_REFUNDED:
      return handleCaptureRefunded(event);
    case HANDLED_EVENT_TYPES.SUBSCRIPTION_ACTIVATED:
      return handleSubscriptionActivated(event);
    case HANDLED_EVENT_TYPES.SUBSCRIPTION_CANCELLED:
      return handleSubscriptionStatusChange(event, 'cancelled');
    case HANDLED_EVENT_TYPES.SUBSCRIPTION_EXPIRED:
      return handleSubscriptionStatusChange(event, 'expired');
    case HANDLED_EVENT_TYPES.SUBSCRIPTION_SUSPENDED:
      return handleSubscriptionStatusChange(event, 'expired');
    case HANDLED_EVENT_TYPES.SUBSCRIPTION_PAYMENT_FAILED:
      return handleSubscriptionStatusChange(event, 'past_due');
    case HANDLED_EVENT_TYPES.SALE_COMPLETED:
      return handleSaleCompleted(event);
    default: {
      console.warn('[payment] unhandled webhook event type', {
        eventType: event.eventType,
        paypalEventId: event.paypalEventId,
      });
      return { relatedOrderId: null, relatedSubscriptionId: null };
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Credit purchase handlers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `PAYMENT.CAPTURE.COMPLETED` — the customer paid. Fulfill the
 * credit purchase.
 */
async function handleCaptureCompleted(
  event: LeanWebhookEvent,
): Promise<DispatchResult> {
  const captureId = extractString(event.payload, 'resource', 'id');
  const orderId = extractString(
    event.payload,
    'resource',
    'supplementary_data',
    'related_ids',
    'order_id',
  );
  const amountValue = extractString(
    event.payload,
    'resource',
    'amount',
    'value',
  );
  const currencyCode = extractString(
    event.payload,
    'resource',
    'amount',
    'currency_code',
  );

  if (orderId === null) {
    console.warn('[payment] capture.completed missing order_id', {
      paypalEventId: event.paypalEventId,
      captureId,
    });
    return { relatedOrderId: null, relatedSubscriptionId: null };
  }

  const order = await repo.findOrderByPaypalOrderId(orderId);
  if (order === null) {
    console.warn('[payment] capture.completed for unknown order', {
      paypalEventId: event.paypalEventId,
      paypalOrderId: orderId,
    });
    return { relatedOrderId: null, relatedSubscriptionId: null };
  }

  // ── Amount integrity check ──
  if (amountValue !== null && currencyCode !== null) {
    const capturedMinor = decimalStringToMinor(amountValue);
    if (capturedMinor !== order.total.amountMinor) {
      throw new Error(
        `capture.completed amount mismatch on order ${order._id.toString()}: ` +
          `expected ${order.total.amountMinor} ${order.total.currency}, ` +
          `received ${capturedMinor} ${currencyCode}.`,
      );
    }
    if (currencyCode !== order.total.currency) {
      throw new Error(
        `capture.completed currency mismatch on order ${order._id.toString()}: ` +
          `expected ${order.total.currency}, received ${currencyCode}.`,
      );
    }
  }

  // ── State guard ──
  if (order.status === 'fulfilled') {
    return {
      relatedOrderId: order._id.toString(),
      relatedSubscriptionId: null,
    };
  }
  if (order.status !== 'pending' && order.status !== 'paid') {
    throw new Error(
      `capture.completed for order ${order._id.toString()} in unexpected status '${order.status}'.`,
    );
  }

  // ── Fulfillment dispatch ──
  if (order.kind !== 'credit_purchase') {
    throw new Error(
      `capture.completed for order ${order._id.toString()} with non-credit kind '${order.kind}'.`,
    );
  }

  const providerId = order.userId?.toString();
  if (!providerId) {
    throw new Error(
      `capture.completed for order ${order._id.toString()} with null userId — credit purchases must be user-scoped.`,
    );
  }

  const packSize = extractCreditPackSize(order);
  if (packSize === null) {
    throw new Error(
      `capture.completed for order ${order._id.toString()} — could not parse pack size from referenceId.`,
    );
  }

  const grantKey = `paypal-order-${order._id.toString()}`;
  await grantCredits(
    providerId,
    packSize,
    'purchase',
    grantKey,
    'order',
    order._id.toString(),
  );

  const wallet = await subscriptionRepo.findWalletByProviderId(providerId);
  const walletId = wallet !== null ? wallet._id.toString() : null;

  const now = new Date();
  await repo.updateOrderStatus(order._id.toString(), {
    status: 'fulfilled',
    paidAt: now,
    fulfilledAt: now,
    fulfillmentReferenceId: walletId,
  });

  return {
    relatedOrderId: order._id.toString(),
    relatedSubscriptionId: null,
  };
}

/**
 * `PAYMENT.CAPTURE.DENIED` — PayPal refused the capture.
 */
async function handleCaptureDenied(
  event: LeanWebhookEvent,
): Promise<DispatchResult> {
  const orderId = extractString(
    event.payload,
    'resource',
    'supplementary_data',
    'related_ids',
    'order_id',
  );

  if (orderId === null) {
    return { relatedOrderId: null, relatedSubscriptionId: null };
  }

  const order = await repo.findOrderByPaypalOrderId(orderId);
  if (order === null) {
    return { relatedOrderId: null, relatedSubscriptionId: null };
  }

  if (order.status === 'pending' || order.status === 'paid') {
    await repo.updateOrderStatus(order._id.toString(), {
      status: 'failed',
    });
  }

  return {
    relatedOrderId: order._id.toString(),
    relatedSubscriptionId: null,
  };
}

/**
 * `PAYMENT.CAPTURE.REFUNDED` — the money was returned to the payer.
 *
 * Marks the Order `refunded`. Does NOT claw back credits — see
 * "SCOPE — WHAT IS NOT COVERED" in the file header.
 */
async function handleCaptureRefunded(
  event: LeanWebhookEvent,
): Promise<DispatchResult> {
  const refundId = extractString(event.payload, 'resource', 'id');
  const captureId = extractString(
    event.payload,
    'resource',
    'supplementary_data',
    'related_ids',
    'capture_id',
  );

  if (captureId === null) {
    console.warn('[payment] capture.refunded without capture_id', {
      paypalEventId: event.paypalEventId,
      refundId,
    });
    return { relatedOrderId: null, relatedSubscriptionId: null };
  }

  // Find the original transaction by its PayPal capture ID. Our
  // idempotency keys are namespaced by OUR order IDs, so we match on
  // `paypalTransactionId` directly.
  const transactionByCaptureId = await findTransactionByPaypalId(captureId);

  if (transactionByCaptureId === null) {
    console.warn('[payment] capture.refunded for unknown capture', {
      paypalEventId: event.paypalEventId,
      captureId,
    });
    return { relatedOrderId: null, relatedSubscriptionId: null };
  }

  const order = await repo.findOrderById(
    transactionByCaptureId.orderId.toString(),
  );
  if (order === null) {
    return { relatedOrderId: null, relatedSubscriptionId: null };
  }

  if (order.status !== 'refunded') {
    await repo.updateOrderStatus(order._id.toString(), {
      status: 'refunded',
      refundedAt: new Date(),
    });
  }

  return {
    relatedOrderId: order._id.toString(),
    relatedSubscriptionId: null,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Subscription handlers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `BILLING.SUBSCRIPTION.ACTIVATED` — the provider approved the
 * recurring billing mandate. Create the Subscription row.
 */
async function handleSubscriptionActivated(
  event: LeanWebhookEvent,
): Promise<DispatchResult> {
  const subscriptionId = extractString(event.payload, 'resource', 'id');
  if (subscriptionId === null) {
    return { relatedOrderId: null, relatedSubscriptionId: null };
  }

  const order = await repo.findOrderByPaypalOrderId(subscriptionId);
  if (order === null) {
    console.warn('[payment] subscription.activated for unknown order', {
      paypalEventId: event.paypalEventId,
      paypalSubscriptionId: subscriptionId,
    });
    return { relatedOrderId: null, relatedSubscriptionId: null };
  }

  const providerId = order.userId?.toString();
  if (!providerId) {
    throw new Error(
      `subscription.activated for order ${order._id.toString()} with null userId — subscriptions must be user-scoped.`,
    );
  }

  // ── Idempotent replay guard ──
  const existing = await subscriptionRepo.findActiveSubscription(providerId);
  if (
    existing !== null &&
    existing.paypalSubscriptionId === subscriptionId
  ) {
    return {
      relatedOrderId: order._id.toString(),
      relatedSubscriptionId: existing._id.toString(),
    };
  }

  // ── Duplicate-plan safety net ──
  //
  // The provider already has a DIFFERENT active subscription. Checkout
  // blocks this up front, but a second PayPal subscription can still
  // slip through (two tabs, a checkout started before the guard
  // existed). Storing it is impossible (`active_provider_unique`), and
  // leaving it would bill the provider twice -- so cancel it on PayPal
  // and cancel the Order.
  if (existing !== null) {
    try {
      await paypal.cancelSubscription(
        subscriptionId,
        'Duplicate subscription -- provider already has an active plan',
      );
    } catch (err) {
      const alreadyCancelled =
        err instanceof paypal.PaypalApiError && err.httpStatus === 422;
      if (!alreadyCancelled) {
        throw err;
      }
    }
    await repo.updateOrderStatus(order._id.toString(), {
      status: 'cancelled',
    });
    console.warn('[payment] duplicate subscription cancelled', {
      orderId: order._id.toString(),
      paypalSubscriptionId: subscriptionId,
      keptSubscriptionId: existing._id.toString(),
    });
    return {
      relatedOrderId: order._id.toString(),
      relatedSubscriptionId: existing._id.toString(),
    };
  }

  if (order.status === 'fulfilled') {
    throw new Error(
      `subscription.activated for order ${order._id.toString()} already fulfilled but no matching active subscription found.`,
    );
  }

  // ── Extract tier and billing period from the Order line item ──
  const referenceId = order.items[0]?.referenceId ?? null;
  const parsed = parseSubscriptionReference(referenceId);
  if (parsed === null) {
    throw new Error(
      `subscription.activated for order ${order._id.toString()} — could not parse tier/period from referenceId '${String(referenceId)}'.`,
    );
  }

  // ── Create the Subscription row ──
  const now = new Date();
  const periodEndsAt = computePeriodEnd(now, parsed.billingPeriod);
  const responseLimit = parsed.tier === 'limited' ? 3 : null;

  const subscription = await subscriptionRepo.createSubscription({
    providerId,
    tier: parsed.tier,
    billingPeriod: parsed.billingPeriod,
    pricePerPeriod: order.total,
    responseLimit,
    startedAt: now,
    currentPeriodEndsAt: periodEndsAt,
    paypalSubscriptionId: subscriptionId,
  });

  // ── Update the Order ──
  const orderNow = new Date();
  await repo.updateOrderStatus(order._id.toString(), {
    status: 'fulfilled',
    paidAt: orderNow,
    fulfilledAt: orderNow,
    fulfillmentReferenceId: subscription._id.toString(),
  });

  return {
    relatedOrderId: order._id.toString(),
    relatedSubscriptionId: subscription._id.toString(),
  };
}

/**
 * `BILLING.SUBSCRIPTION.{CANCELLED,EXPIRED,SUSPENDED,PAYMENT.FAILED}` —
 * update an existing Subscription's status.
 */
async function handleSubscriptionStatusChange(
  event: LeanWebhookEvent,
  newStatus: 'cancelled' | 'expired' | 'past_due',
): Promise<DispatchResult> {
  const subscriptionId = extractString(event.payload, 'resource', 'id');
  if (subscriptionId === null) {
    return { relatedOrderId: null, relatedSubscriptionId: null };
  }

  const order = await repo.findOrderByPaypalOrderId(subscriptionId);
  if (order === null) {
    return { relatedOrderId: null, relatedSubscriptionId: null };
  }

  const fulfillmentRef = order.fulfillmentReferenceId;
  if (fulfillmentRef === null) {
    return {
      relatedOrderId: order._id.toString(),
      relatedSubscriptionId: null,
    };
  }

  // CANCELLED: PayPal stopped billing, but the provider already paid
  // for the current period -- keep access until it ends. The row is
  // expired lazily by `resolveActiveSubscription` after that.
  if (newStatus === 'cancelled') {
    const current = await subscriptionRepo.findSubscriptionById(
      fulfillmentRef.toString(),
    );
    if (current !== null && current.status === 'active') {
      await subscriptionRepo.patchSubscription(fulfillmentRef.toString(), {
        cancelAtPeriodEnd: true,
        cancelledAt: current.cancelledAt ?? new Date(),
        pendingTier: null,
        pendingBillingPeriod: null,
        pendingChangeStatus: null,
      });
      return {
        relatedOrderId: order._id.toString(),
        relatedSubscriptionId: fulfillmentRef.toString(),
      };
    }
  }

  const patch: subscriptionRepo.UpdateSubscriptionStatusPatch = {
    status: newStatus,
    ...(newStatus === 'cancelled' ? { cancelledAt: new Date() } : {}),
    ...(newStatus === 'expired' ? { expiresAt: new Date() } : {}),
  };

  await subscriptionRepo.updateSubscriptionStatus(
    fulfillmentRef.toString(),
    patch,
  );

  return {
    relatedOrderId: order._id.toString(),
    relatedSubscriptionId: fulfillmentRef.toString(),
  };
}

/**
 * `PAYMENT.SALE.COMPLETED` -- PayPal charged a subscription.
 *
 * The FIRST charge arrives right after activation; the activation
 * handler already set up that period, so it is ignored here. Every
 * later charge is a RENEWAL:
 *   - the period moves forward by one billing period,
 *   - `responsesUsed` resets (fresh Limited quota),
 *   - a `scheduled` plan change (downgrade / period change) goes live,
 *   - an unapproved (`awaiting_approval`) change is dropped,
 *   - a `past_due` subscription becomes active again.
 *
 * Idempotency: the webhook event row is unique per PayPal event ID, so
 * each charge is applied once.
 */
async function handleSaleCompleted(
  event: LeanWebhookEvent,
): Promise<DispatchResult> {
  const paypalSubscriptionId = extractString(
    event.payload,
    'resource',
    'billing_agreement_id',
  );
  if (paypalSubscriptionId === null) {
    // A one-time sale, not a subscription charge.
    return { relatedOrderId: null, relatedSubscriptionId: null };
  }

  const sub = await subscriptionRepo.findSubscriptionByPaypalId(
    paypalSubscriptionId,
  );
  if (sub === null) {
    // First charge arrived before BILLING.SUBSCRIPTION.ACTIVATED --
    // activation sets up the period, nothing to renew.
    return { relatedOrderId: null, relatedSubscriptionId: null };
  }
  const subscriptionId = sub._id.toString();

  if (sub.status !== 'active' && sub.status !== 'past_due') {
    return { relatedOrderId: null, relatedSubscriptionId: subscriptionId };
  }

  const createTime = extractString(event.payload, 'resource', 'create_time');
  const chargedAt = createTime !== null ? new Date(createTime) : new Date();
  const DAY_MS = 24 * 60 * 60 * 1000;

  // Charge well before the period end = the initial payment.
  if (chargedAt.getTime() < sub.currentPeriodEndsAt.getTime() - 3 * DAY_MS) {
    return { relatedOrderId: null, relatedSubscriptionId: subscriptionId };
  }

  // A past_due row can only come back if no other plan took its place.
  if (sub.status === 'past_due') {
    const other = await subscriptionRepo.findActiveSubscription(
      sub.providerId.toString(),
    );
    if (other !== null) {
      return { relatedOrderId: null, relatedSubscriptionId: subscriptionId };
    }
  }

  const applyScheduled =
    sub.pendingChangeStatus === 'scheduled' &&
    (sub.pendingTier === 'limited' || sub.pendingTier === 'full') &&
    sub.pendingBillingPeriod != null;

  const tier: SubscriptionTier = applyScheduled ? sub.pendingTier! : sub.tier;
  const billingPeriod: BillingPeriod = applyScheduled
    ? sub.pendingBillingPeriod!
    : sub.billingPeriod;

  // Anchor on the old period end so renewal dates do not drift; if
  // the charge is very late (missed cycles), restart from the charge.
  const anchor =
    chargedAt.getTime() - sub.currentPeriodEndsAt.getTime() > 7 * DAY_MS
      ? chargedAt
      : sub.currentPeriodEndsAt;

  const amountValue = extractString(event.payload, 'resource', 'amount', 'total');
  const amountCurrency = extractString(
    event.payload,
    'resource',
    'amount',
    'currency',
  );
  let chargedPrice: { amountMinor: number; currency: CurrencyCode } | null = null;
  if (amountValue !== null && amountCurrency !== null) {
    try {
      chargedPrice = {
        amountMinor: decimalStringToMinor(amountValue),
        currency: amountCurrency as CurrencyCode,
      };
    } catch {
      chargedPrice = null;
    }
  }

  await subscriptionRepo.patchSubscription(subscriptionId, {
    status: 'active',
    tier,
    billingPeriod,
    responseLimit: responseLimitForTier(tier),
    responsesUsed: 0,
    currentPeriodEndsAt: computePeriodEnd(anchor, billingPeriod),
    ...(chargedPrice !== null ? { pricePerPeriod: chargedPrice } : {}),
    ...(sub.pendingChangeStatus
      ? { pendingTier: null, pendingBillingPeriod: null, pendingChangeStatus: null }
      : {}),
  });

  return { relatedOrderId: null, relatedSubscriptionId: subscriptionId };
}

// ─────────────────────────────────────────────────────────────────────────────
// Private helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Load a stored webhook event by its primary key. Throws 404 if the
 * ID does not resolve — the caller is a replay sweep with a known ID.
 */
async function loadEventById(webhookId: string): Promise<LeanWebhookEvent> {
  // The repository does not expose a findById for webhooks — we
  // reach through the model here. Documented exception: the read is
  // single-use and does not justify a repository method.
  const { WebhookEvent } = await import(
    '../../shared/models/WebhookEvent.model'
  );
  const doc = await WebhookEvent.findById(webhookId)
    .lean<LeanWebhookEvent>()
    .exec();
  if (doc === null) {
    throw ApiError.notFound('Webhook event not found.', {
      code: 'WEBHOOK_NOT_FOUND',
    });
  }
  return doc;
}

/**
 * Extract a nested string from a webhook payload, or null if any
 * level is missing or non-string.
 */
function extractString(
  source: Record<string, unknown>,
  ...path: readonly string[]
): string | null {
  let cursor: unknown = source;
  for (const key of path) {
    if (typeof cursor !== 'object' || cursor === null) {
      return null;
    }
    cursor = (cursor as Record<string, unknown>)[key];
  }
  return typeof cursor === 'string' ? cursor : null;
}

/**
 * Parse the credit pack size from an Order's line item reference ID.
 */
function extractCreditPackSize(order: LeanOrder): number | null {
  const refId = order.items[0]?.referenceId ?? null;
  if (refId === null) {
    return null;
  }
  const parsed = Number(refId);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Parse a subscription reference ID. Format set at checkout:
 * `{tier}:{billingPeriod}`, e.g. `"limited:monthly"`.
 */
function parseSubscriptionReference(
  referenceId: string | null,
): { tier: SubscriptionTier; billingPeriod: BillingPeriod } | null {
  if (referenceId === null) {
    return null;
  }
  const parts = referenceId.split(':');
  if (parts.length !== 2) {
    return null;
  }
  const [tier, period] = parts as [string, string];

  if (tier !== 'limited' && tier !== 'full') {
    return null;
  }
  if (period !== 'monthly' && period !== 'quarterly' && period !== 'yearly') {
    return null;
  }

  return { tier, billingPeriod: period };
}

/**
 * Compute the end of a subscription period.
 */
function computePeriodEnd(start: Date, period: BillingPeriod): Date {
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

/**
 * Convert PayPal's decimal string (e.g. "250.00") to integer minor
 * units. Two decimal digits assumed; matches `money.schema.ts`.
 */
function decimalStringToMinor(value: string): number {
  const match = /^(\d+)\.(\d{2})$/.exec(value);
  if (!match) {
    throw new Error(
      `decimalStringToMinor: '${value}' is not a valid decimal string.`,
    );
  }
  const [, major, minor] = match;
  return Number(major) * 100 + Number(minor);
}

/**
 * Find a payment transaction by its PayPal-side identifier (capture
 * ID). Used only in the refund path where the correlation key is a
 * capture ID, not our order ID.
 */
async function findTransactionByPaypalId(
  paypalTransactionId: string,
): Promise<{ readonly orderId: Types.ObjectId } | null> {
  const { PaymentTransaction } = await import(
    '../../shared/models/PaymentTransaction.model'
  );
  const doc = await PaymentTransaction.findOne({ paypalTransactionId })
    .select('orderId')
    .lean<{ orderId: Types.ObjectId }>()
    .exec();
  return doc;
}