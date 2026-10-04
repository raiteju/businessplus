/**
 * @businessplus/web — catalog data fetchers
 *
 * Typed, cached, Server-Component-safe fetchers for every read-only
 * endpoint in the Phase 4 catalog module. This file is the single
 * boundary between the Web app and the catalog API — components
 * import from here, never call `apiFetch` directly.
 *
 * ═════════════════════════════════════════════════════════════════════
 * LIST PAYLOAD SHAPES — DEFENSIVE UNWRAP
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The shared-types contract names two shapes for list endpoints:
 *
 *     - `readonly T[]`               — a raw array
 *     - `Paginated<T>`               — `{ items: [...], page, ... }`
 *
 *   The API's actual `/catalog/services` response, as observed in
 *   dev, is neither — it wraps the array under a different key.
 *
 *   Rather than guess a single key and crash when it's wrong (which
 *   is what the previous revision did — `response.items` was
 *   `undefined`), this file ships `extractItems()`, a small helper
 *   that tries every plausible shape:
 *
 *     1. Raw array                                    → return it
 *     2. `{ items: [...] }`  (Paginated<T>)           → return items
 *     3. `{ data: [...] }`                            → return data
 *     4. `{ list: [...] }`                            → return list
 *     5. `{ records: [...] }`                         → return records
 *     6. `{ results: [...] }`                         → return results
 *     7. `{ <entity>: [...] }` — e.g. `services`,
 *        `categories`                                 → return it
 *
 *   If none match, returns `[]` and logs a warning to the server
 *   console with the payload's first 300 chars. That warning is the
 *   diagnostic signal — it means the API contract is drifting from
 *   what the client expects, and the fix belongs in shared-types
 *   (declaring the real shape) rather than more client-side guessing.
 *
 *   This helper exists because the alternative — failing closed on an
 *   unrecognised payload — hides the shape mismatch behind an error
 *   page instead of a debug line. The next time a catalog endpoint
 *   changes shape, the warning tells us exactly what changed.
 *
 *   IT IS NOT USED FOR THE BANNER FETCHER. See "WHY THE BANNER
 *   FETCHER BYPASSES extractItems" below.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THE BANNER FETCHER BYPASSES extractItems
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The original `fetchBannersForSlot` — this file's previous
 *   revision — was written for a LIST payload, on the assumption
 *   (recorded in its docblock) that a slot "may hold several
 *   concurrent campaigns". `extractItems` was called with the
 *   `banners` entity hint, expecting `data.banners` to be an array.
 *
 *   The actual API response is `data.banner` — a SINGULAR object,
 *   or `null` when no banner is eligible:
 *
 *     { success: true,
 *       data: { banner: Banner | null },
 *       message: 'Banner fetched' }
 *
 *   The endpoint resolves the winning banner SERVER-SIDE — applying
 *   the priority sort, the window check, and the city-vs-global
 *   fallback — and returns ONE banner or nothing. That is the
 *   correct server behavior: the winning banner is a single
 *   deterministic answer, and forcing every client to re-run the
 *   same sort would duplicate logic across two codebases.
 *
 *   `extractItems` therefore could not resolve the shape and logged
 *   `[catalog] Unexpected list payload shape for 'banners'` on every
 *   homepage render, returning `[]`. The homepage's `<HomeRowBanner>`
 *   interpreted the empty array as "no banner exists" and rendered
 *   `null`. The feature appeared broken even though the API was
 *   returning the banner correctly.
 *
 *   The fix — this revision — is to STOP treating the endpoint as a
 *   list. `fetchBannerForSlot` (renamed to singular) returns
 *   `Banner | null` directly from `data.banner`, bypassing
 *   `extractItems` entirely. Callers get the shape they actually
 *   need with no defensive unwrap.
 *
 *   A future change that reverts the endpoint to a list payload
 *   would need to (a) change the wire and (b) update this function
 *   in lockstep — same discipline as every other wire-shape change.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY THIS FILE EXISTS (AND WHY IT'S SEPARATE FROM `api.ts`)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `api.ts` is the low-level fetch primitive — a generic HTTP wrapper
 *   that knows nothing about BusinessPlus's domain. `catalog.ts` is
 *   the domain layer: it knows the five catalog endpoints, their exact
 *   response types, their cache policies, and their error semantics
 *   (e.g. "404 on a detail endpoint is a normal miss, not a crash").
 *
 *   Every catalog read goes through one auditable place. Cache policy
 *   lives next to the endpoint it applies to, not scattered across
 *   dozens of Server Components. A change to the API contract touches
 *   one file, not every page that renders a category.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CACHING — EXPLICIT, TIERED, REVALIDATABLE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Catalog data changes rarely (admins edit it; customers never do).
 *   Every fetcher opts into Next.js's fetch cache with a tag so an
 *   admin action can invalidate just the affected entries via
 *   `revalidateTag('catalog:categories')` rather than a full site
 *   revalidation.
 *
 *   Tiers:
 *
 *     Categories         3600s  (1 hour)  tags: catalog:categories
 *     Category detail    3600s  (1 hour)  tags: catalog:category:<slug>
 *     Services (city)     300s  (5 min)   tags: catalog:services:<city>,
 *                                                catalog:services
 *     Service detail      300s  (5 min)   tags: catalog:service:<slug>,
 *                                                catalog:services
 *     Banner (slot)        60s  (1 min)   tags: catalog:banners:<slot>
 *
 *   Banners get the shortest TTL because they carry a time window —
 *   `startsAt`/`endsAt` — and a cached banner that just went offline
 *   must not keep rendering. One minute of staleness is acceptable;
 *   an hour is not.
 *
 * ═════════════════════════════════════════════════════════════════════
 * THE TWO-TAG SCHEME FOR SERVICES — WHY BOTH TAGS ARE REGISTERED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Every service fetch registers TWO tags:
 *
 *     - the SPECIFIC tag (`catalog:services:<citySlug>` for the city
 *       list; `catalog:service:<slug>` for the detail), which enables
 *       TARGETED invalidation once an admin action knows which
 *       specific entries changed;
 *
 *     - the ROOT tag `catalog:services` (see `CATALOG_TAGS.servicesAll`),
 *       which enables CATCH-ALL invalidation for the three cases
 *       where an admin write cannot compute the specific tags:
 *
 *         createService  -- response carries `cityCount`, not the
 *                           list of affected city slugs;
 *         updateService  -- response carries the NEW slug; the OLD
 *                           slug (when the rename is a change) is
 *                           not in scope;
 *         deleteService  -- signature is `(id)`; the slug lives on
 *                           the deleted resource and is not
 *                           returned.
 *
 *   An admin write therefore calls
 *   `revalidateTag('catalog:services', 'default')`, which purges
 *   EVERY cached entry that registered the root tag -- i.e. every
 *   city-scoped service list AND every service detail page. The
 *   trade-off is over-invalidation: an edit to one service purges
 *   the cache for all of them.
 *
 *   WHY THIS IS THE RIGHT TRADE TODAY:
 *
 *     - At the launch scale (10 cities × 6 services), a purge costs
 *       a handful of database reads on the next request. Cheap.
 *     - The alternative -- widening three API responses to carry
 *       plumbing that only the Web app needs -- pollutes the wire
 *       contract.
 *     - The alternative -- an extra round trip before each write to
 *       derive the affected slugs -- costs more than the purge it
 *       avoids.
 *     - The codebase already does "purge broadly, narrow later"
 *       elsewhere: every admin write calls
 *       `revalidatePath('/', 'layout')` rather than enumerating the
 *       affected subtrees.
 *
 *   WHEN TO NARROW: the day a market flips to monetized and public
 *   catalog traffic makes a full purge noticeable, the specific tags
 *   are already registered -- the write actions swap their single
 *   root purge for a set of specific purges, and this file's tag
 *   list does not change. The narrowing is a change to the CALLER,
 *   not the FETCHER.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CITY SCOPING — QUERY PARAM, NOT HEADER
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The API resolves city via a six-step fallback chain (handoff §1).
 *   Server-to-server calls from the Web app do NOT carry Vercel's geo
 *   headers (the request originates from a Next.js server, not the
 *   end-user's browser). Passing the resolved city as an explicit
 *   `?city=<slug>` query param is the unambiguous signal — the same
 *   value `getResolvedCity()` in `lib/city.ts` produced from the
 *   visitor's request headers.
 *
 * ═════════════════════════════════════════════════════════════════════
 * ERROR MODEL — THROW ON LIST, NULL ON DETAIL
 * ═════════════════════════════════════════════════════════════════════
 *
 *   List fetchers throw on any error. Detail fetchers return `null`
 *   on 404 and throw on anything else. A 404 on a detail endpoint is
 *   a NORMAL outcome — a stale link, a slug that was renamed — and
 *   the clean Next.js pattern is:
 *
 *       const service = await fetchServiceBySlug(slug, citySlug);
 *       if (service === null) notFound();
 *
 *   Throwing on 404 would force every caller to wrap in try/catch
 *   just to call `notFound()`.
 */

