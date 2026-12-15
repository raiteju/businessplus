/**
 * @businessplus/api - provider service (business logic)
 *
 * Orchestration layer for provider profile operations. Owns:
 *
 *   - Stub creation at registration (called by `auth.service.ts`)
 *   - Wire mapping (`LeanProviderProfile` -> `ProviderProfileView`)
 *   - PATCH semantics (empty body rejection, field-level validation,
 *     city change validation, location derivation)
 *   - Narrow internal setters (`setStatus`, `setTier`) used by admin
 *     and the Phase 8.4 subscription service
 *
 * Dependency direction:
 *   controller -> service -> repository
 *   auth.service -> service -> repository   (for the register stub)
 *   subscription.service -> service -> repository   (for tier sync)
 *   provider.service -> geo.service -> geo.repository   (for city
 *     validation on PATCH; see "CITY CHANGE" below)
 *
 * ROLE ENFORCEMENT - BY MIDDLEWARE, NOT HERE
 *
 *   Every public function assumes the caller has already verified
 *   the user is a provider (via `authorize('provider')` middleware on
 *   the route, or via the caller's own logic in the auth register
 *   path). This service does NOT query `User.role`.
 *
 * WIRE MAPPING - THE ONLY PLACE STORAGE SHAPE MEETS CONTRACT SHAPE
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
 *       ISO 8601 string on the wire.
 *
 * PATCH SEMANTICS - EMPTY BODY REJECTED AT THE SERVICE LAYER
 *
 *   The HTTP convention in this project is PATCH with an empty body
 *   returns 422. The route validator rejects most empty bodies, but
 *   internal callers (a service-to-service call) can still reach this
 *   function with `{}`. Enforcing the rule here means the invariant
 *   holds regardless of entry point.
 *
 *   Additionally: `undefined` on a nullable field means "don't
 *   change"; explicit `null` means "clear". The repository owns that
 *   distinction. This service forwards user input as-is, except for
 *   the derivation logic documented in "CITY CHANGE" below.
 *
 * CITY CHANGE - VALIDATION AND LOCATION DERIVATION
 *
 *   A provider can change their base city via PATCH. This service
 *   enforces two invariants when `cityId` is present:
 *
 *     1. VALIDATION. The new `cityId` must reference an active City
 *        document. Lookup goes through `geo.service.findActiveCityById`,
 *        which shares the geo cache (`bp:geo:city:id:<objectId>`) with
 *        the resolver -- zero extra DB cost when the city was already
 *        resolved for the current request.
 *
 *        Failure is a 422 `PROVIDER_CITY_NOT_FOUND`, not a 404. The
 *        request is well-formed; the value is not acceptable. A 404
 *        would imply the ENDPOINT is missing, which is wrong.
 *
 *     2. LOCATION DERIVATION. If the client changes `cityId` but does
 *        NOT provide an explicit `location`, this service derives
 *        `location` from the new city's center point. Rationale:
 *        `cityId` and `location` must stay consistent, or the
 *        matching engine's `$geoNear` radius filter operates against
 *        the old city's coordinates. The provider's exact address is
 *        a future geocoding slice; for now, "city center" is a valid
 *        placeholder that keeps the invariants intact.
 *
 *        If the client provides BOTH `cityId` and an explicit
 *        `location`, the explicit location wins. This supports a
 *        future client that geocodes addresses client-side.
 *
 *   SERVICE-CITY CONSISTENCY IS NOT ENFORCED HERE.
 *
 *     A provider can technically PATCH their city without also
 *     updating `services`, ending up with a services list that is
 *     not offered in the new city. This is intentionally accepted:
 *
 *       - The matching engine filters candidates by (city, service),
 *         so a provider with an inconsistent service list simply
 *         does not appear in any candidate pool for the new city.
 *         Correctness is preserved at the point of use.
 *
 *       - The provider editor (Web) re-fetches the catalog after a
 *         city change and prompts the provider to re-select. The
 *         client is the right enforcement point for a "review your
 *         services" UX prompt.
 *
 *       - Server-side enforcement would require a catalog lookup per
 *         PATCH, adding cross-module coupling (provider -> catalog)
 *         for a check the client already performs. If real-world
 *         data shows clients sending inconsistent lists, we revisit
 *         with a 422 code like `PROVIDER_SERVICE_NOT_IN_CITY`.
 *
 * STUB CREATION AT REGISTRATION
 *
 *   When a new user registers with `role: 'provider'`, the auth flow
 *   calls `createStubForProvider`. The stub carries:
 *
 *     - `services: []`             - not matchable until they add services
 *     - `location: city center`    - a valid GeoJSON point placeholder
 *     - `serviceRadiusKm: null`    - "use the city default"
 *     - model defaults             - `status: 'active'`, `tier: 'full'`,
 *                                    `rating: 0`, `completedJobs: 0`
 *
 * WIRE-LEVEL UNIQUENESS ERRORS
 *
 *   Duplicate `userId` (E11000 from the unique index) surfaces from
 *   the repository as a raw error. This service does NOT translate
 *   it -- the caller knows the context and can produce the
 *   appropriate user-facing message.
 */

