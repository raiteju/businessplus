/**
 * apps/web/src/app/(marketing)/provider/quotations/page.tsx
 *
 * @businessplus/web - provider quotations list
 *
 * Renders `/provider/quotations` -- the full history of every
 * quotation the provider has submitted, newest first. Reached from
 * the provider header's "Quotations" nav item.
 *
 * ---------------------------------------------------------------------
 * URL-AS-STATE, TWO PARAMS
 * ---------------------------------------------------------------------
 *
 *   ?tab=all|submitted|viewed|shortlisted|accepted|rejected
 *   ?page=N
 *
 *   No client state, no JS required for navigation. Tab changes are
 *   plain `<a>` links; pagination is plain `<a>` links. Both are
 *   cacheable and shareable.
 *
 *   Invalid or missing params fall back to defaults. `?tab=bogus`
 *   renders the All tab; `?page=-1` renders page 1. The provider
 *   never hits an empty list due to a malformed URL.
 *
 *   Matches the URL-as-state pattern from `/provider/leads`,
 *   `/catalog`, and `/dashboard/jobs`.
 *
 * ---------------------------------------------------------------------
 * TABS -- SIX SLUGS, FIVE FILTERED + ONE UNFILTERED
 * ---------------------------------------------------------------------
 *
 *   The API's `status` query param accepts a single QuotationStatus.
 *   The Web tabs surface the five statuses a provider acts on, plus
 *   an All tab:
 *
 *     all         -> no filter     every quotation the provider sent
 *     submitted   -> submitted     not yet seen by the customer
 *     viewed      -> viewed        customer opened it
 *     shortlisted -> shortlisted   customer is considering it
 *     accepted    -> accepted      customer awarded it (WON)
 *     rejected    -> rejected      customer declined it (LOST)
 *
 *   Three statuses are intentionally not on their own tab:
 *
 *     - `withdrawn` -- provider-initiated retraction; rare, and the
 *       provider already knows they withdrew. Visible via All.
 *
 *     - `expired`   -- the quotation's own validity window passed.
 *       The provider rarely needs to filter on it. Visible via All.
 *
 *   Tab count matches the leads list page (six), so the two pages
 *   feel like siblings rather than divergent UIs.
 *
 * ---------------------------------------------------------------------
 * PAGINATION
 * ---------------------------------------------------------------------
 *
 *   Page size is 20, matching the leads list. Pagination UI renders
 *   only when `totalPages > 1`. Tab and page are preserved across
 *   each other's links -- clicking a tab resets to page 1, clicking
 *   Next keeps the current tab.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   No `'use client'`. The page has zero interactivity beyond `<a>`
 *   navigation. All data loads server-side; the whole list renders
 *   as static HTML. `<QuotationRow />` is likewise a Server
 *   Component.
 *
 * ---------------------------------------------------------------------
 * AUTH
 * ---------------------------------------------------------------------
 *
 *   Re-narrow the role for TypeScript (the layout already gated it).
 *   A null or non-provider user redirects to `/`.
 */

import type { Metadata } from 'next';

import { redirect } from 'next/navigation';

import type {
  QuotationProviderRow,
  QuotationStatus,
} from '@businessplus/shared-types';

import { QuotationRow } from '../../../../components/provider/QuotationRow';
import { getCurrentUser } from '../../../../lib/auth';
import { fetchProviderQuotations } from '../../../../lib/provider';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'My Quotations',
  description:
    'Every price you have submitted to a customer, grouped by status.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Rows per page. Matches `/provider/leads` and `/dashboard/jobs`.
 */
const PAGE_SIZE = 20;

/**
 * Tab definitions. `slug` is what appears in the URL; `status` is what
 * the API filters by (or `null` for the "all" tab). See "TABS" in the
 * file header for the status-to-tab mapping rationale.
 */
interface Tab {
  readonly slug: string;
  readonly label: string;
  readonly status: QuotationStatus | null;
}

const TABS: readonly Tab[] = [
  { slug: 'all', label: 'All', status: null },
  { slug: 'submitted', label: 'Submitted', status: 'submitted' },
  { slug: 'viewed', label: 'Viewed', status: 'viewed' },
  { slug: 'shortlisted', label: 'Shortlisted', status: 'shortlisted' },
  { slug: 'accepted', label: 'Accepted', status: 'accepted' },
  { slug: 'rejected', label: 'Rejected', status: 'rejected' },
];

