/**
 * @businessplus/web — server-side API client
 *
 * The single low-level primitive every data-driven Server Component
 * and Route Handler uses to talk to the BusinessPlus API. Wraps
 * `fetch` with three concerns that would otherwise be re-implemented
 * at every call site:
 *
 *   1. URL construction — base URL + path + typed query string.
 *   2. Envelope unwrapping — the API always returns
 *      `{ success, data, message, errors? }`; callers want the `data`.
 *   3. Error normalisation — every failure (non-2xx, envelope
 *      `success: false`, malformed body, network drop) surfaces as a
 *      single `ApiError` class with a stable shape.
 *
 * ═════════════════════════════════════════════════════════════════════
 * TWO ENTRY POINTS, ONE IMPLEMENTATION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `apiFetch<T>(path, init?)`
 *     Low-level. No auth. Used by Route Handlers that proxy to the
 *     API, by Server Components fetching public data (catalog,
 *     banners, reviews), and by any caller that manages its own
 *     token.
 *
 *   `authedApiFetch<T>(path, init?)`
 *     Server-only. Reads the access token from the httpOnly cookie
 *     set by the auth flow, attaches it as `Authorization: Bearer
 *     <token>`, then delegates to `apiFetch`. This is what
 *     authenticated Server Components and Server Actions use.
 *
 *   The split is deliberate. `authedApiFetch` imports `next/headers`,
 *   which is a Server-Component-only API — bundling it into a Client
 *   Component would break the build. Keeping the auth-aware variant
 *   in a separate function means a Client Component can still import
 *   `apiFetch` safely if it ever needs to hit a public endpoint
 *   directly.
 *
 * ═════════════════════════════════════════════════════════════════════
 * SERVER-ONLY — AND WHY THAT'S THE RIGHT DEFAULT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   In a Next.js 16 + external-API architecture there are two valid
 *   patterns:
 *
 *     (A) BFF — the Web app owns its own Route Handlers under
 *         `app/api/*`, which forward to the backend. Tokens stay on
 *         the Next.js server; the browser never sees them.
 *
 *     (B) Direct — the browser calls the API directly, tokens live
 *         in the browser (memory, cookie, or storage).
 *
 *   This file is designed for (A). Every Server Component fetches
 *   through it directly, Route Handlers proxy for the handful of
 *   mutation endpoints that Client Components need, and the httpOnly
 *   cookie never leaves the server-to-server hop. That's the pattern
 *   Vercel's own Next.js Auth examples ship with, and it's what a
 *   platform handling PayPal captures needs.
 *
 *   A future Client Component that wants to mutate (e.g. "add to
 *   cart" button) calls a Route Handler in `app/api/cart/route.ts`,
 *   not this file. The Route Handler then uses `authedApiFetch`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ENVELOPE CONTRACT — WHAT `apiFetch` RETURNS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The API wraps every response in:
 *
 *     { success: true,  data: T,     message: string }
 *     { success: false, data: null,  message: string, errors?: string[] }
 *
 *   `apiFetch<T>` returns the unwrapped `T` on success and throws
 *   `ApiError` on failure. Callers never see the envelope.
 *
 *   The type `ApiResponse<T>` is imported from
 *   `@businessplus/shared-types` — the same union the API's
 *   `sendSuccess`/`sendError` helpers construct. If the shape ever
 *   drifts, both sides fail to compile together.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ERROR MODEL — ONE CLASS, THREE FIELDS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Every failure produces an `ApiError` with:
 *
 *     - `status`  — HTTP status (0 for network/abort failures where
 *                   no response was received).
 *     - `code`    — stable machine-readable code. Populated from the
 *                   response body's `errors[0]` when the API sends
 *                   one, otherwise a synthetic code derived from the
 *                   HTTP status (`NETWORK_ERROR`, `TIMEOUT`,
 *                   `INVALID_RESPONSE`, or `HTTP_<status>`).
 *     - `errors`  — the raw `errors` array from the envelope, if any.
 *
 *   Callers catch `ApiError` and branch on `err.code` — never on
 *   `err.message` (which is human-readable and may change) and never
 *   on `err.status` alone (which collapses distinct failures into the
 *   same 400/422 bucket).
 *
 * ═════════════════════════════════════════════════════════════════════
 * CACHING — DYNAMIC BY DEFAULT
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `cache: 'no-store'` is the default. Per-user data (cart, quote
 *   requests, reviews/me) must never be cached across users, and
 *   even public data (catalog, banners) changes when an admin edits
 *   it. Next.js's default `force-cache` behaviour is correct for
 *   static assets, not API responses.
 *
 *   Callers that want caching (e.g. the city list, which changes a
 *   few times a year) pass `cache: 'force-cache'` and
 *   `next: { revalidate: 3600 }` explicitly. Opt-in is the safe
 *   default; opt-out would leak user data across requests.
 *
 * ═════════════════════════════════════════════════════════════════════
 * TIMEOUT — ONE AbortController PER REQUEST
 * ═════════════════════════════════════════════════════════════════════
 *
 *   A hung fetch in a Server Component stalls the entire page render.
 *   Every call gets a 10-second `AbortController` timeout — matching
 *   the Vercel Functions execution cap (handoff §2), so a slow
 *   upstream fails with a clear `TIMEOUT` code rather than a
 *   platform-level 504 with no context.
 *
 *   The timer is cleared in `finally` so a fast response doesn't keep
 *   a dangling timeout alive in a warm function instance.
 *
 * ═════════════════════════════════════════════════════════════════════
 * NEXT.JS `next` OPTION — TYPED CONSTRUCTION, NOT SPREAD
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Next.js 16's extended `RequestInit` types `next.tags` as a
 *   MUTABLE `string[]` and does not accept a readonly variant. A
 *   conditional spread of a `readonly string[]` widens to a readonly
 *   array and fails the assignability check.
 *
 *   The fix is a two-step construction: build the base `RequestInit`
 *   first, then attach `next` only when the caller supplied it. The
 *   readonly guarantees on `ApiFetchOptions` survive; the wire-side
 *   object carries a fresh mutable copy of the tags.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT THIS FILE DELIBERATELY DOES NOT DO
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - No token refresh. A 401 is surfaced as `ApiError`. The session
 *     layer (`lib/session.ts`, next file) owns refresh-and-retry —
 *     because refresh is a policy decision (refresh once? twice?
 *     bounce to login?) that belongs in one place, not in the fetch
 *     primitive.
 *   - No retry on transient failures. BullMQ handles retries for
 *     background work; synchronous request paths should not silently
 *     retry — they should fail fast and let the caller decide.
 *   - No request/response logging. The Next.js server logs are the
 *     right place; a logger in the fetch path would either be silent
 *     (useless) or verbose enough to drown out real signal.
 */

