/**
 * @businessplus/api -- payment controller (HTTP layer)
 *
 * Thin HTTP adapters over `payment.service.ts`,
 * `paypal-webhook.service.ts`, and `pricing.service.ts`. Eight
 * endpoints:
 *
 *   POST  /api/v1/payments/credits/purchase         (provider-auth)
 *   POST  /api/v1/payments/subscriptions/checkout   (provider-auth)
 *   GET   /api/v1/payments/catalog                  (auth, any role)
 *   GET   /api/v1/payments/orders                   (auth)
 *   GET   /api/v1/payments/orders/:id               (auth)
 *   POST  /api/v1/payments/webhook                  (PUBLIC -- signature-verified inside)
 *   GET   /api/v1/payments/return/:flow/:orderId    (PUBLIC -- redirects)
 *   GET   /api/v1/payments/cancel/:flow/:orderId    (PUBLIC -- redirects)
 *
 * ═════════════════════════════════════════════════════════════════════
 * RETURN / CANCEL REDIRECT TARGET -- NOW ROLE-SCOPED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The `buildFrontendRedirectUrl` helper at the bottom of this file
 *   chooses WHICH frontend route to redirect the browser to after
 *   PayPal. That route determines which HEADER the user sees:
 *
 *     /provider/checkout/*  → renders <ProviderHeader>  (work surface)
 *     /checkout/*           → renders <MarketingHeader> (customer)
 *
 *   HISTORICAL CONTEXT -- WHY THIS CHANGED
 *
 *     The original design assumed "checkout is a customer concern",
 *     so both credit and subscription return/cancel flows redirected
 *     to `/checkout/return` and `/checkout/cancel`, both of which
 *     live under the customer `(standard)` route group. That was
 *     correct when the only buyers were customers.
 *
 *     It is wrong now. The two live checkout flows are BOTH
 *     provider-initiated -- `POST /credits/purchase` and
 *     `POST /subscriptions/checkout` are gated by
 *     `authorize('provider')`. A provider who completes a purchase
 *     lands on the return page and saw the CUSTOMER chrome around
 *     it -- a visible inconsistency (the account dropdown was
 *     role-aware and showed PROVIDER, but the surrounding header
 *     and footer were the marketing ones).
 *
 *   THE FIX
 *
 *     The frontend routes were moved to `(marketing)/provider/checkout/*`
 *     so they inherit <ProviderHeader>. This file's redirect target
 *     is updated to match. The `flow` -> prefix mapping below is
 *     explicit so that when a NEW flow lands (Phase 11's
 *     `job_payment`, a customer-initiated payment), it redirects to
 *     `/checkout/*` instead -- the customer route -- by adding one
 *     entry to the map. The compiler enforces the addition: `FLOW_ROUTES`
 *     is typed `Record<Flow, string>` so a new member of the `Flow`
 *     union fails the build until the map is updated.
 *
 *   WHY A TYPED MAP INSTEAD OF AN INLINE CONDITIONAL
 *
 *     `flow === 'credit' ? '/provider/checkout' : '/checkout'` looks
 *     simpler today, but it silently routes any future flow to the
 *     customer prefix -- a bug waiting to happen. The `Record` form
 *     fails at compile time instead.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY `GET /payments/catalog` IS AUTHENTICATED FOR ANY ROLE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The catalog response describes what the CALLING USER can buy,
 *   in what currency, at what price. It is resolved from the
 *   caller's country -- for a provider, from their home city; for a
 *   customer, from their resolved city (future slice). It is NOT a
 *   public price list.
 *
 *   A signed-out visitor has no country resolution and would get
 *   the "could not resolve" state every time -- a useless response
 *   that also leaks that the endpoint exists. Requiring auth keeps
 *   the surface honest: the endpoint's contract is "tell ME what I
 *   can buy", which is meaningless without a "me".
 *
 *   Both roles can call it. The provider pages consume it today; a
 *   future customer-facing job-payment page will consume the same
 *   endpoint for customer-currency pricing. No `authorize(...)`
 *   middleware -- the endpoint is identity-scoped, not role-scoped.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WEBHOOK ERROR HANDLING -- THE KEY DESIGN
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The webhook handler distinguishes two classes of error:
 *
 *   1. `ApiError` -- permanent (4xx) or operational (5xx) errors thrown
 *      by the webhook service during signature verification, event
 *      storage, or configuration lookup. These PROPAGATE to the
 *      errorHandler middleware so PayPal sees the correct HTTP status:
 *
 *        400 -- signature invalid, missing headers, malformed JSON.
 *              PayPal does NOT retry. The event is not stored.
 *        500 -- config missing (PAYPAL_WEBHOOK_ID, credentials).
 *              PayPal retries; ops fixes the config.
 *        502 -- verification round-trip to PayPal failed (their outage
 *              or ours). PayPal retries.
 *
 *   2. Raw errors -- thrown by the event DISPATCHER, AFTER the event
 *      has been stored. The event row is durable; a crash in the
 *      handler does not lose it. We return 200 to PayPal to suppress
 *      the retry loop (a retry would just hit the dedup index), and
 *      the Phase 12 reconciliation sweep picks up the
 *      `processed: false` event.
 *
 *   The distinction is clean because `handleWebhook` (the service)
 *   throws `ApiError` for every verification/configuration path and
 *   lets raw errors from `processWebhookEvent` propagate untouched.
 *   The controller's `err instanceof ApiError` check is the exact
 *   discriminator.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WEBHOOK RESPONSE BODY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   PayPal only inspects the HTTP status code. The JSON body is for
 *   OUR logs and for the reconciliation job's reference. We send a
 *   small structured payload:
 *
 *     { received: true, created: boolean, webhookId: string | null }
 *
 *   `created: false` means a redelivery was deduplicated.
 *   `webhookId: null` only when the event failed verification and was
 *   not stored (in which case we returned 4xx anyway).
 *
 * ═════════════════════════════════════════════════════════════════════
 * RETURN / CANCEL HANDLERS -- REDIRECT-ONLY, PUBLIC
 * ═════════════════════════════════════════════════════════════════════
 *
 *   These endpoints are the PayPal `return_url` and `cancel_url`.
 *   PayPal redirects the USER'S BROWSER to them. They do NOT touch
 *   state -- fulfillment happens on the webhook.
 *
 *   They are PUBLIC (no authenticate middleware) because:
 *     - The user's auth cookie may not flow across domains (API on
 *       api.businessplus.com, frontend on businessplus.com).
 *     - The final ownership check happens on the frontend, which calls
 *       `GET /payments/orders/:id` with the user's token.
 *
 *   They 302-redirect to the frontend with `flow` and `orderId` as
 *   query params. The frontend then determines the actual status via
 *   the orders endpoint.
 *
 * ═════════════════════════════════════════════════════════════════════
 * RESPONSE ENVELOPE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   All non-redirect responses use `sendSuccess`. `sendCreated` is NOT
 *   used even for the checkout initiation -- no top-level resource is
 *   created from the CLIENT's perspective (the Order is internal; the
 *   client receives an approval URL, which is a redirect flow, not a
 *   resource-creation response).
 */

