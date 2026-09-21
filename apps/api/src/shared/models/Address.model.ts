/**
 * @businessplus/api — Address model
 *
 * Mongoose schema and model for the `addresses` collection. This is
 * user-generated data (unlike Country/City, which are seed data), so
 * every write path goes through the address service and every read
 * path must filter by `userId`.
 *
 * Coordinate storage:
 *   Same rule as City.model.ts — we store geoPoint as GeoJSON
 *   { type: 'Point', coordinates: [lng, lat] } so the 2dsphere index
 *   applies. The wire contract (shared-types/src/geo.ts) exposes a
 *   plain [lng, lat] tuple. The address service owns the conversion.
 *
 * Soft delete:
 *   DELETE /addresses/:id sets `deletedAt` instead of removing the
 *   row. This preserves referential integrity for any quote-request
 *   that was posted against the address (a job referencing a hard-
 *   deleted address would 500 on read). The repository layer adds
 *   `{ deletedAt: null }` to every find. The `deletedAt` field is
 *   NOT on the wire contract — clients see a 404 on the deleted id.
 *
 * "Exactly one default" invariant:
 *   Enforced at the database level by a partial unique index:
 *     { userId: 1 } unique where isDefault: true
 *   This makes it impossible for two concurrent requests to both
 *   flip isDefault=true without a write conflict. The service layer
 *   still runs the "clear old default, set new default" sequence for
 *   a friendly error path, but the index is the hard guarantee.
 *
 * Indexes:
 *   - { userId, deletedAt, createdAt }  -> "list my addresses" hot
 *     path, sorted newest-first.
 *   - { userId } unique partial (isDefault:true)  -> one-default
 *     invariant.
 *   - { cityId, deletedAt }             -> admin / analytics listings
 *     scoped to a city.
 *   - { geoPoint: '2dsphere' }          -> spatial queries.
 *
 * With autoIndex: false in production (see config/database.ts), the
 * .index() calls below are declarations — the indexes are built by
 * scripts/seed-geo.ts (or a dedicated migration script) via
 * Address.createIndexes(), not by the app at boot.
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose
 *   import; the named export type-checks but throws under the real
 *   ESM loader.
 */

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

// ─────────────────────────────────────────────────────────────────────────────
// Internal GeoJSON sub-shape
//
// Same storage form as City.model.ts. Kept local rather than shared so
// the two models can evolve independently — if Address ever needs a
// non-Point geometry (it won't, but), we change it here without
// touching City.
// ─────────────────────────────────────────────────────────────────────────────

export interface AddressGeoPoint {
  readonly type: 'Point';
  readonly coordinates: readonly [longitude: number, latitude: number];
}

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface AddressSchema {
  /** MongoDB primary key. Serialized to Address.id via the id virtual. */
  _id: Types.ObjectId;

  /** Owner. Only this user (and admins) can read or modify the row. */
  userId: Types.ObjectId;

  /** User-supplied label ('Home', 'Office'). Nullable by contract. */
  label: string | null;

  /** Primary address line. Minimum required to identify a location. */
  streetAddress: string;

  /** Building name. Common in UAE/Nepal, optional elsewhere. */
  buildingName: string | null;

  /** Apartment / unit / villa number. Optional. */
  aptNo: string | null;

  /** The city this address belongs to. Resolved on save, not on read. */
  cityId: Types.ObjectId;

  /**
   * Exact location of the address, stored as GeoJSON Point.
   * See file header for the storage-vs-wire contract.
   */
  geoPoint: AddressGeoPoint;

  /**
   * `true` when geoPoint was derived from the street address via
   * geocoding. `false` when we fell back to the city center because
   * geocoding failed or is disabled (Phase 6, ENABLE_OCR_SCAN flag).
   */
  geocoded: boolean;

  /**
   * Exactly-one-default flag. Enforced by a partial unique index.
   * The geo middleware reads this at step 3 of the resolution chain.
   */
  isDefault: boolean;

  /**
   * Soft-delete marker. Null = live. Non-null = hidden from all reads.
   * NOT exposed on the wire — a soft-deleted address returns 404.
   */
  deletedAt: Date | null;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type AddressDocument = HydratedDocument<AddressSchema>;
export type AddressModel = Model<AddressSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Sub-schema: GeoJSON Point
// ─────────────────────────────────────────────────────────────────────────────

const addressGeoPointSchema = new Schema<AddressGeoPoint>(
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
        validator: (v: readonly number[]): boolean => v.length === 2,
        message: 'geoPoint.coordinates must be exactly [longitude, latitude]',
      },
    },
  },
  { _id: false },
);

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const addressSchema = new Schema<AddressSchema>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'userId is required'],
    },
    label: {
      type: String,
      default: null,
      trim: true,
      maxlength: [60, 'label must be at most 60 characters'],
    },
    streetAddress: {
      type: String,
      required: [true, 'streetAddress is required'],
      trim: true,
      minlength: [1, 'streetAddress cannot be empty'],
      maxlength: [240, 'streetAddress must be at most 240 characters'],
    },
    buildingName: {
      type: String,
      default: null,
      trim: true,
      maxlength: [120, 'buildingName must be at most 120 characters'],
    },
    aptNo: {
      type: String,
      default: null,
      trim: true,
      maxlength: [40, 'aptNo must be at most 40 characters'],
    },
    cityId: {
      type: Schema.Types.ObjectId,
      ref: 'City',
      required: [true, 'cityId is required'],
    },
    geoPoint: {
      type: addressGeoPointSchema,
      required: [true, 'geoPoint is required'],
    },
    geocoded: {
      type: Boolean,
      required: true,
      default: false,
    },
    isDefault: {
      type: Boolean,
      required: true,
      default: false,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'addresses',
    toJSON: {
      virtuals: true,
      transform: (_doc, ret) => {
        const r = ret as Record<string, unknown>;
        // Internal-only fields never leave the process.
        delete r.deletedAt;
        return r;
      },
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

addressSchema.index(
  { userId: 1, deletedAt: 1, createdAt: -1 },
  { name: 'user_live_recent' },
);

// Exactly-one-default invariant. Partial unique index means only rows
// with isDefault:true are included, so a user can have at most one
// default address. Matches Section 7 lesson #5 (partialFilterExpression
// instead of sparse on defaulted fields).
addressSchema.index(
  { userId: 1 },
  {
    unique: true,
    name: 'user_default_unique',
    partialFilterExpression: { isDefault: true },
  },
);

addressSchema.index(
  { cityId: 1, deletedAt: 1 },
  { name: 'city_live' },
);

addressSchema.index({ geoPoint: '2dsphere' }, { name: 'geo_2dsphere' });

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const Address: AddressModel =
  (mongoose.models.Address as AddressModel | undefined) ??
  model<AddressSchema>('Address', addressSchema);