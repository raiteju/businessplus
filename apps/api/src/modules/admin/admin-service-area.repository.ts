/**
 * @businessplus/api -- admin-service-area repository
 *
 * Data-access layer for the per-city availability toggle on a
 * service. Three functions, all scoped to a parent service:
 *
 *   listAreasForService(serviceId)          -- the toggle grid
 *   findAreaByIdAndServiceId(areaId, sid)   -- one row, ownership-scoped
 *   setAreaPaused(areaId, serviceId, bool)  -- the toggle write
 *
 * ---------------------------------------------------------------------
 * WHY THIS REPOSITORY OWNS A TWO-HOP JOIN
 * ---------------------------------------------------------------------
 *
 *   The admin toggle grid renders rows like:
 *
 *     United Arab Emirates
 *       ● Dubai         [x]
 *       ● Abu Dhabi     [x]
 *     Nepal
 *       ● Kathmandu     [x]
 *       ○ Dhankuta      [ ] (paused)
 *
 *   To render that, each row needs:
 *
 *     - the ServiceArea's own state (`isPaused`, `activeSince`)
 *     - the CITY's name, slug, and `isActive`
 *     - the COUNTRY's name and ISO code (for the group heading)
 *
 *   That is three collections: `service_areas` → `cities` →
 *   `countries`. The alternative to joining here is emitting raw
 *   city ids and forcing the frontend to fetch the city list and
 *   the country list and reassemble the tree client-side. That is
 *   slower (three round trips), more error-prone (three sets of
 *   cache TTLs to keep aligned), and forces every consumer to
 *   reinvent the same join.
 *
 *   The JOIN belongs at the data-access boundary. The service layer
 *   receives rows that are ALREADY shaped for the wire; the mapper
 *   in the service only has to convert Dates to ISO strings and
 *   stringify ObjectIds.
 *
 * ---------------------------------------------------------------------
 * THE EnrichedServiceArea TYPE -- NOT THE WIRE TYPE
 * ---------------------------------------------------------------------
 *
 *   The repository returns `EnrichedServiceArea`, which uses `Date`
 *   for timestamps and `string` for the stringified ObjectIds, but
 *   does NOT match the wire shape `AdminServiceAreaView` exactly:
 *
 *     - `activeSince` is a `Date` here, not an ISO string.
 *     - `createdAt` / `updatedAt` are `Date` here, not ISO strings.
 *     - Field ORDER differs -- irrelevant to TypeScript but reflects
 *       that this is a DIFFERENT type, not a coincidence.
 *
 *   The service layer maps `EnrichedServiceArea` → `AdminServiceAreaView`
 *   via a small private mapper. The separation matters: if the wire
 *   contract widens later (a new field, an enum instead of a bool),
 *   the repository does not change -- only the mapper does. Same
 *   discipline every other admin repository follows.
 *
 * ---------------------------------------------------------------------
 * THE $lookup + $unwind STRATEGY
 * ---------------------------------------------------------------------
 *
 *   The aggregation pipeline is:
 *
 *     1. $match by serviceId (or by _id + serviceId for the single
 *        row).
 *     2. $lookup cities → as 'city'
 *     3. $unwind city with preserveNullAndEmptyArrays: true
 *     4. $lookup countries → as 'country'
 *     5. $unwind country with preserveNullAndEmptyArrays: true
 *     6. $sort by country name, then city name
 *
 *   PRESERVE NULL: `preserveNullAndEmptyArrays: true` means a
 *   ServiceArea whose `cityId` has no matching City (impossible via
 *   normal admin flow, but defended) still appears in the result
 *   with `city: undefined`. The mapper substitutes a placeholder
 *   rather than crashing the whole grid.
 *
 *   The alternative -- Mongoose `.populate({ path: 'cityId',
 *   populate: { path: 'countryId' } })` -- works but loses the
 *   server-side sort. The aggregation can sort by the joined
 *   fields (`country.name`, `city.name`) in one pass; populate
 *   requires re-sorting in JS after the query resolves. Same
 *   pattern `admin-pricing.repository.ts` uses for its country
 *   join.
 *
 * ---------------------------------------------------------------------
 * WHY THE PIPELINE IS CAST -- Mongoose's PipelineStage UNION
 * ---------------------------------------------------------------------
 *
 *   `ServiceArea.aggregate<T>(pipeline)` types `pipeline` as
 *   `PipelineStage[]` -- a discriminated union where each member is
 *   a narrowly-typed stage (`$match`, `$lookup`, `$unwind`,
 *   `$sort`, `$vectorSearch`, ...). A dynamically-built array of
 *   `Record<string, unknown>` objects is NOT structurally assignable
 *   to that union: TypeScript cannot prove at compile time which
 *   member each object literal corresponds to, so it refuses the
 *   assignment.
 *
 *   RUNTIME IS UNAFFECTED. Mongoose accepts any object with a
 *   `$`-prefixed key as a stage. The cast below is honest --
 *   TypeScript's discriminated union is simply too narrow for a
 *   pipeline built by a helper function whose return type is the
 *   container for the stages, not the union of every possible stage.
 *
 *   The alternative -- typing each stage individually as
 *   `PipelineStage.Match`, `PipelineStage.Lookup`,
 *   `PipelineStage.Unwind`, `PipelineStage.Sort` and returning a
 *   union of those -- would be more precise but would also force
 *   every future stage addition to be typed twice (once as the
 *   literal, once as the union member). At four stages the
 *   granular typing is more friction than it prevents.
 *
 *   This is the SAME class of friction as `body.formSchema as unknown
 *   as FormSchema` in `admin-service.controller.ts`: the runtime
 *   shape is known-valid, but the union at the boundary is too
 *   narrow to accept a dynamically-constructed value. Cast at the
 *   boundary, document the reason, move on.
 *
 * ---------------------------------------------------------------------
 * OWNERSHIP VIA BOTH IDS ON WRITE AND SINGLE-READ PATHS
 * ---------------------------------------------------------------------
 *
 *   The `findAreaByIdAndServiceId` and `setAreaPaused` functions both
 *   take `(areaId, serviceId)`. Scoping by BOTH ids is what makes a
 *   foreign-area id (an area belonging to a different service)
 *   return `null` -- which the service layer then translates to
 *   `SERVICE_AREA_NOT_FOUND` (404). The alternative -- looking up
 *   by `_id` only, then checking the serviceId in JS -- would
 *   succeed at the DB query and then require a second check. The
 *   compound `{ _id, serviceId }` match pushes the ownership check
 *   into the index and returns "no match" atomically.
 *
 *   Same pattern as `admin-media.repository.ts`'s ownership-scoped
 *   find (ownerId baked into the query), and every other admin
 *   slice that scopes by a parent id.
 *
 * ---------------------------------------------------------------------
 * WHY setAreaPaused RETURNS THE ENRICHED ROW
 * ---------------------------------------------------------------------
 *
 *   Two round trips:
 *
 *     1. `findOneAndUpdate` with `{ _id, serviceId }` -- atomic
 *        scoped write, returns the RAW doc.
 *     2. The shared enrichment aggregation by `_id` -- returns the
 *        ENRICHED row for the caller.
 *
 *   The alternative -- returning the raw doc and letting the service
 *   layer call `findAreaByIdAndServiceId` for the re-read -- is the
 *   same two queries at one extra layer hop. Keeping both queries
 *   inside `setAreaPaused` lets the repository return the SAME
 *   `EnrichedServiceArea` shape on the write path that it returns on
 *   the read path. The caller does not have to know which path a
 *   given row came from.
 *
 * ---------------------------------------------------------------------
 * NO PAGINATION, NO FILTERS -- DELIBERATELY
 * ---------------------------------------------------------------------
 *
 *   The maximum size of this list is "number of active cities" --
 *   ten today, realistically under two hundred for years. A toggle
 *   grid that fits on one screen does not need pagination, and
 *   adding it now would be the same speculative-shape mistake the
 *   category and service slices rejected.
 *
 *   No `status` filter either -- the panel renders paused AND
 *   unpaused rows as a unified grid; the pause state is expressed
 *   by the checkbox, not by which list the row is in.
 *
 * ---------------------------------------------------------------------
 * ESM import note
 * ---------------------------------------------------------------------
 *
 *   See User.model.ts. Access `models` via the default mongoose
 *   import inside the model files; this file only consumes the named
 *   model exports.
 */

