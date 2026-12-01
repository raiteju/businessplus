/**
 * @businessplus/api - provider controller (HTTP layer)
 *
 * Thin HTTP adapters over `provider.service.ts`. Two endpoints:
 *
 *   GET   /api/v1/provider/profile   - the caller's own provider profile
 *   PATCH /api/v1/provider/profile   - partial update of the same
 *
 * ALL routes authenticated AND restricted to `role: 'provider'`.
 * Role enforcement happens at the route boundary via `authorize(
 * 'provider')` middleware; this file assumes the caller has already
 * passed that gate. See `provider.service.ts` for the rationale on
 * why the service does not re-check role.
 *
 * WHY NO `:id` PARAM - "SELF" IS THE ONLY TARGET
 *
 *   These are the provider's OWN profile endpoints. The userId always
 *   comes from `req.user.userId` (JWT context) - never from a path
 *   param, never from a body field. Admin endpoints that operate on
 *   OTHER providers' profiles (suspend, force-update) are a separate
 *   module (Phase 13, `modules/admin/`) with its own controller.
 *
 *   This is deliberate: a route that accepts a target userId invites
 *   an IDOR (Insecure Direct Object Reference) if the authorization
 *   check is ever accidentally weakened. Removing the parameter
 *   removes the attack surface entirely.
 *
 * RESPONSE ENVELOPE
 *
 *   Per `@businessplus/shared-types/api.ts`, resources sit directly
 *   inside `ApiSuccessResponse.data` - no extra wrapping. So the
 *   handler returns `res.data = profile`, not `res.data = { profile }`.
 *
 *   No `sendCreated` - neither endpoint creates a resource. Profile
 *   creation happens at registration (via `auth.service` calling
 *   `createStubForProvider`); the public API never POSTs a profile.
 *
 * WHAT THIS FILE OWNS
 *
 *   1. The Zod schema for the PATCH body, exported for the routes
 *      file to wire through `validateBody`.
 *
 *   2. Request body reading (localized cast - the middleware contract
 *      says "this is already validated").
 *
 *   3. Response envelope composition.
 *
 * WHAT THIS FILE DOES NOT DO
 *
 *   - No DB access. Service layer only.
 *   - No wire mapping. Service owns storage -> wire.
 *   - No async try/catch. `asyncHandler` forwards rejections.
 *   - No business validation. The service rejects empty patches,
 *     non-existent profiles, invalid city changes, and repository-
 *     level constraint violations.
 *
 * CITY CHANGE - SCHEMA AND SERVICE RESPONSIBILITY SPLIT
 *
 *   The schema validates that `cityId` (when present) is a well-formed
 *   ObjectId string. That is the only check possible at the HTTP
 *   boundary -- whether the id references an ACTIVE city is a
 *   database question.
 *
 *   The service then verifies the city exists (via geo.service) and
 *   derives `location` from the city's center when the client did not
 *   supply one. See `provider.service.ts` "CITY CHANGE" for the full
 *   flow. The split keeps this file HTTP-only and free of DB access,
 *   matching every other controller in the codebase.
 */

import { z } from 'zod';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as providerService from './provider.service';

import type { RequestHandler } from 'express';
import type { UpdateProviderProfileInput } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Schemas - exported for the routes file to wire into middleware
// -----------------------------------------------------------------------------

/**
 * MongoDB ObjectId format - 24 hex characters. Duplicated from the
 * quote-request controller intentionally so each module owns its own
 * validation boundary (same rationale as that file documents - no
 * shared "helpers" grab-bag).
 */
const objectIdString = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'must be a 24-character ObjectId');

/**
 * Wire-form GeoPoint - a `[longitude, latitude]` tuple of finite
 * numbers. Range-bounded to the physical valid extent of each
 * coordinate, so a client bug like `[999, 999]` or `[lon, lon]`
 * fails at the schema boundary rather than landing in MongoDB and
 * being served back to other endpoints as a valid-looking location.
 *
 * The `[lon, lat]` ORDER is enforced by documentation, not by Zod -
 * any two numbers within range are structurally valid. Swapping them
 * produces a point off the coast of Antarctica, which the model
 * cannot detect either. Same trade-off as `Address.model.ts`.
 */
const geoPointSchema = z.tuple([
  z.number().min(-180).max(180).finite(),
  z.number().min(-90).max(90).finite(),
]);

