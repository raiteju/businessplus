/**
 * @businessplus/web -- customer review detail page
 *
 * Renders `/dashboard/reviews/[id]` -- the full view of a single
 * review the customer has written.
 *
 * ---------------------------------------------------------------------
 * HEADER ANATOMY -- PROVIDER NAME, THEN SERVICE
 * ---------------------------------------------------------------------
 *
 *   "Your review of {providerName}" as the title; the service name
 *   moves to the subtitle alongside the reference number.
 *
 * ---------------------------------------------------------------------
 * THE REVIEW BODY IS AN INTERACTIVE CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The body card used to be inline read-only markup on this page.
 *   It is now `ReviewBodySection` -- a Client Component that owns
 *   three modes:
 *
 *     view                 -- read-only. Shows the body + Edit/Delete.
 *     editing              -- star picker + textarea + Save/Cancel.
 *     confirming-delete    -- inline confirm panel + Cancel/Confirm.
 *
 *   The component is a Client Component because it owns interactive
 *   state (mode, drafts, pending) that the Server Component above
 *   cannot. Same split as `CompleteJobButton` on the job detail page.
 *
 *   Delete navigates to `/dashboard/reviews` on success -- the review
 *   becomes `removed`, and refreshing this page would trigger the
 *   fetcher's `notFound()` branch.
 *
 *   The `bodyCard` / `bodyHeading` / `bodyText` / `bodyEmpty` CSS
 *   classes that used to live in this file's companion stylesheet are
 *   no longer referenced by this page -- the Client Component ships
 *   its own copy of the same names. The page's copies are dead rules
 *   and can be removed in a follow-up cleanup; leaving them costs a
 *   few bytes and no correctness.
 *
 * ---------------------------------------------------------------------
 * PHOTOS -- SHARED ReviewPhotoGrid COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Photos render through `components/shared/ReviewPhotoGrid`, a
 *   Client Component that owns the thumbnail grid + a portalled
 *   full-viewport lightbox. Before this revision, the page carried
 *   a "Photos (N)" note that said image display was coming soon --
 *   the visible symptom of the Cloudinary read-side URL builder
 *   being missing (handoff Known Issue C).
 *
 *   The grid is a Client Component because opening the lightbox
 *   flips a piece of state that the Server Component above cannot
 *   hold. The page stays a Server Component; this is a leaf client
 *   island, same pattern as `ReviewBodySection`.
 *
 *   `photoPublicIds` is passed through unchanged. The grid drops
 *   any input it cannot turn into a URL (empty string, misconfigured
 *   cloud name) and renders nothing when the whole list drops, so
 *   no outer "if photos exist" guard is needed here.
 *
 * ---------------------------------------------------------------------
 * THE REPLY SECTION IS ALWAYS RENDERED
 * ---------------------------------------------------------------------
 *
 *   The page shows ONE of two states for the provider's reply:
 *
 *     hasProviderReply === true   -> ReplyCard (blue left accent)
 *     hasProviderReply === false  -> WaitingForReplyCard (muted, dashed)
 *
 *   Before that revision, the section was gated -- an absent reply
 *   rendered NOTHING. That silence read as "nothing is happening".
 *
 * ---------------------------------------------------------------------
 * SCOPE -- READ + EDIT/DELETE (via client)
 * ---------------------------------------------------------------------
 *
 *   In:
 *     - Auth gate via `requireSession()`
 *     - 404 for a missing / removed / non-owned review (`notFound()`)
 *     - Breadcrumb: My Jobs / Reviews / Review
 *     - Header: provider name + service name + submitted date + ref
 *     - Status pill (only for non-published states)
 *     - Star rating (1-5 filled + empty)
 *     - Review body section (Client Component -- view/edit/delete)
 *     - Photo grid + lightbox (Client Component, shared)
 *     - Provider reply card OR waiting-for-reply card
 *     - Back link to the job that produced this review
 *
 *   Out (deferred):
 *     - Nothing photo-related left on this page.
 *
 * ---------------------------------------------------------------------
 * WHICH NULL CASES THE FETCHER COLLAPSES
 * ---------------------------------------------------------------------
 *
 *   `fetchReview(id)` returns `null` for 401, 404, and any other
 *   indistinguishable failure. This page treats every null as
 *   `notFound()`.
 *
 * ---------------------------------------------------------------------
 * STATUS PILL IS ONLY FOR NON-PUBLISHED
 * ---------------------------------------------------------------------
 *
 *   `pending` / `flagged` / `rejected` / `removed` are the states a
 *   customer might land on and wonder about. `published` is the
 *   happy path -- a pill would just be noise.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   No `'use client'`. The interactive sub-tree is isolated to
 *   `<ReviewBodySection>` and `<ReviewPhotoGrid>`.
 */

import type { Metadata } from 'next';

import { notFound } from 'next/navigation';

import type { Review, ReviewStatus } from '@businessplus/shared-types';

