/**
 * @businessplus/web -- admin users fetcher
 *
 * Server-side read helpers for the admin console's Users section.
 * Two functions:
 *
 *   fetchAdminUsers(params)  -- GET /admin/users (list, paginated)
 *   fetchAdminUserById(id)   -- GET /admin/users/:id (detail)
 *
 * Both are thin wrappers over `authedApiFetch`. They add nothing
 * structurally -- the auth token, envelope unwrap, timeout, and
 * error class all live in `api.ts`. What they add is:
 *
 *   1. A TYPED CALL SITE. `authedApiFetch<AdminUsersListResult>(...)`
 *      gives the caller a resolved type; the raw string route is
 *      confined to this file.
 *
 *   2. ONE PLACE TO CHANGE IF THE ROUTE MOVES. Every admin user
 *      list call goes through `fetchAdminUsers`. If the mount
 *      prefix ever changes from `/admin/users` to something else,
 *      one file is updated.
 *
 *   3. 404 -> null ON THE DETAIL FETCH. "This user id does not
 *      exist" is a normal detail-page outcome (a stale link, a
 *      deleted account, a hand-edited URL). Translating it to
 *      `null` lets the caller render `notFound()` cleanly instead
 *      of wrapping every call site in a try/catch that only cares
 *      about one status code. Same discipline as
 *      `admin-pages.ts`'s `fetchAdminPageById`.
 *
 * ---------------------------------------------------------------------
 * WHY THESE FETCHERS ARE NOT React.cache-WRAPPED
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `admin-pages.ts` -- see that file's header
 *   for the full argument. Each fetcher has exactly ONE consumer
 *   (the list page and the detail page respectively). Wrapping
 *   them in `React.cache` would add a layer that never hits.
 *
 *   If a future page needs the same data twice on one render (a
 *   `generateMetadata` export plus the page body, say), the cache
 *   wrapper goes at the CONSUMER level -- see how the catch-all
 *   renderer wraps `fetchPublishedPageBySlug` in
 *   `app/(marketing)/(standard)/[...slug]/page.tsx`.
 *
 * ---------------------------------------------------------------------
 * WHY NO CACHING DIRECTIVE
 * ---------------------------------------------------------------------
 *
 *   `authedApiFetch` defaults to `cache: 'no-store'`. For admin
 *   reads that default is exactly correct:
 *
 *     - The list changes when any admin suspends, reinstates, or
 *       changes the role of a user, or when a new user registers.
 *       A cached list would show a stale row for up to N seconds
 *       after a mutation, which is exactly the kind of "I just
 *       suspended them, why does the row still say active?" bug
 *       that erodes trust in an admin tool.
 *
 *     - The detail view MUST reflect the current state of the row
 *       -- including any change that happened between the admin
 *       opening the row and another admin acting on the same row
 *       in a different tab.
 *
 *   So we deliberately do NOT pass `next: { revalidate: ... }`.
 *   Same rule `admin-pages.ts` documents for its own reads.
 *
 * ---------------------------------------------------------------------
 * THE WIRE SHAPE OF THE LIST RESPONSE
 * ---------------------------------------------------------------------
 *
 *   The API returns the standard envelope:
 *
 *     {
 *       "success": true,
 *       "data": {
 *         "users": [
 *           { id, email, name, role, status, avatarUrl, lastLoginAt, createdAt },
 *           ...
 *         ],
 *         "total": 42,
 *         "page": 1,
 *         "pageSize": 20
 *       },
 *       "message": "Users fetched"
 *     }
 *
 *   `authedApiFetch` unwraps `.data` for us, so this file sees:
 *
 *     { users, total, page, pageSize }
 *
 *   `page` and `pageSize` echo the EFFECTIVE values (after the
 *   server's clamping). The admin list UI renders its pagination
 *   footer from these values rather than re-clamping in the
 *   frontend -- the server is the single source of truth for "what
 *   page size did you actually get?".
 *
 *   `AdminUsersListResult` is declared LOCAL to this file, not in
 *   `@businessplus/shared-types`. Reason: it is a shape that only
 *   the admin console consumes, and the codebase discipline is to
 *   put a type in shared-types when it crosses a trust boundary
 *   (API <-> third parties, API <-> multiple distinct frontends).
 *   If a second consumer appears (mobile admin, ops dashboard),
 *   promote it then. Same rule `admin-pages.ts` follows for its
 *   `AdminPagesListResult`.
 */

import { ApiError, authedApiFetch } from './api';

