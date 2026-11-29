/**
 * @businessplus/api -- admin-category service
 *
 * Domain layer for the admin Category CRUD surface. Sits between the
 * repository (raw data access) and the controller (HTTP adapter).
 * Responsibilities:
 *
 *   1. Translate repository `null` returns and count probes into
 *      typed domain errors.
 *   2. Map storage documents (Mongoose `CategoryDocument`) into the
 *      wire shape (`AdminCategoryView` from @businessplus/shared-types).
 *   3. Own the invariants the repository cannot enforce on its own:
 *      slug uniqueness pre-checks, the in-use delete guard, and the
 *      empty-patch short-circuit.
 *
 * ONE ERROR CLASS, MULTIPLE CODES -- NOW AN ApiError SUBCLASS
 *
 *   `AdminCategoryError` carries a `code` string. The three codes this
 *   slice throws are:
 *
 *     - `CATEGORY_NOT_FOUND`       -- findById / update / delete miss
 *     - `CATEGORY_SLUG_CONFLICT`   -- create or update with a slug that
 *                                     another category already owns
 *     - `CATEGORY_IN_USE`          -- delete blocked by existing
 *                                     services referencing the category
 *
 *   This file is the THIRD migrated service in the errorHandler
 *   migration tracked in `errorHandler.ts` "TRACKED FOLLOW-UP".
 *   The FIRST was `admin-city.service.ts`, the SECOND was
 *   `admin-country.service.ts`. This slice follows the identical
 *   pattern.
 *
 *   BEFORE: `AdminCategoryError extends Error`, carrying a machine-
 *   readable `code` field but NO `statusCode`. The service threw
 *   these; the controller's errorHandler mapped the code to a
 *   status via the shared `DOMAIN_ERROR_STATUS` table. Adding a
 *   code without adding a status produced a runtime warn and a
 *   500 fallback.
 *
 *   AFTER: `AdminCategoryError extends ApiError`. The status is
 *   baked into the instance at construction via the local
 *   `CATEGORY_ERROR_STATUS` map, typed `Record<AdminCategoryErrorCode,
 *   number>` so an incomplete map is a COMPILE error rather than a
 *   runtime fallback. The errorHandler's first branch
 *   (`err instanceof ApiError`) catches these instances, so the
 *   central `DOMAIN_ERROR_STATUS` table no longer needs entries for
 *   any of the three category codes.
 *
 *   THE CODE UNION IS UNCHANGED. Every throw site still says
 *   `new AdminCategoryError('CATEGORY_NOT_FOUND', msg)` -- the
 *   constructor signature `(code, message)` is preserved. Only the
 *   class's parent and internals changed.
 *
 * WHY PRE-CHECK SLUG UNIQUENESS WHEN A UNIQUE INDEX EXISTS
 *
 *   The `slug_unique` index guarantees the DB will reject a duplicate
 *   with an E11000. But an E11000 leaks as a raw Mongo error -- no
 *   `code` field for the errorHandler to map, no clean 409, and no
 *   field-level "which key collided?" signal for the UI. The pre-check
 *   turns that into `CATEGORY_SLUG_CONFLICT` with the offending slug
 *   named in the message.
 *
 *   The index is still the last line of defense against a concurrent
 *   insert racing the pre-check. That race is accepted and rare --
 *   admin writes to a ~50-row collection do not collide in practice.
 *
 * WHY UPDATE SHORT-CIRCUITS ON AN EMPTY PATCH
 *
 *   `Category.findByIdAndUpdate(id, { $set: {} })` is a legal no-op
 *   that still bumps `updatedAt` (Mongoose's timestamp middleware
 *   fires regardless of whether `$set` is populated). That makes a
 *   no-op PATCH look like a real change in the audit trail and on the
 *   wire. The service reads the current document first, computes the
 *   patch, and skips the write entirely when the patch has no keys.
 *
 * ASSUMES A SHAPE-VALID ID
 *
 *   Every `id` argument here is assumed to be a syntactically valid
 *   ObjectId string. The controller's param schema rejects malformed
 *   ids with a 422 before this layer runs -- a CastError reaching this
 *   layer is a caller bug, not a normal 404 path.
 */

import type {
  AdminCategoryView,
  CreateCategoryInput,
  UpdateCategoryInput,
} from '@businessplus/shared-types';

import * as repo from './admin-category.repository';

import { ApiError } from '../../shared/core/ApiError';

import type { CategoryDocument } from '../../shared/models/Category.model';
import type { UpdateCategoryData } from './admin-category.repository';

// -----------------------------------------------------------------------------
// Domain error
// -----------------------------------------------------------------------------

/**
 * The complete set of error codes this service can emit. Every code
 * must have an entry in `CATEGORY_ERROR_STATUS` below -- the map is a
 * total `Record<AdminCategoryErrorCode, number>`, so an incomplete
 * map is a compile error.
 */
