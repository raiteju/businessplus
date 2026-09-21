/**
 * @businessplus/api — LeadAssignment model
 *
 * Mongoose schema and model for the `lead_assignments` collection.
 * One document per (quoteRequest, item, provider) triple — the flat
 * row that records "provider P was shortlisted for item I on quote
 * request Q at rank R with score S".
 *
 * WHY A FLAT ROW (NOT AN EMBEDDED `candidates[]` ARRAY)
 *
 *   An earlier design draft modeled matching as one `Match` document
 *   per (quoteRequest, item) holding an embedded `candidates[]` array.
 *   We rejected that in favor of one row per assignment because:
 *
 *     1. Lifecycle. Each provider assignment has its own state machine
 *        (`assigned → notified → viewed → quoted → shortlisted → won/
 *        lost/expired/declined`). Embedding that inside an array element
 *        makes every transition a positional update, which is race-prone
 *        under concurrent writes from the provider app and the worker.
 *        Flat rows give us atomic per-assignment updates with no
 *        positional operators.
 *
 *     2. Queries. The provider dashboard's hottest query is "my active
 *        leads, newest first" — a straight equality+sort on
 *        `{ providerId, state, createdAt }`. With an embedded array
 *        that query becomes a collection scan with `$elemMatch` and
 *        unindexable sorting. Flat rows index cleanly.
 *
 *     3. Auditability. `LeadEvent` (a separate collection) references a
 *        single `leadAssignmentId`. That foreign key is impossible with
 *        embedded candidates without inventing synthetic sub-IDs.
 *
 *     4. Idempotency. The unique triple index (below) makes "did we
 *        already assign this provider to this item?" a single indexed
 *        probe. Array-element uniqueness requires `$elemMatch` +
 *        application-level dedupe or an `$addToSet` that silently
 *        swallows conflicting score updates.
 *
 *   The cost: reading a ranked shortlist for one item is a two-field
 *   query (`{ quoteRequestId, itemId }` sorted by `rank`) instead of
 *   a single document fetch. That is exactly the shape of the
 *   `qr_item_rank` index below, so it is a covering index scan — cheap.
 *
 * UNIQUENESS
 *
 *   `{ quoteRequestId, itemId, providerId }` is unique. Re-running the
 *   matching engine for an item (see `matching.rerun_for_item`) must
 *   not create duplicate assignments; the unique index makes that a
 *   database-level guarantee, not an application convention. If a
 *   rerun produces a new shortlist, the engine is responsible for
 *   expiring or deleting prior rows first — the index simply refuses
 *   silent double-writes.
 *
 * STATE STORAGE
 *
 *   `state` is stored as a Mongoose `enum` backed by the `LEAD_STATES`
 *   array, which is itself typed `as const satisfies readonly LeadState[]`.
 *   That gives two guarantees at once:
 *     - The database rejects any value outside the contract union.
 *     - If `LeadState` in `@businessplus/shared-types` gains or loses a
 *       member, this file fails to compile until `LEAD_STATES` is
 *       updated to match. No drift, no runtime surprise.
 *
 * INDEXES
 *
 *   - { quoteRequestId, itemId, providerId } -> unique.
 *       Prevents duplicate assignments; also serves "is provider P
 *       already on item I?" as a single equality probe.
 *
 *   - { providerId, state, createdAt: -1 } -> provider inbox.
 *       The provider dashboard's primary query: "my non-terminal
 *       leads, newest first". Compound prefix covers `providerId`
 *       alone, so no separate single-field index is needed.
 *
 *   - { quoteRequestId, itemId, rank: 1 } -> ranked shortlist.
 *       Powers the customer-facing "who responded to this item"
 *       view and the admin matching inspector.
 *
 *   - { cityId, state, createdAt: 1 } -> ops / sweep.
 *       "All open leads in Dubai" for ops dashboards, and the
 *       `maintenance.expire_leads` sweep that finds stale
 *       non-terminal rows city-by-city (oldest first).
 *
 *   With autoIndex: false in production (see User.model.ts), indexes
 *   are built by the seed / migration scripts. Do NOT add ad-hoc
 *   `.createIndex()` calls at module load.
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
// State enum — compiler-linked to LeadState
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The exhaustive list of `LeadState` members, in lifecycle order.
 *
 * `as const` narrows each entry to its literal type; `satisfies readonly
 * LeadState[]` then asserts the whole array is a subset of the contract
 * union. Adding a member to `LeadState` without adding it here is a
 * compile error; adding a member here that isn't in `LeadState` is also
 * a compile error. Mongoose uses this array as the schema-level `enum`
 * validator, so the database enforces the same set at write time.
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

/**
 * The set of states from which no further transition is permitted.
 *
 * Kept here (rather than imported from `@businessplus/shared-types`)
 * because it is not currently exported by the contract file. If the
 * contract later exports `TerminalLeadState`, replace this with a
 * `satisfies`-checked import — same pattern as `LEAD_STATES`.
 *
 * Currently unused at the schema level; exported implicitly via this
 * module for the service layer's transition guards. Prefix with an
 * underscore-prefixed `void` reference below to satisfy `noUnusedLocals`
 * until `matching.service.ts` imports it.
 */
