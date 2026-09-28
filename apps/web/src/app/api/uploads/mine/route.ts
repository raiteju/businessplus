/**
 * @businessplus/web - uploads library proxy Route Handler
 *
 * Bridges Client Components (specifically `<MediaPicker>`) to the
 * API's authenticated `/uploads/mine` endpoint. The browser GETs
 * this handler with optional `page` / `pageSize` / `resourceTypes`
 * query params; this handler reads the auth cookie from the
 * incoming request, calls the API via `authedApiFetch`, and returns
 * the envelope verbatim.
 *
 * ---------------------------------------------------------------------
 * WHY A ROUTE HANDLER, NOT A SERVER ACTION
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `app/api/uploads/sign/route.ts`: Server
 *   Actions are for authenticated WRITES originated from our own
 *   Client Components. This endpoint is a READ (list the caller's
 *   own assets) with no server-side side effects -- the Route
 *   Handler pattern.
 *
 *   Route Handlers are the documented boundary for Client Components
 *   that need authenticated access to the API. `lib/api.ts` states
 *   it explicitly: a Client Component that needs to call an
 *   authenticated endpoint goes through a Route Handler in the
 *   `app/api/<segment>/route.ts` file. The httpOnly cookie cannot be
 *   read from the browser, so the Client Component cannot call the
 *   API directly.
 *
 *   The Server Component path (`/account/media`) uses
 *   `fetchMyUploads` from `lib/media.ts` -- a direct call through
 *   `authedApiFetch`, no Route Handler hop. That works because a
 *   Server Component IS a cookie-readable context. The picker is a
 *   Client Component, so it needs this handler.
 *
 * ---------------------------------------------------------------------
 * WHY authedApiFetch AND NOT apiFetch
 * ---------------------------------------------------------------------
 *
 *   `authedApiFetch` reads the `bp_access` cookie from the incoming
 *   request via `next/headers` and attaches it as a Bearer token.
 *   The cookie is httpOnly, so the browser cannot read it -- but
 *   the Route Handler runs on the Next.js server, where `cookies()`
 *   works normally.
 *
 *   On a 401 from the API, `authedApiFetch` attempts a silent
 *   refresh (see `lib/api.ts`). Route Handlers are a cookie-writable
 *   context, so the refresh succeeds and the original request is
 *   retried transparently. The client never sees the 401.
 *
 * ---------------------------------------------------------------------
 * QUERY FORWARDING -- VERBATIM, NO PRECHECK
 * ---------------------------------------------------------------------
 *
 *   The `page` / `pageSize` / `resourceTypes` params are forwarded
 *   to the API AS-IS. This handler does not pre-validate them.
 *
 *   Rationale: the API's Zod schema (`upload.routes.ts`
 *   `myUploadsQuerySchema`) already enforces:
 *
 *     - `page` / `pageSize` must match `/^\d+$/` (rejects `?page=abc`)
 *     - `resourceTypes` must be 1-100 chars
 *
 *   Replicating those checks here would create a second source of
 *   truth that can silently drift. A client that sends garbage
 *   gets the API's 422 -- forwarded verbatim by the error branch
 *   below -- and the client UI branches on the message.
 *
 *   The "light structural precheck" in the sign route guards against
 *   a REQUEST BODY that might not be an object at all. There is no
 *   equivalent risk here: `request.nextUrl.searchParams.get(name)`
 *   returns `string | null` -- never a malformed type -- so there is
 *   nothing to pre-check.
 *
 * ---------------------------------------------------------------------
 * RESPONSE SHAPE -- VERBATIM FORWARDING
 * ---------------------------------------------------------------------
 *
 *   Success: 200 with the API's `Paginated<MediaAsset>` re-wrapped
 *   in the standard envelope. The client reads `data` and receives
 *   the seven-field pagination object (`items`, `page`, `pageSize`,
 *   `totalItems`, `totalPages`, `hasNextPage`, `hasPrevPage`).
 *
 *   Failure: the API's `ApiError` maps to a status code -- 401 for
 *   auth failures, 422 for validation, 500 for unexpected -- and
 *   this handler forwards the status and message verbatim.
 *
 *   We do NOT re-shape failures into a Web-side envelope. Doing so
 *   would lose the API's error code, which the client UI uses to
 *   render specific messaging (e.g. "sign in to see your library"
 *   on a 401 vs a generic "something went wrong" on a 500).
 *
 * ---------------------------------------------------------------------
 * FILE PLACEMENT
 * ---------------------------------------------------------------------
 *
 *   Route Handlers live under `app/api/` and the path segments map
 *   directly to the URL: `app/api/uploads/mine/route.ts` maps to
 *   `GET /api/uploads/mine`. The Web app's URL namespace is distinct
 *   from the API's -- they never collide because they are different
 *   origins in production.
 */

