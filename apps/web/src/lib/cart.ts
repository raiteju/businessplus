/**
 * @businessplus/web — cart read fetchers
 *
 * Server-Component-safe read fetchers for the cart module. Parallel
 * to `lib/catalog.ts`: this file is the single boundary between the
 * Web app and the authenticated cart read endpoint. Components
 * import from here; they never call `authedApiFetch` for `/cart`
 * directly.
 *
 * ═════════════════════════════════════════════════════════════════════
 * NESTED PAYLOAD UNWRAP — THE BUG THIS FILE FIXES
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The API's `GET /cart` endpoint returns its Cart payload wrapped
 *   in a `cart` key BEFORE the success envelope wraps it again:
 *
 *     HTTP body:   { success: true,
 *                    data:    { cart: { id, userId, cityId,
 *                                       totalItemCount, groups } },
 *                    message: "..." }
 *
 *   `apiFetch<Cart>` unwraps the OUTER envelope and returns `data` —
 *   which is `{ cart: {...} }`, NOT the Cart object. Reading
 *   `data.totalItemCount` finds `undefined` (the field lives one
 *   level deeper), and `undefined ?? 0` silently coerces the header
 *   badge to 0.
 *
 *   This is the same class of bug as Phase 14 Slice 1's nested
 *   response (`data.tokens.accessToken`, §27 lesson #133). The fix
 *   is the same shape: read the response defensively, unwrap the
 *   nested key when present, and fall back to the direct shape if
 *   the API ever drops the wrapper.
 *
 *   `unwrapCart()` below performs the unwrap. It handles three shapes:
 *     1. `{ cart: Cart }`   — the current API response (unwrap)
 *     2. `Cart`             — the contract shape (pass through)
 *     3. anything else      — logged + treated as a miss (null)
 *
 *   When the API controller is fixed to return the Cart at the top
 *   level (matching the shared-types contract), shape 1 stops
 *   occurring and shape 2 takes over — this file needs no change.
 *
 * ═════════════════════════════════════════════════════════════════════
 * NO `React.cache()`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   An earlier revision wrapped both fetchers in `React.cache()`. In
 *   Next.js 16, the memo survives across the `router.refresh()` boundary
 *   and serves stale `null` from the pre-add render. Cart data changes
 *   mid-session by design; it must NOT be memoized at the fetch layer.
 *
 *   Cost of removing the memo:
 *     - Initial page load: zero (the layout is the only caller).
 *     - After a mutation: one API call — which is exactly what makes
 *       the badge update.
 *
 * ═════════════════════════════════════════════════════════════════════
 * RETURN TYPE — `Cart | null`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   A cart can be absent for three non-error reasons:
 *     1. Visitor is signed out (401).
 *     2. Signed in but never added an item (404 — cart is created
 *        lazily on first add).
 *     3. Cleared and reaped.
 *
 *   Any other failure — 500, timeout, malformed envelope — throws.
 *
 * ═════════════════════════════════════════════════════════════════════
 * NO CACHING, NO TAGS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `api.ts` defaults to `cache: 'no-store'`. Cart data is per-user
 *   and must never be served across users. No `next.tags` — tag
 *   revalidation is for shared resources, and a cart is not shared.
 */

import type { Cart } from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from './api';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * API path for the current user's cart.
 */
const CART_PATH = '/cart';

// ─────────────────────────────────────────────────────────────────────────────
// Module-private helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Unwrap a `GET /cart` response into a `Cart` object, handling both
 * the current API's nested shape and the shared-types contract's
 * flat shape. See "NESTED PAYLOAD UNWRAP" in the file header.
 *
 * Returns `null` if the payload is unrecognisable — the caller
 * treats that identically to a 404 (no cart). Logging the shape
 * makes the failure diagnosable rather than silent.
 */
function unwrapCart(payload: unknown): Cart | null {
  if (payload === null || typeof payload !== 'object') {
    return null;
  }

  // Shape 1: `{ cart: Cart }` — the current API response.
  if (
    'cart' in payload &&
    (payload as { cart: unknown }).cart !== null &&
    typeof (payload as { cart: unknown }).cart === 'object'
  ) {
    return (payload as { cart: Cart }).cart;
  }

  // Shape 2: `Cart` directly — the contract shape. Detected by the
  // presence of `totalItemCount`, which is on every Cart and on
  // nothing else the API returns at this endpoint.
  if ('totalItemCount' in payload) {
    return payload as Cart;
  }

  // Shape 3: unrecognised. Log and treat as miss.
  // eslint-disable-next-line no-console
  console.warn(
    '[cart] Unexpected GET /cart payload shape. ' +
      `First 300 chars: ${JSON.stringify(payload).slice(0, 300)}`,
  );
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Reads
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch the current user's cart.
 *
 * Returns the `Cart` when the user is signed in and has at least one
 * item; `null` when signed out (401), when no cart exists yet (404),
 * or when the response shape is unrecognised.
 *
 * Throws `ApiError` for any other failure — 500, timeout, malformed
 * envelope. A broken cart endpoint is a real problem; an empty or
 * missing cart is not.
 *
 * NOT wrapped in `React.cache()` — see the file header.
 */
export async function fetchCart(): Promise<Cart | null> {
  try {
    const payload = await authedApiFetch<unknown>(CART_PATH);
    return unwrapCart(payload);
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.status === 401 || err.status === 404)
    ) {
      return null;
    }
    throw err;
  }
}

/**
 * The number of items in the current user's cart. Returns `0` when
 * the cart is absent (signed out, missing, or unrecognised payload).
 *
 * NOT wrapped in `React.cache()` — same reason as `fetchCart()`.
 */
export async function getCartItemCount(): Promise<number> {
  const cart = await fetchCart();
  return cart?.totalItemCount ?? 0;
}