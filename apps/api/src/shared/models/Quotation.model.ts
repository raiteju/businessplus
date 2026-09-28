/**
 * @businessplus/api - Quotation model
 *
 * Mongoose schema and model for the `quotations` collection. One
 * document per provider response to a specific item on a specific
 * quote request.
 *
 * ---------------------------------------------------------------------
 * WHY A SEPARATE COLLECTION (NOT EMBEDDED ON QuoteRequest.items[])
 * ---------------------------------------------------------------------
 *
 *   A single item can receive many quotations (one per matched
 *   provider, typically up to 3 under the 3-Match algorithm).
 *   Embedding would produce unbounded growth, awkward status queries,
 *   and an awkward unique constraint. See the git history for the
 *   full rationale; the flat collection with two covering indexes is
 *   the answer.
 *
 * ---------------------------------------------------------------------
 * ITEM ID - STRING vs ObjectId
 * ---------------------------------------------------------------------
 *
 *   `QuoteRequestItem.id` is declared as a `String` on the QR model.
 *   `LeadAssignment.itemId` (the existing precedent) converts to
 *   `ObjectId` at the matching-engine boundary. This model follows
 *   the SAME convention.
 *
 *   CONSTRAINT: if a future feature allows non-ObjectId-shaped item
 *   ids, this convention breaks. The migration at that point is
 *   coordinated across three models.
 *
 * ---------------------------------------------------------------------
 * PROVIDER SNAPSHOT - WHY DENORMALIZED
 * ---------------------------------------------------------------------
 *
 *   `provider` is a snapshot of the provider's public-facing data at
 *   submission time. If a provider later changes their display name
 *   or their rating shifts, historical quotations continue to show
 *   what the customer saw when they decided.
 *
 *   `providerId` and `userId` are DUPLICATES on the wire contract -
 *   both are the provider's User._id in this codebase. The model
 *   stores ONE field; the service layer emits both on the wire.
 *
 * ---------------------------------------------------------------------
 * ESTIMATED DURATION - STRUCTURED VALUE + UNIT
 * ---------------------------------------------------------------------
 *
 *   `estimatedDuration` is a sub-document `{ value, unit }`, not an
 *   integer day count. Providers quote work spanning five orders of
 *   magnitude (a 2-hour handyman visit to a 2-month build-out), and
 *   an integer day count cannot represent sub-day durations without
 *   rounding "4 hours" up to "1 day" - a 6x overstatement.
 *
 *   The `unit` is one of `hours | days | weeks | months`. The
 *   `value` is a positive integer. Storage verbatim preserves intent;
 *   each consumer formats for its audience.
 *
 * ---------------------------------------------------------------------
 * DURATION_UNITS - LOCAL CONSTANT, NOT A SHARED IMPORT
 * ---------------------------------------------------------------------
 *
 *   `DURATION_UNITS` is declared locally rather than imported from
 *   `@businessplus/shared-types`, despite the shared-types package
 *   exporting the same array.
 *
 *   Why: Node's ESM loader resolved the type-only exports fine but
 *   could not resolve the runtime `DURATION_UNITS` value export
 *   through the shared-types package entry (`main: ./src/index.ts`).
 *   Repeated cache clears, `TSX_DISABLE_CACHE=1`, and process
 *   restarts did not resolve it - the failure is at Node's module
 *   instantiation phase, before tsx's transform pipeline gets
 *   involved for the cross-package re-export.
 *
 *   The `satisfies readonly DurationUnit[]` guard makes drift a
 *   COMPILE ERROR: adding a unit to `DurationUnit` in shared-types
 *   without updating this array fails `npm run typecheck`. That is
 *   the same guarantee the shared import provided.
 *
 *   If a second consumer of `DURATION_UNITS` appears, revisit this
 *   decision - the shared import is preferable once the underlying
 *   resolution issue is understood. Today, this file is the only
 *   runtime consumer in the API workspace.
 *
 * ---------------------------------------------------------------------
 * UNIQUENESS - ONE ACTIVE QUOTATION PER (QR, ITEM, PROVIDER)
 * ---------------------------------------------------------------------
 *
 *   In-flight means status is `submitted`, `viewed`, or
 *   `shortlisted`. Terminal statuses do not participate. Implemented
 *   as a PARTIAL UNIQUE index (`partialFilterExpression`), not plain
 *   unique, not sparse. See codebase Lessons #5 / #57.
 *
 * ---------------------------------------------------------------------
 * MODERATION
 * ---------------------------------------------------------------------
 *
 *   `message` and the free-form string arrays (`inclusions`,
 *   `exclusions`) are expected to have passed the Phase 6 moderation
 *   pipeline BEFORE the service calls `insert`. This model stores
 *   whatever string it is given; the service is the gate.
 *
 * ---------------------------------------------------------------------
 * MONEY
 * ---------------------------------------------------------------------
 *
 *   `amount` uses the shared `moneySchema`. Integer minor units + ISO
 *   currency code. The service layer enforces the currency match.
 *
 * ---------------------------------------------------------------------
 * TIMESTAMPS VS CONTRACT NAMES
 * ---------------------------------------------------------------------
 *
 *   Contract        Storage
 *   ---------------------------------------
 *   createdAt       <- Mongoose auto (timestamps: true)
 *   updatedAt       <- Mongoose auto
 *   viewedAt        <- explicit Date | null
 *   acceptedAt      <- explicit Date | null
 *   rejectedAt      <- explicit Date | null
 *
 *   Storage adds `withdrawnAt: Date | null` - NOT on the wire
 *   contract, but the state machine needs to record when a provider
 *   retracted. `expiredAt` is deliberately NOT a field; expiry is
 *   computed from `status` + `updatedAt`.
 *
 * ESM import note:
 *   `Types` is imported as a value because this file calls
 *   `Schema.Types.ObjectId` at runtime. Access `models` via the
 *   default mongoose import.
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
  DurationUnit,
  QuotationStatus,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Enumerations
// -----------------------------------------------------------------------------

/**
 * The seven quotation lifecycle states. Mirrors `QuotationStatus` from
 * the contract; the `satisfies` guard makes drift a compile error.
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
 * unique constraint. Must be an explicit list rather than a `$nin`
 * filter - MongoDB's `partialFilterExpression` supports `$in` but not
 * `$nin`.
 */
