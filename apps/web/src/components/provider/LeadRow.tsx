/**
 * @businessplus/web - provider lead row
 *
 * One row in a provider's leads list. Presentational only -- no
 * state, no hooks, no data fetching. Takes a `ProviderLeadView` and
 * renders the six-column grid shared by:
 *
 *   - /provider (dashboard, "Recent Leads" preview)
 *   - /provider/leads (full list with tabs and pagination)
 *
 * ---------------------------------------------------------------------
 * SIX COLUMNS NOW, NOT FIVE
 * ---------------------------------------------------------------------
 *
 *   [ref | service | meta | received | state | View]
 *
 *   A "received at" column was added between `meta` (location) and
 *   the state pill so a provider scanning the list knows immediately
 *   which leads are fresh and which are aging. The two context
 *   columns (location + timestamp) now sit together, and the state
 *   pill + View button close the row.
 *
 *   On mobile the layout reflows the same way as before -- the four
 *   content columns stack vertically, the View button stays flush
 *   right.
 *
 * ---------------------------------------------------------------------
 * TIMESTAMP -- ABSOLUTE, NOT RELATIVE
 * ---------------------------------------------------------------------
 *
 *   `formatDateTime(lead.assignedAt)` renders "24 Sep 2026 @ 7:11 PM",
 *   never "5m ago". Rationale in `lib/format.ts`: for a services
 *   marketplace, the provider makes time-sensitive decisions against
 *   this value. "5m ago" tells them it's recent; the exact moment
 *   tells them whether it's still worth responding to.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT, NO DIRECTIVE
 * ---------------------------------------------------------------------
 *
 *   No `'use client'`. No hooks. No interactivity beyond two plain
 *   `<a>` links -- one on the row body, one on the "View" button.
 *
 * ---------------------------------------------------------------------
 * RENDERS AN `<li>`, NOT A `<ul>`
 * ---------------------------------------------------------------------
 *
 *   Same container contract as `JobRow`. The caller owns the `<ul>`
 *   and its list-level layout.
 *
 * ---------------------------------------------------------------------
 * LEAD STATE -- NINE STATES COLLAPSED INTO SEVEN COLOUR GROUPS
 * ---------------------------------------------------------------------
 *
 *   assigned, notified       -> "New"         (blue)
 *   viewed                   -> "Viewed"      (grey)
 *   quoted                   -> "Quoted"      (blue)
 *   shortlisted              -> "Shortlisted" (amber)
 *   won                      -> "Won"         (green)
 *   lost                     -> "Lost"        (red)
 *   expired, declined        -> "Expired"/"Declined" (grey)
 *
 *   The `switch` is exhaustive over the union -- a future state
 *   addition forces a compile error here, not a runtime surprise.
 */

import type { ProviderLeadView } from '@businessplus/shared-types';

import { formatDateTime } from '../../lib/format';

import styles from './LeadRow.module.css';

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

interface LeadRowProps {
  readonly lead: ProviderLeadView;
}

export function LeadRow({ lead }: LeadRowProps) {
  const detailHref = `/provider/leads/${encodeURIComponent(lead.leadAssignmentId)}`;
  const receivedAt = formatDateTime(lead.assignedAt);

  return (
    <li className={styles.row}>
      <span className={styles.ref}>{lead.refNumber}</span>
      <span className={styles.service}>{lead.serviceName}</span>
      <span className={styles.meta}>{formatLeadLocation(lead)}</span>
      {receivedAt !== '' && (
        <span className={styles.received}>{receivedAt}</span>
      )}
      <LeadStatePill state={lead.state} />
      <a href={detailHref} className={styles.action}>
        View
      </a>
    </li>
  );
}

// -----------------------------------------------------------------------------
// Lead state pill
// -----------------------------------------------------------------------------

interface LeadStatePillProps {
  readonly state: ProviderLeadView['state'];
}

export function LeadStatePill({ state }: LeadStatePillProps) {
  const label = stateLabel(state);
  const className = stateClass(state);

  return (
    <span className={`${styles.state} ${className}`}>{label}</span>
  );
}

// -----------------------------------------------------------------------------
// Private helpers
// -----------------------------------------------------------------------------

/**
 * Human-readable label for the lead lifecycle state.
 */
function stateLabel(state: ProviderLeadView['state']): string {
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

/**
 * CSS-module class for the state pill. Every branch returns a class
 * from this module's stylesheet -- the `?? ''` guard defends against
 * Next.js 16's Turbopack CSS-module type generation lag.
 */
function stateClass(state: ProviderLeadView['state']): string {
  switch (state) {
    case 'assigned':
    case 'notified':
      return styles.stateNew ?? '';
    case 'viewed':
      return styles.stateViewed ?? '';
    case 'quoted':
      return styles.stateQuoted ?? '';
    case 'shortlisted':
      return styles.stateShortlisted ?? '';
    case 'won':
      return styles.stateWon ?? '';
    case 'lost':
      return styles.stateLost ?? '';
    case 'expired':
      return styles.stateExpired ?? '';
    case 'declined':
      return styles.stateDeclined ?? '';
  }
}

/**
 * Format the lead location for the row's meta column. Prefers the
 * area name when available (masked-tier safe), falls back to the
 * city. Distance is appended as `. Nm` or `. N.Nkm`.
 */
function formatLeadLocation(lead: ProviderLeadView): string {
  const place = lead.address.area ?? lead.address.cityName;
  return `${place} . ${formatDistance(lead.address.distanceMeters)}`;
}

/**
 * Format a distance in meters into a human string. Under 1 km uses
 * meters, above uses one decimal of km.
 */
function formatDistance(meters: number): string {
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  return `${(meters / 1000).toFixed(1)} km`;
}