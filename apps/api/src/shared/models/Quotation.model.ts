/**
 * @businessplus/api — Quotation model
 *
 * Mongoose schema and model for the `quotations` collection. One
 * document per provider response to a specific item on a specific
 * quote request. Together with `LeadAssignment`, this is the second
 * half of the matching loop: assignments route leads TO providers;
 * quotations route prices BACK to the customer.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY A SEPARATE COLLECTION (NOT EMBEDDED ON QuoteRequest.items[])
 * ═════════════════════════════════════════════════════════════════════
 *
 *   A single item can receive many quotations (one per matched
 *   provider, typically up to 3 under the 3-Match algorithm). Embedding
 *   them would produce:
 *
 *     1. Unbounded growth. An item's `quotations[]` array is
 *        bounded by supply, not by design. A popular service in a
 *        dense city could accumulate dozens of bids before the
 *        customer awards. The parent QR document would pay for
 *        those on every read — including reads that never touch
 *        quotations (e.g. the matching engine loading items for a
 *        rerun).
 *
 *     2. Awkward status queries. The provider dashboard's hottest
 *        query is "my quotations, newest first" — an equality+sort
 *        on `providerId`. With an embedded array that query becomes
 *        a scan with `$elemMatch` and unindexable sorting. Flat rows
 *        index cleanly on `{ providerId, createdAt }`.
 *
 *     3. Awkward unique constraint. "One active quotation per
 *        (item, provider)" is a partial unique index on a flat
 *        collection. Expressing the same rule inside a nested array
 *        requires application-level enforcement.
 *
 *   The cost: reading the ranked bid list for an item is a two-field
 *   query `{ quoteRequestId, itemId }` sorted by `createdAt` or
 *   `amount.amountMinor`. That is exactly the `qr_item_recent` and
 *   `qr_item_price` indexes below — both are covering scans.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ITEM ID — STRING vs ObjectId
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `QuoteRequestItem.id` is declared as a `String` on the QR model,
 *   defaulting to a fresh `new Types.ObjectId().toString()`. In
 *   practice every item id is therefore ObjectId-shaped, but the
 *   storage type is String.
 *
 *   `LeadAssignment.itemId` (the existing precedent) converts the
 *   string to `ObjectId` at the matching-engine boundary:
 *
 *       const itemIdObj = new Types.ObjectId(item.id);
 *
 *   This model follows the SAME convention: `itemId` is stored as
 *   `Schema.Types.ObjectId`. Rationale:
 *
 *     - Wire consistency: the `Quotation` contract declares
 *       `itemId: string`. The service layer stringifies on output —
 *       which works identically whether storage is String or
 *       ObjectId.
 *
 *     - Storage efficiency: ObjectId is 12 bytes, an ObjectId-shaped
 *       string is 24. Across a quotations collection that is
 *       meaningful.
 *
 *     - Query semantics: `{ itemId: someObjectId }` is a straight
 *       equality probe, and joins against `LeadAssignment.itemId`
 *       (also ObjectId) require no conversion.
 *
 *   CONSTRAINT: if a future feature ever allows non-ObjectId-shaped
 *   item ids (slugs, human-readable ids), this convention breaks.
 *   The correct migration at that point is a coordinated change
 *   across `QuoteRequest.items[].id`, `LeadAssignment.itemId`, and
 *   `Quotation.itemId` to store the string verbatim. Until then, the
 *   ObjectId-shaped invariant holds.
 *
 * ═════════════════════════════════════════════════════════════════════
 * PROVIDER SNAPSHOT — WHY DENORMALIZED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `provider` is a snapshot of the provider's public-facing data at
 *   the moment of quotation submission. Same discipline as
 *   `QuoteRequest.address`: if a provider later changes their
 *   display name or their rating shifts, historical quotations
 *   continue to show what the customer saw when they decided.
 *
 *   Mapping from the live models into the snapshot:
 *
 *     contract field       <- storage source
 *     ────────────────────────────────────────────────────
 *     providerId           <- the submitting User._id
 *     userId               <- SAME as providerId (derived on wire)
 *     businessName         <- User.name
 *     avatarPublicId       <- null (User.avatarUrl is a full URL;
 *                             Cloudinary public-id plumbing is
 *                             pending — a Phase 14 concern)
 *     rating               <- ProviderProfile.rating
 *     reviewCount          <- ProviderProfile.ratingCount
 *     completedJobCount    <- ProviderProfile.completedJobs
 *     verified             <- false (KYC deferred per the
 *                             ProviderProfile header)
 *
 *   `providerId` and `userId` are DUPLICATES on the wire contract —
 *   both are the provider's User._id in this codebase. The model
 *   stores ONE field (`providerId`); the service layer emits both on
 *   the wire. Storing two identical ObjectIds would be redundant
 *   data, and redundancy eventually drifts.
 *
 * ═════════════════════════════════════════════════════════════════════
 * UNIQUENESS — ONE ACTIVE QUOTATION PER (QR, ITEM, PROVIDER)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Business rule: at most one IN-FLIGHT quotation per (QR, item,
 *   provider) triple. In-flight means status is `submitted`, `viewed`,
 *   or `shortlisted` — the customer has not yet decided.
 *
 *   Terminal statuses (`accepted`, `rejected`, `withdrawn`, `expired`)
 *   do not participate in the constraint. A provider who withdraws a
 *   quotation and wants to resubmit a revised one is allowed; the
 *   withdrawn row stays as history.
 *
 *   The constraint is a PARTIAL UNIQUE index — the same primitive
 *   used on `Subscription.{providerId, status: 'active'}` and
 *   `User.googleId`. NOT a plain unique (would forbid resubmission
 *   after withdrawal), NOT sparse (the fields are always present).
 *   See codebase Lesson #5 / Lesson #57.
 *
 *   The service layer is also expected to check-and-reject on the
 *   fast path so a client gets a clean 409 rather than an E11000 —
 *   but the DB-level constraint is the actual guarantee.
 *
 * ═════════════════════════════════════════════════════════════════════
 * MODERATION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `message` and the free-form string arrays (`inclusions`,
 *   `exclusions`) are expected to have passed the Phase 6
 *   moderation pipeline BEFORE the service calls `insert`. This
 *   model stores whatever string it is given; the service is the
 *   gate. Same discipline as `QuoteRequest.customerNote`.
 *
 * ═════════════════════════════════════════════════════════════════════
 * MONEY
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `amount` uses the shared `moneySchema`. Integer minor units +
 *   ISO currency code. The service layer enforces that the currency
 *   matches the parent quote request's currency — this model stores
 *   what it is given. See `money.schema.ts` header for the
 *   minor-units invariant.
 *
 * ═════════════════════════════════════════════════════════════════════
 * TIMESTAMPS VS CONTRACT NAMES
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Contract        Storage
 *   ───────────────────────────────────────
 *   createdAt       <- Mongoose auto (timestamps: true)
 *   updatedAt       <- Mongoose auto
 *   viewedAt        <- explicit Date | null
 *   acceptedAt      <- explicit Date | null
 *   rejectedAt      <- explicit Date | null
 *
 *   Storage adds `withdrawnAt: Date | null` — NOT on the wire
 *   contract, but the state machine needs to record when a provider
 *   retracted. Analogous to `LeadAssignment.closedAt`, which is also
 *   model-only. The wire contract is a subset of the model; the model
 *   is the source of truth.
 *
 *   `expiredAt` is deliberately NOT a field. Expiry is computed:
 *   `status: 'expired'` + `updatedAt`. A separate timestamp would be
 *   redundant with `updatedAt` at the moment of transition, and a
 *   sweep job that flips the status is expected to touch the doc
 *   anyway.
 *
 * INDEXES
 *
 *   - { quoteRequestId: 1, itemId: 1, providerId: 1 } unique partial
 *       on in-flight statuses. The one-active-per-triple constraint.
 *
 *   - { quoteRequestId: 1, itemId: 1, createdAt: -1 }.
 *       "All quotations for this item, newest first" — the customer's
 *       bid-list view. Prefix covers `quoteRequestId` alone (customer
 *       dashboard) and `quoteRequestId + itemId` (item view).
 *
 *   - { providerId: 1, createdAt: -1 }.
 *       Provider's "My Quotations" list, newest first. Hot path for
 *       the provider dashboard.
 *
 *   - { customerId: 1, status: 1, createdAt: -1 }.
 *       Customer dashboard, filter-by-status + sort.
 *
 *   - { status: 1, validUntil: 1 }.
 *       Expiry sweep: "all submitted/viewed/shortlisted quotations
 *       whose validUntil is past". Same shape as
 *       `Subscription.{status, currentPeriodEndsAt}` and the QR's
 *       `expiresAt` index — a standard maintenance-job pattern.
 *
 *   With autoIndex: false in production, indexes are built by the
 *   seed / migration scripts. Do NOT add ad-hoc `.createIndexes()`
 *   calls at module load.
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

import type { QuotationStatus } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────────────────
// Enumerations
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The seven quotation lifecycle states. Mirrors `QuotationStatus` from
 * the contract; the `satisfies` guard makes drift a compile error —
 * adding a member to the contract union without updating this array
 * fails to build, and vice versa.
 */
