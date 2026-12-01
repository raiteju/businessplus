/**
 * @businessplus/web -- server-side API client
 *
 * The single low-level primitive every data-driven Server Component
 * and Route Handler uses to talk to the BusinessPlus API. Wraps
 * `fetch` with three concerns that would otherwise be re-implemented
 * at every call site:
 *
 *   1. URL construction -- base URL + path + typed query string.
 *   2. Envelope unwrapping -- the API always returns
 *      `{ success, data, message, errors? }`; callers want the `data`.
 *   3. Error normalisation -- every failure (non-2xx, envelope
 *      `success: false`, malformed body, network drop) surfaces as a
 *      single `ApiError` class with a stable shape.
 *
 * =====================================================================
 * TWO ENTRY POINTS, ONE IMPLEMENTATION
 * =====================================================================
 *
 *   `apiFetch<T>(path, init?)`
 *     Low-level. No auth. Used by Route Handlers that proxy to the
 *     API, by Server Components fetching public data (catalog,
 *     banners, reviews), and by any caller that manages its own
 *     token.
 *
 *   `authedApiFetch<T>(path, init?)`
 *     Server-only. Reads the access token from a middleware-injected
 *     request header (preferred) or the httpOnly cookie (fallback),
 *     attaches it as `Authorization: Bearer <token>`, then delegates
 *     to `apiFetch`.
 *
 *   The split is deliberate. `authedApiFetch` imports `next/headers`,
 *   which is a Server-Component-only API -- bundling it into a Client
 *   Component would break the build.
 *
 * =====================================================================
 * TOKEN SOURCE ORDER -- HEADER FIRST, COOKIE SECOND
 * =====================================================================
 *
 *   `authedApiFetch` resolves the access token in this order:
 *
 *     1. `overrideAccessToken` -- only set by the internal retry
 *        path after a successful refresh. Not used on the first
 *        attempt.
 *
 *     2. `x-fresh-access-token` request header -- injected by
 *        `proxy.ts` (edge middleware) when it successfully refreshed
 *        the session on THIS request. See "ONE-RENDER GAP" below.
 *
 *     3. `bp_access` cookie -- the standard source. The browser
 *        sends it on every request; middleware may have already
 *        rotated it via Set-Cookie on a previous response.
 *
 *   The header is checked before the cookie because on a page load
 *   where the token just expired, the cookie is STALE but the header
 *   carries the fresh value from middleware's refresh. See the next
 *   section.
 *
 * =====================================================================
 * ONE-RENDER GAP -- WHY THE HEADER EXISTS
 * =====================================================================
 *
 *   `proxy.ts` refreshes the session BEFORE the render pipeline when
 *   the access token is expired or missing. It writes the new pair
 *   onto the RESPONSE's Set-Cookie headers -- which the browser
 *   applies for the NEXT request. The CURRENT request still carries
 *   the OLD (expired) cookie in `request.cookies`; middleware does
 *   not mutate the incoming request's cookies.
 *
 *   Without the header, a Server Component rendering on that same
 *   request reads the expired cookie, calls the API, gets a 401,
 *   and renders signed-out. The browser then applies the Set-Cookie
 *   and the NEXT navigation is correct. That is the one-render
 *   "flash of signed-out" the fix eliminates.
 *
 *   `proxy.ts` closes the gap by injecting the fresh access token as
 *   a request-scoped header (`x-fresh-access-token`) on the
 *   forwarded request. Reading the header first means the SAME
 *   request renders signed-in.
 *
 *   The header is request-only: it never reaches the browser, never
 *   enters the HTTP cache, and is discarded when the render finishes.
 *   Its lifecycle is exactly one render pass.
 *
 * =====================================================================
 * SILENT REFRESH -- 401 RECOVERY FOR AUTHENTICATED REQUESTS
 * =====================================================================
 *
 *   Access tokens expire after 15 minutes (handoff section 2). Before
 *   this module gained refresh handling, an expired access token
 *   meant:
 *
 *     - A Server Component render -> 401 -> treated as signed out ->
 *       the customer saw a logged-out page and had to re-login.
 *     - A Server Action call -> 401 -> "Authentication required" error
 *       surfaced to the customer, mid-form.
 *
 *   Both failure modes are fixed: `authedApiFetch` intercepts 401,
 *   calls `POST /auth/refresh` with the refresh token, persists the
 *   new token pair as cookies, and retries the original request once.
 *   The customer never sees the 401 -- the whole cycle is silent.
 *
 *   Retry depth is bounded at 1. If the retry ALSO 401s (refresh
 *   token also expired or revoked), the original error propagates --
 *   the caller handles it as signed-out.
 *
 *   As of the session-resilience fix, this refresh path is a SECOND
 *   line of defense: middleware has already refreshed before the
 *   render pipeline for most page loads. This path still matters for
 *   Server Actions and Route Handlers running long after the initial
 *   navigation, where middleware did not get a chance to pre-refresh.
 *
 * =====================================================================
 * REMEMBER-ME PREFERENCE SURVIVES ROTATION
 * =====================================================================
 *
 *   The user's "remember me" choice is captured in a non-secret
 *   `bp_remember` marker cookie by `setSessionCookies` (see
 *   `./session`). When this module's `tryRefresh` rotates the tokens,
 *   it reads the marker FIRST and forwards its value to
 *   `setSessionCookies` as the `remember` flag.
 *
 *   Without this, the refresh would write `maxAge` unconditionally
 *   (the pre-marker default) and silently upgrade a session-scoped
 *   login to a persistent one the moment the access token expired
 *   mid-tab. See `./session` "WHY THE MARKER EXISTS" for the full
 *   drift story.
 *
 *   Missing marker (session created before this revision) is treated
 *   as persistent -- the safe default that matches the pre-marker
 *   behavior. Only an explicit `'0'` marker produces session-scoped
 *   cookies.
 *
 * =====================================================================
 * SERVER COMPONENT LIMITATION -- WHY REFRESH IS CONDITIONAL
 * =====================================================================
 *
 *   Next.js forbids `cookies().set()` during a Server Component
 *   render. `setSessionCookies` (imported from `./session`) therefore
 *   throws when called from that context.
 *
 *   Why this matters for refresh specifically: the API's refresh
 *   flow uses ROTATION WITH REUSE DETECTION (handoff section 2). When
 *   we call `/auth/refresh`, the API invalidates the OLD refresh
 *   token and issues a NEW one. If we can't persist the new refresh
 *   token, the next refresh attempt -- using the OLD, now-revoked
 *   token -- triggers reuse detection and the API invalidates the
 *   entire refresh-token chain. The customer is bricked until they
 *   re-login.
 *
 *   Therefore: `tryRefresh()` FIRST probes whether cookies are
 *   writable (`isCookieWritable()`). If they aren't, refresh is
 *   skipped entirely and the original 401 propagates.
 *
 *   The probe is a session-scoped cookie set to `maxAge: 0` -- it
 *   expires immediately, leaving no trace in the browser.
 *
 * =====================================================================
 * CIRCULAR IMPORT WITH `./session` -- WHY IT'S SAFE
 * =====================================================================
 *
 *   `./session` imports `ACCESS_TOKEN_COOKIE` from this file.
 *   This file imports `setSessionCookies`, `clearSessionCookies`,
 *   `REFRESH_TOKEN_COOKIE`, `REMEMBER_MARKER_COOKIE`, and
 *   `REMEMBER_MARKER_SESSION` from `./session`.
 *
 *   That is a cycle. It resolves cleanly because:
 *
 *     1. Every cross-file reference is used ONLY inside a function
 *        body -- never at module top level.
 *
 *     2. ES module bindings are live. Both modules have long since
 *        finished evaluating by the time any function runs.
 *
 *     3. Turbopack and the Node.js ESM loader both handle this
 *        pattern correctly. There is no runtime penalty.
 *
 *   The invariant to preserve: **do not hoist any cross-file
 *   reference to module scope.** Keep the references inside
 *   functions.
 *
 * =====================================================================
 * CACHING -- DYNAMIC BY DEFAULT
 * =====================================================================
 *
 *   `cache: 'no-store'` is the default. Per-user data (cart, quote
 *   requests, reviews/me) must never be cached across users, and
 *   even public data (catalog, banners) changes when an admin edits
 *   it. Opt-in is the safe default; opt-out would leak user data
 *   across requests.
 *
 * =====================================================================
 * TIMEOUT -- ONE AbortController PER REQUEST
 * =====================================================================
 *
 *   A hung fetch in a Server Component stalls the entire page render.
 *   Every call gets a 10-second `AbortController` timeout -- matching
 *   the Vercel Functions execution cap (handoff section 2), so a slow
 *   upstream fails with a clear `TIMEOUT` code rather than a
 *   platform-level 504 with no context.
 *
 *   The timer is cleared in `finally` so a fast response doesn't keep
 *   a dangling timeout alive in a warm function instance.
 *
 * =====================================================================
 * NEXT.JS `next` OPTION -- TYPED CONSTRUCTION, NOT SPREAD
 * =====================================================================
 *
 *   Next.js 16's extended `RequestInit` types `next.tags` as a
 *   MUTABLE `string[]` and does not accept a readonly variant. A
 *   conditional spread of a `readonly string[]` widens to a readonly
 *   array and fails the assignability check.
 *
 *   The fix is a two-step construction: build the base `RequestInit`
 *   first, then attach `next` only when the caller supplied it.
 *
 * =====================================================================
 * WHAT THIS FILE DELIBERATELY DOES NOT DO
 * =====================================================================
 *
 *   - No retry on transient failures. BullMQ handles retries for
 *     background work; synchronous request paths should not silently
 *     retry -- they should fail fast and let the caller decide.
 *   - No request/response logging. The Next.js server logs are the
 *     right place; a logger in the fetch path would either be silent
 *     (useless) or verbose enough to drown out real signal.
 */

