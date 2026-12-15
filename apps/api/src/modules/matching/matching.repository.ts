/**
 * @businessplus/api — matching repository
 *
 * Data access for the matching engine and provider-lead surfaces.
 * Pure I/O: no scoring, no eligibility rules, no queue writes. Those
 * belong in `matching.service.ts` (File 5).
 *
 * WHY A DEDICATED REPOSITORY (NOT INLINE QUERIES IN THE SERVICE)
 *
 *   The matching engine reads from `provider_profiles` and writes to
 *   `lead_assignments` + `lead_events`. Splitting these behind a
 *   repository:
 *
 *     1. Keeps the service layer testable — score math can be unit-
 *        tested against `CandidateProvider` stubs without a Mongo
 *        connection.
 *
 *     2. Gives the schema a single point of contact. If `LeadAssignment`
 *        gains a field (e.g. `quoteRequestVersion`), the repository
 *        absorbs the change and the service stays untouched.
 *
 *     3. Matches the folder rule (`modules/<feature>/matching.repository.ts`)
 *        established in Phases 2–6.
 *
 * CANDIDATE DISCOVERY — WHY `$geoNear` (NOT `$near`)
 *
 *   `$near` returns documents sorted by distance but does NOT return
 *   the distance itself. We need the distance on every candidate row
 *   because (a) `LeadAssignment.distanceMeters` is required, and
 *   (b) the scoring function breaks ties by proximity. `$geoNear` is
 *   an aggregation stage that materializes the distance into a named
 *   field, so a single round-trip returns both the sorted list and
 *   the per-candidate distance.
 *
 *   `$geoNear` MUST be the first stage of the pipeline — MongoDB
 *   requires this. All filtering therefore happens inside its `query`
 *   option (a normal find predicate) rather than as separate `$match`
 *   stages. That predicate is served by the compound index
 *   `{ cityId, status, services }` on `provider_profiles`; the
 *   `location_2dsphere` index drives the geo sort.
 *
 * VERIFICATION GATE
 *
 *   Only providers with `verificationStatus: 'verified'` are
 *   candidates. Pending and rejected providers never receive leads,
 *   whatever their `status`. The field is not in the compound index;
 *   it is applied as a residual filter on the rows the index returns,
 *   which is cheap at per-city candidate volumes.
 *
 * CROSS-MODULE READS
 *
 *   This repository deliberately does NOT read `QuoteRequest` or
 *   `Address`. The service layer assembles the context (serviceId,
 *   cityId, job geo point, refNumber) from those models' own
 *   repositories and passes them in. Keeping the matching repository
 *   narrow avoids the circular-import trap that develops when two
 *   repositories start reaching into each other's collections.
 *
 * STATE TRANSITION HELPERS
 *
 *   `updateAssignmentState` is a thin atomic `$set` wrapper — it does
 *   NOT validate the transition. Transition legality (e.g. `won` is
 *   terminal) is enforced in the service layer, which also writes the
 *   corresponding `LeadEvent` in the same call site. The repository's
 *   only job is: apply the update, return the new document, or null.
 *
 *   No creation-time `LeadEvent` is written here. The `LeadAssignment`
 *   document's existence (with `state: 'assigned'`) IS the record of
 *   the initial assignment. Events begin at the first transition
 *   (`assigned → notified`) — this mirrors the contract's `LeadState`
 *   union having no `null`/`created` sentinel.
 *
 * ESM import note:
 *   `Types` is used as a type only (no `new Types.ObjectId()` calls in
 *   this file), so it imports via `import type`. See Lesson #16.
 */

import type { LeadState, SubscriptionTier } from '@businessplus/shared-types';

import type { Types } from 'mongoose';

import {
  LeadAssignment,
  type LeadAssignmentDocument,
} from '../../shared/models/LeadAssignment.model';

import {
  LeadEvent,
  type LeadEventDocument,
} from '../../shared/models/LeadEvent.model';

import { ProviderProfile } from '../../shared/models/ProviderProfile.model';

