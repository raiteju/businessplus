/**
 * @businessplus/web -- dashboard order row
 *
 * One row in the customer's order history (`/account/orders`). A pure
 * Server Component: renders `Order` data as static markup with no
 * interactivity and no client bundle.
 *
 * ---------------------------------------------------------------------
 * SCOPE OF THIS COMPONENT
 * ---------------------------------------------------------------------
 *
 *   In:
 *     - Short ref derived from the ObjectId
 *     - Kind label ("Credit pack" / "Subscription" / "Job payment")
 *     - Item summary (first item's description, "+ N more" for multi)
 *     - Total, formatted via `formatMoney`
 *     - Status pill (color-coded by `OrderStatus`)
 *     - Created timestamp, formatted via `formatDateTime`
 *
 *   Out (deliberate -- a future slice):
 *     - Link to `/account/orders/[id]`. That detail page does not
 *       exist yet. Adding the anchor now would ship a 404. The
 *       row will become a link once the detail route ships, at
 *       which point this component grows a `<Link>` wrapper or is
 *       replaced by an inline pattern in the page. No premature
 *       abstraction here.
 *
 * ---------------------------------------------------------------------
 * WHY A SHARED COMPONENT (NOT INLINE IN THE PAGE)
 * ---------------------------------------------------------------------
 *
 *   Same rationale as `JobRow.tsx` on the customer jobs surface:
 *   the row markup will be reused as soon as the order list appears
 *   in a second context (a future dashboard summary card, a
 *   provider-side "recent purchases" tile, or the checkout-return
 *   page's "your new order" banner). Extracting the row now keeps
 *   the class names and the format conventions in one file rather
 *   than scattering them across every future surface.
 *
 *   The extraction is not speculative -- the checkout-return page
 *   (next in this slice) already needs to render a single Order in
 *   the same visual language. When it lands, it will render
 *   `<OrderRow order={order} />` inside its own list container
 *   rather than duplicating the fields.
 *
 * ---------------------------------------------------------------------
 * WHY ALL THE LABEL MAPS LIVE IN THIS FILE
 * ---------------------------------------------------------------------
 *
 *   `STATUS_LABEL`, `STATUS_CLASS`, and `KIND_LABEL` are declared as
 *   `Record<OrderStatus, ...>` / `Record<OrderKind, ...>`. The type
 *   system therefore FAILS THE BUILD when a new status or kind is
 *   added to `@businessplus/shared-types` without a corresponding
 *   label. That is the point: the compiler keeps the display layer
 *   in lockstep with the wire contract. A `switch` would need the
 *   same discipline and a `default` branch would silently swallow
 *   the new case; the `Record` form has no such escape hatch.
 *
 * ---------------------------------------------------------------------
 * STATUS COLORS ARE SEMANTIC, NOT DECORATIVE
 * ---------------------------------------------------------------------
 *
 *   The three terminal states map to color families that mean the
 *   same thing everywhere in the app:
 *
 *     fulfilled         -> green  (success, done)
 *     paid              -> blue   (in flight, needs webhook)
 *     pending           -> amber  (waiting on the user)
 *     failed / cancelled-> grey   (dead, no action)
 *     refunded          -> slate  (reversed, money returned)
 *
 *   A provider scanning a hundred rows needs to spot the amber ones
 *   (something needs their attention) and the green ones (money
 *   moved) at a glance. Matching `JobRow`'s status pill palette keeps
 *   the two surfaces visually consistent.
 *
 * ---------------------------------------------------------------------
 * REF SHORTENING -- LAST 8, UPPERCASED
 * ---------------------------------------------------------------------
 *
 *   Mongo ObjectIds are 24 hex characters. The first 4 bytes encode
 *   a Unix timestamp, so showing the FIRST 8 characters would
 *   produce visible collisions for orders created in the same
 *   second -- exactly the batch case (a provider buying several
 *   packs, or a customer's orders created by a retried webhook).
 *   The LAST 8 characters land in the random portion of the ID and
 *   discriminate far better.
 *
 *   Uppercase because the codebase renders all human-facing
 *   identifiers in uppercase (see `REF-JB#####` on quote requests).
 *   Consistency for support staff reading across surfaces.
 *
 *   The full ObjectId is not shown -- it is 24 chars of noise to a
 *   human. Support can resolve the short ref via a log search; the
 *   short form is a recognition aid, not a canonical key.
 */

import type {
  Order,
  OrderItem,
  OrderKind,
  OrderStatus,
} from '@businessplus/shared-types';

