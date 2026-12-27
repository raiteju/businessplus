/**
 * @businessplus/web -- /admin/users/[id] (user detail)
 *
 * The admin console's user detail page. Reads the user by id,
 * renders identity + account audit fields, and delegates every
 * mutation (suspend, reinstate, change role) to a Client Component
 * (`UserActionsPanel`) -- this file stays a pure Server Component.
 *
 * ---------------------------------------------------------------------
 * 404 -> notFound()
 * ---------------------------------------------------------------------
 *
 *   `fetchAdminUserById` returns null when the id does not resolve
 *   to a document. That null is the "this URL is stale or wrong"
 *   signal -- a link to a deleted account, a hand-edited URL, a
 *   bookmark after a delete.
 *
 *   Calling `notFound()` lets Next.js render its standard 404 UI
 *   for this route segment. Every OTHER failure mode from the
 *   fetcher (network, timeout, 5xx, malformed response) propagates
 *   as an ApiError and bubbles to the error boundary -- exactly
 *   the right UI for "the API is unreachable", distinct from "this
 *   user does not exist". Do not wrap the fetch in a try/catch;
 *   the two failure classes need different UIs and the framework
 *   already routes them correctly. Same discipline as
 *   `admin/pages/[id]/page.tsx`.
 *
 * ---------------------------------------------------------------------
 * WHY THE ACTIONS LIVE IN A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The three mutation controls (Suspend, Reinstate, Change role)
 *   need:
 *
 *     - local state (pending flags per action, confirm dialog open,
 *       error banner)
 *     - onClick handlers that call Server Actions
 *     - `router.refresh()` after a successful mutation so the
 *       Server Component re-reads the updated user
 *
 *   None of that is legal in a Server Component. The panel is a
 *   Client Component boundary; this file stays server-only. The
 *   split is deliberate: the whole page does not become a client
 *   bundle just because three buttons need to be interactive.
 *
 *   See `UserActionsPanel.tsx` for the client-side mechanics.
 *
 * ---------------------------------------------------------------------
 * WHY <UserActionsPanel> IS KEYED ON `${user.id}:${user.role}`
 * ---------------------------------------------------------------------
 *
 *   The panel seeds `selectedRole` from `user.role` in a useState
 *   initializer. React only runs useState initializers on first
 *   mount, NOT when props change. After a successful role change,
 *   `router.refresh()` re-renders this Server Component and passes
 *   a NEW `user` prop with a new role -- but React reuses the
 *   panel instance (same tree position, same component type) and
 *   does NOT re-run the initializer.
 *
 *   Without a key, `selectedRole` would happen to match the new
 *   server value in the common case (the admin selected the value
 *   the server accepted), and would silently diverge in the rarer
 *   case (a background refresh changes the role out from under the
 *   admin, another tab changes it, a future revalidation fires).
 *   That is exactly the class of bug that is invisible during
 *   development and obvious in production.
 *
 *   The key forces React to remount the panel when EITHER the user
 *   identity OR the user's role changes. A new key -> new
 *   component instance -> fresh useState seed -> the select is
 *   guaranteed to reflect the current server state.
 *
 *   The separator (`:`) is decorative -- `_id` is always 24 hex
 *   characters, so `user.id + user.role` would be unambiguous --
 *   but it makes the key self-documenting when read in devtools.
 *
 *   Same pattern as `admin/pages/[id]/page.tsx`'s
 *   `key={page.id}` on `<PageForm>`. The pages slice keys on
 *   identity only because that form has no role-analogue field;
 *   this slice keys on identity + role because the role is the
 *   thing being mutated.
 *
 * ---------------------------------------------------------------------
 * WHY NO `export const dynamic = 'force-dynamic'`
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `admin/pages/[id]/page.tsx` -- a page cannot
 *   be LESS dynamic than its parent layout. `admin/layout.tsx`
 *   reads cookies for the role gate and is already force-dynamic.
 *   The fetch here uses `authedApiFetch` (`cache: 'no-store'`),
 *   which is also sufficient on its own. The explicit export would
 *   be redundant.
 *
 * ---------------------------------------------------------------------
 * WHY NO `generateMetadata`
 * ---------------------------------------------------------------------
 *
 *   The page could export a `generateMetadata` that reads the
 *   user's name and title tags as "Jane Doe - Admin". It does not,
 *   for three reasons:
 *
 *     1. The admin console is behind a role gate. Search engines
 *        cannot reach it. There is no SEO value.
 *
 *     2. `generateMetadata` and the page body would each fire the
 *        same fetch. Next.js dedupes fetches with the same URL and
 *        options via `fetch`'s automatic request memoization, but
 *        `authedApiFetch` may not participate in that memoization
 *        depending on how the underlying `fetch` is wrapped. The
 *        safe pattern is to not add a second fetch for a value
 *        that only appears in a browser tab.
 *
 *     3. The admin shell's top bar already shows "Admin" as the
 *        context. The per-tab title is not a priority for an
 *        internal tool.
 *
 *   Add `generateMetadata` when/if the admin console grows a
 *   global search or a bookmark-heavy workflow where per-tab
 *   titles matter.
 *
 * ---------------------------------------------------------------------
 * TIME AND INITIALS HELPERS ARE NOW IMPORTED
 * ---------------------------------------------------------------------
 *
 *   The `formatDateTime` and `initialsOf` functions used to be
 *   defined locally in this file (and in several siblings). They
 *   were extracted to `lib/format-time.ts` and `lib/initials.ts`
 *   when the copy counts reached the extraction threshold -- the
 *   move is a pure replacement, no behavior change. See those files
 *   for the fallback ladders and the reasoning behind each one.
 *
 *   NOTE: `formatRelativeTime` is deliberately NOT imported. The
 *   detail view has no "relative time" affordance -- an operator
 *   reading a specific account wants the exact timestamp, not
 *   "3d ago". Every timestamp on this page goes through
 *   `formatDateTime`.
 */

