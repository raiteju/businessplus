/**
 * @businessplus/api -- admin-media.repository
 *
 * Data access for the admin `/admin/media` slice. Reads span two
 * collections (`media_assets` and `users`, joined on `ownerId`);
 * writes touch only `media_assets`.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE LIST READ IS PLATFORM-WIDE, NOT OWNER-SCOPED
 * ─────────────────────────────────────────────────────────────────
 *
 *   Every OTHER media read in this codebase is owner-scoped: the
 *   picker fetches `/uploads/mine`, the account page fetches
 *   `/uploads/mine?resourceTypes=image`. Those reads filter
 *   `{ ownerId: <caller> }` from the session and never see another
 *   user's assets.
 *
 *   The admin list is the OPPOSITE shape: it answers "what has
 *   anyone uploaded, filtered by these dimensions?" and is the only
 *   place in the codebase where a query over `media_assets`
 *   deliberately omits the `ownerId` filter. That omission is the
 *   privilege the admin role grants -- the service layer's
 *   `authenticate + authorize('admin')` is the gate, not an
 *   `ownerId` predicate.
 *
 *   Because of this, the admin list is the FIRST query in the
 *   codebase that needs an index supporting "all assets sorted by
 *   `createdAt` desc, filtered by `deletedAt`". The existing
 *   `media_owner_recent` and `media_owner_type_recent` indexes on
 *   `MediaAsset.model.ts` are owner-first and cannot serve this
 *   query's leading `$sort`. A dedicated admin index was added to
 *   the model as `media_admin_recent` -- see "INDEX STATUS" below
 *   for the deploy note (the declaration is not the index; it must
 *   be built).
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY $lookup (matching admin-pricing.repository)
 * ─────────────────────────────────────────────────────────────────
 *
 *   Same pattern as `admin-pricing.repository.listCountryRows` and
 *   `findCatalogByCountryId`. Short version (see the admin-pricing
 *   file header for the full rationale): `.populate()` is a
 *   Mongoose-layer post-query join with N+1 round-trips; the
 *   aggregation `$lookup` is a single server-side round-trip.
 *
 *   The JOIN is LEFT OUTER (`preserveNullAndEmptyArrays: true`) so a
 *   MediaAsset whose owner was deleted out-of-band still loads, with
 *   `ownerName` and `ownerEmail` null. The service mapper substitutes
 *   a visible marker rather than crashing.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE JOINED FIELDS USE $ifNull IN THE PROJECTION
 * ─────────────────────────────────────────────────────────────────
 *
 *   Same bug/fix pattern documented in
 *   `admin-pricing.repository.ts`. Short version: MongoDB's `$unwind`
 *   with `preserveNullAndEmptyArrays: true` REMOVES the joined array
 *   field (`ownerArr`) when it was empty, rather than setting it to
 *   null. A naive `$project: { ownerName: '$ownerArr.name' }` then
 *   hits a missing path, and `$project` OMITS the output field --
 *   the mapper sees `undefined`, not `null`.
 *
 *   The fix is `$ifNull: ['$ownerArr.name', null]` on each joined
 *   field, forcing an explicit null in the output whenever the join
 *   missed. See `admin-pricing.repository.ts` for the original
 *   write-up.
 *
 * ─────────────────────────────────────────────────────────────────
 * SORT AND PAGINATION -- ORDER OF STAGES
 * ─────────────────────────────────────────────────────────────────
 *
 *   The pipeline for `listAdminMediaRows` is:
 *
 *     $match -> $sort -> $skip -> $limit -> $lookup -> $unwind -> $project
 *
 *   Two ordering choices are load-bearing:
 *
 *     1. `$sort` BEFORE `$skip`/`$limit`. This is standard pagination
 *        discipline: you sort the full result set, then slice. Doing
 *        it the other way around would produce a "random 24 assets,
 *        in whatever order the storage engine returned them" -- which
 *        is worse than no pagination, because the client would page
 *        through the same rows repeatedly.
 *
 *     2. `$lookup` AFTER `$skip`/`$limit`. The JOIN only needs to run
 *        for the 24 rows the response will carry, not for the
 *        thousands that the `$match` matched. Joining before the
 *        limit would waste work on rows that get discarded.
 *
 *   The tiebreak on `_id` in the sort key (`{ createdAt: -1, _id: -1 }`)
 *   makes the ordering TOTAL. Two assets uploaded in the same
 *   millisecond would otherwise have undefined relative order, and
 *   two consecutive paginated requests could shuffle them across the
 *   page boundary. Same pattern as `admin-pricing.repository`'s
 *   sort, for the same reason.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE STATUS FILTER IS THREE-VALUED
 * ─────────────────────────────────────────────────────────────────
 *
 *   `MediaAsset.deletedAt` is a nullable Date. The admin needs to
 *   distinguish three views: live assets (`deletedAt: null`),
 *   deleted assets (`deletedAt: {$ne: null}`), and everything (no
 *   filter). See `@businessplus/shared-types/admin-media.ts`
 *   "STATUS FILTER -- THREE STATES, NOT TWO".
 *
 *   This file translates that union into the Mongo filter. The
 *   mapping is one line per case; there is no cleverness.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE COUNT RUNS SEPARATELY (NOT VIA $facet)
 * ─────────────────────────────────────────────────────────────────
 *
 *   `$facet` would compute the paginated rows and the total count in
 *   one aggregation, saving a round-trip. It was deliberately not
 *   used here:
 *
 *     1. `$facet` disables most index-based optimizations on the
 *        stages BEFORE it in the pipeline -- MongoDB executes the
 *        whole pre-facet pipeline in memory. For a slice that will
 *        eventually need a dedicated index, giving up index use to
 *        save one round-trip is the wrong trade.
 *
 *     2. `countDocuments(match)` is a first-class optimized query
 *        (the planner uses the same index the `$match` would use,
 *        skipping the `$sort` and `$lookup` entirely). It is not
 *        "a second full scan" -- it is the cheapest possible count.
 *
 *     3. Two simple queries are easier to reason about in logs and
 *        profiling than one complex pipeline. When the count and the
 *        rows disagree, debugging is a query-by-query exercise, not
 *        a pipeline-teardown exercise.
 *
 *   The two queries run in `Promise.all` -- they are independent, so
 *   the wall-clock cost is `max(list, count)`, not `list + count`.
 *
 * ─────────────────────────────────────────────────────────────────
 * SOFT DELETE -- WHY THE FILTER IS `{ deletedAt: null }`
 * ─────────────────────────────────────────────────────────────────
 *
 *   `softDeleteMediaAsset` updates a row only when it is CURRENTLY
 *   LIVE (`deletedAt: null`). Two behaviors fall out of this single
 *   predicate:
 *
 *     - A second delete of the same row matches zero documents and
 *       returns null. The service maps that to 404, consistent with
 *       the "already gone" semantics of every other delete in the
 *       codebase.
 *
 *     - A concurrent delete from two admin sessions is
 *       first-writer-wins. The loser sees zero matches and 404s.
 *       This is correct: the second admin does not need to know
 *       they lost the race; the asset is deleted either way.
 *
 *   The `updatedAt` field is bumped explicitly (rather than relying
 *   on the model's `default: () => new Date()`, which only fires on
 *   insert). MongoDB's `timestamps: true` option is NOT used on
 *   MediaAsset -- the model sets `createdAt`/`updatedAt` with
 *   explicit defaults, so the write path must maintain `updatedAt`
 *   manually. See `MediaAsset.model.ts` header.
 *
 * ─────────────────────────────────────────────────────────────────
 * INDEX STATUS
 * ─────────────────────────────────────────────────────────────────
 *
 *   The platform-wide list query has a supporting index:
 *
 *     { deletedAt: 1, createdAt: -1 }  --  name: media_admin_recent
 *
 *   It is declared in `MediaAsset.model.ts` alongside the other
 *   four indexes. NOTHING IN THIS REPOSITORY FILE CHANGED when the
 *   index was added -- the aggregate pipelines are unchanged; the
 *   planner simply now has a supporting index to pick up the
 *   leading `$match` on `deletedAt` plus the leading `$sort` on
 *   `createdAt`.
 *
 *   DEPLOY NOTE -- the index declaration in the model is not the
 *   index in the DB. `MediaAsset.model.ts` sets `autoIndex: false`,
 *   so the Mongoose connection does NOT build indexes on startup.
 *   The index must be created ONCE per environment by a seed
 *   script (or manually via the Atlas UI / mongosh). Until that
 *   build runs, the list query continues to fall back to a
 *   collection scan -- functionally correct, and acceptable at
 *   pre-launch cardinality, but a visible regression signal in
 *   slow-query logs that should be resolved before the admin
 *   console is exercised at scale.
 *
 *   REMAINING FOLLOW-UP -- the type-filtered admin view:
 *
 *     { deletedAt: 1, resourceType: 1, createdAt: -1 }
 *
 *   Deliberately not added yet. The default admin view does not
 *   filter by `resourceType`, so the `media_admin_recent` index
 *   above covers the primary access pattern. A type-filtered query
 *   (e.g. "only images") is currently served by the `media_admin_recent`
 *   index plus a residual filter on `resourceType` -- which is fine
 *   at pre-launch cardinality. When the operator's type-filtered
 *   workflow shows up as slow in profiling, this second index is a
 *   one-line addition to the model, landing alongside a matching
 *   seed-script change.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHAT THIS FILE DOES NOT DO
 * ─────────────────────────────────────────────────────────────────
 *
 *   - No Cloudinary calls. Destroying the bytes on Cloudinary is a
 *     service-layer concern (it is orchestration, not data access).
 *     This repository only marks the Mongo row.
 *
 *   - No business rules. The "already deleted yields 404" decision
 *     is enforced structurally by the `deletedAt: null` filter here,
 *     but the error CODE and message are the service's.
 *
 *   - No wire-shape construction. The service owns the mapper.
 *
 *   - No auth. Every caller is downstream of
 *     `authenticate + authorize('admin')` at the routes layer.
 *
 *   - No writes to `users`. The JOIN is read-only.
 */

