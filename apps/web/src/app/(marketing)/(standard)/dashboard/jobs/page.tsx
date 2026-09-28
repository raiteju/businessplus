/**
 * @businessplus/web -- all jobs list page
 *
 * Renders `/dashboard/jobs` -- the paginated, complete list of the
 * customer's quote requests. Reached from the dashboard's "See all
 * Jobs" link.
 *
 * ---------------------------------------------------------------------
 * URL-AS-STATE PAGINATION
 * ---------------------------------------------------------------------
 *
 *   Page number lives in `?page=N`. The Server Component reads it,
 *   fetches that page, and renders Prev/Next `<a>` links that point
 *   at `?page=N-1` and `?page=N+1`. No client state, no JS required
 *   for pagination to work.
 *
 *   Invalid or missing `?page=` values fall back to page 1. Negative,
 *   zero, non-numeric, and non-integer values all map to page 1 --
 *   the API returns an empty page for out-of-range values rather
 *   than 404, so falling back to 1 gives the user a valid view
 *   instead of an empty list with no recovery path.
 *
 *   Matches the catalog page's URL-as-state pattern (Phase 14
 *   Slice 4).
 *
 * ---------------------------------------------------------------------
 * SHARED JOBROW COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Rows are rendered by `components/dashboard/JobRow`. The same
 *   component is used by the parent dashboard. See its header for
 *   the extraction rationale.
 *
 * ---------------------------------------------------------------------
 * WHY NO QUOTATION RECEIVED / JOBS COMPLETED KPIs HERE
 * ---------------------------------------------------------------------
 *
 *   Those live on the dashboard's "Profile Summary". This page is
 *   the list view -- if a customer wants the KPIs, they go back one
 *   click. Duplicating the KPI row here would fragment the "where
 *   do I see my stats" answer.
 *
 * ---------------------------------------------------------------------
 * EMPTY STATE IS DEFENSIVE
 * ---------------------------------------------------------------------
 *
 *   A customer who clicks "See all Jobs" from a dashboard with zero
 *   rows is unusual -- but not impossible if they deleted their only
 *   quote request between load and click, or if the dashboard's
 *   `pageSize: 100` fetch and this page's `pageSize: 20` fetch see
 *   different states due to a mid-request write. Defensive UI, not
 *   a normal path.
 *
 * ---------------------------------------------------------------------
 * NO PARTNER CTA
 * ---------------------------------------------------------------------
 *
 *   The dashboard and the cart both render `<PartnerCTA />` at the
 *   bottom. This page deliberately does not -- a customer deep in
 *   their own job history is not the audience for "become a
 *   provider". The Back link returns them to the dashboard, which
 *   still has the CTA. Keeping this page lean means the row list is
 *   the only thing competing for attention.
 */

import type { Metadata } from 'next';

import type { QuoteRequestSummary } from '@businessplus/shared-types';

import { JobRow } from '../../../../../components/dashboard/JobRow';
import { fetchQuoteRequests } from '../../../../../lib/quote-request';
import { requireSession } from '../../../../../lib/session';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'All Jobs',
  description: 'Every quote request you have submitted.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Rows per page. Twenty is a deliberate step up from the dashboard's
 * ten: a dedicated list page is where a customer goes when they want
 * to see everything, so a page with more rows reduces clicking. At
 * twenty rows the page still fits a single scroll on desktop and
 * stays fast on mobile.
 */
const PAGE_SIZE = 20;

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

/**
 * Next.js 16 search-params shape. Values are `string | string[]`
 * because a URL can repeat the same key (`?page=1&page=2`). Only
 * the first value is honoured.
 */
