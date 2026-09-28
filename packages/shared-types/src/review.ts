/**
 * Review and rating contracts.
 *
 * A Review is left by a customer after a job item is completed and
 * awarded. Reviews feed the provider's `rating` and `reviewCount`,
 * which in turn influence the 3-Match algorithm's ranking score.
 *
 * Reviews are only allowed for items the customer actually awarded
 * and completed -- never for arbitrary providers. This is what makes
 * the rating signal trustworthy.
 *
 * Phase 11 additions:
 *   - `ReviewFlagReason` union -- tightens `FlagReviewInput.reason`
 *     from a free-form `string` into a closed, filterable set.
 *   - `ReviewSortField` union + `ReviewListQuery` -- one query
 *     contract shared by the public provider-review list and the
 *     customer's private review history.
 *
 * Phase 13a additions:
 *   - `ReviewFlaggerRole` union -- the two roles that can flag a
 *     review (the reviewed provider, and admins).
 *   - `ReviewFlag` DTO -- the wire representation of one flag record.
 *   - `AdminReviewView` -- `Review` extended with the flag list. Only
 *     the Phase 13c admin endpoints return this shape.
 *
 * Phase 22 additions:
 *   - `Review.providerName` -- the provider's display name,
 *     snapshotted at review creation time. The storage layer has
 *     always carried this (see `InsertReviewData.providerDisplayName`
 *     in `review.repository.ts`); the wire DTO now surfaces it.
 *
 *     Why a snapshot, not a live join: a review must render
 *     correctly even after the provider renames their business or
 *     their account is deleted. Snapshotting matches the pattern
 *     already used for `serviceName` / `serviceSlug` / `refNumber`.
 *
 *     This is a pure wire-mapping addition -- no storage migration is
 *     required. Every review document already carries the field.
 *
 *   - `Review.customerName` -- the customer's display name, ALSO
 *     snapshotted at review creation time. Storage carries the full
 *     name (see `InsertReviewData.customerName`); the WIRE value is
 *     FIRST NAME ONLY.
 *
 *     FIRST-NAME-ONLY POLICY (locked Phase 22):
 *     The provider already knows the customer's full name -- this
 *     person was their client on the quote request that produced the
 *     review. The review list is a memory aid, not a new identity
 *     reveal. But a full name in a review LIST surface (which shows
 *     many rows at once) is a different exposure than the same name
 *     on the private lead the provider earned. First-name-only keeps
 *     the surface honest about its purpose.
 *
 *     The extraction (full -> first token) lives in the API mapper
 *     (`toWireReview` in `review.service.ts`). A future policy change
 *     (full name, or "A customer") is a one-line change in that
 *     mapper -- no storage migration, no wire-shape change.
 *
 *     The customer-facing surfaces never render `customerName` (the
 *     customer knows their own name). Only the provider list and
 *     detail pages consume it.
 *
 * Every pre-Phase-11 export is preserved byte-for-byte so no
 * downstream import breaks.
 */

// ─────────────────────────────────────────────────────────────
// Review
// ─────────────────────────────────────────────────────────────

/**
 * The full review document shape returned to clients.
 *
 * NOTE: deliberately does NOT carry a `flags` field. Flag records are
 * moderation data -- visible only to the reviewed provider and to
 * admins (see `AdminReviewView`).
 */
export interface Review {
  readonly id: string;

  /** The customer who wrote the review. */
  readonly customerId: string;

  /**
   * The customer's display name. FIRST NAME ONLY on the wire.
   *
   * Consumed exclusively by the provider-side review surfaces
   * (`/provider/reviews` and `/provider/reviews/[id]`) as the primary
   * card title. The customer-facing surfaces ignore it (the customer
   * already knows who they are).
   *
   * See the file header for the FIRST-NAME-ONLY POLICY rationale and
   * the "extraction lives in the API mapper" note.
   */
  readonly customerName: string;

  /** The provider being reviewed. */
  readonly providerId: string;

  /**
   * The provider's display name, snapshotted at review creation time.
   *
   * Rendered as the primary label on the review card in both list
   * surfaces (`/dashboard/reviews` for customers, `/provider/reviews`
   * for providers). Distinct from `serviceName`, which describes what
   * the review was about rather than who was reviewed.
   *
   * A snapshot, not a live join -- see the file header.
   */
  readonly providerName: string;

  /**
   * The quote request that led to this review. Used to prevent
   * duplicate reviews for the same job and to display the reference
   * number on the review card.
   */
  readonly quoteRequestId: string;
  readonly refNumber: string;

