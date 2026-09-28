/**
 * @businessplus/web -- /login page
 *
 * Renders the AuthModal in always-open mode on the `/login` URL.
 * Reached by:
 *
 *   - Direct URL entry (`yoursite.com/login`) -- user muscle memory
 *   - Email deep-links ("sign in to see your job", etc.)
 *   - Password managers that pattern-match on /login
 *   - Search engines ranking "businessplus sign in"
 *
 * The interactive work lives entirely in `AuthPage`. This page is a
 * thin Server Component that passes the initial auth mode and does
 * nothing else.
 *
 * ---------------------------------------------------------------------
 * WHY A PAGE, NOT A REDIRECT
 * ---------------------------------------------------------------------
 *
 *   The laziest fix for "user typed /login and got 404" would be a
 *   Server Component that calls `redirect('/')` -- the homepage has
 *   a Sign In button, so the user lands there and clicks. That
 *   works, but it is a bad experience:
 *
 *     - It loses the user's INTENT. They typed "/login" -- they
 *       want to sign in, not browse the homepage and then hunt for
 *       the button.
 *     - It breaks password managers, which look for a form on the
 *       /login page. A redirect means they never find it.
 *     - It makes /login useless for email deep-links.
 *
 *   A real page renders the modal immediately. The user is already
 *   where they wanted to be.
 *
 * ---------------------------------------------------------------------
 * WHY SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   No hooks, no state, no browser APIs. AuthPage is a Client
 *   Component; this file just picks the initial mode and renders it.
 *   Splitting the mode decision to the Server Component means the
 *   AuthPage Client bundle is the same for both `/login` and
 *   `/register` -- only the initial prop differs.
 *
 * ---------------------------------------------------------------------
 * WHY NO PAGE-LEVEL CSS
 * ---------------------------------------------------------------------
 *
 *   The page produces no visible DOM. AuthPage renders the
 *   AuthModal, which portals to document.body (see
 *   `AuthModal.tsx`'s `createPortal` call). The background the modal
 *   sits on is provided by the `(auth)` route-group layout's
 *   `.shell` class.
 *
 *   There is nothing left for a page-level `.module.css` to do. If
 *   a future design needs a "Back to homepage" corner link above
 *   the modal, that belongs in the layout, not here.
 *
 * ---------------------------------------------------------------------
 * METADATA
 * ---------------------------------------------------------------------
 *
 *   Title and description set so:
 *
 *     - Browser tab reads "Sign in - BusinessPlus" instead of the
 *       generic root layout title.
 *     - Search results for "businessplus sign in" show a real
 *       description rather than a blank or the marketing homepage's
 *       copy.
 */

import type { Metadata } from 'next';

import { AuthPage } from '../../../../components/marketing/AuthPage';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Sign in',
  description:
    'Sign in to your BusinessPlus account to post quote requests, ' +
    'manage jobs, and message providers.',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default function LoginPage() {
  return <AuthPage initialMode="sign-in" />;
}