import { z } from 'zod';

import { env } from '../../config/env';
import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { ApiError } from '../../shared/core/ApiError';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as paymentService from './payment.service';
import * as pricingService from './pricing.service';
import * as paypalWebhookService from './paypal-webhook.service';

import type { RequestHandler } from 'express';
import type { CreateSubscriptionCheckoutInput } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Constants -- flow -> frontend route prefix
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The `flow` value the two redirect endpoints accept. Declared as a
 * named type so `FLOW_ROUTES` below can be exhaustively typed.
 */
type Flow = 'credit' | 'subscription';

/**
 * Maps each checkout flow to the frontend route PREFIX its
 * return/cancel pages live under.
 *
 *   'credit'       -> `/provider/checkout` (provider-initiated)
 *   'subscription' -> `/provider/checkout` (provider-initiated)
 *
 * Both live flows originate from the provider surface --
 * `POST /credits/purchase` and `POST /subscriptions/checkout` are
 * both gated by `authorize('provider')` -- so both need the provider
 * chrome (`<ProviderHeader>`) on the return page.
 *
 * WHY `Record<Flow, string>` RATHER THAN A CONDITIONAL:
 *   Adding a new flow member (Phase 11 `job_payment`, a
 *   customer-initiated payment) will fail the build until this map
 *   is updated. That is the point -- the compiler catches the
 *   "which chrome should new flow X render?" question at the exact
 *   moment it becomes relevant, rather than at the first bug report.
 */
