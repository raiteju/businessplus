/**
 * @businessplus/web - provider dashboard
 *
 * Renders `/provider` -- the provider's home base after signing in.
 * Four KPI cards summarize the practice; the "Recent Leads" section
 * previews the five newest assignments. Reached from the header's
 * "My Leads" primary action and from direct navigation.
 *
 * ---------------------------------------------------------------------
 * SCOPE OF THIS SLICE
 * ---------------------------------------------------------------------
 *
 *   In:
 *     - Welcome header with the provider's first name + status pill
 *     - Four KPI cards: Leads Received / Quotations Sent / Jobs
 *       Completed / Rating
 *     - "Recent Leads" section showing the five newest leads
 *     - Empty state when the provider has no leads yet
 *     - Tier banner if the provider is not on `full` tier
 *
 *   Out (deliberately):
 *     - Full leads list -- that lives at `/provider/leads`.
 *     - Charts / trend lines -- no historical snapshots exist yet.
 *     - Payout / earnings -- no earnings model until `platformMode`
 *       flips to `monetized`.
 *
 * ---------------------------------------------------------------------
 * AUTH -- TRUST THE LAYOUT, BUT NARROW LOCALLY
 * ---------------------------------------------------------------------
 *
 *   `provider/layout.tsx` already gated this page on role. But
 *   TypeScript doesn't know that -- it can't follow the layout's
 *   `redirect()` through to this file. So we re-fetch the user and
 *   re-check.
 *
 *   The re-fetch is free: `getCurrentUser` is React.cache-wrapped,
 *   so the second call in the request tree is a synchronous cache
 *   hit. No extra `/auth/me` round-trip.
 *
 * ---------------------------------------------------------------------
 * KPI VALUES -- WHERE EACH COMES FROM
 * ---------------------------------------------------------------------
 *
 *   Leads Received     -- `leadsPage.totalItems`. The paginated
 *                         envelope's count, not `.items.length`.
 *   Quotations Sent    -- `quotationsPage.totalItems`. Fetched with
 *                         `pageSize: 1` since we only need the count.
 *   Jobs Completed     -- `profile.completedJobs`.
 *   Rating             -- `profile.rating` + `profile.ratingCount`.
 *
 * ---------------------------------------------------------------------
 * LEADROW IS A SHARED COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The row markup was previously inline. It was extracted to
 *   `components/provider/LeadRow.tsx` when the `/provider/leads` list
 *   page needed the same row. Same discipline as the customer-side
 *   `JobRow` extraction: presentational components are visual
 *   contracts, and duplicating them means design changes take two
 *   edits and drift.
 *
 *   The `<ul>` container (`.leadList` in this module) stays here
 *   because it holds list-level layout -- flex column, gap,
 *   list-reset. The row component owns its own internal grid.
 *
 * ---------------------------------------------------------------------
 * WHY A LARGE PAGE SIZE FOR THE LEADS KPI FETCH
 * ---------------------------------------------------------------------
 *
 *   The provider's total lead count is on `totalItems` regardless of
 *   page size, but the visible "Recent Leads" preview slices the same
 *   response. One fetch serves both the count and the preview,
 *   avoiding a redundant call for the same data.
 */

import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { redirect } from 'next/navigation';

import type {
  ProviderLeadView,
  ProviderStatus,
  SubscriptionTier,
} from '@businessplus/shared-types';

import { LeadRow } from '../../../components/provider/LeadRow';
import { getCurrentUser } from '../../../lib/auth';
import {
  fetchProviderLeads,
  fetchProviderProfile,
  fetchProviderQuotations,
} from '../../../lib/provider';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Provider Dashboard',
  description: 'Your leads, quotations, and completed jobs.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Page size for the KPI + preview fetch. See "WHY A LARGE PAGE SIZE"
 * in the file header.
 */
const KPI_PAGE_SIZE = 100;

/**
 * Number of leads shown in the "Recent Leads" preview. Five fits one
 * screen alongside the KPI cards and matches the design mockup's
 * density.
 */
