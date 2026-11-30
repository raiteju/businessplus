/**
 * @businessplus/web -- address read fetchers
 *
 * Server-Component-safe read fetchers for the user's saved addresses.
 * Components import from here; they never call `authedApiFetch` for
 * address URLs directly.
 *
 * ---------------------------------------------------------------------
 * SCOPE -- READS ONLY
 * ---------------------------------------------------------------------
 *
 *   In:
 *     - `fetchAddresses()` GET /addresses
 *
 *   Writes (create, update, delete, set default) are Server Actions and
 *   live in `lib/actions/address.action.ts`.
 *
 * ---------------------------------------------------------------------
 * RETURN CONVENTIONS
 * ---------------------------------------------------------------------
 *
 *   `fetchAddresses` returns `T | null`:
 *
 *     null -- the visitor is signed out (401).
 *     T    -- success.
 *
 *   Every other failure (500, timeout) throws `ApiError`.
 *
 *   The endpoint likely returns an array directly or wrapped in
 *   `{ addresses: [...] }`. We handle both defensively.
 */

import type { Address } from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from './api';

const ADDRESSES_PATH = '/addresses';

/**
 * Fetch all saved addresses for the current user.
 *
 * Returns `null` for 401 (signed out).
 */
export async function fetchAddresses(): Promise<readonly Address[] | null> {
  try {
    const payload = await authedApiFetch<unknown>(ADDRESSES_PATH);

    if (payload === null) {
      return null;
    }

    // Defensive unwrap: handle bare array or { addresses: [...] }
    if (Array.isArray(payload)) {
      return payload as readonly Address[];
    }
    if (
      typeof payload === 'object' &&
      'addresses' in payload &&
      Array.isArray((payload as { addresses: unknown }).addresses)
    ) {
      return (payload as { addresses: readonly Address[] }).addresses;
    }

    // eslint-disable-next-line no-console
    console.warn(
      '[addresses] Unexpected GET /addresses payload shape. ' +
        `First 300 chars: ${JSON.stringify(payload).slice(0, 300)}`,
    );
    return [];
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}