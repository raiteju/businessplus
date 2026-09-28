'use client';

/**
 * @businessplus/web - interactive quotation card
 *
 * Client Component that renders one quotation with its three
 * decisive actions: toggle best-value, reject, accept. Extracted
 * from the inline read-only version in `dashboard/jobs/[id]/page.tsx`
 * so the page itself can stay a Server Component.
 *
 * ---------------------------------------------------------------------
 * WHY THIS IS A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The card owns four pieces of client state:
 *
 *     - `confirming`         -- which destructive action is awaiting
 *                                inline confirmation ('reject' |
 *                                'accept' | null).
 *     - `isBestValuePending` -- the toggle is in flight.
 *     - `isSubmitting`       -- a destructive action is in flight.
 *     - `error`              -- last failure message, cleared on the
 *                                next successful action.
 *
 *   Per handoff Lesson #204, pending flags are `useState<boolean>`,
 *   NOT `useTransition`. Next.js 16's `isPending` does not reliably
 *   settle when a Server Action calls `revalidatePath('/', 'layout')`
 *   -- the flag sticks `true` and the button never re-enables.
 *
 * ---------------------------------------------------------------------
 * DURATION DISPLAY
 * ---------------------------------------------------------------------
 *
 *   The provider submits a structured `estimatedDuration` as
 *   `{ value, unit }` (see shared-types). This card renders it
 *   verbatim as "4 hours", "2 weeks", "1 month" - no unit
 *   conversion, no integer-day collapse.
 *
 *   Rendered under the price pill. Price and duration are the two
 *   numbers a customer compares when choosing between competing
 *   bids; keeping them stacked in the same column minimises eye
 *   travel.
 *
 *   Absent when the provider did not specify a duration (the field
 *   is optional). Not rendered as "Not specified" -- a placeholder
 *   adds visual noise to a card that is otherwise clean, and the
 *   customer can infer the omission from the message.
 *
 * ---------------------------------------------------------------------
 * ATTACHMENTS
 * ---------------------------------------------------------------------
 *
 *   Providers can attach site photos, spec PDFs, or credentials to
 *   a quotation. Those attachments render below the
 *   avatar/details/price row through `components/shared/
 *   AttachmentGrid` -- a Client Component that renders images as
 *   square thumbnails and PDFs as file tiles. Each tile opens in a
 *   new tab.
 *
 *   Full-width row: the grid spans the full width of the card,
 *   rather than being squeezed into the narrow `details` column.
 *   Attachments are visual evidence and benefit from horizontal
 *   space; the CSS forces `.attachmentSection` to span all grid
 *   columns (see the companion module).
 *
 *   Self-hiding guard: the wrapper renders only when
 *   `attachmentPublicIds.length > 0`. The grid itself ALSO
 *   self-hides when every id fails URL resolution (misconfigured
 *   cloud name), but the outer guard is what prevents an empty
 *   `.attachmentSection` from eating a grid row.
 *
 *   Data flow: the field reaches this component through
 *   `QuotationCustomerRow.attachmentPublicIds`, which was added in
 *   the same change that wired this renderer. Before that, the
 *   Web-side adapter (`lib/quotation.ts` -> `toCustomerRow`) dropped
 *   the field on the way from the full `Quotation` to the compact
 *   row shape, and the customer never saw provider attachments.
 *
 * ---------------------------------------------------------------------
 * AUTO-VIEW -- FIRE-AND-FORGET ON MOUNT
 * ---------------------------------------------------------------------
 *
 *   When the customer opens the detail page, every quotation in
 *   `submitted` status is marked as `viewed` in the background.
 *
 *   The effect:
 *     - Fires once per quotation ID per page session. See "STRICT
 *       MODE DEDUPE" below for why the module-level guard exists.
 *     - Skips the whole call when status is not `submitted`.
 *     - Never surfaces an error. `viewQuotation` is a background
 *       signal, not a user action.
 *     - Uses a `cancelled` flag so an in-flight call cannot fire
 *       `router.refresh()` after the card unmounts.
 *
 *   The API's `POST /quotations/:id/view` is idempotent -- a repeat
 *   call does NOT refresh `viewedAt` (smoke test T2).
 *
 * ---------------------------------------------------------------------
 * STRICT MODE DEDUPE -- WHY A MODULE-LEVEL Set
 * ---------------------------------------------------------------------
 *
 *   React Strict Mode (default in Next.js dev builds) intentionally
 *   double-invokes every `useEffect` -- mount, cleanup, mount -- to
 *   surface side-effect bugs. Without a dedupe guard, our effect
 *   fires twice per quotation: the first mount's `router.refresh()`
 *   has not returned yet when the second mount runs, so both mounts
 *   observe `status: 'submitted'` and both call `viewQuotation`.
 *
 *   `useRef` does not solve this -- the ref is reinitialised on the
 *   second mount. A `useState` flag has the same problem. Only
 *   module-level state, which survives Strict Mode's artificial
 *   unmount/remount cycle, is durable across both invocations.
 *
 *   The Set is only MUTATED inside a `useEffect` -- post-hydration,
 *   client-side, never during render. No render logic READS from
 *   it. It resets on a full page reload, which is the desired
 *   behavior.
 *
 * ---------------------------------------------------------------------
 * INLINE CONFIRM -- MATCHES THE ADDRESS-DELETE PATTERN
 * ---------------------------------------------------------------------
 *
 *   Reject and accept are destructive and irreversible from the
 *   customer's side. Both use the inline two-button confirm pattern
 *   established by `SubmitQuoteRequest.tsx` on the quote submission
 *   page.
 *
 * ---------------------------------------------------------------------
 * SERVER IS THE SOURCE OF TRUTH AFTER EVERY ACTION
 * ---------------------------------------------------------------------
 *
 *   Every action returns the updated quotation, but this component
 *   does NOT merge that payload into local state. Instead it calls
 *   `router.refresh()` on success and lets the Server Component
 *   re-render with fresh data. The accept cascade touches sibling
 *   quotations and the parent quote request, so a single-quotation
 *   merge would leave sibling cards stale.
 *
 * ---------------------------------------------------------------------
 * STATUS-DRIVEN RENDERING
 * ---------------------------------------------------------------------
 *
 *   The action row appears only when the quotation is in a state
 *   the customer can still act on: `submitted`, `viewed`, or
 *   `shortlisted`. Terminal states render a status tag in place of
 *   the buttons.
 *
 * ---------------------------------------------------------------------
 * FORMATTERS -- DUPLICATED DELIBERATELY
 * ---------------------------------------------------------------------
 *
 *   `formatMoney` and `initialOf` are copies of the helpers in
 *   `dashboard/jobs/[id]/page.tsx`. Duplicating two tiny pure
 *   functions across two files beats extracting a `lib/format.ts`
 *   that half the codebase would import. When a third caller
 *   appears, extract.
 */

