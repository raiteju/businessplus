/**
 * Review model.
 *
 * One review per completed-and-awarded quotation. A customer reviews
 * the provider who actually won the job — never an arbitrary provider.
 * The DB-level guarantee is the unique partial index on `quotationId`
 * (filtered to non-removed status), so even a race between two
 * concurrent POST /reviews requests cannot produce two live reviews
 * for the same job.
 *
 * Design decisions worth stating once, here:
 *
 *   1. `rating` is stored as a plain `number` with schema-level
 *      min/max/integer validators. The shared-types contract also
 *      uses `number` (not a 1|2|3|4|5 literal union) so the wire
 *      format and the storage format agree. Zod validation at the
 *      route layer is the primary gate; the Mongoose validator is
 *      the second line of defense for anything writing directly.
 *
 *   2. Denormalized snapshot fields (`customerName`,
 *      `customerAvatarPublicId`, `serviceName`, `serviceSlug`,
 *      `refNumber`, `providerDisplayName`) are stored so the public
 *      provider-review list is a single-collection query with zero
 *      joins. This mirrors the Phase 9 Quotation snapshot pattern.
 *
 *   3. `disputedAt` is added in Phase 11 even though there is no
 *      dispute flow yet. The Phase 11 auto-complete worker sweep
 *      must skip disputed items; Phase 13's admin dispute console
 *      will write this field. Adding it now costs one nullable Date;
 *      adding it later costs a migration and a race window between
 *      the sweep and the admin action.
 *
 *   4. `providerReply` is an embedded subdocument, not a separate
 *      collection. The relationship is strictly 1:1 and the reply
 *      is meaningless without the parent review.
 *
 *   5. `status` defaults to `'pending'`. Phase 11 ships with a
 *      module-level `AUTO_PUBLISH_ENABLED` flag (in the service
 *      layer, not here) that promotes clean reviews to `'published'`
 *      immediately. When Phase 13's admin console lands, this
 *      becomes a `PlatformConfig.reviewAutoPublish` toggle.
 *
 *   6. `autoIndex: false` — every index is declared explicitly below
 *      with a stable name. Nothing is left to Mongoose's auto-builder.
 *
 * PHASE 13a ADDITION — `flags` SUBDOC ARRAY
 *
 *   Phase 11 shipped `flagReview` accepting `reason` + `note` but
 *   discarding them (no flag-record storage existed). Phase 13a adds
 *   an embedded `flags` array on the review document that captures the
 *   full report: who flagged, in what role, for what reason, with what
 *   note, and when.
 *
 *   WHY EMBEDDED, NOT A SEPARATE COLLECTION:
 *
 *     - Strict parent. A flag is meaningless without the review it
 *       flags; there is no flag-centric query the console needs that
 *       would justify a join.
 *
 *     - Low cardinality. A review is rarely flagged more than once or
 *       twice; the array stays small.
 *
 *     - Single-read. The admin dispute console loads a review and its
 *       flags in one query — no round-trip.
 *
 *   WHY `_id: true` (UNLIKE `providerReply`):
 *
 *     - The reply is strictly 1:1 and addressed only through its
 *       parent. A flag is 1:N — the admin console will reference
 *       individual flags in audit logs and resolution actions, so
 *       each needs a stable identifier. Position-in-array is not a
 *       stable handle (arrays can be reordered by a future migration).
 *
 *   MULTIPLE FLAGS PER REVIEW ARE ALLOWED:
 *
 *     A provider flags, the admin dismisses, the same provider flags
 *     again later — both flags are preserved. The array is
 *     append-only from the service's perspective; the review's
 *     `status` field is what reflects the current moderation
 *     decision, not the flag count.
 */

import { Schema, model, Types } from 'mongoose';
import type { Model } from 'mongoose';

// ─────────────────────────────────────────────────────────────
// Enum-like unions (mirrors shared-types/review.ts)
// ─────────────────────────────────────────────────────────────

export const REVIEW_STATUSES = [
  'pending',
  'published',
  'flagged',
  'rejected',
  'removed',
] as const;