import { Types } from 'mongoose';

import { MediaAsset } from '../../shared/models/MediaAsset.model';

import type { AdminMediaStatusFilter } from '@businessplus/shared-types';
import type { MediaResourceType } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────
// Public read shapes
// ─────────────────────────────────────────────────────────────────

/**
 * One row on the admin media list. Carries the full MediaAsset
 * document plus the owner's display fields, joined from `users`.
 *
 * `ownerName` and `ownerEmail` are nullable here even though the
 * wire contract declares `ownerEmail` non-nullable -- the
 * repository REPORTS what the join returned (including a missing
 * parent), and the SERVICE decides how to present a missing owner.
 * Same convention as `admin-pricing.repository.AdminPricingCatalogRow`
 * (`countryCode: string | null` on the row; the service substitutes
 * `''`/`'(unknown)'`).
 */
export interface AdminMediaRow {
  readonly _id: Types.ObjectId;
  readonly ownerId: Types.ObjectId;

  /**
   * Owner's `name`, or null when the User has no name set OR the
   * join missed (deleted User, corrupted FK). See the file header
   * "WHY $lookup".
   */
  readonly ownerName: string | null;

  /**
   * Owner's `email`, or null when the join missed. The wire contract
   * declares this non-nullable; the service substitutes `'(unknown)'`
   * on null so a data-integrity anomaly is visible in the UI rather
   * than crashing the render.
   */
  readonly ownerEmail: string | null;

