'use server';

/**
 * @businessplus/web - catalog read Server Action
 *
 * A thin Server Action wrapper around `lib/catalog.ts`'s
 * `fetchServicesForCity`, exposed for Client Components that need to
 * re-fetch the services catalog when the user changes a filter.
 *
 * ---------------------------------------------------------------------
 * WHY THIS EXISTS
 * ---------------------------------------------------------------------
 *
 *   The provider profile editor needs to re-fetch available services
 *   whenever the provider changes their base city. That happens on a
 *   Client Component interaction (dropdown change), so the fetcher
 *   cannot be imported directly -- `lib/catalog.ts` uses `apiFetch`
 *   which is fine in Server Components but is not intended for
 *   Client Components (the pattern across this codebase is: reads
 *   from Client Components go through Server Actions).
 *
 *   Rather than duplicating the fetch logic or moving `apiFetch`
 *   into the client bundle, we expose a tiny Server Action that
 *   calls the existing fetcher. The Server Action runs on the
 *   server, uses the same caching as the Server Component, and
 *   returns plain serializable data.
 *
 * ---------------------------------------------------------------------
 * RETURN TYPE -- READONLY, MATCHING THE FETCHER
 * ---------------------------------------------------------------------
 *
 *   `fetchServicesForCity` in `lib/catalog.ts` returns
 *   `readonly ServiceCardData[]`, not a mutable array. This file
 *   mirrors that -- the Server Action's declared return type is
 *   `readonly ServiceCardData[]`.
 *
 *   The mutable-vs-readonly distinction is not cosmetic: a declared
 *   `ServiceCardData[]` return would fail to typecheck because a
 *   readonly source array is not assignable to a mutable target.
 *   Mirroring the source type is the correct fix; a spread-copy
 *   (`[...result]`) would work but wastes an allocation per call for
 *   no benefit.
 *
 *   Server Actions can serialize readonly arrays across the RSC
 *   boundary identically to mutable ones -- the readonly annotation
 *   is a TypeScript concern, not a wire-format concern.
 *
 * ---------------------------------------------------------------------
 * WHY RETURN `T[]`, NOT A DISCRIMINATED UNION
 * ---------------------------------------------------------------------
 *
 *   The mutation actions in `lib/actions/*.action.ts` return
 *   `{ success: true, ... } | { success: false, ... }` because
 *   failures are semantically meaningful to the UI (validation
 *   errors, business rule violations, etc.).
 *
 *   This is a READ. A failure here means the network dropped, the
 *   API is down, or the envelope was malformed. None of those are
 *   actionable by the user -- the correct UX is "empty list", and
 *   the retry is "try changing the city again".
 *
 *   Returning `[]` on failure matches the empty-list semantics of
 *   the underlying fetcher and keeps the calling code simple.
 *
 * ---------------------------------------------------------------------
 * CACHING
 * ---------------------------------------------------------------------
 *
 *   Delegates to `fetchServicesForCity`, which is already Next-fetch-
 *   cached with the `catalog:services:<city>` tag. The Server Action
 *   adds no caching of its own -- it inherits whatever the fetcher
 *   does.
 *
 *   Consequence: changing back and forth between two cities during
 *   the same session is free after the first fetch to each.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No argument validation. The underlying fetcher accepts a
 *     city slug; the caller supplies a slug it received from the
 *     `fetchAllCitiesGrouped` result, which is already a validated
 *     slug from the API. A malformed slug would return an empty
 *     list from the API, which is handled identically to any other
 *     empty result.
 *   - No error logging. A failed catalog fetch is a routine network
 *     condition; the fetcher already logs unexpected shapes.
 */

import type { ServiceCardData } from '@businessplus/shared-types';

import { fetchServicesForCity } from '../catalog';

// -----------------------------------------------------------------------------
// Read action
// -----------------------------------------------------------------------------

/**
 * Fetch every service available in the given city, for the provider
 * profile editor's services picker.
 *
 * Returns `[]` on any failure. See "WHY RETURN `T[]`, NOT A
 * DISCRIMINATED UNION" in the file header.
 *
 * @param citySlug - The `slug` field from a `City` object. Not the
 *                   ObjectId. The API's `/catalog/services` endpoint
 *                   filters by slug, not by id.
 */
export async function fetchServicesForCityAction(
  citySlug: string,
): Promise<readonly ServiceCardData[]> {
  try {
    return await fetchServicesForCity(citySlug);
  } catch {
    return [];
  }
}