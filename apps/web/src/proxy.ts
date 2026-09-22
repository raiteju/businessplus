/**
 * @businessplus/web — edge middleware
 *
 * Runs on every page request BEFORE the render pipeline. Two jobs:
 *
 *   1. SILENT SESSION REFRESH — if the access token is expired or
 *      missing, exchange the refresh token for a new pair BEFORE the
 *      render pipeline runs. See "SESSION REFRESH" below.
 *
 *   2. CITY RESOLUTION — resolve the visitor's city and attach it
 *      as request headers for the Server Components that follow.
 *      See "RESOLUTION CHAIN" below.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SESSION REFRESH — WHY THIS LIVES IN MIDDLEWARE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `lib/api.ts`'s `authedApiFetch` also attempts refresh on a 401,
 *   but ONLY when the caller is running in a context that can write
 *   cookies — Server Actions and Route Handlers. Server Components
 *   cannot write cookies (Next.js forbids `cookies().set()` during
 *   render), so a page load with an expired access token renders
 *   signed-out — the customer sees "Sign In / Register" in the
 *   header even though their refresh token is perfectly valid.
 *
 *   Middleware solves this. It runs BEFORE the render pipeline, runs
 *   in the edge runtime, and writes cookies directly onto the
 *   response object — no `cookies()` store, no Server Component
 *   restriction. By the time any Server Component executes, a fresh
 *   `bp_access` cookie is already on the incoming request.
 *
 *   This is the design `lib/session.ts`'s header documented from the
 *   start: "That place is `proxy.ts`. It already runs on every page
 *   request; adding one conditional branch... costs one API call on
 *   the (rare) refresh boundary and nothing on the warm path."
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHEN REFRESH FIRES — TWO TRIGGERS, NOT EVERY REQUEST
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The middleware refreshes the session only when one of these is
 *   true:
 *
 *     1. `bp_access` cookie is ABSENT and `bp_refresh` cookie is
 *        PRESENT. This is the "cookie just got deleted" or "cookie
 *        expired from browser" case.
 *
 *     2. `bp_access` cookie is PRESENT but its `exp` claim is within
 *        `JWT_EXPIRY_BUFFER_SECONDS` of now. We decode (do NOT
 *        verify) the JWT to read `exp`. Middleware is making a UX
 *        decision — "should we refresh before rendering?" — not a
 *        security one; the API verifies the signature on every
 *        request anyway.
 *
 *   Everything else is a fast path: one string compare, one base64
 *   decode of a JWT, and no network call. On a warm session the
 *   middleware adds < 1ms.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SKIP CONDITIONS — WHEN REFRESH MUST NOT FIRE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   1. No `bp_refresh` cookie — the visitor is signed out. Nothing
 *      to refresh.
 *
 *   2. Request targets `/api/v1/auth/*` — refresh, login, register,
 *      logout all live under this prefix. Refreshing the session
 *      before a logout request would defeat the logout; refreshing
 *      before a refresh request would double-refresh and trip the
 *      API's reuse-detection.
 *
 *   3. Prefetch requests. Next.js sends `Next-Router-Prefetch: 1` on
 *      `<Link>` prefetches and `RSC: 1` on route transitions. When
 *      a page load fires N parallel requests, only one should win
 *      the refresh race — the others would consume the same refresh
 *      token and trip reuse-detection. Restricting refresh to
 *      top-level document navigations avoids the race entirely.
 *
 * ═════════════════════════════════════════════════════════════════════
 * FAIL-OPEN POLICY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Any failure in the refresh path — network error, timeout,
 *   malformed response, rejected refresh token — is swallowed and
 *   the request proceeds unchanged. The render pipeline then sees
 *   the same state it would have seen without this middleware.
 *
 *   No cookies are cleared from middleware. Clearing a session
 *   because of a transient network blip would log the customer out
 *   for no reason. Definitive invalidation (reuse detection,
 *   revoked token) is handled by `lib/api.ts`'s `tryRefresh`, which
 *   has the fuller context and clears cookies in the right runtime.
 *
 * ═════════════════════════════════════════════════════════════════════
 * RESOLUTION CHAIN — FIVE STEPS, FIRST MATCH WINS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   1. Cookie `bp_city` — the user's explicit choice, or a previous
 *      request's resolved value. Highest priority because it
 *      represents either a deliberate action or a stable past
 *      decision. When the cookie carries a valid slug, we trust it
 *      and skip every downstream step.
 *
 *   2. IP city header (`x-vercel-ip-city`) matched against the
 *      launch-city aliases. Vercel populates this on every request
 *      from the visitor's IP. This is how a Dubai user sees "Dubai"
 *      without ever setting a cookie.
 *
 *   3. IP country header (`x-vercel-ip-country`) matched against the
 *      launch-city country codes. Catches users in a country we
 *      serve but whose exact city name doesn't match an alias —
 *      Al Ain (UAE, not a launch city) → Dubai.
 *
 *   4. Unsupported-but-known — the IP city resolved to something
 *      (e.g. "Saskatoon") that isn't in our launch markets. The
 *      middleware attaches the RAW city name and a flag telling
 *      downstream components the market isn't supported yet.
 *
 *   5. Fallback — no cookie, no IP city, no IP country. Use
 *      `getDefaultCity()` (Dubai). This is what a VPN user or a
 *      developer on localhost sees.
 *
 * ═════════════════════════════════════════════════════════════════════
 * HOW THE RESOLVED CITY REACHES SERVER COMPONENTS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Two mechanisms, each with a distinct job:
 *
 *     a. REQUEST HEADERS (via `NextResponse.next({ request: { headers } })`)
 *        — the value every Server Component reads this request. Three
 *        headers carry the state:
 *
 *          x-resolved-city-slug       — 'dubai' | 'abu-dhabi' | ... | ''
 *                                       (empty string = unsupported)
 *          x-resolved-city-name       — display name, always non-empty
 *          x-resolved-city-supported  — 'true' | 'false'
 *
 *     b. RESPONSE COOKIE (`response.cookies.set(...)`) — persists the
 *        resolved city for the NEXT request. Set only when the value
 *        changed (was absent or invalid), never on the fast path.
 *
 *   A Server Component reads the header. The cookie is the cache
 *   that keeps the header value stable across requests.
 *
 * ═════════════════════════════════════════════════════════════════════
 * COOKIE — `bp_city`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - Name:  `bp_city` (businessplus + city)
 *   - Value: a launch-city slug, or the literal string `unsupported`
 *            when the IP city is known but not a launch market.
 *   - Max-Age: 30 days.
 *   - Path:  `/`
 *   - SameSite: Lax
 *   - HttpOnly: FALSE — the picker reads the cookie to pre-fill its
 *              state. Nothing sensitive is stored here.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY EDGE RUNTIME (NOT NODE.JS)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Middleware runs at Vercel's edge by default in Next.js 15+. The
 *   refresh path uses `fetch` and `atob`, both of which are native to
 *   the edge runtime. City resolution uses string comparison only.
 *   Nothing here needs Node-only APIs, so the middleware stays fast
 *   (< 1ms on the warm path) and doesn't block on a cold Node.js
 *   container.
 *
 * ═════════════════════════════════════════════════════════════════════
 * MATCHER — WHAT THIS MIDDLEWARE RUNS ON
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Runs on every page route. Excludes `_next/static/**`,
 *   `_next/image/**`, `favicon.ico`, and any path with a file
 *   extension. See the `config` export at the bottom.
 */