const IN_FLIGHT_QUOTATION_STATUSES = [
  'submitted',
  'viewed',
  'shortlisted',
] as const satisfies readonly QuotationStatus[];

/**
 * The four units a provider can express a duration in.
 *
 * Declared LOCALLY rather than imported from `@businessplus/shared-types`.
 * See "DURATION_UNITS - LOCAL CONSTANT" in the file header for the
 * full reasoning.
 *
 * The `satisfies readonly DurationUnit[]` guard ties this array to the
 * shared type: adding a unit to `DurationUnit` without updating this
 * list fails `npm run typecheck`. Same guarantee, no cross-package
 * runtime resolution.
 */
const DURATION_UNITS = [
  'hours',
  'days',
  'weeks',
  'months',
] as const satisfies readonly DurationUnit[];

/**
 * Upper bound on `estimatedDuration.value` regardless of unit. Coarse
 * safety net against pathological input; the authoritative per-unit
 * cap lives in the controller's Zod schema.
 */
const ESTIMATED_DURATION_VALUE_MAX = 365;

// -----------------------------------------------------------------------------
// Sub-schema: QuotationProviderSnapshot
// -----------------------------------------------------------------------------

export interface QuotationProviderSnapshotSubdoc {
  readonly providerId: Types.ObjectId;
  readonly businessName: string;
  readonly avatarPublicId: string | null;
  readonly rating: number;
  readonly reviewCount: number;
  readonly completedJobCount: number;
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

// -----------------------------------------------------------------------------
// Sub-schema: EstimatedDuration
// -----------------------------------------------------------------------------

export interface EstimatedDurationSubdoc {
  /**
   * Positive integer magnitude in the given `unit`. Coarse cap of 365
   * applies regardless of unit.
   */
  readonly value: number;

  /**
   * One of `hours | days | weeks | months`. Enumerated via the LOCAL
   * `DURATION_UNITS` constant above.
   */
  readonly unit: DurationUnit;
}

const estimatedDurationSchema = new Schema<EstimatedDurationSubdoc>(
  {
    value: {
      type: Number,
      required: [true, 'estimatedDuration.value is required'],
      min: [1, 'estimatedDuration.value must be >= 1'],
      max: [
        ESTIMATED_DURATION_VALUE_MAX,
        `estimatedDuration.value must be <= ${ESTIMATED_DURATION_VALUE_MAX}`,
      ],
      validate: {
        validator: (v: number): boolean => Number.isInteger(v),
        message: 'estimatedDuration.value must be an integer',
      },
    },
    unit: {
      type: String,
      required: [true, 'estimatedDuration.unit is required'],
      enum: {
        values: [...DURATION_UNITS],
        message: 'estimatedDuration.unit must be one of: {VALUES}',
      },
    },
  },
  { _id: false },
);

// -----------------------------------------------------------------------------
// Document interface
// -----------------------------------------------------------------------------

export interface QuotationSchema {
  _id: Types.ObjectId;
  quoteRequestId: Types.ObjectId;
  itemId: Types.ObjectId;
  customerId: Types.ObjectId;
  refNumber: string;
  providerId: Types.ObjectId;
  provider: QuotationProviderSnapshotSubdoc;
  amount: MoneySubdoc;
  message: string;
  attachmentPublicIds: string[];
  estimatedDuration: EstimatedDurationSubdoc | null;
  proposedStartDate: Date | null;
  inclusions: string[];
  exclusions: string[];
  validUntil: Date;
  status: QuotationStatus;
  isBestValue: boolean;
  viewedAt: Date | null;
  acceptedAt: Date | null;
  rejectedAt: Date | null;
  withdrawnAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type QuotationDocument = HydratedDocument<QuotationSchema>;
export type QuotationModel = Model<QuotationSchema>;

// -----------------------------------------------------------------------------
// Schema definition
// -----------------------------------------------------------------------------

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
    estimatedDuration: {
      type: estimatedDurationSchema,
      default: null,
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

// -----------------------------------------------------------------------------
// Indexes
// -----------------------------------------------------------------------------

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

quotationSchema.index(
  { quoteRequestId: 1, itemId: 1, createdAt: -1 },
  { name: 'qr_item_recent' },
);

quotationSchema.index(
  { providerId: 1, createdAt: -1 },
  { name: 'provider_recent' },
);

quotationSchema.index(
  { customerId: 1, status: 1, createdAt: -1 },
  { name: 'customer_status_recent' },
);

quotationSchema.index(
  { status: 1, validUntil: 1 },
  { name: 'status_valid_until' },
);

// -----------------------------------------------------------------------------
// Model export
// -----------------------------------------------------------------------------

export const Quotation: QuotationModel =
  (mongoose.models.Quotation as QuotationModel | undefined) ??
  model<QuotationSchema>('Quotation', quotationSchema);