/**
 * @businessplus/api -- admin-banner repository
 *
 * Data-access layer for the admin /admin/banners slice. Reads only --
 * every mutation is a single-document write by _id and lives in the
 * service (which owns the guards, the conflict checks, and the
 * three-state field application). Same discipline as
 * `admin-country.repository.ts`.
 *
 * Functions:
 *
 *   countAdminBanners(filter)                       -- paginated count
 *   listAdminBanners(filter, page, pageSize)        -- paginated list
 *   findAdminBannerById(id)                         -- single detail
 *
 * ---------------------------------------------------------------------
 * WHY THIS REPOSITORY OWNS A TWO-HOP JOIN
 * ---------------------------------------------------------------------
 *
 *   The admin list renders rows like:
 *
 *     [✓] Home Hero       Dubai (AE)       2026-01-01 .. 2026-03-31
 *     [✓] Home Hero       Global           2026-01-01 .. 2026-12-31
 *     [ ] Cart Top        Kathmandu (NP)   2025-06-01 .. 2025-12-31
 *
 *   To render that, each row needs:
 *
 *     - the Banner's own fields (slot, window, priority, isActive)
 *     - the CITY's name and (via a second hop) the COUNTRY's ISO code
 *
 *   That is three collections: `banners` -> `cities` -> `countries`.
 *   The alternative -- emitting raw `cityId` and having the frontend
 *   resolve names -- would be three round trips from the client, three
 *   cache keys to invalidate together, and a re-implementation of the
 *   same join in every consumer.
 *
 *   Same reasoning as `admin-service-area.repository.ts`'s two-hop
 *   join. The pattern is now used twice; if a third consumer arrives,
 *   extract a generic enrichment helper. Two is a coincidence, three
 *   is a pattern.
 *
 * ---------------------------------------------------------------------
 * GLOBAL BANNERS -- WHY preserveNullAndEmptyArrays MATTERS
 * ---------------------------------------------------------------------
 *
 *   A `cityId` of `null` means "global banner, renders in every city
 *   that has no city-specific banner for its slot". The `$lookup`
 *   against `cities` with a `null` local field does NOT match any
 *   document, which is the correct behavior -- there is no city to
 *   join to. `preserveNullAndEmptyArrays: true` on the `$unwind`
 *   keeps the banner row in the result with `city` absent, which
 *   `toAdminBannerRow` then translates to `cityName: null` /
 *   `cityCountryCode: null`.
 *
 *   Without `preserveNullAndEmptyArrays`, every GLOBAL banner would
 *   silently disappear from the admin list -- a bug that would look
 *   like "the operator's global banners were deleted" but only on
 *   the admin console (the public read path is a separate query).
 *
 * ---------------------------------------------------------------------
 * THE AdminBannerRow TYPE -- NOT THE WIRE TYPE
 * ---------------------------------------------------------------------
 *
 *   The repository returns `AdminBannerRow`, which uses `Date` for
 *   timestamps and `Types.ObjectId` for ids, and does NOT match the
 *   wire shape `AdminBannerView` exactly:
 *
 *     - `_id` is an ObjectId here; the wire carries `id: string`.
 *     - `startsAt` / `endsAt` / `createdAt` / `updatedAt` are Date
 *       here; the wire carries ISO strings.
 *     - `cityId` is `Types.ObjectId | null` here; the wire carries
 *       `string | null`.
 *
 *   The service layer maps `AdminBannerRow` -> `AdminBannerView` via
 *   a small private mapper. The separation matters: if the wire
 *   contract widens later, the repository does not change -- only
 *   the mapper does. Same discipline every admin repository follows.
 *
 * ---------------------------------------------------------------------
 * FILTER SEMANTICS
 * ---------------------------------------------------------------------
 *
 *   Three optional filter axes:
 *
 *     isActive  -- boolean. Undefined = no filter (all banners).
 *                  The admin list renders three tabs (All / Active /
 *                  Inactive) that map to `undefined` / `true` / `false`.
 *
 *     slot      -- a `BannerSlot` string. Undefined = no filter.
 *                  Used by the "show me every home_hero banner" view
 *                  when an operator is debugging a specific slot.
 *
 *     cityId    -- a Mongo ObjectId string. Undefined = no filter.
 *                  A GLOBAL banner (cityId: null) will NOT match a
 *                  non-null cityId filter -- correct behavior: the
 *                  operator asked for "banners in Dubai", and a
 *                  global banner is not in Dubai specifically.
 *
 *   The match stage is built by `buildMatchStage` and is shared
 *   verbatim between `countAdminBanners` and `listAdminBanners`, so
 *   the count always agrees with the list.
 *
 * ---------------------------------------------------------------------
 * SORT ORDER -- isActive DESC, createdAt DESC
 * ---------------------------------------------------------------------
 *
 *   Active banners surface first (the operator's live campaigns),
 *   then inactive ones. Within each group, newest-first by
 *   `createdAt` -- the banner an operator just created appears at
 *   the top.
 *
 *   This differs from `admin-country.repository.ts`'s
 *   `{ isActive: -1, name: 1 }` because banners are RECENTLY-WORKED
 *   items, not a stable reference list. "Show me what I just made"
 *   is the common case; "jump to a specific banner by name" is not
 *   (banners have no name field -- the slot is the closest thing,
 *   and it is not unique across cities).
 *
 * ---------------------------------------------------------------------
 * PAGINATION -- DIFFERENT FROM THE SERVICE-AREA GRID
 * ---------------------------------------------------------------------
 *
 *   The service-area repository has no pagination: the maximum size
 *   of its list is "number of active cities" (bounded, small, one
 *   screen). Banners are unbounded -- an operator running seasonal
 *   campaigns across N cities accumulates rows over time, and
 *   "show me every banner ever" is a legitimate audit query.
 *
 *   So the list endpoint is paginated: `listAdminBanners` accepts
 *   `page` and `pageSize`, and returns `{ items, total }` where
 *   `total` is the count BEFORE skip/limit. Same shape as
 *   `admin-country.repository.ts`'s list result.
 *
 * ---------------------------------------------------------------------
 * WHY THE PIPELINE IS CAST -- Mongoose's PipelineStage UNION
 * ---------------------------------------------------------------------
 *
 *   `Banner.aggregate<T>(pipeline)` types `pipeline` as
 *   `PipelineStage[]` -- a discriminated union where each member is
 *   a narrowly-typed stage. A dynamically-built array of
 *   `Record<string, unknown>` objects is NOT structurally assignable
 *   to that union: TypeScript cannot prove at compile time which
 *   member each object literal corresponds to.
 *
 *   RUNTIME IS UNAFFECTED. Mongoose accepts any object with a
 *   `$`-prefixed key as a stage. The cast is honest. See
 *   `admin-service-area.repository.ts` "WHY THE PIPELINE IS CAST"
 *   for the full reasoning -- identical situation, identical cast.
 *
 * ---------------------------------------------------------------------
 * ESM import note
 * ---------------------------------------------------------------------
 *
 *   See User.model.ts. Access `models` via the default mongoose
 *   import inside the model files; this file only consumes the named
 *   model exports.
 */

