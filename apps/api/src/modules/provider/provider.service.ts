/**
 * @businessplus/api — provider service (business logic)
 *
 * Orchestration layer for provider profile operations. Owns:
 *
 *   - Stub creation at registration (called by `auth.service.ts`)
 *   - Wire mapping (`LeanProviderProfile` → `ProviderProfileView`)
 *   - PATCH semantics (empty body rejection, field-level validation)
 *   - Narrow internal setters (`setStatus`, `setTier`) used by admin
 *     and the Phase 8.4 subscription service
 *
 * Dependency direction:
 *   controller → service → repository
 *   auth.service → service → repository   (for the register stub)
 *   subscription.service → service → repository   (for tier sync)
 *
 * ROLE ENFORCEMENT — BY MIDDLEWARE, NOT HERE
 *
 *   Every public function assumes the caller has already verified
 *   the user is a provider (via `authorize('provider')` middleware on
 *   the route, or via the caller's own logic in the auth register
 *   path). This service does NOT query `User.role`. Reasons:
 *
 *     1. An extra DB read per call for a decision the middleware
 *        already made is pure waste.
 *
 *     2. The service layer is deliberately HTTP-agnostic — it takes
 *        typed inputs and returns typed outputs. Adding "is this
 *        user allowed?" logic here would pull authorization policy
 *        down from the boundary where it belongs.
 *
 *     3. When role-enforcement changes (e.g. a provider loses their
 *        role), the change happens in one place — the authorize
 *        middleware — not scattered across N services.
 *
 * WIRE MAPPING — THE ONLY PLACE STORAGE SHAPE MEETS CONTRACT SHAPE
 *
 *   `toProfileView` is the single conversion from `LeanProviderProfile`
 *   to `ProviderProfileView`. Two non-obvious conversions:
 *
 *     - `location`: storage uses GeoJSON Point
 *       (`{ type: 'Point', coordinates: [lon, lat] }`) because MongoDB's
 *       2dsphere index requires it. The wire contract uses a plain
 *       `[lon, lat]` tuple. Conversion happens here, nowhere else.
 *
 *     - `lastLeadAt`, `createdAt`, `updatedAt`: `Date` in storage,
 *       ISO 8601 string on the wire. Same convention as every other
 *       `toWireX` mapper in the codebase.
 *
 * PATCH SEMANTICS — EMPTY BODY REJECTED AT THE SERVICE LAYER
 *
 *   The HTTP convention in this project is PATCH with an empty body
 *   returns 422 (Locked Decision #22). The route validator rejects
 *   most empty bodies, but internal callers (a service-to-service
 *   call) can still reach this function with `{}`. Enforcing the rule
 *   here means the invariant holds regardless of entry point.
 *
 *   Additionally: `undefined` on a nullable field means "don't
 *   change"; explicit `null` means "clear". The repository owns that
 *   distinction (`UpdateProviderProfilePatch`). This service just
 *   forwards user input as-is.
 *
 * STUB CREATION AT REGISTRATION
 *
 *   When a new user registers with `role: 'provider'`, the auth flow
 *   calls `createStubForProvider` to satisfy the 1:1 invariant
 *   immediately. The stub carries:
 *
 *     - `services: []`             — not matchable until they add services
 *     - `location: city center`    — a valid GeoJSON point placeholder
 *     - `serviceRadiusKm: null`    — "use the city default"
 *     - model defaults             — `status: 'active'`, `tier: 'full'`,
 *                                    `rating: 0`, `completedJobs: 0`
 *
 *   The register flow provides the `cityId` (from `geoContext`) and
 *   the city center coordinates (loaded once for the request). This
 *   service trusts both.
 *
 *   If stub creation fails, the register flow should roll back the
 *   User insert — a provider without a profile is broken. Callers
 *   are responsible for that compensation; this service throws on
 *   failure and does not attempt partial recovery.
 *
 * WIRE-LEVEL UNIQUENESS ERRORS
 *
 *   Duplicate `userId` (E11000 from the unique index) surfaces from
 *   the repository as a raw error. This service does NOT translate
 *   it — the caller (auth.service, or a future admin provider-create
 *   endpoint) knows the context and can produce the appropriate
 *   user-facing message ("this user already has a provider profile").
 *   Wrapping it here would lose that context.
 */

import { Types } from 'mongoose';

import { ApiError } from '../../shared/core/ApiError';

import * as providerRepo from './provider.repository';

import type {
  ProviderProfileView,
  ProviderStatus,
  SubscriptionTier,
  UpdateProviderProfileInput,
} from '@businessplus/shared-types';
import type { GeoPoint } from '@businessplus/shared-types';
import type {
  CreateProviderProfileInput,
  LeanProviderProfile,
  UpdateProviderProfilePatch,
} from './provider.repository';

