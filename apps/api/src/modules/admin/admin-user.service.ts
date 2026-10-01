/**
 * @businessplus/api -- admin user service (business logic)
 *
 * The single source of truth for "who can act on a user account,
 * what transitions are legal, and what the wire shape looks like".
 * Composes the admin-user repository with three concerns the
 * repository is deliberately ignorant of:
 *
 *   1. TRANSITION LEGALITY -- the repository writes whatever status
 *      or role it is handed; the service is where "you cannot
 *      suspend a deleted user" and "reinstate is only legal from
 *      the suspended state" live.
 *
 *   2. SELF-LOCKOUT GUARDS -- an admin cannot suspend their own
 *      account or change their own role. The repository has no
 *      concept of "who is asking"; the service enforces it.
 *
 *   3. WIRE-SHAPE MAPPING -- lean docs become `AdminUserSummary` /
 *      `AdminUserView`. Same discipline as `page.service.ts` --
 *      see that file's "WHY WIRE MAPPERS LIVE IN THE SERVICE".
 *
 * ---------------------------------------------------------------------
 * WHY THE READ PATH IS FORGIVING AND THE WRITE PATH IS STRICT
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `page.service.ts` and `pricing.service.ts`.
 *   Restated because the consequence is user-visible:
 *
 *   - `getUserById` returns `null` when no user exists. The
 *     controller maps `null` to a 404. This is not an error -- it
 *     is the normal outcome of "the admin clicked a stale link".
 *
 *   - The write paths (`suspendUser`, `reinstateUser`,
 *     `changeRole`) THROW `ApiError` when they cannot complete. An
 *     admin clicking "Suspend" and getting back `{ success: true }`
 *     when nothing changed is a worse failure than a loud 400 --
 *     it leaves the UI in a state that lies about reality.
 *
 * ---------------------------------------------------------------------
 * THE FIVE GUARDS, IN ORDER, AND WHY EACH EXISTS
 * ---------------------------------------------------------------------
 *
 *   Every write path runs a subset of these checks in a specific
 *   order. The order matters -- a caller who is both trying to
 *   change their own role AND trying to demote the last admin
 *   should see `CANNOT_CHANGE_OWN_ROLE` (the more specific,
 *   more actionable error), not `LAST_ADMIN`.
 *
 *   1. NOT_FOUND (404). The target user id does not resolve. Maps
 *      to the wire's "this link is stale" case.
 *
 *   2. USER_DELETED (400). The target is in the terminal
 *      `'deleted'` state. No transition is legal from `'deleted'`;
 *      a resurrection flow is a separate feature that would need
 *      its own audit trail.
 *
 *   3. ROLE_UNCHANGED (400). `changeRole` only. The new role
 *      equals the current role. Rejected rather than treated as a
 *      no-op success, because the admin console's "Save" button
 *      would otherwise confirm a write that never happened.
 *
 *   4. CANNOT_SUSPEND_SELF / CANNOT_CHANGE_OWN_ROLE (400). The
 *      actor's id equals the target's id. Self-lockout guards --
 *      see "SELF-LOCKOUT" below.
 *
 *   5. LAST_ADMIN (400). The target is the sole remaining active
 *      admin and the action would remove them from that state
 *      (suspend, or demote to non-admin). Without this guard, an
 *      admin could lock the entire platform out of the admin
 *      console.
 *
 * ---------------------------------------------------------------------
 * SELF-LOCKOUT -- WHY IT IS A HARD RULE, NOT A WARNING
 * ---------------------------------------------------------------------
 *
 *   An admin who suspends themselves cannot sign back in to
 *   unsuspend. An admin who demotes themselves to customer loses
 *   the admin role and cannot grant it back. Both are irreversible
 *   without out-of-band intervention (a mongosh command, a fresh
 *   seed-admin run).
 *
 *   The correct UX is not "show a scary warning and let them do it
 *   anyway" -- the correct UX is to refuse the action and tell the
 *   operator to ask another admin. In the launch state (one admin),
 *   the correct answer is "there is no other admin; you cannot do
 *   this".
 *
 *   The guard is NOT a check on `actorId === targetId` only -- it
 *   is also enforced at the routes layer by requiring `authenticate
 *   + authorize('admin')`, so the actor is always an admin and the
 *   self-check is meaningful. A customer with a copy of the admin
 *   URL would fail the route gate before reaching this service.
 *
 * ---------------------------------------------------------------------
 * THE LAST-ADMIN GUARD AND ITS KNOWN RACE
 * ---------------------------------------------------------------------
 *
 *   The service calls `repo.countActiveAdmins()` and rejects the
 *   action when the count is <= 1 AND the target is one of those
 *   admins.
 *
 *   This is a TOCTOU check, not a transaction. Two concurrent
 *   requests can both observe count=2, both pass, and both remove
 *   one admin -- leaving zero. The window is microseconds wide and
 *   requires multiple admins racing on the same document set.
 *
 *   The race is accepted for v1. See `admin-user.repository.ts`
 *   "THE ONE REAL RACE CONDITION" for the full argument and the
 *   future fix path (an aggregation-pipeline `findOneAndUpdate`
 *   with a conditional on the count).
 *
 * ---------------------------------------------------------------------
 * REINSTATE SETS STATUS BASED ON `emailVerified`
 * ---------------------------------------------------------------------
 *
 *   A user can be suspended from either `'active'` or
 *   `'pending_verification'`. When reinstated, the correct target
 *   status is not always `'active'`:
 *
 *     - If they were suspended from `'active'` (email verified),
 *       reinstate to `'active'`.
 *     - If they were suspended from `'pending_verification'`
 *       (email not verified), reinstate to `'pending_verification'`
 *       -- forcing them to `'active'` would bypass email
 *       verification.
 *
 *   The decision is driven by `emailVerified`, not by "what was
 *   their status before suspension" -- the schema does not record
 *   the pre-suspension status. Using `emailVerified` as the proxy
 *   is correct because the auth flow only transitions a user to
 *   `'active'` after email verification (or an OAuth provider
 *   asserting a verified email). The two facts are correlated by
 *   the auth service's own invariants.
 *
 *   When `emailVerified` is true but status is
 *   `'pending_verification'` (an inconsistent state that should not
 *   exist), reinstate to `'active'` -- trust the more permissive
 *   signal. This is a defensive posture, not a documented workflow.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY WRITE RETURNS THE FULL `AdminUserView`, NOT JUST AN ACK
 * ---------------------------------------------------------------------
 *
 *   The admin console's detail view re-renders the user's status
 *   badge, role badge, and "last activity" line after every action.
 *   Returning the full view means the caller does not need a
 *   follow-up `GET` -- one round-trip, no window where the UI shows
 *   stale data.
 *
 *   Same pattern as `publishPage` / `unpublishPage` in
 *   `page.service.ts`, which return the post-transition `PageView`.
 */

