/**
 * @businessplus/api -- admin-service repository
 *
 * Pure data-access layer for the admin Service CRUD surface, plus the
 * ServiceArea and cross-collection read helpers the Service lifecycle
 * needs.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE TOUCHES
 * ---------------------------------------------------------------------
 *
 *   Two collections are the FEATURE collections: `services` (the
 *   primary resource) and `service_areas` (its subordinate join).
 *
 *   Two collections are DENORMALIZATION SOURCES: `categories` (for
 *   the `categoryName` / `categorySlug` on the summary) and `cities`
 *   (for the create-time fan-out target list). The repository is the
 *   ONE layer allowed to reach into those — the service layer
 *   consumes only this file's exports.
 *
 *   Repository is not a synonym for "one collection". It is the
 *   boundary that owns every read and write the feature needs,
 *   including the batch joins that make a list endpoint non-N+1.
 *   The service layer above does not know or care that
 *   `categoryName` comes from a separate collection; it just calls
 *   `findCategoryMetaByIds(ids)` and gets a Map.
 *
 * ---------------------------------------------------------------------
 * THE BATCH HELPERS -- WHY THEY EXIST
 * ---------------------------------------------------------------------
 *
 *   The service layer's `listServices()` needs, for every row:
 *     - category name + slug (from `categories`)
 *     - total and paused ServiceArea counts (from `service_areas`)
 *
 *   The naive shape is a per-row query for each — an N+1 pattern
 *   that costs 2N round-trips for a list of N services.
 *
 *   `findCategoryMetaByIds` and `countServiceAreasByServiceIds` are
 *   the batch replacements: ONE `$in` find and ONE `$group`
 *   aggregation per list call, each returning a `Map` the service
 *   layer indexes by id in O(1). Same pattern as
 *   `countServicesByCategoryIds` in `admin-category.repository.ts`.
 *
 *   A previous revision of this file shipped WITHOUT these two
 *   helpers. The service layer would have had to either inline the
 *   queries (breaking the "service never touches models" layering)
 *   or do N+1 (breaking the "list endpoints are single-round-trip"
 *   rule). Adding the helpers to the repository is the correct fix;
 *   the service layer stays thin.
 *
 * ---------------------------------------------------------------------
 * WHY ServiceArea HELPERS LIVE HERE, NOT IN A SEPARATE REPOSITORY
 * ---------------------------------------------------------------------
 *
 *   `ServiceArea` is a subordinate join collection. Its only reason
 *   to exist is a Service. Splitting its four Service-lifecycle
 *   helpers into a hypothetical `admin-service-area.repository.ts`
 *   today would create a file with four functions and one caller
 *   (the service layer, itself part of this slice). That is a file
 *   existing for taxonomic reasons only.
 *
 *   The PURE ServiceArea CRUD endpoints (toggle `isPaused`) are a
 *   SEPARATE SLICE. When they land, the repository splits and these
 *   helpers move or stay based on whether they have a second caller.
 *   Two uses are a coincidence; three are a pattern. Until then, do
 *   not split.
 *
 * ---------------------------------------------------------------------
 * THE CREATE-TIME FAN-OUT -- WHY IT MATCHES seed-catalog.ts
 * ---------------------------------------------------------------------
 *
 *   `seed-catalog.ts` fans out one ServiceArea row per service × per
 *   active city, with `$setOnInsert { isPaused: false }`. The admin
 *   create path does the SAME thing with the same default: a
 *   newly-created service is assumed available everywhere the
 *   platform operates. Hiding it in a specific city is an opt-out
 *   action (a pause), not an opt-in action (a pick).
 *
 *   `listActiveCityIds()` reads `cities`, not `city_catalog`. The
 *   catalog is the ~34,000-row candidate pool; `cities` is the
 *   much smaller set of markets the platform actually operates in.
 *   The fan-out targets `cities`.
 *
 *   The insert uses ONE `insertMany`, not a loop. The unique
 *   compound index on `(serviceId, cityId)` is the correctness
 *   guarantee against concurrent duplicates; `ordered: false` lets
 *   the batch complete past any individual duplicate-key error.
 *
 * ---------------------------------------------------------------------
 * THE DELETE-TIME CASCADE -- NO `SERVICE_IN_USE` EQUIVALENT
 * ---------------------------------------------------------------------
 *
 *   The category slice blocks delete with `CATEGORY_IN_USE` when any
 *   service still references the category. That is the correct
 *   posture for a taxonomy parent.
 *
 *   Services are the OTHER side: a ServiceArea row has no meaning
 *   without its service. Deleting a service MUST cascade its
 *   ServiceArea rows, or those rows become orphans that surface as
 *   stale availability data on city-scoped reads.
 *
 *   ORDER MATTERS: cascade first, delete service second. If the
 *   service delete fails, the service still exists and the fan-out
 *   can re-create its rows on retry. The reverse order would leave
 *   a window where the Service is gone but its ServiceArea rows
 *   persist.
 *
 *   DOWNSTREAM REFERENCES: a `QuoteRequestItem` snapshots the
 *   service at submission time; a `CartItem` does the same.
 *   Snapshots are DESIGNED to survive deletion of their source.
 *   Whether those collections also hold a hard `ObjectId` ref is a
 *   follow-up — if the check becomes necessary, it lands here as a
 *   new count query plus a new `SERVICE_IN_USE` domain error.
 *
 * ---------------------------------------------------------------------
 * READONLY vs MUTABLE WRITE SHAPES
 * ---------------------------------------------------------------------
 *
 *   Same discipline as `admin-category.repository.ts`.
 *   `CreateServiceData` fields are `readonly` — the service builds
 *   the object once. `UpdateServiceData` fields are MUTABLE — the
 *   service builds the patch incrementally with conditional
 *   assignments, so `readonly` on any of them would produce a TS2540.
 *   See Lesson #440.
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose
 *   import inside the model files; this file only consumes the named
 *   model exports.
 */

