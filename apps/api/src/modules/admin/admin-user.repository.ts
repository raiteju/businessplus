/**
 * @businessplus/api -- admin user repository (data access)
 *
 * The single boundary between the admin-user service and the
 * `users` MongoDB collection. Same shape as every other repository
 * in the codebase (`page.repository.ts`, `pricing.repository.ts`,
 * `payment.repository.ts`): plain async functions, no business
 * logic, no `ApiError` throws, lean documents in and out.
 *
 * ---------------------------------------------------------------------
 * SCOPE -- WHAT THIS REPOSITORY EXPOSES TODAY
 * ---------------------------------------------------------------------
 *
 *   Reads:
 *     listSummaries(filter, { skip, limit })  -- admin list (paginated)
 *     countByFilter(filter)                   -- admin list total
 *     findById(id)                            -- admin detail read
 *     countActiveAdmins()                     -- last-admin guard
 *
 *   Writes:
 *     setStatus(id, status)                   -- suspend / reinstate
 *     setRole(id, role)                       -- role change
 *
 *   The discipline: a repository method exists when a caller
 *   exists. A method with no caller is dead code that drifts. See
 *   `page.repository.ts` "SCOPE -- WHAT THIS REPOSITORY EXPOSES
 *   TODAY" for the full argument.
 *
 * ---------------------------------------------------------------------
 * WHY NO `ApiError` THROWS
 * ---------------------------------------------------------------------
 *
 *   Repository functions return `null` for "not found" and let the
 *   service layer decide whether that is a 404 or a normal business
 *   state. This mirrors `page.repository.ts` exactly -- see that
 *   file's header for the full argument.
 *
 *   No write in this file can trigger a duplicate-key error (we
 *   never touch `email` or `googleId` -- the two unique-indexed
 *   fields), so the E11000 translation helper that page.service.ts
 *   needs does not apply here.
 *
 * ---------------------------------------------------------------------
 * THE ONE REAL RACE CONDITION -- `countActiveAdmins` + `setRole`
 * ---------------------------------------------------------------------
 *
 *   The service enforces "you cannot demote the last admin" by
 *   calling `countActiveAdmins()` and, if the count is 1 and the
 *   target IS that one admin, rejecting the change with code
 *   `LAST_ADMIN`.
 *
 *   This check is NOT transactional. Two concurrent requests can
 *   both observe count=2, both pass the guard, and both demote
 *   different admins -- leaving zero admins. The window is
 *   microseconds wide and requires two admins racing on the same
 *   document set.
 *
 *   The race is accepted for v1 because:
 *
 *     1. The realistic threat model is one admin at a time in the
 *        admin console. Multiple concurrent admins demoting each
 *        other is not a scenario that justifies a transaction.
 *
 *     2. The fallout is recoverable in one command: re-run
 *        `npm run seed:admin --workspace=@businessplus/api` with
 *        the SEED_ADMIN_* env vars, which upserts an active admin.
 *
 *     3. A true fix (a transaction, or a compare-and-swap on a
 *        dedicated lock document) adds operational surface -- Mongo
 *        replica-set requirements for transactions, or a second
 *        collection with its own lifecycle -- for a case that will
 *        never actually occur in the launch market.
 *
 *   The right time to close this race is the moment a second admin
 *   runs the console in production. At that point the fix is a
 *   `findOneAndUpdate` with an aggregation-pipeline conditional --
 *   one method, no API change. Documenting the tradeoff now so the
 *   future decision is a deliberate one.
 *
 * ---------------------------------------------------------------------
 * LEAN DOCUMENTS -- WHY NOT HYDRATED
 * ---------------------------------------------------------------------
 *
 *   Same rule as every other repository: reads are lean; writes
 *   return the freshly-written lean doc via
 *   `findByIdAndUpdate(..., { returnDocument: 'after', lean: true })`.
 *
 *   `select: false` on `passwordHash`, `refreshTokenHash`,
 *   `passwordResetTokenHash`, and `passwordResetExpiresAt` in the
 *   User schema means these fields do NOT appear on any document
 *   returned by `find()` / `findById()` / `findByIdAndUpdate()`.
 *   No explicit projection is needed to keep secrets out of the
 *   lean shape -- the schema enforces it. Do NOT add `.select('+...')`
 *   to any query in this file; the field is hidden for a reason.
 *
 * ---------------------------------------------------------------------
 * WHY THE SUMMARY SORTS BY `createdAt`, NOT `updatedAt`
 * ---------------------------------------------------------------------
 *
 *   `page.repository.listSummaries` sorts by `updatedAt: -1`
 *   because an admin managing pages wants "recently edited first".
 *
 *   The admin user list wants the opposite: "newest registrations
 *   first". A user document's `updatedAt` bumps on every password
 *   reset, every avatar change, every login that refreshes the
 *   `lastLoginAt` field -- sorting by it would bury a brand-new
 *   signup under a flurry of activity from an existing account.
 *
 *   `createdAt` is stable: it is set once, never changes. It is
 *   the correct sort key for "who joined recently".
 *
 *   The `status + role` compound index on the User schema does NOT
 *   help this sort -- it is a filter index, not a sort index. An
 *   unfiltered list falls back to a collection scan on `createdAt`,
 *   which is fine for the launch scale (a few hundred users). When
 *   the collection grows past a few thousand, the index to add is
 *   `{ createdAt: -1 }` (or `{ status: 1, createdAt: -1 }` if the
 *   filter is always applied) -- a schema change, not a repository
 *   change.
 *
 * ---------------------------------------------------------------------
 * WHY THERE IS NO `findByEmail`
 * ---------------------------------------------------------------------
 *
 *   The auth service has its own User queries for login and
 *   registration. Adding `findByEmail` here would give the admin
 *   surface a duplicate entry point that a future refactor of the
 *   auth lookup would have to update in lockstep.
 *
 *   If a future admin feature needs "look up a user by email" --
 *   say, a support tool for "the user says they never got the
 *   verification email" -- add a `findByEmail` HERE and have the
 *   auth service continue to own its own queries. The two lookups
 *   serve different audiences with different projection needs
 *   (auth needs `passwordHash` + the reset-token fields; admin
 *   never does).
 *
 * ---------------------------------------------------------------------
 * `setStatus` AND `setRole` ARE SEPARATE WRITES -- ON PURPOSE
 * ---------------------------------------------------------------------
 *
 *   Suspend, reinstate, and role change are three distinct admin
 *   operations. Collapsing them into a single `updateUser(id, {})`
 *   would mean a caller who sends `{ role: 'customer' }` also has
 *   to consciously say "and leave status alone" -- a discipline no
 *   form ever maintains under pressure.
 *
 *   Two methods, two intents, no ambiguity at the call site. The
 *   service composes them when a workflow genuinely needs both
 *   (today, no workflow does).
 */

