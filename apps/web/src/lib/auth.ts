/**
 * @businessplus/web — current-user helper
 *
 * Server-side helper that reads the visitor's session from the auth
 * cookies and returns their `OwnProfile` — or `null` when signed out.
 * Every Server Component that needs to know "who is this?" calls
 * this function.
 *
 * ═════════════════════════════════════════════════════════════════════
 * React.cache() — REQUEST-LEVEL MEMOIZATION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `getCurrentUser` is wrapped in `React.cache()`. Within a single
 *   Server Component render tree, React calls the wrapped function
 *   at most once and returns the cached result for every subsequent
 *   call. That means:
 *
 *     - `HeroBanner` calls `getCurrentUser()` → 1 HTTP request
 *     - `MarketingHeader` (future) calls it → 0 requests (cached)
 *     - A future `/dashboard/page.tsx` calls it → 0 requests (cached)
 *
 *   The cache is scoped to ONE request. The next request starts fresh
 *   — the user's session may have changed (signed in, signed out,
 *   token rotated).
 *
 *   Without `React.cache()`, each Server Component would fire its own
 *   `/auth/me` call. On a page with three auth-aware components, that
 *   would triple the latency contribution of auth without changing
 *   the outcome.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ERROR POSTURE — SWALLOW EVERYTHING, RETURN null
 * ═════════════════════════════════════════════════════════════════════
 *
 *   A failure to fetch the current user is NOT an error the page
 *   should crash on. The three failure modes and their treatments:
 *
 *     1. 401 Unauthorized — no session, or the session expired.
 *        This is a NORMAL state. Return `null` silently.
 *
 *     2. Network / timeout — the API is unreachable. The homepage
 *        must still render. Log a warning to the server console and
 *        return `null`. Downstream components render the signed-out
 *        view, which is the correct degradation.
 *
 *     3. Anything else (500, malformed response) — a bug or an
 *        upstream problem. Log, return `null`. Same reasoning as #2.
 *
 *   The alternative posture — throw on non-401 errors — would take
 *   the whole page down when the API has a hiccup. A marketing
 *   homepage rendering with a signed-out nav for a moment is
 *   dramatically better than a Next.js error overlay.
 *
 *   The cost: a genuinely signed-in user whose API call fails sees
 *   the signed-out UI. That's acceptable because (a) they can still
 *   navigate and retry, (b) the error is logged for observability,
 *   and (c) the alternative is worse.
 *
 * ═════════════════════════════════════════════════════════════════════
 * OwnProfile, NOT PublicUser
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `GET /auth/me` returns `OwnProfile` — a superset of `PublicUser`
 *   (see shared-types/src/auth.ts for the field list). We declare the
 *   return type as `OwnProfile` because that's what the API sends;
 *   consumers that only need `id`, `name`, `email`, `role` still work
 *   because those fields exist on the superset.
 *
 *   `PublicUser` is used when OTHER users' profiles are fetched
 *   (e.g. a future provider profile page). `OwnProfile` is for the
 *   logged-in user's own view.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THIS FILE IMPORTS authedApiFetch, NOT apiFetch
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `authedApiFetch` in `lib/api.ts` reads the `bp_access` cookie via
 *   `next/headers` and attaches it as `Authorization: Bearer <token>`.
 *   That's the only way to call an authenticated endpoint from a
 *   Server Component — the cookie is httpOnly, so no client-side code
 *   can read it.
 *
 *   When no cookie exists (signed-out visitor), `authedApiFetch`
 *   calls the API WITHOUT the Authorization header. The API returns
 *   401. We catch that and return `null`. No special-case for
 *   "no cookie" is needed — the 401 path is the same.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT THIS FILE DOES NOT DO
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - No token refresh. If the access token is expired but the
 *     refresh token is still valid, this function returns `null` and
 *     the user appears signed out. The silent-refresh flow lives in
 *     `proxy.ts`'s future middleware branch, which runs BEFORE any
 *     Server Component reads the session. By the time we're here,
 *     the access token is either valid or the refresh already failed.
 *
 *   - No mutations. This is read-only. Sign-in, sign-out, and password
 *     changes live in `lib/actions/auth.action.ts` as Server Actions.
 */

import { cache } from 'react';

import type { OwnProfile } from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from './api';

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Read the current visitor's profile, or `null` if signed out.
 *
 * Safe to call from any Server Component, Route Handler, or Server
 * Action. Memoized per-request via `React.cache()` — see the file
 * header for the full rationale.
 *
 * Usage:
 *
 *     const user = await getCurrentUser();
 *     if (user) {
 *       return <p>Welcome back, {user.name}</p>;
 *     }
 *     return <p>Sign in to continue</p>;
 */
export const getCurrentUser = cache(
  async (): Promise<OwnProfile | null> => {
    try {
      return await authedApiFetch<OwnProfile>('/auth/me');
    } catch (err) {
      // 401 → normal signed-out state. Return null without logging;
      // this fires on every homepage visit by a signed-out visitor,
      // and logging it would drown the console.
      if (err instanceof ApiError && err.status === 401) {
        return null;
      }

      // Any other failure — network, timeout, 500, malformed body —
      // is worth a log line. The page still renders with a signed-
      // out nav; the log is the diagnostic trail. See "ERROR POSTURE"
      // in the file header.
      // eslint-disable-next-line no-console
      console.warn(
        '[auth] getCurrentUser failed — treating as signed out:',
        err instanceof Error ? err.message : err,
      );
      return null;
    }
  },
);