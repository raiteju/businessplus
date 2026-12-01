'use server';

/**
 * @businessplus/web — address Server Actions
 *
 * The authenticated write path for the address module. Exposes four
 * actions:
 *
 *   1. `createAddress` — called from the inline "Add a new address"
 *      form on the submit-quote-request page, and from the address
 *      book page's create form.
 *   2. `deleteAddress` — called from the inline x on each saved
 *      address row on the submit-quote page, and from the address
 *      book page's card delete action.
 *   3. `updateAddress` — called from the address edit form on the
 *      address book page.
 *   4. `setDefaultAddress` — called from the "Set as default"
 *      action on each address card.
 *
 * ─────────────────────────────────────────────────────────────────────
 * RETURN SHAPE
 * ─────────────────────────────────────────────────────────────────────
 *
 *   This module matches the RETURN SHAPE used across the codebase
 *   (see `quotation.action.ts`, `quote-request.action.ts`):
 *
 *     - Success: `{ success: true; ...payload }` — payload varies
 *       per action. `createAddress` carries the created `Address` so
 *       callers can prepend it into their local list without a
 *       follow-up fetch.
 *
 *     - Failure: `{ success: false; message: string; errors?: string[] }`
 *       — `message` is a human-readable summary; `errors` is an
 *       optional array of field-level messages (from the API's
 *       `errors` envelope field).
 *
 *   The field name is `message` (not `error`) because that matches
 *   the API's envelope contract — the Server Action translates the
 *   API's `message` into the ActionResult's `message` verbatim, so a
 *   caller that reads either layer sees the same string.
 *
 *   Non-ApiError failures are RE-THROWN so the error boundary can
 *   render the correct UI for infrastructure errors.
 */

import type { Address, AddressInput } from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

/**
 * Result shape for create. `address` is REQUIRED on success — the
 * submit-quote page prepends it into its local address list, so
 * omitting it would leave that page with a stale picker.
 */
export type CreateAddressResult =
  | { readonly success: true; readonly address: Address }
  | {
      readonly success: false;
      readonly message: string;
      readonly errors?: readonly string[];
    };

/**
 * Result shape for update / delete / setDefault. No payload on
 * success — the caller uses `router.refresh()` to sync.
 */
export type AddressActionResult =
  | { readonly success: true }
  | {
      readonly success: false;
      readonly message: string;
      readonly errors?: readonly string[];
    };

/**
 * Build the failure result from an ApiError. The API's `errors` array
 * is passed through if present (field-level validation messages).
 */
function failureResult(
  err: ApiError,
): { success: false; message: string; errors?: readonly string[] } {
  const withErrors = err as unknown as { errors?: readonly string[] };
  return {
    success: false,
    message: err.message,
    ...(Array.isArray(withErrors.errors) && withErrors.errors.length > 0
      ? { errors: withErrors.errors }
      : {}),
  };
}

// -----------------------------------------------------------------------------
// Create
// -----------------------------------------------------------------------------

/**
 * Create a new saved address.
 *
 * Returns the created `Address` so the caller can prepend it into a
 * local list (used by `SubmitQuoteRequest.tsx` to auto-select the new
 * address immediately after creation).
 *
 * The API may return the address either bare or wrapped in
 * `{ address: {...} }`. The defensive unwrap handles both shapes.
 */
export async function createAddress(
  input: AddressInput,
): Promise<CreateAddressResult> {
  try {
    const payload = await authedApiFetch<unknown>('/addresses', {
      method: 'POST',
      body: input,
    });

    // Defensive unwrap: { address: {...} } or bare address object.
    if (
      payload !== null &&
      typeof payload === 'object' &&
      'address' in payload &&
      (payload as { address: unknown }).address !== null &&
      typeof (payload as { address: unknown }).address === 'object'
    ) {
      return {
        success: true,
        address: (payload as { address: Address }).address,
      };
    }
    return { success: true, address: payload as Address };
  } catch (err) {
    if (err instanceof ApiError) {
      return failureResult(err);
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// Update
// -----------------------------------------------------------------------------

export async function updateAddress(
  id: string,
  input: Partial<AddressInput>,
): Promise<AddressActionResult> {
  try {
    await authedApiFetch(`/addresses/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: input,
    });
    return { success: true };
  } catch (err) {
    if (err instanceof ApiError) {
      return failureResult(err);
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// Delete
// -----------------------------------------------------------------------------

export async function deleteAddress(id: string): Promise<AddressActionResult> {
  try {
    await authedApiFetch(`/addresses/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    return { success: true };
  } catch (err) {
    if (err instanceof ApiError) {
      return failureResult(err);
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// Set Default
// -----------------------------------------------------------------------------

export async function setDefaultAddress(
  id: string,
): Promise<AddressActionResult> {
  try {
    await authedApiFetch(`/addresses/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { isDefault: true },
    });
    return { success: true };
  } catch (err) {
    if (err instanceof ApiError) {
      return failureResult(err);
    }
    throw err;
  }
}