import { cookies } from 'next/headers';

import type { ApiResponse } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Configuration
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Base URL of the BusinessPlus API, including the `/api/v1` prefix.
 *
 *   Dev:     http://localhost:4000/api/v1
 *   Preview: https://api-preview.businessplus.app/api/v1
 *   Prod:    https://api.businessplus.app/api/v1
 *
 * Falls back to the local dev port so a fresh clone runs without an
 * env file. The `NEXT_PUBLIC_` prefix is used for consistency with
 * `NEXT_PUBLIC_WEB_URL` in the root layout, even though this file is
 * server-only — the URL is public information (it appears in every
 * browser network tab) and there is no security benefit to hiding it.
 */
const API_BASE_URL: string =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000/api/v1';

/**
 * Cookie name for the access token. Must match the name the API's
 * `Set-Cookie` uses on `/auth/login` and `/auth/refresh`. Exported so
 * the session layer imports the same constant rather than duplicating
 * the string — a typo here would surface as "user is silently logged
 * out" with no error.
 *
 * Promotion candidate: move to `@businessplus/shared-config` when a
 * second consumer appears (mobile app will need it too).
 */
export const ACCESS_TOKEN_COOKIE = 'bp_access';

/**
 * Per-request timeout. See "TIMEOUT" in the file header for the
 * rationale behind 10s.
 */
const DEFAULT_TIMEOUT_MS = 10_000;

// ─────────────────────────────────────────────────────────────────────────────
// Error class
// ─────────────────────────────────────────────────────────────────────────────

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
 *
 * The class extends `Error` so `instanceof` works and stack traces
 * are preserved, but the discriminator is `code` — a `catch (err)`
 * block that does `if (err instanceof ApiError && err.code ===
 * 'X')` is the pattern.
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

    // Restore prototype chain across the TS→ES5 downlevel that some
    // bundlers still perform. Without this, `instanceof ApiError`
    // silently returns false in certain build configurations — a
    // class of bug that is very expensive to diagnose.
    Object.setPrototypeOf(this, ApiError.prototype);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Public option type
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Next.js fetch-cache options. Kept local so this file does not depend
 * on Next.js internals — the shape mirrors the framework's own
 * `RequestInit['next']` but uses our readonly discipline at the API
 * boundary. `tags` is coerced to a mutable array at construction time
 * (see "NEXT.JS `next` OPTION" in the file header).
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
 *
 * `query` is typed to `string | number | boolean | undefined`.
 * `undefined` values are omitted entirely (not serialised as the
 * literal `"undefined"`); `null` is NOT accepted — callers that mean
 * "no value" should pass `undefined` or omit the key.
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
   * instance to upload files — in that case the header is left for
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
   * Bearer token. Populated by `authedApiFetch` from the cookie; left
   * `undefined` by direct `apiFetch` calls that hit public endpoints.
   */
  readonly token?: string;

  /**
   * Next.js cache directive. Defaults to `'no-store'` — see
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
   * timeout — whichever aborts first wins.
   */
  readonly signal?: AbortSignal;

  /**
   * Override the default timeout. Rarely needed; documented so the
   * escape hatch is discoverable rather than re-implemented via a
   * custom `signal`.
   */
  readonly timeoutMs?: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// URL construction
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build the final request URL. Joins `API_BASE_URL` and `path` with
 * exactly one slash between them, then appends the query string.
 *
 * `URL` and `URLSearchParams` are used rather than string
 * concatenation because they handle the edge cases that manual
 * joining always misses — double slashes from a leading `path`,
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

