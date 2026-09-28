'use server';

/**
 * @businessplus/web - review Server Actions
 *
 * Server Actions that mediate the Web app's review mutations. Five
 * actions today:
 *
 *   createReview(input)              POST   /reviews
 *   updateReview(reviewId, input)    PATCH  /reviews/:id
 *   deleteReview(reviewId)           DELETE /reviews/:id
 *   replyToReview(reviewId, body)    POST   /reviews/:id/reply
 *   flagReview(reviewId, input)      POST   /reviews/:id/flag
 *
 * The review-side actions (create, update, delete, flag) are
 * CUSTOMER or PROVIDER depending on the endpoint. The reply action is
 * PROVIDER-only. All five go through this file because they share the
 * same Review domain; the role gate is enforced at the API layer, and
 * the calling UI is already role-scoped.
 *
 * ---------------------------------------------------------------------
 * WHY SERVER ACTIONS, NOT CLIENT FETCHES
 * ---------------------------------------------------------------------
 *
 *   Every flow needs:
 *
 *     1. Access to the caller's session cookies (HttpOnly).
 *     2. A cache invalidation pass after the write.
 *     3. A structured result the caller can branch on.
 *
 *   Server Actions supply all three. Same posture as
 *   `notification.action.ts` and `quotation.action.ts`.
 *
 * ---------------------------------------------------------------------
 * FAILURE SHAPE -- MATCHES `notification.action.ts`
 * ---------------------------------------------------------------------
 *
 *   The failure branch is:
 *
 *     { success: false; error: string; code: string | null;
 *       errors?: readonly string[] }
 *
 *   The field is `error`, NOT `message`. `ReviewForm.tsx` and
 *   `ReviewReplyForm.tsx` read `result.error`; a previous revision of
 *   this file renamed the field to `message` and broke both -- reverted
 *   to match the codebase convention.
 *
 * ---------------------------------------------------------------------
 * REVALIDATION CONTRACT (handoff section 20)
 * ---------------------------------------------------------------------
 *
 *   Every Server Action that mutates state calls
 *   `revalidatePath('/', 'layout')` on success. The CALLER is
 *   responsible for the follow-up `router.refresh()` (or, for
 *   deleteReview, `router.push()` to navigate away).
 *
 * ---------------------------------------------------------------------
 * EDIT WINDOW (7 DAYS) -- ENFORCED BY THE API, NOT BY THIS FILE
 * ---------------------------------------------------------------------
 *
 *   The API's `updateReview` service enforces a rolling 7-day edit
 *   window anchored to `firstEditedAt ?? createdAt`. A call after
 *   the window throws `REVIEW_EDIT_WINDOW_EXPIRED` (422).
 *
 *   This file does NOT pre-check the window -- the server is the
 *   source of truth.
 *
 * ---------------------------------------------------------------------
 * DELETE IS SOFT -- status: 'removed'
 * ---------------------------------------------------------------------
 *
 *   The API sets `status: 'removed'`. After this succeeds, the review
 *   is 404 to any subsequent `getReview`. The caller should navigate
 *   AWAY from the detail page.
 *
 * ---------------------------------------------------------------------
 * FLAG IS A STATUS TRANSITION -- status: 'flagged'
 * ---------------------------------------------------------------------
 *
 *   Who can flag: the reviewed provider, or an admin. The API
 *   enforces this; the caller's UI is already role-scoped.
 *
 *   Preconditions the API enforces (and this action does NOT
 *   pre-check):
 *
 *     1. The review is currently `'published'`. Flagging a
 *        pending / flagged / rejected / removed review is a 422.
 *     2. `input.reason === 'other'` requires `input.note` to be a
 *        non-empty string. The route-layer Zod refine catches this
 *        first; the service re-checks.
 *
 *   On success, the review's status becomes `'flagged'`. It
 *   disappears from the provider's public review list (the public
 *   endpoint forces `status: 'published'`) and enters the admin
 *   moderation queue.
 *
 *   The caller should refresh in place -- the review is still
 *   readable by its owner (the provider), just no longer public.
 *   Refreshing re-renders the detail page with the new pill.
 *
 * ---------------------------------------------------------------------
 * 'USE SERVER' FILE CONSTRAINT - ASYNC FUNCTIONS ONLY
 * ---------------------------------------------------------------------
 *
 *   Next.js enforces that a file marked `'use server'` can ONLY
 *   export async functions. Result types and helpers are
 *   module-private.
 */

import { revalidatePath } from 'next/cache';

