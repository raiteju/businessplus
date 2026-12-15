/**
 * @businessplus/api -- admin-moderation.repository
 *
 * Data access for the admin `/admin/moderation` slice. Reads span two
 * collections (`moderation_logs` and `users`, joined on `userId`);
 * writes touch only `moderation_logs`.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE LIST READ IS ADMIN-SCOPED, NOT USER-SCOPED
 * ─────────────────────────────────────────────────────────────────
 *
 *   Every OTHER read of `moderation_logs` in this codebase is
 *   either:
 *
 *     - a WRITE-path call from the pipeline
 *       (`moderateTextAndLog`, `backfillModerationEntity` in
 *       `shared/moderation/moderate.ts`), or
 *
 *     - a read shaped around a specific user (which does not exist
 *       yet; if one ships, it would be user-scoped).
 *
 *   The admin list is a DIFFERENT shape entirely. It answers "what
 *   did the pipeline catch, in this state, on this surface, in this
 *   severity band?" and is the only place in the codebase where a
 *   query over `moderation_logs` deliberately applies NO user filter
 *   (unless the operator supplied one). The service layer's
 *   `authenticate + authorize('admin')` is the gate; the repository
 *   applies whatever filters the service passes and nothing else.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY $lookup (matching admin-media.repository / admin-pricing.repository)
 * ─────────────────────────────────────────────────────────────────
 *
 *   Same pattern as `admin-media.repository.listAdminMediaRows` and
 *   `admin-pricing.repository.listCountryRows`. Short version:
 *   `.populate()` is a Mongoose-layer post-query join with N+1
 *   round-trips; the aggregation `$lookup` is a single server-side
 *   round-trip. The JOIN is LEFT OUTER
 *   (`preserveNullAndEmptyArrays: true`) so a log whose owning User
 *   is missing still loads, with `userName` and `userEmail` null.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE NULLABLE userId JOIN (moderation-specific)
 * ─────────────────────────────────────────────────────────────────
 *
 *   This is the ONE place the moderation join DIVERGES from the
 *   media join. `MediaAsset.ownerId` is a REQUIRED ObjectId -- every
 *   media row has an owner, and the LEFT OUTER join exists purely
 *   as a defense against an orphaned FK. `ModerationLog.userId` is
 *   NULLABLE BY DESIGN -- guest submissions are a legitimate case
 *   (see `ModerationLog.model.ts` "WHY `entityType` / `entityId`
 *   ARE NULLABLE" for the shape of the producer side).
 *
 *   When `userId` is null:
 *
 *     - `$lookup` compares null against every user's `_id` (which is
 *       always an ObjectId), finds nothing, produces `userArr: []`.
 *
 *     - `$unwind` with `preserveNullAndEmptyArrays: true` passes the
 *       document through and REMOVES the empty `userArr` field.
 *
 *     - `$project`'s `$ifNull: ['$userArr.name', null]` sees a
 *       missing path and emits `null`.
 *
 *   The net effect: a guest log has `userName: null, userEmail: null`
 *   on the wire. The SERVICE renders "Guest" for that case -- see
 *   `AdminModerationSummary.userEmail` in
 *   `@businessplus/shared-types/admin-moderation.ts`. This file makes
 *   NO substitution; it reports what the join found.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY $ifNull ON THE JOINED FIELDS
 * ─────────────────────────────────────────────────────────────────
 *
 *   Same bug/fix pattern documented in `admin-pricing.repository.ts`
 *   and referenced in `admin-media.repository.ts`. Short version:
 *   MongoDB's `$unwind` with `preserveNullAndEmptyArrays: true`
 *   REMOVES the joined array field (`userArr`) when it was empty,
 *   rather than setting it to null. A naive `$project: { userName:
 *   '$userArr.name' }` then hits a missing path, and `$project`
 *   OMITS the output field -- the mapper sees `undefined`, not
 *   `null`. The fix is `$ifNull: ['$userArr.name', null]` on each
 *   joined field.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE PREVIEW IS TRIMMED IN THE PIPELINE (moderation-specific)
 * ─────────────────────────────────────────────────────────────────
 *
 *   The wire summary (`AdminModerationSummary`) carries
 *   `preview: string` -- a trimmed excerpt of `original` for the
 *   queue row -- NOT the full `original`. See
 *   `@businessplus/shared-types/admin-moderation.ts` "WHY THE
 *   SUMMARY CARRIES `preview` AND NOT THE FULL `original`".
 *
 *   The trim happens HERE, in the aggregation's `$project` stage,
 *   via `$substrCP`. It does NOT happen in the service layer.
 *
 *   Reasoning: the entire purpose of the preview is to bound
 *   transfer cost. `original` is capped at 10 KB per row; a 25-row
 *   page of untouched originals is ~250 KB over the DB->Node hop
 *   for data a queue row will never render. If the service trimmed,
 *   the full 10 KB would still cross the wire from Mongo to Node
 *   before being discarded. Trimming in the pipeline means the
 *   bytes never leave the storage layer.
 *
 *   `$substrCP` (code points), NOT `$substrBytes`. Bytes would cut
 *   mid-character on any multi-byte UTF-8 sequence (emoji, Arabic,
 *   Devanagari) and produce mojibake in the truncated tail. Code
 *   points are the correct unit for "first N characters".
 *
 *   `previewLength` IS A FILTER PARAM (see
 *   `AdminModerationListFilters`), NOT A HARDCODED CONSTANT. The
 *   trim length is a UI policy decision; the repository is not the
 *   owner of that decision. The service passes the value it wants
 *   -- today typically 200 -- and the repository executes it. Same
 *   discipline as every other list parameter: the service computes
 *   the policy, the repository runs the query.
 *
 *   NO ELLIPSIS IS APPENDED. Whether the truncated text renders
 *   with a trailing "…" is a presentation decision that belongs to
 *   the queue row's CSS (`text-overflow: ellipsis`) or its render
 *   logic, not the storage layer. This file returns the raw
 *   substring.
 *
 * ─────────────────────────────────────────────────────────────────
 * SORT AND PAGINATION -- ORDER OF STAGES
 * ─────────────────────────────────────────────────────────────────
 *
 *   The pipeline for `listAdminModerationRows` is:
 *
 *     $match -> $sort -> $skip -> $limit -> $lookup -> $unwind -> $project
 *
 *   Two ordering choices are load-bearing, identical to the media
 *   repository:
 *
 *     1. `$sort` BEFORE `$skip`/`$limit`. Sort the full result set,
 *        then slice. The reverse produces "random N rows, in
 *        whatever order the storage engine returned them" -- worse
 *        than no pagination.
 *
 *     2. `$lookup` AFTER `$skip`/`$limit`. The JOIN only needs to
 *        run for the page's rows, not for the thousands the `$match`
 *        matched.
 *
 *   The tiebreak on `_id` in the sort key (`{ createdAt: -1, _id: -1 }`)
 *   makes the ordering TOTAL. Two logs written in the same
 *   millisecond (possible: the pipeline batches) would otherwise
 *   have undefined relative order, and two consecutive paginated
 *   requests could shuffle them across the page boundary.
 *
 *   SORT DIRECTION: `createdAt: -1` (newest first). This is the
 *   OPERATOR's view -- the queue surfaces recent activity at the
 *   top. The persisted `admin_review_queue` index is on
 *   `{ reviewedByAdmin: 1, createdAt: 1 }` (ascending) so that a
 *   FIFO drain is the natural access pattern -- but MongoDB can
 *   walk a compound index in either direction, so the ascending
 *   index still serves the descending sort with no extra cost.
 *   When the FIFO drain becomes the primary workflow (an operator
 *   clearing the oldest items first), this sort flips to `+1` --
 *   one line, no index change.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE STATUS FILTER IS THREE-VALUED
 * ─────────────────────────────────────────────────────────────────
 *
 *   `ModerationLog.reviewedByAdmin` is a boolean. The admin filter
 *   is NOT. Operators run three distinct workflows:
 *
 *     - 'pending'  -- the queue. Unreviewed rows.
 *     - 'reviewed' -- audit. What did we already decide?
 *     - 'all'      -- investigation. Full history for a user /
 *                     surface / severity band.
 *
 *   A boolean `includeReviewed` collapses the last two and loses
 *   the audit workflow. See
 *   `AdminModerationStatusFilter` in
 *   `@businessplus/shared-types/admin-moderation.ts` and Lesson
 *   #438 in the handoff.
 *
 *   The mapping to Mongo:
 *     'pending'  -> { reviewedByAdmin: false }
 *     'reviewed' -> { reviewedByAdmin: true }
 *     'all'      -> no filter on reviewedByAdmin
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE COUNT RUNS SEPARATELY (NOT VIA $facet)
 * ─────────────────────────────────────────────────────────────────
 *
 *   Same reasoning as `admin-media.repository.ts`. Short version:
 *
 *     1. `$facet` disables index-based optimizations on stages
 *        BEFORE it -- the whole pre-facet pipeline runs in memory.
 *        The wrong trade for a collection with dedicated indexes.
 *
 *     2. `countDocuments(match)` is a first-class optimized query;
 *        it is not "a second full scan". The planner uses the same
 *        index the `$match` would use and skips `$sort` + `$lookup`.
 *
 *     3. Two simple queries are easier to reason about in logs than
 *        one pipeline. The two run in `Promise.all`, so wall-clock
 *        cost is `max(list, count)`.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE REVIEW WRITE IS ONE-SHOT PER LOG (concurrency contract)
 * ─────────────────────────────────────────────────────────────────
 *
 *   `reviewModerationLog` updates a row only when it is CURRENTLY
 *   UNREVIEWED (`reviewedByAdmin: false`). Two behaviors fall out
 *   of this single predicate:
 *
 *     - A second call on the same id matches zero documents and
 *       returns null. The service maps that to a specific error
 *       code (see `admin-moderation.service.ts`).
 *
 *     - A concurrent review from two admin sessions is
 *       first-writer-wins. The loser sees zero matches and gets the
 *       same error as a stale-id caller. This is correct: the
 *       second admin does not need to know they lost the race; the
 *       log is reviewed either way.
 *
 *   WHY NO RE-REVIEW: the model stores no "reviewed by whom" field.
 *   Allowing re-review would mean the audit trail could not answer
 *   "which admin decided this, and when?" -- it would only know the
 *   LATEST decision. The conservative posture is one-shot. Re-review
 *   (an admin changing their mind) is a documented follow-up
 *   requiring a `reviewedByUserId` addition to the model, not
 *   something this slice silently permits.
 *
 *   `updatedAt` IS NOT SET EXPLICITLY. Unlike `MediaAsset` (which
 *   declares `createdAt`/`updatedAt` with explicit defaults and
 *   requires the write path to maintain `updatedAt`), ModerationLog
 *   uses Mongoose's `timestamps: true` option -- Mongoose injects
 *   `updatedAt: new Date()` into `findOneAndUpdate` calls
 *   automatically. Setting it here would fight the framework and
 *   produce a value that might differ by a few milliseconds from
 *   the framework's write. Trust `timestamps: true`.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE ROW NARROWS THE MODEL'S STRING TYPES
 * ─────────────────────────────────────────────────────────────────
 *
 *   `ModerationLog.model.ts` stores `surface`, `action`,
 *   `maxSeverity`, and `reviewDecision` as plain `string` (with a
 *   Mongoose `enum:` validator enforcing the union). The model's
 *   TS interface mirrors that loose typing.
 *
 *   This repository's row types NARROW those fields back to the
 *   shared-types unions (`ModerationSurface`, `ModerationAction`,
 *   etc.). The narrowing is a TYPE-LEVEL assertion, not a runtime
 *   one: every doc that got into the collection through the model
 *   passed the enum validator, so the runtime value IS a union
 *   member. The claim is safe; TypeScript just cannot see the
 *   Mongoose validator from the aggregate's return type.
 *
 *   The narrowing lives HERE (not in the service) because this is
 *   where the DB->domain boundary is. Anything upstream of this
 *   file has already asserted "this came from a valid write".
 *
 * ─────────────────────────────────────────────────────────────────
 * WHAT THIS FILE DOES NOT DO
 * ─────────────────────────────────────────────────────────────────
 *
 *   - No producer logic. Writing logs is the pipeline's job (see
 *     `shared/moderation/moderate.ts`); this repository only READS
 *     them (plus the review write, which is a distinct concern).
 *
 *   - No business rules. The "already reviewed yields error" and
 *     "malformed id yields error" decisions are STRUCTURAL here
 *     (the `{ reviewedByAdmin: false }` predicate, the ObjectId
 *     validity check) but the ERROR CODES are the service's.
 *
 *   - No wire-shape construction. The service owns the mapper.
 *
 *   - No auth. Every caller is downstream of
 *     `authenticate + authorize('admin')` at the routes layer.
 *
 *   - No writes to `users`. The JOIN is read-only.
 */