// ─────────────────────────────────────────────────────────────────────────────
// Body normalisation
// ─────────────────────────────────────────────────────────────────────────────

interface NormalisedBody {
  readonly body: BodyInit | undefined;
  readonly contentType: string | undefined;
}

/**
 * Convert the caller's `body` into a `BodyInit` + optional
 * `Content-Type` header.
 *
 *   - `undefined`         → no body, no header
 *   - `FormData` instance → pass through, no header (browser sets
 *                           the multipart boundary)
 *   - anything else       → `JSON.stringify`, `application/json`
 *
 * Strings are passed through as JSON-encoded values, not as raw
 * bodies — the API never accepts a raw string body, and this keeps
 * the contract symmetric with what `sendSuccess` produces on the
 * server.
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

// ─────────────────────────────────────────────────────────────────────────────
// Next.js `next` option — typed construction
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The shape Next.js actually accepts on `RequestInit.next`. Declared
 * here so the construction below produces an object of exactly this
 * type — no casts, no `any`, no readonly/mutable friction.
 */
interface NextFetchOptions {
  revalidate?: number | false;
  tags?: string[];
}

/**
 * Convert our readonly `ApiFetchNextOptions` into the mutable shape
 * Next.js expects. `tags` is copied (`[...tags]`) so the caller's
 * frozen array is never handed to a library that might mutate it.
 *
 * Returns `undefined` when the caller supplied nothing — the caller
 * of this helper conditionally attaches the result.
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

// ─────────────────────────────────────────────────────────────────────────────
// Core fetch
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch `path` from the BusinessPlus API and return the unwrapped
 * `data`. See the file header for the envelope contract, error model,
 * and caching defaults.
 *
 * @throws {ApiError} on any failure — network, timeout, non-2xx, or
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

  // ── Header assembly ──
  const headers = new Headers({ Accept: 'application/json' });
  if (contentType !== undefined) {
    headers.set('Content-Type', contentType);
  }
  if (options.token !== undefined && options.token.length > 0) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }

  // ── Timeout + caller signal ──
  // AbortSignal.any() composes the internal timeout signal with the
  // caller's signal so whichever fires first cancels the fetch. This
  // is a Node 20+ / modern-browser API; both the Vercel runtime and
  // the Next.js dev server satisfy it.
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

  // ── Build RequestInit in two steps ──
  // Step 1: base fields. Step 2: attach `next` only when present.
  // A conditional spread of a readonly array fails Next.js 16's
  // mutable-array check — see "NEXT.JS `next` OPTION" in the file
  // header for the full rationale.
  const fetchInit: RequestInit & { next?: NextFetchOptions } = {
    method,
    headers,
    body,
    cache: options.cache ?? 'no-store',
    signal: composedSignal,
  };

  const nextOptions = normaliseNextOptions(options.next);
  if (nextOptions !== undefined) {
    fetchInit.next = nextOptions;
  }

  // ── Fetch ──
  let response: Response;
  try {
    response = await fetch(url, fetchInit);
  } catch (err) {
    // Distinguish our timeout abort from a caller abort from a real
    // network failure. All three land in the `catch`, but only the
    // first is a `TIMEOUT`; a caller abort is a deliberate
    // cancellation and gets `NETWORK_ERROR` so the caller can spot
    // its own signal in the logs.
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

  // ── Body parse ──
  // Even 204-class responses are expected to carry a JSON envelope on
  // this API (handoff §25: "204 No Content is NOT USED"), so a parse
  // failure is a real problem, not a normal empty-body case.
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

  // ── Envelope handling ──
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
  // violation — the API should never do this. Throw rather than
  // silently return data the caller thinks came from a 200.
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

// ─────────────────────────────────────────────────────────────────────────────
// Authenticated variant (server-only)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch an authenticated endpoint on behalf of the current user.
 *
 * Reads the access token from the httpOnly `bp_access` cookie via
 * `next/headers`, attaches it as a Bearer token, and delegates to
 * `apiFetch`.
 *
 * **Server Components / Route Handlers / Server Actions only.**
 * Importing this from a Client Component fails at build time because
 * `next/headers` is not available in the browser bundle — which is
 * the correct outcome. Client Components must call a Route Handler
 * in `app/api/*` that uses this function server-side.
 *
 * When the cookie is absent (signed-out user hitting a protected
 * route), `apiFetch` is called without an Authorization header. The
 * API returns 401; the caller decides whether to redirect to login
 * or render a signed-out variant. The session layer (next file)
 * owns that policy.
 */
export async function authedApiFetch<T>(
  path: string,
  options: Omit<ApiFetchOptions, 'token'> = {},
): Promise<T> {
  const cookieStore = await cookies();
  const token = cookieStore.get(ACCESS_TOKEN_COOKIE)?.value;

  return apiFetch<T>(path, {
    ...options,
    ...(token !== undefined ? { token } : {}),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Best-effort stringification of a thrown value for embedding in an
 * error message. Node throws `Error`, but third-party code and
 * `AbortSignal.reason` can throw anything — a string, a symbol, a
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