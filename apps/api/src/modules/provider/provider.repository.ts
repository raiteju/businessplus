/**
 * @businessplus/api — provider repository (data access)
 *
 * The ONLY module that imports the `ProviderProfile` model for reads
 * and writes on behalf of the API. Services call these functions;
 * they never touch Mongoose directly. Same discipline as every other
 * repository in the codebase: lean returns, explicit ObjectId
 * validation, no throws for expected "not found" paths.
 *
 * WHAT THIS FILE OWNS
 *
 *   Provider CRUD against `provider_profiles`:
 *     - Create the profile (register stub OR fully-formed from seed/admin)
 *     - Look up by userId (primary access path — auth-protected endpoints)
 *     - Look up by profile _id (admin-only)
 *     - Partial update (services, location, radius, status, tier, stats)
 *     - Status / tier narrow setters (used by admin and Phase 8.4 subscription)
 *     - Hard delete (admin rollback only — see deleteProfileByUserId)
 *
 * WHAT THIS FILE DOES NOT OWN
 *
 *   - Role checks ("is this user actually a provider?"). The service
 *     layer verifies `User.role === 'provider'` before calling here.
 *   - City resolution / geo validation. The service passes a resolved
 *     `cityId` and a GeoJSON Point; this file trusts both.
 *   - Matching queries. `matching.repository.ts` owns `findCandidates`
 *     (the $geoNear path). This file has no geo query — only writes.
 *   - Business state transitions. Setting `status` is data access;
 *     deciding WHEN to change it (e.g. "pausing suspends leads") is
 *     service-layer policy.
 *
 * OWNERSHIP SCOPING
 *
 *   `findProfileByUserId(userId)` is the scoped read for authenticated
 *   endpoints. The userId comes from the JWT context, not from the
 *   request body — the service must never accept a userId from the
 *   client.
 *
 *   `findProfileById(profileId)` is UN-scoped and admin-only. It
 *   exists so admin tooling can inspect a profile by its primary key
 *   without first resolving the userId.
 *
 * HARD DELETE (deleteProfileByUserId)
 *
 *   The `ProviderProfile` model has NO soft-delete field. Deleting a
 *   profile removes the row. The User row is NOT touched — the
 *   correct deletion flow is: (1) set `User.status = 'deleted'` via
 *   the auth service, (2) optionally hard-delete the profile if the
 *   admin wants the provider's services gone from matching. The
 *   matching engine reads `ProviderProfile.status = 'active'`, so a
 *   suspended profile is already excluded. Hard-delete is for admin
 *   rollback of a bad onboarding, not for normal suspension.
 *
 *   Historically-orphaned `LeadAssignment` rows reference the User by
 *   `providerId`, not the ProviderProfile. They survive a hard-delete
 *   and continue to render in admin views — that is the intended
 *   behavior (audit trail survives entity deletion).
 *
 * OBJECTID CONVERSION
 *
 *   All public functions accept string IDs (matching how the JWT
 *   context and wire contracts represent them) and convert to
 *   ObjectId internally. Invalid IDs produce `null` from read
 *   functions and a thrown Error from write functions — the read
 *   contract is "not found", the write contract is "you passed
 *   garbage, that's a bug".
 *
 * TYPES IMPORT — RUNTIME
 *
 *   `Types` is imported as a value because this file calls
 *   `new Types.ObjectId(...)` and `Types.ObjectId.isValid(...)` at
 *   runtime. See Lesson #16.
 */

import { Types } from 'mongoose';

import type { SubscriptionTier } from '@businessplus/shared-types';

import {
  ProviderProfile,
  type ProviderProfileSchema,
} from '../../shared/models/ProviderProfile.model';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The lean document shape returned by every read in this file.
 *
 * Derived from the Mongoose document interface — the model is the
 * single source of truth for the shape. If `ProviderProfileSchema`
 * changes, this alias follows automatically.
 */
export type LeanProviderProfile = ProviderProfileSchema;

/**
 * The provider-side status union, derived from the model so it stays
 * in lockstep. `ProviderProfileSchema['status']` resolves to
 * `'active' | 'paused' | 'suspended'` — no local redeclaration, no
 * drift risk.
 */
export type ProviderStatus = ProviderProfileSchema['status'];

