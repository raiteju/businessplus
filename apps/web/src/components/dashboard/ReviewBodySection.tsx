'use client';

/**
 * @businessplus/web -- customer review body section
 *
 * Client Component that owns the customer's review body card on
 * `/dashboard/reviews/[id]`. Three modes:
 *
 *   view                 -- read-only. Shows the body + Edit/Delete.
 *   editing              -- star picker + textarea + Save/Cancel.
 *   confirming-delete    -- inline confirm panel + Cancel/Confirm.
 *
 * ---------------------------------------------------------------------
 * WHY ONE COMPONENT, THREE MODES
 * ---------------------------------------------------------------------
 *
 *   One component owning one mode union keeps the state machine in
 *   the same file where the transitions happen. Same discipline as
 *   `CompleteJobButton` (idle/confirming) combined with the review
 *   `ReviewForm` (star picker + textarea).
 *
 * ---------------------------------------------------------------------
 * COMMITTED STATE -- LOCAL MIRROR OF THE SERVER VALUE
 * ---------------------------------------------------------------------
 *
 *   On successful save, the Server Action returns the updated Review.
 *   We mirror its `rating` and `body` into local state so the view
 *   mode shows the new content IMMEDIATELY, without waiting for the
 *   RSC refresh to deliver new props.
 *
 *   The mirror is initialized from props on mount and updated on
 *   successful save. The parent's `router.refresh()` still fires, so
 *   the RSC tree stays in sync for any other consumer.
 *
 * ---------------------------------------------------------------------
 * EDIT WINDOW -- SERVER-ENFORCED, NOT CLIENT-GATED
 * ---------------------------------------------------------------------
 *
 *   The API enforces a rolling 7-day edit window. This component does
 *   NOT pre-check the window -- the server is the source of truth.
 *
 *   If the customer clicks Save past the window, the API returns
 *   `REVIEW_EDIT_WINDOW_EXPIRED` (422). The form renders the error
 *   inline; the customer can Cancel back to view mode.
 *
 * ---------------------------------------------------------------------
 * DELETE -- NAVIGATE AWAY ON SUCCESS
 * ---------------------------------------------------------------------
 *
 *   After a successful delete, the review's status becomes `removed`
 *   and the API's `getReview` returns 404 for any future request.
 *   The component therefore NAVIGATES to `/dashboard/reviews` on
 *   success -- `router.push`, not `router.refresh`.
 *
 * ---------------------------------------------------------------------
 * FAILURE FIELD IS `error`, NOT `message`
 * ---------------------------------------------------------------------
 *
 *   The Server Action's failure shape is
 *   `{ success: false; error: string; code: string | null }`,
 *   matching every other Server Action in the codebase. This
 *   component reads `result.error`.
 *
 * ---------------------------------------------------------------------
 * VALIDATION
 * ---------------------------------------------------------------------
 *
 *   Rating: required, 1-5.
 *   Body:   optional, 0 - 4000 chars.
 *
 *   The API re-validates everything; client-side checks are UX
 *   affordances.
 */

