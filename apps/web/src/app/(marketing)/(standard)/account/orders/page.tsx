/**
 * @businessplus/web -- account order history
 *
 * Renders `/account/orders` -- the signed-in user's payment order
 * history, newest first. Both customer and provider roles can see
 * their own orders here.
 *
 * ---------------------------------------------------------------------
 * ROUTE PLACEMENT -- WHY UNDER (standard) WITH NO ROLE GATE
 * ---------------------------------------------------------------------
 *
 *   The handoff (Section 37) places order history at `/account/orders`
 *   under the `(marketing)/(standard)` chrome, alongside
 *   `/account/profile` and `/account/media`. That is a ROUTING choice,
 *   not a role gate.
 *
 *   The API's `GET /payments/orders` is `authenticate` only -- any
 *   signed-in user sees their own orders. Both roles legitimately
 *   have orders:
 *
 *     customer  -> job payments (future)
 *     provider  -> credit packs, subscriptions
 *
 *   Therefore this page does NOT redirect providers, unlike
 *   `/dashboard` which is the CUSTOMER-only home base. A provider
 *   who navigates here sees their purchases under the customer
 *   chrome. That is a documented quirk of the handoff's routing
 *   decision; a dedicated `/provider/orders` view is a separate
 *   slice if the product later wants provider-specific chrome.
 *
 * ---------------------------------------------------------------------
 * WHY THERE IS NO ORDER DETAIL LINK
 * ---------------------------------------------------------------------
 *
 *   `OrderRow` renders an order's short ref, kind, description,
 *   total, status, and created date. It does NOT link to a detail
 *   page. `/account/orders/[id]` does not exist yet -- shipping a
 *   link to a 404 is worse than shipping no link.
 *
 *   The row will grow a link wrapper (or the list will wrap each
 *   row in `<Link>`) once the detail route ships. No premature
 *   abstraction here.
 *
 * ---------------------------------------------------------------------
 * PAGINATION -- PREV / NEXT, NOT NUMBERED
 * ---------------------------------------------------------------------
 *
 *   The pager is previous/next only, matching the row's information
 *   density. A numbered pager with dots would need every page's
 *   scroll position preserved and a `prefetch` policy per link;
 *   for an order history where the user scans rows and rarely
 *   jumps to page 7, prev/next covers the real navigation pattern.
 *
 *   `hasPrev` and `hasNext` are DERIVED from `page * pageSize vs
 *   totalItems`, not read from the paginated envelope's fields.
 *   Reason: only `items`, `page`, `pageSize`, and `totalItems` are
 *   required by the wire contract; the envelope's extra fields are
 *   an implementation detail of the API's paginator and are not
 *   depended on here. Deriving from the four guaranteed fields
 *   keeps this page robust against a paginator refactor.
 *
 * ---------------------------------------------------------------------
 * SESSION + ROLE HANDLING
 * ---------------------------------------------------------------------
 *
 *   `requireSession()` redirects signed-out visitors to `/login`. It
 *   is the only gate -- no role check (see "ROUTE PLACEMENT").
 *
 *   `fetchOrders` returns `null` when the session drops between
 *   `requireSession()` and the API call (rare). We treat `null` the
 *   same as "zero orders" and render the empty state -- a cleaner
 *   outcome than crashing the route on a session-expiry race.
 *
 * ---------------------------------------------------------------------
 * DYNAMIC RENDER -- NO CACHE
 * ---------------------------------------------------------------------
 *
 *   This page reads per-request state (session cookies, `searchParams`).
 *   Both `requireSession()` and `fetchOrders()` short-circuit on
 *   `cookies()`. The page is implicitly dynamic; no
 *   `export const dynamic` needed.
 *
 *   `fetchOrders` is NOT wrapped in `React.cache()` (see the fetcher's
 *   file header). Combined with the dynamic searchParams, every
 *   navigation re-fetches the current page -- which is what the
 *   `/checkout/return` flow relies on to surface a freshly fulfilled
 *   order without a hard reload.
 */

import type { Metadata } from 'next';

import Link from 'next/link';

import type { Order } from '@businessplus/shared-types';

