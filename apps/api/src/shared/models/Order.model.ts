/**
 * @businessplus/api — Order model
 *
 * Mongoose schema and model for the `orders` collection. One document
 * per checkout initiated through the platform's payment rails. Covers
 * three distinct product flavors — provider subscription purchase,
 * provider credit-pack purchase, and (Phase 11) direct job payment
 * from a customer to a provider.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A SEPARATE COLLECTION (NOT EMBEDDED ON Subscription OR WALLET)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   An Order is the RECORD OF AN ATTEMPTED PAYMENT, not the outcome of
 *   one. Its lifecycle is:
 *
 *     pending → paid → fulfilled
 *            ↘      ↘
 *             failed  cancelled / refunded
 *
 *   The outcome (a Subscription row, a CreditLedger entry) is what
 *   fulfillment produces. Keeping the two separate:
 *
 *     1. Preserves the FAILURE record. A failed PayPal capture leaves
 *        an Order row with `status: 'failed'` and a PaymentTransaction
 *        row that captures the reason. If Orders were embedded on the
 *        Subscription, an abandoned checkout would leave zero trace.
 *
 *     2. Preserves the CANCELLATION record. A user who abandons the
 *        PayPal approval page leaves a `pending` Order that a
 *        reconciliation sweep will eventually cancel. We want to count
 *        that — it is real funnel telemetry.
 *
 *     3. Preserves the GUEST record. A job payment from a
 *        non-registered customer (Phase 11) has `userId: null` and
 *        only a `guestEmail`. There is no Subscription to attach it
 *        to, and the CreditWallet is provider-scoped, so the Order
 *        must stand alone.
 *
 *     4. Keeps the Subscription model narrow. Subscription is
 *        "current access state". An Order is "a payment event". They
 *        change for different reasons and at different frequencies.
 *
 *   The cost is one extra collection and a join-by-id when rendering
 *   "which Order funded this Subscription?" — solved by storing the
 *   outcome's `_id` on `Order.fulfillmentReferenceId` at fulfillment
 *   time. Direction: Order → Subscription (FK forward). Never the
 *   reverse; the Subscription must not depend on payment history to
 *   be readable.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A LINEAR STATE MACHINE (WITH BRANCHES) AND NOT A BOOLEAN
 * ═════════════════════════════════════════════════════════════════════
 *
 *   A payment can fail in MANY ways — user abandoned the PayPal page,
 *   PayPal returned a decline, our fulfillment step crashed AFTER the
 *   money moved. Those are different problems requiring different
 *   operational responses:
 *
 *     - `pending`  → user has not approved yet. Reconciliation
 *                    cancels after N hours. No money moved.
 *
 *     - `paid`     → PayPal captured. Fulfillment NOT yet applied.
 *                    This is the recoverable-crash window. A retry
 *                    job must pick these up and complete them.
 *
 *     - `fulfilled` → side effects applied (subscription active,
 *                    credits granted). Terminal-ish; can still go
 *                    to `refunded` if the user disputes later.
 *
 *     - `failed`   → PayPal refused (decline, network error, invalid
 *                    card). Reconciliation does NOT retry — the user
 *                    must initiate a new checkout.
 *
 *     - `cancelled` → user or system gave up before payment. No
 *                    further action.
 *
 *     - `refunded` → money returned. Terminal.
 *
 *   A boolean `paid: true` would collapse "we got the money but did
 *   not deliver the goods" into the same state as "everything is
 *   fine", which is the most expensive class of bug in a payment
 *   system.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PRICING SNAPSHOT — `pricingCatalogVersion`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Prices are not permanent. The admin console (Phase 13c, future
 *   slice) will let an operator edit any country's price book at any
 *   time. When that happens, the correct commercial behavior is:
 *
 *     - Existing subscribers keep paying the price they agreed to.
 *     - New subscribers pay the new price.
 *     - Historical Orders remain readable as records of what was
 *       charged at the moment of purchase.
 *
 *   That requires the price of an Order to be IMMUTABLE — baked into
 *   the Order document at checkout time and never re-read from the
 *   (mutable) catalog afterward. Every price-relevant field on this
 *   schema already works this way:
 *
 *     - `items[].unitPrice`      — snapshot of the price at checkout
 *     - `items[].subtotal`       — snapshot of the line total
 *     - `total`                  — snapshot of the order total
 *
 *   What was missing was a way to identify WHICH catalog version the
 *   snapshot came from. Without it, support cannot answer "why was
 *   this customer charged AED 99 when our records show AED 129?" —
 *   the customer is correct, but we have no way to prove it without
 *   cross-referencing timestamps against a change log.
 *
 *   `pricingCatalogVersion` closes that gap. It is an INTEGER copied
 *   from `PricingCatalog.version` at the moment the Order is created
 *   (`payment.service.ts`, inside the checkout functions). The
 *   PricingCatalog model increments `version` on every activation, so
 *   two Orders with the same `pricingCatalogVersion` were priced
 *   against the exact same price book.
 *
 *   NULLABILITY
 *
 *     - `null` for legacy Orders created before this field existed.
 *       These are historical; we do not backfill (there is no way to
 *       know which version applied, and guessing would be worse than
 *       admitting we do not know).
 *
 *     - `null` for `kind: 'job_payment'` Orders in the future. A job
 *       payment is priced by the QUOTATION, not by the platform's
 *       pricing catalog — the amount comes from the accepted
 *       quotation, not from a pack or a tier. There is no catalog
 *       version to snapshot. When Phase 11 ships, the service sets
 *       this field to `null` for those orders and the semantic is
 *       "not applicable", not "unknown".
 *
 *     - A positive integer for every `credit_purchase` and
 *       `subscription` Order created after this slice. Those are the
 *       two kinds whose prices come from a PricingCatalog row.
 *
 *   WHY NOT A REFERENCE (ObjectId) TO A `PricingCatalogHistory` ROW
 *
 *     A future design could snapshot the entire catalog contents on
 *     every version bump into a `pricing_catalog_history` collection
 *     and store the history row's `_id` on the Order. That is a
 *     heavier design and unnecessary today:
 *
 *       1. The Order's own `items` array already carries the exact
 *          prices that were charged. The version number is a
 *          REFERENCE for support, not a source of truth.
 *
 *       2. If we ever need to reconstruct "what did the catalog look
 *          like at version 3?", we can add the history collection
 *          then — the wire contract only promises an integer
 *          version number exists. The storage strategy for history
 *          is deferred.
 *
 *   WIRE CONTRACT
 *
 *     `Order.pricingCatalogVersion: number | null` is added to the
 *     `Order` interface in `@businessplus/shared-types`. It travels
 *     through `toOrderView` in `payment.service.ts` verbatim, so the
 *     frontend's Order History list can render a receipt line like
 *     "Prices v3 · activated 15 Oct 2026" once it chooses to.
 *
 * ═════════════════════════════════════════════════════════════════════
 * `paypalOrderId` — ONE FIELD, TWO PAYPAL RESOURCES
 * ═════════════════════════════════════════════════════════════════════
 *
 *   PayPal's own API distinguishes between:
 *
 *     - ORDERS       — one-time captures. Used for credit packs and
 *                      (Phase 11) direct job payments.
 *     - SUBSCRIPTIONS — recurring billing with its own approval flow.
 *                      Used for provider tier subscriptions.
 *
 *   The wire contract (`@businessplus/shared-types/payment.ts`)
 *   declares ONE field — `paypalOrderId: string | null` — for both,
 *   because from our persistence layer's perspective they occupy the
 *   same slot: "the PayPal-side identifier of the payment intent".
 *
 *   This model honors that decision. The semantic difference is
 *   captured by `kind`, not by field name. Consumers must not assume
 *   `paypalOrderId` is always a capture-able order ID — see the field
 *   JSDoc below.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY ORDER ITEMS ARE EMBEDDED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Every Order has one or more line items. The relationship is
 *   one-to-few (a credit pack is one item; a future bundle could be
 *   several), never one-to-many. Embedding:
 *
 *     - Makes the whole Order readable in one query — no join.
 *     - Keeps the total denormalized on the parent (`Order.total`)
 *       with the items as the authoritative breakdown.
 *     - Matches the wire contract, where `items` is a nested array
 *       on `Order`, not a top-level resource.
 *
 *   Order items are value objects, NOT entities: they carry a
 *   synthetic `id` (same `ObjectId().toString()` default as
 *   `QuoteRequest.items[].id`) so the wire contract's `id` field is
 *   populated, but nothing joins to that id. If a future feature ever
 *   needs cross-collection references to individual line items, this
 *   is the file to revisit.
 *
 * ═════════════════════════════════════════════════════════════════════
 * IDEMPOTENCY — TWO LAYERS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Layer 1 — Creation idempotency. The service layer generates a
 *             nonce-based idempotency key per checkout attempt; a
 *             caller retry with the same key returns the existing
 *             Order rather than creating a second one. This mirrors
 *             the pattern used by `subscription.service.grantCredits`.
 *
 *   Layer 2 — PayPal-side uniqueness. When PayPal returns its
 *             identifier for the payment intent (after order creation
 *             or subscription activation), the service writes it to
 *             `paypalOrderId`. A PARTIAL UNIQUE index on that field
 *             ensures no two Order rows ever reference the same
 *             PayPal resource. The partial filter excludes null
 *             (pending Orders that have not yet been acknowledged by
 *             PayPal), so multiple pending rows coexist freely.
 *
 *   Both layers are needed. Layer 1 handles the customer-facing retry
 *   (double-click on "Buy credits"). Layer 2 handles the systemic
 *   case (a webhook arrives for an order we already fulfilled — the
 *   webhook processor must correlate it back to ONE Order, not
 *   create a duplicate).
 *
 * ═════════════════════════════════════════════════════════════════════
 * RELATED MODELS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Phase 10 also ships:
 *
 *     - `PaymentTransaction.model.ts` — one row per PayPal API call
 *       made on behalf of an Order. Captures BOTH successful captures
 *       and failures, so the audit log is complete. `Order` answers
 *       "did this succeed?"; `PaymentTransaction` answers "what did
 *       PayPal say, exactly, and when?".
 *
 *     - `WebhookEvent.model.ts` — one row per raw webhook delivered
 *       by PayPal. Stored verbatim, then processed asynchronously.
 *       Webhooks are the source of truth for payment state changes;
 *       we never assume a payment succeeded without seeing the event.
 *
 *   The three collections form the payment audit trail. Reads for the
 *   user-facing UI hit `orders` alone; forensic reads join all three.
 *
 * ═════════════════════════════════════════════════════════════════════
 * MONEY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `total` and each `items[].{unitPrice, subtotal}` use the shared
 *   `moneySchema` — integer minor units + ISO currency code. The
 *   `Order.total.amountMinor` MUST equal the sum of
 *   `items[].subtotal.amountMinor` — enforced in the service layer,
 *   not here, because a schema-level validator could not read the
 *   full array consistently under a concurrent update.
 *
 *   All amounts on a single Order use the SAME currency. The wire
 *   contract allows mixed-currency items in principle, but PayPal's
 *   checkout flow does not support mixed-currency carts. The service
 *   rejects such Orders before insert; this model stores what it is
 *   given.
 *
 * ═════════════════════════════════════════════════════════════════════
 * INDEXES
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - { userId: 1, createdAt: -1 }
 *       "Show me my orders, newest first" — the customer/provider
 *       dashboard's primary query. Prefix covers `userId` alone.
 *
 *   - { paypalOrderId: 1 } unique partial (filter `$type: 'string'`)
 *       One Order per PayPal resource. See "IDEMPOTENCY — LAYER 2".
 *       Partial so pending Orders (paypalOrderId null) do not
 *       participate in the constraint.
 *
 *   - { status: 1, createdAt: 1 }
 *       Reconciliation sweep: "find all pending Orders older than N
 *       hours, cancel them" and "find all paid Orders where
 *       fulfillment has not run, retry". Oldest-first because stale
 *       rows are the ones that need action.
 *
 *   - { kind: 1, status: 1, createdAt: -1 }
 *       Admin reporting: "how many subscription purchases succeeded
 *       this week?" Grouped by kind then status.
 *
 *   NO INDEX on `pricingCatalogVersion`. It is a read-and-display
 *   field, never a query filter. Support queries find the Order by
 *   `_id` or `userId`, then read the version as a side field.
 *
 *   With autoIndex: false in production, indexes are built by the
 *   seed / migration scripts. Do NOT add ad-hoc `.createIndexes()`
 *   calls at module load.
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose
 *   import; named `models` export is type-only in Mongoose 8.
 */