import { Types } from 'mongoose';

import { ServiceArea } from '../../shared/models/ServiceArea.model';

import type { PipelineStage } from 'mongoose';

// -----------------------------------------------------------------------------
// Enriched shape (storage-adjacent, not the wire shape)
// -----------------------------------------------------------------------------

/**
 * One ServiceArea row with its parent City and grandparent Country
 * denormalized. Consumed by `admin-service-area.service.ts`, which
 * maps it to `AdminServiceAreaView` (the wire type).
 *
 * See "THE EnrichedServiceArea TYPE -- NOT THE WIRE TYPE" in the
 * file header for why this is a distinct type from
 * `AdminServiceAreaView`.
 */
export interface EnrichedServiceArea {
  readonly id: string;
  readonly serviceId: string;
  readonly cityId: string;
  readonly cityName: string;
  readonly citySlug: string;
  readonly cityIsActive: boolean;
  readonly cityCountryName: string;
  readonly cityCountryCode: string;
  readonly isPaused: boolean;
  readonly activeSince: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

// -----------------------------------------------------------------------------
// Internal aggregation types
// -----------------------------------------------------------------------------

/**
 * What the aggregation pipeline returns BEFORE the mapper reshapes
 * it. The `city` and `country` sub-documents are optional because
 * `preserveNullAndEmptyArrays: true` leaves them absent when the
 * join misses.
 */
interface RawAggregationRow {
  readonly _id: Types.ObjectId;
  readonly serviceId: Types.ObjectId;
  readonly cityId: Types.ObjectId;
  readonly isPaused: boolean;
  readonly activeSince: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly city?: {
    readonly _id: Types.ObjectId;
    readonly name: string;
    readonly slug: string;
    readonly isActive: boolean;
  } | null;
  readonly country?: {
    readonly _id: Types.ObjectId;
    readonly name: string;
    readonly code: string;
  } | null;
}

// -----------------------------------------------------------------------------
// Shared pipeline
// -----------------------------------------------------------------------------

/**
 * Build the enrichment pipeline up to and including the two lookups
 * and the sort. The caller supplies the `$match` stage as the first
 * element.
 *
 * Kept as a private helper so `listAreasForService`,
 * `findAreaByIdAndServiceId`, and the re-read inside `setAreaPaused`
 * all share ONE pipeline definition. If the join shape ever changes
 * (a new denormalized field from the country, say), there is exactly
 * one place to edit.
 *
 * RETURNS `PipelineStage[]` (Mongoose's discriminated union) rather
 * than `Record<string, unknown>[]` so the `.aggregate()` call sites
 * do not each need their own cast. The objects inside are constructed
 * as `Record<string, unknown>` and the WHOLE ARRAY is cast once --
 * see "WHY THE PIPELINE IS CAST" in the file header for the
 * rationale (a dynamic pipeline is not structurally assignable to the
 * union, but is valid at runtime).
 */
function buildEnrichmentPipeline(
  matchStage: Record<string, unknown>,
): PipelineStage[] {
  const pipeline: Record<string, unknown>[] = [
    { $match: matchStage },
    {
      $lookup: {
        from: 'cities',
        localField: 'cityId',
        foreignField: '_id',
        as: 'city',
      },
    },
    {
      // preserveNullAndEmptyArrays keeps the ServiceArea row even if
      // the city join misses (orphaned FK -- defended, not expected).
      $unwind: { path: '$city', preserveNullAndEmptyArrays: true },
    },
    {
      $lookup: {
        from: 'countries',
        localField: 'city.countryId',
        foreignField: '_id',
        as: 'country',
      },
    },
    {
      $unwind: { path: '$country', preserveNullAndEmptyArrays: true },
    },
    {
      // Country name first (the group heading), city name second
      // (the row label). Missing city/country names sort as empty
      // strings -- a stable, deterministic fallback.
      $sort: {
        'country.name': 1,
        'city.name': 1,
      },
    },
  ];

  // The one cast. See "WHY THE PIPELINE IS CAST" in the file header.
  return pipeline as unknown as PipelineStage[];
}

/**
 * Reshape one raw aggregation row into the enriched shape. Handles
 * the missing-join case by substituting `'(unknown)'` placeholders,
 * so the panel renders a broken row rather than crashing the grid.
 */
function toEnriched(raw: RawAggregationRow): EnrichedServiceArea {
  const hasCity = raw.city !== undefined && raw.city !== null;
  const hasCountry = raw.country !== undefined && raw.country !== null;

  return {
    id: raw._id.toString(),
    serviceId: raw.serviceId.toString(),
    cityId: raw.cityId.toString(),
    cityName: hasCity ? raw.city.name : '(unknown city)',
    citySlug: hasCity ? raw.city.slug : '',
    cityIsActive: hasCity ? raw.city.isActive : false,
    cityCountryName: hasCountry ? raw.country.name : '(unknown country)',
    cityCountryCode: hasCountry ? raw.country.code : '',
    isPaused: raw.isPaused,
    activeSince: raw.activeSince,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/**
 * Every ServiceArea row for one service, enriched with city + country
 * denormalization and sorted by country then city.
 *
 * Returns `[]` when the service has no rows yet -- a state a freshly-
 * created service hits only between the insert and the create-time
 * fan-out's completion (the fan-out is not atomic with the service
 * insert; see `admin-service.service.ts` "THE CREATE FAN-OUT --
 * ORCHESTRATION"). The panel renders an empty grid in that case.
 *
 * The `serviceId` argument is assumed to be a syntactically valid
 * ObjectId string. The controller's param schema rejects malformed
 * ids with a 422 before this layer runs.
 */
export async function listAreasForService(
  serviceId: string,
): Promise<readonly EnrichedServiceArea[]> {
  if (!Types.ObjectId.isValid(serviceId)) {
    // Defensive: a malformed id would otherwise throw a CastError
    // from the aggregation's $match. The controller's Zod schema
    // prevents this in the HTTP path; the guard covers internal
    // callers (tests, scripts) that bypass the controller.
    return [];
  }

  const pipeline = buildEnrichmentPipeline({
    serviceId: new Types.ObjectId(serviceId),
  });

  const rows = await ServiceArea.aggregate<RawAggregationRow>(pipeline).exec();
  return rows.map(toEnriched);
}

/**
 * One ServiceArea row, scoped by BOTH its own id AND its parent
 * service's id.
 *
 * Returns `null` in three cases that the caller cannot distinguish,
 * deliberately:
 *
 *   1. No row exists with that areaId.
 *   2. The row exists but belongs to a DIFFERENT service.
 *   3. The areaId is not a valid ObjectId.
 *
 * All three map to `SERVICE_AREA_NOT_FOUND` (404) in the service
 * layer. Same ownership-via-404 discipline as `admin-media` and
 * every other admin slice.
 */
export async function findAreaByIdAndServiceId(
  areaId: string,
  serviceId: string,
): Promise<EnrichedServiceArea | null> {
  if (!Types.ObjectId.isValid(areaId) || !Types.ObjectId.isValid(serviceId)) {
    return null;
  }

  const pipeline = buildEnrichmentPipeline({
    _id: new Types.ObjectId(areaId),
    serviceId: new Types.ObjectId(serviceId),
  });

  const rows = await ServiceArea.aggregate<RawAggregationRow>(pipeline).exec();
  const row = rows[0];
  return row !== undefined ? toEnriched(row) : null;
}

// -----------------------------------------------------------------------------
// Writes
// -----------------------------------------------------------------------------

/**
 * Set the pause state on one ServiceArea row, scoped by BOTH the
 * area's own id AND its parent service's id.
 *
 * Returns the enriched row after the update, or `null` when the
 * `{ _id, serviceId }` match found nothing. The two-query shape
 * (findOneAndUpdate + enrichment re-read) is documented in
 * "WHY setAreaPaused RETURNS THE ENRICHED ROW" in the file header.
 *
 * THE IDEMPOTENT CASE: setting `isPaused` to its current value is a
 * legal no-op. The `findOneAndUpdate` writes `updatedAt` regardless
 * (Mongoose's `timestamps: true` fires on every save), so the caller
 * receives a fresh `updatedAt` -- same posture as every other
 * `updateById` in the codebase. If the caller wants to short-circuit
 * a same-value write, it must check the current state first (the
 * service layer does NOT do that check today; a same-value toggle
 * is a legitimate "I want the row's updatedAt to reflect that I
 * confirmed this" action).
 *
 * NO ACTOR ID: this repository does not accept an `_actorUserId`.
 * The `ModerationLog` model carries a `reviewedByAdmin` boolean and
 * the `MediaAsset` model carries an `ownerId` -- but the
 * `ServiceArea` model has NO audit field, and no slice is planned
 * to add one. If audit becomes necessary, it lands as a new
 * collection, not as a signature change here.
 */
export async function setAreaPaused(
  areaId: string,
  serviceId: string,
  isPaused: boolean,
): Promise<EnrichedServiceArea | null> {
  if (!Types.ObjectId.isValid(areaId) || !Types.ObjectId.isValid(serviceId)) {
    return null;
  }

  const updated = await ServiceArea.findOneAndUpdate(
    {
      _id: new Types.ObjectId(areaId),
      serviceId: new Types.ObjectId(serviceId),
    },
    { $set: { isPaused } },
    { returnDocument: 'after', runValidators: true },
  )
    .select('_id')
    .lean<{ _id: Types.ObjectId } | null>()
    .exec();

  if (updated === null) {
    return null;
  }

  // Re-read with the enrichment pipeline. The row just updated
  // exists (we saw it), so `findAreaByIdAndServiceId` returning
  // `null` here would indicate a concurrent delete between the
  // update and the re-read -- impossible via any admin flow (the
  // ServiceArea delete path is the service cascade, which is
  // serialized in practice), but treated defensively by returning
  // `null` rather than crashing.
  return findAreaByIdAndServiceId(areaId, serviceId);
}