/**
 * @businessplus/api -- admin-provider.repository
 *
 * Data access for the admin /admin/providers slice. Reads only --
 * every mutation (verify / reject) is a field update on a single
 * document by _id and lives in the service (which owns the guards).
 * There is no repository write path in this slice because the
 * mutations do not need a projection, a join, or a filter.
 *
 * WHAT LIVES HERE
 *
 *   Three public functions:
 *
 *     countAdminProviders(filter)
 *       -- countDocuments against provider_profiles alone. No joins.
 *          Used by the list function and by the paginated response
 *          envelope.
 *
 *     listAdminProviders(filter, page, pageSize)
 *       -- aggregation with $match -> $sort -> $skip -> $limit, then
 *          $lookup to users (name, email, avatarUrl) and cities
 *          (name). Returns the flattened row shape the summary DTO
 *          needs, plus the total count for pagination.
 *
 *     findAdminProviderById(id)
 *       -- aggregation with $match -> $lookup to users, cities, and
 *          again to users for the verifier. Returns the detail shape
 *          or null. Returns null (not throws) on an invalid ObjectId
 *          string so the caller's "not found" branch handles it the
 *          same as a well-formed id that matches no document.
 *
 * JOINS -- WHY $lookup AND NOT POPULATE
 *
 *   Mongoose's .populate() is a post-query Mongoose-layer operation:
 *   it does an extra round-trip per ref and only narrows the returned
 *   sub-document at read time. For an admin list with N rows, that is
 *   N+2 round-trips. The aggregation $lookup form executes the join
 *   server-side in a single round-trip, and the subsequent $project
 *   narrows each joined document to the two or three fields the wire
 *   shape actually carries. This is the pattern the codebase already
 *   uses for the matching engine's candidate read (see
 *   matching.admin.repository.ts if it has one, or the analogous
 *   pattern in the provider lead read).
 *
 *   The $lookup runs AFTER $skip and $limit -- never before. A join
 *   on the full collection then a slice would be a quadratic waste;
 *   a slice then a join is linear in page size. If this ever has to
 *   change (e.g. to sort by a joined field), the sort key must move
 *   into the aggregation pipeline and the primary sort must still be
 *   done before $lookup where possible.
 *
 * FILTER SEMANTICS
 *
 *   Both filter axes are optional and independent:
 *
 *     verificationStatus -- 'pending' | 'verified' | 'rejected'
 *     status             -- 'active' | 'paused' | 'suspended'
 *
 *   Undefined means "no filter on this axis" -- the caller passes
 *   `{}` to get every row. The two axes combine with AND, matching
 *   the two-tab-row UI where each row's selection narrows the other
 *   (handoff v29, lesson 398).
 *
 *   The filter query is deliberately NOT using `$or: [{ field: x },
 *   { field: { $exists: false } }]` for legacy rows that predate the
 *   verificationStatus field. That pattern is tempting but wrong: it
 *   silently merges "matches the filter" with "has no value yet",
 *   which turns a bug into a feature nobody asked for. The correct
 *   fix is a one-time backfill (see the note at the top of the
 *   response that delivered this file), not defensive filter code
 *   that runs forever.
 *
 * LEAN DOCS, FLATTENED AT THE PROJECTION LAYER
 *
 *   The repository returns plain lean objects -- no Mongoose
 *   documents, no hydrated models. Field flattening (joined
 *   `user.name` -> `name`) happens in the aggregation's $project
 *   stage, not in the service. The service's mapper is therefore a
 *   trivial rename (`_id` -> `id`, `ObjectId` -> `string`,
 *   `Date` -> ISO string), and the joins never leak past this file.
 *
 *   `servicesCount` is projected as `{ $size: '$services' }` on the
 *   list read. Pulling the full services array into every list row
 *   would bloat the payload for zero consumers -- the list column
 *   shows a count, not the array. The detail read projects the full
 *   array because the detail page renders service chips.
 *
 *   `_id` (not `id`) is the identifier in the returned shape. The
 *   conversion to the wire string `id` is a service concern. Same
 *   boundary as the admin-user.repository.
 *
 * WHAT THIS FILE DOES NOT DO
 *
 *   - No mutation of any kind. Read-only.
 *   - No wire-shape construction. The service owns the mapper.
 *   - No auth. Every caller of this file is downstream of
 *     `authenticate + authorize('admin')` at the routes layer.
 *   - No populating `verifiedByUserId` into the LIST read. The
 *     summary DTO does not carry the verifier -- only the detail
 *     view does. Adding the join to the list read would be dead
 *     weight.
 *
 * COLLECTION NAMES
 *
 *   The $lookup `from` strings are MongoDB collection names, not
 *   Mongoose model names. They must match the `collection` option on
 *   each model:
 *
 *     provider_profiles   -- ProviderProfile.model.ts (verified)
 *     users               -- standard Mongoose pluralization of User
 *     cities              -- standard Mongoose pluralization of City
 *
 *   If a future model sets a custom `collection` name, this file is
 *   the first place to update.
 */