  readonly publicId: string;
  readonly secureUrl: string;
  readonly resourceType: MediaResourceType;
  readonly bytes: number;
  readonly format: string;
  readonly originalName: string;

  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt: Date | null;
}

// ─────────────────────────────────────────────────────────────────
// Public write shapes
// ─────────────────────────────────────────────────────────────────

/**
 * The raw lean MediaAsset shape returned by the write path. Does
 * NOT carry the joined owner fields -- a delete caller does not need
 * them, and re-joining would be a wasted round-trip.
 */
export interface RawMediaAssetLean {
  readonly _id: Types.ObjectId;
  readonly ownerId: Types.ObjectId;
  readonly publicId: string;
  readonly secureUrl: string;
  readonly resourceType: MediaResourceType;
  readonly bytes: number;
  readonly format: string;
  readonly originalName: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt: Date | null;
}

// ─────────────────────────────────────────────────────────────────
// Public input shapes
// ─────────────────────────────────────────────────────────────────

/**
 * The complete filter set for `listAdminMediaRows`. Every field is
 * REQUIRED on this shape -- the service layer computes defaults
 * (page 1, pageSize 24, status 'live') BEFORE calling the
 * repository, so the repository never has to guess what the caller
 * meant by omission. Same convention as `admin-users.repository`'s
 * list method.
 */