import { cookies, headers } from 'next/headers';

import type { ApiResponse } from '@businessplus/shared-types';

import {
  REFRESH_TOKEN_COOKIE,
  REMEMBER_MARKER_COOKIE,
  REMEMBER_MARKER_SESSION,
  clearSessionCookies,
  setSessionCookies,
} from './session';

// -----------------------------------------------------------------------------
// Configuration
// -----------------------------------------------------------------------------

/**
 * Base URL of the BusinessPlus API, including the `/api/v1` prefix.
 *
 *   Dev:     http://127.0.0.1:5000/api/v1
 *   Preview: https://api-preview.businessplus.app/api/v1
 *   Prod:    https://api.businessplus.app/api/v1
 *
 * Note the explicit `127.0.0.1` rather than `localhost`. On Windows,
 * `localhost` resolves to `::1` (IPv6) first, but the API's dev server
 * binds only to IPv4 -- producing `ECONNREFUSED` on the first attempt.
 */
const API_BASE_URL: string =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://127.0.0.1:5000/api/v1';

/**
 * Shared secret proving to the API that `x-bp-client-ip` came from this
 * server. Server-only (no NEXT_PUBLIC_ prefix). Must equal the API's
 * `INTERNAL_API_SECRET`. When unset, no client IP is forwarded.
 */
