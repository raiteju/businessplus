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
 * TWO FILTER INPUTS, ONE TAB ROW
 * ---------------------------------------------------------------------
 *
 *   The list has two scope dimensions, but only ONE is a tab row:
 *
 *     ?isActive=true|false   -- the TAB axis (All / Active / Inactive).
 *                               Same shape as the country list.
 *
 *     ?countryId=<ObjectId>  -- a CROSS-LINK SCOPE, set by the
 *                               country detail page's "View cities in
 *                               this country" link (see
 *                               `admin/countries/[id]/page.tsx`). It
 *                               is NOT a tab -- the operator arrives
 *                               with it already set and leaves with
 *                               it already clear. It renders as a
 *                               `.filterBanner` above the tab row,
 *                               with an explicit "Show all cities"
 *                               link to clear it.
 *
 *   Two axes on one row would force the operator to reason about a
 *   cross-product of tab states (Active-in-Germany vs. All-in-Germany
 *   vs. Active-in-All). A banner + tab row keeps each dimension
 *   independently readable: the banner scopes the WHOLE page; the
 *   tabs filter WITHIN that scope.
 *
 * ---------------------------------------------------------------------
 * WHY THE PRIMARY LINK IS THE CITY NAME, AND WHAT ELSE IS SHOWN
 * ---------------------------------------------------------------------
 *
 *   The name is what a human reads first. Same pattern as every
 *   sibling admin list.
 *
 *   The row carries FOUR identity elements, in order:
 *
 *     [Name]  -- the primary link to /admin/cities/[id]
 *     [CC]    -- the parent country's ISO alpha-2 code, as a small
 *                monospace pill. Denormalized by the API (see
 *                `AdminCityView`). This is the SAME visual register
 *                the country list uses for the country's own code
 *                pill -- the class is shared (`.rowCode`).
 *     /slug   -- muted prose. URL-safe identifier.
 *     [radius · timezone]  -- muted operational metadata, on its
 *                own span (`.rowDetail`). The operator cares about
 *                these values when verifying a market is scoped
 *                correctly; they are the two fields most likely to
 *                need a correction after creation.
 *
 *   Everything past the name collapses via ellipsis on narrow
 *   viewports. The name is `flex: 1 1 auto` and truncates LAST.
 *
 * ---------------------------------------------------------------------
 * WHY THE HEADER BUTTON IS "New city" (NOT "Enable a city")
 * ---------------------------------------------------------------------
 *
 *   The country list's header says "Enable a country" because the
 *   destination page presents the canonical ISO list and lets the
 *   operator turn a specific entry on -- see
 *   `admin/countries/new/page.tsx` "THE ENABLE VOCABULARY".
 *
 *   Cities have NO canonical world list. The operator types the
 *   name, slug, coordinates, radius, and timezone by hand. The
 *   verb is therefore "New", not "Enable". The destination page
 *   (`/admin/cities/new`) is a FORM, not a picker.
 *
 *   Same distinction in the empty-state CTA label.
 *
 * ---------------------------------------------------------------------
 * THE DEACTIVATION COPY -- WHAT OPERATORS NEED TO KNOW
 * ---------------------------------------------------------------------
 *
 *   The row-level `isActive` state hides the city from the PUBLIC
 *   geo picker. It does NOT modify the parent country. Setting a
 *   city to inactive:
 *
 *     - Hides it from the public picker (`lib/geo.ts`).
 *     - Leaves every other city under the same country untouched.
 *     - Does NOT modify any City document's relationship to its
 *       parent.
 *
 *   The confirmation copy for deactivation lives in the edit form
 *   (`CityForm.tsx`), not in this list. The list just renders the
 *   badge.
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
 *   The edit view (`cities/[id]/page.tsx`) is also a Server
 *   Component; its interactive form lives in a Client Component
 *   that this file does not import.
 */

import type { Metadata } from 'next';
import Link from 'next/link';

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

/**
 * Page size for the admin list. Matches the API's default.
 */
const PAGE_SIZE = 20;

