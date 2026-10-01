/**
 * @businessplus/api -- admin user routes
 *
 * Express router binding the admin-user handlers to their URLs.
 * Same discipline as every other feature router: named export,
 * `Router()` from express, middleware per route.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/admin/users` in
 *   `routes/index.ts`:
 *
 *     routes.use('/admin/users', adminUserRouter);
 *
 *   Final URL layout:
 *
 *     GET    /api/v1/admin/users
 *     GET    /api/v1/admin/users/:id
 *     POST   /api/v1/admin/users/:id/suspend
 *     POST   /api/v1/admin/users/:id/reinstate
 *     PATCH  /api/v1/admin/users/:id/role
 *
 * ---------------------------------------------------------------------
 * WHY THIS ROUTER IS IN `modules/admin/` (NOT `modules/user/`)
 * ---------------------------------------------------------------------
 *
 *   There is no `modules/user/` folder in this codebase -- user
 *   identity concerns are owned by `modules/auth/`, which serves
 *   the self-scoped `/auth/*` surface. Admin-namespaced user
 *   concerns live here, alongside `admin-page.*` and
 *   `matching.admin.*`.
 *
 *   The split mirrors `admin-page.*` exactly: the auth module owns
 *   the /auth surface, the admin module owns the /admin/users
 *   surface. If a self-scoped user feature ever appears (say,
 *   `/me/preferences`), it goes in `modules/auth/`, not here.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   Every endpoint in this router reads or mutates user account
 *   state that is not the caller's own. An anonymous visitor
 *   calling any of them must get a 401; a signed-in non-admin
 *   (customer or provider) must get a 403.
 *
 *   The gate is applied uniformly at the router level, ONCE, not
 *   per-route -- a future contributor adding a new endpoint to
 *   this router cannot forget the gate, because there is no
 *   per-route gate to forget. Same posture as
 *   `admin-page.routes.ts` and `matching.admin.routes.ts`.
 *
 *   The `authenticate` middleware populates `req.user` (which the
 *   controller reads via `requireAuth(req)`); the `authorize('admin')`
 *   middleware then rejects any user whose role is not `'admin'`
 *   BEFORE the handler runs. Neither middleware is optional.
 *
 *   The service's self-lockout guards (cannot suspend yourself,
 *   cannot change your own role) are layered ON TOP of this gate
 *   -- they are not a substitute for it. An admin who is not
 *   themselves the target of the action is the only caller that
 *   can succeed on any write.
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
 *     POST   /:id/suspend   (param + literal)
 *     POST   /:id/reinstate (param + literal)
 *     PATCH  /:id/role      (param + literal)
 *
 *   The collection root and the single-resource route do not
 *   collide today (different segment counts from Express's
 *   perspective). The ordering is discipline for the FUTURE case:
 *   if a route like `GET /count` or `GET /me` is ever added to
 *   this router, it MUST be declared BEFORE `/:id`, or Express will
 *   route the request to `getAdminUser` with `id === 'count'`,
 *   which the param validator (`adminUserIdParamSchema`) will
 *   reject with a 400 -- a confusing error for what should be a
 *   valid route.
 *
 *   The literal suffixes (`/suspend`, `/reinstate`, `/role`) are
 *   not at risk of collision -- Express matches the full segment
 *   chain, so `/abc/suspend` never matches `/:id` (a single-segment
 *   pattern). They are grouped here for readability, not for
 *   ordering safety.
 *
 * ---------------------------------------------------------------------
 * WHY THE CHANGE-ROLE ROUTE IS PATCH, NOT POST
 * ---------------------------------------------------------------------
 *
 *   Suspend and reinstate are POST -- they are lifecycle
 *   TRANSITIONS with side effects on fields beyond the one the
 *   caller names (see `admin-user.service.ts`
 *   "REINSTATE SETS STATUS BASED ON `emailVerified`"). They are
 *   "do this thing to that resource", which is the POST verb's
 *   semantics.
 *
 *   Change-role is PATCH -- it sets one field on the resource to
 *   the value the caller provides, with no derived side effects.
 *   `PATCH /:id/role { role }` reads as "partially update the
 *   :id resource, replacing the role field". That is exactly what
 *   the handler does.
 *
 *   The path also NAMES the writable field (`/role` rather than a
 *   generic `PATCH /:id`). This leaves room for a future
 *   `PATCH /:id/email` without collision, and it makes the URL
 *   self-documenting -- a reader of the routes file does not have
 *   to open the controller to learn what a bare PATCH touches.
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   The codebase rule: nested sub-routers whose handlers need to
 *   read params declared on the PARENT route must use
 *   `Router({ mergeParams: true })`.
 *
 *   This router is mounted directly at `/admin/users` with no
 *   ancestor params. `req.params.id` is declared entirely by the
 *   routes on THIS router. `mergeParams` would be a no-op.
 *
 *   Same reasoning as `admin-page.routes.ts` and `page.routes.ts`.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import {
  validateBody,
  validateParams,
} from '../../shared/middleware/validate';

import * as adminUserController from './admin-user.controller';
import {
  adminUserIdParamSchema,
  changeRoleBodySchema,
} from './admin-user.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const adminUserRouter = Router();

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

adminUserRouter.use(authenticate);
adminUserRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Collection routes (STATIC -- declared before any `/:id` route)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/users`
 *
 * Paginated list of ALL users, newest-registered first. Query
 * params: `?page`, `?pageSize`, `?role`, `?status` -- see the
 * controller's `listAdminUsers` JSDoc for the exact parsing and
 * clamping rules.
 *
 * No `validateParams` -- there are no path params. No
 * `validateBody` -- this is a GET. Query params are parsed inline
 * in the handler (same pattern `admin-page.controller.ts` and
 * `payment.controller.ts` use for their list endpoints).
 */
