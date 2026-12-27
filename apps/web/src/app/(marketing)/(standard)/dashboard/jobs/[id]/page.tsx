/**
 * @businessplus/web -- quote request detail page
 *
 * Renders `/dashboard/jobs/[id]` -- the full view of a single quote
 * request the customer has posted. Reads the request, fetches every
 * item's quotations in parallel, and renders one panel per item
 * listing the providers who responded.
 *
 * ---------------------------------------------------------------------
 * SCOPE -- READ + INTERACTIVE CARDS + JOB COMPLETION + REVIEW SUBMISSION
 * ---------------------------------------------------------------------
 *
 *   In:
 *     - Auth gate via `requireSession()`
 *     - 404 for a missing or non-owned request (`notFound()`)
 *     - Breadcrumb back to `/dashboard`
 *     - Header: ref number, status pill, submission date
 *     - Address snapshot (the "where the work happens" block)
 *     - Customer note (when present)
 *     - Per-item section: service name, quotation count, and the
 *       list of interactive quotation cards
 *     - Per-item empty state ("Waiting for quotations")
 *     - Per-item "Mark as complete" button (before completion)
 *     - Per-item review form (after completion, before review)
 *
 *   Out (deferred):
 *     - Attachment rendering on quotations. `attachmentPublicIds`
 *       exists on the full `Quotation`, but the customer list shape
 *       used here (`QuotationCustomerRow`) does not carry them.
 *
 * ---------------------------------------------------------------------
 * ITEM COMPLETION + REVIEW SEQUENCING
 * ---------------------------------------------------------------------
 *
 *   The API enforces an order: an item must be marked complete before
 *   its accepted quotation can be reviewed. The Web UI must express
 *   the same order, or the customer will click Submit Review, receive
 *   a `REVIEW_ITEM_NOT_COMPLETED` error, and be confused about why.
 *
 *   The rule is therefore:
 *
 *     item.status !== 'completed'
 *       -> show CompleteJobButton. Do NOT show the review form.
 *
 *     item.status === 'completed' AND quotation not yet reviewed
 *       -> show ReviewForm. Do NOT show the complete button.
 *
 *     item.status === 'completed' AND quotation reviewed
 *       -> show neither. The item is done; the review lives on
 *          /dashboard/reviews.
 *
 *   This is why the two controls never render together -- the shape
 *   of the item's own `status` field is the single source of the
 *   sequencing.
 *
 *   The `QuoteRequestItemStatus` union has five values
 *   (`pending` / `quotations_received` / `awarded` / `completed` /
 *   `cancelled`). Only `awarded` and `completed` are actionable here:
 *
 *     - `pending` / `quotations_received` -- no accepted quotation
 *       exists yet, so neither control's precondition is met.
 *     - `cancelled` -- terminal; the customer does not act on it.
 *
 *   The `acceptedQuotation !== undefined` gate covers the first case;
 *   the `item.status` gate covers the second and third.
 *
 * ---------------------------------------------------------------------
 * INTERACTIVE CARDS ARE A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The quotation card exposes four actions (best-value toggle,
 *   reject, accept, view) and owns their pending/confirm state. It
 *   lives in `components/dashboard/QuotationCard.tsx` as a Client
 *   Component. This page stays a Server Component and passes each
 *   card its row via props -- no client state leaks upward.
 *
 *   The review form (`ReviewForm.tsx`) and the complete button
 *   (`CompleteJobButton.tsx`) are likewise Client Components.
 *
 * ---------------------------------------------------------------------
 * N+1 API CALLS ARE ACCEPTED AND PARALLEL
 * ---------------------------------------------------------------------
 *
 *   The customer quotation endpoint is per-item:
 *
 *     GET /quote-requests/:qrId/items/:itemId/quotations
 *
 *   There is no bulk "all quotations for a quote request" endpoint.
 *   The page loops over `quoteRequest.items` and issues one fetch
 *   per item, run under `Promise.all`. A typical launch-scale
 *   request has 1-5 items, so the extra latency is one parallel
 *   round trip.
 *
 * ---------------------------------------------------------------------
 * REVIEWS FETCHED IN PARALLEL, PAGINATED AT 100
 * ---------------------------------------------------------------------
 *
 *   To avoid rendering the review form on an item that has already
 *   been reviewed, the page fetches the customer's own reviews and
 *   builds a Set of `quotationId`s that are already in use. The set
 *   is scoped to this quote request by filtering on
 *   `review.quoteRequestId`.
 *
 *   `pageSize: 100` is a pragmatic choice: the API clamps to 50
 *   server-side. A customer with more than 50 reviews would need
 *   pagination on this page for correctness -- at launch scale, 50
 *   is more than enough.
 *
 *   Reviews with `status: 'removed'` are filtered OUT of the set:
 *   the API's unique partial index frees the key when a review is
 *   removed, so a customer can leave a fresh review on the same
 *   quotation.
 *
 * ---------------------------------------------------------------------
 * SERVICE NAME IS PASSED INTO THE FETCHER
 * ---------------------------------------------------------------------
 *
 *   `fetchItemQuotations` adapts the API's full `Quotation` objects
 *   into the compact `QuotationCustomerRow` shape. `serviceName` is
 *   denormalized on the parent item, not on each quotation, so the
 *   page passes `item.service.serviceName` into the fetcher.
 *
 * ---------------------------------------------------------------------
 * 404 FOR MISSING OR NOT-OWNED
 * ---------------------------------------------------------------------
 *
 *   `fetchQuoteRequest(id)` returns `null` for 401 (signed out) and
 *   404 (missing or not owned by the caller). The `requireSession()`
 *   gate above handles the signed-out case; `null` after that gate
 *   means missing-or-not-owned, which is a 404.
 *
 * ---------------------------------------------------------------------
 * STATUS PILL -- RECORD LOOKUP, NOT A SWITCH
 * ---------------------------------------------------------------------
 *
 *   The six status-pill classes are resolved via a module-scope
 *   `Record<QuoteRequestStatus, string>` with `?? ''` fallbacks.
 *   Exhaustiveness at compile time; robustness against the CSS
 *   module type generator lagging behind a newly-added class.
 */