import { Types } from 'mongoose';

import { ModerationLog } from '../../shared/models/ModerationLog.model';

import type {
  AdminModerationStatusFilter,
  ModerationAction,
  ModerationFinding,
  ModerationReviewDecision,
  ModerationSeverity,
  ModerationSurface,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────
// Public read shapes
// ─────────────────────────────────────────────────────────────────

/**
 * One row on the admin moderation queue. Carries the ModerationLog
 * document (minus the fields the queue row does not render) plus the
 * owner's display fields, joined from `users`.
 *
 * NOT PRESENT on this row:
 *   - `original`  -- replaced by `preview` (see file header)
 *   - `sanitized` -- detail-view concern
 *   - `findings`  -- replaced by `findingsCount` (see file header)
 *   - `reviewNote` -- detail-view concern
 *
 * `userName` / `userEmail` are nullable: null when the log has no
 * `userId` (guest submission) OR the owning User was deleted
 * out-of-band. See the file header "THE NULLABLE userId JOIN".
 *
 * The union-typed fields (`surface`, `action`, `maxSeverity`,
 * `reviewDecision`) are narrowed from the model's loose `string`
 * type. See the file header "THE ROW NARROWS THE MODEL'S STRING
 * TYPES".
 */
export interface AdminModerationRow {
  readonly _id: Types.ObjectId;
  readonly userId: Types.ObjectId | null;
  readonly userName: string | null;
  readonly userEmail: string | null;

  readonly surface: ModerationSurface;
  readonly action: ModerationAction;
  readonly maxSeverity: ModerationSeverity | null;

  /**
   * The number of findings on this scan, computed by the pipeline's
   * `$project` via `$size: '$findings'`. The findings array itself
   * is NOT on this row -- the queue shows a count badge, the detail
   * view shows the array.
   */
  readonly findingsCount: number;

  /**
   * The first `previewLength` code points of `original`. See the
   * file header "THE PREVIEW IS TRIMMED IN THE PIPELINE".
   */
  readonly preview: string;

  readonly entityType: string | null;
  readonly entityId: string | null;

  readonly reviewedByAdmin: boolean;
  readonly reviewedAt: Date | null;
  readonly reviewDecision: ModerationReviewDecision | null;

  readonly createdAt: Date;
}

/**
 * The paginated result. `totalItems` counts the FULL match set, not
 * the returned page -- the wire envelope's `totalPages` is computed
 * from it.
 */
export interface AdminModerationListResult {
  readonly rows: readonly AdminModerationRow[];
  readonly totalItems: number;
}

// ─────────────────────────────────────────────────────────────────
// Public write shapes
// ─────────────────────────────────────────────────────────────────

/**
 * The lean ModerationLog shape returned by the review write. Does
 * NOT carry the joined user fields -- a review caller does not need
 * them, and re-joining would be a wasted read. Same posture as
 * `RawMediaAssetLean` in `admin-media.repository.ts`.
 *
 * The service maps this to whatever the review response carries;
 * that is the service's call, not the repository's.
 */
export interface ModerationReviewRow {
  readonly _id: Types.ObjectId;
  readonly userId: Types.ObjectId | null;
  readonly surface: ModerationSurface;
  readonly action: ModerationAction;
  readonly maxSeverity: ModerationSeverity | null;
  readonly entityType: string | null;
  readonly entityId: string | null;
  readonly reviewedByAdmin: boolean;
  readonly reviewedAt: Date | null;
  readonly reviewDecision: ModerationReviewDecision | null;
  readonly reviewNote: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

// ─────────────────────────────────────────────────────────────────
// Public input shapes
// ─────────────────────────────────────────────────────────────────

/**
 * The complete filter set for `listAdminModerationRows`. Every field
 * is REQUIRED on this shape -- the service layer computes defaults
 * (page 1, pageSize 25, status 'pending', previewLength 200, no
 * other filters) BEFORE calling the repository, so the repository
 * never has to guess what the caller meant by omission. Same
 * convention as `admin-media.repository.AdminMediaListFilters`.
 *
 * FILTERS vs PROJECTION PARAMS: `page`, `pageSize`, `previewLength`
 * are not filters in the "restrict the result set" sense -- they
 * shape the output. They live on this object because every list
 * read needs them and bundling them into one shape keeps the
 * function signature readable. Same reasoning as the media
 * repository placing `page` / `pageSize` here.
 */
export interface AdminModerationListFilters {
  readonly status: AdminModerationStatusFilter;

  /** Pipeline outcome filter, or null for no filter. */
  readonly action: ModerationAction | null;

  /** Content-channel filter, or null for no filter. */
  readonly surface: ModerationSurface | null;

  /** Severity-band filter, or null for no filter. */
  readonly maxSeverity: ModerationSeverity | null;

  /** User-id filter (24-hex ObjectId string), or null for no filter. */
  readonly userId: string | null;

  readonly page: number;
  readonly pageSize: number;

  /**
   * How many code points of `original` to project as the row's
   * `preview`. Service-owned policy. See the file header "THE
   * PREVIEW IS TRIMMED IN THE PIPELINE".
   */
  readonly previewLength: number;
}

/**
 * The review write input. The service constructs one of these from
 * the wire request body plus a clock value.
 *
 * `reviewedAt` is passed BY THE SERVICE (not generated here) so the
 * clock lives at one layer -- same pattern as `softDeleteMediaAsset`
 * accepting `deletedAt`.
 *
 * `note` is `string | null`. The service maps the wire's optional
 * `note?: string` to either a trimmed string or null -- the
 * repository does not interpret empty strings.
 */
export interface ReviewModerationWriteInput {
  readonly logId: string;
  readonly decision: ModerationReviewDecision;
  readonly note: string | null;
  readonly reviewedAt: Date;
}

// ─────────────────────────────────────────────────────────────────
// Private helpers
// ─────────────────────────────────────────────────────────────────

/**
 * The projection shared by the list read. Excludes `original`,
 * `sanitized`, `findings`, and `reviewNote` -- those are detail-view
 * fields, deliberately absent from the queue row (see the file
 * header "THE PREVIEW IS TRIMMED IN THE PIPELINE").
 *
 * `original` is NOT in this projection, but IS referenced by the
 * `preview` expression in the aggregation's `$project` stage. That
 * works because `$project` expressions read from the INPUT document
 * (post-`$unwind`), not from the projection's own output. The
 * projected `preview` is emitted; `original` is not.
 *
 * The two joined fields (`userName`, `userEmail`) and the two
 * computed fields (`preview`, `findingsCount`) are NOT in this
 * constant -- they are built per-aggregation because their sources
 * are different (a joined path, or a computed expression).
 */
const MODERATION_SUMMARY_PROJECTION = {
  _id: 1,
  userId: 1,
  surface: 1,
  action: 1,
  maxSeverity: 1,
  entityType: 1,
  entityId: 1,
  reviewedByAdmin: 1,
  reviewedAt: 1,
  reviewDecision: 1,
  createdAt: 1,
} as const;

/**
 * Build the `$match` stage for the list query from the filter set.
 *
 * Extracted from `listAdminModerationRows` because BOTH the list
 * aggregation and the parallel count use the same filter --
 * deriving it in one place guarantees they cannot drift.
 */
function buildListMatch(
  filters: AdminModerationListFilters,
): Record<string, unknown> {
  const match: Record<string, unknown> = {};

  // status -> reviewedByAdmin filter.
  //   'pending'  -> { reviewedByAdmin: false }  (equality, indexable)
  //   'reviewed' -> { reviewedByAdmin: true }
  //   'all'      -> no filter on reviewedByAdmin
  if (filters.status === 'pending') {
    match.reviewedByAdmin = false;
  } else if (filters.status === 'reviewed') {
    match.reviewedByAdmin = true;
  }
  // 'all' -> nothing to add.

  // action -> equality on the pipeline outcome.
  if (filters.action !== null) {
    match.action = filters.action;
  }

  // surface -> equality on the content channel.
  if (filters.surface !== null) {
    match.surface = filters.surface;
  }

  // maxSeverity -> equality on the severity band. A log with
  // maxSeverity: null (no findings) will NOT match any of the three
  // severity values -- correct, because the filter asks "logs whose
  // worst finding was X", and a log with no findings has no worst.
  if (filters.maxSeverity !== null) {
    match.maxSeverity = filters.maxSeverity;
  }

  // userId -> equality on a valid ObjectId. An INVALID id is NOT
  // rejected here -- the route-layer Zod schema already rejects
  // malformed ids with 422, so a malformed value reaching this
  // function is either a bug or a direct test call. Failing closed
  // by ignoring the filter would produce "all logs" for a filter
  // the caller clearly meant to apply -- worse than an empty
  // result. So: apply the filter with a null _id that matches
  // nothing.
  if (filters.userId !== null) {
    if (Types.ObjectId.isValid(filters.userId)) {
      match.userId = new Types.ObjectId(filters.userId);
    } else {
      match._id = null;
    }
  }

  return match;
}

// ─────────────────────────────────────────────────────────────────
// List read
// ─────────────────────────────────────────────────────────────────

/**
 * Return one page of the platform's moderation logs, joined with
 * the submitting user's display fields.
 *
 * See the file header for the pipeline order and why it matters:
 *
 *   $match -> $sort -> $skip -> $limit -> $lookup -> $unwind -> $project
 *
 * The `Promise.all` runs the paginated read and the full-match count
 * concurrently -- they are independent queries.
 */
export async function listAdminModerationRows(
  filters: AdminModerationListFilters,
): Promise<AdminModerationListResult> {
  const match = buildListMatch(filters);

  const [rows, totalItems] = await Promise.all([
    ModerationLog.aggregate<AdminModerationRow>([
      { $match: match },
      // Total ordering: createdAt desc with _id desc as a tiebreak.
      // The tiebreak prevents page-boundary shuffling when two rows
      // share a millisecond timestamp. See the file header.
      { $sort: { createdAt: -1, _id: -1 } },
      { $skip: (filters.page - 1) * filters.pageSize },
      { $limit: filters.pageSize },
      {
        $lookup: {
          from: 'users',
          localField: 'userId',
          foreignField: '_id',
          as: 'userArr',
        },
      },
      {
        $unwind: {
          path: '$userArr',
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $project: {
          ...MODERATION_SUMMARY_PROJECTION,
          // $ifNull forces an explicit null when the join missed
          // (guest log OR deleted user). See the file header.
          userName: { $ifNull: ['$userArr.name', null] },
          userEmail: { $ifNull: ['$userArr.email', null] },
          // Preview trim -- see "THE PREVIEW IS TRIMMED IN THE
          // PIPELINE". $substrCP reads from the INPUT document's
          // `original` field, which is not projected in the output.
          preview: {
            $substrCP: ['$original', 0, filters.previewLength],
          },
          findingsCount: { $size: '$findings' },
        },
      },
    ]).exec(),
    ModerationLog.countDocuments(match).exec(),
  ]);

  return { rows, totalItems };
}

// ─────────────────────────────────────────────────────────────────
// Single-row read
// ─────────────────────────────────────────────────────────────────

/**
 * Fetch one moderation log by id, joined with the submitting user's
 * display fields. Returns null when:
 *
 *   - `id` is a malformed ObjectId string.
 *   - No document matches.
 *
 * REVIEWED AND UNREVIEWED LOGS ARE BOTH RETURNED. The admin detail
 * view is used for two flows: reviewing a pending log, and inspecting
 * a previously-reviewed log from the audit trail. Filtering on
 * `reviewedByAdmin` here would break the second flow. The service
 * decides whether a given operation is legal; the repository returns
 * what exists.
 *
 * This is the ONLY read that carries `original` (full), `sanitized`,
 * `findings` (full array), and `reviewNote`. See the file header
 * "THE PREVIEW IS TRIMMED IN THE PIPELINE" for why the list does
 * not.
 */
export async function findAdminModerationById(
  id: string,
): Promise<(AdminModerationRow & {
  readonly original: string;
  readonly sanitized: string;
  readonly findings: readonly ModerationFinding[];
  readonly reviewNote: string | null;
  readonly updatedAt: Date;
}) | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const rows = await ModerationLog.aggregate<
    AdminModerationRow & {
      readonly original: string;
      readonly sanitized: string;
      readonly findings: readonly ModerationFinding[];
      readonly reviewNote: string | null;
      readonly updatedAt: Date;
    }
  >([
    { $match: { _id: new Types.ObjectId(id) } },
    {
      $lookup: {
        from: 'users',
        localField: 'userId',
        foreignField: '_id',
        as: 'userArr',
      },
    },
    {
      $unwind: {
        path: '$userArr',
        preserveNullAndEmptyArrays: true,
      },
    },
    {
      $project: {
        ...MODERATION_SUMMARY_PROJECTION,
        // Detail-only fields.
        original: 1,
        sanitized: 1,
        findings: 1,
        reviewNote: 1,
        updatedAt: 1,
        // Joined fields.
        userName: { $ifNull: ['$userArr.name', null] },
        userEmail: { $ifNull: ['$userArr.email', null] },
        // NOTE: `preview` and `findingsCount` are NOT projected on
        // the detail read. The detail carries the full `original`
        // and the full `findings` array; a trimmed preview and a
        // count would be redundant fields on the same shape.
      },
    },
  ]).exec();

  return rows[0] ?? null;
}

// ─────────────────────────────────────────────────────────────────
// Review write
// ─────────────────────────────────────────────────────────────────

/**
 * Record an admin's review decision on a moderation log.
 *
 * ONLY UPDATES A LOG THAT IS CURRENTLY UNREVIEWED
 * (`reviewedByAdmin: false`). A second call on the same id matches
 * zero documents and returns null. See the file header "THE REVIEW
 * WRITE IS ONE-SHOT PER LOG" for the concurrency contract and why
 * re-review is deliberately not supported.
 *
 * Sets `reviewedByAdmin`, `reviewedAt`, `reviewDecision`, and
 * `reviewNote` in a single atomic write -- so the invariant
 * `reviewedByAdmin === (reviewDecision !== null)` (documented in
 * `ModerationLog.model.ts`) cannot be transiently violated.
 *
 * Does NOT touch `updatedAt` explicitly. The model uses Mongoose's
 * `timestamps: true` option, which auto-updates `updatedAt` on every
 * `findOneAndUpdate`. See the file header for why this differs from
 * the media repository's behavior.
 *
 * Returns the lean updated doc (no user join) on success, or null
 * when:
 *   - `logId` is malformed.
 *   - No document matches (bad id, OR the log is already reviewed).
 * The service maps the null to a specific error code.
 *
 * @param input - the write payload. `reviewedAt` is passed BY THE
 *                SERVICE, not generated here -- same discipline as
 *                `softDeleteMediaAsset` accepting `deletedAt`.
 */
export async function reviewModerationLog(
  input: ReviewModerationWriteInput,
): Promise<ModerationReviewRow | null> {
  if (!Types.ObjectId.isValid(input.logId)) {
    return null;
  }

  const doc = await ModerationLog.findOneAndUpdate(
    {
      _id: new Types.ObjectId(input.logId),
      // The one-shot predicate. See "THE REVIEW WRITE IS ONE-SHOT
      // PER LOG" in the file header.
      reviewedByAdmin: false,
    },
    {
      $set: {
        reviewedByAdmin: true,
        reviewedAt: input.reviewedAt,
        reviewDecision: input.decision,
        reviewNote: input.note,
      },
    },
    { returnDocument: 'after', lean: true },
  ).exec();

  return (doc as ModerationReviewRow | null) ?? null;
}