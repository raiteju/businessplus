'use server';

/**
 * @businessplus/web -- admin users Server Actions
 *
 * Server Actions for the admin console's Users section write path.
 * Three actions, mapping 1:1 to the three mutating endpoints on
 * /admin/users:
 *
 *   suspendUser(id)       POST   /admin/users/:id/suspend
 *   reinstateUser(id)     POST   /admin/users/:id/reinstate
 *   changeUserRole(id, r) PATCH  /admin/users/:id/role
 *
 * ---------------------------------------------------------------------
 * WHY THESE LIVE IN A SEPARATE FILE FROM admin-users.ts
 * ---------------------------------------------------------------------
 *
 *   Same split as `admin-pages.ts` (reads) vs
 *   `admin-pages.action.ts` (writes). See that pair's headers for
 *   the full rationale. The short version: a Server Component that
 *   imports a `'use server'` file for a read fetcher drags a
 *   Client/Server boundary into a context that does not need one.
 *
 *   Reads: `lib/admin-users.ts`.
 *   Writes: this file.
 *
 * ---------------------------------------------------------------------
 * WHY SUSPEND / REINSTATE / CHANGE-ROLE ARE THREE SEPARATE ACTIONS
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the backend controller
 *   (`admin-user.controller.ts` "WHY SUSPEND / REINSTATE /
 *   CHANGE-ROLE ARE DEDICATED ENDPOINTS"). Restated at the Web
 *   layer because the consequence is user-visible:
 *
 *     - A generic `updateUser({ status, role })` action would let
 *       the admin form send `{ status: 'suspended' }` as a side
 *       effect of editing an unrelated field -- and the network
 *       call would fire, the UI would show "saved", and the user
 *       would be locked out.
 *
 *     - The three actions have different error code sets. Suspend
 *       can return `CANNOT_SUSPEND_SELF` / `ALREADY_SUSPENDED` /
 *       `LAST_ADMIN`. Reinstate can return `NOT_SUSPENDED`.
 *       Change-role can return `ROLE_UNCHANGED` /
 *       `CANNOT_CHANGE_OWN_ROLE`. Keeping the actions separate
 *       keeps each caller's error handling scoped to the codes
 *       that action can actually produce.
 *
 * ---------------------------------------------------------------------
 * THE FAILURE SHAPE (SERVER ACTION LAYER)
 * ---------------------------------------------------------------------
 *
 *   Every action returns a discriminated union:
 *
 *     { success: true, ...payload }
 *     { success: false, error: string, code: string | null }
 *
 *   The failure field is 'error', NOT 'message'. This is the Server
 *   Action convention -- see `auth.action.ts` and
 *   `admin-pages.action.ts`. The API envelope (one layer below)
 *   uses 'message'; the Server Action layer translates it into
 *   'error' before returning to the caller.
 *
 *   'code' carries `ApiError.code` verbatim -- e.g.
 *   `CANNOT_SUSPEND_SELF`, `LAST_ADMIN`, `USER_NOT_FOUND`. Callers
 *   branch on 'code' when they need behavior, never on the
 *   human-readable 'error' string.
 *
 *   Network failures, timeouts, and 5xx responses that do not
 *   produce an `ApiError` are RE-THROWN. The caller's try/catch --
 *   or, more commonly, Next.js's error boundary -- handles them.
 *   Same discipline as `admin-pages.action.ts`.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ACTION REVALIDATES THE WHOLE LAYOUT
 * ---------------------------------------------------------------------
 *
 *   Same rule as `admin-pages.action.ts` and every other Server
 *   Action in this codebase. `revalidatePath('/', 'layout')` marks
 *   every cached RSC payload under the root layout as stale. It is
 *   broad, and deliberately so:
 *
 *     - A suspend / reinstate / role change can flip which surfaces
 *       a user can reach. The navigation (bell, avatar dropdown,
 *       any future role-aware nav) reads from cached RSC payloads;
 *       invalidating the root layout makes the next navigation
 *       re-fetch with the correct role.
 *
 *     - The admin user list and detail reads use `no-store`, so
 *       they are NOT cached -- but other parts of the admin tree
 *       may cache, and the caller is expected to `router.refresh()`
 *       after a successful action anyway. The two-half contract
 *       (revalidate marks stale; refresh triggers the fetch) is
 *       documented in `review.action.ts`.
 *
 *   The caller is STILL responsible for `router.refresh()` after a
 *   successful action. On FAILURE the action does NOT revalidate --
 *   nothing was mutated, nothing needs to be marked stale.
 *
 * ---------------------------------------------------------------------
 * 'USE SERVER' FILE CONSTRAINT - ASYNC FUNCTIONS ONLY
 * ---------------------------------------------------------------------
 *
 *   Next.js enforces that a file marked 'use server' may ONLY
 *   export async functions. Every result type declared here is
 *   module-private. `ChangeRoleInput` comes from
 *   `@businessplus/shared-types` and is imported with `import type`
 *   -- it erases at compile time and does not violate the
 *   constraint.
 */