import type {
  Banner,
  BannerSlot,
  Category,
  ServiceCardData,
  ServiceWithMeta,
} from '@businessplus/shared-types';

import { ApiError, apiFetch } from './api';

// ─────────────────────────────────────────────────────────────────────────────
// Cache tags
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Cache tag namespace for the catalog. Centralised so an admin action
 * or a webhook handler can call `revalidateTag(CATALOG_TAGS.categories)`
 * without typing the string. Tag strings are a public contract — the
 * API's admin invalidation endpoint (Phase 13c) will use the same
 * values, so drift is a bug.
 *
 * THE ROOT `servicesAll` TAG is the catch-all described in the file
 * header "THE TWO-TAG SCHEME FOR SERVICES". It is a plain string,
 * NOT a function -- there is exactly one such tag, and it identifies
 * "every cached service entry, in any city, at any scope".
 *
 * NOTE ON TAG NAMING: `servicesAll` is `'catalog:services'` and
 * `services(citySlug)` is `` `catalog:services:${citySlug}` ``.
 * Next.js tags are EXACT-MATCH -- `revalidateTag('catalog:services')`
 * does NOT purge entries tagged `'catalog:services:dubai'`. The two
 * are independent, and the two-tag registration on each fetch is
 * what connects them.
 */
export const CATALOG_TAGS = {
  categories: 'catalog:categories',
  category: (slug: string) => `catalog:category:${slug}`,
  /**
   * Catch-all tag for every cached service read. Registered on BOTH
   * `fetchServicesForCity` and `fetchServiceBySlug`; purged by every
   * admin service write. See the file header for the trade-off.
   */
  servicesAll: 'catalog:services',
  services: (citySlug: string) => `catalog:services:${citySlug}`,
  service: (slug: string) => `catalog:service:${slug}`,
  banners: (slot: BannerSlot) => `catalog:banners:${slot}`,
} as const;

