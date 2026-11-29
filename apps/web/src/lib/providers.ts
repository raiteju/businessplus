/**
 * @businessplus/web -- provider read fetchers
 *
 * Server-Component-safe read fetchers for the public provider
 * directory. Components import from here; they never call
 * `apiFetch` for provider URLs directly.
 *
 * ---------------------------------------------------------------------
 * SCOPE -- READS ONLY
 * ---------------------------------------------------------------------
 *
 *   In:
 *     - `fetchPublicProvider(id)` GET /providers/:id
 *
 *   The public provider profile is intentionally unauthenticated
 *   (`apiFetch`, not `authedApiFetch`) so that a customer can view a
 *   provider's profile before they are signed in or while their
 *   session is expired.
 *
 * ---------------------------------------------------------------------
 * 404 HANDLING
 * ---------------------------------------------------------------------
 *
 *   A 404 means "no provider lives at this URL" -- either the id is
 *   stale, malformed, or the provider was deleted. We map this to
 *   `null` so the page can call `notFound()`.
 *
 *   Every other failure mode (network, timeout, 5xx) propagates as an
 *   `ApiError` and bubbles to the error boundary.
 */

import type { ProviderPublicView } from '@businessplus/shared-types';

import { ApiError, apiFetch } from './api';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

const PROVIDERS_PATH = '/providers';

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/**
 * Fetch a provider's public profile by id.
 *
 * Returns the `ProviderPublicView` on success, or `null` for a 404.
 *
 * Used by:
 *   - `/providers/[id]` (the public profile page)
 */
export async function fetchPublicProvider(
  id: string,
): Promise<ProviderPublicView | null> {
  try {
    const payload = await apiFetch<ProviderPublicView>(
      `${PROVIDERS_PATH}/${encodeURIComponent(id)}`,
    );
    return payload;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}