/**
 * PATCH body schema. Every field is optional - clients send only what
 * they change.
 *
 * Constraints and why:
 *
 *   - `cityId` - valid ObjectId. The service validates the id
 *     references an ACTIVE city (a DB check the schema cannot
 *     perform) and derives `location` from the city's center if the
 *     client did not supply one. See "CITY CHANGE" in the file
 *     header. Country is NOT a field here - it is derived server-
 *     side from the city. See `UpdateProviderProfileInput` in
 *     shared-types.
 *
 *   - `services` - array of valid ObjectIds, capped at 100 entries.
 *     The cap is a defence against a pathological request (there are
 *     currently 6 services on the platform; 100 is a generous ceiling
 *     that will never be hit by legitimate use). No min - an empty
 *     array is a legitimate "remove all services" signal, and a
 *     provider with no services is simply not matchable.
 *
 *   - `location` - wire-form tuple. Converted to GeoJSON Point by the
 *     service. Optional when `cityId` is provided (the service
 *     derives from the city center); explicit when the client wants
 *     precise coordinates (a future geocoding slice).
 *
 *   - `serviceRadiusKm` - nullable so "clear to default" is
 *     expressible. Range [0, 500] mirrors the model's schema
 *     validator; catching out-of-range values here means the caller
 *     gets a clean field error instead of a Mongoose validation dump.
 *
 *   - `status` - `'active' | 'paused'` ONLY. A provider cannot
 *     self-suspend; that is an admin action. The type-level
 *     restriction mirrors `UpdateProviderProfileInput.status`
 *     (`Extract<ProviderStatus, 'active' | 'paused'>`) in the wire
 *     contract.
 *
 * No `.refine()` for "at least one field" - the service layer
 * already rejects empty patches with a clean 422 (`PROVIDER_PATCH_
 * EMPTY`). Two validators producing two different error shapes for
 * the same conceptual violation would be worse than one. Let the
 * service own that decision.
 */
export const updateProviderProfileSchema = z.object({
  cityId: objectIdString.optional(),
  services: z.array(objectIdString).max(100).optional(),
  location: geoPointSchema.optional(),
  serviceRadiusKm: z
    .number()
    .min(0)
    .max(500)
    .finite()
    .nullable()
    .optional(),
  status: z.enum(['active', 'paused']).optional(),
});

export type UpdateProviderProfileBody = z.infer<
  typeof updateProviderProfileSchema
>;

// -----------------------------------------------------------------------------
// Param / body readers - single localized casts
// -----------------------------------------------------------------------------

/**
 * Read the PATCH body. The `as` cast is safe because the routes file
 * wires `updateProviderProfileSchema` through `validateBody`, so by
 * the time a request reaches the handler, the body has already passed
 * validation and has the exact inferred shape.
 */
function readUpdateBody(req: { body: unknown }): UpdateProviderProfileBody {
  return req.body as UpdateProviderProfileBody;
}

// -----------------------------------------------------------------------------
// Handlers
// -----------------------------------------------------------------------------

/**
 * `GET /api/v1/provider/profile`
 *
 * Authenticated + provider-only. Returns the caller's own provider
 * profile in wire form.
 *
 * Errors (thrown by the service, shaped by `errorHandler`):
 *   - 404 - no provider profile exists for this user. This is the
 *           correct outcome for a customer-role account that somehow
 *           reached this route (should have been blocked by
 *           middleware), and for a provider whose profile was
 *           hard-deleted by an admin.
 */
export const getOwnProfile: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const profile = await providerService.getOwnProfile(userId);
    sendSuccess(res, profile, 'Provider profile fetched');
  },
);

/**
 * `PATCH /api/v1/provider/profile`
 *
 * Authenticated + provider-only. Applies a partial update.
 *
 * Returns the post-update profile so the client can render the new
 * state without a follow-up GET (same pattern as every PATCH endpoint
 * in the codebase).
 *
 * Errors:
 *   - 404 - no provider profile for this user
 *   - 422 - empty body (no updatable fields set)
 *   - 422 - a service ID or location is invalid (schema rejects
 *           these before the service is called)
 *   - 422 - `cityId` does not reference an active city
 *           (`PROVIDER_CITY_NOT_FOUND`, thrown by the service)
 */
export const updateOwnProfile: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const body = readUpdateBody(req);

    const input: UpdateProviderProfileInput = body;

    const profile = await providerService.updateOwnProfile(userId, input);
    sendSuccess(res, profile, 'Provider profile updated');
  },
);

/**
 * GET /providers/:id -- PUBLIC (no authenticate). `:id` is the
 * provider's user id. See `providerService.getPublicProfile`.
 */
export const getPublicProfile: RequestHandler = asyncHandler(
  async (req, res) => {
    const profile = await providerService.getPublicProfile(req.params.id ?? '');
    sendSuccess(res, profile, 'Provider profile fetched');
  },
);