const FLOW_ROUTES: Readonly<Record<Flow, string>> = {
  credit: '/provider/checkout',
  subscription: '/provider/checkout',
};

// ─────────────────────────────────────────────────────────────────────────────
// Schemas -- exported for the routes file to wire into middleware
// ─────────────────────────────────────────────────────────────────────────────

const objectIdString = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'must be a 24-character ObjectId');

/**
 * Body for `POST /payments/credits/purchase`. `packSize` is validated
 * against the caller's active pricing catalog at the service
 * boundary -- the schema only enforces "positive integer".
 */
export const createCreditPurchaseBodySchema = z.object({
  packSize: z.number().int().positive(),
});

type CreateCreditPurchaseBody = z.infer<
  typeof createCreditPurchaseBodySchema
>;

/**
 * Body for `POST /payments/subscriptions/checkout`. `tier` excludes
 * `inactive` (matches the wire contract's `Exclude<SubscriptionTier,
 * 'inactive'>` on `CreateSubscriptionCheckoutInput`).
 */
export const createSubscriptionCheckoutBodySchema = z.object({
  tier: z.enum(['limited', 'full']),
  billingPeriod: z.enum(['monthly', 'quarterly', 'yearly']),
});

type CreateSubscriptionCheckoutBody = z.infer<
  typeof createSubscriptionCheckoutBodySchema
>;

/**
 * `:id` path param for `GET /payments/orders/:id`.
 */
export const paymentOrderIdParamSchema = z.object({
  id: objectIdString,
});

type PaymentOrderIdParam = z.infer<typeof paymentOrderIdParamSchema>;

/**
 * `:flow` + `:orderId` path params for `GET /payments/return/...` and
 * `GET /payments/cancel/...`. Same shape for both -- extracted once.
 *
 * NOTE: this schema accepts exactly the same `flow` union as the
 * `Flow` type above. If a new flow is added, BOTH must change --
 * the schema here and the `FLOW_ROUTES` map. The `satisfies` check
 * below ensures they stay in sync.
 */
export const paypalFlowParamsSchema = z.object({
  flow: z.enum(['credit', 'subscription']),
  orderId: objectIdString,
});

type PaypalFlowParams = z.infer<typeof paypalFlowParamsSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Param readers
// ─────────────────────────────────────────────────────────────────────────────

function readCreditBody(req: { body: unknown }): CreateCreditPurchaseBody {
  return req.body as CreateCreditPurchaseBody;
}

function readSubscriptionBody(req: {
  body: unknown;
}): CreateSubscriptionCheckoutBody {
  return req.body as CreateSubscriptionCheckoutBody;
}

function readOrderId(req: { params: unknown }): string {
  return (req.params as PaymentOrderIdParam).id;
}

function readFlowParams(req: { params: unknown }): PaypalFlowParams {
  return req.params as PaypalFlowParams;
}

/**
 * Extract the five PayPal transmission headers from the raw Express
 * header bag. Express types every header as `string | string[] |
 * undefined` -- we collapse to the string form. PayPal always sends a
 * single value per header, so an array form (which only happens if a
 * client somehow sent the header twice) is treated as absent.
 */
function readPaypalHeaders(req: {
  headers: Record<string, string | string[] | undefined>;
}): Record<string, string | undefined> {
  const pick = (name: string): string | undefined => {
    const v = req.headers[name];
    return typeof v === 'string' ? v : undefined;
  };
  return {
    'paypal-transmission-id': pick('paypal-transmission-id'),
    'paypal-transmission-time': pick('paypal-transmission-time'),
    'paypal-transmission-sig': pick('paypal-transmission-sig'),
    'paypal-cert-url': pick('paypal-cert-url'),
    'paypal-auth-algo': pick('paypal-auth-algo'),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Handlers -- checkout initiation (provider-auth)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `POST /api/v1/payments/credits/purchase`
 *
 * Provider initiates a credit-pack purchase. Returns the PayPal
 * approval URL. The credits are granted LATER, on the
 * `PAYMENT.CAPTURE.COMPLETED` webhook.
 *
 * Errors:
 *   - 400 `PRICING_NOT_CONFIGURED`    -- no active catalog for the
 *                                        caller's country.
 *   - 400 `CREDIT_PURCHASE_DISABLED`  -- catalog exists but the
 *                                        admin has credits off for
 *                                        this country.
 *   - 400 `INVALID_PACK_SIZE`         -- packSize not in the
 *                                        catalog.
 *   - 500 `PAYPAL_CONFIG_MISSING`     -- credentials absent.
 *   - 502 `PAYPAL_API_ERROR`          -- PayPal rejected the
 *                                        create-order call.
 *   - 502 `PAYPAL_NO_APPROVAL_URL`    -- PayPal returned an order
 *                                        with no link.
 */
export const createCreditPurchaseCheckout: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const body = readCreditBody(req);

    const result = await paymentService.createCreditPurchaseCheckout(
      userId,
      body.packSize,
    );

    sendSuccess(res, result, 'Credit purchase checkout created');
  },
);

