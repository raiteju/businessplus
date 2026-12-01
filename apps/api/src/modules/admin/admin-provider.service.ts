/**
 * @businessplus/api -- admin-provider.service
 *
 * Business logic for the /admin/providers slice. Sits between the
 * controller (HTTP parsing) and the repository (data access). Owns
 * the guards, the state transitions, and the wire-shape mapping.
 *
 * WHAT LIVES HERE
 *
 *   Two read functions:
 *
 *     listProviders(filter, page, pageSize)
 *       -- delegates to the repository, maps each row to the
 *          AdminProviderSummary wire shape, returns the paginated
 *          envelope the controller sends.
 *
 *     getProviderById(id)
 *       -- single-provider read, mapped to AdminProviderView.
 *          Throws PROVIDER_NOT_FOUND if the repository returns null.
 *
 *   Two write functions:
 *
 *     verifyProvider(id, actorUserId)
 *       -- transitions verificationStatus to 'verified'. Sets the
 *          audit trio (verifiedAt, verifiedByUserId), clears the
 *          rejection reason. Returns the refreshed detail view.
 *
 *     rejectVerification(id, reason, actorUserId)
 *       -- transitions verificationStatus to 'rejected'. Sets the
 *          reason, clears the audit trio. Returns the refreshed
 *          detail view.
 *
 * THE FOUR GUARDS
 *
 *   Ordered by specificity. Each guard is checked BEFORE the write;
 *   the codebase prefers a specific error to a generic one when both
 *   are true. Order:
 *
 *     1. PROVIDER_NOT_FOUND   (404) -- id does not resolve, OR
 *        the id string is malformed (both are 404 -- see the repo's
 *        findAdminProviderById note for why they are intentionally
 *        indistinguishable to the client).
 *
 *     2. CANNOT_ACT_ON_SELF   (400) -- actorUserId equals the
 *        provider's userId. An admin who is also a provider cannot
 *        verify or reject their own profile -- the audit trail would
 *        be meaningless and it is a trivially exploitable privilege
 *        escalation if left unchecked.
 *
 *     3. ALREADY_VERIFIED     (400, verify only) -- the target is
 *        already in 'verified' state. Re-verifying is a no-op the
 *        caller should not have attempted.
 *
 *     4. ALREADY_REJECTED     (400, reject only) -- the target is
 *        already in 'rejected' state with a reason. Correcting a
 *        typo is out of scope; the fix is to verify-then-reject,
 *        which exercises the full state machine.
 *
 *   Unlike the admin-user slice's five-guard set (which includes a
 *   LAST_ADMIN cross-check because promoting/demoting admins affects
 *   a shared resource), the provider guards are all intra-document.
 *   There is no cross-resource invariant to enforce -- verify /
 *   reject act on exactly one row.
 *
 * STATE MACHINE
 *
 *   Every transition is permitted EXCEPT the two self-transitions
 *   (verified -> verified, rejected -> rejected):
 *
 *     pending   --verify-->  verified
 *     pending   --reject-->  rejected
 *     verified  --reject-->  rejected       (revocation)
 *     rejected  --verify-->  verified       (appeal granted)
 *     verified  --verify-->  BLOCKED (ALREADY_VERIFIED)
 *     rejected  --reject-->  BLOCKED (ALREADY_REJECTED)
 *
 *   Revocation (verified -> rejected) is deliberately permitted. An
 *   admin who discovers a previously-verified provider committed
 *   fraud must be able to revoke without a separate "un-verify"
 *   endpoint. The audit trio (verifiedAt, verifiedByUserId) is
 *   CLEARED on revoke -- the current state is authoritative, there
 *   is no history (see the model header's INVARIANT note).
 *
 * ACCEPTED RACE (TOCTOU, same class as admin-user's last-admin guard)
 *
 *   The guard read and the write are two round-trips. Between them,
 *   another admin could transition the same provider, and both
 *   writes would succeed in some interleaving. The consequences are
 *   benign:
 *
 *     - The write is idempotent in effect (both writes end at the
 *       same state, or the later write wins on the audit fields).
 *     - The audit is not corrupted -- verifiedAt / verifiedByUserId
 *       reflect the LAST winning write.
 *     - No cross-resource invariant exists to violate.
 *
 *   The window is accepted for v1 because the admin console is
 *   single-actor in practice. A future fix is a conditional
 *   findOneAndUpdate with `$ne: currentStatus` embedded in the
 *   filter. Documented here so the choice is visible, not silent.
 *
 * WHAT THIS FILE DOES NOT DO (and why)
 *
 *   - NO NOTIFICATION ENQUEUE on verify or reject. The queue
 *     contract in `@businessplus/shared-types/queues.ts` has no
 *     `notifications.send_provider_verified` or
 *     `...verification_rejected` job name. Adding one is a
 *     cross-package change (shared-types contract + worker handler
 *     + notification preference key) and is tracked as a separate
 *     follow-up slice. Until then, the provider learns of the
 *     decision by refreshing their dashboard -- not ideal, but
 *     honest scope.
 *
 *   - NO matching-engine gate. Filtering `verificationStatus:
 *     'verified'` into the matching query is a one-line change to
 *     the matching repository and ships independently. It is
 *     deliberately NOT coupled to this admin surface.
 *
 *   - NO history / revision tracking. The model tracks current
 *     state only. An audit-log collection is a separate concern.
 *
 * ---------------------------------------------------------------------
 * THE ERROR CLASS -- NOW AN ApiError SUBCLASS
 * ---------------------------------------------------------------------
 *
 *   This file is the SIXTH migrated service in the errorHandler
 *   migration tracked in `errorHandler.ts` "TRACKED FOLLOW-UP".
 *   The previous slices were admin-city, admin-country,
 *   admin-category, admin-service, and admin-service-area.
 *
 *   BEFORE: `AdminProviderError extends Error`, carrying a
 *   machine-readable `code` field but NO `statusCode`. The service
 *   threw these; the controller's errorHandler mapped the code to a
 *   status via the shared `DOMAIN_ERROR_STATUS` table. Adding a
 *   code without adding a status produced a runtime warn and a
 *   500 fallback.
 *
 *   AFTER: `AdminProviderError extends ApiError`. The status is
 *   baked into the instance at construction via the local
 *   `PROVIDER_ERROR_STATUS` map, typed
 *   `Record<AdminProviderErrorCode, number>` so an incomplete map
 *   is a COMPILE error rather than a runtime fallback. The
 *   errorHandler's first branch (`err instanceof ApiError`) catches
 *   these instances, so the central `DOMAIN_ERROR_STATUS` table no
 *   longer needs entries for any of the four provider codes.
 *
 *   THE CODE UNION IS UNCHANGED. Every throw site still says
 *   `new AdminProviderError('PROVIDER_NOT_FOUND', msg)` -- the
 *   constructor signature `(code, message)` is preserved. Only the
 *   class's parent and internals changed.
 *
 * WIRE SHAPE MAPPING
 *
 *   The repository returns lean ObjectIds and Dates. The mapper
 *   converts:
 *
 *     ObjectId -> string   (via .toString())
 *     Date     -> ISO str  (via .toISOString())
 *     null     -> null     (preserved on nullable fields)
 *
 *   Nullable fields are checked with `!= null` / `?? null`, NOT
 *   `!== null`: profiles created before a field was added to the
 *   schema have it MISSING (undefined), and `!== null` let that
 *   through to `.toISOString()` -- a 500 on the detail page.
 *
 *   Never the other way. Handlers downstream of this file never see
 *   a Mongoose type.
 *
 *   The mapper coerces missing joined fields (name / email /
 *   cityName) to the empty string. In principle these come from a
 *   `$lookup` with `preserveNullAndEmptyArrays: true` and could be
 *   `undefined` if the referenced User or City was hard-deleted.
 *   In practice this cannot happen on this platform (soft-delete
 *   preserves the row). If it ever does, the operator sees a blank
 *   cell instead of a crash. The alternative -- widening the wire
 *   contract to `string | null` -- would burden every consumer with
 *   a null check that fires zero times.
 */

