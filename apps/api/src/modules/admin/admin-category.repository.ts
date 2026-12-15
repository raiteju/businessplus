/**
 * @businessplus/api -- admin-category repository
 *
 * Pure data-access layer for the admin Category CRUD surface. No
 * validation, no domain errors, no wire mapping -- those concerns
 * belong to `admin-category.service.ts`. Every function here either
 * reads or writes the `categories` collection and returns documents
 * or primitives.
 *
 * WHY HYDRATED DOCUMENTS, NOT LEAN
 *
 *   The categories collection is single-digit in size (3 seeded today,
 *   realistically under ~50 forever). The lean-vs-hydrated performance
 *   trade-off that matters for media/assets/logs is noise here. Hydrated
 *   documents give us the `.id` string virtual for free, which the
 *   service uses when mapping to the wire shape. Returning lean would
 *   force every call site to stringify `_id` by hand.
 *
 * NO PAGINATION -- CATEGORIES ARE SMALL ENOUGH TO RETURN IN FULL
 *
 *   Categories are a taxonomy, not a queue. Three to fifty rows
 *   forever. There is no "page 2 of categories" workflow an operator
 *   needs. `listCategories` returns the full set sorted by editorial
 *   `order` (then `name` as a stable tiebreaker) -- the same ordering
 *   the customer-facing catalog uses.
 *
 *   NOTE: earlier revisions of this file claimed categories "match the
 *   Countries / Cities / Pricing slices" on pagination. That claim was
 *   imprecise -- Countries and Cities ARE paginated; they are just
 *   small enough today that the pagination rarely shows more than one
 *   page. The honest framing is that categories skip pagination
 *   because the collection is genuinely bounded, not because the
 *   sibling slices do the same thing. If the taxonomy ever grows
 *   past a screenful, the pagination work happens on this file first
 *   (query params, skip/limit) and then on the controller and the web
 *   fetcher.
 *
 * SERVICE-COUNT READS -- TWO FUNCTIONS, TWO SHAPES
 *
 *   `countServicesByCategoryId` (singular) -- used by the DETAIL
 *   endpoint: one category, one count query on the `categoryId` index.
 *
 *   `countServicesByCategoryIds` (plural) -- used by the LIST endpoint:
 *   ONE `$group` aggregation across the `services` collection, returned
 *   as a `Map<categoryIdString, count>`. Computing this as N parallel
 *   `countDocuments` calls would be O(N) round-trips for a value the DB
 *   can produce in one pass. The aggregation is the correct primitive.
 *
 *   Why not denormalize the count onto the Category document? Because
 *   a denormalized count is a write-time consistency burden (every
 *   service create/delete must update the parent), and `services` is
 *   a collection where that maintenance is easy to forget. The count
 *   is cheap to compute on ~50 categories; keep it read-time.
 *
 * READONLY vs MUTABLE WRITE SHAPES -- THE LESSON APPARENTLY LEARNED
 * TWICE
 *
 *   `CreateCategoryData` fields are `readonly`. The service builds the
 *   object once as a fresh literal and passes it to `new Category(...)`
 *   -- it is never mutated after construction. `readonly` is the
 *   correct, honest shape for that contract.
 *
 *   `UpdateCategoryData` fields are NOT `readonly`. The service builds
 *   this shape incrementally:
 *
 *     const patch: UpdateCategoryData = {};
 *     if (input.name !== undefined) patch.name = input.name;
 *     ...
 *
 *   Every field is assigned conditionally, which means every field
 *   MUST be a mutable property. A previous revision declared all eight
 *   fields `readonly` -- the exact failure mode Lesson #440 warns
 *   about, arrived at by accident because "explicit interface" was
 *   confused with "correct write shape". The header even cited the
 *   lesson in prose and then contradicted it in code.
 *
 *   The rule, stated once more so it stops being reintroduced:
 *   TYPESCRIPT'S `readonly` IS NOT DECORATIVE. It is a compile-time
 *   prohibition. A write shape MUST have mutable fields wherever the
 *   caller assigns. Marking those fields `readonly` produces eight
 *   TS2540 errors at the first assignment site.
 *
 * NO ACTOR ID ANYWHERE
 *
 *   Contrast with `admin-media.repository.ts` / `admin-moderation.*`,
 *   whose mutations accept (and currently ignore) an `_actorUserId`
 *   reserved for a future audit trail. Category mutations do NOT carry
 *   that reservation: no audit-actor field is planned on the Category
 *   document, and inventing one now would create a signature the
 *   service has to thread through for no consumer. If a future slice
 *   adds an audit row, it will be a new field on a new collection, not
 *   a field on `categories`.
 *
 * ESM import note:
 *   See User.model.ts. Access `models` via the default mongoose import
 *   inside the model files; this file only consumes the named model
 *   exports.
 */