import mongoose, {
  model,
  Schema,
  Types,
  type HydratedDocument,
  type Model,
} from 'mongoose';

import { moneySchema, type MoneySubdoc } from './money.schema';

import type { OrderKind, OrderStatus } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Enumerations
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The three product flavors an Order can represent. Mirrors
 * `OrderKind` from the payment contract; the `satisfies` guard makes
 * drift a compile error.
 *
 *   - `subscription`     — provider buys a tier plan (recurring).
 *   - `credit_purchase`  — provider buys a credit pack (one-time).
 *   - `job_payment`      — customer pays a provider directly for a
 *                          job (Phase 11; the Order row exists now
 *                          so the enum is stable, but no flow
 *                          creates one yet).
 */
const ORDER_KINDS = [
  'subscription',
  'credit_purchase',
  'job_payment',
] as const satisfies readonly OrderKind[];

/**
 * The six lifecycle states. See the file header ("WHY A LINEAR STATE
 * MACHINE") for the rationale on each and on why a boolean would be
 * insufficient.
 *
 * Transition rules (enforced in the SERVICE layer, not here — same
 * discipline as `LeadAssignment.state` and `Quotation.status`):
 *
 *   pending    → paid | failed | cancelled
 *   paid       → fulfilled | failed | refunded
 *   fulfilled  → refunded
 *   failed     → []        (terminal; user must create a new Order)
 *   cancelled  → []        (terminal)
 *   refunded   → []        (terminal)
 */