export interface AdminMediaListFilters {
  readonly status: AdminMediaStatusFilter;
  readonly resourceTypes: readonly MediaResourceType[];
  readonly ownerId: string | null;
  readonly page: number;
  readonly pageSize: number;
}

/**
 * The paginated result. `totalItems` counts the FULL match set, not
 * the returned page -- the wire envelope's `totalPages` is computed
 * from it.
 */
export interface AdminMediaListResult {
  readonly rows: readonly AdminMediaRow[];
  readonly totalItems: number;
}

// ─────────────────────────────────────────────────────────────────
// Private helpers
// ─────────────────────────────────────────────────────────────────

/**
 * The projection shared by every read that returns an `AdminMediaRow`.
 * Kept as a `const` so a field added to the document has exactly one
 * place to be added to the projection -- missing it here would
 * silently drop it from every row, which is a class of bug that
 * cannot be caught by TypeScript (the aggregate's return type is
 * asserted, not derived).
 *
 * The two joined fields (`ownerName`, `ownerEmail`) are NOT in this
 * constant -- they are merged in per-aggregation via `$ifNull`
 * because their sources are different ($ownerArr.*, not a top-level
 * field).
 */
const MEDIA_FIELD_PROJECTION = {
  _id: 1,
  ownerId: 1,
  publicId: 1,
  secureUrl: 1,
  resourceType: 1,
  bytes: 1,
  format: 1,
  originalName: 1,
  createdAt: 1,
  updatedAt: 1,
  deletedAt: 1,
} as const;

/**
 * Build the `$match` stage for the list query from the filter set.
 *
 * Extracted from `listAdminMediaRows` because BOTH the list
 * aggregation and the parallel count use the same filter -- deriving
 * it in one place guarantees they cannot drift. A count that filters
 * differently from its list is the most common pagination bug, and
 * the fix is always "compute the filter once."
 */
function buildListMatch(
  filters: AdminMediaListFilters,
): Record<string, unknown> {
  const match: Record<string, unknown> = {};

  // Status → deletedAt filter.
  //  - 'live'    → { deletedAt: null }       (equality match, indexable)
  //  - 'deleted' → { deletedAt: { $ne: null } }
  //  - 'all'     → no filter on deletedAt at all
  if (filters.status === 'live') {
    match.deletedAt = null;
  } else if (filters.status === 'deleted') {
    match.deletedAt = { $ne: null };
  }
  // 'all' → nothing to add.

  // resourceTypes → $in. Empty list means "no filter" per the wire
  // contract -- see `MediaAssetListQuery` in `media.ts`.
  if (filters.resourceTypes.length > 0) {
    match.resourceType = { $in: [...filters.resourceTypes] };
  }

  // ownerId → equality on a valid ObjectId. An INVALID id is
  // deliberately NOT rejected here -- the route-layer Zod schema
  // already rejects malformed ids with 422, so a malformed value
  // reaching this function is either (a) a bug, or (b) a direct call
  // from a test. Failing closed by ignoring the filter would produce
  // "all assets" for a filter the caller clearly meant to apply --
  // worse than an empty result. So: apply the filter with a null
  // ObjectId that matches nothing.
  if (filters.ownerId !== null) {
    if (Types.ObjectId.isValid(filters.ownerId)) {
      match.ownerId = new Types.ObjectId(filters.ownerId);
    } else {
      // Match-nothing sentinel. Returning [] is the honest answer
      // for "filter by a non-existent id".
      match._id = null;
    }
  }

  return match;
}

// ─────────────────────────────────────────────────────────────────
// List read
// ─────────────────────────────────────────────────────────────────

/**
 * Return one page of the platform's media assets, joined with the
 * uploader's display fields.
 *
 * See the file header for the pipeline order and why it matters:
 *
 *   $match -> $sort -> $skip -> $limit -> $lookup -> $unwind -> $project
 *
 * The `Promise.all` runs the paginated read and the full-match count
 * concurrently -- they are independent queries.
 */