export const REVIEW_FLAG_REASONS = [
  'spam',
  'abuse',
  'off_topic',
  'false_information',
  'conflict_of_interest',
  'other',
] as const;

/**
 * The roles that can flag a review. Mirrors the runtime check in
 * `review.service.ts:flagReview` — only the reviewed provider and
 * admins. A future customer-dispute flow would widen this union AND
 * the service check together; the DB-level enum guard makes forgetting
 * one a compile error.
 */
export const REVIEW_FLAGGER_ROLES = ['provider', 'admin'] as const;

// ─────────────────────────────────────────────────────────────
// Sub-schema: provider reply
// ─────────────────────────────────────────────────────────────

/**
 * Embedded provider reply. Strict 1:1 with the parent review.
 *
 * `_id: false` because a reply is never addressed by its own id —
 * the parent review's id is the only handle needed. This also
 * prevents an accidental `.populate()` from ever being attempted
 * against a non-ref.
 */
const reviewReplySchema = new Schema(
  {
    providerId: {
      type: Schema.Types.ObjectId,
      ref: 'ProviderProfile',
      required: true,
    },
    body: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000,
    },
    createdAt: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
    updatedAt: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
  },
  {
    _id: false,
    versionKey: false,
  },
);

// ─────────────────────────────────────────────────────────────
// Sub-schema: review flag
// ─────────────────────────────────────────────────────────────

/**
 * Embedded review flag. 1:N with the parent review.
 *
 * See the file header ("PHASE 13a ADDITION") for the reasoning behind
 * the embedded-array shape and the `_id: true` choice.
 *
 * `note` is nullable. Phase 11's route-level Zod schema requires it
 * when `reason === 'other'` — a free-form bucket must be explained —
 * but the field remains genuinely optional for the closed reasons.
 * The model stores whatever the service hands it; the requirement is
 * a wire-contract concern, not a storage concern.
 */
const reviewFlagSchema = new Schema(
  {
    flaggerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    flaggerRole: {
      type: String,
      enum: REVIEW_FLAGGER_ROLES,
      required: true,
    },
    reason: {
      type: String,
      enum: REVIEW_FLAG_REASONS,
      required: true,
    },
    note: {
      type: String,
      default: null,
      trim: true,
      maxlength: 1000,
    },
    createdAt: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
  },
  {
    // _id: true (default) — see the file header "WHY _id: true".
    versionKey: false,
  },
);

// ─────────────────────────────────────────────────────────────
// Review schema
// ─────────────────────────────────────────────────────────────

const reviewSchema = new Schema(
  {
    // ── Relationships (the only non-snapshot ObjectId fields) ──

    customerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },

    providerId: {
      type: Schema.Types.ObjectId,
      ref: 'ProviderProfile',
      required: true,
      index: true,
    },

    quoteRequestId: {
      type: Schema.Types.ObjectId,
      ref: 'QuoteRequest',
      required: true,
    },

    itemId: {
      type: Schema.Types.ObjectId,
      required: true,
    },

    quotationId: {
      type: Schema.Types.ObjectId,
      ref: 'Quotation',
      required: true,
    },

    // ── Snapshots (frozen at write time; never re-resolved) ──

    refNumber: {
      type: String,
      required: true,
      trim: true,
    },

    customerName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },

    customerAvatarPublicId: {
      type: String,
      default: null,
    },

    providerDisplayName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },

    serviceName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },

    serviceSlug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },

    // ── Content ──

    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'rating must be an integer between 1 and 5',
      },
    },

    body: {
      type: String,
      default: null,
      trim: true,
      maxlength: 4000,
    },

    photoPublicIds: {
      type: [String],
      default: [],
    },

    // ── Provider reply ──

    providerReply: {
      type: reviewReplySchema,
      default: null,
    },

    // ── Flags (Phase 13a) ──
    //
    // Append-only. Each entry captures one flag report: actor, role,
    // reason, optional note, timestamp. See the file header.

    flags: {
      type: [reviewFlagSchema],
      default: [],
    },

    // ── Moderation ──

    status: {
      type: String,
      enum: REVIEW_STATUSES,
      required: true,
      default: 'pending',
      index: true,
    },

    publishedAt: {
      type: Date,
      default: null,
    },

    /**
     * Set by Phase 13's admin dispute console (or by the Phase 11
     * auto-complete sweep when it detects an open dispute). Nullable
     * so the auto-complete worker can filter with
     * `{ disputedAt: null }` without a separate boolean.
     */
    disputedAt: {
      type: Date,
      default: null,
    },

    // ── Edit window ──

    /**
     * Set on the first customer edit. The service layer enforces a
     * rolling window (`REVIEW_EDIT_WINDOW_DAYS`) against this field.
     * Null until the first edit.
     */
    firstEditedAt: {
      type: Date,
      default: null,
    },

    // ── Audit ──

    createdAt: {
      type: Date,
      required: true,
      default: () => new Date(),
    },

    updatedAt: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
  },
  {
    collection: 'reviews',
    autoIndex: false,
    versionKey: false,
    minimize: false,
  },
);

