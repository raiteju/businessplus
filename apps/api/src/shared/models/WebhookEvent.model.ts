/**
 * @businessplus/api — WebhookEvent model
 *
 * Mongoose schema and model for the `webhook_events` collection. One
 * document per raw webhook delivered by PayPal — stored verbatim,
 * then processed asynchronously.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY WEBHOOKS ARE THE SOURCE OF TRUTH
 * ═════════════════════════════════════════════════════════════════════
 *
 *   A checkout flow has two independent signal paths:
 *
 *     1. SYNCHRONOUS — the user returns to our `return_url` after
 *        approving on PayPal, and we call PayPal to confirm the
 *        payment. Fast, but fragile: the user might close the tab,
 *        lose connectivity, or PayPal's return_url itself might time
 *        out.
 *
 *     2. ASYNCHRONOUS — PayPal sends a webhook to our endpoint
 *        regardless of whether the user returned. Reliable, but
 *        eventually consistent (can take seconds to minutes).
 *
 *   We treat the WEBHOOK as authoritative. The synchronous path is a
 *   UI optimization — it lets the frontend show "Payment received!"
 *   immediately — but fulfillment (granting credits, activating a
 *   subscription) is driven exclusively by the webhook handler. If
 *   the two ever disagree, the webhook wins.
 *
 *   Consequence: every webhook must be durably recorded BEFORE any
 *   processing runs, so a crash mid-handler cannot lose the event.
 *   The row is the receipt; the handler can always be replayed from
 *   the row.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A SEPARATE COLLECTION (NOT EMBEDDED ON Order)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   1. Webhooks may arrive BEFORE we have a matching Order. PayPal can
 *      send an event that references a resource our system has not yet
 *      reconciled. The event must be stored somewhere — it cannot wait
 *      for the Order to exist.
 *
 *   2. Webhooks may arrive with NO matching Order at all. A test event
 *      from the PayPal dashboard, a webhook for a payment made outside
 *      our integration, a malformed payload — all must be recorded for
 *      support and reconciliation.
 *
 *   3. Webhooks may arrive DUPLICATED. PayPal retries delivery on
 *      non-2xx responses. The unique index on `paypalEventId` makes
 *      "have we seen this event?" a single indexed probe; embedding
 *      would require application-level dedupe.
 *
 *   4. Webhook analytics is a distinct query pattern. "How many
 *      webhooks did we fail to process this week?" is an event query,
 *      not an Order query. Flat rows index cleanly.
 *
 *   The FK direction is soft: `relatedOrderId` / `relatedSubscriptionId`
 *   are populated by the handler AFTER successfully correlating an
 *   event to a resource. They start null. A webhook that never
 *   correlates (test event, unrecognized resource) keeps both nulls
 *   forever — that is a valid final state, not an error.
 *
 * ═════════════════════════════════════════════════════════════════════
 * MUTATION SEMANTICS — PAYLOAD IMMUTABLE, PROCESSING FIELDS MUTABLE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   IMMUTABLE after insert:
 *
 *     - `paypalEventId`   — PayPal's event ID.
 *     - `eventType`       — PayPal's event type string.
 *     - `payload`         — the raw webhook body, verbatim. Never
 *                           modified, even if our parser disagreed
 *                           with it. The payload is the evidence.
 *     - `receivedAt`      — when the HTTP request landed. Fixed.
 *
 *   MUTABLE by the handler:
 *
 *     - `processed`       — set to true on successful processing.
 *     - `processedAt`     — set to the transition timestamp.
 *     - `processingError` — set on failure; cleared on retry success.
 *     - `relatedOrderId`  — set once correlation succeeds.
 *     - `relatedSubscriptionId` — same.
 *
 *   A reconciliation sweep can identify unprocessed events (or
 *   previously-failed events) and re-run the handler. The handler must
 *   be IDEMPOTENT — a webhook whose fulfillment already ran must not
 *   double-fire side effects. The idempotency keys inside
 *   `grantCredits` and `createSubscription` are the enforcement
 *   mechanism.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY `paypalEventId` IS UNIQUE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   PayPal guarantees that its event IDs are globally unique across
 *   the entire PayPal system. That makes them the perfect natural key
 *   for deduplication. When the same event arrives twice:
 *
 *     1. The first request inserts a row successfully.
 *     2. The second request attempts an insert, hits E11000 on
 *        `paypalEventId`, and the service catches it — returning the
 *        existing row rather than throwing.
 *
 *   This is the same pattern as `CreditLedger.idempotencyKey` and
 *   `PaymentTransaction.idempotencyKey`. The unique index is the
 *   atomic arbiter; the application-level pre-check is a performance
 *   optimization.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY `eventType` IS A FREE-FORM STRING (NOT AN ENUM)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   PayPal sends ~100 distinct event types across all products
 *   (`PAYMENT.CAPTURE.COMPLETED`, `BILLING.SUBSCRIPTION.ACTIVATED`,
 *   `PAYMENT.CAPTURE.REFUNDED`, ...). New types are added by PayPal
 *   without notice.
 *
 *   Modeling them as a closed union would mean a schema migration
 *   every time PayPal adds a type — and worse, a webhook for an
 *   unrecognized type would be REJECTED at the schema layer, breaking
 *   the whole "webhooks are the source of truth" guarantee.
 *
 *   Instead, `eventType` is a free-form string. The handler
 *   dispatches on the value using a `switch` with a `default` branch
 *   that logs (and marks `processed: true` with a null-op) any
 *   unrecognized type. New types are handled additively — extend the
 *   switch, ship a deploy, done.
 *
 * ═════════════════════════════════════════════════════════════════════
 * INDEXES
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - { paypalEventId: 1 } unique
 *       The deduplication guard. See "WHY `paypalEventId` IS UNIQUE".
 *
 *   - { processed: 1, receivedAt: 1 }
 *       Replay sweep: "find all unprocessed events, oldest first".
 *       Oldest-first because stale events are the ones needing action.
 *
 *   - { relatedOrderId: 1, receivedAt: -1 }
 *       Support lookup: "show me every webhook that touched this
 *       Order". Partial — the field is null until correlation
 *       succeeds, and null rows do not belong in a per-Order listing.
 *
 *   - { relatedSubscriptionId: 1, receivedAt: -1 }
 *       Same, per Subscription.
 *
 *   - { processingError: 1, receivedAt: -1 } partial (filter
 *     `$type: 'string'`)
 *       Alerting query: "show me recent webhooks that failed
 *       processing". Partial — the vast majority of rows have null
 *       here; the index should only cover the failing ones.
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

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface WebhookEventSchema {
  /** MongoDB primary key. Serialized to WebhookEvent.id. */
  _id: Types.ObjectId;

  /**
   * PayPal's event ID. Globally unique across PayPal's system.
   * Natural deduplication key — see "WHY `paypalEventId` IS UNIQUE".
   */
  paypalEventId: string;

  /**
   * PayPal's event type string, e.g. `PAYMENT.CAPTURE.COMPLETED`.
   * Free-form string (not an enum) — see the file header section
   * "WHY `eventType` IS A FREE-FORM STRING".
   */
  eventType: string;

  /**
   * The full raw webhook payload, stored verbatim. Never modified
   * after insert — the payload is the evidence.
   */
  payload: Record<string, unknown>;

  /**
   * The Order this event correlates to, if the handler resolved one.
   * Null until correlation succeeds, or forever for events that
   * reference a resource we do not track.
   *
   * Stored as ObjectId (not string) so a future join to `orders` via
   * `$lookup` is a straight equality — same discipline as every other
   * FK in the codebase. The service stringifies at the wire boundary.
   */
  relatedOrderId: Types.ObjectId | null;

  /**
   * The Subscription this event correlates to, if any. Populated for
   * `BILLING.SUBSCRIPTION.*` events once the subscription exists in
   * our system.
   */
  relatedSubscriptionId: Types.ObjectId | null;

  /**
   * Whether the handler has successfully processed this event. Set
   * to `true` at the end of a successful handler run; left `false` if
   * the handler crashed before completion, so a replay sweep picks
   * it up again.
   */
  processed: boolean;

  /**
   * When processing succeeded. Null while `processed: false`.
   */
  processedAt: Date | null;

  /**
   * If processing failed, the error message. Cleared on a successful
   * retry. Free-form string; not parsed programmatically.
   */
  processingError: string | null;

  /**
   * When the HTTP request landed. Set by the controller from
   * `new Date()` at the top of the handler — NOT by Mongoose. This
   * differs from `createdAt` (which Mongoose sets at insert) by the
   * handler's pre-insert latency, which for a well-designed webhook
   * endpoint is sub-millisecond. `receivedAt` is the honest request
   * arrival time for latency analytics.
   */
  receivedAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type WebhookEventDocument = HydratedDocument<WebhookEventSchema>;
