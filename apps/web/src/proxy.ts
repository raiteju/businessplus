/**
 * @businessplus/web — edge middleware
 *
 * Runs on every page request BEFORE the render pipeline. Its single
 * job: resolve the visitor's city and make it available to the Server
 * Components that follow.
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
 *      downstream components the market isn't supported yet. The
 *      user sees their real city, correctly labelled "coming soon."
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
 *        Headers are the correct channel: they live for the request,
 *        they're readable synchronously by Server Components via
 *        `headers()` from `next/headers`, and they don't leak into
 *        the URL or the client.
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
 *   - Max-Age: 30 days. Long enough that the user's choice survives
 *              normal browsing patterns; short enough that a
 *              forgotten-then-relocated user gets re-resolved.
 *   - Path:  `/` (all routes).
 *   - SameSite: Lax — sent on top-level navigations, withheld on
 *              cross-origin sub-resource requests. Appropriate for
 *              a preference cookie that carries no secrets.
 *   - HttpOnly: FALSE. The city name is rendered as visible text on
 *              the page, and the picker (a Client Component in a
 *              later file) reads the cookie to pre-fill its state.
 *              Nothing sensitive is stored here.
 *
 *   When the cookie value is `unsupported`, the middleware re-runs
 *   the IP chain on every request to check whether the market has
 *   become supported. When a launch-market slug is set, no IP logic
 *   runs — one string comparison and the request is done.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY EDGE RUNTIME (NOT NODE.JS)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Middleware runs at Vercel's edge by default in Next.js 15+. It's
 *   a small, pure function — reading headers, comparing strings,
 *   setting a cookie. No filesystem, no Mongo, no Node-only modules.
 *   The edge runtime executes this in < 1ms and prevents the request
 *   from being blocked on a cold Node.js container.
 *
 *   If a future feature needs Node APIs in the middleware (very
 *   unlikely — middleware should stay pure), the runtime can be
 *   changed to `nodejs` via a config export. It is not needed today.
 *
 * ═════════════════════════════════════════════════════════════════════
 * MATCHER — WHAT THIS MIDDLEWARE RUNS ON
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Runs on every page route. Excludes:
 *
 *     - `_next/static/**`   compiled assets (CSS, JS chunks)
 *     - `_next/image/**`    the image optimizer
 *     - `favicon.ico`       the tab icon
 *     - Any path containing a file extension — a blunt but effective
 *       filter for images, fonts, and downloaded files. A route that
 *       legitimately ends in a dot-segment would need a more precise
 *       matcher; nothing in the app's URL design does.
 *
 *   The matcher is a compile-time constant. Every exclusion adds a
 *   class of request that never enters this function.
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
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const CITY_COOKIE = 'bp_city';
const CITY_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

const CITY_COOKIE_UNSUPPORTED = 'unsupported';

const HEADER_SLUG = 'x-resolved-city-slug';
const HEADER_NAME = 'x-resolved-city-name';
const HEADER_SUPPORTED = 'x-resolved-city-supported';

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
// Resolution
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Run the full five-step resolution chain. See the file header.
 *
 * Extracted from the middleware body so it can be unit-tested in
 * isolation — a future `middleware.test.ts` builds synthetic request
 * headers, calls this function, and asserts on the result. The
 * middleware itself is four lines of plumbing.
 */
function resolveCity(request: NextRequest): ResolvedCity {
  // ── Step 1: Cookie ──
  //
  // Trust only slugs the current launch-city list recognises. An
  // unknown slug is a leftover from a deploy that predates a rename,
  // or a manually-edited cookie. Both cases warrant re-resolution.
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
    // Fall through — unknown slug, resolve from scratch. The new
    // cookie overwrites the bad value; we don't bother deleting the
    // old one explicitly.
  }

  // ── Steps 2-3: IP headers ──
  const ipCity = request.headers.get('x-vercel-ip-city');
  const ipCountry = request.headers.get('x-vercel-ip-country');

  // Step 2: match the city name.
  if (ipCity !== null && ipCity.length > 0) {
    // Vercel URL-encodes the header value.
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

  // Step 3: fall back to matching by country.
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
  //
  // IP resolution yielded a city name, but it isn't a launch market.
  // Show the user their real city with a "coming soon" state. The
  // cookie value is the sentinel — the next request re-runs the IP
  // chain, so a market that becomes supported mid-session is picked
  // up without a manual cache clear.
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
 * failure rather than crashing the middleware — the downstream
 * normaliser will handle the messy characters.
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
 * `'new york'` or `'NEW YORK'` depending on the geolocation source;
 * a title-cased form reads correctly in either case.
 *
 * Handles the common multi-word case (`'new york'` → `'New York'`).
 * Doesn't attempt to handle proper-noun exceptions like `'McAllen'`
 * — the launch-market names come from `LAUNCH_CITIES` and are
 * already correct. This only runs on the unsupported path, where a
 * best-effort title-case is the right level of polish.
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

export function proxy(request: NextRequest): NextResponse {
  const resolved = resolveCity(request);

  // ── Attach to request headers for Server Components ──
  //
  // `NextResponse.next({ request: { headers } })` forwards a request
  // with the mutated headers to the render pipeline. Server
  // Components read them via `headers()` from `next/headers`. The
  // client never sees these — they exist only inside the request.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(HEADER_SLUG, resolved.slug);
  requestHeaders.set(HEADER_NAME, resolved.name);
  requestHeaders.set(HEADER_SUPPORTED, resolved.supported ? 'true' : 'false');

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });

  // ── Persist to cookie for the NEXT request ──
  //
  // Set only when the value differs from what came in. Setting the
  // cookie on every response would defeat the caching layer of the
  // browser and CDN — the header would still be correct, but the
  // response would never be cacheable at the edge.
  const incoming = request.cookies.get(CITY_COOKIE)?.value;
  if (incoming !== resolved.cookieValue) {
    response.cookies.set(CITY_COOKIE, resolved.cookieValue, {
      path: '/',
      maxAge: CITY_COOKIE_MAX_AGE_SECONDS,
      sameSite: 'lax',
      // HttpOnly is FALSE — see the file header "COOKIE".
      httpOnly: false,
      // Secure is set automatically by Vercel in production. Setting
      // it explicitly here would break localhost dev (http://), so
      // leave the platform to decide.
    });
  }

  return response;
}

// ─────────────────────────────────────────────────────────────────────────────
// Matcher
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Runs on every page route. See the file header "MATCHER".
 *
 * The regex is a single negative lookahead — it matches every path
 * that does NOT begin with `_next/`, does NOT equal `favicon.ico`,
 * and does NOT end in a file extension.
 */
export const config = {
  matcher: [
    '/((?!_next/|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)',
  ],
};