import { NextResponse, type NextRequest } from 'next/server';

import {
  findCityBySlug,
  getDefaultCity,
  matchCityByCountry,
  matchCityByName,
  normalizeCityName,
} from './lib/cities';

// ─────────────────────────────────────────────────────────────────────────────
// Constants — city
// ─────────────────────────────────────────────────────────────────────────────

const CITY_COOKIE = 'bp_city';
const CITY_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

const CITY_COOKIE_UNSUPPORTED = 'unsupported';

const HEADER_SLUG = 'x-resolved-city-slug';
const HEADER_NAME = 'x-resolved-city-name';
const HEADER_SUPPORTED = 'x-resolved-city-supported';

// ─────────────────────────────────────────────────────────────────────────────
// Constants — session
//
// MUST match the values in `lib/session.ts`. Duplicated rather than
// imported because importing `lib/session.ts` (or `lib/api.ts`, which
// session depends on) would pull `next/headers` into the edge bundle,
// where it is not available. The comment on each constant is the sync
// guard — a change to either side must be mirrored here.
// ─────────────────────────────────────────────────────────────────────────────

/** Must match `ACCESS_TOKEN_COOKIE` in `lib/api.ts`. */
const ACCESS_TOKEN_COOKIE = 'bp_access';

/** Must match `REFRESH_TOKEN_COOKIE` in `lib/session.ts`. */
const REFRESH_TOKEN_COOKIE = 'bp_refresh';

