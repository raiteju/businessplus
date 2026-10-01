/**
 * @businessplus/web -- admin route-group layout
 *
 * Server Component. Responsibilities are now narrow:
 *
 *   1. RUN THE ROLE GATE. Redirect anyone who cannot reach the admin
 *      console, BEFORE any page under `/admin/*` renders.
 *
 *   2. FETCH THE DATA the shell needs -- the admin's profile, the
 *      unread notification count, and the recent notifications --
 *      IN PARALLEL.
 *
 *   3. RENDER <AdminShell> and let it own all the chrome.
 *
 * The chrome itself (top bar, sidebar, dropdowns, collapse state) is
 * a Client Component: `components/admin/AdminShell.tsx`. See that
 * file's header for the shell's architecture.
 *
 * ---------------------------------------------------------------------
 * WHY THE LAYOUT IS SERVER AND THE SHELL IS CLIENT
 * ---------------------------------------------------------------------
 *
 *   The session gate MUST run server-side -- it reads `cookies()`
 *   via `requireSession()`, which is a Server-only API. Adding
 *   `'use client'` to this file would break the gate.
 *
 *   The shell MUST be a Client Component -- it manages `collapsed`
 *   state, dropdown open/close state, outside-click listeners, and
 *   localStorage persistence. None of those work in a Server
 *   Component.
 *
 *   The split is the standard Next.js pattern: Server Component
 *   fetches + gates, Client Component manages interactivity.
 *   Mirrors what `provider/layout.tsx` does with `ProviderHeader`.
 *
 * ---------------------------------------------------------------------
 * ROLE GATE -- THREE CASES, TWO REDIRECTS
 * ---------------------------------------------------------------------
 *
 *   1. No session cookie            -> redirect to `/`.
 *                                      Auth is modal-only; there is
 *                                      no `/login` page to redirect
 *                                      to.
 *
 *   2. Session but no profile       -> redirect to `/`.
 *                                      `requireSession()` only
 *                                      checks that cookies are
 *                                      PRESENT; `getCurrentUser()`
 *                                      can still return `null` if
 *                                      the API call fails.
 *
 *   3. Session, profile, wrong role -> redirect to `/dashboard`.
 *                                      A customer or provider who
 *                                      landed here by mistake ends
 *                                      up at their own home, not at
 *                                      a 404.
 *
 * ---------------------------------------------------------------------
 * PARALLEL FETCHES
 * ---------------------------------------------------------------------
 *
 *   `getCurrentUser`, `fetchUnreadCount`, and `fetchNotifications`
 *   are independent -- none needs the result of another. They run
 *   in parallel via `Promise.all`. Serial execution would cost ~3x
 *   the wall time on every admin page load.
 *
 *   `getCurrentUser` is `React.cache`-wrapped, so a page that also
 *   calls it (like the dashboard) does not pay twice.
 *
 *   `fetchUnreadCount` and `fetchNotifications` return `null` on
 *   failure (they swallow errors -- see `lib/notifications.ts`).
 *   The layout tolerates `null` and coerces to safe defaults (0
 *   unread, empty list) so the shell always renders. A broken bell
 *   is cosmetic; a crashed admin console is not.
 *
 * ---------------------------------------------------------------------
 * WHY force-dynamic
 * ---------------------------------------------------------------------
 *
 *   The layout reads cookies via `requireSession()` and
 *   `getCurrentUser()`. A layout that reads cookies MUST opt out of
 *   Next.js's router-level RSC cache with
 *   `export const dynamic = 'force-dynamic'`.
 *
 * ---------------------------------------------------------------------
 * WHAT HAPPENED TO `layout.module.css`
 * ---------------------------------------------------------------------
 *
 *   The styling for the shell moved into
 *   `components/admin/AdminShell.module.css` when the shell chrome
 *   was extracted into its own component. `layout.module.css` in
 *   this directory is now DEAD -- nothing imports it. It is a
 *   candidate for deletion in a follow-up cleanup pass; the layout
 *   file itself no longer references it.
 */

import type { ReactNode } from 'react';

import { redirect } from 'next/navigation';

import type { Notification } from '@businessplus/shared-types';

import { AdminShell } from '../../../components/admin/AdminShell';
import { getCurrentUser } from '../../../lib/auth';
import {
  fetchNotifications,
  fetchUnreadCount,
} from '../../../lib/notifications';
import { requireSession } from '../../../lib/session';

// -----------------------------------------------------------------------------
// Route-segment config
// -----------------------------------------------------------------------------

/**
 * See "WHY force-dynamic" in the file header.
 */
export const dynamic = 'force-dynamic';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * How many recent unread notifications the bell dropdown receives.
 * Five is the same value the provider header uses -- the two bells
 * should feel identical.
 */
const RECENT_NOTIFICATIONS_LIMIT = 5;

// -----------------------------------------------------------------------------
// Layout
// -----------------------------------------------------------------------------

interface AdminLayoutProps {
  readonly children: ReactNode;
}

export default async function AdminLayout({ children }: AdminLayoutProps) {
  // Gate 1 -- presence of session cookies. Redirects to `/` when
  // absent.
  await requireSession('/');

  // Parallel fetches. See "PARALLEL FETCHES" in the file header.
  //
  // The notification fetchers are invoked WITHOUT a role check --
  // every signed-in role has an inbox, and we already know the user
  // has a session (gate 1 passed). The fetchers' own error handling
  // returns `null` on failure; the layout coerces to safe defaults
  // below.
  const [user, unreadCountResult, recentNotificationsResult] =
    await Promise.all([
      getCurrentUser(),
      fetchUnreadCount(),
      fetchNotifications({
        pageSize: RECENT_NOTIFICATIONS_LIMIT,
        unreadOnly: true,
      }),
    ]);

  // Gate 2 -- the session is present but the profile could not be
  // fetched (transient API issue, or an expired token middleware
  // could not refresh). Send the visitor home rather than render
  // the shell with no identity.
  if (user === null) {
    redirect('/');
  }

  // Gate 3 -- wrong role. Customer and provider both land on
  // `/dashboard` (their own home).
  if (user.role !== 'admin') {
    redirect('/dashboard');
  }

  // Coerce nullable fetches to safe defaults. A failed notification
  // fetch yields a bell with zero count and an empty dropdown --
  // correct degradation, not a crash. See "PARALLEL FETCHES".
  const unreadCount = unreadCountResult ?? 0;
  const recentNotifications: readonly Notification[] =
    recentNotificationsResult?.items ?? [];

  return (
    <AdminShell
      user={user}
      unreadCount={unreadCount}
      recentNotifications={recentNotifications}
    >
      {children}
    </AdminShell>
  );
}