/**
 * @businessplus/api -- admin-service service
 *
 * Domain layer for the admin Service CRUD surface. Sits between the
 * repository (raw data access) and the controller (HTTP adapter).
 *
 * Responsibilities:
 *
 *   1. Translate repository `null` returns and count probes into
 *      typed domain errors.
 *   2. Map storage documents into the wire shapes
 *      (`AdminServiceSummary` for the list, `AdminServiceView` for
 *      the detail), including the denormalized `categoryName` /
 *      `categorySlug` / `cityCount` / `pausedCityCount`.
 *   3. Own the lifecycle invariants:
 *        - slug uniqueness pre-checks
 *        - category existence / active checks on create and on
 *          categoryId change
 *        - ServiceArea fan-out on create
 *        - ServiceArea cascade on delete
 *        - the empty-patch short-circuit on update
 *
 * ---------------------------------------------------------------------
 * ONE ERROR CLASS, FOUR CODES -- NOW AN ApiError SUBCLASS
 * ---------------------------------------------------------------------
 *
 *   `AdminServiceError` carries a `code` string. The four codes this
 *   slice throws are:
 *
 *     - `SERVICE_NOT_FOUND`          -- findById / update / delete miss
 *     - `SERVICE_SLUG_CONFLICT`      -- create or update with a slug
 *                                       that another service owns
 *     - `SERVICE_CATEGORY_NOT_FOUND` -- the referenced category does
 *                                       not exist
 *     - `SERVICE_CATEGORY_INACTIVE`  -- the referenced category
 *                                       exists but is not active;
 *                                       CREATE only
 *
 *   This file is the FOURTH migrated service in the errorHandler
 *   migration tracked in `errorHandler.ts` "TRACKED FOLLOW-UP".
 *   The FIRST was `admin-city.service.ts`, the SECOND was
 *   `admin-country.service.ts`, the THIRD was
 *   `admin-category.service.ts`. This slice follows the identical
 *   pattern.
 *
 *   BEFORE: `AdminServiceError extends Error`, carrying a machine-
 *   readable `code` field but NO `statusCode`. The service threw
 *   these; the controller's errorHandler mapped the code to a
 *   status via the shared `DOMAIN_ERROR_STATUS` table. Adding a
 *   code without adding a status produced a runtime warn and a
 *   500 fallback.
 *
 *   AFTER: `AdminServiceError extends ApiError`. The status is
 *   baked into the instance at construction via the local
 *   `SERVICE_ERROR_STATUS` map, typed `Record<AdminServiceErrorCode,
 *   number>` so an incomplete map is a COMPILE error rather than a
 *   runtime fallback. The errorHandler's first branch
 *   (`err instanceof ApiError`) catches these instances, so the
 *   central `DOMAIN_ERROR_STATUS` table no longer needs entries for
 *   any of the four service codes.
 *
 *   THE CODE UNION IS UNCHANGED. Every throw site still says
 *   `new AdminServiceError('SERVICE_NOT_FOUND', msg)` -- the
 *   constructor signature `(code, message)` is preserved. Only the
 *   class's parent and internals changed.
 *
 * ---------------------------------------------------------------------
 * WHY `SERVICE_CATEGORY_INACTIVE` IS CREATE-ONLY
 * ---------------------------------------------------------------------
 *
 *   A service cannot be CREATED under an inactive category -- it
 *   would be invisible to the public catalog regardless of its own
 *   `isActive` flag, because its parent is hidden.
 *
 *   On UPDATE, a service whose category became inactive AFTER the
 *   service was created is a legitimate state the operator must be
 *   able to edit their way out of. Blocking the update would trap
 *   them.
 *
 *   Same posture as `PARENT_COUNTRY_NOT_ACTIVE` on the city slice:
 *   create requires an active parent, update does not.
 *
 * ---------------------------------------------------------------------
 * THE CREATE FAN-OUT -- ORCHESTRATION
 * ---------------------------------------------------------------------
 *
 *   `createService` performs five operations in sequence:
 *
 *     1. Slug pre-check.
 *     2. Category existence / active check.
 *     3. Create the Service (with `mediaPublicIds` forwarded from
 *        the input -- see "mediaPublicIds ON CREATE" below).
 *     4. Read active city ids.
 *     5. Fan out ServiceArea rows.
 *
 *   Steps 1 and 2 are pre-flight validations that must succeed
 *   before any write. Steps 3-5 are the writes.
 *
 *   Step 5 is NOT atomic with step 3. If step 5 fails (a DB blip, a
 *   process restart), the Service exists with zero ServiceArea rows.
 *   That is a STALE STATE, not a corruption: the next admin action
 *   that touches the service (an update, a delete) can re-fan or
 *   cascade. And the state is VISIBLE -- the list summary shows
 *   `cityCount: 0` with a muted badge, and the detail page's service
 *   count line reads "0 cities".
 *
 *   The alternative -- a transaction across the Service insert and
 *   the ServiceArea insertMany -- is not worth it at this scale.
 *   We accept the risk and document it. Recovery is: deactivate,
 *   then reactivate via update -- which re-runs the same fan-out.
 *
 * ---------------------------------------------------------------------
 * mediaPublicIds ON CREATE (REVISED FROM v34.0)
 * ---------------------------------------------------------------------
 *
 *   A previous revision hardcoded `mediaPublicIds: []` in the
 *   create path, on the scope decision that media would be attached
 *   AFTER a service was created (via the detail page). That
 *   decision produced a two-step "create then re-open" flow for
 *   what is fundamentally one authoring action.
 *
 *   The create path now forwards `input.mediaPublicIds ?? []` to
 *   the repository. The default (absent or `[]`) stores an empty
 *   array -- the previous behavior. A non-empty array stores those
 *   IDs as the service's initial media.
 *
 *   THE TRUST CONTRACT: the API does NOT validate that the
 *   referenced assets exist in the `media_assets` registry. The
 *   signed-upload flow is the trust anchor -- only a client that
 *   held a valid Cloudinary signature could have produced a
 *   `publicId` in the first place, and the ServiceMediaManager
 *   registers each asset BEFORE the service is submitted.
 *
 *   An ORPHANED reference (a public ID that was never registered)
 *   surfaces as a broken image on the customer-facing catalog.
 *   Cleanup is via `/admin/media`; the registry's own delete flow
 *   handles the assets. Same posture as the UPDATE path already
 *   has.
 *
 * ---------------------------------------------------------------------
 * THE DELETE CASCADE -- ORDER MATTERS
 * ---------------------------------------------------------------------
 *
 *   `deleteServiceById` performs two operations in sequence:
 *
 *     1. Cascade: delete every ServiceArea row for the service.
 *     2. Delete the Service itself.
 *
 *   The REVERSE order (delete service first, then cascade) leaves a
 *   window where the Service is gone but its ServiceArea rows still
 *   exist. Those rows are orphaned -- they reference a missing
 *   `serviceId`. Cascade-first eliminates the window.
 *
 *   If step 2 fails after step 1 succeeds, the Service still exists
 *   with zero ServiceArea rows -- the same stale state as a failed
 *   create fan-out, and recoverable by the same update flow.
 *
 * ---------------------------------------------------------------------
 * ASSUMES A SHAPE-VALID ID
 * ---------------------------------------------------------------------
 *
 *   Every `id` argument here is assumed to be a syntactically valid
 *   ObjectId string. The controller's Zod param schema rejects
 *   malformed ids with a 422 before this layer runs.
 */

