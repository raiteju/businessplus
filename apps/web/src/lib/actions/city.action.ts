'use server';

/**
 * @businessplus/web — city picker Server Action
 *
 * Server Action that writes the visitor's chosen city to the `bp_city`
 * cookie, then navigates the browser back to `/` so the middleware
 * re-runs with the new cookie and re-attaches the `x-resolved-city-*`
 * request headers. Server Components read those headers via
 * `getResolvedCity()` and render the new city.
 *
 * ═════════════════════════════════════════════════════════════════════
 * 'USE SERVER' FILE CONSTRAINT — ASYNC FUNCTIONS ONLY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Next.js enforces that a file marked `'use server'` can ONLY export
 *   async functions. Constants, types, interfaces, classes, and
 *   synchronous functions are all forbidden — the build fails with
 *   "Only async functions are allowed to be exported in a 'use server'
 *   file."
 *
 *   The rationale: every export of such a file becomes a callable RPC
 *   endpoint reachable from the client. Non-function exports would
 *   require serializing values across the network boundary, which
 *   Next.js does not support. Async functions only.
 *
 *   Consequence for this file:
 *
 *     - `setCity` is the ONLY export. It is async. ✅
 *     - `CITY_COOKIE` and `CITY_COOKIE_MAX_AGE_SECONDS` are module-
 *       private constants — used inside `setCity`, never exported.
 *     - When a second consumer of `CITY_COOKIE` appears (a future
 *       sign-out flow that clears preferences, or a client-side
 *       reader), the constant moves to a separate
 *       `lib/actions/city.constants.ts` file with no `'use server'`
 *       directive, importable from both the action and the consumer.
 *       Two consumers is a coincidental duplicate; three is a
 *       pattern (matching the codebase's existing rule).
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A SERVER ACTION (NOT A ROUTE HANDLER)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Next.js 15+ Server Actions are the idiomatic way to handle
 *   mutations initiated by Client Components. Compared to a dedicated
 *   route handler at `app/api/set-city/route.ts`, Server Actions:
 *
 *     - Can be called directly from a Client Component via import
 *       (no fetch, no URL to coordinate, no manual CSRF token).
 *     - Automatically handle CSRF protection via Next.js's built-in
 *       mechanism — a route handler would need a manual check.
 *     - Are typechecked end-to-end — the parameter and return types
 *       are shared between caller and callee at compile time.
 *
 *   Route handlers are the right tool for external clients (mobile
 *   apps, webhooks, third-party services) that don't share the
 *   Next.js runtime. For a Client Component calling into the server
 *   to write a cookie, Server Actions win on every axis.
 *
 * ═════════════════════════════════════════════════════════════════════
 * COOKIE NAME — DUPLICATED WITH proxy.ts (documented)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The `bp_city` cookie name is also declared in `apps/web/src/
 *   proxy.ts` (the edge middleware that resolves the visitor's city
 *   from cookie → IP headers → default). Both files MUST use the
 *   same string — a mismatch would mean this action sets a cookie
 *   the middleware never reads, and the user's choice would silently
 *   do nothing.
 *
 *   The codebase's pattern for this class of shared string is a
 *   documented redeclare rather than a shared module. Two consumers
 *   is a coincidental duplicate; three is a pattern (extract then).
 *   See `apps/web/src/lib/city.ts`'s header for the same reasoning
 *   applied to the `x-resolved-city-*` request header names.
 *
 * ═════════════════════════════════════════════════════════════════════
 * COOKIE FLAGS — MUST MATCH proxy.ts EXACTLY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The middleware's cookie set uses:
 *
 *     path: '/'       — all routes see the cookie
 *     maxAge: 30 days — matches the value here
 *     sameSite: 'lax' — standard for preference cookies
 *     httpOnly: false — the picker (a Client Component) may read the
 *                       cookie to pre-fill its selected state without
 *                       a round-trip
 *
 *   These flags MUST match `proxy.ts`'s set call. If they diverge,
 *   the browser would see two different cookies with the same name
 *   (one from the middleware, one from this action) and pick the
 *   more-specific-scoped one unpredictably.
 *
 *   The `secure` flag is omitted intentionally — the Next.js dev
 *   server runs on http://localhost, and a secure cookie would be
 *   silently dropped there. Vercel sets `secure` automatically in
 *   production because the platform terminates TLS at the edge.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE ONE-STEP-LAG BUG — WHY `redirect('/')` IS REQUIRED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The previous revision of this file wrote the cookie and called
 *   only `revalidatePath('/')`. That produced a subtle but reproducible
 *   bug: **the city did not appear to change until the user made a
 *   second change.** Change Dubai → Kathmandu, page still shows Dubai.
 *   Change Kathmandu → Abu Dhabi, page shows Kathmandu. Every
 *   subsequent change is one step behind.
 *
 *   The mechanism, traced precisely:
 *
 *     1. The Client Component calls `setCity('kathmandu')`. Next.js
 *        issues a POST request to the Server Action endpoint. That
 *        POST carries the CURRENT cookie jar — which still has the
 *        OLD `bp_city` value (or no cookie at all on first change).
 *
 *     2. The edge middleware (`proxy.ts`) runs at the START of the
 *        incoming request, BEFORE the Server Action executes. It
 *        reads the old cookie, resolves the old city, and attaches
 *        the three `x-resolved-city-*` headers to the request. Those
 *        headers are now FROZEN for the lifetime of this request.
 *
 *     3. `setCity` writes the NEW cookie via `cookies().set(...)`.
 *        This writes a `Set-Cookie` header onto the RESPONSE. It does
 *        not retroactively mutate the request the middleware already
 *        saw.
 *
 *     4. `revalidatePath('/')` invalidates the cache for `/`. But
 *        Next.js then re-renders the RSC payload **inside the same
 *        POST request cycle** — using the SAME frozen request headers
 *        from step 2. The re-rendered payload therefore reflects the
 *        OLD city, because `getResolvedCity()` reads exactly those
 *        frozen `x-resolved-city-*` headers.
 *
 *     5. The response reaches the browser with two things that
 *        disagree:
 *          - `Set-Cookie: bp_city=kathmandu`  (new cookie installed)
 *          - an RSC payload rendered with `x-resolved-city-slug: dubai`
 *
 *        The browser applies the cookie, applies the payload, and the
 *        page shows Dubai while the cookie stores Kathmandu.
 *
 *     6. The NEXT city change repeats the cycle — but this time the
 *        POST request carries `bp_city=kathmandu`, so the payload it
 *        renders reflects Kathmandu. The visible city finally catches
 *        up to the previous selection. Hence the one-step lag.
 *
 *   `redirect('/')` breaks the cycle:
 *
 *     - `redirect` from a Server Action returns a 3xx response with
 *       `Location: /` instead of an RSC payload.
 *     - The browser follows the redirect with a FRESH GET request.
 *     - That GET carries the new `bp_city` cookie (already installed
 *       by the previous response's `Set-Cookie`).
 *     - The edge middleware runs on THAT request, reads the NEW
 *       cookie, and attaches the correct `x-resolved-city-*` headers.
 *     - Server Components render the correct city.
 *
 *   `revalidatePath('/', 'layout')` is kept alongside the redirect
 *   because the redirect only navigates to `/`. Without the
 *   revalidation, other routes (`/catalog`, `/services/[slug]`) that
 *   also call `getResolvedCity()` and are already cached would keep
 *   serving their old-city render on the next navigation. The `'layout'`
 *   scope (instead of the default `'page'` scope) invalidates every
 *   route under the root layout — which is where `getResolvedCity()`
 *   is reachable from. §27 #177 already documents that
 *   `revalidatePath('/', 'layout')` re-runs middleware on the next
 *   render; that guarantee is exactly what the fresh GET after the
 *   redirect depends on.
 *
 *   Alternative approaches considered and rejected:
 *
 *     (A) Do not use middleware for city resolution; read `bp_city`
 *         directly in `getResolvedCity()` via `cookies()`.
 *
 *         Rejected because the middleware also performs the IP-based
 *         fallback chain (cookie → IP city → IP country → default)
 *         that the Web app cannot replicate without duplicating the
 *         Vercel geo headers logic. Keeping resolution in one place
 *         is the point of having the middleware.
 *
 *     (B) Return the new city from the action and let the Client
 *         Component re-fetch.
 *
 *         Rejected because it moves the resolution logic into the
 *         client, where it would duplicate the middleware's chain
 *         and inevitably drift.
 *
 *     (C) Redirect to the CURRENT path (`redirect(currentPath)`)
 *         instead of `/`.
 *
 *         Rejected for now — it would require reading the current
 *         path from a request header (`x-pathname` or equivalent),
 *         which the middleware does not currently set. Landing on
 *         `/` after a city change is also reasonable UX: the user
 *         explicitly switched markets, and the homepage is the
 *         canonical entry point for a market. Revisit if user
 *         feedback says deep-link preservation matters.
 *
 * ═════════════════════════════════════════════════════════════════════
 * VALIDATION — SERVER-SIDE, ALWAYS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The caller (`CityPickerModal`) passes a slug from
 *   `LAUNCH_CITIES`. That's a soft guarantee — a hand-crafted request
 *   or a compromised client could send anything.
 *
 *   This action re-validates the slug against `findCityBySlug()`,
 *   which only returns non-null for slugs that exist in the current
 *   `LAUNCH_CITIES` array. An unknown slug throws — the exception
 *   propagates to the caller as a rejected promise, which the UI
 *   layer surfaces as a form error. Never trust the client.
 *
 *   Throwing (rather than silently ignoring) is the correct posture:
 *   a bad slug is a bug in the caller, and hiding it would let the
 *   bug live on in production.
 */

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { findCityBySlug } from '../cities';

