/**
 * @businessplus/api -- review service (business logic)
 *
 * Owns the review lifecycle: creation (against an awarded + completed
 * quotation), editing (rolling 7-day window), provider reply, provider
 * flag, customer removal, and the derived `ProviderProfile` rating
 * aggregate.
 *
 * ---------------------------------------------------------------------
 * THE REVIEW PRECONDITION CHAIN
 * ---------------------------------------------------------------------
 *
 *   A Review is only valid when EVERY one of these holds:
 *
 *     1. The referenced `quotationId` exists.
 *     2. The caller IS the customer on that quotation (ownership
 *        violation -> 404, not 403 -- same codebase-wide rule).
 *     3. The quotation's `status === 'accepted'` -- i.e. it was the
 *        winner of the customer's award cascade. A rejected sibling
 *        quotation cannot be reviewed.
 *     4. The parent QuoteRequest item has `status === 'completed'`
 *        and a non-null `completedAt` -- Phase 11's completion flow
 *        (customer-mark-complete or auto-sweep) must have run.
 *     5. No LIVE Review already exists for the same `quotationId` --
 *        the DB-level guarantee is the partial unique index on
 *        `quotationId`; this is the friendly pre-check.
 *
 *   Any of 1-4 failing throws before we do expensive work (moderation,
 *   snapshot resolution, insert). The ordering is deliberate: cheap
 *   checks first, so a hostile caller cannot force a moderation scan
 *   with a bad quotationId.
 *
 * ---------------------------------------------------------------------
 * WHY `AUTO_PUBLISH_ENABLED = true` FOR PHASE 11
 * ---------------------------------------------------------------------
 *
 *   The `Review.status` state machine has 5 states (pending, published,
 *   flagged, rejected, removed). Phase 11 has no admin console, so the
 *   only way a review could ever reach `'published'` under the default
 *   `'pending'` would be... never. That would silently break the
 *   aggregate rating (nothing would publish -> `ProviderProfile.rating`
 *   would stay 0 forever).
 *
 *   The Phase 11 posture: a moderation-clean review publishes
 *   immediately. A moderation-rejected review throws 422 (same as
 *   quote-request note rejection). A moderation-redacted review stores
 *   the sanitized body and publishes -- the review was legitimate, only
 *   the contact info was stripped.
 *
 *   When Phase 13 lands, this becomes a `PlatformConfig.reviewAutoPublish`
 *   toggle, and new reviews enter `'pending'` awaiting admin approval.
 *
 * ---------------------------------------------------------------------
 * DIRECT MODEL IMPORTS -- PROMOTION CANDIDATES (Lesson #100)
 * ---------------------------------------------------------------------
 *
 *   This file imports `User` and `ProviderProfile` models directly
 *   instead of going through `user.repository` / `provider.repository`.
 *
 *   Reason: `provider.repository.ts` and `user.repository.ts` were not
 *   available when this service was written, and the two reads here are
 *   narrow single-field lookups:
 *
 *     - `User.findById(userId).select('name avatarUrl')` -- for the
 *       review-card display snapshots. NOTE: the select key is
 *       `avatarUrl` (the actual User field, see `User.model.ts`),
 *       NOT `avatarPublicId`. An earlier revision of this file
 *       selected `avatarPublicId`, which silently returned no value
 *       for that key on every query -- so every review was written
 *       with a `null` avatar snapshot even when the customer had one.
 *       The local variable / return field is still named
 *       `avatarPublicId` because that matches the review's storage
 *       field (`InsertReviewData.customerAvatarPublicId`).
 *
 *     - `ProviderProfile.findOne({ userId }).select('...')` +
 *       `updateOne` -- for the rating-aggregate write-through.
 *
 *   When the respective repositories gain (or already have) methods for
 *   these, this file promotes to those and the direct model imports are
 *   removed. Same discipline as Phase 10's two documented dynamic
 *   imports in `paypal-webhook.service.ts`.
 *
 * ---------------------------------------------------------------------
 * RATING AGGREGATE -- BEST-EFFORT, NOT TRANSACTIONAL
 * ---------------------------------------------------------------------
 *
 *   The `ProviderProfile.rating` / `.ratingCount` fields are a DERIVED
 *   CACHE of the Review collection. The Review collection is the source
 *   of truth. On every review mutation (create / update / delete /
 *   status change), we recompute the aggregate and write it to the
 *   ProviderProfile.
 *
 *   This write is best-effort, non-fatal. If it fails -- network blip,
 *   write conflict, Atlas hiccup -- the Review mutation still succeeds
 *   and the customer sees their review. A Phase 12 reconciliation job
 *   rebuilds the aggregate for every provider from the Review
 *   collection. Rebuilding is cheap ($facet on an indexed query); the
 *   alternative (a cross-collection transaction on every review write)
 *   pays a two-phase-commit cost on a hot path for a cache update.
 *
 *   Failure is logged loudly, never silently swallowed.
 *
 * ---------------------------------------------------------------------
 * `review_body` MODERATION SURFACE
 * ---------------------------------------------------------------------
 *
 *   `moderateTextAndLog` is called with the surface `'review_body'`.
 *   If the `ModerationSurface` union in `@businessplus/shared-types`
 *   does not yet include this value, add it there -- the moderation
 *   log analytics care about surface-level breakdowns, and reusing
 *   `'quotation_message'` would mislabel every review scan.
 *
 * ---------------------------------------------------------------------
 * NOTIFICATION ENQUEUE (Phase 12)
 * ---------------------------------------------------------------------
 *
 *   Two hooks, both non-fatal (same posture as Files 8.1-8.3):
 *
 *     - `createReview` -> `notifications.send_review_published`, only
 *       when the review actually ended up `'published'`. A `'pending'`
 *       review is not visible on the provider's profile yet, so
 *       notifying would be wrong.
 *
 *     - `replyToReview` -> `notifications.send_review_reply`. The reply
 *       endpoint requires the review to already be `'published'`, so
 *       no additional gate is needed.
 *
 *   Idempotency keys: `notify-review-published-<reviewId>` /
 *   `notify-review-reply-<reviewId>`. A removed-and-recreated review
 *   gets a fresh `_id`, so the notification correctly fires for the
 *   new one.
 *
 * ---------------------------------------------------------------------
 * FLAG PERSISTENCE (Phase 13a)
 * ---------------------------------------------------------------------
 *
 *   Phase 11 shipped `flagReview` accepting `reason` + `note` but
 *   discarding them -- no flag-record storage existed. Phase 13a closes
 *   that gap:
 *
 *     - The review's `flags[]` array (see `Review.model.ts`) receives
 *       an append-only record per flag: who, in what role, why, with
 *       what note, when.
 *     - The status transition to `'flagged'` still fires (it is what
 *       drives the public-list exclusion and the rating aggregate).
 *     - The note, if present, passes through the moderation pipeline.
 *       A `'rejected'` outcome throws 422 BEFORE either write fires --
 *       a hostile note cannot reach storage.
 *
 *   TWO-WRITE ORDERING: status first, flag append second.
 *
 *     If the second write fails, the admin queue still surfaces the
 *     review (it filters on `status: 'flagged'`); only the flag
 *     details are missing, and a retried flag from the same actor
 *     re-appends cleanly. The reverse order would leave a flag record
 *     on a still-published review -- invisible to the queue, and
 *     effectively lost.
 *
 *   MULTIPLE FLAGS PER REVIEW ARE ALLOWED. A review flagged twice (by
 *   the same provider after a dismiss, or by two different admins)
 *   accumulates both records. The review's `status` is the current
 *   moderation decision; the flag list is the audit trail.
 *
 * ---------------------------------------------------------------------
 * PHASE 22 -- providerName AND customerName IN THE WIRE MAPPER
 * ---------------------------------------------------------------------
 *
 *   `Review.providerName` is now surfaced from storage's
 *   `providerDisplayName`. The storage field has always existed (see
 *   `InsertReviewData.providerDisplayName` in `review.repository.ts`);
 *   only the mapper was omitting it. No migration, no schema change --
 *   just a one-line addition to `toWireReview`.
 *
 *   `Review.customerName` is now surfaced from storage's
 *   `customerName`, but WITH A TRANSFORMATION: the wire value is
 *   FIRST NAME ONLY (extracted via `firstToken`).
 *
 *   FIRST-NAME-ONLY POLICY (locked Phase 22):
 *   The provider already knows the customer's full name -- this person
 *   was their client on the quote request that produced the review. The
 *   review list is a memory aid, not a new identity reveal. A full name
 *   in a review LIST surface (which shows many rows at once) is a
 *   different exposure than the same name on the private lead the
 *   provider earned. First-name-only keeps the surface honest about
 *   its purpose.
 *
 *   The extraction lives HERE, not in shared-types or in the frontend.
 *   Flipping the policy later (to full name, or to "A customer") is a
 *   one-line change to the `firstToken` call in `toWireReview` -- no
 *   storage migration, no wire-shape change.
 *
 *   Why a snapshot, not a live join: a review must render correctly
 *   even after the customer renames their account or their account is
 *   deleted. Snapshotting matches the pattern already used for
 *   `serviceName` / `serviceSlug` / `refNumber`.
 */

