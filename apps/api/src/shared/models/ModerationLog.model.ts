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
 * WHY REVIEW DECISION AND NOTE ARE PERSISTED (NOT JUST A BOOLEAN)
 *
 *   `reviewedByAdmin` alone is a checkbox — it answers "did someone
 *   look?" but not "what did they decide?". The wire contract
 *   (`ReviewModerationLogInput` in shared-types) names three
 *   decisions: `approve`, `reject`, `restore_original`. Collapsing
 *   all three onto a single boolean would make the admin UI's
 *   three-button choice a lie, and would make the audit trail
 *   unable to answer the question the admin console exists to
 *   answer: "why did we allow this content to stay up?"
 *
 *   `restore_original` is semantically apart from the other two. It
 *   is not merely a different flavor of "reviewed" — it asserts that
 *   the sanitized content was a false positive and that the owning
 *   entity should be rewritten from `original`. Persisting the
 *   decision is the PREREQUISITE for that workflow. EXECUTING the
 *   rewrite (a cross-module write to whichever service owns the
 *   entity behind `entityType`/`entityId`) is a separate slice, not
 *   shipped here. The same deferral shape as "provider verify does
 *   not yet notify" — the intent is durable, the side effect is
 *   tracked.
 *
 *   `reviewNote` is the admin's free-text rationale. It is NOT
 *   surfaced to the original author. It exists so an admin reviewing
 *   the queue six months later can see WHY the earlier admin made
 *   the call — the same rationale an incident post-mortem records.
 *   Capped at 2000 characters: long enough for genuine reasoning,
 *   short enough to remain a note rather than a document.
 *
 *   THE INVARIANT: `reviewedByAdmin === (reviewDecision !== null)`.
 *   A log that has never been reviewed has `reviewedByAdmin: false`
 *   AND both new fields null. A reviewed log has `reviewedByAdmin:
 *   true`, `reviewedAt` set, and `reviewDecision` set to one of the
 *   three named values. There is no legal state where an admin
 *   "looked but did not decide" — the wire input requires a
 *   `decision`. The invariant is enforced at the SERVICE layer
 *   (which owns the write) rather than by a schema validator,
 *   consistent with how every other model in this codebase handles
 *   cross-field consistency.
 *
 * WHY NO INDEX ON reviewDecision
 *
 *   The primary admin access pattern is "unreviewed rows, oldest
 *   first" — served by the existing `admin_review_queue` index on
 *   `{ reviewedByAdmin: 1, createdAt: 1 }`. A "show me only rejected"
 *   or "show me only restored" view is a hypothetical future filter
 *   whose access pattern has not been observed in production.
 *   Adding the index speculatively would be a second index whose
 *   query never fires. When the filter is built, add
 *   `{ reviewDecision: 1, createdAt: -1 }` to this model at the same
 *   time — one file, one deploy, same discipline as the media
 *   admin-list index.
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
 *   - { reviewedByAdmin, createdAt }           -> admin review queue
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

/**
 * The three admin review decisions, mirroring the `decision` field
 * of `ReviewModerationLogInput` in `@businessplus/shared-types`.
 * See the file header "WHY REVIEW DECISION AND NOTE ARE PERSISTED"
 * for what each one means and why `restore_original` is a distinct
 * category rather than a variant of the other two.
 */
const REVIEW_DECISIONS = [
  'approve',
  'reject',
  'restore_original',
] as const satisfies readonly ('approve' | 'reject' | 'restore_original')[];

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

  /**
   * Admin review state.
   *
   * INVARIANT: `reviewedByAdmin === (reviewDecision !== null)`.
   * An unreviewed log has `reviewedByAdmin: false` AND both new
   * fields null. A reviewed log has `reviewedByAdmin: true`,
   * `reviewedAt` set, and `reviewDecision` set. There is no legal
   * "looked but did not decide" state — see the file header.
   */
  reviewedByAdmin: boolean;
  reviewedAt: Date | null;

  /**
   * The admin's decision among the three named actions. Null until
   * the log is reviewed. Enforced by the service layer, not the
   * schema. See the file header.
   */
  reviewDecision: string | null;

  /**
   * The admin's free-text rationale. Null unless the reviewing admin
   * supplied one (the wire input treats `note` as optional). Not
   * surfaced to the original content author. See the file header.
   */
  reviewNote: string | null;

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
    reviewDecision: {
      type: String,
      // `null` is a legitimate stored value (unreviewed log), so it
      // is in the enum alongside the three decision literals. Same
      // shape as `maxSeverity` above.
      enum: [...REVIEW_DECISIONS, null],
      default: null,
    },
    reviewNote: {
      type: String,
      default: null,
      trim: true,
      maxlength: 2000,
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
//
// A decision-filtered view ("show me only restored entries") would
// need `{ reviewDecision: 1, createdAt: -1 }` — deliberately not
// added yet. See the file header "WHY NO INDEX ON reviewDecision".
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