/**
 * @businessplus/api — review repository (data access)
 *
 * Pure data access for the `reviews` collection. No authorization, no
 * business logic, no state-machine enforcement — those live in
 * `review.service.ts`. This file's only job is: turn typed inputs into
 * MongoDB operations and return typed results.
 *
 * RETURN SHAPES
 *
 *   Reads return `LeanReview` (Mongoose `.lean()` — plain objects, no
 *   hydration overhead). This matches the `LeanQuotation` pattern
 *   from `quotation.repository.ts` and keeps the wire-mapper in the
 *   service layer as the single place that touches `.toString()` on
 *   ObjectIds.
 *
 *   Writes return either the hydrated document (via `.toObject()`)
 *   or a lean document, depending on whether the caller needs the
 *   full hydrated shape or a plain read. The pattern matches
 *   `insertQuotation` and `updateQuotationStatus` respectively.
 *
 * FILTER BUILDER DISCIPLINE
 *
 *   `list` and `count` share a private filter builder
 *   (`buildProviderFilter` / `buildCustomerFilter`) so the two queries
 *   can never drift. Every optional field on `ReviewListFilters` has
 *   exactly ONE translation site.
 *
 *   The builders return `Record<string, unknown>` — NOT
 *   `QueryFilter<ReviewDoc>` — because Mongoose's `QueryFilter`
 *   narrowing on scalar fields (like `rating`) rejects the
 *   `{ $gte?: number; $lte?: number }` interim variable that
 *   `applyRatingRange` constructs. `Model.find()` accepts the
 *   `Record` shape directly, so the untyped record is the correct
 *   intermediate. This mirrors `quotation.repository.ts`.
 *
 * SORT MAPPING
 *
 *   The wire contract uses the `ReviewSortField` union from
 *   `@businessplus/shared-types`. That union is mapped here to a
 *   Mongoose sort object. `'helpful'` is a RESERVED value — accepted
 *   by the validator but mapped to `{ createdAt: -1 }` until the
 *   review-upvote collection lands. Same "reserved, never emitted"
 *   pattern as the `'flagged'` ModerationAction from Phase 6.
 *
 * AGGREGATION
 *
 *   `aggregateForProvider` returns the shape the service writes onto
 *   `ProviderProfile.rating` / `.ratingCount` and the shape the
 *   `RatingSummary` wire contract exposes. One `$facet` pipeline does
 *   both halves (summary + per-star distribution) in a single
 *   round-trip.
 *
 *   Only `'published'` reviews count toward the aggregate. A pending
 *   or flagged review is not yet public and must not move the needle.
 *
 * TYPES IMPORT
 *
 *   `Types` is imported as a VALUE because `aggregateForProvider`
 *   constructs an ObjectId for the `$match` stage, and because
 *   `appendReviewFlag` generates an explicit subdoc `_id`. Contrast
 *   with the filter builders, which pass strings and let Mongoose
 *   cast against the schema.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PHASE 13a ADDITIONS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Two additions to close the Phase 11 limitation that `flagReview`
 *   accepted `reason` / `note` but discarded them:
 *
 *     1. `appendReviewFlag(id, data)` — atomically `$push` a new flag
 *        subdoc onto the review's `flags[]` array. Returns the updated
 *        lean document, or `null` if the id does not resolve.
 *
 *     2. `listFlaggedReviews(filters, pagination)` +
 *        `countFlaggedReviews(filters)` — the admin queue reader for
 *        reviews currently in `'flagged'` status. Oldest first (FIFO
 *        queue, not a feed). Optional `disputedOnly` filter
 *        distinguishes reviews with an open dispute from reviews
 *        merely awaiting moderation.
 *
 *   WHY `$push`, NOT `$set` ON THE WHOLE ARRAY:
 *
 *     A read-modify-write of `flags` would race with a concurrent
 *     append — the second writer would silently clobber the first's
 *     entry. `$push` is atomic at the document level; two concurrent
 *     pushes always leave two entries. Same discipline as `$inc` for
 *     counters vs. read-then-write.
 *
 *   WHY EXPLICIT `_id` AND `createdAt` ON THE PUSHED SUBDOC:
 *
 *     The subdoc schema declares defaults for both, and Mongoose
 *     normally applies them during `$push` casting. Setting them
 *     explicitly here removes any doubt about the casting order and
 *     makes the intended values visible at the call site. Two lines
 *     of insurance; the schema defaults remain as a fallback for any
 *     future direct write that skips this function.
 */

