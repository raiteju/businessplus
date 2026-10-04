/**
 * @businessplus/web - customer dashboard (My Jobs)
 *
 * Renders `/dashboard` -- the customer's home base after signing in.
 * Three KPI cards summarize the account, and the "My Jobs" section
 * lists the ten most recent quote requests.
 *
 * ---------------------------------------------------------------------
 * ROLE GATE
 * ---------------------------------------------------------------------
 *
 *   This page is the CUSTOMER dashboard. A provider who lands here
 *   (via the logo, a stale bookmark, or a role-unaware redirect)
 *   should be bounced to `/provider`, where their actual work lives.
 *
 *   The gate runs after `requireSession()` (which handles the
 *   signed-out case by redirecting to `/login`) and after
 *   `getCurrentUser()` (which returns `null` when the profile fetch
 *   fails).
 *
 *   Provider role is the only case handled here. Admin does not have
 *   a landing page yet (Phase 13c) -- admins fall through to the
 *   customer dashboard, which is a documented temporary behavior.
 *
 * ---------------------------------------------------------------------
 * SCOPE OF THIS SLICE
 * ---------------------------------------------------------------------
 *
 *   In:
 *     - Auth gate via `requireSession()`
 *     - Role gate via `getCurrentUser().role`
 *     - Welcome header with the user's first name
 *     - Three KPI cards (Jobs Posted, Quotation Received,
 *       Jobs Completed)
 *     - "My Jobs" table of the ten most recent quote requests
 *     - "See all Jobs" link into the paginated list page
 *     - Empty state when the customer has no quote requests
 *
 *   Out (deliberately, deferred to a later slice):
 *     - The "Quotations" section from the design mockup. There is no
 *       top-level customer quotations list endpoint.
 *     - Pagination UI. This page renders the first page only; the
 *       full list lives at `/dashboard/jobs`.
 *
 * ---------------------------------------------------------------------
 * WHY THE KPI FETCH USES A LARGE PAGE SIZE
 * ---------------------------------------------------------------------
 *
 *   Two of the three KPIs need aggregate counts that no API endpoint
 *   provides:
 *
 *     - "Jobs Posted"      = total quote requests -> `totalItems`
 *                             from any page.
 *     - "Quotation Received" = sum of every item's `totalQuotationCount`
 *                             across every quote request.
 *     - "Jobs Completed"   = total quote requests with
 *                             `status: 'completed'`.
 *
 *   Without a `/quote-requests/stats` endpoint, the only way to
 *   compute the middle KPI is to read the items. `KPI_PAGE_SIZE` is
 *   set to 100 -- well above any single customer's request count at
 *   launch, with a documented ceiling.
 *
 * ---------------------------------------------------------------------
 * GREETING -- SERVER-COMPUTED, NO HYDRATION RISK
 * ---------------------------------------------------------------------
 *
 *   The "Good Morning / Afternoon / Evening" phrase is computed from
 *   the server's local time. No client components in the greeting
 *   subtree, so no hydration mismatch.
 *
 * ---------------------------------------------------------------------
 * JOBROW IS A SHARED COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The row markup is a shared component
 *   (`components/dashboard/JobRow.tsx`) -- the same one used by the
 *   `/dashboard/jobs` list page. See that component's header for the
 *   extraction rationale.
 *
 * ---------------------------------------------------------------------
 * WHY THE PARTNER CTA READS HOMEPAGE CONFIG (PUBLIC VARIANT)
 * ---------------------------------------------------------------------
 *
 *   `PartnerCTA` was made config-driven in v36 -- its three strings
 *   (heading, subtitle, ctaLabel) come from the `HomepageConfig`
 *   singleton rather than living as defaults inside the component.
 *   The homepage passed the strings; the three non-homepage
 *   consumers (this page, `/cart`, `/services/[slug]`) did not, and
 *   the typecheck failed when the props became required.
 *
 *   The fix matches the homepage's own pattern -- one shared source
 *   of truth read at page level and passed down. The alternative --
 *   optional props with component-level defaults -- was rejected: it
 *   reintroduces the exact divergence the v36 slice set out to
 *   eliminate.
 *
 *   THE PUBLIC FETCHER IS REQUIRED HERE even though this page is
 *   behind `requireSession()`. The visitor is signed in, but a
 *   signed-in CUSTOMER is not an admin -- the admin fetcher
 *   (`fetchHomepageConfig`) hits `/admin/homepage-config`, which is
 *   behind `authenticate + authorize('admin')`, and would return
 *   403 for a customer. This page calls `fetchHomepageConfigPublic()`,
 *   which hits the public `/homepage-config` endpoint.
 *
 *   The config fetch joins the existing `Promise.all` block. The
 *   role gate runs first and `redirect()` throws, so providers never
 *   reach the fetch. Customers and admins do -- and the config is
 *   city-independent, so it costs one promise slot, not one extra
 *   round trip on the critical path.
 *
 *   Same pattern as the homepage, `/cart`, and `/services/[slug]`.
 *   See `lib/homepage-config.ts` "WHY TWO FETCHERS" for the full
 *   reasoning.
 */

import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { redirect } from 'next/navigation';

import type { QuoteRequestSummary } from '@businessplus/shared-types';