import { Types } from 'mongoose';

import { Category } from '../../shared/models/Category.model';
import { City } from '../../shared/models/City.model';
import { Service, type ServiceDocument } from '../../shared/models/Service.model';
import {
  ServiceArea,
  type ServiceAreaDocument,
} from '../../shared/models/ServiceArea.model';

import type { CurrencyCode } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Input shapes
// -----------------------------------------------------------------------------

/**
 * The `startingPrice` sub-document. A nullable "starting from" hint
 * shown as a badge on service cards. `null` means no badge --
 * a valid state, not a broken one.
 *
 * `amountMinor` is INTEGER MINOR UNITS (fils, paisa, cents). The wire
 * layer accepts major units and converts; this repository layer
 * receives minor and passes them through. See §6.6 of the master
 * handoff for the money-as-minor-units rule.
 */
export interface ServiceStartingPrice {
  readonly amountMinor: number;
  readonly currency: CurrencyCode;
}

/**
 * Everything needed to create a new service. Fields are `readonly` --
 * the service builds this once and passes it to `new Service(...)`
 * via `createService`.
 *
 * `categoryId` is a STRING here, not `Types.ObjectId`. Mongoose casts
 * a valid 24-hex string to ObjectId automatically; the controller's
 * Zod schema prevents a malformed string from reaching this layer.
 *
 * `formSchema` is typed `unknown` because the model stores it as
 * `Mixed`. The service layer casts at the wire boundary on read.
 */
export interface CreateServiceData {
  readonly categoryId: string;
  readonly name: string;
  readonly slug: string;
  readonly shortDescription: string;
  readonly description: string;
  readonly startingPrice: ServiceStartingPrice | null;
  readonly extraStartingPrices: readonly ServiceStartingPrice[];
  readonly formSchema: unknown;
  readonly mediaPublicIds: readonly string[];
  readonly metaTitle: string | null;
  readonly metaDescription: string | null;
  readonly isActive: boolean;
  readonly order: number;
}