import { revalidatePath } from 'next/cache';

import type {
  AdminUserView,
  ChangeRoleInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Result types (module-private)
// -----------------------------------------------------------------------------

/**
 * Result of suspendUser and reinstateUser. Both return the updated
 * `AdminUserView` on success so the caller can rebase its local
 * state without a follow-up GET. The two actions share this result
 * type because the success and failure branches are structurally
 * identical -- only the endpoint path differs.
 */
type UserTransitionResult =
  | { readonly success: true; readonly user: AdminUserView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

/**
 * Result of changeUserRole. Distinct type from
 * `UserTransitionResult` even though the shape is identical today,
 * because the two are likely to diverge -- a future "role change
 * triggers a notification" feature might add a field to the role
 * result without touching suspend/reinstate. Keeping them separate
 * now avoids a rename-refactor later.
 */
type ChangeUserRoleResult =
  | { readonly success: true; readonly user: AdminUserView }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// suspendUser
// -----------------------------------------------------------------------------

/**
 * Suspend a user account. Legal from `'active'` and
 * `'pending_verification'`; rejected from `'suspended'` (already
 * there) and `'deleted'` (terminal).
 *
 * Failure modes the caller may branch on:
 *   - 401 AUTH_REQUIRED           -- no valid admin session
 *   - 403 AUTH_FORBIDDEN          -- signed in but not an admin
 *   - 400 USER_DELETED            -- target is in the terminal state
 *   - 400 ALREADY_SUSPENDED       -- target is already suspended
 *   - 400 CANNOT_SUSPEND_SELF     -- actor is the target
 *   - 400 LAST_ADMIN              -- target is the only active admin
 *   - 404 USER_NOT_FOUND          -- no user with that id
 *
 * The admin console's detail view disables the Suspend button when
 * the target is already in the `'suspended'` state, so
 * `ALREADY_SUSPENDED` is a defensive guard, not a normal UX path.
 */
export async function suspendUser(
  id: string,
): Promise<UserTransitionResult> {
  try {
    const user = await authedApiFetch<AdminUserView>(
      `/admin/users/${id}/suspend`,
      { method: 'POST' },
    );

    revalidatePath('/', 'layout');

    return { success: true, user };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// reinstateUser
// -----------------------------------------------------------------------------

/**
 * Reinstate a suspended user. Legal only from `'suspended'`.
 *
 * The post-reinstate status is derived server-side from
 * `emailVerified` -- `'active'` for verified accounts,
 * `'pending_verification'` for unverified ones. See
 * `admin-user.service.ts` "REINSTATE SETS STATUS BASED ON
 * `emailVerified`". The frontend does not need to know which target
 * status was chosen -- the returned `AdminUserView.status` carries
 * the effective value.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED
 *   - 403 AUTH_FORBIDDEN
 *   - 400 USER_DELETED            -- target is in the terminal state
 *   - 400 NOT_SUSPENDED           -- target is not currently suspended
 *   - 404 USER_NOT_FOUND
 *
 * The admin console's detail view disables the Reinstate button when
 * the target is not in the `'suspended'` state, so `NOT_SUSPENDED`
 * is a defensive guard, not a normal UX path.
 */
export async function reinstateUser(
  id: string,
): Promise<UserTransitionResult> {
  try {
    const user = await authedApiFetch<AdminUserView>(
      `/admin/users/${id}/reinstate`,
      { method: 'POST' },
    );

    revalidatePath('/', 'layout');

    return { success: true, user };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// changeUserRole
// -----------------------------------------------------------------------------

/**
 * Change a user's role. Body is `{ role }` -- the only writable
 * field on a user from the admin console.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED
 *   - 403 AUTH_FORBIDDEN
 *   - 400 USER_DELETED            -- target is in the terminal state
 *   - 400 ROLE_UNCHANGED          -- new role equals current role
 *   - 400 CANNOT_CHANGE_OWN_ROLE  -- actor is the target
 *   - 400 LAST_ADMIN              -- target is the sole active admin
 *   - 404 USER_NOT_FOUND
 *   - 422 VALIDATION_ERROR        -- malformed role value
 *
 * `ROLE_UNCHANGED` is the code the admin console branches on to
 * close the role-change dialog without an error banner -- the user
 * asked for a change that was already in effect; there is nothing
 * for them to fix.
 */
export async function changeUserRole(
  id: string,
  role: ChangeRoleInput['role'],
): Promise<ChangeUserRoleResult> {
  try {
    const user = await authedApiFetch<AdminUserView>(
      `/admin/users/${id}/role`,
      {
        method: 'PATCH',
        body: { role } satisfies ChangeRoleInput,
      },
    );

    revalidatePath('/', 'layout');

    return { success: true, user };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}