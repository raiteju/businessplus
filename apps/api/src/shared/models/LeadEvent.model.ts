/**
 * @businessplus/api — LeadEvent model
 *
 * Mongoose schema and model for the `lead_events` collection. One
 * document per lead-state transition. Together, the events for a
 * `LeadAssignment` reconstruct its entire lifecycle — this is the
 * audit trail that powers funnel analytics and dispute resolution.
 *
 * WHY A SEPARATE COLLECTION (NOT AN EMBEDDED `events[]` ARRAY)
 *
 *   An embedded array on `LeadAssignment` was rejected because:
 *
 *     1. Unbounded growth. A single lead can transition many times
 *        (assigned → notified → viewed → quoted → shortlisted → won).
 *        Embedding these on the parent risks blowing the 16MB document
 *        cap in pathological cases and forces every read of the parent
 *        to pay for the audit history it does not need.
 *
 *     2. Append-only semantics. Events are immutable — no update, no
 *        delete, ever. A separate collection lets us enforce that with
 *        `strict: 'throw'` and a write-only repository; embedding
 *        invites accidental `$set` on array positions.
 *
 *     3. Cross-cutting queries. "How many leads were declined platform-
 *        wide this week?" is an event query, not a lead query. Flat
 *        rows index cleanly on `{ actorType, toState, createdAt }`;
 *        embedded events cannot be indexed that way.
 *
 *     4. Retention. Audit logs may eventually move to cheaper storage
 *        or a shorter retention policy than the parent leads. Separate
 *        collections make that a lifecycle decision, not a schema
 *        migration.
 *
 *   The cost: reconstructing a lead's history is a `find({ leadAssignmentId })`
 *   sorted by `createdAt`. That is exactly the `lead_recent` index
 *   below — a covering index scan.
 *
 * IMMUTABILITY
 *
 *   The schema has no `updatedAt` (only `createdAt`) and the collection
 *   is append-only by contract. There is no application path that
 *   updates or deletes a `LeadEvent`. If a lead's history must be
 *   corrected, append a compensating event — never rewrite history.
 *   This mirrors the ModerationLog pattern from Phase 6.
 *
 * STATE ENUM LINKAGE
 *
 *   `fromState` and `toState` are validated against the same
 *   `LEAD_STATES` set used by `LeadAssignment.model.ts`, but the
 *   array is redeclared here rather than imported. Two reasons:
 *
 *     1. Import cycles. `LeadAssignment.model.ts` will eventually
 *        import from this file (for type helpers); importing the
 *        array back would create a cycle.
 *     2. The `satisfies readonly LeadState[]` guard means drift is
 *        impossible — if the contract union changes, BOTH files
 *        fail to compile until updated. The redeclaration is
 *        compile-time-safe, not runtime-risky.
 *
 * INDEXES
 *
 *   - { leadAssignmentId, createdAt: 1 } -> lead timeline.
 *       The canonical "show me everything that happened to this
 *       lead" query. Ascending because history reads top-down.
 *
 *   - { quoteRequestId, createdAt: 1 } -> request timeline.
 *       "All activity across all items on this quote request" for
 *       the admin inspector and dispute investigation.
 *
 *   - { actorType, toState, createdAt: -1 } -> funnel analytics.
 *       "How many leads transitioned to `won` this week?" and similar
 *       ops questions. Compound prefix covers `actorType` alone.
 *
 *   - { providerId, createdAt: -1 } -> provider activity feed.
 *       Optional but cheap: "when did this provider last view a lead?"
 *       for the freshness score in the matching engine (Phase 7
 *       File 4) — though that score currently reads from
 *       `LeadAssignment.closedAt`, this index future-proofs the
 *       event-based variant.
 *
 *   With autoIndex: false in production (see User.model.ts), indexes
 *   are built by the seed / migration scripts.
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose import;
 *   named `models` export is type-only in Mongoose 8.
 */

import type { LeadState } from '@businessplus/shared-types';

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

// ─────────────────────────────────────────────────────────────────────────────
// State enum — compiler-linked to LeadState (mirrors LeadAssignment.model.ts)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The exhaustive list of `LeadState` members. Duplicated from
 * `LeadAssignment.model.ts` deliberately — see the "STATE ENUM LINKAGE"
 * note in the file header. The `satisfies` guard makes drift a compile
 * error, not a runtime hazard.
 */
const LEAD_STATES = [
  'assigned',
  'notified',
  'viewed',
  'quoted',
  'shortlisted',
  'won',
  'lost',
  'expired',
  'declined',
] as const satisfies readonly LeadState[];

