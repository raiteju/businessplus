/**
 * @businessplus/api — catalog repository (data access)
 *
 * The ONLY module that imports the `Category`, `Service`, `ServiceArea`,
 * and `Banner` Mongoose models. Services call these functions; they
 * never touch Mongoose directly. Same discipline as auth/geo/address
 * repositories: lean returns, explicit ObjectId validation, no throws.
 *
 * WHY TWO-STEP QUERIES INSTEAD OF $lookup AGGREGATES
 *
 *   "List services in city X" could be a single aggregation with a
 *   $lookup from ServiceArea into Service. We do NOT do that here,
 *   for three reasons:
 *
 *     1. Consistency. Every other repository in this codebase uses
 *        `.find().lean()`. Introducing an aggregate here would be the
 *        only place in the project where a reviewer has to reason
 *        about pipeline semantics — a real cognitive tax for zero
 *        measurable gain at our scale (4 cities × ~100 services).
 *
 *     2. Cacheability. The step-1 result (`serviceIds for city`) is
 *        the expensive part and is cacheable in Redis independently
 *        of the sort/filter in step 2. The service layer caches it
 *        with GEO_CACHE_TTL_SECONDS. A single aggregate pipeline is
 *        not cacheable at the intermediate step.
 *
 *     3. Index use. Both `.find()` calls hit dedicated indexes
 *        declared on their respective models. An aggregate with
 *        $lookup would need those same indexes anyway — the aggregate
 *        form does not make indexing cheaper.
 *
 *   If we ever hit 10K services or need pagination across the join,
 *   the aggregation trade-off flips. Not yet.
 *
 * WHY BANNER RESOLUTION IS TWO QUERIES, NOT ONE
 *
 *   `resolveBannerForSlot(slot, cityId)` issues two `findOne` calls:
 *   city-specific first, then global fallback. This is what the
 *   `catalog.ts` contract specifies — city-specific ALWAYS beats
 *   global, regardless of priority. A single query with
 *   `$or: [{ cityId }, { cityId: null }]` sorted by priority would
 *   let a high-priority global banner mask a low-priority local one,
 *   which contradicts the spec. Each query is index-covered by the
 *   `slot_city_priority` index, so the cost is one extra round-trip
 *   in the common case (city-specific hit) and two only on fallback.
 *
 * providerCount (was a stub until the mobile app needed it)
 *
 *   `ServiceCardData.providerCount` is in the wire contract but has
 *   no data source until providers can be matched to services — a
 *   Phase 7 concern. We expose `countProvidersForService(serviceId)`
 *   here as a stub returning `0` so the service layer's mapper has
 *   exactly one call site to update when the real implementation
 *   lands. That is cheaper than scattering `0` literals across the
 *   service and controller, and it gives us a single obvious place
 *   to write the real query.
 */

import { Types } from 'mongoose';

import { Banner } from '../../shared/models/Banner.model';
import { Category } from '../../shared/models/Category.model';
import { ProviderProfile } from '../../shared/models/ProviderProfile.model';
import { Service } from '../../shared/models/Service.model';
import { ServiceArea } from '../../shared/models/ServiceArea.model';

import type { BannerSchema } from '../../shared/models/Banner.model';
import type { CategorySchema } from '../../shared/models/Category.model';
import type { ServiceSchema } from '../../shared/models/Service.model';
import type { ServiceAreaSchema } from '../../shared/models/ServiceArea.model';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type LeanCategory = CategorySchema;
export type LeanService = ServiceSchema;
export type LeanServiceArea = ServiceAreaSchema;
export type LeanBanner = BannerSchema;

// ─────────────────────────────────────────────────────────────────────────────
// Category reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * List every active category, sorted by editorial `order` ascending.
 * The compound `{ isActive, order }` index covers both filter and sort
 * in one scan.
 *
 * Backs `GET /catalog/categories`.
 */
export async function listActiveCategories(): Promise<LeanCategory[]> {
  return Category.find({ isActive: true })
    .sort({ order: 1 })
    .lean<LeanCategory[]>()
    .exec();
}

/**
 * Fetch a single active category by ObjectId. Returns `null` for a
 * malformed id, a nonexistent category, or an inactive one.
 */
export async function findActiveCategoryById(
  id: string,
): Promise<LeanCategory | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }
  return Category.findOne({ _id: id, isActive: true })
    .lean<LeanCategory>()
    .exec();
}

/**
 * Fetch a single active category by slug. Used by
 * `GET /catalog/categories/:slug` and by the service listing when the
 * client filters by `?category=<slug>`.
 */