import { Types, type QueryFilter } from 'mongoose';

import { Banner, type BannerSchema } from '../../shared/models/Banner.model';

import type { PipelineStage } from 'mongoose';

// -----------------------------------------------------------------------------
// Public filter and result shapes
// -----------------------------------------------------------------------------

/**
 * The admin list filter. Three optional axes -- see "FILTER
 * SEMANTICS" in the file header for what each one means and when
 * `undefined` is the correct value.
 *
 * `slot` is typed as a plain `string` rather than the `BannerSlot`
 * union from shared-types. Reason: this file does not import from
 * shared-types (all other admin repositories follow the same rule --
 * storage-adjacent shapes stay free of wire-package dependencies).
 * The service layer receives a Zod-validated `BannerSlot` on the
 * controller boundary and passes it through; the repository treats
 * it as an opaque string that Mongo compares against the stored
 * value.
 */
export interface AdminBannerFilter {
  readonly isActive?: boolean;
  readonly slot?: string;
  readonly cityId?: string;
}

/**
 * One row on the admin list, enriched with the target city's name
 * and the city's parent country's ISO code.
 *
 * `cityId`, `cityName`, and `cityCountryCode` are all `null` for a
 * GLOBAL banner (a banner whose stored `cityId` is `null`).
 *
 * See "THE AdminBannerRow TYPE -- NOT THE WIRE TYPE" in the file
 * header for the ObjectId-vs-string and Date-vs-ISO distinctions
 * between this shape and `AdminBannerView`.
 */
