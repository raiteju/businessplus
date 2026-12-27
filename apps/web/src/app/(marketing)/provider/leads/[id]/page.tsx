/**
 * @businessplus/web - provider lead detail
 *
 * Renders `/provider/leads/[id]` -- the full view of a single lead
 * plus the response area (either the quotation form, a summary of an
 * already-submitted quotation, or a status message explaining why the
 * provider cannot respond).
 *
 * ---------------------------------------------------------------------
 * WHAT THE PROVIDER SEES
 * ---------------------------------------------------------------------
 *
 *   Left / top -- the lead itself:
 *     - Ref number, service name, category
 *     - Customer's masked address (per tier)
 *     - Form data the customer submitted (service-specific answers)
 *     - Customer note (if the tier reveals it)
 *     - Attachments (thumbnails; hidden for the inactive tier)
 *     - Distance and expiry
 *     - Current state pill
 *
 *   Right / bottom -- the response area. One of four renders:
 *
 *     1. CAN RESPOND + state is assigned/notified/viewed
 *        -> `<QuotationForm />` (Client Component)
 *
 *     2. ALREADY QUOTED (state = quoted, shortlisted, won, or lost)
 *        -> A summary card linking to `/provider/quotations` with the
 *           submitted quotation's refNumber
 *
 *     3. EXPIRED / DECLINED
 *        -> A status card explaining the terminal state
 *
 *     4. CANNOT RESPOND (tier gate)
 *        -> A banner using `lead.cannotRespondReason`
 *
 *   The four cases are driven by `lead.state` and `lead.canRespond`.
 *
 * ---------------------------------------------------------------------
 * CURRENCY DERIVATION
 * ---------------------------------------------------------------------
 *
 *   `QuotationForm` needs an ISO 4217 currency code (AED / USD / NPR)
 *   to prefix the amount input. The lead does not carry it: the wire
 *   shape exposes `address.cityName` (a display string) but not the
 *   currency code, and no lookup from city name to currency exists in
 *   the Web app.
 *
 *   Where the code comes from: the provider's own profile + the geo
 *   city list.
 *
 *     1. `fetchProviderProfile()` -> `profile.cityId`
 *     2. `fetchAllCitiesGrouped()` -> find the group whose `cities`
 *        contains a city with that `id`
 *     3. Group's `country.currency` is the ISO code
 *
 *   Why this equals the customer's QR currency: the matching engine
 *   filters candidates on `profile.cityId === qr.cityId`, so a
 *   provider only ever receives leads whose QR is in their own city.
 *   Same city -> same country -> same currency. The derivation is
 *   correct by construction.
 *
 *   Fallback: if the profile or the city lookup fails, the form gets
 *   `'AED'` as a placeholder. The API derives the real currency
 *   server-side from the QR, so an incorrect display prefix does not
 *   affect the actual submission -- only the visual hint. Failure
 *   here means the page is degraded, not broken.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   No `'use client'` at the page level. Only the form is a Client
 *   Component.
 *
 * ---------------------------------------------------------------------
 * 404 SEMANTICS
 * ---------------------------------------------------------------------
 *
 *   `fetchProviderLead(id)` returns `null` for both 401 (signed out)
 *   and 404 (missing or not owned by the caller). The layout gates
 *   401, so a `null` after that gate means missing-or-not-owned.
 *
 *   Call `notFound()` for that case -- a foreign lead id must not
 *   reveal its existence. Same posture as the customer job detail.
 *
 * ---------------------------------------------------------------------
 * STATE PILL -- RECORD LOOKUP, NOT A SWITCH
 * ---------------------------------------------------------------------
 *
 *   Same defensive pattern as `LeadRow`: a `Record<LeadState, string>`
 *   with `?? ''` fallbacks, built once at module scope. Turbopack's
 *   CSS-module type generator occasionally lags a newly-added class;
 *   the `?? ''` fallback renders unstyled rather than blocking the
 *   build.
 */

import type { Metadata } from 'next';

