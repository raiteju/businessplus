/**
 * @businessplus/web -- /admin/users (Users list)
 *
 * The admin console's user list. Shows every account on the platform
 * -- customers, providers, and admins, across every lifecycle state
 * -- with role and status filters, pagination, and links into the
 * per-user detail view.
 *
 * ---------------------------------------------------------------------
 * URL-DRIVEN VIA <Link>, NOT STATE-DRIVEN
 * ---------------------------------------------------------------------
 *
 *   Same discipline as `/admin/pages` -- every filter and page change
 *   is a `<Link href>` pointing at a URL with different search
 *   params, not a click handler that mutates `useState`. See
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
 * TWO INDEPENDENT FILTER AXES, TWO TAB ROWS
 * ---------------------------------------------------------------------
 *
 *   Role and status are orthogonal. A "Providers" filter means
 *   "show me every provider, in any state"; a "Suspended" filter
 *   means "show me every suspended account, of any role". Forcing
 *   those into one tab strip would produce seven combinations and
 *   force the operator to reason about the whole matrix.
 *
 *   Two rows, each independently selectable, each PRESERVING the
 *   other when changed:
 *
 *     Role:   All | Customers | Providers | Admins
 *     Status: All | Active    | Suspended | Unverified
 *
 *   The wire values are:
 *     role=   customer | provider | admin
 *     status= active   | suspended | pending_verification
 *
 *   "Unverified" is the operator-facing label for the wire value
 *   `pending_verification`. Operators reason in outcomes; the
 *   backend owns the exact enum spelling.
 *
 *   `'deleted'` is deliberately not a tab. It is a terminal state
 *   reached only via a delete flow that does not exist yet; when
 *   it ships, a "Deleted" tab goes on this row -- the parser
 *   (`parseStatus`) will need its list widened, but nothing else
 *   changes.
 *
 * ---------------------------------------------------------------------
 * WHY THE TABLE IS <ul>+<li>, NOT <table>
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `/admin/pages` -- see that file's header.
 *   This is a LIST of link-bearing rows, not a data grid with
 *   sortable columns and bulk-select. A `<ul>` announces correctly
 *   to screen readers, keeps focus order natural, and collapses to
 *   a stack on narrow viewports without CSS gymnastics.
 *
 * ---------------------------------------------------------------------
 * WHY THE PRIMARY LINK IS THE EMAIL, NOT THE NAME
 * ---------------------------------------------------------------------
 *
 *   An operator identifies a user by email before any other field
 *   -- that is the vocabulary support tickets use ("the account
 *   that signed up with jane@acme.com"). The name is a friendly
 *   secondary label rendered under the email; a name alone is
 *   ambiguous when two users share a first name.
 *
 *   Rendering: the email is a `<Link>` to the detail view; the
 *   name is plain text. Avatar renders to the left of the pair.
 *   This matches the pattern `/admin/pages` uses (title is the
 *   link, slug is secondary) with the field roles swapped.
 *
 * ---------------------------------------------------------------------
 * WHY THE HEADER HAS NO "NEW USER" BUTTON
 * ---------------------------------------------------------------------
 *
 *   Unlike `/admin/pages` -- where an operator creates a page from
 *   the list view -- users are created by the SIGNUP flow, not by
 *   an admin. There is no "New user" action. An admin-created user
 *   would need a separate feature (an invite flow with its own
 *   email verification), and it does not exist today.
 *
 *   The header therefore renders only the title and the count.
 *   When an invite flow ships, a "Invite user" button goes here --
 *   the empty state also gets a matching CTA.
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
 *   The detail view (`users/[id]/page.tsx`) is also a Server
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

import { fetchAdminUsers } from '../../../../lib/admin-users';
import {
  formatDateTime,
  formatRelativeTime,
} from '../../../../lib/format-time';
import { initialsOf } from '../../../../lib/initials';

import styles from './page.module.css';

import type {
  AdminUserSummary,
  UserRole,
  UserStatus,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Users - Admin',
  description: 'Manage every user on the platform.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Page size for the admin list. Matches the API's default. A
 * smaller value would paginate a mid-size user base into many
 * screens; a larger value would ship hundreds of rows at once.
 */
const PAGE_SIZE = 20;

/**
 * The role filter values the URL parser accepts. `undefined` (the
 * absence of a `?role=` param) is the "All" tab and is not listed
 * here.
 *
 * Kept as a local `readonly` tuple so both `parseRole` and the
 * filter tab row read from a single source. A future role added to
 * the `UserRole` union would fail the build here (via the
 * `satisfies` clause) before it could silently disappear from the
 * UI.
 */
const FILTERABLE_ROLES = [
  'customer',
  'provider',
  'admin',
] as const satisfies readonly UserRole[];

