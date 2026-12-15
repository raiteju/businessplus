/**
 * @businessplus/api -- admin-pricing.repository
 *
 * Data access for the admin `/admin/pricing` slice. Reads span two
 * collections (`countries` and `pricing_catalogs`); writes touch
 * only `pricing_catalogs`.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE LIST READ IS COUNTRY-DRIVEN, NOT CATALOG-DRIVEN
 * ─────────────────────────────────────────────────────────────────
 *
 *   The admin list answers the question "what is the pricing state
 *   of every country we operate in?". That is a COUNTRY-first
 *   question: the answer MUST include countries with NO catalog
 *   (state: 'not_enabled'), because those are precisely the markets
 *   the operator is deciding whether to enable next.
 *
 *   So `listCountryRows` runs its aggregation on `countries`, with a
 *   `$lookup` into `pricing_catalogs`. The join is LEFT-OUTER: a
 *   country with no catalog still produces a row, with all catalog
 *   fields null.
 *
 *   The alternative -- reading `pricing_catalogs` and joining
 *   outward -- would omit countries with no catalog entirely. The
 *   operator would see a list of enabled markets and have to
 *   cross-reference a second screen to find the ones they HAVEN'T
 *   enabled. That is the wrong shape for the workflow.
 *
 * ─────────────────────────────────────────────────────────────────
 * THE LIST FILTERS TO ACTIVE COUNTRIES ONLY
 * ─────────────────────────────────────────────────────────────────
 *
 *   The `countries` collection holds ~108 rows -- three launch
 *   countries from `seed-geo.ts`, plus ~105 inactive rows from
 *   `seed-countries.ts` (the enable-picker's candidate pool).
 *   Showing all of them on the pricing console would be noise: the
 *   operator manages pricing for the markets they OPERATE in, not
 *   every country they COULD launch in.
 *
 *   The pipeline therefore starts with `{ $match: { isActive: true } }`.
 *   The "operate in" set is six countries today (AE, US, NP, DE, AU,
 *   AX) and will grow as the enable-picker is used.
 *
 *   A future enhancement could allow `?includeInactive=true` on the
 *   controller to open the full view -- useful when preparing a
 *   catalog for a country before activating it. Not built today
 *   because no workflow needs it yet.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY $lookup (matching admin-provider.repository)
 * ─────────────────────────────────────────────────────────────────
 *
 *   See `admin-provider.repository.ts` "JOINS -- WHY $lookup AND NOT
 *   POPULATE" for the full reasoning. Short version: `.populate()`
 *   is a Mongoose-layer post-query join with N+1 round-trips; the
 *   aggregation `$lookup` is a single server-side round-trip with
 *   the projection applied in the same pipeline.
 *
 *   Unlike admin-provider, the list read here is NOT paginated -- see
 *   "WHY THE LIST IS UNPAGINATED" below. So the ordering of $sort /
 *   $skip / $limit / $lookup that admin-provider needs does not
 *   apply; the pipeline is simply
 *   `$match -> $sort -> $lookup -> $unwind -> $project`.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE CATALOG FIELDS USE $ifNull IN THE PROJECTION
 * ─────────────────────────────────────────────────────────────────
 *
 *   The `$unwind` stage uses `preserveNullAndEmptyArrays: true` so a
 *   country with no catalog survives the pipeline. But MongoDB's
 *   `$unwind` REMOVES the array field (`catalogArr`) from the output
 *   document when it was empty -- it does not set it to null.
 *
 *   A naive `$project: { catalogId: '$catalogArr._id' }` then hits a
 *   missing field path. MongoDB's `$project` OMITS output fields
 *   whose source path is missing. So `catalogId` would be absent
 *   from the result object, and the mapper would see `undefined`,
 *   not `null`.
 *
 *   The bug this caused: the service's `toAdminPricingCountrySummary`
 *   checks `row.catalogId === null` to detect the "no catalog" case.
 *   `undefined === null` is `false` in JavaScript, so the check
 *   failed and the mapper fell through to `'draft'`. Every country
 *   with no catalog showed as `'draft'` in the admin list.
 *
 *   The fix is to wrap each catalog-field projection in
 *   `$ifNull: [<path>, null]`, which forces an explicit `null` in
 *   the output whenever the source is missing. Now the wire
 *   contract "these fields are null when no catalog exists" is
 *   honored at the aggregation boundary, not at the mapper.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE LIST IS UNPAGINATED
 * ─────────────────────────────────────────────────────────────────
 *
 *   The list is bounded by the number of ACTIVE countries the
 *   platform operates in -- six today, and at most 249 (the ISO
 *   3166-1 upper bound). A paginated response for a list that fits
 *   on one screen is worse UX for zero measurable gain.
 *
 *   If the operator count ever approaches 50+ active countries and
 *   the response becomes a bandwidth concern, pagination is a
 *   mechanical addition. Until then, the full list ships in one
 *   response.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHY THE WRITE FUNCTIONS RETURN THE RAW DOC
 * ─────────────────────────────────────────────────────────────────
 *
 *   The three write functions (`upsertCatalog`, `applyCatalogPatch`,
 *   `setActiveState`) return the raw lean catalog document, NOT the
 *   enriched view with the joined country fields.
 *
 *   The service already has the country fields in hand when it calls
 *   these functions -- it fetched the parent to validate the
 *   operation. Re-joining inside the repository would be a redundant
 *   round-trip.
 *
 *   The service merges the two halves into the wire view.
 *
 * ─────────────────────────────────────────────────────────────────
 * VERSION HISTORY -- WHO WRITES, WHO READS
 * ─────────────────────────────────────────────────────────────────
 *
 *   `PricingCatalog.versions[]` is the activation snapshot store --
 *   one entry per version that has ever been LIVE. See
 *   `PricingCatalog.model.ts` "WHY VERSION HISTORY LIVES EMBEDDED"
 *   for the schema-side rationale.
 *
 *   WRITES:
 *
 *     Only `setActiveState` may append to `versions[]`. It does so
 *     via an optional `versionSnapshot` field on its input, which
 *     the service populates on the activate transition and omits on
 *     the deactivate transition.
 *
 *     `upsertCatalog` deliberately does NOT touch `versions[]`. Its
 *     `$set` clause lists every field the service can change during
 *     a draft edit -- `versions` is not among them, so an existing
 *     history survives untouched when the draft-edit path writes
 *     through this function.
 *
 *     `applyCatalogPatch` likewise ignores `versions[]`; its `$set`
 *     is built from a closed `CatalogPatch` shape that has no
 *     `versions` member. There is no code path that edits history.
 *
 *   READS:
 *
 *     `findCatalogByCountryId` includes `versions` in its `$project`
 *     so the service can read a catalog's full history in the same
 *     round-trip that loads the current state. Used by the backfill
 *     script and, in the future, by an admin history viewer.
 *
 *     `listCountryRows` does NOT include `versions` -- the list view
 *     renders only the current version number as a badge, so
 *     shipping the full history for every row would be pure
 *     bandwidth waste.
 *
 *   INTEGRITY:
 *
 *     `setActiveState` asserts that `versionSnapshot.version` matches
 *     `state.version` when both are present. A mismatch means the
 *     caller is confused about which version they are snapshotting,
 *     and would silently corrupt history (an entry labeled v3 whose
 *     contents are the v2 price book, or vice versa). Throwing here
 *     surfaces the bug at the first occurrence, not after the first
 *     support investigation.
 *
 * ─────────────────────────────────────────────────────────────────
 * WHAT THIS FILE DOES NOT DO
 * ─────────────────────────────────────────────────────────────────
 *
 *   - No business rules. The "PATCH is draft-only" guard, the
 *     "activate requires packs" guard, and every other cross-field
 *     rule lives in the service. This file writes what it is told.
 *
 *   - No wire-shape construction. The service owns the mapper.
 *
 *   - No auth. Every caller is downstream of
 *     `authenticate + authorize('admin')` at the routes layer.
 *
 *   - No DELETE. Catalogs are deactivated, never deleted -- the
 *     version history is a business record. Deleting a catalog would
 *     orphan every historical Order that snapshotted a version from
 *     it. There is no delete path in this file, in the service, or
 *     in the controller.
 *
 *   - No cross-collection writes. This repo writes ONLY to
 *     `pricing_catalogs`. It does not touch `countries`.
 */