const QUOTATION_STATUSES = [
  'submitted',
  'viewed',
  'shortlisted',
  'accepted',
  'rejected',
  'withdrawn',
  'expired',
] as const satisfies readonly QuotationStatus[];

/**
 * The subset of statuses that participate in the one-active-per-triple
 * unique constraint. See "UNIQUENESS" in the file header for the
 * reasoning and for why this must be an explicit list rather than a
 * `$nin` filter — MongoDB's `partialFilterExpression` supports `$in`
 * but not `$nin`.
 */
const IN_FLIGHT_QUOTATION_STATUSES = [
  'submitted',
  'viewed',
  'shortlisted',
] as const satisfies readonly QuotationStatus[];

// ─────────────────────────────────────────────────────────────────────────────
// Sub-schema: QuotationProviderSnapshot
//
// A value object — `_id: false`. Written once at insert, never mutated.
// See the file header for the mapping table (contract field -> source
// model).
// ─────────────────────────────────────────────────────────────────────────────

export interface QuotationProviderSnapshotSubdoc {
  /**
   * The provider's User._id. Also emitted as the contract's `userId`
   * field — the two are the same value in this codebase (see file
   * header "PROVIDER SNAPSHOT").
   */
  readonly providerId: Types.ObjectId;

  /**
   * The provider's public display name at submission time. Sourced
   * from `User.name`. There is no separate `businessName` field on
   * `User` today; if one is added later, this snapshot continues to
   * store the historical value.
   */
  readonly businessName: string;

