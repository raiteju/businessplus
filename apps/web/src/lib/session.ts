/**
 * @businessplus/web -- session cookie layer
 *
 * Server-only helpers for reading and writing the cookies that carry
 * the user's authentication state. This file owns the COOKIE
 * contract -- every other file that touches auth calls through it.
 *
 * ---------------------------------------------------------------------
 * THREE COOKIES, NOT TWO
 * ---------------------------------------------------------------------
 *
 *   bp_access       -- access token. Short-lived (15 min). Read by
 *                      `authedApiFetch` and attached as a Bearer
 *                      header. httpOnly.
 *   bp_refresh      -- refresh token. Long-lived (30 days). Read
 *                      ONLY by the silent-refresh paths. httpOnly.
 *   bp_remember     -- remember-me marker. Value `'1'` (persistent)
 *                      or `'0'` (session-scoped). Read by the two
 *                      refresh paths (`lib/api.ts` `tryRefresh` and
 *                      `proxy.ts`'s `attemptSessionRefresh`) so they
 *                      can preserve the user's original choice when
 *                      they rotate tokens.
 *
 *   The marker is a NON-SECRET flag. httpOnly: true is still the
 *   right call -- nothing on the page needs to read it, and httpOnly
 *   eliminates a class of XSS-driven preference tampering. If a
 *   future UI ever wants to pre-fill the AuthModal's checkbox from
 *   the user's last choice, flipping this to httpOnly: false is a
 *   one-line change; a client-side read of a boolean reveals nothing
 *   sensitive.
 *
 * ---------------------------------------------------------------------
 * WHY THE MARKER EXISTS -- THE REMEMBER-ME DRIFT BUG
 * ---------------------------------------------------------------------
 *
 *   When a user signs in with "remember me" UNCHECKED, `setSessionCookies`
 *   correctly writes both tokens as session cookies (no `maxAge`).
 *
 *   But two separate refresh paths rotate the tokens when the access
 *   token approaches expiry:
 *
 *     - `lib/api.ts` `tryRefresh()` -- fires on 401 from Server
 *       Actions and Route Handlers.
 *     - `proxy.ts` `attemptSessionRefresh()` -- fires on page loads
 *       when the access token is within the expiry buffer.
 *
 *   Before this revision, both refresh paths wrote the new tokens
 *   with unconditional `maxAge`. A user who chose "session-only" and
 *   kept their tab open past 15 minutes had their tokens silently
 *   upgraded to persistent on the next rotation. Their choice was
 *   ignored.
 *
 *   The marker fixes this. Both refresh paths read `bp_remember`
 *   before writing, and forward its value as the `remember` flag.
 *   The preference survives every rotation.
 *
 * ---------------------------------------------------------------------
 * WHY THREE COOKIES IS NOT ONE TOO MANY
 * ---------------------------------------------------------------------
 *
 *   The alternative -- extend the refresh response contract with a
 *   `remember` field echoed back by the API -- would require an API
 *   change, a Web-side state machine to track which token belongs to
 *   which preference, and coordination between the two refresh
 *   paths. The marker sidesteps all of it: one cookie, written once
 *   at sign-in, read by every consumer that needs it.
 *
 * ---------------------------------------------------------------------
 * REMEMBER ME -- PERSISTENT VS SESSION COOKIES
 * ---------------------------------------------------------------------
 *
 *   `setSessionCookies(tokens, { remember })` has two modes:
 *
 *     remember: true
 *       All three cookies get an explicit `maxAge`. The browser
 *       persists them across restarts. The refresh cookie's 30-day
 *       lifetime is the effective session length.
 *
 *     remember: false
 *       Neither the tokens nor the marker get a `maxAge`. They are
 *       SESSION COOKIES -- the browser drops them when the browser
 *       process exits. The user is signed out on next launch.
 *
 *   ------------------------------------------------------------------
 *   OPTIONS IS OPTIONAL -- DEFAULT IS { remember: true }
 *   ------------------------------------------------------------------
 *
 *   `lib/api.ts`'s `tryRefresh()` calls this function from a context
 *   that has already read the marker -- it passes an explicit
 *   `{ remember }` value. But the function signature keeps the
 *   argument OPTIONAL so that any future caller that lacks the
 *   context falls back to the pre-existing persistent behavior
 *   rather than silently choosing "session".
 *
 * ---------------------------------------------------------------------
 * TOKEN STORAGE -- WHY httpOnly COOKIES
 * ---------------------------------------------------------------------
 *
 *   The access and refresh tokens issued by the API (handoff section
 *   2: access 15m, refresh 30d rotation with reuse detection) are
 *   stored as httpOnly cookies. That choice trades one class of
 *   complexity (Server-Component auth is async, cookie mutation is
 *   Route-Handler-only) for one class of security (JavaScript on the
 *   page can never read the tokens -- no XSS-via-fetch exfiltration).
 *
 *   The trade is deliberate: BusinessPlus captures PayPal payments.
 *   A stolen access token is a compromised customer account. The
 *   ergonomic cost is worth paying.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE DOES NOT DO REFRESH
 * ---------------------------------------------------------------------
 *
 *   Refresh is a policy decision -- when to trigger it, how many
 *   times to retry, what to do on failure -- that belongs in the two
 *   places that already know the full context: `proxy.ts` (page-load
 *   path) and `lib/api.ts` (Server Action / Route Handler path).
 *
 *   This file provides the primitives those paths NEED (cookie
 *   reads, cookie writes, the marker contract), not the refresh
 *   logic itself.
 *
 * ---------------------------------------------------------------------
 * COOKIE WRITE PERMISSION -- WHY WRITE HELPERS ARE ROUTE-HANDLER-ONLY
 * ---------------------------------------------------------------------
 *
 *   Next.js 15+ forbids cookie mutation from Server Components --
 *   `cookies().set()` throws at runtime. That is not a bug, it is
 *   the framework enforcing a correct architecture: a Server
 *   Component can be re-rendered at any time, and mutating the
 *   request's cookies during render would make the response
 *   non-deterministic.
 *
 *   Cookie writes are therefore confined to:
 *     - Route Handlers under `app/api/<segment>/route.ts`
 *     - Server Actions (functions marked with the 'use server' directive)
 *     - Middleware (`proxy.ts`), which mutates the RESPONSE object
 *       directly rather than the request-scoped cookie store
 *
 *   `setSessionCookies` and `clearSessionCookies` below are called
 *   exclusively from those three contexts.
 *
 * ---------------------------------------------------------------------
 * COOKIE FLAGS -- WHY THESE SPECIFIC VALUES
 * ---------------------------------------------------------------------
 *
 *   httpOnly: true    -- JS on the page cannot read the token or the
 *                        marker. Defence against XSS exfiltration.
 *   secure:           -- Set in production only. On localhost, the
 *                        dev server is http:// and a secure cookie
 *                        would be silently dropped by the browser.
 *   sameSite: 'lax'   -- Sent on top-level navigations but NOT on
 *                        cross-origin POSTs from iframes or fetch --
 *                        CSRF defense in depth.
 *   path: '/'         -- Every route on the domain sees the cookie.
 *
 *   maxAge is set only when `remember` is true -- see "REMEMBER ME".
 *
 * ---------------------------------------------------------------------
 * WHY THE SESSION OBJECT IS MINIMAL
 * ---------------------------------------------------------------------
 *
 *   `Session` carries the two tokens and nothing else. It does NOT
 *   carry the user object (name, email, role). A session cookie is
 *   a bearer credential, not a profile cache. Server Components that
 *   need user data call `getCurrentUser()` (separate file) which
 *   fetches `/auth/me` via the authenticated API client.
 */

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { ACCESS_TOKEN_COOKIE } from './api';

