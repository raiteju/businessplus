/**
 * @businessplus/web - payment Server Actions
 *
 * Two checkout-initiation actions on the payment module:
 *
 *   createCreditPurchaseCheckout(packSize)     POST /payments/credits/purchase
 *                                               provider buys a credit pack
 *
 *   createSubscriptionCheckout(input)          POST /payments/subscriptions/checkout
 *                                               provider starts a subscription
 *
 * Both return a `CheckoutResult` -- `{ orderId, approvalUrl }` -- and
 * the caller redirects the browser to `approvalUrl` (a full
 * `window.location.href` navigation to PayPal's hosted approval page).
 *
 * ---------------------------------------------------------------------
 * WHY SERVER ACTIONS, NOT ROUTE HANDLERS
 * ---------------------------------------------------------------------
 *
 *   Same rationale as `lib/actions/quote-request.action.ts`: Server
 *   Actions are the API for authenticated writes originated from our
 *   own Client Components. Route Handlers are reserved for external
 *   clients (mobile, webhooks, partner integrations).
 *
 * ---------------------------------------------------------------------
 * RETURN TYPE -- DISCRIMINATED UNION, NOT THROW
 * ---------------------------------------------------------------------
 *
 *   Server Actions that throw produce opaque error overlays in dev
 *   and generic 500s in production. Every branch returns a
 *   discriminated union instead:
 *
 *     { success: true; orderId; approvalUrl }         <- happy path
 *     { success: false; code; message; errors? }      <- failure
 *
 *   The Client Component branches on `success`. When `false`, it can
 *   inspect `code` to make a UX decision, or render `message` in a
 *   toast. `errors` carries field-level validation entries from the
 *   API's 422 body.
 *
 *   The failure shape MATCHES `quote-request.action.ts` field-for-field
 *   (`code` + `message` + optional `errors`). The handoff text
 *   describes the field as `error`, but the actual codebase uses
 *   `message`. The codebase wins (Lesson #354 posture: verify the
 *   real file, not the handoff's memory of it).
 *
 * ---------------------------------------------------------------------
 * NO REDIRECT FROM THE ACTIONS
 * ---------------------------------------------------------------------
 *
 *   Same posture as `quote-request.action.ts`. The natural instinct
 *   is to `redirect(approvalUrl)` from a Server Action. We do NOT,
 *   because:
 *
 *     1. The `NEXT_REDIRECT` error that `redirect()` throws is
 *        intercepted by the caller's try/catch unless the caller
 *        re-throws it (see `CityPickerModal.tsx` for the exact bug).
 *
 *     2. PayPal approval is a FULL-PAGE cross-origin navigation.
 *        `next/navigation`'s `redirect()` is designed for
 *        same-origin router transitions and is a poor fit for an
 *        external URL. The correct primitive is a raw
 *        `window.location.href = approvalUrl` on the client.
 *
 *   The Client Component receives `approvalUrl` and performs the
 *   navigation itself. This also keeps the action testable in
 *   isolation (no browser-side side effect leaks into the action).
 *
 * ---------------------------------------------------------------------
 * NO REVALIDATION ON THESE ACTIONS
 * ---------------------------------------------------------------------
 *
 *   `quote-request.action.ts` calls `revalidatePath('/', 'layout')`
 *   on success because the submit is a same-session state change:
 *   the header cart badge must drop to zero, the /cart page must
 *   flip to its empty state.
 *
 *   Checkout initiation has no same-session state change. The Order
 *   is created server-side as `pending`; it stays `pending` until
 *   PayPal redirects the browser back AND the webhook fires. There
 *   is nothing on the current page that changes when we return the
 *   approvalUrl -- the user is about to leave the page entirely.
 *
 *   Revalidation belongs on the ORDER list page after the return
 *   redirect lands, not here. The `/checkout/return` page re-fetches
 *   the order on every render (see `lib/payments.ts` -- no
 *   React.cache), so it picks up the fulfillment transition on its
 *   own.
 *
 * ---------------------------------------------------------------------
 * WHY packSize IS A PRIMITIVE NUMBER, NOT AN OBJECT
 * ---------------------------------------------------------------------
 *
 *   'use server' files can ONLY export async functions -- types
 *   cannot be re-exported. A caller cannot import an input interface
 *   from here, so the choice is between:
 *
 *     (a) accept `packSize: number`
 *     (b) accept an object and let the caller inline its shape
 *
 *   Option (a) is cleaner: the argument list is the contract. The
 *   credit pack size is a single integer; there is no second field
 *   to justify an object wrapper. Same for subscription tier and
 *   billingPeriod, but there we HAVE a shared-types input
 *   (`CreateSubscriptionCheckoutInput`) already declared by the API,
 *   so we import it -- using the shared type is the correct call
 *   when one exists (Codebase Rule: "Never declare a local interface
 *   to shape an API response").
 */

