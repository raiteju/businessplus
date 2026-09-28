/**
 * @businessplus/web -- /register page
 *
 * Renders the AuthModal in always-open mode on the `/register` URL,
 * with the initial mode set to `'register'`. The mirror image of
 * `/login`.
 *
 * Reached by:
 *
 *   - Direct URL entry (`yoursite.com/register`)
 *   - Email deep-links ("create an account to see your quote")
 *   - Password managers that pattern-match on /register / /signup
 *   - Search engines ranking "businessplus sign up"
 *
 * The interactive work lives entirely in `AuthPage`. This page is a
 * thin Server Component that passes the initial auth mode and does
 * nothing else.
 *
 * ---------------------------------------------------------------------
 * WHY THIS DEFAULT ROLE IS 'customer'
 * ---------------------------------------------------------------------
 *
 *   `AuthPage` hard-codes `role="customer"`. The register subview
 *   uses the role for two things:
 *
 *     - Which subtitle copy to render ("Join as a service provider
 *       and grow your business" vs "Join to post requests and
 *       receive quotations").
 *     - Which role the API receives for the new account.
 *
 *   A DIRECT-URL /register visitor is almost always a customer.
 *   Providers who want to sign up land on the marketing homepage's
 *   "Join BusinessPlus" CTA -- that button calls
 *   `AuthModalProvider.openProviderRegister()`, which opens the
 *   modal IN-APP with `role: 'provider'`. They never type
 *   `/register` into the browser and expect to be provisioned as a
 *   provider.
 *
 *   If that assumption ever changes, the fix is a query param --
 *   `/register?role=provider` read by the page and forwarded to
 *   AuthPage. Not needed today.
 *
 * ---------------------------------------------------------------------
 * RELATIONSHIP TO /signup
 * ---------------------------------------------------------------------
 *
 *   `/signup` is an alias that redirects here. See the sibling
 *   `signup/page.tsx`. Two URLs, one destination -- catches both
 *   spelling conventions users type from memory.
 *
 *   The canonical URL is `/register` because that matches the copy
 *   on the marketing site ("Register", "Sign up Now" link both
 *   route here).
 *
 * ---------------------------------------------------------------------
 * WHY SERVER COMPONENT + NO PAGE-LEVEL CSS
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `/login/page.tsx`:
 *
 *     - No hooks, no state. AuthPage handles interactivity.
 *     - No visible DOM. The modal portals to document.body; the
 *       background is the `(auth)` layout's `.shell`.
 *
 * ---------------------------------------------------------------------
 * METADATA
 * ---------------------------------------------------------------------
 *
 *   "Create account" reads naturally in a browser tab and in search
 *   results. The description mentions both customer and provider
 *   framing so a search for "businessplus provider sign up" still
 *   finds this page (the marketing site is the primary provider
 *   entry, but this page serves as a fallback).
 */

import type { Metadata } from 'next';

import { AuthPage } from '../../../../components/marketing/AuthPage';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Create account',
  description:
    'Create a BusinessPlus account to post quote requests, receive ' +
    'competing quotations, and hire local service providers.',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default function RegisterPage() {
  return <AuthPage initialMode="register" />;
}