// ─────────────────────────────────────────────────────────────────────────────
// Local constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Terminal states — a `LeadAssignment` in one of these has closed and
 * cannot transition further. Declared locally because the contract
 * package does not currently export `TerminalLeadState` and the model
 * file keeps its copy private. Extract to `shared-config` in a later
 * phase; flag it in the v8 handoff.
 */
const TERMINAL_LEAD_STATES: readonly LeadState[] = [
  'won',
  'lost',
  'expired',
  'declined',
];

/**
 * Hard upper bound on candidates per item. The service requests a
 * limit, but this caps the request to prevent an accidental
 * `limit: 100000` from blowing the worker's memory. The 3-Match
 * algorithm only needs a handful of names per item to pick top-3
 * from; 50 is a comfortable margin for tie-breaking.
 */
const MAX_CANDIDATES_PER_ITEM = 50;

// ─────────────────────────────────────────────────────────────────────────────
// Candidate discovery
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Input to `findCandidates`. Every field is a hard filter except
 * `limit`, which caps the result size.
 *
 *   - `serviceId` — the service the item is for. Candidate profiles
 *     must have this in their `services` array.
 *   - `cityId` — hard boundary. Providers registered in another city
 *     are never matched, even if geographically close (e.g. Sharjah
 *     next to Dubai).
 *   - `jobGeoPoint` — GeoJSON Point of the job, used as the origin
 *     for distance sort. `coordinates` is `[longitude, latitude]`.
 *   - `maxDistanceMeters` — soft upper bound on distance. The service
 *     computes this from the job's city radius; per-provider overrides
 *     (`ProviderProfile.serviceRadiusKm`) are applied downstream.
 *   - `excludeProviderIds` — providers already on this item (rerun
 *     scenario) or otherwise ineligible at the call site. Optional.
 *   - `limit` — max candidates. Capped at `MAX_CANDIDATES_PER_ITEM`.
 */
export interface FindCandidatesInput {
  readonly serviceId: Types.ObjectId;
  readonly cityId: Types.ObjectId;
  readonly jobGeoPoint: {
    readonly type: 'Point';
    readonly coordinates: readonly [number, number];
  };
  readonly maxDistanceMeters: number;
  readonly excludeProviderIds?: readonly Types.ObjectId[];
  readonly limit?: number;
}

/**
 * A single candidate provider profile, projected down to only the
 * fields the scoring function needs. Lean by design — no bio, no
 * avatar, no audit fields — to keep the working set small in the
 * worker process.
 *
 *   - `profileId` is `ProviderProfile._id`. Used for diagnostics and
 *     potential future linkage.
 *   - `providerId` is `ProviderProfile.userId` — the provider's User
 *     ID. This is what gets written to `LeadAssignment.providerId`
 *     and what the queue job carries.
 */
export interface CandidateProvider {
  readonly profileId: Types.ObjectId;
  readonly providerId: Types.ObjectId;
  readonly cityId: Types.ObjectId;
  readonly distanceMeters: number;
  readonly rating: number;
  readonly ratingCount: number;
  readonly completedJobs: number;
  readonly tier: SubscriptionTier;
  readonly lastLeadAt: Date | null;
  readonly serviceRadiusKm: number | null;
}

/**
 * Raw shape returned by the aggregation pipeline before mapping into
 * `CandidateProvider`. The only difference is `_id` (Mongo's field)
 * vs. `profileId` (our field) — kept as a separate type so the
 * aggregation's generic parameter stays honest.
 */
interface CandidateRaw {
  readonly _id: Types.ObjectId;
  readonly userId: Types.ObjectId;
  readonly cityId: Types.ObjectId;
  readonly distanceMeters: number;
  readonly rating: number;
  readonly ratingCount: number;
  readonly completedJobs: number;
  readonly tier: SubscriptionTier;
  readonly lastLeadAt: Date | null;
  readonly serviceRadiusKm: number | null;
}

/**
 * Find candidate provider profiles for a job. Returns candidates
 * sorted by ascending distance; the service re-sorts by weighted
 * score. Filtering by `excludeProviderIds` (if provided) happens in
 * the `$geoNear.query` predicate so we don't waste pipeline slots.
 */