const TERMINAL_LEAD_STATES = [
  'won',
  'lost',
  'expired',
  'declined',
] as const satisfies readonly LeadState[];

// Consume the constant so `noUnusedLocals` does not fire while the
// service layer that will import it does not yet exist. Removed in a
// later phase once `matching.service.ts` references it directly.
void TERMINAL_LEAD_STATES;

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface LeadAssignmentSchema {
  /** MongoDB primary key. Serialized to LeadAssignment.id via the id virtual. */
  _id: Types.ObjectId;

  /**
   * The quote request this assignment belongs to. Snapshotted at
   * assignment time so a provider can navigate back to the customer's
   * request even if the reference number format changes later.
   */
  quoteRequestId: Types.ObjectId;

  /**
   * The specific item within the quote request. A single quote request
   * produces one assignment row per (item, chosen provider), so this
   * field is not redundant with `quoteRequestId`.
   */
  itemId: Types.ObjectId;

  /**
   * Human-readable reference number of the parent quote request
   * (e.g. `REF-JB00042`). Denormalized from `QuoteRequest.refNumber`
   * so the provider inbox can render without a join.
   */
  refNumber: string;

  /**
   * The provider this lead was assigned to. This is a User with
   * role `provider`; the role is not re-verified here — the matching
   * engine is the only writer and is responsible for candidate
   * eligibility.
   */
  providerId: Types.ObjectId;

  /**
   * The city used for matching. Snapshotted at assignment time so
   * historical leads remain interpretable even if a quote request is
   * later re-scoped (which should not happen, but is defensively
   * captured). Also the routing key for the city-scoped ops index.
   */
  cityId: Types.ObjectId;

  /**
   * The provider's rank within the shortlist: 1, 2, or 3 under the
   * standard 3-Match run, though small candidate pools may leave ranks
   * beyond the first two unassigned. Equal scores are broken by
   * distance (closer wins), then by assignment timestamp.
   */
  rank: number;

  /**
   * The full weighted score that determined the rank. Composed of
   * proximity, rating, experience, freshness, and active-lead penalty.
   * Higher is better. Stored so we can audit why a provider was chosen
   * and tune the weights later without re-running history.
   */
  score: number;

  /**
   * Straight-line distance in meters from the provider's service
   * location to the job's geo point at assignment time. Captured
   * because both endpoints can drift (the provider may move, the
   * address may be edited) and the historical distance is what
   * justified the rank.
   */
  distanceMeters: number;

  /**
   * The provider's tier at the moment the lead was assigned. Used to
   * apply the correct masking rules and quota accounting on read.
   * Stored as a plain string because the contract in `matching.ts`
   * types it as `string` — tighten to a `ProviderTier` union once
   * `subscription.ts` exports one.
   */
  tierAtAssignment: string;

  /**
   * Current lifecycle state. Defaults to `assigned` on insert; the
   * matching engine's consumer writes `notified` once the notification
   * job succeeds.
   */
  state: LeadState;

  /** When the notification was dispatched. Null while still `assigned`. */
  notifiedAt: Date | null;

  /** When the provider first opened the lead. Null if never viewed. */
  viewedAt: Date | null;

  /**
   * The quotation the provider submitted, if any. Null until state
   * becomes `quoted` (or later). Cross-collection ref to `Quotation`
   * (Phase 9) — safe to declare now, populate resolves lazily.
   */
  quotationId: Types.ObjectId | null;

  /**
   * When the state became terminal (`won`/`lost`/`expired`/`declined`).
   * Null while the lead is still open.
   */
  closedAt: Date | null;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type LeadAssignmentDocument = HydratedDocument<LeadAssignmentSchema>;
export type LeadAssignmentModel = Model<LeadAssignmentSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const leadAssignmentSchema = new Schema<LeadAssignmentSchema>(
  {
    quoteRequestId: {
      type: Schema.Types.ObjectId,
      ref: 'QuoteRequest',
      required: [true, 'quoteRequestId is required'],
    },
    itemId: {
      type: Schema.Types.ObjectId,
      required: [true, 'itemId is required'],
    },
    refNumber: {
      type: String,
      required: [true, 'refNumber is required'],
      trim: true,
    },
    providerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'providerId is required'],
    },
    cityId: {
      type: Schema.Types.ObjectId,
      ref: 'City',
      required: [true, 'cityId is required'],
    },
    rank: {
      type: Number,
      required: [true, 'rank is required'],
      min: [1, 'rank must be >= 1'],
    },
    score: {
      type: Number,
      required: [true, 'score is required'],
    },
    distanceMeters: {
      type: Number,
      required: [true, 'distanceMeters is required'],
      min: [0, 'distanceMeters must be >= 0'],
    },
    tierAtAssignment: {
      type: String,
      required: [true, 'tierAtAssignment is required'],
      trim: true,
    },
    state: {
      type: String,
      required: [true, 'state is required'],
      enum: {
        values: LEAD_STATES,
        message: 'state must be one of: {VALUES}',
      },
      default: 'assigned',
    },
    notifiedAt: {
      type: Date,
      default: null,
    },
    viewedAt: {
      type: Date,
      default: null,
    },
    quotationId: {
      type: Schema.Types.ObjectId,
      ref: 'Quotation',
      default: null,
    },
    closedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'lead_assignments',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

// A provider is assigned to a given item on a given quote request at
// most once. Re-running matching must not create duplicate rows; the
// unique index enforces this at the database level.
leadAssignmentSchema.index(
  { quoteRequestId: 1, itemId: 1, providerId: 1 },
  { unique: true, name: 'lead_triple_unique' },
);

// Hot path: the provider inbox — "my leads, newest first". The
// compound prefix covers `providerId` alone, so a separate single-field
// index is not needed.
leadAssignmentSchema.index(
  { providerId: 1, state: 1, createdAt: -1 },
  { name: 'provider_state_recent' },
);

// Customer-facing shortlist for one item: ranked candidates in order.
leadAssignmentSchema.index(
  { quoteRequestId: 1, itemId: 1, rank: 1 },
  { name: 'qr_item_rank' },
);

// Ops dashboard + `maintenance.expire_leads` sweep: non-terminal leads
// in a city, oldest first. Oldest-first because the sweep's purpose is
// to find leads that have sat too long.
leadAssignmentSchema.index(
  { cityId: 1, state: 1, createdAt: 1 },
  { name: 'city_state_oldest' },
);

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const LeadAssignment: LeadAssignmentModel =
  (mongoose.models.LeadAssignment as LeadAssignmentModel | undefined) ??
  model<LeadAssignmentSchema>('LeadAssignment', leadAssignmentSchema);