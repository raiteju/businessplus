/**
 * @businessplus/api -- media repository (data access)
 *
 * Pure data access for the `media_assets` collection. No authorization,
 * no ownership checks beyond what the query filter expresses, no
 * Cloudinary calls -- those live in `media.service.ts`. This file's
 * only job is: turn typed inputs into MongoDB operations and return
 * typed results.
 *
 * RETURN SHAPES
 *
 *   Reads return `LeanMediaAsset` (Mongoose `.lean()` -- plain objects,
 *   no hydration overhead). Same pattern as `LeanReview` from
 *   `review.repository.ts`. The wire-mapper in the service is the
 *   single place that touches `.toString()` on ObjectIds.
 *
 *   Writes return either the hydrated document (via `.toObject()`) or
 *   a lean document, matching the review repository's insert / update
 *   split.
 *
 * SOFT-DELETE DISCIPLINE
 *
 *   `deletedAt` is a soft-delete marker. Every read in this file
 *   filters `deletedAt: null` so no caller has to remember it. The
 *   filter lives in ONE builder (`buildOwnerLiveFilter`) that both
 *   `list` and `count` share, so the two queries cannot drift.
 *
 *   `softDeleteForOwner` includes `deletedAt: null` in its query
 *   predicate, not just its `$set`. Effect: a second delete of an
 *   already-deleted asset returns `null` instead of moving the
 *   timestamp forward. The service maps `null` to a 404, which is the
 *   correct semantic -- the asset the caller is trying to delete no
 *   longer exists in their live view.
 *
 * OWNERSHIP
 *
 *   Ownership is enforced by filter, not by a service-layer check
 *   after the fact. Every read/write that should be owner-scoped
 *   takes `ownerId` as a required parameter and puts it in the
 *   query. Foreign ids return `null` -- the service maps to 404,
 *   NEVER 403, per the codebase's ownership rule.
 *
 *   `findLiveByPublicId` is the ONE exception: it is deliberately
 *   platform-wide because it exists to detect a publicId that already
 *   belongs to ANOTHER user before this user registers it. It is
 *   only called by the service as a soft pre-check; the partial
 *   unique index on `{ publicId }` (filtered on `deletedAt: null`) is
 *   the real, race-safe enforcement.
 *
 * FILTER BUILDER DISCIPLINE
 *
 *   Builders return `Record<string, unknown>` -- NOT
 *   `QueryFilter<MediaAssetDoc>` -- because the `resourceType: { $in:
 *   [...] }` form that `applyResourceTypeFilter` constructs trips
 *   Mongoose's `QueryFilter` narrowing on array fields. Same
 *   reasoning as the review repository's `applyRatingRange`. The
 *   untyped record is the correct intermediate; `Model.find()`
 *   accepts it directly.
 *
 * NO SORT OPTIONS
 *
 *   Every list read sorts `createdAt: -1` (newest first). The media
 *   picker and the account library both want the most recently
 *   uploaded asset at the top; there is no user-facing sort control
 *   in the wire contract, so there is no sort builder here. If a
 *   sort option is added later, it goes in as a dedicated builder
 *   alongside the filter builders -- not as an inline object at the
 *   call site.
 */

import { MediaAsset } from '../../shared/models/MediaAsset.model';
import type { MediaAssetDoc } from '../../shared/models/MediaAsset.model';

import type { MediaResourceType } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────
// Public types
// ─────────────────────────────────────────────────────────────

/**
 * The shape returned by every read in this file. `MediaAssetDoc`
 * already declares `_id: Types.ObjectId`, and `.lean()` returns the
 * same shape minus hydration methods -- so a straight alias is
 * accurate.
 */
export type LeanMediaAsset = MediaAssetDoc;

/**
 * Input to `insertMediaAsset`. The service has already:
 *   - resolved the authenticated user (as `ownerId`);
 *   - called Cloudinary (via the client) and received the metadata;
 *   - validated the shape against `RecordUploadBody` at the route
 *     layer.
 *
 * The repository just persists. Every field here is a value the
 * service passed through.
 */