const INTERNAL_API_SECRET: string | undefined = process.env.INTERNAL_API_SECRET;

/**
 * Visitor IP from the incoming request, for the API's per-IP rate
 * limits. Only called for non-GET requests (Server Actions), because
 * reading `headers()` during a GET render would opt cached pages into
 * dynamic rendering. Returns undefined outside a request scope.
 */
async function readClientIp(): Promise<string | undefined> {
  try {
    const store = await headers();
    const forwardedFor = store.get('x-forwarded-for');
    const first = forwardedFor?.split(',')[0]?.trim();
    if (first) {
      return first;
    }
    return store.get('x-real-ip')?.trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Cookie name for the access token. Must match the name the API's
 * `Set-Cookie` uses on `/auth/login` and `/auth/refresh`. Exported so
 * the session layer imports the same constant rather than duplicating
 * the string -- a typo here would surface as "user is silently logged
 * out" with no error.
 *
 * NOTE: because `./session` imports this constant from here, and this
 * file imports other symbols from `./session`, the two modules form a
 * cycle. See "CIRCULAR IMPORT WITH `./session` -- WHY IT'S SAFE" in
 * the file header for the invariant that keeps it stable.
 */
export const ACCESS_TOKEN_COOKIE = 'bp_access';

/**
 * Request-scoped header carrying a middleware-refreshed access token.
 * Set by `proxy.ts` when it successfully refreshes the session on the
 * CURRENT request, so a Server Component on the same request reads a
 * fresh token instead of the stale cookie. See "ONE-RENDER GAP" in
 * the file header.
 *
 * MUST match `FRESH_ACCESS_TOKEN_HEADER` in `proxy.ts` (its setter).
 * Duplicated for the same reason as the cookie names -- `proxy.ts`
 * runs in the edge runtime and cannot import this module (it pulls
 * in `next/headers`, which the edge runtime doesn't provide).
 *
 * The header is request-only. It never reaches the browser and
 * never enters the HTTP cache.
 */
export const FRESH_ACCESS_TOKEN_HEADER = 'x-fresh-access-token';

/**
 * Per-request timeout. See "TIMEOUT" in the file header for the
 * rationale behind 10s.
 */
const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Body shape expected by `POST /auth/refresh`. Declared locally rather
 * than imported from `@businessplus/shared-types` because the shared
 * package's auth module exposes the full `AuthResult` (which includes
 * `user`) -- the refresh endpoint returns only the token half, and
 * structurally typing the essential fields here keeps the client
 * decoupled from whether the API also echoes user data.
 */
interface RefreshResponse {
  readonly tokens: {
    readonly accessToken: string;
    readonly refreshToken: string;
  };
}

// -----------------------------------------------------------------------------
// Error class
// -----------------------------------------------------------------------------

/**
 * Synthetic error codes for failures where no API response was
 * received. Real API error codes (e.g. `REVIEW_FLAG_NOTE_REQUIRED`)
 * are surfaced verbatim in `code` when present.
 */
export type ApiErrorCode =
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'INVALID_RESPONSE'
  | `HTTP_${number}`
  | string; // real API codes pass through

/**
 * The single error type every `apiFetch` call throws. Catch this,
 * branch on `code`, never on `message`.
 */
export class ApiError extends Error {
  /**
   * HTTP status code. `0` when the failure occurred before any
   * response was received (network drop, timeout, DNS failure).
   */
  public readonly status: number;

  /**
   * Stable machine-readable code. See `ApiErrorCode`.
   */
  public readonly code: ApiErrorCode;

  /**
   * Validation errors from the envelope's `errors` array, if the API
   * provided any. `undefined` for non-validation failures.
   */
  public readonly errors: readonly string[] | undefined;

  public constructor(
    message: string,
    status: number,
    code: ApiErrorCode,
    errors?: readonly string[],
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.errors = errors;

    // Restore prototype chain across the TS to ES5 downlevel that some
    // bundlers still perform. Without this, `instanceof ApiError`
    // silently returns false in certain build configurations -- a
    // class of bug that is very expensive to diagnose.
    Object.setPrototypeOf(this, ApiError.prototype);
  }
}

// -----------------------------------------------------------------------------
// Public option type
// -----------------------------------------------------------------------------

/**
 * Next.js fetch-cache options. Kept local so this file does not depend
 * on Next.js internals -- the shape mirrors the framework's own
 * `RequestInit['next']` but uses our readonly discipline at the API
 * boundary.
 */
export interface ApiFetchNextOptions {
  /** Seconds to cache the response. `false` disables revalidation. */
  readonly revalidate?: number | false;

  /** Cache tags for on-demand revalidation via `revalidateTag`. */
  readonly tags?: readonly string[];
}

/**
 * Options accepted by `apiFetch` and `authedApiFetch`.
 *
 * Deliberately narrow. Everything is optional; the common case is
 * `apiFetch<CatalogResponse>('/catalog/categories')`.
 */
export interface ApiFetchOptions {
  /**
   * Query parameters appended to the URL. Values are URL-encoded.
   * `undefined` entries are dropped so conditional filters do not
   * pollute the wire with empty strings.
   */
  readonly query?: Readonly<Record<string, string | number | boolean | undefined>>;

  /**
   * JSON request body. Objects are stringified and `Content-Type:
   * application/json` is set automatically. Pass a `FormData`
   * instance to upload files -- in that case the header is left for
   * the browser to set (it must include the multipart boundary).
   */
  readonly body?: unknown;

  /**
   * HTTP method. Defaults to `'GET'` when `body` is absent, `'POST'`
   * when `body` is present. Override explicitly for `PATCH`/`DELETE`
   * with bodies.
   */
  readonly method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

  /**
   * Bearer token. Populated by `authedApiFetch` from the header or
   * cookie; left `undefined` by direct `apiFetch` calls that hit
   * public endpoints.
   */
  readonly token?: string;

  /**
   * Next.js cache directive. Defaults to `'no-store'` -- see
   * "CACHING" in the file header.
   */
  readonly cache?: RequestCache;

  /**
   * Next.js-specific fetch options (tags, revalidate). Only relevant
   * when `cache` is not `'no-store'`.
   */
  readonly next?: ApiFetchNextOptions;

  /**
   * Caller-supplied abort signal. Combined with the internal
   * timeout -- whichever aborts first wins.
   */
  readonly signal?: AbortSignal;

  /**
   * Override the default timeout. Rarely needed; documented so the
   * escape hatch is discoverable rather than re-implemented via a
   * custom `signal`.
   */
  readonly timeoutMs?: number;
}

// -----------------------------------------------------------------------------
// URL construction
// -----------------------------------------------------------------------------

/**
 * Build the final request URL. Joins `API_BASE_URL` and `path` with
 * exactly one slash between them, then appends the query string.
 *
 * `URL` and `URLSearchParams` are used rather than string
 * concatenation because they handle the edge cases that manual
 * joining always misses -- double slashes from a leading `path`,
 * encoding of `&`/`=`/spaces in values, and boolean coercion.
 */
function buildUrl(
  path: string,
  query: ApiFetchOptions['query'],
): string {
  const trimmedPath = path.startsWith('/') ? path.slice(1) : path;
  const base = API_BASE_URL.endsWith('/') ? API_BASE_URL : `${API_BASE_URL}/`;
  const url = new URL(trimmedPath, base);

  if (query !== undefined) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined) {
        continue;
      }
      url.searchParams.set(key, String(value));
    }
  }

  return url.toString();
}