const ORDER_STATUSES = [
  'pending',
  'paid',
  'fulfilled',
  'failed',
  'cancelled',
  'refunded',
] as const satisfies readonly OrderStatus[];

/**
 * The payment gateways the platform supports. Declared as a closed
 * union because the contract types it as `'paypal'` today — if a
 * second gateway lands (Stripe, Adyen), extend both this array and
 * the contract, and the `satisfies` guard catches any place that
 * branches on the old single-member union.
 */
const PAYMENT_PROVIDERS = ['paypal'] as const;

type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

// ─────────────────────────────────────────────────────────────────────────────
// Sub-schema: OrderItem
//
// A value object — `_id: false` at the schema level, but with an
// explicit `id: String` field generated by the service or by the
// default below. The wire contract declares `OrderItem.id: string`,
// so the storage must carry one; it is not a Mongo `_id` and nothing
// joins against it. Same pattern as `QuoteRequest.items[].id`.
// ─────────────────────────────────────────────────────────────────────────────

export interface OrderItemSubdoc {
  /**
   * Synthetic identifier for this line item. Populated by the default
   * if the service does not supply one. Not an `_id`; not a FK
   * target. Present only to satisfy the wire contract.
   */
  readonly id: string;

  /** Human-readable line description, e.g. "10-credit pack". */
  readonly description: string;