export interface InsertMediaAssetData {
  readonly ownerId: string;
  readonly publicId: string;
  readonly secureUrl: string;
  readonly resourceType: MediaResourceType;
  readonly bytes: number;
  readonly format: string;
  readonly originalName: string;
}

/**
 * Optional filters for the owner-scoped list / count pair.
 *
 * `resourceTypes` uses the empty-array-means-all convention documented
 * on the wire contract (`MediaAssetListQuery` in
 * `@businessplus/shared-types`). An empty array and an omitted field
 * are treated identically by the builder.
 */
export interface MediaAssetListFilters {
  readonly resourceTypes?: readonly MediaResourceType[];
}

export interface MediaAssetPagination {
  readonly skip: number;
  readonly limit: number;
}

// ─────────────────────────────────────────────────────────────
// Filter builders (private)
// ─────────────────────────────────────────────────────────────

/**
 * Owner-scoped, live-only filter. The single translation site for
 * "the assets this user can currently see".
 *
 * `deletedAt: null` is unconditional. A caller cannot accidentally
 * omit it because there is no other builder to reach for.
 *
 * The `resourceTypes` filter is applied only when the array is
 * non-empty. An empty array collapses to "no filter", matching the
 * wire contract.
 *
 * Returns `Record<string, unknown>` -- see file header.
 */
function buildOwnerLiveFilter(
  ownerId: string,
  filters: MediaAssetListFilters,
): Record<string, unknown> {
  const query: Record<string, unknown> = {
    ownerId,
    deletedAt: null,
  };

  if (filters.resourceTypes !== undefined && filters.resourceTypes.length > 0) {
    query.resourceType = { $in: [...filters.resourceTypes] };
  }

  return query;
}

// ─────────────────────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────────────────────

/**
 * Ownership-checked read of a live asset. Returns null on foreign or
 * deleted ids -- the caller (service) maps null to a 404.
 *
 * The primary use is `DELETE /uploads/:id`: the service loads the
 * row, calls Cloudinary's destroy API with the publicId, then marks
 * the row soft-deleted. It needs the full row (specifically the
 * publicId and resourceType) before it can talk to Cloudinary, so a
 * single read that returns the row is the right shape.
 */
export async function findLiveByOwnerAndId(
  id: string,
  ownerId: string,
): Promise<LeanMediaAsset | null> {
  return MediaAsset.findOne({ _id: id, ownerId, deletedAt: null })
    .lean<LeanMediaAsset>()
    .exec();
}

/**
 * How many of `publicIds` are live assets owned by `ownerId`.
 *
 * Used to prove that every attachment id a caller sends (quotation
 * attachments, cart attachments) comes from the caller's OWN media
 * library. The caller must pass a de-duplicated list; the service
 * compares the count with the list length.
 */
export async function countLiveOwnedByPublicIds(
  ownerId: string,
  publicIds: readonly string[],
): Promise<number> {
  if (publicIds.length === 0) {
    return 0;
  }
  return MediaAsset.countDocuments({
    ownerId,
    publicId: { $in: [...publicIds] },
    deletedAt: null,
  }).exec();
}

/**
 * Platform-wide lookup of a live asset by publicId.
 *
 * Deliberately NOT owner-scoped -- see file header "OWNERSHIP". Called
 * by the service as a soft pre-check on `POST /uploads/record` so a
 * collision returns a clean 409 before the write is attempted. The
 * partial unique index on `{ publicId }` (filtered on
 * `deletedAt: null`) is the race-safe enforcement; this function is
 * only for the friendly error path.
 */
export async function findLiveByPublicId(
  publicId: string,
): Promise<LeanMediaAsset | null> {
  return MediaAsset.findOne({ publicId, deletedAt: null })
    .lean<LeanMediaAsset>()
    .exec();
}

/**
 * Owner-scoped, live-only, newest-first list. The primary read for
 * both `<MediaPicker>` and the `/account/media` library page.
 */