/**
 * Input shape for a GeoJSON Point. Uses a mutable tuple for
 * `coordinates` because Mongoose's schema declares the field as
 * `[number, number]` (mutable); a `readonly` tuple here would fail
 * to typecheck at the write site.
 *
 * Coordinate order is `[longitude, latitude]` per the GeoJSON spec
 * (and MongoDB's 2dsphere index). Swap them and the point lands off
 * the coast of Somalia instead of Dubai — silently, with no error.
 */
export interface GeoJsonPointInput {
  readonly type: 'Point';
  readonly coordinates: [number, number];
}

/**
 * Input to `createProfile`. Every field except `userId`, `cityId`, and
 * `location` is optional and falls back to the model's default.
 *
 * Two call shapes are anticipated:
 *
 *   1. Register stub: `{ userId, cityId, location }`.
 *      The auth service seeds `location` from the city center, leaves
 *      `services: []`, and lets the model default `status: 'active'`
 *      and `tier: 'full'`. Result: a profile that exists (so the 1:1
 *      with User holds) but is not matchable (empty services → no
 *      candidates in `findCandidates`).
 *
 *   2. Seed / admin: all fields supplied. Used by `seed-providers.ts`
 *      to create realistic test providers, and by admin tooling when
 *      backfilling a provider who onboarded out-of-band.
 *
 * `location` is required even for the stub — the model declares it
 * required, and a provider without any geo point cannot be matched
 * under any circumstance. The stub flow uses the city center as the
 * initial placeholder; the provider overwrites it via
 * `PATCH /provider/profile` when they set their actual base.
 */
export interface CreateProviderProfileInput {
  readonly userId: string;
  readonly cityId: string;
  readonly location: GeoJsonPointInput;
  readonly services?: readonly string[];
  readonly serviceRadiusKm?: number | null;
  readonly tier?: SubscriptionTier;
  readonly status?: ProviderStatus;
}

/**
 * Input to `updateProfileByUserId`. Every field is optional; omitted
 * fields are left untouched. An explicit `null` on `serviceRadiusKm`
 * or `lastLeadAt` clears the field, distinguishing "set to null" from
 * "don't change".
 *
 * `userId` is NOT in the patch — the userId is the lookup key and is
 * immutable. To transfer a profile to a different user (which should
 * never happen — the 1:1 invariant is enforced by a unique index),
 * delete and recreate.
 *
 * `rating`, `ratingCount`, `completedJobs`, and `lastLeadAt` are
 * typically updated by system processes (Phase 9 review recompute,
 * worker-side last-lead stamp, etc.). Including them here lets those
 * processes call a single update method instead of opening a
 * dedicated narrower path.
 */