import type {
  CreateReviewInput,
  FlagReviewInput,
  Review,
  UpdateReviewInput,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from '../api';

// -----------------------------------------------------------------------------
// Result types
// -----------------------------------------------------------------------------

/**
 * Shared failure shape for all five actions.
 *
 * `error` is the human-readable message (convention: matches
 * `notification.action.ts`). `code` is the stable machine-readable
 * string; null when the failure was not an ApiError. `errors` is
 * present only on 422s with field-level validation entries.
 */
type ActionResultFailure = {
  readonly success: false;
  readonly error: string;
  readonly code: string | null;
  readonly errors?: readonly string[];
};

/** Success branch of `createReview`. */
type CreateReviewActionResult =
  | { readonly success: true; readonly review: Review }
  | ActionResultFailure;

/** Success branch of `updateReview`. */
type UpdateReviewActionResult =
  | { readonly success: true; readonly review: Review }
  | ActionResultFailure;

/** Success branch of `deleteReview`. */
type DeleteReviewActionResult =
  | { readonly success: true }
  | ActionResultFailure;

/** Success branch of `replyToReview`. */
type ReplyActionResult =
  | { readonly success: true; readonly review: Review }
  | ActionResultFailure;

/**
 * Success branch of `flagReview`.
 *
 * No payload -- the API returns 200 with `data: {}` via `sendEmpty`.
 * The review's new status (`flagged`) is observable via a subsequent
 * GET, which the caller triggers with `router.refresh()`.
 */
type FlagReviewActionResult =
  | { readonly success: true }
  | ActionResultFailure;

// -----------------------------------------------------------------------------
// Failure helper (shared by all five actions)
// -----------------------------------------------------------------------------

/**
 * Convert a thrown value into the failure half of a result union.
 */
function toFailure(err: unknown): ActionResultFailure {
  if (err instanceof ApiError) {
    return {
      success: false,
      error: err.message,
      code: err.code,
      ...(err.errors !== undefined ? { errors: err.errors } : {}),
    };
  }

  return {
    success: false,
    error:
      err instanceof Error
        ? err.message
        : 'Something went wrong. Please try again.',
    code: null,
  };
}

// -----------------------------------------------------------------------------
// createReview
// -----------------------------------------------------------------------------

/**
 * Create a customer's review of a completed job item.
 *
 * The API resolves providerId, serviceName, refNumber, and every
 * other denormalized field from the referenced quotationId.
 *
 * Service-side preconditions the caller cannot see:
 *
 *   1. The quotation exists and belongs to the caller.
 *   2. The quotation is in an accepted / completed state.
 *   3. The parent QR item is `'completed'` with a non-null
 *      `completedAt`.
 *   4. No existing review on this quotation.
 *
 * On success, invalidates the root layout. The caller typically
 * navigates to `/dashboard/reviews/{review.id}`.
 */
export async function createReview(
  input: CreateReviewInput,
): Promise<CreateReviewActionResult> {
  try {
    const review = await authedApiFetch<Review>('/reviews', {
      method: 'POST',
      body: input,
    });

    revalidatePath('/', 'layout');

    return { success: true, review };
  } catch (err) {
    return toFailure(err);
  }
}

// -----------------------------------------------------------------------------
// updateReview
// -----------------------------------------------------------------------------

/**
 * Update the customer's own review.
 *
 * The API enforces a rolling 7-day edit window. A call after the
 * window throws `REVIEW_EDIT_WINDOW_EXPIRED` (422).
 *
 * `input` fields are all optional. `body === ""` clears the text
 * (`null` in storage).
 */
export async function updateReview(
  reviewId: string,
  input: UpdateReviewInput,
): Promise<UpdateReviewActionResult> {
  try {
    const review = await authedApiFetch<Review>(
      `/reviews/${encodeURIComponent(reviewId)}`,
      {
        method: 'PATCH',
        body: input,
      },
    );

    revalidatePath('/', 'layout');

    return { success: true, review };
  } catch (err) {
    return toFailure(err);
  }
}

// -----------------------------------------------------------------------------
// deleteReview
// -----------------------------------------------------------------------------

/**
 * Soft-delete the customer's own review.
 *
 * The API sets `status: 'removed'`. The caller should navigate AWAY
 * from the detail page after success -- the review is 404 to any
 * subsequent `getReview`.
 */
export async function deleteReview(
  reviewId: string,
): Promise<DeleteReviewActionResult> {
  try {
    await authedApiFetch<unknown>(
      `/reviews/${encodeURIComponent(reviewId)}`,
      { method: 'DELETE' },
    );

    revalidatePath('/', 'layout');

    return { success: true };
  } catch (err) {
    return toFailure(err);
  }
}

// -----------------------------------------------------------------------------
// replyToReview
// -----------------------------------------------------------------------------

/**
 * Post the provider's reply to a review. Provider-only.
 *
 * The service enforces two invariants the UI cannot:
 *
 *   1. One reply per review.
 *   2. Cannot reply to a non-published review.
 */
export async function replyToReview(
  reviewId: string,
  body: string,
): Promise<ReplyActionResult> {
  try {
    const review = await authedApiFetch<Review>(
      `/reviews/${encodeURIComponent(reviewId)}/reply`,
      {
        method: 'POST',
        body: { body },
      },
    );

    revalidatePath('/', 'layout');

    return { success: true, review };
  } catch (err) {
    return toFailure(err);
  }
}

// -----------------------------------------------------------------------------
// flagReview
// -----------------------------------------------------------------------------

/**
 * Flag a published review for moderation. Provider-of-the-review or
 * admin at the API layer.
 *
 * The service enforces:
 *
 *   1. The review must exist and the caller must be its providerId
 *      (or an admin).
 *   2. The review must be `'published'`.
 *   3. `reason === 'other'` requires a non-empty `note`.
 *
 * On success, the review's status becomes `'flagged'`. It disappears
 * from the provider's public review list and enters the admin queue.
 *
 * The caller refreshes in place -- the detail page re-renders with
 * the new pill. Unlike `deleteReview`, the review is still readable
 * by the provider after flagging; there is no navigate-away step.
 */
export async function flagReview(
  reviewId: string,
  input: FlagReviewInput,
): Promise<FlagReviewActionResult> {
  try {
    await authedApiFetch<unknown>(
      `/reviews/${encodeURIComponent(reviewId)}/flag`,
      {
        method: 'POST',
        body: input,
      },
    );

    revalidatePath('/', 'layout');

    return { success: true };
  } catch (err) {
    return toFailure(err);
  }
}