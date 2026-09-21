/**
 * Payment contracts.
 *
 * Covers orders, PayPal transactions, refunds, and webhook events.
 * All payment processing is delegated to PayPal — we never touch
 * card data, which keeps us in PCI SAQ-A scope.
 */

import type { Money } from './currency';

// ─────────────────────────────────────────────────────────────
// Order
// ─────────────────────────────────────────────────────────────

/**
 * What the order is for. Different order types have different
 * fulfillment handlers after payment succeeds.
 */
export type OrderKind =
  | 'subscription'      // Provider tier subscription
  | 'credit_purchase'   // Provider credit pack
  | 'job_payment';      // Customer paying a provider directly

/**
 * Lifecycle state of an order.
 */
export type OrderStatus =
  | 'pending'    // Created, awaiting PayPal approval
  | 'paid'       // PayPal captured; fulfillment pending
  | 'fulfilled'  // Side effects applied (subscription active, credits added)
  | 'failed'     // PayPal capture failed
  | 'cancelled'  // User abandoned before paying
  | 'refunded';  // Money returned to the payer

/**
 * A single line item in an order. Every order has at least one.
 */
export interface OrderItem {
  readonly id: string;
  readonly description: string;
  readonly quantity: number;
  readonly unitPrice: Money;
  readonly subtotal: Money;
  readonly referenceType: string | null;
  readonly referenceId: string | null;
}

/**
 * The full order document.
 */
export interface Order {
  readonly id: string;

  /**
   * Who is paying. Null for guest checkouts (job payments where a
   * customer chose not to register).
   */
  readonly userId: string | null;

  /**
   * Guest email, captured when `userId` is null so we can send a
   * receipt and reconcile later.
   */
  readonly guestEmail: string | null;

  readonly kind: OrderKind;
  readonly status: OrderStatus;

  /**
   * Line items. Total is the sum of subtotals — computed server-side
   * and stored for reconciliation.
   */
  readonly items: readonly OrderItem[];
  readonly total: Money;

  /**
   * Which payment gateway handled this order. Only 'paypal' for now.
   */
  readonly paymentProvider: 'paypal';

  /**
   * PayPal's own order ID. Distinct from our internal `id`.
   * Used when calling PayPal APIs and when verifying webhooks.
   */
  readonly paypalOrderId: string | null;

  /**
   * If this order is for a subscription, the resulting subscription ID.
   * If for credits, the wallet ID credited. Populated at fulfillment.
   */
  readonly fulfillmentReferenceId: string | null;

  readonly paidAt: string | null;
  readonly fulfilledAt: string | null;
  readonly refundedAt: string | null;

  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Payment transactions
// ─────────────────────────────────────────────────────────────

/**
 * The type of transaction. Mirrors PayPal's vocabulary so that
 * dashboard reconciliation matches their reports 1:1.
 */
export type TransactionType =
  | 'authorization'
  | 'capture'
  | 'refund'
  | 'void';

/**
 * Status of a single transaction attempt.
 */
export type TransactionStatus =
  | 'pending'
  | 'completed'
  | 'failed'
  | 'reversed';

/**
 * A single transaction attempt. Every call to PayPal produces one
 * of these — successful or not.
 *
 * We keep failure records too. When a customer complains "my card
 * was charged but I don't see the credits", the transaction log is
 * the first place we look.
 */
export interface PaymentTransaction {
  readonly id: string;
  readonly orderId: string;
  readonly type: TransactionType;
  readonly status: TransactionStatus;

  /**
   * The amount moved in this transaction. Matches the order total
   * for captures, but can differ for partial refunds.
   */
  readonly amount: Money;

  /**
   * PayPal's own transaction ID (capture ID, refund ID, etc.).
   * Unique per transaction. Used for reconciliation and support.
   */
  readonly paypalTransactionId: string | null;

  /**
   * Raw response payload from PayPal. Stored as-is for audit.
   * Shape varies by transaction type — never used programmatically,
   * only for debugging.
   */
  readonly providerPayload: Record<string, unknown>;

  /**
   * Human-readable failure reason from PayPal, if status is `failed`.
   */
  readonly failureReason: string | null;

  /**
   * Idempotency key from the originating request. Unique per
   * successful transaction to prevent double-processing.
   */
  readonly idempotencyKey: string;

  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// PayPal webhook events
// ─────────────────────────────────────────────────────────────

/**
 * A raw webhook event received from PayPal.
 *
 * We store every webhook verbatim before processing, then mark it
 * as processed. If our handler crashes, a reconciliation job can
 * replay all unprocessed events. Webhooks are the source of truth —
 * we never assume a payment succeeded without seeing the event.
 */
export interface WebhookEvent {
  readonly id: string;

  /**
   * PayPal's event ID. Unique across the entire PayPal system.
   * Used as an idempotency key — the same event may be delivered
   * more than once.
   */
  readonly paypalEventId: string;

  /**
   * PayPal's event type string (e.g., `PAYMENT.CAPTURE.COMPLETED`,
   * `BILLING.SUBSCRIPTION.ACTIVATED`).
   */
  readonly eventType: string;

  /**
   * The full raw payload. Never modified after storage.
   */
  readonly payload: Record<string, unknown>;

  /**
   * The order or subscription this event applies to, if we could
   * resolve it. Null when the event is for something we don't track.
   */
  readonly relatedOrderId: string | null;
  readonly relatedSubscriptionId: string | null;

  /**
   * Whether our processor has run for this event.
   */
  readonly processed: boolean;

  /**
   * When processing succeeded. Null if not yet processed or if
   * processing failed.
   */
  readonly processedAt: string | null;

  /**
   * If processing failed, the error message. Retried by the
   * reconciliation job until this is null.
   */
  readonly processingError: string | null;

  readonly receivedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Input DTOs
// ─────────────────────────────────────────────────────────────

/**
 * Request body for `POST /payments/checkout/guest`.
 *
 * Guest checkout for a job payment. No login required — the
 * customer pays a provider directly through our platform.
 */
export interface GuestCheckoutInput {
  readonly email: string;
  readonly quotationId: string;
}

/**
 * Response from any checkout initiation endpoint.
 */
export interface CheckoutResult {
  readonly orderId: string;
  readonly approvalUrl: string;
}

/**
 * Request body for `POST /payments/refund`.
 */
export interface RefundInput {
  readonly orderId: string;
  readonly amountMinor?: number;
  readonly reason: string;
}