// ─────────────────────────────────────────────────────────────────────────────
// Wire mapping
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Convert a lean storage document to the wire contract.
 *
 * The `location` field is the only structural conversion — everything
 * else is a direct field copy with `Date` → ISO string coercion and
 * `ObjectId` → string flattening.
 *
 * Trusts the invariant that `location.coordinates` is a two-element
 * `[lon, lat]` tuple — the model's validator enforces this at write
 * time, so the destructure here is safe.
 */
function toProfileView(lean: LeanProviderProfile): ProviderProfileView {
  const [lon, lat] = lean.location.coordinates;
  return {
    id: lean._id.toString(),
    userId: lean.userId.toString(),
    cityId: lean.cityId.toString(),
    services: lean.services.map((s) => s.toString()),
    location: [lon, lat] as const,
    serviceRadiusKm: lean.serviceRadiusKm,
    rating: lean.rating,
    ratingCount: lean.ratingCount,
    completedJobs: lean.completedJobs,
    tier: lean.tier,
    status: lean.status,
    lastLeadAt: lean.lastLeadAt ? lean.lastLeadAt.toISOString() : null,
    createdAt: lean.createdAt.toISOString(),
    updatedAt: lean.updatedAt.toISOString(),
  };
}

/**
 * Convert a wire `GeoPoint` (readonly tuple) to the repository's
 * input shape (mutable tuple). The readonly/mutable mismatch is a
 * TypeScript artifact — the repository needs a mutable tuple because
 * Mongoose's schema declares the coordinates field as `[number, number]`.
 *
 * Spreading into a new array is the safe way to strip readonly-ness
 * without a type assertion.
 */