import { Types, type SortOrder } from 'mongoose';

import { Review } from '../../shared/models/Review.model';
import type {
  ReviewDoc,
  ReviewReplySubdoc,
} from '../../shared/models/Review.model';

import type {
  ReviewFlaggerRole,
  ReviewFlagReason,
  ReviewSortField,
  ReviewStatus,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Public types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The shape returned by every read in this file. `ReviewDoc` already
 * declares `_id: Types.ObjectId`, and `.lean()` returns the same shape
 * minus hydration methods — so a straight alias is accurate.
 */
export type LeanReview = ReviewDoc;

/**
 * Input to `insertReview`. The service has already:
 *   - validated the quotation exists and is awarded
 *   - resolved the provider / customer / snapshot fields
 *   - moderated the body (if any)
 *   - decided the initial `status` ('pending' by default)
 *
 * The repository just persists. Every field here is a value the
 * service computed.
 */
export interface InsertReviewData {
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

  readonly status: ReviewStatus;
  readonly publishedAt: Date | null;
}

/**
 * Optional filters for `listFor*` / `countFor*`.
 *
 * Every field is optional; the caller (service) decides which to
 * apply. `status` is passed as-is — the service is the only place that
 * enforces "public lists are `published`-only".
 */
export interface ReviewListFilters {
  readonly status?: ReviewStatus;
  readonly serviceSlug?: string;
  readonly minRating?: number;
  readonly maxRating?: number;
  readonly sort?: ReviewSortField;
}

export interface ReviewPagination {
  readonly skip: number;
  readonly limit: number;
}

/**
 * Aggregated rating shape. Mirrors `RatingSummary` from shared-types
 * but with storage-side types (no string coercion yet).
 *
 * `distribution[i]` = number of reviews with `rating === i`.
 * Index 0 is always 0 — there is no 0-star review.
 */
export interface ProviderRatingAggregate {
  readonly average: number;
  readonly total: number;
  readonly distribution: readonly number[];
}

/**
 * The all-zeros aggregate — what a provider with no published reviews
 * returns. Centralized so callers can compare by reference if needed,
 * and so the "index 0 is always 0" invariant has one source.
 */
const EMPTY_RATING_AGGREGATE: ProviderRatingAggregate = {
  average: 0,
  total: 0,
  distribution: [0, 0, 0, 0, 0, 0],
};

/**
 * Input to `updateReviewContent`. Only the fields a customer can edit
 * are accepted. `undefined` means "leave as-is"; `null` is only valid
 * for `body` (delete the text).
 */
export interface UpdateReviewContentData {
  readonly rating?: number;
  readonly body?: string | null;
  readonly photoPublicIds?: readonly string[];
}

/**
 * Input to `appendReviewFlag` (Phase 13a).
 *
 * Every field is a value the service has resolved and authorized. The
 * repository does NOT check whether the caller is allowed to flag —
 * that rule lives in `review.service.ts:flagReview` and is enforced
 * before this function is called.
 *
 * `note` accepts `string | null` (not `string | undefined`), matching
 * the convention of `InsertReviewData.body` — the service normalizes
 * `input.note ?? null` before calling. The subdoc schema's `default:
 * null` handles any direct writer that forgets.
 */
export interface AppendReviewFlagData {
  readonly flaggerId: Types.ObjectId;
  readonly flaggerRole: ReviewFlaggerRole;
  readonly reason: ReviewFlagReason;
  readonly note: string | null;
}

/**
 * Filters for the admin flagged-review queue (Phase 13a).
 *
 * Intentionally narrow. The Phase 13c admin console distinguishes:
 *
 *   - Reviews flagged and awaiting any admin attention (default).
 *   - Reviews flagged AND marked disputed by the customer / provider
 *     (a stricter queue with its own SLA).
 *
 * More dimensions (flagger, reason, date range) are a follow-up when
 * the console surfaces those controls — adding unused filters now
 * would be dead code.
 */
export interface FlaggedReviewFilters {
  readonly disputedOnly?: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Filter + sort builders (private)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Provider-scoped filter. Used by both the public list and (later)
 * the admin list. The caller decides whether to add a `status`
 * constraint.
 *
 * Returns `Record<string, unknown>` — see file header for why this is
 * NOT `QueryFilter<ReviewDoc>`.
 */
function buildProviderFilter(
  providerId: string,
  filters: ReviewListFilters,
): Record<string, unknown> {
  const query: Record<string, unknown> = { providerId };

  if (filters.status !== undefined) {
    query.status = filters.status;
  }
  if (filters.serviceSlug !== undefined) {
    query.serviceSlug = filters.serviceSlug;
  }
  applyRatingRange(query, filters);

  return query;
}

/**
 * Customer-scoped filter. No `status` is added by default — a customer
 * sees their own reviews regardless of moderation state.
 */
function buildCustomerFilter(
  customerId: string,
  filters: ReviewListFilters,
): Record<string, unknown> {
  const query: Record<string, unknown> = { customerId };

  if (filters.status !== undefined) {
    query.status = filters.status;
  }
  if (filters.serviceSlug !== undefined) {
    query.serviceSlug = filters.serviceSlug;
  }
  applyRatingRange(query, filters);

  return query;
}

/**
 * Apply the optional `minRating` / `maxRating` bounds as a single
 * `rating` sub-document so `$gte` and `$lte` compose correctly.
 *
 * Written once, called from both filter builders — a future reviewer
 * adding a third list surface cannot accidentally skip the range.
 *
 * `query` is `Record<string, unknown>` (not `QueryFilter<ReviewDoc>`)
 * so the range object assigns cleanly. See file header "FILTER BUILDER
 * DISCIPLINE".
 */
function applyRatingRange(
  query: Record<string, unknown>,
  filters: ReviewListFilters,
): void {
  const range: { $gte?: number; $lte?: number } = {};
  if (filters.minRating !== undefined) {
    range.$gte = filters.minRating;
  }
  if (filters.maxRating !== undefined) {
    range.$lte = filters.maxRating;
  }
  if (range.$gte !== undefined || range.$lte !== undefined) {
    query.rating = range;
  }
}

/**
 * Translate the wire `ReviewSortField` union into a Mongoose sort.
 *
 * `'helpful'` is reserved (see file header) — mapped to the same
 * default as `'recent'` so the endpoint accepts the value today.
 */
function buildSort(
  field: ReviewSortField | undefined,
): Record<string, SortOrder> {
  switch (field) {
    case 'rating_high':
      return { rating: -1, createdAt: -1 };
    case 'rating_low':
      return { rating: 1, createdAt: -1 };
    case 'helpful':
      // Reserved — the upvote collection does not exist yet.
      return { createdAt: -1 };
    case 'recent':
    case undefined:
    default:
      return { createdAt: -1 };
  }
}

/**
 * Build the admin flagged-queue filter (Phase 13a).
 *
 * Single source for the shape used by both `listFlaggedReviews` and
 * `countFlaggedReviews` — the pair cannot drift.
 *
 * Returns `Record<string, unknown>` so Mongoose accepts it directly at
 * the `find()` / `countDocuments()` call site. Same pattern as
 * `buildProviderFilter` / `buildCustomerFilter`.
 */
function buildFlaggedFilter(
  filters: FlaggedReviewFilters,
): Record<string, unknown> {
  const query: Record<string, unknown> = { status: 'flagged' };
  if (filters.disputedOnly === true) {
    // A "disputed" flagged review is one the customer or provider has
    // escalated. `disputedAt` is set by the Phase 13 dispute console
    // (or by a future customer dispute endpoint). See the field's
    // JSDoc in Review.model.ts.
    query.disputedAt = { $ne: null };
  }
  return query;
}

// ─────────────────────────────────────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raw by-id read. Ownership is NOT checked here — the service decides
 * who is allowed to see the row. Used by:
 *   - `getReviewForCustomer` (service checks `customerId` against caller)
 *   - `getReviewForProvider` (service checks `providerId`)
 *   - admin reads (Phase 13)
 */
export async function findById(id: string): Promise<LeanReview | null> {
  return Review.findById(id).lean<LeanReview>().exec();
}

/**
 * Ownership-checked read for the customer's own review. Returns null
 * on foreign ids — the caller maps null to a 404 (never 403) per the
 * codebase's ownership rule.
 */
export async function findByIdForCustomer(
  id: string,
  customerId: string,
): Promise<LeanReview | null> {
  return Review.findOne({ _id: id, customerId }).lean<LeanReview>().exec();
}

/**
 * Duplicate guard. The unique partial index on `quotationId`
 * (filtered to `status !== 'removed'`) is the DB-level enforcement;
 * this method is the *soft* check the service can call BEFORE doing
 * expensive work (loading the quotation, running moderation) so it
 * can short-circuit with a clean 409.
 *
 * Returns the LIVE review (if any) — meaning a `'removed'` review is
 * treated as non-existent, matching the partial filter.
 */
export async function findLiveByQuotationId(
  quotationId: string,
): Promise<LeanReview | null> {
  return Review.findOne({
    quotationId,
    status: { $ne: 'removed' },
  })
    .lean<LeanReview>()
    .exec();
}

/**
 * Provider-scoped list. The caller (service) is responsible for
 * adding `status: 'published'` when it wants the public view.
 */
export async function listForProvider(
  providerId: string,
  filters: ReviewListFilters,
  pagination: ReviewPagination,
): Promise<readonly LeanReview[]> {
  return Review.find(buildProviderFilter(providerId, filters))
    .sort(buildSort(filters.sort))
    .skip(pagination.skip)
    .limit(pagination.limit)
    .lean<LeanReview[]>()
    .exec();
}

export async function countForProvider(
  providerId: string,
  filters: ReviewListFilters,
): Promise<number> {
  return Review.countDocuments(buildProviderFilter(providerId, filters)).exec();
}

/**
 * Customer-scoped list. No implicit status filter — a customer sees
 * their own reviews regardless of moderation state.
 */
export async function listForCustomer(
  customerId: string,
  filters: ReviewListFilters,
  pagination: ReviewPagination,
): Promise<readonly LeanReview[]> {
  return Review.find(buildCustomerFilter(customerId, filters))
    .sort(buildSort(filters.sort))
    .skip(pagination.skip)
    .limit(pagination.limit)
    .lean<LeanReview[]>()
    .exec();
}

export async function countForCustomer(
  customerId: string,
  filters: ReviewListFilters,
): Promise<number> {
  return Review.countDocuments(buildCustomerFilter(customerId, filters)).exec();
}

/**
 * Admin moderation queue — reviews currently in `'flagged'` status
 * (Phase 13a).
 *
 * Sorted OLDEST FIRST. This is a queue, not a feed: the admin console
 * works through it in arrival order, and newest-first would let older
 * flags starve. Contrast with `listForProvider` / `listForCustomer`,
 * which are newest-first reads.
 *
 * Platform-wide — no `providerId` / `customerId` scoping. The admin
 * sees every flagged review. Authorization is enforced by the route
 * (`authorize('admin')`), not by a filter. Same "authorization is a
 * route concern" discipline the file header establishes.
 */
export async function listFlaggedReviews(
  filters: FlaggedReviewFilters,
  pagination: ReviewPagination,
): Promise<readonly LeanReview[]> {
  return Review.find(buildFlaggedFilter(filters))
    .sort({ createdAt: 1 })
    .skip(pagination.skip)
    .limit(pagination.limit)
    .lean<LeanReview[]>()
    .exec();
}

export async function countFlaggedReviews(
  filters: FlaggedReviewFilters,
): Promise<number> {
  return Review.countDocuments(buildFlaggedFilter(filters)).exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Writes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Insert a new review. Returns the plain-object document.
 *
 * Duplicate `quotationId` (with a live — non-removed — existing row)
 * throws MongoDB E11000 through the unique partial index
 * `review_quotation_unique_live`. The service catches it and maps to
 * a 409. We deliberately do NOT pre-check here — the DB constraint is
 * the only guarantee that survives a concurrent double-submit.
 *
 * Mirrors `insertQuotation` in `quotation.repository.ts` — array-form
 * `create([...])` with a defensive null check on the first element.
 */
export async function insertReview(data: InsertReviewData): Promise<ReviewDoc> {
  const [doc] = await Review.create([
    {
      customerId: data.customerId,
      providerId: data.providerId,
      quoteRequestId: data.quoteRequestId,
      itemId: data.itemId,
      quotationId: data.quotationId,

      refNumber: data.refNumber,
      customerName: data.customerName,
      customerAvatarPublicId: data.customerAvatarPublicId,
      providerDisplayName: data.providerDisplayName,
      serviceName: data.serviceName,
      serviceSlug: data.serviceSlug,

      rating: data.rating,
      body: data.body,
      photoPublicIds: [...data.photoPublicIds],

      status: data.status,
      publishedAt: data.publishedAt,

      // Explicitly null — see Review.model.ts. Set by the Phase 13
      // dispute console.
      disputedAt: null,

      // Set by `updateReviewContent` on the first customer edit.
      firstEditedAt: null,

      // No initial flags — appended via `appendReviewFlag`.
      flags: [],
    },
  ]);

  if (!doc) {
    // Defensive: Mongoose's `create([...])` returns an array; the
    // single-element form always has index 0. A missing doc here is a
    // database-integrity anomaly worth failing loudly on.
    throw new Error(
      'insertReview: Mongoose returned no document after insert.',
    );
  }

  return doc.toObject() as ReviewDoc;
}

/**
 * Update the customer-editable content of a review.
 *
 * `firstEditedAt` is seeded on the FIRST edit and never moved after —
 * the service reads this to enforce a rolling edit window.
 *
 * Implemented as an aggregation-pipeline update so the "seed
 * firstEditedAt only if null" logic is one atomic operation.
 * `$ifNull: ['$firstEditedAt', '$$NOW']` returns the existing value if
 * it is present, and the current server time if it is `null` — exactly
 * the "set once" semantic we want, without a read-then-write race.
 *
 * Returns null if no review matched `id` (deleted between read and
 * write, or foreign). The service maps that to a 404.
 */
export async function updateReviewContent(
  id: string,
  data: UpdateReviewContentData,
): Promise<ReviewDoc | null> {
  const contentSet: Record<string, unknown> = {};
  if (data.rating !== undefined) {
    contentSet.rating = data.rating;
  }
  if (data.body !== undefined) {
    contentSet.body = data.body;
  }
  if (data.photoPublicIds !== undefined) {
    contentSet.photoPublicIds = [...data.photoPublicIds];
  }

  if (Object.keys(contentSet).length === 0) {
    // Nothing to change — return the current doc unchanged so callers
    // get a consistent shape. Never issue a no-op write.
    return findById(id);
  }

  return Review.findByIdAndUpdate(
    id,
    [
      {
        $set: {
          // Pipeline updates read "$field" strings as expressions, so
          // every user-supplied value is wrapped in $literal: a review
          // body such as "$customerId" must be stored as text, not as
          // the value of another field.
          ...Object.fromEntries(
            Object.entries(contentSet).map(([key, value]) => [
              key,
              { $literal: value },
            ]),
          ),
          firstEditedAt: { $ifNull: ['$firstEditedAt', '$$NOW'] },
        },
      },
    ],
    // Mongoose 9 rejects update pipelines unless explicitly allowed.
    { returnDocument: 'after', updatePipeline: true },
  )
    .lean<ReviewDoc | null>()
    .exec();
}

/**
 * Moderation transition. Called by the service after the anti-bypass
 * pipeline or the (future Phase 13) admin console decides a review's
 * visibility.
 *
 * `publishedAt` is set when moving to `'published'` and cleared
 * otherwise — a rejected review that is later re-published gets a
 * fresh timestamp; a review that is unpublished does not claim a
 * stale publish date.
 */
export async function setReviewStatus(
  id: string,
  status: ReviewStatus,
  publishedAt: Date | null,
): Promise<ReviewDoc | null> {
  return Review.findByIdAndUpdate(
    id,
    {
      $set: {
        status,
        publishedAt: status === 'published' ? publishedAt : null,
      },
    },
    { returnDocument: 'after' },
  )
    .lean<ReviewDoc | null>()
    .exec();
}

/**
 * Set the provider's reply. One reply per review — the second call
 * overwrites the first. The service enforces "cannot edit after
 * publish" at a higher layer; the repository just writes.
 *
 * The `hasProviderReply` wire flag is DERIVED (`providerReply !== null`)
 * in the service mapper — it is not a stored field.
 */
export async function setProviderReply(
  id: string,
  reply: ReviewReplySubdoc,
): Promise<ReviewDoc | null> {
  return Review.findByIdAndUpdate(
    id,
    { $set: { providerReply: reply } },
    { returnDocument: 'after' },
  )
    .lean<ReviewDoc | null>()
    .exec();
}

/**
 * Mark a review as disputed. Called by the Phase 13 admin dispute
 * console (and by any future customer dispute endpoint).
 *
 * Idempotent: re-setting a non-null `disputedAt` with a new value
 * MOVES the timestamp forward — that is intentional, since a fresh
 * escalation restarts the admin SLA clock. Null clears the dispute
 * (used by the resolver when a dispute is dismissed).
 */
export async function setDisputedAt(
  id: string,
  at: Date | null,
): Promise<ReviewDoc | null> {
  return Review.findByIdAndUpdate(
    id,
    { $set: { disputedAt: at } },
    { returnDocument: 'after' },
  )
    .lean<ReviewDoc | null>()
    .exec();
}

/**
 * Append one flag to a review's `flags[]` array (Phase 13a).
 *
 * Atomic `$push` — see the file header "PHASE 13a ADDITIONS" for why
 * this is NOT a read-modify-write of the whole array. Two concurrent
 * flags leave two entries; neither silently clobbers the other.
 *
 * Returns the updated lean document, or `null` if the id does not
 * resolve (deleted between the service's read and this write). The
 * service maps that to a 404.
 *
 * The pushed subdoc carries an explicit `_id` (a fresh ObjectId) and
 * an explicit `createdAt` (the current instant). Mongoose would
 * generate both from the schema's defaults during `$push` casting —
 * setting them here removes any doubt about casting order and makes
 * the intended values visible at the call site.
 *
 * The `flaggerId` / `flaggerRole` / `reason` / `note` fields come from
 * the service, which has already:
 *   - confirmed the flagger is allowed (reviewed provider or admin);
 *   - moderated the note if it was present;
 *   - rejected `reason === 'other'` without a note at the route layer.
 */
export async function appendReviewFlag(
  id: string,
  data: AppendReviewFlagData,
): Promise<ReviewDoc | null> {
  const now = new Date();
  return Review.findByIdAndUpdate(
    id,
    {
      $push: {
        flags: {
          _id: new Types.ObjectId(),
          flaggerId: data.flaggerId,
          flaggerRole: data.flaggerRole,
          reason: data.reason,
          note: data.note,
          createdAt: now,
        },
      },
    },
    { returnDocument: 'after' },
  )
    .lean<ReviewDoc | null>()
    .exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Aggregation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Full rating aggregate for a provider's public profile.
 *
 * Only `'published'` reviews count. A single `$facet` pipeline
 * produces the average+total AND the per-star distribution in one
 * round-trip — one scan of the provider's published rows.
 *
 * Returns the all-zeros aggregate for a provider with no published
 * reviews — the caller (service) can write it straight onto
 * `ProviderProfile.rating` / `.ratingCount` without a special case.
 */
export async function aggregateForProvider(
  providerId: string,
): Promise<ProviderRatingAggregate> {
  interface FacetResult {
    readonly summary: readonly {
      readonly average: number;
      readonly total: number;
    }[];
    readonly dist: readonly {
      readonly _id: number;
      readonly count: number;
    }[];
  }

  const pipeline = [
    {
      $match: {
        providerId: new Types.ObjectId(providerId),
        status: 'published',
      },
    },
    {
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              average: { $avg: '$rating' },
              total: { $sum: 1 },
            },
          },
        ],
        dist: [
          {
            $group: {
              _id: '$rating',
              count: { $sum: 1 },
            },
          },
        ],
      },
    },
  ];

  const rows = await Review.aggregate<FacetResult>(pipeline).exec();
  const first = rows[0];
  if (!first || first.summary.length === 0 || first.summary[0] === undefined) {
    return EMPTY_RATING_AGGREGATE;
  }

  const summary = first.summary[0];
  const total = summary.total;

  // distribution[0] is always 0 — there is no 0-star review. We keep
  // the length-6 shape (index 0 unused) so `distribution[rating]` is
  // a direct lookup with no off-by-one arithmetic at the wire boundary.
  const distribution: number[] = [0, 0, 0, 0, 0, 0];
  for (const bucket of first.dist) {
    if (bucket._id >= 1 && bucket._id <= 5) {
      distribution[bucket._id] = bucket.count;
    }
  }

  return {
    // Round to one decimal — the display format is `4.8`, not
    // `4.783333333`. Storing more precision than is rendered invites
    // "why did the average change when a new review came in?" support
    // tickets. The underlying data is untouched; only the aggregate
    // snapshot is rounded.
    average: Math.round(summary.average * 10) / 10,
    total,
    distribution,
  };
}