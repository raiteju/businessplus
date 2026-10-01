/**
 * @businessplus/api -- admin user controller (HTTP layer)
 *
 * Thin HTTP adapter over `admin-user.service.ts` for the ADMIN user
 * management surface. Five endpoints:
 *
 *   GET    /api/v1/admin/users              -- paginated list
 *   GET    /api/v1/admin/users/:id          -- detail
 *   POST   /api/v1/admin/users/:id/suspend  -- active -> suspended
 *   POST   /api/v1/admin/users/:id/reinstate -- suspended -> active
 *   PATCH  /api/v1/admin/users/:id/role     -- change role
 *
 * ALL routes authenticated AND restricted to `role: 'admin'`. Role
 * enforcement happens at the route boundary via `authorize('admin')`
 * middleware; this file assumes the caller has already passed that
 * gate. The acting admin's `userId` comes from `requireAuth(req)` --
 * NEVER from the request body. The service uses it for the
 * self-lockout guards.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE IS SEPARATE FROM `admin-page.controller.ts`
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the page split -- see `admin-page.controller.ts`
 *   "WHY THIS FILE IS SEPARATE FROM `page.controller.ts`". One
 *   controller per admin concern keeps each file's trust boundary
 *   reviewable in isolation: every handler in `page.controller.ts`
 *   is public; every handler in `admin-page.controller.ts` and in
 *   THIS file assumes `authorize('admin')` has already fired.
 *
 *   The naming follows `admin-page.controller.ts` (prefix form,
 *   not the `.admin.` infix used by `matching.admin.controller.ts`).
 *   The folder has settled on the prefix form for new files.
 *
 * ---------------------------------------------------------------------
 * WHY SUSPEND / REINSTATE / CHANGE-ROLE ARE DEDICATED ENDPOINTS
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as publish/unpublish/rename for pages.
 *
 *   A generic `PATCH /admin/users/:id { status: 'suspended' }` would
 *   let a client change account lifecycle state as a side effect of
 *   updating an unrelated field, with no way for the server to
 *   distinguish "the operator meant to suspend this account" from
 *   "the operator's form sent a status field by accident". The
 *   service would have to guess, and the guard logic (self-lockout,
 *   last-admin) would fire on some code paths and not others.
 *
 *   Explicit endpoints, explicit methods, unambiguous errors.
 *
 *   The change-role action IS modelled as a `PATCH` because a role
 *   change has no side effects beyond the field itself -- no
 *   `publishedAt` analogue, no state-machine transition that other
 *   fields depend on. `PATCH /:id/role` names the one writable field
 *   (rather than a generic `PATCH /:id`) so a future endpoint like
 *   `PATCH /:id/email` can be added without collision.
 *
 * ---------------------------------------------------------------------
 * WHY `UserRole` / `UserStatus` ARRAYS ARE IMPORTED FROM THE SERVICE
 * ---------------------------------------------------------------------
 *
 *   Unlike `admin-page.controller.ts` -- which re-declares
 *   `PAGE_STATUSES` locally with a `satisfies` clause, because the
 *   page service exports it as a runtime value AND the controller
 *   already imports from the service for its handlers -- this file
 *   imports `USER_ROLES` and `USER_STATUSES` directly from
 *   `admin-user.service.ts`.
 *
 *   There is no circular dependency: the service imports from the
 *   repository, this file imports from the service, and the service
 *   does NOT import from this file. Import is cleaner than
 *   re-declare when the dependency graph permits it -- one array,
 *   one source of truth, no drift.
 *
 * ---------------------------------------------------------------------
 * WHY THE LIST ENDPOINT PARSES QUERY PARAMS INLINE (NOT VIA ZOD)
 * ---------------------------------------------------------------------
 *
 *   Same pattern as `admin-page.controller.ts` and
 *   `payment.controller.ts`. The codebase has `validateBody` and
 *   `validateParams` middleware but no `validateQuery`. Query
 *   parsing is done in the handler with explicit
 *   `typeof x === 'string'` guards.
 *
 *   The tolerant-query policy applies: an unrecognized `?role=`
 *   value is silently ignored (treated as "no filter"), not a 400.
 *   Query params are user-editable URLs; a stray bookmarked
 *   character should not break the page. Request BODIES are the
 *   opposite -- a malformed body is a client bug and is strictly
 *   validated.
 *
 * ---------------------------------------------------------------------
 * RESPONSE ENVELOPE
 * ---------------------------------------------------------------------
 *
 *   All success responses use `sendSuccess(res, data, message)` --
 *   the confirmed codebase pattern. Error responses are shaped by
 *   `errorHandler`; the `code` field surfaces from every throw site
 *   in `admin-user.service.ts`.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as adminUserService from './admin-user.service';
import { USER_ROLES, USER_STATUSES } from './admin-user.service';

import type { RequestHandler } from 'express';
import type { UserRole, UserStatus } from '@businessplus/shared-types';

// ---------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------

/**
 * MongoDB ObjectId format -- 24 hex characters, anchored at both
 * ends. Same regex as `admin-page.controller.ts`.
 */
