/**
 * @businessplus/web -- provider route-group layout
 *
 * Wraps every `/provider/*` page with the provider chrome, the site
 * footer, and a role gate. Server Component.
 *
 * ─────────────────────────────────────────────────────────────
 * ROUTE LOCATION -- (marketing)/provider/, NOT app/provider/
 * ─────────────────────────────────────────────────────────────
 *
 *   This layout lives inside the `(marketing)` route group so it
 *   inherits the root `<AuthModalProvider>` from
 *   `(marketing)/layout.tsx`. The auth modal is a singleton (see
 *   `AuthModalProvider.tsx` -- two instances would fight over focus
 *   traps and body scroll), so it must be provided once at the
 *   tree root. Placing provider pages under `(marketing)` reuses
 *   that instance rather than duplicating it.
 *
 *   This layout does NOT inherit the `(standard)` chrome -- that
 *   group provides the CUSTOMER MarketingHeader. Provider pages
 *   need ProviderHeader, which this layout renders itself.
 *
 * ─────────────────────────────────────────────────────────────
 * FOOTER -- REVISED DECISION (was: no footer)
 * ─────────────────────────────────────────────────────────────
 *
 *   This layout previously did NOT render `<SiteFooter />`. The
 *   rationale at the time: "provider pages are a signed-in work
 *   surface, not a marketing site -- a legal footer at the bottom
 *   of a leads inbox is noise."
 *
 *   That rationale was wrong for three reasons:
 *
 *     1. The footer carries legal/compliance links (Privacy, Terms,
 *        Contact). Every page a user can reach must be able to
 *        surface those -- signed-in or not. Regulatory exposure is
 *        not a "marketing site" concern, it is a platform concern.
 *
 *     2. Providers are also consumers of the platform's policies.
 *        They need to be able to reach the same legal pages the
 *        customer side offers, without a hard navigation away from
 *        their work surface.
 *
 *     3. The PROVIDER pages were originally under `(standard)/`
 *        (before a folder move corrected the header bug) and
 *        inherited the footer as a side effect. Removing it was a
 *        regression, not a design decision -- even though the file
 *        header documented it as intentional at the time.
 *
 *   The fix mirrors `(standard)/layout.tsx`: a flex-column shell
 *   with `.main { flex: 1 }` pushes the footer to the bottom of the
 *   viewport when a page's content is shorter than the screen, so
 *   the footer never floats mid-page.
 *
 * ─────────────────────────────────────────────────────────────
 * ROLE GATE -- THREE CASES, TWO REDIRECTS
 * ─────────────────────────────────────────────────────────────
 *
 *   1. No session cookie           -> redirect to `/`
 *                                     (via `requireSession('/')`).
 *                                     Auth is modal-only; there is no
 *                                     `/login` page to redirect to.
 *                                     The homepage has the "Sign In"
 *                                     button that opens the modal.
 *
 *   2. Session but no profile      -> redirect to `/`.
 *                                     `requireSession()` only checks
 *                                     that cookies are PRESENT.
 *                                     `getCurrentUser()` can still
 *                                     return `null` if the API call
 *                                     fails -- rare, but the honest
 *                                     response is to send the visitor
 *                                     home rather than render a
 *                                     provider shell with no identity.
 *
 *   3. Session, profile, wrong role -> redirect to `/dashboard`.
 *                                     A customer who lands here most
 *                                     likely followed a stale link or
 *                                     a bookmarked URL. Their own
 *                                     dashboard is the kindest place
 *                                     to land them.
 *
 *   Admin lands on `/dashboard` too -- there is no admin surface yet
 *   (Phase 13c). When `/admin` ships, add a role-specific case here.
 *
 * ─────────────────────────────────────────────────────────────
 * WHY force-dynamic
 * ─────────────────────────────────────────────────────────────
 *
 *   The layout reads per-request state (`cookies()` via
 *   `requireSession()`, `getCurrentUser()` via `authedApiFetch`, and
 *   the notification fetchers). Per handoff Lesson #200, a layout
 *   that reads cookies MUST opt out of Next.js's router-level RSC
 *   cache with `export const dynamic = 'force-dynamic'` -- reading
 *   `cookies()` alone does not opt out, and the layout would render
 *   once and never re-execute across navigations. Same directive the
 *   customer `(standard)` layout carries.
 *
 * ─────────────────────────────────────────────────────────────
 * NOTIFICATION FETCHES -- PARALLEL, IN THE LAYOUT
 * ─────────────────────────────────────────────────────────────
 *
 *   The layout fetches two things from the notification module and
 *   passes them to `<ProviderHeader />` as props:
 *
 *     - unreadCount         -- for the bell badge
 *     - recentNotifications -- the last 5 unread, for the dropdown
 *
 *   Both run in parallel with the user fetch (via `Promise.all`)
 *   so the layout does not pay three serial round-trips.
 *
 *   STALENESS: `force-dynamic` means the layout re-executes on every
 *   hard navigation and every page load, but NOT on soft (client-side)
 *   navigations between sibling provider routes -- Next.js preserves
 *   the layout for same-tree navigations. The bell badge therefore
 *   reflects the count as of the last layout render. After a
 *   `markNotificationsRead` Server Action, the action invalidates the
 *   root layout and the caller calls `router.refresh()` -- which
 *   re-executes this layout and refreshes the badge.
 *
 * ─────────────────────────────────────────────────────────────
 * MAIN LANDMARK
 * ─────────────────────────────────────────────────────────────
 *
 *   Provider pages render their own `<main id="main-content">`. The
 *   `id` matches the skip-link target convention used by the
 *   codebase (see `(marketing)/layout.tsx`).
 *
 * ─────────────────────────────────────────────────────────────
 * AVATAR URL PROP -- PASSED THROUGH TO ProviderHeader
 * ─────────────────────────────────────────────────────────────
 *
 *   `user.avatarUrl` is forwarded to `<ProviderHeader />` as
 *   `userAvatarUrl`. This is what makes real Cloudinary-hosted
 *   avatars render in the header dropdown.
 *
 *   The value is `string | null` and both shapes are handled by
 *   `UserAvatar` -- an absolute URL passes through unchanged; a
 *   bare Cloudinary public_id is expanded at render time. See
 *   `lib/cloudinary-url.ts` "ABSOLUTE-URL PASSTHROUGH".
 */

