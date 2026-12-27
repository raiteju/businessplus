/**
 * @businessplus/web -- provider review detail + reply form
 *
 * Renders `/provider/reviews/[id]` -- the full view of a single
 * review the provider has received, with an inline reply form when
 * the review has not yet been replied to.
 *
 * ---------------------------------------------------------------------
 * HEADER ANATOMY -- MIRROR OF THE CUSTOMER DETAIL PAGE
 * ---------------------------------------------------------------------
 *
 *   The customer detail page (`/dashboard/reviews/[id]`) leads with
 *   "Your review of {providerName}". This page leads with
 *   "Review from {customerName}" -- the counterparty, flipped.
 *
 *   `customerName` is FIRST NAME ONLY on the wire (extracted in the
 *   API mapper). See `shared-types/src/review.ts` "FIRST-NAME-ONLY
 *   POLICY".
 *
 * ---------------------------------------------------------------------
 * THE REPLIES-ONCE MODEL
 * ---------------------------------------------------------------------
 *
 *   The API enforces "one reply per review". This page enforces the
 *   same rule at the UI layer:
 *
 *     hasProviderReply === false  -> show the reply form
 *     hasProviderReply === true   -> show the existing reply, no form
 *
 *   The two states are mutually exclusive by construction.
 *
 * ---------------------------------------------------------------------
 * FLAG SECTION -- PUBLISHED-ONLY
 * ---------------------------------------------------------------------
 *
 *   A small "Report this review" affordance lives at the bottom of
 *   the page, rendered ONLY when `review.status === 'published'`:
 *
 *     - The API rejects flagging a non-published review with 422
 *       `REVIEW_NOT_FLAGGABLE`. Gating the render avoids presenting
 *       a control that would immediately fail.
 *     - A review already `'flagged'`, `'rejected'`, or `'removed'`
 *       is either under moderation or hidden -- the report action
 *       is meaningless in those states.
 *     - A `'pending'` review (pre-auto-publish, when a future
 *       PlatformConfig toggle lands) is not yet public either.
 *
 *   Placement is BELOW the reply section. Reporting is a rare-path
 *   action, not a primary one -- it does not compete with the reply
 *   form for attention.
 *
 * ---------------------------------------------------------------------
 * WHY THE PAGE CAN ASSUME OWNERSHIP
 * ---------------------------------------------------------------------
 *
 *   `fetchReview(id)` hits `GET /reviews/:id`. The service allows:
 *
 *     admin    -> always
 *     customer -> must own the review
 *     provider -> must be the review's subject
 *
 *   A provider requesting a foreign review's detail gets a 404.
 *
 * ---------------------------------------------------------------------
 * SUBTITLE REFERENCE IS PLAIN TEXT, NOT A LINK
 * ---------------------------------------------------------------------
 *
 *   The `Review` DTO does not carry `assignmentId`, so there is no
 *   correct route from a review back to the lead that produced it.
 *
 * ---------------------------------------------------------------------
 * PHOTOS -- SHARED ReviewPhotoGrid COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Photos render through `components/shared/ReviewPhotoGrid`, the
 *   same Client Component the customer review detail page uses. It
 *   owns the thumbnail grid plus a portalled full-viewport lightbox
 *   with prev/next navigation.
 *
 *   Before this revision, the page carried a "Photos (N)" note that
 *   said image display was coming soon -- the visible symptom of the
 *   Cloudinary read-side URL builder being missing (handoff Known
 *   Issue C). That builder now exists (`lib/cloudinary-url.ts`) and
 *   the placeholder note is gone on both review detail pages.
 *
 *   `photoPublicIds` is passed through unchanged. The grid drops any
 *   input it cannot resolve to a URL (empty string, misconfigured
 *   cloud name) and renders nothing when the entire list drops, so
 *   no outer "if photos exist" guard is needed here.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS PAGE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - Does NOT expose a "delete reply" action -- replies are
 *     permanent once posted.
 *   - Does NOT link back to the original lead. The `Review` DTO
 *     does not carry `assignmentId` (handoff Known Issue R).
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT WITH THREE EMBEDDED CLIENT COMPONENTS
 * ---------------------------------------------------------------------
 *
 *   This page is a Server Component: auth via `getCurrentUser()`,
 *   data via `fetchReview(id)`, HTML rendered statically. Three
 *   client components are embedded at their natural boundaries:
 *
 *     - ReviewPhotoGrid   -- thumbnails + lightbox state
 *     - ReviewReplyForm   -- textarea + submit state
 *     - FlagReviewForm    -- collapsed/expanded report form state
 */

import type { Metadata } from 'next';

import { notFound, redirect } from 'next/navigation';

import type { Review } from '@businessplus/shared-types';