import { Types } from 'mongoose';

import { ApiError } from '../../shared/core/ApiError';
import { findActiveCityById } from '../geo/geo.service';
import { findCityNamesByIds } from '../geo/geo.repository';

import { User } from '../../shared/models/User.model';

import * as providerRepo from './provider.repository';

import type {
  City,
  ProviderProfileView,
  ProviderPublicView,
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

// -----------------------------------------------------------------------------
// Wire mapping
// -----------------------------------------------------------------------------

/**
 * Convert a lean storage document to the wire contract.
 *
 * The `location` field is the only structural conversion -- everything
 * else is a direct field copy with `Date` -> ISO string coercion and
 * `ObjectId` -> string flattening.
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
 * TypeScript artifact -- the repository needs a mutable tuple because
 * Mongoose's schema declares the coordinates field as `[number, number]`.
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

// -----------------------------------------------------------------------------
// Stub creation (called from auth register)
// -----------------------------------------------------------------------------

/**
 * Create a minimal provider profile for a newly registered user.
 *
 * Called by `auth.service.register` when the chosen role is
 * `'provider'`. See "STUB CREATION AT REGISTRATION" in the file header.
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

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/**
 * Fetch the authenticated provider's own profile.
 *
 * Throws 404 if no profile exists for the userId.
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

// -----------------------------------------------------------------------------
// Updates
// -----------------------------------------------------------------------------

/**
 * Apply a PATCH update to the authenticated provider's profile.
 *
 * Semantics:
 *   - Empty body (no fields set) -> 422.
 *   - `undefined` fields -> not touched.
 *   - `null` on `serviceRadiusKm` -> explicitly clear.
 *   - `location` in wire form (`[lon, lat]`) -> converted to GeoJSON
 *     Point before hitting the repository.
 *   - `cityId` present -> validated against active cities; if the
 *     client did not also send `location`, derived from the new
 *     city's center. See "CITY CHANGE" in the file header.
 */
export async function updateOwnProfile(
  userId: string,
  input: UpdateProviderProfileInput,
): Promise<ProviderProfileView> {
  // SUSPENSION IS ADMIN-ONLY. The wire schema lets a provider set
  // 'active' or 'paused', but a provider an admin suspended must not be
  // able to lift that by sending { status: 'active' } (or 'paused').
  // Only `setStatus` (admin / system) may move a profile out of
  // 'suspended'. Other fields stay editable so the provider can still
  // keep their details current while suspended.
  if (input.status !== undefined) {
    const current = await providerRepo.findProfileByUserId(userId);
    if (current !== null && current.status === 'suspended') {
      throw ApiError.forbidden(
        'Your provider account is suspended. Please contact support.',
        { code: 'PROVIDER_SUSPENDED' },
      );
    }
  }

  // Resolve city change first (if any) -- both for validation and to
  // obtain the city center for location derivation.
  let newCity: City | null = null;
  if (input.cityId !== undefined) {
    newCity = await findActiveCityById(input.cityId);
    if (newCity === null) {
      throw ApiError.unprocessableEntity(
        'The selected city is not available',
        [`cityId: '${input.cityId}' does not reference an active city`],
        { code: 'PROVIDER_CITY_NOT_FOUND' },
      );
    }
  }

  // Build the effective input. When the client changed the city but
  // did NOT send an explicit location, derive location from the new
  // city's center point. This keeps `cityId` and `location` in sync
  // without requiring the client to know the center coordinates.
  const effectiveInput: UpdateProviderProfileInput =
    newCity !== null && input.location === undefined
      ? { ...input, location: newCity.center }
      : input;

  const patch = toRepositoryPatch(effectiveInput);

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
 */
function toRepositoryPatch(
  input: UpdateProviderProfileInput,
): UpdateProviderProfilePatch {
  const patch: {
    cityId?: string;
    services?: readonly string[];
    location?: {
      readonly type: 'Point';
      readonly coordinates: [number, number];
    };
    serviceRadiusKm?: number | null;
    status?: ProviderStatus;
  } = {};

  if (input.cityId !== undefined) {
    patch.cityId = input.cityId;
  }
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

// -----------------------------------------------------------------------------
// Internal setters (called by admin / subscription / system processes)
// -----------------------------------------------------------------------------

/**
 * Set the provider-side status. UNRESTRICTED -- accepts `'suspended'`,
 * which `UpdateProviderProfileInput` deliberately excludes.
 *
 * Called by:
 *   - Admin tooling (Phase 13) to suspend a provider
 *   - The provider's own "pause" action, routed through
 *     `updateOwnProfile` (which does enforce the restriction)
 *   - Internal system processes that need to hard-disable a provider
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

// -----------------------------------------------------------------------------
// Internals exposed to sibling services in the same module tree
// -----------------------------------------------------------------------------

/**
 * Validate ObjectId format for a list of service IDs. Exported as a
 * narrow helper so a future admin bulk-import script can reuse the
 * validation without reimplementing it.
 *
 * Currently unused; kept private to the module to satisfy
 * `noUnusedLocals` -- remove this block if a use case does not appear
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
// admin bulk-import caller does not yet exist.
void assertValidServiceIds;

// -----------------------------------------------------------------------------
// Public read
// -----------------------------------------------------------------------------

/**
 * Public, unauthenticated provider profile for `/providers/[id]`.
 *
 * `id` is the provider's USER id -- the same id quotation snapshots
 * carry as `provider.providerId`, so a quotation card can link here
 * directly.
 *
 * 404 (never 403) when the id is malformed, the profile or user does
 * not exist, the account is suspended/deleted, or the profile itself
 * is suspended -- a hidden provider is indistinguishable from a
 * missing one.
 */
export async function getPublicProfile(
  userId: string,
): Promise<ProviderPublicView> {
  const notFound = (): ApiError =>
    ApiError.notFound('Provider not found', { code: 'PROVIDER_NOT_FOUND' });

  if (!Types.ObjectId.isValid(userId)) {
    throw notFound();
  }

  const [user, profile] = await Promise.all([
    User.findById(userId)
      .select('_id name avatarUrl status')
      .lean<{
        _id: Types.ObjectId;
        name: string;
        avatarUrl: string | null;
        status: string;
      }>()
      .exec(),
    providerRepo.findProfileByUserId(userId),
  ]);

  if (
    user === null ||
    profile === null ||
    user.status === 'suspended' ||
    user.status === 'deleted' ||
    profile.status === 'suspended'
  ) {
    throw notFound();
  }

  const cityNames = await findCityNamesByIds([profile.cityId]);

  return {
    id: user._id.toString(),
    name: user.name,
    avatarUrl: user.avatarUrl ?? null,
    rating: profile.rating,
    ratingCount: profile.ratingCount,
    completedJobs: profile.completedJobs,
    cityId: profile.cityId.toString(),
    cityName: cityNames.get(profile.cityId.toString()) ?? '',
  };
}