export async function findActiveCategoryBySlug(
  slug: string,
): Promise<LeanCategory | null> {
  return Category.findOne({ slug: slug.toLowerCase().trim(), isActive: true })
    .lean<LeanCategory>()
    .exec();
}

/**
 * Batch-fetch categories by id. Used by the service layer when it has
 * resolved a set of serviceIds and needs to denormalize the parent
 * category onto each card. Missing/inactive ids are silently dropped
 * — the caller's job is to handle categories that didn't resolve.
 */
export async function listActiveCategoriesByIds(
  ids: readonly string[],
): Promise<LeanCategory[]> {
  const validIds = ids.filter((id) => Types.ObjectId.isValid(id));
  if (validIds.length === 0) {
    return [];
  }
  return Category.find({ _id: { $in: validIds }, isActive: true })
    .lean<LeanCategory[]>()
    .exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Service reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * List every service id available in a city (via ServiceArea), excluding
 * paused areas. This is the step-1 primitive described in the file
 * header. The result is small (~100 ids) and cacheable.
 *
 * Returns `[]` for a malformed cityId, a city with no services, or a
 * city where every area is paused.
 */
export async function listAvailableServiceIdsByCityId(
  cityId: string,
): Promise<string[]> {
  if (!Types.ObjectId.isValid(cityId)) {
    return [];
  }
  const areas = await ServiceArea.find({ cityId, isPaused: false })
    .select('serviceId')
    .lean<{ serviceId: Types.ObjectId }[]>()
    .exec();
  return areas.map((a) => a.serviceId.toString());
}

/**
 * List every availability row for a city, including the metadata the
 * service layer needs (`activeSince`). Exposed separately from
 * `listAvailableServiceIdsByCityId` so callers that need the metadata
 * don't have to re-query — and so the plain-ids variant stays cacheable
 * with a smaller payload.
 *
 * Not currently used by a public endpoint; included because the
 * "new in your area" homepage row (planned for the web phase) will
 * need it, and adding it here keeps all four-model knowledge in this
 * file.
 */
export async function listAvailableServiceAreasByCityId(
  cityId: string,
): Promise<LeanServiceArea[]> {
  if (!Types.ObjectId.isValid(cityId)) {
    return [];
  }
  return ServiceArea.find({ cityId, isPaused: false })
    .lean<LeanServiceArea[]>()
    .exec();
}

/**
 * Batch-fetch services by id, active only, sorted by editorial order.
 * This is the step-2 primitive. The caller passes the ids it got from
 * step 1 (plus an optional categoryId filter).
 *
 * Empty id input returns `[]` without a DB round-trip — a common case
 * when a city has no services yet.
 */
export async function listActiveServicesByIds(
  ids: readonly string[],
  options?: { readonly categoryId?: string },
): Promise<LeanService[]> {
  const validIds = ids.filter((id) => Types.ObjectId.isValid(id));
  if (validIds.length === 0) {
    return [];
  }

  const filter: Record<string, unknown> = {
    _id: { $in: validIds },
    isActive: true,
  };

  if (options?.categoryId !== undefined) {
    if (!Types.ObjectId.isValid(options.categoryId)) {
      return [];
    }
    filter.categoryId = new Types.ObjectId(options.categoryId);
  }

  return Service.find(filter)
    .sort({ order: 1 })
    .lean<LeanService[]>()
    .exec();
}

/**
 * Fetch a single active service by ObjectId. Does NOT verify city
 * availability — the service layer checks that via
 * `isServiceAvailableInCity` below, so that the "service exists" and
 * "service is in this city" concerns stay separate and independently
 * testable.
 */
export async function findActiveServiceById(
  id: string,
): Promise<LeanService | null> {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }
  return Service.findOne({ _id: id, isActive: true })
    .lean<LeanService>()
    .exec();
}

/**
 * Fetch a single active service by slug. Same city-availability caveat
 * as `findActiveServiceById` — the caller verifies availability.
 */
