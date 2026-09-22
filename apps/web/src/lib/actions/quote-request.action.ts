/**
 * @businessplus/web — quote request Server Actions
 *
 * The submit action for the quote-request module. Takes the customer's
 * chosen address (plus an optional note) and POSTs to
 * `POST /quote-requests`, which snapshots the cart, creates the
 * durable QuoteRequest document, and CLEARS THE CART server-side.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WHY SERVER ACTIONS, NOT ROUTE HANDLERS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Same rationale as `lib/actions/cart.action.ts`: Server Actions are
 *   the API for authenticated writes originated from our own Client
 *   Components (§22, §26). Route Handlers are reserved for external
 *   clients (mobile, webhooks, partner integrations).
 *
 * ═════════════════════════════════════════════════════════════════════
 * RETURN TYPE — DISCRIMINATED UNION, NOT THROW
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Server Actions that throw produce opaque error overlays in dev and
 *   generic 500s in production. Both hide the actual failure — an
 *   "address is in a different city than your cart" message, a
 *   moderation-blocked note — behind a wall the Client Component
 *   cannot see through.
 *
 *   Every branch returns a discriminated union instead:
 *
 *     { success: true;  quoteRequestId; refNumber;
 *       acceptedItemCount; matchedProviderCount;
 *       warnings }                                       ← happy path
 *
 *     { success: false; code; message; errors? }         ← failure
 *
 *   The Client Component branches on `success`. When `false`, it can
 *   inspect `code` to make a UX decision (e.g. redirect to address
 *   management if the code is `ADDRESS_NOT_FOUND`), or fall back to
 *   rendering `message` in a toast. `errors` carries field-level
 *   validation entries from the API's 422 body.
 *
 *   `code` is `ApiError.code` — the stable machine-readable string.
 *   Never branch on `message`; it's human-readable and may change.
 *
 * ═════════════════════════════════════════════════════════════════════
 * WARNINGS — PRESENT EVEN ON SUCCESS
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The API may accept a submission but emit warnings:
 *
 *     - A required field on one item was missing (the item is still
 *       accepted; the warning informs the customer).
 *     - The customer's note contained contact info that was redacted
 *       by the anti-bypass moderation pipeline.
 *     - An attachment failed validation.
 *
 *   These are `CreateQuoteRequestResult.warnings` — an array of
 *   `QuoteRequestWarning` — and they are returned in the SUCCESS
 *   branch. The Client Component renders them on the destination
 *   page ("Posted successfully, but please note: …").
 *
 *   Warnings are NOT the same as failures. A customer whose note was
 *   redacted still has a live quote request; showing them an error
 *   screen for that would be misleading and would encourage them to
 *   resubmit.
 *
 * ═════════════════════════════════════════════════════════════════════
 * CART CLEARING — SERVER-SIDE, NOT HERE
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Per `shared-types/src/cart.ts`: "It's created lazily the first
 *   time the user adds an item and persists until quote-request
 *   submission clears it." The API's `POST /quote-requests` handler
 *   atomically snapshots the cart into the new QuoteRequest and
 *   clears the cart's items in the same transaction. Our action does
 *   NOT call `clearCart` separately — doing so would create a window
 *   where a failed submission could lose the customer's cart.
 *
 *   The revalidation below is what makes the header badge update from
 *   its current count to 0 without a page reload.
 *
 * ═════════════════════════════════════════════════════════════════════
 * REVALIDATION — `revalidatePath('/', 'layout')`
 * ═════════════════════════════════════════════════════════════════════
 *
 *   On success, the entire layout tree must re-render:
 *
 *     1. The header cart badge — it reads `getCartItemCount()` on
 *        every render, and the cart is now empty.
 *     2. The `/cart` page — it now shows the empty state.
 *     3. Both `(homepage)` and `(standard)` route groups are under
 *        the root layout, so `'/', 'layout'` covers both.
 *
 *   This is the same aggressive revalidation pattern used by
 *   `addToCart`, `removeCartItem`, and `clearCart` in
 *   `lib/actions/cart.action.ts`. Consistency here is deliberate —
 *   every cart-mutating action invalidates the same scope.
 *
 * ═════════════════════════════════════════════════════════════════════
 * NO REDIRECT FROM THE ACTION
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The natural instinct is to `redirect('/dashboard/...')` from the
 *   Server Action on success. We do NOT do this, for two reasons:
 *
 *     1. The `NEXT_REDIRECT` error that `redirect()` throws is
 *        intercepted by the caller's try/catch unless the caller
 *        re-throws it. We hit this exact bug on `setCity` (see
 *        `CityPickerModal.tsx` "NEXT_REDIRECT — WHY THE CATCH BLOCK
 *        RE-THROWS"). Rather than require every future caller to know
 *        the re-throw dance, we return success and let the Client
 *        Component navigate — the standard pattern for form
 *        submissions where the destination is a policy decision.
 *
 *     2. Where to navigate is a UI decision, not a business-logic
 *        decision. If the API someday returns warnings we want to
 *        display on a dedicated confirmation screen, the Client
 *        Component is the right place to decide the destination —
 *        not a hardcoded URL baked into the action.
 *
 *   The Client Component performs `router.refresh()` (to apply the
 *   revalidation) and `router.push(...)` (to navigate) after a
 *   successful result. Both are the caller's responsibility.
 *
 * ═════════════════════════════════════════════════════════════════════
 * TODO — PREFERRED DATE TOGGLE (SLICE A.2)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   The submit page will eventually offer a date toggle — "Flexible"
 *   (default) vs. "Preferred date" (reveals a date picker). Adding it
 *   requires three coordinated changes:
 *
 *     1. Extend `CreateQuoteRequestInput` in shared-types with
 *        `readonly preferredDate?: string;` (ISO 8601, `YYYY-MM-DD`).
 *     2. Extend the API's `QuoteRequest` model + service to persist
 *        and return the field.
 *     3. Extend `QuoteRequest` in shared-types with
 *        `readonly preferredDate: string | null;`.
 *
 *   Until then, `CreateQuoteRequestInput` carries only `addressId` and
 *   `customerNote`. A customer who needs a specific date can describe
 *   it in the note — providers will read it. Not ideal, but the
 *   correct minimum until the field exists end-to-end.
 *
 *   Slice A.1 (this file) deliberately ships without the toggle so the
 *   base submit flow can be verified in isolation. The date is a
 *   follow-up addition, not a blocker.
 */

