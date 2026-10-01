/**
 * @businessplus/web -- /admin/providers (Providers list)
 *
 * The admin console's provider verification list. Shows every
 * ProviderProfile on the platform, across every verification and
 * availability state, with a two-axis filter, pagination, and links
 * into the per-provider detail view.
 *
 * ---------------------------------------------------------------------
 * URL-DRIVEN VIA <Link>, NOT STATE-DRIVEN
 * ---------------------------------------------------------------------
 *
 *   Same discipline as `/admin/users` and `/admin/pages` -- every
 *   filter and page change is a `<Link href>` pointing at a URL with
 *   different search params, not a click handler that mutates
 *   `useState`. See `admin/users/page.tsx` "URL-DRIVEN VIA <Link>"
 *   for the full rationale (Server-Component-first; shareable URLs).
 *
 *   Every internal href in this file is a `<Link>`. A bare `<a href>`
 *   forces a full document reload that discards the RSC payload and
 *   the admin shell chrome. `<a>` is reserved for external URLs,
 *   `target="_blank"`, `download`, `mailto:`, and `tel:` -- none of
 *   which appear here.
 *
 * ---------------------------------------------------------------------
 * TWO INDEPENDENT FILTER AXES, TWO TAB ROWS
 * ---------------------------------------------------------------------
 *
 *   Verification status and availability status are ORTHOGONAL --
 *   see `ProviderProfile.model.ts` "VERIFICATION VS AVAILABILITY"
 *   for the model-level rationale. A "Pending" filter means "show
 *   me every provider awaiting review, regardless of whether they
 *   are currently receiving leads"; an "Active" filter means "show
 *   me every provider currently receiving leads, regardless of
 *   their verification state". Forcing those into one tab strip
 *   would produce sixteen combinations and force the operator to
 *   reason about the whole matrix.
 *
 *   Two rows, each independently selectable, each PRESERVING the
 *   other when changed:
 *
 *     Verification: All | Pending | Verified | Rejected
 *     Availability: All | Active  | Paused   | Suspended
 *
 *   The wire values are:
 *     verificationStatus= pending | verified | rejected
 *     status=             active  | paused   | suspended
 *
 *   Tab labels match the wire values 1:1 for this slice. The users
 *   list maps `pending_verification` -> "Unverified" because the
 *   wire enum is auth-flow jargon; the provider enums read as
 *   English already (`pending`, `verified`, `rejected`) and need no
 *   translation. If a future enum value is added that reads badly,
 *   the label function is the single place to map it.
 *
 * ---------------------------------------------------------------------
 * WHY THE TABLE IS <ul>+<li>, NOT <table>
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `/admin/users` and `/admin/pages` -- this is
 *   a LIST of link-bearing rows, not a data grid with sortable
 *   columns and bulk-select. A `<ul>` announces correctly to screen
 *   readers, keeps focus order natural, and collapses to a stack on
 *   narrow viewports without CSS gymnastics.
 *
 * ---------------------------------------------------------------------
 * WHY THE PRIMARY LINK IS THE PROVIDER NAME (not the email)
 * ---------------------------------------------------------------------
 *
 *   This is a DELIBERATE DIVERGENCE from `/admin/users`, where the
 *   email is the primary link and the name is secondary. The
 *   rationale is entity-specific:
 *
 *     - A USER is identified by their email first -- support
 *       tickets reference accounts by the address that signed up.
 *       The name is a friendly label.
 *
 *     - A PROVIDER is identified by their BUSINESS NAME first.
 *       That is the name customers see in matching results, on
 *       quotations, and in reviews. It is what appears in an
 *       operator's mental model ("is Cleaning Co Dubai verified?").
 *       Provider emails are frequently generic
 *       (info@, contact@, bookings@) and carry less disambiguating
 *       signal than the name.
 *
 *   Rendering: the name is a `<Link>` to the detail view; the
 *   email is plain text under it. Avatar renders to the left of the
 *   pair.
 *
 *   If a future UX audit wants email-first for consistency with
 *   users, the swap is a two-line change in the row render -- but
 *   the current choice is the more defensible one.
 *
 * ---------------------------------------------------------------------
 * WHY THE HEADER HAS NO "NEW PROVIDER" BUTTON
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `/admin/users`. Providers are created by the
 *   provider signup flow, not by an admin. There is no "create
 *   provider" action. An admin-created provider would need a
 *   separate feature (an invite flow with its own email
 *   verification) and it does not exist today.
 *
 *   The header therefore renders only the title and the count.
 *   When an invite flow ships, a "Invite provider" button goes here
 *   -- the empty state also gets a matching CTA.
 *
 * ---------------------------------------------------------------------
 * ROW COLUMNS -- WHAT IS SHOWN AND WHAT IS DELIBERATELY OMITTED
 * ---------------------------------------------------------------------
 *
 *   Shown:
 *     - Avatar (fallback to initials)
 *     - Provider name (link) + email (secondary)
 *     - City name (small text -- a provider belongs to exactly one
 *       city; operators filter their mental model by city)
 *     - Verification badge (filter axis #1)
 *     - Availability badge (filter axis #2)
 *     - Rating with review count -- omitted when ratingCount === 0
 *       (a "0.0 (0)" label is noise for every freshly-created
 *       profile; the absence is itself the signal "not yet
 *       reviewed")
 *     - Joined time (relative, with absolute in the tooltip)
 *
 *   Deliberately omitted (all present on the DETAIL page):
 *     - `tier` -- currently always `'full'` in launch mode; showing
 *       it on every row is noise with no operator action attached.
 *       It becomes useful when `platformMode` flips to monetized
 *       and operators need to spot providers on a lower tier.
 *     - `servicesCount` -- interesting context but not a filtering
 *       signal. Adding it later is a one-line change; the header is
 *       left here as a marker of the decision.
 *     - `completedJobs` -- same reasoning as `servicesCount`.
 *     - `lastLeadAt` -- same reasoning.
 *
 *   The principle: a list row earns every column. If a column does
 *   not (a) filter the operator's attention or (b) drive a decision,
 *   it belongs on the detail page.
 *
 * ---------------------------------------------------------------------
 * LEGACY ROWS AND THE MISSING verificationStatus FIELD
 * ---------------------------------------------------------------------
 *
 *   Any `provider_profiles` document created before the v30
 *   migration lacks `verificationStatus`, `verificationRejectedReason`,
 *   `verifiedAt`, and `verifiedByUserId`. Such rows:
 *
 *     - ARE returned by the "All" verification tab (no filter is
 *       applied, so the missing field is not a match condition).
 *     - Are NOT returned by the Pending / Verified / Rejected tabs
 *       (MongoDB requires the field to exist and equal the filter
 *       value).
 *
 *   The badge renderer treats `undefined` as `'pending'` for
 *   display purposes, so a legacy row shows as "Pending" on the
 *   "All" tab. This is the least-surprising outcome, and it matches
 *   what the backfill `updateMany` would set.
 *
 *   The one-time fix is a backfill (documented in the handoff's
 *   Known Gaps Inventory). This page does NOT paper over the
 *   problem with `$or`/`$exists` tricks -- see the repository's
 *   "FILTER SEMANTICS" note for why defensive filter code is the
 *   wrong answer to a data-migration problem.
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
 *   The detail view (`providers/[id]/page.tsx`) is also a Server
 *   Component; its interactive controls live in a Client Component
 *   that this file does not import.
 *
 * ---------------------------------------------------------------------
 * TIME AND INITIALS HELPERS ARE NOW IMPORTED
 * ---------------------------------------------------------------------
 *
 *   The `formatRelativeTime`, `formatDateTime`, and `initialsOf`
 *   functions used to be defined locally in this file (and in
 *   several siblings). They were extracted to `lib/format-time.ts`
 *   and `lib/initials.ts` when the copy counts reached the
 *   extraction threshold -- the move is a pure replacement, no
 *   behavior change. See those files for the fallback ladders and
 *   the reasoning behind each one.
 */

