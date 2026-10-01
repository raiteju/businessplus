/**
 * @businessplus/shared-types -- Admin Providers wire contracts
 *
 * DTOs exchanged between the API's `/api/v1/admin/providers/*` surface
 * and the admin Web console. The admin console is the only intended
 * consumer today; the contracts live here (rather than inline in the
 * API or the Web app) because the codebase's locked rule is that NO
 * local interface may shape an API response. Every wire shape lives
 * in this package.
 *
 * WHAT THIS FILE IS NOT
 *
 *   This file does NOT define the `ProviderProfile` Mongoose schema.
 *   That lives in
 *   `apps/api/src/shared/models/ProviderProfile.model.ts`. The model
 *   imports `ProviderVerificationStatus` from here (via a `satisfies`
 *   guard, same pattern as `SubscriptionTier`) so the schema enum and
 *   the wire union cannot drift.
 *
 *   This file does NOT define the provider's SELF-VIEW (the shape a
 *   provider sees at `GET /api/v1/provider/profile`). That contract
 *   lives in the existing `./provider` module. The admin view is a
 *   superset that additionally surfaces verification state, audit
 *   fields, and joined User/City display fields -- none of which the
 *   provider needs to see.
 *
 * VERIFICATION vs AVAILABILITY (two orthogonal axes)
 *
 *   The admin Providers list filters on two independent axes:
 *
 *     verificationStatus -- has an admin vetted this provider?
 *                           'pending' | 'verified' | 'rejected'
 *
 *     status             -- is this provider currently receiving
 *                           leads? 'active' | 'paused' | 'suspended'
 *                           ('paused' is provider-self-service;
 *                           'suspended' is admin-commanded)
 *
 *   These are two separate tab rows in the UI, matching the Users
 *   slice's two-axis pattern (handoff v29, Section 15, lesson 398).
 *   Combining them into one strip would force the operator to reason
 *   about the six-way cross-product. They are NOT the same axis and
 *   must never be collapsed into one field.
 *
 *   A provider can be `verificationStatus: 'pending'` and `status:
 *   'active'` simultaneously -- they are live but not yet vetted.
 *   The matching-engine gate ("only verified providers receive
 *   leads") is OUT OF SCOPE for this slice and is tracked as a
 *   deferred follow-up in the handoff.
 *
 * DATE FIELDS ARE ISO STRINGS
 *
 *   Every `*At` field is serialized as an ISO 8601 string over the
 *   wire. The repository emits `Date` objects; the serializer in the
 *   controller converts to strings before `sendSuccess`. The
 *   frontend's `formatRelativeTime` / `formatDateTime` helpers accept
 *   `string` and construct a `Date` internally. Do NOT introduce
 *   `Date` objects in this contract -- `Date` does not survive JSON
 *   round-tripping in a form the client can trust.
 *
 * JOINED DISPLAY FIELDS
 *
 *   `name`, `email`, `avatarUrl`, `cityName`, and `verifiedByName`
 *   are NOT fields on the `ProviderProfile` document. They are
 *   resolved at read time by `$lookup` on `users` / `cities` inside
 *   `admin-provider.repository.ts`. They are included in the wire
 *   contract (rather than left for the frontend to resolve) because
 *   the admin list page has no cache of Users or Cities and re-
 *   resolving them per row on the client would produce an N+1 fetch
 *   storm. Denormalizing them into the read response is the correct
 *   trade for an ops surface with tens of rows, not thousands.
 *
 *   If `verifiedByUserId` points at a User that has since been hard-
 *   deleted, the `$lookup` returns empty and `verifiedByName` is
 *   `null`. The `verifiedByUserId` string is preserved as the audit
 *   trail -- we never lose the ID even if the display name becomes
 *   unresolvable.
 */

import type { SubscriptionTier } from './subscription';

// -----------------------------------------------------------------------
// Enumerations (wire-visible)
//
// These unions are the authoritative wire shape. The Mongoose model
// imports them and declares its schema enums with `satisfies` guards,
// so a drift between the model and the wire contract is a compile
// error, not a silent runtime bug.
// -----------------------------------------------------------------------

/**
 * Verification lifecycle. Orthogonal to `ProviderStatus`.
 *
 *   pending  -- default on profile creation; awaiting admin review
 *   verified -- admin approved; provider is vetted
 *   rejected -- admin rejected; `verificationRejectedReason` is set
 *
 * There is NO transition back to `pending`. To revoke a previously
 * verified provider, use `rejected` (with a reason). To hide a
 * provider from the marketplace without a verification verdict, use
 * `ProviderStatus: 'suspended'` -- verification is an audit trail,
 * availability is a toggle.
 */
export type ProviderVerificationStatus = 'pending' | 'verified' | 'rejected';

/**
 * Availability. Orthogonal to `ProviderVerificationStatus`.
 *
 *   active    -- receiving leads (default)
 *   paused    -- provider-self-service; not receiving leads
 *   suspended -- admin-commanded; not receiving leads, cannot self-resume
 *
 * This mirrors the `PROVIDER_STATUSES` union in
 * `ProviderProfile.model.ts`. It is repeated here (rather than
 * re-exported from the model) because shared-types has zero
 * dependencies on the API package.
 */
