/**
 * @businessplus/api — Subscription model
 *
 * Mongoose schema and model for the `subscriptions` collection. One
 * document per subscription period for a provider. A provider can
 * have at most ONE active subscription at a time; past periods remain
 * as `status: 'cancelled'` or `'expired'` rows for audit and history.
 *
 * WHY THE ACTIVE-UNIQUENESS IS A PARTIAL FILTER, NOT A PLAIN UNIQUE
 *
 *   The business rule is "one active subscription per provider", not
 *   "one subscription ever per provider". A provider can upgrade,
 *   downgrade, cancel, resubscribe — each transition creates a new
 *   row (or expires the old one and inserts a new one), and the
 *   history must survive.
 *
 *   A plain `{ providerId: 1 }, { unique: true }` index would forbid
 *   the history. `sparse: true` on a `status` field would be wrong
 *   (status is required, not sparse). The correct primitive is a
 *   partial unique index:
 *
 *     { providerId: 1 }, unique, partialFilterExpression: { status: 'active' }
 *
 *   This enforces "at most one row with status='active' per provider"
 *   at the database level. Any number of historical rows (cancelled,
 *   expired) can coexist.
 *
 *   This is the same class of bug that bit `google_id_unique` on the
 *   User model (see Lesson #5 and Lesson #42 in handoff_v9): the naive
 *   index shape silently permits the wrong multiplicity. The partial
 *   filter is the correct fix.
 *
 * WHY PAYPAL SUBSCRIPTION ID IS A PARTIAL UNIQUE, NOT A PLAIN UNIQUE
 *
 *   `paypalSubscriptionId` is null for comp subscriptions and launch-
 *   mode subscriptions (see handoff §8: `platformMode: 'launch'`
 *   behaves as `full` for everyone). It's only populated for real
 *   PayPal-backed subs. Same pattern as googleId: null for most rows,
 *   string for a few. A plain unique index would permit one null but
 *   E11000 on the second null.
 *
 *   Partial filter on `{ $type: 'string' }` makes the constraint apply
 *   only when a PayPal ID is actually set. Two providers can never
 *   share the same PayPal subscription (PayPal's own API guarantees
 *   uniqueness), so the constraint is honest.
 *
 * MONEY SUB-SCHEMA — SHARED
 *
 *   `pricePerPeriod` uses `moneySchema` from `./money.schema.ts`.
 *   Same shared fragment used by Service, Cart, and QuoteRequest.
 *   Integer minor units + ISO currency code, `null` when no price
 *   applies (launch mode or comp).
 *
 * WHY `responsesUsed` / `responseLimit` ARE DENORMALIZED
 *
 *   The contract (`subscription.ts` in shared-types) describes both
 *   fields as denormalized:
 *
 *     - `responseLimit` — the tier's max, snapshotted at creation time.
 *       Snapshotting (not looking it up live) means a future tier
 *       config change (e.g. `limited` goes from 3 to 5) does not
 *       retroactively alter existing subscriptions. Existing subs
 *       keep their promised limit; new subs get the new value.
 *
 *     - `responsesUsed` — a mutable counter reset on every renewal.
 *       Kept on the subscription document rather than derived from a
 *       separate log for two reasons: (1) the read path ("can this
 *       provider respond to another lead?") is the single hottest
 *       check in the entitlement layer, and (2) the reset-on-renewal
 *       event is naturally a single `$set: { responsesUsed: 0 }`.
 *       If audit becomes a need, a `ResponseUsageLedger` collection
 *       can be added later; the counter stays as the fast path.
 *
 * INDEXES
 *
 *   - { providerId, status: 'active' } -> unique partial.
 *       Enforces "one active subscription per provider".
 *       Also serves "get the active sub for provider P" as a single
 *       equality probe on the prefix.
 *
 *   - { providerId, createdAt: -1 } -> subscription history.
 *       "Show me all past subscriptions for this provider" sorted
 *       newest-first. The prefix covers the providerId alone.
 *
 *   - { status, currentPeriodEndsAt } -> maintenance sweep.
 *       Powers `notifications.send_subscription_expiring` and the
 *       auto-expiry job: "find all active subs whose current period
 *       ends within the next N hours". Compound prefix covers
 *       `status: 'active'` alone.
 *
 *   - { paypalSubscriptionId } -> unique partial.
 *       PayPal webhook correlation: "which subscription is this
 *       webhook for?". Partial filter `$type: 'string'` so nulls
 *       (comp / launch subs) are unconstrained.
 *
 *   With autoIndex: false in production, indexes are built by
 *   seed/migration scripts. Do NOT add ad-hoc `.createIndexes()` at
 *   module load.
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose
 *   import; named `models` export is type-only in Mongoose 8.
 */

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

