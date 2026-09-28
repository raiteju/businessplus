/**
 * @businessplus/web -- quote request read fetchers
 *
 * Server-Component-safe read fetchers for the quote-request module.
 * Parallel to `lib/cart.ts` and `lib/catalog.ts`: this file is the
 * single boundary between the Web app and the authenticated
 * `/quote-requests` endpoints. Components import from here; they
 * never call `authedApiFetch` for quote-request URLs directly.
 *
 * ---------------------------------------------------------------------
 * WHY THE FETCHERS RETURN NULL FOR 401 AND 404
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `lib/cart.ts`. Both statuses are non-error
 *   conditions for the caller:
 *
 *     401 -- the visitor is signed out. The dashboard page guards
 *            with `requireSession()` before calling any fetcher, so
 *            a 401 at this layer means the session expired between
 *            the guard and the fetch (rare, but possible across a
 *            long render). Returning `null` lets the page render a
 *            signed-out shell instead of crashing the whole route.
 *
 *     404 -- the specific quote request was not found or does not
 *            belong to the caller. Ownership violations yield 404
 *            not 403 by API contract (handoff section 20). The
 *            detail fetcher maps both to `null`.
 *
 *   Every other failure -- 500, timeout, malformed envelope -- throws
 *   `ApiError`. A broken endpoint is a real problem; a signed-out
 *   visitor is not.
 *
 * ---------------------------------------------------------------------
 * NO React.cache()
 * ---------------------------------------------------------------------
 *
 *   Quote request data is user-scoped and changes as the customer
 *   submits new requests or providers submit quotations. Wrapping
 *   these fetchers in `React.cache()` reproduces the stale-null bug
 *   documented in `lib/cart.ts` ("NO React.cache()") and handoff
 *   Lesson #199. The dashboard layout reads this data on every
 *   render; the cost of one extra API call per navigation is the
 *   price of correctness.
 *
 * ---------------------------------------------------------------------
 * PAGINATION IS PRESERVED, NOT FLATTENED
 * ---------------------------------------------------------------------
 *
 *   `fetchQuoteRequests()` returns the full `Paginated<T>` envelope,
 *   not a bare array. The dashboard needs `totalItems` for the
 *   "Jobs Posted" KPI card even when only the first page is
 *   rendered. Flattening to `QuoteRequestSummary[]` here would force
 *   a second call at the page level just to recover the count.
 *
 *   The caller passes `page` and `pageSize` explicitly. Defaults
 *   (page 1, pageSize 10) match the dashboard's initial view; the
 *   full pagination UI is a later slice.
 *
 * ---------------------------------------------------------------------
 * NESTED ENVELOPE DEFENSIVENESS
 * ---------------------------------------------------------------------
 *
 *   `apiFetch` unwraps the outer `{ success, data }` envelope. Some
 *   API controllers additionally wrap their resource in a named key
 *   (`{ cart: {...} }` -- see `lib/cart.ts`). If `/quote-requests`
 *   ever ships with the same wrapping, the fetcher below will read
 *   `data.quoteRequests` transparently. Today it reads the flat
 *   shape; both work without a code change at the call site.
 */