import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';

import { UserActionsPanel } from '../../../../../components/admin/UserActionsPanel';
import { LocalTime } from '../../../../../components/shared/LocalTime';
import { initialsOf } from '../../../../../lib/initials';
import { fetchAdminUserById } from '../../../../../lib/admin-users';

import styles from './page.module.css';

import type {
  OAuthProvider,
  UserRole,
  UserStatus,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Route props
// -----------------------------------------------------------------------------

/**
 * Next.js 16 route props for a dynamic segment. `params` is a
 * Promise that resolves to the segment's typed payload; awaiting it
 * inside the component body is the current App Router contract.
 * Same shape as `admin/pages/[id]/page.tsx`.
 */
interface UserDetailRouteProps {
  readonly params: Promise<{ readonly id: string }>;
}

// -----------------------------------------------------------------------------
// Route
// -----------------------------------------------------------------------------

export default async function UserDetailRoute({
  params,
}: UserDetailRouteProps) {
  const { id } = await params;

  const user = await fetchAdminUserById(id);

  if (user === null) {
    notFound();
  }

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <Link href="/admin/users" className={styles.backLink}>
          <span aria-hidden="true">&larr;</span> Users
        </Link>

        <div className={styles.identity}>
          <UserAvatarLarge
            name={user.name}
            email={user.email}
            avatarUrl={user.avatarUrl}
          />
          <div className={styles.identityText}>
            <h1 className={styles.email}>{user.email}</h1>
            <p className={styles.name}>{user.name}</p>
            <div className={styles.badges}>
              <RoleBadge role={user.role} />
              <StatusBadge status={user.status} />
              {user.emailVerified ? (
                <span className={styles.verifiedBadge}>
                  <CheckIcon />
                  Email verified
                </span>
              ) : (
                <span className={styles.unverifiedBadge}>
                  Email not verified
                </span>
              )}
            </div>
          </div>
        </div>
      </header>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Account</h2>
        <dl className={styles.infoGrid}>
          <InfoRow label="User ID" value={user.id} mono />
          <InfoRow
            label="Joined"
            value={<LocalTime iso={user.createdAt} format="admin" />}
          />
          <InfoRow
            label="Last updated"
            value={<LocalTime iso={user.updatedAt} format="admin" />}
          />
          <InfoRow
            label="Last sign-in"
            value={
              user.lastLoginAt !== null
                ? <LocalTime iso={user.lastLoginAt} format="admin" />
                : 'Never'
            }
          />
          <InfoRow
            label="Sign-in methods"
            value={formatProviders(user.linkedProviders)}
          />
        </dl>
      </section>

      <UserActionsPanel key={`${user.id}:${user.role}`} user={user} />
    </div>
  );
}

// -----------------------------------------------------------------------------
// Sub-components
// -----------------------------------------------------------------------------

/**
 * Larger avatar for the detail header -- 56px, with the same
 * initials fallback the list uses. Inlined here rather than shared
 * with the list's avatar because the sizes, spacing, and roles
 * differ enough that a shared component would need a `size` prop
 * for two callers. Extract if a third appears.
 */
function UserAvatarLarge({
  name,
  email,
  avatarUrl,
}: {
  readonly name: string;
  readonly email: string;
  readonly avatarUrl: string | null;
}) {
  if (avatarUrl !== null) {
    return (
      // Plain <img> -- same rationale as the list page's avatar.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt=""
        className={styles.avatarLarge}
        width={56}
        height={56}
      />
    );
  }

  return (
    <span className={styles.avatarLargeFallback} aria-hidden="true">
      {initialsOf(name, email)}
    </span>
  );
}

function InfoRow({
  label,
  value,
  mono = false,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly mono?: boolean;
}) {
  return (
    <div className={styles.infoRow}>
      <dt className={styles.infoLabel}>{label}</dt>
      <dd className={mono ? styles.infoValueMono : styles.infoValue}>
        {value}
      </dd>
    </div>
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

function CheckIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

// -----------------------------------------------------------------------------
// Helpers -- label mapping
// -----------------------------------------------------------------------------

/**
 * Operator-facing label for a role. Same vocabulary the list page
 * uses; kept as a local copy rather than extracted because the two
 * surfaces will not always want the same string ("Admins" in a tab
 * strip, "Admin" on a detail badge). If they converge, extract.
 */
function roleLabel(role: UserRole): string {
  if (role === 'admin') {
    return 'Admin';
  }
  if (role === 'provider') {
    return 'Provider';
  }
  return 'Customer';
}

/**
 * Operator-facing label for a status. `'pending_verification'`
 * becomes "Unverified" -- matches the list page's vocabulary.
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

/**
 * Render the linked OAuth providers as a comma-separated list. An
 * empty list means the account is email/password-only -- returned
 * as a friendly phrase, not as an empty string, so the info grid
 * never has a blank value.
 */
function formatProviders(providers: readonly OAuthProvider[]): string {
  if (providers.length === 0) {
    return 'Email & password';
  }
  return providers
    .map((p) => (p === 'google' ? 'Google' : p))
    .join(', ');
}