const objectIdString = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'must be a 24-character ObjectId');

/**
 * The maximum page size the list endpoint will honour. Matches the
 * service's `LIST_MAX_PAGE_SIZE`.
 */
const LIST_MAX_PAGE_SIZE = 100;

/**
 * The default page size when the caller does not specify one.
 * Matches the service's clamp default.
 */
const LIST_DEFAULT_PAGE_SIZE = 20;

// ---------------------------------------------------------------------
// Schemas -- exported for the routes file to wire into middleware
// ---------------------------------------------------------------------

/**
 * `:id` path param for every `/admin/users/:id` route.
 */
export const adminUserIdParamSchema = z.object({
  id: objectIdString,
});

export type AdminUserIdParam = z.infer<typeof adminUserIdParamSchema>;

/**
 * `PATCH /admin/users/:id/role` body. Mirrors the wire contract's
 * `ChangeRoleInput`. The `role` field is a strict union -- an
 * unrecognized string is a 400, not a silently-ignored no-op.
 *
 * `USER_ROLES` is imported from the service; the `.enum()` call
 * accepts the readonly tuple form (Zod 3.x). If a future Zod major
 * requires a mutable array, wrap with `[...USER_ROLES]` -- the
 * compile error will make the location obvious.
 */
export const changeRoleBodySchema = z.object({
  role: z.enum(USER_ROLES as unknown as [UserRole, ...UserRole[]]),
});

export type ChangeRoleBody = z.infer<typeof changeRoleBodySchema>;

// ---------------------------------------------------------------------
// Param and body readers -- single localized casts
// ---------------------------------------------------------------------

/**
 * Read the validated `:id` path param. Safe cast because the routes
 * file wires `adminUserIdParamSchema` through `validateParams` --
 * by the time a request reaches a handler, the param has already
 * passed validation and has the exact inferred shape.
 */
function readIdParam(req: { params: unknown }): AdminUserIdParam {
  return req.params as AdminUserIdParam;
}

function readChangeRoleBody(req: { body: unknown }): ChangeRoleBody {
  return req.body as ChangeRoleBody;
}

// ---------------------------------------------------------------------
// Handlers -- list
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/users`
 *
 * Paginated list of ALL users, newest-registered first. Query
 * params:
 *
 *   ?page=N      1-indexed page number (default 1)
 *   ?pageSize=N  items per page, clamped to [1, 100] (default 20)
 *   ?role=X      'customer' | 'provider' | 'admin' (default: no filter)
 *   ?status=X    'pending_verification' | 'active' | 'suspended' |
 *                'deleted' (default: no filter)
 *
 * Returns `{ users, total, page, pageSize }` inside the standard
 * envelope. The `page` and `pageSize` echo back the EFFECTIVE
 * values (after clamping), so the admin console can render its
 * pagination footer without duplicating the clamping logic.
 *
 * Query parsing is inline -- see the file header.
 */
export const listAdminUsers: RequestHandler = asyncHandler(
  async (req, res) => {
    // Same discipline as `listAdminPages`: `requireAuth` is called
    // for symmetry with every other handler even though the list
    // endpoint does not use the userId. The admin gate runs at the
    // routes layer regardless.
    requireAuth(req);

    // -- Parse and clamp pagination --
    const rawPage =
      typeof req.query.page === 'string' ? Number(req.query.page) : NaN;
    const rawPageSize =
      typeof req.query.pageSize === 'string' ? Number(req.query.pageSize) : NaN;
    const page =
      Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const pageSize =
      Number.isFinite(rawPageSize) && rawPageSize >= 1
        ? Math.min(Math.floor(rawPageSize), LIST_MAX_PAGE_SIZE)
        : LIST_DEFAULT_PAGE_SIZE;

    // -- Parse role filter (tolerant -- unrecognized values ignored) --
    const rawRole = req.query.role;
    let role: UserRole | undefined;
    if (typeof rawRole === 'string') {
      const matched = USER_ROLES.find((r) => r === rawRole);
      if (matched !== undefined) {
        role = matched;
      }
    }

    // -- Parse status filter (tolerant -- same policy as role) --
    const rawStatus = req.query.status;
    let status: UserStatus | undefined;
    if (typeof rawStatus === 'string') {
      const matched = USER_STATUSES.find((s) => s === rawStatus);
      if (matched !== undefined) {
        status = matched;
      }
    }

    // -- Build the filter conditionally so we never pass
    //    `{ role: undefined }` into the repository --
    //    `buildMongoFilter` ignores undefined keys anyway, but
    //    omitting them here keeps the intent obvious. --
    const filter: { role?: UserRole; status?: UserStatus } = {};
    if (role !== undefined) {
      filter.role = role;
    }
    if (status !== undefined) {
      filter.status = status;
    }

    // -- Delegate to the service --
    const result = await adminUserService.listUsers(
      filter,
      page,
      pageSize,
    );

    sendSuccess(
      res,
      {
        users: result.users,
        total: result.total,
        page,
        pageSize,
      },
      'Users fetched',
    );
  },
);

// ---------------------------------------------------------------------
// Handlers -- detail
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/users/:id`
 *
 * Detail read for any user. Returns 404 with code `USER_NOT_FOUND`
 * when no user exists with the given id (including malformed
 * ObjectId -- the service maps that to 404, not 400).
 */
