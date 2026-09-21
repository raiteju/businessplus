/**
 * @businessplus/api — matching routes (provider lead surface)
 *
 * Express router for the provider-facing lead endpoints. Mounted by
 * `provider.routes.ts` at the `/leads` sub-path, so the final URLs are:
 *
 *   GET   /api/v1/provider/leads            (list, filtered + paginated)
 *   GET   /api/v1/provider/leads/:id        (detail, tier-masked)
 *   POST  /api/v1/provider/leads/:id/decline (state transition)
 *
 * WHY THIS LIVES UNDER `provider.routes.ts` AND NOT AT THE TOP LEVEL
 *
 *   The URL namespace `/provider/*` is owned by ONE router in
 *   `routes/index.ts` — the provider profile router. This leads router
 *   is imported into that one and mounted under `/leads`. That keeps
 *   the mount table in `routes/index.ts` readable (one line per
 *   concept, not two) and makes the shared authentication + role-gate
 *   policy visible at a single place.
 *
 *   If we ever split `/provider/*` into multiple top-level mounts, the
 *   change is one line in `routes/index.ts` — but until the namespace
 *   actually grows, nesting is simpler.
 *
 * MIDDLEWARE ORDER (per route)
 *
 *   authenticate → authorize('provider') → validateX(schema) → handler
 *
 *   `authenticate` runs FIRST so an unauthenticated request is rejected
 *   with 401 BEFORE we spend CPU parsing the URL or body. `authorize`
 *   runs next so a customer-role request is rejected with 403 before
 *   body parse. Then the appropriate validator runs. Reject cheap,
 *   reject early — same discipline as every other feature router.
 *
 *   `authorize('provider')` is mounted on every route because these
 *   endpoints ONLY make sense for providers. A customer has no
 *   assignments to list, no leads to view, no leads to decline. If a
 *   customer reaches any of them, the correct response is 403 — not
 *   an empty list or a disguised 404.
 *
 * ROUTE ORDERING — STATIC BEFORE PARAM
 *
 *   Within this router, the paths are:
 *
 *     GET  '/'              (list — no param)
 *     GET  '/:id'           (detail — param)
 *     POST '/:id/decline'   (action — param + static suffix)
 *
 *   None of the three overlap in (method, path-pattern), so ordering
 *   is defensive rather than strictly necessary. The rule stays: any
 *   future static sub-path (e.g. `/summary` or `/stats`) MUST be
 *   declared BEFORE `/:id` or Express will route it into the param
 *   handler and `validateParams` will 422 it as an invalid ObjectId.
 *
 * VALIDATORS
 *
 *   The schemas are exported by `matching.controller.ts`, not declared
 *   here. Same convention as `quote-request.routes.ts` — the
 *   controller owns what shape its handlers consume; the router wires
 *   them into the middleware chain.
 *
 *   `listProviderLeadsQuerySchema` → validateQuery
 *   `providerLeadIdParamSchema`    → validateParams (both param routes)
 *   `declineLeadBodySchema`        → validateBody (decline route only)
 *
 *   The detail route has NO validateBody — a GET with a body is a
 *   client bug; the body is simply ignored by the handler.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../../shared/middleware/validate';

import * as matchingController from './matching.controller';
import {
  declineLeadBodySchema,
  listProviderLeadsQuerySchema,
  providerLeadIdParamSchema,
} from './matching.controller';

// ─────────────────────────────────────────────────────────────────────────────
// Router
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Exported as `matchingLeadRouter` (not `matchingRouter`) to make the
 * mount path at the call site self-explanatory:
 *
 *   providerRouter.use('/leads', matchingLeadRouter);
 *
 * A generic `matchingRouter` name would invite confusion about whether
 * the mount should be `/matching` (it should not — the matching
 * engine is internal; only the provider-facing surface is HTTP-exposed
 * in Phase 8.2).
 */
export const matchingLeadRouter = Router();

// ── Collection root: list ───────────────────────────────────────────────────
//
// GET / — paginated list of the caller's leads, filtered by state.
//          Query validated; malformed state values yield 422 with a
//          list of allowed values.

matchingLeadRouter.get(
  '/',
  authenticate,
  authorize('provider'),
  validateQuery(listProviderLeadsQuerySchema),
  matchingController.listProviderLeads,
);

// ── Single resource: detail ─────────────────────────────────────────────────
//
// GET /:id — masked detail view, ownership enforced in the service
//            (foreign id yields 404, not 403).

matchingLeadRouter.get(
  '/:id',
  authenticate,
  authorize('provider'),
  validateParams(providerLeadIdParamSchema),
  matchingController.getProviderLead,
);

// ── State transition: decline ───────────────────────────────────────────────
//
// POST /:id/decline — idempotent state transition; body carries an
//                     optional `reason`. Returns the post-transition view.

matchingLeadRouter.post(
  '/:id/decline',
  authenticate,
  authorize('provider'),
  validateParams(providerLeadIdParamSchema),
  validateBody(declineLeadBodySchema),
  matchingController.declineProviderLead,
);