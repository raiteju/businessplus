/**
 * @businessplus/api — payment repository (data access)
 *
 * The ONLY module that imports `Order`, `PaymentTransaction`, and
 * `WebhookEvent`. Services call these functions; they never touch
 * Mongoose directly. Same discipline as `subscription.repository.ts`
 * and `quotation.repository.ts`: lean returns, explicit ObjectId
 * validation, no throws for expected "not found" paths, optional
 * `ClientSession` on writes.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SCOPE — WHAT THIS FILE OWNS, WHAT IT DOES NOT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   OWNS: every read and write against `orders`, `payment_transactions`,
 *   and `webhook_events`.
 *
 *   DOES NOT OWN:
 *
 *     - The `Subscription` and `CreditWallet` side effects of a
 *       fulfilled Order. Those belong to `subscription.repository.ts`
 *       and are orchestrated by `paypal-webhook.service.ts` /
 *       `payment.service.ts`.
 *
 *     - Webhook signature verification. That is the PayPal client
 *       wrapper's job.
 *
 *     - Any business rule about WHEN an Order transitions state. The
 *       service layer owns the state machine; this repository applies
 *       atomic updates.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THREE COLLECTIONS, ONE FILE — WHY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The three collections form one cohesive audit trail:
 *
 *     - An Order produces PaymentTransactions (one per PayPal call).
 *     - A WebhookEvent correlates back to an Order (eventually).
 *
 *   Splitting them across three repositories would force the service
 *   layer to open three imports for one logical operation and would
 *   hide the invariants. Keeping them in one file makes the shape of
 *   the audit trail visible in a single read.
 *
 * ═════════════════════════════════════════════════════════════════════
 * IDEMPOTENT INSERTS — THE `{ doc, created }` CONVENTION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Two insert functions return a discriminated result rather than a
 *   bare document:
 *
 *     insertPaymentTransaction(input) → { transaction, created }
 *     insertWebhookEvent(input)       → { event, created }
 *
 *   `created: false` means a row with the same natural key already
 *   existed and is being returned unmodified. The caller uses this to
 *   decide whether to fire the downstream side effect: a webhook that
 *   arrives twice should trigger `grantCredits` exactly once.
 *
 *   The natural keys are:
 *
 *     - PaymentTransaction → `idempotencyKey` (unique index)
 *     - WebhookEvent       → `paypalEventId` (unique index)
 *
 *   Same pattern as `insertLedgerEntry` in `subscription.repository.ts`.
 *   The unique index is the atomic arbiter; this function's job is to
 *   translate E11000 into a clean "already exists" signal.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PRICING CATALOG VERSION — SNAPSHOTTED AT CHECKOUT, REQUIRED IN INPUT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `InsertOrderInput.pricingCatalogVersion` is REQUIRED — a
 *   `number | null`, not an optional field. This is deliberate:
 *
 *     - The caller MUST decide the version explicitly for every new
 *       Order. There is no safe default.
 *
 *     - `null` is a MEANINGFUL value for `kind: 'job_payment'`
 *       (priced by the quotation, not by a catalog). Making the
 *       field optional would conflate "caller forgot" with "not
 *       applicable" -- two very different states that must not be
 *       indistinguishable in the database.
 *
 *     - Making it required forces the compiler to reject any future
 *       call site that omits it. The payment service's two
 *       `insertOrder` calls are the only current writers; both
 *       resolve a catalog first and pass its version.
 *
 *   The repository itself does NOT look up or validate the version.
 *   It writes exactly what it is given -- dumb data-layer discipline,
 *   same as every other field. Validation of the version (e.g. "must
 *   be a positive integer") is enforced by the `Order` model's schema
 *   validators.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ESM import note:
 *   `Types` is imported as a value because this file calls
 *   `Types.ObjectId.isValid` at runtime. See Lesson #16.
 */

import { Types } from 'mongoose';

import { Order } from '../../shared/models/Order.model';
import { PaymentTransaction } from '../../shared/models/PaymentTransaction.model';
import { WebhookEvent } from '../../shared/models/WebhookEvent.model';

