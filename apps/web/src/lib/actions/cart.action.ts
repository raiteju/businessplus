/**
 * @businessplus/web — cart mutation Server Actions
 *
 * The four authenticated writes for the cart module: add, update,
 * remove, clear. Every write path in the Web app routes through one
 * of these four functions — a Client Component never calls
 * `authedApiFetch` directly (§22: "Server Actions are the API for
 * authenticated writes").
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY SERVER ACTIONS, NOT ROUTE HANDLERS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The file header of `lib/api.ts` says a future Client Component
 *   that mutates should call a Route Handler under `app/api/*`. That
 *   comment predates the convention locked in §22/§26 of the
 *   handoff:
 *
 *     "Server Actions are the API for authenticated writes. Route
 *      Handlers are for external clients."
 *
 *   That means:
 *     - Server Components / our own Client Components → Server Actions
 *     - External API consumers (mobile app, partner integrations) →
 *       Route Handlers with their own auth
 *
 *   The Web client uses Server Actions. `lib/actions/auth.action.ts`
 *   and `lib/actions/city.action.ts` already establish the pattern;
 *   this file extends it to the cart.
 *
 *   Route Handlers will appear under `app/api/*` only when the mobile
 *   app (Phase 15) needs cart endpoints, or when a webhook needs to
 *   POST into the cart domain. Neither is in scope today.
 *
 * ═════════════════════════════════════════════════════════════════════
 * RETURN TYPE — DISCRIMINATED UNION, NOT THROW
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Server Actions that throw produce an opaque "An unexpected error
 *   occurred" overlay in development and a generic 500 in production.
 *   Both hide the actual failure — an insufficient-stock message, a
 *   city-mismatch prompt — behind a wall the Client Component cannot
 *   see through.
 *
 *   Every action here returns a discriminated union instead:
 *
 *     { success: true;  cart: Cart }                          ← happy path
 *     { success: false; code: string; message: string;
 *       errors?: readonly string[] }                          ← failure
 *
 *   The Client Component branches on `success`. When `success` is
 *   `false`, it can inspect `code` to make a UX decision (e.g. the
 *   `CART_CITY_MISMATCH` case below) or fall back to rendering
 *   `message` in a toast. `errors` carries field-level validation
 *   messages from the API's 422 response, so a form can map them back
 *   to the right fields without re-parsing `message`.
 *
 *   `code` is `ApiError.code` — the stable, machine-readable string
 *   (`CART_CITY_MISMATCH`, `CART_ITEM_NOT_FOUND`, `VALIDATION_ERROR`,
 *   `HTTP_500`, …). Never branch on `message`; it is human-readable
 *   and may change.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CART_CITY_MISMATCH — WHY `code` MATTERS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   `cart.ts` in shared-types documents that a cart is city-scoped.
 *   If a user switches cities and tries to add a service from the new
 *   city, the API rejects the add with a mismatch error rather than
 *   silently re-scoping the existing cart.
 *
 *   The Client Component (the future `AddToQuoteButton`) is expected
 *   to branch on this specific code and show a two-button prompt:
 *   "Clear cart and start in {new city}" or "Keep existing cart". The
 *   Server Action surfaces the code; the Client Component owns the
 *   decision. That separation is the reason the failure shape carries
 *   `code` rather than just a message.
 *
 *   The exact literal for the code is the API's to define. The one
 *   the Client Component should check is `'CART_CITY_MISMATCH'` —
 *   this file does not enforce it because the API is the source of
 *   truth, and duplicating the constant on the Web side would create
 *   a second place for it to drift.
 *
 * ═════════════════════════════════════════════════════════════════════
 * REVALIDATION — `revalidatePath('/', 'layout')`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Every successful mutation calls:
 *
 *       revalidatePath('/', 'layout');
 *
 *   `'/', 'layout'` invalidates every layout and page in the app. That
 *   is deliberate and correct here:
 *
 *     1. The header is rendered by two different layouts —
 *        `(marketing)/(homepage)/layout.tsx` and
 *        `(marketing)/(standard)/layout.tsx`. Both display the cart
 *        badge via `getPrimaryAction(user, cartCount)`. A cart
 *        mutation needs both to re-render.
 *
 *     2. Every route is a descendant of the root layout. `'/', 'layout'`
 *        is the only path that covers all of them without listing each
 *        route group.
 *
 *     3. §27 #177 documents this exact pattern: `revalidatePath('/')`
 *        on a mutation re-runs middleware, which re-attaches the
 *        resolved-city headers. That is required — the cart page's
 *        `getResolvedCity()` must see the current cookie state on
 *        re-render.
 *
 *   This is intentionally aggressive. A cart mutation is not a
 *   hot-path operation (it happens on an explicit user click), so the
 *   revalidation cost is invisible. When the Cart API client is
 *   extended to include a lightweight `GET /cart/count` endpoint,
 *   this can be tightened to a tag-based revalidation — flagged as a
 *   future optimization, not needed today.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHAT THIS FILE DOES NOT DO
 * ═════════════════════════════════════════════════════════════════════
 *
 *   - No argument validation. The API validates. Server Actions are
 *     network-reachable (§27 #173), but the correct defense is the
 *     API's Zod schema, not a duplicate check that would drift from
 *     it. An empty `serviceId` produces a 422 from the API and comes
 *     back through the failure branch — same outcome, one source of
 *     truth.
 *
 *   - No attachment upload. Files upload to Cloudinary directly from
 *     the Client Component via a signed request (`cart.ts` file
 *     header: "Files are uploaded to Cloudinary directly by the
 *     client"). This file only ever receives the resulting public IDs.
 *
 *   - No optimistic cache priming. React 19's `useOptimistic` is
 *     available to the Client Component; priming the shared cache
 *     from the Server Action side is a footgun (the Server Action
 *     cannot know which React tree is consuming it). The Client
 *     Component owns its optimism; this file returns the truth.
 */