// ─────────────────────────────────────────────────────────────
// Indexes (all named — nothing implicit)
// ─────────────────────────────────────────────────────────────

/**
 * One live review per quotation.
 *
 * Partial unique so a customer can remove and rewrite — the removed
 * row no longer matches the filter, freeing the key. Two rows with
 * the same `quotationId` can only coexist if at least one is
 * `'removed'`, which is exactly the intent.
 */
reviewSchema.index(
  { quotationId: 1 },
  {
    name: 'review_quotation_unique_live',
    unique: true,
    partialFilterExpression: { status: { $ne: 'removed' } },
  },
);

/** Public provider-review list, newest first. */
reviewSchema.index(
  { providerId: 1, status: 1, createdAt: -1 },
  { name: 'review_provider_status_recent' },
);

/** Customer's own review history. */
reviewSchema.index(
  { customerId: 1, createdAt: -1 },
  { name: 'review_customer_recent' },
);

/** Moderation queue sweep — the `status: 'pending'` backlog. */
reviewSchema.index(
  { status: 1, createdAt: 1 },
  { name: 'review_status_oldest' },
);

/** Per-service rating breakdown on the provider's profile page. */
reviewSchema.index(
  { providerId: 1, serviceSlug: 1, status: 1 },
  { name: 'review_provider_service_status' },
);

// No new index for the `flags` array in Phase 13a. The admin queue
// reads reviews by `status: 'flagged'` (already served by
// `review_status_oldest`); the flags are loaded with the parent.
// A per-flagger analytics index lands when an analytics query exists —
// same YAGNI discipline as everywhere else.

// ─────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────

export interface ReviewReplySubdoc {
  readonly providerId: Types.ObjectId;
  readonly body: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface ReviewFlagSubdoc {
  readonly _id: Types.ObjectId;
  readonly flaggerId: Types.ObjectId;
  readonly flaggerRole: (typeof REVIEW_FLAGGER_ROLES)[number];
  readonly reason: (typeof REVIEW_FLAG_REASONS)[number];
  readonly note: string | null;
  readonly createdAt: Date;
}

export interface ReviewDoc {
  readonly _id: Types.ObjectId;
  readonly customerId: Types.ObjectId;
  readonly providerId: Types.ObjectId;
  readonly quoteRequestId: Types.ObjectId;
  readonly itemId: Types.ObjectId;
  readonly quotationId: Types.ObjectId;

  readonly refNumber: string;
  readonly customerName: string;
  readonly customerAvatarPublicId: string | null;
  readonly providerDisplayName: string;
  readonly serviceName: string;
  readonly serviceSlug: string;

  readonly rating: number;
  readonly body: string | null;
  readonly photoPublicIds: readonly string[];

  readonly providerReply: ReviewReplySubdoc | null;

  readonly flags: readonly ReviewFlagSubdoc[];

  readonly status: (typeof REVIEW_STATUSES)[number];
  readonly publishedAt: Date | null;
  readonly disputedAt: Date | null;
  readonly firstEditedAt: Date | null;

  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export type ReviewModel = Model<ReviewDoc>;

// ─────────────────────────────────────────────────────────────
// Model
// ─────────────────────────────────────────────────────────────

export const Review = model<ReviewDoc, ReviewModel>('Review', reviewSchema);