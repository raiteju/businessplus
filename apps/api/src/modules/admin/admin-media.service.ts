/**
 * @businessplus/api -- admin-media.service
 *
 * Business logic for the `/admin/media` slice. Sits between the
 * controller (HTTP parsing) and the repository (data access). Owns
 * the wire-shape mappers, the pagination validation, and the
 * delete orchestration (Cloudinary-then-Mongo, same ordering rule
 * as the user-scoped path).
 *
 * ─────────────────────────────────────────────────────────────────
 * WHAT LIVES HERE
 * ─────────────────────────────────────────────────────────────────
 *
 *   Read functions:
 *
 *     listMedia(query)
 *       -- the platform-wide list, paginated + filtered. Returns the
 *          canonical `Paginated<AdminMediaAssetSummary>`.
 *
 *     getMediaById(id)
 *       -- one asset (live OR soft-deleted) for the detail view.
 *
 *   Write function:
 *
 *     deleteMediaById(id, actorUserId)
 *       -- destroy the bytes on Cloudinary, then soft-delete the
 *          Mongo row. Same ordering discipline as the user-scoped
 *          `media.service.deleteUpload`.
 *
 *   NO RESTORE, NO PURGE.
 *
 *     Restore is not possible -- the bytes are destroyed in the same
 *     operation as the soft-delete. There is no "undelete" that can
 *     honestly claim to bring the asset back.
 *
 *     Purge is not exposed here. A worker sweep owns hard-deletion
 *     past the grace window (see `MediaAsset.model.ts` header point
 *     4). Exposing a manual purge to the admin console would be a
 *     footgun -- an operator who wants to "clean up" would skip the
 *     audit trail the soft-delete exists to preserve.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE OWNERSHIP DIFFERENCE (vs media.service.deleteUpload)
 * ─────────────────────────────────────────────────────────────────
 *
 *   `media.service.deleteUpload` reads with `ownerId: caller`. A
 *   foreign id returns null, and the service maps null to 404 -- the
 *   caller cannot delete another user's asset.
 *
 *   THIS SERVICE HAS NO OWNERSHIP PREDICATE. The admin role is the
 *   privilege. `authenticate + authorize('admin')` at the routes
 *   layer is the gate; this service deletes whatever id the admin
 *   names, from any owner.
 *
 *   The 404-vs-403 discipline still holds: an id that does not
 *   resolve to a live asset (bad format, nonexistent, already
 *   soft-deleted, concurrent-delete race) returns MEDIA_NOT_FOUND,
 *   never a permission error. There is no permission to error about.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY WE DELEGATE THE CLOUDINARY DESTROY (NOT REIMPLEMENT IT)
 * ─────────────────────────────────────────────────────────────────
 *
 *   `destroyOnCloudinary` in `media.service.ts` is the SINGLE
 *   implementation of "destroy bytes at Cloudinary with idempotent
 *   semantics". The admin delete path calls the same function.
 *
 *   See `media.service.ts` file header "WHY `destroyOnCloudinary`
 *   IS EXPORTED" for the full rationale. Short version: the two
 *   delete paths differ ONLY in their ownership predicate (admin has
 *   none). The Cloudinary interaction -- signature computation,
 *   form-body construction, `result: 'not found'` → success, error
 *   taxonomy -- is identical and MUST stay identical. A divergent
 *   copy would silently drift the moment either consumer's error
 *   handling changed.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY CLOUDINARY ERRORS PROPAGATE UNWRAPPED
 * ─────────────────────────────────────────────────────────────────
 *
 *   `destroyOnCloudinary` throws `ApiError` with codes like
 *   `CLOUDINARY_UNREACHABLE` and `CLOUDINARY_DESTROY_FAILED`. Those
 *   propagate through this service unmodified.
 *
 *   Wrapping them in `AdminMediaError` would accomplish nothing:
 *
 *     1. The errorHandler maps `CLOUDINARY_*` codes to the same
 *        status (502) regardless of which service threw them. The
 *        caller cannot tell "the user-scoped delete failed at
 *        Cloudinary" from "the admin delete failed at Cloudinary" --
 *        and should not be able to. Cloudinary is shared
 *        infrastructure; its failure modes are uniform.
 *
 *     2. Wrapping would discard `metadata` (publicId, resourceType,
 *        httpStatus) that the operator's log query wants. The
 *        `ApiError` carries it; a re-thrown `AdminMediaError` would
 *        not.
 *
 *   So: this service throws `AdminMediaError` for DOMAIN errors it
 *   owns (`MEDIA_NOT_FOUND`, pagination validation), and lets the
 *   shared `ApiError` taxonomy propagate for infrastructure errors.
 *   Same pattern as `admin-pricing.service`, which lets Mongoose
 *   errors propagate unwrapped.
 *
 * ─────────────────────────────────────────────────────────────────
 * PAGINATION -- REUSING THE USER-SCOPED CODES
 * ─────────────────────────────────────────────────────────────────
 *
 *   `INVALID_PAGE` and `INVALID_PAGE_SIZE` are the SAME code
 *   STRINGS `media.service.listForOwner` throws via `ApiError`.
 *   Reusing the names is deliberate: the errorHandler maps each
 *   code to ONE status (422), and both services mean the same
 *   thing. A distinct `ADMIN_INVALID_PAGE` would be redundant
 *   taxonomy for zero benefit -- the admin and the user disagree
 *   about whose assets they are querying, not about what a valid
 *   page number is.
 *
 *   The error CLASS differs (`AdminMediaError` here, `ApiError` in
 *   media.service) because the two modules use different error
 *   conventions. The code STRING is the shared contract; the class
 *   is a module-local detail. This mirrors how `AdminPricingError`
 *   and hypothetical future domain errors both surface as `code`
 *   strings to the errorHandler.
 *
 * ─────────────────────────────────────────────────────────────────
 * WIRE SHAPE MAPPING
 * ─────────────────────────────────────────────────────────────────
 *
 *   Two mapper functions, one for the summary and one for the view.
 *
 *   `toAdminMediaAssetSummary`:
 *
 *     - `_id` → `id` (string)
 *     - `ownerId` → `ownerId` (string)
 *     - `ownerName` → passthrough (nullable). The wire type declares
 *       `string | null`; the frontend renders `ownerName ?? ownerEmail`.
 *     - `ownerEmail` → `row.ownerEmail ?? '(unknown)'`. The wire
 *       type declares non-null; a null from the repository means the
 *       User join missed. Substituting a visible marker (rather than
 *       coercing to `''` or throwing) makes the anomaly observable
 *       in the UI without crashing the render.
 *     - Dates → ISO 8601 strings. `deletedAt` → `null` when live.
 *
 *   `toAdminMediaAssetView` adds `updatedAt` (ISO). The rest is the
 *   summary.
 *
 *   NO FIELDS ARE DROPPED. Unlike `media.service.toWire` (which
 *   strips `ownerId` and `deletedAt` because the caller does not
 *   need them), the admin view needs every field -- that is the
 *   whole point of the admin console.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE ERROR CLASS -- NOW AN ApiError SUBCLASS
 * ─────────────────────────────────────────────────────────────────
 *
 *   This file is the NINTH migrated service in the errorHandler
 *   migration tracked in `errorHandler.ts` "TRACKED FOLLOW-UP".
 *   The previous slices were admin-city, admin-country,
 *   admin-category, admin-service, admin-service-area,
 *   admin-user (already using ApiError factories),
 *   admin-provider, and admin-pricing.
 *
 *   BEFORE: `AdminMediaError extends Error`, carrying a
 *   machine-readable `code` field but NO `statusCode`. The service
 *   threw these; the controller's errorHandler mapped the code to
 *   a status via the shared `DOMAIN_ERROR_STATUS` table. Adding a
 *   code without adding a status produced a runtime warn and a
 *   500 fallback.
 *
 *   AFTER: `AdminMediaError extends ApiError`. The status is
 *   baked into the instance at construction via the local
 *   `MEDIA_ERROR_STATUS` map, typed
 *   `Record<AdminMediaErrorCode, number>` so an incomplete map
 *   is a COMPILE error rather than a runtime fallback. The
 *   errorHandler's first branch (`err instanceof ApiError`) catches
 *   these instances, so the central `DOMAIN_ERROR_STATUS` table no
 *   longer needs entries for any of the three media codes.
 *
 *   THE CODE UNION IS UNCHANGED. Every throw site still says
 *   `new AdminMediaError('MEDIA_NOT_FOUND', msg)` -- the
 *   constructor signature `(code, message)` is preserved. Only the
 *   class's parent and internals changed.
 *
 *   Codes this slice emits (statuses now local to this file):
 *
 *     MEDIA_NOT_FOUND        → 404
 *     INVALID_PAGE           → 422
 *     INVALID_PAGE_SIZE      → 422
 *
 * ─────────────────────────────────────────────────────────────────
 * TRACKED FOLLOW-UPS
 * ─────────────────────────────────────────────────────────────────
 *
 *   1. `MediaAsset.model.ts` needs an admin-list index:
 *      `{ deletedAt: 1, createdAt: -1 }`. See
 *      `admin-media.repository.ts` "FOLLOW-UP -- REQUIRED INDEX" for
 *      the rationale. Until it lands, the admin list runs as a
 *      collection scan (acceptable pre-launch; must ship before the
 *      console is used at scale).
 *
 *   2. No history/revision endpoint. The admin console shows current
 *      state only. If a "what did this asset look like before the
 *      rename?" need arises, the `updatedAt` field is the only
 *      trace -- we do not snapshot versions of a media asset the way
 *      we snapshot pricing catalogs. Not a defect, a scope decision.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHAT THIS FILE DOES NOT DO
 * ─────────────────────────────────────────────────────────────────
 *
 *   - NO RESTORE. See the file header "NO RESTORE, NO PURGE".
 *
 *   - NO PURGE. The worker sweep owns hard-delete.
 *
 *   - NO owner existence check. If an admin filters by `ownerId` and
 *     the User does not exist, the filter matches nothing and the
 *     list is empty. That is the honest answer. Validating "does
 *     this User exist?" would add a read for zero benefit -- the
 *     empty list already communicates the fact.
 *
 *   - NO role re-check. The routes layer gates on
 *     `authenticate + authorize('admin')`. This file assumes the
 *     caller is already an admin.
 *
 *   - NO notification to the asset owner. An admin deleting a
 *     user's asset is a policy action; announcing it is a product
 *     decision, not a technical one.
 *
 *   - NO soft-delete cache invalidation. `revalidatePath` is a
 *     Server Action concern (Web side); this file is API-only.
 */

