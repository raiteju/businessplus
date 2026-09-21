/**
 * @businessplus/api — PaymentTransaction model
 *
 * Mongoose schema and model for the `payment_transactions` collection.
 * One document per PayPal API call made on behalf of an Order —
 * successful or otherwise.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY EVERY TRANSACTION IS RECORDED (INCLUDING FAILURES)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   A payment failure is not an exception to log and forget — it is
 *   data. The support scenario that drives this design:
 *
 *     Customer: "My card was charged but I did not get credits."
 *
 *   Answering that requires reconstructing exactly what PayPal was
 *   asked to do, what they answered, and when. If we only stored
 *   successful captures, a failed capture followed by a successful
 *   retry would leave a support engineer with an incomplete picture —
 *   they could not tell whether the customer's card was really
 *   charged once or twice, or whether the first attempt reached PayPal
 *   at all.
 *
 *   So EVERY outbound PayPal call lands here:
 *
 *     - Success → status: 'completed', paypalTransactionId populated.
 *     - Failure → status: 'failed', failureReason populated,
 *                 paypalTransactionId null (PayPal did not create a
 *                 resource on our behalf).
 *
 *   The three-collection audit trail:
 *
 *     - `orders`             — "did this order succeed?"
 *     - `payment_transactions` — "what did PayPal say, exactly?"
 *     - `webhook_events`       — "what did PayPal tell us, unsolicited?"
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A SEPARATE COLLECTION (NOT EMBEDDED ON Order)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Three reasons:
 *
 *     1. Unbounded cardinality. An Order can accumulate many
 *        transactions: an initial authorization that voided, a
 *        retried capture, a refund, another refund. Embedding would
 *        force the Order document to carry every attempt it ever
 *        triggered — writes on the audit side would bump the parent's
 *        `updatedAt`, polluting change feeds.
 *
 *     2. Cross-cutting queries. "Show me every failed capture this
 *        week" is a transaction query, not an order query. Flat rows
 *        index cleanly on `{ status, createdAt }`; embedded
 *        transactions cannot be indexed that way.
 *
 *     3. Different mutation semantics. An Order's `status` moves
 *        forward through a state machine. A Transaction's `status`
 *        is written once and (rarely) flipped by a webhook — the row
 *        is append-mostly. Different lifecycles justify different
 *        collections.
 *
 *   The FK direction is `PaymentTransaction.orderId → Order._id`.
 *   Never the reverse; `Order` must be readable without joining the
 *   transaction history.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY `providerPayload` IS Mixed (AND WHY THAT IS SAFE)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   PayPal's response shape varies by transaction type. A capture
 *   response has `purchase_units`, `payer`, `links`; a refund has
 *   `seller_payable_breakdown`, `refund_from_transaction`; a failed
 *   call has `name`, `message`, `debug_id`. Modeling all three as
 *   typed fields would be a schema that grows with every PayPal API
 *   version.
 *
 *   The rule: `providerPayload` is AUDIT-ONLY. It is never read
 *   programmatically. If a code path needs a specific field from a
 *   PayPal response, that field is promoted to a typed, first-class
 *   column on this model (or to `Order`). The audit blob is the
 *   last-resort forensic tool, not a queryable data source.
 *
 *   Enforcement is a code-review discipline, not a schema rule. This
 *   doc block is the contract.
 *
 * ═════════════════════════════════════════════════════════════════════
 * STATUS LIFECYCLE — WHY `updatedAt` MATTERS HERE (UNLIKE CreditLedger)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `CreditLedger` is fully append-only: `{ createdAt: true,
 *   updatedAt: false }` — a row's fields never change after insert.
 *
 *   `PaymentTransaction` is different. Two legal state changes exist:
 *
 *     pending   → completed   (PayPal's async confirmation arrives)
 *     completed → reversed    (a chargeback or a PayPal-side reversal)
 *
 *   These are rare, but they are real. Enabling `timestamps: true`
 *   records when the last transition occurred, which matters for
 *   reconciliation ("when did this reversal land?").
 *
 *   What is NOT permitted — by convention, enforced in the service:
 *
 *     - Mutating any field other than `status`, `failureReason`, or
 *       `providerPayload` after insert.
 *     - Deleting a row.
 *
 *   Corrections are made by inserting a new compensating transaction
 *   (e.g. a `refund` row to counteract a `capture` row). The
 *   original is never rewritten.
 *
 * ═════════════════════════════════════════════════════════════════════
 * IDEMPOTENCY — TWO UNIQUE INDEXES
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `idempotencyKey` (unique, unconditional)
 *     Generated by the payment service before each outbound PayPal
 *     call. A retried call with the same key hits E11000 and the
 *     service returns the existing row instead of recording a second
 *     attempt. Namespaced like every other idempotency key in the
 *     codebase:
 *
 *       `paypal-capture-{orderId}`
 *       `paypal-refund-{orderId}-{nonce}`
 *       `paypal-void-{authorizationId}`
 *
 *     Namespacing matters because the same unique index arbitrates
 *     across ALL transaction sources. `paypal-order-{orderId}` (used
 *     at Order creation) is a different namespace; the two do not
 *     collide.
 *
 *   `paypalTransactionId` (unique, PARTIAL on `$type: 'string'`)
 *     PayPal's own transaction ID. Populated only on successful
 *     captures / refunds / authorizations. Failed attempts leave it
 *     null — the same failed capture could theoretically be retried
 *     and succeed, producing two rows where one has a null id. A
 *     plain unique index would forbid that. A partial filter
 *     excludes the null case, matching the `google_id_unique` and
 *     `paypal_order_unique` patterns (Locked Decision #5).
 *
 *   Both layers are needed. `idempotencyKey` protects against OUR
 *   retries; `paypalTransactionId` protects against PayPal sending
 *   us the same resource twice through different code paths.
 *
 * ═════════════════════════════════════════════════════════════════════
 * MONEY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `amount` uses the shared `moneySchema`. For a capture, it matches
 *   the parent Order's `total`. For a partial refund, it may be less
 *   — the contract explicitly allows "captures = order total, refunds
 *   can differ".
 *
 *   All amounts on a single transaction share one currency. Mixed-
 *   currency is impossible at this layer because PayPal captures are
 *   single-currency operations.
 *
 * ═════════════════════════════════════════════════════════════════════
 * INDEXES
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - { orderId: 1, createdAt: -1 }
 *       "All transactions for this order, newest first" — the support
 *       view. Prefix covers `orderId` alone.
 *
 *   - { idempotencyKey: 1 } unique
 *       The atomic retry guard. See "IDEMPOTENCY — TWO UNIQUE INDEXES".
 *
 *   - { paypalTransactionId: 1 } unique partial (filter
 *     `$type: 'string'`)
 *       One row per PayPal-side transaction. Partial filter excludes
 *       the failed-attempt nulls.
 *
 *   - { status: 1, createdAt: 1 }
 *       Reconciliation sweep: "find all pending transactions older
 *       than N minutes, reconcile with PayPal" and "find all failed
 *       transactions in the last 24 hours, alert". Oldest-first.
 *
 *   - { type: 1, status: 1, createdAt: -1 }
 *       Admin reporting: "how many refunds did we process this month?"
 *       Grouped by type then status.
 *
 *   With autoIndex: false in production, indexes are built by the
 *   seed / migration scripts.
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose
 *   import; named `models` export is type-only in Mongoose 8.
 */

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

