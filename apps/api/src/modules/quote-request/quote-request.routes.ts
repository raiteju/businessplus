/**
 * @businessplus/api — quote-request routes
 *
 * Express router binding the quote-request handlers to their URLs, plus
 * the per-route middleware chain. Mirrors the shape of the other feature
 * routers: named export, `Router()` from express, inline middleware per
 * route, controller imported as a namespace.
 *
 * Mounting in the app (see routes/index.ts):
 *   router.use('/quote-requests', quoteRequestRouter);   // router aggregator
 *   app.use('/api/v1', routes);                            // app.ts
 *
 * Final URL layout (with the /api/v1 prefix):
 *
 *   POST   /api/v1/quote-requests                                              (authenticated, validated body)
 *   GET    /api/v1/quote-requests                                              (authenticated, validated query)
 *   GET    /api/v1/quote-requests/:id                                          (authenticated, validated param)
 *   GET    /api/v1/quote-requests/:qrId/items/:itemId/quotations               (delegated — see below)
 *   POST   /api/v1/quote-requests/:qrId/items/:itemId/complete                 (authenticated, Phase 11)
 *
 * EVERY route is behind `authenticate`. Quote requests are user-scoped
 * state — an anonymous visitor has no cart to submit and no dashboard
 * to list from. Ownership beyond "is a user" is enforced in the service
 * (foreign id → 404, not 403, to avoid leaking existence).
 *
 * NO `geoContext` HERE. It is already mounted globally at the `/api/v1`
 * prefix in `routes/index.ts`. The POST handler reads `req.geo.city`
 * directly; the GET handlers and the completion handler do not need
 * geo at all.
 *
 * MIDDLEWARE ORDER (mirrors cart/address/catalog)
 *
 *   POST /                                   authenticate  →  validateBody(schema)      →  handler
 *   GET /                                    authenticate  →  validateQuery(schema)     →  handler
 *   GET /:id                                 authenticate  →  validateParams(schema)    →  handler
 *   POST /:qrId/items/:itemId/complete       authenticate  →  validateParams(schema)    →  handler
 *
 *   `authenticate` runs FIRST so an unauthenticated request is rejected
 *   with 401 BEFORE we spend CPU parsing and validating its payload.
 *   Reject cheap, reject early. Also the correct status: we cannot say
 *   "your body is malformed" if we do not yet know who you are.
 *
 * ROUTE ORDERING — STATIC BEFORE PARAM
 *
 *   Express matches top-to-bottom, first-match wins. This file declares:
 *
 *     GET  /        BEFORE   GET  /:id
 *     GET  /:qrId/items/:itemId/quotations  BEFORE  GET  /:id
 *     POST /:qrId/items/:itemId/complete    BEFORE  GET  /:id
 *
 *   `/` and `/:id` do not actually overlap (an empty path segment vs a
 *   non-empty one), so the `GET /` ordering is defensive rather than
 *   strictly necessary. The two three-segment routes however genuinely
 *   cannot match `GET /:id` (whose param route expects a single
 *   segment), but declaring them FIRST eliminates the ordering
 *   fragility entirely. The rule stays: any future static sub-path
 *   (e.g. `/stats` or `/drafts`) MUST be declared before `/:id` or
 *   Express will route it into the param handler and `validateParams`
 *   will 422 it as an invalid ObjectId.
 *
 * NESTED SUB-ROUTERS — WHY ONE LIVES HERE
 *
 *   The customer-facing quotation LIST endpoint is scoped to a
 *   (quote request, item) pair:
 *
 *     GET /api/v1/quote-requests/:qrId/items/:itemId/quotations
 *
 *   It lives in `quotation-customer.routes.ts` (the module that owns
 *   every customer-side quotation action) but is MOUNTED here because
 *   the parent segments (`:qrId`, `:itemId`) belong to this router's
 *   URL namespace. The sub-router is created with `Router({
 *   mergeParams: true })` so it can see those captured segments.
 *
 *   This is the same delegation pattern used by `provider.routes.ts`
 *   for `/provider/leads/*` and `/provider/quotations/*` — the parent
 *   router owns the top-level prefix, delegated sub-routers own their
 *   own middleware chains and URL suffixes.
 *
 * PHASE 11 — ITEM COMPLETION ROUTE
 *
 *   `POST /:qrId/items/:itemId/complete` is the customer action that
 *   closes out one awarded item. It is a direct handler on THIS router
 *   (not a delegated sub-router) because there is exactly one route
 *   and the middleware chain matches the file's convention:
 *
 *     authenticate → validateParams → controller
 *
 *   The route lives under `/:qrId/items/:itemId/...` (not a flat
 *   `/items/:itemId`) because the item is a subdocument of the request
 *   and the URL reflects the ownership hierarchy. A flat route would
 *   have required the service to look up the parent QR just to check
 *   ownership; here the caller's `:qrId` provides it directly.
 *
 *   The `/:itemId` regex in `quoteRequestItemParamsSchema` accepts the
 *   24-hex shape (see the model's item-id default generator). Item ids
 *   are NOT ObjectIds — the schema validates shape, not BSON identity.
 */

