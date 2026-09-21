/**
 * @businessplus/web — session cookie layer
 *
 * Server-only helpers for reading and writing the two httpOnly
 * cookies that carry the user's authentication state. This file owns
 * the COOKIE contract — every other file that touches auth calls
 * through it.
 *
 * ═════════════════════════════════════════════════════════════════════
 * TOKEN STORAGE — WHY httpOnly COOKIES
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The access and refresh tokens issued by the API (handoff §2:
 *   access 15m, refresh 30d rotation with reuse detection) are stored
 *   as httpOnly cookies. That choice trades one class of complexity
 *   (Server-Component auth is async, cookie mutation is Route-
 *   Handler-only) for one class of security (JavaScript on the page
 *   can never read the tokens — no XSS-via-fetch exfiltration).
 *
 *   The trade is deliberate: BusinessPlus captures PayPal payments.
 *   A stolen access token is a compromised customer account. The
 *   ergonomic cost is worth paying.
 *
 * ═════════════════════════════════════════════════════════════════════
 * TWO COOKIES, NOT ONE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   bp_access   — access token. Short-lived (15 min). Read by
 *                 `authedApiFetch` in `lib/api.ts` and attached as a
 *                 Bearer header. Also read (read-only) by
 *                 `getSession()` below.
 *   bp_refresh  — refresh token. Long-lived (30 days). Read ONLY by
 *                 the silent-refresh flow (lives in `proxy.ts`, a
 *                 separate file). Never attached to an API request
 *                 as a Bearer header — the API treats it as a
 *                 different credential with a different endpoint.
 *
 *   Separating them means a component that needs to call the API
 *   reads one cookie; the refresh path reads the other. No component
 *   ever needs both, and a compromise of one endpoint's request
 *   headers does not leak the other token.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THIS FILE DOES NOT DO REFRESH
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Refresh is a policy decision — when to trigger it, how many times
 *   to retry, what to do on failure — that belongs in ONE place.
 *
 *   That place is `proxy.ts`. It already runs on every page request;
 *   adding one conditional branch ("if the access token is expired
 *   but the refresh token is valid, call /auth/refresh and rewrite
 *   both cookies on the response") costs one API call on the (rare)
 *   refresh boundary and nothing on the warm path.
 *
 *   This file provides the primitives that refresh logic NEEDS
 *   (reading cookies, setting cookies), not the refresh logic
 *   itself. The dependency direction is one-way: `proxy.ts` may
 *   import these constants and helpers; this file must never import
 *   from `proxy.ts`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * COOKIE WRITE PERMISSION — WHY WRITE HELPERS ARE ROUTE-HANDLER-ONLY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Next.js 15+ forbids cookie mutation from Server Components —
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
 *   exclusively from the first two contexts. Importing them from a
 *   Server Component compiles (TypeScript cannot see the runtime
 *   restriction) but throws on first call. The JSDoc on each function
 *   documents this. A future lint rule or an `eslint-plugin-next`
 *   custom rule could catch the mistake at lint time; today the
 *   discipline is documentation.
 *
 * ═════════════════════════════════════════════════════════════════════
 * COOKIE FLAGS — WHY THESE SPECIFIC VALUES
 * ═════════════════════════════════════════════════════════════════════
 *
 *   httpOnly: true    — JS on the page cannot read the token. The
 *                       entire point of the storage choice.
 *   secure:           — Set in production only. On localhost, the
 *                       dev server is http:// and a secure cookie
 *                       would be silently dropped by the browser —
 *                       leading to "login works, next page is
 *                       logged out" symptoms that eat a debugging
 *                       session. `NODE_ENV === 'production'` gates it.
 *   sameSite: 'lax'   — Sent on top-level navigations (so a link
 *                       from an email still carries the cookie) but
 *                       NOT on cross-origin POSTs from iframes or
 *                       fetch — CSRF defense in depth. The API also
 *                       uses CSRF tokens where needed; this is a
 *                       second layer, not the only one.
 *   path: '/'         — Every route on the domain sees the cookie.
 *                       No reason to scope it narrower.
 *
 *   maxAge matches the token lifetime from the API (handoff §8):
 *     15 minutes for `bp_access`, 30 days for `bp_refresh`. If the
 *     API's TTLs change, these constants drift out of sync and the
 *     browser stops sending an expired token — a soft failure, not
 *     a crash. A future hardening pass could read the TTLs from
 *     `@businessplus/shared-config`; today the constants are local
 *     so `lib/session.ts` has zero workspace-internal dependencies
 *     other than the cookie name constant in `lib/api.ts`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THE SESSION OBJECT IS MINIMAL
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `Session` carries the two tokens and nothing else. It does NOT
 *   carry the user object (name, email, role).
 *
 *   Rationale: a session cookie is a bearer credential, not a
 *   profile cache. Stuffing user fields into a cookie would duplicate
 *   state the API already owns — every login, profile edit, or admin
 *   action would have to remember to refresh the cookie, and any
 *   bug in that refresh shows stale data to the user.
 *
 *   Server Components that need user data call `getCurrentUser()`
 *   (separate file, next turn) which fetches `/auth/me` via the
 *   authenticated API client and memoizes the result per request
 *   with React `cache()`. That fetch happens at most once per
 *   rendered page, and the result is the API's truth — not a copy.
 */

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { ACCESS_TOKEN_COOKIE } from './api';

