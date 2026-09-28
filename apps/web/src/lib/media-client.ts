/**
 * @businessplus/web -- browser-side media library client
 *
 * Client-safe wrapper around the Web app's Route Handlers for the
 * upload registry. The counterpart to `lib/media.ts`, which is
 * Server-only because `authedApiFetch` imports `next/headers`.
 *
 * This module imports NOTHING from `next/headers`, `next/cache`, or
 * any other Server-only API. It is safe to import from a Client
 * Component. The discipline is enforced by what this file imports,
 * not by a `'use client'` directive -- there is no directive here
 * because the file also runs happily in a Route Handler or a Server
 * Action if a future caller wants the same shape.
 *
 * ---------------------------------------------------------------------
 * WHY A WRAPPER, NOT INLINE fetch()
 * ---------------------------------------------------------------------
 *
 *   The same reasoning that put `uploadToCloudinary` behind a module
 *   boundary in `lib/cloudinary.ts` applies here:
 *
 *     1. URL CONSTRUCTION. `URLSearchParams` handling of a query
 *        object, the comma-separated `resourceTypes` join, and the
 *        empty-array-means-omit rule for optional filters -- one
 *        place to get right, one place to change.
 *
 *     2. ENVELOPE HANDLING. The Route Handler returns the standard
 *        `{ success, data, message, errors? }` envelope. Every
 *        caller would otherwise re-implement the "parse, check
 *        success, branch" dance. Here it exists once.
 *
 *     3. ERROR NORMALIZATION. A fetch failure, a non-2xx response,
 *        and a malformed envelope all collapse into the same
 *        discriminated union. Callers see one failure shape.
 *
 *     4. FUTURE-PROOFING. If the Route Handler grows a caching
 *        header, an ETag, or a compression hint, the change lands
 *        in this file -- not in every Client Component that reads
 *        the library.
 *
 *   The precedent is already in the codebase: `requestSignature` in
 *   `lib/cloudinary.ts` is a module-private helper that hides the
 *   fetch details from `uploadToCloudinary`. This file is the same
 *   pattern, one level up.
 *
 * ---------------------------------------------------------------------
 * WHY NOT A SERVER ACTION
 * ---------------------------------------------------------------------
 *
 *   Server Actions cannot be called from a Server Component during
 *   render (they are the mutations API), and cannot return an HTTP
 *   status across the boundary -- they return a shape we would then
 *   have to translate. Route Handlers are the documented boundary
 *   for authenticated Client-Component reads (see `lib/api.ts` and
 *   the file header of `app/api/uploads/sign/route.ts`).
 *
 *   Server Actions for the WRITE half of the flow (record, delete)
 *   DO exist and are called from Client Components -- see
 *   `lib/actions/media.action.ts`. Those are writes with side
 *   effects. This file is a read with none.
 *
 * ---------------------------------------------------------------------
 * WHY NOT REUSE lib/media.ts FROM THE CLIENT
 * ---------------------------------------------------------------------
 *
 *   `fetchMyUploads` in `lib/media.ts` calls `authedApiFetch`, which
 *   calls `cookies()` and `headers()` from `next/headers`. Those
 *   functions throw when called from the browser, and importing the
 *   module into a Client Component fails the Next.js build with a
 *   clear "this module cannot be used in a Client Component" error.
 *
 *   That is the CORRECT behavior -- the Server Component path
 *   (`/account/media`) uses `fetchMyUploads` and needs no change.
 *   The Client Component path (the picker) needs this file.
 *
 *   The two files share the WIRE CONTRACT (`Paginated<MediaAsset>`,
 *   `MediaResourceType`), which is why both read from
 *   `@businessplus/shared-types`. The API contract is the single
 *   source of truth; the two clients are thin transports for it.
 *
 * ---------------------------------------------------------------------
 * RETURN SHAPE -- DISCRIMINATED UNION
 * ---------------------------------------------------------------------
 *
 *   Same posture as `UploadResult` in `lib/cloudinary.ts`. The
 *   caller branches on `result.success`:
 *
 *     if (result.success) { ...result.page... }
 *     else                { ...result.message... }
 *
 *   Never throws. A thrown exception at a network boundary is a
 *   second failure channel to handle; a union is one.
 *
 *   `code` is a stable machine-readable identifier. When the API
 *   returned a real error code (surfaced from the envelope's
 *   `message` / `errors`), the API's message is preserved verbatim.
 *   Synthesized codes (`NETWORK`, `INVALID_RESPONSE`) cover the
 *   failures that never reached the API.
 *
 * ---------------------------------------------------------------------
 * ABORT SUPPORT
 * ---------------------------------------------------------------------
 *
 *   `signal` is an optional `AbortSignal` the caller can use to
 *   cancel an in-flight request. The primary use case is the picker
 *   modal: if the user closes it mid-fetch, the pending request
 *   should be abandoned -- continuing a doomed fetch wastes a
 *   connection slot and can produce a "can't update unmounted
 *   component" warning if the resolved value is written to state.
 *
 *   An aborted request returns `{ success: false, code: 'ABORTED' }`
 *   -- NOT an exception. Same posture as every other failure: the
 *   caller's branch structure does not change.
 *
 *   The signal is composed with an internal timeout. See
 *   `DEFAULT_TIMEOUT_MS`. Either source aborting wins; the code is
 *   `ABORTED` for a caller abort and `TIMEOUT` for the internal
 *   timer, so the caller can distinguish "the user cancelled" from
 *   "the server is slow".
 *
 * ---------------------------------------------------------------------
 * WHY NO RETRY LOGIC
 * ---------------------------------------------------------------------
 *
 *   Same posture as `lib/cloudinary.ts`: no automatic retries. A
 *   retry loop at this layer would either be silent (and mask a
 *   real problem) or verbose (and pollute the console). The picker
 *   renders a "Try again" button on failure -- the user decides
 *   when to retry, and the user retries on purpose.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No upload. `uploadToCloudinary` from `lib/cloudinary.ts`
 *     handles the bytes; the Server Action `recordUpload` from
 *     `lib/actions/media.action.ts` handles the registry write.
 *
 *   - No delete. Deletes are user-library actions, not picker
 *     actions. The library page (`/account/media`) owns them via
 *     the `deleteUpload` Server Action. The picker has no delete
 *     affordance by design.
 *
 *   - No single-asset fetch. The API has no `GET /uploads/:id`
 *     endpoint. Nothing for a single-asset read to talk to.
 *
 *   - No caching. `cache: 'no-store'` is set on every fetch -- the
 *     registry is per-user and mutates as the user uploads or
 *     deletes. Same discipline as every other user-scoped read in
 *     the app.
 */

