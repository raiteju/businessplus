/**
 * @businessplus/web - quotation read fetchers
 *
 * Server-Component-safe read fetchers for customer-facing quotation
 * endpoints. Parallel to `lib/cart.ts` and `lib/quote-request.ts`:
 * this file is the single boundary between the Web app and the
 * authenticated quotation reads. Components import from here; they
 * never call `authedApiFetch` for quotation URLs directly.
 *
 * ---------------------------------------------------------------------
 * SCOPE - READS ONLY
 * ---------------------------------------------------------------------
 *
 *   This file exposes ONE fetcher: `fetchItemQuotations`. The four
 *   quotation mutations a customer can perform -- view, mark best-
 *   value, reject, accept -- are Server Actions and live in
 *   `lib/actions/quotation.action.ts`. Splitting reads from writes
 *   matches the established pattern: `lib/cart.ts` reads,
 *   `lib/actions/cart.action.ts` mutates.
 *
 * ---------------------------------------------------------------------
 * ENDPOINT SHAPE
 * ---------------------------------------------------------------------
 *
 *   GET /quote-requests/:qrId/items/:itemId/quotations
 *
 *   Returns quotations for ONE item of ONE quote request. The detail
 *   page loops over `quoteRequest.items` and fetches per item.
 *
 * ---------------------------------------------------------------------
 * OBSERVED API SHAPE - FULL QUOTATION OBJECTS, BARE ARRAY
 * ---------------------------------------------------------------------
 *
 *   The API returns a BARE ARRAY of FULL `Quotation` objects inside
 *   the success envelope:
 *
 *     HTTP body:   { success: true,
 *                    data:    [ { Quotation }, { Quotation }, ... ],
 *                    message: "..." }
 *
 *   Two divergences from the shared-types contract that the
 *   unwrapping layer below must handle:
 *
 *     1. The payload is a bare array, not a `Paginated<T>` envelope.
 *     2. Each element is the FULL `Quotation` shape, not the compact
 *        `QuotationCustomerRow` projection. The two shapes differ:
 *
 *          Quotation                        QuotationCustomerRow
 *          -------------------------        -----------------------
 *          message (full text)              messagePreview (derived)
 *          createdAt                        submittedAt
 *          quoteRequestId                   --
 *          customerId                       --
 *          proposedStartDate                --
 *          inclusions                       --
 *          exclusions                       --
 *          validUntil                       --
 *          viewedAt / acceptedAt /          --
 *          rejectedAt                       --
 *          --                               serviceName (injected)
 *
 *   `unwrapQuotationList` below adapts every element through
 *   `toCustomerRow`, so consumers receive the contract shape and
 *   never have to branch on which fields exist.
 *
 * ---------------------------------------------------------------------
 * ATTACHMENT PASSTHROUGH (this revision)
 * ---------------------------------------------------------------------
 *
 *   `toCustomerRow` now copies `attachmentPublicIds` from the full
 *   `Quotation` into the compact `QuotationCustomerRow`. Before this
 *   change, the adapter dropped the field entirely -- the API
 *   returned it on every quotation, and the customer's card never
 *   saw it. The visible symptom was that a provider could attach
 *   site photos or PDFs to a bid, and the customer comparing that
 *   bid saw only the message preview.
 *
 *   The field is now REQUIRED on `QuotationCustomerRow` (see the
 *   shared-types change). Copying it here is what makes the type
 *   compile; the Web renderer (`components/shared/AttachmentGrid`)
 *   consumes it via the card.
 *
 *   The array is passed through verbatim -- no filtering, no
 *   transformation. The grid handles empty arrays (renders nothing)
 *   and unresolvable public_ids (drops them) at render time.
 *
 * ---------------------------------------------------------------------
 * SERVICE NAME IS INJECTED
 * ---------------------------------------------------------------------
 *
 *   `QuotationCustomerRow.serviceName` is not present on the full
 *   `Quotation` -- the service is denormalized on the parent item,
 *   not on each quotation. The fetcher takes `serviceName` as a
 *   parameter so the adapter can populate the field without a
 *   second fetch.
 *
 * ---------------------------------------------------------------------
 * WHY THE FETCHER RETURNS NULL FOR 401 AND 404
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `lib/quote-request.ts`:
 *
 *     401 -- visitor is signed out. The detail page guards with
 *            `requireSession()`; a 401 at this layer means the
 *            session dropped mid-render. Render a signed-out shell
 *            rather than crash.
 *
 *     404 -- the quote request or item does not exist or does not
 *            belong to the caller. Ownership violations yield 404
 *            not 403 by API contract (handoff section 20).
 *
 *   Every other failure throws.
 *
 * ---------------------------------------------------------------------
 * NO React.cache()
 * ---------------------------------------------------------------------
 *
 *   Quotation data is user-scoped and mutates as the customer views,
 *   shortlists, or awards. See `lib/cart.ts` "NO React.cache()" and
 *   handoff Lesson #199.
 */