export async function listAdminMediaRows(
  filters: AdminMediaListFilters,
): Promise<AdminMediaListResult> {
  const match = buildListMatch(filters);

  const [rows, totalItems] = await Promise.all([
    MediaAsset.aggregate<AdminMediaRow>([
      { $match: match },
      // Total ordering: createdAt desc with _id desc as a tiebreak.
      // The tiebreak prevents page-boundary shuffling when two rows
      // share a millisecond timestamp. See the file header.
      { $sort: { createdAt: -1, _id: -1 } },
      { $skip: (filters.page - 1) * filters.pageSize },
      { $limit: filters.pageSize },
      {
        $lookup: {
          from: 'users',
          localField: 'ownerId',
          foreignField: '_id',
          as: 'ownerArr',
        },
      },
      {
        $unwind: {
          path: '$ownerArr',
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $project: {
          ...MEDIA_FIELD_PROJECTION,
          // The $ifNull wrappers force an explicit null when the
          // join missed. See "WHY THE JOINED FIELDS USE $ifNull".
          ownerName: { $ifNull: ['$ownerArr.name', null] },
          ownerEmail: { $ifNull: ['$ownerArr.email', null] },
        },
      },
    ]).exec(),
    MediaAsset.countDocuments(match).exec(),
  ]);

  return { rows, totalItems };
}

// ─────────────────────────────────────────────────────────────────
// Single-row read
// ─────────────────────────────────────────────────────────────────

/**
 * Fetch one media asset by id, joined with the uploader's display
 * fields. Returns null when:
 *
 *   - `id` is a malformed ObjectId string.
 *   - No document matches.
 *
 * DELETED ASSETS ARE INCLUDED. Unlike the user-scoped read in
 * `media.repository` (which implicitly filters `deletedAt: null`),
 * the admin detail view must be able to render a soft-deleted asset
 * for the audit workflow. The service decides whether a deleted
 * asset is a valid target for a given operation; the repository
 * returns what exists.
 */
export async function findAdminMediaById(
  id: string,
): Promise<AdminMediaRow | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const rows = await MediaAsset.aggregate<AdminMediaRow>([
    { $match: { _id: new Types.ObjectId(id) } },
    {
      $lookup: {
        from: 'users',
        localField: 'ownerId',
        foreignField: '_id',
        as: 'ownerArr',
      },
    },
    {
      $unwind: {
        path: '$ownerArr',
        preserveNullAndEmptyArrays: true,
      },
    },
    {
      $project: {
        ...MEDIA_FIELD_PROJECTION,
        ownerName: { $ifNull: ['$ownerArr.name', null] },
        ownerEmail: { $ifNull: ['$ownerArr.email', null] },
      },
    },
  ]).exec();

  return rows[0] ?? null;
}

// ─────────────────────────────────────────────────────────────────
// Writes
// ─────────────────────────────────────────────────────────────────

/**
 * Mark a media asset as soft-deleted. Only updates a row that is
 * CURRENTLY LIVE (`deletedAt: null`); a second call on the same id
 * matches zero documents and returns null.
 *
 * See the file header "SOFT DELETE" for the semantics of the
 * `{ deletedAt: null }` predicate (idempotency, concurrent-delete
 * race, explicit `updatedAt` maintenance).
 *
 * Does NOT destroy the bytes on Cloudinary. The service layer is
 * responsible for orchestrating the byte-destroy around this call
 * (see the file header "WHAT THIS FILE DOES NOT DO").
 *
 * Returns the raw updated document without the owner join -- a
 * delete response does not need the owner's display fields, and
 * re-joining would be a wasted read.
 *
 * @param id        - MediaAsset `_id` as a string.
 * @param deletedAt - the timestamp to record. Passed by the caller
 *                    (rather than generated here) so the service
 *                    layer controls the clock -- same pattern as
 *                    `setActiveState` in `admin-pricing.repository`.
 */
export async function softDeleteMediaAsset(
  id: string,
  deletedAt: Date,
): Promise<RawMediaAssetLean | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const doc = await MediaAsset.findOneAndUpdate(
    { _id: new Types.ObjectId(id), deletedAt: null },
    { $set: { deletedAt, updatedAt: deletedAt } },
    { returnDocument: 'after', lean: true },
  ).exec();

  return (doc as RawMediaAssetLean | null) ?? null;
}