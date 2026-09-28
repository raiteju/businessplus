/**
 * @businessplus/web - provider leads list
 *
 * Renders `/provider/leads` -- the full inbox of every lead assigned
 * to the provider, with state tabs and URL-as-state pagination.
 * Reached from the dashboard's "See all leads" link and from the
 * header's "Leads" nav item.
 *
 * ---------------------------------------------------------------------
 * URL-AS-STATE, TWO PARAMS
 * ---------------------------------------------------------------------
 *
 *   ?tab=new|viewed|quoted|won|lost   (default: all)
 *   ?page=N                            (default: 1)
 *
 *   No client state, no JS required for navigation. Tab changes are
 *   plain `<a>` links; pagination is plain `<a>` links. Both are
 *   cacheable and shareable.
 *
 *   Invalid or missing params fall back to defaults. `?tab=bogus`
 *   renders the All tab; `?page=-1` renders page 1. The provider
 *   never hits an empty list due to a malformed URL.
 *
 *   Matches the URL-as-state pattern from `/catalog` and
 *   `/dashboard/jobs`.
 *
 * ---------------------------------------------------------------------
 * TABS -- SIX SHORT SLUGS, MAPPED TO API STATES
 * ---------------------------------------------------------------------
 *
 *   The API's `state` query param accepts a single `LeadState`. The
 *   Web tabs collapse the nine-value union into six actionable
 *   buckets a provider actually thinks in:
 *
 *     all      -> no filter            every lead the provider has
 *     new      -> assigned             awaiting first response
 *     viewed   -> viewed               opened, not yet quoted
 *     quoted   -> quoted               waiting on customer decision
 *     won      -> won                  terminal, successful
 *     lost     -> lost                 terminal, unsuccessful
 *
 *   Four states -- `notified`, `shortlisted`, `expired`, `declined` --
 *   do not have their own tab. Rationale:
 *
 *     - `notified` is a transient server-side state between
 *       `assigned` and `viewed`; the notification dispatcher writes
 *       it and the provider's own page-open advances it to
 *       `viewed`. Leads in `notified` remain visible via the All
 *       tab.
 *     - `shortlisted` is a customer action on the quotation, not a
 *       lead state the provider acts on. It surfaces on the
 *       quotations list.
 *     - `expired` and `declined` are terminal-but-inactive states
 *       the provider rarely needs to filter on. They are visible via
 *       the All tab.
 *
 *   If a future need arises to filter by a specific state not in
 *   this list, add a tab and a slug mapping -- no other change
 *   required.
 *
 * ---------------------------------------------------------------------
 * PAGINATION
 * ---------------------------------------------------------------------
 *
 *   Page size is 20, matching `/dashboard/jobs`. Pagination UI
 *   renders only when `totalPages > 1` (single-page lists skip the
 *   nav entirely).
 *
 *   Tab and page are preserved across each other's links -- clicking
 *   a tab resets to page 1, clicking Next keeps the current tab.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   No `'use client'`. The page has zero interactivity beyond `<a>`
 *   navigation. All data loads server-side; the whole list renders
 *   as static HTML.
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

import type { LeadState, ProviderLeadView } from '@businessplus/shared-types';

import { LeadRow } from '../../../../components/provider/LeadRow';
import { getCurrentUser } from '../../../../lib/auth';
import { fetchProviderLeads } from '../../../../lib/provider';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Leads',
  description:
    'Every customer request you have been matched with, grouped by ' +
    'state.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Rows per page. Matches `/dashboard/jobs` (see that page's rationale).
 */
const PAGE_SIZE = 20;

/**
 * Tab definitions. `slug` is what appears in the URL; `state` is what
 * the API filters by (or `null` for the "all" tab). See "TABS" in the
 * file header for the state-to-tab mapping rationale.
 */
interface Tab {
  readonly slug: string;
  readonly label: string;
  readonly state: LeadState | null;
}

const TABS: readonly Tab[] = [
  { slug: 'all', label: 'All', state: null },
  { slug: 'new', label: 'New', state: 'assigned' },
  { slug: 'viewed', label: 'Viewed', state: 'viewed' },
  { slug: 'quoted', label: 'Quoted', state: 'quoted' },
  { slug: 'won', label: 'Won', state: 'won' },
  { slug: 'lost', label: 'Lost', state: 'lost' },
];