const RECENT_LEADS_LIMIT = 5;

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function ProviderDashboardPage() {
  // Re-fetch the user (React.cache hit from the layout). Narrow the
  // role for TypeScript's benefit.
  const user = await getCurrentUser();
  if (user === null || user.role !== 'provider') {
    redirect('/');
  }

  // Parallel reads. See "KPI VALUES" in the file header.
  const [profile, leadsPage, quotationsPage] = await Promise.all([
    fetchProviderProfile(),
    fetchProviderLeads({ pageSize: KPI_PAGE_SIZE }),
    fetchProviderQuotations({ pageSize: 1 }),
  ]);

  // KPI values. Every fallback to 0 covers the "session dropped
  // between layout gate and this fetch" case.
  const leadsReceived = leadsPage?.totalItems ?? 0;
  const quotationsSent = quotationsPage?.totalItems ?? 0;
  const jobsCompleted = profile?.completedJobs ?? 0;
  const ratingValue = profile?.rating ?? 0;
  const ratingCount = profile?.ratingCount ?? 0;
  const status: ProviderStatus = profile?.status ?? 'active';
  const tier: SubscriptionTier = profile?.tier ?? 'full';

  // Preview slice from the same leads response.
  const recentLeads: readonly ProviderLeadView[] =
    leadsPage?.items.slice(0, RECENT_LEADS_LIMIT) ?? [];

  const firstName = extractFirstName(user.name);

  return (
    <div className="container">
      {/* -- Welcome header -- */}
      <header className={styles.header}>
        <div className={styles.headerMain}>
          <h1 className={styles.greeting}>
            Welcome back,{' '}
            <span className={styles.greetingName}>{firstName}</span>
          </h1>
          <StatusPill status={status} />
        </div>
        <p className={styles.subtitle}>
          Here is how your practice is doing on BusinessPlus.
        </p>
      </header>

      {/* -- Tier banner (only when not `full`) -- */}
      {tier !== 'full' && <TierBanner tier={tier} />}

      {/* -- KPI cards -- */}
      <section className={styles.kpiGrid} aria-label="Provider summary">
        <KpiCard
          value={leadsReceived}
          label="Leads Received"
          icon={<InboxIcon />}
        />
        <KpiCard
          value={quotationsSent}
          label="Quotations Sent"
          icon={<QuoteIcon />}
        />
        <KpiCard
          value={jobsCompleted}
          label="Jobs Completed"
          icon={<BadgeIcon />}
        />
        <KpiCard
          value={formatRating(ratingValue, ratingCount)}
          label="Rating"
          icon={<StarIcon />}
        />
      </section>

      {/* -- Recent leads -- */}
      <section
        className={styles.leadsSection}
        aria-labelledby="recent-leads-heading"
      >
        <header className={styles.sectionHeader}>
          <h2 id="recent-leads-heading" className={styles.sectionTitle}>
            Recent Leads
          </h2>
          <a href="/provider/leads" className={styles.seeAllLink}>
            See all leads <span aria-hidden="true">-&gt;</span>
          </a>
        </header>

        {recentLeads.length === 0 ? (
          <EmptyLeads />
        ) : (
          <ul className={styles.leadList}>
            {recentLeads.map((lead) => (
              <LeadRow key={lead.leadAssignmentId} lead={lead} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Tier banner
// -----------------------------------------------------------------------------

function TierBanner({ tier }: { readonly tier: SubscriptionTier }) {
  const message =
    tier === 'inactive'
      ? 'Your account is not active. You will not receive new leads until you activate a plan.'
      : 'You are on the limited plan. Some lead data may be masked and a response quota applies.';

  return (
    <div className={styles.tierBanner} role="status">
      <InfoIcon />
      <span>{message}</span>
    </div>
  );
}

// -----------------------------------------------------------------------------
// KPI card
// -----------------------------------------------------------------------------

function KpiCard({
  value,
  label,
  icon,
}: {
  readonly value: number | string;
  readonly label: string;
  readonly icon: ReactNode;
}) {
  const displayValue =
    typeof value === 'number' ? value.toLocaleString('en-US') : value;

  return (
    <div className={styles.kpiCard}>
      <div className={styles.kpiText}>
        <span className={styles.kpiValue}>{displayValue}</span>
        <span className={styles.kpiLabel}>{label}</span>
      </div>
      <span className={styles.kpiIcon} aria-hidden="true">
        {icon}
      </span>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Status pill (provider availability)
// -----------------------------------------------------------------------------

function StatusPill({ status }: { readonly status: ProviderStatus }) {
  const label = statusLabel(status);
  const className = statusClass(status);

  return (
    <span
      className={`${styles.statusPill} ${className}`}
      aria-label={`Account status: ${label}`}
    >
      {label}
    </span>
  );
}

// -----------------------------------------------------------------------------
// Empty state
// -----------------------------------------------------------------------------

function EmptyLeads() {
  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyTitle}>No leads yet</p>
      <p className={styles.emptyBody}>
        Leads are assigned by our matching engine when a customer in
        your service area requests what you offer. Keep your service
        list and location up to date to receive more matches.
      </p>
      <a href="/provider/profile" className={styles.emptyCta}>
        Update your profile
      </a>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

function InboxIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M22 12h-6l-2 3h-4l-2-3H2" />
      <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
    </svg>
  );
}

function QuoteIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="9" y1="13" x2="15" y2="13" />
      <line x1="9" y1="17" x2="15" y2="17" />
    </svg>
  );
}

function BadgeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="9" r="6" />
      <path d="M9 15l-1 6 4-2 4 2-1-6" />
    </svg>
  );
}

function StarIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
    </svg>
  );
}

function InfoIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={styles.infoIcon}
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="16" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12.01" y2="8" />
    </svg>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Extract the first whitespace-delimited token from a full name.
 * Falls back to the literal string "there" so the greeting always
 * reads grammatically when the profile has no name.
 */
function extractFirstName(fullName: string | undefined): string {
  if (fullName === undefined) {
    return 'there';
  }
  const trimmed = fullName.trim();
  if (trimmed.length === 0) {
    return 'there';
  }
  const [first] = trimmed.split(/\s+/);
  return first ?? trimmed;
}

/**
 * Format the rating KPI value. Zero reviews renders as "No rating"
 * rather than "0.0" -- "0.0" reads as a bad rating, "No rating" reads
 * as "not yet rated", which is what zero reviews means.
 */
function formatRating(rating: number, count: number): string {
  if (count === 0) {
    return 'No rating';
  }
  return rating.toFixed(1);
}

function statusLabel(status: ProviderStatus): string {
  switch (status) {
    case 'active':
      return 'Active';
    case 'paused':
      return 'Paused';
    case 'suspended':
      return 'Suspended';
  }
}

function statusClass(status: ProviderStatus): string {
  switch (status) {
    case 'active':
      return styles.statusPillActive ?? '';
    case 'paused':
      return styles.statusPillPaused ?? '';
    case 'suspended':
      return styles.statusPillSuspended ?? '';
  }
}