import { formatMoney } from '../../lib/currency';
import { formatDateTime } from '../../lib/format';

import styles from './OrderRow.module.css';

// -----------------------------------------------------------------------------
// Public props
// -----------------------------------------------------------------------------

export interface OrderRowProps {
  /**
   * The order to render. Every field read by this component is on
   * the wire contract in `packages/shared-types/src/payment.ts` --
   * the component does not invent or reshape anything.
   */
  readonly order: Order;
}

// -----------------------------------------------------------------------------
// Label + class maps
// -----------------------------------------------------------------------------

/**
 * Human-readable labels for each `OrderStatus`. `Record` form so a
 * new status on the wire fails the compile. See the file header
 * ("WHY ALL THE LABEL MAPS LIVE IN THIS FILE").
 */
const STATUS_LABEL: Readonly<Record<OrderStatus, string>> = {
  pending: 'Pending',
  paid: 'Paid',
  fulfilled: 'Fulfilled',
  failed: 'Failed',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
};

/**
 * Human-readable labels for each `OrderKind`. Same compile-time
 * enforcement as `STATUS_LABEL`.
 */
const KIND_LABEL: Readonly<Record<OrderKind, string>> = {
  subscription: 'Subscription',
  credit_purchase: 'Credit pack',
  job_payment: 'Job payment',
};

/**
 * CSS class for the status pill, keyed by `OrderStatus`. `string |
 * undefined` because CSS Module class lookups resolve to that under
 * `noUncheckedIndexedAccess` (Codebase Rule).
 */
const STATUS_CLASS: Readonly<Record<OrderStatus, string | undefined>> = {
  pending: styles.statusPending,
  paid: styles.statusPaid,
  fulfilled: styles.statusFulfilled,
  failed: styles.statusFailed,
  cancelled: styles.statusCancelled,
  refunded: styles.statusRefunded,
};

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function OrderRow({ order }: OrderRowProps) {
  const refShort = shortenOrderId(order.id);
  const statusLabel = STATUS_LABEL[order.status];
  const statusClass = STATUS_CLASS[order.status];
  const kindLabel = KIND_LABEL[order.kind];
  const description = describeItems(order.items);

  return (
    <li className={styles.row}>
      {/* -- Left: identity + description + date -- */}
      <div className={styles.info}>
        <div className={styles.titleLine}>
          <span className={styles.ref}>#{refShort}</span>
          <span className={styles.kind}>{kindLabel}</span>
        </div>
        <span className={styles.description}>{description}</span>
        <span className={styles.date}>
          {formatDateTime(order.createdAt)}
        </span>
      </div>

      {/* -- Right: amount + status pill -- */}
      <div className={styles.summary}>
        <span className={styles.amount}>{formatMoney(order.total)}</span>
        <span
          className={
            statusClass !== undefined
              ? `${styles.statusPill} ${statusClass}`
              : styles.statusPill
          }
        >
          {statusLabel}
        </span>
      </div>
    </li>
  );
}

// -----------------------------------------------------------------------------
// Private helpers
// -----------------------------------------------------------------------------

/**
 * Produce the 8-character short ref for an order. See the file header
 * ("REF SHORTENING") for why the LAST 8 characters are used and why
 * the output is uppercased.
 *
 * Defensive against a short or malformed `id` -- `.slice(-8)` on a
 * string shorter than 8 chars returns the whole string, which is
 * still better than throwing during a render.
 */
function shortenOrderId(id: string): string {
  return id.slice(-8).toUpperCase();
}

/**
 * Produce a one-line human summary of an order's line items.
 *
 *   0 items     -> "No items" (defensive -- the wire contract
 *                   guarantees at least one, but a malformed row
 *                   should not crash the list)
 *   1 item      -> the item's `description` verbatim
 *   2+ items    -> "<first.description> + N more"
 *
 * Uses the first item as the "headline" because `Order.items` is
 * stored in creation order and the first item is what the customer
 * thinks of as "the purchase" -- subsequent items in the same order
 * are add-ons (a pack bundle, a promo line). Surfacing the count as
 * a suffix rather than a prefix keeps the sentence readable.
 */
function describeItems(items: readonly OrderItem[]): string {
  const first = items[0];
  if (first === undefined) {
    return 'No items';
  }
  if (items.length === 1) {
    return first.description;
  }
  const additional = items.length - 1;
  return `${first.description} + ${additional} more`;
}