import type {
  Paginated,
  Quotation,
  QuotationCustomerRow,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from './api';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Default page size used when the caller's request must synthesise a
 * paginated envelope. Ignored if the API someday paginates natively
 * (shape 3 in the unwrap helper).
 */
const DEFAULT_PAGE_SIZE = 20;

/**
 * Maximum length of a message preview before truncation. Chosen so
 * the string fits the card's two-line clamp at 14px without forcing
 * an ellipsis mid-word inside the CSS clamp region.
 */
const MESSAGE_PREVIEW_MAX_LENGTH = 140;

// -----------------------------------------------------------------------------
// Query type
// -----------------------------------------------------------------------------

/**
 * Pagination options for `fetchItemQuotations`. Callers rarely need
 * to override these -- the detail page uses the defaults. Exposed so
 * a future "See all quotations" view can paginate without a new
 * fetcher.
 *
 * NOTE: The API currently ignores `page` / `pageSize` on this
 * endpoint and returns the full list. These params are forwarded
 * anyway for forward compatibility.
 */
export interface FetchItemQuotationsQuery {
  /** 1-based page number. Defaults to 1. */
  readonly page?: number;

  /** Rows per page. Defaults to `DEFAULT_PAGE_SIZE`. */
  readonly pageSize?: number;
}

// -----------------------------------------------------------------------------
// Adapter -- Quotation -> QuotationCustomerRow
// -----------------------------------------------------------------------------

/**
 * Project a full `Quotation` into the compact customer-facing row
 * shape. Fields that exist only on the full type are dropped;
 * `message` is truncated into `messagePreview`; `createdAt` is
 * aliased to `submittedAt`; `serviceName` is injected by the caller.
 *
 * `estimatedDuration` is copied verbatim. The structured
 * `{ value, unit }` shape flows from storage through the wire
 * unchanged; consumers format for display.
 *
 * `attachmentPublicIds` is copied verbatim. See "ATTACHMENT
 * PASSTHROUGH" in the file header for why this field is a required
 * member of the compact row.
 */
function toCustomerRow(
  quotation: Quotation,
  serviceName: string,
): QuotationCustomerRow {
  return {
    id: quotation.id,
    refNumber: quotation.refNumber,
    itemId: quotation.itemId,
    serviceName,
    provider: quotation.provider,
    amount: quotation.amount,
    estimatedDuration: quotation.estimatedDuration,
    status: quotation.status,
    isBestValue: quotation.isBestValue,
    messagePreview: buildMessagePreview(quotation.message),
    attachmentPublicIds: quotation.attachmentPublicIds,
    submittedAt: quotation.createdAt,
    providerContact: quotation.providerContact ?? null,
    contactLocked: quotation.contactLocked ?? false,
  };
}

/**
 * Truncate a provider message into a card-sized preview. Whitespace
 * is normalised first (collapses newlines and repeated spaces to
 * single spaces) so a message written as multiple paragraphs does
 * not surface its line breaks inside the preview. Long previews end
 * with an ASCII ellipsis; the CSS clamp will hide anything past two
 * lines anyway, but a pre-truncated string is cheaper to ship.
 */
function buildMessagePreview(message: string): string {
  const normalised = message.replace(/\s+/g, ' ').trim();
  if (normalised.length <= MESSAGE_PREVIEW_MAX_LENGTH) {
    return normalised;
  }
  return `${normalised.slice(0, MESSAGE_PREVIEW_MAX_LENGTH - 3).trimEnd()}...`;
}

// -----------------------------------------------------------------------------
// Unwrap helper
// -----------------------------------------------------------------------------

/**
 * Normalise a per-item quotation list response into a
 * `Paginated<QuotationCustomerRow>`. Handles four shapes:
 *
 *   1. `[Quotation, ...]` -- the API's actual response today. Mapped
 *      element-by-element through `toCustomerRow` and wrapped in a
 *      synthetic single-page envelope.
 *   2. `{ quotations: [...] }` -- defensive.
 *   3. `{ items: [...], ... }` -- defensive.
 *   4. Anything else -- returns `null`.
 */
function unwrapQuotationList(
  payload: unknown,
  serviceName: string,
): Paginated<QuotationCustomerRow> | null {
  // Shape 1 -- bare array. The API's actual response today.
  if (Array.isArray(payload)) {
    const items = (payload as readonly Quotation[]).map((q) =>
      toCustomerRow(q, serviceName),
    );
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

  // Shape 2 -- `{ quotations: Paginated<Quotation> }`. Defensive.
  if ('quotations' in payload) {
    const wrapper = (payload as { quotations: unknown }).quotations;
    return adaptEnvelope(wrapper, serviceName);
  }

  // Shape 3 -- `{ items: Quotation[], ...pagination }`. Defensive.
  if ('items' in payload) {
    return adaptEnvelope(payload, serviceName);
  }

  // Shape 4 -- unrecognised. Log and treat as empty.
  // eslint-disable-next-line no-console
  console.warn(
    '[quotation] Unexpected GET /quote-requests/:qrId/items/:itemId/quotations ' +
      `payload shape. First 300 chars: ${JSON.stringify(payload).slice(0, 300)}`,
  );
  return null;
}

/**
 * Adapt a paginated envelope whose `items` are full `Quotation`
 * objects into one whose `items` are `QuotationCustomerRow`. Used
 * for the defensive shapes 2 and 3.
 */
function adaptEnvelope(
  envelope: unknown,
  serviceName: string,
): Paginated<QuotationCustomerRow> | null {
  if (envelope === null || typeof envelope !== 'object') {
    return null;
  }
  const asRecord = envelope as Record<string, unknown>;
  if (!Array.isArray(asRecord.items)) {
    return null;
  }

  const items = (asRecord.items as readonly Quotation[]).map((q) =>
    toCustomerRow(q, serviceName),
  );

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

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/**
 * Fetch quotations submitted by providers for one item of one quote
 * request.
 *
 * `serviceName` is the denormalized service name from the parent
 * item (`item.service.serviceName`). It is injected into every
 * returned row so the resulting `QuotationCustomerRow` matches the
 * shared-types contract.
 *
 * Returns the paginated envelope on success, or `null` when the
 * visitor is signed out (401), the quote request is not owned by
 * the caller (404), or the item does not exist (404).
 *
 * NOT wrapped in `React.cache()` -- see the file header.
 */
export async function fetchItemQuotations(
  quoteRequestId: string,
  itemId: string,
  serviceName: string,
  query: FetchItemQuotationsQuery = {},
): Promise<Paginated<QuotationCustomerRow> | null> {
  const path =
    `/quote-requests/${encodeURIComponent(quoteRequestId)}` +
    `/items/${encodeURIComponent(itemId)}` +
    '/quotations';

  try {
    const payload = await authedApiFetch<unknown>(path, {
      query: {
        page: query.page ?? 1,
        pageSize: query.pageSize ?? DEFAULT_PAGE_SIZE,
      },
    });
    return unwrapQuotationList(payload, serviceName);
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