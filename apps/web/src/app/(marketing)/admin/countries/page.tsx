/**
 * @businessplus/web -- /admin/countries (Countries list)
 *
 * The admin console's country management list. Shows every country
 * on the platform -- active and inactive alike -- with an active
 * filter, pagination, and links into the per-country edit view.
 *
 * ---------------------------------------------------------------------
 * URL-DRIVEN VIA <Link>, NOT STATE-DRIVEN
 * ---------------------------------------------------------------------
 *
 *   Same discipline as `/admin/pages`, `/admin/users`, and
 *   `/admin/providers` -- every filter and page change is a
 *   `<Link href>` pointing at a URL with different search params,
 *   not a click handler that mutates `useState`. See
 *   `admin/pages/page.tsx` "URL-DRIVEN VIA <Link>" for the full
 *   rationale (Server-Component-first; shareable URLs).
 *
 *   Every internal href in this file is a `<Link>`. A bare `<a href>`
 *   forces a full document reload that discards the RSC payload and
 *   the admin shell chrome. `<a>` is reserved for external URLs,
 *   `target="_blank"`, `download`, `mailto:`, and `tel:` -- none of
 *   which appear here.
 *
 * ---------------------------------------------------------------------
 * ONE FILTER AXIS: isActive
 * ---------------------------------------------------------------------
 *
 *   Unlike `/admin/users` (role + status) and `/admin/providers`
 *   (verification + availability), Country has ONE orthogonal axis:
 *
 *     All | Active | Inactive
 *
 *   The wire values are `?isActive=true` and `?isActive=false`.
 *   `undefined` (no query param) is the "All" tab.
 *
 *   No second row is needed. Adding a hypothetical second axis
 *   (e.g. currency) would be premature -- three launch countries
 *   is not a dataset that benefits from cross-product filtering.
 *
 *   This is the SAME layout as `/admin/pages`, which has one axis
 *   (status: draft/published). Countries matches that precedent.
 *
 * ---------------------------------------------------------------------
 * WHY THE ROW IS INLINE, NOT AN EXTRACTED COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `/admin/pages` -- there is exactly ONE
 *   consumer (this file), the row markup is trivial, and a
 *   component whose body is shorter than its import line is a
 *   rename, not a component. Extract it the moment a second
 *   consumer appears.
 *
 * ---------------------------------------------------------------------
 * WHY THE TABLE IS <ul>+<li>, NOT <table>
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the sibling admin lists. This is a LIST of
 *   link-bearing rows, not a data grid with sortable columns and
 *   bulk-select. A `<ul>` announces correctly to screen readers,
 *   keeps focus order natural, and collapses to a stack on narrow
 *   viewports without CSS gymnastics.
 *
 * ---------------------------------------------------------------------
 * WHY THE PRIMARY LINK IS THE COUNTRY NAME
 * ---------------------------------------------------------------------
 *
 *   The name is what a human reads first and what appears in the
 *   marketing site's country selector. The `code` (ISO alpha-2) is
 *   the immutable identifier; the `slug` is the URL-safe
 *   representation. Both are secondary metadata.
 *
 *   Rendering: the name is a `<Link>` to the edit view; the `code`
 *   renders as a small monospace pill; the `slug` renders as muted
 *   text after the code. Same pattern `/admin/pages` uses (title
 *   is the link, slug is secondary), with the code added because
 *   it is the identifier operators use in support tickets and API
 *   debugging ("the AE row is broken").
 *
 * ---------------------------------------------------------------------
 * WHY THE HEADER HAS A "NEW COUNTRY" BUTTON
 * ---------------------------------------------------------------------
 *
 *   Unlike `/admin/users` and `/admin/providers` -- where accounts
 *   are created by signup flows, not by an admin -- countries ARE
 *   created by admins. Adding a market is an operator action, so
 *   the create affordance belongs on the list header.
 *
 *   Same reasoning as `/admin/pages`, which has a "New page" button
 *   for the same reason: admins create pages.
 *
 * ---------------------------------------------------------------------
 * THE DEACTIVATION COPY -- WHAT OPERATORS NEED TO KNOW
 * ---------------------------------------------------------------------
 *
 *   The row-level `isActive` state is a MARKET-LEVEL KILL SWITCH,
 *   not a per-row visibility toggle. Setting a country to inactive:
 *
 *     - Hides it from the public geo picker.
 *     - (Via the read-layer cascade in `lib/geo.ts`) hides every
 *       city belonging to that country from the public picker too.
 *     - Does NOT modify any City document.
 *
 *   The confirmation copy for deactivation lives in the edit form
 *   (`CountryForm.tsx`), not in this list. The list just renders
 *   the badge. See the shared-types `admin-country.ts` file header
 *   "COUNTRY vs CITY -- SOFT CASCADE ON isActive" for the full
 *   rationale.
 *
 * ---------------------------------------------------------------------
 * SERVER-COMPONENT-ONLY, NO CLIENT BUNDLE
 * ---------------------------------------------------------------------
 *
 *   This file has no `'use client'` directive and no client-side
 *   state. Every interaction is a navigation. The only interactive
 *   affordances on the row are `<Link>` elements, which render as
 *   plain anchors and ship no JavaScript of their own.
 *
 *   The edit view (`countries/[id]/page.tsx`) is also a Server
 *   Component; its interactive form lives in a Client Component
 *   that this file does not import.
 */

