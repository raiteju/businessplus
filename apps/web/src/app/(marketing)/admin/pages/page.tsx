/**
 * @businessplus/web -- /admin/pages (CMS page list)
 *
 * The admin console's page list. Shows every Page in the system --
 * drafts and published alike -- with a status filter, pagination,
 * and links into the create and edit flows.
 *
 * ---------------------------------------------------------------------
 * URL-DRIVEN VIA <Link>, NOT STATE-DRIVEN
 * ---------------------------------------------------------------------
 *
 *   Every filter and page change is a NAVIGATION -- a `<Link href>`
 *   pointing at a URL with different search params -- not a click
 *   handler that mutates `useState`. Two reasons:
 *
 *     1. Server-Component-first. The whole page renders on the
 *        server; there is no client bundle for the list. `<Link>`
 *        itself is a Server Component -- it renders a real `<a>`
 *        tag, ships no JavaScript of its own, and works without a
 *        `'use client'` boundary. A `useState`-driven filter, by
 *        contrast, would need a client boundary that ships a React
 *        tree just to change a query param.
 *
 *     2. Shareable URLs. An operator who says "I can't find page 3
 *        of the drafts" can paste the exact URL. Same reason
 *        `/dashboard/jobs` uses search params for its pagination.
 *
 *   A NOTE ON <a> vs <Link>:
 *     Every internal href in this file is a `<Link>`. A plain
 *     `<a href>` would also navigate correctly, but it forces a
 *     full document reload -- discarding the RSC payload, the
 *     client bundle, and any in-memory state. `<Link>` performs
 *     a soft navigation that preserves the admin shell chrome
 *     (top bar, sidebar collapse state, avatar dropdown identity).
 *     The only legitimate uses of a bare `<a>` in this codebase
 *     are external URLs, `target="_blank"`, `download`,
 *     `mailto:`, and `tel:`. None of those appear in this file.
 *
 * ---------------------------------------------------------------------
 * WHY THE LIST SHOWS DRAFTS AND PUBLISHED BY DEFAULT
 * ---------------------------------------------------------------------
 *
 *   The default filter is "All" (no `status=` param). An operator
 *   opening the console wants to see the whole inventory -- what is
 *   live, what is being prepared, what is stale. The filter tabs
 *   are there to narrow, not to hide content by default.
 *
 *   Contrast with the PUBLIC list endpoint, which is scoped to
 *   published only. The public view is filtered by policy; the
 *   admin view is unfiltered by design.
 *
 * ---------------------------------------------------------------------
 * WHY THE ROW IS INLINE, NOT AN EXTRACTED COMPONENT
 * ---------------------------------------------------------------------
 *
 *   `PageRow.tsx` (a separate component) was in the original plan.
 *   It has been inlined here because:
 *
 *     - There is exactly ONE consumer. The edit page reads a
 *       `PageView` (a different type), not a `PageSummary`. No
 *       shared rendering exists today.
 *
 *     - The row markup is trivial -- four cells and a link. A
 *       component whose body is shorter than its import line is
 *       not a component, it is a rename.
 *
 *   Extract it the moment a second consumer appears (e.g. a
 *   "recently edited" widget on the admin landing page). The
 *   extraction is mechanical: move the JSX into a file, import it
 *   back. Do it then, not now.
 *
 * ---------------------------------------------------------------------
 * WHY THE TABLE IS <ul>+<li>, NOT <table>
 * ---------------------------------------------------------------------
 *
 *   The data is tabular in shape (slug, title, status, updated-at),
 *   but this is a LIST of links, not a data grid. Screen readers
 *   announce a `<ul>` of `<li>` children correctly, the focus order
 *   is the natural reading order, and the layout collapses to a
 *   stack of cards on narrow screens without any CSS gymnastics.
 *
 *   The codebase precedent is the same: `/dashboard` renders its
 *   "My Jobs" section as a `<ul>` of `JobRow`s, not a table. A data
 *   grid with sortable columns and bulk-select would justify
 *   `<table>`; a list of "click one to open" rows does not.
 *
 * ---------------------------------------------------------------------
 * WHY THE TITLE IS THE PRIMARY LINK, NOT THE SLUG
 * ---------------------------------------------------------------------
 *
 *   Every row has two candidate click targets: the slug and the
 *   title. The title wins because it is what a human reads first --
 *   the slug is metadata that helps disambiguate two pages whose
 *   titles are similar ("Privacy Policy" and "Privacy Policy --
 *   Beta"), but the title is what triggers the click.
 *
 *   The slug renders as a small monospace pill next to the title so
 *   it is always visible without competing for attention. An
 *   operator who knows the slug can scan the column; an operator
 *   who does not still finds the row by title.
 *
 * ---------------------------------------------------------------------
 * TIME HELPERS ARE NOW IMPORTED
 * ---------------------------------------------------------------------
 *
 *   The `formatRelativeTime` and `formatDateTime` functions used to
 *   be defined locally in this file (and in four siblings). They
 *   were extracted to `lib/format-time.ts` when the copy count
 *   reached five -- the extraction is a pure move, no behavior
 *   change. See `lib/format-time.ts` for the fallback ladder and
 *   the 30-day cutoff rationale.
 */