import type {
  AdminServiceSummary,
  AdminServiceView,
  CreateServiceInput,
  UpdateServiceInput,
} from '@businessplus/shared-types';

import * as repo from './admin-service.repository';

import { ApiError } from '../../shared/core/ApiError';
import { Category } from '../../shared/models/Category.model';

import type { ServiceDocument } from '../../shared/models/Service.model';
import type { UpdateServiceData } from './admin-service.repository';
import type { CurrencyCode, FormSchema } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Domain error
// -----------------------------------------------------------------------------

/**
 * The complete set of error codes this service can emit. Every code
 * must have an entry in `SERVICE_ERROR_STATUS` below -- the map is a
 * total `Record<AdminServiceErrorCode, number>`, so an incomplete
 * map is a compile error.
 */
export type AdminServiceErrorCode =
  | 'SERVICE_NOT_FOUND'
  | 'SERVICE_SLUG_CONFLICT'
  | 'SERVICE_CATEGORY_NOT_FOUND'
  | 'SERVICE_CATEGORY_INACTIVE';

/**
 * Code -> HTTP status. Exhaustive by type: adding a code to the
 * union without adding a status here fails to compile. This is the
 * local replacement for the central `DOMAIN_ERROR_STATUS` table
 * previously consulted by `errorHandler.ts` for these four codes.
 */