import { ApiError } from '../../shared/core/ApiError';

import {
  Types,
} from 'mongoose';

import {
  countAdminProviders,
  findAdminProviderById,
  listAdminProviders,
  type AdminProviderDetailRow,
  type AdminProviderFilter,
  type AdminProviderListRow,
} from './admin-provider.repository';

import { ProviderProfile } from '../../shared/models/ProviderProfile.model';

import type {
  AdminProviderSummary,
  AdminProviderView,
  ProviderLocation,
  ProviderStatus,
  ProviderVerificationStatus,
  RejectVerificationInput,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------
// Error class and codes
// -----------------------------------------------------------------------

/**
 * The complete set of error codes this service can emit. Every code
 * must have an entry in `PROVIDER_ERROR_STATUS` below -- the map is
 * a total `Record<AdminProviderErrorCode, number>`, so an incomplete
 * map is a compile error.
 */
export type AdminProviderErrorCode =
  | 'PROVIDER_NOT_FOUND'
  | 'CANNOT_ACT_ON_SELF'
  | 'ALREADY_VERIFIED'
  | 'ALREADY_REJECTED';

/**
 * Code -> HTTP status. Exhaustive by type: adding a code to the
 * union without adding a status here fails to compile. This is the
 * local replacement for the central `DOMAIN_ERROR_STATUS` table
 * previously consulted by `errorHandler.ts` for these four codes.
 */
const PROVIDER_ERROR_STATUS: Readonly<
  Record<AdminProviderErrorCode, number>
> = {
  PROVIDER_NOT_FOUND: 404,
  CANNOT_ACT_ON_SELF: 400,
  ALREADY_VERIFIED: 400,
  ALREADY_REJECTED: 400,
};

/**
 * Service-layer error. Extends `ApiError` so it carries its own
 * `statusCode` at construction -- `errorHandler`'s
 * `err instanceof ApiError` branch catches it, and the central
 * `DOMAIN_ERROR_STATUS` table no longer needs entries for these
 * codes.
 *
 * The constructor signature is deliberately preserved from the
 * pre-migration shape: `(code, message)`. Every throw site in this
 * file is byte-identical to before the migration. Only the class's
 * parent and internals changed -- see "THE ERROR CLASS" in the file
 * header.
 */
export class AdminProviderError extends ApiError {
  constructor(code: AdminProviderErrorCode, message: string) {
    super(message, {
      statusCode: PROVIDER_ERROR_STATUS[code],
      code,
      // Domain errors are business-rule violations, always raised
      // deliberately. Same posture as the `DOMAIN_ERROR_STATUS`
      // branch's `isOperational: true` in the pre-migration
      // errorHandler.
      isOperational: true,
    });
    this.name = 'AdminProviderError';
  }
}

// -----------------------------------------------------------------------
// Wire-shape mappers
// -----------------------------------------------------------------------

/**
 * Map a repository list row to the AdminProviderSummary wire shape.
 *
 * The `?? ''` coercions on name / email / cityName are defensive --
 * see the "WIRE SHAPE MAPPING" section in the file header for why
 * they exist and why the wire contract is not widened to match.
 *
 * `avatarUrl` and `lastLeadAt` are legitimately nullable and pass
 * through unchanged.
 */
function toAdminProviderSummary(
  row: AdminProviderListRow,
): AdminProviderSummary {
  return {
    id: row._id.toString(),
    userId: row.userId.toString(),
    name: row.name ?? '',
    email: row.email ?? '',
    avatarUrl: row.avatarUrl ?? null,
    cityId: row.cityId.toString(),
    cityName: row.cityName ?? '',
    verificationStatus: row.verificationStatus,
    status: row.status,
    tier: row.tier,
    rating: row.rating,
    ratingCount: row.ratingCount,
    completedJobs: row.completedJobs,
    servicesCount: row.servicesCount,
    lastLeadAt: row.lastLeadAt != null
      ? row.lastLeadAt.toISOString()
      : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Map a repository detail row to the AdminProviderView wire shape.
 *
 * The `location.coordinates` cast to a readonly tuple is safe: the
 * repository reads the field straight from the Mongoose document,
 * and the geo sub-schema enforces exactly two finite numbers at
 * write time. The cast is a TypeScript narrowing, not a runtime
 * assertion.
 */
function toAdminProviderView(
  row: AdminProviderDetailRow,
): AdminProviderView {
  const coordinates: readonly [number, number] = [
    row.location.coordinates[0],
    row.location.coordinates[1],
  ];

  const location: ProviderLocation = {
    type: 'Point',
    coordinates,
  };

  return {
    id: row._id.toString(),
    userId: row.userId.toString(),
    name: row.name ?? '',
    email: row.email ?? '',
    avatarUrl: row.avatarUrl ?? null,
    cityId: row.cityId.toString(),
    cityName: row.cityName ?? '',
    verificationStatus: row.verificationStatus,
    status: row.status,
    tier: row.tier,
    rating: row.rating,
    ratingCount: row.ratingCount,
    completedJobs: row.completedJobs,
    servicesCount: row.services.length,
    lastLeadAt: row.lastLeadAt != null
      ? row.lastLeadAt.toISOString()
      : null,
    createdAt: row.createdAt.toISOString(),
    services: row.services.map((s) => s.toString()),
    location,
    serviceRadiusKm: row.serviceRadiusKm ?? null,
    verificationRejectedReason: row.verificationRejectedReason ?? null,
    verifiedAt: row.verifiedAt != null
      ? row.verifiedAt.toISOString()
      : null,
    verifiedByUserId: row.verifiedByUserId != null
      ? row.verifiedByUserId.toString()
      : null,
    verifiedByName: row.verifierName ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

// -----------------------------------------------------------------------
// Read operations
// -----------------------------------------------------------------------

/**
 * Paginated list read. Returns the wire-shape items and the total
 * count in one call.
 *
 * The mapper runs over the repository's lean rows in a single pass.
 * No `.map()` chain, no intermediate arrays -- the loop is trivial.
 */
export async function listProviders(
  filter: AdminProviderFilter,
  page: number,
  pageSize: number,
): Promise<{ items: readonly AdminProviderSummary[]; total: number }> {
  const result = await listAdminProviders(filter, page, pageSize);
  const items = result.items.map(toAdminProviderSummary);
  return { items, total: result.total };
}

/**
 * Standalone count. Exposed for future admin-console summaries (e.g.
 * a "pending verifications" badge on the sidebar) that want the count
 * without the rows.
 */
export async function countProviders(
  filter: AdminProviderFilter,
): Promise<number> {
  return countAdminProviders(filter);
}

/**
 * Single-provider read. Throws PROVIDER_NOT_FOUND (not returns null)
 * so the controller's error path is uniform across read and write
 * operations -- the "found" check is a business rule, not an HTTP
 * concern.
 */
export async function getProviderById(
  id: string,
): Promise<AdminProviderView> {
  const row = await findAdminProviderById(id);
  if (row === null) {
    throw new AdminProviderError(
      'PROVIDER_NOT_FOUND',
      `No provider found with id '${id}'.`,
    );
  }
  return toAdminProviderView(row);
}

// -----------------------------------------------------------------------
// Write operations
// -----------------------------------------------------------------------

/**
 * Transition a provider to `verificationStatus: 'verified'`.
 *
 * Sets the full audit trio (verifiedAt, verifiedByUserId) and clears
 * any prior rejection reason. Returns the refreshed detail view so
 * the caller does not need a second fetch.
 *
 * GUARDS (in order):
 *   1. PROVIDER_NOT_FOUND -- id does not resolve (or is malformed)
 *   2. CANNOT_ACT_ON_SELF -- actor is the provider
 *   3. ALREADY_VERIFIED   -- target is already verified
 *
 * On success, performs an unconditional `updateOne` by _id. The
 * accepted TOCTOU window between the guard read and the write is
 * documented in the file header.
 */
export async function verifyProvider(
  id: string,
  actorUserId: string,
): Promise<AdminProviderView> {
  const existing = await findAdminProviderById(id);
  if (existing === null) {
    throw new AdminProviderError(
      'PROVIDER_NOT_FOUND',
      `No provider found with id '${id}'.`,
    );
  }

  if (existing.userId.toString() === actorUserId) {
    throw new AdminProviderError(
      'CANNOT_ACT_ON_SELF',
      'An admin cannot verify their own provider profile.',
    );
  }

  if (existing.verificationStatus === 'verified') {
    throw new AdminProviderError(
      'ALREADY_VERIFIED',
      'This provider is already verified.',
    );
  }

  await ProviderProfile.updateOne(
    { _id: new Types.ObjectId(id) },
    {
      $set: {
        verificationStatus: 'verified',
        verificationRejectedReason: null,
        verifiedAt: new Date(),
        verifiedByUserId: new Types.ObjectId(actorUserId),
      },
    },
  );

  // Re-read to pick up the newly-written verifierName (the first
  // read's join was against the pre-update verifiedByUserId). One
  // extra round-trip; acceptable at admin-console scale, and the
  // alternative -- hand-patching the in-memory row -- risks
  // divergence between the write and the response.
  const refreshed = await findAdminProviderById(id);
  if (refreshed === null) {
    // Cannot happen in practice: we just wrote to this document. If
    // it does, the world is broken in a way we cannot paper over.
    throw new AdminProviderError(
      'PROVIDER_NOT_FOUND',
      `Provider '${id}' disappeared immediately after a successful write.`,
    );
  }
  return toAdminProviderView(refreshed);
}

/**
 * Transition a provider to `verificationStatus: 'rejected'` with a
 * persisted reason.
 *
 * Clears the audit trio (verifiedAt, verifiedByUserId) -- a rejected
 * provider is not "currently verified", and leaving stale audit
 * fields set would make the invariant "verified iff audit trio set"
 * a lie.
 *
 * The `reason` string is validated by the controller's zod schema
 * (min 5, max 500). This function does not re-validate; the service
 * trusts that upstream layers have done their job. If the schema
 * ever changes, this is the second place to update -- noted here so
 * the dependency is visible.
 *
 * GUARDS (in order):
 *   1. PROVIDER_NOT_FOUND -- id does not resolve (or is malformed)
 *   2. CANNOT_ACT_ON_SELF -- actor is the provider
 *   3. ALREADY_REJECTED   -- target is already rejected
 *
 * The `body` parameter shape is the wire contract; the service
 * destructures only `reason`, keeping the surface minimal. This
 * differs from passing a bare string because a future field
 * (e.g. `reviewNotes`) should not force a signature change.
 */
export async function rejectVerification(
  id: string,
  body: RejectVerificationInput,
  actorUserId: string,
): Promise<AdminProviderView> {
  const existing = await findAdminProviderById(id);
  if (existing === null) {
    throw new AdminProviderError(
      'PROVIDER_NOT_FOUND',
      `No provider found with id '${id}'.`,
    );
  }

  if (existing.userId.toString() === actorUserId) {
    throw new AdminProviderError(
      'CANNOT_ACT_ON_SELF',
      'An admin cannot reject their own provider profile.',
    );
  }

  if (existing.verificationStatus === 'rejected') {
    throw new AdminProviderError(
      'ALREADY_REJECTED',
      'This provider is already rejected. Verify first to re-reject with a different reason.',
    );
  }

  await ProviderProfile.updateOne(
    { _id: new Types.ObjectId(id) },
    {
      $set: {
        verificationStatus: 'rejected',
        verificationRejectedReason: body.reason,
        verifiedAt: null,
        verifiedByUserId: null,
      },
    },
  );

  const refreshed = await findAdminProviderById(id);
  if (refreshed === null) {
    throw new AdminProviderError(
      'PROVIDER_NOT_FOUND',
      `Provider '${id}' disappeared immediately after a successful write.`,
    );
  }
  return toAdminProviderView(refreshed);
}

// -----------------------------------------------------------------------
// Re-exports for downstream convenience
//
// The controller and the routes layer both want these types in scope
// without reaching into the repository directly. Re-exporting here
// keeps the repository as an implementation detail of this module.
// -----------------------------------------------------------------------

export type {
  AdminProviderFilter,
  AdminProviderSummary,
  AdminProviderView,
  ProviderStatus,
  ProviderVerificationStatus,
};