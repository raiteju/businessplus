/**
 * @businessplus/web - quote request Server Actions
 *
 * Two actions on the quote-request module:
 *
 *   submitQuoteRequest(input)          POST /quote-requests
 *                                       cart -> durable request,
 *                                       cart cleared server-side
 *
 *   markItemComplete(qrId, itemId)     POST /quote-requests/:qrId/items/:itemId/complete
 *                                       mark one item's accepted
 *                                       quotation as delivered
 *
 * ---------------------------------------------------------------------
 * WHY SERVER ACTIONS, NOT ROUTE HANDLERS
 * ---------------------------------------------------------------------
 *
 *   Same rationale as `lib/actions/cart.action.ts`: Server Actions
 *   are the API for authenticated writes originated from our own
 *   Client Components. Route Handlers are reserved for external
 *   clients (mobile, webhooks, partner integrations).
 *
 * ---------------------------------------------------------------------
 * RETURN TYPE -- DISCRIMINATED UNION, NOT THROW
 * ---------------------------------------------------------------------
 *
 *   Server Actions that throw produce opaque error overlays in dev
 *   and generic 500s in production. Both hide the actual failure.
 *
 *   Every branch returns a discriminated union instead:
 *
 *     { success: true; ... }                    <- happy path
 *     { success: false; code; message; errors? } <- failure
 *
 *   The Client Component branches on `success`. When `false`, it can
 *   inspect `code` to make a UX decision, or fall back to rendering
 *   `message` in a toast. `errors` carries field-level validation
 *   entries from the API's 422 body.
 *
 *   `code` is `ApiError.code` -- the stable machine-readable string.
 *   Never branch on `message`; it is human-readable and may change.
 *
 *   The failure shape is shared across both actions
 *   (`ActionResultFailure`). The success shapes differ per action.
 *
 * ---------------------------------------------------------------------
 * WARNINGS -- PRESENT EVEN ON SUCCESS (submit only)
 * ---------------------------------------------------------------------
 *
 *   The API may accept a submission but emit warnings:
 *
 *     - A required field on one item was missing (the item is still
 *       accepted; the warning informs the customer).
 *     - The customer's note contained contact info that was redacted
 *       by the anti-bypass moderation pipeline.
 *     - An attachment failed validation.
 *
 *   These are returned in the SUCCESS branch. The Client Component
 *   renders them on the destination page ("Posted successfully, but
 *   please note: ...").
 *
 *   Warnings are NOT the same as failures. A customer whose note was
 *   redacted still has a live quote request; showing them an error
 *   screen for that would be misleading.
 *
 * ---------------------------------------------------------------------
 * CART CLEARING -- SERVER-SIDE, NOT HERE (submit only)
 * ---------------------------------------------------------------------
 *
 *   Per `shared-types/src/cart.ts`: "It's created lazily the first
 *   time the user adds an item and persists until quote-request
 *   submission clears it." The API's `POST /quote-requests` handler
 *   atomically snapshots the cart into the new QuoteRequest and
 *   clears the cart's items in the same transaction. Our action does
 *   NOT call `clearCart` separately -- doing so would create a window
 *   where a failed submission could lose the customer's cart.
 *
 * ---------------------------------------------------------------------
 * REVALIDATION -- `revalidatePath('/', 'layout')`
 * ---------------------------------------------------------------------
 *
 *   On success, the entire layout tree must re-render:
 *
 *     submit:
 *       1. The header cart badge -- cart is now empty.
 *       2. The /cart page -- now shows the empty state.
 *
 *     markItemComplete:
 *       1. The job detail page -- the item's status pill flips to
 *          completed, the review form's eligibility gate opens
 *          (item is now reviewable), and the "Mark complete" button
 *          disappears.
 *       2. Any dashboard summary reading item completion.
 *
 *   Both homepage and standard route groups are under the root
 *   layout, so `'/', 'layout'` covers both.
 *
 * ---------------------------------------------------------------------
 * NO REDIRECT FROM THE ACTIONS
 * ---------------------------------------------------------------------
 *
 *   The natural instinct is to `redirect(...)` from a Server Action
 *   on success. We do NOT do this, for two reasons:
 *
 *     1. The `NEXT_REDIRECT` error that `redirect()` throws is
 *        intercepted by the caller's try/catch unless the caller
 *        re-throws it. We hit this exact bug on `setCity` (see
 *        `CityPickerModal.tsx` "NEXT_REDIRECT -- WHY THE CATCH BLOCK
 *        RE-THROWS"). Rather than require every future caller to know
 *        the re-throw dance, we return success and let the Client
 *        Component navigate -- the standard pattern for form
 *        submissions where the destination is a policy decision.
 *
 *     2. Where to navigate is a UI decision, not a business-logic
 *        decision. The Client Component is the right place to decide.
 *
 *   The Client Component performs `router.refresh()` (to apply the
 *   revalidation) and, for submit only, `router.push(...)` to
 *   navigate. `markItemComplete` uses `router.refresh()` only --
 *   the customer stays on the job detail page and reviews the item
 *   from there.
 *
 * ---------------------------------------------------------------------
 * TODO -- PREFERRED DATE TOGGLE (SLICE A.2)
 * ---------------------------------------------------------------------
 *
 *   The submit page will eventually offer a date toggle -- "Flexible"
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
 *   Until then, `CreateQuoteRequestInput` carries only `addressId`
 *   and `customerNote`. A customer who needs a specific date can
 *   describe it in the note -- providers will read it.
 */