import { OrderRow } from '../../../../../components/dashboard/OrderRow';
import { fetchOrders } from '../../../../../lib/payments';
import { requireSession } from '../../../../../lib/session';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Order History',
  description:
    'View your past payments, credit purchases, and subscriptions.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Page size for the order history list. Twenty matches `fetchOrders`
 * default and keeps the initial payload small (each row carries a
 * full `Order` with line items). The API clamps to 100.
 */
const PAGE_SIZE = 20;

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

/**
 * Next.js 16 passes `searchParams` as a Promise in Server Components.
 * A key appearing multiple times on the query string arrives as
 * `string[]` -- hence the union. See `parsePage` for handling.
 */
interface AccountOrdersPageProps {
  readonly searchParams: Promise<{
    readonly page?: string | readonly string[];
  }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function AccountOrdersPage({
  searchParams,
}: AccountOrdersPageProps) {
  // Auth gate. Redirects to /login when signed out. No role gate --
  // see "ROUTE PLACEMENT" in the file header.
  await requireSession();

  const params = await searchParams;
  const currentPage = parsePage(params.page);

  // `null` return means the session dropped mid-render. Treat as
  // empty so the page renders the empty state rather than crashing.
  const orders = await fetchOrders({
    page: currentPage,
    pageSize: PAGE_SIZE,
  });

  const items: readonly Order[] = orders?.items ?? [];
  const totalItems = orders?.totalItems ?? 0;

  const hasPrev = currentPage > 1;
  const hasNext = currentPage * PAGE_SIZE < totalItems;

  return (
    <div className="container">
      <header className={styles.header}>
        <h1 className={styles.title}>Order History</h1>
        <p className={styles.subtitle}>
          {totalItems === 0
            ? 'Your purchases will appear here once you make one.'
            : `${totalItems.toLocaleString('en-US')} ${
                totalItems === 1 ? 'order' : 'orders'
              } on record.`}
        </p>
      </header>

      {items.length === 0 ? (
        <EmptyState />
      ) : (
        <>
          <ul className={styles.list}>
            {items.map((order) => (
              <OrderRow key={order.id} order={order} />
            ))}
          </ul>

          {(hasPrev || hasNext) && (
            <nav className={styles.pager} aria-label="Order history pages">
              {hasPrev ? (
                <Link
                  href={pageHref(currentPage - 1)}
                  className={styles.pagerLink}
                  prefetch={false}
                >
                  &larr; Previous
                </Link>
              ) : (
                <span className={styles.pagerSpacer} aria-hidden="true" />
              )}

              <span className={styles.pagerCurrent}>
                Page {currentPage}
              </span>

              {hasNext ? (
                <Link
                  href={pageHref(currentPage + 1)}
                  className={styles.pagerLink}
                  prefetch={false}
                >
                  Next &rarr;
                </Link>
              ) : (
                <span className={styles.pagerSpacer} aria-hidden="true" />
              )}
            </nav>
          )}
        </>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Empty state
// -----------------------------------------------------------------------------

function EmptyState() {
  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyTitle}>No orders yet</p>
      <p className={styles.emptyBody}>
        When you purchase credits, start a subscription, or pay for a
        job through BusinessPlus, your receipt will appear here.
      </p>
      <Link href="/dashboard" className={styles.emptyCta}>
        Back to dashboard
      </Link>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Private helpers
// -----------------------------------------------------------------------------

/**
 * Parse the `?page=` query value into a 1-based page number.
 *
 * Accepts `undefined`, a numeric string, or (defensively) a
 * `string[]` when the key appears multiple times. Anything
 * unparseable or less than 1 collapses to page 1 -- the page
 * silently recovers from a malformed URL instead of erroring.
 */
function parsePage(raw: string | readonly string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') {
    return 1;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return 1;
  }
  return Math.floor(parsed);
}

/**
 * Build the href for a given page number. Page 1 drops the query
 * parameter entirely so the canonical URL for the first page is
 * `/account/orders`, not `/account/orders?page=1`.
 */
function pageHref(page: number): string {
  return page <= 1 ? '/account/orders' : `/account/orders?page=${page}`;
}