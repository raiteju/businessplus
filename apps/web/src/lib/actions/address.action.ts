/**
 * @businessplus/web — address Server Actions
 *
 * The authenticated write path for the address module. Exposes two
 * actions:
 *
 *   1. `createAddress` — called from the inline "Add a new address"
 *      form on the submit-quote-request page.
 *   2. `deleteAddress` — called from the inline × on each saved
 *      address row on the same page.
 *
 * A future slice will add `updateAddress` and `setDefaultAddress` if
 * an "edit" affordance becomes necessary. For now, customers manage
 * their addresses where they use them: on the submit page.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY SERVER ACTIONS, NOT ROUTE HANDLERS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Same rationale as `cart.action.ts` and `quote-request.action.ts`:
 *   Server Actions are the API for authenticated writes originated
 *   from our own Client Components (§22, §26). Route Handlers are
 *   reserved for external clients (mobile, webhooks, partner
 *   integrations).
 *
 * ═════════════════════════════════════════════════════════════════════
 * RETURN TYPES — DISCRIMINATED UNION, NOT THROW
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Same shape as every other Server Action in this codebase:
 *
 *     { success: true;  address }             ← createAddress only
 *     { success: true  }                       ← deleteAddress only
 *     { success: false; code; message; errors? } ← both
 *
 *   The Client Component branches on `success`. On failure it can
 *   inspect `code` to make a UX decision — e.g. render a
 *   `VALIDATION_ERROR` inline next to the offending field, or a
 *   general message for `HTTP_500`. `errors` carries field-level
 *   strings from the API's 422 body.
 *
 *   `createAddress` returns the full `Address` on success (not just
 *   the id) so the caller can prepend it to its local list and
 *   immediately select it — no second round-trip to fetch the address
 *   the API just created. Same reasoning as `addToCart` returning the
 *   updated `Cart`.
 *
 *   `deleteAddress` returns nothing on success. There is no partial
 *   state to communicate — the address is gone. The caller removes it
 *   from its local list and, if it was the selected one, clears the
 *   selection (the `useEffect` in the Client Component then picks the
 *   next default).
 *
 * ═════════════════════════════════════════════════════════════════════
 * GEOCODING — CURRENT STATE AND FUTURE CHANGE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Per `packages/shared-types/src/geo.ts`:
 *
 *     "geoPoint is intentionally absent. The client does not send
 *      coordinates — the server geocodes the address string."
 *
 *   The API currently accepts `cityId` from the client (see
 *   `AddressInput`'s shape) and stores the address with
 *   `geocoded: false`, pending a geocoding service integration.
 *   Matching algorithms do not consult `geocoded` today, so the
 *   deferred state has no functional impact.
 *
 *   When server-side geocoding lands:
 *     - The API route will ignore the client-supplied `cityId`,
 *       geocode the address string, and set `cityId` + `geoPoint`
 *       from the result.
 *     - If the geocoded city does not match the cart's city, the API
 *       will reject with a specific code
 *       (`ADDRESS_OUTSIDE_CART_CITY`) — the caller surfaces this as
 *       a form error telling the customer the address needs to be
 *       in the cart's city.
 *     - THIS FILE'S INTERFACE DOES NOT CHANGE. The `AddressInput`
 *       shape and the discriminated-union returns stay identical.
 *
 * ═════════════════════════════════════════════════════════════════════
 * DEFAULT ADDRESS — WHAT HAPPENS WHEN THE DEFAULT IS DELETED
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Per `geo.ts`, exactly one address per user can be marked
 *   `isDefault: true`. If a customer deletes their default address,
 *   someone needs to promote another one — but that decision belongs
 *   to the API, not this action.
 *
 *   The API's delete handler is expected to promote another address
 *   to default when the deleted one was the default (or leave the
 *   user with no default if it was their last address). This file
 *   does NOT enforce that policy — it forwards the delete and lets
 *   the API own the invariant.
 *
 *   The Client Component's `useEffect` (see `SubmitQuoteRequest.tsx`)
 *   handles the visual side: after a delete, if the removed address
 *   was selected, it clears the selection and the effect picks the
 *   next default from whatever remains.
 *
 * ═════════════════════════════════════════════════════════════════════
 * REVALIDATION — `revalidatePath('/', 'layout')`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   On success, the entire layout tree is revalidated. Same pattern
 *   as the cart and quote-request mutations — every authenticated
 *   write invalidates the same scope. Both `(homepage)` and
 *   `(standard)` route groups nest under the root layout, so `'/'`
 *   with `'layout'` scope covers every consumer.
 *
 *   The Client Component also updates its own local list optimistically
 *   (removes the deleted address immediately) so the customer sees the
 *   change without waiting for the refresh round-trip.
 *
 * ═════════════════════════════════════════════════════════════════════
 * NO REDIRECT FROM EITHER ACTION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Same pattern as `submitQuoteRequest`. The caller decides what to
 *   do — prepend, remove, reselect, collapse the inline form. Neither
 *   action navigates.
 *
 *   A `redirect()` would force the `NEXT_REDIRECT` re-throw dance on
 *   every caller (see `CityPickerModal.tsx` for the bug this
 *   prevents), and would break the inline UX: the customer should
 *   stay on the submit page after adding or deleting an address.
 */

