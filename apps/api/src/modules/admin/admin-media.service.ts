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
 *   Consequently this file does NOT import `ApiError` -- it never
 *   constructs one. Cloudinary's `ApiError`s reach the errorHandler
 *   via the propagate-through path, not through any symbol here.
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
 * THE ERROR CLASS
 * ─────────────────────────────────────────────────────────────────
 *
 *   `AdminMediaError extends Error` carrying a machine-readable
 *   `code` union. The controller/errorHandler inspects `code` (not
 *   the message) to choose the HTTP status. Mirrors `AdminPricingError`,
 *   `AdminCityError`, `AdminCountryError` exactly.
 *
 *   Codes this slice introduces and their intended HTTP mapping:
 *
 *     MEDIA_NOT_FOUND        → 404
 *     INVALID_PAGE           → 422
 *     INVALID_PAGE_SIZE      → 422
 *
 *   The three codes MUST be present in `errorHandler.ts`'s
 *   `DOMAIN_ERROR_STATUS` map for the mapping to take effect. Until
 *   they are, an `AdminMediaError` falls through to the loud 500 +
 *   "Unmapped domain error code" warn path -- visible immediately,
 *   which is the correct failure mode, just not the target status.
 *
 *   See "TRACKED FOLLOW-UPS" below.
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
 *   2. `errorHandler.ts` must add `MEDIA_NOT_FOUND` (404),
 *      `INVALID_PAGE` (422), `INVALID_PAGE_SIZE` (422) to
 *      `DOMAIN_ERROR_STATUS`. If `INVALID_PAGE` / `INVALID_PAGE_SIZE`
 *      are already mapped (from the media slice), only
 *      `MEDIA_NOT_FOUND` is new.
 *
 *   3. No history/revision endpoint. The admin console shows current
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
 *     decision, not a technical one. If a "your asset was removed
 *     by an admin" notification ships, it lands as an explicit call
 *     in `deleteMediaById`, not here as a side effect of the write.
 *
 *   - NO soft-delete cache invalidation. `revalidatePath` is a
 *     Server Action concern (Web side); this file is API-only.
 */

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
 * The complete set of error codes this service can emit. Mapped to
 * HTTP status codes by `errorHandler.ts`'s `DOMAIN_ERROR_STATUS`.
 *
 * See the file header "THE ERROR CLASS" and "PAGINATION -- REUSING
 * THE USER-SCOPED CODES".
 */
export type AdminMediaErrorCode =
  | 'MEDIA_NOT_FOUND'
  | 'INVALID_PAGE'
  | 'INVALID_PAGE_SIZE';

/**
 * Service-layer error. Carries a machine-readable `code` alongside
 * a human-readable `message`. The controller/errorHandler inspects
 * `code` (not the message) to choose the HTTP status.
 */
export class AdminMediaError extends Error {
  public readonly code: AdminMediaErrorCode;

