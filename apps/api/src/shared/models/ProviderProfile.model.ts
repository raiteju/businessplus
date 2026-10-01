/**
 * @businessplus/api — ProviderProfile model
 *
 * Mongoose schema and model for the `provider_profiles` collection.
 * One document per provider (a User with role `provider`), holding every
 * domain field the matching engine, provider dashboard, and entitlement
 * gate consume.
 *
 * WHY A SEPARATE MODEL FROM `User`
 *
 *   `User` is the identity model — credentials, role, session state.
 *   `ProviderProfile` is the domain model — services offered, geo base,
 *   rating, tier. The two are 1:1, linked by `userId` under a unique
 *   index. Splitting them is the universal pattern in mature
 *   marketplaces (Airbnb `HostProfile`, Fiverr `Seller`, Upwork
 *   `FreelancerProfile`, TaskRabbit `Tasker`). The reasons are
 *   structural, not stylistic:
 *
 *     1. Read/write ratio. `User` is loaded on every authenticated
 *        request by the `authenticate` middleware (to populate
 *        `req.user`). Provider-domain fields would be loaded on every
 *        auth check that never touches them — pure waste. Conversely,
 *        every provider-field write would bump `User.updatedAt`,
 *        invalidating User-shaped caches and creating false positives
 *        in audit trails.
 *
 *     2. Index footprint. `User` carries `email` (unique), `googleId`
 *        (unique sparse), and `{ status, role }`. Adding a 2dsphere
 *        index (needed for provider location) to the auth collection
 *        makes every login slower for the 95%+ of users who are not
 *        providers. Keeping provider indexes on a separate collection
 *        isolates that cost.
 *
 *     3. Lifecycle divergence. A provider who stops providing becomes
 *        `ProviderProfile.status: 'paused'` — they can still log in,
 *        still view past leads, still appeal. `User.status: 'suspended'`
 *        would lock them out of the platform entirely, which is a
 *        different and much more severe action.
 *
 *     4. Blast radius. Future provider-domain fields — bio, portfolio,
 *        verification documents, badges, KYC status, license numbers,
 *        insurance certificates, response-time stats — land here.
 *        Merging them onto `User` turns the auth model into the
 *        kitchen-sink model every mature codebase regrets.
 *
 *   The cost of the split is one extra indexed find per match, on a
 *   collection with O(providers) documents. That is negligible.
 *
 * WHY NOT SPLIT FURTHER (`ProviderService`, `ProviderLocation`)
 *
 *   Both were considered and rejected for now:
 *
 *     - `ProviderLocation` — the provider's base is a single GeoJSON
 *       Point. A separate 1:1 table with one meaningful field is pure
 *       overhead. If we ever need multiple service addresses per
 *       provider, we promote `location` to a `provider_locations`
 *       collection at that point — a contained migration.
 *
 *     - `ProviderService` — a provider offers a one-to-few set of
 *       services (typically 1–10), not a many-to-many relationship
 *       with per-link metadata. An embedded `services: ObjectId[]`
 *       array is the correct shape for one-to-few. A join collection
 *       only earns its keep when the join carries its own data
 *       (per-service pricing, per-service radius, per-service
 *       availability windows) — none of which exist in our contracts.
 *       YAGNI.
 *
 * RELATIONSHIPS
 *
 *   userId   -> User, 1:1, unique. The identity this profile extends.
 *              The role on that User must be `provider`; the app
 *              enforces that at profile creation, not the schema.
 *
 *   cityId   -> City. The city the provider is registered in.
 *              Denormalized here (rather than derived from `location`
 *              by reverse-geocoding) because the platform is
 *              city-scoped (see Locked Decision #1 — Model A, no
 *              `tenantId`). A provider belongs to exactly one city;
 *              matching within that city's boundary is a hard filter,
 *              with geo distance used for ranking inside it.
 *
 *   services -> Service[], the services this provider offers. Multikey
 *              on the array so `{ services: serviceId }` is an indexed
 *              equality probe.
 *
 *   verifiedByUserId -> User, nullable. The admin who most recently
 *              set `verificationStatus: 'verified'`. Preserved for
 *              audit even if the referenced User is later hard-deleted.
 *
 * TIER CACHING
 *
 *   `tier` mirrors `Subscription.tier` from the `subscription.ts`
 *   contract. The source of truth is the Subscription document
 *   (Phase 8 model); this field is a cache so the matching engine can
 *   rank candidates in a single query instead of a second collection
 *   read per candidate. Phase 8's subscription service will be
 *   responsible for keeping this field in sync on every subscription
 *   state change.
 *
 *   The default `'full'` reflects launch-mode behaviour: per the
 *   `subscription.ts` contract header, "In launch mode, every provider
 *   behaves as if they have `full` tier". When `platformMode` flips to
 *   `monetized`, existing profiles are updated by Phase 8's rollout
 *   script or lazily on first read.
 *
 * STATUS SEMANTICS
 *
 *   Distinct from `User.status`. Both can exist independently:
 *
 *     - `User.status: 'suspended'` — platform locked the account;
 *       the user cannot log in at all.
 *
 *     - `ProviderProfile.status: 'suspended'` — the provider is
 *       blocked from receiving NEW leads but can still log in to
 *       resolve disputes, submit responses to already-assigned leads,
 *       and view history. This is the "soft" suspension that
 *       moderation actions typically warrant.
 *
 *   `paused` is provider-self-service: vacation mode, at-capacity,
 *   temporary pause. No platform involvement, no ops notification.
 *
 * VERIFICATION VS AVAILABILITY (two orthogonal axes)
 *
 *   As of v30, `ProviderProfile` carries two independent state fields
 *   that must never be collapsed into one:
 *
 *     verificationStatus -- has an admin vetted this provider?
 *                           'pending' | 'verified' | 'rejected'
 *                           Default 'pending' on creation. Owned by
 *                           the /admin/providers slice.
 *
 *     status             -- is this provider currently receiving
 *                           leads? 'active' | 'paused' | 'suspended'
 *                           Default 'active'. Owned by the provider
 *                           self-service surface and the moderation
 *                           surface.
 *
 *   The four states can co-exist in every combination. A provider
 *   can be `pending` + `active` (live but not yet vetted), or
 *   `verified` + `suspended` (vetted but currently blocked from
 *   leads). The admin list filters these as two separate tab rows.
 *
 *   INVARIANT: `verificationStatus === 'rejected'` iff
 *   `verificationRejectedReason` is a non-empty string. The inverse
 *   holds too: any other verification status implies the reason is
 *   null. Enforced by the service, not the schema (Mongoose has no
 *   clean conditional-required that survives `findOneAndUpdate`).
 *   The service is the only writer of these two fields.
 *
 *   INVARIANT: `verificationStatus === 'verified'` iff `verifiedAt`
 *   is non-null AND `verifiedByUserId` is non-null. A rejection
 *   clears both to null. There is no history array — the model
 *   tracks current state only. If an audit trail is ever required,
 *   it becomes a separate collection, not a repurposing of these
 *   fields.
 *
 *   The matching-engine gate ("only `verificationStatus: 'verified'`
 *   providers receive leads") is OUT OF SCOPE for this slice and is
 *   tracked as a deferred follow-up. Today, matching proceeds on
 *   `status` alone, exactly as it did before this slice. Adding the
 *   gate is a one-line change to the matching repository's filter
 *   and can ship independently.
 *
 * INDEXES
 *
 *   - { userId: 1 } unique. Enforces 1:1 with User at the database
 *     level. Unconditional (not sparse) — every ProviderProfile MUST
 *     have a userId, so uniqueness is a hard constraint, not a
 *     partial one.
 *
 *   - { cityId: 1, status: 1, services: 1 }. The primary non-geo
 *     matching query: "active providers in Dubai offering deep-
 *     cleaning". Multikey on `services`. The cityId prefix also
 *     serves the ops dashboard's "how many active providers in
 *     city X?" as a covered prefix scan.
 *
 *   - { location: '2dsphere' }. Geo queries: `$near` from a job's
 *     geo point, `$geoWithin` for city-boundary checks. Kept as a
 *     standalone 2dsphere index (not compounded) because MongoDB
 *     uses it as the driving index for `$near` regardless of other
 *     predicates — compounding adds size without changing the plan.
 *
 *   - { status: 1, tier: 1 }. Eligibility analytics and ops sweeps:
 *     "how many active full-tier providers per city?" (grouped by
 *     cityId in a follow-up stage).
 *
 *   - { verificationStatus: 1, status: 1 }. The admin console's
 *     two-axis filter (verification x availability). Leading field
 *     is verificationStatus because "how many pending providers
 *     are there?" is the ops question the console opens with;
 *     status is the secondary narrowing. A compound rather than two
 *     single-field indexes because the query is always both.
 *
 *   With autoIndex: false in production (see User.model.ts), indexes
 *   are built by the seed / migration scripts. Do NOT add ad-hoc
 *   `.createIndex()` calls at module load.
 *
 * DEFERRED FIELD CANDIDATES
 *
 *   Fields deliberately NOT added yet, kept visible here so they
 *   aren't accidentally introduced piecemeal:
 *
 *     - `bio: string | null` — provider self-description.
 *     - `avatarUrl` — already on User.
 *     - `responseTimeMinutesAvg` — Phase 9, post-quotation data.
 *     - `badges: string[]` — Phase 13, admin-awarded.
 *     - Verification document URLs (KYC uploads) — a separate
 *       collection if per-document metadata is ever needed, not an
 *       array here.
 *
 *   `verificationStatus` and its audit companions were on this list
 *   in v29 and are now LIVE — see "VERIFICATION VS AVAILABILITY"
 *   above. They graduated from this list because a consumer exists
 *   (the /admin/providers slice), which is the exact bar this
 *   section was designed to enforce.
 *
 *   Each remaining field will be added when a consumer exists, not
 *   before.
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose import;
 *   named `models` export is type-only in Mongoose 8.
 */