import type { ClientSession } from 'mongoose';
import type {
  OrderItemSubdoc,
  OrderSchema,
} from '../../shared/models/Order.model';
import type { PaymentTransactionSchema } from '../../shared/models/PaymentTransaction.model';
import type { WebhookEventSchema } from '../../shared/models/WebhookEvent.model';
import type { MoneySubdoc } from '../../shared/models/money.schema';
import type {
  OrderKind,
  OrderStatus,
  TransactionStatus,
  TransactionType,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type LeanOrder = OrderSchema;
export type LeanPaymentTransaction = PaymentTransactionSchema;
export type LeanWebhookEvent = WebhookEventSchema;

// ─────────────────────────────────────────────────────────────────────────────
// Order — input shapes
// ─────────────────────────────────────────────────────────────────────────────

export interface InsertOrderInput {
  readonly userId: string | null;
  readonly guestEmail: string | null;
  readonly kind: OrderKind;
  readonly items: readonly OrderItemSubdoc[];
  readonly total: MoneySubdoc;

  /**
   * The pricing catalog version this Order was priced against.
   *
   * REQUIRED — not optional. See "PRICING CATALOG VERSION" in the
   * file header for why the type is `number | null` rather than
   * `number | undefined`:
   *
   *   - A positive integer for `credit_purchase` and `subscription`
   *     Orders. Copied from `PricingCatalog.version` at checkout.
   *
   *   - `null` for `job_payment` Orders. Those are priced by the
   *     accepted quotation, not by a platform catalog -- there is no
   *     version to snapshot. The semantic is "not applicable", not
   *     "unknown".
   */
  readonly pricingCatalogVersion: number | null;
}

export interface UpdateOrderStatusPatch {
  readonly status: OrderStatus;
  readonly paypalOrderId?: string | null;
  readonly fulfillmentReferenceId?: string | null;
  readonly paidAt?: Date | null;
  readonly fulfilledAt?: Date | null;
  readonly refundedAt?: Date | null;
}

export interface ListOrdersOptions {
  readonly statuses?: readonly OrderStatus[];
  readonly page: number;
  readonly pageSize: number;
}

export interface ListOrdersResult {
  readonly items: readonly LeanOrder[];
  readonly totalItems: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Order — reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch an order by its primary key. Returns `null` when the ID is
 * invalid or the document is missing. UN-scoped — the caller (service,
 * webhook handler, admin tool) is responsible for the ownership
 * decision.
 */
export async function findOrderById(
  id: string,
): Promise<LeanOrder | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }
  return Order.findById(id).lean<LeanOrder>().exec();
}

/**
 * Fetch an order by its PayPal-side identifier. This is the webhook
 * handler's primary correlation path: a webhook arrives referencing
 * a PayPal order/subscription, and we look up the corresponding
 * BusinessPlus Order row.
 *
 * Uses the `paypal_order_unique` partial index. Returns `null` when
 * the ID is empty or the order does not exist locally — the webhook
 * handler treats both as "unrecognized event" and marks it processed
 * with a null-op (the event is still stored verbatim for audit).
 */
export async function findOrderByPaypalOrderId(
  paypalOrderId: string,
): Promise<LeanOrder | null> {
  const trimmed = paypalOrderId.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return Order.findOne({ paypalOrderId: trimmed })
    .lean<LeanOrder>()
    .exec();
}

/**
 * Paginated list of a user's orders, newest first. When `statuses` is
 * provided the query is scoped to that set; otherwise all statuses
 * are returned.
 *
 * Uses the `user_recent` index (prefix covers `userId` alone).
 */
export async function listOrdersByUser(
  userId: string,
  options: ListOrdersOptions,
): Promise<ListOrdersResult> {
  if (!Types.ObjectId.isValid(userId)) {
    return { items: [], totalItems: 0 };
  }

  const filter: Record<string, unknown> = {
    userId: new Types.ObjectId(userId),
  };
  if (options.statuses && options.statuses.length > 0) {
    filter.status = { $in: options.statuses };
  }

  const skip = (options.page - 1) * options.pageSize;

  const [items, totalItems] = await Promise.all([
    Order.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(options.pageSize)
      .lean<LeanOrder[]>()
      .exec(),
    Order.countDocuments(filter).exec(),
  ]);

  return { items, totalItems };
}

/**
 * Find orders eligible for a reconciliation sweep.
 *
 * Two sweep scenarios share this function via the `statuses` filter:
 *
 *   - "Pending orders older than N hours" → statuses: ['pending']
 *   - "Paid orders whose fulfillment did not run" → statuses: ['paid']
 *
 * Oldest-first because stale rows are the ones needing action.
 * Capped by `limit` so a sweep processes a bounded batch per pass.
 *
 * Uses the `status_oldest` index — the compound covers `status: { $in
 * }` plus the range scan on `createdAt`.
 */
