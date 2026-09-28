'use client';

/**
 * @businessplus/web -- provider flag-review form
 *
 * Client Component that renders a small "Report this review" link on
 * the provider review detail page. Clicking it expands an inline
 * form (reason dropdown + optional note). Submitting calls the
 * `flagReview` Server Action.
 *
 * ---------------------------------------------------------------------
 * WHY A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Owns state that cannot live on the server:
 *
 *     isOpen       -- collapsed link vs expanded form
 *     reason       -- the selected ReviewFlagReason
 *     note         -- the optional explanation text
 *     isPending    -- disable controls while the Server Action runs
 *     error        -- surface an API error inline
 *
 *   The page above stays a Server Component. Same split as
 *   `ReviewReplyForm` on the same page.
 *
 * ---------------------------------------------------------------------
 * WHO SEES THIS
 * ---------------------------------------------------------------------
 *
 *   The parent page renders this only when:
 *
 *     review.status === 'published'
 *
 *   A provider cannot flag a review that isn't published -- the API
 *   returns 422 `REVIEW_NOT_FLAGGABLE`. Gating the render avoids
 *   presenting a control that would immediately fail.
 *
 *   The provider also owns the review they're looking at -- the API
 *   enforces this via `review.providerId === caller`. The page above
 *   already gated on that by the time the review was fetched.
 *
 * ---------------------------------------------------------------------
 * THE "OTHER" REASON REQUIRES A NOTE
 * ---------------------------------------------------------------------
 *
 *   `FlagReviewInput.reason === 'other'` REQUIRES a non-empty
 *   `note` -- the API's route-layer Zod refine enforces this, and
 *   the service re-checks. This form mirrors the same rule
 *   client-side:
 *
 *     - The Note field is marked "required" only when the selected
 *       reason is 'other'.
 *     - The Submit button is disabled when reason === 'other' and
 *       note is empty.
 *
 *   A client-side check the server repeats. UX affordance, not a
 *   security boundary.
 *
 * ---------------------------------------------------------------------
 * SUCCESS -- REFRESH, DON'T NAVIGATE
 * ---------------------------------------------------------------------
 *
 *   After a successful flag, the review's status becomes `'flagged'`.
 *   The provider is still the review's owner, so the detail page
 *   remains readable -- `getReviewForUser` allows the subject
 *   provider regardless of status.
 *
 *   Refreshing in place re-renders the page with the new status
 *   pill (`Under review`) and hides the flag form (the parent's
 *   `status === 'published'` gate is now false). No navigation.
 *
 *   Contrast with `ReviewBodySection`'s delete flow, which DOES
 *   navigate -- a removed review becomes 404 to its own owner.
 *   Flagged reviews remain visible to the provider; deleted reviews
 *   do not.
 *
 * ---------------------------------------------------------------------
 * COLLAPSE IS A ONE-WAY TRIP
 * ---------------------------------------------------------------------
 *
 *   Once the form is open, cancelling collapses it back to the link.
 *   But a SUCCESSFUL submit triggers `router.refresh()`, which
 *   re-renders the parent page. The parent no longer renders this
 *   component (status is now 'flagged'), so the component unmounts
 *   automatically -- there is no "close on success" logic needed.
 */