import { Types } from 'mongoose';

import { Country } from '../../shared/models/Country.model';
import { PricingCatalog } from '../../shared/models/PricingCatalog.model';

import type {
  CreditPackSubdoc,
  PricingCatalogVersionSubdoc,
  SubscriptionTierSubdoc,
  TaxConfigurationSubdoc,
} from '../../shared/models/PricingCatalog.model';
import type { CurrencyCode } from '@businessplus/shared-types';

// ─────────────────────────────────────────────────────────────────
// Public read shapes
// ─────────────────────────────────────────────────────────────────

/**
 * One row on the admin pricing list. Carries country identity plus
 * the catalog's state (all catalog-* fields are null when the
 * country has no catalog).
 *
 * `catalogState` is NOT computed here -- the raw fields are returned
 * and the service derives the three-way `AdminPricingState` union.
 * The repository reports facts; the service applies meaning.
 *
 * The catalog-* fields are `null` (not `undefined`) when no catalog
 * exists. This is guaranteed by the `$ifNull` wrappers in the
 * `listCountryRows` pipeline -- see the file header.
 *
 * Deliberately omits `versions` -- the list view renders only the
 * current version number as a badge. See "VERSION HISTORY -- WHO
 * WRITES, WHO READS" in the file header.
 */
export interface AdminPricingCountryRow {
  /** Country's MongoDB primary key. */
  readonly _id: Types.ObjectId;