adminUserRouter.get('/', adminUserController.listAdminUsers);

// ---------------------------------------------------------------------
// Single-resource routes (PARAM -- declared after the collection)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/users/:id`
 *
 * Detail read for any user. Returns 404 with code `USER_NOT_FOUND`
 * when no user exists with the given id.
 */
adminUserRouter.get(
  '/:id',
  validateParams(adminUserIdParamSchema),
  adminUserController.getAdminUser,
);

/**
 * `POST /api/v1/admin/users/:id/suspend`
 *
 * Transition a user to `status: 'suspended'`. No request body --
 * the `:id` is the entire input.
 *
 * The service enforces the four guards documented in
 * `admin-user.service.ts` "THE FIVE GUARDS": `USER_DELETED`,
 * `ALREADY_SUSPENDED`, `CANNOT_SUSPEND_SELF`, `LAST_ADMIN`.
 */
adminUserRouter.post(
  '/:id/suspend',
  validateParams(adminUserIdParamSchema),
  adminUserController.suspendAdminUser,
);

/**
 * `POST /api/v1/admin/users/:id/reinstate`
 *
 * Transition a suspended user back to `'active'` (or
 * `'pending_verification'` if their email was never verified).
 * No request body.
 *
 * The service enforces `USER_DELETED` and `NOT_SUSPENDED` guards.
 */
adminUserRouter.post(
  '/:id/reinstate',
  validateParams(adminUserIdParamSchema),
  adminUserController.reinstateAdminUser,
);

/**
 * `PATCH /api/v1/admin/users/:id/role`
 *
 * Change a user's role. Body is `{ role: UserRole }` -- the only
 * writable field on a user from the admin console. See the file
 * header "WHY THE CHANGE-ROLE ROUTE IS PATCH, NOT POST".
 *
 * The service enforces `USER_DELETED`, `ROLE_UNCHANGED`,
 * `CANNOT_CHANGE_OWN_ROLE`, and `LAST_ADMIN` guards.
 */
adminUserRouter.patch(
  '/:id/role',
  validateParams(adminUserIdParamSchema),
  validateBody(changeRoleBodySchema),
  adminUserController.changeAdminUserRole,
);