import { Types } from 'mongoose';

import { Category, type CategoryDocument } from '../../shared/models/Category.model';
import { Service } from '../../shared/models/Service.model';

// -----------------------------------------------------------------------------
// Input shapes
//
// Two shapes, two mutability contracts -- see the file header section
// "READONLY vs MUTABLE WRITE SHAPES" for why the distinction is real
// and not a stylistic choice.
// -----------------------------------------------------------------------------

/**
 * Everything needed to create a new category. Mirrors the required
 * fields on the Category schema plus the two nullable SEO overrides.
 *
 * Fields are `readonly`: the service constructs this shape once as a
 * fresh literal and hands it to `new Category(data)`. It is never
 * mutated after construction.
 *
 * `isActive` is explicit (not defaulted here) so the service can decide
 * whether a new category starts hidden (draft) or live. The schema's own
 * default is `true`; the repository lets the caller override it.
 */
export interface CreateCategoryData {
  readonly name: string;
  readonly slug: string;
  readonly description: string;
  readonly icon: string;
  readonly order: number;
  readonly isActive: boolean;
  readonly metaTitle: string | null;
  readonly metaDescription: string | null;
}

/**
 * Partial update shape for an existing category.
 *
 * FIELDS ARE MUTABLE, DELIBERATELY. The service builds this shape
 * incrementally -- `patch.name = input.name` inside an
 * `if (input.name !== undefined)` guard, repeated eight times. Each
 * field is conditionally assigned, so `readonly` on any of them
 * produces a TS2540 at the assignment site. See the file header
 * section "READONLY vs MUTABLE WRITE SHAPES" for the full reasoning.
 *
 * `slug` is included because a category slug CAN change (unlike
 * Country code / City countryId, which are immutable). The service
 * is responsible for re-checking slug uniqueness against every OTHER
 * category before calling this -- the unique index will also reject
 * a collision, but the service should surface `CATEGORY_SLUG_CONFLICT`
 * rather than leak a Mongo E11000.
 *
 * `metaTitle` / `metaDescription` are `string | null` (not optional
 * `string | undefined`): a caller that wants to CLEAR an override
 * sends `null` explicitly. The service strips `undefined` keys before
 * the repository sees them, so this repository always receives a
 * well-formed patch.
 */
