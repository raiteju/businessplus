/**
 * @businessplus/api -- admin provider routes
 *
 * Express router binding the admin-provider handlers to their URLs.
 * Same discipline as every other feature router: named export,
 * `Router()` from express, middleware per route.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/admin/providers` in
 *   `routes/index.ts`:
 *
 *     routes.use('/admin/providers', adminProviderRouter);
 *
 *   Final URL layout:
 *
 *     GET    /api/v1/admin/providers
 *     GET    /api/v1/admin/providers/:id
 *     POST   /api/v1/admin/providers/:id/verify
 *     POST   /api/v1/admin/providers/:id/reject
 *
 * ---------------------------------------------------------------------
 * WHY THIS ROUTER IS IN `modules/admin/` (NOT `modules/provider/`)
 * ---------------------------------------------------------------------
 *
 *   The `modules/provider/` folder owns the provider-SELF-SCOPED
 *   surface (`GET|PATCH /provider/profile`, `/provider/leads/*`,
 *   `/provider/quotations/*`). That surface is gated by
 *   `authorize('provider')` and every handler assumes the acting
 *   user IS the provider whose data they are reading or writing.
 *
 *   This router is the opposite: it lets an admin act on ANY
 *   provider's verification state. Different trust boundary, same
 *   folder as the other admin surfaces (`admin-page.*`,
 *   `admin-user.*`, `matching.admin.*`).
 *
 *   The split mirrors `admin-page.*` vs `page.*` and
 *   `admin-user.*` vs `auth.*`.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   Every endpoint in this router reads or mutates provider
 *   verification state that is not the caller's own. An anonymous
 *   visitor calling any of them must get a 401; a signed-in
 *   non-admin (customer or provider) must get a 403.
 *
 *   The gate is applied uniformly at the router level, ONCE, not
 *   per-route -- a future contributor adding a new endpoint to
 *   this router cannot forget the gate, because there is no
 *   per-route gate to forget. Same posture as
 *   `admin-user.routes.ts`, `admin-page.routes.ts`, and
 *   `matching.admin.routes.ts`.
 *
 *   The `authenticate` middleware populates `req.user` (which the
 *   controller reads via `requireAuth(req)`); the
 *   `authorize('admin')` middleware then rejects any user whose
 *   role is not `'admin'` BEFORE the handler runs. Neither
 *   middleware is optional.
 *
 *   The service's self-lockout guard (`CANNOT_ACT_ON_SELF`) is
 *   layered ON TOP of this gate -- it is not a substitute for it.
 *   An admin who is not themselves the target provider is the only
 *   caller that can succeed on either write.
 *
 * ---------------------------------------------------------------------
 * ROUTE ORDERING -- STATIC BEFORE PARAM
 * ---------------------------------------------------------------------
 *
 *   The rule (handoff §20): static paths MUST be declared before
 *   any `/:param` route that would otherwise swallow them.
 *
 *   In this file:
 *
 *     GET    /              (static -- list)
 *     GET    /:id           (param  -- detail)
 *     POST   /:id/verify    (param + literal)
 *     POST   /:id/reject    (param + literal)
 *
 *   The collection root and the single-resource route do not
 *   collide today (different segment counts from Express's
 *   perspective). The ordering is discipline for the FUTURE case:
 *   if a route like `GET /count` or `GET /pending` is ever added
 *   to this router, it MUST be declared BEFORE `/:id`, or Express
 *   will route the request to `getAdminProvider` with
 *   `id === 'count'`, which the param validator
 *   (`adminProviderIdParamSchema`) will reject with a 400 -- a
 *   confusing error for what should be a valid route.
 *
 *   The literal suffixes (`/verify`, `/reject`) are not at risk of
 *   collision -- Express matches the full segment chain, so
 *   `/abc/verify` never matches `/:id` (a single-segment pattern).
 *   They are grouped here for readability, not for ordering safety.
 *
 * ---------------------------------------------------------------------
 * WHY VERIFY / REJECT ARE BOTH POST (NOT POST + PATCH)
 * ---------------------------------------------------------------------
 *
 *   The user slice has ONE PATCH route (`/:id/role`) because a
 *   role change sets exactly one scalar field with no derived side
 *   effects on other fields.
 *
 *   Verify and reject are BOTH transitions with derived side
 *   effects:
 *
 *     verify -- sets the audit trio (verifiedAt,
 *               verifiedByUserId) AND clears any prior rejection
 *               reason, all in one write
 *
 *     reject -- sets verificationRejectedReason from the request
 *               body AND clears the audit trio, all in one write
 *
 *   Both are "do this thing to that resource", which is the POST
 *   verb's semantics. See the controller's "WHY VERIFY / REJECT
 *   ARE DEDICATED POST ENDPOINTS" for the parallel argument and
 *   the state-machine diagram.
 *
 *   The path does NOT name a writable field. Unlike `/role`,
 *   verify/reject are named transitions, not field updates --
 *   `POST /:id/verify` reads as "apply the verify transition to
 *   the :id resource", which is exactly what the handler does.
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   The codebase rule: nested sub-routers whose handlers need to
 *   read params declared on the PARENT route must use
 *   `Router({ mergeParams: true })`.
 *
 *   This router is mounted directly at `/admin/providers` with no
 *   ancestor params. `req.params.id` is declared entirely by the
 *   routes on THIS router. `mergeParams` would be a no-op.
 *
 *   Same reasoning as `admin-user.routes.ts`,
 *   `admin-page.routes.ts`, and `page.routes.ts`.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import {
  validateBody,
  validateParams,
} from '../../shared/middleware/validate';

import * as adminProviderController from './admin-provider.controller';
import {
  adminProviderIdParamSchema,
  rejectVerificationBodySchema,
} from './admin-provider.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const adminProviderRouter = Router();

// ---------------------------------------------------------------------
// Global middleware for this router
//
// Every route below inherits `authenticate + authorize('admin')`.
// See the file header "WHY EVERY ROUTE IS BEHIND `authenticate +
// authorize('admin')`" for the full rationale.
//
// Order matters: `authenticate` first (populates `req.user`), then
// `authorize('admin')` (rejects non-admins using the populated
// user). Reversing them would leave `authorize` with no user to
// inspect.
// ---------------------------------------------------------------------

adminProviderRouter.use(authenticate);
adminProviderRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Collection routes (STATIC -- declared before any `/:id` route)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/providers`
 *
 * Paginated list of ALL providers, newest-registered first. Query
 * params: `?page`, `?pageSize`, `?verificationStatus`, `?status` --
 * see the controller's `listAdminProviders` JSDoc for the exact
 * parsing and clamping rules, and for the two-axis filter contract.
 *
 * No `validateParams` -- there are no path params. No
 * `validateBody` -- this is a GET. Query params are parsed inline
 * in the handler (same pattern `admin-user.controller.ts` uses for
 * its list endpoint).
 */
