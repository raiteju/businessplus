/**
 * @businessplus/web -- PayPal cancel landing page (provider)
 *
 * Renders `/provider/checkout/cancel?flow=<credit|subscription>&orderId=<id>` --
 * the page the API's `handlePaypalCancel` handler redirects the browser
 * to when the customer clicks "Cancel" on PayPal's approval page.
 *
 * ─────────────────────────────────────────────────────────────
 * ROUTE PATH -- WHY `/provider/checkout/cancel`
 * ─────────────────────────────────────────────────────────────
 *
 *   Same rationale as `/provider/checkout/return`. See that page's
 *   file header ("ROUTE PATH") for the full context.
 *
 *   Short version: the two current checkout flows (credit pack
 *   purchase, subscription purchase) are both provider-initiated.
 *   The cancel page must therefore render under the PROVIDER route
 *   group so it inherits <ProviderHeader>. The API's
 *   `FLOW_ROUTES` map in `payment.controller.ts` is the source of
 *   truth for which flow routes to which frontend prefix.
 *
 *   A future customer-initiated flow (Phase 11 `job_payment`) will
 *   route to `/checkout/cancel` instead -- the customer route that
 *   still exists for exactly this reason.
 *
 * ─────────────────────────────────────────────────────────────
 * WHAT THIS PAGE DOES -- AND WHY THE CANCELLED ORDER IS NOT
 * "MARKED CANCELLED" HERE
 * ─────────────────────────────────────────────────────────────
 *
 *   DOES:
 *     - Validates the `orderId` query param
 *     - Fetches the Order (server-side, ownership-scoped)
 *     - Renders a status-appropriate message: cancelled-by-user,
 *       still pending, unexpectedly fulfilled (rare), or not-found
 *     - Offers "Try again" (back to credits / subscription) and
 *       "View Order History" links
 *
 *   DOES NOT:
 *     - Write `status: 'cancelled'` on the Order. That is done
 *       server-side by the reconciliation sweep (Phase 12), not
 *       by the browser. The cancel redirect is a UI event; the
 *       authoritative "this order is dead" decision belongs to
 *       the same process that owns every other Order transition.
 *
 *       A brief window exists where the customer sees "You
 *       cancelled" on this page while the Order row is still
 *       `pending` in the DB. That is correct -- the customer
 *       cancelled, the sweep confirms it later. The page's job
 *       is to inform the customer, not to persist state.
 *
 *     - Assume the order IS cancelled. PayPal is the authority on
 *       whether a payment was approved; a customer who clicks
 *       cancel and then somehow approves (double-tab, back-button
 *       race) produces a webhook the reconciliation pipeline
 *       processes normally. This page re-reads the current status
 *       and renders accordingly.
 *
 * ─────────────────────────────────────────────────────────────
 * THE `flow` PARAM IS INFORMATIONAL, NOT AUTHORITATIVE
 * ─────────────────────────────────────────────────────────────
 *
 *   `flow` tells us which page the customer came FROM (credit
 *   purchase or subscription). We use it ONLY to pick the right
 *   "Try again" destination link:
 *
 *     flow === 'subscription'  -> /provider/subscription
 *     flow === 'credit'        -> /provider/credits
 *     anything else / missing  -> /provider/credits (credit is the
 *                                 more common flow; no reason to
 *                                 make the customer hunt)
 *
 *   The decision of WHAT to render (cancelled vs. fulfilled vs.
 *   pending) is driven by the Order's `status` field, not by the
 *   `flow` param. A missing or malformed `flow` never affects the
 *   correctness of the page -- only which retry link we show.
 *
 *   Do NOT use `flow` to validate the order. The API's
 *   `paypalFlowParamsSchema` validates it on the API side (the
 *   redirect endpoint's params). By the time the browser lands here
 *   the validation has already passed; re-checking it here would
 *   just be redundant.
 */

import type { Metadata } from 'next';

import Link from 'next/link';

import type { Order } from '@businessplus/shared-types';

