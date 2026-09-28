/**
 * @businessplus/web -- quotation mutation Server Actions
 *
 * The four authenticated writes a customer can perform on a
 * quotation: view, best-value toggle, reject, accept. Every customer
 * action on a quotation routes through one of these -- a Client
 * Component never calls `authedApiFetch` directly (handoff section
 * 22: "Server Actions are the API for authenticated writes").
 *
 * Pattern-matched to `lib/actions/cart.action.ts`. Read that file's
 * header for the reasoning behind:
 *   - Server Actions vs. Route Handlers
 *   - Discriminated-union returns instead of throwing
 *   - `revalidatePath('/', 'layout')` on every success
 *
 * ---------------------------------------------------------------------
 * WHICH ACTIONS REVALIDATE, AND WHY ALL FOUR DO
 * ---------------------------------------------------------------------
 *
 *   All four mutate the quotation state machine, and three of them
 *   touch entities outside the quotation itself:
 *
 *     view      -- flips `status: submitted -> viewed`, stamps
 *                  `viewedAt`. The provider's dashboard sees this.
 *     bestValue -- flips `isBestValue`, no cascade.
 *     reject    -- flips `status: rejected`, stamps `rejectedAt`.
 *     accept    -- the big one: winner -> accepted, siblings ->
 *                  rejected, QR item -> awarded, QR status ->
 *                  awarded, LeadAssignments -> won/lost, LeadEvent
 *                  rows written. See smoke-quotation-customer.ts
 *                  "T5" for the full cascade.
 *
 *   Because of the accept cascade, a narrow revalidation would leave
 *   the dashboard's "Jobs Completed" KPI stale. The blanket
 *   `revalidatePath('/', 'layout')` matches cart.action.ts and is
 *   the safe default. A future tag-based revalidation is a
 *   performance optimisation, not a correctness fix.
 *
 * ---------------------------------------------------------------------
 * FAILURE CODES -- WHAT THE CLIENT BRANCHES ON
 * ---------------------------------------------------------------------
 *
 *   Every failure surfaces `code` from the API's `ApiError`. The
 *   codes the Client Component cares about for this slice:
 *
 *     QUOTATION_NOT_FOUND      -- 404. Someone else's quotation, or
 *                                 a deleted one. Client should
 *                                 remove the card from local state.
 *     ITEM_ALREADY_AWARDED     -- 409. Another quotation on this
 *                                 item was awarded first. Client
 *                                 should refresh the page and show
 *                                 "Another quotation was already
 *                                 accepted for this item."
 *     VALIDATION_ERROR         -- 422. Field errors in `errors[]`.
 *     UNKNOWN_ERROR            -- thrown non-ApiError. Generic toast.
 *
 *   Never branch on `message`; it is human-readable and drifts.
 *
 * ---------------------------------------------------------------------
 * RESPONSE PAYLOAD IS DELIBERATELY UNUSED
 * ---------------------------------------------------------------------
 *
 *   Each action returns the updated `QuotationCustomerRow` in the
 *   success branch but no call site reads it. State re-renders via
 *   the revalidated layout, not via the action's return value. The
 *   payload is included so a future optimistic-update slice can use
 *   it without a signature change; today it is a no-op.
 *
 *   The wire shape is typed as `QuotationCustomerRow` even though the
 *   API's service layer returns the fuller `Quotation`. The customer
 *   endpoint is contractually a projection; if the controller ever
 *   widens the response, this type is still a valid subset and no
 *   call site breaks.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No argument validation. The API validates. See the same
 *     reasoning in cart.action.ts ("no argument validation").
 *   - No optimistic cache priming. See cart.action.ts for the same
 *     reasoning -- the Server Action cannot know which React tree is
 *     consuming it.
 *   - No toast / UX feedback. The Client Component owns presentation.
 */

'use server';

import { revalidatePath } from 'next/cache';

import type { QuotationCustomerRow } from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Module-private constants
// -----------------------------------------------------------------------------

/**
 * Base path for the customer quotation surface. Each action appends
 * `/<id>/<verb>`. Declared once so a typo cannot silently diverge
 * between actions.
 */
const QUOTATIONS_PATH = '/quotations';

// -----------------------------------------------------------------------------
// Module-private result types
// -----------------------------------------------------------------------------
//
// NOT exported. Per the 'use server' rule (handoff section 20): only
// async functions may be exported from a 'use server' file. Callers
// use `Awaited<ReturnType<typeof actionName>>` when they need the
// exact type.

/**
 * Result of a quotation mutation that yields an updated quotation.
 * Used by all four actions in this file.
 */
type QuotationActionResult =
  | { readonly success: true; readonly quotation: QuotationCustomerRow }
  | {
      readonly success: false;
      readonly code: string;
      readonly message: string;
      readonly errors?: readonly string[];
    };

// -----------------------------------------------------------------------------
// Module-private helpers
// -----------------------------------------------------------------------------