  /**
   * The specific item within the quote request. Each item gets its
   * own review -- a customer reviewing a completed plumbing job
   * doesn't automatically rate the cleaning job from the same
   * request.
   */
  readonly itemId: string;

  /**
   * The awarded quotation that this review is attached to.
   * Guarantees the review is tied to a real transaction.
   */
  readonly quotationId: string;

  /**
   * The service the review is about, snapshotted for rendering.
   * Snapshots (not live joins) so a review still renders correctly
   * after a catalog rename or a service soft-delete.
   */
  readonly serviceName: string;
  readonly serviceSlug: string;

  /**
   * 1-5 star rating. Integer -- no half-stars.
   *
   * TypeScript's `number` can't express a 1-5 integer range, so
   * runtime validation (Zod) is the enforcement layer.
   */
  readonly rating: number;

  /**
   * The customer's written review. Passed through the anti-bypass
   * moderation pipeline before storage. Optional -- a customer can
   * leave a star rating without text.
   */
  readonly body: string | null;

  /**
   * Cloudinary public IDs for customer-uploaded photos of the
   * completed work. Optional.
   */
  readonly photoPublicIds: readonly string[];

  /**
   * Whether the provider has posted a reply. Denormalized flag so
   * the customer's review list can show a "Provider replied" badge
   * without a second query.
   */
  readonly hasProviderReply: boolean;

  /**
   * The provider's reply to this review, if any. Stored on the
   * review document rather than a separate collection because
   * there's a strict 1:1 relationship.
   */
  readonly providerReply: ReviewReply | null;

  /**
   * Moderation state. `published` reviews appear publicly; `pending`
   * and `flagged` are visible only to the customer and admin until
   * reviewed.
   */
  readonly status: ReviewStatus;

  /**
   * When the review was published. Null until an admin approves it
   * (if moderation is on) or immediately after submission (if the
   * auto-publish threshold is met).
   */
  readonly publishedAt: string | null;

  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * Moderation state of a review.
 *
 * - `pending`   -- awaiting review (new provider or flagged content)
 * - `published` -- visible publicly
 * - `flagged`   -- reported by the provider; under admin review
 * - `rejected`  -- hidden by admin (spam, abuse, off-topic)
 * - `removed`   -- removed by the author
 */
export type ReviewStatus =
  | 'pending'
  | 'published'
  | 'flagged'
  | 'rejected'
  | 'removed';

// ─────────────────────────────────────────────────────────────
// Provider reply
// ─────────────────────────────────────────────────────────────

/**
 * A provider's reply to a review. One per review. Moderated.
 *
 * Providers can reply once per review. They cannot edit after
 * publishing, because editing a reply after the fact would let a
 * provider rewrite history in response to customer complaints.
 */
export interface ReviewReply {
  readonly id: string;
  readonly providerId: string;
  readonly body: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Review flags (Phase 13a)
// ─────────────────────────────────────────────────────────────

/**
 * The two roles that can flag a review.
 *
 * Mirrors the storage enum in `Review.model.ts`. Same "one source of
 * truth, referenced from both sides" discipline as
 * `REVIEW_STATUSES` / `ReviewStatus`.
 */
export type ReviewFlaggerRole = 'provider' | 'admin';

/**
 * One flag record on a review.
 *
 * The wire representation of the `flags[]` subdocument in
 * `Review.model.ts`. `_id` is surfaced as `id` -- the codebase-wide
 * convention on every wire DTO.
 */
export interface ReviewFlag {
  readonly id: string;

  /**
   * The user who submitted the flag. Either the reviewed provider's
   * User id, or an admin's User id.
   */
  readonly flaggerId: string;

  /** The flagger's role at the time of the flag. */
  readonly flaggerRole: ReviewFlaggerRole;

  /** Why the review was flagged. Closed union. */
  readonly reason: ReviewFlagReason;

  /**
   * Optional free-text explanation. Required at the route layer when
   * `reason === 'other'`; null for every other reason unless the
   * flagger supplied additional context.
   */
  readonly note: string | null;