import { moneySchema, type MoneySubdoc } from './money.schema';

import type {
  BillingPeriod,
  PendingPlanChangeStatus,
  SubscriptionStatus,
  SubscriptionTier,
} from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Enumerations
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The three subscription tiers, from `subscription.ts`. `satisfies`
 * makes drift a compile error: adding a member to the contract union
 * without updating this array fails to build.
 */
const SUBSCRIPTION_TIERS = [
  'inactive',
  'limited',
  'full',
] as const satisfies readonly SubscriptionTier[];

/**
 * Subscription lifecycle statuses. A subscription is `active` while
 * it's paid up and valid; `past_due` when a payment failed but the
 * provider hasn't been cut off yet; `cancelled` when the provider
 * explicitly ended it; `expired` when the period ran out without
 * renewal.
 */
const SUBSCRIPTION_STATUSES = [
  'active',
  'past_due',
  'cancelled',
  'expired',
] as const satisfies readonly SubscriptionStatus[];

/**
 * Billing cadence. `monthly` for the standard plan; `quarterly` and
 * `yearly` for discounted prepay options when they launch.
 */
const BILLING_PERIODS = [
  'monthly',
  'quarterly',
  'yearly',
] as const satisfies readonly BillingPeriod[];

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface SubscriptionSchema {
  /** MongoDB primary key. Serialized to Subscription.id via the id virtual. */
  _id: Types.ObjectId;

  /**
   * The provider this subscription belongs to. Ref to `User` (a user
   * with role `provider`). Same convention as `LeadAssignment.providerId`
   * and `ProviderProfile.userId`.
   */
  providerId: Types.ObjectId;

  /**
   * The tier this subscription grants. `inactive` is only ever stored
   * on historical rows (a provider who let everything lapse); new
   * active rows must be `limited` or `full`.
   */
  tier: SubscriptionTier;

  /**
   * Lifecycle state. Only `active` rows participate in the
   * one-active-per-provider partial unique constraint.
   */
  status: SubscriptionStatus;

  /** Billing cadence — determines the period length and renewal timing. */
  billingPeriod: BillingPeriod;

  /**
   * Amount charged per billing period. Null in launch mode or for
   * comp subscriptions (admins who granted a free tier).
   */
  pricePerPeriod: MoneySubdoc | null;

  /**
   * Number of quotation responses consumed in the current period.
   * Reset to 0 on every successful renewal. Only meaningful for
   * `limited` tier — `full` tier is unlimited and ignores this field.
   */
  responsesUsed: number;

  /**
   * Maximum responses allowed by the tier, snapshotted at creation.
   * `null` for `full` tier (unlimited). Never mutated after creation
   * — the point of snapshotting is stability across tier-config changes.
   */
  responseLimit: number | null;

  /**
   * PayPal subscription ID for auto-renewal. Null for comp subs and
   * launch-mode subs. Partial-unique when present.
   */
  paypalSubscriptionId: string | null;

  /**
   * When this subscription period began. Set by the service at
   * creation time (typically `Date.now()`); explicit rather than a
   * Mongoose default because a subscription can be backdated when
   * migrating a provider from an offline arrangement.
   */
  startedAt: Date;

  /**
   * When the current period ends. Renewal extends this; expiry flips
   * `status` to `'expired'` once past.
   */
  currentPeriodEndsAt: Date;

  /** When the provider (or admin) explicitly cancelled. Null otherwise. */
  cancelledAt: Date | null;

  /**
   * When a cancelled subscription finally stopped granting benefits.
   * Cancellation is not immediate — a cancelled sub stays `active`
   * (usable) until `currentPeriodEndsAt`, then flips to `expired`.
   */
  expiresAt: Date | null;

  /**
   * Set when the provider (or PayPal) cancels. PayPal stops billing
   * immediately, but the provider keeps access until
   * `currentPeriodEndsAt`; after that the plan is expired lazily by
   * `resolveActiveSubscription`. Absent on rows created before this
   * field existed -- read it as `=== true`.
   */
  cancelAtPeriodEnd?: boolean;

  /**
   * A requested plan change that is not live yet (see
   * `PendingPlanChangeStatus` in shared-types). All three are null
   * when there is no pending change.
   */
  pendingTier?: SubscriptionTier | null;
  pendingBillingPeriod?: BillingPeriod | null;
  pendingChangeStatus?: PendingPlanChangeStatus | null;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type SubscriptionDocument = HydratedDocument<SubscriptionSchema>;
export type SubscriptionModel = Model<SubscriptionSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const subscriptionSchema = new Schema<SubscriptionSchema>(
  {
    providerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'providerId is required'],
    },
    tier: {
      type: String,
      required: [true, 'tier is required'],
      enum: {
        values: SUBSCRIPTION_TIERS,
        message: 'tier must be one of: {VALUES}',
      },
    },
    status: {
      type: String,
      required: [true, 'status is required'],
      enum: {
        values: SUBSCRIPTION_STATUSES,
        message: 'status must be one of: {VALUES}',
      },
      default: 'active',
    },
    billingPeriod: {
      type: String,
      required: [true, 'billingPeriod is required'],
      enum: {
        values: BILLING_PERIODS,
        message: 'billingPeriod must be one of: {VALUES}',
      },
    },
    pricePerPeriod: {
      type: moneySchema,
      default: null,
    },
    responsesUsed: {
      type: Number,
      required: true,
      default: 0,
      min: [0, 'responsesUsed must be >= 0'],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'responsesUsed must be an integer',
      },
    },
    responseLimit: {
      type: Number,
      default: null,
      min: [0, 'responseLimit must be >= 0'],
      validate: {
        validator: (v: number | null): boolean =>
          v === null || Number.isInteger(v),
        message: 'responseLimit must be null or an integer',
      },
    },
    paypalSubscriptionId: {
      type: String,
      default: null,
      trim: true,
    },
    startedAt: {
      type: Date,
      required: [true, 'startedAt is required'],
    },
    currentPeriodEndsAt: {
      type: Date,
      required: [true, 'currentPeriodEndsAt is required'],
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    expiresAt: {
      type: Date,
      default: null,
    },
    cancelAtPeriodEnd: {
      type: Boolean,
      default: false,
    },
    pendingTier: {
      type: String,
      enum: [...SUBSCRIPTION_TIERS, null],
      default: null,
    },
    pendingBillingPeriod: {
      type: String,
      enum: [...BILLING_PERIODS, null],
      default: null,
    },
    pendingChangeStatus: {
      type: String,
      enum: ['awaiting_approval', 'scheduled', null],
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'subscriptions',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

// One active subscription per provider, enforced at the DB level.
// Historical rows (cancelled, expired) do NOT participate — see the
// file header for the "why not a plain unique" reasoning.
subscriptionSchema.index(
  { providerId: 1 },
  {
    unique: true,
    name: 'active_provider_unique',
    partialFilterExpression: { status: 'active' },
  },
);

// Subscription history: "all subs for this provider, newest first".
// Prefix covers providerId alone, so no separate single-field index
// is needed.
subscriptionSchema.index(
  { providerId: 1, createdAt: -1 },
  { name: 'provider_history' },
);

// Maintenance sweep: "active subs whose period ends soon".
// Used by `notifications.send_subscription_expiring` and the
// auto-expiry job.
subscriptionSchema.index(
  { status: 1, currentPeriodEndsAt: 1 },
  { name: 'active_period_ending' },
);

// PayPal webhook correlation: "which subscription is this webhook
// for?". Partial filter excludes null (comp / launch subs), so the
// unique constraint only applies when a PayPal ID is actually set.
subscriptionSchema.index(
  { paypalSubscriptionId: 1 },
  {
    unique: true,
    name: 'paypal_subscription_unique',
    partialFilterExpression: { paypalSubscriptionId: { $type: 'string' } },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const Subscription: SubscriptionModel =
  (mongoose.models.Subscription as SubscriptionModel | undefined) ??
  model<SubscriptionSchema>('Subscription', subscriptionSchema);