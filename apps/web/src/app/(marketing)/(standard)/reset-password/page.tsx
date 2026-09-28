/**
 * @businessplus/web -- password reset page
 *
 * Renders `/reset-password` -- the destination for the link in the
 * password-reset email. The URL arrives with `?token=<opaque>` from
 * the API's `POST /auth/forgot-password`; this page extracts the
 * token and renders a form that submits it to `resetPassword`.
 *
 * ---------------------------------------------------------------------
 * WHY A FULL PAGE, NOT A MODAL
 * ---------------------------------------------------------------------
 *
 *   The forgot-password flow has two surfaces:
 *
 *     - Request:  opened from inside the AuthModal (sign-in view).
 *                 The user is already on the site; a small modal
 *                 collecting their email is the lightest interaction.
 *
 *     - Reset:    reached by clicking a link in an email. The user
 *                 arrives from OUTSIDE the app, cold. A page is the
 *                 correct destination -- a modal implies the user
 *                 was already in the app.
 *
 *   The email's URL is a page URL, and the token travels in a query
 *   param. The `(standard)` layout provides the marketing header
 *   above this page, so the arrival is coherent even for a user who
 *   has never visited the site.
 *
 * ---------------------------------------------------------------------
 * TOKEN EXTRACTION FROM searchParams
 * ---------------------------------------------------------------------
 *
 *   Next.js 16's `searchParams` is a Promise; the page is async and
 *   awaits it. The value can be a `string`, `string[]`, or undefined
 *   -- a query param repeated in the URL arrives as an array. We
 *   normalize with `pickString`, same helper used elsewhere in the
 *   codebase, and treat any non-scalar-string value as missing.
 *
 *   Empty-string token is treated identically to missing token --
 *   both render the invalid state. A user who copies a broken URL
 *   from a truncated email gets the same recovery affordance as
 *   someone who typed `/reset-password` by hand.
 *
 * ---------------------------------------------------------------------
 * INVALID LINK STATE
 * ---------------------------------------------------------------------
 *
 *   The page renders one of two states based on the token:
 *
 *     token present -> <ResetPasswordForm token={...} />
 *     token missing -> an "invalid link" card
 *
 *   The invalid card deliberately does NOT try to be smart about
 *   what went wrong. It cannot distinguish "link expired and the
 *   API stripped the token" from "user typed the URL" from "email
 *   client truncated the URL". All three get the same recovery:
 *   a link back to sign-in where they can request a new reset.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT -- THE FORM IS THE CLIENT BOUNDARY
 * ---------------------------------------------------------------------
 *
 *   No `'use client'`. This page's job is to parse the URL and
 *   branch. The interactive form (password + confirm + submit +
 *   pending + error) lives in `ResetPasswordForm`, a Client
 *   Component. Same split as every other form-bearing page in the
 *   codebase.
 *
 * ---------------------------------------------------------------------
 * NO AUTH GATE
 * ---------------------------------------------------------------------
 *
 *   The page does NOT call `requireSession()`. A user who has
 *   forgotten their password is, by definition, signed out. If they
 *   happen to be signed in on a different device and click the
 *   reset link, the API still processes the reset (it does not
 *   check auth state for the reset endpoint) and invalidates all
 *   sessions -- including the one they're signed in on. That is
 *   the correct security posture: a credential change revokes
 *   access everywhere.
 */

import type { Metadata } from 'next';

import { ResetPasswordForm } from '../../../../components/marketing/ResetPasswordForm';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Reset password',
  description: 'Choose a new password for your BusinessPlus account.',
};

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface ResetPasswordPageProps {
  readonly searchParams: Promise<{
    readonly token?: string | string[];
  }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function ResetPasswordPage({
  searchParams,
}: ResetPasswordPageProps) {
  const params = await searchParams;
  const token = pickString(params.token);
  const hasToken = token !== undefined && token.length > 0;

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        {hasToken ? (
          <ResetPasswordForm token={token} />
        ) : (
          <InvalidLink />
        )}
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Invalid link state
// -----------------------------------------------------------------------------

function InvalidLink() {
  return (
    <>
      <header className={styles.header}>
        <h1 className={styles.title}>Link is invalid</h1>
        <p className={styles.subtitle}>
          This password reset link is missing a token, which usually
          means the URL was truncated or the link was retyped by hand.
        </p>
      </header>

      <p className={styles.helpText}>
        Request a fresh reset link from the sign-in screen. The link
        expires in 30 minutes, so a new one is the fastest way
        forward.
      </p>

      <a href="/" className={styles.primaryLink}>
        Back to sign in
      </a>
    </>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Extract a single string from a search-param value that could be
 * `string | string[] | undefined`. Returns `undefined` for the
 * missing or empty cases.
 *
 * Same helper as `/dashboard/reviews` and `/provider/notifications`.
 */
function pickString(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}