import { Types } from 'mongoose';

import { ApiError } from '../../shared/core/ApiError';
import {
  backfillModerationEntity,
  moderateTextAndLog,
} from '../../shared/moderation/moderate';
import { enqueue } from '../../shared/queue/bullmq-producer';

import { ProviderProfile } from '../../shared/models/ProviderProfile.model';
import { User } from '../../shared/models/User.model';

import * as quotationRepo from '../quotation/quotation.repository';
import * as qrRepo from '../quote-request/quote-request.repository';
import * as reviewRepo from './review.repository';

import type {
  CreateReviewInput,
  CreateReviewReplyInput,
  FlagReviewInput,
  Paginated,
  Review,
  ReviewReply,
  ReviewSortField,
  ReviewStatus,
  UpdateReviewInput,
} from '@businessplus/shared-types';
import type { ReviewReplySubdoc } from '../../shared/models/Review.model';
import type { LeanReview } from './review.repository';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Rolling edit window. Anchored to `firstEditedAt ?? createdAt` -- see
 * shared-types/review.ts `UpdateReviewInput` doc comment for the
 * reasoning. Measured in days.
 */
const REVIEW_EDIT_WINDOW_DAYS = 7;

/**
 * Phase 11 posture. See file header "WHY AUTO_PUBLISH_ENABLED = true".
 * Move to `PlatformConfig.reviewAutoPublish` in Phase 13.
 */