'use server';

import { revalidatePath } from 'next/cache';

import type { Cart, UpdateCartItemInput } from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// ─────────────────────────────────────────────────────────────────────────────
// Module-private constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Cart API paths. Declared once so the future read-side and this file
 * cannot drift on a URL — a typo here would surface as a silent 404,
 * which the read path already interprets as "empty cart" (see
 * `lib/cart.ts`). Catching it at the constant is cheaper than
 * debugging an empty badge.
 */
const CART_ITEMS_PATH = '/cart/items';
const CART_CLEAR_PATH = '/cart/clear';

// ─────────────────────────────────────────────────────────────────────────────
// Module-private result types
// ─────────────────────────────────────────────────────────────────────────────
//
// NOT exported. §26 rule for `'use server'` files: types cannot be
// exported — callers use `Awaited<ReturnType<typeof actionName>>`. The
// shapes are declared here so the four actions below produce a
// consistent, self-documenting return type without violating that
// constraint.

/**
 * Result of a cart mutation that yields an updated cart.
 * Used by `addToCart`, `updateCartItem`, `removeCartItem`.
 */
type CartActionResult =
  | { readonly success: true; readonly cart: Cart }
  | {
      readonly success: false;
      readonly code: string;
      readonly message: string;
      readonly errors?: readonly string[];
    };

/**
 * Result of `clearCart`. There is no cart resource to return — after
 * the clear, the cart is empty (or reaped). The client learns the new
 * state from the revalidated layout, not from this return value.
 * Matches the API's `sendEmpty` pattern (§26: "204 No Content is NOT
 * USED. 'Success but no resource' → 200 with `data: {}`").
 */
type ClearCartResult =
  | { readonly success: true }
  | {
      readonly success: false;
      readonly code: string;
      readonly message: string;
      readonly errors?: readonly string[];
    };