// -----------------------------------------------------------------------------
// Body normalisation
// -----------------------------------------------------------------------------

interface NormalisedBody {
  readonly body: BodyInit | undefined;
  readonly contentType: string | undefined;
}

/**
 * Convert the caller's `body` into a `BodyInit` + optional
 * `Content-Type` header.
 *
 *   - `undefined`         -> no body, no header
 *   - `FormData` instance -> pass through, no header (browser sets
 *                           the multipart boundary)
 *   - anything else       -> `JSON.stringify`, `application/json`
 */
function normaliseBody(raw: unknown): NormalisedBody {
  if (raw === undefined) {
    return { body: undefined, contentType: undefined };
  }
  if (raw instanceof FormData) {
    return { body: raw, contentType: undefined };
  }
  return { body: JSON.stringify(raw), contentType: 'application/json' };
}

// -----------------------------------------------------------------------------
// Next.js `next` option -- typed construction
// -----------------------------------------------------------------------------

/**
 * The shape Next.js actually accepts on `RequestInit.next`. Declared
 * here so the construction below produces an object of exactly this
 * type -- no casts, no `any`, no readonly/mutable friction.
 */
interface NextFetchOptions {
  revalidate?: number | false;
  tags?: string[];
}

/**
 * Convert our readonly `ApiFetchNextOptions` into the mutable shape
 * Next.js expects. `tags` is copied (`[...tags]`) so the caller's
 * frozen array is never handed to a library that might mutate it.
 */