export const getAdminUser: RequestHandler = asyncHandler(
  async (req, res) => {
    requireAuth(req);
    const { id } = readIdParam(req);
    const user = await adminUserService.getUserById(id);
    if (user === null) {
      const { ApiError } = await import('../../shared/core/ApiError');
      throw ApiError.notFound('User not found.', {
        code: 'USER_NOT_FOUND',
      });
    }
    sendSuccess(res, user, 'User fetched');
  },
);

// ---------------------------------------------------------------------
// Handlers -- suspend / reinstate
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/users/:id/suspend`
 *
 * Transition a user to `status: 'suspended'`. No request body --
 * the `:id` is the entire input.
 *
 * Errors thrown by the service (shaped by `errorHandler`):
 *   - 400 `USER_DELETED`         -- target is in the terminal state
 *   - 400 `ALREADY_SUSPENDED`    -- target is already suspended
 *   - 400 `CANNOT_SUSPEND_SELF`  -- actor is the target
 *   - 400 `LAST_ADMIN`           -- target is the only active admin
 *   - 404 `USER_NOT_FOUND`       -- no user with that id
 */
export const suspendAdminUser: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const { id } = readIdParam(req);
    const user = await adminUserService.suspendUser(id, userId);
    sendSuccess(res, user, 'User suspended');
  },
);

/**
 * `POST /api/v1/admin/users/:id/reinstate`
 *
 * Transition a suspended user back to `'active'` (or
 * `'pending_verification'` if their email was never verified --
 * see `admin-user.service.ts` "REINSTATE SETS STATUS BASED ON
 * `emailVerified`"). No request body.
 *
 * Errors:
 *   - 400 `USER_DELETED`    -- target is in the terminal state
 *   - 400 `NOT_SUSPENDED`   -- target is not currently suspended
 *   - 404 `USER_NOT_FOUND`  -- no user with that id
 */
export const reinstateAdminUser: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const { id } = readIdParam(req);
    const user = await adminUserService.reinstateUser(id, userId);
    sendSuccess(res, user, 'User reinstated');
  },
);

// ---------------------------------------------------------------------
// Handlers -- change role
// ---------------------------------------------------------------------

/**
 * `PATCH /api/v1/admin/users/:id/role`
 *
 * Change a user's role. Body is `{ role: UserRole }` -- the only
 * writable field on a user from the admin console.
 *
 * Errors:
 *   - 400 `USER_DELETED`           -- target is in the terminal state
 *   - 400 `ROLE_UNCHANGED`         -- new role equals current role
 *   - 400 `CANNOT_CHANGE_OWN_ROLE` -- actor is the target
 *   - 400 `LAST_ADMIN`             -- target is the sole active admin
 *   - 404 `USER_NOT_FOUND`         -- no user with that id
 */
export const changeAdminUserRole: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const { id } = readIdParam(req);
    const body = readChangeRoleBody(req);
    const user = await adminUserService.changeRole(id, body, userId);
    sendSuccess(res, user, 'User role updated');
  },
);