export async function findCandidates(
  input: FindCandidatesInput,
): Promise<readonly CandidateProvider[]> {
  const limit = Math.min(
    input.limit ?? MAX_CANDIDATES_PER_ITEM,
    MAX_CANDIDATES_PER_ITEM,
  );

  const query: Record<string, unknown> = {
    cityId: input.cityId,
    status: 'active',
    verificationStatus: 'verified',
    services: input.serviceId,
  };

  if (input.excludeProviderIds && input.excludeProviderIds.length > 0) {
    query.userId = { $nin: input.excludeProviderIds };
  }

  const rows = await ProviderProfile.aggregate<CandidateRaw>([
    {
      $geoNear: {
        near: {
          type: 'Point',
          coordinates: [
            input.jobGeoPoint.coordinates[0],
            input.jobGeoPoint.coordinates[1],
          ],
        },
        distanceField: 'distanceMeters',
        maxDistance: input.maxDistanceMeters,
        spherical: true,
        key: 'location',
        query,
      },
    },
    {
      $project: {
        _id: 1,
        userId: 1,
        cityId: 1,
        distanceMeters: 1,
        rating: 1,
        ratingCount: 1,
        completedJobs: 1,
        tier: 1,
        lastLeadAt: 1,
        serviceRadiusKm: 1,
      },
    },
    { $limit: limit },
  ]).exec();

  return rows.map((row) => ({
    profileId: row._id,
    providerId: row.userId,
    cityId: row.cityId,
    distanceMeters: row.distanceMeters,
    rating: row.rating,
    ratingCount: row.ratingCount,
    completedJobs: row.completedJobs,
    tier: row.tier,
    lastLeadAt: row.lastLeadAt,
    serviceRadiusKm: row.serviceRadiusKm,
  }));
}

// ─────────────────────────────────────────────────────────────────────────────
// Assignment writes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Input to `insertAssignments`. One row per (item, chosen provider).
 * `state` is not accepted — the schema defaults it to `'assigned'`,
 * and the matching engine never inserts a row in any other initial
 * state.
 */
export interface InsertAssignmentInput {
  readonly quoteRequestId: Types.ObjectId;
  readonly itemId: Types.ObjectId;
  readonly refNumber: string;
  readonly providerId: Types.ObjectId;
  readonly cityId: Types.ObjectId;
  readonly rank: number;
  readonly score: number;
  readonly distanceMeters: number;
  readonly tierAtAssignment: string;
}

/**
 * Insert a batch of assignments in one round-trip.
 *
 * Uses `insertMany` with `ordered: true` (default) — a duplicate-key
 * error on any row aborts the batch. This is intentional: the unique
 * `{ quoteRequestId, itemId, providerId }` index makes E11000 mean a
 * real bug (concurrent rerun, or the service forgot to exclude
 * existing providers). Failing loud beats silently skipping rows.
 *
 * On success, returns the inserted documents in the order they were
 * passed in. Mongoose populates `_id` and `createdAt` / `updatedAt`
 * before returning, so callers can use them immediately.
 */
export async function insertAssignments(
  inputs: readonly InsertAssignmentInput[],
): Promise<readonly LeadAssignmentDocument[]> {
  if (inputs.length === 0) {
    return [];
  }
  const docs = await LeadAssignment.insertMany(inputs, { ordered: true });
  return docs;
}

// ─────────────────────────────────────────────────────────────────────────────
// Assignment reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Ranked shortlist for one item. Sorted by `rank` ascending — the
 * canonical view of "who was matched for this item, in order".
 * Served by the `qr_item_rank` index.
 */
export async function findAssignmentsByItem(
  quoteRequestId: Types.ObjectId,
  itemId: Types.ObjectId,
): Promise<readonly LeadAssignmentDocument[]> {
  return LeadAssignment.find({ quoteRequestId, itemId })
    .sort({ rank: 1 })
    .exec();
}

/**
 * Single assignment by ID. Used by the provider lead detail endpoint
 * and by the state-transition paths in the service. Returns `null`
 * when not found — the caller decides whether that is a 404 or a
 * no-op.
 */
export async function findAssignmentById(
  id: Types.ObjectId,
): Promise<LeadAssignmentDocument | null> {
  return LeadAssignment.findById(id).exec();
}

