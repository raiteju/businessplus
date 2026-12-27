/**
 * @businessplus/web -- provider notifications list
 *
 * Renders `/provider/notifications` -- the full inbox of every
 * notification the provider has received. Complements the header
 * bell, which shows only the most recent five unread. Reached from
 * the bell dropdown's "View all" affordance (added in a follow-up
 * slice) and by direct URL.
 *
 * ---------------------------------------------------------------------
 * URL-AS-STATE, TWO PARAMS
 * ---------------------------------------------------------------------
 *
 *   ?tab=all|unread    (default: all)
 *   ?page=N            (default: 1)
 *
 *   No client state, no JS required for navigation. Tab changes and
 *   pagination are plain `<a>` links -- cacheable, shareable, and
 *   consistent with `/provider/leads` and `/dashboard/jobs`.
 *
 *   Invalid or missing params fall back to defaults. `?tab=bogus`
 *   renders the All tab; `?page=-1` renders page 1.
 *
 * ---------------------------------------------------------------------
 * TWO TABS, NOT SIX
 * ---------------------------------------------------------------------
 *
 *   The leads list has six tabs because lead states are the primary
 *   axis of that page. The notifications list has two: All and
 *   Unread. Rationale: the actionable distinction here is "do I have
 *   something new to read", not a taxonomy of notification kinds.
 *   Filtering by `NotificationType` (18 values today) would be a
 *   wall of tabs nobody clicks.
 *
 *   The Unread tab is the mirror of the bell dropdown's content.
 *
 * ---------------------------------------------------------------------
 * PAGINATION
 * ---------------------------------------------------------------------
 *
 *   Page size is 20, matching `/provider/leads` and `/dashboard/jobs`.
 *   Pagination UI renders only when `totalPages > 1`.
 *
 *   Tab and page are preserved across each other's links -- clicking
 *   a tab resets to page 1, clicking Next keeps the current tab.
 *
 * ---------------------------------------------------------------------
 * ROWS -- PLAIN ANCHORS, NO CLIENT INTERACTIVITY
 * ---------------------------------------------------------------------
 *
 *   Each row is an `<a>` when the notification has a `deepLink` and
 *   a plain `<div>` when it does not. There is NO client-side click
 *   handler on this page -- the mark-as-read-on-click behavior lives
 *   only in the shared bell dropdown (`NotificationBell.tsx`), where
 *   the user is already in a client context.
 *
 *   This page's job is DISPLAY: browse the inbox, click through to
 *   the destination. A "Mark all as read" button is deliberately
 *   absent -- the bell's dropdown already provides it, and adding it
 *   here would require a client component for one button. If the
 *   need surfaces, promote a small `<MarkAllReadButton />` client
 *   component in a follow-up.
 *
 * ---------------------------------------------------------------------
 * READ STATE IS VISUAL ONLY
 * ---------------------------------------------------------------------
 *
 *   Unread rows render with a bolder title and a small blue dot; read
 *   rows are muted. This mirrors the industry pattern (GitHub, Linear)
 *   -- the user sees at a glance which items are new.
 *
 * ---------------------------------------------------------------------
 * AUTH
 * ---------------------------------------------------------------------
 *
 *   Re-narrow the role for TypeScript (the layout already gated it).
 *   A null or non-provider user redirects to `/`.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   No `'use client'`. All data loads server-side; the list renders
 *   as static HTML. The `searchParams` prop forces dynamic rendering
 *   -- no explicit `export const dynamic` needed on the page itself
 *   (the layout already declares `force-dynamic`).
 */

import type { Metadata } from 'next';

import { redirect } from 'next/navigation';

import type { Notification } from '@businessplus/shared-types';

import { getCurrentUser } from '../../../../lib/auth';
import { LocalTime } from '../../../../components/shared/LocalTime';
import { fetchNotifications } from '../../../../lib/notifications';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Notifications',
  description:
    'Every notification you have received, newest first.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Rows per page. Matches `/provider/leads` and `/dashboard/jobs`.
 */
const PAGE_SIZE = 20;

/**
 * Tab definitions. `slug` is what appears in the URL; `unreadOnly`
 * is what the fetcher receives. Two tabs only -- see "TWO TABS"
 * in the file header.
 */