  /**
   * Cloudinary public ID for the provider's avatar, or null. Storage
   * sources from `User.avatarUrl` — which is currently a full URL,
   * not a public ID. The Cloudinary URL-builder is pending; until it
   * lands, this field is written as null and the wire view renders a
   * default avatar.
   */
  readonly avatarPublicId: string | null;

  /**
   * The provider's average rating at submission time, in [0, 5].
   * Sourced from `ProviderProfile.rating`.
   */
  readonly rating: number;

  /**
   * Review count at submission time. Sourced from
   * `ProviderProfile.ratingCount` (name mismatch is historical —
   * the contract calls it "review count", the profile calls it
   * "rating count").
   */
  readonly reviewCount: number;

  /**
   * Lifetime completed jobs at submission time. Sourced from
   * `ProviderProfile.completedJobs` (name mismatch as above).
   */
  readonly completedJobCount: number;

  /**
   * Whether the provider was KYC-verified at submission time. Always
   * false in the current codebase — verification is deferred per the
   * `ProviderProfile.model.ts` header. The field is preserved on the
   * model so no wire-contract change is needed when KYC ships.
   */
  readonly verified: boolean;
}

const quotationProviderSnapshotSchema =
  new Schema<QuotationProviderSnapshotSubdoc>(
    {
      providerId: {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true,
      },
      businessName: {
        type: String,
        required: true,
        trim: true,
        minlength: [1, 'businessName cannot be empty'],
        maxlength: [200, 'businessName must be at most 200 characters'],
      },
      avatarPublicId: {
        type: String,
        default: null,
        maxlength: 300,
      },
      rating: {
        type: Number,
        required: true,
        min: [0, 'rating must be >= 0'],
        max: [5, 'rating must be <= 5'],
      },
      reviewCount: {
        type: Number,
        required: true,
        min: [0, 'reviewCount must be >= 0'],
        validate: {
          validator: (v: number): boolean => Number.isInteger(v),
          message: 'reviewCount must be an integer',
        },
      },
      completedJobCount: {
        type: Number,
        required: true,
        min: [0, 'completedJobCount must be >= 0'],
        validate: {
          validator: (v: number): boolean => Number.isInteger(v),
          message: 'completedJobCount must be an integer',
        },
      },
      verified: {
        type: Boolean,
        required: true,
        default: false,
      },
    },
    { _id: false },
  );

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface QuotationSchema {
  /** MongoDB primary key. Serialized to Quotation.id via the id virtual. */
  _id: Types.ObjectId;

  /** The quote request this quotation responds to. */
  quoteRequestId: Types.ObjectId;

  /**
   * The specific item within the quote request. Stored as ObjectId to
   * match `LeadAssignment.itemId` — see the "ITEM ID" note in the
   * file header.
   */
  itemId: Types.ObjectId;

  /**
   * The customer who owns the parent quote request. Denormalized from
   * `QuoteRequest.customerId` so customer-facing lists can filter
   * without a join.
   */
  customerId: Types.ObjectId;

  /**
   * The parent quote request's human-readable reference number.
   * Denormalized so provider and customer UIs render without a join.
   */
  refNumber: string;

  /**
   * The provider who submitted this quotation. The provider's
   * User._id.
   */
  providerId: Types.ObjectId;

  /**
   * Provider snapshot at submission time. See the mapping table in
   * the file header.
   */
  provider: QuotationProviderSnapshotSubdoc;

  /**
   * The proposed price for the item. Integer minor units + ISO
   * currency code (see `money.schema.ts`). Currency is expected to
   * match the parent quote request — the service enforces that.
   */
  amount: MoneySubdoc;

  /**
   * The provider's message to the customer. Moderated by the service
   * before insertion — this model stores whatever string it is given.
   */
  message: string;

  /**
   * Cloudinary public IDs for provider-supplied images. Empty by
   * default. Bounded length so a malicious client cannot blow the
   * document size with a thousand uploads.
   */
  attachmentPublicIds: string[];

  /**
   * Estimated days from acceptance to completion. Null when the
   * provider is flexible. Used in the customer's bid-comparison UI.
   */
  estimatedDurationDays: number | null;

  /**
   * The provider's proposed start date, or null if flexible. Business
   * rule ("must be >= now") is enforced in the service layer.
   */
  proposedStartDate: Date | null;

  /**
   * What the price covers, as display bullets. Free-form strings,
   * moderated before storage.
   */
  inclusions: string[];

  /**
   * What the price does NOT cover. Prevents post-award disputes about
   * scope. Same storage discipline as `inclusions`.
   */
  exclusions: string[];

  /**
   * The date this quotation is valid until. After this date the
   * status flips to `expired` (via the sweep job or lazily on read).
   */
  validUntil: Date;

  /** Current lifecycle state. Defaults to `submitted`. */
  status: QuotationStatus;

  /**
   * Customer-set flag: has the customer marked this their "Best
   * Value" pick? Independent of `status` — a quotation can be
   * best-value without being accepted (yet).
   */
  isBestValue: boolean;

  /** When the customer first opened the quotation. Null if never viewed. */
  viewedAt: Date | null;

  /** When the customer accepted. Null unless status is `accepted`. */
  acceptedAt: Date | null;

  /** When the customer rejected. Null unless status is `rejected`. */
  rejectedAt: Date | null;

  /**
   * When the provider withdrew. Null unless status is `withdrawn`.
   * NOT on the wire contract — model-only, needed for audit. See the
   * "TIMESTAMPS VS CONTRACT NAMES" note in the file header.
   */
  withdrawnAt: Date | null;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type QuotationDocument = HydratedDocument<QuotationSchema>;
export type QuotationModel = Model<QuotationSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const quotationSchema = new Schema<QuotationSchema>(
  {
    quoteRequestId: {
      type: Schema.Types.ObjectId,
      ref: 'QuoteRequest',
      required: [true, 'quoteRequestId is required'],
    },
    itemId: {
      type: Schema.Types.ObjectId,
      required: [true, 'itemId is required'],
    },
    customerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'customerId is required'],
    },
    refNumber: {
      type: String,
      required: [true, 'refNumber is required'],
      trim: true,
      minlength: [4, 'refNumber must be at least 4 characters'],
      maxlength: [40, 'refNumber must be at most 40 characters'],
    },
    providerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'providerId is required'],
    },
    provider: {
      type: quotationProviderSnapshotSchema,
      required: [true, 'provider snapshot is required'],
    },
    amount: {
      type: moneySchema,
      required: [true, 'amount is required'],
    },
    message: {
      type: String,
      required: [true, 'message is required'],
      trim: true,
      minlength: [1, 'message cannot be empty'],
      maxlength: [2000, 'message must be at most 2000 characters'],
    },
    attachmentPublicIds: {
      type: [String],
      default: [],
      validate: {
        validator: (arr: string[]): boolean =>
          arr.length <= 10 &&
          arr.every((id) => typeof id === 'string' && id.length > 0),
        message:
          'attachmentPublicIds must be at most 10 non-empty strings',
      },
    },
    estimatedDurationDays: {
      type: Number,
      default: null,
      min: [1, 'estimatedDurationDays must be >= 1'],
      max: [365, 'estimatedDurationDays must be <= 365'],
      validate: {
        validator: (v: number | null): boolean =>
          v === null || Number.isInteger(v),
        message: 'estimatedDurationDays must be null or an integer',
      },
    },
    proposedStartDate: {
      type: Date,
      default: null,
    },
    inclusions: {
      type: [String],
      default: [],
      validate: {
        validator: (arr: string[]): boolean =>
          arr.length <= 50 &&
          arr.every(
            (s) =>
              typeof s === 'string' && s.length > 0 && s.length <= 200,
          ),
        message:
          'inclusions must be at most 50 non-empty strings of 200 ' +
          'characters each',
      },
    },
    exclusions: {
      type: [String],
      default: [],
      validate: {
        validator: (arr: string[]): boolean =>
          arr.length <= 50 &&
          arr.every(
            (s) =>
              typeof s === 'string' && s.length > 0 && s.length <= 200,
          ),
        message:
          'exclusions must be at most 50 non-empty strings of 200 ' +
          'characters each',
      },
    },
    validUntil: {
      type: Date,
      required: [true, 'validUntil is required'],
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: [...QUOTATION_STATUSES],
        message: 'status must be one of: {VALUES}',
      },
      default: 'submitted',
    },
    isBestValue: {
      type: Boolean,
      required: true,
      default: false,
    },
    viewedAt: {
      type: Date,
      default: null,
    },
    acceptedAt: {
      type: Date,
      default: null,
    },
    rejectedAt: {
      type: Date,
      default: null,
    },
    withdrawnAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'quotations',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