export async function findOrdersByStatus(
  statuses: readonly OrderStatus[],
  createdBefore: Date,
  limit: number,
): Promise<readonly LeanOrder[]> {
  if (statuses.length === 0) {
    return [];
  }
  return Order.find({
    status: { $in: statuses },
    createdAt: { $lte: createdBefore },
  })
    .sort({ createdAt: 1 })
    .limit(limit)
    .lean<LeanOrder[]>()
    .exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Order — writes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Insert a new order in `status: 'pending'`. All lifecycle timestamps
 * are null on insert; the service fills them as the order progresses.
 *
 * The `pricingCatalogVersion` field is written verbatim from the
 * input — this repository does not resolve it. See the file header
 * "PRICING CATALOG VERSION" for why the input requires it and why
 * `null` is a meaningful value for `job_payment` orders.
 *
 * Returns the lean document with its new `_id`.
 */
export async function insertOrder(
  input: InsertOrderInput,
  session?: ClientSession,
): Promise<LeanOrder> {
  const [doc] = await Order.create(
    [
      {
        userId:
          input.userId !== null
            ? new Types.ObjectId(input.userId)
            : null,
        guestEmail: input.guestEmail,
        kind: input.kind,
        status: 'pending',
        items: [...input.items],
        total: input.total,
        paymentProvider: 'paypal',
        paypalOrderId: null,
        fulfillmentReferenceId: null,
        // Snapshotted at checkout time. See the file header.
        pricingCatalogVersion: input.pricingCatalogVersion,
        paidAt: null,
        fulfilledAt: null,
        refundedAt: null,
      },
    ],
    session ? { session } : {},
  );

  if (!doc) {
    throw new Error(
      'insertOrder: Mongoose returned no document after insert.',
    );
  }

  return doc.toObject() as LeanOrder;
}

/**
 * Apply a status change (and any correlated field updates) to an
 * existing order. Single atomic write; the caller is responsible for
 * having validated that the transition is legal.
 *
 * `undefined` patch fields are not written; explicit `null` clears a
 * field (used for `paypalOrderId` when rolling back a failed checkout
 * — rarely needed, but the shape supports it).
 *
 * NOTE: `pricingCatalogVersion` is INTENTIONALLY NOT in the patch
 * shape. Once written at insert, the version is immutable for the
 * life of the Order. Changing it would falsify the audit trail --
 * the whole point of the field is to prove what was charged when.
 */
export async function updateOrderStatus(
  orderId: string,
  patch: UpdateOrderStatusPatch,
  session?: ClientSession,
): Promise<LeanOrder | null> {
  if (!Types.ObjectId.isValid(orderId)) {
    return null;
  }

  const $set: Record<string, unknown> = { status: patch.status };

  if (patch.paypalOrderId !== undefined) {
    $set.paypalOrderId = patch.paypalOrderId;
  }
  if (patch.fulfillmentReferenceId !== undefined) {
    $set.fulfillmentReferenceId =
      patch.fulfillmentReferenceId !== null
        ? new Types.ObjectId(patch.fulfillmentReferenceId)
        : null;
  }
  if (patch.paidAt !== undefined) {
    $set.paidAt = patch.paidAt;
  }
  if (patch.fulfilledAt !== undefined) {
    $set.fulfilledAt = patch.fulfilledAt;
  }
  if (patch.refundedAt !== undefined) {
    $set.refundedAt = patch.refundedAt;
  }

  return Order.findByIdAndUpdate(
    orderId,
    { $set },
    { returnDocument: 'after', ...(session ? { session } : {}) },
  )
    .lean<LeanOrder>()
    .exec();
}

/**
 * Attach PayPal's identifier to an existing order. Extracted from
 * `updateOrderStatus` because the write is common enough (right after
 * PayPal acknowledges a checkout) and narrow enough to deserve its
 * own function.
 *
 * The `paypal_order_unique` partial index rejects a second order
 * claiming the same PayPal ID — E11000 propagates to the caller. The
 * service layer translates it into a clean 409 or treats it as a
 * concurrent-duplicate no-op, depending on which is more useful for
 * the operation.
 */
export async function attachPaypalOrderId(
  orderId: string,
  paypalOrderId: string,
  session?: ClientSession,
): Promise<LeanOrder | null> {
  if (!Types.ObjectId.isValid(orderId)) {
    return null;
  }
  const trimmed = paypalOrderId.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return Order.findByIdAndUpdate(
    orderId,
    { $set: { paypalOrderId: trimmed } },
    { returnDocument: 'after', ...(session ? { session } : {}) },
  )
    .lean<LeanOrder>()
    .exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// PaymentTransaction — input shapes
// ─────────────────────────────────────────────────────────────────────────────

export interface InsertPaymentTransactionInput {
  readonly orderId: string;
  readonly type: TransactionType;
  readonly amount: MoneySubdoc;
  readonly idempotencyKey: string;
}

/**
 * Result of an idempotent transaction insert. `created: false` means
 * a row with the same `idempotencyKey` already existed and is being
 * returned unmodified.
 */
export interface InsertPaymentTransactionResult {
  readonly transaction: LeanPaymentTransaction;
  readonly created: boolean;
}

export interface UpdatePaymentTransactionPatch {
  readonly status: TransactionStatus;
  readonly paypalTransactionId?: string | null;
  readonly providerPayload?: Record<string, unknown>;
  readonly failureReason?: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// PaymentTransaction — reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch a payment transaction by its primary key.
 */
export async function findTransactionById(
  id: string,
): Promise<LeanPaymentTransaction | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }
  return PaymentTransaction.findById(id)
    .lean<LeanPaymentTransaction>()
    .exec();
}

/**
 * Look up a transaction by its idempotency key. Uses the
 * `idempotency_unique` index — single equality probe.
 *
 * The service uses this as a pre-check before attempting a write, to
 * short-circuit obvious retries without a failed insert. The insert
 * path ALSO handles the collision (via E11000 handling in
 * `insertPaymentTransaction`), so this pre-check is a fast path, not
 * the correctness guarantee.
 */
export async function findTransactionByIdempotencyKey(
  key: string,
): Promise<LeanPaymentTransaction | null> {
  const trimmed = key.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return PaymentTransaction.findOne({ idempotencyKey: trimmed })
    .lean<LeanPaymentTransaction>()
    .exec();
}

/**
 * All transactions for a given order, newest first. The support view:
 * "show me what PayPal was asked to do for this order, and what it
 * answered."
 */
export async function listTransactionsByOrder(
  orderId: string,
): Promise<readonly LeanPaymentTransaction[]> {
  if (!Types.ObjectId.isValid(orderId)) {
    return [];
  }
  return PaymentTransaction.find({
    orderId: new Types.ObjectId(orderId),
  })
    .sort({ createdAt: -1 })
    .lean<LeanPaymentTransaction[]>()
    .exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// PaymentTransaction — writes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Insert a payment transaction, idempotently.
 *
 * The row starts in `status: 'pending'` — the caller has made the
 * outbound PayPal call (or is about to) and wants to record the
 * attempt. On success or failure, the caller applies
 * `updateTransactionStatus`.
 *
 * Behaviour:
 *   - On success: returns `{ transaction, created: true }`.
 *   - On duplicate idempotencyKey (E11000): fetches the existing row
 *     and returns `{ transaction: existing, created: false }`.
 *   - On any other error: propagates.
 *
 * Same pattern as `insertLedgerEntry` in `subscription.repository.ts`.
 */
export async function insertPaymentTransaction(
  input: InsertPaymentTransactionInput,
  session?: ClientSession,
): Promise<InsertPaymentTransactionResult> {
  try {
    const [created] = await PaymentTransaction.create(
      [
        {
          orderId: new Types.ObjectId(input.orderId),
          type: input.type,
          status: 'pending',
          amount: input.amount,
          paypalTransactionId: null,
          providerPayload: {},
          failureReason: null,
          idempotencyKey: input.idempotencyKey.trim(),
        },
      ],
      session ? { session } : {},
    );

    if (!created) {
      throw new Error(
        'insertPaymentTransaction: Mongoose returned no document after insert.',
      );
    }

    return {
      transaction: created.toObject() as LeanPaymentTransaction,
      created: true,
    };
  } catch (err) {
    if (!isDuplicateKeyError(err)) {
      throw err;
    }

    // Inside a transaction, let the duplicate propagate — the
    // transaction must abort so any prior write rolls back. The
    // caller (payment service) re-runs the idempotency lookup
    // OUTSIDE the transaction and returns the winner's row.
    if (session) {
      throw err;
    }

    const existing = await findTransactionByIdempotencyKey(
      input.idempotencyKey,
    );
    if (existing === null) {
      throw new Error(
        `insertPaymentTransaction: duplicate key on ` +
          `'${input.idempotencyKey}' but the existing row could not be ` +
          `re-read. This indicates an index inconsistency and must be ` +
          `investigated.`,
      );
    }

    return { transaction: existing, created: false };
  }
}

/**
 * Apply a status change (and correlated fields) to an existing
 * transaction. Single atomic write; the caller has already decided
 * what state to move to.
 *
 * `undefined` patch fields are not written. `providerPayload` replaces
 * the entire object — the caller is expected to merge if needed,
 * which is the common case since the initial insert sets it to `{}`.
 */
export async function updateTransactionStatus(
  transactionId: string,
  patch: UpdatePaymentTransactionPatch,
  session?: ClientSession,
): Promise<LeanPaymentTransaction | null> {
  if (!Types.ObjectId.isValid(transactionId)) {
    return null;
  }

  const $set: Record<string, unknown> = { status: patch.status };

  if (patch.paypalTransactionId !== undefined) {
    $set.paypalTransactionId = patch.paypalTransactionId;
  }
  if (patch.providerPayload !== undefined) {
    $set.providerPayload = patch.providerPayload;
  }
  if (patch.failureReason !== undefined) {
    $set.failureReason = patch.failureReason;
  }

  return PaymentTransaction.findByIdAndUpdate(
    transactionId,
    { $set },
    { returnDocument: 'after', ...(session ? { session } : {}) },
  )
    .lean<LeanPaymentTransaction>()
    .exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// WebhookEvent — input shapes
// ─────────────────────────────────────────────────────────────────────────────

export interface InsertWebhookEventInput {
  readonly paypalEventId: string;
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
  readonly receivedAt: Date;
}

/**
 * Result of an idempotent webhook insert. `created: false` means a
 * row with the same `paypalEventId` already existed — PayPal redelivery.
 * The caller MUST NOT fire side effects for a redelivered event; it
 * should return 2xx to PayPal immediately and let the first delivery's
 * handler run to completion.
 */
export interface InsertWebhookEventResult {
  readonly event: LeanWebhookEvent;
  readonly created: boolean;
}

export interface MarkWebhookProcessedInput {
  readonly relatedOrderId?: string | null;
  readonly relatedSubscriptionId?: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// WebhookEvent — reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch a webhook event by its PayPal event ID. The deduplication
 * lookup — used by the controller to detect redelivery without
 * inserting a row first (fast path), and by the handler to re-read
 * the row after a partial failure.
 */
export async function findWebhookByEventId(
  paypalEventId: string,
): Promise<LeanWebhookEvent | null> {
  const trimmed = paypalEventId.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return WebhookEvent.findOne({ paypalEventId: trimmed })
    .lean<LeanWebhookEvent>()
    .exec();
}

/**
 * Find unprocessed webhook events, oldest first. The replay sweep's
 * primary query — a reconciliation job iterates this list and
 * re-runs the handler for each.
 *
 * Capped by `limit` so a sweep processes a bounded batch per pass.
 * Uses the `unprocessed_oldest` index.
 */
export async function findUnprocessedWebhooks(
  limit: number,
): Promise<readonly LeanWebhookEvent[]> {
  return WebhookEvent.find({ processed: false })
    .sort({ receivedAt: 1 })
    .limit(limit)
    .lean<LeanWebhookEvent[]>()
    .exec();
}

/**
 * All webhook events correlated to a given order, newest first. The
 * support view: "show me every webhook PayPal sent us about this
 * payment."
 */
export async function listWebhooksByOrder(
  orderId: string,
): Promise<readonly LeanWebhookEvent[]> {
  if (!Types.ObjectId.isValid(orderId)) {
    return [];
  }
  return WebhookEvent.find({
    relatedOrderId: new Types.ObjectId(orderId),
  })
    .sort({ receivedAt: -1 })
    .lean<LeanWebhookEvent[]>()
    .exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// WebhookEvent — writes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Insert a webhook event, idempotently. The row starts with
 * `processed: false` and both correlation IDs null; the handler
 * fills them in as it runs.
 *
 * Behaviour:
 *   - On success: returns `{ event, created: true }`.
 *   - On duplicate paypalEventId (E11000): fetches the existing row
 *     and returns `{ event: existing, created: false }`.
 *   - On any other error: propagates.
 *
 * The controller uses `created` to decide whether to schedule
 * processing. A redelivered event (`created: false`) is a no-op: the
 * controller returns 2xx and does NOT re-fire the handler. If the
 * original delivery's handler crashed, the reconciliation sweep
 * (via `findUnprocessedWebhooks`) is the recovery path.
 *
 * Same pattern as `insertLedgerEntry` in `subscription.repository.ts`.
 */
export async function insertWebhookEvent(
  input: InsertWebhookEventInput,
  session?: ClientSession,
): Promise<InsertWebhookEventResult> {
  try {
    const [created] = await WebhookEvent.create(
      [
        {
          paypalEventId: input.paypalEventId.trim(),
          eventType: input.eventType.trim(),
          payload: input.payload,
          relatedOrderId: null,
          relatedSubscriptionId: null,
          processed: false,
          processedAt: null,
          processingError: null,
          receivedAt: input.receivedAt,
        },
      ],
      session ? { session } : {},
    );

    if (!created) {
      throw new Error(
        'insertWebhookEvent: Mongoose returned no document after insert.',
      );
    }

    return {
      event: created.toObject() as LeanWebhookEvent,
      created: true,
    };
  } catch (err) {
    if (!isDuplicateKeyError(err)) {
      throw err;
    }

    if (session) {
      throw err;
    }

    const existing = await findWebhookByEventId(input.paypalEventId);
    if (existing === null) {
      throw new Error(
        `insertWebhookEvent: duplicate key on ` +
          `'${input.paypalEventId}' but the existing row could not be ` +
          `re-read. This indicates an index inconsistency and must be ` +
          `investigated.`,
      );
    }

    return { event: existing, created: false };
  }
}

/**
 * Mark a webhook event as successfully processed, optionally writing
 * the correlation IDs the handler resolved.
 *
 * The update is a single atomic write. `processedAt` is set to
 * `now`; `processingError` is cleared (in case a prior attempt
 * failed and this is a successful retry).
 */
export async function markWebhookProcessed(
  webhookId: string,
  input: MarkWebhookProcessedInput,
  now: Date,
  session?: ClientSession,
): Promise<LeanWebhookEvent | null> {
  if (!Types.ObjectId.isValid(webhookId)) {
    return null;
  }

  const $set: Record<string, unknown> = {
    processed: true,
    processedAt: now,
    processingError: null,
  };

  if (input.relatedOrderId !== undefined) {
    $set.relatedOrderId =
      input.relatedOrderId !== null &&
      Types.ObjectId.isValid(input.relatedOrderId)
        ? new Types.ObjectId(input.relatedOrderId)
        : null;
  }
  if (input.relatedSubscriptionId !== undefined) {
    $set.relatedSubscriptionId =
      input.relatedSubscriptionId !== null &&
      Types.ObjectId.isValid(input.relatedSubscriptionId)
        ? new Types.ObjectId(input.relatedSubscriptionId)
        : null;
  }

  return WebhookEvent.findByIdAndUpdate(
    webhookId,
    { $set },
    { returnDocument: 'after', ...(session ? { session } : {}) },
  )
    .lean<LeanWebhookEvent>()
    .exec();
}

/**
 * Record that a webhook event's processing failed. Leaves
 * `processed: false` so the reconciliation sweep re-attempts it.
 *
 * `processingError` is truncated to 1000 chars by the model; the
 * caller should pass a message, not a full stack trace.
 */
export async function markWebhookFailed(
  webhookId: string,
  errorMessage: string,
  session?: ClientSession,
): Promise<LeanWebhookEvent | null> {
  if (!Types.ObjectId.isValid(webhookId)) {
    return null;
  }
  return WebhookEvent.findByIdAndUpdate(
    webhookId,
    {
      $set: {
        processed: false,
        processingError: errorMessage,
      },
    },
    { returnDocument: 'after', ...(session ? { session } : {}) },
  )
    .lean<LeanWebhookEvent>()
    .exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Internal helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * True if `err` is a MongoDB duplicate-key error (code 11000). Same
 * `unknown`-aware narrowing pattern used in `subscription.repository.ts`
 * and `quotation.repository.ts` — duplicated here for the same
 * reason: it is an internal implementation detail, not part of the
 * module's public surface.
 */
function isDuplicateKeyError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const e = err as { code?: unknown; name?: unknown };
  return e.code === 11000 || e.name === 'MongoServerError';
}