/**
 * Cache TTLs in seconds. See "CACHING" in the file header for the
 * rationale per tier.
 */
const REVALIDATE = {
  categories: 60 * 60,
  category: 60 * 60,
  services: 60 * 5,
  service: 60 * 5,
  banners: 60,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// List-payload unwrap — defensive against unknown envelope shapes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Common key names under which a list endpoint's payload may carry
 * its array. Tried in order. See "LIST PAYLOAD SHAPES" in the file
 * header for the rationale.
 */
const LIST_ARRAY_KEYS = [
  'items',
  'data',
  'list',
  'records',
  'results',
] as const;

/**
 * Extract the array of items from an API list response. Handles a
 * raw array or any of the common wrapper-object shapes; returns `[]`
 * and logs a warning if the shape is unrecognised.
 *
 * @param payload - The unwrapped `data` from `apiFetch`, of unknown shape.
 * @param entityHint - Singular-wrapped entity name to try as a key
 *   (e.g. `'services'` → also checks `payload.services`). Passed by
 *   each caller so the helper can find entity-named wrappers without
 *   knowing every entity in the system.
 */
function extractItems<T>(payload: unknown, entityHint: string): readonly T[] {
  // Shape 1: raw array.
  if (Array.isArray(payload)) {
    return payload as readonly T[];
  }

  // Shapes 2–7: an object with the array under a known key.
  if (payload !== null && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;

    // Try the entity-named key first (e.g. 'services', 'categories',
    // 'banners') — the most likely custom wrapper if one exists.
    const candidates = [entityHint, ...LIST_ARRAY_KEYS];
    for (const key of candidates) {
      const value = obj[key];
      if (Array.isArray(value)) {
        return value as readonly T[];
      }
    }
  }

  // Unknown shape. Return empty so the page renders rather than
  // crashes, and log the first 300 chars for debugging.
  // eslint-disable-next-line no-console
  console.warn(
    `[catalog] Unexpected list payload shape for '${entityHint}'. ` +
      `First 300 chars: ${JSON.stringify(payload).slice(0, 300)}`,
  );
  return [];
}

// ─────────────────────────────────────────────────────────────────────────────
// Categories
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch every active category, ordered by `order` ascending.
 *
 * The API's list endpoints wrap the array in an object; this fetcher
 * extracts it via `extractItems()`. See "LIST PAYLOAD SHAPES" in the
 * file header.
 */
export async function fetchCategories(): Promise<readonly Category[]> {
  const data = await apiFetch<unknown>('/catalog/categories', {
    cache: 'force-cache',
    next: {
      revalidate: REVALIDATE.categories,
      tags: [CATALOG_TAGS.categories],
    },
  });
  return extractItems<Category>(data, 'categories');
}

/**
 * Fetch a single category by slug.
 *
 * Returns `null` on 404 — a renamed or deleted category is a normal
 * outcome for a stale link, not an error to surface to the user.
 * Throws on any other failure.
 */
export async function fetchCategoryBySlug(
  slug: string,
): Promise<Category | null> {
  try {
    return await apiFetch<Category>(
      `/catalog/categories/${encodeURIComponent(slug)}`,
      {
        cache: 'force-cache',
        next: {
          revalidate: REVALIDATE.category,
          tags: [CATALOG_TAGS.category(slug)],
        },
      },
    );
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Services
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch the compact service cards offered in a given city.
 *
 * Returns `ServiceCardData[]` — the card shape, not the full `Service`
 * DTO. Cards carry everything a listing needs (name, thumbnail,
 * starting price, category, provider count) without the form schema
 * and long description that only the detail page requires.
 *
 * The `citySlug` argument maps to the `?city=` query param. When the
 * slug is empty (unsupported market), the API falls through to its
 * configured default city.
 *
 * The list response is unwrapped via `extractItems()`. Throws on any
 * error.
 *
 * TAGS: registers BOTH the specific `catalog:services:<citySlug>` tag
 * AND the root `catalog:services` tag. See the file header "THE
 * TWO-TAG SCHEME FOR SERVICES" for the reasoning.
 */
export async function fetchServicesForCity(
  citySlug: string,
): Promise<readonly ServiceCardData[]> {
  const data = await apiFetch<unknown>('/catalog/services', {
    query: { city: citySlug },
    cache: 'force-cache',
    next: {
      revalidate: REVALIDATE.services,
      tags: [CATALOG_TAGS.services(citySlug), CATALOG_TAGS.servicesAll],
    },
  });
  return extractItems<ServiceCardData>(data, 'services');
}

/**
 * Fetch a single service with its category and city denormalized.
 *
 * Returns `ServiceWithMeta` — the full service document plus the
 * category it belongs to and the city it's being viewed in. This is
 * the shape the service detail page renders: name, description, form
 * schema, breadcrumb (category), location context (city).
 *
 * `citySlug` is optional — omit it for admin previews or SEO routes
 * that are city-agnostic.
 *
 * Returns `null` on 404. Throws on any other failure.
 *
 * TAGS: registers BOTH the specific `catalog:service:<slug>` tag
 * AND the root `catalog:services` tag. See the file header "THE
 * TWO-TAG SCHEME FOR SERVICES" for the reasoning.
 */
export async function fetchServiceBySlug(
  slug: string,
  citySlug?: string,
): Promise<ServiceWithMeta | null> {
  try {
    return await apiFetch<ServiceWithMeta>(
      `/catalog/services/${encodeURIComponent(slug)}`,
      {
        ...(citySlug !== undefined && citySlug.length > 0
          ? { query: { city: citySlug } }
          : {}),
        cache: 'force-cache',
        next: {
          revalidate: REVALIDATE.service,
          tags: [CATALOG_TAGS.service(slug), CATALOG_TAGS.servicesAll],
        },
      },
    );
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Banners
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch the currently-winning banner for a slot, or `null` when the
 * slot has no eligible banner.
 *
 * The API resolves the winner SERVER-SIDE — applying the priority
 * sort, the time-window check, and the city-vs-global fallback — and
 * returns `{ banner: Banner | null }`. This fetcher passes that value
 * through unchanged.
 *
 * RENAMED FROM `fetchBannersForSlot` (plural). The previous name
 * implied a list return; the API is a single-resource endpoint. See
 * "WHY THE BANNER FETCHER BYPASSES extractItems" in the file header.
 *
 * `citySlug` scopes the result to the visitor's market. An empty
 * string is legal — the API resolves the platform default.
 *
 * Returns `null` on 404 (an unknown slot, which the API rejects with
 * `BANNER_NOT_FOUND`) and on a successful response whose `banner`
 * field is null. Throws on any other failure.
 */
export async function fetchBannerForSlot(
  slot: BannerSlot,
  citySlug?: string,
): Promise<Banner | null> {
  try {
    const data = await apiFetch<{ readonly banner: Banner | null }>(
      `/catalog/banners/${encodeURIComponent(slot)}`,
      {
        ...(citySlug !== undefined && citySlug.length > 0
          ? { query: { city: citySlug } }
          : {}),
        cache: 'force-cache',
        next: {
          revalidate: REVALIDATE.banners,
          tags: [CATALOG_TAGS.banners(slot)],
        },
      },
    );
    return data.banner;
  } catch (err) {
    // 404 means the slot identifier is unknown to the API — treat
    // as "no banner" so a future slot rename does not break the
    // page. Same posture as `fetchServiceBySlug`'s 404 handling.
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}