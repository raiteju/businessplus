/**
 * @businessplus/web -- account order detail
 *
 * Renders `/account/orders/[id]` -- the detailed receipt for a
 * single order.
 *
 * ---------------------------------------------------------------------
 * ROUTE PLACEMENT & AUTH
 * ---------------------------------------------------------------------
 *
 *   Placed under `(marketing)/(standard)` to inherit the standard
 *   marketing chrome. The route is protected by `requireSession()`
 *   because the API's `GET /payments/orders/:id` requires
 *   authentication and scopes the response to the caller.
 *
 *   A 401 or 404 from the API (or an invalid id) results in a `null`
 *   return from `fetchOrder`. We map that null directly to
 *   `notFound()`. The API intentionally returns 404 for
 *   unauthenticated access to an order the caller does not own, so
 *   we do not need to distinguish "not found" from "not yours".
 *
 * ---------------------------------------------------------------------
 * STATUS BADGES
 * ---------------------------------------------------------------------
 *
 *   The order status drives the badge color. The mapping is defined
 *   in a local constant and applied via a CSS module. This keeps the
 *   JSX clean and the status-to-color logic explicit.
 *
 * ---------------------------------------------------------------------
 * CURRENCY FORMATTING
 * ---------------------------------------------------------------------
 *
 *   `Money` is stored as integer minor units + ISO currency code.
 *   We use `Intl.NumberFormat` to format it. Because not all
 *   currencies have 2 decimal places (e.g., JPY), we divide by the
 *   correct power of 10 based on the currency's standard decimals.
 *   However, to keep this file dependency-free, we assume 2
 *   decimals for the fallback and recommend migrating to the shared
 *   `formatMoney` helper once it is extracted to `lib/format.ts`.
 */

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { LocalTime } from '../../../../../../components/shared/LocalTime';

import type { OrderStatus } from '@businessplus/shared-types';

import { fetchOrder } from '../../../../../../lib/payments';
import { requireSession } from '../../../../../../lib/session';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Order Details | BusinessPlus',
  description: 'View the details of your purchase.',
};

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface OrderDetailPageProps {
  readonly params: Promise<{ readonly id: string }>;
}

// -----------------------------------------------------------------------------
// Status mapping
// -----------------------------------------------------------------------------

const STATUS_CLASS_MAP: Record<OrderStatus, string> = {
  pending: styles.statusPending ?? '',
  paid: styles.statusPaid ?? '',
  fulfilled: styles.statusFulfilled ?? '',
  failed: styles.statusFailed ?? '',
  cancelled: styles.statusCancelled ?? '',
  refunded: styles.statusRefunded ?? '',
};

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Format a Money amount for display.
 *
 * Fallback implementation using `Intl.NumberFormat`. The `amountMinor`
 * is divided by 100, assuming a standard 2-decimal currency.
 */
function formatMoney(amountMinor: number, currency: string): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
  }).format(amountMinor / 100);
}

/**
 * Order timestamps -- formatted in the visitor's own timezone by
 * `LocalTime` (the server renders in UTC).
 */
const ORDER_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  dateStyle: 'medium',
  timeStyle: 'short',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function OrderDetailPage({ params }: OrderDetailPageProps) {
  await requireSession();

  const { id } = await params;
  const order = await fetchOrder(id);

  if (order === null) {
    notFound();
  }

  const statusClass = STATUS_CLASS_MAP[order.status] || '';

  return (
    <div className={`container ${styles.wrapper}`}>
      <header className={styles.header}>
        <Link href="/account/orders" className={styles.backLink}>
          <span aria-hidden="true">&larr;</span> Back to orders
        </Link>

        <div className={styles.titleRow}>
          <h1 className={styles.title}>Order #{order.id.slice(-8)}</h1>
          <span className={`${styles.statusBadge} ${statusClass}`}>
            {order.status}
          </span>
        </div>

        <div className={styles.metaRow}>
          <span>Placed on <LocalTime iso={order.createdAt} fallback="—" options={ORDER_TIME_FORMAT} /></span>
        </div>
      </header>

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>Order Details</h2>
        <div className={styles.itemsList}>
          {order.items.map((item) => (
            <div key={item.id} className={styles.itemRow}>
              <div className={styles.itemInfo}>
                <span className={styles.itemDescription}>
                  {item.description}
                </span>
                <span className={styles.itemQty}>
                  Qty: {item.quantity}
                </span>
              </div>
              <div className={styles.itemUnitPrice}>
                {formatMoney(item.unitPrice.amountMinor, item.unitPrice.currency)} each
              </div>
              <div className={styles.itemSubtotal}>
                {formatMoney(item.subtotal.amountMinor, item.subtotal.currency)}
              </div>
            </div>
          ))}
        </div>

        <div className={styles.summary}>
          <div className={styles.summaryTotal}>
            <span>Total</span>
            <span>{formatMoney(order.total.amountMinor, order.total.currency)}</span>
          </div>
        </div>
      </div>

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>Payment Information</h2>
        <div className={styles.metaGrid}>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Payment Provider</span>
            <span className={styles.metaValue}>{order.paymentProvider}</span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>PayPal Order ID</span>
            <span className={styles.metaValue}>
              {order.paypalOrderId || '—'}
            </span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Paid At</span>
            <span className={styles.metaValue}>
              <LocalTime iso={order.paidAt} fallback="—" options={ORDER_TIME_FORMAT} />
            </span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Fulfilled At</span>
            <span className={styles.metaValue}>
              <LocalTime iso={order.fulfilledAt} fallback="—" options={ORDER_TIME_FORMAT} />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}