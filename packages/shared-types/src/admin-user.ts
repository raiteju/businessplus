/**
 * Admin user management wire contracts.
 *
 * The types the admin console's Users section consumes. Composed of
 * the base user identity (email, name, role, status) plus the small
 * number of audit fields an operator needs to make a decision
 * ("when did they join?", "when did they last sign in?", "which
 * OAuth providers are linked?").
 *
 * ---------------------------------------------------------------------
 * WHY THESE TYPES ARE SEPARATE FROM `auth.ts`
 * ---------------------------------------------------------------------
 *
 *   The auth surface already exports an `OwnProfile` and a
 *   `PublicUser` -- the shapes a signed-in caller sees about
 *   THEMSELVES. Those are deliberately narrow: an authenticated user
 *   does not need to see their own `status: 'suspended'` (they would
 *   not have a valid session if they were suspended), does not see
 *   their own `emailVerified` as a separate field (it is implied by
 *   being signed in), and does not see audit timestamps like
 *   `lastLoginAt` surfaced as raw ISO strings.
 *
 *   The admin surface needs all of those fields and more. Trying to
 *   reuse `PublicUser` would mean widening the auth contract and
 *   letting every signed-in caller see fields they have no use for.
 *   Trying to compose from `PublicUser` would create a chain where
 *   a change to the auth contract silently alters the admin
 *   contract.
 *
 *   Three audiences, three contracts: `OwnProfile` (self), `PublicUser`
 *   (minimal, for embedding in list views), `AdminUserView` (full,
 *   admin-only). This file owns the third.
 *
 * ---------------------------------------------------------------------
 * WHY `lastLoginAt` IS NULLABLE AND `createdAt` IS NOT
 * ---------------------------------------------------------------------
 *
 *   `createdAt` is set by Mongoose `timestamps: true` on first
 *   insert. It is never null. Every admin read of a user document
 *   will have a value.
 *
 *   `lastLoginAt` is null until the user completes their first
 *   login. A freshly-registered account that has never confirmed
 *   their email has `null` -- which is meaningful information to an
 *   operator investigating "why hasn't this account shown any
 *   activity?" (the answer may be "they never signed in").
 *
 *   Rendering: the admin console's list column shows "Never" for
 *   the null case, not a blank cell. The distinction matters.
 *
 * ---------------------------------------------------------------------
 * WHY `linkedProviders` IS AN ARRAY, NOT A BOOLEAN
 * ---------------------------------------------------------------------
 *
 *   Today the only member of `OAuthProvider` is `'google'`, so a
 *   boolean `hasGoogle: true|false` would carry the same
 *   information. That is exactly the wrong reason to model it as a
 *   boolean -- the union exists so that adding `'facebook'` or
 *   `'apple'` later is a one-member change, not a schema migration
 *   plus a rename of every accessor.
 *
 *   The array can be empty. An email/password-only account has
 *   `linkedProviders: []`. The list view renders nothing for an
 *   empty array; the detail view renders "Email / password" as the
 *   auth method.
 *
 * ---------------------------------------------------------------------
 * WHY `avatarUrl` IS `string | null` AND NOT OPTIONAL
 * ---------------------------------------------------------------------
 *
 *   The User schema declares `avatarUrl` with `default: null`.
 *   Mongoose will always materialize the field on a read, even for
 *   documents written before the field existed -- the schema's
 *   default is applied at read time for missing values in lean
 *   queries (via `mongoose.set('strictQuery', ...)` and the
 *   projection behavior).
 *
 *   So the wire field is always present, and it is explicitly
 *   nullable. `undefined` would be an awkward middle state: "the
 *   field is absent from the response" vs "the user has no avatar"
 *   are not distinct facts, and the wire contract should not imply
 *   that they are.
 *
 * ---------------------------------------------------------------------
 * WHAT IS DELIBERATELY NOT HERE (YAGNI)
 * ---------------------------------------------------------------------
 *
 *   - SUSPEND REASON. There is no field on the User schema to hold
 *     one, and adding one is a schema migration out of scope for
 *     the admin-user slice. The suspend endpoint accepts only the
 *     user id. When a persisted reason becomes a real requirement,
 *     add `suspendedReason: string | null` and
 *     `suspendedAt: string | null` to `AdminUserView` -- both are
 *     additive.
 *
 *   - AUDIT HISTORY. "Who suspended this user and when" is a
 *     `user_audit_log` collection keyed by `userId`. Substantial
 *     feature; add it when support asks for it. Not modelled here
 *     because modelling it as fields on the user document would
 *     only store the LATEST event, which is rarely what the operator
 *     actually wants to see.
 *
 *   - ADDRESS BOOK. The user's saved addresses live in a separate
 *     collection (`addresses`) keyed by `userId`. The admin detail
 *     view fetches them on a separate route when the operator opens
 *     the "Addresses" tab. Not part of this contract -- one
 *     resource, one contract.
 *
 *   - PROVIDER PROFILE. A user with `role: 'provider'` has a
 *     `ProviderProfile` document keyed by `userId`. The admin
 *     detail view fetches it on a separate route. Not part of this
 *     contract -- same reason as above.
 *
 * ---------------------------------------------------------------------
 * CONSUMERS OF THIS CONTRACT
 * ---------------------------------------------------------------------
 *
 *   Backend:
 *     - admin-user.repository.ts   (data access)
 *     - admin-user.service.ts      (business logic + wire mappers)
 *     - admin-user.controller.ts   (HTTP handlers)
 *     - admin-user.routes.ts       (route wiring)
 *
 *   Frontend:
 *     - apps/web/src/lib/admin-users.ts             (read fetchers)
 *     - apps/web/src/lib/actions/admin-users.action.ts (Server Actions)
 *     - apps/web/src/app/(marketing)/admin/users/*  (list + detail)
 */