  /** ISO 3166-1 alpha-2 code ('NP', 'AE', 'US'). */
  readonly code: string;

  /** Country display name ('Nepal', 'United Arab Emirates'). */
  readonly name: string;

  /** ISO 4217 currency code from the parent Country. */
  readonly currency: CurrencyCode;

  /** Whether the Country is currently live (visible to end users). */
  readonly isActive: boolean;

  /** Catalog _id when a catalog exists; null when not enabled. */
  readonly catalogId: Types.ObjectId | null;

  /** Catalog's isActive flag; null when no catalog exists. */
  readonly catalogIsActive: boolean | null;

  /** Catalog's creditPurchaseEnabled flag; null when no catalog exists. */
  readonly catalogCreditPurchaseEnabled: boolean | null;

  /** Catalog's subscriptionEnabled flag; null when no catalog exists. */
  readonly catalogSubscriptionEnabled: boolean | null;

  /** Catalog's version; null when no catalog exists. */
  readonly catalogVersion: number | null;

  /** Catalog's activation timestamp; null when no catalog or draft. */
  readonly catalogActivatedAt: Date | null;

  /** Catalog's updatedAt; null when no catalog exists. */
  readonly catalogUpdatedAt: Date | null;
}

/**
 * One country's pricing catalog, enriched with the parent country's
 * display fields. Returned by `findCatalogByCountryId`.
 *
 * Includes `versions` so the service can load a catalog's full
 * activation history in the same round-trip as its current state.
 * See "VERSION HISTORY -- WHO WRITES, WHO READS" in the file header.
 */
export interface AdminPricingCatalogRow {
  /** Catalog's MongoDB primary key. */
  readonly _id: Types.ObjectId;

  /** Country's MongoDB primary key (denormalized FK). */
  readonly countryId: Types.ObjectId;

  /** Parent Country's ISO code, or null if the join failed. */
  readonly countryCode: string | null;

  /** Parent Country's display name, or null if the join failed. */
  readonly countryName: string | null;

  /** Denormalized currency from the parent Country. */
  readonly currency: CurrencyCode;