import { ApiError } from '../../shared/core/ApiError';

import * as adminUserRepo from './admin-user.repository';

import type {
  AdminUserSummary,
  AdminUserView,
  ChangeRoleInput,
  UserRole,
  UserStatus,
} from '@businessplus/shared-types';
import type {
  LeanUser,
  LeanUserSummary,
  ListUsersFilter,
} from './admin-user.repository';

// ---------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------

/**
 * The maximum number of users returned by `listUsers` in a single
 * call. Mirrors `page.service.ts`'s `LIST_MAX_PAGE_SIZE` -- a
 * generous cap that prevents an accidental unbounded list. The
 * DEFAULT page size lives in the controller; this file only
 * enforces the CEILING.
 */
const LIST_MAX_PAGE_SIZE = 100;

// ---------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------

/**
 * Read a user's full profile by id. Used by the admin console's
 * detail view.
 *
 * Returns `null` when no user exists with that id (including the
 * case of a malformed ObjectId -- the repository translates that
 * to `null`, and the caller maps it to 404).
 */
export async function getUserById(
  id: string,
): Promise<AdminUserView | null> {
  const lean = await adminUserRepo.findById(id);
  if (lean === null) {
    return null;
  }
  return toUserView(lean);
}

/**
 * The shape returned by `listUsers`. The controller wraps this in
 * its pagination envelope -- the service returns the raw items and
 * total so the controller owns the wire envelope shape without the
 * service knowing about HTTP.
 */
export interface ListUsersResult {
  readonly users: readonly AdminUserSummary[];
  readonly total: number;
}