function normaliseNextOptions(
  next: ApiFetchNextOptions | undefined,
): NextFetchOptions | undefined {
  if (next === undefined) {
    return undefined;
  }

  const out: NextFetchOptions = {};

  if (next.revalidate !== undefined) {
    out.revalidate = next.revalidate;
  }
  if (next.tags !== undefined) {
    out.tags = [...next.tags];
  }

  return out;
}

// -----------------------------------------------------------------------------
// Core fetch
// -----------------------------------------------------------------------------

/**
 * Fetch `path` from the BusinessPlus API and return the unwrapped
 * `data`. See the file header for the envelope contract, error model,
 * and caching defaults.
 *
 * @throws {ApiError} on any failure -- network, timeout, non-2xx, or
 *         envelope `success: false`.
 */
export async function apiFetch<T>(
  path: string,
  options: ApiFetchOptions = {},
): Promise<T> {
  const url = buildUrl(path, options.query);
  const { body, contentType } = normaliseBody(options.body);

  const method =
    options.method ?? (options.body !== undefined ? 'POST' : 'GET');

  // -- Header assembly --
  const headersInit = new Headers({ Accept: 'application/json' });
  if (contentType !== undefined) {
    headersInit.set('Content-Type', contentType);
  }
  if (options.token !== undefined && options.token.length > 0) {
    headersInit.set('Authorization', `Bearer ${options.token}`);
  }
  if (INTERNAL_API_SECRET !== undefined && method !== 'GET') {
    const clientIp = await readClientIp();
    if (clientIp !== undefined) {
      headersInit.set('x-bp-client-ip', clientIp);
      headersInit.set('x-bp-internal-secret', INTERNAL_API_SECRET);
    }
  }

  // -- Timeout + caller signal --
  // AbortSignal.any() composes the internal timeout signal with the
  // caller's signal so whichever fires first cancels the fetch.
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => {
    timeoutController.abort(new Error('apiFetch: timeout'));
  }, timeoutMs);

  const signals: AbortSignal[] = [timeoutController.signal];
  if (options.signal !== undefined) {
    signals.push(options.signal);
  }
  const composedSignal = AbortSignal.any(signals);

  // -- Build RequestInit in two steps --
  // Step 1: base fields. Step 2: attach `next` only when present.
  const fetchInit: RequestInit & { next?: NextFetchOptions } = {
    method,
    headers: headersInit,
    body,
    cache: options.cache ?? 'no-store',
    signal: composedSignal,
  };

  const nextOptions = normaliseNextOptions(options.next);
  if (nextOptions !== undefined) {
    fetchInit.next = nextOptions;
  }

  // -- Fetch --
  let response: Response;
  try {
    response = await fetch(url, fetchInit);
  } catch (err) {
    // Distinguish our timeout abort from a caller abort from a real
    // network failure. All three land in the `catch`, but only the
    // first is a `TIMEOUT`.
    const isTimeout =
      timeoutController.signal.aborted &&
      (options.signal === undefined || !options.signal.aborted);

    throw new ApiError(
      isTimeout
        ? `Request to ${path} timed out after ${timeoutMs}ms.`
        : `Network failure reaching ${path}: ${describeError(err)}`,
      0,
      isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
    );
  } finally {
    clearTimeout(timeoutId);
  }

  // -- Body parse --
  // Even 204-class responses are expected to carry a JSON envelope on
  // this API (handoff section 25: "204 No Content is NOT USED").
  let parsed: ApiResponse<T>;
  try {
    parsed = (await response.json()) as ApiResponse<T>;
  } catch (err) {
    throw new ApiError(
      `Invalid JSON response from ${path} (HTTP ${response.status}): ${describeError(err)}`,
      response.status,
      'INVALID_RESPONSE',
    );
  }

  // -- Envelope handling --
  if (!parsed.success) {
    // The API returns `success: false` for both 4xx and (rarely) 5xx.
    // Surface the envelope's message and errors verbatim; derive a
    // stable code from `errors[0]` when present, else from status.
    const code: ApiErrorCode =
      parsed.errors !== undefined && parsed.errors.length > 0
        ? parsed.errors[0]!
        : `HTTP_${response.status}`;
    throw new ApiError(parsed.message, response.status, code, parsed.errors);
  }

  // Defensive: a success envelope on a non-2xx status is a contract
  // violation -- the API should never do this.
  if (!response.ok) {
    throw new ApiError(
      parsed.message.length > 0
        ? parsed.message
        : `Unexpected HTTP ${response.status} with success envelope.`,
      response.status,
      `HTTP_${response.status}`,
    );
  }

  return parsed.data;
}

