/**
 * @businessplus/api -- admin-banner service
 *
 * Business logic for the /admin/banners slice. Sits between the
 * controller (HTTP parsing) and the repository (data access). Owns
 * the guards, the three-state field application, the window
 * validation, the wire-shape mapping, and the delete flow.
 *
 * ---------------------------------------------------------------------
 * WHAT LIVES HERE
 * ---------------------------------------------------------------------
 *
 *   Read functions:
 *
 *     listBanners(filter, page, pageSize)
 *     getBannerById(id)
 *
 *   Write functions:
 *
 *     createBanner(input)
 *     updateBanner(id, input)
 *     deleteBanner(id)
 *
 * ---------------------------------------------------------------------
 * THE GUARDS (in order of evaluation)
 * ---------------------------------------------------------------------
 *
 *   CREATE path:
 *
 *     1. BANNER_CITY_NOT_FOUND   (404)  -- the cityId (when present and
 *                                          non-null) does not resolve
 *                                          to an active City
 *     2. BANNER_INVALID_WINDOW   (400)  -- startsAt >= endsAt
 *
 *   UPDATE path:
 *
 *     1. BANNER_NOT_FOUND        (404)  -- id does not resolve
 *     2. BANNER_CITY_NOT_FOUND   (404)  -- cityId is being set to a
 *                                          non-null value that does
 *                                          not resolve to an active
 *                                          City
 *     3. BANNER_INVALID_WINDOW   (400)  -- the EFFECTIVE startsAt /
 *                                          endsAt after applying the
 *                                          patch is not strictly
 *                                          increasing
 *
 *   DELETE path:
 *
 *     1. BANNER_NOT_FOUND        (404)  -- id does not resolve
 *
 *   The order matters. On UPDATE, the existence check fires before
 *   anything else so a missing banner surfaces the fundamental
 *   problem rather than a downstream validation error that would be
 *   confusing without the row in context.
 *
 * ---------------------------------------------------------------------
 * WHY NO BANNER_SLOT_CONFLICT GUARD
 * ---------------------------------------------------------------------
 *
 *   Multiple banners can legitimately target the same (slot, cityId)
 *   with overlapping windows -- that is the A/B test case. The
 *   `priority` field plus a `createdAt` tiebreaker defines which one
 *   wins at read time (the public `banner.service.ts` sorts by
 *   priority descending, then createdAt ascending).
 *
 *   The Banner model has no unique index (see `Banner.model.ts`
 *   "WHY THERE IS NO UNIQUE INDEX"). This service does not add a
 *   uniqueness check that the schema itself rejects. If an operator
 *   creates two banners for the same slot and city, that is a
 *   legitimate configuration (two concurrent campaigns, or a
 *   deliberate A/B pair), not a mistake to reject.
 *
 * ---------------------------------------------------------------------
 * THREE-STATE FIELDS ON UPDATE
 * ---------------------------------------------------------------------
 *
 *   Three fields carry the three-state contract from
 *   `UpdateBannerInput` (see the shared-types file header "THREE-
 *   STATE SEMANTICS ON UpdateBannerInput"):
 *
 *     cityId       -- null means "make this banner global"
 *     linkUrl      -- null means "non-clickable" (brand-awareness)
 *     campaignTag  -- null means "untagged"
 *
 *   The check in each case is `!== undefined`, NOT a truthiness test.
 *   A truthiness check would silently strip `null` (which is the
 *   "clear" signal) -- exactly the bug class the three-state
 *   contract exists to prevent. Same pattern as
 *   `admin-country.service.ts`'s `skylinePublicId` handling.
 *
 *   The other fields on `UpdateBannerInput` are two-state: absent =
 *   untouched, value = set. They never accept `null` (their wire
 *   types are non-nullable).
 *
 * ---------------------------------------------------------------------
 * WINDOW VALIDATION -- THE COMBINED-EFFECTIVE CHECK
 * ---------------------------------------------------------------------
 *
 *   The `startsAt < endsAt` invariant is enforced at two layers:
 *
 *     1. THE MODEL. `Banner.model.ts` declares a validator on
 *        `endsAt` that compares against `this.startsAt`. It fires
 *        on `create` and on any `findByIdAndUpdate` with
 *        `runValidators: true`.
 *
 *     2. THIS SERVICE. Before building the `$set`, it computes the
 *        EFFECTIVE startsAt / endsAt after applying the patch and
 *        validates `nextStarts < nextEnds`. If the check fails, it
 *        throws `BANNER_INVALID_WINDOW` with a message that names
 *        both values.
 *
 *   The model check alone would catch most cases, but a
 *   `findByIdAndUpdate` with `runValidators: true` runs validators
 *   against the FINAL document state -- if the patch only touches
 *   `startsAt`, the validator still sees the OLD `endsAt` in the
 *   document context. That works, but the resulting error is a
 *   Mongoose `ValidationError`, not a domain error, and its message
 *   does not name the two values in a form the admin UI can render.
 *
 *   The service-level check produces a clean domain error with an
 *   actionable message ("startsAt must be before endsAt") before the
 *   write. The model validator remains as a defensive backstop for
 *   any direct model use.
 *
 * ---------------------------------------------------------------------
 * NO ACTOR ID
 * ---------------------------------------------------------------------
 *
 *   The Banner model carries no audit field (`createdByUserId`,
 *   `updatedByUserId`). No slice is planned to add one -- banners
 *   are marketing-owned content managed by a small set of admins,
 *   and per-row attribution is not an operational need today.
 *
 *   If audit becomes necessary, it lands as a new field on the
 *   model plus an optional parameter on the write functions. Not
 *   done here because speculative audit fields accumulate without
 *   ever being read.
 *
 * ---------------------------------------------------------------------
 * THE ERROR CLASS
 * ---------------------------------------------------------------------
 *
 *   `AdminBannerError extends Error` carrying a machine-readable
 *   `code` union. The controller inspects `code` (not the message)
 *   to choose the HTTP status.
 *
 *   Codes this slice introduces and their intended HTTP mapping:
 *
 *     BANNER_NOT_FOUND          -> 404
 *     BANNER_CITY_NOT_FOUND     -> 404
 *     BANNER_INVALID_WINDOW     -> 400
 *
 *   TRACKED DEPENDENCY: `errorHandler` must map these codes to HTTP
 *   statuses. If it does not know a code, its default behavior
 *   applies. The mapping above is the intent.
 *
 * ---------------------------------------------------------------------
 * WIRE SHAPE MAPPING
 * ---------------------------------------------------------------------
 *
 *   The repository returns `AdminBannerRow` with `_id` and `cityId`
 *   as ObjectIds and `startsAt` / `endsAt` / `createdAt` /
 *   `updatedAt` as Dates. The mapper converts:
 *
 *     ObjectId -> string  (via `.toString()`)
 *     Date     -> ISO str (via `.toISOString()`)
 *
 *   The `slot` field is stored as `string` on the model but the wire
 *   contract types it as the `BannerSlot` union. The cast in
 *   `toAdminBannerView` is honest: every write path validates the
 *   slot against the union before persisting (the controller's Zod
 *   schema and the model's own `enum` both enforce it), so the
 *   stored value is guaranteed to be a union member. Same class of
 *   cast as `currency: country.currency as AdminCountryView['currency']`
 *   in `admin-country.service.ts`.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - NO schema validation. The routes layer's Zod schemas enforce
 *     shape, format, and length contracts BEFORE the controller
 *     invokes this service. A malformed body never reaches this
 *     file.
 *
 *   - NO URL parsing. The controller reads `req.params.id` and
 *     passes the string to this file.
 *
 *   - NO notification or cache invalidation. The Web Server Actions
 *     handle `revalidatePath('/', 'layout')` and any tag invalidation.
 *
 *   - NO Cloudinary API calls. The service stores the public ID the
 *     operator uploaded via the media library. The actual file
 *     management (upload, delete) lives in the media slice.
 *
 *   - NO public read path. The public `banner.service.ts` in the
 *     catalog module owns the slot-resolution query (highest
 *     priority active banner whose window contains now and whose
 *     city matches OR is global). This file is admin-only.
 */