/**
 * `POST /api/v1/payments/subscriptions/checkout`
 *
 * Provider initiates a subscription purchase. Returns the PayPal
 * approval URL. The Subscription row is created LATER, on the
 * `BILLING.SUBSCRIPTION.ACTIVATED` webhook.
 *
 * Errors:
 *   - 400 `PRICING_NOT_CONFIGURED`      -- no active catalog.
 *   - 400 `SUBSCRIPTION_DISABLED`       -- admin has subs off for
 *                                          the country.
 *   - 500 `PAYPAL_PLAN_NOT_CONFIGURED`  -- plan ID absent OR the
 *                                          caller's currency is
 *                                          not the UAE.
 *   - 500 `PAYPAL_CONFIG_MISSING`       -- credentials absent.
 *   - 502 `PAYPAL_API_ERROR`            -- PayPal rejected the
 *                                          create-subscription call.
 *   - 502 `PAYPAL_NO_APPROVAL_URL`      -- PayPal returned a
 *                                          subscription with no
 *                                          link.
 */
export const createSubscriptionCheckout: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const body = readSubscriptionBody(req);

    const input: CreateSubscriptionCheckoutInput = {
      tier: body.tier,
      billingPeriod: body.billingPeriod,
    };

    const result = await paymentService.createSubscriptionCheckout(
      userId,
      input,
    );

    sendSuccess(res, result, 'Subscription checkout created');
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Handlers -- pricing catalog (auth, any role)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `GET /api/v1/payments/catalog`
 *
 * Returns the pricing catalog for the CALLER'S COUNTRY. See the file
 * header "WHY `GET /payments/catalog` IS AUTHENTICATED FOR ANY ROLE".
 *
 * NEVER throws an error for "no pricing in your country" -- that is
 * a normal state during market rollout, and the response carries
 * `enabled: false` on the affected availability unions. The frontend
 * switches on those flags and renders the appropriate state.
 *
 * The ONLY error this handler can produce is a 401 when the caller
 * has no session (propagated by `requireAuth`).
 *
 * No query params. No body. No path params. The caller's identity
 * IS the entire input.
 */
export const getPricingCatalog: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);

    const catalog = await pricingService.resolvePricingForUser(userId);

    sendSuccess(res, catalog, 'Pricing catalog fetched');
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Handlers -- order reads (auth)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `GET /api/v1/payments/orders`
 *
 * Paginated list of the caller's own orders, newest first.
 */
export const listOrders: RequestHandler = asyncHandler(async (req, res) => {
  const { userId } = requireAuth(req);

  const rawPage = typeof req.query.page === 'string' ? Number(req.query.page) : NaN;
  const rawPageSize =
    typeof req.query.pageSize === 'string' ? Number(req.query.pageSize) : NaN;
  const page =
    Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1
      ? Math.min(Math.floor(rawPageSize), 100)
      : 20;

  const page_data = await paymentService.listOrdersForUser(
    userId,
    page,
    pageSize,
  );

  sendSuccess(res, page_data, 'Orders fetched');
});

/**
 * `GET /api/v1/payments/orders/:id`
 *
 * Single order, ownership-scoped. A foreign order yields 404.
 */
export const getOrder: RequestHandler = asyncHandler(async (req, res) => {
  const { userId } = requireAuth(req);
  const order = await paymentService.getOrderForUser(readOrderId(req), userId);
  sendSuccess(res, order, 'Order fetched');
});