const DEFAULT_TAB_SLUG = 'all';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface QuotationsPageProps {
  readonly searchParams: Promise<{
    readonly tab?: string | string[];
    readonly page?: string | string[];
  }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function ProviderQuotationsPage({
  searchParams,
}: QuotationsPageProps) {
  const user = await getCurrentUser();
  if (user === null || user.role !== 'provider') {
    redirect('/');
  }

  const params = await searchParams;
  const tabSlug = pickString(params.tab) ?? DEFAULT_TAB_SLUG;
  const tab = findTab(tabSlug) ?? findTab(DEFAULT_TAB_SLUG)!;
  const requestedPage = parsePageNumber(pickString(params.page));

  const result = await fetchProviderQuotations({
    status: tab.status ?? undefined,
    page: requestedPage,
    pageSize: PAGE_SIZE,
  });

  // Same null-tolerance posture as the rest of the provider pages:
  // `result` is null only when the session dropped between the
  // layout gate and this fetch. Render an empty page rather than
  // crash.
  const quotations: readonly QuotationProviderRow[] = result?.items ?? [];
  const totalItems = result?.totalItems ?? 0;
  const totalPages = result?.totalPages ?? 0;
  const currentPage = result?.page ?? 1;
  const hasNextPage = result?.hasNextPage ?? false;
  const hasPrevPage = result?.hasPrevPage ?? false;

  // Range display. Guard against empty results so the range never
  // reads "Showing 21-20 of 20".
  const rangeStart =
    totalItems === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const rangeEnd = totalItems === 0 ? 0 : rangeStart + quotations.length - 1;

  return (
    <div className="container">
      {/* -- Header -- */}
      <header className={styles.header}>
        <h1 className={styles.title}>My Quotations</h1>
        <p className={styles.subtitle}>
          {totalItems === 0
            ? tab.slug === DEFAULT_TAB_SLUG
              ? 'No quotations sent yet.'
              : 'No quotations match this filter.'
            : `Showing ${rangeStart}-${rangeEnd} of ${totalItems} ${
                totalItems === 1 ? 'quotation' : 'quotations'
              }.`}
        </p>
      </header>

      {/* -- Tabs -- */}
      <nav className={styles.tabs} aria-label="Filter by status">
        {TABS.map((t) => {
          const active = t.slug === tab.slug;
          return (
            <a
              key={t.slug}
              href={buildTabHref(t.slug)}
              className={
                active ? `${styles.tab} ${styles.tabActive}` : styles.tab
              }
              aria-current={active ? 'page' : undefined}
            >
              {t.label}
            </a>
          );
        })}
      </nav>

      {/* -- Rows -- */}
      {quotations.length === 0 ? (
        <EmptyQuotations tabSlug={tab.slug} />
      ) : (
        <>
          <ul className={styles.quotationList}>
            {quotations.map((q) => (
              <QuotationRow key={q.id} quotation={q} />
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
// Pagination link
//
// Same shape as the leads list page -- a null `href` renders a
// non-interactive span rather than a disabled anchor.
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
//
// Two variants: the "All" tab with zero rows is the fresh-account
// case; any other tab with zero results means "none in this status,
// try All". Same two-variant shape as the leads page's EmptyLeads.
// -----------------------------------------------------------------------------

function EmptyQuotations({ tabSlug }: { readonly tabSlug: string }) {
  const isAll = tabSlug === DEFAULT_TAB_SLUG;

  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyTitle}>
        {isAll ? 'No quotations yet' : 'Nothing in this view'}
      </p>
      <p className={styles.emptyBody}>
        {isAll
          ? 'When you respond to a lead with a price, your quotation appears here. Open a lead from your inbox to send your first quote.'
          : 'You have no quotations in this status right now. Try the All tab to see every quotation you have sent.'}
      </p>
      <a
        href={isAll ? '/provider/leads' : buildTabHref(DEFAULT_TAB_SLUG)}
        className={styles.emptyCta}
      >
        {isAll ? 'Browse leads' : 'See all quotations'}
      </a>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Extract a single string from a search-param value that could be
 * `string | string[] | undefined`. Returns `undefined` for the
 * missing or empty cases.
 */
function pickString(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

/**
 * Look up a tab by its URL slug. Returns `undefined` for an unknown
 * slug -- the caller falls back to the default tab.
 */
function findTab(slug: string): Tab | undefined {
  return TABS.find((t) => t.slug === slug);
}

/**
 * Parse `?page=` into a positive integer. Any value that is not a
 * positive integer falls back to 1. Matches the leads list page.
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
 * Build the href for a tab switch. Always resets to page 1 -- a tab
 * change with the previous page number preserved would often be an
 * out-of-range page on the new tab.
 */
function buildTabHref(tabSlug: string): string {
  if (tabSlug === DEFAULT_TAB_SLUG) {
    return '/provider/quotations';
  }
  return `/provider/quotations?tab=${encodeURIComponent(tabSlug)}`;
}

/**
 * Build the href for a pagination click. Preserves the current tab.
 */
function buildPageHref(tabSlug: string, page: number): string {
  const params = new URLSearchParams();
  if (tabSlug !== DEFAULT_TAB_SLUG) {
    params.set('tab', tabSlug);
  }
  params.set('page', String(page));
  return `/provider/quotations?${params.toString()}`;
}