/**
 * @businessplus/api — quotation routes
 *
 * Express router binding the provider-facing quotation handlers to
 * their URLs, plus the per-route middleware chain. Mirrors the shape
 * of `matching.routes.ts` (the lead router): named export,
 * `Router()` from express, `authenticate → authorize → validate →
 * handler` per route, controller imported as a namespace.
 *
 * MOUNTING — see `provider.routes.ts`
 *
 *   This router is intended to be mounted at `/quotations` under the
 *   `/provider` prefix:
 *
 *     providerRouter.use('/quotations', quotationProviderRouter);
 *
 *   Which produces the final URLs:
 *
 *     POST  /api/v1/provider/quotations
 *     GET   /api/v1/provider/quotations
 *     GET   /api/v1/provider/quotations/:id
 *
 *   The mount line itself lives in `provider.routes.ts` (a one-line
 *   addition), not here — same delegation pattern as the lead router.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ALL routes are behind `authenticate` + `authorize('provider')`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - `authenticate` guarantees `req.user` is present. Rejects 401
 *     otherwise.
 *   - `authorize('provider')` guarantees `req.user.role === 'provider'`.
 *     Rejects 403 otherwise.
 *
 *   Same pair as `provider.routes.ts` and `matching.routes.ts`. This
 *   is what makes the "self-only" contract safe: the handler reads
 *   `req.user.userId`, and by construction that user is a provider.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ROUTE ORDERING — STATIC BEFORE PARAM
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The rule (see handoff §20): static paths MUST be declared before
 *   any `/:param` route that would otherwise swallow them. Here:
 *
 *     POST /            (static — no swallow risk)
 *     GET  /            (static)
 *     GET  /:id         (param — must come after both static paths)
 *
 *   If a future static route is added (e.g. `/counts/summary`), it
 *   MUST be declared before `GET /:id`. The ordering here is
 *   preserved by convention; Express does not warn on violations.
 *
 * ═════════════════════════════════════════════════════════════════════
 * NO `geoContext` USAGE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `geoContext` is mounted globally at `/api/v1` (see
 *   `routes/index.ts`), so `req.geo` is populated on every request.
 *   Quotation endpoints do not read it — the QR's city and address
 *   were snapshotted at submit time, and the quotation's snapshot
 *   carries everything the UI needs. Documented so a future reader
 *   does not add a `req.geo` read "just in case".
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import { validateBody } from '../../shared/middleware/validate';

import * as quotationController from './quotation.controller';
import { createQuotationSchema } from './quotation.controller';

// ─────────────────────────────────────────────────────────────────────────────
// Router
// ─────────────────────────────────────────────────────────────────────────────

export const quotationProviderRouter = Router();

// ── List (own) ──────────────────────────────────────────────────────────────
//
// Declared BEFORE `/:id` so a future static sub-path has a stable
// insertion point above the param route. `GET /` and `GET /:id` are
// distinct at the express level, but the discipline is: static first.

quotationProviderRouter.get(
  '/',
  authenticate,
  authorize('provider'),
  quotationController.listOwnQuotations,
);

// ── Create ──────────────────────────────────────────────────────────────────

quotationProviderRouter.post(
  '/',
  authenticate,
  authorize('provider'),
  validateBody(createQuotationSchema),
  quotationController.createQuotation,
);

// ── Detail (own) ────────────────────────────────────────────────────────────
//
// Must come AFTER the static paths above. See "ROUTE ORDERING" in the
// file header.

quotationProviderRouter.get(
  '/:id',
  authenticate,
  authorize('provider'),
  quotationController.getOwnQuotation,
);