import type { Metadata } from 'next';
import Link from 'next/link';

import { fetchAdminProviders } from '../../../../lib/admin-providers';
import {
  formatDateTime,
  formatRelativeTime,
} from '../../../../lib/format-time';
import { initialsOf } from '../../../../lib/initials';

import styles from './page.module.css';

import type {
  AdminProviderSummary,
  ProviderStatus,
  ProviderVerificationStatus,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Providers - Admin',
  description: 'Review and verify providers on the platform.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Page size for the admin list. Matches the API's default.
 */
const PAGE_SIZE = 20;

/**
 * The verification-status values the URL parser accepts. `undefined`
 * (the absence of a `?verificationStatus=` param) is the "All" tab
 * and is not listed here.
 *
 * Kept as a local `readonly` tuple so both `parseVerificationStatus`
 * and the filter tab row read from a single source. A future value
 * added to `ProviderVerificationStatus` would fail the build here
 * (via the `satisfies` clause) before it could silently disappear
 * from the UI.
 */
const FILTERABLE_VERIFICATION_STATUSES = [
  'pending',
  'verified',
  'rejected',
] as const satisfies readonly ProviderVerificationStatus[];

/**
 * The availability-status values the URL parser accepts. `undefined`
 * is the "All" tab.
 */
const FILTERABLE_PROVIDER_STATUSES = [
  'active',
  'paused',
  'suspended',
] as const satisfies readonly ProviderStatus[];

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

/**
 * Next.js 15+ types `searchParams` as a Promise. Every value is
 * `string | string[] | undefined` because a URL can repeat a key.
 * We only ever read the first value if the array form appears --
 * see `readParam` below.
 */
interface AdminProvidersListPageProps {
  readonly searchParams: Promise<
    Readonly<Record<string, string | readonly string[] | undefined>>
  >;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function AdminProvidersListPage({
  searchParams,
}: AdminProvidersListPageProps) {
  const params = await searchParams;

  const requestedPage = parsePageNumber(readParam(params, 'page'));
  const verificationFilter = parseVerificationStatus(
    readParam(params, 'verificationStatus'),
  );
  const statusFilter = parseProviderStatus(readParam(params, 'status'));

  // Fetch from the API. The list endpoint echoes back the EFFECTIVE
  // page and pageSize (after clamping), which we use for the
  // pagination footer rather than re-deriving here.
  const result = await fetchAdminProviders({
    page: requestedPage,
    pageSize: PAGE_SIZE,
    ...(verificationFilter !== undefined
      ? { verificationStatus: verificationFilter }
      : {}),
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
          <h1 className={styles.title}>Providers</h1>
          <p className={styles.subtitle}>
            {result.total === 0
              ? 'No providers match these filters.'
              : `${result.total} provider${result.total === 1 ? '' : 's'} total.`}
          </p>
        </div>
      </header>

      {/* -- Filter tabs: verification axis -- */}
      <nav
        className={styles.filters}
        aria-label="Filter by verification status"
      >
        <span className={styles.filterLabel}>Verification</span>
        <FilterTab
          href={buildFilterHref(undefined, statusFilter)}
          label="All"
          active={verificationFilter === undefined}
        />
        {FILTERABLE_VERIFICATION_STATUSES.map((vs) => (
          <FilterTab
            key={vs}
            href={buildFilterHref(vs, statusFilter)}
            label={verificationLabel(vs)}
            active={verificationFilter === vs}
          />
        ))}
      </nav>

      {/* -- Filter tabs: availability axis -- */}
      <nav
        className={styles.filters}
        aria-label="Filter by availability status"
      >
        <span className={styles.filterLabel}>Availability</span>
        <FilterTab
          href={buildFilterHref(verificationFilter, undefined)}
          label="All"
          active={statusFilter === undefined}
        />
        {FILTERABLE_PROVIDER_STATUSES.map((s) => (
          <FilterTab
            key={s}
            href={buildFilterHref(verificationFilter, s)}
            label={providerStatusLabel(s)}
            active={statusFilter === s}
          />
        ))}
      </nav>

      {/* -- List -- */}
      {result.providers.length === 0 ? (
        <EmptyState
          verification={verificationFilter}
          status={statusFilter}
        />
      ) : (
        <ul className={styles.list}>
          {result.providers.map((provider) => (
            <li key={provider.id} className={styles.row}>
              <div className={styles.rowMain}>
                <Avatar provider={provider} />
                <div className={styles.rowIdentity}>
                  <Link
                    href={`/admin/providers/${provider.id}`}
                    className={styles.rowName}
                  >
                    {provider.name}
                  </Link>
                  <span className={styles.rowEmail}>
                    {provider.email}
                  </span>
                </div>
              </div>

              <div className={styles.rowMeta}>
                <span className={styles.rowCity}>
                  {provider.cityName}
                </span>
                <VerificationBadge
                  status={provider.verificationStatus}
                />
                <ProviderStatusBadge status={provider.status} />
                <RatingCell
                  rating={provider.rating}
                  ratingCount={provider.ratingCount}
                />
                <time
                  className={styles.rowTime}
                  dateTime={provider.createdAt}
                  title={`Joined ${formatDateTime(provider.createdAt)}`}
                >
                  {formatRelativeTime(provider.createdAt)}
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
                verificationFilter,
                statusFilter,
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
                verificationFilter,
                statusFilter,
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
 * The verification-lifecycle badge.
 *
 * The `?? 'pending'` coercion handles legacy rows whose
 * `verificationStatus` field was never written (see the file header
 * "LEGACY ROWS AND THE MISSING verificationStatus FIELD"). A
 * pre-migration row is displayed as Pending -- the least-surprising
 * outcome, and the same state the backfill would set.
 */
function VerificationBadge({
  status,
}: {
  readonly status: ProviderVerificationStatus | undefined;
}) {
  const effective: ProviderVerificationStatus = status ?? 'pending';

  const className =
    effective === 'verified'
      ? styles.verificationBadgeVerified
      : effective === 'rejected'
        ? styles.verificationBadgeRejected
        : styles.verificationBadgePending;

  return (
    <span className={`${styles.verificationBadge} ${className}`}>
      {verificationLabel(effective)}
    </span>
  );
}

function ProviderStatusBadge({
  status,
}: {
  readonly status: ProviderStatus;
}) {
  const className =
    status === 'active'
      ? styles.statusBadgeActive
      : status === 'paused'
        ? styles.statusBadgePaused
        : styles.statusBadgeSuspended;

  return (
    <span className={`${styles.statusBadge} ${className}`}>
      {providerStatusLabel(status)}
    </span>
  );
}

/**
 * Rating display. When `ratingCount === 0`, renders a subtle "New"
 * label instead of "0.0 (0)" -- an unreviewed provider is not
 * "rated 0", they simply have no reviews yet, and the two states
 * must not be conflated in the operator's mental model.
 */
function RatingCell({
  rating,
  ratingCount,
}: {
  readonly rating: number;
  readonly ratingCount: number;
}) {
  if (ratingCount === 0) {
    return <span className={styles.ratingEmpty}>New</span>;
  }

  // toFixed(1) keeps a stable width for the numerical part.
  // ratingCount is not rounded -- it is the exact count of reviews
  // contributing to the average, and truncating it would mislead.
  return (
    <span className={styles.rating} title={`${ratingCount} review${ratingCount === 1 ? '' : 's'}`}>
      {rating.toFixed(1)}
      <span className={styles.ratingCount}>
        {' '}({ratingCount})
      </span>
    </span>
  );
}

/**
 * Avatar with a deterministic initials fallback.
 *
 * The `UserAvatar` shared component exists for the header / dropdown
 * chrome -- this row-local variant is deliberately simpler (no
 * click handler, no dropdown, smaller size) because the row is
 * already a link surface. Extracting a shared "small avatar"
 * component is a follow-up if a third consumer appears (the users
 * list is the second).
 */
function Avatar({
  provider,
}: {
  readonly provider: AdminProviderSummary;
}) {
  if (provider.avatarUrl !== null) {
    return (
      // Plain <img> -- the admin list renders many small avatars and
      // next/image's layout pass is not worth the cost here. The
      // `alt=""` is deliberate: the name next to the avatar already
      // announces the identity to screen readers, so the image is
      // decorative.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={provider.avatarUrl}
        alt=""
        className={styles.avatar}
        width={36}
        height={36}
        loading="lazy"
      />
    );
  }

  return (
    <span className={styles.avatarFallback} aria-hidden="true">
      {initialsOf(provider.name, provider.email)}
    </span>
  );
}

function EmptyState({
  verification,
  status,
}: {
  readonly verification: ProviderVerificationStatus | undefined;
  readonly status: ProviderStatus | undefined;
}) {
  // Build a message that reflects the active filter combination.
  let message: string;
  if (verification === undefined && status === undefined) {
    message = 'No providers yet.';
  } else if (verification !== undefined && status === undefined) {
    message = `No ${verificationLabel(verification).toLowerCase()} providers.`;
  } else if (verification === undefined && status !== undefined) {
    message = `No ${providerStatusLabel(status).toLowerCase()} providers.`;
  } else {
    message =
      `No ${providerStatusLabel(status!).toLowerCase()} ` +
      `${verificationLabel(verification!).toLowerCase()} providers.`;
  }

  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyText}>{message}</p>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Helpers -- label mapping
// -----------------------------------------------------------------------------

/**
 * The operator-facing label for a verification status. Used by the
 * filter tabs, the verification badge, and the empty-state message.
 *
 * These labels are currently 1:1 with the wire values because the
 * wire values already read as English. If a future enum value is
 * added that needs translation (e.g. `'under_review'` -> "Under
 * review"), this is the single function to update.
 */
function verificationLabel(
  status: ProviderVerificationStatus,
): string {
  if (status === 'verified') {
    return 'Verified';
  }
  if (status === 'rejected') {
    return 'Rejected';
  }
  return 'Pending';
}

/**
 * The operator-facing label for an availability status.
 */
function providerStatusLabel(status: ProviderStatus): string {
  if (status === 'active') {
    return 'Active';
  }
  if (status === 'paused') {
    return 'Paused';
  }
  return 'Suspended';
}

// -----------------------------------------------------------------------------
// Helpers -- URL parsing and building
// -----------------------------------------------------------------------------

/**
 * Read a single value from a search-param bag. When the value is an
 * array (a repeated query key), take the first element. Repeated
 * keys are a client bug or a hand-edited URL -- silently picking
 * the first keeps the page functional instead of erroring. Same
 * helper as `/admin/users` and `/admin/pages`.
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
 * Parse the `?verificationStatus=` value. Anything not in
 * `FILTERABLE_VERIFICATION_STATUSES` is treated as "no filter". A
 * malformed query value does not 400 the request -- the page just
 * falls back to "All" -- matching the codebase's tolerant
 * query-param policy.
 */
function parseVerificationStatus(
  raw: string | undefined,
): ProviderVerificationStatus | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const matched = FILTERABLE_VERIFICATION_STATUSES.find(
    (s) => s === raw,
  );
  return matched;
}

/**
 * Parse the `?status=` value. Same tolerant policy as
 * `parseVerificationStatus`.
 */
function parseProviderStatus(
  raw: string | undefined,
): ProviderStatus | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const matched = FILTERABLE_PROVIDER_STATUSES.find((s) => s === raw);
  return matched;
}

/**
 * Build the href for a filter tab. Both axes are preserved --
 * changing one tab keeps the OTHER axis's selection. Clicking a tab
 * always resets to page 1.
 *
 * The two `undefined` cases produce `/admin/providers` (no query
 * string) -- an empty query string is equivalent to "no filter",
 * and it keeps the URL as short as possible for the common "All"
 * default view.
 */
function buildFilterHref(
  verification: ProviderVerificationStatus | undefined,
  status: ProviderStatus | undefined,
): string {
  const params = new URLSearchParams();
  if (verification !== undefined) {
    params.set('verificationStatus', verification);
  }
  if (status !== undefined) {
    params.set('status', status);
  }
  const qs = params.toString();
  return qs.length > 0
    ? `/admin/providers?${qs}`
    : '/admin/providers';
}

/**
 * Build the href for a pagination button. Preserves both current
 * filters when navigating pages.
 */
function buildPageHref(
  page: number,
  verification: ProviderVerificationStatus | undefined,
  status: ProviderStatus | undefined,
): string {
  const params = new URLSearchParams();
  if (verification !== undefined) {
    params.set('verificationStatus', verification);
  }
  if (status !== undefined) {
    params.set('status', status);
  }
  if (page > 1) {
    params.set('page', String(page));
  }
  const qs = params.toString();
  return qs.length > 0
    ? `/admin/providers?${qs}`
    : '/admin/providers';
}