/**
 * List user summaries for the admin console. Returns at most
 * `LIST_MAX_PAGE_SIZE` items per call; the effective page size is
 * the requested size clamped to `[1, LIST_MAX_PAGE_SIZE]`.
 *
 * The page number is 1-indexed. A caller passing `page=0` or a
 * negative number gets page 1; a caller passing `page=999` on a
 * small collection gets an empty array with the correct total.
 *
 * @param filter   - `{ role?, status? }`. Omit both to list every
 *                   user regardless of role or state.
 * @param page     - 1-indexed page number.
 * @param pageSize - items per page. Clamped to `[1, LIST_MAX_PAGE_SIZE]`.
 */
export async function listUsers(
  filter: ListUsersFilter,
  page: number,
  pageSize: number,
): Promise<ListUsersResult> {
  const safePage = page < 1 ? 1 : Math.floor(page);
  const safePageSize = Math.min(
    Math.max(1, Math.floor(pageSize)),
    LIST_MAX_PAGE_SIZE,
  );
  const skip = (safePage - 1) * safePageSize;

  // Parallel fetch -- the list and the count are independent. Same
  // pattern as `page.service.ts`'s `listPages`.
  const [leanSummaries, total] = await Promise.all([
    adminUserRepo.listSummaries(filter, { skip, limit: safePageSize }),
    adminUserRepo.countByFilter(filter),
  ]);

  return {
    users: leanSummaries.map(toUserSummary),
    total,
  };
}

// ---------------------------------------------------------------------
// Writes -- suspend
// ---------------------------------------------------------------------

/**
 * Suspend a user account. Legal from `'active'` and
 * `'pending_verification'`; rejected from `'suspended'` (already
 * there) and `'deleted'` (terminal).
 *
 * THROWS `ApiError.notFound` with code `USER_NOT_FOUND` when no
 * user exists with the given id.
 *
 * THROWS `ApiError.badRequest` with code `USER_DELETED` when the
 * target is in the terminal `'deleted'` state.
 *
 * THROWS `ApiError.badRequest` with code `ALREADY_SUSPENDED` when
 * the target is already suspended. Rejected rather than treated as
 * a no-op success -- a UI that calls suspend on an already-suspended
 * user is a UI bug worth surfacing.
 *
 * THROWS `ApiError.badRequest` with code `CANNOT_SUSPEND_SELF` when
 * the actor is the target. See "SELF-LOCKOUT" in the file header.
 *
 * THROWS `ApiError.badRequest` with code `LAST_ADMIN` when the
 * target is the only remaining active admin. Without this guard,
 * the platform would lose its last usable admin account.
 *
 * @param id      - the MongoDB `_id` of the target user.
 * @param actorId - the authenticated admin's User `_id` as a
 *                  string. Comes from `requireAuth(req)` in the
 *                  controller, NEVER from the request body.
 */
export async function suspendUser(
  id: string,
  actorId: string,
): Promise<AdminUserView> {
  const target = await adminUserRepo.findById(id);
  if (target === null) {
    throw ApiError.notFound('User not found.', {
      code: 'USER_NOT_FOUND',
    });
  }

  if (target.status === 'deleted') {
    throw ApiError.badRequest(
      'This account has been deleted and cannot be suspended.',
      { code: 'USER_DELETED' },
    );
  }

  if (target.status === 'suspended') {
    throw ApiError.badRequest('This account is already suspended.', {
      code: 'ALREADY_SUSPENDED',
    });
  }

  if (target._id.toString() === actorId) {
    throw ApiError.badRequest(
      'You cannot suspend your own account. Ask another admin to do it.',
      { code: 'CANNOT_SUSPEND_SELF' },
    );
  }

  // Last-admin guard. Only fires when the target is an active
  // admin -- an admin whose status is 'pending_verification' is
  // already non-functional and does not count toward the platform's
  // available admin pool.
  if (target.role === 'admin' && target.status === 'active') {
    const activeAdmins = await adminUserRepo.countActiveAdmins();
    if (activeAdmins <= 1) {
      throw ApiError.badRequest(
        'This is the last active admin account. Suspend a different ' +
          'account, or promote another user to admin first.',
        { code: 'LAST_ADMIN' },
      );
    }
  }

  const updated = await adminUserRepo.setStatus(id, 'suspended');
  if (updated === null) {
    // The user existed microseconds ago (we just read it) but not
    // now. A concurrent delete wins the race. The correct caller
    // response is "not found".
    throw ApiError.notFound('User not found.', {
      code: 'USER_NOT_FOUND',
    });
  }

  return toUserView(updated);
}