import type {
  ProviderVerificationStatus,
  SubscriptionTier,
} from '@businessplus/shared-types';

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

// ─────────────────────────────────────────────────────────────────────────────
// Enumerations
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Provider-side availability. Distinct from `UserStatus` — see the
 * "STATUS SEMANTICS" note in the file header.
 */
const PROVIDER_STATUSES = ['active', 'paused', 'suspended'] as const;

type ProviderStatus = (typeof PROVIDER_STATUSES)[number];

/**
 * Verification lifecycle. Orthogonal to `ProviderStatus` — see the
 * "VERIFICATION VS AVAILABILITY" note in the file header.
 *
 * The `satisfies` guard makes drift between this const and the
 * wire union a compile error, not a silent runtime bug. Same pattern
 * as `SUBSCRIPTION_TIERS` below.
 *
 * NOTE: there is intentionally NO local type alias derived from this
 * const. The interface field `verificationStatus` uses the imported
 * `ProviderVerificationStatus` directly — the wire union is the
 * single source of truth, and a second local alias for the same
 * concept would invite divergence. The const exists only to feed the
 * Mongoose schema's `enum.values` and to be checked against the wire
 * union via `satisfies`.
 */
const PROVIDER_VERIFICATION_STATUSES = [
  'pending',
  'verified',
  'rejected',
] as const satisfies readonly ProviderVerificationStatus[];