import type {
  ProviderStatus,
  ProviderVerificationStatus,
  SubscriptionTier,
} from '@businessplus/shared-types';

import { Types, type QueryFilter } from 'mongoose';

import {
  ProviderProfile,
  type ProviderProfileSchema,
} from '../../shared/models/ProviderProfile.model';

// -----------------------------------------------------------------------
// Public filter and result shapes
// -----------------------------------------------------------------------

/**
 * The two-axis filter the admin list accepts. Both fields are optional;
 * an empty object means "no filter on any axis". Both axes are ANDed
 * together when both are present.
 */
export interface AdminProviderFilter {
  readonly verificationStatus?: ProviderVerificationStatus;
  readonly status?: ProviderStatus;
}

/**
 * One row on the admin list. Every field here is exactly what the
 * `AdminProviderSummary` DTO carries, minus the ObjectId-to-string and
 * Date-to-ISO conversions the service performs.
 *
 *   `servicesCount` (not `services`) -- see the "LEAN DOCS" note in
 *   the file header for why the full array is projected out at the
 *   list layer.
 */
export interface AdminProviderListRow {
  readonly _id: Types.ObjectId;
  readonly userId: Types.ObjectId;
  readonly cityId: Types.ObjectId;
  readonly name: string;
  readonly email: string;
  readonly avatarUrl: string | null;
  readonly cityName: string;
  readonly verificationStatus: ProviderVerificationStatus;
  readonly status: ProviderStatus;
  readonly tier: SubscriptionTier;
  readonly rating: number;
  readonly ratingCount: number;
  readonly completedJobs: number;
  readonly servicesCount: number;
  readonly lastLeadAt: Date | null;
  readonly createdAt: Date;
}

/**
 * The detail page payload. Extends the list row with every field the
 * detail view carries. `services` is the full array; `servicesCount`
 * is intentionally omitted here because the detail view renders the
 * array itself and the count would be redundant.
 */
