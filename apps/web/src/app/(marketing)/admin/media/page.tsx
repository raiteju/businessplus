/**
 * @businessplus/web -- /admin/media (Media console)
 *
 * The admin console's media landing page. Shows a paginated grid of
 * every asset on the platform, filterable by status, and links into
 * the per-asset detail view.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT + A SINGLE CLIENT ISLAND
 * ---------------------------------------------------------------------
 *
 *   This file is a Server Component (no `'use client'`). It does the
 *   fetch, parses `searchParams`, renders the header and filter tabs,
 *   and hands the fetched rows to `<AdminMediaList>`.
 *
 *   `<AdminMediaList>` is the ONE client island on the page -- it
 *   owns the delete interactivity. Everything else is server-rendered
 *   HTML, shipped as static markup. Same split as
 *   `PricingDetailPanel` inside `/admin/pricing/[countryId]`.
 *
 * ---------------------------------------------------------------------
 * URL-DRIVEN VIA <Link>, NOT STATE-DRIVEN
 * ---------------------------------------------------------------------
 *
 *   Every interaction is a `<Link href>` pointing at a URL with
 *   different `searchParams`. Filter tabs and pagination controls
 *   are anchors, not click handlers.
 *
 *   Same discipline as `/admin/pricing`, `/admin/pages`,
 *   `/admin/users`, `/admin/providers`, `/admin/cities`, and
 *   `/admin/countries`. A bare `<a href>` is reserved for external
 *   URLs -- none appear here.
 *
 * ---------------------------------------------------------------------
 * WHY THREE FILTER TABS (NOT A DROPDOWN)
 * ---------------------------------------------------------------------
 *
 *   The status filter has exactly three values: live | deleted | all.
 *   That is few enough to render as a tab row (the same shape
 *   `/admin/users` uses for its status filter and `/admin/providers`
 *   uses for verification status). A `<select>` would hide the
 *   current state behind a click; tabs make it visible at a glance.
 *
 *   The `resourceTypes` and `ownerId` filters exist on the API but
 *   are NOT surfaced in this first slice:
 *
 *     - `resourceTypes`: the operator rarely narrows by type. When
 *       they do, it is usually to answer "show me everything that
 *       isn't an image" -- a use case that pairs naturally with a
 *       dedicated view, not a filter chip.
 *
 *     - `ownerId`: filtering by owner requires a User picker. The
 *       admin console has one on `/admin/users` but reusing it here
 *       would add a second client island and a modal. Not built
 *       today; the API accepts the param so a follow-up can wire a
 *       picker without backend changes.
 *
 * ---------------------------------------------------------------------
 * WHY PAGINATION CONTROLS ARE URL-DRIVEN
 * ---------------------------------------------------------------------
 *
 *   The previous/next links preserve the current `status` filter and
 *   only change `page`. That matters: the operator who is browsing
 *   the trash (`?status=deleted`) should not accidentally land back
 *   on the live view when they click "next".
 *
 *   The helper `buildPageHref(params, page)` does exactly that --
 *   copies the current searchParams, overrides `page`. It is defined
 *   below the page component because nothing else uses it.
 *
 * ---------------------------------------------------------------------
 * WHY searchParams IS AWAITED (NEXT 15+ BEHAVIOR)
 * ---------------------------------------------------------------------
 *
 *   Next 15 made `searchParams` an async value (a Promise). Next 16
 *   keeps that. Synchronous access is a compile error, not a
 *   runtime one -- which is why the page's signature types
 *   `searchParams` as `Promise<Record<string, string | string[]
 *   | undefined>>` and awaits it before reading.
 *
 * ---------------------------------------------------------------------
 * WHY THE PAGE HAS NO METADATA EXPORT DIFFERENT PER STATUS
 * ---------------------------------------------------------------------
 *
 *   A tempting pattern: `generateMetadata` that varies the title by
 *   `?status=deleted`. Rejected -- the tab title "Media" is
 *   unambiguous, and a status-aware title would needlessly couple
 *   the tab title to a URL filter the operator may have set by
 *   accident. Same posture as `/admin/pricing`.
 */

import type { Metadata } from 'next';
import Link from 'next/link';

import { AdminMediaList } from '../../../../components/admin/AdminMediaList';
import { fetchAdminMediaOverview } from '../../../../lib/admin-media';

import styles from './page.module.css';