interface JobsListPageProps {
  readonly searchParams: Promise<{
    readonly page?: string | string[];
  }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function JobsListPage({
  searchParams,
}: JobsListPageProps) {
  await requireSession();

  const params = await searchParams;
  const pageParam = Array.isArray(params.page)
    ? params.page[0]
    : params.page;
  const requestedPage = parsePageNumber(pageParam);

  const result = await fetchQuoteRequests({
    page: requestedPage,
    pageSize: PAGE_SIZE,
  });

  // `result` is null only when the session dropped between the
  // requireSession() gate and the fetch. `requireSession()` guards
  // the signed-out case, so an unguarded null here is treated as an
  // empty page rather than a redirect -- the next navigation will
  // recover the session via middleware refresh.
  const jobs: readonly QuoteRequestSummary[] = result?.items ?? [];
  const totalItems = result?.totalItems ?? 0;
  const totalPages = result?.totalPages ?? 0;
  const currentPage = result?.page ?? 1;
  const hasNextPage = result?.hasNextPage ?? false;
  const hasPrevPage = result?.hasPrevPage ?? false;

  // Range display: "Showing 1-20 of 47". Guard against an empty
  // result so the range never reads "Showing 21-20 of 20".
  const rangeStart = totalItems === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const rangeEnd = totalItems === 0 ? 0 : rangeStart + jobs.length - 1;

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
        <span className={styles.breadcrumbCurrent}>All Jobs</span>
      </nav>

      {/* -- Header -- */}
      <header className={styles.header}>
        <h1 className={styles.title}>All Jobs</h1>
        <p className={styles.subtitle}>
          {totalItems === 0
            ? 'No jobs yet'
            : `Showing ${rangeStart}-${rangeEnd} of ${totalItems} ${
                totalItems === 1 ? 'job' : 'jobs'
              }`}
        </p>
      </header>

      {/* -- Rows -- */}
      {jobs.length === 0 ? (
        <EmptyJobs />
      ) : (
        <>
          <ul className={styles.jobList}>
            {jobs.map((job) => (
              <JobRow key={job.id} job={job} />
            ))}
          </ul>

          {/* -- Pagination -- */}
          {totalPages > 1 && (
            <nav
              className={styles.pagination}
              aria-label="Pagination"
            >
              <PageLink
                href={hasPrevPage ? buildPageHref(currentPage - 1) : null}
                label="Previous"
                direction="prev"
              />
              <span className={styles.pageIndicator}>
                Page {currentPage} of {totalPages}
              </span>
              <PageLink
                href={hasNextPage ? buildPageHref(currentPage + 1) : null}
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
          &larr; Back to My Jobs
        </a>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Pagination link
//
// One component handles both buttons. `href === null` renders a
// non-interactive span instead of an anchor -- matches the codebase
// convention of never rendering disabled `<a>` elements (an anchor
// has no `disabled` attribute; a styled span with the same class
// communicates the same "not clickable" state without invalid HTML).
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
        {direction === 'prev' && (
          <span aria-hidden="true">&larr;</span>
        )}{' '}
        {label}{' '}
        {direction === 'next' && (
          <span aria-hidden="true">&rarr;</span>
        )}
      </span>
    );
  }

  return (
    <a href={href} className={className}>
      {direction === 'prev' && (
        <span aria-hidden="true">&larr;</span>
      )}{' '}
      {label}{' '}
      {direction === 'next' && (
        <span aria-hidden="true">&rarr;</span>
      )}
    </a>
  );
}

// -----------------------------------------------------------------------------
// Empty state
// -----------------------------------------------------------------------------

function EmptyJobs() {
  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyTitle}>No jobs yet</p>
      <p className={styles.emptyBody}>
        Browse services and submit a quote request to see it here.
      </p>
      <a href="/catalog" className={styles.emptyCta}>
        Browse services
      </a>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Parse the raw `?page=` search-param value into a 1-based page
 * number. Any value that is not a positive integer falls back to 1.
 *
 * Returning 1 for malformed input (rather than throwing or
 * redirecting) is the same posture the codebase uses elsewhere: the
 * page always renders something useful.
 */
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

/**
 * Build a pagination href. Only `?page=` is emitted -- later, if
 * additional filters land (status, category), they should be
 * threaded through here so pagination preserves them.
 */
function buildPageHref(page: number): string {
  return `/dashboard/jobs?page=${page}`;
}