const DEFAULT_TAB_SLUG = 'all';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface LeadsPageProps {
  readonly searchParams: Promise<{
    readonly tab?: string | string[];
    readonly page?: string | string[];
  }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function ProviderLeadsPage({
  searchParams,
}: LeadsPageProps) {
  const user = await getCurrentUser();
  if (user === null || user.role !== 'provider') {
    redirect('/');
  }

  const params = await searchParams;
  const tabSlug = pickString(params.tab) ?? DEFAULT_TAB_SLUG;
  const tab = findTab(tabSlug) ?? findTab(DEFAULT_TAB_SLUG)!;
  const requestedPage = parsePageNumber(pickString(params.page));

  const result = await fetchProviderLeads({
    state: tab.state ?? undefined,
    page: requestedPage,
    pageSize: PAGE_SIZE,
  });

  // Same null-tolerance posture as the customer pages: `result` is
  // null only when the session dropped between the layout gate and
  // this fetch. Render an empty page rather than crash.
  const leads: readonly ProviderLeadView[] = result?.items ?? [];
  const totalItems = result?.totalItems ?? 0;
  const totalPages = result?.totalPages ?? 0;
  const currentPage = result?.page ?? 1;
  const hasNextPage = result?.hasNextPage ?? false;
  const hasPrevPage = result?.hasPrevPage ?? false;

  // Range display. Guard against empty results so the range never
  // reads "Showing 21-20 of 20".
  const rangeStart =
    totalItems === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const rangeEnd = totalItems === 0 ? 0 : rangeStart + leads.length - 1;

  return (
    <div className="container">
      {/* -- Header -- */}
      <header className={styles.header}>
        <h1 className={styles.title}>Leads</h1>
        <p className={styles.subtitle}>
          {totalItems === 0
            ? 'No leads match this filter.'
            : `Showing ${rangeStart}-${rangeEnd} of ${totalItems} ${
                totalItems === 1 ? 'lead' : 'leads'
              }.`}
        </p>
      </header>

      {/* -- Tabs -- */}
      <nav className={styles.tabs} aria-label="Filter by state">
        {TABS.map((t) => {
          const active = t.slug === tab.slug;
          return (
            <a
              key={t.slug}
              href={buildTabHref(t.slug)}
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

      {/* -- Rows -- */}
      {leads.length === 0 ? (
        <EmptyLeads tabSlug={tab.slug} />
      ) : (
        <>
          <ul className={styles.leadList}>
            {leads.map((lead) => (
              <LeadRow key={lead.leadAssignmentId} lead={lead} />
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
// Same shape as the customer list page -- a null `href` renders a
// non-interactive span rather than a disabled anchor. See
// `/dashboard/jobs/page.tsx` for the rationale.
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
// Two variants: the "All" tab with zero leads is the fresh-account
// case; any other tab with zero results means "none in this state,
// try All". The CTA in the second case links back to the All tab.
// -----------------------------------------------------------------------------

function EmptyLeads({ tabSlug }: { readonly tabSlug: string }) {
  const isAll = tabSlug === DEFAULT_TAB_SLUG;

  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyTitle}>
        {isAll ? 'No leads yet' : 'Nothing in this view'}
      </p>
      <p className={styles.emptyBody}>
        {isAll
          ? 'Leads are assigned by our matching engine when a customer in your service area requests what you offer. Keep your service list and location up to date to receive more matches.'
          : 'You have no leads in this state right now. Try the All tab to see every lead.'}
      </p>
      <a
        href={isAll ? '/provider/profile' : buildTabHref(DEFAULT_TAB_SLUG)}
        className={styles.emptyCta}
      >
        {isAll ? 'Update your profile' : 'See all leads'}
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
 * positive integer falls back to 1. Matches the customer list page.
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
    return '/provider/leads';
  }
  return `/provider/leads?tab=${encodeURIComponent(tabSlug)}`;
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
  return `/provider/leads?${params.toString()}`;
}