  readonly creditPurchaseEnabled: boolean;
  readonly subscriptionEnabled: boolean;
  readonly creditPacks: readonly CreditPackSubdoc[];
  readonly subscriptions: readonly SubscriptionTierSubdoc[];
  readonly tax: TaxConfigurationSubdoc;

  readonly isActive: boolean;
  readonly version: number;

  /**
   * Full activation history, one entry per version that has ever
   * been LIVE for this catalog. See `PricingCatalog.model.ts` for
   * the schema and the "VERSION HISTORY -- WHO WRITES, WHO READS"
   * section of this file's header for who touches it.
   */
  readonly versions: readonly PricingCatalogVersionSubdoc[];

  readonly activatedAt: Date | null;
  readonly updatedBy: string | null;

  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * Narrow projection of a Country used at enable / update time. Only
 * the fields the service validates against. See
 * `admin-city.repository.ts` "WHY findCountryParentById IS HERE" for
 * the reasoning.
 */
export interface PricingCountryLean {
  readonly _id: Types.ObjectId;
  readonly code: string;
  readonly name: string;
  readonly currency: CurrencyCode;
  readonly isActive: boolean;
}

/**
 * The raw lean catalog shape returned by the write functions. Does
 * NOT carry the joined parent fields -- the service already has
 * those in hand.
 *
 * Includes `versions` because `findOneAndUpdate({ returnDocument: 'after' })`
 * returns the complete updated document, and a caller that wants to
 * inspect the newly-appended snapshot (e.g. a future test) can do so
 * without a second round-trip.
 */
export interface RawCatalogLean {
  readonly _id: Types.ObjectId;
  readonly countryId: Types.ObjectId;
  readonly currency: CurrencyCode;
  readonly creditPurchaseEnabled: boolean;
  readonly subscriptionEnabled: boolean;
  readonly creditPacks: readonly CreditPackSubdoc[];
  readonly subscriptions: readonly SubscriptionTierSubdoc[];
  readonly tax: TaxConfigurationSubdoc;
  readonly isActive: boolean;
  readonly version: number;
  readonly versions: readonly PricingCatalogVersionSubdoc[];
  readonly activatedAt: Date | null;
  readonly updatedBy: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

// ─────────────────────────────────────────────────────────────────
// Public write inputs
// ─────────────────────────────────────────────────────────────────

/**
 * The complete catalog payload for `upsertCatalog`. Used by the
 * "enable pricing" action (create the initial draft) and by the
 * draft-edit path in the service.
 *
 * Deliberately omits `versions`: the upsert path is used for both
 * initial creation (where `versions` defaults to `[]`) and for
 * draft edits (where history must survive untouched). Callers never
 * supply `versions` directly -- only `setActiveState` appends to
 * history. See "VERSION HISTORY -- WHO WRITES, WHO READS" in the
 * file header.
 */
export interface UpsertPricingCatalogInput {
  readonly countryId: string;
  readonly currency: CurrencyCode;
  readonly creditPurchaseEnabled: boolean;
  readonly subscriptionEnabled: boolean;
  readonly creditPacks: readonly CreditPackSubdoc[];
  readonly subscriptions: readonly SubscriptionTierSubdoc[];
  readonly tax: TaxConfigurationSubdoc;
  readonly isActive: boolean;
  readonly version: number;
  readonly activatedAt: Date | null;
  readonly updatedBy: string | null;
}

/**
 * The partial patch shape for `applyCatalogPatch`. Only the fields
 * the admin can edit through the draft-edit form.
 *
 * Deliberately omits `versions` -- see `UpsertPricingCatalogInput`.
 */
export interface CatalogPatch {
  readonly creditPurchaseEnabled?: boolean;
  readonly subscriptionEnabled?: boolean;
  readonly creditPacks?: readonly CreditPackSubdoc[];
  readonly subscriptions?: readonly SubscriptionTierSubdoc[];
  readonly tax?: TaxConfigurationSubdoc;
}

/**
 * The activation-state write shape for `setActiveState`. The service
 * computes `version` and `activatedAt` -- this file writes them
 * verbatim.
 *
 * `versionSnapshot` is set ONLY on the activate transition (when
 * `isActive: true`). It carries the full state being promoted to
 * live, tagged with the version it is becoming. The repository
 * appends it to `versions[]` in the same atomic document update
 * that flips `isActive`, so there is no window where the catalog is
 * live but its current version is absent from the history.
 *
 * On the deactivate transition, `versionSnapshot` is omitted --
 * deactivation preserves the version and does not produce a new
 * history entry.
 */
export interface CatalogActiveStateUpdate {
  readonly isActive: boolean;
  readonly activatedAt: Date | null;
  readonly version: number;
  readonly updatedBy: string | null;