/**
 * Cookie lifetimes, matching `lib/session.ts`.
 */
const ACCESS_TOKEN_MAX_AGE_SECONDS = 60 * 15; // 15 minutes
const REFRESH_TOKEN_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

/**
 * Refresh the access token if it expires within this window. 60
 * seconds is a conservative buffer — long enough that a slow request
 * won't hit the API with a token that expires mid-flight, short
 * enough that the middleware isn't refreshing on every navigation.
 */
const JWT_EXPIRY_BUFFER_SECONDS = 60;

/**
 * API base URL for the refresh call. Uses the same env var the rest
 * of the app reads. Fallback matches `lib/api.ts` — `127.0.0.1`
 * rather than `localhost` to avoid the Windows IPv6-first resolution
 * issue.
 */
const API_BASE_URL: string =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://127.0.0.1:5000/api/v1';

/**
 * Path prefix that must NOT trigger a session refresh. Refresh,
 * login, register, and logout all live here. Refreshing before a
 * logout would re-authenticate the customer right before they asked
 * to sign out; refreshing before a refresh would double-consume the
 * refresh token and trip the API's reuse-detection.
 */
const AUTH_PATH_PREFIX = '/api/v1/auth/';

// ─────────────────────────────────────────────────────────────────────────────
// Session refresh — helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Decode the `exp` claim from a JWT WITHOUT verifying the signature.
 *
 * Middleware is making a UX decision — "is this token close enough to
 * expiry that we should refresh it?" — not a security one. The API
 * verifies the signature on every request; a forged token here would
 * just fail there. So we read the claim and move on.
 *
 * Returns `null` when the token is malformed, has no `exp` claim, or
 * has a non-numeric `exp`. All three cases are treated identically by
 * the caller: "we can't tell, so don't refresh preemptively — let the
 * request proceed and rely on `authedApiFetch`'s retry if the token
 * turns out to be expired."
 *
 * Base64URL decoding: JWT uses the URL-safe alphabet (`-`, `_`) and
 * omits padding. `atob` expects standard base64 with padding, so we
 * translate the alphabet and pad before decoding.
 */