import { notFound, redirect } from 'next/navigation';

import type {
  City,
  LeadState,
  ProviderLeadView,
} from '@businessplus/shared-types';

import { DeclineLeadButton } from '../../../../../components/provider/DeclineLeadButton';
import { QuotationForm } from '../../../../../components/provider/QuotationForm';
import { AttachmentGrid } from '../../../../../components/shared/AttachmentGrid';
import { LocalTime } from '../../../../../components/shared/LocalTime';
import { getCurrentUser } from '../../../../../lib/auth';
import { fetchAllCitiesGrouped } from '../../../../../lib/geo';
import {
  fetchProviderLead,
  fetchProviderProfile,
} from '../../../../../lib/provider';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Lead Detail',
  description: 'Review a customer request and submit your quotation.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Fallback currency code when derivation fails. See "CURRENCY
 * DERIVATION" in the file header. The API derives the real currency
 * server-side, so this only affects the display prefix.
 */
const FALLBACK_CURRENCY = 'AED';

// -----------------------------------------------------------------------------
// State pill class map
// -----------------------------------------------------------------------------

const STATE_PILL_CLASS: Record<LeadState, string> = {
  assigned: styles.statePillNew ?? '',
  notified: styles.statePillNew ?? '',
  viewed: styles.statePillViewed ?? '',
  quoted: styles.statePillQuoted ?? '',
  shortlisted: styles.statePillShortlisted ?? '',
  won: styles.statePillWon ?? '',
  lost: styles.statePillLost ?? '',
  expired: styles.statePillExpired ?? '',
  declined: styles.statePillDeclined ?? '',
};

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface LeadDetailPageProps {
  readonly params: Promise<{ readonly id: string }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function LeadDetailPage({
  params,
}: LeadDetailPageProps) {
  const user = await getCurrentUser();
  if (user === null || user.role !== 'provider') {
    redirect('/');
  }

  const { id } = await params;

  // Three parallel reads: the lead itself, the provider's profile
  // (for cityId), and the geo city list (to derive the currency).
  // See "CURRENCY DERIVATION" in the file header.
  const [lead, profile, cityGroups] = await Promise.all([
    fetchProviderLead(id),
    fetchProviderProfile(),
    fetchAllCitiesGrouped(),
  ]);

  if (lead === null) {
    notFound();
  }

  const currency = deriveCurrency(profile?.cityId ?? null, cityGroups);

  return (
    <div className="container">
      {/* -- Breadcrumb -- */}
      <nav className={styles.breadcrumb} aria-label="Breadcrumb">
        <a href="/provider" className={styles.breadcrumbLink}>
          Dashboard
        </a>
        <span aria-hidden="true" className={styles.breadcrumbSep}>
          /
        </span>
        <a href="/provider/leads" className={styles.breadcrumbLink}>
          Leads
        </a>
        <span aria-hidden="true" className={styles.breadcrumbSep}>
          /
        </span>
        <span className={styles.breadcrumbCurrent}>{lead.refNumber}</span>
      </nav>

      {/* -- Header -- */}
      <header className={styles.header}>
        <div className={styles.headerMain}>
          <h1 className={styles.title}>{lead.serviceName}</h1>
          <StatePill state={lead.state} />
        </div>
        <p className={styles.subtitle}>
          <span className={styles.subtitleRef}>{lead.refNumber}</span>
          {' - '}
          {lead.categoryName}
          {' - '}
          {formatDistance(lead.address.distanceMeters)} away
        </p>
      </header>

      {/* -- Two-column layout -- */}
      <div className={styles.layout}>
        {/* -- Left: the lead -- */}
        <section className={styles.leadCard} aria-labelledby="lead-heading">
          <h2 id="lead-heading" className={styles.leadHeading}>
            Customer request
          </h2>

          {lead.customerContact !== null ? (
            <div className={`${styles.leadField} ${styles.contactBox}`}>
              <span className={styles.leadFieldLabel}>Customer contact</span>
              <span className={styles.contactName}>
                {lead.customerContact.name}
              </span>
              {lead.customerContact.phone !== null && (
                <a
                  href={`tel:${lead.customerContact.phone}`}
                  className={styles.contactLink}
                >
                  {lead.customerContact.phone}
                </a>
              )}
              <a
                href={`mailto:${lead.customerContact.email}`}
                className={styles.contactLink}
              >
                {lead.customerContact.email}
              </a>
            </div>
          ) : (
            <p className={styles.contactUpsell}>
              Customer phone and email are shown on paid plans.{' '}
              <a href="/provider/subscription" className={styles.contactLink}>
                See plans
              </a>
            </p>
          )}

          <div className={styles.leadField}>
            <span className={styles.leadFieldLabel}>Location</span>
            <span className={styles.leadFieldValue}>
              {formatAddress(lead)}
            </span>
          </div>

          {Object.keys(lead.formData).length > 0 && (
            <div className={styles.leadField}>
              <span className={styles.leadFieldLabel}>Details</span>
              <ul className={styles.formDataList}>
                {Object.entries(lead.formData).map(([key, value]) => (
                  <li key={key} className={styles.formDataItem}>
                    <span className={styles.formDataKey}>{key}</span>
                    <span className={styles.formDataValue}>
                      {formatFormValue(value)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {lead.customerNote !== null &&
            lead.customerNote.trim().length > 0 && (
              <div className={styles.leadField}>
                <span className={styles.leadFieldLabel}>
                  Customer note
                </span>
                <p className={styles.leadFieldValue}>
                  {lead.customerNote}
                </p>
              </div>
            )}

          {lead.attachmentCount > 0 && (
            <div className={styles.leadField}>
              {/* AttachmentGrid renders its own "Attachments (n)" heading. */}
              {lead.attachmentPublicIds.length > 0 ? (
                <AttachmentGrid
                  attachmentPublicIds={lead.attachmentPublicIds}
                />
              ) : (
                <>
                  <span className={styles.leadFieldLabel}>Attachments</span>
                  <span className={styles.leadFieldValue}>
                    {lead.attachmentCount}{' '}
                    {lead.attachmentCount === 1 ? 'file' : 'files'} attached
                    {' '}- upgrade your plan to view them
                  </span>
                </>
              )}
            </div>
          )}

          <div className={styles.leadField}>
            <span className={styles.leadFieldLabel}>Expires</span>
            <span className={styles.leadFieldValue}>
              <LocalTime iso={lead.expiresAt} options={SHORT_DATE_FORMAT} />
            </span>
          </div>
        </section>

        {/* -- Right: the response area -- */}
        <section
          className={styles.responseCard}
          aria-labelledby="response-heading"
        >
          <h2 id="response-heading" className={styles.responseHeading}>
            Your response
          </h2>
          <ResponseArea lead={lead} currency={currency} />
        </section>
      </div>

      {/* -- Back link -- */}
      <div className={styles.backWrap}>
        <a href="/provider/leads" className={styles.backLink}>
          &larr; Back to leads
        </a>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Response area -- three branches
//
// See "WHAT THE PROVIDER SEES" in the file header for the decision
// tree. Extracted so the page body stays readable.
// -----------------------------------------------------------------------------

function ResponseArea({
  lead,
  currency,
}: {
  readonly lead: ProviderLeadView;
  readonly currency: string;
}) {
  // Branch 1: already in a post-quote state.
  if (
    lead.state === 'quoted' ||
    lead.state === 'shortlisted' ||
    lead.state === 'won' ||
    lead.state === 'lost'
  ) {
    return (
      <div className={styles.noticeSuccess}>
        <p className={styles.noticeTitle}>
          {lead.state === 'won'
            ? 'You won this job'
            : lead.state === 'lost'
              ? 'This job was awarded to another provider'
              : 'You have submitted a quotation for this lead'}
        </p>
        <p className={styles.noticeBody}>
          View it on your quotations page to see its current status.
        </p>
        <a href="/provider/quotations" className={styles.noticeCta}>
          Go to quotations
        </a>
      </div>
    );
  }

  // Branch 2a: the provider declined it (from the web or the app).
  if (lead.state === 'declined') {
    return (
      <div className={styles.noticeWarning}>
        <p className={styles.noticeTitle}>You declined this lead</p>
        <p className={styles.noticeBody}>
          It is closed for you. No quotation can be sent for it.
        </p>
      </div>
    );
  }

  // Branch 2: cannot respond (tier gate, expired, or already terminal).
  if (!lead.canRespond) {
    return (
      <div className={styles.noticeWarning}>
        <p className={styles.noticeTitle}>Cannot respond</p>
        <p className={styles.noticeBody}>
          {lead.cannotRespondReason ??
            'This lead is not currently open for response.'}
        </p>
      </div>
    );
  }

  // Branch 3: the happy path -- quotation form, with the option to decline.
  return (
    <>
      <QuotationForm lead={lead} currency={currency} />
      <DeclineLeadButton leadId={lead.leadAssignmentId} />
    </>
  );
}

// -----------------------------------------------------------------------------
// State pill
// -----------------------------------------------------------------------------

function StatePill({ state }: { readonly state: LeadState }) {
  const label = stateLabel(state);
  const className = STATE_PILL_CLASS[state];

  return (
    <span
      className={`${styles.statePill} ${className}`}
      aria-label={`Lead state: ${label}`}
    >
      {label}
    </span>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Derive the ISO 4217 currency code from the provider's city. See
 * "CURRENCY DERIVATION" in the file header for the full chain and
 * rationale.
 *
 * Returns `FALLBACK_CURRENCY` when either the provider's cityId is
 * missing or the city is not present in the grouped list -- both are
 * rare. The fallback affects only the display prefix; the API
 * derives the authoritative currency from the QR.
 */
function deriveCurrency(
  cityId: string | null,
  groups: readonly { readonly country: { readonly currency: string }; readonly cities: readonly City[] }[],
): string {
  if (cityId === null) {
    return FALLBACK_CURRENCY;
  }
  for (const group of groups) {
    for (const city of group.cities) {
      if (city.id === cityId) {
        return group.country.currency;
      }
    }
  }
  return FALLBACK_CURRENCY;
}

/**
 * Compose a display address from the (possibly masked) address view.
 */
function formatAddress(lead: ProviderLeadView): string {
  const parts: string[] = [];
  if (lead.address.streetAddress !== null) {
    parts.push(lead.address.streetAddress);
  }
  if (lead.address.buildingName !== null) {
    parts.push(lead.address.buildingName);
  }
  if (lead.address.aptNo !== null) {
    parts.push(`Apt ${lead.address.aptNo}`);
  }
  if (lead.address.area !== null) {
    parts.push(lead.address.area);
  }
  parts.push(lead.address.cityName);
  return parts.join(', ');
}

/**
 * Format a distance in meters into a human string.
 */
function formatDistance(meters: number): string {
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  return `${(meters / 1000).toFixed(1)} km`;
}

/**
 * Render one `formData` value. Strings render as-is; arrays join with
 * commas.
 */
function formatFormValue(
  value: string | readonly string[],
): string {
  if (Array.isArray(value)) {
    return value.join(', ');
  }
  return String(value);
}

/**
 * `Mar 15, 2026` from an ISO string.
 */
const SHORT_DATE_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
};

function stateLabel(state: LeadState): string {
  switch (state) {
    case 'assigned':
      return 'New';
    case 'notified':
      return 'Notified';
    case 'viewed':
      return 'Viewed';
    case 'quoted':
      return 'Quoted';
    case 'shortlisted':
      return 'Shortlisted';
    case 'won':
      return 'Won';
    case 'lost':
      return 'Lost';
    case 'expired':
      return 'Expired';
    case 'declined':
      return 'Declined';
  }
}