  constructor(code: AdminMediaErrorCode, message: string) {
    super(message);
    this.name = 'AdminMediaError';
    this.code = code;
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
 * silently passed to the repository as a no-op. The wire contract
 * (`AdminMediaStatusFilter`) is the source of truth; the `satisfies`
 * guard makes drift a compile error.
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
 * contract. The one non-obvious decision is `ownerEmail`:
 * `row.ownerEmail ?? '(unknown)'`. See the mapper's slot in the file
 * header for the rationale.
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
 * Return one page of the platform's media assets. See the file header
 * "PAGINATION" for how `INVALID_PAGE` and `INVALID_PAGE_SIZE` reuse
 * the user-scoped codes.
 *
 * Defaults applied here (not at the route layer) so any future
 * internal caller -- a script, a worker -- gets the same protection
 * against an unbounded read. Same posture as
 * `media.service.listForOwner`.
 *
 * The status filter is validated against `VALID_STATUS_FILTERS` even
 * though the wire contract's union already constrains it. Defense in
 * depth: a controller that skipped Zod (a future refactor, a test
 * helper) cannot pass an unrecognized status through to the
 * repository, where it would silently degrade to "all".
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
    // but a direct caller could smuggle a bad value. Treat as a
    // 422 with the same code as the other query validations -- the
    // problem IS the query.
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

  // Derived pagination fields. Same math as
  // `media.service.listForOwner` -- see that file's header
  // "PAGINATED RESULT" for the empty-result edge case
  // (`totalPages === 0`, not 1).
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
 * INCLUDES SOFT-DELETED ASSETS. The repository returns rows
 * regardless of `deletedAt` state -- the admin audit workflow needs
 * to render a soft-deleted asset (with a "deleted at" badge) after
 * the delete action. Filtering here would make the post-delete
 * redirect a 404, which is exactly the UX we do not want.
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
 * ORDER AND FAILURE MODES (same discipline as
 * `media.service.deleteUpload` -- see that file's header for the
 * full reasoning):
 *
 *   1. Read the asset. `null` → 404. The read pulls the `publicId`
 *      and `resourceType` we need for the Cloudinary destroy.
 *
 *   2. Reject already-deleted assets. The read returns deleted rows
 *      (the detail view needs them), so an id pointing at a
 *      soft-deleted asset must be caught here. `MEDIA_NOT_FOUND` --
 *      not a distinct code -- because from the caller's perspective
 *      "there is no live asset here to delete" is the honest
 *      answer.
 *
 *   3. Destroy on Cloudinary. Any failure here throws BEFORE the row
 *      is touched, so the asset remains live and visible. A retry
 *      re-runs both steps cleanly.
 *
 *   4. Soft-delete the row. `null` here means a concurrent delete
 *      beat us to it -- the other caller already ran their own
 *      destroy (which returned 'not found' because we destroyed
 *      first) and already soft-deleted the row. The desired end
 *      state holds. Report success -- a 404 here would tell the
 *      admin "nothing happened" when in fact their intent succeeded.
 *
 * The `actorUserId` parameter is accepted but NOT used. It is
 * present for symmetry with the other admin write endpoints
 * (`admin-pricing.service.activateCatalog(countryId, actorUserId)`,
 * etc.) and to reserve the parameter slot for a future
 * `MediaAssetAdminAction` audit row. Removing it now would be a
 * signature change later. Underscore-prefixed to satisfy
 * `noUnusedParameters` -- see `tsconfig.base.json`'s rule on
 * underscore-prefixed parameters.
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
  //
  // The repository's soft-delete uses `{ deletedAt: null }` as its
  // predicate, so calling it on an already-deleted row would return
  // null and we would have to reverse-engineer the reason. Catching
  // it here is clearer AND lets us skip the Cloudinary destroy call
  // entirely -- the bytes are already gone, so calling destroy would
  // just be a wasted round-trip that returns 'not found'.
  if (row.deletedAt !== null) {
    throw new AdminMediaError(
      'MEDIA_NOT_FOUND',
      `Media asset '${id}' is already deleted.`,
    );
  }

  // ── Step 3: destroy the bytes ──
  //
  // `destroyOnCloudinary` throws `ApiError` on failure. That
  // propagates unwrapped -- see the file header "WHY CLOUDINARY
  // ERRORS PROPAGATE UNWRAPPED".
  await destroyOnCloudinary(row.publicId, row.resourceType);

  // ── Step 4: soft-delete the row ──
  //
  // `deletedAt` is generated HERE (not in the repository) so the
  // clock is controlled by the service layer -- same pattern as
  // `admin-pricing.service.activateCatalog`. The `updatedAt` bump
  // is handled by the repository (see its header "SOFT DELETE").
  const now = new Date();
  const written = await repo.softDeleteMediaAsset(id, now);

  if (written === null) {
    // Concurrent-delete race. The other caller's destroy returned
    // 'not found' (because ours won), and their soft-delete won the
    // Mongo race. The desired end state holds. Report success with
    // the timestamp we tried to write -- the caller cannot tell the
    // difference, and should not.
    return { id, deletedAt: now.toISOString() };
  }

  return {
    id,
    deletedAt: written.deletedAt?.toISOString() ?? now.toISOString(),
  };
}

// Re-export the row type alongside the functions -- controllers
// that catch-and-inspect need the type, and re-importing from a
// second path would be worse. Same pattern as
// `admin-pricing.service.ts`.
export type { AdminMediaRow } from './admin-media.repository';