'use server';

import { revalidatePath } from 'next/cache';

import type {
  CreateQuoteRequestInput,
  CreateQuoteRequestResult,
  QuoteRequestWarning,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Module-private constants
// -----------------------------------------------------------------------------

/** API path for creating a quote request. */
const QUOTE_REQUESTS_PATH = '/quote-requests';

// -----------------------------------------------------------------------------
// Module-private result types
//
// NOT exported. 'use server' rule: types cannot be exported -- callers
// use `Awaited<ReturnType<typeof functionName>>`.
// -----------------------------------------------------------------------------

/**
 * Shared failure shape for both actions. `code` is the stable
 * machine-readable identifier; `message` is human-readable; `errors`
 * carries field-level validation entries when the API returned a 422.
 */
type ActionResultFailure = {
  readonly success: false;
  readonly code: string;
  readonly message: string;
  readonly errors?: readonly string[];
};

/**
 * Success branch of `submitQuoteRequest`. Carries the created
 * request's identity plus any warnings the API emitted during
 * validation.
 */
type SubmitQuoteRequestSuccess = {
  readonly success: true;
  readonly quoteRequestId: string;
  readonly refNumber: string;
  readonly acceptedItemCount: number;
  readonly matchedProviderCount: number;
  readonly warnings: readonly QuoteRequestWarning[];
};

type SubmitQuoteRequestResult =
  | SubmitQuoteRequestSuccess
  | ActionResultFailure;

/**
 * Success branch of `markItemComplete`.
 *
 * No payload beyond the success flag -- the caller does not need the
 * updated QuoteRequest shape (it refetches via `router.refresh()`).
 * Returning the whole request would require typing the API response
 * shape here, which is redundant.
 */
type MarkItemCompleteSuccess = {
  readonly success: true;
};

type MarkItemCompleteResult =
  | MarkItemCompleteSuccess
  | ActionResultFailure;

// -----------------------------------------------------------------------------
// Module-private helpers
// -----------------------------------------------------------------------------

/**
 * Convert a thrown value into the failure half of a result union.
 *
 * Shared by both actions. Four lines, kept module-private rather than
 * extracted to a `lib/actions/_shared.ts` -- extraction is correct
 * when a third 'use server' file needs the same helper.
 */
function toFailure(err: unknown): ActionResultFailure {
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

// -----------------------------------------------------------------------------
// Submit quote request
// -----------------------------------------------------------------------------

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
 * See the file header "NO REDIRECT FROM THE ACTIONS" for why the
 * navigation is the caller's responsibility, not this action's.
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

// -----------------------------------------------------------------------------
// Mark item complete
// -----------------------------------------------------------------------------

/**
 * Mark one item of a quote request as complete.
 *
 * The API side effects (per `shared-types/src/quote-request.ts` and
 * `quote-request.service.ts`):
 *   - Verifies the item belongs to a quote request owned by the caller
 *     (ownership violations yield 404, not 403).
 *   - Verifies the item has an accepted quotation (the "in flight"
 *     state). An item with no accepted quotation or an item already
 *     marked complete yields a 4xx with an explanatory message.
 *   - Flips the item's status to `completed`.
 *   - May emit a `job_completed` notification to the provider (via
 *     the notification queue -- asynchronous, not observed here).
 *
 * This action is what unlocks the customer's review submission for
 * the item. `POST /reviews` requires an accepted or completed item;
 * the review form is gated on the same condition client-side.
 *
 * The customer stays on the job detail page after a successful call
 * -- `router.refresh()` re-renders the page, the item's status pill
 * flips, the "Mark complete" button disappears, and the review form
 * (if eligible) appears in its place.
 *
 * @param quoteRequestId - the ObjectId of the parent quote request
 * @param itemId         - the ObjectId of the item within that request
 */
export async function markItemComplete(
  quoteRequestId: string,
  itemId: string,
): Promise<MarkItemCompleteResult> {
  const path =
    `${QUOTE_REQUESTS_PATH}/${encodeURIComponent(quoteRequestId)}` +
    `/items/${encodeURIComponent(itemId)}/complete`;

  try {
    // The API returns a 200 with an empty-ish payload; the caller
    // does not consume it. Type as `unknown` because we discard it.
    await authedApiFetch<unknown>(path, { method: 'POST' });

    revalidatePath('/', 'layout');

    return { success: true };
  } catch (err) {
    return toFailure(err);
  }
}