export async function findActiveServiceBySlug(
  slug: string,
): Promise<LeanService | null> {
  return Service.findOne({ slug: slug.toLowerCase().trim(), isActive: true })
    .lean<LeanService>()
    .exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// ServiceArea reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Is this service available in this city right now?
 *
 * A single existence check against the `service_city_unique` index.
 * Returns `false` for malformed ids, a missing row, or a paused row —
 * all three cases are "not available" from the caller's perspective.
 */
export async function isServiceAvailableInCity(
  serviceId: string,
  cityId: string,
): Promise<boolean> {
  if (
    !Types.ObjectId.isValid(serviceId) ||
    !Types.ObjectId.isValid(cityId)
  ) {
    return false;
  }
  const found = await ServiceArea.exists({
    serviceId,
    cityId,
    isPaused: false,
  });
  return found !== null;
}

/**
 * Batch variant of `isServiceAvailableInCity`. Given a set of service
 * ids, returns the subset that is available in the given city. Used by
 * the service layer when a caller submits a list of ids and we need to
 * reject the ones that aren't offered in the current city in one
 * round-trip.
 */
export async function filterAvailableServiceIdsInCity(
  serviceIds: readonly string[],
  cityId: string,
): Promise<string[]> {
  if (!Types.ObjectId.isValid(cityId)) {
    return [];
  }
  const validIds = serviceIds.filter((id) => Types.ObjectId.isValid(id));
  if (validIds.length === 0) {
    return [];
  }
  const areas = await ServiceArea.find({
    serviceId: { $in: validIds },
    cityId,
    isPaused: false,
  })
    .select('serviceId')
    .lean<{ serviceId: Types.ObjectId }[]>()
    .exec();
  return areas.map((a) => a.serviceId.toString());
}

// ─────────────────────────────────────────────────────────────────────────────
// Banner reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Resolve the current banner for a slot in a city.
 *
 * Two queries, in order of precedence:
 *   1. City-specific banner for this slot, active, within window.
 *   2. Global banner (`cityId: null`) for this slot, active, within
 *      window.
 *
 * Both queries sort by `priority` descending, then `createdAt` ascending
 * (older wins). Each is covered by the `slot_city_priority` index.
 *
 * Returns `null` when neither tier resolves — the frontend's `<AdSlot>`
 * renders its empty state in that case. That is a legitimate result, not
 * an error.
 */
export async function resolveBannerForSlot(
  slot: string,
  cityId: string,
): Promise<LeanBanner | null> {
  const now = new Date();
  const windowFilter = {
    slot,
    isActive: true,
    startsAt: { $lte: now },
    endsAt: { $gte: now },
  };

  // Tier 1 — city-specific.
  if (Types.ObjectId.isValid(cityId)) {
    const citySpecific = await Banner.findOne({
      ...windowFilter,
      cityId: new Types.ObjectId(cityId),
    })
      .sort({ priority: -1, createdAt: 1 })
      .lean<LeanBanner>()
      .exec();
    if (citySpecific) {
      return citySpecific;
    }
  }

  // Tier 2 — global fallback.
  return Banner.findOne({
    ...windowFilter,
    cityId: null,
  })
    .sort({ priority: -1, createdAt: 1 })
    .lean<LeanBanner>()
    .exec();
}

// ─────────────────────────────────────────────────────────────────────────────
// Counts
// ─────────────────────────────────────────────────────────────────────────────

/**
 * How many providers can take work for each service in a city.
 *
 * Counts the same providers the lead matcher would consider
 * (see matching.repository.ts): the provider is based in the city,
 * offers the service, is available (`status: 'active'`) and has been
 * verified by an admin. One aggregate query for the whole list.
 *
 * Returns a map of serviceId -> count; services with no providers are
 * absent from the map (read them as 0).
 */
export async function countProvidersByService(
  serviceIds: readonly string[],
  cityId: string,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const validIds = serviceIds.filter((id) => Types.ObjectId.isValid(id));
  if (validIds.length === 0 || !Types.ObjectId.isValid(cityId)) {
    return counts;
  }
  const objectIds = validIds.map((id) => new Types.ObjectId(id));

  const rows = await ProviderProfile.aggregate<{ _id: Types.ObjectId; count: number }>([
    {
      $match: {
        cityId: new Types.ObjectId(cityId),
        status: 'active',
        verificationStatus: 'verified',
        services: { $in: objectIds },
      },
    },
    { $unwind: '$services' },
    { $match: { services: { $in: objectIds } } },
    { $group: { _id: '$services', count: { $sum: 1 } } },
  ]);

  for (const row of rows) {
    counts.set(row._id.toString(), row.count);
  }
  return counts;
}

/** Single-service version of `countProvidersByService`. */
export async function countProvidersForService(
  serviceId: string,
  cityId: string,
): Promise<number> {
  const counts = await countProvidersByService([serviceId], cityId);
  return counts.get(serviceId) ?? 0;
}