// -----------------------------------------------------------------------------
// Cookie names + lifetimes
// -----------------------------------------------------------------------------

/**
 * Refresh-token cookie name. Exported for symmetry with
 * `ACCESS_TOKEN_COOKIE` (which lives in `lib/api.ts` -- that file was
 * the first consumer, this file is the second).
 */
export const REFRESH_TOKEN_COOKIE = 'bp_refresh';

/**
 * Remember-me marker cookie name. Read by the two refresh paths
 * (`lib/api.ts` and `proxy.ts`) to preserve the user's original
 * preference across token rotation.
 *
 * `proxy.ts` cannot import this constant -- the edge runtime does not
 * have access to `next/headers`, which this module pulls in. The
 * constant is therefore duplicated as a module-scope string in
 * `proxy.ts` with a sync comment. Same discipline as the two token
 * cookie names above.
 */
export const REMEMBER_MARKER_COOKIE = 'bp_remember';

/**
 * Marker values. `'1'` means "user chose persistent" (max-age applied
 * to all three cookies). `'0'` means "session-scoped" (no max-age).
 * Anything else -- missing cookie, unrecognized value -- is treated
 * by the refresh paths as `'1'` (persistent), preserving the
 * pre-existing behavior for sessions created before the marker
 * existed.
 */
export const REMEMBER_MARKER_PERSISTENT = '1';
export const REMEMBER_MARKER_SESSION = '0';

/**
 * Cookie lifetimes. See "COOKIE FLAGS" in the file header for why
 * these are duplicated rather than read from shared-config.
 */
const ACCESS_TOKEN_MAX_AGE_SECONDS = 60 * 15; // 15 minutes
const REFRESH_TOKEN_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

/**
 * The default value for the optional `options` argument of
 * `setSessionCookies`. See "OPTIONS IS OPTIONAL" in the file header
 * for why this preserves the pre-existing behavior.
 */
const DEFAULT_SESSION_COOKIE_OPTIONS: SetSessionCookiesOptions = {
  remember: true,
};

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

/**
 * The two tokens the API issues on successful login.
 */
export interface SessionTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
}

/**
 * Options for `setSessionCookies`.
 *
 * `remember` -- controls whether the cookies are persistent or
 * session-scoped. See "REMEMBER ME" in the file header.
 */
export interface SetSessionCookiesOptions {
  /**
   * When `true`, all three cookies get an explicit `maxAge` and
   * survive browser restarts. When `false`, all three are session
   * cookies and the browser clears them on exit.
   */
  readonly remember: boolean;
}