import { Types } from 'mongoose';

import { User } from '../../shared/models/User.model';

import type { UserSchema } from '../../shared/models/User.model';
import type { UserRole, UserStatus } from '@businessplus/shared-types';

// ---------------------------------------------------------------------
// Lean document types
// ---------------------------------------------------------------------

/**
 * The full shape every detail read returns. `select: false` fields
 * on the User schema (passwordHash, refreshTokenHash, the
 * password-reset token pair) are absent -- the schema enforces this,
 * not a projection. See "LEAN DOCUMENTS" in the file header.
 */
export type LeanUser = UserSchema & {
  readonly _id: Types.ObjectId;
};

/**
 * The projection used by the admin list. Sized to what the summary
 * table renders -- email, name, role badge, status badge, avatar,
 * "last seen" timestamp, "joined" timestamp. The full document
 * (LinkedProviders, emailVerified, updatedAt) is fetched on row
 * click via `findById`, not here.
 *
 * `passwordHash` and friends are absent because the schema marks
 * them `select: false`. The explicit `Pick<>` documents the intent
 * at the type level -- a future contributor who widens the
 * projection must also widen this type, which is the correct
 * friction.
 */
export type LeanUserSummary = Pick<
  LeanUser,
  | '_id'
  | 'email'
  | 'name'
  | 'role'
  | 'status'
  | 'avatarUrl'
  | 'lastLoginAt'
  | 'createdAt'
>;

// ---------------------------------------------------------------------
// Input types
// ---------------------------------------------------------------------

/**
 * The filter shape accepted by `listSummaries` and `countByFilter`.
 * Both keys are optional; omitting both lists every user regardless
 * of role or status.
 *
 * A future `searchTerm` key would add a case-insensitive regex
 * clause on `email` and `name` in `buildMongoFilter`. That is a
 * repository-local change plus a schema index -- no wire change,
 * no service change.
 */
export interface ListUsersFilter {
  readonly role?: UserRole;
  readonly status?: UserStatus;
}

/**
 * The pagination shape accepted by `listSummaries`. Uses
 * `skip` / `limit` (not `page` / `pageSize`) because the service
 * layer owns the page -> skip arithmetic; the repository stays a
 * primitive. Same convention as `page.repository.ts`.
 */
export interface ListUsersPagination {
  readonly skip: number;
  readonly limit: number;
}

// ---------------------------------------------------------------------
// Internal helper -- Mongo filter builder
// ---------------------------------------------------------------------

/**
 * Build a Mongo filter from the wire filter shape. Extracted so
 * `listSummaries` and `countByFilter` cannot drift -- if a future
 * filter key is added to `ListUsersFilter`, it is added HERE and
 * both methods pick it up.
 *
 * Returns a plain object (not a typed `QueryFilter`) because the
 * Mongo driver accepts `Record<string, unknown>` and typing it
 * tightly adds friction without catching real bugs.
 */