import { ApiError } from '../../shared/core/ApiError';

import { destroyOnCloudinary } from '../upload/media.service';

import * as repo from './admin-media.repository';

import type {
  AdminMediaAssetSummary,
  AdminMediaAssetView,
  AdminMediaDeleteResult,
  AdminMediaListQuery,
  AdminMediaStatusFilter,
  Paginated,
} from '@businessplus/shared-types';
import type { AdminMediaRow } from './admin-media.repository';

// -----------------------------------------------------------------------
// Error class and codes
// -----------------------------------------------------------------------

/**
 * The complete set of error codes this service can emit. Every code
 * must have an entry in `MEDIA_ERROR_STATUS` below -- the map is a
 * total `Record<AdminMediaErrorCode, number>`, so an incomplete map
 * is a compile error.
 */
export type AdminMediaErrorCode =
  | 'MEDIA_NOT_FOUND'
  | 'INVALID_PAGE'
  | 'INVALID_PAGE_SIZE';

/**
 * Code -> HTTP status. Exhaustive by type: adding a code to the
 * union without adding a status here fails to compile. This is the
 * local replacement for the central `DOMAIN_ERROR_STATUS` table
 * previously consulted by `errorHandler.ts` for these three codes.
 */
const MEDIA_ERROR_STATUS: Readonly<
  Record<AdminMediaErrorCode, number>