/**
 * Partial update shape for an existing service.
 *
 * FIELDS ARE MUTABLE, DELIBERATELY. The service builds this
 * incrementally:
 *
 *   const patch: UpdateServiceData = {};
 *   if (input.name !== undefined) patch.name = input.name;
 *   ...
 *
 * Every field is conditionally assigned, so `readonly` on any of
 * them produces a TS2540 at the assignment site. See Lesson #440.
 *
 * `categoryId` is mutable — a service CAN move between categories.
 * `slug` is mutable — same discipline as category slug.
 */
export interface UpdateServiceData {
  categoryId?: string;
  name?: string;
  slug?: string;
  shortDescription?: string;
  description?: string;
  startingPrice?: ServiceStartingPrice | null;
  extraStartingPrices?: ServiceStartingPrice[];
  formSchema?: unknown;
  mediaPublicIds?: string[];
  metaTitle?: string | null;
  metaDescription?: string | null;
  isActive?: boolean;
  order?: number;
}

/**
 * Denormalized meta for one category, keyed in the batch Map
 * returned by `findCategoryMetaByIds`. Only the two fields the
 * summary needs.
 */
export interface CategoryMeta {
  readonly name: string;
  readonly slug: string;
}

/**
 * Denormalized ServiceArea counts for one service, keyed in the
 * batch Map returned by `countServiceAreasByServiceIds`.
 *
 * `total` is every row (paused or not). `paused` is the subset with
 * `isPaused: true`. The summary renders "N cities" or "N cities (M
 * paused)" from these two numbers.
 */
export interface ServiceAreaCounts {
  readonly total: number;
  readonly paused: number;
}

// -----------------------------------------------------------------------------
// Reads -- Service
// -----------------------------------------------------------------------------

/**
 * All services, ordered by editorial `order` ascending, then `name`
 * ascending as a stable tiebreaker.
 *
 * Not paginated. Services are bounded by the taxonomy (dozens, not
 * thousands). If the catalog grows past a screenful, pagination lands
 * here first as query parameters, then in the controller and the web
 * fetcher together.
 *
 * No `isActive` filter — the admin surface shows hidden services so
 * the operator can un-hide them.
 */
export async function listServices(): Promise<readonly ServiceDocument[]> {
  return Service.find().sort({ order: 1, name: 1 }).exec();
}

/**
 * Find one service by its ObjectId. Returns `null` on no match — the
 * service layer translates that into `SERVICE_NOT_FOUND`.
 *
 * Invalid ObjectId strings are rejected by the controller's Zod
 * param schema BEFORE this layer runs.
 */
export async function findServiceById(id: string): Promise<ServiceDocument | null> {
  return Service.findById(id).exec();
}

/**
 * Find one service by slug. Used by the service layer for the
 * `SERVICE_SLUG_CONFLICT` pre-check on both create and update. Slug
 * uniqueness is GLOBAL — see the Service model's `slug_unique` index.
 */
export async function findServiceBySlug(slug: string): Promise<ServiceDocument | null> {
  return Service.findOne({ slug }).exec();
}

/**
 * Count services referencing a given category. NOT USED BY THIS
 * SLICE — it lives here because the CATEGORY service needs it for
 * the `CATEGORY_IN_USE` delete guard, and this is the file that owns
 * the `services` collection. `admin-category.service.ts` imports it
 * directly.
 */
export async function countServicesByCategoryIdForAdmin(
  categoryId: string,
): Promise<number> {
  return Service.countDocuments({ categoryId }).exec();
}

// -----------------------------------------------------------------------------
// Reads -- batch denormalization
// -----------------------------------------------------------------------------