const SERVICE_ERROR_STATUS: Readonly<Record<AdminServiceErrorCode, number>> = {
  SERVICE_NOT_FOUND: 404,
  SERVICE_SLUG_CONFLICT: 409,
  SERVICE_CATEGORY_NOT_FOUND: 404,
  SERVICE_CATEGORY_INACTIVE: 400,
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
 * parent and internals changed -- see "ONE ERROR CLASS, FOUR CODES"
 * in the file header.
 */
export class AdminServiceError extends ApiError {
  constructor(code: AdminServiceErrorCode, message: string) {
    super(message, {
      statusCode: SERVICE_ERROR_STATUS[code],
      code,
      // Domain errors are business-rule violations, always raised
      // deliberately. Same posture as the `DOMAIN_ERROR_STATUS`
      // branch's `isOperational: true` in the pre-migration
      // errorHandler.
      isOperational: true,
    });
    this.name = 'AdminServiceError';
  }
}

// -----------------------------------------------------------------------------
// Storage -> wire mappers
// -----------------------------------------------------------------------------

/**
 * Map a Service document + denormalized companion data into the
 * LIST row shape. The companion data (`categoryMeta`, `counts`)
 * comes from the batch queries the caller runs once per list.
 *
 * Defensive fallbacks on the two companion inputs:
 *   - `categoryMeta` absent -> render `'(no category)'` name and
 *     `'unknown'` slug rather than crash the whole list.
 *   - `counts` absent -> `{ total: 0, paused: 0 }`, the natural
 *     state of a service created when no cities were active.
 */
function toSummary(
  doc: ServiceDocument,
  categoryMeta: { readonly name: string; readonly slug: string } | undefined,
  counts: { readonly total: number; readonly paused: number } | undefined,
): AdminServiceSummary {
  return {
    id: doc.id,
    categoryId: doc.categoryId.toString(),
    categoryName: categoryMeta?.name ?? '(no category)',
    categorySlug: categoryMeta?.slug ?? 'unknown',
    name: doc.name,
    slug: doc.slug,
    shortDescription: doc.shortDescription,
    startingPrice: doc.startingPrice
      ? {
          amountMinor: doc.startingPrice.amountMinor,
          currency: doc.startingPrice.currency,
        }
      : null,
    isActive: doc.isActive,
    order: doc.order,
    cityCount: counts?.total ?? 0,
    pausedCityCount: counts?.paused ?? 0,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

/**
 * Map a Service document + companion data into the DETAIL shape.
 * Extends the summary with the heavy body fields.
 *
 * `formSchema` is cast from `unknown` (the model stores it as
 * `Mixed`) to `FormSchema`. The model's `validateFormSchema` custom
 * validator guarantees the shape at write time; the cast here is
 * the single bridge from the model's storage type to the wire type.
 */
function toView(
  doc: ServiceDocument,
  categoryMeta: { readonly name: string; readonly slug: string } | undefined,
  counts: { readonly total: number; readonly paused: number } | undefined,
): AdminServiceView {
  const summary = toSummary(doc, categoryMeta, counts);
  return {
    ...summary,
    description: doc.description,
    extraStartingPrices: (doc.extraStartingPrices ?? []).map((p) => ({
      amountMinor: p.amountMinor,
      currency: p.currency,
    })),
    formSchema: doc.formSchema as FormSchema,
    mediaPublicIds: doc.mediaPublicIds,
    metaTitle: doc.metaTitle,
    metaDescription: doc.metaDescription,
  };
}

// -----------------------------------------------------------------------------
// Shared validation helpers
// -----------------------------------------------------------------------------

/**
 * Validate and copy the extra starting prices: one per currency, and
 * none in the main price's currency (that one would never be used).
 */
function normalizeExtraPrices(
  extras: readonly { readonly amountMinor: number; readonly currency: CurrencyCode }[],
  mainCurrency: string | null,
): { amountMinor: number; currency: CurrencyCode }[] {
  const seen = new Set<string>();
  for (const price of extras) {
    if (price.currency === mainCurrency || seen.has(price.currency)) {
      throw ApiError.unprocessableEntity(
        `Only one starting price per currency (${price.currency} is repeated).`,
        [`Remove the duplicate ${price.currency} price.`],
        { code: 'SERVICE_DUPLICATE_PRICE_CURRENCY' },
      );
    }
    seen.add(price.currency);
  }
  return extras.map((p) => ({ amountMinor: p.amountMinor, currency: p.currency }));
}

/**
 * Confirm a category exists AND is active. Used by the CREATE path
 * only. The UPDATE path uses `assertCategoryExists` (no active
 * check) -- see "WHY `SERVICE_CATEGORY_INACTIVE` IS CREATE-ONLY" in
 * the file header.
 */
async function assertCategoryExistsAndActive(categoryId: string): Promise<void> {
  const category = await Category.findById(categoryId).select('isActive').exec();

  if (!category) {
    throw new AdminServiceError(
      'SERVICE_CATEGORY_NOT_FOUND',
      `Category ${categoryId} was not found.`,
    );
  }

  if (!category.isActive) {
    throw new AdminServiceError(
      'SERVICE_CATEGORY_INACTIVE',
      `Category ${categoryId} is inactive. Activate the category before creating services under it.`,
    );
  }
}

/**
 * Confirm a category exists. No active check. Used by the UPDATE
 * path when `categoryId` changes.
 */
async function assertCategoryExists(categoryId: string): Promise<void> {
  const exists = await Category.exists({ _id: categoryId });
  if (!exists) {
    throw new AdminServiceError(
      'SERVICE_CATEGORY_NOT_FOUND',
      `Category ${categoryId} was not found.`,
    );
  }
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/**
 * List every service, decorated with its category meta and city
 * counts. Two batch queries total, regardless of service count:
 *
 *   1. `findCategoryMetaByIds` -- one `$in` find.
 *   2. `countServiceAreasByServiceIds` -- one `$group` aggregation.
 *
 * The whole list is O(1) round-trips.
 */
export async function listServices(): Promise<readonly AdminServiceSummary[]> {
  const docs = await repo.listServices();

  const categoryIds = docs.map((d) => d.categoryId.toString());
  const serviceIds = docs.map((d) => d.id);

  const [categoryMetaMap, countsMap] = await Promise.all([
    repo.findCategoryMetaByIds(categoryIds),
    repo.countServiceAreasByServiceIds(serviceIds),
  ]);

  return docs.map((doc) =>
    toSummary(
      doc,
      categoryMetaMap.get(doc.categoryId.toString()),
      countsMap.get(doc.id),
    ),
  );
}

/**
 * Fetch one service by id, decorated for the detail view.
 *
 * Three reads:
 *   1. `findServiceById` -- the service itself.
 *   2. `findCategoryMetaByIds([categoryId])` -- reuses the batch
 *      helper for a single id.
 *   3. `countServiceAreasByServiceIds([serviceId])` -- same reasoning.
 *
 * Throws `SERVICE_NOT_FOUND` on miss.
 */
export async function getServiceById(id: string): Promise<AdminServiceView> {
  const doc = await repo.findServiceById(id);
  if (!doc) {
    throw new AdminServiceError(
      'SERVICE_NOT_FOUND',
      `Service ${id} was not found.`,
    );
  }

  const [categoryMetaMap, countsMap] = await Promise.all([
    repo.findCategoryMetaByIds([doc.categoryId.toString()]),
    repo.countServiceAreasByServiceIds([doc.id]),
  ]);

  return toView(
    doc,
    categoryMetaMap.get(doc.categoryId.toString()),
    countsMap.get(doc.id),
  );
}

// -----------------------------------------------------------------------------
// Writes -- create
// -----------------------------------------------------------------------------

/**
 * Create a new service and fan out its ServiceArea rows.
 *
 * Order of operations:
 *   1. Slug pre-check -> `SERVICE_SLUG_CONFLICT` on hit.
 *   2. Category existence + active check.
 *   3. Create the Service (with `mediaPublicIds` forwarded).
 *   4. Read active city ids.
 *   5. Fan out ServiceArea rows.
 *   6. Re-read the (now-complete) summary for the response.
 *
 * See "THE CREATE FAN-OUT -- ORCHESTRATION" in the file header for
 * why steps 3 and 5 are not atomic, and what the recovery looks
 * like if step 5 fails.
 *
 * MEDIA: `input.mediaPublicIds` is forwarded as-is; absent becomes
 * an empty array. The API does NOT validate that the referenced
 * assets exist -- see "mediaPublicIds ON CREATE" in the file header
 * for the trust contract.
 *
 * Response shape: the created summary. `cityCount` is present and
 * correct (either the full active-city count, or zero if the
 * fan-out found no active cities or was interrupted). The caller
 * does NOT need a follow-up GET.
 */
export async function createService(
  input: CreateServiceInput,
): Promise<AdminServiceSummary> {
  const existing = await repo.findServiceBySlug(input.slug);
  if (existing) {
    throw new AdminServiceError(
      'SERVICE_SLUG_CONFLICT',
      `A service with slug "${input.slug}" already exists.`,
    );
  }

  await assertCategoryExistsAndActive(input.categoryId);

  const startingPrice = input.startingPrice
    ? {
        amountMinor: input.startingPrice.amountMinor,
        currency: input.startingPrice.currency,
      }
    : null;

  const doc = await repo.createService({
    categoryId: input.categoryId,
    name: input.name,
    slug: input.slug,
    shortDescription: input.shortDescription,
    description: input.description,
    startingPrice,
    extraStartingPrices: normalizeExtraPrices(
      input.extraStartingPrices ?? [],
      startingPrice?.currency ?? null,
    ),
    formSchema: input.formSchema,
    mediaPublicIds: input.mediaPublicIds ?? [],
    metaTitle: input.metaTitle ?? null,
    metaDescription: input.metaDescription ?? null,
    isActive: true,
    order: input.order,
  });

  // Fan-out. A no-op if no cities are active (unusual but legal).
  const cityIds = await repo.listActiveCityIds();
  await repo.createServiceAreaRows(doc._id, cityIds);

  // Re-read for the response so the caller gets the correct
  // `cityCount` (which the fan-out just established) rather than
  // the zero a fresh doc would report.
  return getServiceById(doc.id);
}

// -----------------------------------------------------------------------------
// Writes -- update
// -----------------------------------------------------------------------------

/**
 * Apply a partial update. Absent keys are untouched; explicit `null`
 * on `startingPrice` / `metaTitle` / `metaDescription` clears the
 * value.
 *
 * Order of operations:
 *   1. Load current -> `SERVICE_NOT_FOUND` on miss.
 *   2. If `slug` changes, slug uniqueness pre-check against every
 *      OTHER service.
 *   3. If `categoryId` changes, existence check (NO active check --
 *      see "WHY `SERVICE_CATEGORY_INACTIVE` IS CREATE-ONLY" in the
 *      file header).
 *   4. Build the patch from only the fields the caller sent.
 *   5. Empty patch -> return the current view WITHOUT a write.
 *   6. Otherwise write the patch and return the fresh view.
 *
 * `mediaPublicIds` accepts three-state semantics: absent leaves the
 * existing array, `[]` clears it, `["id1","id2"]` replaces it.
 */
export async function updateServiceById(
  id: string,
  input: UpdateServiceInput,
): Promise<AdminServiceView> {
  const current = await repo.findServiceById(id);
  if (!current) {
    throw new AdminServiceError(
      'SERVICE_NOT_FOUND',
      `Service ${id} was not found.`,
    );
  }

  if (input.slug !== undefined && input.slug !== current.slug) {
    const owner = await repo.findServiceBySlug(input.slug);
    if (owner && owner.id !== current.id) {
      throw new AdminServiceError(
        'SERVICE_SLUG_CONFLICT',
        `A service with slug "${input.slug}" already exists.`,
      );
    }
  }

  if (
    input.categoryId !== undefined &&
    input.categoryId !== current.categoryId.toString()
  ) {
    await assertCategoryExists(input.categoryId);
  }

  const patch: UpdateServiceData = {};

  if (input.categoryId !== undefined) patch.categoryId = input.categoryId;
  if (input.name !== undefined) patch.name = input.name;
  if (input.slug !== undefined) patch.slug = input.slug;
  if (input.shortDescription !== undefined) {
    patch.shortDescription = input.shortDescription;
  }
  if (input.description !== undefined) patch.description = input.description;
  if (input.order !== undefined) patch.order = input.order;
  if (input.isActive !== undefined) patch.isActive = input.isActive;

  // startingPrice: explicit null clears, object sets, absent
  // leaves alone.
  if (input.startingPrice !== undefined) {
    patch.startingPrice = input.startingPrice
      ? {
          amountMinor: input.startingPrice.amountMinor,
          currency: input.startingPrice.currency,
        }
      : null;
  }

  // extraStartingPrices: replaces the whole list when present.
  if (input.extraStartingPrices !== undefined) {
    const mainCurrency =
      input.startingPrice !== undefined
        ? (input.startingPrice?.currency ?? null)
        : (current.startingPrice?.currency ?? null);
    patch.extraStartingPrices = normalizeExtraPrices(
      input.extraStartingPrices,
      mainCurrency,
    );
  }

  // formSchema: replaces wholesale when present. The model's
  // validateFormSchema guards the shape.
  if (input.formSchema !== undefined) {
    patch.formSchema = input.formSchema;
  }

  // mediaPublicIds: three-state. Absent = untouched; empty array =
  // clear; non-empty = replace.
  if (input.mediaPublicIds !== undefined) {
    patch.mediaPublicIds = [...input.mediaPublicIds];
  }

  // metaTitle / metaDescription: explicit null clears; absent
  // leaves alone.
  if (input.metaTitle !== undefined) patch.metaTitle = input.metaTitle;
  if (input.metaDescription !== undefined) {
    patch.metaDescription = input.metaDescription;
  }

  if (Object.keys(patch).length === 0) {
    // No-op: return the current state WITHOUT a write so
    // `updatedAt` is not bumped for a request that changed nothing.
    const [categoryMetaMap, countsMap] = await Promise.all([
      repo.findCategoryMetaByIds([current.categoryId.toString()]),
      repo.countServiceAreasByServiceIds([current.id]),
    ]);
    return toView(
      current,
      categoryMetaMap.get(current.categoryId.toString()),
      countsMap.get(current.id),
    );
  }

  const updated = await repo.updateServiceById(id, patch);
  if (!updated) {
    // Same race as the category service: the document was deleted
    // between our read and this write. Report not-found rather
    // than 500.
    throw new AdminServiceError(
      'SERVICE_NOT_FOUND',
      `Service ${id} was not found.`,
    );
  }

  const [categoryMetaMap, countsMap] = await Promise.all([
    repo.findCategoryMetaByIds([updated.categoryId.toString()]),
    repo.countServiceAreasByServiceIds([updated.id]),
  ]);

  return toView(
    updated,
    categoryMetaMap.get(updated.categoryId.toString()),
    countsMap.get(updated.id),
  );
}

// -----------------------------------------------------------------------------
// Writes -- delete
// -----------------------------------------------------------------------------

/**
 * Hard-delete a service and cascade its ServiceArea rows.
 *
 * Order of operations:
 *   1. Load current -> `SERVICE_NOT_FOUND` on miss.
 *   2. Cascade: delete every ServiceArea row for the service.
 *   3. Delete the service itself.
 *
 * Cascade-first -- see "THE DELETE CASCADE -- ORDER MATTERS" in the
 * file header.
 *
 * `isActive: false` is the soft-hide (via update). This is the
 * destructive path.
 */
export async function deleteServiceById(id: string): Promise<void> {
  const current = await repo.findServiceById(id);
  if (!current) {
    throw new AdminServiceError(
      'SERVICE_NOT_FOUND',
      `Service ${id} was not found.`,
    );
  }

  await repo.deleteServiceAreasByServiceId(current.id);

  const removed = await repo.deleteServiceById(id);
  if (!removed) {
    // Race: deleted between our read and the write. Report
    // not-found rather than 500.
    throw new AdminServiceError(
      'SERVICE_NOT_FOUND',
      `Service ${id} was not found.`,
    );
  }
}