import type { ReactNode } from 'react';

import { redirect } from 'next/navigation';

import type { Notification } from '@businessplus/shared-types';

import { SiteFooter } from '../../../components/marketing/SiteFooter';
import { ProviderHeader } from '../../../components/provider/ProviderHeader';
import { getCurrentUser } from '../../../lib/auth';
import {
  fetchNotifications,
  fetchUnreadCount,
} from '../../../lib/notifications';
import { requireSession } from '../../../lib/session';

import styles from './layout.module.css';

// -----------------------------------------------------------------------------
// Route-segment config
// -----------------------------------------------------------------------------

/**
 * See "WHY force-dynamic" in the file header. Required because the
 * layout reads cookies via `requireSession()`, `getCurrentUser()`,
 * and the notification fetchers.
 */
export const dynamic = 'force-dynamic';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * How many recent notifications the bell dropdown receives. Five is
 * the sweet spot the industry has converged on (GitHub, Linear,
 * Stripe): enough to glance, short enough to not need pagination
 * inside a dropdown. "View all" navigates to the full list page.
 */
const RECENT_NOTIFICATIONS_LIMIT = 5;

// -----------------------------------------------------------------------------
// Layout
// -----------------------------------------------------------------------------

interface ProviderLayoutProps {
  readonly children: ReactNode;
}

export default async function ProviderLayout({
  children,
}: ProviderLayoutProps) {
  // Gate 1 -- presence of session cookies. Redirects to `/` when
  // absent. See "ROLE GATE" in the file header for why the target is
  // `/` and not `/login`.
  await requireSession('/');

  // Fetch user and notifications in parallel. `getCurrentUser` is
  // React.cache-wrapped, so sibling pages and other layouts pay the
  // cost at most once per request.
  const [user, unreadCountResult, recentNotificationsResult] =
    await Promise.all([
      getCurrentUser(),
      fetchUnreadCount(),
      fetchNotifications({
        pageSize: RECENT_NOTIFICATIONS_LIMIT,
        unreadOnly: true,
      }),
    ]);

  if (user === null) {
    // Session cookies are present but the profile fetch failed
    // (transient API issue or expired token that middleware could
    // not refresh). Send the visitor home rather than render the
    // provider chrome with no identity.
    redirect('/');
  }

  if (user.role !== 'provider') {
    // A customer or admin who landed here by mistake. Their own
    // dashboard is the kinder destination than a 404 or a bounce
    // to the homepage. See "ROLE GATE" case 3.
    redirect('/dashboard');
  }

  // Tolerate null from either fetcher -- a signed-out mid-request
  // state or an API hiccup yields a bell with zero count and an
  // empty dropdown, rather than a crashed page.
  const unreadCount = unreadCountResult ?? 0;
  const recentNotifications: readonly Notification[] =
    recentNotificationsResult?.items ?? [];

  return (
    <div className={styles.shell}>
      <ProviderHeader
        userName={user.name}
        userAvatarUrl={user.avatarUrl}
        unreadCount={unreadCount}
        recentNotifications={recentNotifications}
      />

      <main id="main-content" className={styles.main}>
        {children}
      </main>

      <SiteFooter />
    </div>
  );
}