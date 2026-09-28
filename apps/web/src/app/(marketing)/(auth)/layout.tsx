/**
 * @businessplus/web -- auth route-group layout
 *
 * Wraps `/login`, `/register`, and `/signup` -- the direct-URL
 * entry points into the auth flow. This layout is deliberately
 * minimal:
 *
 *   - It provides NO visual chrome of its own beyond a full-viewport
 *     neutral background. The modal's own backdrop dims that
 *     background on top, and the white modal card sits centered in
 *     the viewport.
 *
 *   - It does NOT render the MarketingHeader or SiteFooter. Auth
 *     pages are a focused task; the marketing chrome would compete
 *     for attention and (because the modal's backdrop dims the
 *     whole viewport) would appear as a dimmed clutter behind the
 *     card.
 *
 * ---------------------------------------------------------------------
 * WHY A NEW ROUTE GROUP, NOT (standard)
 * ---------------------------------------------------------------------
 *
 *   The `(standard)` group wraps every inner marketing page with
 *   the two-tier MarketingHeader and the full SiteFooter. Fine for
 *   `/catalog` and `/dashboard`; wrong for `/login`.
 *
 *   This group sits parallel to `(standard)` and `(homepage)` --
 *   three sibling groups that share the same `(marketing)` parent
 *   (which provides AuthModalProvider and the skip link). Each
 *   group supplies its own chrome. Splitting by group is the same
 *   pattern the codebase already uses: `(homepage)` gets the hero
 *   nav, `(standard)` gets the marketing chrome, `(auth)` gets
 *   nothing.
 *
 * ---------------------------------------------------------------------
 * WHY SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   No hooks, no state, no browser APIs. The interactive work
 *   (modal state, mode switching, close-navigates-home) lives in
 *   the `AuthPage` Client Component that each child page renders.
 *
 *   This layout's only job is to establish the full-viewport
 *   background so the child modal renders on a clean surface
 *   rather than the browser's default white.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS LAYOUT DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - Does NOT gate access. A signed-in user hitting `/login` gets
 *     the modal -- the AuthModal has no guard for "already
 *     authenticated". If that becomes a UX concern (e.g. showing
 *     "you're already signed in, redirecting..." or redirecting to
 *     /dashboard), it is a small follow-up in AuthPage.
 *
 *   - Does NOT render AuthModal. That is the page's job via
 *     AuthPage. This layout is chrome-only.
 */

import type { ReactNode } from 'react';

import styles from './layout.module.css';

// -----------------------------------------------------------------------------
// Layout
// -----------------------------------------------------------------------------

interface AuthLayoutProps {
  readonly children: ReactNode;
}

export default function AuthLayout({ children }: AuthLayoutProps) {
  return <div className={styles.shell}>{children}</div>;
}