import { ReviewBodySection } from '../../../../../../components/dashboard/ReviewBodySection';
import { ReviewPhotoGrid } from '../../../../../../components/shared/ReviewPhotoGrid';
import { LocalTime } from '../../../../../../components/shared/LocalTime';
import { fetchReview } from '../../../../../../lib/review';
import { requireSession } from '../../../../../../lib/session';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Review',
  description: 'The full text of a review you left for a provider.',
};

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface ReviewDetailPageProps {
  readonly params: Promise<{ readonly id: string }>;
}

// -----------------------------------------------------------------------------
// Status pill class map
// -----------------------------------------------------------------------------

const STATUS_PILL_CLASS: Record<ReviewStatus, string> = {
  pending: styles.statusPillPending ?? '',
  published: styles.statusPillPublished ?? '',
  flagged: styles.statusPillFlagged ?? '',
  rejected: styles.statusPillRejected ?? '',
  removed: styles.statusPillRemoved ?? '',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function ReviewDetailPage({
  params,
}: ReviewDetailPageProps) {
  await requireSession();
  const { id } = await params;

  const review = await fetchReview(id);
  if (review === null) {
    notFound();
  }

  const showStatusPill = review.status !== 'published';

  return (
    <div className="container">
      {/* -- Breadcrumb -- */}
      <nav className={styles.breadcrumb} aria-label="Breadcrumb">
        <a href="/dashboard" className={styles.breadcrumbLink}>
          My Jobs
        </a>
        <span aria-hidden="true" className={styles.breadcrumbSep}>
          /
        </span>
        <a
          href="/dashboard/reviews"
          className={styles.breadcrumbLink}
        >
          Reviews
        </a>
        <span aria-hidden="true" className={styles.breadcrumbSep}>
          /
        </span>
        <span className={styles.breadcrumbCurrent}>Review</span>
      </nav>

      {/* -- Header -- */}
      <header className={styles.header}>
        <div className={styles.headerMain}>
          <h1 className={styles.title}>
            Your review of{' '}
            <span className={styles.titleService}>
              {review.providerName}
            </span>
          </h1>
          {showStatusPill && <StatusPill status={review.status} />}
        </div>
        <p className={styles.subtitle}>
          <span className={styles.subtitleService}>
            {review.serviceName}
          </span>
          {' - '}
          Submitted <LocalTime iso={review.createdAt} />
          {' - '}
          Reference {review.refNumber}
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

      {/* -- Review body -- interactive, Client Component -- */}
      <ReviewBodySection
        reviewId={review.id}
        initialRating={review.rating}
        initialBody={review.body}
      />

      {/*
        -- Photos --
        The shared grid renders its own section heading and drops
        any photo it cannot resolve to a URL. When every photo
        drops, the grid returns null -- no orphan heading. No outer
        guard needed here.
      */}
      <ReviewPhotoGrid photoPublicIds={review.photoPublicIds} />

      {/* -- Reply section -- ALWAYS renders. See file header. -- */}
      {review.providerReply !== null ? (
        <ReplyCard review={review} />
      ) : (
        <WaitingForReplyCard providerName={review.providerName} />
      )}

      {/* -- Back to the job -- */}
      <div className={styles.backWrap}>
        <a
          href={`/dashboard/jobs/${review.quoteRequestId}`}
          className={styles.backLink}
        >
          &larr; Back to {review.refNumber}
        </a>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Reply card (read-only -- shown when the provider HAS replied)
// -----------------------------------------------------------------------------

function ReplyCard({ review }: { readonly review: Review }) {
  const reply = review.providerReply!;

  return (
    <section
      className={styles.replyCard}
      aria-labelledby="review-reply-heading"
    >
      <h2 id="review-reply-heading" className={styles.replyHeading}>
        Provider&rsquo;s reply
      </h2>
      <p className={styles.replyMeta}>
        <LocalTime iso={reply.createdAt} />
      </p>
      <p className={styles.replyBody}>{reply.body}</p>
    </section>
  );
}

// -----------------------------------------------------------------------------
// Waiting-for-reply card (shown when the provider HAS NOT replied yet)
// -----------------------------------------------------------------------------

function WaitingForReplyCard({
  providerName,
}: {
  readonly providerName: string;
}) {
  return (
    <section
      className={styles.waitingCard}
      aria-labelledby="review-waiting-heading"
    >
      <h2 id="review-waiting-heading" className={styles.waitingHeading}>
        Waiting for reply
      </h2>
      <p className={styles.waitingBody}>
        {providerName} hasn&rsquo;t replied yet. You&rsquo;ll get an
        email when they do.
      </p>
    </section>
  );
}

// -----------------------------------------------------------------------------
// Status pill
// -----------------------------------------------------------------------------

function StatusPill({ status }: { readonly status: ReviewStatus }) {
  return (
    <span
      className={`${styles.statusPill} ${STATUS_PILL_CLASS[status]}`}
      aria-label={`Status: ${statusLabel(status)}`}
    >
      {statusLabel(status)}
    </span>
  );
}

function statusLabel(status: ReviewStatus): string {
  switch (status) {
    case 'pending':
      return 'Pending review';
    case 'published':
      return 'Published';
    case 'flagged':
      return 'Under review';
    case 'rejected':
      return 'Hidden by moderators';
    case 'removed':
      return 'Removed';
  }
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