  readonly createdAt: string;
}

/**
 * The admin-scoped view of a review: the public `Review` plus the
 * moderation-only flag list.
 *
 * Only the Phase 13c admin endpoints return this shape. Every
 * non-admin endpoint keeps returning `Review`.
 */
export type AdminReviewView = Review & {
  readonly flags: readonly ReviewFlag[];
};

// ─────────────────────────────────────────────────────────────
// Comments (public discussion)
// ─────────────────────────────────────────────────────────────

/**
 * A public comment on a review.
 *
 * Distinct from the provider's reply. Comments can come from anyone
 * (other customers, the platform team, moderators) and form a
 * discussion thread. The provider reply is a special, single,
 * authoritative response.
 */
export interface ReviewComment {
  readonly id: string;
  readonly reviewId: string;
  readonly authorId: string;
  readonly authorName: string;
  readonly authorAvatarPublicId: string | null;
  readonly authorRole: 'customer' | 'provider' | 'admin';
  readonly body: string;
  readonly status: ReviewStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─────────────────────────────────────────────────────────────
// Rating summary
// ─────────────────────────────────────────────────────────────

/**
 * Aggregated rating summary for a provider.
 *
 * Cached on `ProviderProfile` as `rating` / `reviewCount` -- this
 * shape is returned alongside reviews when the client needs the
 * full breakdown.
 */
export interface RatingSummary {
  readonly average: number;
  readonly total: number;

  /**
   * Count of reviews at each star level. `distribution[5]` is the
   * number of 5-star reviews. Index 0 is unused (no 0-star reviews).
   */
  readonly distribution: readonly number[];
}

// ─────────────────────────────────────────────────────────────
// Input DTOs
// ─────────────────────────────────────────────────────────────

/**
 * Request body for `POST /reviews`.
 *
 * The API resolves `providerId`, `providerName`, `customerName`,
 * `serviceName`, and all other denormalized fields from the
 * referenced `quotationId` -- the client only supplies the raw rating
 * and message. This makes it impossible for a client to review a
 * provider they didn't hire.
 */
export interface CreateReviewInput {
  readonly quotationId: string;
  readonly rating: number;
  readonly body?: string;
  readonly photoPublicIds?: readonly string[];
}

/**
 * Request body for `PATCH /reviews/:id`.
 *
 * Customers can edit their review within a limited window (typically
 * 7 days). After that, edits are locked to prevent rating gaming --
 * a customer can't improve a bad review to extract favors from the
 * provider.
 */
export interface UpdateReviewInput {
  readonly rating?: number;
  readonly body?: string;
  readonly photoPublicIds?: readonly string[];
}

/**
 * Request body for `POST /reviews/:id/reply` (provider only).
 */
export interface CreateReviewReplyInput {
  readonly body: string;
}

/**
 * Reason a review is being flagged.
 *
 * A closed union (rather than a free-form string) so that:
 *   1. Phase 13's admin console can filter / bucket flags without
 *      parsing free text.
 *   2. A future analytics pass can count `abuse` vs `spam` reliably.
 *   3. The `other` bucket forces the reporter to describe the issue
 *      in `FlagReviewInput.note` -- which itself passes through the
 *      moderation pipeline.
 */
export type ReviewFlagReason =
  | 'spam'
  | 'abuse'
  | 'off_topic'
  | 'false_information'
  | 'conflict_of_interest'
  | 'other';

/**
 * Request body for `POST /reviews/:id/flag`.
 *
 * Flagging is open to the review's provider and to admins (Phase 13
 * disputes). A customer cannot flag their own review.
 */
export interface FlagReviewInput {
  readonly reason: ReviewFlagReason;

  /**
   * Optional free-text explanation. Moderated. Required at the
   * route layer when `reason === 'other'`; optional otherwise.
   */
  readonly note?: string;
}

// ─────────────────────────────────────────────────────────────
// List / sort contracts
// ─────────────────────────────────────────────────────────────

/**
 * Sort order for the public review list.
 *
 * - `recent`      -- newest first (default)
 * - `rating_high` -- 5-star to 1-star, tiebreak by recency
 * - `rating_low`  -- 1-star to 5-star, tiebreak by recency
 * - `helpful`     -- RESERVED; lands when review-upvote counts ship.
 *                   Accepted by the validator today, mapped to
 *                   `recent` until the upvote collection exists.
 */
export type ReviewSortField =
  | 'recent'
  | 'rating_high'
  | 'rating_low'
  | 'helpful';

/**
 * Query filters for `GET /reviews` and `GET /reviews/me`.
 *
 * All fields are optional. The route layer validates ranges with
 * Zod, then merges these with the standard `page` / `pageSize`
 * pagination fields from `PaginationQuery` (see `api.ts`) to build
 * the repository query.
 */
export interface ReviewListQuery {
  readonly providerId?: string;
  readonly customerId?: string;
  readonly serviceSlug?: string;
  readonly status?: ReviewStatus;
  readonly minRating?: number;
  readonly maxRating?: number;
  readonly sort?: ReviewSortField;
}