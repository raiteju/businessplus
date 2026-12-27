/**
 * @businessplus/api — catalog service (business logic + caching)
 *
 * Sits between the catalog repository (data access) and the catalog
 * controller. Owns four things:
 *
 *   1. ORCHESTRATION. "List services in a category for a city" is not
 *      a single query — it is: resolve category slug → get service ids
 *      for city → batch-fetch services → batch-fetch parent categories
 *      → assemble `ServiceCardData[]`. That composition lives here, not
 *      in the repository (which stays one-function-per-query) and not
 *      in the controller (which stays HTTP-only).
 *
 *   2. WIRE MAPPING. `LeanCategory` → `Category`,
 *      `LeanService` → `Service`, `LeanBanner` → `Banner`. The ONLY
 *      place that knows both storage and wire shapes. The tricky case
 *      is `formSchema`: stored as `unknown` (Mixed field — see
 *      Service.model.ts), typed as `FormSchema` on the wire. The cast
 *      happens ONCE, in `toWireService`, and is justified by the
 *      `validateFormSchema` guard on the model, which guarantees the
 *      shape at write time.
 *
 *   3. CACHING. Categories change rarely (10 min TTL), service ids per
 *      city change rarely (10 min TTL), individual services change
 *      rarely (10 min TTL). Banners change often (window-driven) and
 *      are NOT cached — the resolution query is index-covered and
 *      cheap. Cache helpers mirror `geo.service.ts` — same prefix
 *      convention (`bp:catalog:`), same graceful-degradation contract
 *      (`tryGetRedisClient()` returns null → cache is a no-op).
 *
 *   4. AUTHORIZATION. "Is this service available in this city?" is a
 *      business rule, not a repository detail. The service calls
 *      `repo.isServiceAvailableInCity` after fetching a service by
 *      slug and throws a 404 (not 403) if the answer is no — a client
 *      must not be able to distinguish "service doesn't exist" from
 *      "service exists but isn't offered here."
 *
 * WHY GeoContext IS THREADED THROUGH (NOT just cityId)
 *
 *   Every catalog read that returns city-scoped data needs BOTH the
 *   city id (for filtering) AND the city name (for `ServiceCardData`
 *   denormalization). The controller has `req.geo.city` sitting right
 *   there, already resolved by the geo middleware. Passing `City`
 *   (the wire object) through means:
 *
 *     - No second DB lookup for the city on every catalog request.
 *     - The controller's call site reads naturally:
 *         `catalogService.listServicesInCity(req.geo.city, { ... })`.
 *     - The service stays testable in isolation — pass a `City` fixture.
 *
 *   The alternative — accepting only `cityId: string` — would force
 *   this service to fetch the city on every call, duplicating work the
 *   middleware already did. The one benefit of the id-only signature
 *   (independence from request-scoped data) is not worth the cost
 *   because this module is only ever called from HTTP controllers.
 *
 * ---------------------------------------------------------------------
 * THUMBNAIL URL — NOW POPULATED (REVISED FROM THE PHASE 4 STUB)
 * ---------------------------------------------------------------------
 *
 *   A previous revision of this file set `thumbnailUrl: null`
 *   unconditionally, on the reasoning that the Cloudinary URL builder
 *   was a "Phase 4 follow-up". The comment even named the file the
 *   builder would land in:
 *
 *     "adding it is a Phase 4 follow-up that ships alongside
 *      `config/cloudinary.ts` and the upload endpoints."
 *
 *   That follow-up has landed. `config/cloudinary.ts` now exists, and
 *   the card assembly loop populates `thumbnailUrl` from
 *   `mediaPublicIds[0]` via `buildCloudinaryUrl`.
 *
 *   Services with no media still receive `null` — the wire contract
 *   permits it (`readonly thumbnailUrl: string | null`) and the
 *   frontend card (`ServiceCard.tsx`) has always consumed that field
 *   correctly. The card was rendering its placeholder because the API
 *   shipped `null` for EVERY service; that was the bug, and this
 *   revision is the fix.
 *
 *   The builder's default transform (`f_auto,q_auto,w_600`) is a
 *   card-size preview — see `config/cloudinary.ts`'s header for the
 *   byte-efficiency rationale versus the original `secureUrl`.
 *
 *   CACHE NOTE: the returned card data is cached under
 *   `bp:catalog:city:<cityId>:services:<category|all>` for
 *   `GEO_CACHE_TTL_SECONDS` (10 min). A media change to a service
 *   does NOT invalidate this cache — the next read of the affected
 *   city list will serve the stale thumbnail until TTL expiry. In
 *   DEVELOPMENT the Redis cache is disabled
 *   (`tryGetRedisClient()` returns null), so the fix is visible
 *   immediately; in production, cache invalidation on admin writes
 *   is a tracked follow-up.
 *
 * ---------------------------------------------------------------------
 * STARTING PRICE -- ONLY IN THE CITY'S OWN CURRENCY
 * ---------------------------------------------------------------------
 *
 *   A service has a main `startingPrice` plus optional
 *   `extraStartingPrices` in other currencies (Admin -> Services). The
 *   city card list and the service detail send the price in the city's
 *   country currency, or `startingPrice: null` when the service has
 *   none in that currency (web and mobile show "On quotation").
 *   Showing "From AED 250" to a New York visitor would be wrong. If
 *   the country cannot be found, the main price is used.
 */