  /** Quantity, a positive integer. Always 1 in Phase 10. */
  readonly quantity: number;

  /**
   * Per-unit price. Integer minor units + ISO code. The currency of
   * this item MUST match every other item on the Order and the
   * Order's `total` — enforced in the service.
   */
  readonly unitPrice: MoneySubdoc;

  /**
   * `quantity * unitPrice`. Stored rather than computed so a currency
   * or pricing-rule change does not retroactively alter historical
   * line totals.
   */
  readonly subtotal: MoneySubdoc;

  /**
   * What the item references. Used at fulfillment time to know what
   * side effect to apply:
   *
   *   - subscription   → 'subscription_tier' + tier name (pending)
   *   - credit_purchase → 'credit_pack' + pack-size descriptor
   *   - job_payment    → 'quotation' + quotationId
   *
   * Both fields are free-form strings; the service interprets them.
   * Null when the item is purely descriptive (no fulfillment target).
   */
  readonly referenceType: string | null;
  readonly referenceId: string | null;
}

const orderItemSchema = new Schema<OrderItemSubdoc>(
  {
    id: {
      type: String,
      required: true,
      default: () => new Types.ObjectId().toString(),
    },
    description: {
      type: String,
      required: true,
      trim: true,
      minlength: [1, 'description cannot be empty'],
      maxlength: [200, 'description must be at most 200 characters'],
    },
    quantity: {
      type: Number,
      required: true,
      min: [1, 'quantity must be >= 1'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'quantity must be an integer',
      },
    },
    unitPrice: {
      type: moneySchema,
      required: true,
    },
    subtotal: {
      type: moneySchema,
      required: true,
    },
    referenceType: {
      type: String,
      default: null,
      trim: true,
      maxlength: 60,
    },
    referenceId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 120,
    },
  },
  { _id: false },
);

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface OrderSchema {
  /** MongoDB primary key. Serialized to Order.id via the id virtual. */
  _id: Types.ObjectId;

  /**
   * Who is paying. Null for guest checkout (a job payment from a
   * customer who never registered). When null, `guestEmail` MUST be
   * set — the service enforces the invariant before insert.
   */
  userId: Types.ObjectId | null;

  /**
   * Guest email, captured when `userId` is null so a receipt can be
   * sent and reconciliation is possible. Not lowercased at the schema
   * level — the service normalizes on insert using the same rule as
   * `User.email`.
   */
  guestEmail: string | null;

  /** What the order is for. See the `ORDER_KINDS` doc block. */
  kind: OrderKind;

  /** Current lifecycle state. See the `ORDER_STATUSES` doc block. */
  status: OrderStatus;

  /**
   * Line items. At least one; the service rejects an empty array
   * before insert. Each item carries its own currency; the service
   * enforces that all items share one currency and that the sum of
   * subtotals equals `total`.
   */
  items: OrderItemSubdoc[];

  /**
   * Order total, denormalized from `items[].subtotal` for fast reads
   * and for the single-amount check at capture time. Must match the
   * sum of subtotals — enforced in the service.
   */
  total: MoneySubdoc;

  /**
   * Which gateway handled this Order. Only `'paypal'` in Phase 10;
   * the union is declared for future expansion.
   */
  paymentProvider: PaymentProvider;

  /**
   * PayPal's own identifier for the payment intent.
   *
   *   - For `kind: 'credit_purchase'` and `kind: 'job_payment'`, this
   *     is a PayPal ORDER ID.
   *   - For `kind: 'subscription'`, this is a PayPal SUBSCRIPTION ID.
   *
   * The two are conceptually the same slot ("the PayPal-side resource
   * this Order tracks"), which is why the contract unifies them under
   * one field. Consumers must NOT assume order-capture semantics on
   * a subscription row — see the file header.
   *
   * Null while the Order is `pending` and PayPal has not yet returned
   * the resource. Populated by the service when PayPal acknowledges.
   */
  paypalOrderId: string | null;

  /**
   * The outcome of fulfillment. For a subscription Order, the
   * `Subscription._id`. For a credit purchase, the `CreditWallet._id`
   * (the wallet that was credited). For a job payment, the
   * `Quotation._id` (Phase 11). Null until `status: 'fulfilled'`.
   */
  fulfillmentReferenceId: Types.ObjectId | null;

  /**
   * The version of the pricing catalog against which this Order was
   * priced. Copied from `PricingCatalog.version` at checkout time.
   *
   * See "PRICING SNAPSHOT" in the file header for the full rationale.
   * In short: prices are mutable data, an Order's price is immutable
   * history, and this integer is the reference that lets support
   * prove which price book applied when.
   *
   * `null` for:
   *   - Legacy Orders created before this field existed.
   *   - Future `kind: 'job_payment'` Orders, which are priced by the
   *     accepted quotation, not by the pricing catalog.
   *
   * A positive integer for every `credit_purchase` and `subscription`
   * Order created after the pricing-catalog slice shipped.
   */
  pricingCatalogVersion: number | null;

  /**
   * Timestamps of the meaningful lifecycle events. Each is null until
   * the corresponding transition occurs.
   *
   *   - paidAt      — set when the PayPal capture / subscription
   *                   activation is confirmed.
   *   - fulfilledAt — set when our side effects have run.
   *   - refundedAt  — set when the money is returned.
   *
   * Stored explicitly (rather than relying on `updatedAt`) so a
   * forensic query like "how long between paid and fulfilled on
   * average?" is a single index scan, not a reconstruction from an
   * audit trail.
   */
  paidAt: Date | null;
  fulfilledAt: Date | null;
  refundedAt: Date | null;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type OrderDocument = HydratedDocument<OrderSchema>;
export type OrderModel = Model<OrderSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const orderSchema = new Schema<OrderSchema>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    guestEmail: {
      type: String,
      default: null,
      trim: true,
      minlength: [3, 'guestEmail must be at least 3 characters'],
      maxlength: [254, 'guestEmail must be at most 254 characters'],
    },
    kind: {
      type: String,
      required: true,
      enum: {
        values: [...ORDER_KINDS],
        message: 'kind must be one of: {VALUES}',
      },
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: [...ORDER_STATUSES],
        message: 'status must be one of: {VALUES}',
      },
      default: 'pending',
    },
    items: {
      type: [orderItemSchema],
      required: true,
      default: [],
      validate: {
        validator: (arr: unknown[]): boolean => arr.length > 0,
        message: 'items must contain at least one entry',
      },
    },
    total: {
      type: moneySchema,
      required: true,
    },
    paymentProvider: {
      type: String,
      required: true,
      enum: {
        values: [...PAYMENT_PROVIDERS],
        message: 'paymentProvider must be one of: {VALUES}',
      },
      default: 'paypal',
    },
    paypalOrderId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 120,
    },
    fulfillmentReferenceId: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    pricingCatalogVersion: {
      type: Number,
      default: null,
      // Positive integer when present. The default `null` covers
      // legacy Orders (pre-slice) and future job payments (priced by
      // quotation, not by the catalog). See "PRICING SNAPSHOT" in
      // the file header.
      min: [1, 'pricingCatalogVersion must be >= 1 when set'],
      validate: {
        validator: (v: number | null): boolean =>
          v === null || Number.isInteger(v),
        message: 'pricingCatalogVersion must be an integer or null',
      },
    },
    paidAt: {
      type: Date,
      default: null,
    },
    fulfilledAt: {
      type: Date,
      default: null,
    },
    refundedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'orders',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