import type { Metadata } from 'next';

import { notFound } from 'next/navigation';

import type {
  QuoteRequest,
  QuoteRequestItem,
  QuoteRequestStatus,
  QuotationCustomerRow,
  Review,
} from '@businessplus/shared-types';

import { CompleteJobButton } from '../../../../../../components/dashboard/CompleteJobButton';
import { LocalTime } from '../../../../../../components/shared/LocalTime';
import { QuotationCard } from '../../../../../../components/dashboard/QuotationCard';
import { ReviewForm } from '../../../../../../components/dashboard/ReviewForm';
import { fetchItemQuotations } from '../../../../../../lib/quotation';
import { fetchQuoteRequest } from '../../../../../../lib/quote-request';
import { fetchMyReviews } from '../../../../../../lib/review';
import { requireSession } from '../../../../../../lib/session';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Quote Request',
  description:
    'View the providers who responded to your quote request.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Page size for the customer's reviews fetch. The API clamps to 50
 * server-side, so this is effectively 50. See "REVIEWS FETCHED IN
 * PARALLEL" in the file header for the rationale and limitation.
 */
const REVIEWS_FETCH_PAGE_SIZE = 100;

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface JobDetailPageProps {
  readonly params: Promise<{ readonly id: string }>;
}

interface ItemWithQuotations {
  readonly item: QuoteRequestItem;
  readonly quotations: readonly QuotationCustomerRow[];
}

// -----------------------------------------------------------------------------
// Status pill class map
// -----------------------------------------------------------------------------