// ─────────────────────────────────────────────────────────────────────────────
// Module-private helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Convert any thrown value into the failure half of the result union.
 *
 * `ApiError` carries the useful fields — `code` (stable, machine-
 * readable), `message` (human), `errors` (field-level validation
 * entries from the API's 422 body). Pass them through verbatim.
 *
 * Anything else — a TypeError from a bug in this file, a network
 * stack that produced something other than `ApiError`, an abort —
 * gets a synthetic `UNKNOWN_ERROR` code. The message is preserved
 * when the thrown value is an `Error` (so a stack-adjacent string
 * reaches the developer console during dev); a generic fallback
 * otherwise so a thrown `undefined` doesn't reach the user as the
 * literal string "undefined".
 */
function toFailure(err: unknown): {
  readonly success: false;
  readonly code: string;
  readonly message: string;
  readonly errors?: readonly string[];
} {
  if (err instanceof ApiError) {
    return {
      success: false,
      code: err.code,
      message: err.message,
      ...(err.errors !== undefined ? { errors: err.errors } : {}),
    };
  }

  return {
    success: false,
    code: 'UNKNOWN_ERROR',
    message:
      err instanceof Error
        ? err.message
        : 'Something went wrong. Please try again.',
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Add to cart
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Add a service to the current user's cart.
 *
 * The `formData` map is validated against the service's live
 * `FormSchema` by the API at add time and again at quote-request
 * submission. This action forwards what the Client Component sent —
 * no client-side schema check, because the schema is on the Service
 * document, not in shared-types, and re-implementing the check here
 * would duplicate logic the API already owns.
 *
 * `attachmentPublicIds` is optional and omitted from the request body
 * entirely when empty — sending `[]` would be semantically different
 * (the API treats absent as "no change," present-and-empty as "clear
 * attachments"). See `UpdateCartItemInput` in shared-types for the
 * same distinction on the update path.
 *
 * On success: revalidates `'/', 'layout'` and returns the updated
 * cart. On failure: returns `{ success: false, code, message, errors? }`.
 */
export async function addToCart(
  serviceId: string,
  formData: Record<string, string | readonly string[]>,
  attachmentPublicIds?: readonly string[],
): Promise<CartActionResult> {
  try {
    const cart = await authedApiFetch<Cart>(CART_ITEMS_PATH, {
      method: 'POST',
      body: {
        serviceId,
        formData,
        ...(attachmentPublicIds !== undefined && attachmentPublicIds.length > 0
          ? { attachmentPublicIds }
          : {}),
      },
    });

    revalidatePath('/', 'layout');
    return { success: true, cart };
  } catch (err) {
    return toFailure(err);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Update cart item
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Update the answers (and/or attachments) on an existing cart item.
 *
 * Partial update: omitted fields in `patch` retain their current
 * values server-side. The `serviceId` is not updatable — changing the
 * service means removing the item and adding a new one, because the
 * form schemas differ and merging answers across schemas is not
 * well-defined (`cart.ts` in shared-types, `UpdateCartItemInput`).
 *
 * The `patch` argument mirrors `UpdateCartItemInput` from
 * shared-types, imported as a type so the shape cannot drift.
 *
 * On success: revalidates `'/', 'layout'` and returns the updated
 * cart. On failure: returns `{ success: false, code, message, errors? }`.
 */
export async function updateCartItem(
  itemId: string,
  patch: UpdateCartItemInput,
): Promise<CartActionResult> {
  try {
    const cart = await authedApiFetch<Cart>(
      `${CART_ITEMS_PATH}/${encodeURIComponent(itemId)}`,
      {
        method: 'PATCH',
        body: patch,
      },
    );

    revalidatePath('/', 'layout');
    return { success: true, cart };
  } catch (err) {
    return toFailure(err);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Remove cart item
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Remove a single line item from the current user's cart.
 *
 * The `itemId` is the cart-item's own `id` (not the `serviceId`) —
 * a customer can have two items for the same service, and this
 * address must be unambiguous. `cart.ts` in shared-types documents
 * the distinction ("Distinct from `service.serviceId`").
 *
 * No request body. The URL path is the entire instruction.
 *
 * On success: revalidates `'/', 'layout'` and returns the updated
 * cart. On failure: returns `{ success: false, code, message, errors? }`.
 */
export async function removeCartItem(itemId: string): Promise<CartActionResult> {
  try {
    const cart = await authedApiFetch<Cart>(
      `${CART_ITEMS_PATH}/${encodeURIComponent(itemId)}`,
      { method: 'DELETE' },
    );

    revalidatePath('/', 'layout');
    return { success: true, cart };
  } catch (err) {
    return toFailure(err);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Clear cart
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Remove every item from the current user's cart.
 *
 * Called explicitly by the user from the cart page ("Clear cart"
 * button). Also the resolution path for the `CART_CITY_MISMATCH`
 * branch when the user chooses "start fresh in the new city" — that
 * flow calls `clearCart()` first, then `addToCart()` for the service
 * in the new city.
 *
 * Returns no cart payload. After the clear, the cart is either empty
 * (still present) or reaped (deleted by the reaper — Phase 12). The
 * Client Component learns the new state from the revalidated layout,
 * not from this return value. The API uses `sendEmpty` — `data: {}`
 * — and `apiFetch` discards it.
 *
 * On success: revalidates `'/', 'layout'`. On failure: returns
 * `{ success: false, code, message, errors? }`.
 */
export async function clearCart(): Promise<ClearCartResult> {
  try {
    await authedApiFetch<Record<string, never>>(CART_CLEAR_PATH, {
      method: 'POST',
    });

    revalidatePath('/', 'layout');
    return { success: true };
  } catch (err) {
    return toFailure(err);
  }
}