import { useEffect, useState } from 'react';

import { useRouter } from 'next/navigation';

import type {
  DurationUnit,
  EstimatedDuration,
  Money,
  QuotationCustomerRow,
} from '@businessplus/shared-types';

import {
  acceptQuotation,
  rejectQuotation,
  setQuotationBestValue,
  viewQuotation,
} from '../../lib/actions/quotation.action';

import { AttachmentGrid } from '../shared/AttachmentGrid';

import styles from './QuotationCard.module.css';

// -----------------------------------------------------------------------------
// Module-level dedupe guard
//
// See "STRICT MODE DEDUPE" in the file header.
// -----------------------------------------------------------------------------

const autoViewedIds = new Set<string>();

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Human-readable labels for each duration unit, singular and plural.
 * The card renders `value` + the matching label. See "DURATION
 * DISPLAY" in the file header.
 */
const DURATION_UNIT_LABELS: Record<
  DurationUnit,
  { readonly singular: string; readonly plural: string }
> = {
  hours: { singular: 'hour', plural: 'hours' },
  days: { singular: 'day', plural: 'days' },
  weeks: { singular: 'week', plural: 'weeks' },
  months: { singular: 'month', plural: 'months' },
};

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

/**
 * Which destructive action is currently awaiting inline confirmation.
 * `null` means no confirmation UI is open.
 */
type ConfirmingAction = 'reject' | 'accept';