export interface AdminBannerRow {
  readonly _id: Types.ObjectId;
  readonly slot: string;
  readonly cityId: Types.ObjectId | null;
  readonly cityName: string | null;
  readonly cityCountryCode: string | null;
  readonly imagePublicId: string;
  readonly linkUrl: string | null;
  readonly openInNewTab: boolean;
  readonly altText: string;
  readonly campaignTag: string | null;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly priority: number;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * Paginated list result. `total` is the count BEFORE skip/limit was
 * applied -- the caller combines it with `page` and `pageSize` to
 * compute page controls.
 */
export interface AdminBannerListResult {
  readonly items: readonly AdminBannerRow[];
  readonly total: number;
}

// -----------------------------------------------------------------------------
// Internal aggregation types
// -----------------------------------------------------------------------------

/**
 * What the aggregation pipeline returns BEFORE the mapper reshapes
 * it. The `city` and `country` sub-documents are optional because
 * `preserveNullAndEmptyArrays: true` leaves them absent when the
 * join misses (a global banner has no city; a defensive orphan FK
 * has no country).
 */
interface RawAggregationRow {
  readonly _id: Types.ObjectId;
  readonly slot: string;
  readonly cityId: Types.ObjectId | null;
  readonly imagePublicId: string;
  readonly linkUrl: string | null;
  readonly openInNewTab: boolean;
  readonly altText: string;
  readonly campaignTag: string | null;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly priority: number;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly city?: {
    readonly _id: Types.ObjectId;
    readonly name: string;
    readonly countryId: Types.ObjectId;
  } | null;
  readonly country?: {
    readonly _id: Types.ObjectId;
    readonly code: string;
  } | null;
}

// -----------------------------------------------------------------------------
// Filter builder (internal)
// -----------------------------------------------------------------------------

/**
 * Translate `AdminBannerFilter` into a Mongo match object. An
 * undefined axis is omitted entirely so an empty filter produces
 * `{}` (match all) rather than an explicit null comparison.
 *
 * The `cityId` axis is validated with `Types.ObjectId.isValid`
 * before being converted. A malformed id would produce an empty
 * result rather than a `CastError`, which is the correct behavior
 * for a filter axis (an unparseable id cannot match any document).
 *
 * The returned object is `QueryFilter<BannerSchema>` for the
 * `countDocuments` call site; `listAdminBanners` reuses the same
 * object inside the aggregation's `$match` stage, where the type is
 * looser. Both accept it without a cast.
 */
function buildMatchStage(
  filter: AdminBannerFilter,
): QueryFilter<BannerSchema> {
  const q: QueryFilter<BannerSchema> = {};
  if (filter.isActive !== undefined) {
    q.isActive = filter.isActive;
  }
  if (filter.slot !== undefined) {
    q.slot = filter.slot;
  }
  if (filter.cityId !== undefined && Types.ObjectId.isValid(filter.cityId)) {
    q.cityId = new Types.ObjectId(filter.cityId);
  }
  return q;
}

// -----------------------------------------------------------------------------
// Shared pipeline
// -----------------------------------------------------------------------------

/**
 * The two join stages and their matching `$unwind` steps. Shared by
 * the list pipeline and the detail pipeline so the enrichment shape
 * is defined in exactly one place.
 *
 * See "GLOBAL BANNERS -- WHY preserveNullAndEmptyArrays MATTERS" in
 * the file header for why both `$unwind` stages must preserve
 * empty arrays.
 *
 * `country` only pulls `code` -- the admin UI renders the city as
 * "Kathmandu (NP)", which needs the ISO code but not the country
 * name. A future surface that wants the country name adds one line
 * here; every caller inherits it.
 */
const ENRICHMENT_STAGES: readonly Record<string, unknown>[] = [
  {
    $lookup: {
      from: 'cities',
      localField: 'cityId',
      foreignField: '_id',
      as: 'city',
    },
  },
  {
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
];

/**
 * Reshape one raw aggregation row into the repository's output shape.
 *
 * For a GLOBAL banner (`cityId === null`), both `cityName` and
 * `cityCountryCode` are `null`. For an enriched banner whose city
 * exists, both are populated. A defensive orphan (city join missed
 * for a non-null cityId) also produces `null` for both -- the
 * display falls back to "Global" in the admin UI, which is the
 * nearest-honest label when the join failed.
 *
 * Same "no placeholder strings" discipline as the wire contract:
 * `null` is the wire's way of saying "no value"; the UI owns the
 * display fallback ("Global"). Substituting "(unknown)" here would
 * duplicate the UI's fallback logic and produce a value that is
 * neither a real city name nor a clean null.
 */
function toAdminBannerRow(raw: RawAggregationRow): AdminBannerRow {
  const hasCity = raw.city !== undefined && raw.city !== null;
  const hasCountry = raw.country !== undefined && raw.country !== null;
  const hasCityId = raw.cityId !== null;

  return {
    _id: raw._id,
    slot: raw.slot,
    cityId: raw.cityId,
    // Only populate city fields when the banner has a non-null
    // cityId AND the join succeeded. A global banner is neither,
    // and both produce `null` -- which is what the wire contract
    // says "no city" looks like.
    cityName: hasCityId && hasCity ? raw.city.name : null,
    cityCountryCode: hasCityId && hasCountry ? raw.country.code : null,
    imagePublicId: raw.imagePublicId,
    linkUrl: raw.linkUrl,
    openInNewTab: raw.openInNewTab,
    altText: raw.altText,
    campaignTag: raw.campaignTag,
    startsAt: raw.startsAt,
    endsAt: raw.endsAt,
    priority: raw.priority,
    isActive: raw.isActive,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

// -----------------------------------------------------------------------------
// Count
// -----------------------------------------------------------------------------

/**
 * Total banners matching the filter, BEFORE pagination.
 *
 * Uses a plain `countDocuments` -- the filter is entirely on Banner
 * fields, so no join is needed. If a filter axis is ever added that
 * lives on the joined city or country, this becomes an aggregation
 * `$count` stage; not a concern today.
 */
export async function countAdminBanners(
  filter: AdminBannerFilter,
): Promise<number> {
  return Banner.countDocuments(buildMatchStage(filter)).exec();
}

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

/**
 * Paginated list read. Sorted by `{ isActive: -1, createdAt: -1 }`
 * -- see "SORT ORDER" in the file header.
 *
 * Returns `{ items, total }` where `items` is the current page's
 * enriched rows and `total` is the count of ALL matching rows. The
 * two queries run in `Promise.all` so wall-clock latency is the
 * slower of the two, not the sum.
 *
 * `page` and `pageSize` are clamped defensively: the controller's
 * Zod schema already enforces `page >= 1` and `1 <= pageSize <= 100`,
 * but a direct caller (test, script) that bypasses the controller
 * should not be able to make `skip` negative or `limit` zero.
 */
export async function listAdminBanners(
  filter: AdminBannerFilter,
  page: number,
  pageSize: number,
): Promise<AdminBannerListResult> {
  const match = buildMatchStage(filter);

  const safePage = Math.max(1, Math.floor(page));
  const safeSize = Math.max(1, Math.floor(pageSize));
  const skip = (safePage - 1) * safeSize;

  const listStages: Record<string, unknown>[] = [
    { $match: match },
    ...ENRICHMENT_STAGES,
    // Active first, newest first within group. See "SORT ORDER" in
    // the file header for the rationale.
    { $sort: { isActive: -1, createdAt: -1 } },
    { $skip: skip },
    { $limit: safeSize },
  ];

  const [rows, total] = await Promise.all([
    Banner.aggregate<RawAggregationRow>(
      listStages as unknown as PipelineStage[],
    ).exec(),
    countAdminBanners(filter),
  ]);

  return {
    items: rows.map(toAdminBannerRow),
    total,
  };
}

// -----------------------------------------------------------------------------
// Detail
// -----------------------------------------------------------------------------

/**
 * Single-banner read by _id, enriched with the target city's name
 * and country code.
 *
 * Returns `null` in two cases that the caller cannot distinguish,
 * deliberately:
 *
 *   1. `id` is not a valid ObjectId.
 *   2. No banner exists with that id.
 *
 * Both map to `BANNER_NOT_FOUND` (404) in the service layer. Same
 * discipline as every other admin detail read.
 */
export async function findAdminBannerById(
  id: string,
): Promise<AdminBannerRow | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }

  const detailStages: Record<string, unknown>[] = [
    { $match: { _id: new Types.ObjectId(id) } },
    ...ENRICHMENT_STAGES,
  ];

  const rows = await Banner.aggregate<RawAggregationRow>(
    detailStages as unknown as PipelineStage[],
  ).exec();

  const row = rows[0];
  return row !== undefined ? toAdminBannerRow(row) : null;
}