import type {
  MediaAsset,
  MediaResourceType,
  Paginated,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Default page size when the caller omits `pageSize`. Matches the
 * API's default in `media.service.ts` and the Server-side
 * `fetchMyUploads` default in `lib/media.ts`. A caller that omits
 * the field and a caller that sends the default observe the same
 * page boundary -- no surprise mismatch between the Server path and
 * the Client path.
 */
const DEFAULT_PAGE_SIZE = 24;

/**
 * Per-request timeout. 10 seconds -- same value as `lib/api.ts`'s
 * `DEFAULT_TIMEOUT_MS`, matching the Vercel Functions execution cap.
 * A slow upstream fails with a clear `TIMEOUT` code rather than a
 * platform-level 504 with no context.
 */
const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * The Route Handler this module talks to. Declared as a constant so
 * the URL exists in exactly one place. A future move of the handler
 * changes this line and nothing else.
 */
const LIST_ENDPOINT = '/api/uploads/mine';

// -----------------------------------------------------------------------------
// Public types
// -----------------------------------------------------------------------------

/**
 * Query options for `listMediaAssets`. Mirrors `MediaAssetListQuery`
 * from `@businessplus/shared-types` but declares the fields as the
 * caller would naturally supply them (a `number` for `page`, an
 * array for `resourceTypes`).
 *
 * `resourceTypes` is serialized comma-separated on the wire by this
 * module -- the caller never sees the encoding. An empty array is
 * treated the same as omitting the field, matching the wire
 * contract's documented collapse.
 */
export interface ListMediaAssetsQuery {
  /** 1-based page number. Defaults to 1. */
  readonly page?: number;

  /** Rows per page. Defaults to `DEFAULT_PAGE_SIZE`. */
  readonly pageSize?: number;

  /**
   * Narrow to these Cloudinary resource classes. An empty array is
   * treated the same as omitting the field -- no filter is sent,
   * and the API returns every live asset.
   */
  readonly resourceTypes?: readonly MediaResourceType[];

  /**
   * Optional abort signal. See "ABORT SUPPORT" in the file header.
   * A caller abort resolves to `{ success: false, code: 'ABORTED' }`
   * -- never an exception.
   */
  readonly signal?: AbortSignal;
}

/**
 * Stable machine-readable failure codes.
 *
 *   UNAUTHENTICATED  -- the API returned 401. The caller is signed
 *                       out or the refresh cycle failed. The picker
 *                       should render a "sign in to see your library"
 *                       state.
 *   INVALID_QUERY    -- the API returned 422. A query param the
 *                       caller constructed failed validation. This
 *                       is a caller bug, not a user-facing case.
 *   NETWORK          -- the fetch itself threw (DNS, TLS, offline).
 *                       Distinct from a server error: nothing on the
 *                       API side was reached.
 *   TIMEOUT          -- the internal 10s timer fired. The request
 *                       may or may not have reached the API; the
 *                       caller cannot tell, and retries are safe.
 *   ABORTED          -- the caller's `signal` fired. The user
 *                       cancelled on purpose (closed the modal).
 *                       Callers typically swallow this branch.
 *   INVALID_RESPONSE -- the response body was not the expected
 *                       envelope shape. A contract violation worth
 *                       surfacing -- it usually means the API and
 *                       the Web app deployed different versions.
 *   SERVER_ERROR     -- the API returned 5xx, or a non-ApiError
 *                       throw occurred inside the Route Handler.
 */
export type ListMediaAssetsErrorCode =
  | 'UNAUTHENTICATED'
  | 'INVALID_QUERY'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'ABORTED'
  | 'INVALID_RESPONSE'
  | 'SERVER_ERROR';

/**
 * Success branch. `page` is the canonical `Paginated<MediaAsset>`
 * envelope -- seven fields including `totalPages`, `hasNextPage`,
 * `hasPrevPage`.
 */
export interface ListMediaAssetsSuccess {
  readonly success: true;
  readonly page: Paginated<MediaAsset>;
}

/**
 * Failure branch. `code` is stable; `message` is human-readable and
 * safe to display. `errors` is populated only for `INVALID_QUERY`
 * failures that carry field-level detail.
 */
export interface ListMediaAssetsFailure {
  readonly success: false;
  readonly code: ListMediaAssetsErrorCode;
  readonly message: string;
  readonly errors?: readonly string[];
}

export type ListMediaAssetsResult =
  | ListMediaAssetsSuccess
  | ListMediaAssetsFailure;

// -----------------------------------------------------------------------------
// URL construction
// -----------------------------------------------------------------------------

/**
 * Build the full request URL from the query object.
 *
 * Uses `URLSearchParams` -- not string concatenation -- because it
 * handles the encoding edge cases (spaces in values, `&` in a
 * resource-type token) that manual joining misses. The endpoint is
 * a same-origin path (`/api/...`) so the browser resolves it against
 * the current origin automatically.
 */
function buildRequestUrl(query: ListMediaAssetsQuery): string {
  const params = new URLSearchParams();

  params.set('page', String(query.page ?? 1));
  params.set('pageSize', String(query.pageSize ?? DEFAULT_PAGE_SIZE));

  // Only emit `resourceTypes` when the caller supplied a non-empty
  // array. An empty array collapses to "no filter" -- identical to
  // omitting the field, per the wire contract.
  if (query.resourceTypes !== undefined && query.resourceTypes.length > 0) {
    params.set('resourceTypes', query.resourceTypes.join(','));
  }

  return `${LIST_ENDPOINT}?${params.toString()}`;
}

// -----------------------------------------------------------------------------
// Envelope adapter
// -----------------------------------------------------------------------------

/**
 * The shape the Route Handler returns on success. Only the fields
 * this module reads are declared -- the Route Handler's `message`
 * field is ignored (it is a human-readable success note with no
 * programmatic meaning).
 */
interface RouteHandlerEnvelope {
  readonly success?: unknown;
  readonly data?: unknown;
  readonly message?: unknown;
  readonly errors?: unknown;
}

/**
 * Narrow an unknown payload from the Route Handler into a
 * `Paginated<MediaAsset>`. Same defense-in-depth posture as
 * `adaptPaginatedMediaAssets` in `lib/media.ts` -- a shape drift
 * degrades to `INVALID_RESPONSE` rather than a `TypeError` mid-render.
 *
 * Returns `null` when the payload is not an object or does not carry
 * an `items` array. Both cases indicate a contract violation worth
 * surfacing to the caller.
 */
function adaptPaginatedMediaAssets(
  payload: unknown,
): Paginated<MediaAsset> | null {
  if (payload === null || typeof payload !== 'object') {
    return null;
  }

  if (
    'items' in payload &&
    Array.isArray((payload as { items: unknown }).items)
  ) {
    const asRecord = payload as Record<string, unknown>;
    const items = asRecord.items as readonly MediaAsset[];
    return {
      items,
      page: typeof asRecord.page === 'number' ? asRecord.page : 1,
      pageSize:
        typeof asRecord.pageSize === 'number'
          ? asRecord.pageSize
          : DEFAULT_PAGE_SIZE,
      totalItems:
        typeof asRecord.totalItems === 'number'
          ? asRecord.totalItems
          : items.length,
      totalPages:
        typeof asRecord.totalPages === 'number' ? asRecord.totalPages : 1,
      hasNextPage:
        typeof asRecord.hasNextPage === 'boolean'
          ? asRecord.hasNextPage
          : false,
      hasPrevPage:
        typeof asRecord.hasPrevPage === 'boolean'
          ? asRecord.hasPrevPage
          : false,
    };
  }

  return null;
}

// -----------------------------------------------------------------------------
// Public API
// -----------------------------------------------------------------------------

/**
 * List the caller's own media assets, newest first, optionally
 * filtered by resource type.
 *
 * Never throws. Every failure -- including a caller-triggered abort
 * -- resolves to a discriminated-union failure branch.
 *
 * @example
 *   // Picker opening with an image-only filter.
 *   const result = await listMediaAssets({ resourceTypes: ['image'] });
 *   if (result.success) {
 *     setAssets(result.page.items);
 *   } else if (result.code !== 'ABORTED') {
 *     setError(result.message);
 *   }
 *
 * @example
 *   // Cancel an in-flight fetch when the modal closes.
 *   const controller = new AbortController();
 *   listMediaAssets({ signal: controller.signal });
 *   // On unmount:
 *   controller.abort();
 */
export async function listMediaAssets(
  query: ListMediaAssetsQuery = {},
): Promise<ListMediaAssetsResult> {
  // -- Compose the caller signal with an internal timeout --
  //
  // `AbortSignal.any` fires when EITHER source aborts. We keep a
  // reference to the timeout controller so the catch block below
  // can distinguish a caller abort from an internal timeout.
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => {
    timeoutController.abort();
  }, DEFAULT_TIMEOUT_MS);

  const signals: AbortSignal[] = [timeoutController.signal];
  if (query.signal !== undefined) {
    signals.push(query.signal);
  }
  const composedSignal = AbortSignal.any(signals);

  // -- Fetch --
  let response: Response;
  try {
    response = await fetch(buildRequestUrl(query), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: composedSignal,
    });
  } catch (err) {
    // Distinguish the three ways a fetch can throw. The internal
    // timeout controller firing is NOT the same as the caller's
    // signal firing -- the caller cares which one happened.
    const isCallerAbort =
      query.signal !== undefined && query.signal.aborted;
    const isInternalTimeout =
      timeoutController.signal.aborted && !isCallerAbort;

    if (isCallerAbort) {
      return {
        success: false,
        code: 'ABORTED',
        message: 'Request cancelled.',
      };
    }

    if (isInternalTimeout) {
      return {
        success: false,
        code: 'TIMEOUT',
        message: 'The request took too long. Please try again.',
      };
    }

    return {
      success: false,
      code: 'NETWORK',
      message:
        err instanceof Error
          ? `Network error: ${err.message}`
          : 'Network error. Please check your connection.',
    };
  } finally {
    clearTimeout(timeoutId);
  }

  // -- Parse the envelope --
  let envelope: RouteHandlerEnvelope;
  try {
    envelope = (await response.json()) as RouteHandlerEnvelope;
  } catch {
    return {
      success: false,
      code: 'INVALID_RESPONSE',
      message: 'The server returned an unreadable response.',
    };
  }

  // -- Success path --
  if (response.ok && envelope.success === true) {
    const page = adaptPaginatedMediaAssets(envelope.data);
    if (page === null) {
      return {
        success: false,
        code: 'INVALID_RESPONSE',
        message: 'The server returned an unexpected payload shape.',
      };
    }
    return { success: true, page };
  }

  // -- Failure path --
  //
  // The Route Handler forwards the API's status and message
  // verbatim. We classify by status into a stable code so the caller
  // does not have to branch on numbers.
  const message =
    typeof envelope.message === 'string' && envelope.message.length > 0
      ? envelope.message
      : 'Could not load your library.';

  const errors =
    Array.isArray(envelope.errors) &&
    envelope.errors.every((e): e is string => typeof e === 'string')
      ? (envelope.errors as readonly string[])
      : undefined;

  if (response.status === 401) {
    return { success: false, code: 'UNAUTHENTICATED', message };
  }
  if (response.status === 422) {
    return {
      success: false,
      code: 'INVALID_QUERY',
      message,
      ...(errors !== undefined ? { errors } : {}),
    };
  }

  return { success: false, code: 'SERVER_ERROR', message };
}