/**
 * The status filter values the URL parser accepts. `undefined` is
 * the "All" tab.
 *
 * Note the wire/label split: `'pending_verification'` is the wire
 * value, but the tab is labelled "Unverified". The label is applied
 * in the `FilterTab` rendering, not here -- this list carries the
 * wire values that `parseStatus` matches against.
 */
const FILTERABLE_STATUSES = [
  'active',
  'suspended',
  'pending_verification',
] as const satisfies readonly UserStatus[];

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

/**
 * Next.js 15+ types `searchParams` as a Promise. Every value is
 * `string | string[] | undefined` because a URL can repeat a key
 * (`?role=admin&role=provider`). We only ever read the first value
 * if the array form appears -- see `readParam` below.
 */
interface AdminUsersListPageProps {
  readonly searchParams: Promise<
    Readonly<Record<string, string | readonly string[] | undefined>>
  >;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function AdminUsersListPage({
  searchParams,
}: AdminUsersListPageProps) {
  const params = await searchParams;

  const requestedPage = parsePageNumber(readParam(params, 'page'));
  const roleFilter = parseRole(readParam(params, 'role'));
  const statusFilter = parseStatus(readParam(params, 'status'));

  // Fetch from the API. The list endpoint echoes back the EFFECTIVE
  // page and pageSize (after clamping), which we use for the
  // pagination footer rather than re-deriving here.
  const result = await fetchAdminUsers({
    page: requestedPage,
    pageSize: PAGE_SIZE,
    ...(roleFilter !== undefined ? { role: roleFilter } : {}),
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
          <h1 className={styles.title}>Users</h1>
          <p className={styles.subtitle}>
            {result.total === 0
              ? 'No users match these filters.'
              : `${result.total} user${result.total === 1 ? '' : 's'} total.`}
          </p>
        </div>
      </header>

      {/* -- Filter tabs: role axis -- */}
      <nav className={styles.filters} aria-label="Filter by role">
        <span className={styles.filterLabel}>Role</span>
        <FilterTab
          href={buildFilterHref(undefined, statusFilter)}
          label="All"
          active={roleFilter === undefined}
        />
        {FILTERABLE_ROLES.map((role) => (
          <FilterTab
            key={role}
            href={buildFilterHref(role, statusFilter)}
            label={roleLabel(role)}
            active={roleFilter === role}
          />
        ))}
      </nav>

      {/* -- Filter tabs: status axis -- */}
      <nav className={styles.filters} aria-label="Filter by status">
        <span className={styles.filterLabel}>Status</span>
        <FilterTab
          href={buildFilterHref(roleFilter, undefined)}
          label="All"
          active={statusFilter === undefined}
        />
        {FILTERABLE_STATUSES.map((status) => (
          <FilterTab
            key={status}
            href={buildFilterHref(roleFilter, status)}
            label={statusLabel(status)}
            active={statusFilter === status}
          />
        ))}
      </nav>

      {/* -- List -- */}
      {result.users.length === 0 ? (
        <EmptyState role={roleFilter} status={statusFilter} />
      ) : (
        <ul className={styles.list}>
          {result.users.map((user) => (
            <li key={user.id} className={styles.row}>
              <div className={styles.rowMain}>
                <Avatar user={user} />
                <div className={styles.rowIdentity}>
                  <Link
                    href={`/admin/users/${user.id}`}
                    className={styles.rowEmail}
                  >
                    {user.email}
                  </Link>
                  <span className={styles.rowName}>{user.name}</span>
                </div>
              </div>

              <div className={styles.rowMeta}>
                <RoleBadge role={user.role} />
                <StatusBadge status={user.status} />
                <time
                  className={styles.rowTime}
                  dateTime={user.createdAt}
                  title={`Joined ${formatDateTime(user.createdAt)}`}
                >
                  {formatRelativeTime(user.createdAt)}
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
                roleFilter,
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
                roleFilter,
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

function RoleBadge({ role }: { readonly role: UserRole }) {
  const className =
    role === 'admin'
      ? styles.roleBadgeAdmin
      : role === 'provider'
        ? styles.roleBadgeProvider
        : styles.roleBadgeCustomer;

  return (
    <span className={`${styles.roleBadge} ${className}`}>
      {roleLabel(role)}
    </span>
  );
}

function StatusBadge({ status }: { readonly status: UserStatus }) {
  const className =
    status === 'active'
      ? styles.statusBadgeActive
      : status === 'suspended'
        ? styles.statusBadgeSuspended
        : status === 'pending_verification'
          ? styles.statusBadgePending
          : styles.statusBadgeDeleted;

  return (
    <span className={`${styles.statusBadge} ${className}`}>
      {statusLabel(status)}
    </span>
  );
}

/**
 * Avatar with a deterministic initials fallback. The `UserAvatar`
 * shared component exists for the header / dropdown chrome -- this
 * row-local variant is deliberately simpler (no click handler, no
 * dropdown, smaller size) because the row is already a link
 * surface. Extracting a shared "small avatar" component is a
 * follow-up if a second consumer appears.
 */
function Avatar({ user }: { readonly user: AdminUserSummary }) {
  if (user.avatarUrl !== null) {
    return (
      // Plain <img> -- the admin list renders many small avatars and
      // next/image's layout pass is not worth the cost here. A
      // follow-up optimization can swap to <Image> if this becomes
      // a hotspot. The `alt=""` is deliberate: the email next to
      // the avatar already announces the identity to screen
      // readers, so the image is decorative.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={user.avatarUrl}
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
      {initialsOf(user.name, user.email)}
    </span>
  );
}

function EmptyState({
  role,
  status,
}: {
  readonly role: UserRole | undefined;
  readonly status: UserStatus | undefined;
}) {
  // Build a message that reflects the active filter combination.
  // The three branches cover: no filters (unlikely -- a fresh
  // platform always has at least the seeded admin), a role-only
  // filter, a status-only filter, and both.
  let message: string;
  if (role === undefined && status === undefined) {
    message = 'No users yet.';
  } else if (role !== undefined && status === undefined) {
    message = `No ${roleLabel(role).toLowerCase()} accounts.`;
  } else if (role === undefined && status !== undefined) {
    message = `No ${statusLabel(status).toLowerCase()} accounts.`;
  } else {
    message =
      `No ${statusLabel(status!).toLowerCase()} ` +
      `${roleLabel(role!).toLowerCase()} accounts.`;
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
 * The operator-facing label for a role. Used by the filter tabs,
 * the role badge, and the empty-state message. One function, one
 * vocabulary, no drift between surfaces.
 */
function roleLabel(role: UserRole): string {
  if (role === 'admin') {
    return 'Admins';
  }
  if (role === 'provider') {
    return 'Providers';
  }
  return 'Customers';
}

/**
 * The operator-facing label for a status. `'pending_verification'`
 * becomes "Unverified" -- the wire value is an implementation
 * detail of the auth flow; the operator cares about the outcome.
 */
function statusLabel(status: UserStatus): string {
  if (status === 'active') {
    return 'Active';
  }
  if (status === 'suspended') {
    return 'Suspended';
  }
  if (status === 'pending_verification') {
    return 'Unverified';
  }
  return 'Deleted';
}

// -----------------------------------------------------------------------------
// Helpers -- URL parsing and building
// -----------------------------------------------------------------------------

/**
 * Read a single value from a search-param bag. When the value is an
 * array (a repeated query key like `?role=admin&role=provider`),
 * take the first element. Repeated keys are a client bug or a
 * hand-edited URL -- silently picking the first keeps the page
 * functional instead of erroring. Same helper as `/admin/pages`.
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
 * Parse the `?role=` value. Anything other than a value in
 * `FILTERABLE_ROLES` is treated as "no filter". A malformed query
 * value does not 400 the request -- the page just falls back to
 * "All" -- matching the codebase's tolerant query-param policy.
 */
function parseRole(raw: string | undefined): UserRole | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const matched = FILTERABLE_ROLES.find((r) => r === raw);
  return matched;
}

/**
 * Parse the `?status=` value. Same tolerant policy as `parseRole`.
 */
function parseStatus(raw: string | undefined): UserStatus | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const matched = FILTERABLE_STATUSES.find((s) => s === raw);
  return matched;
}

/**
 * Build the href for a filter tab. Both axes are preserved --
 * changing one tab keeps the OTHER axis's selection. Clicking a tab
 * always resets to page 1; switching filters while on page 5 of a
 * list that has 2 pages under the new filter would be confusing.
 *
 * The two `undefined` cases produce `/admin/users` (no query
 * string) -- an empty query string is equivalent to "no filter",
 * and it keeps the URL as short as possible for the common "All"
 * default view.
 */
function buildFilterHref(
  role: UserRole | undefined,
  status: UserStatus | undefined,
): string {
  const params = new URLSearchParams();
  if (role !== undefined) {
    params.set('role', role);
  }
  if (status !== undefined) {
    params.set('status', status);
  }
  const qs = params.toString();
  return qs.length > 0 ? `/admin/users?${qs}` : '/admin/users';
}

/**
 * Build the href for a pagination button. Preserves both current
 * filters when navigating pages.
 */
function buildPageHref(
  page: number,
  role: UserRole | undefined,
  status: UserStatus | undefined,
): string {
  const params = new URLSearchParams();
  if (role !== undefined) {
    params.set('role', role);
  }
  if (status !== undefined) {
    params.set('status', status);
  }
  if (page > 1) {
    params.set('page', String(page));
  }
  const qs = params.toString();
  return qs.length > 0 ? `/admin/users?${qs}` : '/admin/users';
}