/**
 * @businessplus/web -- provider reviews list
 *
 * Renders `/provider/reviews` -- the provider's received reviews,
 * newest first. This is the provider's inbox for customer feedback;
 * each row links to the detail page where the provider can post their
 * single reply.
 *
 * ---------------------------------------------------------------------
 * ROUTE RELATIONSHIP
 * ---------------------------------------------------------------------
 *
 *   /provider/reviews            this file          (list)
 *   /provider/reviews/[id]       sibling directory  (detail + reply form)
 *
 *   Next.js App Router handles the two paths without collision:
 *   `reviews/page.tsx` matches the exact segment, `reviews/[id]/page.tsx`
 *   matches a deeper segment.
 *
 * ---------------------------------------------------------------------
 * CARD ANATOMY -- MIRROR OF THE CUSTOMER SIDE
 * ---------------------------------------------------------------------
 *
 *   The customer review list (`/dashboard/reviews`) leads each card
 *   with the PROVIDER'S name -- the counterparty.
 *
 *   The provider review list leads with the CUSTOMER'S name -- also
 *   the counterparty. Same rule, flipped perspective. The two
 *   surfaces render the same visual language, so a user who learns
 *   one immediately understands the other.
 *
 *     [ avatar ] [ title / meta / rating + status ] [ CTA ]
 *
 *     John                            <- title (customer, first name)
 *     AC Repair & Service - Ref: REF-JB00007 - 24 Sep 2026 @ 10:53 PM
 *     ★★★★★ 5 out of 5  [Awaiting reply]
 *
 *   `customerName` on the wire is FIRST NAME ONLY -- the extraction
 *   happens in the API mapper (`firstToken` in `review.service.ts`).
 *   Rationale: the provider already knows the full name from the
 *   lead/quote-request flow; the review list is a memory aid, not an
 *   identity reveal. See `shared-types/src/review.ts` "FIRST-NAME-ONLY
 *   POLICY" for the full posture.
 *
 * ---------------------------------------------------------------------
 * DATA SOURCE -- PUBLIC PROVIDER REVIEW ENDPOINT
 * ---------------------------------------------------------------------
 *
 *   `fetchProviderReviews(user.id, ...)` hits
 *   `GET /reviews?providerId=<id>` -- the PUBLIC provider review
 *   endpoint. The service forces `status: 'published'` on the query,
 *   so the list contains only reviews the provider can actually
 *   reply to.
 *
 *   This matches the `replyToReview` service precondition ("cannot
 *   reply to non-published review").
 *
 * ---------------------------------------------------------------------
 * SORT TABS -- THREE, MATCHING THE CUSTOMER SIDE
 * ---------------------------------------------------------------------
 *
 *   ?sort=recent|rating_high|rating_low   (default: recent)
 *   ?page=N                                (default: 1)
 *
 *   Same three tabs as `/dashboard/reviews`. `helpful` is reserved by
 *   the API and maps to `recent`; the tab appears when the upvote
 *   feature ships.
 *
 * ---------------------------------------------------------------------
 * REPLIED / AWAITING REPLY -- TWO VISUAL STATES
 * ---------------------------------------------------------------------
 *
 *   Every row shows one of two states, driven by
 *   `Review.hasProviderReply`:
 *
 *     - Replied: green pill "Replied". The CTA label becomes "View
 *       review" (the reply form is disabled on the detail page).
 *
 *     - Awaiting reply: amber pill "Awaiting reply". The CTA label
 *       stays "View & Reply" and the button is the primary blue.
 *
 * ---------------------------------------------------------------------
 * AUTH
 * ---------------------------------------------------------------------
 *
 *   Re-narrow the role for TypeScript (the layout already gated it).
 *   A null or non-provider user redirects to `/`.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   No `'use client'`. All data loads server-side; the list renders
 *   as static HTML. The provider layout already declares
 *   `force-dynamic`.
 */

import type { Metadata } from 'next';

import { redirect } from 'next/navigation';

import type { Review, ReviewSortField } from '@businessplus/shared-types';

import { getCurrentUser } from '../../../../lib/auth';
import { LocalTime } from '../../../../components/shared/LocalTime';
import { fetchProviderReviews } from '../../../../lib/review';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Reviews',
  description:
    'Every review you have received from a customer, newest first.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Rows per page. Matches `/provider/leads`, `/provider/quotations`,
 * and every other list on the provider surface.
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

interface ProviderReviewsPageProps {
  readonly searchParams: Promise<{
    readonly sort?: string | string[];
    readonly page?: string | string[];
  }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function ProviderReviewsPage({
  searchParams,
}: ProviderReviewsPageProps) {
  const user = await getCurrentUser();
  if (user === null || user.role !== 'provider') {
    redirect('/');
  }

  const params = await searchParams;
  const sortSlug = pickString(params.sort) ?? DEFAULT_SORT_SLUG;
  const tab = findSortTab(sortSlug) ?? findSortTab(DEFAULT_SORT_SLUG)!;
  const requestedPage = parsePageNumber(pickString(params.page));

  const result = await fetchProviderReviews(user.id, {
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
        <a href="/provider" className={styles.backLink}>
          &larr; Back to dashboard
        </a>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Review card
//
// Title = customer name (first-name-only). Meta = service + ref + date.
// See "CARD ANATOMY" in the file header.
// -----------------------------------------------------------------------------

function ReviewCard({ review }: { readonly review: Review }) {
  const initial = firstLetter(review.customerName);
  const detailHref = `/provider/reviews/${review.id}`;
  const replied = review.hasProviderReply;

  return (
    <article className={styles.card}>
      <div className={styles.avatar} aria-hidden="true">
        <span className={styles.avatarInitial}>{initial}</span>
      </div>

      <div className={styles.cardBody}>
        <h2 className={styles.cardTitle}>{review.customerName}</h2>
        <p className={styles.cardMeta}>
          <span className={styles.metaService}>{review.serviceName}</span>
          <span className={styles.metaSep} aria-hidden="true">
            {' '}
            -{' '}
          </span>
          <span className={styles.metaLabel}>Ref:</span>{' '}
          <span className={styles.metaValue}>{review.refNumber}</span>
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
          {replied ? (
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
      </div>

      <div className={styles.cardAction}>
        <a
          href={detailHref}
          className={
            replied
              ? `${styles.readButton} ${styles.readButtonSecondary}`
              : styles.readButton
          }
        >
          {replied ? 'View review' : 'View & Reply'}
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
        When a customer completes a job with you and leaves a review,
        it will appear here. You can reply once to each review.
      </p>
      <a href="/provider" className={styles.emptyCta}>
        Back to dashboard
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
    return '/provider/reviews';
  }
  return `/provider/reviews?sort=${encodeURIComponent(sortSlug)}`;
}

function buildPageHref(sortSlug: string, page: number): string {
  const params = new URLSearchParams();
  if (sortSlug !== DEFAULT_SORT_SLUG) {
    params.set('sort', sortSlug);
  }
  params.set('page', String(page));
  return `/provider/reviews?${params.toString()}`;
}