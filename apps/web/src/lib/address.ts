/**
 * @businessplus/web — address read fetchers
 *
 * Server-Component-safe read fetchers for the address module. Parallel
 * to `lib/cart.ts`: this file is the single boundary between the Web
 * app and the authenticated addresses endpoint. Components import
 * from here; they never call `authedApiFetch` for `/addresses`
 * directly.
 *
 * ═════════════════════════════════════════════════════════════════════
 * READS HERE, WRITES ELSEWHERE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   This file contains ONLY reads. Mutations — create, update, delete,
 *   set-default — will live in `lib/actions/address.action.ts` as
 *   Server Actions when we build the address management UI. That is a
 *   separate slice; the `/cart/submit` page only needs to display the
 *   customer's existing addresses for selection.
 *
 *   Same split as `lib/cart.ts` (reads) vs. `lib/actions/cart.action.ts`
 *   (writes). Same architectural rationale: reads are Server-Component-
 *   safe; writes are Server Actions invoked from Client Components.
 *
 * ═════════════════════════════════════════════════════════════════════
 * NO `React.cache()` — SAME REASON AS `lib/cart.ts`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   An earlier lesson (`lib/cart.ts` header "NO React.cache()") showed
 *   that `React.cache()` on user-scoped data leaks stale values across
 *   the `router.refresh()` boundary in Next.js 16 — the memo survives
 *   across what should be a fresh render tree. Address data is
 *   user-scoped and changes mid-session (a customer adds a new address
 *   and expects it in the picker on the next page load), so the same
 *   rule applies: no memoization at the fetch layer.
 *
 *   Cost: on the submit page, one address fetch per render. The submit
 *   page is a rare navigation (arrived at only when the customer
 *   clicks "Proceed" on the cart), so the extra round-trip cost is
 *   invisible.
 *
 * ═════════════════════════════════════════════════════════════════════
 * RETURN TYPE — `readonly Address[]`, NOT `Address[] | null`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Unlike `fetchCart()` (which distinguishes "signed out" from
 *   "signed in, empty cart" via `null`), address reads return an
 *   empty array for both cases:
 *
 *     - Signed-out visitor → 401 → `[]`
 *     - Signed-in customer with no saved addresses → 200 with empty
 *       list → `[]`
 *
 *   The UX for both is the same: "you have no addresses to choose
 *   from." The submit page gates on `getCurrentUser()` to decide
 *   whether to prompt sign-in vs. prompt "add an address" — the
 *   address list itself does not need to carry that distinction.
 *
 *   Making the return type uniform (always an array) means the
 *   submit page never has to write `addresses ?? []` at the call
 *   site. Every caller can `.map()` immediately.
 *
 * ═════════════════════════════════════════════════════════════════════
 * DEFENSIVE PAYLOAD UNWRAP — SAME PATTERN AS `lib/catalog.ts`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The API's list endpoints have historically wrapped their arrays
 *   under varying keys — `{ addresses: [...] }`, `{ items: [...] }`,
 *   or a raw array, depending on the module. `lib/catalog.ts`
 *   documented this pattern and shipped `extractItems<T>` as a
 *   defensive unwrap; `lib/cart.ts` shipped `unwrapCart` for the
 *   same reason (which revealed the `{ cart: {...} }` nesting bug
 *   that had been silently dropping the count).
 *
 *   `extractAddresses()` below is the address-module equivalent.
 *   It tries known wrapper keys, falls back to a raw array, and logs
 *   a warning if the shape is unrecognised. The warning is the
 *   diagnostic signal — it means the API contract drifted and the
 *   fix belongs in shared-types, not in more client-side guessing.
 *
 *   When the API eventually standardises on a single envelope shape,
 *   this extractor and its catalog/cart siblings can be collapsed
 *   into a shared `unwrapList()` helper in `lib/api.ts`. Until then,
 *   per-module extractors keep the fix local.
 */

import type { Address } from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from './api';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * API path for the current user's saved addresses.
 */
const ADDRESSES_PATH = '/addresses';

/**
 * Common key names under which a list endpoint's payload may carry
 * its array. Tried in order. Same key set as `lib/catalog.ts`'s
 * `LIST_ARRAY_KEYS`, plus `addresses` which is the entity-named key
 * this endpoint is most likely to use.
 */
const LIST_ARRAY_KEYS = [
  'addresses',
  'items',
  'data',
  'list',
  'records',
  'results',
] as const;

// ─────────────────────────────────────────────────────────────────────────────
// Module-private helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Extract an array of `Address` objects from an API list response.
 *
 * Handles four shapes:
 *   1. Raw array                              → return it
 *   2. `{ addresses: [...] }`                 → return addresses
 *   3. `{ items | data | list | ...: [...] }` → return the array
 *   4. Anything else                          → warn + return `[]`
 *
 * Returns `[]` (rather than throwing) on an unrecognised shape so the
 * submit page renders its empty state instead of crashing. The
 * `console.warn` is the diagnostic — see the file header "DEFENSIVE
 * PAYLOAD UNWRAP".
 */
function extractAddresses(payload: unknown): readonly Address[] {
  // Shape 1: raw array.
  if (Array.isArray(payload)) {
    return payload as readonly Address[];
  }

  // Shapes 2–3: an object with the array under a known key.
  if (payload !== null && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const key of LIST_ARRAY_KEYS) {
      const value = obj[key];
      if (Array.isArray(value)) {
        return value as readonly Address[];
      }
    }
  }

  // Shape 4: unrecognised. Log the first 300 chars and return empty.
  // eslint-disable-next-line no-console
  console.warn(
    '[address] Unexpected list payload shape. ' +
      `First 300 chars: ${JSON.stringify(payload).slice(0, 300)}`,
  );
  return [];
}

// ─────────────────────────────────────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch the current user's saved addresses.
 *
 * Returns an empty array when:
 *   - The visitor is signed out (401).
 *   - The API endpoint is missing or returns 404 (defensive — the
 *     route should exist, but an empty list is the correct fallback
 *     if it doesn't).
 *   - The response payload has an unrecognised shape (warned, then
 *     coerced to `[]`).
 *
 * Throws `ApiError` for any other failure — 500, timeout, malformed
 * envelope. A broken address endpoint is a real problem; an empty
 * address list is not.
 *
 * NOT wrapped in `React.cache()` — see the file header.
 */
export async function fetchAddresses(): Promise<readonly Address[]> {
  try {
    const payload = await authedApiFetch<unknown>(ADDRESSES_PATH);
    return extractAddresses(payload);
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.status === 401 || err.status === 404)
    ) {
      return [];
    }
    throw err;
  }
}