import {
  useCallback,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { useRouter } from 'next/navigation';

import type { ReviewFlagReason } from '@businessplus/shared-types';

import { flagReview } from '../../lib/actions/review.action';

import styles from './FlagReviewForm.module.css';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Server-side cap. Mirrors `flagReviewBodySchema` in
 * `review.routes.ts`.
 */
const MAX_NOTE_LENGTH = 1000;

/**
 * The closed `ReviewFlagReason` union, mirrored as a value array so
 * the dropdown can iterate. The `as const satisfies` pattern keeps
 * the array in sync with the type -- a new reason added to the union
 * without updating this array fails to compile.
 */
const REASON_OPTIONS = [
  { value: 'spam', label: 'Spam or promotional content' },
  { value: 'abuse', label: 'Abusive or offensive language' },
  { value: 'off_topic', label: 'Off-topic / not about the job' },
  { value: 'false_information', label: 'Contains false information' },
  { value: 'conflict_of_interest', label: 'Conflict of interest' },
  { value: 'other', label: 'Other (please describe)' },
] as const satisfies readonly {
  readonly value: ReviewFlagReason;
  readonly label: string;
}[];

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface FlagReviewFormProps {
  /** The review being flagged. Passed from the parent Server Component. */
  readonly reviewId: string;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function FlagReviewForm({ reviewId }: FlagReviewFormProps) {
  const router = useRouter();

  const [isOpen, setIsOpen] = useState(false);
  const [reason, setReason] = useState<ReviewFlagReason>('spam');
  const [note, setNote] = useState('');
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isOther = reason === 'other';
  const trimmedNote = note.trim();
  const noteRequired = isOther;
  const noteIsEmpty = trimmedNote.length === 0;
  const canSubmit = !isPending && (!noteRequired || !noteIsEmpty);

  // -- Open / close --

  const handleOpen = useCallback(() => {
    setIsOpen(true);
    setError(null);
  }, []);

  const handleCancel = useCallback(() => {
    if (isPending) {
      return;
    }
    setIsOpen(false);
    setReason('spam');
    setNote('');
    setError(null);
  }, [isPending]);

  // -- Field handlers --

  const handleReasonChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      setReason(event.target.value as ReviewFlagReason);
      if (error !== null) {
        setError(null);
      }
    },
    [error],
  );

  const handleNoteChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      setNote(event.target.value);
      if (error !== null) {
        setError(null);
      }
    },
    [error],
  );

  // -- Submit --

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault();

      if (!canSubmit) {
        return;
      }

      setIsPending(true);
      setError(null);

      try {
        const result = await flagReview(reviewId, {
          reason,
          ...(trimmedNote.length > 0 ? { note: trimmedNote } : {}),
        });

        if (!result.success) {
          setError(result.error);
          setIsPending(false);
          return;
        }

        // Success: the Server Action revalidated the root layout.
        // Refresh so the parent page re-renders with the new status
        // pill and this component unmounts. See "SUCCESS -- REFRESH"
        // in the file header.
        router.refresh();
        // Do NOT reset isPending -- the parent no longer renders
        // this component after the refresh, and flipping the flag
        // would briefly re-enable a submit button on a form that is
        // on its way out.
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[FlagReviewForm] unexpected error:', err);
        setError('Something went wrong. Please try again.');
        setIsPending(false);
      }
    },
    [canSubmit, reason, trimmedNote, reviewId, router],
  );

  // -- Collapsed state --

  if (!isOpen) {
    return (
      <button
        type="button"
        className={styles.trigger}
        onClick={handleOpen}
      >
        <FlagIcon className={styles.triggerIcon} />
        <span>Report this review</span>
      </button>
    );
  }

  // -- Expanded state --

  return (
    <form onSubmit={handleSubmit} className={styles.form} noValidate>
      <h2 className={styles.heading}>Report this review</h2>
      <p className={styles.intro}>
        If you believe this review violates our guidelines, let us
        know. An admin will review your report.
      </p>

      {/* -- Reason -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="flag-reason" className={styles.label}>
          Reason
          <span className={styles.requiredMarker} aria-hidden="true">
            {' '}
            *
          </span>
        </label>
        <select
          id="flag-reason"
          value={reason}
          onChange={handleReasonChange}
          className={styles.select}
          disabled={isPending}
        >
          {REASON_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {/* -- Note -- */}
      <div className={styles.fieldGroup}>
        <label htmlFor="flag-note" className={styles.label}>
          {noteRequired ? 'Explanation' : 'Additional details'}
          {noteRequired ? (
            <span className={styles.requiredMarker} aria-hidden="true">
              {' '}
              *
            </span>
          ) : (
            <span className={styles.optionalMarker}> (optional)</span>
          )}
        </label>
        <textarea
          id="flag-note"
          name="note"
          value={note}
          onChange={handleNoteChange}
          className={styles.textarea}
          placeholder={
            noteRequired
              ? 'Describe the issue so an admin can act on it.'
              : 'Add any context that helps us review this report.'
          }
          rows={4}
          maxLength={MAX_NOTE_LENGTH}
          disabled={isPending}
        />
        {noteRequired && noteIsEmpty && (
          <p className={styles.fieldHint}>
            An explanation is required for &ldquo;Other&rdquo;.
          </p>
        )}
      </div>

      {/* -- Error -- */}
      {error !== null && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {/* -- Actions -- */}
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.cancel}
          onClick={handleCancel}
          disabled={isPending}
        >
          Cancel
        </button>
        <button
          type="submit"
          className={styles.submit}
          disabled={!canSubmit}
        >
          {isPending ? 'Reporting...' : 'Report review'}
        </button>
      </div>
    </form>
  );
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

function FlagIcon({ className }: { readonly className?: string }) {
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
      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
      <line x1="4" y1="22" x2="4" y2="15" />
    </svg>
  );
}