// Provider/customer dashboard: "show me my orders, newest first".
// Prefix covers `userId` alone, so no separate single-field index.
orderSchema.index(
  { userId: 1, createdAt: -1 },
  { name: 'user_recent' },
);

// One Order per PayPal resource. Partial — see "IDEMPOTENCY — LAYER 2"
// in the file header. Filter on `$type: 'string'` excludes the pending
// rows (paypalOrderId null) so multiple in-flight checkouts coexist.
orderSchema.index(
  { paypalOrderId: 1 },
  {
    unique: true,
    name: 'paypal_order_unique',
    partialFilterExpression: { paypalOrderId: { $type: 'string' } },
  },
);

// Reconciliation sweep: "pending Orders older than N hours" and
// "paid Orders whose fulfillment did not run". Oldest-first because
// stale rows are the ones needing action.
orderSchema.index(
  { status: 1, createdAt: 1 },
  { name: 'status_oldest' },
);

// Admin reporting: "how many subscription purchases succeeded this
// week?". Prefix covers `kind` alone and `kind + status` in addition
// to the full compound.
orderSchema.index(
  { kind: 1, status: 1, createdAt: -1 },
  { name: 'kind_status_recent' },
);

// NO index on `pricingCatalogVersion` — it is a read-and-display
// field, never a query filter. See the file header's "INDEXES"
// section for the full rationale.

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const Order: OrderModel =
  (mongoose.models.Order as OrderModel | undefined) ??
  model<OrderSchema>('Order', orderSchema);