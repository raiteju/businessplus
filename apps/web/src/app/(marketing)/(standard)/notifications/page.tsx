/**
 * @businessplus/web -- customer notifications list
 *
 * Renders `/notifications` -- the full inbox of every notification a
 * signed-in user has received. This is the CUSTOMER-side counterpart
 * to `/provider/notifications`; the two pages are structurally
 * identical but live under different route groups so each inherits
 * the appropriate chrome:
 *
 *     /notifications              -> (standard)  -> MarketingHeader
 *     /provider/notifications     -> provider    -> ProviderHeader
 *
 * Reached from the customer bell's "View all" footer link (added in
 * the same slice as this page) and by direct URL.
 *
 * ---------------------------------------------------------------------
 * WHY TWO URLS, NOT ONE
 * ---------------------------------------------------------------------
 *
 *   The chrome differs by role: customers expect the marketing header
 *   (search, "Start Now", Quote Cart), providers expect the work-
 *   queue header (Leads / Quotations / Profile). A single
 *   role-agnostic `/notifications` URL would force one of them into
 *   the other's chrome mid-session -- jarring and inconsistent with
 *   how the two role surfaces are otherwise separated throughout the
 *   app. Two URLs, two chromes, identical content. Same pattern as
 *   Upwork (customer vs freelancer inboxes) and Urban Company.
 *
 * ---------------------------------------------------------------------
 * AUTH -- ANY SIGNED-IN USER
 * ---------------------------------------------------------------------
 *
 *   Gate: redirect signed-out visitors to `/`. Any signed-in user is
 *   allowed -- the notification list is scoped to `userId` on the
 *   API, so there is no cross-user data risk. A provider who
 *   accidentally lands here sees the same list they would see at
 *   `/provider/notifications`; the chrome differs, nothing else. No
 *   reason to bounce them.
 *
 *   Admin falls through this gate too -- there is no admin surface
 *   yet (Phase 13c), and an admin's own notifications are just as
 *   valid here as anyone else's.
 *
 * ---------------------------------------------------------------------
 * URL-AS-STATE, TWO PARAMS
 * ---------------------------------------------------------------------
 *
 *   ?tab=all|unread    (default: all)
 *   ?page=N            (default: 1)
 *
 *   No client state. Tab and pagination are plain `<a>` links --
 *   cacheable, shareable, consistent with `/provider/notifications`
 *   and `/dashboard/jobs`.
 *
 * ---------------------------------------------------------------------
 * TWO TABS, NOT SIX
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the provider page: the actionable distinction
 *   is "unread vs everything", not a taxonomy of notification types.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   No `'use client'`. Data loads server-side; the list renders as
 *   static HTML. The `(standard)` layout already declares
 *   `force-dynamic`, so no page-level directive is needed.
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
 * Rows per page. Matches `/provider/notifications`, `/provider/leads`,
 * and `/dashboard/jobs`.
 */
const PAGE_SIZE = 20;

/**
 * Tab definitions. `slug` is what appears in the URL; `unreadOnly`
 * is what the fetcher receives.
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

export default async function NotificationsPage({
  searchParams,
}: NotificationsPageProps) {
  const user = await getCurrentUser();
  if (user === null) {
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

  // Null-tolerance posture matches the provider page: `result` is
  // null only when the session dropped between the layout gate and
  // this fetch, or when the payload shape is unrecognizable. Render
  // an empty list rather than crash.
  const notifications: readonly Notification[] = result?.items ?? [];
  const totalItems = result?.totalItems ?? 0;
  const totalPages = result?.totalPages ?? 0;
  const currentPage = result?.page ?? 1;
  const hasNextPage = result?.hasNextPage ?? false;
  const hasPrevPage = result?.hasPrevPage ?? false;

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
        <a href="/dashboard" className={styles.backLink}>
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
// `deepLink`; as a plain `<div>` when it does not. No client
// interactivity on this page -- the mark-as-read-on-click behavior
// lives only in the shared bell dropdown.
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
// Customer-facing copy differs slightly from the provider page: it
// references quotations and replies (customer-relevant events) rather
// than leads (provider-relevant).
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
          ? 'Quotations, replies, and account updates will appear here as they happen. Nothing to catch up on yet.'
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

function pickString(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

function findTab(slug: string): Tab | undefined {
  return TABS.find((t) => t.slug === slug);
}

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

function buildTabHref(tabSlug: string): string {
  if (tabSlug === DEFAULT_TAB_SLUG) {
    return '/notifications';
  }
  return `/notifications?tab=${encodeURIComponent(tabSlug)}`;
}

function buildPageHref(tabSlug: string, page: number): string {
  const params = new URLSearchParams();
  if (tabSlug !== DEFAULT_TAB_SLUG) {
    params.set('tab', tabSlug);
  }
  params.set('page', String(page));
  return `/notifications?${params.toString()}`;
}