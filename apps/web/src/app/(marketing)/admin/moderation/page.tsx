/**
 * @businessplus/web -- /admin/moderation (list)
 *
 * The admin console's moderation queue. Server Component; the
 * interactive parts (row links are already inert, but the filter
 * tabs and the "Review" action are not) live in the child client
 * components.
 *
 * ---------------------------------------------------------------------
 * WHY A SERVER COMPONENT (NOT CLIENT)
 * ---------------------------------------------------------------------
 *
 *   Same posture as `/admin/media/page.tsx`. The page itself only
 *   READS: it parses `searchParams`, calls the fetcher, renders a
 *   header + a list. Everything that mutates is delegated:
 *
 *     - Filter tab clicks -> a `<Link>` with a `?status=...` href.
 *       Navigation, not JavaScript. No client-side state needed.
 *
 *     - Row interactions -> `AdminModerationList` (a Server
 *       Component) renders the rows; the review UI lives on the
 *       detail page.
 *
 *   This separation is why the page stays a Server Component: the
 *   data fetch happens server-side with the request's auth cookie
 *   available, and the client only ever sees the mapped
 *   `AdminModerationSummary` shape.
 *
 * ---------------------------------------------------------------------
 * WHY searchParams IS A Promise
 * ---------------------------------------------------------------------
 *
 *   Next.js 16 changed `searchParams` from a synchronous object to a
 *   Promise. The current App Router contract is to `await` it inside
 *   the component body. Same for `params` on dynamic routes. This
 *   file does not have dynamic segments (the list is at
 *   `/admin/moderation`, not `/admin/moderation/[id]`), so only
 *   `searchParams` matters.
 *
 * ---------------------------------------------------------------------
 * WHY THE STATUS FILTER IS DRIVEN BY searchParams
 * ---------------------------------------------------------------------
 *
 *   Three tab values ('pending' | 'reviewed' | 'all') map directly
 *   to the wire filter. Making them URL state (not React state) has
 *   three consequences, all desired:
 *
 *     1. Refresh preserves the tab. A reviewer who F5s after
 *        switching to 'reviewed' stays on 'reviewed'.
 *
 *     2. Bookmarks work. An operator can save
 *        `/admin/moderation?status=all` and land back on the full
 *        history view.
 *
 *     3. Server-side filtering. The tab selection is part of the
 *        request, so the fetcher calls the API with the right
 *        filter -- no client-side refetch dance.
 *
 *   Same discipline as `/admin/media/page.tsx`'s status tabs.
 *   (Lesson #411 -- "The picker's two cases must both be tested
 *   before shipping" -- applies to any tabbed filter driven by
 *   URL state: hit each tab, confirm the RSC re-render carries the
 *   expected filter.)
 *
 * ---------------------------------------------------------------------
 * WHY `status` IS PASSED TO THE LIST COMPONENT EVEN THOUGH THE PAGE
 * ALREADY FILTERED
 * ---------------------------------------------------------------------
 *
 *   `AdminModerationList` uses `status` ONLY to select the correct
 *   empty-state message -- the three tabs mean three different
 *   things when empty ("The queue is clear." vs "Nothing has been
 *   reviewed yet." vs "No moderation logs exist."). See that
 *   component's header "WHY THE EMPTY STATE IS STATUS-AWARE".
 *
 *   The list itself does not filter; the page passes the
 *   already-filtered `page.items`. `status` is passed alongside for
 *   display purposes only.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS PAGE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No client state. Every interaction is a navigation or a
 *     hand-off to a Client Component.
 *
 *   - No per-row action buttons. The list rows link to the detail
 *     page; the review happens THERE, not inline on the queue. This
 *     is deliberate -- a review decision is a considered action, and
 *     the operator should see the full original text, the sanitized
 *     text, and every finding before committing to one of three
 *     decisions. Rendering a bare "Approve / Reject / Restore"
 *     toolbar on the queue row would invite snap judgments on
 *     partial information.
 *
 *   - No bulk operations. Not built in the API; not exposed here.
 *
 *   - No client-side filtering beyond the status tabs. The other
 *     four filter axes (action, surface, maxSeverity, userId) are
 *     supported by the API, but the UI does not surface them yet.
 *     They land as a filter panel in a follow-up slice -- the wire
 *     is ready; the form is not.
 *
 *   - No `export const dynamic = 'force-dynamic'`. The parent
 *     layout is force-dynamic (it reads cookies for the role gate),
 *     and `authedApiFetch` uses `cache: 'no-store'`. A page cannot
 *     be LESS dynamic than its layout.
 */

import Link from 'next/link';