function toGeoJsonInput(point: GeoPoint): {
  readonly type: 'Point';
  readonly coordinates: [number, number];
} {
  return {
    type: 'Point',
    coordinates: [point[0], point[1]],
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Stub creation (called from auth register)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Create a minimal provider profile for a newly registered user.
 *
 * Called by `auth.service.register` when the chosen role is
 * `'provider'`. The stub has no services and a placeholder location
 * (the city center) so the 1:1 invariant `User(role:provider) ↔
 * ProviderProfile` holds immediately, even before the provider fills
 * in their real details via `PATCH /provider/profile`.
 *
 * The caller must pass the target city's ID and center coordinates.
 * This function does NOT query the City model — the register flow
 * already has the resolved city from `geoContext`, and re-reading it
 * would double the DB cost for zero benefit.
 *
 * Throws on repository failure. The register flow is expected to
 * compensate (delete the User) if this fails — a provider without a
 * profile is broken state that must not persist.
 *
 * NOTE: `cityCenter` is a wire-form `GeoPoint` (`[lon, lat]`). The
 * service converts to GeoJSON Point for storage. Callers pass the
 * wire form so they don't need to know about storage details.
 */
export async function createStubForProvider(
  userId: string,
  cityId: string,
  cityCenter: GeoPoint,
): Promise<ProviderProfileView> {
  const input: CreateProviderProfileInput = {
    userId,
    cityId,
    location: toGeoJsonInput(cityCenter),
    services: [],
    serviceRadiusKm: null,
    tier: 'full',
    status: 'active',
  };

  const created = await providerRepo.createProfile(input);
  return toProfileView(created);
}

// ─────────────────────────────────────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch the authenticated provider's own profile.
 *
 * Throws 404 if no profile exists for the userId. This is the
 * expected outcome for a customer-role user who somehow reached a
 * provider-only route (the middleware should have blocked them, but
 * belt-and-suspenders). It is also the correct outcome for a
 * provider whose profile was hard-deleted by an admin.
 */
export async function getOwnProfile(
  userId: string,
): Promise<ProviderProfileView> {
  const lean = await providerRepo.findProfileByUserId(userId);
  if (!lean) {
    throw ApiError.notFound('Provider profile not found', {
      code: 'PROVIDER_PROFILE_NOT_FOUND',
    });
  }
  return toProfileView(lean);
}

// ─────────────────────────────────────────────────────────────────────────────
// Updates
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Apply a PATCH update to the authenticated provider's profile.
 *
 * Semantics:
 *   - Empty body (no fields set) → 422. Matches the project-wide
 *     "PATCH with empty body = 422" rule (Locked Decision #22).
 *   - `undefined` fields → not touched (built into the repository's
 *     `UpdateProviderProfilePatch` contract).
 *   - `null` on `serviceRadiusKm` → explicitly clear ("use city
 *     default").
 *   - `location` in wire form (`[lon, lat]`) → converted to GeoJSON
 *     Point before hitting the repository.
 *
 * Returns the post-update wire view. Does NOT re-read for a
 * consistency check — the repository's `findOneAndUpdate` with
 * `new: true` returns the committed document.
 */
export async function updateOwnProfile(
  userId: string,
  input: UpdateProviderProfileInput,
): Promise<ProviderProfileView> {
  const patch = toRepositoryPatch(input);

  if (Object.keys(patch).length === 0) {
    // PATCH with no effective fields. The route validator usually
    // catches this first, but internal callers can slip through.
    throw ApiError.unprocessableEntity(
      'No fields to update',
      ['body: at least one updatable field is required'],
      { code: 'PROVIDER_PATCH_EMPTY' },
    );
  }

  const updated = await providerRepo.updateProfileByUserId(userId, patch);
  if (!updated) {
    // The user has no profile — most likely a customer-role account
    // that bypassed the middleware, or a provider whose profile was
    // deleted mid-session.
    throw ApiError.notFound('Provider profile not found', {
      code: 'PROVIDER_PROFILE_NOT_FOUND',
    });
  }
  return toProfileView(updated);
}

/**
 * Translate the wire input into the repository's patch shape.
 *
 * Only fields that the caller actually set are copied. `location`
 * (wire tuple) is converted to the repository's GeoJSON input form.
 *
 * Returning an empty object when nothing was set lets the caller
 * (updateOwnProfile) detect the empty-body case without a second
 * pass over the input.
 */
function toRepositoryPatch(
  input: UpdateProviderProfileInput,
): UpdateProviderProfilePatch {
  const patch: {
    services?: readonly string[];
    location?: {
      readonly type: 'Point';
      readonly coordinates: [number, number];
    };
    serviceRadiusKm?: number | null;
    status?: ProviderStatus;
  } = {};

  if (input.services !== undefined) {
    patch.services = input.services;
  }
  if (input.location !== undefined) {
    patch.location = toGeoJsonInput(input.location);
  }
  if (input.serviceRadiusKm !== undefined) {
    patch.serviceRadiusKm = input.serviceRadiusKm;
  }
  if (input.status !== undefined) {
    patch.status = input.status;
  }

  return patch;
}

// ─────────────────────────────────────────────────────────────────────────────
// Internal setters (called by admin / subscription / system processes)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Set the provider-side status. UNRESTRICTED — accepts `'suspended'`,
 * which `UpdateProviderProfileInput` deliberately excludes.
 *
 * Called by:
 *   - Admin tooling (Phase 13) to suspend a provider
 *   - The provider's own "pause" action, routed through
 *     `updateOwnProfile` (which does enforce the restriction)
 *   - Internal system processes that need to hard-disable a provider
 *     without going through the normal PATCH route
 *
 * Returns the updated view. Throws 404 if the userId has no profile.
 */
export async function setStatus(
  userId: string,
  status: ProviderStatus,
): Promise<ProviderProfileView> {
  const updated = await providerRepo.setStatusByUserId(userId, status);
  if (!updated) {
    throw ApiError.notFound('Provider profile not found', {
      code: 'PROVIDER_PROFILE_NOT_FOUND',
    });
  }
  return toProfileView(updated);
}

/**
 * Set the cached tier. Called by the Phase 8.4 subscription service
 * whenever a provider's `Subscription.tier` changes.
 *
 * The `tier` field on `ProviderProfile` is a cache of the Subscription
 * source of truth. This setter exists so the cache stays in sync via
 * a single narrow call, rather than the subscription service
 * constructing a broader patch.
 *
 * Returns the updated view. Throws 404 if the userId has no profile —
 * which for the subscription service means "the provider never
 * finished onboarding", a real bug worth surfacing loudly.
 */
export async function setTier(
  userId: string,
  tier: SubscriptionTier,
): Promise<ProviderProfileView> {
  const updated = await providerRepo.setTierByUserId(userId, tier);
  if (!updated) {
    throw ApiError.notFound('Provider profile not found', {
      code: 'PROVIDER_PROFILE_NOT_FOUND',
    });
  }
  return toProfileView(updated);
}

// ─────────────────────────────────────────────────────────────────────────────
// Internals exposed to sibling services in the same module tree
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The set of ObjectIds passed to the repository when a provider
 * submits a new services list. Exported as a narrow helper so a
 * future admin bulk-import script can reuse the validation without
 * reimplementing it.
 *
 * Not used internally yet — kept here because the repository already
 * exposes `toObjectIdArray` semantics via its throw-on-invalid rule,
 * and a caller-side pre-check would duplicate the logic. If a caller
 * ever needs "all services must belong to this provider's city", that
 * check belongs in a future catalog validation step, not here.
 *
 * Currently unused; kept private to the module to satisfy
 * `noUnusedLocals` — remove this block if a use case doesn't appear
 * by Phase 8.3.
 */
function assertValidServiceIds(ids: readonly string[]): readonly string[] {
  for (const id of ids) {
    if (!Types.ObjectId.isValid(id)) {
      throw ApiError.unprocessableEntity(
        'One or more service IDs are invalid',
        [`services: '${id}' is not a valid ObjectId`],
        { code: 'PROVIDER_INVALID_SERVICE_ID' },
      );
    }
  }
  return ids;
}

// Reference the helper so `noUnusedLocals` does not fire while the
// admin bulk-import caller does not yet exist. Removed once the caller
// imports this function.
void assertValidServiceIds;