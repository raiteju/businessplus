/**
 * @businessplus/shared-types — admin moderation contracts
 *
 * Wire shapes for the admin console's Moderation section. Split from
 * the pipeline contracts in `moderation.ts` for the same reason
 * `admin-media.ts` is split from `media.ts`: the pipeline surface is
 * what producers consume (services calling `moderateTextAndLog`), the
 * admin surface is what the operator console consumes. They share
 * primitives (`ModerationAction`, `ModerationSeverity`,
 * `ModerationSurface`, `ModerationFinding`) but their access patterns
 * and trust boundaries are different, and merging them would force
 * every producer to import a type it has no use for.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE SPLIT (mirrors admin-media.ts)
 * ─────────────────────────────────────────────────────────────────
 *
 *   - `moderation.ts` describes a SCAN. It is written BEFORE the
 *     owning entity exists, and it is producer-facing. It has no
 *     pagination, no admin filters, and no review semantics.
 *
 *   - `admin-moderation.ts` describes a QUEUE. It is written AFTER
 *     the scan, and it is admin-facing. Its primary access pattern is
 *     pagination over an unreviewed set, plus the review action that
 *     transitions a log out of the queue.
 *
 *   Splitting keeps `moderation.ts` producer-honest: a service wiring
 *   the pipeline imports only what a producer needs, never a filter
 *   type that exists solely to drive an admin table.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY A NEW FILE RATHER THAN APPENDING TO moderation.ts
 * ─────────────────────────────────────────────────────────────────
 *
 *   Same reasoning the media slice used. `moderation.ts` has multiple
 *   consumers (quote-request, quotation, review services). Adding
 *   admin-only types would churn every one of their import graphs for
 *   a change that has nothing to do with any of them. A sibling file
 *   is strictly additive — new file, one new export line in the
 *   barrel, zero touches to existing consumers.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THREE STATES ON THE REVIEW FILTER, NOT A BOOLEAN
 * ─────────────────────────────────────────────────────────────────
 *
 *   `reviewedByAdmin` on the persisted log IS a boolean. The FILTER
 *   is not. Operators run three distinct workflows against the queue:
 *
 *     - 'pending'  — the queue itself. What needs my attention?
 *     - 'reviewed' — audit. What did we already decide, and how?
 *     - 'all'      — investigation. Show me the full history for this
 *                    user / surface / severity band.
 *
 *   A boolean `includeReviewed` collapses 'reviewed' and 'all' into
 *   one view, losing the audit workflow. Same reasoning as
 *   `AdminMediaStatusFilter` in `admin-media.ts` — three states, not
 *   two. (Lesson #438.)
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE SUMMARY CARRIES `preview` AND NOT THE FULL `original`
 * ─────────────────────────────────────────────────────────────────
 *
 *   `original` is capped at 10 KB per row. A 25-row page of untouched
 *   originals is a quarter-megabyte of JSON — for a queue whose job
 *   is "which of these needs my attention?" and whose rows render a
 *   one-line snippet. The list shape carries a trimmed preview (the
 *   service is responsible for the slice length, typically ~200
 *   chars); the detail shape carries the full text. Same discipline
 *   as `AdminMediaAssetSummary` omitting nothing but keeping the row
 *   lean — the summary is a pointer, the view is the payload.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE SUMMARY CARRIES `findingsCount` AND NOT THE FINDINGS ARRAY
 * ─────────────────────────────────────────────────────────────────
 *
 *   Same reasoning. The queue row shows "3 findings" as a badge. The
 *   full findings array — each entry carries `original`, `normalized`,
 *   and two integers — is the detail view's concern. Returning the
 *   array for 25 rows would triple the payload for data the queue UI
 *   never renders.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE REVIEW DECISION UNION IS EXTRACTED, NOT RE-DECLARED
 * ─────────────────────────────────────────────────────────────────
 *
 *   `ReviewModerationLogInput` in `moderation.ts` declares
 *   `decision: 'approve' | 'reject' | 'restore_original'` inline.
 *   Rather than write the same three literals twice (which would
 *   drift on the next addition), `ModerationReviewDecision` is
 *   derived from that input via an indexed-access type. If the
 *   pipeline file widens the union, this file widens with it — no
 *   manual sync.
 *
 *   `ReviewModerationLogInput` is re-exported below so a controller
 *   consuming the admin surface can import both the request body
 *   shape AND the admin shapes from one module.
 */

import type {
  ModerationAction,
  ModerationFinding,
  ModerationSeverity,
  ModerationSurface,
  ReviewModerationLogInput,
} from './moderation';

// ─────────────────────────────────────────────────────────────────
// Derived unions
// ─────────────────────────────────────────────────────────────────

/**
 * The three admin review decisions. Derived from the pipeline
 * request shape so the two cannot drift. See the file header "THE
 * REVIEW DECISION UNION IS EXTRACTED, NOT RE-DECLARED".
 */
export type ModerationReviewDecision = ReviewModerationLogInput['decision'];

// ─────────────────────────────────────────────────────────────────
// Filters
// ─────────────────────────────────────────────────────────────────