export async function listLiveForOwner(
  ownerId: string,
  filters: MediaAssetListFilters,
  pagination: MediaAssetPagination,
): Promise<readonly LeanMediaAsset[]> {
  return MediaAsset.find(buildOwnerLiveFilter(ownerId, filters))
    .sort({ createdAt: -1 })
    .skip(pagination.skip)
    .limit(pagination.limit)
    .lean<LeanMediaAsset[]>()
    .exec();
}

/**
 * Count matching the `listLiveForOwner` filter. Shares
 * `buildOwnerLiveFilter` so the two queries cannot drift.
 */
export async function countLiveForOwner(
  ownerId: string,
  filters: MediaAssetListFilters,
): Promise<number> {
  return MediaAsset.countDocuments(buildOwnerLiveFilter(ownerId, filters)).exec();
}

// ─────────────────────────────────────────────────────────────
// Writes
// ─────────────────────────────────────────────────────────────

/**
 * Insert a new media asset row. Returns the plain-object document.
 *
 * A duplicate `publicId` (with a live -- non-deleted -- existing row)
 * throws MongoDB E11000 through the partial unique index
 * `media_public_id_unique_live`. The service catches it and maps to
 * a 409. We deliberately do NOT pre-check inside the repository --
 * the service may pre-check for a cleaner error path (via
 * `findLiveByPublicId`), but the DB constraint is the only guarantee
 * that survives a concurrent double-register.
 *
 * Mirrors `insertReview` in `review.repository.ts` -- array-form
 * `create([...])` with a defensive null check on the first element.
 */
export async function insertMediaAsset(
  data: InsertMediaAssetData,
): Promise<MediaAssetDoc> {
  const [doc] = await MediaAsset.create([
    {
      ownerId: data.ownerId,
      publicId: data.publicId,
      secureUrl: data.secureUrl,
      resourceType: data.resourceType,
      bytes: data.bytes,
      format: data.format,
      originalName: data.originalName,
      deletedAt: null,
    },
  ]);

  if (!doc) {
    // Defensive: Mongoose's `create([...])` returns an array; the
    // single-element form always has index 0. A missing doc here is a
    // database-integrity anomaly worth failing loudly on.
    throw new Error(
      'insertMediaAsset: Mongoose returned no document after insert.',
    );
  }

  return doc.toObject() as MediaAssetDoc;
}

/**
 * Soft-delete a live asset owned by `ownerId`. Sets `deletedAt` to
 * the current instant and returns the updated lean document.
 *
 * Returns `null` if:
 *   - the id does not resolve,
 *   - the id belongs to another user, OR
 *   - the asset is already soft-deleted.
 *
 * All three collapse to `null` because the service maps every miss to
 * a 404 -- the asset "the caller is trying to delete" does not exist
 * in their live view, regardless of why. This is the same
 * ownership-collapse-to-404 discipline the review repository uses for
 * `findByIdForCustomer`.
 *
 * The `deletedAt: null` in the query predicate (not just the `$set`)
 * is what makes the operation idempotent from the caller's
 * perspective -- see file header "SOFT-DELETE DISCIPLINE". A repeated
 * delete does not move the timestamp forward.
 *
 * The bytes are purged from Cloudinary by the SERVICE, not here. The
 * repository does not know Cloudinary exists. If the Cloudinary call
 * fails, the service does NOT call this function -- the row stays
 * live, the user sees the asset still present, and a retry of the
 * whole DELETE request completes both halves. This is the reason
 * deletion is soft at the storage layer: a durable "this asset is
 * gone from the user's view" marker would otherwise exist alongside
 * live bytes, and a later sweep would have to guess whether the
 * destroy actually ran.
 */
export async function softDeleteForOwner(
  id: string,
  ownerId: string,
): Promise<LeanMediaAsset | null> {
  return MediaAsset.findOneAndUpdate(
    { _id: id, ownerId, deletedAt: null },
    { $set: { deletedAt: new Date() } },
    { returnDocument: 'after' },
  )
    .lean<LeanMediaAsset | null>()
    .exec();
}