import type { Metadata } from 'next';
import Link from 'next/link';

import { fetchAdminCountries } from '../../../../lib/admin-countries';
import {
  formatDateTime,
  formatRelativeTime,
} from '../../../../lib/format-time';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Countries - Admin',
  description: 'Manage the countries the platform operates in.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Page size for the admin list. Matches the API's default. Three
 * launch countries do not paginate today, but the contract is the
 * same as every other admin list so the pagination footer works
 * when the count grows.
 */
const PAGE_SIZE = 20;

/**
 * The isActive filter values the URL parser accepts. `undefined`
 * (the absence of an `?isActive=` param) is the "All" tab and is
 * not listed here.
 *
 * The wire spellings are the literal strings `'true'` / `'false'`
 * -- see `lib/admin-countries.ts` "THE isActive FILTER IS A
 * LITERAL BOOLEAN" for why not `'1'` / `'0'` / `'yes'` / `'no'`.
 */
const FILTERABLE_IS_ACTIVE = ['true', 'false'] as const;

type FilterableIsActive = (typeof FILTERABLE_IS_ACTIVE)[number];

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

/**
 * Next.js 15+ types `searchParams` as a Promise. Every value is
 * `string | string[] | undefined` because a URL can repeat a key
 * (`?isActive=true&isActive=false`). We only ever read the first
 * value if the array form appears -- see `readParam` below.
 */