// ─────────────────────────────────────────────────────────────────────────────
// Actor enum
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Who triggered a transition. `system` covers automated transitions
 * (matching engine, expiry sweep); the other values identify the
 * human actor's role so analytics can filter by audience without
 * joining `User`.
 */
const ACTOR_TYPES = ['system', 'provider', 'customer', 'admin'] as const;

type ActorType = (typeof ACTOR_TYPES)[number];

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface LeadEventSchema {
  /** MongoDB primary key. Serialized to LeadEvent.id via the id virtual. */
  _id: Types.ObjectId;

  /**
   * The assignment this event belongs to. Every event is scoped to a
   * single (quoteRequest, item, provider) triple via its parent.
   */
  leadAssignmentId: Types.ObjectId;

  /**
   * Denormalized from the parent assignment. Kept on the event so the
   * request-timeline index (see file header) can serve its query
   * without a join, and so the audit log remains interpretable even
   * if the parent row is ever hard-deleted (which the contract
   * forbids, but defense-in-depth).
   */
  quoteRequestId: Types.ObjectId;

  /** Denormalized from the parent assignment. Same rationale. */
  itemId: Types.ObjectId;

  /** Denormalized from the parent assignment. Same rationale. */
  providerId: Types.ObjectId;

  /** State the lead was in before the transition. */
  fromState: LeadState;

  /** State the lead moved to. */
  toState: LeadState;

  /**
   * The user ID that triggered the transition. Null when
   * `actorType` is `system` — automated transitions have no human actor.
   */
  actorId: Types.ObjectId | null;

  /**
   * The role of the actor. `system` for automated transitions, otherwise
   * the actor's role at the time of the transition. Stored rather than
   * derived so the audit survives a role change on the user record.
   */
  actorType: ActorType;

  /**
   * Free-form metadata about the transition — a decline reason, an
   * expiry cause, a manual-override note. Typed as `Mixed` because
   * the shape varies per `toState`; consumers narrow at the call site.
   */
  metadata: Record<string, unknown>;

  /** Auto-populated by Mongoose `timestamps: true`. Immutable by contract. */
  createdAt: Date;
}

export type LeadEventDocument = HydratedDocument<LeadEventSchema>;
export type LeadEventModel = Model<LeadEventSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const leadEventSchema = new Schema<LeadEventSchema>(
  {
    leadAssignmentId: {
      type: Schema.Types.ObjectId,
      ref: 'LeadAssignment',
      required: [true, 'leadAssignmentId is required'],
    },
    quoteRequestId: {
      type: Schema.Types.ObjectId,
      ref: 'QuoteRequest',
      required: [true, 'quoteRequestId is required'],
    },
    itemId: {
      type: Schema.Types.ObjectId,
      required: [true, 'itemId is required'],
    },
    providerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'providerId is required'],
    },
    fromState: {
      type: String,
      required: [true, 'fromState is required'],
      enum: {
        values: LEAD_STATES,
        message: 'fromState must be one of: {VALUES}',
      },
    },
    toState: {
      type: String,
      required: [true, 'toState is required'],
      enum: {
        values: LEAD_STATES,
        message: 'toState must be one of: {VALUES}',
      },
    },
    actorId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    actorType: {
      type: String,
      required: [true, 'actorType is required'],
      enum: {
        values: ACTOR_TYPES,
        message: 'actorType must be one of: {VALUES}',
      },
    },
    metadata: {
      type: Schema.Types.Mixed,
      required: true,
      default: () => ({}),
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
    collection: 'lead_events',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

// Lead timeline: the canonical "everything that happened to this lead"
// read. Ascending so the UI renders top-down without a client-side sort.
leadEventSchema.index(
  { leadAssignmentId: 1, createdAt: 1 },
  { name: 'lead_recent' },
);

// Request timeline: all activity across all items on one quote request.
// Feeds the admin matching inspector and dispute investigations.
leadEventSchema.index(
  { quoteRequestId: 1, createdAt: 1 },
  { name: 'quote_request_timeline' },
);

// Funnel analytics: "how many leads moved to state X this week, from
// actor Y?". Compound prefix covers `actorType` alone.
leadEventSchema.index(
  { actorType: 1, toState: 1, createdAt: -1 },
  { name: 'actor_state_recent' },
);

// Provider activity feed: "when did this provider last view a lead?".
// Newest-first because the caller cares about recency, not history.
leadEventSchema.index(
  { providerId: 1, createdAt: -1 },
  { name: 'provider_activity_recent' },
);

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const LeadEvent: LeadEventModel =
  (mongoose.models.LeadEvent as LeadEventModel | undefined) ??
  model<LeadEventSchema>('LeadEvent', leadEventSchema);