/**
 * Batch-lookup category meta by a list of category ids. Returns a
 * `Map<categoryIdString, CategoryMeta>` — the service layer uses it
 * to denormalize `categoryName` / `categorySlug` on each summary row
 * without an N+1 fan-out.
 *
 * Categories NOT in the Map mean the row is orphaned (a category was
 * deleted while a service still references it — a state the category
 * `CATEGORY_IN_USE` guard is designed to make impossible, but the
 * lookup handles it defensively). The caller renders a fallback.
 *
 * Empty input returns an empty Map without issuing a query.
 */
export async function findCategoryMetaByIds(
  categoryIds: readonly string[],
): Promise<Map<string, CategoryMeta>> {
  if (categoryIds.length === 0) {
    return new Map();
  }

  const objectIds = categoryIds
    .filter((id) => Types.ObjectId.isValid(id))
    .map((id) => new Types.ObjectId(id));

  if (objectIds.length === 0) {
    return new Map();
  }

  interface CategoryRow {
    readonly _id: Types.ObjectId;
    readonly name: string;
    readonly slug: string;
  }

  const rows = await Category.find({ _id: { $in: objectIds } })
    .select('_id name slug')
    .lean<CategoryRow[]>()
    .exec();

  const result = new Map<string, CategoryMeta>();
  for (const row of rows) {
    result.set(row._id.toHexString(), { name: row.name, slug: row.slug });
  }
  return result;
}

/**
 * Batch-count ServiceArea rows per service, split into total and
 * paused. Returns a `Map<serviceIdString, ServiceAreaCounts>`.
 *
 * ONE `$group` aggregation regardless of how many services are asked
 * for. The `$cond` inside `$sum` computes the paused count without a
 * second pass.
 *
 * Services with ZERO rows are NOT present in the Map — the caller
 * treats a missing key as `{ total: 0, paused: 0 }`. That case is
 * reachable (a service created when no cities were active).
 */
export async function countServiceAreasByServiceIds(
  serviceIds: readonly string[],
): Promise<Map<string, ServiceAreaCounts>> {
  if (serviceIds.length === 0) {
    return new Map();
  }

  const objectIds = serviceIds
    .filter((id) => Types.ObjectId.isValid(id))
    .map((id) => new Types.ObjectId(id));

  if (objectIds.length === 0) {
    return new Map();
  }

  interface GroupRow {
    readonly _id: Types.ObjectId;
    readonly total: number;
    readonly paused: number;
  }

  const rows = await ServiceArea.aggregate<GroupRow>([
    { $match: { serviceId: { $in: objectIds } } },
    {
      $group: {
        _id: '$serviceId',
        total: { $sum: 1 },
        paused: { $sum: { $cond: ['$isPaused', 1, 0] } },
      },
    },
  ]).exec();

  const result = new Map<string, ServiceAreaCounts>();
  for (const row of rows) {
    result.set(row._id.toHexString(), {
      total: row.total,
      paused: row.paused,
    });
  }
  return result;
}

// -----------------------------------------------------------------------------
// Reads -- ServiceArea (Service-lifecycle helpers)
// -----------------------------------------------------------------------------

/**
 * Every active city's ObjectId, as a plain array. Used by the create
 * flow to fan out ServiceArea rows across the current market set.
 */
export async function listActiveCityIds(): Promise<readonly Types.ObjectId[]> {
  const docs = await City.find({ isActive: true })
    .select('_id')
    .lean<{ _id: Types.ObjectId }[]>()
    .exec();

  return docs.map((d) => d._id);
}

/**
 * Every ServiceArea row for ONE service, ordered by `cityId`
 * ascending. Used by the DETAIL-page summary. The LIST endpoint uses
 * the batch variant above, not this — see the file header
 * "THE BATCH HELPERS".
 *
 * The ServiceArea toggle grid (a later slice) will need city NAMES,
 * which means a join; that join belongs in that slice's repository,
 * not here.
 */
