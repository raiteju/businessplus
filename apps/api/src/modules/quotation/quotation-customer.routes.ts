/**
 * @businessplus/api — quotation customer routes
 *
 * Express routers binding the customer-facing quotation handlers to
 * their URLs, plus the per-route middleware chain. Same discipline as
 * every other feature router: named export, `Router()` from express,
 * `authenticate → authorize → validate → handler` per route.
 *
 * ═════════════════════════════════════════════════════════════════════
 * TWO ROUTERS, ONE FILE — WHY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The customer-side quotation surface has two URL shapes:
 *
 *     1. FLAT action URLs — the `:id` alone identifies the target.
 *        Mounted once, at `/api/v1/quotations`.
 *
 *     2. A NESTED list URL — the query is "quotations for item X on
 *        request Y", so it lives under `/quote-requests/:qrId/items/
 *        :itemId/quotations`.
 *
 *   Both routers operate on the same domain (`Quotation`) and share
 *   the same controller, so they belong in the same file. Splitting
 *   would force the reader to bounce between two files to understand
 *   one feature's URL surface.
 *
 * ═════════════════════════════════════════════════════════════════════
 * FINAL URL LAYOUT (with the /api/v1 prefix)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   GET    /api/v1/quote-requests/:qrId/items/:itemId/quotations
 *   POST   /api/v1/quotations/:id/view
 *   PATCH  /api/v1/quotations/:id/best-value
 *   POST   /api/v1/quotations/:id/reject
 *   POST   /api/v1/quotations/:id/accept
 *
 *   Mount points (see `routes/index.ts` and `quote-request.routes.ts`):
 *
 *     routes.use('/quotations', quotationCustomerRouter);
 *     quoteRequestRouter.use(
 *       '/:qrId/items/:itemId/quotations',
 *       quotationItemListRouter,
 *     );
 *
 * ═════════════════════════════════════════════════════════════════════
 * ALL routes are behind `authenticate` + `authorize('customer')`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - `authenticate` guarantees `req.user` is present. Rejects 401
 *     otherwise.
 *   - `authorize('customer')` guarantees `req.user.role === 'customer'`.
 *     Rejects 403 otherwise.
 *
 *   Same pair used throughout the codebase. Note that the provider
 *   side (`quotation.routes.ts`) uses `authorize('provider')` — the
 *   two routers are STRICTLY disjoint in role, which is the entire
 *   point of splitting the controller/service in the first place.
 *
 *   Ownership beyond "is a customer" is enforced in the SERVICE:
 *   `loadOwnedQuotation` compares the caller's `userId` against the
 *   parent QR's `customerId`. A foreign quotation yields 404, not 403.
 *
 * ═════════════════════════════════════════════════════════════════════
 * `mergeParams: true` ON THE NESTED ROUTER
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `quotationItemListRouter` is created with `Router({ mergeParams:
 *   true })`. Without this flag, Express creates a fresh `req.params`
 *   on the child router and the parent's captured `:qrId` and
 *   `:itemId` segments are lost — the handler would read `undefined`
 *   for both.
 *
 *   With the flag, `req.params` on the child handler contains
 *   `{ qrId, itemId }` from the parent mount. The handler then
 *   validates them via `validateParams(itemQuotationsParamsSchema)`,
 *   which is the same discipline as every other param-validation site.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ROUTE ORDERING — STATIC BEFORE PARAM
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Within `quotationCustomerRouter`, every path is `/:id/<action>`,
 *   so all paths share the same `:id` prefix and Express cannot
 *   mis-route between them. The static-before-param rule still
 *   applies to any future additions — if a `/counts` or `/recent`
 *   endpoint is added, it MUST be declared before `/:id/view` or
 *   `:id` will swallow it. The ordering here:
 *
 *     POST /:id/view          (declared first for readability)
 *     PATCH /:id/best-value
 *     POST /:id/reject
 *     POST /:id/accept
 *
 *   The order is discretionary — no path is a prefix of another — but
 *   keeping it grouped by action type (view → annotate → reject →
 *   accept) mirrors the customer's natural workflow.
 *
 * ═════════════════════════════════════════════════════════════════════
 * NO `geoContext` USAGE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `geoContext` is mounted globally at `/api/v1` (see
 *   `routes/index.ts`), so `req.geo` is populated on every request.
 *   Customer quotation endpoints do not read it — the QR's city and
 *   address were snapshotted at submit time, and the quotation's
 *   snapshot carries everything the UI needs. Documented so a future
 *   reader does not add a `req.geo` read "just in case".
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import {
  validateBody,
  validateParams,
} from '../../shared/middleware/validate';

import * as customerController from './quotation-customer.controller';
import {
  itemQuotationsParamsSchema,
  quotationIdParamSchema,
  rejectQuotationBodySchema,
  setBestValueBodySchema,
} from './quotation-customer.controller';

// ─────────────────────────────────────────────────────────────────────────────
// Router 1 — flat action endpoints
//
// Mounted at `/api/v1/quotations`. Each action targets a quotation by
// its primary key. See the file header for the URL layout.
// ─────────────────────────────────────────────────────────────────────────────

export const quotationCustomerRouter = Router();

// ── View — mark as opened ───────────────────────────────────────────────────
//
// Idempotent. A second call on an already-viewed quotation returns the
// current state without mutating `viewedAt`.

quotationCustomerRouter.post(
  '/:id/view',
  authenticate,
  authorize('customer'),
  validateParams(quotationIdParamSchema),
  customerController.viewQuotation,
);

// ── Best-value — toggle the "Best Value" flag ───────────────────────────────
//
// PATCH because it updates one field of an existing resource. Orthogonal
// to `status` — permitted on any in-flight quotation.

quotationCustomerRouter.patch(
  '/:id/best-value',
  authenticate,
  authorize('customer'),
  validateParams(quotationIdParamSchema),
  validateBody(setBestValueBodySchema),
  customerController.toggleBestValue,
);

// ── Reject — customer rejects a single quotation ────────────────────────────
//
// Does NOT cascade — the LeadAssignment stays in its current state
// until a WINNER is accepted elsewhere.

quotationCustomerRouter.post(
  '/:id/reject',
  authenticate,
  authorize('customer'),
  validateParams(quotationIdParamSchema),
  validateBody(rejectQuotationBodySchema),
  customerController.rejectQuotation,
);

// ── Accept — THE AWARD ──────────────────────────────────────────────────────
//
// Cascades across four collections (see service header). Takes no body
// (`AcceptQuotationInput = Record<string, never>`), so no `validateBody`
// middleware.

quotationCustomerRouter.post(
  '/:id/accept',
  authenticate,
  authorize('customer'),
  validateParams(quotationIdParamSchema),
  customerController.acceptQuotation,
);

// ─────────────────────────────────────────────────────────────────────────────
// Router 2 — nested list endpoint
//
// Mounted from `quote-request.routes.ts` at
// `/:qrId/items/:itemId/quotations` (relative to that router's mount
// at `/quote-requests`). `mergeParams: true` is REQUIRED — see the
// file header.
// ─────────────────────────────────────────────────────────────────────────────

export const quotationItemListRouter = Router({ mergeParams: true });

// ── List — quotations for one item on the caller's own QR ───────────────────

quotationItemListRouter.get(
  '/',
  authenticate,
  authorize('customer'),
  validateParams(itemQuotationsParamsSchema),
  customerController.listQuotationsForItem,
);