/**
 * Convert any thrown value into the failure half of the result union.
 * Identical shape to `cart.action.ts`'s `toFailure` -- kept as a
 * local copy rather than extracted because two occurrences do not
 * justify a shared module, and the two files may diverge (e.g. cart
 * failures may gain cart-specific enrichment later).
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

// -----------------------------------------------------------------------------
// View
// -----------------------------------------------------------------------------

/**
 * Mark a quotation as viewed. Idempotent -- per
 * smoke-quotation-customer.ts T2, a repeat view does NOT refresh
 * `viewedAt`. Safe to call on every detail-page interaction.
 *
 * Empty body. The URL path is the entire instruction (matches the
 * API's design -- there is no `ViewQuotationInput` in shared-types).
 *
 * On success: revalidates `'/', 'layout'` and returns the updated
 * quotation. On failure: returns `{ success: false, code, message,
 * errors? }`.
 */
export async function viewQuotation(
  quotationId: string,
): Promise<QuotationActionResult> {
  try {
    const quotation = await authedApiFetch<QuotationCustomerRow>(
      `${QUOTATIONS_PATH}/${encodeURIComponent(quotationId)}/view`,
      { method: 'POST' },
    );

    revalidatePath('/', 'layout');
    return { success: true, quotation };
  } catch (err) {
    return toFailure(err);
  }
}

// -----------------------------------------------------------------------------
// Best-value toggle
// -----------------------------------------------------------------------------

/**
 * Set or clear the `isBestValue` flag on a quotation. Per
 * smoke-quotation-customer.ts T3, this is a two-way toggle -- the
 * body carries the target state, not an implicit flip. That design
 * makes the request idempotent and safe to retry: sending
 * `{ isBestValue: true }` twice produces the same end state.
 *
 * The body shape `{ isBestValue: boolean }` is inline -- shared-types
 * has no `ToggleBestValueInput` because the field list is one
 * primitive with no validation surface.
 *
 * On success: revalidates `'/', 'layout'` and returns the updated
 * quotation. On failure: returns `{ success: false, code, message,
 * errors? }`.
 */
export async function setQuotationBestValue(
  quotationId: string,
  isBestValue: boolean,
): Promise<QuotationActionResult> {
  try {
    const quotation = await authedApiFetch<QuotationCustomerRow>(
      `${QUOTATIONS_PATH}/${encodeURIComponent(quotationId)}/best-value`,
      {
        method: 'PATCH',
        body: { isBestValue },
      },
    );

    revalidatePath('/', 'layout');
    return { success: true, quotation };
  } catch (err) {
    return toFailure(err);
  }
}

// -----------------------------------------------------------------------------
// Reject
// -----------------------------------------------------------------------------

/**
 * Reject a single quotation. Does NOT cascade -- siblings are
 * untouched and the LeadAssignment stays at `quoted` (documented
 * Phase 9 behavior, see the smoke test file header "DOCUMENTED
 * BEHAVIOR"). The customer's dashboard will still show the item as
 * awaiting award until a different quotation is accepted.
 *
 * `reason` is optional and moderated by the API before storage.
 * Passing `undefined` omits the field from the body entirely rather
 * than sending `null` -- the API's Zod schema treats absent and null
 * differently, and absent is the semantically correct "no reason
 * given".
 *
 * On success: revalidates `'/', 'layout'` and returns the updated
 * quotation. On failure: returns `{ success: false, code, message,
 * errors? }`.
 */
export async function rejectQuotation(
  quotationId: string,
  reason?: string,
): Promise<QuotationActionResult> {
  try {
    const quotation = await authedApiFetch<QuotationCustomerRow>(
      `${QUOTATIONS_PATH}/${encodeURIComponent(quotationId)}/reject`,
      {
        method: 'POST',
        body: {
          ...(reason !== undefined && reason.trim().length > 0
            ? { reason: reason.trim() }
            : {}),
        },
      },
    );

    revalidatePath('/', 'layout');
    return { success: true, quotation };
  } catch (err) {
    return toFailure(err);
  }
}

// -----------------------------------------------------------------------------
// Accept
// -----------------------------------------------------------------------------

/**
 * Award this quotation for its item. The heavyweight action: per
 * smoke-quotation-customer.ts T5, this triggers a cascade that
 * touches the winner quotation, all in-flight sibling quotations,
 * the parent quote request's item and rolled-up status, the
 * LeadAssignments of every in-flight bidder, and writes LeadEvent
 * rows.
 *
 * Empty body. The URL path is the entire instruction (matches the
 * API's design -- `AcceptQuotationInput` in shared-types is
 * `Record<string, never>`).
 *
 * Idempotent per smoke test T6: calling this twice for the same
 * winner returns the same quotation with no re-cascade. Calling it
 * for a DIFFERENT quotation on an already-awarded item yields 409
 * `ITEM_ALREADY_AWARDED` (smoke test T8) -- the Client Component
 * should branch on that code and prompt the customer to refresh.
 *
 * On success: revalidates `'/', 'layout'` and returns the updated
 * quotation. On failure: returns `{ success: false, code, message,
 * errors? }`.
 */
export async function acceptQuotation(
  quotationId: string,
): Promise<QuotationActionResult> {
  try {
    const quotation = await authedApiFetch<QuotationCustomerRow>(
      `${QUOTATIONS_PATH}/${encodeURIComponent(quotationId)}/accept`,
      { method: 'POST' },
    );

    revalidatePath('/', 'layout');
    return { success: true, quotation };
  } catch (err) {
    return toFailure(err);
  }
}