/**
 * Three-valued review-state filter. See the file header "WHY THREE
 * STATES ON THE REVIEW FILTER, NOT A BOOLEAN".
 */
export type AdminModerationStatusFilter = 'pending' | 'reviewed' | 'all';

// ─────────────────────────────────────────────────────────────────
// List shapes
// ─────────────────────────────────────────────────────────────────

/**
 * One row on the admin moderation queue. Deliberately lean — see the
 * file header for why the full `original` and the findings array are
 * NOT on this shape.
 *
 * `userName` and `userEmail` are nullable: a log written for a guest
 * submission has `userId: null`, and a log whose owning User was
 * deleted post-scan joins to nothing. The service substitutes a
 * visible marker on the queue rather than crashing the render.
 */
export interface AdminModerationSummary {
  readonly id: string;

  /** Null for guest submissions. See `ModerationLog.userId`. */
  readonly userId: string | null;

  /** Owner's display name, or null when the user has none / is gone. */
  readonly userName: string | null;

  /**
   * Owner's email, or null when the user is gone. The wire contract
   * declares this nullable (unlike `AdminMediaAssetSummary.ownerEmail`,
   * which the service forces to `'(unknown)'`) because a log with
   * `userId: null` has NO owner to name — there is no substitution
   * that would not be a lie. The UI renders "Guest" for that case.
   */
  readonly userEmail: string | null;

  readonly surface: ModerationSurface;
  readonly action: ModerationAction;
  readonly maxSeverity: ModerationSeverity | null;

  /** Number of findings on the scan. Drives the "3 findings" badge. */
  readonly findingsCount: number;

  /**
   * A trimmed excerpt of `original` for the queue row. Length is a
   * service-layer policy (typically ~200 chars), not a wire contract
   * — the field is a string, the trim length is not part of this DTO.
   */
  readonly preview: string;

  readonly entityType: string | null;
  readonly entityId: string | null;

  readonly reviewedByAdmin: boolean;
  readonly reviewedAt: string | null;
  readonly reviewDecision: ModerationReviewDecision | null;

  readonly createdAt: string;
}

// ─────────────────────────────────────────────────────────────────
// Detail shape
// ─────────────────────────────────────────────────────────────────

/**
 * The full moderation log, as the detail view renders it. Carries
 * everything a reviewer needs to make a call: the original text, the
 * sanitized text, every finding with positions, the decision if one
 * was already made, and the note attached to it.
 *
 * Structurally this is the wire shape of `ModerationLog` from
 * `moderation.ts` with the admin-only fields added. The two are NOT
 * collapsed into one type: the pipeline wire type is producer-facing
 * and carries `entityType`/`entityId` as "fields the producer
 * back-fills"; the admin type carries them as "fields the operator
 * reads". Same name, different consumer, different contract.
 */
export interface AdminModerationView {
  readonly id: string;

  readonly userId: string | null;
  readonly userName: string | null;
  readonly userEmail: string | null;

  readonly surface: ModerationSurface;

  /** Pre-redaction text, verbatim. The audit trail's ground truth. */
  readonly original: string;

  /** Post-redaction text. Equal to `original` when action is not `redacted`. */
  readonly sanitized: string;

  readonly findings: readonly ModerationFinding[];

  readonly action: ModerationAction;
  readonly maxSeverity: ModerationSeverity | null;

  readonly entityType: string | null;
  readonly entityId: string | null;

  readonly reviewedByAdmin: boolean;
  readonly reviewedAt: string | null;
  readonly reviewDecision: ModerationReviewDecision | null;
  readonly reviewNote: string | null;

  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────────
// Query
// ─────────────────────────────────────────────────────────────────

/**
 * The query object for `GET /admin/moderation`. Every field optional —
 * the API applies defaults (page 1, pageSize 25, status 'pending',
 * no other filters). Same posture as `AdminMediaListQuery`.
 *
 * `action` filters by what the PIPELINE did (allowed/redacted/
 * rejected/flagged). `reviewDecision` is NOT a filter here — the
 * decision is a review-time output, and filtering by it is a
 * documented follow-up (see `ModerationLog.model.ts` "WHY NO INDEX
 * ON reviewDecision"). Until that index exists, filtering by decision
 * would be a collection scan, which is the wrong shape to expose.
 */
export interface AdminModerationListQuery {
  readonly page?: number;
  readonly pageSize?: number;
  readonly status?: AdminModerationStatusFilter;

  /** Pipeline outcome filter. */
  readonly action?: ModerationAction;

  /** Restrict to one surface (e.g. 'review_body'). */
  readonly surface?: ModerationSurface;

  /** Restrict to a severity band (e.g. 'high' for triage). */
  readonly maxSeverity?: ModerationSeverity;

  /** Restrict to one user's moderation history. */
  readonly userId?: string;
}

// ─────────────────────────────────────────────────────────────────
// Re-exports
// ─────────────────────────────────────────────────────────────────

/**
 * Re-exported so a controller consuming the admin surface can import
 * the review request body AND the admin shapes from one module. The
 * definition lives in `moderation.ts` — this is a pass-through, not a
 * redeclaration.
 */
export type { ReviewModerationLogInput };