import type { Metadata } from 'next';
import Link from 'next/link';

import { fetchAdminPages } from '../../../../lib/admin-pages';
import {
  formatDateTime,
  formatRelativeTime,
} from '../../../../lib/format-time';

import styles from './page.module.css';

import type { PageStatus } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Pages - Admin',
  description: 'Manage every CMS page on the platform.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Page size for the admin list. Matches the API's default. A
 * smaller value would paginate the ten launch pages into two
 * screens; a larger value would ship hundreds of rows to the
 * browser at the scale the platform will eventually reach.
 */
const PAGE_SIZE = 20;

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

/**
 * Next.js 15+ types `searchParams` as a Promise. Every value is
 * `string | string[] | undefined` because a URL can repeat a key
 * (`?status=draft&status=published`). We only ever read the first
 * value if the array form appears -- see `readParam` below.
 */
interface AdminPagesListPageProps {
  readonly searchParams: Promise<
    Readonly<Record<string, string | readonly string[] | undefined>>
  >;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function AdminPagesListPage({
  searchParams,
}: AdminPagesListPageProps) {
  const params = await searchParams;

  const requestedPage = parsePageNumber(readParam(params, 'page'));
  const statusFilter = parseStatus(readParam(params, 'status'));

  // Fetch from the API. The list endpoint echoes back the EFFECTIVE
  // page and pageSize (after clamping), which we use for the
  // pagination footer rather than re-deriving here.
  const result = await fetchAdminPages({
    page: requestedPage,
    pageSize: PAGE_SIZE,
    ...(statusFilter !== undefined ? { status: statusFilter } : {}),
  });

  const totalPages = Math.max(
    1,
    Math.ceil(result.total / result.pageSize),
  );
  const hasPrev = result.page > 1;
  const hasNext = result.page < totalPages;

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>Pages</h1>
          <p className={styles.subtitle}>
            {result.total === 0
              ? 'No pages yet.'
              : `${result.total} page${result.total === 1 ? '' : 's'} total.`}
          </p>
        </div>
        <Link href="/admin/pages/new" className={styles.newButton}>
          New page
        </Link>
      </header>

      {/* -- Filter tabs -- */}
      <nav className={styles.filters} aria-label="Filter by status">
        <FilterTab
          href={buildFilterHref(undefined)}
          label="All"
          active={statusFilter === undefined}
        />
        <FilterTab
          href={buildFilterHref('published')}
          label="Published"
          active={statusFilter === 'published'}
        />
        <FilterTab
          href={buildFilterHref('draft')}
          label="Drafts"
          active={statusFilter === 'draft'}
        />
      </nav>

      {/* -- List -- */}
      {result.pages.length === 0 ? (
        <EmptyState status={statusFilter} />
      ) : (
        <ul className={styles.list}>
          {result.pages.map((page) => (
            <li key={page.id} className={styles.row}>
              <div className={styles.rowMain}>
                <Link
                  href={`/admin/pages/${page.id}`}
                  className={styles.rowTitle}
                >
                  {page.title}
                </Link>
                <span className={styles.rowSlug}>/{page.slug}</span>
              </div>

              <div className={styles.rowMeta}>
                <StatusBadge status={page.status} />
                <time
                  className={styles.rowTime}
                  dateTime={page.updatedAt}
                  title={`Last updated ${formatDateTime(page.updatedAt)}`}
                >
                  {formatRelativeTime(page.updatedAt)}
                </time>
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* -- Pagination -- */}
      {totalPages > 1 && (
        <nav className={styles.pagination} aria-label="Pagination">
          {hasPrev ? (
            <Link
              href={buildPageHref(result.page - 1, statusFilter)}
              className={styles.paginationButton}
            >
              Previous
            </Link>
          ) : (
            <span
              className={`${styles.paginationButton} ${styles.paginationDisabled}`}
              aria-disabled="true"
            >
              Previous
            </span>
          )}

          <span className={styles.paginationInfo}>
            Page {result.page} of {totalPages}
          </span>

          {hasNext ? (
            <Link
              href={buildPageHref(result.page + 1, statusFilter)}
              className={styles.paginationButton}
            >
              Next
            </Link>
          ) : (
            <span
              className={`${styles.paginationButton} ${styles.paginationDisabled}`}
              aria-disabled="true"
            >
              Next
            </span>
          )}
        </nav>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Sub-components
// -----------------------------------------------------------------------------

function FilterTab({
  href,
  label,
  active,
}: {
  readonly href: string;
  readonly label: string;
  readonly active: boolean;
}) {
  return (
    <Link
      href={href}
      className={`${styles.filterTab} ${active ? styles.filterTabActive : ''}`}
      aria-current={active ? 'page' : undefined}
    >
      {label}
    </Link>
  );
}

function StatusBadge({ status }: { readonly status: PageStatus }) {
  const className =
    status === 'published'
      ? styles.statusBadgePublished
      : styles.statusBadgeDraft;

  return (
    <span className={`${styles.statusBadge} ${className}`}>
      {status === 'published' ? 'Published' : 'Draft'}
    </span>
  );
}

function EmptyState({
  status,
}: {
  readonly status: PageStatus | undefined;
}) {
  const message =
    status === 'draft'
      ? 'No drafts. Every page has been published.'
      : status === 'published'
        ? 'No published pages yet. Publish a draft to see it here.'
        : 'No pages yet. Create the first one to get started.';

  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyText}>{message}</p>
      {status === undefined && (
        <Link href="/admin/pages/new" className={styles.emptyCta}>
          New page
        </Link>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Read a single value from a search-param bag. When the value is an
 * array (a repeated query key like `?status=draft&status=published`),
 * take the first element. Repeated keys are a client bug or a
 * hand-edited URL -- silently picking the first keeps the page
 * functional instead of erroring.
 */
function readParam(
  params: Readonly<Record<string, string | readonly string[] | undefined>>,
  key: string,
): string | undefined {
  const raw = params[key];
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw === 'string') {
    return raw;
  }
  return raw[0];
}

/**
 * Parse the `?page=` value. Returns 1 for any unparsable or
 * sub-1 value. The API clamps too, but normalizing here keeps
 * the URL built by `buildPageHref` consistent with the requested
 * page.
 */
function parsePageNumber(raw: string | undefined): number {
  if (raw === undefined) {
    return 1;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return 1;
  }
  return Math.floor(parsed);
}

/**
 * Parse the `?status=` value. Anything other than `'draft'` or
 * `'published'` is treated as "no filter". A malformed query value
 * does not 400 the request -- the page just falls back to "All" --
 * matching the codebase's tolerant query-param policy.
 */
function parseStatus(raw: string | undefined): PageStatus | undefined {
  if (raw === 'draft' || raw === 'published') {
    return raw;
  }
  return undefined;
}

/**
 * Build the href for a filter tab. Clicking a tab always resets to
 * page 1 -- switching to "Drafts" and finding yourself on page 3 of
 * the unfiltered list, which may not exist, would be confusing.
 */
function buildFilterHref(status: PageStatus | undefined): string {
  if (status === undefined) {
    return '/admin/pages';
  }
  return `/admin/pages?status=${status}`;
}

/**
 * Build the href for a pagination button. Preserves the current
 * status filter when navigating pages.
 */
function buildPageHref(
  page: number,
  status: PageStatus | undefined,
): string {
  const params = new URLSearchParams();
  if (status !== undefined) {
    params.set('status', status);
  }
  if (page > 1) {
    params.set('page', String(page));
  }
  const qs = params.toString();
  return qs.length > 0 ? `/admin/pages?${qs}` : '/admin/pages';
}