const STATUS_PILL_CLASS: Record<QuoteRequestStatus, string> = {
  active: styles.statusPillActive ?? '',
  in_review: styles.statusPillReview ?? '',
  awarded: styles.statusPillAwarded ?? '',
  completed: styles.statusPillCompleted ?? '',
  cancelled: styles.statusPillCancelled ?? '',
  expired: styles.statusPillExpired ?? '',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function JobDetailPage({
  params,
}: JobDetailPageProps) {
  await requireSession();
  const { id } = await params;

  const quoteRequest = await fetchQuoteRequest(id);
  if (quoteRequest === null) {
    notFound();
  }

  // Fetch per-item quotations AND the customer's reviews in parallel.
  const [itemsWithQuotations, myReviewsResult] = await Promise.all([
    Promise.all(
      quoteRequest.items.map(async (item): Promise<ItemWithQuotations> => {
        const quotations = await fetchItemQuotations(
          quoteRequest.id,
          item.id,
          item.service.serviceName,
        );
        return {
          item,
          quotations: quotations?.items ?? [],
        };
      }),
    ),
    fetchMyReviews({ pageSize: REVIEWS_FETCH_PAGE_SIZE }),
  ]);

  // Set of `quotationId`s that already have a non-removed review for
  // THIS quote request. Removed reviews are excluded -- the API frees
  // the unique key on removal, so the customer can submit a fresh
  // review on the same quotation.
  const reviewedQuotationIds: ReadonlySet<string> = new Set(
    (myReviewsResult?.items ?? [])
      .filter(
        (r: Review) =>
          r.quoteRequestId === quoteRequest.id &&
          r.status !== 'removed',
      )
      .map((r: Review) => r.quotationId),
  );

  const totalQuotations = itemsWithQuotations.reduce(
    (sum, entry) => sum + entry.quotations.length,
    0,
  );

  return (
    <div className="container">
      {/* -- Breadcrumb -- */}
      <nav className={styles.breadcrumb} aria-label="Breadcrumb">
        <a href="/dashboard" className={styles.breadcrumbLink}>
          My Jobs
        </a>
        <span aria-hidden="true" className={styles.breadcrumbSep}>
          /
        </span>
        <span className={styles.breadcrumbCurrent}>
          {quoteRequest.refNumber}
        </span>
      </nav>

      {/* -- Header -- */}
      <header className={styles.header}>
        <div className={styles.headerMain}>
          <h1 className={styles.title}>
            <span className={styles.titleValue}>
              {quoteRequest.refNumber}
            </span>
          </h1>
          <StatusPill status={quoteRequest.status} />
        </div>
        <p className={styles.subtitle}>
          {describeItemCount(quoteRequest.items.length)}
          {' - '}
          {describeQuotationCount(totalQuotations)}
          {' - submitted '}
          <LocalTime iso={quoteRequest.createdAt} options={SHORT_DATE_FORMAT} />
          {' - '}
          {quoteRequest.address.cityName}
        </p>
      </header>

      {/* -- Address snapshot -- */}
      <section
        className={styles.addressCard}
        aria-labelledby="address-heading"
      >
        <h2 id="address-heading" className={styles.addressHeading}>
          Service address
        </h2>
        <p className={styles.addressLine}>
          {formatAddress(quoteRequest)}
        </p>
      </section>

      {/* -- Customer note -- */}
      {quoteRequest.customerNote !== null &&
        quoteRequest.customerNote.trim().length > 0 && (
          <section
            className={styles.noteCard}
            aria-labelledby="note-heading"
          >
            <h2 id="note-heading" className={styles.noteHeading}>
              Your note
            </h2>
            <p className={styles.noteBody}>{quoteRequest.customerNote}</p>
          </section>
        )}

      {/* -- Per-item sections -- */}
      {itemsWithQuotations.length === 0 ? (
        <div className={styles.emptyState}>
          <p className={styles.emptyTitle}>This request has no items</p>
          <p className={styles.emptyBody}>
            Something went wrong when this request was created. Please
            contact support with your reference number.
          </p>
        </div>
      ) : (
        itemsWithQuotations.map((entry) => (
          <ItemSection
            key={entry.item.id}
            quoteRequestId={quoteRequest.id}
            item={entry.item}
            quotations={entry.quotations}
            reviewedQuotationIds={reviewedQuotationIds}
          />
        ))
      )}

      {/* -- Back to dashboard -- */}
      <div className={styles.backWrap}>
        <a href="/dashboard" className={styles.backLink}>
          &larr; Back to My Jobs
        </a>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Item section
//
// The item's own `status` drives which action (if any) renders below
// the quotation list. See "ITEM COMPLETION + REVIEW SEQUENCING" in
// the file header for the sequencing rule.
// -----------------------------------------------------------------------------

function ItemSection({
  quoteRequestId,
  item,
  quotations,
  reviewedQuotationIds,
}: {
  readonly quoteRequestId: string;
  readonly item: QuoteRequestItem;
  readonly quotations: readonly QuotationCustomerRow[];
  readonly reviewedQuotationIds: ReadonlySet<string>;
}) {
  const hasQuotations = quotations.length > 0;

  // At most one quotation per item can be accepted -- the API
  // enforces this -- so `.find()` is semantically correct here.
  const acceptedQuotation = quotations.find(
    (q) => q.status === 'accepted',
  );

  const isCompleted = item.status === 'completed';
  const alreadyReviewed =
    acceptedQuotation !== undefined &&
    reviewedQuotationIds.has(acceptedQuotation.id);

  // Show the "Mark as complete" button only while the item is still
  // in flight (accepted but not completed).
  const showCompleteButton =
    acceptedQuotation !== undefined && !isCompleted;

  // Show the review form only after the item is complete AND the
  // accepted quotation has not been reviewed yet. The two controls
  // are mutually exclusive by construction -- see the file header.
  const showReviewForm =
    acceptedQuotation !== undefined && isCompleted && !alreadyReviewed;

  const showActionsRow = showCompleteButton || showReviewForm;

  return (
    <section
      className={styles.itemSection}
      aria-label={item.service.serviceName}
    >
      <header className={styles.itemHeader}>
        <h2 className={styles.itemTitle}>
          {item.service.serviceName}
        </h2>
        <span className={styles.itemMeta}>
          {hasQuotations
            ? describeQuotationCount(quotations.length)
            : 'Awaiting quotations'}
        </span>
      </header>

      {hasQuotations ? (
        <ul className={styles.quotationList}>
          {quotations.map((quotation) => (
            <li key={quotation.id} className={styles.quotationRow}>
              <QuotationCard quotation={quotation} />
            </li>
          ))}
        </ul>
      ) : (
        <div className={styles.itemEmpty}>
          <p className={styles.itemEmptyBody}>
            No providers have quoted this item yet. You will receive
            an email when a quotation arrives.
          </p>
        </div>
      )}

      {/* -- Post-acceptance actions (mutually exclusive) -- */}
      {showActionsRow && acceptedQuotation !== undefined && (
        <div className={styles.actionsRow}>
          {showCompleteButton && (
            <div className={styles.completeWrap}>
              <CompleteJobButton
                quoteRequestId={quoteRequestId}
                itemId={item.id}
              />
            </div>
          )}

          {showReviewForm && (
            <div className={styles.reviewFormWrap}>
              <ReviewForm
                quotationId={acceptedQuotation.id}
                serviceName={item.service.serviceName}
              />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// -----------------------------------------------------------------------------
// Status pill
// -----------------------------------------------------------------------------

function StatusPill({ status }: { readonly status: QuoteRequestStatus }) {
  return (
    <span
      className={`${styles.statusPill} ${STATUS_PILL_CLASS[status]}`}
      aria-label={`Status: ${statusLabel(status)}`}
    >
      {statusLabel(status)}
    </span>
  );
}

// -----------------------------------------------------------------------------
// Helpers -- formatting
// -----------------------------------------------------------------------------

const SHORT_DATE_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
};

function formatAddress(quoteRequest: QuoteRequest): string {
  const parts: string[] = [quoteRequest.address.streetAddress];
  if (quoteRequest.address.buildingName !== null) {
    parts.push(quoteRequest.address.buildingName);
  }
  if (quoteRequest.address.aptNo !== null) {
    parts.push(`Apt ${quoteRequest.address.aptNo}`);
  }
  parts.push(quoteRequest.address.cityName);
  return parts.join(', ');
}

// -----------------------------------------------------------------------------
// Helpers -- labels
// -----------------------------------------------------------------------------

function describeItemCount(count: number): string {
  return count === 1 ? '1 service' : `${count} services`;
}

function describeQuotationCount(count: number): string {
  if (count === 0) {
    return 'No quotations yet';
  }
  return count === 1 ? '1 quotation' : `${count} quotations`;
}

function statusLabel(status: QuoteRequestStatus): string {
  switch (status) {
    case 'active':
      return 'Active';
    case 'in_review':
      return 'In Review';
    case 'awarded':
      return 'Awarded';
    case 'completed':
      return 'Completed';
    case 'cancelled':
      return 'Cancelled';
    case 'expired':
      return 'Expired';
  }
}