import { AdminModerationList } from '../../../../components/admin/AdminModerationList';
import { fetchAdminModerationOverview } from '../../../../lib/admin-moderation';

import styles from './page.module.css';

import type { AdminModerationStatusFilter } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Route props
// -----------------------------------------------------------------------------

/**
 * Next.js 16 route props for a route with search params.
 * `searchParams` is a Promise that resolves to the query object;
 * awaiting it inside the component body is the current App Router
 * contract. Values are `string | string[] | undefined` -- a repeated
 * key (`?status=pending&status=reviewed`) produces an array, which
 * we reject by accepting only the scalar-string form.
 */
interface ModerationListRouteProps {
  readonly searchParams: Promise<
    Readonly<Record<string, string | readonly string[] | undefined>>
  >;
}

// -----------------------------------------------------------------------------
// Filter definitions
// -----------------------------------------------------------------------------

/**
 * The three status tabs, in display order. The label is what the
 * operator sees; the value is what the wire filter accepts.
 *
 * The order is deliberate: 'pending' first (the queue -- what the
 * operator is here to do), then 'reviewed' (the audit -- what was
 * decided), then 'all' (the investigation view). The tab the operator
 * most often wants is the leftmost one.
 */
const STATUS_TABS: readonly {
  readonly value: AdminModerationStatusFilter;
  readonly label: string;
}[] = [
  { value: 'pending', label: 'Pending' },
  { value: 'reviewed', label: 'Reviewed' },
  { value: 'all', label: 'All' },
];

/**
 * The default status when the URL does not name one. Matches the
 * service's default ('pending') so the UI's "empty tab" state and
 * the server's "no filter" state agree.
 */
const DEFAULT_STATUS: AdminModerationStatusFilter = 'pending';

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Read a single string from a `searchParams` value. Values are
 * `string | string[] | undefined`; we accept only the scalar-string
 * form. Anything else (array from a repeated key, missing) resolves
 * to `null`.
 *
 * Extracted as its own function so the tab reader below stays a
 * one-liner, and so a future second query-string reader has a
 * pattern to copy. Same shape as the controller-side
 * `readQueryString` -- but this one reads Next.js's search params,
 * not Express's query object, so it is not shared.
 */
function readParam(
  raw: string | readonly string[] | undefined,
): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * Validate the status query value against the three-tab union.
 * Returns the default when the URL is missing or names an
 * unrecognized value.
 *
 * Silent fallback (rather than a 400/redirect) is deliberate: the
 * URL is user-visible and hand-editable, and an unrecognized tab
 * value is a mistake, not a policy violation. Falling back to
 * 'pending' shows the queue -- the operator's most likely intent.
 * Same discipline as the controller's `readEnum` for the API side.
 */
function readStatus(
  raw: string | readonly string[] | undefined,
): AdminModerationStatusFilter {
  const value = readParam(raw);
  if (value === null) {
    return DEFAULT_STATUS;
  }
  for (const tab of STATUS_TABS) {
    if (tab.value === value) {
      return tab.value;
    }
  }
  return DEFAULT_STATUS;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function ModerationListRoute({
  searchParams,
}: ModerationListRouteProps) {
  const params = await searchParams;

  const status = readStatus(params.status);

  const page = await fetchAdminModerationOverview({ status });

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <div className={styles.identity}>
          <h1 className={styles.title}>Moderation</h1>
          <p className={styles.subtitle}>
            Review queue over the anti-bypass pipeline&rsquo;s audit
            trail. Flagged content, detected contact-info bypass
            attempts, and sensitive-data findings appear here for an
            admin to approve, reject, or restore.
          </p>
        </div>
        <div className={styles.countBadge} aria-live="polite">
          <span className={styles.countNumber}>{page.totalItems}</span>
          <span className={styles.countLabel}>
            {page.totalItems === 1 ? 'entry' : 'entries'}
          </span>
        </div>
      </header>

      <nav className={styles.tabs} aria-label="Filter moderation queue">
        {STATUS_TABS.map((tab) => {
          const active = tab.value === status;
          const href =
            tab.value === DEFAULT_STATUS
              ? '/admin/moderation'
              : `/admin/moderation?status=${tab.value}`;
          return (
            <Link
              key={tab.value}
              href={href}
              className={`${styles.tab} ${active ? styles.tabActive : ''}`}
              aria-current={active ? 'page' : undefined}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>

      <AdminModerationList items={page.items} status={status} />

      {/* Pagination controls go here in a follow-up slice. The wire
       * already exposes `totalPages` / `hasNextPage` / `hasPrevPage`;
       * the UI renders them when the operator's page-2 need is real
       * (the queue is small enough today that page 1 covers it). */}
    </div>
  );
}