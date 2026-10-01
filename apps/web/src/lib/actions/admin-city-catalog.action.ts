'use server';

/**
 * @businessplus/web -- admin city-catalog Server Action
 *
 * ONE action: `searchCityCatalogAction`. A READ, not a mutation --
 * but it still needs to be a Server Action. See "WHY A SERVER ACTION
 * FOR A READ" below.
 *
 * ---------------------------------------------------------------------
 * WHY A SERVER ACTION FOR A READ
 * ---------------------------------------------------------------------
 *
 *   Every other action in this codebase WRITES -- `createCity`,
 *   `updateCountry`, `enableCountry`, `suspendUser`. This one SEARCHES.
 *   The two use cases have different shapes (a write invalidates
 *   caches and returns the mutated entity; a read returns data and
 *   invalidates nothing), but they share one constraint: they need
 *   access to the httpOnly auth cookie.
 *
 *   `authedApiFetch` reads the cookie server-side. A Client Component
 *   cannot -- JavaScript on the page cannot see httpOnly cookies by
 *   design. So a Client Component that needs to hit an authenticated
 *   API endpoint MUST go through a Server Action (or a Route Handler)
 *   as its bridge.
 *
 *   A Server Action is the right bridge here because:
 *
 *     1. CONSISTENCY. The codebase already routes every authenticated
 *        client-to-API call through Server Actions. Adding a Route
 *        Handler for this one call would be a second pattern with no
 *        benefit.
 *
 *     2. TYPED CALL SITE. The Client Component invokes
 *        `searchCityCatalogAction(params)` -- TypeScript guarantees
 *        the shape on both sides. A Route Handler would require the
 *        client to hand-build a fetch, parse JSON, and cast.
 *
 *     3. TRIVIAL MIGRATION. If the auth model ever changes to a
 *        client-readable token (it will not, but if), this action
 *        disappears and the Client Component calls the fetcher
 *        directly. The action is a bridge, not a layer.
 *
 * ---------------------------------------------------------------------
 * WHY NO revalidatePath / revalidateTag
 * ---------------------------------------------------------------------
 *
 *   Every mutation action ends with:
 *
 *     revalidateTag(GEO_CACHE_TAG, GEO_CACHE_PROFILE);
 *     revalidatePath('/', 'layout');
 *
 *   This action does NOT. Reason: nothing on the server has changed.
 *   A search reads `city_catalog`, which is written only by
 *   `seed-city-catalog.ts` (a manual, out-of-band operation). The
 *   action's result is ephemeral -- it lives in the Client
 *   Component's `useState` for as long as the operator is typing
 *   and is discarded on navigate-away.
 *
 *   Calling revalidate on a read would invalidate caches for no
 *   reason, forcing a re-fetch of every cached geo surface on the
 *   next render. That is not "correct to be safe" -- it is wrong.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE EXISTS SEPARATELY FROM THE FETCHER
 * ---------------------------------------------------------------------
 *
 *   `lib/admin-city-catalog.ts` exports `searchAdminCityCatalog` --
 *   the fetcher that talks to the API. It is a plain async function
 *   that returns the wire result or throws an `ApiError`.
 *
 *   This file wraps it in the SERVER ACTION ENVELOPE
 *   (`{ success, result } | { success, error, code }`) so the Client
 *   Component can receive a value instead of a thrown exception.
 *
 *   Server Actions cannot throw across the network boundary -- the
 *   client would receive an opaque "Server Action failed" error
 *   instead of the API's message. So the action catches the
 *   `ApiError` and returns the failure shape. Same discipline as
 *   every mutation action in the codebase.
 *
 * ---------------------------------------------------------------------
 * WHY NO ZOD SCHEMA
 * ---------------------------------------------------------------------
 *
 *   The sibling mutation actions (`createCity`, `updateCountry`) take
 *   typed inputs and pass them straight to `authedApiFetch`. They do
 *   NOT validate with Zod, because:
 *
 *     - The caller is a Client Component with a typed prop --
 *       TypeScript already enforces the shape at the call site.
 *
 *     - The API's Zod schemas are the authoritative gate. A malformed
 *       body that somehow bypasses the client (a script, a malicious
 *       caller, a future integration) still gets a 422 from the
 *       backend.
 *
 *   This action follows the same posture. The wire type
 *   `CityCatalogSearchParams` enforces `countryCode: string`, and the
 *   API's controller enforces the ISO-shape at the boundary.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No debounce. That is a COMPONENT concern -- the Client
 *     Component fires one call per debounced keystroke.
 *   - No abort handling. AbortSignal is a browser concern; Server
 *     Actions are fire-and-forget from the client's perspective.
 *     Stale-response guarding happens in the component via a
 *     request-id check.
 *   - No caching. The action runs on every invocation, same as
 *     every other admin read in the codebase.
 */

import type {
  CityCatalogSearchParams,
  CityCatalogSearchResult,
} from '@businessplus/shared-types';

import { searchAdminCityCatalog } from '../admin-city-catalog';
import { ApiError } from '../api';

// -----------------------------------------------------------------------------
// Result type (module-private)
// -----------------------------------------------------------------------------

/**
 * Result of a catalog search. Success carries the wire-shaped
 * `{ entries, total }`; failure carries the API's message plus the
 * machine-readable code (e.g. `AUTH_REQUIRED`, `AUTH_FORBIDDEN`).
 *
 * `code` is `null` when the failure did not originate from an
 * `ApiError` -- but every failure path through this action IS an
 * `ApiError`, so the field is always populated in practice. The
 * `| null` matches the codebase's canonical failure shape and leaves
 * room for a future non-API failure mode (rate limiting, etc.) without
 * a contract change.
 */
type SearchCityCatalogActionResult =
  | { readonly success: true; readonly result: CityCatalogSearchResult }
  | {
      readonly success: false;
      readonly error: string;
      readonly code: string | null;
    };

// -----------------------------------------------------------------------------
// searchCityCatalogAction
// -----------------------------------------------------------------------------

/**
 * Search the reference city catalog, scoped to one country.
 *
 * The Client Component (`CityCatalogSearch`) invokes this on every
 * debounced keystroke. The action forwards `params` to the fetcher,
 * which talks to the API, and returns the result in the standard
 * action envelope.
 *
 * Failure modes:
 *   - 401 AUTH_REQUIRED   -- no valid admin session
 *   - 403 AUTH_FORBIDDEN  -- signed in but not an admin
 *   - 5xx                 -- API is unreachable or misbehaving
 *
 * On the empty-q path (initial picker state), the API returns the
 * top N cities in the country by population descending. On a
 * non-empty q, it returns a substring match against `name` and
 * `asciiName`.
 *
 * A missing or malformed `countryCode` returns `{ entries: [], total: 0 }`
 * with a "No matches" message -- NOT a 400. See
 * `admin-city-catalog.controller.ts` for the reasoning; the picker
 * renders the empty state identically.
 */
export async function searchCityCatalogAction(
  params: CityCatalogSearchParams,
): Promise<SearchCityCatalogActionResult> {
  try {
    const result = await searchAdminCityCatalog(params);
    return { success: true, result };
  } catch (err) {
    if (err instanceof ApiError) {
      return { success: false, error: err.message, code: err.code };
    }
    throw err;
  }
}