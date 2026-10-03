/**
 * @businessplus/web -- /admin/banners (list)
 *
 * The admin console's banner list. Server Component; the interactive
 * pieces (filter chip clicks, pagination links, the "New banner" CTA)
 * are all `<Link>`s -- navigation, not JavaScript. No client state.
 *
 * ---------------------------------------------------------------------
 * WHY A SERVER COMPONENT (NOT CLIENT)
 * ---------------------------------------------------------------------
 *
 *   Same posture as `/admin/moderation/page.tsx` and
 *   `/admin/countries/page.tsx`. The page only READS: it parses
 *   `searchParams`, calls the fetcher, renders a header + filter
 *   chips + a list + pagination. Every "interaction" is a URL
 *   change driven by a `<Link>` -- the browser handles the
 *   navigation, Next.js re-renders the RSC tree server-side, and no
 *   client bundle is needed.
 *
 *   This separation is why the page stays a Server Component: the
 *   data fetch happens server-side with the request's auth cookie
 *   available, and the client only ever sees the mapped
 *   `AdminBannerView` shape.
 *
 * ---------------------------------------------------------------------
 * WHY searchParams IS A Promise
 * ---------------------------------------------------------------------
 *
 *   Next.js 16 changed `searchParams` from a synchronous object to a
 *   Promise. The current App Router contract is to `await` it inside
 *   the component body. Same for `params` on dynamic routes. This
 *   file does not have dynamic segments (the list is at
 *   `/admin/banners`, not `/admin/banners/[id]`), so only
 *   `searchParams` matters.
 *
 * ---------------------------------------------------------------------
 * THE FILTER STATE
 * ---------------------------------------------------------------------
 *
 *   Four optional axes, all URL-driven:
 *
 *     isActive  'true' | 'false' | absent (All)
 *     slot      one of the seven BannerSlot values, or absent (Any)
 *     cityId    a Mongo ObjectId string, or absent (Any)
 *     page      1-based page number, absent = page 1
 *
 *   `pageSize` is intentionally NOT exposed as a URL axis. The list
 *   is 20 rows per page -- a fixed operational default. Exposing a
 *   size axis would add a URL dimension that no operator has asked
 *   for, and pagination controls that change row count are a
 *   different feature (a table density setting) than pagination
 *   controls that move between pages.
 *
 *   Every href this page produces carries the FULL current filter
 *   state. A status tab click preserves the slot + city filters; a
 *   slot chip click preserves the status + city filters. Building
 *   the URL from the complete state is the only way to avoid the
 *   "did my filter get lost?" bug class.
 *
 * ---------------------------------------------------------------------
 * DEFAULT OMISSION FROM THE URL
 * ---------------------------------------------------------------------
 *
 *   Three URLs render the same "no filters" view:
 *
 *     /admin/banners
 *     /admin/banners?page=1
 *     /admin/banners?isActive=&slot=
 *
 *   Only the first is canonical. `buildHref` never writes a
 *   default-valued param: `page=1` and every `null` filter axis are
 *   omitted. Same discipline as `ModerationFilters.tsx` and
 *   `admin/moderation/page.tsx`.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS PAGE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No client state. Every interaction is a navigation.
 *
 *   - No per-row action buttons. The rows link to the detail page;
 *     activate, deactivate, and delete all happen THERE. Same
 *     discipline as the moderation queue -- a decision with
 *     consequences (delete, kill-switch) belongs on a page where
 *     the operator can see the full row first.
 *
 *   - No bulk operations. Not built in the API; not exposed here.
 *
 *   - No `export const dynamic = 'force-dynamic'`. The parent
 *     layout is force-dynamic (it reads cookies for the role gate),
 *     and `authedApiFetch` uses `cache: 'no-store'`. A page cannot
 *     be LESS dynamic than its layout.
 *
 *   - No `search` box. The banner surface has no free-text search
 *     axis today (slots + cities + active state are the only
 *     filters the API supports). Adding one would require an index
 *     on `altText` / `campaignTag` and a query change -- out of
 *     scope.
 *
 * ---------------------------------------------------------------------
 * SLOT LABELS ARE DECLARED LOCALLY
 * ---------------------------------------------------------------------
 *
 *   `BannerSlot` is a wire TYPE, not a runtime array. The display
 *   labels belong in the component that renders them -- same rule
 *   as `ModerationFilters.tsx`'s `SURFACE_LABELS` and `SLOT_VALUES`.
 *
 *   The `SLOT_VALUES` array is ordered to match the editorial
 *   reading of the ad surface: homepage slots first (the wide hero
 *   and its CTA strip), then service-detail slots, then cart, then
 *   dashboard. That order makes the filter chips scannable in the
 *   same sequence a marketing operator thinks about the pages.
 */