export type WebhookEventModel = Model<WebhookEventSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const webhookEventSchema = new Schema<WebhookEventSchema>(
  {
    paypalEventId: {
      type: String,
      required: [true, 'paypalEventId is required'],
      trim: true,
      minlength: [1, 'paypalEventId cannot be empty'],
      maxlength: 120,
    },
    eventType: {
      type: String,
      required: [true, 'eventType is required'],
      trim: true,
      minlength: [1, 'eventType cannot be empty'],
      maxlength: 120,
    },
    payload: {
      type: Schema.Types.Mixed,
      required: true,
      // No default — a webhook event with an empty payload is a
      // data-integrity anomaly worth failing loudly on. The service
      // always provides the raw body it received.
    },
    relatedOrderId: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      default: null,
    },
    relatedSubscriptionId: {
      type: Schema.Types.ObjectId,
      ref: 'Subscription',
      default: null,
    },
    processed: {
      type: Boolean,
      required: true,
      default: false,
    },
    processedAt: {
      type: Date,
      default: null,
    },
    processingError: {
      type: String,
      default: null,
      trim: true,
      maxlength: 1000,
    },
    receivedAt: {
      type: Date,
      required: [true, 'receivedAt is required'],
      // No default — the controller sets this explicitly from the
      // moment the request arrived. A missing value means the
      // caller forgot to pass it, which is a bug worth surfacing.
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'webhook_events',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

// The deduplication guard. PayPal retries webhook delivery on non-2xx
// responses (and occasionally without cause). The unique index makes
// "have we seen this event?" a single indexed probe. See
// "WHY `paypalEventId` IS UNIQUE" in the file header.
webhookEventSchema.index(
  { paypalEventId: 1 },
  { unique: true, name: 'paypal_event_unique' },
);

// Replay sweep: "find all unprocessed events, oldest first". Prefix
// covers `processed` alone; the compound serves the sorted retrieval.
webhookEventSchema.index(
  { processed: 1, receivedAt: 1 },
  { name: 'unprocessed_oldest' },
);

// Support lookup: "every webhook that touched this Order". Partial —
// null rows (uncorrelated events) are not a per-Order concern.
webhookEventSchema.index(
  { relatedOrderId: 1, receivedAt: -1 },
  {
    name: 'order_events_recent',
    partialFilterExpression: { relatedOrderId: { $type: 'objectId' } },
  },
);

// Same, per Subscription.
webhookEventSchema.index(
  { relatedSubscriptionId: 1, receivedAt: -1 },
  {
    name: 'subscription_events_recent',
    partialFilterExpression: {
      relatedSubscriptionId: { $type: 'objectId' },
    },
  },
);

// Alerting query: "recent webhooks that failed processing". Partial
// — the vast majority of rows never have an error, so the index
// should only carry the failing ones. Keeps the index small.
webhookEventSchema.index(
  { processingError: 1, receivedAt: -1 },
  {
    name: 'recent_failures',
    partialFilterExpression: { processingError: { $type: 'string' } },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const WebhookEvent: WebhookEventModel =
  (mongoose.models.WebhookEvent as WebhookEventModel | undefined) ??
  model<WebhookEventSchema>('WebhookEvent', webhookEventSchema);