import { NextResponse, type NextRequest } from 'next/server';

import { ApiError, authedApiFetch } from '../../../../lib/api';

// -----------------------------------------------------------------------------
// Route Handler
// -----------------------------------------------------------------------------

/**
 * GET /api/uploads/mine -- proxy to the API's library endpoint.
 *
 * Called by `<MediaPicker>` when the user opens the modal, and by
 * any future Client Component that needs to list the caller's own
 * assets. The Server Component path (`/account/media`) does NOT use
 * this handler -- it calls `fetchMyUploads` directly.
 *
 * Query params (all optional):
 *   page           1-indexed page number. Defaults to the API's 1.
 *   pageSize       Rows per page. Defaults to the API's 24.
 *   resourceTypes  Comma-separated list (e.g. `image,raw`).
 *
 * The API's schema validates each param; this handler does not
 * duplicate that validation. See the file header "QUERY FORWARDING".
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  // -- Step 1: extract the query params we forward --
  //
  // Only the three params documented above are forwarded. Any other
  // query param the client sent is silently dropped -- the API's
  // schema would reject unknown keys if we passed them through, and
  // a stray `?utm_source=` should not 422 a legitimate request.
  const forwardQuery: Record<string, string> = {};

  const page = request.nextUrl.searchParams.get('page');
  if (page !== null && page.length > 0) {
    forwardQuery.page = page;
  }

  const pageSize = request.nextUrl.searchParams.get('pageSize');
  if (pageSize !== null && pageSize.length > 0) {
    forwardQuery.pageSize = pageSize;
  }

  const resourceTypes = request.nextUrl.searchParams.get('resourceTypes');
  if (resourceTypes !== null && resourceTypes.length > 0) {
    forwardQuery.resourceTypes = resourceTypes;
  }

  // -- Step 2: forward to the API --
  //
  // `authedApiFetch` unwraps the API's envelope (returns `T`, not
  // `{ success, data }`), so `result` here is the raw
  // `Paginated<MediaAsset>` object. We re-wrap it for the client in
  // the same standard envelope shape every other Web-side API
  // response uses.
  try {
    const result = await authedApiFetch<unknown>('/uploads/mine', {
      query: forwardQuery,
    });

    return NextResponse.json(
      {
        success: true,
        data: result,
        message: 'Uploads retrieved',
      },
      { status: 200 },
    );
  } catch (err) {
    // -- Step 3: translate ApiError into an HTTP response --
    //
    // Same translation as the sign route: forward the API's status
    // and message verbatim, plus the `errors` array on validation
    // failures. The client reads `message` for display and (for
    // future branches) `errors` for field-level detail.
    if (err instanceof ApiError) {
      return NextResponse.json(
        {
          success: false,
          data: null,
          message: err.message,
          ...(err.errors !== undefined ? { errors: err.errors } : {}),
        },
        { status: err.status > 0 ? err.status : 500 },
      );
    }

    return NextResponse.json(
      {
        success: false,
        data: null,
        message: 'Uploads request failed',
      },
      { status: 500 },
    );
  }
}