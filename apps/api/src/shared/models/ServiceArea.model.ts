/**
 * @businessplus/api — ServiceArea model
 *
 * Mongoose schema and model for the `service_areas` collection. This is
 * the join collection that answers ONE question: "is service X available
 * in city Y, and since when?"
 *
 * WHY A JOIN COLLECTION (not an array on Service, not a cityId on Service)
 *
 *   Three candidate designs were considered for "service available in N
 *   cities":
 *
 *     A) `Service.cityIds: ObjectId[]` — embedded array on the service.
 *     B) `Service.cityId: ObjectId` — one Service document per city.
 *     C) `ServiceArea { serviceId, cityId, ... }` — a separate collection.
 *
 *   We chose (C) because:
 *     - (A) works for "which cities have service X" but not "which
 *       services are in Dubai" without an unindexed reverse scan across
 *       every Service document. At our scale that is fine; at 10K
 *       services × 4 cities it is a collection scan on every catalog
 *       page load. The join collection gives us a real index on cityId.
 *     - (B) forces every description edit to be replicated N times —
 *       guaranteed drift across cities, and a Service update becomes a
 *       multi-document transaction.
 *     - (C) keeps Service as the single source of truth and turns
 *       city-scoping into a cheap indexed lookup. This mirrors how
 *       real marketplaces (Airbnb, Etsy) model availability joins.
 *
 * THE "ABSENCE MEANS UNAVAILABLE" CONTRACT
 *
 *   A document exists in this collection ONLY when the service IS
 *   available in that city. There is no boolean `isAvailable` to toggle
 *   — availability IS the document's existence. The `isPaused` flag
 *   exists for the soft case ("temporarily hide this service in Dubai
 *   but keep the activeSince history"), not to represent the base state.
 *
 *   This is a deliberate choice: a `{ serviceId, cityId, isAvailable }`
 *   schema would make "query all Dubai services" filter on two fields
 *   (cityId + isAvailable) and leave tombstone rows for every deactivated
 *   pair. The simpler invariant — presence = active, `isPaused: true` =
 *   temporarily hidden — is easier to reason about and easier to audit.
 *
 * UNIQUENESS
 *
 *   `{ serviceId, cityId }` is unique. A service cannot be "available
 *   in Dubai" twice — that would double its results in every listing
 *   query and corrupt any future per-city analytics ("how many services
 *   are in Dubai?" would count duplicates). The unique index makes this
 *   impossible at the database level, not by application convention.
 *
 * Indexes:
 *   - { serviceId, cityId } -> unique. Prevents duplicate availability
 *                              rows; also serves "which cities is this
 *                              service in?".
 *   - { cityId, isPaused }  -> the hot path: "list unpaused services in
 *                              this city". Prefix `{ cityId }` alone is
 *                              covered by the compound index, so no
 *                              separate single-field index is needed.
 *
 * With autoIndex: false in production, indexes are built by
 * scripts/seed-catalog.ts via ServiceArea.createIndexes().
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose import.
 */

import mongoose, {
  model,
  Schema,
  type HydratedDocument,
  type Model,
  type Types,
} from 'mongoose';

// ─────────────────────────────────────────────────────────────────────────────
// Document interface
// ─────────────────────────────────────────────────────────────────────────────

export interface ServiceAreaSchema {
  /** MongoDB primary key. Serialized to ServiceArea.id via the id virtual. */
  _id: Types.ObjectId;

  /** The service being made available. */
  serviceId: Types.ObjectId;

  /** The city in which the service is available. */
  cityId: Types.ObjectId;

  /**
   * When the service started being offered in this city.
   *
   * Defaults to the document's creation time. Kept explicit (rather than
   * relying on `createdAt`) because:
   *   1. A future data migration might backdate this for historic
   *      services without touching `createdAt`, which should reflect
   *      when the ROW was written, not when the AVAILABILITY began.
   *   2. "New in your area" promotions and rollout analytics read this
   *      field directly — it deserves to be a first-class value, not a
   *      derived alias for an infrastructure timestamp.
   */
  activeSince: Date;

  /**
   * Temporarily hides the service in this city without losing the
   * activeSince history. Paused services are excluded from listings
   * and search. Unpausing is a single-field update with no data loss.
   */
  isPaused: boolean;

  /** Auto-populated by Mongoose `timestamps: true`. */
  createdAt: Date;

  /** Auto-populated by Mongoose `timestamps: true`. */
  updatedAt: Date;
}

export type ServiceAreaDocument = HydratedDocument<ServiceAreaSchema>;
export type ServiceAreaModel = Model<ServiceAreaSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema definition
// ─────────────────────────────────────────────────────────────────────────────

const serviceAreaSchema = new Schema<ServiceAreaSchema>(
  {
    serviceId: {
      type: Schema.Types.ObjectId,
      ref: 'Service',
      required: [true, 'serviceId is required'],
    },
    cityId: {
      type: Schema.Types.ObjectId,
      ref: 'City',
      required: [true, 'cityId is required'],
    },
    activeSince: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
    isPaused: {
      type: Boolean,
      required: true,
      default: false,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'service_areas',
    toJSON: {
      virtuals: true,
    },
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Indexes
// ─────────────────────────────────────────────────────────────────────────────

// A service can be available in a given city exactly once. This is the
// database-level guarantee against duplicate-availability bugs, not just
// an application convention.
serviceAreaSchema.index(
  { serviceId: 1, cityId: 1 },
  { unique: true, name: 'service_city_unique' },
);

// Hot path: "list services available in Dubai". The compound index
// covers queries that filter by cityId alone, so no separate `{ cityId }`
// index is required.
serviceAreaSchema.index({ cityId: 1, isPaused: 1 }, { name: 'city_paused' });

// ─────────────────────────────────────────────────────────────────────────────
// Model export
//
// Re-registration guard against OverwriteModelError on Vercel warm
// invocations. See User.model.ts for the pattern rationale.
// ─────────────────────────────────────────────────────────────────────────────

export const ServiceArea: ServiceAreaModel =
  (mongoose.models.ServiceArea as ServiceAreaModel | undefined) ??
  model<ServiceAreaSchema>('ServiceArea', serviceAreaSchema);