/**
 * @businessplus/web -- /admin dashboard
 *
 * The admin console's landing page. Shows three live KPIs about the
 * Content CMS (total pages, published, drafts) and a preview of the
 * five most recently edited pages, plus a "Coming soon" section that
 * names the admin sections still on the roadmap.
 *
 * ---------------------------------------------------------------------
 * WHY THIS REPLACES A REDIRECT
 * ---------------------------------------------------------------------
 *
 *   Earlier in this slice, `/admin` was a redirect to `/admin/pages`
 *   on the theory that the console had exactly one section and a
 *   landing page would just be a click tax. That was correct when it
 *   was written, and it stopped being correct the moment we shipped
 *   a sidebar with seven sections -- five of which are planned but
 *   not built.
 *
 *   The dashboard's job now is threefold:
 *
 *     1. Give the admin a one-glance read on the state of the
 *        Content CMS. Three KPIs answer the most common questions
 *        ("how many pages are live? how many drafts are sitting
 *        around?") without a click.
 *
 *     2. Show what changed recently. The five most-recently-edited
 *        pages are the ones the admin probably just worked on, and
 *        a click lands on the edit page.
 *
 *     3. Be HONEST about what is missing. The "Coming soon" list
 *        names every section that exists in the sidebar but not
 *        yet as a page. An admin sees the roadmap without clicking
 *        a dead link.
 *
 * ---------------------------------------------------------------------
 * WHY THREE PARALLEL FETCHES
 * ---------------------------------------------------------------------
 *
 *   We need four numbers:
 *
 *     - total pages     -- from an unfiltered fetch's `total` field
 *     - published       -- from a `status: 'published'` fetch's total
 *     - drafts          -- from a `status: 'draft'` fetch's total
 *     - the recent 5    -- the `pages` array from the unfiltered fetch
 *
 *   The unfiltered fetch (with pageSize 5) gives us two of them at
 *   once: `total` for the KPI, `pages` for the recent list. The
 *   other two are single-number fetches with `pageSize: 1` -- we
 *   only care about their `total` field.
 *
 *   `Promise.all` runs all three concurrently. Serial execution
 *   would cost ~3x the wall time on an already-rendered page; the
 *   parallel form is a trivial change with a real latency
 *   improvement.
 *
 * ---------------------------------------------------------------------
 * WHY THE KPIs ARE COMPUTED, NOT CACHED
 * ---------------------------------------------------------------------
 *
 *   The KPI numbers change every time an admin saves, publishes, or
 *   deletes a page. `fetchAdminPages` uses `cache: 'no-store'` (see
 *   `lib/admin-pages.ts`) so each dashboard render reflects the
 *   current state of the world.
 *
 *   This is deliberate and matches the "no caching for admin reads"
 *   rule from `lib/admin-pages.ts`. A stale KPI is worse than no
 *   KPI -- it lies to the operator about the state of the system.
 *
 * ---------------------------------------------------------------------
 * WHY NO SEARCH BOX IN THE HEADER
 * ---------------------------------------------------------------------
 *
 *   The TailAdmin reference has a search box in the top bar. We do
 *   not have a search endpoint on the backend -- there is no
 *   `GET /admin/pages?q=` filter. A search box that does nothing
 *   when you type in it is worse than no search box.
 *
 *   When the backend grows a search param, the top-bar search box
 *   becomes a one-file addition to the layout -- the search icon
 *   slot is already reserved by the layout's structure.
 *
 * ---------------------------------------------------------------------
 * WHY "COMING SOON" ITEMS ARE DUPLICATED FROM THE SIDEBAR
 * ---------------------------------------------------------------------
 *
 *   The sidebar already lists Users, Providers, Countries, Cities,
 *   Pricing, Moderation, and Platform Config as disabled items.
 *   The dashboard repeats them.
 *
 *   The duplication is intentional. The sidebar is NAVIGATION --
 *   "where can I go?" -- and the dashboard's "Coming soon" list is
 *   COMMUNICATION -- "what is the console going to do eventually?".
 *   They serve different questions.
 *
 *   When a section ships, both files get updated: the sidebar's
 *   `NavItem` gains its `href`, and this page removes the item from
 *   its "Coming soon" list. Two edits, both trivial.
 */

import type { Metadata } from 'next';

import { fetchAdminPages } from '../../../lib/admin-pages';

import styles from './page.module.css';

import type { PageSummary } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Dashboard - Admin',
  description: 'Platform overview for BusinessPlus administrators.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * How many recent pages the dashboard previews. Five is the same
 * number the notification bell dropdown uses -- the sweet spot
 * between "enough to glance" and "so many it needs its own
 * scrollbar".
 */
const RECENT_PAGES_LIMIT = 5;