interface Tab {
  readonly slug: string;
  readonly label: string;
  readonly unreadOnly: boolean;
}

const TABS: readonly Tab[] = [
  { slug: 'all', label: 'All', unreadOnly: false },
  { slug: 'unread', label: 'Unread', unreadOnly: true },
];

const DEFAULT_TAB_SLUG = 'all';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface NotificationsPageProps {
  readonly searchParams: Promise<{
    readonly tab?: string | string[];
    readonly page?: string | string[];
  }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function ProviderNotificationsPage({
  searchParams,
}: NotificationsPageProps) {
  const user = await getCurrentUser();
  if (user === null || user.role !== 'provider') {
    redirect('/');
  }

  const params = await searchParams;
  const tabSlug = pickString(params.tab) ?? DEFAULT_TAB_SLUG;
  const tab = findTab(tabSlug) ?? findTab(DEFAULT_TAB_SLUG)!;
  const requestedPage = parsePageNumber(pickString(params.page));

  const result = await fetchNotifications({
    page: requestedPage,
    pageSize: PAGE_SIZE,
    unreadOnly: tab.unreadOnly,
  });

  // Same null-tolerance posture as the leads page: `result` is null
  // only when the session dropped between the layout gate and this
  // fetch, or when the payload shape is unrecognizable. Render an
  // empty list rather than crash.
  const notifications: readonly Notification[] = result?.items ?? [];
  const totalItems = result?.totalItems ?? 0;
  const totalPages = result?.totalPages ?? 0;
  const currentPage = result?.page ?? 1;
  const hasNextPage = result?.hasNextPage ?? false;
  const hasPrevPage = result?.hasPrevPage ?? false;

  // Range display. Guard against empty results so the range never
  // reads "Showing 21-20 of 20".
  const rangeStart =
    totalItems === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const rangeEnd =
    totalItems === 0 ? 0 : rangeStart + notifications.length - 1;

  return (
    <div className="container">
      {/* -- Header -- */}
      <header className={styles.header}>
        <h1 className={styles.title}>Notifications</h1>
        <p className={styles.subtitle}>
          {totalItems === 0
            ? 'Nothing to show here.'
            : `Showing ${rangeStart}-${rangeEnd} of ${totalItems} ${
                totalItems === 1 ? 'notification' : 'notifications'
              }.`}
        </p>
      </header>

      {/* -- Tabs -- */}
      <nav className={styles.tabs} aria-label="Filter notifications">
        {TABS.map((t) => {
          const active = t.slug === tab.slug;
          return (
            <a
              key={t.slug}
              href={buildTabHref(t.slug)}
              className={
                active
                  ? `${styles.tab} ${styles.tabActive}`
                  : styles.tab
              }
              aria-current={active ? 'page' : undefined}
            >
              {t.label}
            </a>
          );
        })}
      </nav>

      {/* -- Rows -- */}
      {notifications.length === 0 ? (
        <EmptyNotifications tabSlug={tab.slug} />
      ) : (
        <>
          <ul className={styles.notificationList}>
            {notifications.map((n) => (
              <li key={n.id}>
                <NotificationRow notification={n} />
              </li>
            ))}
          </ul>

          {totalPages > 1 && (
            <nav className={styles.pagination} aria-label="Pagination">
              <PageLink
                href={
                  hasPrevPage
                    ? buildPageHref(tab.slug, currentPage - 1)
                    : null
                }
                label="Previous"
                direction="prev"
              />
              <span className={styles.pageIndicator}>
                Page {currentPage} of {totalPages}
              </span>
              <PageLink
                href={
                  hasNextPage
                    ? buildPageHref(tab.slug, currentPage + 1)
                    : null
                }
                label="Next"
                direction="next"
              />
            </nav>
          )}
        </>
      )}

      {/* -- Back to dashboard -- */}
      <div className={styles.backWrap}>
        <a href="/provider" className={styles.backLink}>
          &larr; Back to dashboard
        </a>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Notification row
//
// Server-rendered. Renders as `<a>` when the notification carries a
// `deepLink`; as a plain `<div>` when it does not (informational
// notification with no meaningful destination -- see the API's
// notification templates for which types return null).
// -----------------------------------------------------------------------------

function NotificationRow({
  notification,
}: {
  readonly notification: Notification;
}) {
  const isUnread = notification.readAt === null;
  const rowClass = isUnread
    ? `${styles.row} ${styles.rowUnread}`
    : styles.row;

  const hasDestination =
    notification.deepLink !== null &&
    notification.deepLink.length > 0;

  const inner = (
    <>
      <div className={styles.rowHeader}>
        <span className={styles.rowTitle}>
          {isUnread && (
            <span className={styles.unreadDot} aria-hidden="true" />
          )}
          {notification.title}
        </span>
        <span className={styles.rowTime}>
          <LocalTime iso={notification.createdAt} />
        </span>
      </div>
      <p className={styles.rowBody}>{notification.body}</p>
    </>
  );

  if (hasDestination) {
    return (
      <a href={notification.deepLink!} className={rowClass}>
        {inner}
      </a>
    );
  }

  return <div className={rowClass}>{inner}</div>;
}

// -----------------------------------------------------------------------------
// Pagination link
//
// Same shape as the leads list page -- a null `href` renders a
// non-interactive span rather than a disabled anchor.
// -----------------------------------------------------------------------------

function PageLink({
  href,
  label,
  direction,
}: {
  readonly href: string | null;
  readonly label: string;
  readonly direction: 'prev' | 'next';
}) {
  const className = styles.pageButton;

  if (href === null) {
    return (
      <span
        className={`${className} ${styles.pageButtonDisabled}`}
        aria-disabled="true"
      >
        {direction === 'prev' && <span aria-hidden="true">&larr;</span>}{' '}
        {label}{' '}
        {direction === 'next' && <span aria-hidden="true">&rarr;</span>}
      </span>
    );
  }

  return (
    <a href={href} className={className}>
      {direction === 'prev' && <span aria-hidden="true">&larr;</span>}{' '}
      {label}{' '}
      {direction === 'next' && <span aria-hidden="true">&rarr;</span>}
    </a>
  );
}

// -----------------------------------------------------------------------------
// Empty state
//
// Two variants. The "All" tab with zero notifications is the fresh
// account case (no activity yet). The "Unread" tab with zero results
// is the happy case (caught up). Distinct copy for each.
// -----------------------------------------------------------------------------

function EmptyNotifications({
  tabSlug,
}: {
  readonly tabSlug: string;
}) {
  const isAll = tabSlug === DEFAULT_TAB_SLUG;

  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyTitle}>
        {isAll ? 'No notifications yet' : "You're all caught up"}
      </p>
      <p className={styles.emptyBody}>
        {isAll
          ? 'Leads, quotations, and account updates will appear here as they happen. Nothing to catch up on yet.'
          : 'No unread notifications right now. New items will appear here as they arrive.'}
      </p>
      {!isAll && (
        <a
          href={buildTabHref(DEFAULT_TAB_SLUG)}
          className={styles.emptyCta}
        >
          See all notifications
        </a>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Extract a single string from a search-param value that could be
 * `string | string[] | undefined`. Returns `undefined` for the
 * missing or empty cases.
 */
function pickString(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

/**
 * Look up a tab by its URL slug. Returns `undefined` for an unknown
 * slug -- the caller falls back to the default tab.
 */
function findTab(slug: string): Tab | undefined {
  return TABS.find((t) => t.slug === slug);
}

/**
 * Parse `?page=` into a positive integer. Any value that is not a
 * positive integer falls back to 1.
 */
function parsePageNumber(raw: string | undefined): number {
  if (raw === undefined) {
    return 1;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return 1;
  }
  return parsed;
}

/**
 * Build the href for a tab switch. Always resets to page 1 -- a tab
 * change with the previous page number preserved would often be an
 * out-of-range page on the new tab.
 */
function buildTabHref(tabSlug: string): string {
  if (tabSlug === DEFAULT_TAB_SLUG) {
    return '/provider/notifications';
  }
  return `/provider/notifications?tab=${encodeURIComponent(tabSlug)}`;
}

/**
 * Build the href for a pagination click. Preserves the current tab.
 */
function buildPageHref(tabSlug: string, page: number): string {
  const params = new URLSearchParams();
  if (tabSlug !== DEFAULT_TAB_SLUG) {
    params.set('tab', tabSlug);
  }
  params.set('page', String(page));
  return `/provider/notifications?${params.toString()}`;
}