import { fetchOrder } from '../../../../../lib/payments';
import { requireSession } from '../../../../../lib/session';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Payment Cancelled',
  description: 'Your BusinessPlus purchase was cancelled.',
};

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface CheckoutCancelPageProps {
  readonly searchParams: Promise<{
    readonly flow?: string | readonly string[];
    readonly orderId?: string | readonly string[];
  }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function CheckoutCancelPage({
  searchParams,
}: CheckoutCancelPageProps) {
  // Auth gate. Signed-out visitors get bounced to /login. See the
  // return page's header for the reasoning -- identical here.
  await requireSession();

  const params = await searchParams;
  const orderId = readSingle(params.orderId);
  const flow = readSingle(params.flow);

  // Missing or blank orderId -- the customer landed here without a
  // valid redirect. Render a generic cancelled message without
  // trying to fetch a malformed id.
  if (orderId === null) {
    return <CancelledState flow={flow} order={null} />;
  }

  // `fetchOrder` returns `null` on 401 (session dropped mid-render)
  // and 404 (order missing OR not owned by this customer). A `null`
  // order on this page is expected in the "customer cancelled and
  // the order has not yet been recorded" race -- render the generic
  // cancelled state.
  const order = await fetchOrder(orderId);

  // The order is non-null AND `fulfilled`. That is the back-button
  // race: the customer approved, our webhook fired and fulfilled,
  // and the browser then landed here. Show the SUCCESS state --
  // the page's job is to reflect reality, not to insist on the
  // cancel narrative the URL implies.
  if (order !== null && order.status === 'fulfilled') {
    return <CompletedDespiteCancelState flow={flow} order={order} />;
  }

  return <CancelledState flow={flow} order={order} />;
}

// -----------------------------------------------------------------------------
// Cancelled state (default)
// -----------------------------------------------------------------------------

function CancelledState({
  flow,
  order,
}: {
  readonly flow: string | null;
  readonly order: Order | null;
}) {
  const retryHref = retryDestinationFor(flow);

  return (
    <div className="container">
      <div className={styles.card}>
        <div
          className={`${styles.statusIcon} ${styles.iconCancelled}`}
          aria-hidden="true"
        >
          <CancelIcon />
        </div>

        <h1 className={styles.title}>Purchase cancelled</h1>
        <p className={styles.body}>
          No money was taken. You can start the purchase again whenever
          you are ready.
        </p>

        <div className={styles.actions}>
          <Link href={retryHref} className={styles.primaryAction}>
            Try again
          </Link>
          <Link href="/account/orders" className={styles.secondaryAction}>
            View Order History
          </Link>
        </div>

        {order !== null && (
          <dl className={styles.meta}>
            <div className={styles.metaRow}>
              <dt className={styles.metaLabel}>Order</dt>
              <dd className={styles.metaValue}>
                #{order.id.slice(-8).toUpperCase()}
              </dd>
            </div>
            <div className={styles.metaRow}>
              <dt className={styles.metaLabel}>Status</dt>
              <dd className={styles.metaValue}>
                {statusLabel(order.status)}
              </dd>
            </div>
          </dl>
        )}
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Completed-despite-cancel state (rare back-button race)
// -----------------------------------------------------------------------------

function CompletedDespiteCancelState({
  flow,
  order,
}: {
  readonly flow: string | null;
  readonly order: Order;
}) {
  // Same destination choice as the return page's success branch --
  // send the customer back to where their action started.
  const nextHref = retryDestinationFor(flow);

  return (
    <div className="container">
      <div className={styles.card}>
        <div
          className={`${styles.statusIcon} ${styles.iconSuccess}`}
          aria-hidden="true"
        >
          <CheckIcon />
        </div>

        <h1 className={styles.title}>Payment actually completed</h1>
        <p className={styles.body}>
          It looks like the payment went through after all. Your{' '}
          {order.kind === 'credit_purchase' ? 'credits' : 'subscription'}{' '}
          {order.kind === 'credit_purchase'
            ? 'are now available'
            : 'is now active'}
          . Head back to continue where you left off.
        </p>

        <div className={styles.actions}>
          <Link href={nextHref} className={styles.primaryAction}>
            Continue
          </Link>
          <Link href="/account/orders" className={styles.secondaryAction}>
            View Order History
          </Link>
        </div>

        <dl className={styles.meta}>
          <div className={styles.metaRow}>
            <dt className={styles.metaLabel}>Order</dt>
            <dd className={styles.metaValue}>
              #{order.id.slice(-8).toUpperCase()}
            </dd>
          </div>
          <div className={styles.metaRow}>
            <dt className={styles.metaLabel}>Status</dt>
            <dd className={styles.metaValue}>{statusLabel(order.status)}</dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Private helpers
// -----------------------------------------------------------------------------

/**
 * Collapse a `string | string[] | undefined` searchParam into a
 * single string or `null`. Same helper as the return page.
 */
function readSingle(
  raw: string | readonly string[] | undefined,
): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string' || value.length === 0) {
    return null;
  }
  return value;
}

/**
 * Map the `flow` query param to the correct "Try again" destination.
 * See "THE `flow` PARAM IS INFORMATIONAL, NOT AUTHORITATIVE" in the
 * file header.
 *
 * Defaults to `/provider/credits` when `flow` is missing or
 * unrecognised -- the credit flow is the more common of the two.
 * A customer who wanted to buy a subscription can navigate one
 * click away from there.
 */
function retryDestinationFor(flow: string | null): string {
  if (flow === 'subscription') {
    return '/provider/subscription';
  }
  return '/provider/credits';
}

/**
 * Human-readable status label. Deliberately duplicated from
 * `OrderRow.tsx`'s `STATUS_LABEL` -- the labels are stable strings
 * and a shared module for six one-word values is over-abstraction
 * for two consumers. Revisit if a third consumer appears.
 */
function statusLabel(status: Order['status']): string {
  switch (status) {
    case 'pending':
      return 'Pending';
    case 'paid':
      return 'Paid';
    case 'fulfilled':
      return 'Fulfilled';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
    case 'refunded':
      return 'Refunded';
  }
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

function CancelIcon() {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M15 9l-6 6" />
      <path d="M9 9l6 6" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}