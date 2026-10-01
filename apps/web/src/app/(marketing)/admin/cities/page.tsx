/**
 * @businessplus/web -- /admin/cities (Cities list)
 *
 * The admin console's city management list. Shows every city on the
 * platform -- active and inactive alike -- with an active filter,
 * pagination, and links into the per-city edit view.
 *
 * ---------------------------------------------------------------------
 * URL-DRIVEN VIA <Link>, NOT STATE-DRIVEN
 * ---------------------------------------------------------------------
 *
 *   Same discipline as `/admin/pages`, `/admin/users`,
 *   `/admin/providers`, and `/admin/countries` -- every filter and
 *   page change is a `<Link href>` pointing at a URL with different
 *   search params, not a click handler that mutates `useState`.
 *
 *   Every internal href in this file is a `<Link>`. A bare `<a href>`
 *   forces a full document reload that discards the RSC payload and
 *   the admin shell chrome. `<a>` is reserved for external URLs,
 *   `target="_blank"`, `download`, `mailto:`, and `tel:` -- none of
 *   which appear here.
 *
 * ---------------------------------------------------------------------
 * SECTION HEADERS GROUP BY COUNTRY
 * ---------------------------------------------------------------------
 *
 *   The list renders a small section header above each run of
 *   consecutive rows that share a parent country:
 *
 *     [ UNITED ARAB EMIRATES  AE ]
 *     Abu Dhabi     /abu-dhabi    90 km . Asia/Dubai    ACTIVE
 *     Dubai         /dubai        60 km . Asia/Dubai    ACTIVE
 *     Sharjah       /sharjah      60 km . Asia/Dubai    ACTIVE
 *     [ UNITED STATES  US ]
 *     New York City /nyc          50 km . America/New_York ACTIVE
 *     ...
 *
 *   The grouping works because the API sorts by
 *   `{ countryId: 1, isActive: -1, name: 1 }` -- see
 *   `admin-city.repository.ts` "SORT ORDER" for the full rationale.
 *   Without that sort, the header would fire on every row.
 *
 *   The country code pill has been REMOVED from individual rows. The
 *   header carries the country context for its group; repeating the
 *   code on every row would double the visual weight the header
 *   exists to reduce.
 *
 *   ---------------------------------------------------------------------
 *   WHY NOT AN ACCORDION (considered, declined)
 *   ---------------------------------------------------------------------
 *
 *     Collapsible country groups were considered when the section
 *     headers shipped. Declined. Reasons:
 *
 *       1. This page is a Server Component with ZERO client JS.
 *          An accordion requires client state -- either a
 *          Client-Component subtree or URL-encoded expansion
 *          state. Both add real complexity.
 *
 *       2. Pagination fixes the row budget at 20 per page.
 *          Collapsing a group does NOT reveal more rows -- the
 *          other pages still hold them. So the "hide noise"
 *          benefit is purely visual, not a data-density win.
 *
 *       3. The correct scaling fix is a country-filter dropdown
 *          (Option B). That solves the same workflow -- "focus on
 *          Germany" -- using the URL, keeping the page server-
 *          rendered, and composing with the existing
 *          `?countryId=` scope. Build that when the country count
 *          reaches ~10. Until then, nothing.
 *
 *   ---------------------------------------------------------------------
 *   PAGINATION LIMITATION (documented, accepted)
 *   ---------------------------------------------------------------------
 *
 *     Pagination is 20 rows per page. A country whose city count
 *     EXCEEDS 20 will split across pages: page 1 ends mid-country,
 *     page 2 begins with a REPEATED header for the same country.
 *     The repeated header is accurate but does not indicate
 *     continuation. Deferred until the limitation actually bites;
 *     the fix at that point is the country-filter dropdown, not a
 *     "continued" indicator.
 *
 * ---------------------------------------------------------------------
 * TWO FILTER INPUTS, ONE TAB ROW
 * ---------------------------------------------------------------------
 *
 *   The list has two scope dimensions, but only ONE is a tab row:
 *
 *     ?isActive=true|false   -- the TAB axis (All / Active / Inactive).
 *
 *     ?countryId=<ObjectId>  -- a CROSS-LINK SCOPE, set by the
 *                               country detail page's "View cities in
 *                               this country" link. It is NOT a tab --
 *                               renders as a `.filterBanner` above
 *                               the tab row with an explicit "Show
 *                               all cities" link to clear it.
 *
 * ---------------------------------------------------------------------
 * WHY THE PRIMARY LINK IS THE CITY NAME
 * ---------------------------------------------------------------------
 *
 *   The name is what a human reads first. Same pattern as every
 *   sibling admin list.
 *
 *   The row carries THREE identity elements, in order:
 *
 *     [Name]  -- the primary link to /admin/cities/[id]
 *     /slug   -- muted prose. URL-safe identifier.
 *     [radius . timezone]  -- muted operational metadata.
 *
 *   The country CODE is NOT on the row -- it lives on the section
 *   header above the group.
 *
 * ---------------------------------------------------------------------
 * WHY THE HEADER BUTTON IS "New city" (NOT "Enable a city")
 * ---------------------------------------------------------------------
 *
 *   The country list's header says "Enable a country" because the
 *   destination page presents the canonical ISO list. Cities have no
 *   canonical world list; the operator types each city by hand OR
 *   picks from the reference catalog on the create form. The verb is
 *   therefore "New", not "Enable".
 *
 * ---------------------------------------------------------------------
 * SERVER-COMPONENT-ONLY, NO CLIENT BUNDLE
 * ---------------------------------------------------------------------
 *
 *   This file has no `'use client'` directive and no client-side
 *   state. Every interaction is a navigation. The only interactive
 *   affordances on the row are `<Link>` elements.
 */

