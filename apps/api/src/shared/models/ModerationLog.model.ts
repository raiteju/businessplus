/**
 * @businessplus/api — ModerationLog model
 *
 * Mongoose schema and model for the `moderation_logs` collection. Every
 * moderation scan — regardless of outcome — writes exactly one document
 * here. This is the immutable audit trail the admin dashboard reads to
 * review flagged content, tune rules, and answer "who did what when".
 *
 * WHY ONE LOG PER SCAN, EVEN WHEN NOTHING FIRES
 *
 *   The temptation is to log only redactions and rejections — "why store
 *   a document when there was nothing wrong?". Two problems with that:
 *
 *   1. NEGATIVE DATA HAS VALUE. "This message was scanned on 2026-09-18
 *      and nothing was found" is exactly what you need when an admin
 *      later asks "did the pipeline catch this?" or when you are
 *      tuning a false-negative. If we only logged positives, we could
 *      never reconstruct the pipeline's behavior on clean input.
 *
 *   2. THE SCAN IS THE UNIT OF WORK. Logging at the moment of every
 *      finding would create N documents per message with N findings,
 *      forcing the admin UI to reconstruct "one scan" from N rows. A
 *      single document per scan with an embedded findings array matches
 *      the pipeline's natural unit of work — one scan, one log.
 *
 *   Cost is negligible: text fields capped at 10 KB, most scans produce
 *   0–2 findings, and the collection is only written on the content-
 *   submission paths (quote request, quotation, review, profile bio,
 *   support message). Volume at launch scale is tiny.
 *
 * WHY THE WHOLE ORIGINAL TEXT IS STORED
 *
 *   `original` holds the pre-redaction input verbatim. This is the
 *   difference between an audit trail and a summary. An admin reviewing
 *   a flagged entry needs to see what the user actually typed — not a
 *   reconstruction from findings. It also enables `restore_original`
 *   (see `ReviewModerationLogInput` in shared-types): if a finding turns
 *   out to be a false positive, the owning service can rewrite the
 *   content from the log rather than asking the user to retype.
 *
 *   This is a deliberate privacy trade-off. Moderation logs contain
 *   PII (phone numbers, emails, occasionally card numbers) BY DESIGN.
 *   Access is admin-only, retention is managed by the Phase 12 cleanup
 *   job, and the collection is never exposed through a user-facing
 *   endpoint.
 *
 * WHY `entityType` / `entityId` ARE NULLABLE
 *
 *   The scan happens BEFORE the owning entity exists. On a quote-request
 *   submission, the customer note is moderated inside the service
 *   transaction before the QuoteRequest document is inserted — so at
 *   scan time there is no entity to reference. The service performs a
 *   follow-up write that back-fills both fields once the entity ID is
 *   known. This keeps the pipeline synchronous (no orchestration
 *   required) and keeps the log strongly linked to its entity.
 *
 *   A log that never gets back-filled indicates either an abandoned
 *   request or a bug in the owning service's back-fill step. That is
 *   itself useful diagnostic signal — do NOT default these fields to
 *   an empty string to "make it look cleaner".
 *
 * WHY FINDINGS ARE EMBEDDED, NOT REFERENCED
 *
 *   A finding is not an entity — it has no identity outside its parent
 *   scan, is never updated, and is always read together with the log.
 *   Embedding matches the access pattern (`findById(logId)` returns the
 *   full picture in one round-trip) and avoids N+1 queries in the admin
 *   queue. Same discipline as QuoteRequest.items.
 *
 * WHY NO TTL INDEX ON THE COLLECTION
 *
 *   Retention is a business decision, not a schema decision. Some
 *   reviews may need to be held for compliance windows that vary by
 *   jurisdiction, and the platform is multi-country. A hardcoded TTL
 *   would silently delete audit records that an admin investigation
 *   may still need. The Phase 12 worker handles retention explicitly,
 *   reading the policy from `PlatformConfig`.
 *
 * Indexes:
 *   - { userId, createdAt: -1 }                -> user's moderation history
 *   - { action, reviewedByAdmin, createdAt }   -> admin review queue
 *   - { surface, createdAt: -1 }               -> per-surface analytics
 *   - { maxSeverity, createdAt: -1 }           -> high-severity triage
 *   - { entityType, entityId }                 -> reverse lookup by entity
 *
 * ESM import note: see User.model.ts. Access `models` via the default
 * mongoose import.
 */

