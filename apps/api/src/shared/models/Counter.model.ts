/**
 * @businessplus/api — Counter model
 *
 * Mongoose schema and model for the `counters` collection — a generic,
 * atomic sequence generator for human-readable identifiers.
 *
 * WHO USES THIS
 *
 *   - QuoteRequest.refNumber      (Phase 5) → REF-JB00001
 *   - Order.orderNumber           (Phase 10) → future
 *   - Subscription.invoiceNumber  (Phase 8)  → future
 *   - Any future "readable id" need
 *
 *   The counter is intentionally generic. Adding a new sequence means
 *   adding an entry to the `CounterKey` union, not creating a new
 *   model. This mirrors how Stripe, Shopify, and most commerce
 *   platforms structure their id generators.
 *
 * WHY MONGO AND NOT REDIS INCR
 *
 *   Redis INCR is faster and simpler, but it is the wrong tool for a
 *   sequence that must never skip, never rewind, and never reset:
 *
 *     - Upstash free tier can evict keys under memory pressure. A
 *       counter reset to 0 would produce duplicate `REF-JB00001`
 *       numbers, and the unique index on `refNumber` would then
 *       reject every subsequent insert — hard-down state.
 *     - TTL misconfiguration (a future developer adding a cache
 *       sweep) would have the same effect.
 *     - Redis is already load-bearing for caches and rate limits.
 *       Adding durability-critical state to it broadens the blast
 *       radius of a Redis incident to "we cannot create quote
 *       requests."
 *
 *   MongoDB guarantees that `findOneAndUpdate` with `$inc` is atomic
 *   per document. Under concurrent inserts, one wins the increment,
 *   the other reads the next value — no coordination needed, no
 *   duplicate sequences.
 *
 * THE DURABILITY TRADE-OFF
 *
 *   `$inc` is atomic but NOT transactional with the subsequent insert
 *   of the entity that consumes the id. If the process crashes between
 *   the counter increment and the QuoteRequest.insertOne, the sequence
 *   skips a number. That is ACCEPTABLE — a gap in `REF-JB00007` is
 *   cosmetic, not a correctness violation. The alternative (a
 *   multi-document transaction) is not worth the latency and
 *   complexity to prevent gaps that no user will ever notice.
 *
 *   What IS unacceptable — a DUPLICATE number — is impossible because
 *   `$inc` never returns the same value twice.
 *
 * _ID IS A STRING, NOT AN OBJECTID
 *
 *   Each counter is identified by a human-readable key like
 *   `'quote_request_ref'`. Using a string `_id` means:
 *     - The document is self-describing in the Compass UI.
 *     - Callers don't need to pre-allocate ObjectIds for new sequences.
 *     - Adding a new sequence is a one-line enum extension.
 *
 *   Mongoose's default `_id: ObjectId` is overridden here with an
 *   explicit `{ type: String }` on `_id`. This is a deliberate
 *   deviation from every other model in the codebase — the counter
 *   collection is the one place where the identifier is the natural
 *   key, not a synthetic one.
 *
 * INDEXES
 *
 *   None declared. The `_id` index (implicit, unique) is exactly what
 *   `findOneAndUpdate({ _id: key })` uses. No additional index is
 *   needed or useful.
 *
 * With autoIndex: false in production, the implicit `_id` index is
 * created automatically by MongoDB on collection creation — no
 * `createIndexes()` call is required for this model.
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose import.
 */

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
} from 'mongoose';

// ─────────────────────────────────────────────────────────────────────────────
// Counter keys — the closed set of sequences the platform uses
//
// Adding a new sequence means extending this union. Doing so is a
// compile-time event: any code that exhaustively switches on
// CounterKey becomes a build error, which is exactly the reaction we
// want (someone has to decide where the new id is generated).
// ─────────────────────────────────────────────────────────────────────────────

export type CounterKey = 'quote_request_ref';

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
//
// Note: no `_id: Types.ObjectId` override here. The `_id` field is
// declared as `string` because this model uses natural keys — see file
// header.
// ─────────────────────────────────────────────────────────────────────────────

export interface CounterSchema {
  /** The sequence name — a CounterKey. */
  _id: string;

  /**
   * The last-issued sequence value. `0` means "nothing issued yet" —
   * the next call returns `1`.
   *
   * Always a non-negative integer. Monotonic, never decreases. Gaps
   * are possible (see file header) but rewinds are not.
   */
  seq: number;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type CounterDocument = HydratedDocument<CounterSchema>;
export type CounterModel = Model<CounterSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const counterSchema = new Schema<CounterSchema>(
  {
    _id: {
      type: String,
      required: true,
    },
    seq: {
      type: Number,
      required: true,
      default: 0,
      min: [0, 'seq must be >= 0'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'seq must be an integer',
      },
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'counters',
    toJSON: {
      virtuals: false, // The counter is internal; no `id` alias is useful.
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const Counter: CounterModel =
  (mongoose.models.Counter as CounterModel | undefined) ??
  model<CounterSchema>('Counter', counterSchema);