/**
 * @businessplus/api -- admin-moderation.service
 *
 * Business logic for the `/admin/moderation` slice. Sits between the
 * controller (HTTP parsing) and the repository (data access). Owns
 * the wire-shape mappers, the pagination validation, and the review
 * write's pre-read/one-shot contract.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHAT LIVES HERE
 * ─────────────────────────────────────────────────────────────────
 *
 *   Read functions:
 *
 *     listModeration(query)
 *       -- the platform-wide queue, paginated + filtered. Returns the
 *          canonical `Paginated<AdminModerationSummary>`.
 *
 *     getModerationById(id)
 *       -- one log (reviewed OR pending) for the detail view.
 *
 *   Write function:
 *
 *     reviewModeration(id, input, _actorUserId)
 *       -- record an admin's decision on a pending log. One-shot per
 *          log; see "THE ONE-SHOT REVIEW CONTRACT" below.
 *
 *   NO RE-REVIEW, NO DELETE.
 *
 *     Re-review (an admin changing their mind) is not supported. The
 *     model stores no "reviewed by whom" field, so permitting a
 *     second decision would make the audit trail unable to answer
 *     "which admin decided this?" -- it would only know the LATEST
 *     decision. See `admin-moderation.repository.ts` "THE REVIEW
 *     WRITE IS ONE-SHOT PER LOG" for the full reasoning.
 *
 *     Delete is not exposed. `moderation_logs` is an audit trail;
 *     deleting rows from it defeats the entire purpose of writing it.
 *     Retention is a `PlatformConfig`-driven worker concern, not a
 *     console action.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE ONE-SHOT REVIEW CONTRACT (and why it diverges from media)
 * ─────────────────────────────────────────────────────────────────
 *
 *   `admin-media.service.deleteMediaById` treats a null-from-write
 *   as SUCCESS. When two admins delete the same asset concurrently,
 *   the loser's write returns null, and the service reports
 *   success -- because the operator's intent ("this asset should be
 *   deleted") is satisfied regardless of who won the race.
 *
 *   THIS SERVICE DOES NOT DO THAT. `reviewModeration` treats a
 *   null-from-write as `MODERATION_ALREADY_REVIEWED` (409). The
 *   operator's intent here is "record MY decision on this log" --
 *   not "make this log reviewed". If another admin won the race,
 *   the log IS reviewed, but with the OTHER admin's decision. The
 *   operator's intent did NOT succeed. Silently reporting success
 *   would let them walk away believing they made a call that was
 *   actually made by someone else. That is dishonest.
 *
 *   The pre-read and the write use the SAME error code for the
 *   "already reviewed" case. From the caller's perspective, the
 *   pre-read rejection and the race-loser rejection are the same
 *   fact: "this log is no longer reviewable by you". The cause
 *   (sequenced vs concurrent) is an implementation detail.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY userEmail IS NOT SUBSTITUTED (diverges from media)
 * ─────────────────────────────────────────────────────────────────
 *
 *   `admin-media.service.toAdminMediaAssetSummary` substitutes
 *   `row.ownerEmail ?? '(unknown)'` because the wire type declares
 *   `ownerEmail: string` (non-nullable). Every media asset has an
 *   owner, so a null from the join means an orphaned FK -- the
 *   substitution makes the anomaly visible without crashing.
 *
 *   THIS SERVICE DOES NOT SUBSTITUTE. `AdminModerationSummary.userEmail`
 *   is declared `string | null` in the wire contract, because a log
 *   with `userId: null` is a LEGITIMATE state (guest submission).
 *   There is no honest placeholder: the log genuinely has no user,
 *   and pretending otherwise would obscure a case the operator
 *   needs to distinguish. The frontend renders "Guest" for that
 *   state -- a UI decision, not a service one.
 *
 *   A `userEmail: null` therefore means EITHER "guest submission"
 *   OR "owning User was deleted post-scan". These are
 *   indistinguishable on the wire by design: the operator's next
 *   action (open the detail view) surfaces the underlying cause,
 *   and the queue does not need to encode it.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE DETAIL VIEW IS NOT COMPOSED OVER THE SUMMARY
 * ─────────────────────────────────────────────────────────────────
 *
 *   `admin-media.service` composes `toAdminMediaAssetView` over
 *   `toAdminMediaAssetSummary` -- the view is the summary plus ONE
 *   field (`updatedAt`). The composition works because the two
 *   shapes are almost identical.
 *
 *   THIS SERVICE'S SHAPES DIVERGE MORE. The summary carries
 *   `preview` and `findingsCount` (cheap fields derived for the
 *   queue row); the view carries `original`, `sanitized`, `findings`
 *   (the full array), and `reviewNote`. Neither is a superset of the
 *   other.
 *
 *   Composing the view over the summary would require synthesizing
 *   `original` from `preview` -- impossible, since `preview` is
 *   truncated. So the two mappers are written side by side, sharing
 *   only the fields they genuinely share.
 *
 *   The detail's return shape from the repository is
 *   `AdminModerationRow & { original, sanitized, findings,
 *   reviewNote, updatedAt }`. The service narrows that to a LOCAL
 *   type (`AdminModerationDetailRow`) that excludes `preview` and
 *   `findingsCount` -- because the detail read's pipeline does not
 *   project those two, and the service's type should tell the truth
 *   about what it actually consumes.
 *
 * ─────────────────────────────────────────────────────────────────
 * PAGINATION -- REUSING THE USER-SCOPED CODES
 * ─────────────────────────────────────────────────────────────────
 *
 *   `INVALID_PAGE` and `INVALID_PAGE_SIZE` are the SAME code STRINGS
 *   `media.service.listForOwner` and `admin-media.service.listMedia`
 *   throw. Reusing the names is deliberate: the errorHandler maps
 *   each code to ONE status (422), and every service means the same
 *   thing by them. A distinct `ADMIN_MODERATION_INVALID_PAGE` would
 *   be redundant taxonomy for zero benefit.
 *
 *   The error CLASS differs (`AdminModerationError` here,
 *   `AdminMediaError` / `ApiError` elsewhere) because each module
 *   owns its own error class. The code STRING is the shared
 *   contract; the class is a module-local detail.
 *
 * ─────────────────────────────────────────────────────────────────
 * WIRE SHAPE MAPPING
 * ─────────────────────────────────────────────────────────────────
 *
 *   `toAdminModerationSummary(row)`:
 *
 *     - `_id` -> `id` (string)
 *     - `userId` -> `userId` (string | null)
 *     - `userName` -> passthrough (nullable)
 *     - `userEmail` -> passthrough (nullable)
 *     - `surface` / `action` / `maxSeverity` / `reviewDecision` ->
 *       passthrough
 *     - `findingsCount` -> passthrough (integer, computed in the
 *       pipeline)
 *     - `preview` -> passthrough (already trimmed by the pipeline)
 *     - `entityType` / `entityId` -> passthrough (nullable)
 *     - `reviewedByAdmin` -> passthrough (boolean)
 *     - `reviewedAt` -> ISO 8601 string, or null
 *     - `createdAt` -> ISO 8601 string
 *
 *   `toAdminModerationView(row)`:
 *
 *     - Same as the summary MINUS `preview`, `findingsCount`
 *     - PLUS `original`, `sanitized`, `findings` (array,
 *       passthrough), `reviewNote` (nullable), `updatedAt` (ISO)
 *
 *   NO FIELDS ARE DROPPED from the wire contract.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE ERROR CLASS -- NOW AN ApiError SUBCLASS
 * ─────────────────────────────────────────────────────────────────
 *
 *   This file is the TENTH migrated service in the errorHandler
 *   migration tracked in `errorHandler.ts` "TRACKED FOLLOW-UP".
 *   The previous slices were admin-city, admin-country,
 *   admin-category, admin-service, admin-service-area,
 *   admin-user (already using ApiError factories),
 *   admin-provider, admin-pricing, and admin-media.
 *
 *   BEFORE: `AdminModerationError extends Error`, carrying a
 *   machine-readable `code` field but NO `statusCode`. The service
 *   threw these; the controller's errorHandler mapped the code to
 *   a status via the shared `DOMAIN_ERROR_STATUS` table. Adding a
 *   code without adding a status produced a runtime warn and a
 *   500 fallback.
 *
 *   AFTER: `AdminModerationError extends ApiError`. The status is
 *   baked into the instance at construction via the local
 *   `MODERATION_ERROR_STATUS` map, typed
 *   `Record<AdminModerationErrorCode, number>` so an incomplete map
 *   is a COMPILE error rather than a runtime fallback. The
 *   errorHandler's first branch (`err instanceof ApiError`) catches
 *   these instances, so the central `DOMAIN_ERROR_STATUS` table no
 *   longer needs entries for any of the five moderation codes.
 *
 *   THE CODE UNION IS UNCHANGED. Every throw site still says
 *   `new AdminModerationError('MODERATION_LOG_NOT_FOUND', msg)` --
 *   the constructor signature `(code, message)` is preserved. Only
 *   the class's parent and internals changed.
 *
 *   Codes this slice emits (statuses now local to this file):
 *
 *     MODERATION_LOG_NOT_FOUND     -> 404
 *     MODERATION_ALREADY_REVIEWED  -> 409
 *     MODERATION_INVALID_STATUS    -> 422
 *
 *   Codes REUSED from the media slice (same string, same meaning):
 *
 *     INVALID_PAGE        -> 422
 *     INVALID_PAGE_SIZE   -> 422
 *
 * ─────────────────────────────────────────────────────────────────
 * WHAT THIS FILE DOES NOT DO
 * ─────────────────────────────────────────────────────────────────
 *
 *   - NO PRODUCER LOGIC. Writing moderation logs is the pipeline's
 *     job (`shared/moderation/moderate.ts`). This service reads
 *     them and reviews them; it never scans text.
 *
 *   - NO ENTITY REWRITE. The `restore_original` decision is
 *     PERSISTED but not EXECUTED. Rewriting the owning entity's
 *     content (a cross-module write to whichever service owns the
 *     entity behind `entityType`/`entityId`) is a separate slice.
 *
 *   - NO ROLE RE-CHECK. The routes layer gates on
 *     `authenticate + authorize('admin')`. This file assumes the
 *     caller is already an admin.
 *
 *   - NO notification to the original content author. A review
 *     decision is an internal policy action; announcing it is a
 *     product decision, not a technical one.
 *
 *   - NO revalidatePath. Cache invalidation is a Server Action
 *     concern (Web side); this file is API-only.
 *
 *   - NO note length validation. The route-layer Zod schema caps
 *     `note` at the model's 2000-char limit. A direct caller that
 *     bypasses the route hits the model's `maxlength` validator,
 *     which throws a Mongoose error (surfaces as 500). Same
 *     discipline as every other admin slice: input validation lives
 *     at the route boundary, not duplicated in the service.
 */