import mongoose, {
  model,
  Schema,
  Types,
  type HydratedDocument,
  type Model,
} from 'mongoose';

// ─────────────────────────────────────────────────────────────────────────────
// Enumerations
//
// Duplicated as local `as const` literals so Mongoose's `enum:` option
// has a runtime array to validate against, while the `satisfies` clauses
// keep each literal honest against the shared-types union. Same pattern
// as QuoteRequest.model.ts — if the shared-types union ever drops a
// member, the compiler catches the drift here.
// ─────────────────────────────────────────────────────────────────────────────

const MODERATION_FINDING_TYPES = [
  'email',
  'phone',
  'url',
  'social_handle',
  'messaging_handle',
  'obfuscated_contact',
  'payment_redirect',
  'sensitive_data',
] as const satisfies readonly (
  | 'email'
  | 'phone'
  | 'url'
  | 'social_handle'
  | 'messaging_handle'
  | 'obfuscated_contact'
  | 'payment_redirect'
  | 'sensitive_data'
)[];

const MODERATION_SEVERITIES = ['low', 'medium', 'high'] as const satisfies readonly (
  | 'low'
  | 'medium'
  | 'high'
)[];

const MODERATION_ACTIONS = [
  'allowed',
  'redacted',
  'rejected',
  'flagged',
] as const satisfies readonly ('allowed' | 'redacted' | 'rejected' | 'flagged')[];

const MODERATION_SURFACES = [
  'quote_request_note',
  'quote_request_form',
  'quotation_message',
  'review_body',
  'review_reply',
  'review_comment',
  'provider_profile_bio',
  'address_notes',
  'support_message',
] as const satisfies readonly (
  | 'quote_request_note'
  | 'quote_request_form'
  | 'quotation_message'
  | 'review_body'
  | 'review_reply'
  | 'review_comment'
  | 'provider_profile_bio'
  | 'address_notes'
  | 'support_message'
)[];

// ─────────────────────────────────────────────────────────────────────────────
// Sub-schema: ModerationFinding
//
// `_id: false` — a finding is a value object, not an entity. It has no
// identity outside its parent scan and is never independently queried.
//
// All fields required: the pipeline only writes findings it has fully
// constructed. `original` and `normalized` may legitimately be empty
// strings (an empty match is still a finding), so no `minlength`.
// ─────────────────────────────────────────────────────────────────────────────

export interface ModerationFindingSubdoc {
  type: string;
  severity: string;
  original: string;
  normalized: string;
  startIndex: number;
  endIndex: number;
  ruleId: string;
}