interface AdminCountriesListPageProps {
  readonly searchParams: Promise<
    Readonly<Record<string, string | readonly string[] | undefined>>
  >;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function AdminCountriesListPage({
  searchParams,
}: AdminCountriesListPageProps) {
  const params = await searchParams;

  const requestedPage = parsePageNumber(readParam(params, 'page'));
  const isActiveFilter = parseIsActive(readParam(params, 'isActive'));

  // Fetch from the API. The list endpoint echoes back the EFFECTIVE
  // page and pageSize (after clamping), which we use for the
  // pagination footer rather than re-deriving here.
  const result = await fetchAdminCountries({
    page: requestedPage,
    pageSize: PAGE_SIZE,
    ...(isActiveFilter !== undefined ? { isActive: isActiveFilter } : {}),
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
          <h1 className={styles.title}>Countries</h1>
          <p className={styles.subtitle}>
            {result.total === 0
              ? 'No countries match these filters.'
              : `${result.total} countr${result.total === 1 ? 'y' : 'ies'} total.`}
          </p>
        </div>
        <Link
          href="/admin/countries/new"
          className={styles.newButton}
        >
          New country
        </Link>
      </header>

      {/* -- Filter tabs -- */}
      <nav
        className={styles.filters}
        aria-label="Filter by active state"
      >
        <FilterTab
          href={buildFilterHref(undefined)}
          label="All"
          active={isActiveFilter === undefined}
        />
        <FilterTab
          href={buildFilterHref(true)}
          label="Active"
          active={isActiveFilter === true}
        />
        <FilterTab
          href={buildFilterHref(false)}
          label="Inactive"
          active={isActiveFilter === false}
        />
      </nav>

      {/* -- List -- */}
      {result.countries.length === 0 ? (
        <EmptyState isActive={isActiveFilter} />
      ) : (
        <ul className={styles.list}>
          {result.countries.map((country) => (
            <li key={country.id} className={styles.row}>
              <div className={styles.rowMain}>
                <Link
                  href={`/admin/countries/${country.id}`}
                  className={styles.rowName}
                >
                  {country.name}
                </Link>
                <span className={styles.rowCode}>{country.code}</span>
                <span className={styles.rowSlug}>/{country.slug}</span>
              </div>

              <div className={styles.rowMeta}>
                <StatusBadge isActive={country.isActive} />
                <time
                  className={styles.rowTime}
                  dateTime={country.updatedAt}
                  title={`Updated ${formatDateTime(country.updatedAt)}`}
                >
                  {formatRelativeTime(country.updatedAt)}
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
              href={buildPageHref(result.page - 1, isActiveFilter)}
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
              href={buildPageHref(result.page + 1, isActiveFilter)}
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

/**
 * The active/inactive status badge.
 *
 * Two states, one colour pair. Green = live market (customers can
 * select it in the geo picker); grey = retired market (hidden from
 * every public surface, no city documents modified).
 */
function StatusBadge({ isActive }: { readonly isActive: boolean }) {
  return (
    <span
      className={`${styles.statusBadge} ${
        isActive ? styles.statusBadgeActive : styles.statusBadgeInactive
      }`}
    >
      {isActive ? 'Active' : 'Inactive'}
    </span>
  );
}

function EmptyState({
  isActive,
}: {
  readonly isActive: boolean | undefined;
}) {
  const message =
    isActive === true
      ? 'No active countries.'
      : isActive === false
        ? 'No inactive countries.'
        : 'No countries yet. Create the first one to get started.';

  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyText}>{message}</p>
      {isActive === undefined && (
        <Link
          href="/admin/countries/new"
          className={styles.emptyCta}
        >
          New country
        </Link>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Helpers -- URL parsing and building
// -----------------------------------------------------------------------------

/**
 * Read a single value from a search-param bag. When the value is an
 * array (a repeated query key), take the first element. Repeated
 * keys are a client bug or a hand-edited URL -- silently picking
 * the first keeps the page functional instead of erroring. Same
 * helper as the sibling admin list pages.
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
 * Parse the `?page=` value. Returns 1 for any unparsable or sub-1
 * value.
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
 * Parse the `?isActive=` value. Anything other than the literal
 * strings `'true'` / `'false'` is treated as "no filter". A
 * malformed query value does not 400 the request -- the page just
 * falls back to "All" -- matching the codebase's tolerant
 * query-param policy.
 *
 * The result is a `boolean | undefined`, not a string. `undefined`
 * means "no filter"; `true`/`false` are the two filtered states.
 * This shape matches what `fetchAdminCountries` expects on its
 * `isActive` param.
 */
function parseIsActive(raw: string | undefined): boolean | undefined {
  if (raw === undefined) {
    return undefined;
  }
  // Match against the wire spellings. The `find` returns the
  // matched literal or `undefined`; a hit means the value is legal.
  const matched = FILTERABLE_IS_ACTIVE.find((v) => v === raw) as
    | FilterableIsActive
    | undefined;
  if (matched === undefined) {
    return undefined;
  }
  return matched === 'true';
}

/**
 * Build the href for a filter tab. Clicking a tab always resets to
 * page 1 -- switching to "Inactive" and finding yourself on page 3
 * of the unfiltered list, which may not exist, would be confusing.
 *
 * `undefined` produces `/admin/countries` (no query string) -- an
 * empty query string is equivalent to "no filter", and it keeps the
 * URL as short as possible for the common "All" default view.
 */
function buildFilterHref(isActive: boolean | undefined): string {
  if (isActive === undefined) {
    return '/admin/countries';
  }
  return `/admin/countries?isActive=${isActive ? 'true' : 'false'}`;
}

/**
 * Build the href for a pagination button. Preserves the current
 * isActive filter when navigating pages.
 */
function buildPageHref(
  page: number,
  isActive: boolean | undefined,
): string {
  const params = new URLSearchParams();
  if (isActive !== undefined) {
    params.set('isActive', isActive ? 'true' : 'false');
  }
  if (page > 1) {
    params.set('page', String(page));
  }
  const qs = params.toString();
  return qs.length > 0 ? `/admin/countries?${qs}` : '/admin/countries';
}