import { ApiError } from '../../shared/core/ApiError';

import * as repo from './admin-moderation.repository';

import type {
  AdminModerationListQuery,
  AdminModerationStatusFilter,
  AdminModerationSummary,
  AdminModerationView,
  ModerationFinding,
  Paginated,
  ReviewModerationLogInput,
} from '@businessplus/shared-types';
import type { AdminModerationRow } from './admin-moderation.repository';

// -----------------------------------------------------------------------
// Error class and codes
// -----------------------------------------------------------------------

/**
 * The complete set of error codes this service can emit. Every code
 * must have an entry in `MODERATION_ERROR_STATUS` below -- the map
 * is a total `Record<AdminModerationErrorCode, number>`, so an
 * incomplete map is a compile error.
 */
export type AdminModerationErrorCode =
  | 'MODERATION_LOG_NOT_FOUND'
  | 'MODERATION_ALREADY_REVIEWED'
  | 'MODERATION_INVALID_STATUS'
  | 'INVALID_PAGE'
  | 'INVALID_PAGE_SIZE';

/**
 * Code -> HTTP status. Exhaustive by type: adding a code to the
 * union without adding a status here fails to compile. This is the
 * local replacement for the central `DOMAIN_ERROR_STATUS` table
 * previously consulted by `errorHandler.ts` for these five codes.
 */