import type { Metadata } from 'next';
import Link from 'next/link';
import { Fragment } from 'react';

import { fetchAdminCities } from '../../../../lib/admin-cities';
import {
  formatDateTime,
  formatRelativeTime,
} from '../../../../lib/format-time';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Cities - Admin',
  description: 'Manage the cities the platform operates in.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

const PAGE_SIZE = 20;

const FILTERABLE_IS_ACTIVE = ['true', 'false'] as const;

type FilterableIsActive = (typeof FILTERABLE_IS_ACTIVE)[number];

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface AdminCitiesListPageProps {
  readonly searchParams: Promise<
    Readonly<Record<string, string | readonly string[] | undefined>>
  >;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function AdminCitiesListPage({
  searchParams,
}: AdminCitiesListPageProps) {
  const params = await searchParams;

  const requestedPage = parsePageNumber(readParam(params, 'page'));
  const isActiveFilter = parseIsActive(readParam(params, 'isActive'));
  const countryIdFilter = readParam(params, 'countryId');

  const result = await fetchAdminCities({
    page: requestedPage,
    pageSize: PAGE_SIZE,
    ...(isActiveFilter !== undefined ? { isActive: isActiveFilter } : {}),
    ...(countryIdFilter !== undefined ? { countryId: countryIdFilter } : {}),
  });

  const totalPages = Math.max(
    1,
    Math.ceil(result.total / result.pageSize),
  );
  const hasPrev = result.page > 1;
  const hasNext = result.page < totalPages;

  const firstCity = result.cities[0];
  const countryFilterLabel =
    countryIdFilter !== undefined && firstCity !== undefined
      ? `${firstCity.countryName} (${firstCity.countryCode})`
      : undefined;

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>Cities</h1>
          <p className={styles.subtitle}>
            {result.total === 0
              ? 'No cities match these filters.'
              : `${result.total} cit${result.total === 1 ? 'y' : 'ies'} total.`}
          </p>
        </div>
        <Link href="/admin/cities/new" className={styles.newButton}>
          New city
        </Link>
      </header>

      {countryIdFilter !== undefined && (
        <div className={styles.filterBanner}>
          <span className={styles.filterBannerText}>
            {countryFilterLabel !== undefined
              ? `Showing cities in ${countryFilterLabel}.`
              : 'Showing cities in a specific country.'}
          </span>
          <Link
            href={buildClearCountryHref(isActiveFilter)}
            className={styles.filterBannerClear}
          >
            Show all cities
          </Link>
        </div>
      )}

      <nav
        className={styles.filters}
        aria-label="Filter by active state"
      >
        <FilterTab
          href={buildFilterHref(undefined, countryIdFilter)}
          label="All"
          active={isActiveFilter === undefined}
        />
        <FilterTab
          href={buildFilterHref(true, countryIdFilter)}
          label="Active"
          active={isActiveFilter === true}
        />
        <FilterTab
          href={buildFilterHref(false, countryIdFilter)}
          label="Inactive"
          active={isActiveFilter === false}
        />
      </nav>

      {result.cities.length === 0 ? (
        <EmptyState
          isActive={isActiveFilter}
          hasCountryFilter={countryIdFilter !== undefined}
        />
      ) : (
        <ul className={styles.list}>
          {result.cities.map((city, index) => {
            // A section header appears on the FIRST row of the page,
            // and whenever the country changes between consecutive
            // rows.
            //
            // `!prevCity` handles both the `null` sentinel (index 0)
            // and the `undefined` that `noUncheckedIndexedAccess`
            // produces on `cities[index - 1]`.
            const prevCity = index > 0 ? result.cities[index - 1] : null;
            const showCountryHeader =
              !prevCity || prevCity.countryId !== city.countryId;

            return (
              <Fragment key={city.id}>
                {showCountryHeader ? (
                  <li className={styles.countryHeader}>
                    <span className={styles.countryHeaderName}>
                      {city.countryName}
                    </span>
                    <span className={styles.countryHeaderCode}>
                      {city.countryCode}
                    </span>
                  </li>
                ) : null}
                <li className={styles.row}>
                  <div className={styles.rowMain}>
                    <Link
                      href={`/admin/cities/${city.id}`}
                      className={styles.rowName}
                    >
                      {city.name}
                    </Link>
                    <span className={styles.rowSlug}>/{city.slug}</span>
                    <span className={styles.rowDetail}>
                      {city.serviceRadiusKm} km
                      {' \u00B7 '}
                      {city.timezone}
                    </span>
                  </div>

                  <div className={styles.rowMeta}>
                    <StatusBadge isActive={city.isActive} />
                    <time
                      className={styles.rowTime}
                      dateTime={city.updatedAt}
                      title={`Updated ${formatDateTime(city.updatedAt)}`}
                    >
                      {formatRelativeTime(city.updatedAt)}
                    </time>
                  </div>
                </li>
              </Fragment>
            );
          })}
        </ul>
      )}

      {totalPages > 1 && (
        <nav className={styles.pagination} aria-label="Pagination">
          {hasPrev ? (
            <Link
              href={buildPageHref(
                result.page - 1,
                isActiveFilter,
                countryIdFilter,
              )}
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
              href={buildPageHref(
                result.page + 1,
                isActiveFilter,
                countryIdFilter,
              )}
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
  hasCountryFilter,
}: {
  readonly isActive: boolean | undefined;
  readonly hasCountryFilter: boolean;
}) {
  let message: string;
  if (isActive === true && hasCountryFilter) {
    message = 'No active cities in this country.';
  } else if (isActive === false && hasCountryFilter) {
    message = 'No inactive cities in this country.';
  } else if (hasCountryFilter) {
    message = 'No cities in this country yet.';
  } else if (isActive === true) {
    message = 'No active cities.';
  } else if (isActive === false) {
    message = 'No inactive cities.';
  } else {
    message = 'No cities yet. Create the first one to get started.';
  }

  const showCta = isActive === undefined && !hasCountryFilter;

  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyText}>{message}</p>
      {showCta && (
        <Link href="/admin/cities/new" className={styles.emptyCta}>
          New city
        </Link>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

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

function parseIsActive(raw: string | undefined): boolean | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const matched = FILTERABLE_IS_ACTIVE.find((v) => v === raw) as
    | FilterableIsActive
    | undefined;
  if (matched === undefined) {
    return undefined;
  }
  return matched === 'true';
}

function buildFilterHref(
  isActive: boolean | undefined,
  countryId: string | undefined,
): string {
  const params = new URLSearchParams();
  if (countryId !== undefined) {
    params.set('countryId', countryId);
  }
  if (isActive !== undefined) {
    params.set('isActive', isActive ? 'true' : 'false');
  }
  const qs = params.toString();
  return qs.length > 0 ? `/admin/cities?${qs}` : '/admin/cities';
}

function buildPageHref(
  page: number,
  isActive: boolean | undefined,
  countryId: string | undefined,
): string {
  const params = new URLSearchParams();
  if (countryId !== undefined) {
    params.set('countryId', countryId);
  }
  if (isActive !== undefined) {
    params.set('isActive', isActive ? 'true' : 'false');
  }
  if (page > 1) {
    params.set('page', String(page));
  }
  const qs = params.toString();
  return qs.length > 0 ? `/admin/cities?${qs}` : '/admin/cities';
}

function buildClearCountryHref(
  isActive: boolean | undefined,
): string {
  if (isActive === undefined) {
    return '/admin/cities';
  }
  return `/admin/cities?isActive=${isActive ? 'true' : 'false'}`;
}