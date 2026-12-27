/**
 * @businessplus/web -- customer reviews list
 *
 * Renders `/dashboard/reviews` -- the customer's full review history,
 * newest first. The list is the entry point to each individual review
 * detail page at `/dashboard/reviews/[id]`.
 *
 * ---------------------------------------------------------------------
 * ROUTE RELATIONSHIP
 * ---------------------------------------------------------------------
 *
 *   /dashboard/reviews            this file          (list)
 *   /dashboard/reviews/[id]       sibling directory  (detail)
 *
 *   Next.js App Router handles the two paths without collision:
 *   `reviews/page.tsx` matches the exact segment, `reviews/[id]/page.tsx`
 *   matches a deeper segment.
 *
 * ---------------------------------------------------------------------
 * CARD ANATOMY -- PROVIDER NAME, THEN SERVICE, THEN JOB
 * ---------------------------------------------------------------------
 *
 *   Three columns:
 *
 *     [ avatar ] [ title / meta / rating ] [ Read Full Review ]
 *
 *   The title is the PROVIDER'S display name (`Review.providerName`) --
 *   the review is about the provider, so the provider leads. The
 *   service name moves to the meta line, alongside Job ID and date.
 *
 *     Spectrum Touch Technical Services     <- title (provider)
 *     Plumbing Repair - REF-JB00007 - ...   <- meta (service + job + date)
 *     ★★★★★ 4.8 out of 5                    <- rating
 *
 *   Chain of context: provider -> service -> job reference -> date.
 *   Each link is a "what was this?" narrowing for the eye.
 *
 *   `providerName` is a snapshot, not a live join -- see the
 *   shared-types `Review` interface. The avatar's first-letter
 *   placeholder derives from the same field, so the initial matches
 *   the title.
 *
 * ---------------------------------------------------------------------
 * URL-AS-STATE, TWO PARAMS
 * ---------------------------------------------------------------------
 *
 *   ?sort=recent|rating_high|rating_low   (default: recent)
 *   ?page=N                                (default: 1)
 *
 *   No client state. Sort and pagination are plain `<a>` links --
 *   cacheable, shareable, consistent with `/dashboard/jobs`,
 *   `/provider/leads`, and both notification inboxes.
 *
 *   `helpful` is a valid `ReviewSortField` but is currently reserved
 *   by the API (see `shared-types/review.ts`) -- it maps to `recent`
 *   server-side. The Web tabs omit it until the upvote feature ships.
 *
 * ---------------------------------------------------------------------
 * THREE SORT TABS, NOT FIVE
 * ---------------------------------------------------------------------
 *
 *   The API accepts four sort fields; `helpful` is reserved. Three
 *   tabs remain: recent / rating_high / rating_low.
 *
 *   No "unread" tab (reviews are not read/unread). No status tab
 *   (the customer sees their own reviews regardless of moderation
 *   state -- a pending review is still their review).
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   No `'use client'`. All data loads server-side; the list renders
 *   as static HTML. The `(standard)` layout already declares
 *   `force-dynamic`, so no page-level directive is needed.
 */

import type { Metadata } from 'next';

import { redirect } from 'next/navigation';

import type { Review, ReviewSortField } from '@businessplus/shared-types';

import { getCurrentUser } from '../../../../../lib/auth';
import { LocalTime } from '../../../../../components/shared/LocalTime';
import { fetchMyReviews } from '../../../../../lib/review';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Reviews',
  description:
    'Every review you have left for a provider, newest first.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Rows per page. Matches `/dashboard/jobs`, `/provider/leads`, and
 * both notification inboxes.
 */
const PAGE_SIZE = 20;

/**
 * Sort tab definitions. `slug` is what appears in the URL; `sort`
 * is what the fetcher receives.
 */
interface SortTab {
  readonly slug: string;
  readonly label: string;
  readonly sort: ReviewSortField;
}

const SORT_TABS: readonly SortTab[] = [
  { slug: 'recent', label: 'Recent', sort: 'recent' },
  { slug: 'rating_high', label: 'Highest rated', sort: 'rating_high' },
  { slug: 'rating_low', label: 'Lowest rated', sort: 'rating_low' },
];