'use server';

import { revalidatePath } from 'next/cache';

import type { Address, AddressInput } from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// ─────────────────────────────────────────────────────────────────────────────
// Module-private constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * API path for the addresses collection. The same path serves GET
 * (list), POST (create), DELETE and PATCH (per-id) — the id segment
 * is appended where needed. Kept as a constant so `lib/address.ts`
 * and this file share the same string.
 */
const ADDRESSES_PATH = '/addresses';

// ─────────────────────────────────────────────────────────────────────────────
// Module-private result types
//
// NOT exported. §26 rule for `'use server'` files: types cannot be
// exported — callers use `Awaited<ReturnType<typeof actionName>>`.
// ─────────────────────────────────────────────────────────────────────────────

type CreateAddressResult =
  | { readonly success: true; readonly address: Address }
  | {
      readonly success: false;
      readonly code: string;
      readonly message: string;
      readonly errors?: readonly string[];
    };

/**
 * Result of `deleteAddress`. No payload on success — the address is
 * gone and there is no partial state to communicate.
 */
type DeleteAddressResult =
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
 * Convert a thrown value into the failure half of a result union.
 *
 * Same shape as `toFailure` in `cart.action.ts` and
 * `quote-request.action.ts`. Kept per-file rather than extracted —
 * four lines, three copies, will extract to `lib/actions/_shared.ts`
 * when a fourth action file needs it.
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
// Create
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Create a new saved address for the current user.
 *
 * Called from the inline "Add a new address" form on the
 * submit-quote-request page. On success, the caller prepends the
 * returned `Address` to its local list and selects it — no second
 * fetch.
 *
 * `AddressInput` (see `packages/shared-types/src/geo.ts`) carries:
 *   - `label?`           — "Home", "Office", optional
 *   - `streetAddress`    — required
 *   - `buildingName?`    — optional
 *   - `aptNo?`           — optional
 *   - `cityId`           — required, sent from the caller's cart
 *   - `isDefault?`       — optional
 *
 * The `cityId` is sourced by the caller from the cart's `cityId`.
 * See "GEOCODING — CURRENT STATE AND FUTURE CHANGE" in the file
 * header for how this evolves when server-side geocoding lands.
 *
 * @returns A discriminated union. `success: true` with the created
 *   `Address`; `success: false` with a stable `code` and
 *   human-readable `message`.
 */
export async function createAddress(
  input: AddressInput,
): Promise<CreateAddressResult> {
  try {
    const address = await authedApiFetch<Address>(ADDRESSES_PATH, {
      method: 'POST',
      body: input,
    });

    // Revalidate the layout tree so the new address appears on the
    // next render of every page that lists addresses.
    revalidatePath('/', 'layout');

    return { success: true, address };
  } catch (err) {
    return toFailure(err);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Delete
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Delete a saved address owned by the current user.
 *
 * Called from the inline × on each address row on the
 * submit-quote-request page. Ownership scoping is handled by the API
 * — a customer cannot delete an address belonging to another user,
 * and a request targeting someone else's address resolves as a 404
 * (not a 403), matching the codebase's ownership-violation discipline
 * (§26).
 *
 * On success, the caller removes the address from its local list. If
 * the removed address was the currently-selected one, the caller
 * clears its selection — the `useEffect` in the Client Component
 * then picks the next default from whatever remains (or nothing, if
 * that was the customer's last address).
 *
 * If the deleted address was the customer's default, the API is
 * responsible for promoting another one to default. This action does
 * not enforce that policy — see "DEFAULT ADDRESS" in the file header.
 *
 * @param id - The address's stable identifier. Will be URL-encoded
 *   before being interpolated into the path — an ObjectId string
 *   never contains characters that need encoding, but encoding
 *   defends against any future move to slug-based ids.
 *
 * @returns A discriminated union. `success: true` (no payload) on
 *   success; `success: false` with a stable `code` and
 *   human-readable `message` on failure.
 */
export async function deleteAddress(id: string): Promise<DeleteAddressResult> {
  try {
    await authedApiFetch<Record<string, never>>(
      `${ADDRESSES_PATH}/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    );

    // Revalidate the layout tree so any page listing addresses
    // reflects the removal on the next render.
    revalidatePath('/', 'layout');

    return { success: true };
  } catch (err) {
    return toFailure(err);
  }
}