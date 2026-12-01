/**
 * @businessplus/api — provider routes
 *
 * Express router binding the provider-scoped handlers to their URLs,
 * plus the per-route middleware chain. Mirrors the shape of the other
 * feature routers: named export, `Router()` from express, inline
 * middleware per route, controller imported as a namespace.
 *
 * Mounting in the app (see routes/index.ts):
 *   router.use('/provider', providerRouter);   // router aggregator
 *   app.use('/api/v1', routes);                 // app.ts
 *
 * Final URL layout (with the /api/v1 prefix):
 *
 *   GET   /api/v1/provider/profile            (self profile, provider-only)
 *   PATCH /api/v1/provider/profile            (self update, provider-only, validated body)
 *   GET   /api/v1/provider/leads              (leads list, Phase 8.2)
 *   GET   /api/v1/provider/leads/:id          (lead detail, Phase 8.2)
 *   POST  /api/v1/provider/leads/:id/decline  (lead decline, Phase 8.2)
 *   GET   /api/v1/provider/quotations         (own quotations list, Phase 9)
 *   POST  /api/v1/provider/quotations         (submit quotation, Phase 9)
 *   GET   /api/v1/provider/quotations/:id     (own quotation detail, Phase 9)
 *
 * ALL routes are behind `authenticate` + `authorize('provider')`:
 *
 *   - `authenticate` guarantees req.user is present (a valid access
 *     token was provided). Rejects 401 otherwise.
 *
 *   - `authorize('provider')` guarantees req.user.role === 'provider'.
 *     Rejects 403 otherwise. Runs AFTER authenticate — if mounted
 *     without it, its internal req.user check throws 401, which
 *     surfaces the routing bug loudly rather than silently passing
 *     an unauthenticated request through.
 *
 *   This pair is what makes the "self-only" contract safe: the handler
 *   reads `req.user.userId`, and by construction that user is a
 *   provider. No client-supplied userId ever enters the flow — see
 *   `provider.controller.ts` for why the route has no `:id` param on
 *   the profile endpoints, and `matching.service.ts` for why the lead
 *   endpoints enforce ownership at the service layer (foreign id → 404,
 *   not 403, to avoid leaking existence).
 *
 * THREE SUB-ROUTERS UNDER ONE PREFIX
 *
 *   This file is the top-level router for `/provider/*`. It mounts:
 *
 *     - Its own profile handlers inline (self-scoped, two routes)
 *     - A delegated router from `matching.routes.ts` at `/leads`
 *     - A delegated router from `quotation.routes.ts` at `/quotations`
 *
 *   The delegation keeps the profile code focused and lets the lead
 *   endpoints live next to their own controller + service (the
 *   matching module), and the quotation endpoints live next to their
 *   own controller + service (the quotation module). From the
 *   client's perspective there is one `/provider` namespace; from the
 *   codebase's perspective each concern stays in its respective
 *   folder.
 *
 *   Because `authenticate + authorize('provider')` is applied per
 *   route (not at the router level), each delegated router is
 *   responsible for its own middleware chain. This is deliberate —
 *   the middleware contract is visible at each mount point, and a
 *   future route that needs different auth (e.g. admin override on
 *   the same URL) does not have to unwind a router-level gate.
 *
 * NO `geoContext` USAGE
 *
 *   `geoContext` is mounted globally at `/api/v1` (see
 *   `routes/index.ts`), so `req.geo` is populated on every request.
 *   Neither the profile handlers, the lead handlers, nor the quotation
 *   handlers need it — the profile's location is stored data, leads
 *   carry their own distance/address snapshots, and quotations
 *   snapshot their parent QR's context at submission time. Documented
 *   so a future reader doesn't add a `req.geo` read "just in case".
 *
 * ROUTE ORDERING
 *
 *   Within this router, the mounts are:
 *
 *     GET   /profile
 *     PATCH /profile
 *     [delegated at /leads]
 *     [delegated at /quotations]
 *
 *   No static-vs-param ambiguity at this level — `/profile`, `/leads`,
 *   and `/quotations` are distinct static prefixes. Each delegated
 *   router's own ordering rules (static before param) are documented
 *   in its file. Any future addition here follows the same rule:
 *   static sub-paths (e.g. `/availability`) MUST be declared before any
 *   `/:param` route that would otherwise swallow them.
 *
 * SELF-ONLY BY DESIGN (profile endpoints)
 *
 *   The profile endpoints are self-scoped — the authenticated user's
 *   profile is the only target. There is deliberately no `/:userId`
 *   or `/:profileId` variant. Admin endpoints that operate on OTHER
 *   providers' profiles live in `modules/admin/` (Phase 13) with
 *   their own router and authorization policy. Keeping them in
 *   different modules makes the trust boundary visible at the folder
 *   level, not buried in a URL pattern.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import { validateBody } from '../../shared/middleware/validate';

import { matchingLeadRouter } from '../matching/matching.routes';
import { quotationProviderRouter } from '../quotation/quotation.routes';

import * as providerController from './provider.controller';
import { updateProviderProfileSchema } from './provider.controller';

// ─────────────────────────────────────────────────────────────────────────────
// Router
// ─────────────────────────────────────────────────────────────────────────────

export const providerRouter = Router();

// ── Profile (self) ──────────────────────────────────────────────────────────
//
// Both endpoints operate on the authenticated provider's own profile.
// No `:id` param — see the file header for why.

providerRouter.get(
  '/profile',
  authenticate,
  authorize('provider'),
  providerController.getOwnProfile,
);

providerRouter.patch(
  '/profile',
  authenticate,
  authorize('provider'),
  validateBody(updateProviderProfileSchema),
  providerController.updateOwnProfile,
);

// ── Leads (Phase 8.2) ───────────────────────────────────────────────────────
//
// Delegated to `matching.routes.ts`. The sub-router owns its own
// middleware chain (authenticate + authorize + validators per route).
// URLs:
//   GET  /provider/leads
//   GET  /provider/leads/:id
//   POST /provider/leads/:id/decline

providerRouter.use('/leads', matchingLeadRouter);

// ── Quotations (Phase 9) ────────────────────────────────────────────────────
//
// Delegated to `quotation.routes.ts`. Same delegation discipline as
// the lead router above — the sub-router owns its own middleware
// chain. URLs:
//   POST /provider/quotations
//   GET  /provider/quotations
//   GET  /provider/quotations/:id

providerRouter.use('/quotations', quotationProviderRouter);

// ── Public profile ───────────────────────────────────────────────────────────
//
// Mounted separately at /providers (plural) in routes/index.ts. No
// authenticate: customers and anonymous visitors can view a profile.
//   GET /providers/:id   (:id = provider's user id)

export const publicProviderRouter = Router();

publicProviderRouter.get('/:id', providerController.getPublicProfile);