const AUTO_PUBLISH_ENABLED = true;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// -----------------------------------------------------------------------------
// Wire mapper (storage -> shared-types)
// -----------------------------------------------------------------------------

/**
 * Extract the first whitespace-separated token from a display name.
 *
 *   "Rajesh Kumar"    -> "Rajesh"
 *   "Aisha"           -> "Aisha"
 *   "  John  Smith "  -> "John"
 *   ""                -> "BusinessPlus user"
 *
 * The fallback matches the fallback used by `resolveUserDisplay` when
 * the user row is missing entirely, so a customer whose name is
 * somehow empty renders the same placeholder as a deleted user.
 *
 * FIRST-NAME-ONLY POLICY: see the file header "PHASE 22 -- providerName
 * AND customerName IN THE WIRE MAPPER". The extraction is deliberately
 * in this file (not in shared-types, not in the frontend) so flipping
 * the policy is a one-line change here.
 */
function firstToken(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    return 'BusinessPlus user';
  }
  const spaceIndex = trimmed.indexOf(' ');
  if (spaceIndex === -1) {
    return trimmed;
  }
  return trimmed.slice(0, spaceIndex);
}

/**
 * The `ReviewReply` wire contract has an `id: string`. Our subdoc is
 * `_id: false` (see `Review.model.ts`) because the relationship is
 * strictly 1:1 -- a reply is never addressed by its own id. At the wire
 * boundary we surface the PARENT review's id, which is the natural
 * composite identifier. Documented here because it looks surprising.
 */
function toWireReply(parentId: string, sub: ReviewReplySubdoc): ReviewReply {
  return {
    id: parentId,
    providerId: sub.providerId.toString(),
    body: sub.body,
    createdAt: sub.createdAt.toISOString(),
    updatedAt: sub.updatedAt.toISOString(),
  };
}

export function toWireReview(lean: LeanReview): Review {
  const parentId = lean._id.toString();
  return {
    id: parentId,
    customerId: lean.customerId.toString(),
    customerName: firstToken(lean.customerName),
    providerId: lean.providerId.toString(),
    providerName: lean.providerDisplayName,
    quoteRequestId: lean.quoteRequestId.toString(),
    refNumber: lean.refNumber,
    itemId: lean.itemId.toString(),
    quotationId: lean.quotationId.toString(),
    serviceName: lean.serviceName,
    serviceSlug: lean.serviceSlug,
    rating: lean.rating,
    body: lean.body,
    photoPublicIds: lean.photoPublicIds,
    hasProviderReply: lean.providerReply !== null,
    providerReply: lean.providerReply
      ? toWireReply(parentId, lean.providerReply)
      : null,
    status: lean.status,
    publishedAt: lean.publishedAt ? lean.publishedAt.toISOString() : null,
    createdAt: lean.createdAt.toISOString(),
    updatedAt: lean.updatedAt.toISOString(),
  };
}

// -----------------------------------------------------------------------------
// Display-name resolution (promotion candidate -- see file header)
// -----------------------------------------------------------------------------

/**
 * Resolve a user's display name + avatar public id. Returns safe
 * defaults when the user is missing or the fields are unset -- the
 * review still renders, just with a placeholder name. Every other
 * consumer of this data (quotation cards, chat) has its own fallback;
 * we do not want a missing user row to 500 a review card render.
 *
 * FIELD NAME NOTE (bug fix): the select key is `avatarUrl` -- the
 * actual field declared on `User.model.ts`. An earlier revision of
 * this function selected `avatarPublicId`, which does not exist on
 * the User document, so the query returned nothing for that key and
 * every review was written with a `null` avatar snapshot even when
 * the customer had a real one. The local return field is still named
 * `avatarPublicId` because that matches the review's own storage
 * field (`InsertReviewData.customerAvatarPublicId`), but the source
 * of the value is the User's `avatarUrl`.
 */