// ---------------------------------------------------------------------
// Writes -- reinstate
// ---------------------------------------------------------------------

/**
 * Reinstate a suspended user. Legal only from `'suspended'`.
 *
 * The post-reinstate status is derived from `emailVerified` -- see
 * "REINSTATE SETS STATUS BASED ON `emailVerified`" in the file
 * header.
 *
 * THROWS `ApiError.notFound` with code `USER_NOT_FOUND` when no
 * user exists with the given id.
 *
 * THROWS `ApiError.badRequest` with code `USER_DELETED` when the
 * target is in the terminal `'deleted'` state.
 *
 * THROWS `ApiError.badRequest` with code `NOT_SUSPENDED` when the
 * target is not in the `'suspended'` state. Reinstate is not a
 * general-purpose "activate this user" action -- that is a
 * different feature (email verification or admin approval), and
 * conflating them would let an admin bypass email verification.
 *
 * @param id      - the MongoDB `_id` of the target user.
 * @param actorId - the authenticated admin's User id. Not
 *                  compared against the target -- an admin CAN
 *                  reinstate their own account only if another
 *                  admin suspended it, which means the actor id
 *                  (the currently-signed-in admin) is different
 *                  from the target id (the suspended admin). The
 *                  self-guard does not apply here.
 */
export async function reinstateUser(
  id: string,
  actorId: string,
): Promise<AdminUserView> {
  const target = await adminUserRepo.findById(id);
  if (target === null) {
    throw ApiError.notFound('User not found.', {
      code: 'USER_NOT_FOUND',
    });
  }

  if (target.status === 'deleted') {
    throw ApiError.badRequest(
      'This account has been deleted and cannot be reinstated.',
      { code: 'USER_DELETED' },
    );
  }

  if (target.status !== 'suspended') {
    throw ApiError.badRequest(
      'Only suspended accounts can be reinstated.',
      { code: 'NOT_SUSPENDED' },
    );
  }

  const nextStatus: UserStatus = target.emailVerified
    ? 'active'
    : 'pending_verification';

  const updated = await adminUserRepo.setStatus(id, nextStatus);
  if (updated === null) {
    throw ApiError.notFound('User not found.', {
      code: 'USER_NOT_FOUND',
    });
  }

  // `actorId` is intentionally unused beyond the signature. It is
  // accepted because every write handler in this file receives the
  // authenticated actor -- future audit-log writes will consume it,
  // and removing it now would force every caller to be updated
  // later. The `void` marker tells TypeScript the omission is
  // deliberate under `noUnusedParameters`.
  void actorId;

  return toUserView(updated);
}

// ---------------------------------------------------------------------
// Writes -- change role
// ---------------------------------------------------------------------

/**
 * Change a user's role. Legal from any non-`'deleted'` status.
 *
 * THROWS `ApiError.notFound` with code `USER_NOT_FOUND` when no
 * user exists with the given id.
 *
 * THROWS `ApiError.badRequest` with code `USER_DELETED` when the
 * target is in the terminal `'deleted'` state.
 *
 * THROWS `ApiError.badRequest` with code `ROLE_UNCHANGED` when the
 * new role equals the current role. Rejected rather than treated as
 * a no-op success -- see "THE FIVE GUARDS" in the file header.
 *
 * THROWS `ApiError.badRequest` with code `CANNOT_CHANGE_OWN_ROLE`
 * when the actor is the target. See "SELF-LOCKOUT".
 *
 * THROWS `ApiError.badRequest` with code `LAST_ADMIN` when the
 * target is the sole active admin and the new role is not
 * `'admin'`. Demoting the last admin would leave the platform with
 * no admin accounts.
 *
 * @param id      - the MongoDB `_id` of the target user.
 * @param input   - the wire `ChangeRoleInput`. Only `role` is read.
 * @param actorId - the authenticated admin's User id.
 */
