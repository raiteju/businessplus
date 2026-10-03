/**
 * @businessplus/web -- admin platform config fetcher
 *
 * Server-side read helper for the admin console's Platform Config
 * section. ONE function:
 *
 *   fetchPlatformConfig()  -- GET /admin/platform-config
 *
 * A thin wrapper over `authedApiFetch`. It adds nothing structurally
 * -- the auth token, envelope unwrap, timeout, and error class all
 * live in `api.ts`. What it adds is:
 *
 *   1. A TYPED CALL SITE. `authedApiFetch<PlatformConfig>(...)` gives
 *      the caller a resolved type; the raw route string is confined
 *      to this file.
 *
 *   2. ONE PLACE TO CHANGE IF THE ROUTE MOVES. Every admin
 *      platform-config read goes through this file.
 *
 * ---------------------------------------------------------------------
 * WHY ONLY ONE FUNCTION (NO LIST, NO DETAIL-BY-ID)
 * ---------------------------------------------------------------------
 *
 *   Every other admin fetcher in this codebase exports at least two
 *   functions -- one for the list, one for the detail. Those slices
 *   read from collections with many documents (media assets, users,
 *   providers, moderation logs). The admin console reads one page of
 *   the collection, then drills into a specific row.
 *
 *   PLATFORM CONFIG IS NOT A COLLECTION. It is a singleton. There is
 *   exactly one config document, addressed by a well-known key
 *   (`'singleton'`) that is a server-side detail, not a caller
 *   choice. So:
 *
 *     - No `fetchPlatformConfigList()`. Listing one thing is not a
 *       list.
 *
 *     - No `fetchPlatformConfigById(id)`. The id is a constant, not
 *       a parameter.
 *
 *   The single fetcher returns the config. The PATCH is handled by a
 *   separate Server Action (`lib/actions/admin-platform-config.action.ts`)
 *   -- the same read/write split every other admin slice follows.
 *
 * ---------------------------------------------------------------------
 * WHY THERE IS NO 404 -> NULL TRANSLATION
 * ---------------------------------------------------------------------
 *
 *   Every OTHER admin detail fetcher in this codebase catches a 404
 *   and returns null -- "this id does not resolve" is a normal
 *   outcome (a stale link, a hand-edited URL, a purged row), and the
 *   caller decides whether to render a not-found state or redirect.
 *
 *   THIS FETCHER DOES NOT. The API never returns 404 for a missing
 *   singleton -- it returns 500 with code
 *   `PLATFORM_CONFIG_NOT_FOUND`. The mapping is deliberate (see
 *   `admin-platform-config.service.ts` "THE ERROR CLASS"): a missing
 *   singleton is a boot-time invariant violation, not a "resource
 *   was deleted" situation. 404 would tell the operator "the config
 *   doesn't exist" -- misleading, because the truthful message is
 *   "the platform is broken in a specific, actionable way."
 *
 *   So there is no `null` branch. The fetcher propagates every
 *   failure as an `ApiError`. The caller (the page) decides:
 *
 *     - A 500 with `code: 'PLATFORM_CONFIG_NOT_FOUND'` renders the
 *       "run the seed" recovery UI (see the page's error handling).
 *
 *     - Any other failure (network, timeout, 5xx from a different
 *       cause) bubbles to the error boundary.
 *
 *   This is the honest shape. A `null` return would collapse "seed
 *   hasn't run" with "the API is on fire" -- two very different
 *   operator experiences.
 *
 * ---------------------------------------------------------------------
 * WHY NO React.cache AND NO CACHING DIRECTIVE
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as every other admin fetcher:
 *
 *     - The fetcher has exactly ONE consumer today
 *       (`/admin/platform-config/page.tsx`). Wrapping in
 *       `React.cache` would add a layer that never hits.
 *
 *     - `authedApiFetch` defaults to `cache: 'no-store'`. The config
 *       changes when an admin PATCHes it (mode flip, flag change,
 *       tunable update); the page must reflect the current state on
 *       every render. Caching would serve stale toggles.
 */

import { authedApiFetch } from './api';

import type { PlatformConfig } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Read
// -----------------------------------------------------------------------------

/**
 * Fetch the platform config singleton.
 *
 * Returns the canonical `PlatformConfig` wire shape (defined in
 * `@businessplus/shared-types/platform-config.ts`). No pagination
 * envelope, no wrapper -- the API's `sendSuccess` unwraps to the
 * config object directly.
 *
 * See the file header "WHY THERE IS NO 404 -> NULL TRANSLATION" for
 * why a missing singleton propagates as an `ApiError` (500) rather
 * than a `null` return.
 *
 * @throws {ApiError} on any failure. The 500 with code
 *   `PLATFORM_CONFIG_NOT_FOUND` is the "seed hasn't run" case the
 *   page handles specially; every other failure bubbles.
 */
export async function fetchPlatformConfig(): Promise<PlatformConfig> {
  return await authedApiFetch<PlatformConfig>('/admin/platform-config');
}