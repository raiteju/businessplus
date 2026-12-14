/**
 * @businessplus/api -- payment routes
 *
 * Express router binding the payment handlers to their URLs, plus the
 * per-route middleware chain. Same discipline as every other feature
 * router: named export, `Router()` from express, middleware per route.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/payments` in `routes/index.ts`:
 *
 *     routes.use('/payments', paymentRouter);
 *
 *   Final URL layout:
 *
 *     POST   /api/v1/payments/credits/purchase
 *     POST   /api/v1/payments/subscriptions/checkout
 *     GET    /api/v1/payments/catalog                 (auth, any role)
 *     GET    /api/v1/payments/orders
 *     GET    /api/v1/payments/orders/:id
 *     POST   /api/v1/payments/webhook
 *     GET    /api/v1/payments/return/:flow/:orderId
 *     GET    /api/v1/payments/cancel/:flow/:orderId
 *
 * ═════════════════════════════════════════════════════════════════════
 * MIDDLEWARE PER ROUTE -- FOUR DISTINCT POSTURES
 * ═════════════════════════════════════════════════════════════════════
 *
 *   1. AUTHENTICATED + PROVIDER-ONLY:
 *        POST /credits/purchase
 *        POST /subscriptions/checkout
 *      Chain: authenticate -> authorize('provider') -> validateBody -> handler
 *
 *   2. AUTHENTICATED, ANY ROLE:
 *        GET /catalog
 *        GET /orders
 *        GET /orders/:id
 *      Chain: authenticate -> (validateParams for /:id) -> handler
 *
 *      `/catalog` is deliberately NOT provider-gated. It returns
 *      what the CALLING USER can buy, resolved from their country.
 *      A customer calling it today gets the "no provider profile"
 *      unavailable state; a future customer job-payment page will
 *      consume it for customer-currency pricing. See
 *      `payment.controller.ts` "WHY `GET /payments/catalog` IS
 *      AUTHENTICATED FOR ANY ROLE".
 *
 *   3. PUBLIC (no auth, no authorize):
 *        POST /webhook
 *        GET /return/:flow/:orderId
 *        GET /cancel/:flow/:orderId
 *
 *      These three are on the SAME ROUTER as the authenticated ones,
 *      with different middleware chains. That is deliberate: they share
 *      the `/payments` prefix and belong to one feature. Splitting them
 *      across two routers would make the URL surface harder to read.
 *
 *      The webhook's AUTHENTICATION is its PayPal signature, verified
 *      inside the service. The return/cancel endpoints are public
 *      because the user's auth cookie may not flow across domains --
 *      the frontend performs the actual ownership check.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ROUTE ORDERING -- STATIC BEFORE PARAM
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The rule (see handoff §20): static paths MUST be declared before
 *   any `/:param` route that would otherwise swallow them.
 *
 *   In this file:
 *
 *     POST /credits/purchase          (fully static)
 *     POST /subscriptions/checkout    (fully static)
 *     GET  /catalog                   (fully static)         ← v26
 *     POST /webhook                   (fully static)
 *     GET  /orders                    (fully static)
 *     GET  /orders/:id                (param -- after /orders)
 *     GET  /return/:flow/:orderId     (static prefix, params after)
 *     GET  /cancel/:flow/:orderId     (same)
 *
 *   `/catalog` is declared with the other static paths, well before
 *   any `/:param` route. It does not collide with anything today --
 *   the constraint is discipline for future additions. If someone
 *   later adds `GET /catalog/:countryCode` (an admin-only "look up
 *   any country's pricing" route), the static `/catalog` stays
 *   declared first, and the param variant goes after it -- exactly
 *   the pattern `/orders` and `/orders/:id` already follow.
 *
 *   `/orders` is declared before `/orders/:id` -- Express would not
 *   actually confuse the two (different segment counts), but the
 *   discipline holds and future additions (e.g. `/orders/count`) MUST
 *   be declared before `/:id`.
 *
 *   `/webhook` is declared before `/return/:flow` and `/cancel/:flow`
 *   for readability only -- no collision exists.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import { singleFlight } from '../../shared/middleware/singleFlight';
import {
  validateBody,
  validateParams,
} from '../../shared/middleware/validate';

import * as paymentController from './payment.controller';
import {
  createCreditPurchaseBodySchema,
  createSubscriptionCheckoutBodySchema,
  paymentOrderIdParamSchema,
  paypalFlowParamsSchema,
} from './payment.controller';
import * as billingController from './subscription-billing.controller';
import {
  changeSubscriptionPlanBodySchema,
  subscriptionIdParamSchema,
} from './subscription-billing.controller';

// ─────────────────────────────────────────────────────────────────────────────
// Router
// ─────────────────────────────────────────────────────────────────────────────

export const paymentRouter = Router();

// One checkout per user at a time (shared by both checkout routes) so a
// double-click cannot create two pending orders.
const checkoutSingleFlight = singleFlight({
  name: 'checkout',
  ttlSeconds: 30,
  message: 'A checkout is already in progress. Please wait.',
});

// ── Checkout initiation (provider-only) ─────────────────────────────────────
//
// Both endpoints return an `approvalUrl` the frontend redirects the
// user to. The actual fulfillment happens on the webhook, not here.

paymentRouter.post(
  '/credits/purchase',
  authenticate,
  authorize('provider'),
  checkoutSingleFlight,
  validateBody(createCreditPurchaseBodySchema),
  paymentController.createCreditPurchaseCheckout,
);

paymentRouter.post(
  '/subscriptions/checkout',
  authenticate,
  authorize('provider'),
  checkoutSingleFlight,
  validateBody(createSubscriptionCheckoutBodySchema),
  paymentController.createSubscriptionCheckout,
);

// ── Subscription management (provider-only) ────────────────────────────────
//
// Current plan, cancel (access continues to the period end), and plan
// change via PayPal's revise API. See subscription-billing.service.ts.

paymentRouter.get(
  '/subscriptions/current',
  authenticate,
  authorize('provider'),
  billingController.getCurrentSubscription,
);

paymentRouter.post(
  '/subscriptions/cancel',
  authenticate,
  authorize('provider'),
  checkoutSingleFlight,
  billingController.cancelSubscription,
);

paymentRouter.post(
  '/subscriptions/change',
  authenticate,
  authorize('provider'),
  checkoutSingleFlight,
  validateBody(changeSubscriptionPlanBodySchema),
  billingController.changeSubscriptionPlan,
);

// PayPal browser redirects after the plan-change consent page (public).
paymentRouter.get(
  '/subscriptions/change/return/:subscriptionId',
  validateParams(subscriptionIdParamSchema),
  billingController.handlePlanChangeReturn,
);

paymentRouter.get(
  '/subscriptions/change/cancel/:subscriptionId',
  validateParams(subscriptionIdParamSchema),
  billingController.handlePlanChangeCancel,
);

// ── Pricing catalog (auth, any role) ────────────────────────────────────────
//
// Returns the pricing catalog for the CALLER'S COUNTRY. Always 200 on
// a valid session -- "no pricing in your country" is a normal state
// expressed inside the response body, not an HTTP error. See the
// controller's header for why this endpoint is not provider-gated.

paymentRouter.get(
  '/catalog',
  authenticate,
  paymentController.getPricingCatalog,
);

// ── Webhook (public -- signature-verified inside) ───────────────────────────
//
// No `authenticate`, no `validateBody`. PayPal cannot authenticate as a
// BusinessPlus user; the signature IS the authentication. The raw body
// is captured by `express.json({ verify })` in app.ts and read from
// `req.rawBody` inside the handler.

paymentRouter.post('/webhook', paymentController.receiveWebhook);

// ── Order reads (auth) ──────────────────────────────────────────────────────
//
// `/orders` (static) declared before `/orders/:id` (param) per the
// route-ordering rule.

paymentRouter.get(
  '/orders',
  authenticate,
  paymentController.listOrders,
);

paymentRouter.get(
  '/orders/:id',
  authenticate,
  validateParams(paymentOrderIdParamSchema),
  paymentController.getOrder,
);

// ── Return / cancel redirects (public) ──────────────────────────────────────
//
// Browser-facing redirect endpoints that PayPal sends the user to after
// they approve or cancel on PayPal's site. Pure redirects to the
// frontend; no state changes.

paymentRouter.get(
  '/return/:flow/:orderId',
  validateParams(paypalFlowParamsSchema),
  paymentController.handlePaypalReturn,
);

paymentRouter.get(
  '/cancel/:flow/:orderId',
  validateParams(paypalFlowParamsSchema),
  paymentController.handlePaypalCancel,
);