import Link from 'next/link';

import { fetchAdminBanners } from '../../../../lib/admin-banners';
import { buildCloudinaryUrl } from '../../../../lib/cloudinary-url';

import styles from './page.module.css';

import type { AdminBannerView, BannerSlot } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Route props
// -----------------------------------------------------------------------------

/**
 * Next.js 16 route props for a route with search params. Values are
 * `string | string[] | undefined` -- a repeated key
 * (`?slot=home_hero&slot=cart_top`) produces an array, which we
 * reject by accepting only the scalar-string form.
 */
interface BannerListRouteProps {
  readonly searchParams: Promise<
    Readonly<Record<string, string | readonly string[] | undefined>>
  >;
}

// -----------------------------------------------------------------------------
// Display definitions
// -----------------------------------------------------------------------------

/**
 * The three status tabs, in display order. Matches the shape of
 * every sibling admin list page -- the first tab is the operator's
 * common case ("show me what's live"), the last is the audit view.
 */
const STATUS_TABS: readonly {
  readonly value: 'all' | 'active' | 'inactive';
  readonly label: string;
}[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
];

/**
 * The seven `BannerSlot` members in editorial reading order. See
 * "SLOT LABELS ARE DECLARED LOCALLY" in the file header.
 */
const SLOT_VALUES: readonly BannerSlot[] = [
  'home_hero',
  'home_row_cta',
  'service_detail_top',
  'service_detail_side',
  'cart_top',
  'cart_bottom',
  'dashboard_banner',
];

const SLOT_LABELS: Record<BannerSlot, string> = {
  home_hero: 'Home Hero',
  home_row_cta: 'Home Row CTA',
  service_detail_top: 'Service Detail Top',
  service_detail_side: 'Service Detail Side',
  cart_top: 'Cart Top',
  cart_bottom: 'Cart Bottom',
  dashboard_banner: 'Dashboard',
};

// -----------------------------------------------------------------------------
// Filter state
// -----------------------------------------------------------------------------

/**
 * The complete filter state for one render of this page. Every
 * field maps 1:1 to a query param on `GET /admin/banners`.
 */