// ─────────────────────────────────────────────────────────────────────────────
// Cookie names + lifetimes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Refresh-token cookie name. Exported for symmetry with
 * `ACCESS_TOKEN_COOKIE` (which lives in `lib/api.ts` — that file was
 * the first consumer, this file is the second).
 *
 * Promotion candidate: move both cookie-name constants to a
 * `lib/auth-cookies.ts` and have `api.ts` and `session.ts` import
 * from there. Three or more consumers is the threshold for
 * extraction (matching the codebase's existing pattern for
 * `FALLBACK_DEPS` and `TERMINAL_LEAD_STATES`).
 */
export const REFRESH_TOKEN_COOKIE = 'bp_refresh';

/**
 * Cookie lifetimes. See "COOKIE FLAGS" in the file header for why
 * these are duplicated rather than read from shared-config.
 */
const ACCESS_TOKEN_MAX_AGE_SECONDS = 60 * 15; // 15 minutes
const REFRESH_TOKEN_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The two tokens the API issues on successful login.
 *
 * `expiresIn` from the API response is intentionally NOT part of this
 * shape — the cookie `maxAge` is derived from the module constants
 * above. If the API's `expiresIn` ever diverges from these constants,
 * the cookie expires FIRST. That is the safe direction: a cookie
 * holding an expired token forces a refresh, whereas a cookie holding
 * a token the API has already rejected surfaces as a mysterious 401
 * on every request with no obvious cause.
 */
export interface SessionTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
}

/**
 * Read-only snapshot of the current session as Server Components see
 * it. `null` means "no valid session cookies present" — the user is
 * signed out.
 *
 * See "WHY THE SESSION OBJECT IS MINIMAL" in the file header.
 */
export interface Session {
  readonly accessToken: string;
  readonly refreshToken: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Read — safe in any Server Component / Route Handler / Server Action
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Read the current session from cookies. Returns `null` when either
 * token is missing — a partially-present session is not a session,
 * because there is no recovery path that does not require the user to
 * re-authenticate.
 *
 * **Read-only.** Safe to call from Server Components, Route Handlers,
 * Server Actions, and (via the request headers) the middleware.
 *
 * The returned object does NOT validate the token's signature or
 * expiry. Signature verification is the API's job — every request
 * through `authedApiFetch` gets a 401 if the access token is invalid.
 * Expiry is handled by `proxy.ts`'s refresh branch, which runs BEFORE
 * any Server Component reads this. By the time a component calls
 * `getSession()`, the access token is (by contract) either valid or
 * the refresh already failed and both cookies were cleared.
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
 * Used by Server Components that render authenticated pages (customer
 * dashboard, provider leads, admin panel). The redirect preserves the
 * current URL as a `?next=` query param so the login flow can bounce
 * the user back after a successful sign-in — that param construction
 * is the caller's job, not this helper's. `redirectTo` receives the
 * bare path only.
 *
 * **Read-only.** Safe in any server context. When the session is
 * absent, calls `redirect()` — a Next.js special that throws a
 * framework-recognized error the runtime converts into a 307
 * response. This function never returns `null`.
 *
 * @param redirectTo - Login route to bounce to. Defaults to
 *                     `/login`. Pass an explicit value only when the
 *                     page group has its own login (e.g.
 *                     `/provider/login`).
 */
export async function requireSession(
  redirectTo = '/login',
): Promise<Session> {
  const session = await getSession();
  if (session === null) {
    redirect(redirectTo);
  }
  // TypeScript narrowing: `redirect` returns `never`, so after the
  // `if` block the compiler knows `session` is non-null. The return
  // statement is unreachable when the redirect fires.
  return session;
}

// ─────────────────────────────────────────────────────────────────────────────
// Write — Route Handlers and Server Actions ONLY
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Persist a freshly-issued token pair as httpOnly cookies.
 *
 * **Only callable from a Route Handler or Server Action.** Calling
 * this from a Server Component throws at runtime — see "COOKIE WRITE
 * PERMISSION" in the file header.
 *
 * Called by:
 *   - `POST /api/auth/login`      — the initial sign-in
 *   - `POST /api/auth/register`   — auto-login after successful
 *                                   registration
 *   - `POST /api/auth/google`     — Google OIDC exchange
 *
 * `proxy.ts`'s refresh branch does NOT call this function: it runs on
 * the edge runtime and mutates the RESPONSE object directly via
 * `response.cookies.set(...)` rather than the request-scoped cookie
 * store `next/headers` exposes here. Two different write paths for
 * two different runtimes; this one is the Node.js path.
 */
export async function setSessionCookies(tokens: SessionTokens): Promise<void> {
  const cookieStore = await cookies();

  cookieStore.set(ACCESS_TOKEN_COOKIE, tokens.accessToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: ACCESS_TOKEN_MAX_AGE_SECONDS,
  });

  cookieStore.set(REFRESH_TOKEN_COOKIE, tokens.refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: REFRESH_TOKEN_MAX_AGE_SECONDS,
  });
}

/**
 * Clear both session cookies. Called on explicit logout and on
 * unrecoverable refresh failure (e.g. the refresh token was rejected
 * as revoked or reused — handoff §2's reuse-detection path).
 *
 * **Only callable from a Route Handler or Server Action.** See
 * "COOKIE WRITE PERMISSION" in the file header.
 *
 * Sets `maxAge: 0` rather than calling `cookieStore.delete()` — the
 * explicit expiry writes an unambiguous `Set-Cookie` header that
 * every browser interprets the same way. `delete()` behaviour for
 * httpOnly cookies has varied across Next.js minor versions
 * (particularly around whether the `path`/`secure`/`sameSite`
 * attributes must match the original set), whereas `maxAge: 0`
 * with the same attributes is deterministic everywhere.
 */
export async function clearSessionCookies(): Promise<void> {
  const cookieStore = await cookies();

  cookieStore.set(ACCESS_TOKEN_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });

  cookieStore.set(REFRESH_TOKEN_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}