async function resolveUserDisplay(
  userId: string,
): Promise<{ name: string; avatarPublicId: string | null }> {
  const user = await User.findById(userId)
    .select('name avatarUrl')
    .lean<{ readonly name?: string; readonly avatarUrl?: string | null } | null>();

  return {
    name: user?.name ?? 'BusinessPlus user',
    avatarPublicId: user?.avatarUrl ?? null,
  };
}

/**
 * Resolve the provider's display name from their User id (which is
 * what `Quotation.providerId` references -- see file header).
 */
async function resolveProviderDisplay(userId: string): Promise<string> {
  const user = await User.findById(userId)
    .select('name')
    .lean<{ readonly name?: string } | null>();
  return user?.name ?? 'Provider';
}

// -----------------------------------------------------------------------------
// Rating aggregate write-through (best-effort -- see file header)
// -----------------------------------------------------------------------------

/**
 * Recompute `ProviderProfile.rating` and `.ratingCount` from the
 * published Review collection, then write them back.
 *
 * Best-effort: any failure is logged and swallowed. The Review
 * collection is the source of truth; a Phase 12 reconciliation will
 * rebuild a drifted aggregate. See the file header for the reasoning
 * behind NOT wrapping this in a cross-collection transaction.
 */
async function recomputeProviderRatingAggregate(
  providerId: string,
): Promise<void> {
  try {
    const aggregate = await reviewRepo.aggregateForProvider(providerId);

    await ProviderProfile.updateOne(
      { userId: providerId },
      {
        $set: {
          rating: aggregate.average,
          ratingCount: aggregate.total,
        },
      },
    ).exec();
  } catch (err) {
    // Loud, but non-fatal -- see file header.
    console.warn(
      'review: failed to recompute provider rating aggregate',
      { providerId, err },
    );
  }
}

// -----------------------------------------------------------------------------
// Moderation helpers
// -----------------------------------------------------------------------------

/**
 * Run the moderation pipeline on a review body. Returns the sanitized
 * text and the log id (for later back-fill), or `null` body when the
 * input was empty.
 *
 * Throws 422 on moderation `'rejected'` -- same posture as quote-request
 * note rejection. Redacted bodies are stored sanitized; the review
 * still publishes.
 *
 * Also reused for flag notes (Phase 13a) -- a flag note is user text
 * like any other and passes through the same anti-bypass pipeline.
 */
async function moderateReviewBody(
  raw: string,
  userId: string,
): Promise<{ readonly body: string | null; readonly logId: string | null }> {
  const { result, logId } = await moderateTextAndLog(raw, 'review_body', {
    userId,
  });

  if (result.action === 'rejected') {
    throw ApiError.unprocessableEntity(
      'Your review contains too much contact information',
      [
        'body: Contact details are not permitted. ' +
          'All communication must stay on BusinessPlus.',
      ],
      { code: 'REVIEW_MODERATION_REJECTED' },
    );
  }

  return { body: result.sanitized, logId };
}

// -----------------------------------------------------------------------------
// Notification enqueue (Phase 12) -- non-fatal, same posture as 8.1-8.3
// -----------------------------------------------------------------------------

/**
 * Enqueue the provider notification for a newly-published review.
 *
 * NON-FATAL -- the review row is durable; the provider can always see
 * new reviews by opening their dashboard. The email is a nudge.
 *
 * Idempotency key: `notify-review-published-<reviewId>`. The review
 * `_id` is stable; a removed-and-recreated review gets a new `_id`, so
 * the notification correctly fires for the new review.
 */
async function enqueueReviewPublishedNotification(
  reviewId: string,
  providerId: string,
): Promise<void> {
  try {
    await enqueue(
      'notifications.send_review_published',
      { reviewId, providerId },
      { idempotencyKey: `notify-review-published-${reviewId}` },
    );
  } catch (err) {
    console.warn(
      '[review] failed to enqueue review_published notification',
      {
        reviewId,
        err: err instanceof Error ? err.message : String(err),
      },
    );
  }
}

/**
 * Enqueue the customer notification for a provider reply.
 *
 * NON-FATAL -- the reply row is durable on the parent review document;
 * the customer can always see it by opening the review detail page.
 *
 * Idempotency key: `notify-review-reply-<reviewId>`. The reply is
 * strictly one-per-review (enforced at the service layer), so a single
 * key per review suffices.
 */