export interface UpdateProviderProfilePatch {
  readonly cityId?: string;
  readonly services?: readonly string[];
  readonly location?: GeoJsonPointInput;
  readonly serviceRadiusKm?: number | null;
  readonly status?: ProviderStatus;
  readonly tier?: SubscriptionTier;
  readonly rating?: number;
  readonly ratingCount?: number;
  readonly completedJobs?: number;
  readonly lastLeadAt?: Date | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Create
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Insert a new provider profile.
 *
 * The `{ userId: 1 }` unique index on the model makes a duplicate
 * insert fail with E11000 — that is a real bug (register flow ran
 * twice for the same user, or an admin double-clicked), so we do NOT
 * catch and swallow. The caller (auth.service.ts or the provider
 * service) translates E11000 into a clean 409 if it wants to.
 *
 * `services` strings are converted to ObjectIds here. Any invalid ID
 * throws — the caller is responsible for passing valid service IDs.
 * Silently skipping invalid entries would hide data-entry bugs.
 *
 * Returns the inserted document as a lean object so callers can
 * immediately return it in a wire response without a second read.
 */
export async function createProfile(
  input: CreateProviderProfileInput,
): Promise<LeanProviderProfile> {
  if (!Types.ObjectId.isValid(input.userId)) {
    throw new Error(
      `createProfile: invalid userId '${input.userId}'. Callers must ` +
        `pass a valid ObjectId string (typically from the JWT context).`,
    );
  }
  if (!Types.ObjectId.isValid(input.cityId)) {
    throw new Error(
      `createProfile: invalid cityId '${input.cityId}'. Callers must ` +
        `resolve the city before calling this function.`,
    );
  }

  const doc = await ProviderProfile.create({
    userId: new Types.ObjectId(input.userId),
    cityId: new Types.ObjectId(input.cityId),
    services: toObjectIdArray(input.services ?? []),
    location: {
      type: input.location.type,
      coordinates: [
        input.location.coordinates[0],
        input.location.coordinates[1],
      ],
    },
    ...(input.serviceRadiusKm !== undefined
      ? { serviceRadiusKm: input.serviceRadiusKm }
      : {}),
    ...(input.tier !== undefined ? { tier: input.tier } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
  });

  return doc.toObject() as LeanProviderProfile;
}

// ─────────────────────────────────────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch the profile owned by a user. Returns `null` when the userId is
 * invalid, when the user has no provider profile, or when the profile
 * was hard-deleted.
 *
 * This is the primary read for authenticated provider endpoints. The
 * userId ALWAYS comes from `req.user.userId` (JWT), never from the
 * request body — never trust a client-supplied user identifier.
 */
export async function findProfileByUserId(
  userId: string,
): Promise<LeanProviderProfile | null> {
  if (!Types.ObjectId.isValid(userId)) {
    return null;
  }
  return ProviderProfile.findOne({ userId: new Types.ObjectId(userId) })
    .lean<LeanProviderProfile>()
    .exec();
}

/**
 * Fetch a profile by its primary key. UN-scoped — the caller (admin
 * endpoints only) is responsible for the access decision.
 */
export async function findProfileById(
  profileId: string,
): Promise<LeanProviderProfile | null> {
  if (!Types.ObjectId.isValid(profileId)) {
    return null;
  }
  return ProviderProfile.findById(new Types.ObjectId(profileId))
    .lean<LeanProviderProfile>()
    .exec();
}

/**
 * Count active profiles in a city. Used by analytics and admin
 * dashboards ("how many providers do we have in Dubai right now?").
 *
 * Uses the `city_status_services` index's `cityId + status` prefix.
 * The `services` component of that index is not needed here, so the
 * query is a prefix scan — cheap.
 */
export async function countActiveProfilesByCity(
  cityId: string,
): Promise<number> {
  if (!Types.ObjectId.isValid(cityId)) {
    return 0;
  }
  return ProviderProfile.countDocuments({
    cityId: new Types.ObjectId(cityId),
    status: 'active',
  }).exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Writes — partial update
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Apply a partial update to a profile. Returns the post-update lean
 * document, or `null` when the userId did not resolve.
 *
 * `undefined` in the patch means "don't touch this field"; `null` on
 * a nullable field (serviceRadiusKm, lastLeadAt) means "explicitly
 * clear it". This distinction is why we build the `$set` map with
 * conditional checks instead of passing the patch directly —
 * Mongoose would silently drop `undefined` values and treat `null` as
 * a set, which happens to be what we want here but only by accident,
 * and the semantics should be explicit.
 *
 * No validation of rating/ratingCount/completedJobs here — those are
 * non-negative by schema and any out-of-range value is a caller bug
 * that surfaces loudly at insert time.
 */
export async function updateProfileByUserId(
  userId: string,
  patch: UpdateProviderProfilePatch,
): Promise<LeanProviderProfile | null> {
  if (!Types.ObjectId.isValid(userId)) {
    return null;
  }

  const $set: Record<string, unknown> = {};

  if (patch.cityId !== undefined) {
    if (!Types.ObjectId.isValid(patch.cityId)) {
      throw new Error(
        `updateProfileByUserId: invalid cityId '${patch.cityId}'.`,
      );
    }
    $set.cityId = new Types.ObjectId(patch.cityId);
  }
  if (patch.services !== undefined) {
    $set.services = toObjectIdArray(patch.services);
  }
  if (patch.location !== undefined) {
    $set.location = {
      type: patch.location.type,
      coordinates: [
        patch.location.coordinates[0],
        patch.location.coordinates[1],
      ],
    };
  }
  if (patch.serviceRadiusKm !== undefined) {
    $set.serviceRadiusKm = patch.serviceRadiusKm;
  }
  if (patch.status !== undefined) {
    $set.status = patch.status;
  }
  if (patch.tier !== undefined) {
    $set.tier = patch.tier;
  }
  if (patch.rating !== undefined) {
    $set.rating = patch.rating;
  }
  if (patch.ratingCount !== undefined) {
    $set.ratingCount = patch.ratingCount;
  }
  if (patch.completedJobs !== undefined) {
    $set.completedJobs = patch.completedJobs;
  }
  if (patch.lastLeadAt !== undefined) {
    $set.lastLeadAt = patch.lastLeadAt;
  }

  if (Object.keys($set).length === 0) {
    // Empty patch — PATCH semantics at the HTTP layer would have
    // already rejected this with a 422, but a service could still call
    // it internally. Return the current document rather than issuing a
    // no-op write.
    return findProfileByUserId(userId);
  }

  return ProviderProfile.findOneAndUpdate(
    { userId: new Types.ObjectId(userId) },
    { $set },
    { returnDocument: 'after' },
  )
    .lean<LeanProviderProfile>()
    .exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Writes — narrow setters
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Set the provider-side availability status. Narrow wrapper around
 * `updateProfileByUserId` used by admin actions (suspend a provider)
 * and by the provider's own "pause my profile" toggle.
 *
 * Does NOT cascade — no leads are closed, no notifications are sent.
 * That orchestration belongs in the service layer.
 */
export async function setStatusByUserId(
  userId: string,
  status: ProviderStatus,
): Promise<LeanProviderProfile | null> {
  return updateProfileByUserId(userId, { status });
}

/**
 * Set the cached tier. Called by the Phase 8.4 subscription service
 * whenever a provider's `Subscription.tier` changes, so the matching
 * engine's single-query read stays in sync.
 *
 * The `tier` field is a cache — the Subscription model is the source
 * of truth. This setter is how the cache is updated.
 */
export async function setTierByUserId(
  userId: string,
  tier: SubscriptionTier,
): Promise<LeanProviderProfile | null> {
  return updateProfileByUserId(userId, { tier });
}

/**
 * Atomically add one to the provider's `completedJobs` counter.
 *
 * Called once per item transition `awarded -> completed`, from both
 * completion paths: the customer's "mark as complete" action
 * (`quote-request.service#markItemComplete`) and the worker's
 * auto-complete sweep. Callers invoke it ONLY when
 * `qrRepo.markItemComplete` returned a document, i.e. the transition
 * actually happened, so an idempotent repeat never double-counts.
 *
 * `$inc` keeps it race-safe across concurrent completions. A missing
 * profile (provider hard-deleted) is a silent no-op.
 */
export async function incrementCompletedJobsByUserId(
  userId: string,
): Promise<void> {
  if (!Types.ObjectId.isValid(userId)) {
    return;
  }
  await ProviderProfile.updateOne(
    { userId: new Types.ObjectId(userId) },
    { $inc: { completedJobs: 1 } },
  ).exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Delete
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Hard-delete a provider profile. Admin-only.
 *
 * The `ProviderProfile` model has no soft-delete field. This removes
 * the row entirely. See the file header ("HARD DELETE") for the
 * correct multi-step deletion flow and the reason orphaned
 * `LeadAssignment` rows are acceptable.
 *
 * Returns `true` when a document was deleted, `false` when no profile
 * existed for the userId (already deleted, or the userId never had
 * one — both are "no-op" outcomes the caller can treat identically).
 */
export async function deleteProfileByUserId(userId: string): Promise<boolean> {
  if (!Types.ObjectId.isValid(userId)) {
    return false;
  }
  const result = await ProviderProfile.deleteOne({
    userId: new Types.ObjectId(userId),
  }).exec();
  return result.deletedCount > 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// Internal helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Convert a list of ObjectId strings to ObjectIds. Throws on any
 * invalid entry.
 *
 * Why throw (not filter): an invalid ID in a service list is a bug —
 * either the client sent garbage that wasn't validated upstream, or
 * the caller's data is corrupt. Filtering silently would let the bug
 * ship as "provider has fewer services than expected," which is a
 * much harder failure to diagnose than a loud error at the write
 * site.
 */
function toObjectIdArray(ids: readonly string[]): Types.ObjectId[] {
  const result: Types.ObjectId[] = [];
  for (const id of ids) {
    if (!Types.ObjectId.isValid(id)) {
      throw new Error(
        `toObjectIdArray: invalid ObjectId '${id}'. Service IDs must ` +
          `be validated before reaching the repository.`,
      );
    }
    result.push(new Types.ObjectId(id));
  }
  return result;
}