import type { OAuthProvider, UserRole, UserStatus } from './auth';

// ---------------------------------------------------------------------
// Summary (list-row shape)
// ---------------------------------------------------------------------

/**
 * The minimum shape needed to render a user in a list view -- the
 * admin console's users table. Deliberately omits `emailVerified`,
 * `linkedProviders`, and `updatedAt` -- a list of 500 users does
 * not need to ship 500 arrays of linked-provider strings over the
 * wire, and the "verified?" badge is not a column the operator
 * scans.
 *
 * The detail view fetches `AdminUserView` on row click, not on list
 * load. Same discipline as `PageSummary` -> `PageView` and
 * `OrderRow` -> order detail.
 */
export interface AdminUserSummary {
  /**
   * The MongoDB `_id` as a string. Used by the admin console for
   * row identity and for the detail fetch URL
   * (`GET /admin/users/:id`).
   */
  readonly id: string;

  /**
   * The user's login identifier. Lowercased and trimmed at write
   * time by the User schema. Unique across the collection.
   *
   * Rendered as the primary link text in the admin list. An
   * operator identifies a user by email before any other field --
   * that is the vocabulary support tickets use.
   */
  readonly email: string;

  /**
   * The user's display name. Shown under the email in the list row
   * so the operator can confirm they have the right account when
   * two users share a first name. Not unique.
   */
  readonly name: string;

  /**
   * The user's single role. Determines which surfaces they can
   * reach: `'customer'` -> the customer dashboard, `'provider'` ->
   * the provider workspace, `'admin'` -> the admin console.
   *
   * A role change from the admin console goes through
   * `PATCH /admin/users/:id/role`, which is a separate endpoint
   * (not a field on a generic PATCH) -- same reasoning as
   * publish/unpublish for pages.
   */
  readonly role: UserRole;

  /**
   * The user's lifecycle state. Four legal values:
   *
   *   'pending_verification' -- signed up, email not yet confirmed.
   *                              Cannot authenticate.
   *   'active'              -- normal, fully usable account.
   *   'suspended'           -- administratively disabled. Cannot
   *                              authenticate. This is the state
   *                              the suspend action sets.
   *   'deleted'             -- terminal. Set by the delete flow
   *                              (not in this slice -- the admin
   *                              delete action is deferred).
   *
   * A status change from the admin console goes through the
   * suspend/reinstate endpoints. Same reasoning as `role`.
   */
  readonly status: UserStatus;