// One IN-FLIGHT quotation per (quoteRequest, item, provider). Terminal
// statuses (accepted/rejected/withdrawn/expired) do not participate —
// a provider may resubmit after withdrawing. See "UNIQUENESS" in the
// file header.
quotationSchema.index(
  { quoteRequestId: 1, itemId: 1, providerId: 1 },
  {
    unique: true,
    name: 'qr_item_provider_active_unique',
    partialFilterExpression: {
      status: { $in: [...IN_FLIGHT_QUOTATION_STATUSES] },
    },
  },
);

// Customer's bid list for one item: "all quotations, newest first".
// Prefix covers `quoteRequestId` alone (customer dashboard landing).
quotationSchema.index(
  { quoteRequestId: 1, itemId: 1, createdAt: -1 },
  { name: 'qr_item_recent' },
);

// Provider's "My Quotations" list — hottest provider-dashboard query.
quotationSchema.index(
  { providerId: 1, createdAt: -1 },
  { name: 'provider_recent' },
);

// Customer dashboard, filter-by-status + sort. Prefix covers
// `customerId` alone.
quotationSchema.index(
  { customerId: 1, status: 1, createdAt: -1 },
  { name: 'customer_status_recent' },
);

// Expiry sweep: "submitted/viewed/shortlisted quotations whose
// validUntil is past". Same pattern as Subscription's
// active_period_ending index and QR's expires_at index.
quotationSchema.index(
  { status: 1, validUntil: 1 },
  { name: 'status_valid_until' },
);

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const Quotation: QuotationModel =
  (mongoose.models.Quotation as QuotationModel | undefined) ??
  model<QuotationSchema>('Quotation', quotationSchema);