const MODERATION_ERROR_STATUS: Readonly<
  Record<AdminModerationErrorCode, number>
> = {
  MODERATION_LOG_NOT_FOUND: 404,
  MODERATION_ALREADY_REVIEWED: 409,
  MODERATION_INVALID_STATUS: 422,
  INVALID_PAGE: 422,
  INVALID_PAGE_SIZE: 422,
};

/**
 * Service-layer error. Extends `ApiError` so it carries its own
 * `statusCode` at construction -- `errorHandler`'s
 * `err instanceof ApiError` branch catches it, and the central
 * `DOMAIN_ERROR_STATUS` table no longer needs entries for these
 * codes.
 *
 * The constructor signature is deliberately preserved from the
 * pre-migration shape: `(code, message)`. Every throw site in this
 * file is byte-identical to before the migration. Only the class's
 * parent and internals changed -- see "THE ERROR CLASS" in the file
 * header.
 */
export class AdminModerationError extends ApiError {
  constructor(code: AdminModerationErrorCode, message: string) {
    super(message, {
      statusCode: MODERATION_ERROR_STATUS[code],
      code,
      // Domain errors are business-rule violations, always raised
      // deliberately. Same posture as the `DOMAIN_ERROR_STATUS`
      // branch's `isOperational: true` in the pre-migration
      // errorHandler.
      isOperational: true,
    });
    this.name = 'AdminModerationError';
  }
}