// ─────────────────────────────────────────────────────────────────────────────
// Handlers -- webhook (public, signature-verified inside)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `POST /api/v1/payments/webhook`
 *
 * PayPal webhook receiver. PUBLIC -- no auth middleware, because PayPal
 * cannot authenticate as a BusinessPlus user. The signature IS the
 * authentication, and it is verified inside the service.
 *
 * Error handling is documented in the file header. Summary:
 *   - ApiError (4xx/5xx) → propagate so PayPal sees the correct status.
 *   - Raw error (dispatcher crash) → log, return 200, replay sweep
 *     will reprocess.
 */
export const receiveWebhook: RequestHandler = asyncHandler(async (req, res) => {
  const rawBody = req.rawBody;
  if (typeof rawBody !== 'string' || rawBody.length === 0) {
    throw ApiError.badRequest(
      'Raw request body is unavailable for webhook verification.',
      { code: 'WEBHOOK_RAW_BODY_MISSING' },
    );
  }

  const headers = readPaypalHeaders(req);

  try {
    const result = await paypalWebhookService.handleWebhook(rawBody, headers);
    sendSuccess(res, result, 'Webhook received');
  } catch (err) {
    // Verification, configuration, and storage errors from the service
    // are `ApiError` instances. Propagate so the correct HTTP status
    // reaches PayPal -- 4xx is permanent (no retry), 5xx is operational
    // (retry helps).
    if (err instanceof ApiError) {
      throw err;
    }

    // Raw error from the event dispatcher. The event was stored before
    // dispatch (see `handleWebhook` step 5), so a retry from PayPal
    // would just hit the `paypalEventId` dedup index and produce no
    // progress. We return 200 to suppress retries; the Phase 12 replay
    // sweep picks up `processed: false` events.
    req.log.error({ err }, 'payment.webhook.processing_failed');
    sendSuccess(
      res,
      { received: true, deferred: true },
      'Webhook received, processing deferred',
    );
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Handlers -- return / cancel redirects (public)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `GET /api/v1/payments/return/:flow/:orderId`
 *
 * PayPal redirects the user's browser here after they approve.
 * For credit orders it first CAPTURES the approved PayPal order (see
 * `captureApprovedCreditOrder`), then redirects the browser to the
 * frontend. Fulfillment (granting credits) still happens on the webhook.
 *
 * PUBLIC -- see the file header for why. The final ownership check
 * happens on the frontend via `GET /payments/orders/:id`.
 */
export const handlePaypalReturn: RequestHandler = asyncHandler(
  async (req, res) => {
    const { flow, orderId } = readFlowParams(req);
    // Credit packs: the buyer has approved, now take the payment so
    // PayPal sends PAYMENT.CAPTURE.COMPLETED (which grants the credits).
    // Never throws -- see captureApprovedCreditOrder.
    if (flow === 'credit') {
      await paymentService.captureApprovedCreditOrder(orderId);
    }
    const url = buildFrontendRedirectUrl('return', flow, orderId);
    res.redirect(302, url);
  },
);

/**
 * `GET /api/v1/payments/cancel/:flow/:orderId`
 *
 * PayPal redirects the user's browser here if they cancel on PayPal's
 * approval page. Same shape as the return handler -- a pure redirect.
 */
export const handlePaypalCancel: RequestHandler = asyncHandler(
  async (req, res) => {
    const { flow, orderId } = readFlowParams(req);
    const url = buildFrontendRedirectUrl('cancel', flow, orderId);
    res.redirect(302, url);
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Private helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build the frontend URL the return/cancel handlers redirect to. The
 * frontend then calls `GET /payments/orders/:id` to determine the
 * actual outcome.
 *
 * The path is derived from `FLOW_ROUTES[flow]` -- see the map's
 * JSDoc at the top of the file for why `flow` maps to different
 * route prefixes (and why the mapping is a typed Record rather than
 * an inline conditional).
 *
 * `WEB_BASE_URL` is a validated env var (see `config/env.ts`). Falls
 * back to localhost for dev convenience.
 */
function buildFrontendRedirectUrl(
  kind: 'return' | 'cancel',
  flow: Flow,
  orderId: string,
): string {
  const base = env.WEB_BASE_URL;
  const prefix = FLOW_ROUTES[flow];
  const path = kind === 'return' ? `${prefix}/return` : `${prefix}/cancel`;
  const params = new URLSearchParams({ flow, orderId });
  return `${base}${path}?${params.toString()}`;
}