export interface UpdateCategoryData {
  name?: string;
  slug?: string;
  description?: string;
  icon?: string;
  order?: number;
  isActive?: boolean;
  metaTitle?: string | null;
  metaDescription?: string | null;
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/**
 * All categories, ordered by editorial `order` ascending, then `name`
 * ascending as a stable tiebreaker. Mirrors the ordering of the public
 * catalog listing so the admin view reflects what a customer sees.
 *
 * Not paginated -- see file header. No `isActive` filter: the admin
 * surface must see inactive categories too (that is the point of
 * `isActive`).
 */
export async function listCategories(): Promise<readonly CategoryDocument[]> {
  return Category.find().sort({ order: 1, name: 1 }).exec();
}

/**
 * Find one category by its ObjectId. Returns `null` on no match --
 * the service translates that into `CATEGORY_NOT_FOUND`.
 *
 * Invalid ObjectId strings are NOT pre-checked here. Mongoose throws a
 * `CastError` on malformed ids, and the caller (the controller) is
 * responsible for shape-validating the `:id` param against a Zod
 * ObjectId schema BEFORE the request reaches the service. A CastError
 * reaching this layer is a caller bug, not a normal 404 path.
 */
export async function findCategoryById(id: string): Promise<CategoryDocument | null> {
  return Category.findById(id).exec();
}

/**
 * Find one category by slug. Used by the service for two things:
 *   1. `CATEGORY_SLUG_CONFLICT` check on create.
 *   2. The same check on update, comparing `_id` against the caller's
 *      id to allow a no-op slug "change" (setting the same slug).
 */
export async function findCategoryBySlug(slug: string): Promise<CategoryDocument | null> {
  return Category.findOne({ slug }).exec();
}

/**
 * Count services that currently reference this category. Used by the
 * DETAIL view and by the service-layer `CATEGORY_IN_USE` guard before
 * delete.
 *
 * Reads from the `services` collection -- a direct `countDocuments` on
 * the `categoryId` index (`category_active_order` covers
 * `{ categoryId, isActive, order }`, whose leading key is `categoryId`).
 */
export async function countServicesByCategoryId(categoryId: string): Promise<number> {
  return Service.countDocuments({ categoryId }).exec();
}

/**
 * Batch variant of `countServicesByCategoryId` for the LIST view.
 *
 * Runs ONE `$group` aggregation across the `services` collection,
 * grouping by `categoryId`, and returns a `Map` keyed by the
 * categoryId's string form. Categories with zero services are NOT
 * present in the map -- the caller treats a missing key as `0`.
 *
 * The `$match` pre-filters by the ids the caller actually cares about.
 * Without it, the aggregation would scan and group EVERY categoryId in
 * the collection, which is fine at small scale but sloppy. With it, the
 * `categoryId` index serves the match and the group runs on ~N ids.
 *
 * Returns a `Map<string, number>` -- not a plain object -- so the
 * caller indexes by category id without worrying about prototype keys
 * (`__proto__`, `constructor`) or inherited properties.
 */
export async function countServicesByCategoryIds(
  categoryIds: readonly string[],
): Promise<Map<string, number>> {
  if (categoryIds.length === 0) {
    return new Map();
  }

  // Convert to ObjectId -- the aggregation matches against the raw BSON
  // type, and mixing a string against an ObjectId field silently matches
  // nothing (Mongo will not coerce). This is a bug class we are refusing
  // to leave to runtime: the caller passes strings because the wire shape
  // uses strings, and this function is the one place that bridges to BSON.
  const objectIds = categoryIds
    .filter((id) => Types.ObjectId.isValid(id))
    .map((id) => new Types.ObjectId(id));

  if (objectIds.length === 0) {
    return new Map();
  }

  interface GroupRow {
    readonly _id: Types.ObjectId;
    readonly count: number;
  }

  const rows = await Service.aggregate<GroupRow>([
    { $match: { categoryId: { $in: objectIds } } },
    { $group: { _id: '$categoryId', count: { $sum: 1 } } },
  ]).exec();

  const result = new Map<string, number>();
  for (const row of rows) {
    result.set(row._id.toHexString(), row.count);
  }
  return result;
}

// -----------------------------------------------------------------------------
// Writes
// -----------------------------------------------------------------------------

/**
 * Insert a new category. Returns the saved document (with `_id` and
 * timestamps populated).
 *
 * The unique index on `slug` will reject a duplicate at save time with
 * an E11000. The service is expected to have already called
 * `findCategoryBySlug` and thrown `CATEGORY_SLUG_CONFLICT` on a hit --
 * the index is the last line of defense against a concurrent insert
 * racing the pre-check, not the primary error path.
 */
export async function createCategory(data: CreateCategoryData): Promise<CategoryDocument> {
  const doc = new Category(data);
  return doc.save();
}

/**
 * Apply a partial update. Returns the updated document, or `null` if no
 * category matched the id.
 *
 * `runValidators: true` is required -- without it, Mongoose skips the
 * schema's `minlength` / `maxlength` / `required` checks on update
 * paths. The default is `false` for `findByIdAndUpdate`, which is the
 * exact footgun that lets a service write a too-long `name` and only
 * discover it on the next read.
 *
 * An empty patch (`{}`) is legal: `{ $set: {} }` is a no-op update that
 * still returns the current document. The service decides whether an
 * empty patch should be short-circuited before the call.
 */
export async function updateCategoryById(
  id: string,
  patch: UpdateCategoryData,
): Promise<CategoryDocument | null> {
  return Category.findByIdAndUpdate(
    id,
    { $set: patch },
    { returnDocument: 'after', runValidators: true },
  ).exec();
}

/**
 * Hard-delete a category. Returns `true` when a document was removed,
 * `false` when the id matched nothing.
 *
 * This is a HARD delete, not a soft delete. Categories have no
 * `deletedAt` field and no tombstone workflow -- the schema is
 * `isActive: boolean`, which the service sets to `false` when the
 * operator wants to HIDE a category. Deleting is the destructive
 * operation, and the service MUST call `countServicesByCategoryId`
 * first and refuse on `count > 0`.
 *
 * No cascade. If the service lets a delete through with services still
 * referencing the category, those services become orphans (their
 * `categoryId` points at a missing document) and the public catalog
 * will surface a `SERVICE_CATEGORY_NOT_FOUND` condition on every read.
 * The count check exists precisely to prevent that state.
 */
export async function deleteCategoryById(id: string): Promise<boolean> {
  const result = await Category.deleteOne({ _id: id }).exec();
  return result.deletedCount === 1;
}