  /**
   * The activation snapshot to append to `versions[]`. Present when
   * `isActive: true` (activate transition); absent when
   * `isActive: false` (deactivate transition).
   *
   * MUST carry `version === state.version`. Enforced here as a
   * defensive guard -- see "VERSION HISTORY -- WHO WRITES, WHO
   * READS" in the file header.
   */
  readonly versionSnapshot?: PricingCatalogVersionSubdoc;
}

// ─────────────────────────────────────────────────────────────────
// List read -- countries with pricing state
// ─────────────────────────────────────────────────────────────────

/**
 * Return every ACTIVE country the platform operates in, each joined
 * with its PricingCatalog (or with null catalog fields when none
 * exists).
 *
 * Filtered to `isActive: true` -- see "THE LIST FILTERS TO ACTIVE
 * COUNTRIES ONLY" in the file header.
 *
 * Sorted alphabetically by country name.
 *
 * Pipeline:
 *
 *   $match  { isActive: true }
 *   $sort   { name: 1 }
 *   $lookup from pricing_catalogs on _id = countryId
 *   $unwind (preserveNullAndEmptyArrays: true)
 *   $project flattened shape with $ifNull guards
 *
 * The `$sort` runs on the countries collection before the join, so
 * it stays a plain indexed scan on `countries.name`. Sorting after
 * the join would force an in-memory sort.
 */
export async function listCountryRows(): Promise<
  readonly AdminPricingCountryRow[]
> {
  return Country.aggregate<AdminPricingCountryRow>([
    { $match: { isActive: true } },
    { $sort: { name: 1 } },
    {
      $lookup: {
        from: 'pricing_catalogs',
        localField: '_id',
        foreignField: 'countryId',
        as: 'catalogArr',
      },
    },
    {
      $unwind: {
        path: '$catalogArr',
        preserveNullAndEmptyArrays: true,
      },
    },
    {
      $project: {
        _id: 1,
        code: 1,
        name: 1,
        currency: 1,
        isActive: 1,
        // Every catalog field is wrapped in $ifNull so an absent
        // catalog produces an explicit `null`, not a missing field.
        // See "WHY THE CATALOG FIELDS USE $ifNull" in the file header.
        catalogId: { $ifNull: ['$catalogArr._id', null] },
        catalogIsActive: { $ifNull: ['$catalogArr.isActive', null] },
        catalogCreditPurchaseEnabled: {
          $ifNull: ['$catalogArr.creditPurchaseEnabled', null],
        },
        catalogSubscriptionEnabled: {
          $ifNull: ['$catalogArr.subscriptionEnabled', null],
        },
        catalogVersion: { $ifNull: ['$catalogArr.version', null] },
        catalogActivatedAt: {
          $ifNull: ['$catalogArr.activatedAt', null],
        },
        catalogUpdatedAt: { $ifNull: ['$catalogArr.updatedAt', null] },
      },
    },
  ]).exec();
}

// ─────────────────────────────────────────────────────────────────
// Parent lookups
// ─────────────────────────────────────────────────────────────────

/**
 * Narrow Country projection used by the service at enable / update
 * time.
 *
 * Returns null on a malformed id AND on a well-formed id that
 * matches no document. The service maps both to
 * `PRICING_COUNTRY_NOT_FOUND`.
 */
export async function findCountryById(
  countryId: string,
): Promise<PricingCountryLean | null> {
  if (!Types.ObjectId.isValid(countryId)) {
    return null;
  }

  const row = await Country.findOne({ _id: new Types.ObjectId(countryId) })
    .select({ _id: 1, code: 1, name: 1, currency: 1, isActive: 1 })
    .lean<PricingCountryLean | null>()
    .exec();

  return row ?? null;
}

// ─────────────────────────────────────────────────────────────────
// Catalog read -- any state (draft or active)
// ─────────────────────────────────────────────────────────────────

/**
 * Fetch a country's catalog in ANY state (draft or active), joined
 * with the parent Country's display fields.
 *
 * Returns null when:
 *   - countryId is a malformed ObjectId string
 *   - no catalog document exists for that country
 *
 * The public read path
 * (`payment/pricing.repository.findActiveByCountryId`) filters on
 * `isActive: true`; this function deliberately does NOT, because
 * the admin must see drafts.
 *
 * `versions` is included in the projection so the service can read
 * a catalog's full activation history in the same round-trip as its
 * current state. See "VERSION HISTORY -- WHO WRITES, WHO READS" in
 * the file header.
 */
export async function findCatalogByCountryId(
  countryId: string,
): Promise<AdminPricingCatalogRow | null> {
  if (!Types.ObjectId.isValid(countryId)) {
    return null;
  }

  const rows = await PricingCatalog.aggregate<AdminPricingCatalogRow>([
    { $match: { countryId: new Types.ObjectId(countryId) } },
    {
      $lookup: {
        from: 'countries',
        localField: 'countryId',
        foreignField: '_id',
        as: 'countryArr',
      },
    },
    {
      $unwind: {
        path: '$countryArr',
        preserveNullAndEmptyArrays: true,
      },
    },
    {
      $project: {
        _id: 1,
        countryId: 1,
        countryCode: '$countryArr.code',
        countryName: '$countryArr.name',
        currency: 1,
        creditPurchaseEnabled: 1,
        subscriptionEnabled: 1,
        creditPacks: 1,
        subscriptions: 1,
        tax: 1,
        isActive: 1,
        version: 1,
        versions: 1,
        activatedAt: 1,
        updatedBy: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    },
  ]).exec();

  return rows[0] ?? null;
}

// ─────────────────────────────────────────────────────────────────
// Writes
// ─────────────────────────────────────────────────────────────────

/**
 * Create-or-replace the catalog for a country. Idempotent at the
 * database level (upsert keyed on the `{ countryId }` unique index).
 *
 * Returns the raw written document.
 *
 * Deliberately does NOT touch `versions[]`. The `$set` clause lists
 * every field this path may change; `versions` is not among them.
 * On insert, `versions` defaults to `[]`. On update (draft edit),
 * the existing history survives untouched. See "VERSION HISTORY --
 * WHO WRITES, WHO READS" in the file header.
 */
export async function upsertCatalog(
  input: UpsertPricingCatalogInput,
): Promise<RawCatalogLean> {
  const doc = await PricingCatalog.findOneAndUpdate(
    { countryId: new Types.ObjectId(input.countryId) },
    {
      $set: {
        currency: input.currency,
        creditPurchaseEnabled: input.creditPurchaseEnabled,
        subscriptionEnabled: input.subscriptionEnabled,
        creditPacks: input.creditPacks,
        subscriptions: input.subscriptions,
        tax: input.tax,
        isActive: input.isActive,
        version: input.version,
        activatedAt: input.activatedAt,
        updatedBy: input.updatedBy,
      },
      $setOnInsert: {
        countryId: new Types.ObjectId(input.countryId),
      },
    },
    { upsert: true, returnDocument: 'after', lean: true },
  ).exec();

  if (doc === null) {
    throw new Error(
      'admin-pricing.repository.upsertCatalog: findOneAndUpdate returned ' +
        'null despite upsert:true, new:true. Check the mongoose version.',
    );
  }

  return doc as RawCatalogLean;
}

/**
 * Apply a partial patch to a country's catalog. Only the fields
 * present on `patch` are written; everything else is untouched.
 *
 * The service is responsible for enforcing that the target catalog
 * is a DRAFT (`isActive: false`).
 *
 * Cannot modify `versions[]` -- the patch shape is closed and has no
 * member that maps to it. See "VERSION HISTORY -- WHO WRITES, WHO
 * READS" in the file header.
 */
export async function applyCatalogPatch(
  countryId: string,
  patch: CatalogPatch,
): Promise<RawCatalogLean | null> {
  if (!Types.ObjectId.isValid(countryId)) {
    return null;
  }

  const $set: Record<string, unknown> = {};
  if (patch.creditPurchaseEnabled !== undefined) {
    $set.creditPurchaseEnabled = patch.creditPurchaseEnabled;
  }
  if (patch.subscriptionEnabled !== undefined) {
    $set.subscriptionEnabled = patch.subscriptionEnabled;
  }
  if (patch.creditPacks !== undefined) {
    $set.creditPacks = patch.creditPacks;
  }
  if (patch.subscriptions !== undefined) {
    $set.subscriptions = patch.subscriptions;
  }
  if (patch.tax !== undefined) {
    $set.tax = patch.tax;
  }

  if (Object.keys($set).length === 0) {
    const existing = await PricingCatalog.findOne({
      countryId: new Types.ObjectId(countryId),
    })
      .lean<RawCatalogLean | null>()
      .exec();
    return existing;
  }

  const doc = await PricingCatalog.findOneAndUpdate(
    { countryId: new Types.ObjectId(countryId) },
    { $set },
    { returnDocument: 'after', runValidators: true, lean: true },
  ).exec();

  return (doc as RawCatalogLean | null) ?? null;
}

/**
 * Write the activation state of a country's catalog. The service
 * computes the new `version` and `activatedAt` values; this function
 * writes them verbatim.
 *
 * Used by both the activate and deactivate paths.
 *
 * On ACTIVATE (`isActive: true`), the caller supplies a
 * `versionSnapshot` carrying the full state being promoted to live.
 * This function appends it to `versions[]` in the same `findOneAndUpdate`
 * that flips `isActive` -- one atomic document write, so there is no
 * window where the catalog is live but its current version is absent
 * from the history. See "VERSION HISTORY -- WHO WRITES, WHO READS"
 * in the file header.
 *
 * On DEACTIVATE (`isActive: false`), `versionSnapshot` is omitted and
 * `versions[]` is untouched -- deactivation preserves the version
 * and does not produce a new history entry.
 *
 * Integrity guard: when `versionSnapshot` is present, its `version`
 * field MUST match `state.version`. A mismatch means the caller is
 * confused about which version they are snapshotting and would
 * silently corrupt history (an entry labeled v3 whose contents are
 * the v2 price book). Throwing here surfaces the bug at first
 * occurrence.
 */
export async function setActiveState(
  countryId: string,
  state: CatalogActiveStateUpdate,
): Promise<RawCatalogLean | null> {
  if (!Types.ObjectId.isValid(countryId)) {
    return null;
  }

  if (
    state.versionSnapshot !== undefined &&
    state.versionSnapshot.version !== state.version
  ) {
    throw new Error(
      `admin-pricing.repository.setActiveState: versionSnapshot.version ` +
        `(${state.versionSnapshot.version}) does not match state.version ` +
        `(${state.version}). The snapshot would be filed under the wrong ` +
        `version, corrupting history for country '${countryId}'.`,
    );
  }

  const update: Record<string, unknown> = {
    $set: {
      isActive: state.isActive,
      activatedAt: state.activatedAt,
      version: state.version,
      updatedBy: state.updatedBy,
    },
  };

  if (state.versionSnapshot !== undefined) {
    update.$push = { versions: state.versionSnapshot };
  }

  const doc = await PricingCatalog.findOneAndUpdate(
    { countryId: new Types.ObjectId(countryId) },
    update,
    { returnDocument: 'after', runValidators: true, lean: true },
  ).exec();

  return (doc as RawCatalogLean | null) ?? null;
}