export async function changeRole(
  id: string,
  input: ChangeRoleInput,
  actorId: string,
): Promise<AdminUserView> {
  const target = await adminUserRepo.findById(id);
  if (target === null) {
    throw ApiError.notFound('User not found.', {
      code: 'USER_NOT_FOUND',
    });
  }

  if (target.status === 'deleted') {
    throw ApiError.badRequest(
      'This account has been deleted and its role cannot be changed.',
      { code: 'USER_DELETED' },
    );
  }

  if (input.role === target.role) {
    throw ApiError.badRequest(
      `This user already has the "${input.role}" role.`,
      { code: 'ROLE_UNCHANGED' },
    );
  }

  if (target._id.toString() === actorId) {
    throw ApiError.badRequest(
      'You cannot change your own role. Ask another admin to do it.',
      { code: 'CANNOT_CHANGE_OWN_ROLE' },
    );
  }

  // Last-admin guard. Fires only when the target IS an active
  // admin AND the new role is not 'admin'. A role change from
  // 'admin' to 'admin' is impossible here (rejected by
  // ROLE_UNCHANGED above), and a role change from 'customer' to
  // 'admin' can only INCREASE the admin pool.
  if (
    target.role === 'admin' &&
    target.status === 'active' &&
    input.role !== 'admin'
  ) {
    const activeAdmins = await adminUserRepo.countActiveAdmins();
    if (activeAdmins <= 1) {
      throw ApiError.badRequest(
        'This is the last active admin account. Demoting it would ' +
          'leave the platform with no admins. Promote another user ' +
          'first.',
        { code: 'LAST_ADMIN' },
      );
    }
  }

  const updated = await adminUserRepo.setRole(id, input.role);
  if (updated === null) {
    throw ApiError.notFound('User not found.', {
      code: 'USER_NOT_FOUND',
    });
  }

  return toUserView(updated);
}

// ---------------------------------------------------------------------
// Private helpers -- wire-shape mappers
// ---------------------------------------------------------------------

/**
 * Map a lean summary projection to the wire's `AdminUserSummary`.
 * Pure -- no I/O, no side effects.
 */
function toUserSummary(lean: LeanUserSummary): AdminUserSummary {
  return {
    id: lean._id.toString(),
    email: lean.email,
    name: lean.name,
    role: lean.role,
    status: lean.status,
    avatarUrl: lean.avatarUrl,
    lastLoginAt:
      lean.lastLoginAt !== null ? lean.lastLoginAt.toISOString() : null,
    createdAt: lean.createdAt.toISOString(),
  };
}

/**
 * Map a lean full document to the wire's `AdminUserView`. Extends
 * `toUserSummary` with the detail-only fields (`emailVerified`,
 * `linkedProviders`, `updatedAt`).
 *
 * Structural typing lets `toUserSummary` accept a `LeanUser` because
 * `LeanUser` has every field `LeanUserSummary` needs. This is
 * deliberate -- the summary mapper is the single source of truth
 * for the shared fields, and a future contributor who adds a field
 * to the summary adds it once.
 */
function toUserView(lean: LeanUser): AdminUserView {
  return {
    ...toUserSummary(lean),
    emailVerified: lean.emailVerified,
    linkedProviders: lean.linkedProviders,
    updatedAt: lean.updatedAt.toISOString(),
  };
}

// ---------------------------------------------------------------------
// Silent sentinel exports -- keeps `UserRole` and `UserStatus`
// imported for the repository's type narrowing
// ---------------------------------------------------------------------

/**
 * Re-exported for the controller's benefit. The controller accepts
 * `?role=` and `?status=` query params as strings and needs a
 * compile-time set of the legal values to narrow against. Placing
 * the arrays here (not in shared-types) keeps the wire contract
 * free of runtime values while giving the controller a single
 * source of truth, kept in lockstep with the unions by the
 * `satisfies` clauses.
 */
export const USER_ROLES: readonly UserRole[] = [
  'customer',
  'provider',
  'admin',
] as const satisfies readonly UserRole[];

export const USER_STATUSES: readonly UserStatus[] = [
  'pending_verification',
  'active',
  'suspended',
  'deleted',
] as const satisfies readonly UserStatus[];