adminProviderRouter.get(
  '/',
  adminProviderController.listAdminProviders,
);

// ---------------------------------------------------------------------
// Single-resource routes (PARAM -- declared after the collection)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/providers/:id`
 *
 * Detail read for any provider. Returns 404 with code
 * `PROVIDER_NOT_FOUND` when no provider exists with the given id
 * (including malformed ObjectId -- the repository returns null for
 * both, and the service maps null to 404).
 */
adminProviderRouter.get(
  '/:id',
  validateParams(adminProviderIdParamSchema),
  adminProviderController.getAdminProvider,
);

/**
 * `POST /api/v1/admin/providers/:id/verify`
 *
 * Transition a provider to `verificationStatus: 'verified'`. No
 * request body -- the `:id` is the entire input. Sets the audit
 * trio and clears any prior rejection reason.
 *
 * The service enforces the ordered guards documented in
 * `admin-provider.service.ts` "THE FOUR GUARDS":
 * `PROVIDER_NOT_FOUND`, `CANNOT_ACT_ON_SELF`, `ALREADY_VERIFIED`.
 */
adminProviderRouter.post(
  '/:id/verify',
  validateParams(adminProviderIdParamSchema),
  adminProviderController.verifyAdminProvider,
);

/**
 * `POST /api/v1/admin/providers/:id/reject`
 *
 * Transition a provider to `verificationStatus: 'rejected'` with a
 * persisted reason. Clears the audit trio.
 *
 * Body is `{ reason: string }` (5-500 chars after trim). Validated
 * by `rejectVerificationBodySchema` at the routes layer -- a
 * malformed or too-short reason is a 400 before the handler runs.
 *
 * The service enforces `PROVIDER_NOT_FOUND`,
 * `CANNOT_ACT_ON_SELF`, and `ALREADY_REJECTED` guards.
 */
adminProviderRouter.post(
  '/:id/reject',
  validateParams(adminProviderIdParamSchema),
  validateBody(rejectVerificationBodySchema),
  adminProviderController.rejectAdminProviderVerification,
);