/**
 * The subscription tiers a provider can hold. Mirrors the
 * `SubscriptionTier` union from `subscription.ts`; the `satisfies`
 * guard makes drift a compile error.
 */
const SUBSCRIPTION_TIERS = [
  'inactive',
  'limited',
  'full',
] as const satisfies readonly SubscriptionTier[];

// ─────────────────────────────────────────────────────────────────────────────
// Geo point sub-schema
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A GeoJSON Point. `[longitude, latitude]` in that order — GeoJSON
 * mandates longitude first, and MongoDB's 2dsphere queries assume the
 * same. Swapping them produces silently wrong results (a point off the
 * coast of Somalia instead of Dubai), so a custom validator enforces
 * exactly two finite numbers.
 */
const geoPointSchema = new Schema(
  {
    type: {
      type: String,
      enum: ['Point'],
      required: true,
      default: 'Point',
    },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator: (v: number[]): boolean =>
          v.length === 2 &&
          v.every((n) => typeof n === 'number' && Number.isFinite(n)),
        message: 'coordinates must be exactly [longitude, latitude]',
      },
    },
  },
  { _id: false },
);

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface ProviderProfileSchema {
  /** MongoDB primary key. Serialized to ProviderProfile.id via the id virtual. */
  _id: Types.ObjectId;

  /** The User this profile extends. Unique — 1:1 with a `provider`-role User. */
  userId: Types.ObjectId;

  /** The city the provider is registered in. Hard boundary for matching. */
  cityId: Types.ObjectId;

  /**
   * The services this provider offers. Filtered during matching with
   * `{ services: serviceId }`. An empty array is permitted (a newly
   * created profile may not have declared services yet); such profiles
   * are naturally excluded from matching.
   */
  services: Types.ObjectId[];

  /**
   * The provider's base of operations, used as the origin for distance
   * calculations and for `$near` matching.
   */
  location: {
    type: 'Point';
    coordinates: [number, number];
  };

  /**
   * The maximum distance the provider will travel for a job, in
   * kilometers. Null means "use the city's default radius" — the
   * matching service substitutes `City.radiusKm` at query time.
   */
  serviceRadiusKm: number | null;

  /** Average rating across all reviews. Range [0, 5]. 0 before any reviews. */
  rating: number;

  /** Number of reviews contributing to `rating`. Non-negative. */
  ratingCount: number;

  /** Lifetime completed jobs. Drives the experience score in matching. */
  completedJobs: number;

  /**
   * Cached from `Subscription.tier`. Source of truth is the Subscription
   * document (Phase 8). Default `'full'` reflects launch-mode behaviour.
   */
  tier: SubscriptionTier;

  /** Provider-side availability. See "STATUS SEMANTICS" in the file header. */
  status: ProviderStatus;

  /**
   * Verification lifecycle. Default `'pending'` on creation.
   * See "VERIFICATION VS AVAILABILITY" in the file header for the
   * invariants tying this field to the three audit fields below.
   */
  verificationStatus: ProviderVerificationStatus;

  /**
   * Populated iff `verificationStatus === 'rejected'`. Null otherwise.
   * Persisted (unlike the user-suspend reason, which is not) because
   * a rejected provider is expected to remediate and reapply — an
   * unactionable rejection is a support ticket.
   */
  verificationRejectedReason: string | null;

  /**
   * Set iff `verificationStatus === 'verified'`. Null otherwise. Not
   * a history — the model tracks current state only.
   */
  verifiedAt: Date | null;

  /**
   * The admin who most recently set `verificationStatus: 'verified'`.
   * Null otherwise. Preserved for audit even if the referenced User
   * is later hard-deleted (the display name in the wire DTO becomes
   * null in that case; the ID survives).
   */
  verifiedByUserId: Types.ObjectId | null;

  /**
   * When this provider last received a lead. Drives the freshness score
   * in matching. Null if they've never received one.
   */
  lastLeadAt: Date | null;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type ProviderProfileDocument = HydratedDocument<ProviderProfileSchema>;
export type ProviderProfileModel = Model<ProviderProfileSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const providerProfileSchema = new Schema<ProviderProfileSchema>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'userId is required'],
    },
    cityId: {
      type: Schema.Types.ObjectId,
      ref: 'City',
      required: [true, 'cityId is required'],
    },
    services: {
      type: [Schema.Types.ObjectId],
      ref: 'Service',
      default: [],
    },
    location: {
      type: geoPointSchema,
      required: [true, 'location is required'],
    },
    serviceRadiusKm: {
      type: Number,
      default: null,
      min: [0, 'serviceRadiusKm must be >= 0'],
      max: [500, 'serviceRadiusKm must be <= 500'],
    },
    rating: {
      type: Number,
      default: 0,
      min: [0, 'rating must be >= 0'],
      max: [5, 'rating must be <= 5'],
    },
    ratingCount: {
      type: Number,
      default: 0,
      min: [0, 'ratingCount must be >= 0'],
    },
    completedJobs: {
      type: Number,
      default: 0,
      min: [0, 'completedJobs must be >= 0'],
    },
    tier: {
      type: String,
      required: true,
      enum: {
        values: SUBSCRIPTION_TIERS,
        message: 'tier must be one of: {VALUES}',
      },
      default: 'full',
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: PROVIDER_STATUSES,
        message: 'status must be one of: {VALUES}',
      },
      default: 'active',
    },
    verificationStatus: {
      type: String,
      required: true,
      enum: {
        values: PROVIDER_VERIFICATION_STATUSES,
        message: 'verificationStatus must be one of: {VALUES}',
      },
      default: 'pending',
    },
    verificationRejectedReason: {
      type: String,
      default: null,
      maxlength: [
        500,
        'verificationRejectedReason must be <= 500 characters',
      ],
    },
    verifiedAt: {
      type: Date,
      default: null,
    },
    verifiedByUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    lastLeadAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'provider_profiles',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

