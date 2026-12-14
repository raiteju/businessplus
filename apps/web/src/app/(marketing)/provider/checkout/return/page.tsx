/**
 * @businessplus/web -- PayPal return landing page (provider)
 *
 * Renders `/provider/checkout/return?flow=<credit|subscription>&orderId=<id>` --
 * the page the API's `handlePaypalReturn` handler redirects the
 * browser to after the customer approves on PayPal's site.
 *
 * ─────────────────────────────────────────────────────────────
 * ROUTE PATH -- WHY `/provider/checkout/return`
 * ─────────────────────────────────────────────────────────────
 *
 *   This page lives under the PROVIDER route group so it renders
 *   <ProviderHeader>. The two current checkout flows (credit pack
 *   purchase, subscription purchase) are both provider-initiated --
 *   `POST /credits/purchase` and `POST /subscriptions/checkout` are
 *   gated by `authorize('provider')` on the API side.
 *
 *   HISTORICAL CONTEXT
 *
 *     This page originally lived at `/checkout/return` under the
 *     `(marketing)/(standard)` route group, which renders the
 *     CUSTOMER chrome (<MarketingHeader>). That was correct when
 *     the only buyers were customers. It is wrong now: a provider
 *     who just paid for a credit pack would land on the return page
 *     and see the customer chrome around it -- wrong header, wrong
 *     footer, wrong context.
 *
 *     The fix was to move this file to the provider route group.
 *     The API's `buildFrontendRedirectUrl` (see
 *     `payment.controller.ts`) was updated to match. When a
 *     customer-initiated flow lands (Phase 11's `job_payment`), the
 *     API will route THAT flow to `/checkout/*` instead -- the
 *     customer route that still exists for exactly this reason.
 *
 *   The API's `FLOW_ROUTES` map is the single source of truth for
 *   which flow goes where. See `payment.controller.ts`'s
 *   "RETURN / CANCEL REDIRECT TARGET" section.
 *
 * ─────────────────────────────────────────────────────────────
 * WHAT THIS PAGE DOES -- AND DELIBERATELY DOES NOT DO
 * ─────────────────────────────────────────────────────────────
 *
 *   DOES:
 *     - Validates the `orderId` query param
 *     - Fetches the Order (server-side, ownership-scoped)
 *     - Renders a status-appropriate message: success, still
 *       processing, failed, or not-found
 *     - Offers the customer a link to `/account/orders` and a
 *       "Check again" link that re-renders this page (a full
 *       navigation triggers a fresh server fetch)
 *
 *   DOES NOT:
 *     - Perform fulfillment. Fulfillment is webhook-driven -- see
 *       `paypal-webhook.service.ts`. The customer's browser
 *       redirect from PayPal is a UI event that arrives
 *       asynchronously with respect to the webhook. The two
 *       frequently arrive within milliseconds of each other, but
 *       the ORDER is not guaranteed to be `fulfilled` when the
 *       browser lands here. The common case is that it is still
 *       `pending` or has just flipped to `paid`.
 *
 *     - Call PayPal to confirm. The webhook is the source of truth.
 *       A synchronous confirm would duplicate work the webhook
 *       already does, add a rate-limit exposure, and create a
 *       second path that could disagree with the webhook.
 *
 * ─────────────────────────────────────────────────────────────
 * WHY THE PAGE IS A SERVER COMPONENT WITH NO POLLING
 * ─────────────────────────────────────────────────────────────
 *
 *   The tempting design is a client island that polls
 *   `GET /payments/orders/:id` every 2 seconds until `status` leaves
 *   `pending`. That works, but it needs a Route Handler (the
 *   authenticated read is server-only -- see Lesson #353, the media
 *   library's three-layer split) plus a client wrapper plus lifecycle
 *   cleanup. Roughly 3 extra files for a page the customer usually
 *   sees for less than 2 seconds.
 *
 *   The simpler correct answer: render the current status, offer a
 *   "Check again" link. The link is a plain `<a href>` that causes a
 *   full navigation -- the Server Component re-runs, `fetchOrder`
 *   re-reads (no `React.cache()` per its file header), and the page
 *   shows the fresh status.
 *
 *   If polling becomes a real need (measured, not guessed), it is a
 *   small follow-up slice. Today it would be premature.
 *
 * ─────────────────────────────────────────────────────────────
 * SESSION + OWNERSHIP
 * ─────────────────────────────────────────────────────────────
 *
 *   The API's return handler (`handlePaypalReturn`) is PUBLIC -- it
 *   does not require auth, because the customer's cookie may not
 *   flow across the PayPal-to-API origin hop. The final ownership
 *   check happens HERE: the page requires a session, and
 *   `fetchOrder` is scoped by the caller's `userId` on the API side.
 *   A customer who is not the order's owner gets a 404 from the API
 *   (ownership violations yield 404 by contract) and this page
 *   renders the not-found state.
 *
 *   A signed-out visitor is redirected to `/login` by
 *   `requireSession()`. In the common case (session still valid on
 *   return), the customer lands here authenticated.
 *
 * ─────────────────────────────────────────────────────────────
 * iconClass TYPE -- `string | undefined`
 * ─────────────────────────────────────────────────────────────
 *
 *   `StatusView.iconClass` is typed `string | undefined`, not `string`.
 *   Reason: every CSS Module class lookup (`styles.iconSuccess`,
 *   etc.) resolves to `string | undefined` under the codebase's
 *   `noUncheckedIndexedAccess: true` setting. Declaring the field
 *   as `string` would make six assignments fail the compile.
 *
 *   The JSX that consumes it uses the same conditional-className
 *   pattern as `OrderRow.tsx`'s `statusClass` -- see the
 *   `OrderStatusState` body below. A direct template literal
 *   interpolation would stringify `undefined` as the literal text
 *   "undefined" in the class attribute; the conditional drops the
 *   class cleanly instead.
 */

