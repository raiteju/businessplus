'use client';

/**
 * @businessplus/web -- provider review reply form
 *
 * Client Component that renders the textarea + submit button for a
 * provider's single reply to a review. Embedded in the review detail
 * page (`/provider/reviews/[id]`), which conditionally renders it
 * only when `review.hasProviderReply === false`.
 *
 * ---------------------------------------------------------------------
 * WHY A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Owns three pieces of state that cannot live on the server:
 *
 *     body       -- the textarea value
 *     isPending  -- disable controls while the Server Action runs
 *     error      -- surface an API error inline
 *
 *   The page above stays a Server Component; this form is the only
 *   client boundary in the tree. Same split as the lead detail page
 *   + its QuotationForm.
 *
 * ---------------------------------------------------------------------
 * WHY useState<boolean>, NOT useTransition
 * ---------------------------------------------------------------------
 *
 *   Handoff rule: forms use an explicit `useState<boolean>` pending
 *   flag rather than `useTransition`. The transition flag is
 *   `isPending` on a `startTransition` callback, which is fine for
 *   simple "kick off async, wait" flows, but for a form that needs
 *   to disable a submit button, disable the textarea, show a
 *   spinner, AND prevent double-submission, the explicit boolean is
 *   clearer about which control is affected when.
 *
 * ---------------------------------------------------------------------
 * ONE-SHOT LIFECYCLE
 * ---------------------------------------------------------------------
 *
 *   The API enforces "one reply per review". After a successful
 *   submit, `router.refresh()` re-executes the parent page, which
 *   flips `hasProviderReply` to true and renders the read-only
 *   ReplyCard instead of this form. The form is not required to
 *   handle the "already replied" state itself -- it just needs to
 *   get out of the way on success.
 *
 *   On failure, the form stays mounted and renders an error message.
 *   The user can edit and retry.
 *
 * ---------------------------------------------------------------------
 * CHARACTER LIMITS -- MATCH THE API
 * ---------------------------------------------------------------------
 *
 *   The route schema (see `review.routes.ts`) caps `body` at 2000
 *   characters. The `<textarea>` carries a matching `maxLength`, so
 *   a client cannot submit an oversized body. The server still
 *   validates -- client caps are a UX affordance, not a security
 *   boundary.
 *
 *   A minimum of 1 character is enforced by disabling the submit
 *   button when the trimmed value is empty. Whitespace-only input
 *   is treated as empty and cannot be submitted.
 *
 * ---------------------------------------------------------------------
 * DISMISSING THE ERROR
 * ---------------------------------------------------------------------
 *
 *   The error clears as soon as the user types again. A stuck error
 *   message after a correction is a common source of "why won't it
 *   submit?" confusion -- one event listener on the textarea clears
 *   it, no additional state machine.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FORM DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - Does NOT handle "already replied" -- the parent page does not
 *     render the form in that case.
 *   - Does NOT do optimistic updates -- the reply is not visible
 *     until `router.refresh()` completes. Kept deliberately simple;
 *     the refresh is fast, and an optimistic state would need to
 *     survive a race with the parent's Server Component re-render.
 *   - Does NOT auto-focus the textarea. The page above has a
 *     breadcrumb and rating card between the top of the viewport
 *     and the form; jumping the scroll position on mount is worse
 *     than making the user click once.
 */

import { useCallback, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

import { replyToReview } from '../../lib/actions/review.action';

import styles from './ReviewReplyForm.module.css';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Server-side cap. Mirrors `createReviewReplyBodySchema` in
 * `review.routes.ts`. The textarea's `maxLength` enforces it
 * client-side; the server enforces it again.
 */
const MAX_LENGTH = 2000;

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface ReviewReplyFormProps {
  /**
   * The review this reply belongs to. Passed from the parent Server
   * Component, which has already fetched the review and confirmed
   * `hasProviderReply === false`.
   */
  readonly reviewId: string;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function ReviewReplyForm({ reviewId }: ReviewReplyFormProps) {
  const router = useRouter();

  const [body, setBody] = useState('');
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = body.trim();
  const isEmpty = trimmed.length === 0;
  const isOverLimit = body.length > MAX_LENGTH;

  const handleChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      setBody(event.target.value);
      // Clear the error on the next keystroke -- see file header
      // "DISMISSING THE ERROR".
      if (error !== null) {
        setError(null);
      }
    },
    [error],
  );

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault();

      if (isPending || isEmpty || isOverLimit) {
        return;
      }

      setIsPending(true);
      setError(null);

      try {
        const result = await replyToReview(reviewId, trimmed);

        if (!result.success) {
          setError(result.error);
          setIsPending(false);
          return;
        }

        // Success: the Server Action revalidated the root layout.
        // Refresh so the parent page re-executes and renders the
        // read-only ReplyCard instead of this form. `router.refresh()`
        // is the required caller-side half of the revalidation
        // contract (see the action's file header).
        router.refresh();

        // Do NOT clear `isPending` on the success path -- the page
        // is about to unmount this form via the refresh, and
        // flipping the flag back would momentarily re-enable a
        // submit button on a form that is on its way out. Leave it
        // true; the component will unmount.
      } catch (err) {
        // The action only throws on non-ApiError failures (network,
        // 500). Report a generic message -- the caller has no way
        // to recover from an unexpected failure beyond retrying.
        // eslint-disable-next-line no-console
        console.error('[ReviewReplyForm] Unexpected error:', err);
        setError('Something went wrong. Please try again.');
        setIsPending(false);
      }
    },
    [isPending, isEmpty, isOverLimit, replyToReview, reviewId, router, trimmed],
  );

  const remaining = MAX_LENGTH - body.length;
  const showCounter = body.length > MAX_LENGTH - 200;

  return (
    <form onSubmit={handleSubmit} className={styles.form} noValidate>
      <label htmlFor="review-reply-body" className={styles.label}>
        Your reply
      </label>

      <textarea
        id="review-reply-body"
        name="body"
        value={body}
        onChange={handleChange}
        className={styles.textarea}
        placeholder="Write a professional reply to this review. You can only reply once."
        rows={6}
        maxLength={MAX_LENGTH}
        disabled={isPending}
        aria-invalid={error !== null}
        aria-describedby="review-reply-help"
      />

      <div className={styles.metaRow}>
        <span id="review-reply-help" className={styles.helper}>
          This reply is permanent. You will not be able to edit or
          delete it after posting.
        </span>
        {showCounter && (
          <span
            className={
              remaining < 0
                ? `${styles.counter} ${styles.counterError}`
                : styles.counter
            }
            aria-live="polite"
          >
            {remaining} characters remaining
          </span>
        )}
      </div>

      {error !== null && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      <div className={styles.actions}>
        <button
          type="submit"
          className={styles.submit}
          disabled={isPending || isEmpty || isOverLimit}
        >
          {isPending ? 'Posting...' : 'Post reply'}
        </button>
      </div>
    </form>
  );
}