// -----------------------------------------------------------------------------
// Silent refresh -- 401 recovery
//
// See "SILENT REFRESH" and "SERVER COMPONENT LIMITATION" in the file
// header for the full design and the trade-offs.
// -----------------------------------------------------------------------------

/**
 * Return `true` when the current execution context permits cookie
 * writes. In a Server Component, Next.js forbids `cookies().set()`
 * and this function catches the resulting throw to return `false`.
 * In a Server Action or Route Handler, the write succeeds and this
 * returns `true`.
 *
 * The probe writes a session-scoped cookie with `maxAge: 0` -- the
 * browser processes the `Set-Cookie` header and immediately discards
 * the value, leaving no persistent trace. The write is purely a
 * capability test.
 */
async function isCookieWritable(): Promise<boolean> {
  try {
    const store = await cookies();
    store.set('__bp_refresh_probe', '1', { path: '/', maxAge: 0 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Attempt a silent refresh of the access token.
 *
 * Returns the new access token on success, or `null` on any failure:
 *   - No refresh-token cookie (customer signed out).
 *   - Not in a cookie-writable context (Server Component render).
 *   - The API rejected the refresh (expired/revoked/reused token).
 *   - The refresh itself timed out or errored at the network level.
 *
 * On success, the new token pair is persisted via `setSessionCookies`
 * -- the caller can therefore safely retry with the returned access
 * token, and subsequent requests use the cookie directly.
 *
 * The remember-me marker (`bp_remember`) is read here and forwarded
 * to `setSessionCookies` so the user's persistent-vs-session choice
 * survives rotation. See "REMEMBER-ME PREFERENCE SURVIVES ROTATION"
 * in the file header.
 *
 * On failure, best-effort clears all session cookies so the customer
 * lands in a clean signed-out state rather than carrying a
 * half-valid session.
 */
async function tryRefresh(): Promise<string | null> {
  // Step 1 -- probe write capability. See the file header for why this
  // gate exists: reuse detection means a refresh we can't persist is
  // worse than no refresh at all.
  if (!(await isCookieWritable())) {
    return null;
  }

  // Step 2 -- read the refresh token AND the remember marker.
  //
  // Read both in one pass -- the marker is a sibling cookie written
  // by `setSessionCookies` alongside the tokens, so they always exist
  // together when a session is present.
  const cookieStore = await cookies();
  const refreshToken = cookieStore.get(REFRESH_TOKEN_COOKIE)?.value;
  if (refreshToken === undefined || refreshToken.length === 0) {
    return null;
  }

  // Missing marker = session created before this revision = treat as
  // persistent (the pre-marker default). Only the explicit `'0'`
  // value flips to session-scoped.
  const markerValue = cookieStore.get(REMEMBER_MARKER_COOKIE)?.value;
  const remember = markerValue !== REMEMBER_MARKER_SESSION;

  // Step 3 -- call the refresh endpoint. Uses raw `apiFetch` (not
  // `authedApiFetch`) to avoid infinite recursion on a failed refresh.
  let result: RefreshResponse;
  try {
    result = await apiFetch<RefreshResponse>('/auth/refresh', {
      method: 'POST',
      body: { refreshToken },
    });
  } catch {
    // Refresh failed. The refresh token is expired, revoked, or
    // reused. Best-effort clear all cookies so the customer lands in
    // a clean signed-out state.
    try {
      await clearSessionCookies();
    } catch {
      // Server Component context -- cookies are immutable. The next
      // Server Action call will handle the logout cleanly.
    }
    return null;
  }

  // Step 4 -- persist the rotated token pair AND the marker with the
  // user's original remember preference. See the file header.
  try {
    await setSessionCookies(
      {
        accessToken: result.tokens.accessToken,
        refreshToken: result.tokens.refreshToken,
      },
      { remember },
    );
  } catch {
    return null;
  }

  return result.tokens.accessToken;
}

// -----------------------------------------------------------------------------
// Authenticated variant (server-only) -- with silent refresh
// -----------------------------------------------------------------------------

/**
 * Resolve the access token for the current request. Checked in order:
 *
 *   1. `overrideAccessToken` -- the retry path's fresh token from a
 *      successful refresh. Explicit, not a guess.
 *   2. `x-fresh-access-token` request header -- set by `proxy.ts`
 *      when it refreshed the session before this render started.
 *   3. `bp_access` cookie -- the standard source.
 *
 * The order matters. On a page load where the token just expired,
 * the cookie is stale but the header (if present) is fresh. Reading
 * the cookie first would reintroduce the one-render gap. See
 * "ONE-RENDER GAP" and "TOKEN SOURCE ORDER" in the file header.
 *
 * Extracted as its own function so the ordering is one place to
 * read, not scattered across `authedApiFetchWorker`.
 */
async function resolveAccessToken(
  overrideAccessToken: string | undefined,
): Promise<string | undefined> {
  // Source 1: explicit override (retry path).
  if (overrideAccessToken !== undefined && overrideAccessToken.length > 0) {
    return overrideAccessToken;
  }

  // Source 2: middleware-injected request header. `headers()` returns
  // the FORWARDED request's headers (the ones `NextResponse.next({
  // request: { headers } })` mutated), not the original client
  // headers. That's the whole mechanism.
  const headerStore = await headers();
  const freshHeader = headerStore.get(FRESH_ACCESS_TOKEN_HEADER);
  if (freshHeader !== null && freshHeader.length > 0) {
    return freshHeader;
  }

  // Source 3: cookie fallback.
  const cookieStore = await cookies();
  return cookieStore.get(ACCESS_TOKEN_COOKIE)?.value;
}

/**
 * Internal worker for `authedApiFetch`. Carries the retry state
 * (`overrideAccessToken`) and the recursion guard (`alreadyRetried`)
 * as parameters rather than module-scoped variables, so concurrent
 * requests cannot corrupt each other's state.
 *
 * Not exported. Callers go through `authedApiFetch` below.
 */
async function authedApiFetchWorker<T>(
  path: string,
  options: Omit<ApiFetchOptions, 'token'>,
  overrideAccessToken: string | undefined,
  alreadyRetried: boolean,
): Promise<T> {
  // Resolve the token -- header first, cookie second. See
  // `resolveAccessToken` and the file header for the ordering
  // rationale.
  const token = await resolveAccessToken(overrideAccessToken);

  try {
    return await apiFetch<T>(path, {
      ...options,
      ...(token !== undefined && token.length > 0 ? { token } : {}),
    });
  } catch (err) {
    // Only 401s trigger the refresh path. Network failures, timeouts,
    // 5xx, and validation errors all propagate -- none of them are
    // fixed by a new access token.
    const isAuthFailure = err instanceof ApiError && err.status === 401;

    // Skip refresh on retry -- one attempt per request.
    if (!isAuthFailure || alreadyRetried) {
      throw err;
    }

    // Skip refresh when there was no token to begin with -- the
    // request was made as a signed-out visitor, and there's nothing
    // to refresh.
    if (token === undefined || token.length === 0) {
      throw err;
    }

    const freshToken = await tryRefresh();
    if (freshToken === null) {
      // Refresh failed. Rethrow the ORIGINAL 401 -- its message and
      // status come from the API and are more accurate than any
      // synthetic error we could construct here.
      throw err;
    }

    // Retry once with the fresh token.
    return authedApiFetchWorker<T>(
      path,
      options,
      freshToken,
      /* alreadyRetried */ true,
    );
  }
}

/**
 * Fetch an authenticated endpoint on behalf of the current user.
 *
 * Resolves the access token in this order:
 *   1. `overrideAccessToken` (retry path only)
 *   2. `x-fresh-access-token` request header (middleware refresh)
 *   3. `bp_access` cookie
 *
 * On a 401, attempts a silent refresh (see "SILENT REFRESH" in the
 * file header) and retries the original request once with the new
 * access token.
 *
 * **Server Components / Route Handlers / Server Actions only.**
 * Importing this from a Client Component fails at build time because
 * `next/headers` is not available in the browser bundle -- which is
 * the correct outcome. Client Components must call a Route Handler
 * in `app/api/` that uses this function server-side.
 *
 * When no token is resolvable (signed-out user hitting a protected
 * route), `apiFetch` is called without an Authorization header. The
 * API returns 401; the caller decides whether to redirect to login
 * or render a signed-out variant.
 */
export async function authedApiFetch<T>(
  path: string,
  options: Omit<ApiFetchOptions, 'token'> = {},
): Promise<T> {
  return authedApiFetchWorker<T>(
    path,
    options,
    /* overrideAccessToken */ undefined,
    /* alreadyRetried */ false,
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Best-effort stringification of a thrown value for embedding in an
 * error message. Node throws `Error`, but third-party code and
 * `AbortSignal.reason` can throw anything -- a string, a symbol, a
 * plain object. This collapses all of them to a readable string
 * without leaking stack traces into user-facing messages.
 */
function describeError(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }
  if (typeof err === 'string') {
    return err;
  }
  try {
    return JSON.stringify(err);
  } catch {
    return 'unknown error';
  }
}