// ─────────────────────────────────────────────────────────────────────────────
// Cookie configuration — MUST match `apps/web/src/proxy.ts`
//
// Module-private. Not exported — see "'USE SERVER' FILE CONSTRAINT"
// in the file header. When a second consumer appears, these move to a
// sibling `city.constants.ts` with no 'use server' directive.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Cookie name for the visitor's selected city. Must match the
 * `CITY_COOKIE` constant in `apps/web/src/proxy.ts`.
 */
const CITY_COOKIE = 'bp_city';

/**
 * Cookie lifetime in seconds. Matches `CITY_COOKIE_MAX_AGE_SECONDS`
 * in `proxy.ts`. 30 days — long enough that a user's choice survives
 * normal browsing, short enough that a relocated user gets
 * re-resolved from IP after a month.
 */
const CITY_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Persist the visitor's chosen city as the `bp_city` cookie, then
 * redirect the browser to `/` so the edge middleware re-runs on a
 * fresh GET with the new cookie visible and the correct
 * `x-resolved-city-*` headers propagate to Server Components.
 *
 * Called from `CityPickerModal` (a Client Component) via the
 * `setCity` export. The Client Component imports `setCity` directly —
 * Server Actions are transparently converted to a network call by
 * Next.js's compiler, with full type safety.
 *
 * See "THE ONE-STEP-LAG BUG — WHY `redirect('/')` IS REQUIRED" in the
 * file header for the mechanism this function is specifically
 * designed to sidestep.
 *
 * @param slug - A valid launch-city slug (`'dubai'`, `'abu-dhabi'`,
 *               `'kathmandu'`, `'nyc'`). Validated against
 *               `LAUNCH_CITIES` before the cookie is written.
 *
 * @throws {Error} If the slug does not match any launch city. The
 *         throw happens BEFORE the cookie is written or the redirect
 *         fires, so an invalid slug leaves the visitor's state
 *         unchanged.
 *
 * @returns This function never returns normally. `redirect('/')`
 *          throws a special `NEXT_REDIRECT` signal that Next.js
 *          catches at the framework level to produce the 3xx
 *          response. The declared `Promise<void>` return type is
 *          satisfied because `redirect()`'s return type is `never`.
 */