  /**
   * Absolute URL to a Cloudinary-hosted avatar, or null. See the
   * file header "WHY `avatarUrl` IS `string | null` AND NOT
   * OPTIONAL".
   *
   * Rendered as the row's leading avatar in the admin list, with a
   * fallback to initials when null. The `UserAvatar` component
   * (shared across the customer / provider / admin surfaces) handles
   * both cases.
   */
  readonly avatarUrl: string | null;

  /**
   * ISO 8601 timestamp of the user's most recent successful login,
   * or null if they have never signed in. See the file header
   * "WHY `lastLoginAt` IS NULLABLE AND `createdAt` IS NOT".
   *
   * Rendered as a relative-time string ("3h ago", "5d ago", "Never").
   */
  readonly lastLoginAt: string | null;

  /**
   * ISO 8601 timestamp of the user's first insert. Set once, never
   * changes. Sorted descending in the list -- see
   * `admin-user.repository.ts` "WHY THE SUMMARY SORTS BY
   * `createdAt`".
   *
   * Rendered as a relative-time string ("joined 2w ago").
   */
  readonly createdAt: string;
}

// ---------------------------------------------------------------------
// Full user view
// ---------------------------------------------------------------------

/**
 * The complete shape returned on the admin detail read
 * (`GET /admin/users/:id`). Extends the summary with the fields
 * the detail view needs but the list does not.
 *
 * The extension is by composition, not by `extends` -- an
 * interface that duplicates the summary's fields would drift the
 * moment one side added a field. `&` ensures the two stay in
 * lockstep.
 */
export type AdminUserView = AdminUserSummary & {
  /**
   * True once the user has proven control of their email address.
   * False for accounts in the `'pending_verification'` state and
   * for accounts created via OAuth where the provider has not (yet)
   * confirmed the email claim.
   *
   * Rendered as a checkmark badge in the detail header. Not a
   * filterable column -- if you need "unverified accounts" as a
   * list, that is a future feature with its own query param on the
   * list endpoint.
   */
  readonly emailVerified: boolean;

  /**
   * The OAuth providers linked to this account. See the file header
   * "WHY `linkedProviders` IS AN ARRAY, NOT A BOOLEAN".
   *
   * Empty for email/password-only accounts. Rendered as a row of
   * provider icons in the detail view's "Sign-in methods" section.
   */
  readonly linkedProviders: readonly OAuthProvider[];

  /**
   * ISO 8601 timestamp of the last write to the document. Bumped by
   * Mongoose `timestamps: true` on every save (role change, status
   * change, password reset, avatar update, last-login update).
   *
   * Rendered as "Last activity: 2h ago" in the detail header. NOT
   * the same as "last login" -- a password reset bumps `updatedAt`
   * but not `lastLoginAt`. The distinction matters when the operator
   * is trying to determine whether an account has been active.
   */
  readonly updatedAt: string;
};

// ---------------------------------------------------------------------
// Change-role input
// ---------------------------------------------------------------------

/**
 * The body of `PATCH /admin/users/:id/role`.
 *
 * The ONLY writable field on a user from the admin console. Suspend
 * and reinstate have their own endpoints; email and name are not
 * administratively editable (a name change is a self-service
 * concern; an email change is a support workflow that requires
 * verification on both addresses, which is a separate feature).
 */
export interface ChangeRoleInput {
  /**
   * The new role. Must differ from the user's current role -- the
   * service rejects a no-op role change with `ROLE_UNCHANGED` (a
   * 400) rather than silently accepting it, so a misconfigured
   * admin form does not produce a "success" that wrote nothing.
   *
   * The service also rejects:
   *   - a role change on your own account (`CANNOT_CHANGE_OWN_ROLE`)
   *   - demoting the last active admin (`LAST_ADMIN`)
   *   - any change to a user in the `'deleted'` terminal state
   *     (`USER_DELETED`)
   */
  readonly role: UserRole;
}