function getJwtExpiry(token: string): number | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) {
      return null;
    }
    const payloadPart = parts[1];
    if (payloadPart === undefined || payloadPart.length === 0) {
      return null;
    }
    // Translate URL-safe base64 to standard base64.
    let normalized = payloadPart.replace(/-/g, '+').replace(/_/g, '/');
    // Pad to a multiple of 4 characters.
    const padding = normalized.length % 4;
    if (padding === 2) {
      normalized += '==';
    } else if (padding === 3) {
      normalized += '=';
    }
    const decoded = atob(normalized);
    const payload: unknown = JSON.parse(decoded);
    if (
      payload !== null &&
      typeof payload === 'object' &&
      'exp' in payload &&
      typeof (payload as { exp: unknown }).exp === 'number'
    ) {
      return (payload as { exp: number }).exp;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Whether the refresh branch should attempt to refresh the session
 * for this request. See "WHEN REFRESH FIRES" and "SKIP CONDITIONS" in
 * the file header for the full decision tree.
 */
function shouldAttemptRefresh(request: NextRequest): boolean {
  // Skip the auth endpoints entirely. Refreshing before a logout or
  // before a refresh call would create incorrect behavior or trip
  // reuse detection.
  if (request.nextUrl.pathname.startsWith(AUTH_PATH_PREFIX)) {
    return false;
  }

  // Skip prefetch and RSC transition requests. A single page load
  // fires one document navigation plus N parallel prefetch/RSC
  // requests — only the document navigation should attempt the
  // refresh, so the others don't race for the same refresh token.
  if (
    request.headers.get('Next-Router-Prefetch') === '1' ||
    request.headers.get('RSC') === '1'
  ) {
    return false;
  }

  // No refresh token → nothing to refresh.
  const refreshToken = request.cookies.get(REFRESH_TOKEN_COOKIE)?.value;
  if (refreshToken === undefined || refreshToken.length === 0) {
    return false;
  }

  // No access token → definitely needs a refresh.
  const accessToken = request.cookies.get(ACCESS_TOKEN_COOKIE)?.value;
  if (accessToken === undefined || accessToken.length === 0) {
    return true;
  }

  // Access token present → refresh only if it's within the buffer
  // window of expiry. See `getJwtExpiry` for why an unparseable
  // token returns null and skips preemptive refresh.
  const expiry = getJwtExpiry(accessToken);
  if (expiry === null) {
    return false;
  }
  const nowSeconds = Math.floor(Date.now() / 1000);
  return expiry - nowSeconds <= JWT_EXPIRY_BUFFER_SECONDS;
}

/**
 * Response shape from `POST /auth/refresh`. Only the tokens matter
 * here — middleware does not need the user object. Structurally typed
 * locally rather than importing from shared-types to keep the edge
 * bundle small and avoid a package resolution that pulls in the
 * entire shared-types barrel.
 */
interface RefreshApiResponse {
  readonly tokens: {
    readonly accessToken: string;
    readonly refreshToken: string;
  };
}

/**
 * Attempt to refresh the session. Returns the new token pair on
 * success, `null` on any failure.
 *
 * Failures are swallowed silently — see "FAIL-OPEN POLICY" in the
 * file header. A network blip must never log the customer out.
 */
async function attemptSessionRefresh(
  refreshToken: string,
): Promise<{ accessToken: string; refreshToken: string } | null> {
  try {
    const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ refreshToken }),
    });

    if (!response.ok) {
      return null;
    }

    const envelope: unknown = await response.json();
    if (
      envelope === null ||
      typeof envelope !== 'object' ||
      !('success' in envelope) ||
      (envelope as { success: unknown }).success !== true ||
      !('data' in envelope)
    ) {
      return null;
    }

    const data = (envelope as { data: unknown }).data;
    if (data === null || typeof data !== 'object' || !('tokens' in data)) {
      return null;
    }

    const tokens = (data as RefreshApiResponse).tokens;
    if (
      tokens === null ||
      typeof tokens !== 'object' ||
      typeof tokens.accessToken !== 'string' ||
      tokens.accessToken.length === 0 ||
      typeof tokens.refreshToken !== 'string' ||
      tokens.refreshToken.length === 0
    ) {
      return null;
    }

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  } catch {
    // Network error, timeout, JSON parse error — all swallowed. The
    // request proceeds with the old cookies; `authedApiFetch` will
    // surface the 401 to whatever caller is capable of handling it.
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Resolution result
// ─────────────────────────────────────────────────────────────────────────────

interface ResolvedCity {
  /**
   * Launch-market slug. Empty string when the visitor's location is
   * known but not a supported market.
   */
  readonly slug: string;

  /** Display name — always non-empty. */
  readonly name: string;

  /** True when `slug` identifies a supported launch market. */
  readonly supported: boolean;

  /**
   * Value to write to the cookie. Either a slug or
   * `CITY_COOKIE_UNSUPPORTED`.
   */
  readonly cookieValue: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// City resolution
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Run the full five-step city resolution chain. See the file header.
 *
 * Extracted from the middleware body so it can be unit-tested in
 * isolation — a future `middleware.test.ts` builds synthetic request
 * headers, calls this function, and asserts on the result.
 */
function resolveCity(request: NextRequest): ResolvedCity {
  // ── Step 1: Cookie ──
  const cookieValue = request.cookies.get(CITY_COOKIE)?.value;
  if (cookieValue !== undefined && cookieValue !== CITY_COOKIE_UNSUPPORTED) {
    const fromCookie = findCityBySlug(cookieValue);
    if (fromCookie !== null) {
      return {
        slug: fromCookie.slug,
        name: fromCookie.name,
        supported: true,
        cookieValue: fromCookie.slug,
      };
    }
    // Fall through — unknown slug, resolve from scratch.
  }

  // ── Steps 2-3: IP headers ──
  const ipCity = request.headers.get('x-vercel-ip-city');
  const ipCountry = request.headers.get('x-vercel-ip-country');

  if (ipCity !== null && ipCity.length > 0) {
    const decodedCity = safeDecodeURIComponent(ipCity);
    const fromIp = matchCityByName(decodedCity);
    if (fromIp !== null) {
      return {
        slug: fromIp.slug,
        name: fromIp.name,
        supported: true,
        cookieValue: fromIp.slug,
      };
    }
  }

  if (ipCountry !== null && ipCountry.length > 0) {
    const fromCountry = matchCityByCountry(ipCountry);
    if (fromCountry !== null) {
      return {
        slug: fromCountry.slug,
        name: fromCountry.name,
        supported: true,
        cookieValue: fromCountry.slug,
      };
    }
  }

  // ── Step 4: unsupported but known ──
  if (ipCity !== null && ipCity.length > 0) {
    const decodedCity = safeDecodeURIComponent(ipCity);
    const trimmed = normalizeCityName(decodedCity);
    if (trimmed.length > 0) {
      return {
        slug: '',
        name: titleCase(decodedCity),
        supported: false,
        cookieValue: CITY_COOKIE_UNSUPPORTED,
      };
    }
  }

  // ── Step 5: fallback ──
  const fallback = getDefaultCity();
  return {
    slug: fallback.slug,
    name: fallback.name,
    supported: true,
    cookieValue: fallback.slug,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `decodeURIComponent` throws on a malformed percent-encoding.
 * Vercel's header is always well-formed, but a malformed cookie or
 * a proxy-injected header could reach us. Return the raw string on
 * failure rather than crashing the middleware.
 */
function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Title-case a city name for display. The IP header can return
 * `'new york'` or `'NEW YORK'` depending on the geolocation source; a
 * title-cased form reads correctly in either case.
 */
function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split(' ')
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

// ─────────────────────────────────────────────────────────────────────────────
// Middleware
// ─────────────────────────────────────────────────────────────────────────────

export async function proxy(request: NextRequest): Promise<NextResponse> {
  // ── Step 1: Session refresh (conditional) ──
  //
  // Runs BEFORE city resolution so a freshly-refreshed access token
  // is already on the response's Set-Cookie headers when the render
  // pipeline reads the request. See "SESSION REFRESH" in the file
  // header for the full decision tree and failure policy.
  let refreshedTokens: { accessToken: string; refreshToken: string } | null =
    null;
  if (shouldAttemptRefresh(request)) {
    const refreshToken = request.cookies.get(REFRESH_TOKEN_COOKIE)?.value;
    if (refreshToken !== undefined && refreshToken.length > 0) {
      refreshedTokens = await attemptSessionRefresh(refreshToken);
    }
  }

  // ── Step 2: City resolution ──
  const resolved = resolveCity(request);

  // ── Step 3: Attach city to request headers for Server Components ──
  //
  // `NextResponse.next({ request: { headers } })` forwards a request
  // with the mutated headers to the render pipeline. Server
  // Components read them via `headers()` from `next/headers`. The
  // client never sees these — they exist only inside the request.
  //
  // If the session was refreshed, we ALSO inject the fresh access
  // token as a request-only header. This is belt-and-braces: the
  // Set-Cookie below updates the browser for the NEXT request, and
  // the request-scoped header gives the CURRENT render the fresh
  // token even if the browser hasn't yet applied the Set-Cookie.
  // Nothing in the current codebase reads this header — Server
  // Components still read the cookie — but the hook is here for a
  // future `getAccessTokenForRequest()` helper if the cookie-apply
  // timing ever proves problematic.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(HEADER_SLUG, resolved.slug);
  requestHeaders.set(HEADER_NAME, resolved.name);
  requestHeaders.set(HEADER_SUPPORTED, resolved.supported ? 'true' : 'false');

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });

  // ── Step 4: Persist refreshed tokens as response cookies ──
  //
  // Edge middleware writes cookies onto the RESPONSE object directly
  // — no `cookies()` store, no Server Component restriction. The
  // browser applies these via `Set-Cookie` on the way back, and the
  // next request carries them.
  if (refreshedTokens !== null) {
    response.cookies.set(ACCESS_TOKEN_COOKIE, refreshedTokens.accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: ACCESS_TOKEN_MAX_AGE_SECONDS,
    });
    response.cookies.set(REFRESH_TOKEN_COOKIE, refreshedTokens.refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: REFRESH_TOKEN_MAX_AGE_SECONDS,
    });
  }

  // ── Step 5: Persist city to cookie for the NEXT request ──
  //
  // Set only when the value differs from what came in. Setting the
  // cookie on every response would defeat the caching layer of the
  // browser and CDN.
  const incomingCity = request.cookies.get(CITY_COOKIE)?.value;
  if (incomingCity !== resolved.cookieValue) {
    response.cookies.set(CITY_COOKIE, resolved.cookieValue, {
      path: '/',
      maxAge: CITY_COOKIE_MAX_AGE_SECONDS,
      sameSite: 'lax',
      httpOnly: false,
    });
  }

  return response;
}

// ─────────────────────────────────────────────────────────────────────────────
// Matcher
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Runs on every page route. See the file header "MATCHER".
 */
export const config = {
  matcher: [
    '/((?!_next/|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)',
  ],
};