interface QuotationCardProps {
  readonly quotation: QuotationCustomerRow;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function QuotationCard({ quotation }: QuotationCardProps) {
  const router = useRouter();

  const [confirming, setConfirming] = useState<ConfirmingAction | null>(null);
  const [isBestValuePending, setIsBestValuePending] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isTerminal = isTerminalStatus(quotation.status);
  const canAct = !isTerminal;

  // -- Auto-view on mount ----------------------------------------------
  //
  // See "AUTO-VIEW" and "STRICT MODE DEDUPE" in the file header.
  useEffect(() => {
    if (quotation.status !== 'submitted') {
      return;
    }
    if (autoViewedIds.has(quotation.id)) {
      return;
    }
    autoViewedIds.add(quotation.id);

    let cancelled = false;

    void viewQuotation(quotation.id)
      .then((result) => {
        if (cancelled || !result.success) {
          return;
        }
        router.refresh();
      })
      .catch(() => {
        // Silent. Failure leaves the quotation in `submitted`;
        // the customer can still reject or accept.
      });

    return () => {
      cancelled = true;
    };
  }, [quotation.id, quotation.status, router]);

  // -- Handlers --------------------------------------------------------

  async function handleBestValueToggle(): Promise<void> {
    if (isBestValuePending || isSubmitting) {
      return;
    }
    setError(null);
    setIsBestValuePending(true);

    try {
      const result = await setQuotationBestValue(
        quotation.id,
        !quotation.isBestValue,
      );
      if (result.success) {
        router.refresh();
      } else {
        setError(result.message);
      }
    } finally {
      setIsBestValuePending(false);
    }
  }

  function handleConfirmOpen(action: ConfirmingAction): void {
    setError(null);
    setConfirming(action);
  }

  function handleConfirmCancel(): void {
    setConfirming(null);
  }

  async function handleConfirmReject(): Promise<void> {
    if (isSubmitting) {
      return;
    }
    setError(null);
    setIsSubmitting(true);

    try {
      const result = await rejectQuotation(quotation.id);
      if (result.success) {
        setConfirming(null);
        router.refresh();
      } else {
        setError(result.message);
        setConfirming(null);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleConfirmAccept(): Promise<void> {
    if (isSubmitting) {
      return;
    }
    setError(null);
    setIsSubmitting(true);

    try {
      const result = await acceptQuotation(quotation.id);
      if (result.success) {
        setConfirming(null);
        router.refresh();
      } else {
        setError(result.message);
        setConfirming(null);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  // -- Render ----------------------------------------------------------

  const hasAttachments = quotation.attachmentPublicIds.length > 0;

  return (
    <article className={styles.card}>
      {/* -- Avatar -- */}
      <div className={styles.avatar} aria-hidden="true">
        <span className={styles.avatarInitial}>
          {initialOf(quotation.provider.businessName)}
        </span>
      </div>

      {/* -- Provider + message -- */}
      <div className={styles.details}>
        <h3 className={styles.providerName}>
          {quotation.provider.businessName}
        </h3>
        <div
          className={styles.ratingRow}
          aria-label={`Rated ${quotation.provider.rating.toFixed(1)} out of 5 from ${quotation.provider.reviewCount} reviews`}
        >
          <StarRating rating={quotation.provider.rating} />
          <span className={styles.reviewCount}>
            ({quotation.provider.reviewCount})
          </span>
        </div>
        {quotation.messagePreview.trim().length > 0 && (
          <p className={styles.messagePreview}>
            {quotation.messagePreview}
          </p>
        )}
      </div>

      {/* -- Price column: price pill, duration, best-value tag -- */}
      <div className={styles.priceColumn}>
        <span className={styles.pricePill}>
          {formatMoney(quotation.amount)}
        </span>
        {quotation.estimatedDuration !== null && (
          <span className={styles.durationTag}>
            {formatDuration(quotation.estimatedDuration)}
          </span>
        )}
        {quotation.isBestValue && (
          <span className={styles.bestValueTag}>Best Value</span>
        )}
      </div>

      {/*
        -- Attachments --
        Full-width row. Outer guard on `.length > 0` prevents an
        empty wrapper from consuming a grid row. The grid itself
        ALSO self-hides when every id fails URL resolution, but that
        case is a misconfiguration and rare -- the outer guard
        covers the common "no attachments" path.
      */}
      {hasAttachments && (
        <div className={styles.attachmentSection}>
          <AttachmentGrid
            attachmentPublicIds={quotation.attachmentPublicIds}
          />
        </div>
      )}

      {/* -- Error banner -- */}
      {error !== null && (
        <div role="alert" className={styles.errorBanner}>
          {error}
        </div>
      )}

      {/* -- Action row -- */}
      {canAct ? (
        <div className={styles.actionRow}>
          {confirming === null ? (
            <>
              <button
                type="button"
                onClick={handleBestValueToggle}
                disabled={isBestValuePending || isSubmitting}
                className={
                  quotation.isBestValue
                    ? styles.btnBestValueActive
                    : styles.btnBestValue
                }
                aria-pressed={quotation.isBestValue}
              >
                {isBestValuePending
                  ? 'Saving...'
                  : quotation.isBestValue
                    ? 'Best Value'
                    : 'Mark Best Value'}
              </button>

              <button
                type="button"
                onClick={() => handleConfirmOpen('reject')}
                disabled={isSubmitting}
                className={styles.btnReject}
              >
                Reject
              </button>

              <button
                type="button"
                onClick={() => handleConfirmOpen('accept')}
                disabled={isSubmitting}
                className={styles.btnAccept}
              >
                Accept
              </button>
            </>
          ) : confirming === 'reject' ? (
            <>
              <span className={styles.confirmLabel}>
                Reject this quotation?
              </span>
              <button
                type="button"
                onClick={handleConfirmCancel}
                disabled={isSubmitting}
                className={styles.btnCancel}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReject}
                disabled={isSubmitting}
                className={styles.btnConfirmDestructive}
              >
                {isSubmitting ? 'Rejecting...' : 'Confirm reject'}
              </button>
            </>
          ) : (
            <>
              <span className={styles.confirmLabel}>
                Award this quotation? Other bids for this item will be
                rejected.
              </span>
              <button
                type="button"
                onClick={handleConfirmCancel}
                disabled={isSubmitting}
                className={styles.btnCancel}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmAccept}
                disabled={isSubmitting}
                className={styles.btnConfirmPrimary}
              >
                {isSubmitting ? 'Awarding...' : 'Confirm accept'}
              </button>
            </>
          )}
        </div>
      ) : (
        <div className={styles.terminalTag}>
          <StatusTag status={quotation.status} />
        </div>
      )}
    </article>
  );
}

// -----------------------------------------------------------------------------
// Terminal tag
// -----------------------------------------------------------------------------

function StatusTag({
  status,
}: {
  readonly status: QuotationCustomerRow['status'];
}) {
  const label = statusTagLabel(status);
  const className = statusTagClass(status);

  return (
    <span
      className={`${styles.statusTag} ${className}`}
      aria-label={`Quotation status: ${label}`}
    >
      {label}
    </span>
  );
}

// -----------------------------------------------------------------------------
// Star rating
// -----------------------------------------------------------------------------

function StarRating({ rating }: { readonly rating: number }) {
  const filled = Math.round(Math.min(5, Math.max(0, rating)));

  return (
    <span className={styles.stars} aria-hidden="true">
      {[0, 1, 2, 3, 4].map((index) => (
        <svg
          key={index}
          viewBox="0 0 24 24"
          className={index < filled ? styles.starFilled : styles.starEmpty}
          aria-hidden="true"
        >
          <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
        </svg>
      ))}
    </span>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Whether the quotation is past the point of customer action. See
 * "STATUS-DRIVEN RENDERING" in the file header.
 */
function isTerminalStatus(
  status: QuotationCustomerRow['status'],
): boolean {
  return (
    status === 'accepted' ||
    status === 'rejected' ||
    status === 'withdrawn' ||
    status === 'expired'
  );
}

/**
 * Convert `Money` (integer minor units + ISO code) into a display
 * string. Locale pinned to `en-US`.
 */
function formatMoney(money: Money): string {
  const amountMajor = money.amountMinor / 100;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: money.currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amountMajor);
}

/**
 * Convert an `EstimatedDuration` into a display string. Renders the
 * value + the matching singular-or-plural label:
 *
 *   { value: 1, unit: 'hours' }  -> "1 hour"
 *   { value: 4, unit: 'hours' }  -> "4 hours"
 *   { value: 2, unit: 'weeks' }  -> "2 weeks"
 *   { value: 1, unit: 'months' } -> "1 month"
 *
 * No unit conversion happens here -- the provider chose the unit
 * deliberately, and collapsing weeks to days or hours to days would
 * undo that intent. See "DURATION DISPLAY" in the file header.
 */
function formatDuration(duration: EstimatedDuration): string {
  const labels = DURATION_UNIT_LABELS[duration.unit];
  const label = duration.value === 1 ? labels.singular : labels.plural;
  return `${duration.value} ${label}`;
}

/**
 * First alphabetic character of a business name, uppercased.
 */
function initialOf(name: string): string {
  for (const char of name) {
    if (/\p{L}/u.test(char)) {
      return char.toUpperCase();
    }
  }
  return '?';
}

/**
 * Human-readable label for a terminal quotation status.
 */
function statusTagLabel(
  status: QuotationCustomerRow['status'],
): string {
  switch (status) {
    case 'accepted':
      return 'Accepted';
    case 'rejected':
      return 'Rejected';
    case 'withdrawn':
      return 'Withdrawn';
    case 'expired':
      return 'Expired';
    case 'submitted':
    case 'viewed':
    case 'shortlisted':
      // Unreachable in practice -- `isTerminalStatus` gates this
      // function.
      return status;
  }
}

/**
 * CSS-module class for the terminal status tag.
 */
function statusTagClass(
  status: QuotationCustomerRow['status'],
): string {
  switch (status) {
    case 'accepted':
      return styles.statusTagAccepted ?? '';
    case 'rejected':
      return styles.statusTagRejected ?? '';
    case 'withdrawn':
      return styles.statusTagWithdrawn ?? '';
    case 'expired':
      return styles.statusTagExpired ?? '';
    case 'submitted':
    case 'viewed':
    case 'shortlisted':
      // Unreachable -- see `statusTagLabel`.
      return '';
  }
}