/**
 * The isActive filter values the URL parser accepts. `undefined`
 * (the absence of an `?isActive=` param) is the "All" tab and is
 * not listed here.
 *
 * The wire spellings are the literal strings `'true'` / `'false'`.
 */
const FILTERABLE_IS_ACTIVE = ['true', 'false'] as const;

type FilterableIsActive = (typeof FILTERABLE_IS_ACTIVE)[number];

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

/**
 * Next.js 15+ types `searchParams` as a Promise. Every value is
 * `string | string[] | undefined` because a URL can repeat a key.
 * We only ever read the first value if the array form appears --
 * see `readParam` below.
 */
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

  // Fetch from the API. The list endpoint echoes back the EFFECTIVE
  // page and pageSize (after clamping), which we use for the
  // pagination footer rather than re-deriving here.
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

  // Resolve the display label for the country-scope banner. When the
  // filter is set AND the list is non-empty, every row shares the
  // same parent country -- grab the label from the first row. When
  // the list is empty, we cannot resolve a name without an extra
  // fetch, so the banner falls back to a generic message.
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

      {/* -- Country scope banner (set by the country detail page) -- */}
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

      {/* -- Filter tabs -- */}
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

      {/* -- List -- */}
      {result.cities.length === 0 ? (
        <EmptyState
          isActive={isActiveFilter}
          hasCountryFilter={countryIdFilter !== undefined}
        />
      ) : (
        <ul className={styles.list}>
          {result.cities.map((city) => (
            <li key={city.id} className={styles.row}>
              <div className={styles.rowMain}>
                <Link
                  href={`/admin/cities/${city.id}`}
                  className={styles.rowName}
                >
                  {city.name}
                </Link>
                <span className={styles.rowCode}>
                  {city.countryCode}
                </span>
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
          ))}
        </ul>
      )}

      {/* -- Pagination -- */}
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

/**
 * The active/inactive status badge.
 *
 * Two states, one colour pair. Green = live market (customers can
 * select it in the geo picker); grey = retired market (hidden from
 * every public surface, no other city documents modified).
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
  hasCountryFilter,
}: {
  readonly isActive: boolean | undefined;
  readonly hasCountryFilter: boolean;
}) {
  // Message precedence:
  //   1. Both filters set  -> "No active/inactive cities in this country."
  //   2. Only country set  -> "No cities in this country yet."
  //   3. Only isActive set -> "No active/inactive cities."
  //   4. No filters        -> "No cities yet. Create the first one to get started."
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

  // The CTA is only shown when there is no filter at all. A scoped
  // view (country, isActive, or both) already has a clear next
  // action (clear the filter), and offering "New city" under a
  // filter would silently drop the scope when the create form
  // opens.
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
// Helpers -- URL parsing and building
// -----------------------------------------------------------------------------

/**
 * Read a single value from a search-param bag. When the value is an
 * array (a repeated query key), take the first element.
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
 * strings `'true'` / `'false'` is treated as "no filter".
 *
 * The result is a `boolean | undefined`, not a string. `undefined`
 * means "no filter"; `true`/`false` are the two filtered states.
 */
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

/**
 * Build the href for a filter tab. Clicking a tab always resets to
 * page 1. Preserves the current countryId scope if one is set --
 * switching tabs must NOT silently broaden the list past the
 * country the operator arrived from.
 *
 * `undefined` isActive with no countryId produces
 * `/admin/cities` (no query string) -- an empty query string is
 * equivalent to "no filter", and it keeps the URL as short as
 * possible for the common default view.
 */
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

/**
 * Build the href for a pagination button. Preserves the current
 * isActive filter AND the current countryId scope.
 */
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

/**
 * Build the href for the "Show all cities" link in the country-scope
 * banner. Drops countryId, preserves isActive.
 */
function buildClearCountryHref(
  isActive: boolean | undefined,
): string {
  if (isActive === undefined) {
    return '/admin/cities';
  }
  return `/admin/cities?isActive=${isActive ? 'true' : 'false'}`;
}