// -----------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------

/**
 * Default page size when the query omits `pageSize`. Matches the
 * sibling admin lists (24) -- the console's density rhythm is
 * consistent across sections.
 */
const DEFAULT_PAGE_SIZE = 24;

/**
 * Hard ceiling on `pageSize`. Matches every other list surface in
 * the codebase (100) -- the ceiling is a platform rule, not a
 * per-module preference.
 */
const MAX_PAGE_SIZE = 100;

/**
 * The preview trim length, in code points. Service-owned policy; the
 * repository executes it. See `admin-moderation.repository.ts`
 * "THE PREVIEW IS TRIMMED IN THE PIPELINE" for why the trim happens
 * in Mongo rather than in a JS slice.
 */
const DEFAULT_PREVIEW_LENGTH = 200;

/**
 * The status filters the wire contract accepts. Local const so a
 * malformed value from a controller bug is caught here rather than
 * silently passed to the repository as a no-op. The wire contract
 * (`AdminModerationStatusFilter`) is the source of truth; the
 * `satisfies` guard makes drift a compile error.
 */
const VALID_STATUS_FILTERS = [
  'pending',
  'reviewed',
  'all',
] as const satisfies readonly AdminModerationStatusFilter[];

// -----------------------------------------------------------------------
// Local types
// -----------------------------------------------------------------------

/**
 * The shape returned by `repo.findAdminModerationById`. Structural
 * narrowing of the repository's return: the pipeline does NOT
 * project `preview` or `findingsCount` on the detail read, so this
 * type tells the truth about what the service actually consumes.
 */
type AdminModerationDetailRow = Omit<
  AdminModerationRow,
  'preview' | 'findingsCount'
> & {
  readonly original: string;
  readonly sanitized: string;
  readonly findings: readonly ModerationFinding[];
  readonly reviewNote: string | null;
  readonly updatedAt: Date;
};

// -----------------------------------------------------------------------
// Wire-shape mappers
// -----------------------------------------------------------------------

/**
 * Map a repository list row to the `AdminModerationSummary` wire
 * shape. See the file header "WIRE SHAPE MAPPING" for the
 * field-by-field contract.
 */