/**
 * Provider inbox. Paginated, newest-first. When `states` is provided
 * the query is scoped to that set (typically non-terminal states for
 * the "active leads" view); when omitted, all states are returned.
 *
 * Returns both the page and the total count so the caller can build a
 * `Paginated<...>` envelope without a second round-trip.
 */
export interface FindAssignmentsByProviderOptions {
  readonly states?: readonly LeadState[];
  readonly page: number;
  readonly pageSize: number;
}

export interface FindAssignmentsByProviderResult {
  readonly items: readonly LeadAssignmentDocument[];
  readonly totalItems: number;
}

export async function findAssignmentsByProvider(
  providerId: Types.ObjectId,
  options: FindAssignmentsByProviderOptions,
): Promise<FindAssignmentsByProviderResult> {
  const filter: Record<string, unknown> = { providerId };
  if (options.states && options.states.length > 0) {
    filter.state = { $in: options.states };
  }

  const skip = (options.page - 1) * options.pageSize;

  const [items, totalItems] = await Promise.all([
    LeadAssignment.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(options.pageSize)
      .exec(),
    LeadAssignment.countDocuments(filter).exec(),
  ]);

  return { items, totalItems };
}

/**
 * Count of non-terminal assignments currently held by a provider.
 * Feeds the active-lead penalty in the scoring function. Uses the
 * `provider_state_recent` index prefix.
 */
export async function countActiveAssignments(
  providerId: Types.ObjectId,
): Promise<number> {
  return LeadAssignment.countDocuments({
    providerId,
    state: { $nin: TERMINAL_LEAD_STATES },
  }).exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Assignment state writes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Input to `updateAssignmentState`. Only `id` and `toState` are
 * required; the timestamp fields are set when the caller decides the
 * transition warrants stamping them (e.g. `notifiedAt` only on
 * `assigned → notified`). Fields left `undefined` are NOT written —
 * this differs from passing `null`, which explicitly clears a value.
 */
export interface UpdateAssignmentStateInput {
  readonly id: Types.ObjectId;
  readonly toState: LeadState;
  readonly notifiedAt?: Date;
  readonly viewedAt?: Date;
  readonly quotationId?: Types.ObjectId;
  readonly closedAt?: Date;
}

/**
 * Atomic single-field-group update. Returns the post-update document,
 * or `null` if the ID did not resolve. Does NOT validate transition
 * legality — the service layer owns that check and is expected to
 * have called it before invoking this function.
 */
export async function updateAssignmentState(
  input: UpdateAssignmentStateInput,
): Promise<LeadAssignmentDocument | null> {
  const patch: Record<string, unknown> = { state: input.toState };
  if (input.notifiedAt !== undefined) {
    patch.notifiedAt = input.notifiedAt;
  }
  if (input.viewedAt !== undefined) {
    patch.viewedAt = input.viewedAt;
  }
  if (input.quotationId !== undefined) {
    patch.quotationId = input.quotationId;
  }
  if (input.closedAt !== undefined) {
    patch.closedAt = input.closedAt;
  }

  return LeadAssignment.findByIdAndUpdate(
    input.id,
    { $set: patch },
    { returnDocument: 'after' },
  ).exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Event writes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Input to `insertEvent`. Mirrors `LeadEventSchema` minus
 * `createdAt`, which Mongoose stamps.
 */
export interface InsertEventInput {
  readonly leadAssignmentId: Types.ObjectId;
  readonly quoteRequestId: Types.ObjectId;
  readonly itemId: Types.ObjectId;
  readonly providerId: Types.ObjectId;
  readonly fromState: LeadState;
  readonly toState: LeadState;
  readonly actorId: Types.ObjectId | null;
  readonly actorType: 'system' | 'provider' | 'customer' | 'admin';
  readonly metadata: Record<string, unknown>;
}

/**
 * Append a single event. There is no update/delete counterpart — the
 * `lead_events` collection is append-only by contract (see the
 * `LeadEvent.model.ts` header).
 */
export async function insertEvent(
  input: InsertEventInput,
): Promise<LeadEventDocument> {
  return LeadEvent.create(input);
}