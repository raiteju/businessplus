/**
 * @businessplus/web - provider quotation row
 *
 * One row in the provider's "My Quotations" list. Renders a
 * QuotationProviderRow as a single tappable link to
 * /provider/quotations/[id].
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   No 'use client'. The row is presentational -- it renders a link
 *   and formatted strings. No state, no events beyond the anchor's
 *   own navigation. It renders as static HTML on the server.
 *
 * ---------------------------------------------------------------------
 * SIBLING OF LeadRow
 * ---------------------------------------------------------------------
 *
 *   Same visual language as components/provider/LeadRow.tsx: a
 *   bordered card, two-column layout (primary / secondary), a status
 *   pill on the right. Kept as a separate component because the
 *   field shape differs -- quotations carry an amount and a status
 *   from the QuotationStatus union; leads carry a lead-state union
 *   and a service-area address.
 *
 * ---------------------------------------------------------------------
 * TIMESTAMPS
 * ---------------------------------------------------------------------
 *
 *   The "Sent ..." timestamp is rendered via `formatDateTime` from
 *   `lib/format.ts` -- absolute date+time, not relative. Rationale
 *   is in that file's header. For a provider scanning their
 *   quotation history, knowing that the customer opened it three
 *   minutes ago matters less than knowing it was sent on 24 Sep at
 *   7:11 PM against a validity window that expires on 8 Oct.
 *
 * ---------------------------------------------------------------------
 * NAVIGATION -- PLAIN ANCHOR
 * ---------------------------------------------------------------------
 *
 *   Uses <a href> rather than next/link to match the leads page's
 *   navigation posture. A full document navigation is acceptable:
 *   the detail page is a leaf, and the provider's session refresh
 *   already happens on every request via proxy.ts.
 *
 * ---------------------------------------------------------------------
 * STATUS-CLASS RETURN TYPE
 * ---------------------------------------------------------------------
 *
 *   `statusClass` returns `string | undefined`, not `string`. The CSS
 *   module import resolves to `Record<string, string>` under
 *   `noUncheckedIndexedAccess`, so any individual class lookup is
 *   `string | undefined`. React's className prop accepts
 *   `string | undefined`.
 *
 * ---------------------------------------------------------------------
 * MONEY FORMATTING
 * ---------------------------------------------------------------------
 *
 *   QuotationProviderRow.amount is a Money pair: { amountMinor,
 *   currency }. Convert to major units (amountMinor / 100) and let
 *   Intl.NumberFormat do the currency-symbol placement -- AED, USD,
 *   and NPR each have their own conventions and Intl knows them.
 *
 *   Kept LOCAL to this file rather than moved to `lib/format.ts`:
 *   the shape (Money) is domain-specific and only this row consumes
 *   it today. If a second consumer appears, we move it then.
 */

import type {
  Money,
  QuotationProviderRow,
  QuotationStatus,
} from '@businessplus/shared-types';

import { LocalTime } from '../shared/LocalTime';

import styles from './QuotationRow.module.css';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface QuotationRowProps {
  readonly quotation: QuotationProviderRow;
}

// -----------------------------------------------------------------------------
// Status labels
// -----------------------------------------------------------------------------

const STATUS_LABELS: Record<QuotationStatus, string> = {
  submitted: 'Submitted',
  viewed: 'Viewed',
  shortlisted: 'Shortlisted',
  accepted: 'Accepted',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
  expired: 'Expired',
};

/**
 * Map a status to the CSS class that colours its pill. Return type is
 * `string | undefined` -- see the file header for why.
 */
function statusClass(status: QuotationStatus): string | undefined {
  switch (status) {
    case 'accepted':
      return styles.statusAccepted;
    case 'rejected':
    case 'expired':
    case 'withdrawn':
      return styles.statusClosed;
    case 'shortlisted':
      return styles.statusShortlisted;
    case 'viewed':
      return styles.statusViewed;
    case 'submitted':
    default:
      return styles.statusSubmitted;
  }
}

// -----------------------------------------------------------------------------
// Formatters
// -----------------------------------------------------------------------------

/**
 * Format a Money pair as a locale-aware currency string
 * ("AED 250.00", "$120.00", "NPR 3,500.00"). Currency is one of the
 * three the platform supports, all of which Intl knows.
 */
function formatMoney(money: Money): string {
  const major = money.amountMinor / 100;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: money.currency,
      maximumFractionDigits: 2,
    }).format(major);
  } catch {
    // Defensive: an unrecognized currency code falls back to a plain
    // number + code. Intl throws RangeError on unknown codes.
    return `${money.currency} ${major.toFixed(2)}`;
  }
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function QuotationRow({ quotation }: QuotationRowProps) {
  const href = `/provider/quotations/${encodeURIComponent(quotation.id)}`;

  return (
    <li className={styles.row}>
      <a href={href} className={styles.link}>
        <div className={styles.primary}>
          <span className={styles.ref}>{quotation.refNumber}</span>
          <span className={styles.service}>{quotation.serviceName}</span>
          <span className={styles.city}>{quotation.customerCityName}</span>
        </div>

        <div className={styles.secondary}>
          <span className={styles.amount}>{formatMoney(quotation.amount)}</span>
          <span
            className={`${styles.status} ${statusClass(quotation.status)}`}
          >
            {STATUS_LABELS[quotation.status]}
          </span>
          {quotation.submittedAt && (
            <span className={styles.date}>
              Sent <LocalTime iso={quotation.submittedAt} />
            </span>
          )}
        </div>
      </a>
    </li>
  );
}