'use server';

import { revalidatePath } from 'next/cache';

import type {
  CreateQuoteRequestInput,
  CreateQuoteRequestResult,
  QuoteRequestWarning,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// ─────────────────────────────────────────────────────────────────────────────
// Module-private constants
// ─────────────────────────────────────────────────────────────────────────────

/**
 * API path for creating a quote request.
 */
const QUOTE_REQUESTS_PATH = '/quote-requests';

// ─────────────────────────────────────────────────────────────────────────────
// Module-private result types
//
// NOT exported. §26 rule for `'use server'` files: types cannot be
// exported — callers use `Awaited<ReturnType<typeof submitQuoteRequest>>`.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Success branch. Carries the created request's identity plus any
 * warnings the API emitted during validation. See the file header
 * "WARNINGS — PRESENT EVEN ON SUCCESS" for why warnings live here and
 * not in a failure branch.
 */
type SubmitQuoteRequestSuccess = {
  readonly success: true;
  readonly quoteRequestId: string;
  readonly refNumber: string;
  readonly acceptedItemCount: number;
  readonly matchedProviderCount: number;
  readonly warnings: readonly QuoteRequestWarning[];
};

/**
 * Failure branch. `code` is the stable machine-readable identifier;
 * `message` is human-readable; `errors` carries field-level validation
 * entries when the API returned a 422.
 */
type SubmitQuoteRequestFailure = {
  readonly success: false;
  readonly code: string;
  readonly message: string;
  readonly errors?: readonly string[];
};

type SubmitQuoteRequestResult =
  | SubmitQuoteRequestSuccess
  | SubmitQuoteRequestFailure;

// ─────────────────────────────────────────────────────────────────────────────
// Module-private helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Convert a thrown value into the failure half of the result union.
 *
 * Same shape as `toFailure` in `lib/actions/cart.action.ts` — kept
 * per-file rather than extracted because it's four lines and the two
 * files may diverge if either grows a code-specific branch. When a
 * third `'use server'` file needs it, extract to
 * `lib/actions/_shared.ts`.
 */
function toFailure(err: unknown): SubmitQuoteRequestFailure {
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
// Submit
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Submit the customer's cart as a quote request.
 *
 * The API side effects (per `shared-types/src/quote-request.ts`):
 *   - Snapshots the cart's items into a new QuoteRequest document.
 *   - Generates a `refNumber` (`REF-JB#####`).
 *   - Clears the cart's items in the same transaction.
 *   - Kicks off provider matching for each item (async via the worker).
 *
 * On success, this action revalidates the layout tree so the header
 * cart badge and the `/cart` empty state reflect the cleared cart.
 *
 * The caller (a Client Component) should:
 *   - Call `router.refresh()` to apply the revalidation.
 *   - Call `router.push('/dashboard')` (or whichever destination) to
 *     navigate the customer forward.
 *
 * See the file header "NO REDIRECT FROM THE ACTION" for why the
 * navigation is the caller's responsibility, not this action's.
 *
 * @param input - `CreateQuoteRequestInput` — the customer's chosen
 *   address and an optional note. Everything else (items, city,
 *   totals) is derived server-side from the authenticated user's cart.
 *
 * @returns A discriminated union. `success: true` with the request's
 *   identity and warnings; `success: false` with a stable `code` and
 *   human-readable `message`.
 */
export async function submitQuoteRequest(
  input: CreateQuoteRequestInput,
): Promise<SubmitQuoteRequestResult> {
  try {
    const result = await authedApiFetch<CreateQuoteRequestResult>(
      QUOTE_REQUESTS_PATH,
      {
        method: 'POST',
        body: input,
      },
    );

    // The API has already cleared the cart inside the same
    // transaction. Revalidate the layout tree so the header badge
    // and the /cart page reflect the empty state on the next render.
    revalidatePath('/', 'layout');

    return {
      success: true,
      quoteRequestId: result.quoteRequestId,
      refNumber: result.refNumber,
      acceptedItemCount: result.acceptedItemCount,
      matchedProviderCount: result.matchedProviderCount,
      warnings: result.warnings,
    };
  } catch (err) {
    return toFailure(err);
  }
}