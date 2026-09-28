/**
 * @businessplus/web -- provider read fetchers
 *
 * Server-Component-safe read fetchers for the provider surface.
 * Parallel to `lib/quote-request.ts` and `lib/quotation.ts`: this
 * file is the single boundary between the Web app and the
 * authenticated provider read endpoints. Components import from
 * here; they never call `authedApiFetch` for `/provider/*` directly.
 *
 * ---------------------------------------------------------------------
 * FIVE READS, FIVE SHAPES
 * ---------------------------------------------------------------------
 *
 *   fetchProviderProfile()           GET /provider/profile
 *   fetchProviderLeads(query)        GET /provider/leads
 *   fetchProviderLead(id)            GET /provider/leads/:id
 *   fetchProviderQuotations(query)   GET /provider/quotations
 *   fetchProviderQuotation(id)       GET /provider/quotations/:id
 *
 *   The mutation actions (submit quotation, decline lead, mark viewed)
 *   live in `lib/actions/provider.action.ts` -- reads and writes are
 *   split to match the codebase pattern (`lib/cart.ts` +
 *   `lib/actions/cart.action.ts`, etc.).
 *
 * ---------------------------------------------------------------------
 * RETURN CONVENTIONS -- SAME AS THE REST OF THE CODEBASE
 * ---------------------------------------------------------------------
 *
 *   Every fetcher returns `T | null`:
 *
 *     null -- the visitor is signed out (401), OR the resource does
 *             not exist / is not owned by the caller (404). Ownership
 *             violations yield 404 by API contract (handoff section 20).
 *
 *     T    -- success.
 *
 *   Every other failure -- 500, timeout, malformed envelope -- throws
 *   `ApiError`. A broken endpoint is a real problem; a signed-out
 *   visitor is not.
 *
 * ---------------------------------------------------------------------
 * NO React.cache()
 * ---------------------------------------------------------------------
 *
 *   Provider data is user-scoped and mutates as leads are viewed,
 *   quotations submitted, and states transition. See `lib/cart.ts`
 *   "NO React.cache()" and handoff Lesson #199.
 *
 * ---------------------------------------------------------------------
 * PROVIDER -- A SEPARATE PERSONA FROM CUSTOMER
 * ---------------------------------------------------------------------
 *
 *   Provider endpoints live under `/provider/*` on the API and are
 *   gated by `authorize('provider')`. A customer-role user hitting
 *   these receives 403 -- handled by the caller, not by this file
 *   (403 is a real error here, not a benign signed-out state). The
 *   provider layout gates on role BEFORE any fetcher runs.
 *
 * ---------------------------------------------------------------------
 * QUOTATIONS LIST -- OPTIONAL STATUS FILTER
 * ---------------------------------------------------------------------
 *
 *   `fetchProviderQuotations` accepts an optional single `status`.
 *   When set, the API returns only quotations in that status and the
 *   envelope's `totalItems` reflects the filtered count -- so tab
 *   counts and pagination stay consistent with the visible subset.
 *   When omitted, every status is returned.
 *
 *   The API side (`quotation.controller.ts`) accepts `?status=<one
 *   literal>` and normalizes unknown values to "no filter" -- a
 *   malformed status from the Web layer falls back to the unfiltered
 *   list rather than erroring. See the controller's "QUERY PARSING"
 *   header for the rationale.
 *
 * ---------------------------------------------------------------------
 * NESTED ENVELOPE DEFENSIVENESS
 * ---------------------------------------------------------------------
 *
 *   `apiFetch` unwraps the outer `{ success, data }` envelope. Some
 *   API controllers additionally wrap their resource in a named key
 *   (`{ cart: {...} }` -- see `lib/cart.ts`; bare arrays on the
 *   per-item quotations endpoint -- see `lib/quotation.ts`). The
 *   unwrap helpers below absorb each variant so callers receive the
 *   contract shape regardless.
 *
 *   When the API eventually normalizes on the shared-types contract,
 *   the fallback branches become dead code -- no call site changes.
 */