import {
  CATEGORY_CACHE_TTL_SECONDS,
  GEO_CACHE_TTL_SECONDS,
} from '@businessplus/shared-config';

import { buildCloudinaryUrl } from '../../config/cloudinary';
import { tryGetRedisClient } from '../../config/redis';
import { ApiError } from '../../shared/core/ApiError';

import { Country } from '../../shared/models/Country.model';

import * as repo from './catalog.repository';

import type {
  Banner,
  BannerSlot,
  Category,
  City,
  FormSchema,
  Money,
  Service,
  ServiceCardData,
  ServiceWithMeta,
} from '@businessplus/shared-types';
import type { MoneySubdoc } from '../../shared/models/Service.model';
import type {
  LeanBanner,
  LeanCategory,
  LeanService,
} from './catalog.repository';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const CACHE_PREFIX = 'bp:catalog';

// ─────────────────────────────────────────────────────────────────────────────
// Cache helpers (mirror geo.service.ts — same shape, same contract)
// ─────────────────────────────────────────────────────────────────────────────

async function cachedSingle<T>(
  key: string,
  ttlSeconds: number,
  load: () => Promise<T | null>,
): Promise<T | null> {
  const redis = tryGetRedisClient();

  if (redis) {
    try {
      const hit = await redis.get<T>(key);
      if (hit !== null && hit !== undefined) {
        return hit;
      }
    } catch (err) {
      console.error('[catalog] cache read failed', { key, err });
    }
  }

  const fresh = await load();

  if (redis && fresh !== null) {
    try {
      await redis.set(key, fresh, { ex: ttlSeconds });
    } catch (err) {
      console.error('[catalog] cache write failed', { key, err });
    }
  }

  return fresh;
}

async function cachedList<T>(
  key: string,
  ttlSeconds: number,
  load: () => Promise<T[]>,
): Promise<T[]> {
  const redis = tryGetRedisClient();

  if (redis) {
    try {
      const hit = await redis.get<T[]>(key);
      if (Array.isArray(hit)) {
        return hit;
      }
    } catch (err) {
      console.error('[catalog] cache read failed', { key, err });
    }
  }

  const fresh = await load();

  if (redis) {
    try {
      await redis.set(key, fresh, { ex: ttlSeconds });
    } catch (err) {
      console.error('[catalog] cache write failed', { key, err });
    }
  }

  return fresh;
}

// ─────────────────────────────────────────────────────────────────────────────
// Storage → wire mappers
//
// Private. Not exported — the wire contract belongs to shared-types; the
// storage shapes belong to the models. Exposing these would tempt callers
// to leak one into the other.
// ─────────────────────────────────────────────────────────────────────────────

function toWireMoney(subdoc: MoneySubdoc | null): Money | null {
  if (subdoc === null) {
    return null;
  }
  return {
    amountMinor: subdoc.amountMinor,
    currency: subdoc.currency,
  };
}

/**
 * The currency of the city's country (cached), or `null` if the country
 * cannot be found. See "STARTING PRICE" in the file header.
 */
async function cityCurrency(city: City): Promise<string | null> {
  const hit = await cachedSingle<{ currency: string }>(
    `${CACHE_PREFIX}:country:${city.countryId}:currency`,
    GEO_CACHE_TTL_SECONDS,
    async () => {
      const country = await Country.findById(city.countryId)
        .select({ currency: 1 })
        .lean<{ currency: string } | null>()
        .exec();
      return country ? { currency: country.currency } : null;
    },
  );
  return hit?.currency ?? null;
}

/**
 * The service's starting price in the city's currency -- the main price
 * if it matches, else the matching extra price -- otherwise `null`.
 */
function localStartingPrice(service: Service, currency: string | null): Money | null {
  if (currency === null) {
    return service.startingPrice;
  }
  const candidates = [
    ...(service.startingPrice !== null ? [service.startingPrice] : []),
    ...(service.extraStartingPrices ?? []),
  ];
  return candidates.find((price) => price.currency === currency) ?? null;
}