import type {
  AdminMediaStatusFilter,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Media - Admin',
  description: 'Browse and manage every media asset on the platform.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * The three tab options, in display order. Exported as a local const
 * rather than imported as a value -- shared-types ships types only.
 * `satisfies` catches typo drift against the canonical union.
 */
const STATUS_TABS = [
  { value: 'live', label: 'Live' },
  { value: 'deleted', label: 'Deleted' },
  { value: 'all', label: 'All' },
] as const satisfies readonly {
  readonly value: AdminMediaStatusFilter;
  readonly label: string;
}[];

/**
 * Default page size when the query omits `pageSize`. Matches the
 * service-layer default (24) -- the admin grid is designed for it.
 * NOT duplicated as a constant on this side; the page passes the
 * value to the fetcher, which forwards it to the API.
 */
const DEFAULT_PAGE_SIZE = 24;

// -----------------------------------------------------------------------------
// searchParams typing
// -----------------------------------------------------------------------------

/**
 * The `searchParams` shape Next 15/16 hands a Server Component. Every
 * value is `string | string[] | undefined` -- repeated query params
 * (`?status=a&status=b`) arrive as arrays. This page treats any
 * array as "first value wins" and ignores the rest, matching the
 * sibling admin list pages.
 */
type AdminMediaSearchParams = Promise<{
  readonly [key: string]: string | string[] | undefined;
}>;

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function AdminMediaListPage({
  searchParams,
}: {
  readonly searchParams: AdminMediaSearchParams;
}) {
  const params = await searchParams;

  const page = readPositiveInt(params.page, 1);
  const status = readStatus(params.status, 'live');

  const data = await fetchAdminMediaOverview({
    page,
    pageSize: DEFAULT_PAGE_SIZE,
    status,
  });

  // Subtitle reflects the operator's real question: "how much is
  // here, and on which view?".
  const { totalItems, totalPages } = data;
  const subtitle =
    totalItems === 0
      ? `No ${statusLabel(status).toLowerCase()} assets.`
      : `${totalItems} asset${totalItems === 1 ? '' : 's'} \u00B7 ` +
        `page ${page} of ${totalPages}`;

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>Media</h1>
          <p className={styles.subtitle}>{subtitle}</p>
        </div>
      </header>

      <StatusTabs current={status} />

      <AdminMediaList items={data.items} />

      {totalPages > 1 ? (
        <PaginationFooter
          page={page}
          totalPages={totalPages}
          currentParams={params}
        />
      ) : null}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Sub-components
// -----------------------------------------------------------------------------

/**
 * The status tab row. Pure server-rendered `<Link>`s -- no client
 * state. Same visual language as the `/admin/users` tab row.
 */
function StatusTabs({
  current,
}: {
  readonly current: AdminMediaStatusFilter;
}) {
  return (
    <nav className={styles.tabs} aria-label="Filter by status">
      {STATUS_TABS.map((tab) => {
        const isActive = tab.value === current;
        const href =
          tab.value === 'live'
            ? '/admin/media'
            : `/admin/media?status=${tab.value}`;

        return (
          <Link
            key={tab.value}
            href={href}
            className={
              isActive ? `${styles.tab} ${styles.tabActive}` : styles.tab
            }
            aria-current={isActive ? 'page' : undefined}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * Previous/next controls. Preserves the current filter by copying
 * the incoming `currentParams` (which is the page's `searchParams`)
 * and only overriding `page`.
 */
function PaginationFooter({
  page,
  totalPages,
  currentParams,
}: {
  readonly page: number;
  readonly totalPages: number;
  readonly currentParams: {
    readonly [key: string]: string | string[] | undefined;
  };
}) {
  const hasPrev = page > 1;
  const hasNext = page < totalPages;

  return (
    <nav className={styles.pagination} aria-label="Pagination">
      {hasPrev ? (
        <Link
          href={buildPageHref(currentParams, page - 1)}
          className={styles.paginationLink}
          rel="prev"
        >
          &larr; Previous
        </Link>
      ) : (
        <span className={styles.paginationDisabled}>&larr; Previous</span>
      )}

      <span className={styles.paginationStatus}>
        Page {page} of {totalPages}
      </span>

      {hasNext ? (
        <Link
          href={buildPageHref(currentParams, page + 1)}
          className={styles.paginationLink}
          rel="next"
        >
          Next &rarr;
        </Link>
      ) : (
        <span className={styles.paginationDisabled}>Next &rarr;</span>
      )}
    </nav>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Build a `?page=N` href that preserves every other search param.
 * Used by the pagination footer so the current `status` filter
 * survives a page change.
 *
 * Repeated keys in `currentParams` (arrays) are dropped -- the URL
 * this page produces always has at most one value per key.
 */
function buildPageHref(
  currentParams: { readonly [key: string]: string | string[] | undefined },
  page: number,
): string {
  const usp = new URLSearchParams();
  for (const [key, value] of Object.entries(currentParams)) {
    if (key === 'page') {
      continue;
    }
    if (typeof value === 'string') {
      usp.set(key, value);
    }
  }
  usp.set('page', String(page));
  return `/admin/media?${usp.toString()}`;
}

/**
 * Read a positive integer from a search param. Missing, malformed,
 * or non-positive values fall back to the default.
 */
function readPositiveInt(
  raw: string | string[] | undefined,
  fallback: number,
): number {
  if (typeof raw !== 'string') {
    return fallback;
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    return fallback;
  }
  return n;
}

/**
 * Read the status filter from a search param. Unrecognized values
 * fall back to the default. Same drop-on-invalid discipline as the
 * controller's `readStatus` -- see `admin-media.controller.ts`.
 */
function readStatus(
  raw: string | string[] | undefined,
  fallback: AdminMediaStatusFilter,
): AdminMediaStatusFilter {
  if (typeof raw !== 'string') {
    return fallback;
  }
  for (const tab of STATUS_TABS) {
    if (tab.value === raw) {
      return tab.value;
    }
  }
  return fallback;
}

/**
 * Human-readable label for a status value. Used in the subtitle
 * copy.
 */
function statusLabel(status: AdminMediaStatusFilter): string {
  if (status === 'live') {
    return 'Live';
  }
  if (status === 'deleted') {
    return 'Deleted';
  }
  return 'Total';
}