export type AdminCategoryErrorCode =
  | 'CATEGORY_NOT_FOUND'
  | 'CATEGORY_SLUG_CONFLICT'
  | 'CATEGORY_IN_USE';

/**
 * Code -> HTTP status. Exhaustive by type: adding a code to the
 * union without adding a status here fails to compile. This is the
 * local replacement for the central `DOMAIN_ERROR_STATUS` table
 * previously consulted by `errorHandler.ts` for these three codes.
 */
const CATEGORY_ERROR_STATUS: Readonly<Record<AdminCategoryErrorCode, number>> = {
  CATEGORY_NOT_FOUND: 404,
  CATEGORY_SLUG_CONFLICT: 409,
  CATEGORY_IN_USE: 409,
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
 * parent and internals changed -- see "ONE ERROR CLASS, MULTIPLE
 * CODES" in the file header.
 */
export class AdminCategoryError extends ApiError {
  constructor(code: AdminCategoryErrorCode, message: string) {
    super(message, {
      statusCode: CATEGORY_ERROR_STATUS[code],
      code,
      // Domain errors are business-rule violations, always raised
      // deliberately. Same posture as the `DOMAIN_ERROR_STATUS`
      // branch's `isOperational: true` in the pre-migration
      // errorHandler.
      isOperational: true,
    });
    this.name = 'AdminCategoryError';
  }
}

// -----------------------------------------------------------------------------
// Storage -> wire mapper
// -----------------------------------------------------------------------------

/**
 * Convert a hydrated Category document into the admin wire shape.
 *
 * `serviceCount` is passed in rather than read from the document --
 * the count is a cross-collection value computed by the repository.
 * Bundling the two at the call site keeps this mapper a pure function
 * with no I/O.
 *
 * Timestamps: Mongoose gives us `Date`; the wire shape declares
 * `string`. `toISOString()` produces the RFC 3339 form the rest of the
 * API uses.
 */
function toView(doc: CategoryDocument, serviceCount: number): AdminCategoryView {
  return {
    id: doc.id,
    name: doc.name,
    slug: doc.slug,
    description: doc.description,
    icon: doc.icon,
    order: doc.order,
    isActive: doc.isActive,
    metaTitle: doc.metaTitle,
    metaDescription: doc.metaDescription,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    serviceCount,
  };
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/**
 * List every category, decorated with its service count.
 *
 * Two queries, always:
 *   1. `repo.listCategories()` -- the full ordered set.
 *   2. `repo.countServicesByCategoryIds(ids)` -- one aggregation across
 *      the `services` collection, returned as a `Map`.
 *
 * No pagination, no filters -- see `admin-category.repository.ts` for
 * the reasoning (taxonomy, not queue).
 */
export async function listCategories(): Promise<readonly AdminCategoryView[]> {
  const docs = await repo.listCategories();
  const ids = docs.map((d) => d.id);
  const counts = await repo.countServicesByCategoryIds(ids);

  return docs.map((doc) => toView(doc, counts.get(doc.id) ?? 0));
}

/**
 * Fetch one category by id, decorated with its service count.
 *
 * Throws `CATEGORY_NOT_FOUND` on miss. The invalid-ObjectId-string
 * case is assumed to have been rejected by the controller; a CastError
 * reaching this layer is a caller bug.
 */
export async function getCategoryById(id: string): Promise<AdminCategoryView> {
  const doc = await repo.findCategoryById(id);
  if (!doc) {
    throw new AdminCategoryError(
      'CATEGORY_NOT_FOUND',
      `Category ${id} was not found.`,
    );
  }

  const serviceCount = await repo.countServicesByCategoryId(doc.id);
  return toView(doc, serviceCount);
}

// -----------------------------------------------------------------------------
// Writes
// -----------------------------------------------------------------------------

/**
 * Create a new category.
 *
 * Slug pre-check first; on conflict, `CATEGORY_SLUG_CONFLICT` names the
 * offending slug. On success, returns the wire view with
 * `serviceCount: 0` -- a brand-new category cannot have services yet.
 *
 * `isActive` is hardcoded to `true`. `CreateCategoryInput` deliberately
 * omits the field (see shared-types/admin-category.ts): create defaults
 * to visible, and an operator who wants a draft flips it via PATCH.
 */
export async function createCategory(
  input: CreateCategoryInput,
): Promise<AdminCategoryView> {
  const existing = await repo.findCategoryBySlug(input.slug);
  if (existing) {
    throw new AdminCategoryError(
      'CATEGORY_SLUG_CONFLICT',
      `A category with slug "${input.slug}" already exists.`,
    );
  }

  const doc = await repo.createCategory({
    name: input.name,
    slug: input.slug,
    description: input.description,
    icon: input.icon,
    order: input.order,
    isActive: true,
    metaTitle: input.metaTitle ?? null,
    metaDescription: input.metaDescription ?? null,
  });

  return toView(doc, 0);
}

/**
 * Apply a partial update to an existing category.
 *
 * Order of operations:
 *   1. Load the current document. Miss -> `CATEGORY_NOT_FOUND`.
 *   2. If the input carries a `slug` that differs from the current one,
 *      probe for another category owning it. Hit -> `CATEGORY_SLUG_CONFLICT`.
 *   3. Build a patch from only the keys the caller actually sent.
 *      `undefined` means "not sent"; `null` on `metaTitle` /
 *      `metaDescription` means "clear".
 *   4. Empty patch -> return the current view without a DB write
 *      (see file header for why).
 *   5. Otherwise write the patch and return the new view with a fresh
 *      service count.
 */
export async function updateCategoryById(
  id: string,
  input: UpdateCategoryInput,
): Promise<AdminCategoryView> {
  const current = await repo.findCategoryById(id);
  if (!current) {
    throw new AdminCategoryError(
      'CATEGORY_NOT_FOUND',
      `Category ${id} was not found.`,
    );
  }

  // Slug pre-check: only run if the caller sent a slug AND it differs
  // from the current one. Sending the same slug is a no-op, not a
  // conflict -- otherwise every PATCH on a form that round-trips the
  // slug would fail.
  if (input.slug !== undefined && input.slug !== current.slug) {
    const owner = await repo.findCategoryBySlug(input.slug);
    if (owner && owner.id !== current.id) {
      throw new AdminCategoryError(
        'CATEGORY_SLUG_CONFLICT',
        `A category with slug "${input.slug}" already exists.`,
      );
    }
  }

  // Build the patch from only the keys the caller actually sent.
  // `undefined` is filtered out so the repository never sees a `$set`
  // with an undefined value (Mongoose would treat it as a no-op
  // assignment, but the key would still appear in the update).
  const patch: UpdateCategoryData = {};

  if (input.name !== undefined) patch.name = input.name;
  if (input.slug !== undefined) patch.slug = input.slug;
  if (input.description !== undefined) patch.description = input.description;
  if (input.icon !== undefined) patch.icon = input.icon;
  if (input.order !== undefined) patch.order = input.order;
  if (input.isActive !== undefined) patch.isActive = input.isActive;

  // metaTitle / metaDescription accept `null` as an explicit "clear".
  // The `!== undefined` check preserves `null`; only truly-absent keys
  // are dropped.
  if (input.metaTitle !== undefined) patch.metaTitle = input.metaTitle;
  if (input.metaDescription !== undefined) patch.metaDescription = input.metaDescription;

  // Empty patch -> no-op. Return the current view WITHOUT writing, so
  // `updatedAt` is not bumped for a request that changed nothing.
  if (Object.keys(patch).length === 0) {
    const serviceCount = await repo.countServicesByCategoryId(current.id);
    return toView(current, serviceCount);
  }

  const updated = await repo.updateCategoryById(id, patch);
  if (!updated) {
    // Should be unreachable: we just read the document. If a concurrent
    // request deleted it between our read and this write, the write
    // returns null. Treat as not-found rather than throwing 500 --
    // the caller asked to update a category that no longer exists.
    throw new AdminCategoryError(
      'CATEGORY_NOT_FOUND',
      `Category ${id} was not found.`,
    );
  }

  const serviceCount = await repo.countServicesByCategoryId(updated.id);
  return toView(updated, serviceCount);
}

/**
 * Hard-delete a category.
 *
 * Order of operations:
 *   1. Load the current document. Miss -> `CATEGORY_NOT_FOUND`.
 *   2. Count services referencing it. Non-zero -> `CATEGORY_IN_USE`
 *      with the count in the message so the operator sees the scope
 *      of the problem.
 *   3. Delete. Returns void -- the caller sends an empty envelope.
 *
 * No soft-delete path here. `isActive: false` is the soft-hide, driven
 * through `updateCategoryById`. This function is the destructive
 * operation and is guarded accordingly.
 */
export async function deleteCategoryById(id: string): Promise<void> {
  const current = await repo.findCategoryById(id);
  if (!current) {
    throw new AdminCategoryError(
      'CATEGORY_NOT_FOUND',
      `Category ${id} was not found.`,
    );
  }

  const serviceCount = await repo.countServicesByCategoryId(current.id);
  if (serviceCount > 0) {
    throw new AdminCategoryError(
      'CATEGORY_IN_USE',
      `Category ${current.id} is referenced by ${serviceCount} service${
        serviceCount === 1 ? '' : 's'
      } and cannot be deleted. Deactivate it instead.`,
    );
  }

  const removed = await repo.deleteCategoryById(id);
  if (!removed) {
    // Same race as update: the document was deleted between our read
    // and the delete. Report not-found rather than 500.
    throw new AdminCategoryError(
      'CATEGORY_NOT_FOUND',
      `Category ${id} was not found.`,
    );
  }
}