import { JobRow } from '../../../../components/dashboard/JobRow';
import { PartnerCTA } from '../../../../components/marketing/PartnerCTA';
import { getCurrentUser } from '../../../../lib/auth';
import { fetchHomepageConfigPublic } from '../../../../lib/homepage-config';
import { fetchQuoteRequests } from '../../../../lib/quote-request';
import { requireSession } from '../../../../lib/session';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'My Jobs',
  description:
    'View your posted quote requests, received quotations, and ' +
    'completed jobs.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Number of rows the "My Jobs" table shows. Matches the design
 * mockup; the full list lives at `/dashboard/jobs`.
 */
const VISIBLE_JOBS_LIMIT = 10;

/**
 * Page size used for the KPI computation. See "WHY THE KPI FETCH
 * USES A LARGE PAGE SIZE" in the file header.
 */
const KPI_PAGE_SIZE = 100;

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function DashboardPage() {
  // Auth gate. Redirects to /login when either cookie is missing.
  await requireSession();

  // Role gate. Providers get bounced to their own dashboard -- this
  // page is CUSTOMER-only chrome and content. See "ROLE GATE" in the
  // file header.
  //
  // `getCurrentUser` is React.cache-wrapped, so the call here and the
  // parallel-read call below are the same fetch.
  const user = await getCurrentUser();
  if (user !== null && user.role === 'provider') {
    redirect('/provider');
  }

  // Parallel reads. `getCurrentUser` above is a cache hit here.
  // `fetchHomepageConfigPublic` feeds the PartnerCTA at the bottom of
  // the page -- the PUBLIC variant is required here even though the
  // visitor is signed in (a customer is not an admin). See "WHY THE
  // PARTNER CTA READS HOMEPAGE CONFIG (PUBLIC VARIANT)" in the file
  // header.
  const [allRequests, completedRequests, homepageConfig] = await Promise.all([
    fetchQuoteRequests({ pageSize: KPI_PAGE_SIZE }),
    fetchQuoteRequests({ status: 'completed', pageSize: 1 }),
    fetchHomepageConfigPublic(),
  ]);

  // KPI values.
  const jobsPosted = allRequests?.totalItems ?? 0;
  const quotationsReceived =
    allRequests?.items.reduce(
      (sum, item) => sum + item.totalQuotationCount,
      0,
    ) ?? 0;
  const jobsCompleted = completedRequests?.totalItems ?? 0;

  // Visible slice from the KPI page.
  const visibleJobs: readonly QuoteRequestSummary[] =
    allRequests?.items.slice(0, VISIBLE_JOBS_LIMIT) ?? [];

  const firstName = extractFirstName(user?.name);
  const greeting = greetingForHour(new Date().getHours());

  return (
    <div className="container">
      {/* -- Welcome header -- */}
      <header className={styles.header}>
        <h1 className={styles.greeting}>
          Welcome! {greeting}{' '}
          <span className={styles.greetingName}>{firstName}</span>,
        </h1>
        <p className={styles.subtitle}>Here is your Profile Summary</p>
      </header>

      {/* -- KPI cards -- */}
      <section className={styles.kpiGrid} aria-label="Profile summary">
        <KpiCard
          value={jobsPosted}
          label="Jobs Posted"
          icon={<EyeIcon />}
        />
        <KpiCard
          value={quotationsReceived}
          label="Quotation Received"
          icon={<PeopleIcon />}
        />
        <KpiCard
          value={jobsCompleted}
          label="Jobs Completed"
          icon={<BadgeIcon />}
        />
      </section>

      {/* -- My Jobs -- */}
      <section
        className={styles.jobsSection}
        aria-labelledby="my-jobs-heading"
      >
        <header className={styles.sectionHeader}>
          <h2 id="my-jobs-heading" className={styles.sectionTitle}>
            My Jobs
          </h2>
          <a href="/dashboard/jobs" className={styles.seeAllLink}>
            See all Jobs <span aria-hidden="true">-&gt;</span>
          </a>
        </header>

        {visibleJobs.length === 0 ? (
          <EmptyJobs />
        ) : (
          <ul className={styles.jobList}>
            {visibleJobs.map((job) => (
              <JobRow key={job.id} job={job} />
            ))}
          </ul>
        )}
      </section>

      {/* -- Partner CTA -- config-driven strings from the singleton -- */}
      <PartnerCTA
        heading={homepageConfig.partnerCtaHeading}
        subtitle={homepageConfig.partnerCtaSubtitle}
        ctaLabel={homepageConfig.partnerCtaCtaLabel}
      />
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
  readonly value: number;
  readonly label: string;
  readonly icon: ReactNode;
}) {
  return (
    <div className={styles.kpiCard}>
      <div className={styles.kpiText}>
        <span className={styles.kpiValue}>
          {value.toLocaleString('en-US')}
        </span>
        <span className={styles.kpiLabel}>{label}</span>
      </div>
      <span className={styles.kpiIcon} aria-hidden="true">
        {icon}
      </span>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Empty state
// -----------------------------------------------------------------------------

function EmptyJobs() {
  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyTitle}>No jobs yet</p>
      <p className={styles.emptyBody}>
        Browse services and submit a quote request to see it here.
      </p>
      <a href="/catalog" className={styles.emptyCta}>
        Browse services
      </a>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

function EyeIcon() {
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
      <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function PeopleIcon() {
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
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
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

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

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

function greetingForHour(hour: number): string {
  if (hour < 12) {
    return 'Good Morning';
  }
  if (hour < 18) {
    return 'Good Afternoon';
  }
  return 'Good Evening';
}