interface FilterState {
  readonly isActive: boolean | null;
  readonly slot: BannerSlot | null;
  readonly cityId: string | null;
  readonly page: number;
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Read a single string from a `searchParams` value. Values are
 * `string | string[] | undefined`; we accept only the scalar-string
 * form. Anything else (array from a repeated key, missing) resolves
 * to `null`.
 */
function readParam(
  raw: string | readonly string[] | undefined,
): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * Read the isActive axis. `'true'` -> true, `'false'` -> false,
 * anything else (including absent) -> null (no filter).
 */
function readIsActive(
  raw: string | readonly string[] | undefined,
): boolean | null {
  const value = readParam(raw);
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  return null;
}

/**
 * Read the slot axis. Validated against the seven-member union.
 * Unrecognized values fall back to null (Any) rather than a 400 --
 * same reasoning as `readStatus` in the moderation page.
 */
function readSlot(
  raw: string | readonly string[] | undefined,
): BannerSlot | null {
  const value = readParam(raw);
  if (value === null) {
    return null;
  }
  for (const candidate of SLOT_VALUES) {
    if (candidate === value) {
      return candidate;
    }
  }
  return null;
}

/**
 * Read the 1-based page number. Missing / non-numeric / < 1 all fall
 * back to 1.
 */
function readPage(
  raw: string | readonly string[] | undefined,
): number {
  const value = readParam(raw);
  if (value === null) {
    return 1;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return 1;
  }
  return Math.floor(parsed);
}

/**
 * Build the canonical `/admin/banners?...` href for a filter state.
 * Defaults are omitted -- see "DEFAULT OMISSION FROM THE URL" in
 * the file header.
 *
 * Param order matches `lib/admin-banners.ts`'s serialization order
 * (page, isActive, slot, cityId) so URLs produced by chips, tabs,
 * and the fetcher look identical when logged side-by-side.
 */
function buildHref(state: FilterState): string {
  const params = new URLSearchParams();

  if (state.page > 1) {
    params.set('page', String(state.page));
  }
  if (state.isActive !== null) {
    params.set('isActive', state.isActive ? 'true' : 'false');
  }
  if (state.slot !== null) {
    params.set('slot', state.slot);
  }
  if (state.cityId !== null && state.cityId.length > 0) {
    params.set('cityId', state.cityId);
  }

  const qs = params.toString();
  return qs.length > 0 ? `/admin/banners?${qs}` : '/admin/banners';
}

/**
 * Render a compact window label. The full ISO timestamps are too
 * long for a table cell; a short "2026-01-01 → 2026-03-31" reads
 * fine and fits.
 *
 * `toISOString().slice(0, 10)` produces `YYYY-MM-DD` -- the
 * canonical short date. We deliberately do NOT call
 * `toLocaleDateString` here: server-side rendering under different
 * locales would produce different output for the same data, which
 * makes SSR/CSR hydration mismatches possible if this page is ever
 * ported to a Client Component. The ISO short form is stable across
 * every environment.
 */
function formatWindow(startsAt: string, endsAt: string): string {
  return `${startsAt.slice(0, 10)} \u2192 ${endsAt.slice(0, 10)}`;
}

/**
 * Render the city cell for a banner. Global banners (cityId null)
 * show the literal "Global"; the wire contract already nulls
 * cityName and cityCountryCode for that case. See
 * `admin-banner.ts` "WHY cityName AND cityCountryCode ARE
 * DENORMALIZED".
 */
function formatCity(banner: AdminBannerView): string {
  if (banner.cityId === null) {
    return 'Global';
  }
  if (banner.cityName === null) {
    // Defensive: a non-null cityId with a null cityName means the
    // enrichment join missed (an orphan FK). Render a neutral label
    // rather than crashing -- the operator can open the row to
    // investigate.
    return '(unknown)';
  }
  return banner.cityCountryCode !== null
    ? `${banner.cityName} (${banner.cityCountryCode})`
    : banner.cityName;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function BannerListRoute({
  searchParams,
}: BannerListRouteProps) {
  const params = await searchParams;

  const state: FilterState = {
    isActive: readIsActive(params.isActive),
    slot: readSlot(params.slot),
    cityId: readParam(params.cityId),
    page: readPage(params.page),
  };

  // Build the fetch query. Omitted axes stay omitted so the API
  // applies its own defaults -- matching the URL's omission rule.
  const page = await fetchAdminBanners({
    page: state.page,
    ...(state.isActive !== null ? { isActive: state.isActive } : {}),
    ...(state.slot !== null ? { slot: state.slot } : {}),
    ...(state.cityId !== null ? { cityId: state.cityId } : {}),
  });

  // The status tabs and slot chips both need to know the CURRENT
  // state to render the active marker; `buildHref` needs it to
  // produce the correct next URL. Both use `state` above.
  const activeTabValue: 'all' | 'active' | 'inactive' =
    state.isActive === null ? 'all' : state.isActive ? 'active' : 'inactive';

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <div className={styles.identity}>
          <h1 className={styles.title}>Banners</h1>
          <p className={styles.subtitle}>
            Advertising placements across the platform. Each banner
            targets a slot and optionally a city; the highest-priority
            active banner whose window contains now wins the slot.
          </p>
        </div>
        <div className={styles.headerActions}>
          <Link
            href="/admin/banners/new"
            className={styles.primaryAction}
          >
            New banner
          </Link>
          <div className={styles.countBadge} aria-live="polite">
            <span className={styles.countNumber}>{page.totalItems}</span>
            <span className={styles.countLabel}>
              {page.totalItems === 1 ? 'banner' : 'banners'}
            </span>
          </div>
        </div>
      </header>

      {/* ── Status tabs ─────────────────────────────────────────── */}
      <nav className={styles.tabs} aria-label="Filter banners by status">
        {STATUS_TABS.map((tab) => {
          const active = tab.value === activeTabValue;
          const nextIsActive: boolean | null =
            tab.value === 'all' ? null : tab.value === 'active';
          const href = buildHref({
            ...state,
            isActive: nextIsActive,
            page: 1, // tab changes reset the page
          });
          return (
            <Link
              key={tab.value}
              href={href}
              className={`${styles.tab} ${active ? styles.tabActive : ''}`}
              aria-current={active ? 'page' : undefined}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>

      {/* ── Slot filter chips ───────────────────────────────────── */}
      <div className={styles.filterRow}>
        <span className={styles.filterLabel}>Slot</span>
        <Link
          href={buildHref({ ...state, slot: null, page: 1 })}
          className={
            state.slot === null
              ? `${styles.chip} ${styles.chipActive}`
              : styles.chip
          }
          aria-current={state.slot === null ? 'true' : undefined}
        >
          Any
        </Link>
        {SLOT_VALUES.map((value) => {
          const active = value === state.slot;
          return (
            <Link
              key={value}
              href={buildHref({ ...state, slot: value, page: 1 })}
              className={
                active
                  ? `${styles.chip} ${styles.chipActive}`
                  : styles.chip
              }
              aria-current={active ? 'true' : undefined}
            >
              {SLOT_LABELS[value]}
            </Link>
          );
        })}
      </div>

      {/* ── List ────────────────────────────────────────────────── */}
      {page.items.length === 0 ? (
        <div className={styles.emptyState}>
          <p className={styles.emptyTitle}>No banners match the filters.</p>
          <p className={styles.emptyHint}>
            {state.isActive !== null || state.slot !== null || state.cityId !== null
              ? 'Try clearing a filter, or create the first banner.'
              : 'Create the first banner to populate a slot.'}
          </p>
        </div>
      ) : (
        <ul className={styles.list}>
          {page.items.map((banner) => (
            <li key={banner.id}>
              <Link
                href={`/admin/banners/${banner.id}`}
                className={styles.row}
              >
                <BannerThumbnail
                  imagePublicId={banner.imagePublicId}
                  altText={banner.altText}
                />

                <div className={styles.rowBody}>
                  <div className={styles.rowPrimary}>
                    {SLOT_LABELS[banner.slot]}
                  </div>
                  <div className={styles.rowSecondary}>
                    {formatCity(banner)}
                    <span className={styles.rowSeparator}>·</span>
                    {formatWindow(banner.startsAt, banner.endsAt)}
                  </div>
                </div>

                <div className={styles.rowMeta}>
                  <span className={styles.rowPriority}>
                    Priority {banner.priority}
                  </span>
                  <span
                    className={
                      banner.isActive
                        ? `${styles.statusBadge} ${styles.statusBadgeActive}`
                        : `${styles.statusBadge} ${styles.statusBadgeInactive}`
                    }
                  >
                    {banner.isActive ? 'Active' : 'Inactive'}
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {/* ── Pagination ──────────────────────────────────────────── */}
      {page.totalPages > 1 ? (
        <nav
          className={styles.pagination}
          aria-label="Pagination"
        >
          {page.hasPrevPage ? (
            <Link
              href={buildHref({ ...state, page: page.page - 1 })}
              className={styles.paginationLink}
            >
              ← Previous
            </Link>
          ) : (
            <span
              className={`${styles.paginationLink} ${styles.paginationLinkDisabled}`}
              aria-disabled="true"
            >
              ← Previous
            </span>
          )}

          <span className={styles.paginationInfo}>
            Page {page.page} of {page.totalPages}
          </span>

          {page.hasNextPage ? (
            <Link
              href={buildHref({ ...state, page: page.page + 1 })}
              className={styles.paginationLink}
            >
              Next →
            </Link>
          ) : (
            <span
              className={`${styles.paginationLink} ${styles.paginationLinkDisabled}`}
              aria-disabled="true"
            >
              Next →
            </span>
          )}
        </nav>
      ) : null}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Row thumbnail
// -----------------------------------------------------------------------------

interface BannerThumbnailProps {
  readonly imagePublicId: string;
  readonly altText: string;
}

/**
 * The small square image at the start of each row.
 *
 * Renders a fallback swatch (with the alt text truncated to the first
 * few words) when `buildCloudinaryUrl` returns null -- same posture
 * as `MediaThumb` in `ServiceMediaManager.tsx`. A missing
 * `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` collapses to the fallback
 * rather than breaking the page.
 */
function BannerThumbnail({
  imagePublicId,
  altText,
}: BannerThumbnailProps) {
  const url = buildCloudinaryUrl(imagePublicId);

  if (url === null) {
    return (
      <div className={styles.thumb}>
        <span className={styles.thumbFallback}>
          {altText.length > 40 ? `${altText.slice(0, 40)}…` : altText}
        </span>
      </div>
    );
  }

  return (
    <div className={styles.thumb}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt=""
        className={styles.thumbImage}
        loading="lazy"
      />
    </div>
  );
}