function toWireCategory(lean: LeanCategory): Category {
  return {
    id: lean._id.toString(),
    name: lean.name,
    slug: lean.slug,
    description: lean.description,
    icon: lean.icon,
    order: lean.order,
    isActive: lean.isActive,
    metaTitle: lean.metaTitle,
    metaDescription: lean.metaDescription,
    createdAt: lean.createdAt.toISOString(),
    updatedAt: lean.updatedAt.toISOString(),
  };
}

function toWireService(lean: LeanService): Service {
  return {
    id: lean._id.toString(),
    categoryId: lean.categoryId.toString(),
    name: lean.name,
    slug: lean.slug,
    shortDescription: lean.shortDescription,
    description: lean.description,
    startingPrice: toWireMoney(lean.startingPrice),
    extraStartingPrices: (lean.extraStartingPrices ?? []).map((m) => ({
      amountMinor: m.amountMinor,
      currency: m.currency,
    })),
    // The cast below is the ONE place that crosses from `unknown` storage
    // to `FormSchema` wire. Justified by `validateFormSchema` on the
    // Service model, which guarantees the shape at write time.
    formSchema: lean.formSchema as FormSchema,
    mediaPublicIds: lean.mediaPublicIds,
    metaTitle: lean.metaTitle,
    metaDescription: lean.metaDescription,
    isActive: lean.isActive,
    order: lean.order,
    createdAt: lean.createdAt.toISOString(),
    updatedAt: lean.updatedAt.toISOString(),
  };
}

