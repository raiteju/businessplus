/**
 * apps/web/src/app/(marketing)/provider/quotations/[id]/page.tsx
 *
 * @businessplus/web - provider quotation detail (read-only)
 *
 * Renders a single quotation submitted by the provider. Read-only:
 * no edit, no withdraw, no customer actions. Providers reach this
 * page from the row click on /provider/quotations.
 *
 * ---------------------------------------------------------------------
 * SHAPE
 * ---------------------------------------------------------------------
 *
 *   Header        refNumber + status pill + sent date
 *   Facts card    amount, duration, proposed start, valid until
 *   Message       the free-form message the customer sees
 *   Attachments   Cloudinary-hosted images / PDFs (see below)
 *   Inclusions    bullet list (omitted when empty)
 *   Exclusions    bullet list (omitted when empty)
 *
 * ---------------------------------------------------------------------
 * ATTACHMENTS -- SHARED AttachmentGrid COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Files the provider attached at submit time render through
 *   `components/shared/AttachmentGrid`, a Client Component that
 *   renders images as square thumbnails and PDFs as file tiles with
 *   a document icon. Each tile is a link that opens the asset in a
 *   new tab -- no in-app lightbox, because these are professional
 *   artifacts (site photos, spec PDFs, credentials) that users want
 *   to open in the browser's own image / PDF viewer.
 *
 *   The grid resolves Cloudinary URLs through
 *   `lib/cloudinary-url.ts`, which shipped alongside the review photo
 *   grid and avatar features. Before that builder landed, this page
 *   showed no attachments at all -- the wire DTO already carried
 *   `attachmentPublicIds`, but there was no way to turn a public_id
 *   into a CDN URL.
 *
 *   `attachmentPublicIds` is passed through unchanged. The grid drops
 *   any input it cannot resolve to a URL (empty string, misconfigured
 *   cloud name) and renders nothing when the whole list drops --
 *   which is why there is no outer `length > 0` guard here. The
 *   component self-hides on empty.
 *
 *   Placement: between the Message and Inclusions sections. A
 *   quotation reads as facts -> pitch (message + attachments) ->
 *   scope (inclusions / exclusions). Grouping message and
 *   attachments keeps "what the provider said and showed" adjacent;
 *   burying the grid below the bullet lists would demote the visual
 *   evidence to an afterthought.
 *
 * ---------------------------------------------------------------------
 * IMPORT DEPTH -- FIVE LEVELS UP, NOT SIX
 * ---------------------------------------------------------------------
 *
 *   This file lives at:
 *     apps/web/src/app/(marketing)/provider/quotations/[id]/page.tsx
 *
 *   To reach src/lib/* (or src/components/*), the relative path climbs:
 *     [id] -> quotations -> provider -> (marketing) -> app -> src
 *   That is five `../`. A sixth level lands at `apps/web/`, which has
 *   no `lib/` or `components/` directory and produces module-not-found
 *   errors.
 *
 * ---------------------------------------------------------------------
 * STATUS-CLASS RETURN TYPE
 * ---------------------------------------------------------------------
 *
 *   `statusClass` returns `string | undefined`, not `string` -- same
 *   reasoning as components/provider/QuotationRow.tsx. The CSS module
 *   import resolves to `Record<string, string>` under
 *   `noUncheckedIndexedAccess`; React's className accepts
 *   `string | undefined`.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   No `'use client'`. No interactivity beyond a back link.
 *   `AttachmentGrid` is a Client Component, but importing it from a
 *   Server Component is fine -- the RSC boundary is crossed once, at
 *   the grid's own `'use client'` marker. The page itself stays
 *   server-rendered.
 *
 * ---------------------------------------------------------------------
 * AUTH
 * ---------------------------------------------------------------------
 *
 *   Re-narrow the role (the provider layout already gated it).
 *   Null user or wrong role redirects to `/`. A 404 from the fetcher
 *   (missing quotation, or not authored by this provider) triggers
 *   Next's notFound().
 */

import type { Metadata } from 'next';

import { notFound, redirect } from 'next/navigation';

import type {
  EstimatedDuration,
  Money,
  QuotationStatus,
} from '@businessplus/shared-types';