/**
 * The list of admin sections that exist in the sidebar as "Soon"
 * items. Kept as a static array so adding a section is one entry,
 * and removing it (when the section ships) is one deletion.
 *
 * Ordering matches the sidebar's sections top-to-bottom, so an admin
 * who reads the sidebar then the dashboard sees the same sequence.
 */
const COMING_SOON = [
  {
    label: 'Users',
    description: 'Suspend accounts, change roles, reset passwords.',
  },
  {
    label: 'Providers',
    description: 'Approve verification, review submissions, manage tiers.',
  },
  {
    label: 'Countries',
    description: 'Add launch markets, toggle availability.',
  },
  {
    label: 'Cities',
    description: 'Manage coverage within each country.',
  },
  {
    label: 'Pricing',
    description: 'Edit credit packs and subscription tiers per country.',
  },
  {
    label: 'Moderation',
    description: 'Resolve flagged reviews and content reports.',
  },
  {
    label: 'Platform config',
    description: 'Flip platformMode, adjust global settings.',
  },
] as const;

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function AdminDashboardPage() {
  // Three parallel fetches. See "WHY THREE PARALLEL FETCHES" in the
  // file header for the shape breakdown.
  const [recentResult, publishedResult, draftResult] = await Promise.all([
    fetchAdminPages({ pageSize: RECENT_PAGES_LIMIT }),
    fetchAdminPages({ status: 'published', pageSize: 1 }),
    fetchAdminPages({ status: 'draft', pageSize: 1 }),
  ]);

  const totalPages = recentResult.total;
  const publishedCount = publishedResult.total;
  const draftCount = draftResult.total;
  const recentPages: readonly PageSummary[] = recentResult.pages;

  return (
    <div className={styles.container}>
      {/* -- Page header -- */}
      <header className={styles.header}>
        <h1 className={styles.title}>Dashboard</h1>
        <p className={styles.subtitle}>
          {totalPages === 0
            ? 'Nothing to show yet.'
            : `You have ${totalPages} page${totalPages === 1 ? '' : 's'} across the platform.`}
        </p>
      </header>

      {/* -- KPI grid -- */}
      <section className={styles.kpiGrid} aria-label="Content summary">
        <KpiCard
          value={totalPages}
          label="Total pages"
          tone="neutral"
        />
        <KpiCard
          value={publishedCount}
          label="Published"
          tone="success"
        />
        <KpiCard
          value={draftCount}
          label="Drafts"
          tone="muted"
        />
      </section>

      {/* -- Recent pages -- */}
      <section
        className={styles.section}
        aria-labelledby="recent-pages-heading"
      >
        <header className={styles.sectionHeader}>
          <h2 id="recent-pages-heading" className={styles.sectionTitle}>
            Recent pages
          </h2>
          <a href="/admin/pages" className={styles.sectionLink}>
            Open Pages <span aria-hidden="true">-&gt;</span>
          </a>
        </header>

        {recentPages.length === 0 ? (
          <div className={styles.emptyState}>
            <p className={styles.emptyText}>
              No pages yet. Create the first one from the Pages list.
            </p>
          </div>
        ) : (
          <ul className={styles.recentList}>
            {recentPages.map((page) => (
              <li key={page.id} className={styles.recentRow}>
                <a
                  href={`/admin/pages/${page.id}`}
                  className={styles.recentTitle}
                >
                  {page.title}
                </a>
                <span className={styles.recentSlug}>/{page.slug}</span>
                <StatusBadge status={page.status} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* -- Coming soon -- */}
      <section
        className={styles.section}
        aria-labelledby="coming-soon-heading"
      >
        <header className={styles.sectionHeader}>
          <h2 id="coming-soon-heading" className={styles.sectionTitle}>
            Coming soon
          </h2>
        </header>

        <ul className={styles.comingSoonGrid}>
          {COMING_SOON.map((item) => (
            <li key={item.label} className={styles.comingSoonCard}>
              <span className={styles.comingSoonLabel}>{item.label}</span>
              <span className={styles.comingSoonDescription}>
                {item.description}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Sub-components
// -----------------------------------------------------------------------------

function KpiCard({
  value,
  label,
  tone,
}: {
  readonly value: number;
  readonly label: string;
  readonly tone: 'neutral' | 'success' | 'muted';
}) {
  return (
    <div className={`${styles.kpiCard} ${styles[`kpiCard_${tone}`]}`}>
      <span className={styles.kpiValue}>{value.toLocaleString('en-US')}</span>
      <span className={styles.kpiLabel}>{label}</span>
    </div>
  );
}

function StatusBadge({
  status,
}: {
  readonly status: PageSummary['status'];
}) {
  const className =
    status === 'published'
      ? styles.statusBadgePublished
      : styles.statusBadgeDraft;

  return (
    <span className={`${styles.statusBadge} ${className}`}>
      {status === 'published' ? 'Published' : 'Draft'}
    </span>
  );
}