import { moneySchema, type MoneySubdoc } from './money.schema';

import type {
  TransactionStatus,
  TransactionType,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Enumerations
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The four transaction types the platform issues. Mirrors
 * `TransactionType` from the payment contract; the `satisfies` guard
 * makes drift a compile error.
 *
 *   - `authorization` — reserve funds on a card, capture later.
 *                       Phase 10 does not use this flow (we capture
 *                       immediately), but the enum is stable so a
 *                       future "authorize-then-capture" flow can be
 *                       added without a migration.
 *
 *   - `capture`       — the actual money movement. What every
 *                       successful credit-pack or subscription
 *                       purchase produces.
 *
 *   - `refund`        — a return of captured funds, full or partial.
 *
 *   - `void`          — cancellation of an authorization that was
 *                       never captured. No money moved.
 */
const TRANSACTION_TYPES = [
  'authorization',
  'capture',
  'refund',
  'void',
] as const satisfies readonly TransactionType[];

/**
 * The four lifecycle states. Mirrors `TransactionStatus` from the
 * contract.
 *
 *   - `pending`   — the PayPal call has been made but not yet
 *                   confirmed. The row is inserted BEFORE the call
 *                   so a crash mid-request still leaves a trace.
 *
 *   - `completed` — PayPal confirmed success. `paypalTransactionId`
 *                   is populated.
 *
 *   - `failed`    — PayPal returned an error, or the request timed
 *                   out. `failureReason` explains.
 *
 *   - `reversed`  — a previously-completed transaction was undone by
 *                   a chargeback or a PayPal-side reversal. Only
 *                   `capture` and `refund` rows can reach this state.
 */
const TRANSACTION_STATUSES = [
  'pending',
  'completed',
  'failed',
  'reversed',
] as const satisfies readonly TransactionStatus[];

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface PaymentTransactionSchema {
  /** MongoDB primary key. Serialized to PaymentTransaction.id. */
  _id: Types.ObjectId;

  /**
   * The Order this transaction was made on behalf of. Ref to
   * `Order._id`. Always populated — a transaction with no parent
   * order has no meaning in this system.
   */
  orderId: Types.ObjectId;

  /** See the `TRANSACTION_TYPES` doc block. */
  type: TransactionType;

  /** See the `TRANSACTION_STATUSES` doc block. */
  status: TransactionStatus;

  /**
   * The amount moved (or attempted). For a capture, matches the
   * parent Order's total. For a partial refund, less than the original
   * capture.
   */
  amount: MoneySubdoc;

  /**
   * PayPal's identifier for this specific transaction — a capture ID,
   * a refund ID, an authorization ID. Null until PayPal confirms
   * success; null forever for failed attempts.
   *
   * Partial-unique (see "IDEMPOTENCY — TWO UNIQUE INDEXES" in the
   * file header).
   */
  paypalTransactionId: string | null;

  /**
   * Raw PayPal response payload, stored verbatim for audit. Never
   * read programmatically — see "WHY `providerPayload` IS Mixed (AND
   * WHY THAT IS SAFE)" in the file header.
   *
   * Defaults to an empty object rather than null so a query
   * `{ providerPayload: { $exists: true } }` matches every row
   * uniformly without a `$or` for nulls.
   */
  providerPayload: Record<string, unknown>;

  /**
   * Human-readable reason a transaction failed, denormalized from
   * `providerPayload` so admin UI can list failed attempts without
   * parsing every blob. Null when `status !== 'failed'`.
   */
  failureReason: string | null;

  /**
   * Idempotency key for the originating call. Unique. See
   * "IDEMPOTENCY — TWO UNIQUE INDEXES" for the namespacing rules.
   */
  idempotencyKey: string;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /**
   * Auto-populated by Mongoose `timestamps: true`. Meaningful here
   * (unlike `CreditLedger`) because a transaction's `status` can
   * transition after insert — see "STATUS LIFECYCLE" in the file
   * header.
   */
  updatedAt: Date;
}

export type PaymentTransactionDocument =
  HydratedDocument<PaymentTransactionSchema>;
export type PaymentTransactionModel = Model<PaymentTransactionSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const paymentTransactionSchema = new Schema<PaymentTransactionSchema>(
  {
    orderId: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      required: [true, 'orderId is required'],
    },
    type: {
      type: String,
      required: true,
      enum: {
        values: [...TRANSACTION_TYPES],
        message: 'type must be one of: {VALUES}',
      },
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: [...TRANSACTION_STATUSES],
        message: 'status must be one of: {VALUES}',
      },
      default: 'pending',
    },
    amount: {
      type: moneySchema,
      required: true,
    },
    paypalTransactionId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 120,
    },
    providerPayload: {
      type: Schema.Types.Mixed,
      required: true,
      default: () => ({}),
    },
    failureReason: {
      type: String,
      default: null,
      trim: true,
      maxlength: 500,
    },
    idempotencyKey: {
      type: String,
      required: true,
      trim: true,
      minlength: [1, 'idempotencyKey cannot be empty'],
      maxlength: 200,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'payment_transactions',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

// Support view: "all transactions for this order, newest first".
// Prefix covers `orderId` alone, so no separate single-field index.
paymentTransactionSchema.index(
  { orderId: 1, createdAt: -1 },
  { name: 'order_recent' },
);

// Atomic retry guard. Unconditional — every transaction MUST have an
// idempotency key, and no two attempts may share one.
paymentTransactionSchema.index(
  { idempotencyKey: 1 },
  { unique: true, name: 'idempotency_unique' },
);

// One row per PayPal-side transaction. Partial — a failed attempt
// has `paypalTransactionId: null` and must not participate. Same
// pattern as `google_id_unique` and `paypal_order_unique`.
paymentTransactionSchema.index(
  { paypalTransactionId: 1 },
  {
    unique: true,
    name: 'paypal_transaction_unique',
    partialFilterExpression: {
      paypalTransactionId: { $type: 'string' },
    },
  },
);

// Reconciliation sweep: "pending transactions older than N minutes"
// and "recent failed transactions". Oldest-first.
paymentTransactionSchema.index(
  { status: 1, createdAt: 1 },
  { name: 'status_oldest' },
);

// Admin reporting: "how many refunds this month?". Prefix covers
// `type` alone and `type + status` in addition to the full compound.
paymentTransactionSchema.index(
  { type: 1, status: 1, createdAt: -1 },
  { name: 'type_status_recent' },
);

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const PaymentTransaction: PaymentTransactionModel =
  (mongoose.models.PaymentTransaction as PaymentTransactionModel | undefined) ??
  model<PaymentTransactionSchema>(
    'PaymentTransaction',
    paymentTransactionSchema,
  );