function toWireBanner(lean: LeanBanner): Banner {
  return {
    id: lean._id.toString(),
    slot: lean.slot as BannerSlot,
    cityId: lean.cityId ? lean.cityId.toString() : null,
    imagePublicId: lean.imagePublicId,
    linkUrl: lean.linkUrl,
    openInNewTab: lean.openInNewTab,
    altText: lean.altText,
    campaignTag: lean.campaignTag,
    startsAt: lean.startsAt.toISOString(),
    endsAt: lean.endsAt.toISOString(),
    priority: lean.priority,
    isActive: lean.isActive,
    createdAt: lean.createdAt.toISOString(),
    updatedAt: lean.updatedAt.toISOString(),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Categories
// ─────────────────────────────────────────────────────────────────────────────

/**
 * All active categories, alphabetical by editorial order.
 * Backs `GET /catalog/categories`.
 */
export async function listCategories(): Promise<Category[]> {
  return cachedList(
    `${CACHE_PREFIX}:categories:all`,
    CATEGORY_CACHE_TTL_SECONDS,
    async () => {
      const lean = await repo.listActiveCategories();
      return lean.map(toWireCategory);
    },
  );
}

/**
 * Fetch a single active category by slug.
 * Backs `GET /catalog/categories/:slug`.
 */
export async function getCategoryBySlug(slug: string): Promise<Category> {
  const key = `${CACHE_PREFIX}:category:slug:${slug.toLowerCase().trim()}`;
  const category = await cachedSingle(
    key,
    CATEGORY_CACHE_TTL_SECONDS,
    async () => {
      const lean = await repo.findActiveCategoryBySlug(slug);
      return lean ? toWireCategory(lean) : null;
    },
  );

  if (!category) {
    throw ApiError.notFound('Category not found');
  }
  return category;
}

// ─────────────────────────────────────────────────────────────────────────────
// Services
// ─────────────────────────────────────────────────────────────────────────────

export interface ListServicesInCityOptions {
  /**
   * Filter to services in this category (by slug). When omitted, all
   * services available in the city are returned.
   */
  readonly categorySlug?: string;
}

/**
 * List every service available in a city (optionally filtered by
 * category), as compact `ServiceCardData` cards.
 *
 * Orchestration:
 *   1. Resolve the category filter (if any) to a `Category` object.
 *   2. Get the set of service ids available in this city (cached).
 *   3. Batch-fetch those services, filtered by categoryId (cached).
 *   4. Batch-fetch the parent categories for the results (cached).
 *   5. Assemble card data. Services whose category did not resolve are
 *      silently dropped — a service whose parent category is inactive
 *      is not valid display data for a catalog listing.
 *
 * The `thumbnailUrl` on each card comes from `mediaPublicIds[0]` via
 * `buildCloudinaryUrl` — see "THUMBNAIL URL — NOW POPULATED" in the
 * file header for the fix rationale and the cache-freshness caveat.
 */
export async function listServicesInCity(
  city: City,
  options?: ListServicesInCityOptions,
): Promise<ServiceCardData[]> {
  // Step 1 — resolve category filter.
  let categoryIdFilter: string | undefined;
  if (options?.categorySlug) {
    const category = await getCategoryBySlug(options.categorySlug);
    categoryIdFilter = category.id;
  }

  // Step 2 — service ids available in this city.
  const idsKey = `${CACHE_PREFIX}:city:${city.id}:serviceIds`;
  const serviceIds = await cachedList(
    idsKey,
    GEO_CACHE_TTL_SECONDS,
    async () => repo.listAvailableServiceIdsByCityId(city.id),
  );

  if (serviceIds.length === 0) {
    return [];
  }

  // Step 3 — services by id, filtered by category if requested.
  // The cache key includes the category filter because different
  // category filters produce different result sets over the same ids.
  const svcKey = `${CACHE_PREFIX}:city:${city.id}:services:${
    categoryIdFilter ?? 'all'
  }`;
  const services = await cachedList(svcKey, GEO_CACHE_TTL_SECONDS, async () => {
    const lean = await repo.listActiveServicesByIds(serviceIds, {
      categoryId: categoryIdFilter,
    });
    return lean.map(toWireService);
  });

  if (services.length === 0) {
    return [];
  }

  // Step 4 — batch-fetch parent categories for the results. The cache
  // lives one level down in `getCategoryBySlug`, but here we only have
  // ids, so we hit the repo directly with one round-trip.
  const uniqueCategoryIds = Array.from(
    new Set(services.map((s) => s.categoryId)),
  );
  const categories = await repo.listActiveCategoriesByIds(uniqueCategoryIds);
  const categoryById = new Map(
    categories.map((c) => [c._id.toString(), toWireCategory(c)]),
  );

  // Step 5 — assemble. Provider counts are live (one aggregate query),
  // not cached, so a newly verified provider shows up immediately.
  const providerCounts = await repo.countProvidersByService(
    services.map((s) => s.id),
    city.id,
  );
  const currency = await cityCurrency(city);
  const cards: ServiceCardData[] = [];
  for (const service of services) {
    const category = categoryById.get(service.categoryId);
    if (!category) {
      // Service's parent category is inactive or missing. Dropping it
      // here is the correct response — the caller cannot render a card
      // without a category name.
      continue;
    }

    const providerCount = providerCounts.get(service.id) ?? 0;

    // First media asset becomes the card thumbnail. `undefined` when
    // the service has no media; `buildCloudinaryUrl` additionally
    // returns `null` when Cloudinary is not configured. Either path
    // lands the correct `null` on the wire — the frontend renders its
    // placeholder. See "THUMBNAIL URL — NOW POPULATED" in the file
    // header.
    const firstMediaId = service.mediaPublicIds[0];
    const thumbnailUrl =
      firstMediaId !== undefined
        ? buildCloudinaryUrl(firstMediaId)
        : null;

    cards.push({
      id: service.id,
      name: service.name,
      slug: service.slug,
      shortDescription: service.shortDescription,
      categoryId: category.id,
      categoryName: category.name,
      categorySlug: category.slug,
      cityId: city.id,
      cityName: city.name,
      thumbnailUrl,
      startingPrice: localStartingPrice(service, currency),
      providerCount,
    });
  }

  return cards;
}

/**
 * Fetch one service by slug, scoped to a city, with its parent category
 * denormalized. Throws 404 if the service doesn't exist, is inactive,
 * OR is not available in the given city — the same status code for all
 * three, deliberately, so a client cannot enumerate services that exist
 * elsewhere.
 *
 * Backs `GET /catalog/services/:slug` (the service detail page).
 */
export async function getServiceWithMetaBySlug(
  slug: string,
  city: City,
): Promise<ServiceWithMeta> {
  const lean = await repo.findActiveServiceBySlug(slug);
  if (!lean) {
    throw ApiError.notFound('Service not found');
  }

  const service = toWireService(lean);
  const available = await repo.isServiceAvailableInCity(service.id, city.id);
  if (!available) {
    throw ApiError.notFound('Service not found');
  }

  const categoryLean = await repo.findActiveCategoryById(service.categoryId);
  if (!categoryLean) {
    throw ApiError.notFound('Service not found');
  }

  const currency = await cityCurrency(city);

  return {
    service: {
      ...service,
      startingPrice: localStartingPrice(service, currency),
      extraStartingPrices: [],
    },
    category: toWireCategory(categoryLean),
    city,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Banners
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The current banner for a slot in this city, or `null` if none is
 * active. Not cached — banner resolution is window-driven and changes
 * on a schedule the cache cannot predict. The query is index-covered
 * (see Banner.model.ts), so the cost is a single indexed findOne.
 */
export async function getCurrentBanner(
  slot: BannerSlot,
  cityId: string,
): Promise<Banner | null> {
  const lean = await repo.resolveBannerForSlot(slot, cityId);
  return lean ? toWireBanner(lean) : null;
}