import type { Metadata } from 'next';

import Link from 'next/link';

import type { Order } from '@businessplus/shared-types';

import { fetchOrder } from '../../../../../lib/payments';
import { requireSession } from '../../../../../lib/session';

import { AutoRefresh } from './AutoRefresh';
import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Payment Status',
  description: 'Confirming your BusinessPlus payment with PayPal.',
};

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface CheckoutReturnPageProps {
  readonly searchParams: Promise<{
    readonly flow?: string | readonly string[];
    readonly orderId?: string | readonly string[];
  }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function CheckoutReturnPage({
  searchParams,
}: CheckoutReturnPageProps) {
  // Auth gate. Signed-out visitors get bounced to /login -- same
  // posture as every other authenticated page.
  await requireSession();

  const params = await searchParams;
  const orderId = readSingle(params.orderId);

  // Missing or blank orderId -- the customer landed here without a
  // valid redirect. Show the not-found state rather than fetching
  // with an empty id.
  if (orderId === null) {
    return <NotFoundState />;
  }

  // `fetchOrder` returns `null` on 401 (session dropped mid-render)
  // and 404 (order missing OR not owned by this customer).
  const order = await fetchOrder(orderId);

  if (order === null) {
    return <NotFoundState />;
  }

  return <OrderStatusState order={order} />;
}

// -----------------------------------------------------------------------------
// Status states
// -----------------------------------------------------------------------------

function OrderStatusState({ order }: { readonly order: Order }) {
  const view = describeStatus(order);

  const iconClass =
    view.iconClass !== undefined
      ? `${styles.statusIcon} ${view.iconClass}`
      : styles.statusIcon;

  return (
    <div className="container">
      {/* Pending/paid orders settle via the PayPal webhook a few
          seconds after the redirect -- re-fetch automatically so the
          user never has to click "Check again". */}
      {view.showRetryLink && <AutoRefresh />}
      <div className={styles.card}>
        <div className={iconClass} aria-hidden="true">
          {view.icon}
        </div>

        <h1 className={styles.title}>{view.title}</h1>
        <p className={styles.body}>{view.body}</p>

        <div className={styles.actions}>
          {view.showRetryLink && (
            <a href={currentUrl(order.id)} className={styles.primaryAction}>
              Check again
            </a>
          )}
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
            <dd className={styles.metaValue}>{view.statusLabel}</dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

function NotFoundState() {
  // Same conditional pattern as `OrderStatusState` above.
  const iconClass = `${styles.statusIcon} ${styles.iconError}`;

  return (
    <div className="container">
      <div className={styles.card}>
        <div className={iconClass} aria-hidden="true">
          <AlertIcon />
        </div>

        <h1 className={styles.title}>Order not found</h1>
        <p className={styles.body}>
          We could not find that order on your account. If you just
          completed a payment, please check your Order History -- it
          may take a moment to appear.
        </p>

        <div className={styles.actions}>
          <Link href="/account/orders" className={styles.primaryAction}>
            View Order History
          </Link>
          <Link href="/dashboard" className={styles.secondaryAction}>
            Back to dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Status view model
// -----------------------------------------------------------------------------

interface StatusView {
  readonly title: string;
  readonly body: string;
  readonly statusLabel: string;
  readonly icon: React.ReactNode;

  /**
   * Optional CSS Module class for the status icon's color variant.
   * Typed `string | undefined` because CSS Module lookups resolve
   * to that under `noUncheckedIndexedAccess`. See the file header
   * ("iconClass TYPE") for why.
   */
  readonly iconClass: string | undefined;

  readonly showRetryLink: boolean;
}

/**
 * Map an Order's `status` to the customer-facing message for this
 * landing page.
 *
 * The mapping is context-specific: this page is viewed IMMEDIATELY
 * after the customer returns from PayPal's approval page, so
 * `pending` and `paid` are both read as "your payment went through,
 * we are applying the purchase now" rather than as a stalled state.
 * The Order History list, by contrast, reads `pending` as "awaiting
 * approval" -- a different context with a different message.
 */
function describeStatus(order: Order): StatusView {
  switch (order.status) {
    case 'fulfilled':
      return {
        title: 'Payment confirmed',
        body:
          order.kind === 'credit_purchase'
            ? 'Your credits are now available. Head back to your dashboard to start responding to leads.'
            : 'Your subscription is now active. Head back to your dashboard to start responding to leads.',
        statusLabel: 'Fulfilled',
        icon: <CheckIcon />,
        iconClass: styles.iconSuccess,
        showRetryLink: false,
      };

    case 'paid':
      return {
        title: 'Payment received',
        body:
          'We received your payment and are applying it to your account right now. This usually takes a few seconds -- this page updates automatically.',
        statusLabel: 'Paid',
        icon: <ClockIcon />,
        iconClass: styles.iconProcessing,
        showRetryLink: true,
      };

    case 'pending':
      return {
        title: 'Confirming your payment',
        body:
          'PayPal is finalizing your payment. This usually takes a few seconds -- this page updates automatically.',
        statusLabel: 'Pending',
        icon: <ClockIcon />,
        iconClass: styles.iconProcessing,
        showRetryLink: true,
      };

    case 'failed':
      return {
        title: 'Payment failed',
        body:
          'PayPal could not complete the payment. No money was taken. You can try again from the credits or subscription page.',
        statusLabel: 'Failed',
        icon: <AlertIcon />,
        iconClass: styles.iconError,
        showRetryLink: false,
      };

    case 'cancelled':
      return {
        title: 'Payment cancelled',
        body:
          'This order was cancelled. No money was taken. You can try again from the credits or subscription page.',
        statusLabel: 'Cancelled',
        icon: <AlertIcon />,
        iconClass: styles.iconError,
        showRetryLink: false,
      };

    case 'refunded':
      return {
        title: 'Order refunded',
        body:
          'This order was refunded. The amount has been returned to your original payment method.',
        statusLabel: 'Refunded',
        icon: <AlertIcon />,
        iconClass: styles.iconError,
        showRetryLink: false,
      };
  }
}

// -----------------------------------------------------------------------------
// Private helpers
// -----------------------------------------------------------------------------

/**
 * Collapse a `string | string[] | undefined` searchParam into a
 * single string or `null`. The array case happens when a key
 * appears more than once on the query string; we take the first
 * value and let the API's ownership check reject anything bad.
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
 * Build the URL of this same page for the "Check again" link.
 *
 * The `flow` param is dropped -- it is informational only on the
 * frontend. A fresh fetch of the order is all the re-render needs.
 */
function currentUrl(orderId: string): string {
  return `/provider/checkout/return?orderId=${encodeURIComponent(orderId)}`;
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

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

function ClockIcon() {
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
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function AlertIcon() {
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
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
      <circle cx="12" cy="12" r="9" />
    </svg>
  );
}