function toAdminModerationSummary(
  row: AdminModerationRow,
): AdminModerationSummary {
  return {
    id: row._id.toString(),
    userId: row.userId?.toString() ?? null,
    userName: row.userName,
    userEmail: row.userEmail,
    surface: row.surface,
    action: row.action,
    maxSeverity: row.maxSeverity,
    findingsCount: row.findingsCount,
    preview: row.preview,
    entityType: row.entityType,
    entityId: row.entityId,
    reviewedByAdmin: row.reviewedByAdmin,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    reviewDecision: row.reviewDecision,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Map a repository detail row to the `AdminModerationView` wire
 * shape. See the file header "WHY THE DETAIL VIEW IS NOT COMPOSED
 * OVER THE SUMMARY" for why this is written side-by-side with the
 * summary rather than composing over it.
 */
function toAdminModerationView(
  row: AdminModerationDetailRow,
): AdminModerationView {
  return {
    id: row._id.toString(),
    userId: row.userId?.toString() ?? null,
    userName: row.userName,
    userEmail: row.userEmail,
    surface: row.surface,
    original: row.original,
    sanitized: row.sanitized,
    findings: row.findings,
    action: row.action,
    maxSeverity: row.maxSeverity,
    entityType: row.entityType,
    entityId: row.entityId,
    reviewedByAdmin: row.reviewedByAdmin,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    reviewDecision: row.reviewDecision,
    reviewNote: row.reviewNote,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// -----------------------------------------------------------------------
// Read operations
// -----------------------------------------------------------------------

/**
 * Return one page of the platform's moderation logs.
 *
 * Defaults applied here (not at the route layer) so any future
 * internal caller -- a script, a worker -- gets the same protection
 * against an unbounded read. Same posture as
 * `admin-media.service.listMedia`.
 *
 * @throws {AdminModerationError} `INVALID_PAGE` (422) if `page < 1`
 *   or non-integer. `INVALID_PAGE_SIZE` (422) if `pageSize` is
 *   outside `[1, MAX_PAGE_SIZE]` or non-integer.
 *   `MODERATION_INVALID_STATUS` (422) if `status` is outside the
 *   wire union.
 */
export async function listModeration(
  query: AdminModerationListQuery,
): Promise<Paginated<AdminModerationSummary>> {
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;

  if (!Number.isInteger(page) || page < 1) {
    throw new AdminModerationError(
      'INVALID_PAGE',
      'page must be a positive integer',
    );
  }
  if (
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > MAX_PAGE_SIZE
  ) {
    throw new AdminModerationError(
      'INVALID_PAGE_SIZE',
      `pageSize must be an integer between 1 and ${MAX_PAGE_SIZE}`,
    );
  }

  const status: AdminModerationStatusFilter = query.status ?? 'pending';
  if (!VALID_STATUS_FILTERS.includes(status)) {
    // Unreachable through the controller (Zod validates the union),
    // but a direct caller could smuggle a bad value. Reject with a
    // specific code -- a bad status is a query-validation failure,
    // not a "page" failure, and deserves an honest code.
    throw new AdminModerationError(
      'MODERATION_INVALID_STATUS',
      `status must be one of: ${VALID_STATUS_FILTERS.join(', ')}`,
    );
  }

  const result = await repo.listAdminModerationRows({
    status,
    action: query.action ?? null,
    surface: query.surface ?? null,
    maxSeverity: query.maxSeverity ?? null,
    userId: query.userId ?? null,
    page,
    pageSize,
    previewLength: DEFAULT_PREVIEW_LENGTH,
  });

  // Derived pagination fields. Same math as
  // `admin-media.service.listMedia` -- see that file's header for
  // the empty-result edge case (`totalPages === 0`, not 1).
  const totalPages = Math.ceil(result.totalItems / pageSize);
  const hasNextPage = page < totalPages;
  const hasPrevPage = page > 1;

  return {
    items: result.rows.map(toAdminModerationSummary),
    page,
    pageSize,
    totalItems: result.totalItems,
    totalPages,
    hasNextPage,
    hasPrevPage,
  };
}

/**
 * Fetch one moderation log by id, for the detail view.
 *
 * INCLUDES REVIEWED AND PENDING LOGS. The admin detail view serves
 * two workflows: reviewing a pending log, and inspecting a
 * previously-reviewed log from the audit trail. Filtering on
 * `reviewedByAdmin` here would break the second workflow.
 *
 * @throws {AdminModerationError} `MODERATION_LOG_NOT_FOUND` (404)
 *   if the id is malformed or no document matches.
 */
export async function getModerationById(
  id: string,
): Promise<AdminModerationView> {
  const row = await repo.findAdminModerationById(id);
  if (row === null) {
    throw new AdminModerationError(
      'MODERATION_LOG_NOT_FOUND',
      `No moderation log found with id '${id}'.`,
    );
  }
  return toAdminModerationView(row);
}

// -----------------------------------------------------------------------
// Write operations
// -----------------------------------------------------------------------

/**
 * Record an admin's review decision on a moderation log.
 *
 * ORDER AND FAILURE MODES:
 *
 *   1. Pre-read the log. `null` -> `MODERATION_LOG_NOT_FOUND` (404).
 *      The pre-read serves two purposes: (a) it lets us distinguish
 *      "log does not exist" from "log is already reviewed" for the
 *      caller's error message, and (b) its data is reused to compose
 *      the returned view -- no second read after the write.
 *
 *   2. Reject already-reviewed logs. `reviewedByAdmin: true` ->
 *      `MODERATION_ALREADY_REVIEWED` (409). The write below would
 *      also reject this (its predicate is `{ reviewedByAdmin:
 *      false }`), but rejecting at the pre-read is clearer AND
 *      avoids a wasted write.
 *
 *   3. Write the review. `null` from the repository here means a
 *      CONCURRENT REVIEW beat us to it between the pre-read and the
 *      write. Throw `MODERATION_ALREADY_REVIEWED` (409) -- same
 *      code as the pre-read branch, because the operator's fact is
 *      the same.
 *
 *   4. Compose the returned view from the pre-read (which carries
 *      the full `original` / `sanitized` / `findings`) plus the
 *      write result (which carries the updated `reviewedAt`,
 *      `reviewDecision`, `reviewNote`, `updatedAt`). Avoids a
 *      second read from Mongo.
 *
 * The `_actorUserId` parameter is accepted but NOT used. It is
 * present for symmetry with the other admin write endpoints.
 *
 * @throws {AdminModerationError} `MODERATION_LOG_NOT_FOUND` (404)
 *   if the id is malformed or no log matches.
 *   `MODERATION_ALREADY_REVIEWED` (409) if the log was already
 *   reviewed, whether from a prior request OR a concurrent race.
 */
export async function reviewModeration(
  id: string,
  input: ReviewModerationLogInput,
  _actorUserId: string,
): Promise<AdminModerationView> {
  // ── Step 1: pre-read ──
  const preRead = await repo.findAdminModerationById(id);
  if (preRead === null) {
    throw new AdminModerationError(
      'MODERATION_LOG_NOT_FOUND',
      `No moderation log found with id '${id}'.`,
    );
  }

  // ── Step 2: reject already-reviewed ──
  if (preRead.reviewedByAdmin) {
    throw new AdminModerationError(
      'MODERATION_ALREADY_REVIEWED',
      `Moderation log '${id}' has already been reviewed.`,
    );
  }

  // Normalize the wire's optional `note` to `string | null`. The
  // repository does not interpret empty strings, so the conversion
  // happens here -- once, at the boundary between wire and storage.
  const trimmedNote = input.note?.trim();
  const normalizedNote =
    trimmedNote !== undefined && trimmedNote.length > 0
      ? trimmedNote
      : null;

  // The clock is generated HERE (not in the repository) so the
  // service controls the timestamp -- same pattern as
  // `admin-media.service.deleteMediaById` passing `deletedAt`.
  const now = new Date();

  // ── Step 3: write the review ──
  const written = await repo.reviewModerationLog({
    logId: id,
    decision: input.decision,
    note: normalizedNote,
    reviewedAt: now,
  });

  if (written === null) {
    // Concurrent-review race. Another admin's write landed between
    // our pre-read and our write. Unlike media's delete, this is NOT
    // reported as success -- the operator's intent was to record
    // THEIR decision, and the other admin's decision is what got
    // recorded.
    throw new AdminModerationError(
      'MODERATION_ALREADY_REVIEWED',
      `Moderation log '${id}' was reviewed by another admin before this write completed.`,
    );
  }

  // ── Step 4: compose the returned view ──
  //
  // Reuse the pre-read's full payload (original / sanitized /
  // findings) and overlay the write's updated fields. This avoids a
  // second Mongo round-trip.
  const finalView: AdminModerationView = {
    ...toAdminModerationView(preRead),
    reviewedByAdmin: true,
    reviewedAt: written.reviewedAt?.toISOString() ?? now.toISOString(),
    reviewDecision: written.reviewDecision,
    reviewNote: written.reviewNote,
    updatedAt: written.updatedAt.toISOString(),
  };

  return finalView;
}

// -----------------------------------------------------------------------
// Re-exports
// -----------------------------------------------------------------------

export type { AdminModerationRow } from './admin-moderation.repository';
export type { ModerationReviewRow } from './admin-moderation.repository';