> = {
  MEDIA_NOT_FOUND: 404,
  INVALID_PAGE: 422,
  INVALID_PAGE_SIZE: 422,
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
export class AdminMediaError extends ApiError {
  constructor(code: AdminMediaErrorCode, message: string) {
    super(message, {
      statusCode: MEDIA_ERROR_STATUS[code],
      code,
      // Domain errors are business-rule violations, always raised
      // deliberately. Same posture as the `DOMAIN_ERROR_STATUS`
      // branch's `isOperational: true` in the pre-migration
      // errorHandler.
      isOperational: true,
    });
    this.name = 'AdminMediaError';
  }
}

// -----------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------

/**
 * Default page size when the query omits `pageSize`. Matches the
 * user-scoped `media.service.DEFAULT_PAGE_SIZE` (24) -- the admin
 * console renders a grid, and the same density works there.
 */
const DEFAULT_PAGE_SIZE = 24;

/**
 * Hard ceiling on `pageSize`. Matches
 * `media.service.MAX_PAGE_SIZE` (100) -- the ceiling is a platform
 * rule (no unbounded reads), not a per-module preference.
 */
const MAX_PAGE_SIZE = 100;

/**
 * The status filters the wire contract accepts. Local const so a
 * malformed value from a controller bug is caught here rather than
 * silently passed to the repository as a no-op.
 */
const VALID_STATUS_FILTERS = [
  'live',
  'deleted',
  'all',
] as const satisfies readonly AdminMediaStatusFilter[];

// -----------------------------------------------------------------------
// Wire-shape mappers
// -----------------------------------------------------------------------

/**
 * Map a repository row to the `AdminMediaAssetSummary` wire shape.
 *
 * See the file header "WIRE SHAPE MAPPING" for the field-by-field
 * contract.
 */
function toAdminMediaAssetSummary(
  row: AdminMediaRow,
): AdminMediaAssetSummary {
  return {
    id: row._id.toString(),
    ownerId: row.ownerId.toString(),
    ownerName: row.ownerName,
    ownerEmail: row.ownerEmail ?? '(unknown)',
    publicId: row.publicId,
    secureUrl: row.secureUrl,
    resourceType: row.resourceType,
    bytes: row.bytes,
    format: row.format,
    originalName: row.originalName,
    createdAt: row.createdAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

/**
 * Map a repository row to the `AdminMediaAssetView` wire shape.
 *
 * Composes over the summary so the two stay in lockstep -- a field
 * added to the summary appears here automatically. Only `updatedAt`
 * is added: it is the sole field the detail view carries that the
 * list row does not.
 */
function toAdminMediaAssetView(row: AdminMediaRow): AdminMediaAssetView {
  return {
    ...toAdminMediaAssetSummary(row),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// -----------------------------------------------------------------------
// Read operations
// -----------------------------------------------------------------------

/**
 * Return one page of the platform's media assets.
 *
 * @throws {AdminMediaError} `INVALID_PAGE` (422) if `page < 1` or
 *   non-integer. `INVALID_PAGE_SIZE` (422) if `pageSize` is outside
 *   `[1, MAX_PAGE_SIZE]` or non-integer.
 */
export async function listMedia(
  query: AdminMediaListQuery,
): Promise<Paginated<AdminMediaAssetSummary>> {
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;

  if (!Number.isInteger(page) || page < 1) {
    throw new AdminMediaError(
      'INVALID_PAGE',
      'page must be a positive integer',
    );
  }
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    throw new AdminMediaError(
      'INVALID_PAGE_SIZE',
      `pageSize must be an integer between 1 and ${MAX_PAGE_SIZE}`,
    );
  }

  const status: AdminMediaStatusFilter = query.status ?? 'live';
  if (!VALID_STATUS_FILTERS.includes(status)) {
    // Unreachable through the controller (Zod validates the union),
    // but a direct caller could smuggle a bad value.
    throw new AdminMediaError(
      'INVALID_PAGE',
      `status must be one of: ${VALID_STATUS_FILTERS.join(', ')}`,
    );
  }

  const result = await repo.listAdminMediaRows({
    status,
    resourceTypes: query.resourceTypes ?? [],
    ownerId: query.ownerId ?? null,
    page,
    pageSize,
  });

  const totalPages = Math.ceil(result.totalItems / pageSize);
  const hasNextPage = page < totalPages;
  const hasPrevPage = page > 1;

  return {
    items: result.rows.map(toAdminMediaAssetSummary),
    page,
    pageSize,
    totalItems: result.totalItems,
    totalPages,
    hasNextPage,
    hasPrevPage,
  };
}

/**
 * Fetch one asset by id, for the detail view.
 *
 * INCLUDES SOFT-DELETED ASSETS.
 *
 * @throws {AdminMediaError} `MEDIA_NOT_FOUND` (404) if the id is
 *   malformed or no document matches.
 */
export async function getMediaById(
  id: string,
): Promise<AdminMediaAssetView> {
  const row = await repo.findAdminMediaById(id);
  if (row === null) {
    throw new AdminMediaError(
      'MEDIA_NOT_FOUND',
      `No media asset found with id '${id}'.`,
    );
  }
  return toAdminMediaAssetView(row);
}

// -----------------------------------------------------------------------
// Write operations
// -----------------------------------------------------------------------

/**
 * Delete an asset: destroy the bytes on Cloudinary, then soft-delete
 * the Mongo row.
 *
 * @throws {AdminMediaError} `MEDIA_NOT_FOUND` (404) if the id is
 *   malformed, no document matches, or the document is already
 *   soft-deleted. `CLOUDINARY_*` (502) if the destroy fails.
 */
export async function deleteMediaById(
  id: string,
  _actorUserId: string,
): Promise<AdminMediaDeleteResult> {
  // ── Step 1: read the asset ──
  const row = await repo.findAdminMediaById(id);
  if (row === null) {
    throw new AdminMediaError(
      'MEDIA_NOT_FOUND',
      `No media asset found with id '${id}'.`,
    );
  }

  // ── Step 2: reject already-deleted ──
  if (row.deletedAt !== null) {
    throw new AdminMediaError(
      'MEDIA_NOT_FOUND',
      `Media asset '${id}' is already deleted.`,
    );
  }

  // ── Step 3: destroy the bytes ──
  // `destroyOnCloudinary` throws `ApiError` on failure, which
  // propagates unwrapped.
  await destroyOnCloudinary(row.publicId, row.resourceType);

  // ── Step 4: soft-delete the row ──
  const now = new Date();
  const written = await repo.softDeleteMediaAsset(id, now);

  if (written === null) {
    // Concurrent-delete race. Desired end state holds.
    return { id, deletedAt: now.toISOString() };
  }

  return {
    id,
    deletedAt: written.deletedAt?.toISOString() ?? now.toISOString(),
  };
}

export type { AdminMediaRow } from './admin-media.repository';