/**
 * Read-only snapshot of the current session as Server Components see
 * it. `null` means "no valid session cookies present".
 */
export interface Session {
  readonly accessToken: string;
  readonly refreshToken: string;
}

// -----------------------------------------------------------------------------
// Read -- safe in any Server Component / Route Handler / Server Action
// -----------------------------------------------------------------------------

/**
 * Read the current session from cookies. Returns `null` when either
 * token is missing.
 *
 * **Read-only.** Safe to call from Server Components, Route Handlers,
 * Server Actions, and (via the request headers) the middleware.
 */
export async function getSession(): Promise<Session | null> {
  const cookieStore = await cookies();
  const accessToken = cookieStore.get(ACCESS_TOKEN_COOKIE)?.value;
  const refreshToken = cookieStore.get(REFRESH_TOKEN_COOKIE)?.value;

  if (
    accessToken === undefined ||
    accessToken.length === 0 ||
    refreshToken === undefined ||
    refreshToken.length === 0
  ) {
    return null;
  }

  return { accessToken, refreshToken };
}

/**
 * Assert that a session exists, or redirect to `redirectTo`.
 *
 * **Read-only.** Safe in any server context. When the session is
 * absent, calls `redirect()` -- a Next.js special that throws a
 * framework-recognized error the runtime converts into a 307
 * response. This function never returns `null`.
 */
export async function requireSession(
  redirectTo = '/login',
): Promise<Session> {
  const session = await getSession();
  if (session === null) {
    redirect(redirectTo);
  }
  return session;
}

// -----------------------------------------------------------------------------
// Write -- Route Handlers and Server Actions ONLY
// -----------------------------------------------------------------------------

/**
 * Persist a freshly-issued token pair as httpOnly cookies, plus the
 * remember-me marker.
 *
 * **Only callable from a Route Handler or Server Action.** See
 * "COOKIE WRITE PERMISSION" in the file header.
 *
 * The `remember` flag controls whether all three cookies are
 * persistent (survive browser restarts) or session-scoped (cleared
 * on browser exit). See "REMEMBER ME" in the file header.
 *
 * The `options` argument is OPTIONAL. The default, `{ remember: true }`,
 * preserves the pre-existing behavior where this function always
 * wrote a `maxAge`. Callers that DO know the user's preference
 * (auth Server Actions, `lib/api.ts`'s `tryRefresh`) pass an explicit
 * value.
 */
export async function setSessionCookies(
  tokens: SessionTokens,
  options: SetSessionCookiesOptions = DEFAULT_SESSION_COOKIE_OPTIONS,
): Promise<void> {
  const cookieStore = await cookies();
  const secure = process.env.NODE_ENV === 'production';

  // Common attributes shared by all three cookies. `maxAge` is added
  // conditionally -- its presence is what makes a cookie persistent
  // vs. session-scoped.
  const baseAttributes = {
    httpOnly: true,
    secure,
    sameSite: 'lax' as const,
    path: '/',
  };

  const rememberMaxAge = {
    access: ACCESS_TOKEN_MAX_AGE_SECONDS,
    refresh: REFRESH_TOKEN_MAX_AGE_SECONDS,
  };

  cookieStore.set(ACCESS_TOKEN_COOKIE, tokens.accessToken, {
    ...baseAttributes,
    ...(options.remember ? { maxAge: rememberMaxAge.access } : {}),
  });

  cookieStore.set(REFRESH_TOKEN_COOKIE, tokens.refreshToken, {
    ...baseAttributes,
    ...(options.remember ? { maxAge: rememberMaxAge.refresh } : {}),
  });

  // The marker carries the user's choice forward to the two refresh
  // paths. Its maxAge follows the same rule as the tokens -- if the
  // tokens are session cookies, so is the marker; there is no reason
  // for the preference to outlive the session it describes.
  cookieStore.set(
    REMEMBER_MARKER_COOKIE,
    options.remember ? REMEMBER_MARKER_PERSISTENT : REMEMBER_MARKER_SESSION,
    {
      ...baseAttributes,
      ...(options.remember ? { maxAge: rememberMaxAge.refresh } : {}),
    },
  );
}

/**
 * Clear all three session cookies. Called on explicit logout and on
 * unrecoverable refresh failure.
 *
 * **Only callable from a Route Handler or Server Action.**
 *
 * Sets `maxAge: 0` rather than calling `cookieStore.delete()` -- the
 * explicit expiry writes an unambiguous `Set-Cookie` header that
 * every browser interprets the same way.
 */
export async function clearSessionCookies(): Promise<void> {
  const cookieStore = await cookies();
  const secure = process.env.NODE_ENV === 'production';

  const baseAttributes = {
    httpOnly: true,
    secure,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 0,
  };

  cookieStore.set(ACCESS_TOKEN_COOKIE, '', baseAttributes);
  cookieStore.set(REFRESH_TOKEN_COOKIE, '', baseAttributes);
  cookieStore.set(REMEMBER_MARKER_COOKIE, '', baseAttributes);
}