import {
  useCallback,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { useRouter } from 'next/navigation';

import {
  deleteReview,
  updateReview,
} from '../../lib/actions/review.action';

import styles from './ReviewBodySection.module.css';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Server-side cap. Mirrors `updateReviewBodySchema` in
 * `review.routes.ts`.
 */
const MAX_BODY_LENGTH = 4000;

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

type Mode = 'view' | 'editing' | 'confirming-delete';

interface CommittedContent {
  readonly rating: number;
  readonly body: string | null;
}

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface ReviewBodySectionProps {
  /** The review this section belongs to. */
  readonly reviewId: string;

  /** Initial rating from the server. */
  readonly initialRating: number;

  /** Initial body from the server. `null` for a rating-only review. */
  readonly initialBody: string | null;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function ReviewBodySection({
  reviewId,
  initialRating,
  initialBody,
}: ReviewBodySectionProps) {
  const router = useRouter();

  const [mode, setMode] = useState<Mode>('view');

  const [committed, setCommitted] = useState<CommittedContent>({
    rating: initialRating,
    body: initialBody,
  });

  const [draftRating, setDraftRating] = useState(initialRating);
  const [draftBody, setDraftBody] = useState(initialBody ?? '');
  const [hoverRating, setHoverRating] = useState(0);

  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // -- Mode transitions --

  const handleStartEdit = useCallback(() => {
    setDraftRating(committed.rating);
    setDraftBody(committed.body ?? '');
    setHoverRating(0);
    setError(null);
    setMode('editing');
  }, [committed]);

  const handleStartDelete = useCallback(() => {
    setError(null);
    setMode('confirming-delete');
  }, []);

  const handleCancel = useCallback(() => {
    if (isPending) {
      return;
    }
    setError(null);
    setMode('view');
  }, [isPending]);

  // -- Star interaction (editing only) --

  const handleStarClick = useCallback(
    (value: number) => {
      setDraftRating(value);
      if (error !== null) {
        setError(null);
      }
    },
    [error],
  );

  const handleStarEnter = useCallback((value: number) => {
    setHoverRating(value);
  }, []);

  const handleStarLeave = useCallback(() => {
    setHoverRating(0);
  }, []);

  const handleBodyChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      setDraftBody(event.target.value);
      if (error !== null) {
        setError(null);
      }
    },
    [error],
  );

  // -- Save --

  const handleSave = useCallback(
    async (event: FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault();

      if (isPending || draftRating < 1) {
        return;
      }

      setIsPending(true);
      setError(null);

      const trimmedBody = draftBody.trim();
      const nextBody: string | undefined =
        trimmedBody.length > 0 ? trimmedBody : '';

      try {
        const result = await updateReview(reviewId, {
          rating: draftRating,
          body: nextBody,
        });

        if (!result.success) {
          setError(result.error);
          setIsPending(false);
          return;
        }

        setCommitted({
          rating: result.review.rating,
          body: result.review.body,
        });
        setMode('view');
        setIsPending(false);
        router.refresh();
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[ReviewBodySection] save failed:', err);
        setError('Something went wrong. Please try again.');
        setIsPending(false);
      }
    },
    [draftBody, draftRating, isPending, reviewId, router],
  );

  // -- Delete --

  const handleDelete = useCallback(async (): Promise<void> => {
    if (isPending) {
      return;
    }

    setIsPending(true);
    setError(null);

    try {
      const result = await deleteReview(reviewId);

      if (!result.success) {
        setError(result.error);
        setIsPending(false);
        return;
      }

      router.push('/dashboard/reviews');
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[ReviewBodySection] delete failed:', err);
      setError('Something went wrong. Please try again.');
      setIsPending(false);
    }
  }, [isPending, reviewId, router]);

  // ---------------------------------------------------------------------------
  // View mode
  // ---------------------------------------------------------------------------

  if (mode === 'view') {
    const hasBody =
      committed.body !== null && committed.body.trim().length > 0;

    return (
      <section
        className={styles.bodyCard}
        aria-labelledby="review-body-heading"
      >
        <div className={styles.headerRow}>
          <h2
            id="review-body-heading"
            className={styles.bodyHeading}
          >
            What you wrote
          </h2>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.editButton}
              onClick={handleStartEdit}
            >
              <PencilIcon className={styles.actionIcon} />
              <span>Edit</span>
            </button>
            <button
              type="button"
              className={styles.deleteButton}
              onClick={handleStartDelete}
            >
              <TrashIcon className={styles.actionIcon} />
              <span>Delete</span>
            </button>
          </div>
        </div>

        {hasBody ? (
          <p className={styles.bodyText}>{committed.body}</p>
        ) : (
          <p className={styles.bodyEmpty}>
            You left a star rating without a written review.
          </p>
        )}
      </section>
    );
  }

  // ---------------------------------------------------------------------------
  // Editing mode
  // ---------------------------------------------------------------------------

  if (mode === 'editing') {
    const displayRating = hoverRating > 0 ? hoverRating : draftRating;
    const canSave = draftRating >= 1 && !isPending;
    const remaining = MAX_BODY_LENGTH - draftBody.length;
    const showCounter = draftBody.length > MAX_BODY_LENGTH - 400;

    return (
      <form
        onSubmit={handleSave}
        className={styles.editCard}
        noValidate
      >
        <h2 className={styles.editHeading}>Edit your review</h2>
        <p className={styles.editIntro}>
          You can update your rating or written review. Your changes
          replace the previous version.
        </p>

        <div className={styles.fieldGroup}>
          <span className={styles.label}>
            Rating
            <span className={styles.requiredMarker} aria-hidden="true">
              {' '}
              *
            </span>
          </span>
          <div
            className={styles.stars}
            role="radiogroup"
            aria-label="Star rating"
            onMouseLeave={handleStarLeave}
          >
            {[1, 2, 3, 4, 5].map((n) => {
              const filled = n <= displayRating;
              return (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={draftRating === n}
                  aria-label={`Rate ${n} ${n === 1 ? 'star' : 'stars'}`}
                  className={
                    filled
                      ? `${styles.starButton} ${styles.starButtonActive}`
                      : styles.starButton
                  }
                  onMouseEnter={() => handleStarEnter(n)}
                  onFocus={() => handleStarEnter(n)}
                  onBlur={handleStarLeave}
                  onClick={() => handleStarClick(n)}
                  disabled={isPending}
                >
                  <StarIcon
                    className={styles.starIcon}
                    filled={filled}
                  />
                </button>
              );
            })}
            {displayRating > 0 && (
              <span className={styles.ratingLabel}>
                {displayRating} out of 5
              </span>
            )}
          </div>
        </div>

        <div className={styles.fieldGroup}>
          <label htmlFor="edit-review-body" className={styles.label}>
            Your review
            <span className={styles.optionalMarker}> (optional)</span>
          </label>
          <textarea
            id="edit-review-body"
            name="body"
            value={draftBody}
            onChange={handleBodyChange}
            className={styles.textarea}
            placeholder="Describe your experience with this provider."
            rows={5}
            maxLength={MAX_BODY_LENGTH}
            disabled={isPending}
          />
          <div className={styles.metaRow}>
            <span className={styles.helper}>
              Your review is public on the provider&rsquo;s profile.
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
        </div>

        {error !== null && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}

        <div className={styles.actionsRow}>
          <button
            type="button"
            className={styles.cancelButton}
            onClick={handleCancel}
            disabled={isPending}
          >
            Cancel
          </button>
          <button
            type="submit"
            className={styles.saveButton}
            disabled={!canSave}
          >
            {isPending ? 'Saving...' : 'Save changes'}
          </button>
        </div>
      </form>
    );
  }

  // ---------------------------------------------------------------------------
  // Confirming-delete mode
  // ---------------------------------------------------------------------------

  return (
    <section className={styles.deleteCard} aria-labelledby="delete-review-heading">
      <h2 id="delete-review-heading" className={styles.deleteHeading}>
        Delete this review?
      </h2>
      <p className={styles.deleteBody}>
        Your review will be removed from the provider&rsquo;s profile.
        This cannot be undone.
      </p>

      {error !== null && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      <div className={styles.actionsRow}>
        <button
          type="button"
          className={styles.cancelButton}
          onClick={handleCancel}
          disabled={isPending}
        >
          Cancel
        </button>
        <button
          type="button"
          className={styles.confirmDeleteButton}
          onClick={() => {
            void handleDelete();
          }}
          disabled={isPending}
        >
          {isPending ? 'Deleting...' : 'Yes, delete'}
        </button>
      </div>
    </section>
  );
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

function PencilIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      className={className}
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
    </svg>
  );
}

function TrashIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      className={className}
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  );
}

function StarIcon({
  filled,
  className,
}: {
  readonly filled: boolean;
  readonly className?: string;
}) {
  const path =
    'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z';

  return (
    <svg
      className={className}
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 0 : 1.5}
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}