export async function listServiceAreas(
  serviceId: string,
): Promise<readonly ServiceAreaDocument[]> {
  return ServiceArea.find({ serviceId }).sort({ cityId: 1 }).exec();
}

// -----------------------------------------------------------------------------
// Writes -- Service
// -----------------------------------------------------------------------------

/**
 * Insert a new service. Returns the saved document.
 *
 * The unique index on `slug` rejects a duplicate at save time with
 * E11000. The service layer is expected to have called
 * `findServiceBySlug` first and thrown `SERVICE_SLUG_CONFLICT` on a
 * hit — the index is the last line of defense against a concurrent
 * insert racing the pre-check.
 *
 * Does NOT create ServiceArea rows — the fan-out is a SEPARATE call
 * the service layer makes after this returns. Keeping the two
 * primitives separate lets the service layer decide the order and
 * handle a partial failure without a multi-document transaction.
 */
export async function createService(data: CreateServiceData): Promise<ServiceDocument> {
  const doc = new Service(data);
  return doc.save();
}

/**
 * Apply a partial update. Returns the updated document, or `null` if
 * no service matched the id.
 *
 * `runValidators: true` is required — Mongoose skips the schema's
 * `minlength` / `maxlength` / `required` checks on update paths by
 * default.
 *
 * An empty patch (`{}`) is legal: `{ $set: {} }` is a no-op update
 * that still returns the current document. The service layer decides
 * whether an empty patch should be short-circuited before the call.
 */
export async function updateServiceById(
  id: string,
  patch: UpdateServiceData,
): Promise<ServiceDocument | null> {
  return Service.findByIdAndUpdate(
    id,
    { $set: patch },
    { returnDocument: 'after', runValidators: true },
  ).exec();
}

/**
 * Hard-delete a service. Returns `true` when a document was removed,
 * `false` when the id matched nothing.
 *
 * Callers MUST cascade ServiceArea rows BEFORE calling this — see
 * "THE DELETE-TIME CASCADE" in the file header for why the ordering
 * matters.
 */
export async function deleteServiceById(id: string): Promise<boolean> {
  const result = await Service.deleteOne({ _id: id }).exec();
  return result.deletedCount === 1;
}

// -----------------------------------------------------------------------------
// Writes -- ServiceArea (Service-lifecycle helpers)
// -----------------------------------------------------------------------------

/**
 * Bulk-insert ServiceArea rows for one service × N cities. All rows
 * start unpaused (`isPaused: false`) — the "hide in this city" action
 * is an explicit opt-out the operator takes later via the ServiceArea
 * toggle endpoints (a follow-up slice).
 *
 * Returns the number of rows ACTUALLY inserted. Zero on a second call
 * for the same service (the unique `(serviceId, cityId)` index
 * rejects the duplicates, `ordered: false` lets the batch complete,
 * and the return count reflects only successful inserts).
 *
 * An empty `cityIds` array is a legal no-op — returns 0 without
 * issuing a query.
 */
export async function createServiceAreaRows(
  serviceId: Types.ObjectId,
  cityIds: readonly Types.ObjectId[],
): Promise<number> {
  if (cityIds.length === 0) {
    return 0;
  }

  const now = new Date();

  const rows = cityIds.map((cityId) => ({
    serviceId,
    cityId,
    activeSince: now,
    isPaused: false,
  }));

  const inserted = await ServiceArea.insertMany(rows, { ordered: false });
  return inserted.length;
}

/**
 * Delete every ServiceArea row for one service. Returns the number
 * of rows removed.
 *
 * Called BEFORE `deleteServiceById` — see "THE DELETE-TIME CASCADE"
 * in the file header.
 */
export async function deleteServiceAreasByServiceId(
  serviceId: string,
): Promise<number> {
  const result = await ServiceArea.deleteMany({ serviceId }).exec();
  return result.deletedCount ?? 0;
}