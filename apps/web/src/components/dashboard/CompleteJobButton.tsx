'use client';

/**
 * @businessplus/web -- customer job-completion button
 *
 * Client Component rendered on the job detail page
 * (`/dashboard/jobs/[id]`) for each item whose accepted quotation is
 * still in flight (not yet marked complete). Renders a "Mark as
 * complete" button; clicking it reveals an inline confirmation panel
 * with a Cancel / Confirm pair.
 *
 * ---------------------------------------------------------------------
 * WHY A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Owns state that cannot live on the server:
 *
 *     phase      -- 'idle' (button) vs 'confirming' (panel)
 *     isPending  -- disable controls while the Server Action runs
 *     error      -- surface an API error inline
 *
 *   The job detail page above stays a Server Component; this is the
 *   only client boundary for the completion flow.
 *
 * ---------------------------------------------------------------------
 * WHY AN INLINE CONFIRMATION, NOT window.confirm()
 * ---------------------------------------------------------------------
 *
 *   `window.confirm()` blocks the main thread, cannot be styled,
 *   cannot show a rich message, and produces an inconsistent
 *   experience across browsers. An inline two-step confirm keeps the
 *   interaction on the page, matches the codebase's visual language,
 *   and lets us explain the CONSEQUENCE of the action ("you will be
 *   able to leave a review afterward").
 *
 *   Cancelling reverts the component to the idle button -- no state
 *   leak, no scroll jump, no focus loss.
 *
 * ---------------------------------------------------------------------
 * THE ACTION'S CONSEQUENCE
 * ---------------------------------------------------------------------
 *
 *   Marking an item complete is a one-way transition for the customer
 *   in the Web UI: there is no "un-complete" button. The API may
 *   support reversing the state, but the Web surface does not expose
 *   it -- completing is a deliberate, meaningful step, and the
 *   confirmation prompt is the UI's way of communicating that.
 *
 *   The primary purpose of marking complete is to unlock the review
 *   flow. `POST /reviews` requires an accepted or completed item;
 *   after this action, the review form's eligibility gate opens on
 *   the same page.
 *
 * ---------------------------------------------------------------------
 * SUCCESS -- REFRESH IN PLACE, NO NAVIGATION
 * ---------------------------------------------------------------------
 *
 *   Unlike `ReviewForm` (which navigates to the new review after
 *   submission), this component refreshes in place. The customer
 *   stays on `/dashboard/jobs/[id]`, the item's status pill flips to
 *   completed, the button disappears, and the review form (if
 *   eligible) appears in its place. Same page, new state.
 *
 *   `markItemComplete` has already run `revalidatePath('/', 'layout')`.
 *   The `router.refresh()` call here is the caller-side half of the
 *   revalidation contract.
 *
 * ---------------------------------------------------------------------
 * ERROR HANDLING
 * ---------------------------------------------------------------------
 *
 *   A failed `markItemComplete` returns `{ success: false, code,
 *   message }`. The component renders `message` inline above the
 *   actions row and reverts the phase to 'idle' so the customer can
 *   retry.
 *
 *   The most likely service-side errors:
 *
 *     - Item not owned by the caller (404)
 *     - Item has no accepted quotation (4xx)
 *     - Item already marked complete (4xx)
 *
 *   In practice, the button is only rendered when the item is
 *   eligible (accepted quotation, not complete), so these should
 *   rarely occur -- but a race between two tabs or a stale page
 *   could still trigger them, and the error message is descriptive.
 */

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';

import { markItemComplete } from '../../lib/actions/quote-request.action';

import styles from './CompleteJobButton.module.css';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

/**
 * Two-phase interaction state. `idle` shows the button; `confirming`
 * shows the inline confirmation panel. There is no third state --
 * `isPending` is a separate flag because it can be true in the
 * `confirming` phase (the confirm button is clicked and the action
 * is in flight).
 */
type Phase = 'idle' | 'confirming';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface CompleteJobButtonProps {
  /** Parent quote request ObjectId. */
  readonly quoteRequestId: string;

  /** The item within that request to mark complete. */
  readonly itemId: string;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function CompleteJobButton({
  quoteRequestId,
  itemId,
}: CompleteJobButtonProps) {
  const router = useRouter();

  const [phase, setPhase] = useState<Phase>('idle');
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // -- Idle -> confirming --

  const handleStartConfirm = useCallback(() => {
    setPhase('confirming');
    setError(null);
  }, []);

  // -- Confirming -> idle --

  const handleCancel = useCallback(() => {
    if (isPending) {
      return;
    }
    setPhase('idle');
    setError(null);
  }, [isPending]);

  // -- Confirm -> action --

  const handleConfirm = useCallback(async (): Promise<void> => {
    if (isPending) {
      return;
    }

    setIsPending(true);
    setError(null);

    try {
      const result = await markItemComplete(quoteRequestId, itemId);

      if (!result.success) {
        setError(result.message);
        setIsPending(false);
        setPhase('idle');
        return;
      }

      // Success: the Server Action revalidated the root layout.
      // Refresh so the job detail page re-renders with the new
      // status pill, the button hidden, and the review form (if
      // eligible) in its place.
      router.refresh();

      // Leave isPending true -- the page is about to unmount this
      // component via the refresh, and flipping the flag back would
      // momentarily re-enable a confirm button on a component that
      // is on its way out.
    } catch (err) {
      // The action only throws on non-ApiError failures (network,
      // 500). Report a generic message.
      // eslint-disable-next-line no-console
      console.error('[CompleteJobButton] Unexpected error:', err);
      setError('Something went wrong. Please try again.');
      setIsPending(false);
      setPhase('idle');
    }
  }, [isPending, quoteRequestId, itemId, router]);

  // -- Idle phase --

  if (phase === 'idle') {
    return (
      <div className={styles.wrapper}>
        {error !== null && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <button
          type="button"
          className={styles.trigger}
          onClick={handleStartConfirm}
        >
          <CheckIcon className={styles.triggerIcon} />
          <span>Mark as complete</span>
        </button>
      </div>
    );
  }

  // -- Confirming phase --

  return (
    <div className={styles.confirmBox}>
      <p className={styles.confirmTitle}>Mark this job as complete?</p>
      <p className={styles.confirmHint}>
        You will not be able to undo this from here. After marking
        complete, you will be able to leave a review.
      </p>

      {error !== null && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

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
          type="button"
          className={styles.confirm}
          onClick={() => {
            void handleConfirm();
          }}
          disabled={isPending}
        >
          {isPending ? 'Marking...' : 'Yes, mark complete'}
        </button>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Icons
// -----------------------------------------------------------------------------

function CheckIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      className={className}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}