// 1:1 with User. Unconditional — every profile MUST have a userId, so
// uniqueness is a hard constraint, not a partial one.
providerProfileSchema.index(
  { userId: 1 },
  { unique: true, name: 'user_id_unique' },
);

// Primary non-geo matching query: "active providers in Dubai offering
// deep-cleaning". Multikey on `services`; the cityId prefix also serves
// ops queries like "how many active providers in city X".
providerProfileSchema.index(
  { cityId: 1, status: 1, services: 1 },
  { name: 'city_status_services' },
);

// Geo queries: `$near` from a job's geo point, `$geoWithin` for
// city-boundary checks. Standalone (not compounded) because MongoDB
// uses the 2dsphere index as the driving index for `$near` regardless
// of other predicates — compounding adds size without changing the plan.
providerProfileSchema.index(
  { location: '2dsphere' },
  { name: 'location_2dsphere' },
);

// Eligibility analytics and ops sweeps: "how many active full-tier
// providers per city?" (grouped by cityId in a follow-up stage).
providerProfileSchema.index(
  { status: 1, tier: 1 },
  { name: 'status_tier' },
);

// Admin console two-axis filter (verification x availability).
// Leading field is verificationStatus because "how many pending
// providers are there?" is the ops question the console opens with;
// status is the secondary narrowing. Compound rather than two
// single-field indexes because the query is always both.
providerProfileSchema.index(
  { verificationStatus: 1, status: 1 },
  { name: 'verification_status_availability' },
);

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const ProviderProfile: ProviderProfileModel =
  (mongoose.models.ProviderProfile as ProviderProfileModel | undefined) ??
  model<ProviderProfileSchema>('ProviderProfile', providerProfileSchema);