const DEFAULT_SORT_SLUG = 'recent';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface ReviewsPageProps {
  readonly searchParams: Promise<{
    readonly sort?: string | string[];
    readonly page?: string | string[];
  }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function ReviewsPage({
  searchParams,
}: ReviewsPageProps) {
  const user = await getCurrentUser();
  if (user === null || user.role !== 'customer') {
    redirect('/');
  }

  const params = await searchParams;
  const sortSlug = pickString(params.sort) ?? DEFAULT_SORT_SLUG;
  const tab = findSortTab(sortSlug) ?? findSortTab(DEFAULT_SORT_SLUG)!;
  const requestedPage = parsePageNumber(pickString(params.page));

  const result = await fetchMyReviews({
    page: requestedPage,
    pageSize: PAGE_SIZE,
    sort: tab.sort,
  });

  const reviews: readonly Review[] = result?.items ?? [];
  const totalItems = result?.totalItems ?? 0;
  const totalPages = result?.totalPages ?? 0;
  const currentPage = result?.page ?? 1;
  const hasNextPage = result?.hasNextPage ?? false;
  const hasPrevPage = result?.hasPrevPage ?? false;

  const rangeStart =
    totalItems === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const rangeEnd =
    totalItems === 0 ? 0 : rangeStart + reviews.length - 1;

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
        <span className={styles.breadcrumbCurrent}>Reviews</span>
      </nav>

      {/* -- Header -- */}
      <header className={styles.header}>
        <h1 className={styles.title}>Reviews</h1>
        <p className={styles.subtitle}>
          {totalItems === 0
            ? 'Nothing to show here.'
            : `Showing ${rangeStart}-${rangeEnd} of ${totalItems} ${
                totalItems === 1 ? 'review' : 'reviews'
              }.`}
        </p>
      </header>

      {/* -- Sort tabs -- */}
      {totalItems > 0 && (
        <nav className={styles.tabs} aria-label="Sort reviews">
          {SORT_TABS.map((t) => {
            const active = t.slug === tab.slug;
            return (
              <a
                key={t.slug}
                href={buildSortHref(t.slug)}
                className={
                  active
                    ? `${styles.tab} ${styles.tabActive}`
                    : styles.tab
                }
                aria-current={active ? 'page' : undefined}
              >
                {t.label}
              </a>
            );
          })}
        </nav>
      )}

      {/* -- Rows -- */}
      {reviews.length === 0 ? (
        <EmptyReviews />
      ) : (
        <>
          <ul className={styles.reviewList}>
            {reviews.map((review) => (
              <li key={review.id}>
                <ReviewCard review={review} />
              </li>
            ))}
          </ul>

          {totalPages > 1 && (
            <nav className={styles.pagination} aria-label="Pagination">
              <PageLink
                href={
                  hasPrevPage
                    ? buildPageHref(tab.slug, currentPage - 1)
                    : null
                }
                label="Previous"
                direction="prev"
              />
              <span className={styles.pageIndicator}>
                Page {currentPage} of {totalPages}
              </span>
              <PageLink
                href={
                  hasNextPage
                    ? buildPageHref(tab.slug, currentPage + 1)
                    : null
                }
                label="Next"
                direction="next"
              />
            </nav>
          )}
        </>
      )}

      {/* -- Back to dashboard -- */}
      <div className={styles.backWrap}>
        <a href="/dashboard" className={styles.backLink}>
          &larr; Back to dashboard
        </a>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Review card
//
// Three-column grid:
//
//   [ avatar ] [ provider name / service + job + date / stars ] [ CTA ]
//
// The avatar initial derives from the provider's name -- the same
// field that renders as the card title.
// -----------------------------------------------------------------------------

function ReviewCard({ review }: { readonly review: Review }) {
  const initial = firstLetter(review.providerName);
  const jobHref = `/dashboard/jobs/${review.quoteRequestId}`;
  const detailHref = `/dashboard/reviews/${review.id}`;

  return (
    <article className={styles.card}>
      <div className={styles.avatar} aria-hidden="true">
        <span className={styles.avatarInitial}>{initial}</span>
      </div>

      <div className={styles.cardBody}>
        <h2 className={styles.cardTitle}>{review.providerName}</h2>
        <p className={styles.cardMeta}>
          <span className={styles.metaService}>{review.serviceName}</span>
          <span className={styles.metaSep} aria-hidden="true">
            {' '}
            -{' '}
          </span>
          <span className={styles.metaLabel}>Job ID:</span>{' '}
          <a href={jobHref} className={styles.metaLink}>
            {review.refNumber}
          </a>
          <span className={styles.metaSep} aria-hidden="true">
            {' '}
            -{' '}
          </span>
          <span className={styles.metaDate}>
            <LocalTime iso={review.createdAt} />
          </span>
        </p>
        <div className={styles.ratingRow}>
          <Stars rating={review.rating} />
          <span className={styles.ratingText}>
            {review.rating} out of 5
          </span>
        </div>
      </div>

      <div className={styles.cardAction}>
        <a href={detailHref} className={styles.readButton}>
          Read Full Review
        </a>
      </div>
    </article>
  );
}

// -----------------------------------------------------------------------------
// Pagination link
// -----------------------------------------------------------------------------

function PageLink({
  href,
  label,
  direction,
}: {
  readonly href: string | null;
  readonly label: string;
  readonly direction: 'prev' | 'next';
}) {
  const className = styles.pageButton;

  if (href === null) {
    return (
      <span
        className={`${className} ${styles.pageButtonDisabled}`}
        aria-disabled="true"
      >
        {direction === 'prev' && <span aria-hidden="true">&larr;</span>}{' '}
        {label}{' '}
        {direction === 'next' && <span aria-hidden="true">&rarr;</span>}
      </span>
    );
  }

  return (
    <a href={href} className={className}>
      {direction === 'prev' && <span aria-hidden="true">&larr;</span>}{' '}
      {label}{' '}
      {direction === 'next' && <span aria-hidden="true">&rarr;</span>}
    </a>
  );
}

// -----------------------------------------------------------------------------
// Empty state
// -----------------------------------------------------------------------------

function EmptyReviews() {
  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyTitle}>No reviews yet</p>
      <p className={styles.emptyBody}>
        Once you complete a job, you can rate the provider and share
        your experience. Your reviews will appear here.
      </p>
      <a href="/dashboard" className={styles.emptyCta}>
        Back to My Jobs
      </a>
    </div>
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
      width="18"
      height="18"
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

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

function pickString(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

function findSortTab(slug: string): SortTab | undefined {
  return SORT_TABS.find((t) => t.slug === slug);
}

function parsePageNumber(raw: string | undefined): number {
  if (raw === undefined) {
    return 1;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return 1;
  }
  return parsed;
}

function firstLetter(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed.charAt(0).toUpperCase() : '?';
}

function buildSortHref(sortSlug: string): string {
  if (sortSlug === DEFAULT_SORT_SLUG) {
    return '/dashboard/reviews';
  }
  return `/dashboard/reviews?sort=${encodeURIComponent(sortSlug)}`;
}

function buildPageHref(sortSlug: string, page: number): string {
  const params = new URLSearchParams();
  if (sortSlug !== DEFAULT_SORT_SLUG) {
    params.set('sort', sortSlug);
  }
  params.set('page', String(page));
  return `/dashboard/reviews?${params.toString()}`;
}