import { Router } from 'express';

import {
  QUOTE_SUBMIT_RATE_LIMIT_MAX_ATTEMPTS,
  QUOTE_SUBMIT_RATE_LIMIT_WINDOW_SECONDS,
} from '@businessplus/shared-config';
import { authenticate } from '../../shared/middleware/authenticate';
import { rateLimit } from '../../shared/middleware/rateLimit';
import { singleFlight } from '../../shared/middleware/singleFlight';
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../../shared/middleware/validate';

import { quotationItemListRouter } from '../quotation/quotation-customer.routes';

import * as quoteRequestController from './quote-request.controller';
import {
  createQuoteRequestSchema,
  listQuoteRequestsQuerySchema,
  quoteRequestIdParamSchema,
  quoteRequestItemParamsSchema,
} from './quote-request.controller';

// ─────────────────────────────────────────────────────────────────────────────
// Router
// ─────────────────────────────────────────────────────────────────────────────

export const quoteRequestRouter = Router();

// One submission per user at a time: the service reads the cart and
// deletes it only at the end, so a double-click could otherwise create
// two quote requests. See shared/middleware/singleFlight.ts.
const submitSingleFlight = singleFlight({
  name: 'quote-submit',
  ttlSeconds: 30,
  message: 'Your quote request is already being submitted. Please wait.',
});

// Per authenticated user (mounted after `authenticate`). Submission fans
// out into matching jobs, so spam here costs real worker time.
const submitLimiter = rateLimit({
  name: 'quote-submit',
  windowSeconds: QUOTE_SUBMIT_RATE_LIMIT_WINDOW_SECONDS,
  max: QUOTE_SUBMIT_RATE_LIMIT_MAX_ATTEMPTS,
  keyBy: 'user',
  message: 'You have submitted too many quote requests. Please try again later.',
});

// ── Collection root: submit and list ────────────────────────────────────────
//
// POST / — turn the caller's current cart into a durable quote request.
//          The body carries only `addressId` (+ optional `customerNote`);
//          everything else is derived server-side from the cart and the
//          resolved geo context. 201 on success.
//
// GET  / — paginated list of the caller's requests, in dashboard-summary
//          form. Static path declared before `/:id` (see file header).

quoteRequestRouter.post(
  '/',
  authenticate,
  submitLimiter,
  submitSingleFlight,
  validateBody(createQuoteRequestSchema),
  quoteRequestController.createQuoteRequest,
);

quoteRequestRouter.get(
  '/',
  authenticate,
  validateQuery(listQuoteRequestsQuerySchema),
  quoteRequestController.listQuoteRequests,
);

// ── Nested sub-router: quotations for one item ──────────────────────────────
//
// GET /:qrId/items/:itemId/quotations
//   Delegated to `quotation-customer.routes.ts`. The sub-router owns
//   its own middleware chain (authenticate + authorize('customer') +
//   param validation). MUST be declared before `GET /:id` — see the
//   "ROUTE ORDERING" section in the file header.
//
// POST /:qrId/items/:itemId/complete
//   The Phase 11 customer completion action. Kept adjacent to the
//   sub-router mount so both item-scoped surfaces live in one block.
//   Neither route can collide with the other (`/quotations` vs
//   `/complete`) nor with `GET /:id` (three segments vs two).

quoteRequestRouter.use(
  '/:qrId/items/:itemId/quotations',
  quotationItemListRouter,
);

quoteRequestRouter.post(
  '/:qrId/items/:itemId/complete',
  authenticate,
  validateParams(quoteRequestItemParamsSchema),
  quoteRequestController.markItemComplete,
);

// ── Single resource: read by id ─────────────────────────────────────────────

quoteRequestRouter.get(
  '/:id',
  authenticate,
  validateParams(quoteRequestIdParamSchema),
  quoteRequestController.getQuoteRequest,
);