export interface AdminProviderDetailRow {
  readonly _id: Types.ObjectId;
  readonly userId: Types.ObjectId;
  readonly cityId: Types.ObjectId;
  readonly name: string;
  readonly email: string;
  readonly avatarUrl: string | null;
  readonly cityName: string;
  readonly verificationStatus: ProviderVerificationStatus;
  readonly status: ProviderStatus;
  readonly tier: SubscriptionTier;
  readonly rating: number;
  readonly ratingCount: number;
  readonly completedJobs: number;
  readonly services: Types.ObjectId[];
  readonly location: {
    readonly type: 'Point';
    readonly coordinates: [number, number];
  };
  readonly serviceRadiusKm: number | null;
  readonly verificationRejectedReason: string | null;
  readonly verifiedAt: Date | null;
  readonly verifiedByUserId: Types.ObjectId | null;
  readonly verifierName: string | null;
  readonly lastLeadAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * Paginated list result. `total` is the count BEFORE skip/limit was
 * applied -- it drives the pagination control, not the current page
 * length.
 */
export interface AdminProviderListResult {
  readonly items: readonly AdminProviderListRow[];
  readonly total: number;
}

// -----------------------------------------------------------------------
// Filter builder (internal)
// -----------------------------------------------------------------------

/**
 * Translate the two-axis filter into a Mongo query. Undefined axes are
 * omitted entirely so an empty filter produces `{}` (match all) rather
 * than an explicit null comparison.
 *
 * Not exported -- callers pass `AdminProviderFilter` to the public
 * functions and this translation stays an implementation detail.
 */
function buildAdminProviderFilter(
  filter: AdminProviderFilter,
): QueryFilter<ProviderProfileSchema> {
  const q: QueryFilter<ProviderProfileSchema> = {};
  if (filter.verificationStatus !== undefined) {
    q.verificationStatus = filter.verificationStatus;
  }
  if (filter.status !== undefined) {
    q.status = filter.status;
  }
  return q;
}

// -----------------------------------------------------------------------
// Count
// -----------------------------------------------------------------------

/**
 * Total rows matching the filter. Hits the
 * `verification_status_availability` compound index when one or both
 * axes are set; hits a collection scan only when the filter is empty,
 * which is the "show me everything" case the admin console opens with
 * (and which is bounded by the size of the providers collection, not
 * the platform).
 */
export async function countAdminProviders(
  filter: AdminProviderFilter,
): Promise<number> {
  return ProviderProfile.countDocuments(buildAdminProviderFilter(filter));
}

// -----------------------------------------------------------------------
// List
// -----------------------------------------------------------------------

/**
 * Paginated list read. Executes in a single aggregation round-trip:
 * match, sort, slice, then join.
 *
 * The $lookup stages run AFTER $limit, so the join cost is bounded by
 * the page size, not the collection. See the file header.
 *
 * Returns `items` and the pre-slice `total`. The caller (service)
 * shapes the paginated envelope.
 */
export async function listAdminProviders(
  filter: AdminProviderFilter,
  page: number,
  pageSize: number,
): Promise<AdminProviderListResult> {
  const query = buildAdminProviderFilter(filter);

  // Math.max(1, ...) guards against page=0 from a hand-typed URL. The
  // controller also normalizes, but this is the last line of defense
  // before the wrong skip hits Mongo.
  const safePage = Math.max(1, Math.floor(page));
  const safeSize = Math.max(1, Math.floor(pageSize));
  const skip = (safePage - 1) * safeSize;

  const [items, total] = await Promise.all([
    ProviderProfile.aggregate<AdminProviderListRow>([
      { $match: query },
      { $sort: { createdAt: -1 } },
      { $skip: skip },
      { $limit: safeSize },

      // Join the User (identity -- name, email, avatar).
      {
        $lookup: {
          from: 'users',
          localField: 'userId',
          foreignField: '_id',
          as: 'userArr',
        },
      },
      {
        $unwind: {
          path: '$userArr',
          preserveNullAndEmptyArrays: true,
        },
      },

      // Join the City (display name only).
      {
        $lookup: {
          from: 'cities',
          localField: 'cityId',
          foreignField: '_id',
          as: 'cityArr',
        },
      },
      {
        $unwind: {
          path: '$cityArr',
          preserveNullAndEmptyArrays: true,
        },
      },

      // Narrow and flatten. `servicesCount` replaces the array.
      {
        $project: {
          _id: 1,
          userId: 1,
          cityId: 1,
          name: '$userArr.name',
          email: '$userArr.email',
          avatarUrl: '$userArr.avatarUrl',
          cityName: '$cityArr.name',
          verificationStatus: 1,
          status: 1,
          tier: 1,
          rating: 1,
          ratingCount: 1,
          completedJobs: 1,
          servicesCount: { $size: '$services' },
          lastLeadAt: 1,
          createdAt: 1,
        },
      },
    ]),
    countAdminProviders(filter),
  ]);

  return { items, total };
}

// -----------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------

/**
 * Single-provider read with three joins:
 *
 *   users  -- via userId,     for name / email / avatarUrl
 *   cities -- via cityId,     for cityName
 *   users  -- via verifiedByUserId, for verifierName (nullable)
 *
 * Returns null on:
 *   - a malformed id string (fails Types.ObjectId.isValid)
 *   - a well-formed id that matches no document
 *   - a document whose joins all fail (still returns the row with
 *     null-able joined fields -- see preserveNullAndEmptyArrays)
 *
 * The caller (service) treats all three null cases as USER_NOT_FOUND.
 * This is deliberate: "id is garbage" and "id is valid but the row
 * was deleted" are not distinguishable to a client and should not be
 * leaked as different error codes -- both return 404 with the same
 * message (see admin-user.service for the analogous convention).
 */
export async function findAdminProviderById(
  id: string,
): Promise<AdminProviderDetailRow | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const rows = await ProviderProfile.aggregate<AdminProviderDetailRow>([
    { $match: { _id: new Types.ObjectId(id) } },

    // User (identity).
    {
      $lookup: {
        from: 'users',
        localField: 'userId',
        foreignField: '_id',
        as: 'userArr',
      },
    },
    {
      $unwind: {
        path: '$userArr',
        preserveNullAndEmptyArrays: true,
      },
    },

    // City (display name).
    {
      $lookup: {
        from: 'cities',
        localField: 'cityId',
        foreignField: '_id',
        as: 'cityArr',
      },
    },
    {
      $unwind: {
        path: '$cityArr',
        preserveNullAndEmptyArrays: true,
      },
    },

    // Verifier (nullable). Runs even when verifiedByUserId is null --
    // the $lookup on null localField yields an empty array, which
    // preserveNullAndEmptyArrays then leaves as a missing field, and
    // the $project's `verifierName` becomes null. One query, no
    // conditional branch.
    {
      $lookup: {
        from: 'users',
        localField: 'verifiedByUserId',
        foreignField: '_id',
        as: 'verifierArr',
      },
    },
    {
      $unwind: {
        path: '$verifierArr',
        preserveNullAndEmptyArrays: true,
      },
    },

    {
      $project: {
        _id: 1,
        userId: 1,
        cityId: 1,
        name: '$userArr.name',
        email: '$userArr.email',
        avatarUrl: '$userArr.avatarUrl',
        cityName: '$cityArr.name',
        verificationStatus: 1,
        status: 1,
        tier: 1,
        rating: 1,
        ratingCount: 1,
        completedJobs: 1,
        services: 1,
        location: 1,
        serviceRadiusKm: 1,
        verificationRejectedReason: 1,
        verifiedAt: 1,
        verifiedByUserId: 1,
        verifierName: '$verifierArr.name',
        lastLeadAt: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    },
  ]);

  return rows[0] ?? null;
}