async function enqueueReviewReplyNotification(
  reviewId: string,
  customerId: string,
): Promise<void> {
  try {
    await enqueue(
      'notifications.send_review_reply',
      { reviewId, customerId },
      { idempotencyKey: `notify-review-reply-${reviewId}` },
    );
  } catch (err) {
    console.warn(
      '[review] failed to enqueue review_reply notification',
      {
        reviewId,
        err: err instanceof Error ? err.message : String(err),
      },
    );
  }
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

export interface ListReviewsQuery {
  readonly page: number;
  readonly pageSize: number;
  readonly sort?: ReviewSortField;
  readonly minRating?: number;
  readonly maxRating?: number;
  readonly serviceSlug?: string;
}

/**
 * Public provider review list. `status: 'published'` is FORCED here --
 * pending / flagged / rejected / removed reviews never appear in a
 * public list, regardless of the caller's query. This is the ONLY place
 * that rule is enforced for the public surface.
 */
export async function listProviderReviews(
  providerId: string,
  query: ListReviewsQuery,
): Promise<Paginated<Review>> {
  const filters: reviewRepo.ReviewListFilters = {
    status: 'published',
    sort: query.sort,
    minRating: query.minRating,
    maxRating: query.maxRating,
    serviceSlug: query.serviceSlug,
  };

  const skip = (query.page - 1) * query.pageSize;
  const pagination: reviewRepo.ReviewPagination = {
    skip,
    limit: query.pageSize,
  };

  const [rows, totalItems] = await Promise.all([
    reviewRepo.listForProvider(providerId, filters, pagination),
    reviewRepo.countForProvider(providerId, filters),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalItems / query.pageSize));

  return {
    items: rows.map(toWireReview),
    page: query.page,
    pageSize: query.pageSize,
    totalItems,
    totalPages,
    hasNextPage: query.page < totalPages,
    hasPrevPage: query.page > 1,
  };
}

/**
 * The caller's own reviews (customer's history). No `status` filter is
 * applied -- a customer sees their own reviews regardless of moderation
 * state, exactly like they can see their own pending quote requests.
 */
export async function listMyReviews(
  customerId: string,
  query: ListReviewsQuery,
): Promise<Paginated<Review>> {
  const filters: reviewRepo.ReviewListFilters = {
    sort: query.sort,
    minRating: query.minRating,
    maxRating: query.maxRating,
    serviceSlug: query.serviceSlug,
  };

  const skip = (query.page - 1) * query.pageSize;
  const pagination: reviewRepo.ReviewPagination = {
    skip,
    limit: query.pageSize,
  };

  const [rows, totalItems] = await Promise.all([
    reviewRepo.listForCustomer(customerId, filters, pagination),
    reviewRepo.countForCustomer(customerId, filters),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalItems / query.pageSize));

  return {
    items: rows.map(toWireReview),
    page: query.page,
    pageSize: query.pageSize,
    totalItems,
    totalPages,
    hasNextPage: query.page < totalPages,
    hasPrevPage: query.page > 1,
  };
}

/**
 * Ownership-checked single read. `userId` is the caller's user id
 * (regardless of role); the authorization rule is:
 *
 *   - admin -> always allowed (Phase 13 admin console)
 *   - customer -> must be the review's customerId
 *   - provider -> must be the review's providerId
 *
 * Any failure -> 404. See codebase-wide ownership rule.
 */
export async function getReviewForUser(
  reviewId: string,
  userId: string,
  role: 'customer' | 'provider' | 'admin',
): Promise<Review> {
  const review = await reviewRepo.findById(reviewId);
  if (!review) {
    throw ApiError.notFound('Review not found');
  }

  if (role === 'admin') {
    return toWireReview(review);
  }

  if (role === 'customer') {
    if (review.customerId.toString() !== userId) {
      throw ApiError.notFound('Review not found');
    }
    return toWireReview(review);
  }

  // role === 'provider'
  if (review.providerId.toString() !== userId) {
    throw ApiError.notFound('Review not found');
  }
  return toWireReview(review);
}

// -----------------------------------------------------------------------------
// Create
// -----------------------------------------------------------------------------

/**
 * Create a review against an awarded + completed quotation.
 *
 * Precondition chain (see file header for the full rationale):
 *   1. Quotation exists.
 *   2. Caller is the quotation's customer (else 404).
 *   3. Quotation status is `'accepted'` (else 422).
 *   4. Parent QR item is `'completed'` with a non-null `completedAt`
 *      (else 422).
 *   5. No LIVE review for this quotation (else 422 -- friendly pre-check
 *      before the DB unique index throws E11000).
 *
 * The checks are ordered cheapest-first so a hostile caller cannot
 * force a moderation scan with a bogus quotationId.
 */
export async function createReview(
  customerId: string,
  input: CreateReviewInput,
): Promise<Review> {
  // (1) Quotation exists.
  const quotation = await quotationRepo.findQuotationById(input.quotationId);
  if (!quotation) {
    throw ApiError.notFound('Quotation not found');
  }

  // (2) Ownership -- 404, not 403.
  if (quotation.customerId.toString() !== customerId) {
    throw ApiError.notFound('Quotation not found');
  }

  // (3) Awarded state.
  if (quotation.status !== 'accepted') {
    throw ApiError.unprocessableEntity(
      'Only the accepted quotation can be reviewed',
      ['quotationId: This quotation was not the one you awarded.'],
      { code: 'REVIEW_QUOTATION_NOT_AWARDED' },
    );
  }

  // (4) Parent item completed.
  const qr = await qrRepo.findByIdForCustomer(
    quotation.quoteRequestId.toString(),
    customerId,
  );
  if (!qr) {
    throw ApiError.notFound('Quote request not found');
  }
  const item = qr.items.find((it) => it.id === quotation.itemId.toString());
  if (!item) {
    throw ApiError.notFound('Quote request item not found');
  }
  if (item.status !== 'completed' || item.completedAt === null) {
    throw ApiError.unprocessableEntity(
      'The job must be completed before it can be reviewed',
      ['itemId: Mark the job complete in your dashboard first.'],
      { code: 'REVIEW_ITEM_NOT_COMPLETED' },
    );
  }

  // (5) Duplicate-friendly pre-check.
  const existing = await reviewRepo.findLiveByQuotationId(input.quotationId);
  if (existing) {
    throw ApiError.unprocessableEntity(
      'You already reviewed this job',
      ['quotationId: A review already exists for this quotation.'],
      { code: 'REVIEW_ALREADY_EXISTS' },
    );
  }

  // Moderation -- runs BEFORE the insert so the sanitized body is what
  // gets stored. A `'rejected'` outcome throws; the insert never runs.
  let sanitizedBody: string | null = null;
  let moderationLogId: string | null = null;
  if (input.body !== undefined && input.body.length > 0) {
    const moderated = await moderateReviewBody(input.body, customerId);
    sanitizedBody = moderated.body;
    moderationLogId = moderated.logId;
  }

  // Resolve display snapshots. See file header for why we do this
  // here rather than accepting them from the caller.
  const customerDisplay = await resolveUserDisplay(customerId);
  const providerDisplayName = await resolveProviderDisplay(
    quotation.providerId.toString(),
  );

  // Initial status.
  const initialStatus: ReviewStatus = AUTO_PUBLISH_ENABLED
    ? 'published'
    : 'pending';
  const publishedAt = initialStatus === 'published' ? new Date() : null;

  // Insert.
  const created = await reviewRepo.insertReview({
    customerId: new Types.ObjectId(customerId),
    providerId: quotation.providerId,
    quoteRequestId: quotation.quoteRequestId,
    itemId: quotation.itemId,
    quotationId: new Types.ObjectId(input.quotationId),

    refNumber: quotation.refNumber,
    customerName: customerDisplay.name,
    customerAvatarPublicId: customerDisplay.avatarPublicId,
    providerDisplayName,
    serviceName: item.service.serviceName,
    serviceSlug: item.service.serviceSlug,

    rating: input.rating,
    body: sanitizedBody,
    photoPublicIds: input.photoPublicIds ?? [],

    status: initialStatus,
    publishedAt,
  });

  // Best-effort moderation-log back-fill. Same pattern as quote-request.
  if (moderationLogId !== null) {
    try {
      await backfillModerationEntity(
        moderationLogId,
        'review',
        created._id.toString(),
      );
    } catch (err) {
      console.warn('review: failed to back-fill moderation log', {
        logId: moderationLogId,
        entityId: created._id.toString(),
        err,
      });
    }
  }

  // Best-effort rating recompute -- only matters when the review is
  // actually published (a `'pending'` review does not affect the
  // public aggregate).
  if (created.status === 'published') {
    await recomputeProviderRatingAggregate(quotation.providerId.toString());
  }

  // -- Phase 12 -- enqueue the provider notification --
  //
  // Only fires when the review actually published. A `'pending'`
  // review is not visible on the provider's profile yet; notifying
  // would be wrong. See the file header "NOTIFICATION ENQUEUE
  // (Phase 12)".
  if (created.status === 'published') {
    await enqueueReviewPublishedNotification(
      created._id.toString(),
      created.providerId.toString(),
    );
  }

  return toWireReview(created);
}

// -----------------------------------------------------------------------------
// Update
// -----------------------------------------------------------------------------

/**
 * Update the customer's own review. Edit window is a rolling
 * `REVIEW_EDIT_WINDOW_DAYS` days anchored to
 * `firstEditedAt ?? createdAt` -- the first edit seeds `firstEditedAt`
 * (via the repository's aggregation-pipeline update) and does NOT move
 * it on subsequent edits, so the window's start is fixed at the first
 * mutation.
 *
 * Rating changes trigger a provider aggregate recompute (only when the
 * review is currently `'published'` -- see `recomputeProviderRatingAggregate`).
 *
 * Edits do NOT trigger a notification. A provider sees the updated
 * review the next time they open their dashboard; a "you were edited"
 * email is noise. Same posture as Phase 11's `updateReview` (which
 * already shipped without notifications).
 */
export async function updateReview(
  customerId: string,
  reviewId: string,
  input: UpdateReviewInput,
): Promise<Review> {
  const existing = await reviewRepo.findByIdForCustomer(reviewId, customerId);
  if (!existing) {
    throw ApiError.notFound('Review not found');
  }

  // Edit window.
  const windowAnchor = existing.firstEditedAt ?? existing.createdAt;
  const windowEnd = new Date(
    windowAnchor.getTime() + REVIEW_EDIT_WINDOW_DAYS * MS_PER_DAY,
  );
  if (Date.now() > windowEnd.getTime()) {
    throw ApiError.unprocessableEntity(
      'The review edit window has expired',
      [
        `reviewId: Reviews can only be edited within ${REVIEW_EDIT_WINDOW_DAYS} days.`,
      ],
      { code: 'REVIEW_EDIT_WINDOW_EXPIRED' },
    );
  }

  // `undefined` = leave as-is. Empty string = explicit clear (`null`
  // in storage). Non-empty string = moderate, store sanitized.
  let newBody: string | null | undefined = undefined;
  let moderationLogId: string | null = null;

  if (input.body !== undefined) {
    if (input.body.length === 0) {
      newBody = null;
    } else {
      const moderated = await moderateReviewBody(input.body, customerId);
      newBody = moderated.body;
      moderationLogId = moderated.logId;
    }
  }

  const updated = await reviewRepo.updateReviewContent(reviewId, {
    rating: input.rating,
    body: newBody,
    photoPublicIds: input.photoPublicIds,
  });

  if (!updated) {
    // Deleted between read and write.
    throw ApiError.notFound('Review not found');
  }

  if (moderationLogId !== null) {
    try {
      await backfillModerationEntity(
        moderationLogId,
        'review',
        updated._id.toString(),
      );
    } catch (err) {
      console.warn('review: failed to back-fill moderation log on edit', {
        logId: moderationLogId,
        entityId: updated._id.toString(),
        err,
      });
    }
  }

  // Aggregate only changes if the rating changed AND the review is
  // currently published.
  if (input.rating !== undefined && updated.status === 'published') {
    await recomputeProviderRatingAggregate(updated.providerId.toString());
  }

  return toWireReview(updated);
}

// -----------------------------------------------------------------------------
// Delete (soft -- status 'removed')
// -----------------------------------------------------------------------------

/**
 * Soft-delete the customer's own review.
 *
 * Sets `status: 'removed'` and clears `publishedAt`. The row is
 * preserved (audit) but no longer appears in any public list, and the
 * unique partial index on `quotationId` (filtered to
 * `status !== 'removed'`) frees the key so the customer can leave a
 * fresh review on the same quotation if they choose.
 *
 * Idempotent: a second call on an already-removed review is a no-op.
 */
export async function deleteOwnReview(
  customerId: string,
  reviewId: string,
): Promise<void> {
  const existing = await reviewRepo.findByIdForCustomer(reviewId, customerId);
  if (!existing) {
    throw ApiError.notFound('Review not found');
  }

  if (existing.status === 'removed') {
    return;
  }

  const wasPublished = existing.status === 'published';

  const updated = await reviewRepo.setReviewStatus(reviewId, 'removed', null);
  if (!updated) {
    throw ApiError.notFound('Review not found');
  }

  if (wasPublished) {
    await recomputeProviderRatingAggregate(existing.providerId.toString());
  }
}

// -----------------------------------------------------------------------------
// Provider reply
// -----------------------------------------------------------------------------

/**
 * Provider replies to a review of themselves.
 *
 * Rules:
 *   - The review must exist and the caller must be its `providerId`
 *     (else 404).
 *   - The review must be `'published'` -- you cannot reply to a
 *     pending, flagged, rejected, or removed review.
 *   - Exactly one reply per review. A second attempt -> 422.
 *
 * The reply body is moderated. A redacted body still posts (the review
 * stands; only the contact info was stripped).
 *
 * On success, enqueues a non-fatal `notifications.send_review_reply`
 * job for the customer -- see the file header "NOTIFICATION ENQUEUE
 * (Phase 12)".
 */
export async function replyToReview(
  providerId: string,
  reviewId: string,
  input: CreateReviewReplyInput,
): Promise<Review> {
  const review = await reviewRepo.findById(reviewId);
  if (!review || review.providerId.toString() !== providerId) {
    throw ApiError.notFound('Review not found');
  }

  if (review.status !== 'published') {
    throw ApiError.unprocessableEntity(
      'Cannot reply until the review is published',
      ['reviewId: Wait for moderation to complete.'],
      { code: 'REVIEW_CANNOT_REPLY_UNPUBLISHED' },
    );
  }

  if (review.providerReply !== null) {
    throw ApiError.unprocessableEntity(
      'You have already replied to this review',
      ['reviewId: A provider reply already exists.'],
      { code: 'REVIEW_REPLY_ALREADY_EXISTS' },
    );
  }

  const moderated = await moderateReviewBody(input.body, providerId);

  const now = new Date();
  const reply: ReviewReplySubdoc = {
    providerId: new Types.ObjectId(providerId),
    body: moderated.body ?? '',
    createdAt: now,
    updatedAt: now,
  };

  const updated = await reviewRepo.setProviderReply(reviewId, reply);
  if (!updated) {
    throw ApiError.notFound('Review not found');
  }

  // -- Phase 12 -- enqueue the customer notification --
  //
  // The reply is durable; the customer can see it on the review's
  // detail page. Non-fatal -- see the file header.
  await enqueueReviewReplyNotification(
    updated._id.toString(),
    updated.customerId.toString(),
  );

  return toWireReview(updated);
}

// -----------------------------------------------------------------------------
// Flag (Phase 13a -- persistence)
// -----------------------------------------------------------------------------

/**
 * Flag a published review for moderation.
 *
 * Who can flag:
 *   - The reviewed provider (they disagree with the review).
 *   - An admin (Phase 13 dispute console).
 *
 * A customer cannot flag their own review. Anyone else -> 404, not 403.
 *
 * PHASE 13a PERSISTENCE:
 *   - The flag's `reason` / `note` / `flaggerId` / `flaggerRole` are
 *     appended to the review's `flags[]` array -- see the file header
 *     "FLAG PERSISTENCE (Phase 13a)".
 *   - The `note`, if present, passes through the moderation pipeline
 *     BEFORE either write fires. A `'rejected'` outcome throws 422.
 *   - The `reason === 'other'` -> `note` requirement is re-checked here
 *     (defense in depth on top of the route-layer Zod refine).
 *
 * WRITE ORDER: status transition first, flag append second. Rationale
 * in the file header. The status transition is what removes the review
 * from the aggregate and from the public list; the flag append is
 * audit. If the append fails, the queue still works and a retried flag
 * re-appends cleanly.
 *
 * No notification fires -- the provider initiated the action themselves,
 * and the customer discovers the flag via their dashboard. If a future
 * product needs "your review was flagged", that is a separate
 * notification type.
 */
export async function flagReview(
  flaggerId: string,
  flaggerRole: 'provider' | 'customer' | 'admin',
  reviewId: string,
  input: FlagReviewInput,
): Promise<void> {
  const review = await reviewRepo.findById(reviewId);
  if (!review) {
    throw ApiError.notFound('Review not found');
  }

  const isReviewedProvider =
    flaggerRole === 'provider' && review.providerId.toString() === flaggerId;
  const isAdmin = flaggerRole === 'admin';

  if (!isReviewedProvider && !isAdmin) {
    throw ApiError.notFound('Review not found');
  }

  if (review.status !== 'published') {
    throw ApiError.unprocessableEntity(
      'Only published reviews can be flagged',
      ['reviewId: This review is not currently visible.'],
      { code: 'REVIEW_NOT_FLAGGABLE' },
    );
  }

  // -- Validate + moderate the note (Phase 13a) --
  //
  // The route-layer Zod schema requires `note` when `reason === 'other'`.
  // We re-check here so an internal caller (a future admin console, a
  // script) cannot bypass the requirement. Same defense-in-depth
  // discipline as `createQuotation`.
  if (input.reason === 'other') {
    if (input.note === undefined || input.note.trim().length === 0) {
      throw ApiError.unprocessableEntity(
        'A note is required when the flag reason is "other"',
        ['note: Explain the issue so an admin can act on it.'],
        { code: 'REVIEW_FLAG_NOTE_REQUIRED' },
      );
    }
  }

  let sanitizedNote: string | null = null;
  if (input.note !== undefined && input.note.trim().length > 0) {
    const moderated = await moderateReviewBody(input.note, flaggerId);
    sanitizedNote = moderated.body;
  }

  // -- Write 1: status transition --
  const updated = await reviewRepo.setReviewStatus(reviewId, 'flagged', null);
  if (!updated) {
    // Race with a concurrent delete. The `findById` above succeeded
    // moments ago; a null here means the row was removed in between.
    throw ApiError.notFound('Review not found');
  }

  // -- Write 2: append the flag record --
  //
  // `flaggerRole` is narrowed to 'provider' | 'admin' by the check
  // above -- the repository's `AppendReviewFlagData.flaggerRole` union
  // (`ReviewFlaggerRole`) accepts exactly those two values, so no cast
  // is needed.
  const narrowedRole: 'provider' | 'admin' = isAdmin ? 'admin' : 'provider';

  await reviewRepo.appendReviewFlag(reviewId, {
    flaggerId: new Types.ObjectId(flaggerId),
    flaggerRole: narrowedRole,
    reason: input.reason,
    note: sanitizedNote,
  });

  // Removing the review from `'published'` removes it from the
  // aggregate -- recompute so the provider's rating reflects the
  // pending moderation decision.
  await recomputeProviderRatingAggregate(review.providerId.toString());
}