import { FlagReviewForm } from '../../../../../components/provider/FlagReviewForm';
import { ReviewReplyForm } from '../../../../../components/provider/ReviewReplyForm';
import { ReviewPhotoGrid } from '../../../../../components/shared/ReviewPhotoGrid';
import { getCurrentUser } from '../../../../../lib/auth';
import { LocalTime } from '../../../../../components/shared/LocalTime';
import { fetchReview } from '../../../../../lib/review';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Review',
  description:
    'The full text of a customer review, with the option to reply.',
};

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface ProviderReviewDetailPageProps {
  readonly params: Promise<{ readonly id: string }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function ProviderReviewDetailPage({
  params,
}: ProviderReviewDetailPageProps) {
  const user = await getCurrentUser();
  if (user === null || user.role !== 'provider') {
    redirect('/');
  }

  const { id } = await params;
  const review = await fetchReview(id);
  if (review === null) {
    notFound();
  }

  const showFlagForm = review.status === 'published';

  return (
    <div className="container">
      {/* -- Breadcrumb -- */}
      <nav className={styles.breadcrumb} aria-label="Breadcrumb">
        <a href="/provider" className={styles.breadcrumbLink}>
          Dashboard
        </a>
        <span aria-hidden="true" className={styles.breadcrumbSep}>
          /
        </span>
        <a href="/provider/reviews" className={styles.breadcrumbLink}>
          Reviews
        </a>
        <span aria-hidden="true" className={styles.breadcrumbSep}>
          /
        </span>
        <span className={styles.breadcrumbCurrent}>
          {review.refNumber}
        </span>
      </nav>

      {/* -- Header -- */}
      <header className={styles.header}>
        <div className={styles.headerMain}>
          <h1 className={styles.title}>
            Review from{' '}
            <span className={styles.titleService}>
              {review.customerName}
            </span>
          </h1>
          {review.hasProviderReply ? (
            <span
              className={`${styles.statusPill} ${styles.statusPillReplied}`}
            >
              Replied
            </span>
          ) : (
            <span
              className={`${styles.statusPill} ${styles.statusPillAwaiting}`}
            >
              Awaiting reply
            </span>
          )}
        </div>
        <p className={styles.subtitle}>
          <span className={styles.subtitleService}>
            {review.serviceName}
          </span>
          {' - received '}
          <LocalTime iso={review.createdAt} />
          {' - Reference '}
          <span className={styles.metaValue}>{review.refNumber}</span>
        </p>
      </header>

      {/* -- Rating -- */}
      <section
        className={styles.ratingCard}
        aria-label={`Rating: ${review.rating} out of 5`}
      >
        <Stars rating={review.rating} />
        <span className={styles.ratingText}>
          {review.rating} out of 5
        </span>
      </section>

      {/* -- Review body -- */}
      <section
        className={styles.bodyCard}
        aria-labelledby="review-body-heading"
      >
        <h2 id="review-body-heading" className={styles.bodyHeading}>
          What {review.customerName} wrote
        </h2>
        {review.body !== null && review.body.trim().length > 0 ? (
          <p className={styles.bodyText}>{review.body}</p>
        ) : (
          <p className={styles.bodyEmpty}>
            The customer left a star rating without a written review.
          </p>
        )}
      </section>

      {/*
        -- Photos --
        The shared grid renders its own section heading and drops any
        photo it cannot resolve to a URL. When every photo drops, the
        grid returns null -- no orphan heading. No outer guard needed.
      */}
      <ReviewPhotoGrid photoPublicIds={review.photoPublicIds} />

      {/* -- Reply section -- */}
      {review.hasProviderReply && review.providerReply !== null ? (
        <ReplyCard review={review} />
      ) : (
        <ReplyFormSection review={review} />
      )}

      {/* -- Flag section -- only when the review is published -- */}
      {showFlagForm && (
        <div className={styles.flagWrap}>
          <FlagReviewForm reviewId={review.id} />
        </div>
      )}

      {/* -- Back to reviews -- */}
      <div className={styles.backWrap}>
        <a href="/provider/reviews" className={styles.backLink}>
          &larr; Back to reviews
        </a>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Reply card (read-only -- shown when the provider has already replied)
// -----------------------------------------------------------------------------

function ReplyCard({ review }: { readonly review: Review }) {
  const reply = review.providerReply!;

  return (
    <section
      className={styles.replyCard}
      aria-labelledby="review-reply-heading"
    >
      <h2 id="review-reply-heading" className={styles.replyHeading}>
        Your reply
      </h2>
      <p className={styles.replyMeta}>
        Posted <LocalTime iso={reply.createdAt} />
      </p>
      <p className={styles.replyBody}>{reply.body}</p>
      <p className={styles.replyNote}>
        Replies are permanent once posted and cannot be edited or
        deleted.
      </p>
    </section>
  );
}

// -----------------------------------------------------------------------------
// Reply form section (shown when the provider has not yet replied)
// -----------------------------------------------------------------------------

function ReplyFormSection({ review }: { readonly review: Review }) {
  return (
    <section
      className={styles.formCard}
      aria-labelledby="review-reply-form-heading"
    >
      <h2
        id="review-reply-form-heading"
        className={styles.formHeading}
      >
        Your reply
      </h2>
      <p className={styles.formIntro}>
        You can reply once to this review. Your reply is visible to the
        customer and appears alongside the review on your profile.
      </p>
      <ReviewReplyForm reviewId={review.id} />
    </section>
  );
}

// -----------------------------------------------------------------------------
// Stars
// -----------------------------------------------------------------------------

function Stars({ rating }: { readonly rating: number }) {
  const clamped = Math.max(0, Math.min(5, Math.round(rating)));

  return (
    <span className={styles.stars} aria-hidden="true">
      {[1, 2, 3, 4, 5].map((n) => (
        <StarIcon
          key={n}
          filled={n <= clamped}
          className={
            n <= clamped ? styles.starFilled : styles.starEmpty
          }
        />
      ))}
    </span>
  );
}

function StarIcon({
  filled,
  className,
}: {
  readonly filled: boolean;
  readonly className?: string;
}) {
  const path =
    'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z';

  return (
    <svg
      className={className}
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 0 : 1.5}
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}