export type ProviderStatus = 'active' | 'paused' | 'suspended';

// -----------------------------------------------------------------------
// Geo shape
// -----------------------------------------------------------------------

/**
 * GeoJSON Point, `[longitude, latitude]` in that order. GeoJSON
 * mandates longitude first; swapping produces silently wrong results
 * (a point off the coast of Somalia instead of Dubai).
 *
 * Declared as a readonly tuple so TypeScript flags `[number, number]`
 * mutations at compile time. The API repository emits plain
 * `[number, number]` and assigns to this shape -- the readonly is
 * erased at JSON serialization, so no runtime cost is paid.
 */
export interface ProviderLocation {
  readonly type: 'Point';
  readonly coordinates: readonly [number, number];
}

// -----------------------------------------------------------------------
// List row
// -----------------------------------------------------------------------

/**
 * One row on `/admin/providers`. Every field is projected by the
 * repository in a single `$lookup`-augmented aggregation -- no field
 * here triggers an additional round-trip.
 *
 * `servicesCount` (not `services`) is the summary projection. The
 * full service list is only needed on the detail page, and pulling
 * it into every list row would bloat the payload without a consumer.
 */
export interface AdminProviderSummary {
  /** ProviderProfile._id. The primary key the admin routes act on. */
  readonly id: string;

  /** ProviderProfile.userId. Links to `/admin/users/[userId]`. */
  readonly userId: string;

  /** User.name (joined). Never null -- the User model requires it. */
  readonly name: string;

  /** User.email (joined). Never null -- the User model requires it. */
  readonly email: string;

  /** User.avatarUrl (joined). Null until the provider uploads one. */
  readonly avatarUrl: string | null;

  /** ProviderProfile.cityId. */
  readonly cityId: string;

  /** City.name (joined). Denormalized for display in the list column. */
  readonly cityName: string;

  /** Verification lifecycle. Filterable axis #1. */
  readonly verificationStatus: ProviderVerificationStatus;

  /** Availability. Filterable axis #2. */
  readonly status: ProviderStatus;

  /** Cached from the Subscription document. See the model header. */
  readonly tier: SubscriptionTier;

  /** Average review rating. Range [0, 5]. 0 before any reviews. */
  readonly rating: number;

  /** Number of reviews contributing to `rating`. Non-negative. */
  readonly ratingCount: number;

  /** Lifetime completed jobs. */
  readonly completedJobs: number;

  /** Number of services offered. Length of the full `services` array. */
  readonly servicesCount: number;

  /** Last time a lead was delivered. Null if never. */
  readonly lastLeadAt: string | null;

  /** ISO 8601. When the profile row was created. */
  readonly createdAt: string;
}

// -----------------------------------------------------------------------
// Detail view
// -----------------------------------------------------------------------

/**
 * The detail page payload at `/admin/providers/[id]`. A superset of
 * `AdminProviderSummary`: everything the list row carries, plus the
 * fields only needed when an operator is staring at one provider.
 *
 * Kept as an intersection (not a duplicated interface) so a field
 * added to the summary is automatically present on the detail view.
 * The reverse is not true -- detail-only fields are declared here and
 * never leak into the list projection.
 */
export type AdminProviderView = AdminProviderSummary & {
  /** The full services array. Service IDs, not populated documents. */
  readonly services: readonly string[];

  /** The provider's base of operations. Drives `$near` matching. */
  readonly location: ProviderLocation;

  /** Travel radius in km. Null means "use the city's default radius". */
  readonly serviceRadiusKm: number | null;

  /**
   * Populated only when `verificationStatus === 'rejected'`. Persisted
   * (unlike the user-suspend reason, which is not) -- a rejected
   * provider must be able to see the reason and reapply.
   */
  readonly verificationRejectedReason: string | null;

  /**
   * Set when `verificationStatus === 'verified'`. Cleared to null on
   * reject. Not a history -- the model tracks current state only. If
   * an audit trail is ever required, it becomes a separate array
   * field, not a repurposing of this one.
   */
  readonly verifiedAt: string | null;

  /**
   * The admin who set the current verification status to `verified`.
   * Null if never verified (or if the last action was a reject).
   * Preserved even if the referenced User is later deleted.
   */
  readonly verifiedByUserId: string | null;

  /**
   * User.name of the admin above (joined). Null if `verifiedByUserId`
   * is null, or if the referenced User no longer exists.
   */
  readonly verifiedByName: string | null;

  /** ISO 8601. When the profile row was last updated. */
  readonly updatedAt: string;
};

// -----------------------------------------------------------------------
// Mutation input
// -----------------------------------------------------------------------

/**
 * Body for `POST /admin/providers/:id/reject-verification`.
 *
 * The reason is REQUIRED and persisted. This differs from the user-
 * suspend flow (which does not accept or store a reason -- see
 * handoff v29). The distinction is deliberate: a suspended user
 * cannot see the admin console and does not need to remediate; a
 * rejected provider is expected to fix the deficiency and reapply,
 * which is impossible without knowing what the deficiency was.
 *
 * Length is validated by the controller's zod schema (min 5, max
 * 500). This type carries no length constraint -- it is a shape, not
 * a validator.
 */
export interface RejectVerificationInput {
  readonly reason: string;
}