'use server';

import type {
  ChangeSubscriptionPlanInput,
  ChangeSubscriptionPlanResult,
  CheckoutResult,
  CreateSubscriptionCheckoutInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Module-private constants
// -----------------------------------------------------------------------------

/** API path for the credits purchase endpoint. */
const CREDITS_PURCHASE_PATH = '/payments/credits/purchase';

/** API path for the subscription checkout endpoint. */
const SUBSCRIPTION_CHECKOUT_PATH = '/payments/subscriptions/checkout';

// -----------------------------------------------------------------------------
// Module-private result types
//
// NOT exported. 'use server' rule: types cannot be exported -- callers
// use `Awaited<ReturnType<typeof functionName>>`.
// -----------------------------------------------------------------------------

/**
 * Shared failure shape. `code` is the stable machine-readable
 * identifier; `message` is human-readable; `errors` carries
 * field-level validation entries when the API returned a 422.
 *
 * Field-for-field identical to `ActionResultFailure` in
 * `quote-request.action.ts`.
 */
type PaymentActionResultFailure = {
  readonly success: false;
  readonly code: string;
  readonly message: string;
  readonly errors?: readonly string[];
};

/**
 * Success branch of both checkout actions. Mirrors the API's
 * `CheckoutResult` wire contract -- the Server Action does not
 * reshape it, so a caller receiving this type can treat it as the
 * same object.
 */
type CheckoutSuccess = {
  readonly success: true;
  readonly orderId: string;
  readonly approvalUrl: string;
};

type CheckoutActionResult = CheckoutSuccess | PaymentActionResultFailure;

// -----------------------------------------------------------------------------
// Module-private helpers
// -----------------------------------------------------------------------------

/**
 * Convert a thrown value into the failure half of a result union.
 * Shared by both actions; identical shape to `toFailure` in
 * `quote-request.action.ts`.
 */
function toFailure(err: unknown): PaymentActionResultFailure {
  if (err instanceof ApiError) {
    return {
      success: false,
      code: err.code,
      message: err.message,
      ...(err.errors !== undefined ? { errors: err.errors } : {}),
    };
  }

  return {
    success: false,
    code: 'UNKNOWN_ERROR',
    message:
      err instanceof Error
        ? err.message
        : 'Something went wrong. Please try again.',
  };
}

/**
 * Collapse the API's `CheckoutResult` into the action's success
 * branch. Extracted so both actions produce identical shapes without
 * duplicating the field mapping.
 */
function toCheckoutSuccess(result: CheckoutResult): CheckoutSuccess {
  return {
    success: true,
    orderId: result.orderId,
    approvalUrl: result.approvalUrl,
  };
}

// -----------------------------------------------------------------------------
// Credit purchase
// -----------------------------------------------------------------------------

/**
 * Initiate a credit-pack purchase for the signed-in provider.
 *
 * The API side effects (`createCreditPurchaseCheckout` in
 * `payment.service.ts`):
 *   - Validates `packSize` against the known pack catalog. Unknown
 *     sizes yield 400 `INVALID_PACK_SIZE`.
 *   - Creates an Order document with status `pending`.
 *   - Calls PayPal to create an order on THEIR side.
 *   - Returns `{ orderId, approvalUrl }` -- the orderId is OURS
 *     (the Mongo `_id`), the approvalUrl is PayPal's hosted page.
 *
 * The credits are granted LATER, on the `PAYMENT.CAPTURE.COMPLETED`
 * webhook. This action only initiates.
 *
 * The caller (a Client Component) should:
 *   1. Branch on `result.success`.
 *   2. On failure, render `result.message` (and `result.errors` if
 *      present -- usually empty for a 400).
 *   3. On success, navigate with `window.location.href =
 *      result.approvalUrl` -- a full-page cross-origin redirect to
 *      PayPal. Do NOT use `next/navigation`'s `redirect()`.
 *
 * @param packSize - the credit pack size to purchase. Must be a
 *   positive integer matching a known pack in the API's catalog.
 */
export async function createCreditPurchaseCheckout(
  packSize: number,
): Promise<CheckoutActionResult> {
  try {
    const result = await authedApiFetch<CheckoutResult>(
      CREDITS_PURCHASE_PATH,
      {
        method: 'POST',
        body: { packSize },
      },
    );

    return toCheckoutSuccess(result);
  } catch (err) {
    return toFailure(err);
  }
}

// -----------------------------------------------------------------------------
// Subscription checkout
// -----------------------------------------------------------------------------

/**
 * Initiate a subscription purchase for the signed-in provider.
 *
 * The API side effects (`createSubscriptionCheckout` in
 * `payment.service.ts`):
 *   - Reads the PayPal plan ID for the requested (tier, billingPeriod)
 *     pair from `PlatformConfig`. Missing plan IDs yield 500
 *     `PAYPAL_PLAN_NOT_CONFIGURED`.
 *   - Creates an Order document with status `pending`.
 *   - Calls PayPal to create a SUBSCRIPTION (not an order) on their
 *     side.
 *   - Returns `{ orderId, approvalUrl }`.
 *
 * The Subscription row is created LATER, on the
 * `BILLING.SUBSCRIPTION.ACTIVATED` webhook. This action only
 * initiates.
 *
 * The caller should navigate with `window.location.href =
 * result.approvalUrl`. See `createCreditPurchaseCheckout` above for
 * the redirect rationale.
 *
 * `input.tier` excludes `'inactive'` per the shared-types contract on
 * `CreateSubscriptionCheckoutInput` -- the API's Zod schema
 * (`createSubscriptionCheckoutBodySchema`) rejects it as well. The
 * compiler enforces this via the input type.
 *
 * @param input - `{ tier: 'limited' | 'full', billingPeriod:
 *   'monthly' | 'quarterly' | 'yearly' }`. Use the shared-types
 *   `CreateSubscriptionCheckoutInput` -- do NOT declare a local
 *   interface.
 */
export async function createSubscriptionCheckout(
  input: CreateSubscriptionCheckoutInput,
): Promise<CheckoutActionResult> {
  try {
    const result = await authedApiFetch<CheckoutResult>(
      SUBSCRIPTION_CHECKOUT_PATH,
      {
        method: 'POST',
        body: input,
      },
    );

    return toCheckoutSuccess(result);
  } catch (err) {
    return toFailure(err);
  }
}

// ---------------------------------------------------------------------------
// Subscription management
// ---------------------------------------------------------------------------

type SimpleSuccess = { readonly success: true };

type ChangePlanSuccess = {
  readonly success: true;
  /** PayPal consent page; null when the change applied without one. */
  readonly approvalUrl: string | null;
};

/**
 * Cancel the provider's plan. PayPal stops billing now; the plan stays
 * active until the end of the current period.
 */
export async function cancelSubscription(): Promise<
  SimpleSuccess | PaymentActionResultFailure
> {
  try {
    await authedApiFetch<unknown>('/payments/subscriptions/cancel', {
      method: 'POST',
    });
    return { success: true };
  } catch (err) {
    return toFailure(err);
  }
}

/**
 * Switch to another tier and/or billing period. The caller must send
 * the browser to `approvalUrl` (PayPal re-consent) when it is set.
 */
export async function changeSubscriptionPlan(
  input: ChangeSubscriptionPlanInput,
): Promise<ChangePlanSuccess | PaymentActionResultFailure> {
  try {
    const result = await authedApiFetch<ChangeSubscriptionPlanResult>(
      '/payments/subscriptions/change',
      { method: 'POST', body: input },
    );
    return { success: true, approvalUrl: result.approvalUrl };
  } catch (err) {
    return toFailure(err);
  }
}