import type {
  AdminUserSummary,
  AdminUserView,
  UserRole,
  UserStatus,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

/**
 * Parameters for `fetchAdminUsers`. Every field is optional; calling
 * with no arguments returns the first page of the default page size
 * with no role or status filter -- which is exactly what the admin
 * console's default view wants.
 *
 * All four params map 1:1 to the query string the API accepts
 * (`?page=`, `?pageSize=`, `?role=`, `?status=`). The API clamps
 * `pageSize` to a maximum of 100 and falls back to 20 when the
 * value is absent or unparsable; see `admin-user.controller.ts`'s
 * `listAdminUsers` for the exact rules.
 */
export interface AdminUsersListParams {
  /**
   * 1-indexed page number. Omit for page 1. Values below 1 are
   * clamped to 1 by the API.
   */
  readonly page?: number;

  /**
   * Items per page. Omit for the server default (20). Values above
   * 100 are clamped to 100 by the API.
   */
  readonly pageSize?: number;

  /**
   * Filter by role. Omit to list users of every role. This is what
   * the admin console's "All / Customers / Providers / Admins"
   * tab strip toggles.
   */
  readonly role?: UserRole;

  /**
   * Filter by lifecycle state. Omit to list users in every state.
   * This is what the admin console's "All / Active / Suspended"
   * tab strip toggles. Note that `'pending_verification'` and
   * `'deleted'` are legal filter values even though the default UI
   * does not surface them as tabs -- a future "Unverified accounts"
   * view would pass `status: 'pending_verification'` through this
   * same param.
   */
  readonly status?: UserStatus;
}

/**
 * The unwrapped shape of a successful `GET /admin/users` response.
 * See "THE WIRE SHAPE OF THE LIST RESPONSE" in the file header.
 */
export interface AdminUsersListResult {
  readonly users: readonly AdminUserSummary[];

  /**
   * Total number of documents matching the FILTER, regardless of
   * page size. The pagination footer uses
   * `Math.ceil(total / pageSize)` to compute the page count.
   */
  readonly total: number;

  /**
   * The EFFECTIVE page number the server served. Echoed back so the
   * UI never has to re-derive it from the requested value (which
   * the server may have clamped).
   */
  readonly page: number;

  /**
   * The EFFECTIVE page size the server used. Echoed back for the
   * same reason as `page`.
   */
  readonly pageSize: number;
}

/**
 * Fetch a page of the admin users list, filtered and sorted by the
 * server (newest-registered first). Ownership is not a concept here
 * -- the admin sees every user. See the file header for the caching
 * and shape rationale.
 */
export async function fetchAdminUsers(
  params: AdminUsersListParams = {},
): Promise<AdminUsersListResult> {
  // Build the query object conditionally so we never send
  // `?role=undefined` or `?page=NaN`. `undefined` entries are
  // dropped by `apiFetch`'s `buildUrl` helper, but being explicit
  // here makes the wire call easy to read in the debugger. Same
  // pattern as `fetchAdminPages`.
  const query: Record<string, string | number | undefined> = {};

  if (params.page !== undefined) {
    query['page'] = params.page;
  }
  if (params.pageSize !== undefined) {
    query['pageSize'] = params.pageSize;
  }
  if (params.role !== undefined) {
    query['role'] = params.role;
  }
  if (params.status !== undefined) {
    query['status'] = params.status;
  }

  return authedApiFetch<AdminUsersListResult>('/admin/users', { query });
}

// -----------------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------------

/**
 * Fetch a single user by id. Returns `null` when the id does not
 * resolve to a document (the API responds 404 with code
 * `USER_NOT_FOUND`). Every other failure -- network, timeout, 5xx,
 * malformed response -- propagates as an `ApiError` for the caller
 * to handle.
 *
 * The returned `AdminUserView` carries `emailVerified`,
 * `linkedProviders`, and `updatedAt` -- fields not present on the
 * list-row summary. See `admin-user.ts` in shared-types for the
 * field-level documentation.
 *
 * @param id - the user's MongoDB `_id` as a 24-character hex
 *             string. A malformed id is not validated here -- the
 *             API's `adminUserIdParamSchema` rejects it with a 400,
 *             which propagates as an `ApiError`. Callers that want
 *             a friendly "this link is broken" UI should let that
 *             error bubble to Next.js's error boundary.
 */
export async function fetchAdminUserById(
  id: string,
): Promise<AdminUserView | null> {
  try {
    return await authedApiFetch<AdminUserView>(`/admin/users/${id}`);
  } catch (err) {
    // 404 -> null. The caller (`admin/users/[id]/page.tsx`) maps
    // this to `notFound()`, which renders Next.js's 404 UI. See
    // "404 -> null ON THE DETAIL FETCH" in the file header.
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}