import type {
  Paginated,
  QuoteRequest,
  QuoteRequestStatus,
  QuoteRequestSummary,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from './api';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * API path for the quote-request collection. The detail fetcher
 * appends `/<id>` to this string.
 */
const QUOTE_REQUESTS_PATH = '/quote-requests';

/**
 * Default page size for the dashboard list. Ten rows fits the
 * first-screen view without scrolling and matches the mockup's
 * density (each row is roughly 60px tall on desktop).
 */
const DEFAULT_PAGE_SIZE = 10;

// -----------------------------------------------------------------------------
// Query type
// -----------------------------------------------------------------------------

/**
 * Filter and pagination options accepted by `fetchQuoteRequests`.
 *
 * `status` is optional; omitting it returns every status. The
 * dashboard's KPI cards derive "Jobs Completed" by calling this
 * function a second time with `status: 'completed'` and reading
 * `totalItems` -- no separate stats endpoint is required.
 */
export interface FetchQuoteRequestsQuery {
  /** Restrict to a single lifecycle state. */
  readonly status?: QuoteRequestStatus;

  /** 1-based page number. Defaults to 1. */
  readonly page?: number;

  /** Rows per page. Defaults to `DEFAULT_PAGE_SIZE`. */
  readonly pageSize?: number;
}

// -----------------------------------------------------------------------------
// Unwrap helper
// -----------------------------------------------------------------------------

/**
 * Normalise a list response into a `Paginated<QuoteRequestSummary>`.
 * Handles both the flat contract shape and an optional
 * `{ quoteRequests: {...} }` wrapper, mirroring `unwrapCart` in
 * `lib/cart.ts`.
 *
 * Returns `null` when the payload is unrecognisable so the caller
 * can render an empty list rather than crash. The shape is logged
 * once for diagnosability -- `apiFetch` already guarantees the
 * OUTER envelope is well-formed, so a miss here means the API
 * controller changed its response shape unexpectedly.
 */
function unwrapQuoteRequestList(
  payload: unknown,
): Paginated<QuoteRequestSummary> | null {
  if (payload === null || typeof payload !== 'object') {
    return null;
  }

  // Shape A -- `{ quoteRequests: Paginated<...> }`.
  if (
    'quoteRequests' in payload &&
    (payload as { quoteRequests: unknown }).quoteRequests !== null &&
    typeof (payload as { quoteRequests: unknown }).quoteRequests === 'object'
  ) {
    return (payload as {
      quoteRequests: Paginated<QuoteRequestSummary>;
    }).quoteRequests;
  }

  // Shape B -- the flat `Paginated<...>` shape. Detected by `items`,
  // which is present on every paginated envelope and on nothing else
  // the API returns at this endpoint.
  if ('items' in payload) {
    return payload as Paginated<QuoteRequestSummary>;
  }

  // Shape C -- unrecognised. Log and treat as empty.
  // eslint-disable-next-line no-console
  console.warn(
    '[quote-request] Unexpected GET /quote-requests payload shape. ' +
      `First 300 chars: ${JSON.stringify(payload).slice(0, 300)}`,
  );
  return null;
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/**
 * Fetch a page of the current user's quote requests.
 *
 * Returns the paginated envelope on success, or `null` when the
 * visitor is signed out (401). The page is responsible for guarding
 * with `requireSession()` before calling this -- a `null` return
 * means the session dropped between guard and fetch and the page
 * should render its signed-out shell.
 *
 * `status`, `page`, and `pageSize` are serialised into the query
 * string. `undefined` values are dropped by `apiFetch`'s URL
 * builder, so a status-less call sends only `page` and `pageSize`.
 *
 * NOT wrapped in `React.cache()` -- see the file header.
 */
export async function fetchQuoteRequests(
  query: FetchQuoteRequestsQuery = {},
): Promise<Paginated<QuoteRequestSummary> | null> {
  try {
    const payload = await authedApiFetch<unknown>(QUOTE_REQUESTS_PATH, {
      query: {
        status: query.status,
        page: query.page ?? 1,
        pageSize: query.pageSize ?? DEFAULT_PAGE_SIZE,
      },
    });
    return unwrapQuoteRequestList(payload);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

/**
 * Fetch a single quote request by id, including its full item list
 * and rolled-up status.
 *
 * Returns `null` for 401 (signed out) and 404 (missing or not owned
 * by the caller -- ownership violations yield 404 by API contract).
 * Every other failure throws.
 *
 * Used by a future `/dashboard/jobs/[id]` detail route. Declared
 * here so the fetcher lives alongside its list counterpart -- the
 * detail page imports the same file.
 */
export async function fetchQuoteRequest(
  id: string,
): Promise<QuoteRequest | null> {
  try {
    const payload = await authedApiFetch<QuoteRequest>(
      `${QUOTE_REQUESTS_PATH}/${encodeURIComponent(id)}`,
    );
    return payload;
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.status === 401 || err.status === 404)
    ) {
      return null;
    }
    throw err;
  }
}