const moderationFindingSchema = new Schema<ModerationFindingSubdoc>(
  {
    type: {
      type: String,
      enum: [...MODERATION_FINDING_TYPES],
      required: true,
    },
    severity: {
      type: String,
      enum: [...MODERATION_SEVERITIES],
      required: true,
    },
    original: {
      type: String,
      required: true,
      maxlength: 10_000,
    },
    normalized: {
      type: String,
      required: true,
      maxlength: 10_000,
    },
    startIndex: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'startIndex must be an integer',
      },
    },
    endIndex: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'endIndex must be an integer',
      },
    },
    ruleId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
  },
  { _id: false },
);

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface ModerationLogSchema {
  /** MongoDB primary key. Serialized to `id` via the id virtual. */
  _id: Types.ObjectId;

  /**
   * Who submitted the content. Nullable because guest submissions are a
   * legitimate (if rare) case — for example, a contact-us form.
   */
  userId: Types.ObjectId | null;

  /** Which content channel this scan covered. Drives UI grouping. */
  surface: string;

  /** Pre-redaction text, verbatim. The audit trail's ground truth. */
  original: string;

  /** Post-redaction text. Identical to `original` when action is not `redacted`. */
  sanitized: string;

  /** Every finding the pipeline produced. Empty when nothing fired. */
  findings: ModerationFindingSubdoc[];

  /** What the pipeline did with the content. */
  action: string;

  /** Highest severity among findings. Null when there were none. */
  maxSeverity: string | null;

  /**
   * Back-filled by the owning service once the entity is persisted.
   * Both fields are set together or not at all.
   */
  entityType: string | null;
  entityId: string | null;

  /** Admin review state. */
  reviewedByAdmin: boolean;
  reviewedAt: Date | null;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type ModerationLogDocument = HydratedDocument<ModerationLogSchema>;
export type ModerationLogModel = Model<ModerationLogSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const moderationLogSchema = new Schema<ModerationLogSchema>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    surface: {
      type: String,
      enum: [...MODERATION_SURFACES],
      required: true,
    },
    original: {
      type: String,
      required: true,
      maxlength: [10_000, 'original must be at most 10000 characters'],
    },
    sanitized: {
      type: String,
      required: true,
      maxlength: [10_000, 'sanitized must be at most 10000 characters'],
    },
    findings: {
      type: [moderationFindingSchema],
      default: [],
    },
    action: {
      type: String,
      enum: [...MODERATION_ACTIONS],
      required: true,
    },
    maxSeverity: {
      type: String,
      enum: [...MODERATION_SEVERITIES, null],
      default: null,
    },
    entityType: {
      type: String,
      default: null,
      trim: true,
      maxlength: 40,
    },
    entityId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 64,
    },
    reviewedByAdmin: {
      type: Boolean,
      required: true,
      default: false,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'moderation_logs',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

// User history: "show me everything this user has had moderated".
// Prefix { userId } alone is served by this index.
moderationLogSchema.index(
  { userId: 1, createdAt: -1 },
  { name: 'user_recent' },
);

// Admin review queue: unreviewed flagged/rejected entries, oldest first
// so the queue drains FIFO. `reviewedByAdmin` is the equality filter;
// `createdAt` ascending keeps the sort. Admins filter by action client-
// side; the index does not need action in the key.
moderationLogSchema.index(
  { reviewedByAdmin: 1, createdAt: 1 },
  { name: 'admin_review_queue' },
);

// Per-surface analytics: "how many findings on quotation messages this
// week?", "is the review body better or worse than last month?".
moderationLogSchema.index(
  { surface: 1, createdAt: -1 },
  { name: 'surface_recent' },
);

// High-severity triage: the most important rows to surface in any
// dashboard. `maxSeverity` is a small enum and will be used with
// equality filters (`maxSeverity: 'high'`), so it makes a good index
// prefix.
moderationLogSchema.index(
  { maxSeverity: 1, createdAt: -1 },
  { name: 'severity_recent' },
);

// Reverse lookup: "which scans touched this quote request?". Populated
// by the owning service's back-fill step, so it is not part of the
// initial insert. Sparse-ish by construction (see note below).
//
// Not using `partialFilterExpression` here because both fields are
// populated or unset together, and a null value is a legitimate state
// for logs from abandoned submissions. A plain compound index still
// serves the lookup efficiently because the query always supplies
// both keys.
moderationLogSchema.index(
  { entityType: 1, entityId: 1 },
  { name: 'entity_lookup' },
);

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const ModerationLog: ModerationLogModel =
  (mongoose.models.ModerationLog as ModerationLogModel | undefined) ??
  model<ModerationLogSchema>('ModerationLog', moderationLogSchema);