function buildMongoFilter(filter: ListUsersFilter): Record<string, unknown> {
  const mongoFilter: Record<string, unknown> = {};
  if (filter.role !== undefined) {
    mongoFilter['role'] = filter.role;
  }
  if (filter.status !== undefined) {
    mongoFilter['status'] = filter.status;
  }
  return mongoFilter;
}

// ---------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------

/**
 * Return a page of `LeanUserSummary` projections, newest-registered
 * first. See "WHY THE SUMMARY SORTS BY `createdAt`" in the file
 * header for the sort-key rationale.
 *
 * The caller is responsible for fetching the total count via
 * `countByFilter` -- keeping the two queries separate lets the
 * service run them in parallel and lets a future cursor-based
 * pagination drop the count without touching this method.
 */
export async function listSummaries(
  filter: ListUsersFilter,
  pagination: ListUsersPagination,
): Promise<LeanUserSummary[]> {
  const docs = await User.find(buildMongoFilter(filter))
    .select('email name role status avatarUrl lastLoginAt createdAt')
    .sort({ createdAt: -1 })
    .skip(pagination.skip)
    .limit(pagination.limit)
    .lean<LeanUserSummary[]>()
    .exec();

  return docs;
}

/**
 * Count the users matching the same filter shape accepted by
 * `listSummaries`. Runs against the same filter builder so the
 * total and the page are always consistent.
 *
 * No index backs this for an unfiltered count (`countDocuments({})`
 * is a collection scan), which is fine at the launch scale. When
 * the collection grows, this is the second query (after
 * `listSummaries`) that benefits from an `{ createdAt: -1 }` index.
 */
export async function countByFilter(
  filter: ListUsersFilter,
): Promise<number> {
  const total = await User.countDocuments(buildMongoFilter(filter)).exec();
  return total;
}

/**
 * Fetch a user by their MongoDB `_id`. Used by the admin console's
 * detail view.
 *
 * Returns `null` for both "no such user" and "malformed ObjectId".
 * The service maps `null` to a 404 either way -- the two cases are
 * indistinguishable from the caller's perspective, and treating
 * them differently would leak whether the caller was supposed to
 * know the id shape. Same discipline as `page.repository.findById`.
 */
export async function findById(id: string): Promise<LeanUser | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const doc = await User.findById(new Types.ObjectId(id))
    .lean<LeanUser>()
    .exec();

  return doc;
}

/**
 * Count the users who are BOTH `role: 'admin'` AND
 * `status: 'active'`. This is the guard the service consults before
 * allowing a role change that would remove an admin.
 *
 * Why filter by `status` too: an admin whose status is
 * `'suspended'` cannot authenticate, so they cannot perform admin
 * actions. Counting them as "an available admin" would let the
 * service permit a demotion that leaves zero usable admins. Same
 * for `'pending_verification'` (email not confirmed, cannot log
 * in) and `'deleted'` (terminal).
 *
 * The result is `>= 0`. A healthy platform has at least 1.
 */
export async function countActiveAdmins(): Promise<number> {
  const total = await User.countDocuments({
    role: 'admin',
    status: 'active',
  }).exec();

  return total;
}

// ---------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------

/**
 * Set a user's `status` field. Used by the service for suspend
 * (`'suspended'`) and reinstate (`'active'`).
 *
 * Does NOT validate the transition -- "you cannot suspend a deleted
 * user", "reinstate is only legal from 'suspended'" -- because
 * transition policy is a service concern. The repository writes the
 * value it is handed.
 *
 * Does NOT touch `role`, `email`, or any other field. Role changes
 * have their own method (`setRole`).
 *
 * Returns `null` when no user exists with the given id, so the
 * service can map it to a 404.
 */
export async function setStatus(
  id: string,
  status: UserStatus,
): Promise<LeanUser | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const doc = await User.findByIdAndUpdate(
    new Types.ObjectId(id),
    { $set: { status } },
    { returnDocument: 'after', lean: true },
  ).exec();

  if (doc === null) {
    return null;
  }

  return doc as LeanUser;
}

/**
 * Set a user's `role` field. Used by the service for the role
 * change action.
 *
 * Does NOT enforce "cannot demote the last admin" -- that guard is
 * a service concern, backed by `countActiveAdmins()`. The race
 * caveat on that combination is documented in the file header.
 *
 * Does NOT touch `status`. Status changes have their own method
 * (`setStatus`).
 *
 * Returns `null` when no user exists with the given id.
 */
export async function setRole(
  id: string,
  role: UserRole,
): Promise<LeanUser | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const doc = await User.findByIdAndUpdate(
    new Types.ObjectId(id),
    { $set: { role } },
    { returnDocument: 'after', lean: true },
  ).exec();

  if (doc === null) {
    return null;
  }

  return doc as LeanUser;
}