import type {
  Paginated,
  ProviderLeadView,
  ProviderProfileView,
  Quotation,
  QuotationProviderRow,
  QuotationStatus,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from './api';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Provider endpoints. Declared once so a typo cannot silently diverge
 * between fetchers.
 */
const PROVIDER_PROFILE_PATH = '/provider/profile';
const PROVIDER_LEADS_PATH = '/provider/leads';
const PROVIDER_QUOTATIONS_PATH = '/provider/quotations';

/**
 * Default page size for the leads and quotations lists. Twenty rows
 * fits a single scroll on desktop and matches the dashboard page
 * size (see `lib/quote-request.ts`).
 */
const DEFAULT_PAGE_SIZE = 20;

// -----------------------------------------------------------------------------
// Query types
// -----------------------------------------------------------------------------

/**
 * Filter and pagination options for `fetchProviderLeads`.
 *
 * `state` is optional. Omitting it returns every state the provider
 * has ever been assigned -- useful for a "history" view but noisy
 * for a work queue. The leads list page defaults to filtering to
 * actionable states (assigned / notified / viewed) via a UI tab.
 */
export interface FetchProviderLeadsQuery {
  /** Restrict to a single lead lifecycle state. */
  readonly state?: ProviderLeadView['state'];

  /** 1-based page number. Defaults to 1. */
  readonly page?: number;

  /** Rows per page. Defaults to `DEFAULT_PAGE_SIZE`. */
  readonly pageSize?: number;
}

/**
 * Filter and pagination options for `fetchProviderQuotations`.
 *
 * `status` is optional. Omitting it returns every status the provider
 * has ever submitted -- the "All" tab. Setting it narrows the result
 * to one QuotationStatus literal -- the 1:1 tab design used by
 * `/provider/quotations`.
 */
export interface FetchProviderQuotationsQuery {
  /** Restrict to a single QuotationStatus. */
  readonly status?: QuotationStatus;

  /** 1-based page number. Defaults to 1. */
  readonly page?: number;

  /** Rows per page. Defaults to `DEFAULT_PAGE_SIZE`. */
  readonly pageSize?: number;
}

// -----------------------------------------------------------------------------
// Unwrap helpers
// -----------------------------------------------------------------------------

/**
 * Normalize a list response into a `Paginated<T>`. Handles three
 * shapes the API has historically produced for list endpoints:
 *
 *   1. `[item, ...]`               -- bare array (see the per-item
 *                                      quotations endpoint, which
 *                                      returns this shape today).
 *   2. `{ <wrapperKey>: [...] }`   -- named wrapper (e.g. `{ leads:
 *                                      [...] }`, `{ quotations:
 *                                      [...] }`).
 *   3. `{ items: [...], ...pagination }` -- the shared-types contract
 *                                            shape.
 *
 * The synthetic envelope for the bare-array case is honest: one
 * page, no next, no previous. If the API later paginates natively,
 * shape 3 takes over and the synthesis disappears with no call-site
 * changes.
 *
 * Returns `null` for unrecognizable shapes -- the caller treats that
 * identically to an empty list.
 */
function unwrapList<T>(
  payload: unknown,
  wrapperKey: string,
): Paginated<T> | null {
  // Shape 1 -- bare array.
  if (Array.isArray(payload)) {
    const items = payload as readonly T[];
    return {
      items,
      page: 1,
      pageSize: items.length > 0 ? items.length : DEFAULT_PAGE_SIZE,
      totalItems: items.length,
      totalPages: items.length > 0 ? 1 : 0,
      hasNextPage: false,
      hasPrevPage: false,
    };
  }

  if (payload === null || typeof payload !== 'object') {
    return null;
  }

  // Shape 2 -- named wrapper (e.g. `{ leads: [...] }`).
  const wrapper = (payload as Record<string, unknown>)[wrapperKey];
  if (wrapper !== undefined && wrapper !== null) {
    return unwrapList<T>(wrapper, wrapperKey);
  }

  // Shape 3 -- paginated envelope with `items`.
  if ('items' in payload && Array.isArray((payload as { items: unknown }).items)) {
    const asRecord = payload as Record<string, unknown>;
    const items = asRecord.items as readonly T[];
    return {
      items,
      page: typeof asRecord.page === 'number' ? asRecord.page : 1,
      pageSize:
        typeof asRecord.pageSize === 'number'
          ? asRecord.pageSize
          : items.length > 0
            ? items.length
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

  // Shape 4 -- unrecognised. Log and treat as empty.
  // eslint-disable-next-line no-console
  console.warn(
    `[provider] Unexpected list payload shape. First 300 chars: ${JSON.stringify(
      payload,
    ).slice(0, 300)}`,
  );
  return null;
}

// -----------------------------------------------------------------------------
// Reads -- profile
// -----------------------------------------------------------------------------

/**
 * Fetch the authenticated provider's own profile.
 *
 * Returns `null` when the visitor is signed out (401). A 403 (wrong
 * role) is NOT absorbed -- a customer hitting a provider endpoint is
 * a real error, not a benign signed-out state. The provider layout
 * gates on role before this fetcher runs.
 */
export async function fetchProviderProfile(): Promise<ProviderProfileView | null> {
  try {
    const payload = await authedApiFetch<unknown>(PROVIDER_PROFILE_PATH);
    if (payload === null || typeof payload !== 'object') {
      return null;
    }
    // Defensive unwrap: some controllers return `{ profile: {...} }`,
    // some return the profile directly.
    if (
      'profile' in payload &&
      (payload as { profile: unknown }).profile !== null &&
      typeof (payload as { profile: unknown }).profile === 'object'
    ) {
      return (payload as { profile: ProviderProfileView }).profile;
    }
    return payload as ProviderProfileView;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// Reads -- leads
// -----------------------------------------------------------------------------

/**
 * Fetch a page of the provider's assigned leads.
 *
 * `state` narrows the list to a single lifecycle state. The leads
 * list page uses this to implement tabs ("New", "Quoted", "Won",
 * "All"). Omitting `state` returns everything.
 */
export async function fetchProviderLeads(
  query: FetchProviderLeadsQuery = {},
): Promise<Paginated<ProviderLeadView> | null> {
  try {
    const payload = await authedApiFetch<unknown>(PROVIDER_LEADS_PATH, {
      query: {
        state: query.state,
        page: query.page ?? 1,
        pageSize: query.pageSize ?? DEFAULT_PAGE_SIZE,
      },
    });
    return unwrapList<ProviderLeadView>(payload, 'leads');
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

/**
 * Fetch a single lead by its `leadAssignmentId`, in the provider's
 * tier-masked view.
 *
 * Returns `null` for 401 (signed out) and 404 (missing or not
 * assigned to this provider -- ownership violations yield 404 by
 * API contract).
 */
export async function fetchProviderLead(
  leadId: string,
): Promise<ProviderLeadView | null> {
  try {
    const payload = await authedApiFetch<unknown>(
      `${PROVIDER_LEADS_PATH}/${encodeURIComponent(leadId)}`,
    );
    if (payload === null || typeof payload !== 'object') {
      return null;
    }
    // Defensive unwrap: some controllers wrap the lead, some do not.
    if (
      'lead' in payload &&
      (payload as { lead: unknown }).lead !== null &&
      typeof (payload as { lead: unknown }).lead === 'object'
    ) {
      return (payload as { lead: ProviderLeadView }).lead;
    }
    return payload as ProviderLeadView;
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

// -----------------------------------------------------------------------------
// Reads -- quotations
// -----------------------------------------------------------------------------

/**
 * Fetch a page of the provider's own submitted quotations.
 *
 * `status` narrows the list to a single QuotationStatus literal. The
 * quotations list page uses this to implement tabs ("Submitted",
 * "Viewed", "Shortlisted", "Accepted", "Rejected", "Withdrawn",
 * "Expired"). Omitting `status` returns every status the provider
 * has ever submitted.
 */
export async function fetchProviderQuotations(
  query: FetchProviderQuotationsQuery = {},
): Promise<Paginated<QuotationProviderRow> | null> {
  try {
    const payload = await authedApiFetch<unknown>(
      PROVIDER_QUOTATIONS_PATH,
      {
        query: {
          status: query.status,
          page: query.page ?? 1,
          pageSize: query.pageSize ?? DEFAULT_PAGE_SIZE,
        },
      },
    );
    return unwrapList<QuotationProviderRow>(payload, 'quotations');
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

/**
 * Fetch a single quotation by ID, in the provider's own view.
 *
 * Returns the full `Quotation` shape (all fields). The provider's
 * own detail page needs the message, inclusions, exclusions, and
 * validity window -- all present on the full type.
 *
 * Returns `null` for 401 (signed out) and 404 (missing or not
 * authored by this provider).
 */
export async function fetchProviderQuotation(
  quotationId: string,
): Promise<Quotation | null> {
  try {
    const payload = await authedApiFetch<unknown>(
      `${PROVIDER_QUOTATIONS_PATH}/${encodeURIComponent(quotationId)}`,
    );
    if (payload === null || typeof payload !== 'object') {
      return null;
    }
    if (
      'quotation' in payload &&
      (payload as { quotation: unknown }).quotation !== null &&
      typeof (payload as { quotation: unknown }).quotation === 'object'
    ) {
      return (payload as { quotation: Quotation }).quotation;
    }
    return payload as Quotation;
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