export async function setCity(slug: string): Promise<void> {
  // ── Validate server-side. See "VALIDATION" in the file header. ──
  const city = findCityBySlug(slug);
  if (city === null) {
    throw new Error(
      `setCity: unknown city slug '${slug}'. ` +
        `Expected one of the LAUNCH_CITIES slugs.`,
    );
  }

  // ── Write the cookie. ──
  // The cookie lands on the RESPONSE. It is not visible to the
  // currently-executing request — which is exactly why the redirect
  // below is required. See "THE ONE-STEP-LAG BUG" in the file header.
  const cookieStore = await cookies();
  cookieStore.set(CITY_COOKIE, city.slug, {
    path: '/',
    maxAge: CITY_COOKIE_MAX_AGE_SECONDS,
    sameSite: 'lax',
    // httpOnly: false — see "COOKIE FLAGS" in the file header. The
    // picker may want to read its own selection without a round-trip.
    httpOnly: false,
  });

  // ── Invalidate cached renders that depended on the old city. ──
  // `'layout'` scope invalidates every route under the root layout —
  // which is where `getResolvedCity()` is reachable from. Without
  // this, a cached `/catalog` render built against the old city would
  // keep serving until its own TTL expires.
  revalidatePath('/', 'layout');

  // ── Force a fresh GET so middleware sees the new cookie. ──
  // MUST be the last statement. `redirect()` throws internally;
  // nothing after it will execute. See "THE ONE-STEP-LAG BUG" in the
  // file header for why this is not optional.
  redirect('/');
}

/**
 * "Detect my city": forget the saved choice so the proxy resolves the
 * city from the visitor's IP again (x-vercel-ip-city / -country, then
 * the default city). Same exit as `setCity`: revalidate and go home.
 */
export async function detectCity(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(CITY_COOKIE);
  revalidatePath('/', 'layout');
  redirect('/');
}