import { AttachmentGrid } from '../../../../../components/shared/AttachmentGrid';
import { LocalTime } from '../../../../../components/shared/LocalTime';
import { getCurrentUser } from '../../../../../lib/auth';
import { fetchProviderQuotation } from '../../../../../lib/provider';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Quotation',
  description: 'A price you submitted to a customer.',
};

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface QuotationDetailPageProps {
  readonly params: Promise<{ readonly id: string }>;
}

// -----------------------------------------------------------------------------
// Status labels + pill class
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

function formatMoney(money: Money): string {
  const major = money.amountMinor / 100;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: money.currency,
      maximumFractionDigits: 2,
    }).format(major);
  } catch {
    return `${money.currency} ${major.toFixed(2)}`;
  }
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return '';
  }
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

/**
 * "4 hours", "1 day", "2 weeks", "3 months". The singular form is
 * derived by dropping the trailing "s" -- valid for all four units.
 */
function formatDuration(d: EstimatedDuration): string {
  if (d.value === 1) {
    return `1 ${d.unit.slice(0, -1)}`;
  }
  return `${d.value} ${d.unit}`;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function ProviderQuotationDetailPage({
  params,
}: QuotationDetailPageProps) {
  const user = await getCurrentUser();
  if (user === null || user.role !== 'provider') {
    redirect('/');
  }

  const { id } = await params;
  const quotation = await fetchProviderQuotation(id);

  if (quotation === null) {
    notFound();
  }

  const validUntil = formatDate(quotation.validUntil);
  const proposedStart =
    quotation.proposedStartDate !== null
      ? formatDate(quotation.proposedStartDate)
      : null;

  return (
    <div className="container">
      {/* -- Header -- */}
      <header className={styles.header}>
        <div className={styles.headerRow}>
          <h1 className={styles.title}>{quotation.refNumber}</h1>
          <span
            className={`${styles.status} ${statusClass(quotation.status)}`}
          >
            {STATUS_LABELS[quotation.status]}
          </span>
        </div>
        {quotation.createdAt && (
          <p className={styles.subtitle}>
            Sent{' '}
            <LocalTime
              iso={quotation.createdAt}
              locale="en-GB"
              options={{ day: 'numeric', month: 'short', year: 'numeric' }}
            />
          </p>
        )}
      </header>

      {/* -- Facts card -- */}
      <section className={styles.card} aria-label="Quotation summary">
        <dl className={styles.facts}>
          <div className={styles.fact}>
            <dt className={styles.factLabel}>Amount</dt>
            <dd className={styles.factValue}>
              {formatMoney(quotation.amount)}
            </dd>
          </div>
          <div className={styles.fact}>
            <dt className={styles.factLabel}>Estimated duration</dt>
            <dd className={styles.factValue}>
              {quotation.estimatedDuration !== null
                ? formatDuration(quotation.estimatedDuration)
                : 'Not specified'}
            </dd>
          </div>
          <div className={styles.fact}>
            <dt className={styles.factLabel}>Proposed start</dt>
            <dd className={styles.factValue}>
              {proposedStart ?? 'Flexible'}
            </dd>
          </div>
          <div className={styles.fact}>
            <dt className={styles.factLabel}>Valid until</dt>
            <dd className={styles.factValue}>
              {validUntil !== '' ? validUntil : '--'}
            </dd>
          </div>
        </dl>
      </section>

      {/* -- Message -- */}
      {quotation.message.trim() !== '' && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Message</h2>
          <p className={styles.message}>{quotation.message}</p>
        </section>
      )}

      {/*
        -- Attachments --
        Self-hiding: renders nothing when the list is empty or every
        id fails to resolve to a URL. No outer guard needed.
      */}
      <AttachmentGrid
        attachmentPublicIds={quotation.attachmentPublicIds}
      />

      {/* -- Inclusions -- */}
      {quotation.inclusions.length > 0 && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Inclusions</h2>
          <ul className={styles.bullets}>
            {quotation.inclusions.map((item, i) => (
              <li key={i} className={styles.bulletItem}>
                {item}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* -- Exclusions -- */}
      {quotation.exclusions.length > 0 && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Exclusions</h2>
          <ul className={styles.bullets}>
            {quotation.exclusions.map((item, i) => (
              <li key={i} className={styles.bulletItem}>
                {item}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* -- Back -- */}
      <div className={styles.backWrap}>
        <a href="/provider/quotations" className={styles.backLink}>
          &larr; Back to quotations
        </a>
      </div>
    </div>
  );
}