import { Types } from 'mongoose';

import { Banner } from '../../shared/models/Banner.model';
import { City } from '../../shared/models/City.model';

import {
  countAdminBanners,
  findAdminBannerById,
  listAdminBanners,
  type AdminBannerFilter,
  type AdminBannerRow,
} from './admin-banner.repository';

import type {
  AdminBannerView,
  BannerSlot,
  CreateBannerInput,
  UpdateBannerInput,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------
// Error class and codes
// -----------------------------------------------------------------------

/**
 * The complete set of error codes this service can emit. Mapped to
 * HTTP status codes by the controller's `errorHandler`. See "THE
 * ERROR CLASS" in the file header.
 */
export type AdminBannerErrorCode =
  | 'BANNER_NOT_FOUND'
  | 'BANNER_CITY_NOT_FOUND'
  | 'BANNER_INVALID_WINDOW';

/**
 * Service-layer error. Carries a machine-readable `code` alongside a
 * human-readable `message`. The controller inspects `code` (not the
 * message) to choose the HTTP status.
 */
export class AdminBannerError extends Error {
  public readonly code: AdminBannerErrorCode;

  constructor(code: AdminBannerErrorCode, message: string) {
    super(message);
    this.name = 'AdminBannerError';
    this.code = code;
  }
}

// -----------------------------------------------------------------------
// Wire-shape mapper
// -----------------------------------------------------------------------

/**
 * Map a repository row to the `AdminBannerView` wire shape.
 *
 * The `slot` cast is documented in "WIRE SHAPE MAPPING" in the file
 * header. Every other conversion is a direct `.toString()` or
 * `.toISOString()` on a value the model guarantees to be non-null.
 */
function toAdminBannerView(row: AdminBannerRow): AdminBannerView {
  return {
    id: row._id.toString(),
    slot: row.slot as BannerSlot,
    cityId: row.cityId !== null ? row.cityId.toString() : null,
    cityName: row.cityName,
    cityCountryCode: row.cityCountryCode,
    imagePublicId: row.imagePublicId,
    linkUrl: row.linkUrl,
    openInNewTab: row.openInNewTab,
    altText: row.altText,
    campaignTag: row.campaignTag,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    priority: row.priority,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// -----------------------------------------------------------------------
// Internal validation helpers
// -----------------------------------------------------------------------

/**
 * Resolve a cityId to an ACTIVE City document, or throw
 * `BANNER_CITY_NOT_FOUND`. Used on both CREATE and UPDATE whenever
 * the incoming `cityId` is a non-null string.
 *
 * The existence check requires `isActive: true`. A deactivated city
 * is indistinguishable from a missing one to the caller -- both
 * produce the same 404. Same discipline as `geo.repository`'s
 * `findActiveCityById`.
 *
 * The controller's Zod schema validates `cityId` as a Mongo
 * ObjectId string before this layer runs, so the `isValid` check
 * here is defensive (protects direct service callers such as tests
 * or future internal scripts).
 */
async function assertCityExistsAndIsActive(cityId: string): Promise<void> {
  if (!Types.ObjectId.isValid(cityId)) {
    throw new AdminBannerError(
      'BANNER_CITY_NOT_FOUND',
      `The provided cityId '${cityId}' is not a valid ObjectId.`,
    );
  }
  const city = await City.findOne({
    _id: new Types.ObjectId(cityId),
    isActive: true,
  })
    .select('_id')
    .lean<{ _id: Types.ObjectId } | null>()
    .exec();

  if (city === null) {
    throw new AdminBannerError(
      'BANNER_CITY_NOT_FOUND',
      `No active city found with id '${cityId}'.`,
    );
  }
}

/**
 * Validate that the effective `startsAt < endsAt`. Used on CREATE
 * (both values come from the input) and on UPDATE (either value may
 * come from the existing row when the patch omits it).
 *
 * Throws `BANNER_INVALID_WINDOW` with a message naming both values
 * so the admin UI can render an actionable error. See "WINDOW
 * VALIDATION -- THE COMBINED-EFFECTIVE CHECK" in the file header
 * for why the service re-validates rather than relying on the
 * model's own validator alone.
 */
function assertWindowIsValid(startsAt: Date, endsAt: Date): void {
  if (startsAt.getTime() >= endsAt.getTime()) {
    throw new AdminBannerError(
      'BANNER_INVALID_WINDOW',
      `Banner window is invalid: startsAt (${startsAt.toISOString()}) ` +
        `must be strictly before endsAt (${endsAt.toISOString()}).`,
    );
  }
}

// -----------------------------------------------------------------------
// Read operations
// -----------------------------------------------------------------------

/**
 * Paginated list read. Returns the wire-shape items and the total
 * count in one call.
 */
export async function listBanners(
  filter: AdminBannerFilter,
  page: number,
  pageSize: number,
): Promise<{ items: readonly AdminBannerView[]; total: number }> {
  const result = await listAdminBanners(filter, page, pageSize);
  const items = result.items.map(toAdminBannerView);
  return { items, total: result.total };
}

/**
 * Standalone count. Exposed for future admin-console summaries (e.g.
 * a "4 active campaigns" badge on the dashboard).
 */
export async function countBanners(
  filter: AdminBannerFilter,
): Promise<number> {
  return countAdminBanners(filter);
}

/**
 * Single-banner read. Throws `BANNER_NOT_FOUND` (not returns null)
 * so the controller's error path is uniform across read and write
 * operations -- the "found" check is a business rule, not an HTTP
 * concern.
 */
export async function getBannerById(
  id: string,
): Promise<AdminBannerView> {
  const row = await findAdminBannerById(id);
  if (row === null) {
    throw new AdminBannerError(
      'BANNER_NOT_FOUND',
      `No banner found with id '${id}'.`,
    );
  }
  return toAdminBannerView(row);
}

// -----------------------------------------------------------------------
// Write operations
// -----------------------------------------------------------------------

/**
 * Create a new banner.
 *
 * GUARDS (in order):
 *   1. BANNER_CITY_NOT_FOUND -- when `cityId` is present and
 *                                non-null, it must resolve to an
 *                                active City
 *   2. BANNER_INVALID_WINDOW -- `startsAt` must be strictly before
 *                                `endsAt`
 *
 * `isActive` is NOT settable at create time. New banners land with
 * the model's default (`true`). See the shared-types file header
 * "WHY CreateBannerInput OMITS isActive" for the reasoning.
 *
 * ON CREATE, `cityId: undefined` and `cityId: null` are equivalent
 * -- both produce a global banner. The service normalizes
 * `undefined` to `null` on the way into the model, matching the
 * model's own `default: null` on the field.
 */
export async function createBanner(
  input: CreateBannerInput,
): Promise<AdminBannerView> {
  // Guard 1: city existence, only when a non-null city is named.
  if (input.cityId !== undefined && input.cityId !== null) {
    await assertCityExistsAndIsActive(input.cityId);
  }

  // Guard 2: window validity.
  const startsAt = new Date(input.startsAt);
  const endsAt = new Date(input.endsAt);
  assertWindowIsValid(startsAt, endsAt);

  const created = await Banner.create({
    slot: input.slot,
    cityId:
      input.cityId !== undefined && input.cityId !== null
        ? new Types.ObjectId(input.cityId)
        : null,
    imagePublicId: input.imagePublicId,
    linkUrl: input.linkUrl ?? null,
    openInNewTab: input.openInNewTab ?? false,
    altText: input.altText,
    campaignTag: input.campaignTag ?? null,
    startsAt,
    endsAt,
    priority: input.priority ?? 0,
    // isActive not set -- schema default `true`
  });

  // Re-read with the enrichment pipeline so the returned view
  // matches the shape the list and detail endpoints return. A
  // freshly-created row is guaranteed to be found by the enrichment
  // query (the `$match` is by `_id`, which we just received), but the
  // defensive null-check treats a between-write-and-read delete as
  // an honest 404 rather than a crash.
  const fresh = await findAdminBannerById(created._id.toString());
  if (fresh === null) {
    throw new AdminBannerError(
      'BANNER_NOT_FOUND',
      `Banner '${created._id.toString()}' disappeared between create and re-read.`,
    );
  }
  return toAdminBannerView(fresh);
}

/**
 * Update a banner.
 *
 * GUARDS (in order):
 *   1. BANNER_NOT_FOUND        -- id does not resolve
 *   2. BANNER_CITY_NOT_FOUND   -- body carries a non-null cityId
 *                                  that does not resolve to an
 *                                  active City
 *   3. BANNER_INVALID_WINDOW   -- the effective startsAt / endsAt
 *                                  after applying the patch is not
 *                                  strictly increasing
 *
 * THREE-STATE FIELDS: `cityId`, `linkUrl`, `campaignTag`. Absent =
 * untouched, `null` = clear, value = set. See the file header
 * "THREE-STATE FIELDS ON UPDATE" for the contract and the `!==
 * undefined` rationale.
 *
 * TWO-STATE FIELDS: `slot`, `imagePublicId`, `openInNewTab`,
 * `altText`, `startsAt`, `endsAt`, `priority`, `isActive`. Absent =
 * untouched, value = set. These never accept `null`.
 *
 * An empty body `{}` produces a no-op that re-reads the current row
 * and returns it WITHOUT a write -- skips the pointless `updatedAt`
 * bump when nothing changed.
 *
 * `runValidators: true` is set so the model's field-level validators
 * (the `endsAt > startsAt` backstop, the `priority` integer check)
 * fire on the updated values, in addition to the service-level
 * checks above.
 */
export async function updateBanner(
  id: string,
  input: UpdateBannerInput,
): Promise<AdminBannerView> {
  // Guard 1: existence.
  const existing = await findAdminBannerById(id);
  if (existing === null) {
    throw new AdminBannerError(
      'BANNER_NOT_FOUND',
      `No banner found with id '${id}'.`,
    );
  }

  // Build the $set payload field by field.
  const $set: Record<string, unknown> = {};

  // -- Three-state: cityId. null -> global; string -> city (validated). --
  if (input.cityId !== undefined) {
    if (input.cityId === null) {
      $set.cityId = null;
    } else {
      // Guard 2: the new city must exist and be active.
      await assertCityExistsAndIsActive(input.cityId);
      $set.cityId = new Types.ObjectId(input.cityId);
    }
  }

  // -- Two-state: slot, imagePublicId, altText, priority, isActive. --
  if (input.slot !== undefined) {
    $set.slot = input.slot;
  }
  if (input.imagePublicId !== undefined) {
    $set.imagePublicId = input.imagePublicId;
  }
  if (input.altText !== undefined) {
    $set.altText = input.altText;
  }
  if (input.priority !== undefined) {
    $set.priority = input.priority;
  }
  if (input.isActive !== undefined) {
    $set.isActive = input.isActive;
  }
  if (input.openInNewTab !== undefined) {
    $set.openInNewTab = input.openInNewTab;
  }

  // -- Three-state: linkUrl, campaignTag. null -> clear. --
  if (input.linkUrl !== undefined) {
    $set.linkUrl = input.linkUrl;
  }
  if (input.campaignTag !== undefined) {
    $set.campaignTag = input.campaignTag;
  }

  // -- Window: combined-effective validation. --
  //
  // Either field may come from the patch or from the existing row.
  // The validation runs against the EFFECTIVE pair, so a patch that
  // only moves `startsAt` forward past the existing `endsAt` is
  // caught here rather than silently persisted. See "WINDOW
  // VALIDATION -- THE COMBINED-EFFECTIVE CHECK" in the file header.
  const nextStartsAt =
    input.startsAt !== undefined
      ? new Date(input.startsAt)
      : existing.startsAt;
  const nextEndsAt =
    input.endsAt !== undefined ? new Date(input.endsAt) : existing.endsAt;

  // Run the combined check only when at least one side is being
  // changed. An empty PATCH that touches neither value re-validates
  // a window the row already satisfies, which is wasteful; the
  // existing row was already validated on its own last write.
  if (input.startsAt !== undefined || input.endsAt !== undefined) {
    // Guard 3: combined window validity.
    assertWindowIsValid(nextStartsAt, nextEndsAt);
    if (input.startsAt !== undefined) {
      $set.startsAt = nextStartsAt;
    }
    if (input.endsAt !== undefined) {
      $set.endsAt = nextEndsAt;
    }
  }

  // No-op short-circuit: if nothing actually changed, return the
  // current row without a write. Avoids a pointless `updatedAt`
  // bump on an empty PATCH and keeps the read path idempotent.
  if (Object.keys($set).length === 0) {
    return toAdminBannerView(existing);
  }

  const updated = await Banner.findByIdAndUpdate(
    id,
    { $set },
    { returnDocument: 'after', runValidators: true },
  )
    .select('_id')
    .lean<{ _id: Types.ObjectId } | null>()
    .exec();

  if (updated === null) {
    // The row existed a moment ago (the initial find returned it)
    // but has since disappeared. A concurrent delete from another
    // admin is the only realistic cause -- the service returns the
    // honest 404 rather than a confusing success.
    throw new AdminBannerError(
      'BANNER_NOT_FOUND',
      `Banner '${id}' disappeared between read and update.`,
    );
  }

  // Re-read with the enrichment pipeline so the returned view
  // matches the shape the list and detail endpoints return.
  const fresh = await findAdminBannerById(id);
  if (fresh === null) {
    throw new AdminBannerError(
      'BANNER_NOT_FOUND',
      `Banner '${id}' disappeared between update and re-read.`,
    );
  }
  return toAdminBannerView(fresh);
}

/**
 * Hard-delete a banner.
 *
 * There is no `BANNER_IN_USE` guard: nothing downstream holds a
 * hard reference to a banner. The public read path resolves the
 * current winner from a live query on every request; a deleted
 * banner simply stops being a candidate.
 *
 * Failure modes:
 *   - BANNER_NOT_FOUND  (404) when the id does not resolve
 */
export async function deleteBanner(id: string): Promise<void> {
  if (!Types.ObjectId.isValid(id)) {
    throw new AdminBannerError(
      'BANNER_NOT_FOUND',
      `No banner found with id '${id}'.`,
    );
  }
  const deleted = await Banner.findByIdAndDelete(id)
    .select('_id')
    .lean<{ _id: Types.ObjectId } | null>()
    .exec();

  if (deleted === null) {
    throw new AdminBannerError(
      'BANNER_NOT_FOUND',
      `No banner found with id '${id}'.`,
    );
  }
}