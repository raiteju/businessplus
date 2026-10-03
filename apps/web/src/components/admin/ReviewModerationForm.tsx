'use client';

/**
 * @businessplus/web -- ReviewModerationForm (client)
 *
 * The review form on the moderation log detail page. Three radio
 * cards (approve / reject / restore_original), an optional note
 * textarea, and a submit button that drives the
 * `reviewModeration` Server Action.
 *
 * ---------------------------------------------------------------------
 * WHY A CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Three pieces of real client state:
 *
 *     - `decision` -- which radio is selected. `useState`.
 *     - `note`     -- the textarea value. `useState`.
 *     - `isPending` -- whether the Server Action is in flight.
 *       `useTransition` (React 19's primitive for running an async
 *       Server Action inside the render cycle).
 *
 *   Plus `useRouter` for the post-success navigation back to the
 *   queue. None of this can run on the server; the `'use client'`
 *   directive is earned.
 *
 *   Same split as `AdminMediaList.tsx` -- the media LIST page is a
 *   Server Component that fetches; the media LIST component is a
 *   Client Component that owns the delete flow. Here, the detail
 *   PAGE is a Server Component that fetches; this FORM is a Client
 *   Component that owns the review flow.
 *
 * ---------------------------------------------------------------------
 * WHY THE FORM IS CONDITIONALLY RENDERED (BY THE PAGE, NOT HERE)
 * ---------------------------------------------------------------------
 *
 *   A reviewed log has no review action -- the one-shot contract
 *   means the decision is durable. The detail PAGE decides whether
 *   to render this form at all (see `/admin/moderation/[id]/page.tsx`):
 *   a reviewed log renders a read-only summary instead.
 *
 *   This component does NOT check `reviewedByAdmin` on a prop --
 *   the check happens one level up. Splitting the responsibility
 *   that way keeps this component a pure "form for a pending log"
 *   with no branching on server state.
 *
 * ---------------------------------------------------------------------
 * WHY A WRAPPED LABEL, NOT A SEPARATE <input> + <label>
 * ---------------------------------------------------------------------
 *
 *   Each radio card wraps its `<input>` inside a `<label>`. That is
 *   native HTML: clicking anywhere inside the label selects the
 *   radio, no JS required, no `htmlFor`/`id` pairing to maintain.
 *
 *   The `<input>` itself is visually hidden via the sr-only recipe
 *   in the companion CSS module (`position: absolute; clip-path`),
 *   NOT via `display: none`. See that file's header for why --
 *   short version: `display: none` removes it from the tab order
 *   and the accessibility tree.
 *
 * ---------------------------------------------------------------------
 * WHY THE CHECKED STATE IS DRIVEN BY REACT, NOT :checked
 * ---------------------------------------------------------------------
 *
 *   The visible card's active styling is applied by the TSX
 *   (`${styles.decisionContent} ${selected ? styles.decisionContentActive : ''}`)
 *   rather than by a `:checked + .decisionContent` sibling selector.
 *
 *   The two are equivalent visually, but the React-driven version
 *   survives server-side rendering without a hydration mismatch --
 *   the SSR pass renders with `selected: false` for all three cards,
 *   the hydration pass reconciles to the same state, and the user's
 *   first click flips React state as expected. A `:checked`
 *   selector would have relied on the browser's radio handling,
 *   which React would then have to reconcile against.
 *
 * ---------------------------------------------------------------------
 * WHY NO CLIENT-SIDE VALIDATION OF DECISION
 * ---------------------------------------------------------------------
 *
 *   The submit button is disabled until a decision is picked. That
 *   is the ENTIRE client-side validation for the decision field --
 *   no error message, no submit-then-reject round-trip. The
 *   operator sees a disabled button until a choice is made, which
 *   is the honest affordance.
 *
 *   The API's route-layer Zod schema is the source of truth for
 *   deeper validation (`note` length, `decision` enum). This
 *   component does NOT re-implement it -- see
 *   `admin-moderation.action.ts` "INPUT VALIDATION -- WHY THE
 *   ACTION DOES NOT RE-VALIDATE".
 *
 * ---------------------------------------------------------------------
 * WHY THE NOTE IS TRIMMED BEFORE SUBMISSION
 * ---------------------------------------------------------------------
 *
 *   The API normalizes `note` on the service side: an empty string
 *   after trim becomes `null`. Mirroring that trim here means a note
 *   of "   " (spaces) is NOT sent as a body field, avoiding a
 *   round-trip that would have been normalized away anyway.
 *
 *   If the trimmed note is empty, the `note` field is OMITTED from
 *   the request body entirely -- matching the wire type's optional
 *   `note?: string`.
 *
 * ---------------------------------------------------------------------
 * WHY THE SUCCESS PATH NAVIGATES AWAY
 * ---------------------------------------------------------------------
 *
 *   After a successful review, the log is no longer pending -- it
 *   belongs in the 'reviewed' view, not on the detail page the
 *   operator was looking at. Staying on the detail page would leave
 *   the operator looking at a form for a log they can no longer
 *   review (the one-shot contract).
 *
 *   The `revalidatePath('/', 'layout')` call inside the Server
 *   Action has already invalidated the RSC tree. The
 *   `router.push('/admin/moderation')` moves the operator back to
 *   the queue, and the subsequent `router.refresh()` ensures the
 *   queue renders fresh server data.
 *
 * ---------------------------------------------------------------------
 * WHY THE TWO ERROR CODES GET DIFFERENT TREATMENTS
 * ---------------------------------------------------------------------
 *
 *   See `admin-moderation.action.ts` "WHY THE TWO DOMAIN CODES
 *   MATTER AT THE CALL SITE" for the full reasoning. Short version:
 *
 *     MODERATION_LOG_NOT_FOUND (404):
 *       The log vanished between page load and submission. Navigate
 *       to the queue -- the log is gone.
 *
 *     MODERATION_ALREADY_REVIEWED (409):
 *       Another admin reviewed first. Set an error message AND
 *       refresh -- the operator needs to know their submission did
 *       not take effect, and the page needs to show the reviewed
 *       state that now exists.
 *
 *   Every other failure sets the inline error message verbatim from
 *   `result.error`.
 */

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { reviewModeration } from '../../lib/actions/admin-moderation.action';

import styles from './ReviewModerationForm.module.css';

import type { ModerationReviewDecision } from '@businessplus/shared-types';
import type { FormEvent } from 'react';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface ReviewModerationFormProps {
  /**
   * The ModerationLog's Mongo ObjectId, passed down from the detail
   * page. Required -- the form cannot submit without it.
   */
  readonly logId: string;
}

// -----------------------------------------------------------------------------
// Static option definitions
// -----------------------------------------------------------------------------

/**
 * The three review decisions, in display order. Each carries a
 * label (what the operator clicks) and a hint (what the decision
 * means), so the choice is informed.
 *
 * The order is deliberate: 'approve' first (the common case where a
 * finding was a false positive), then 'reject' (the finding was
 * correct), then 'restore_original' (the more consequential case
 * that implies an entity rewrite). The most common answer is the
 * leftmost.
 *
 * This is a static `readonly` array -- no per-render allocation.
 * The `satisfies` clause locks each `value` to the union, so
 * widening `ModerationReviewDecision` in shared-types produces a
 * compile error here if a value is added but not represented.
 */
const DECISION_OPTIONS = [
  {
    value: 'approve',
    label: 'Approve',
    hint: 'The finding was a false positive. The pipeline\u2019s action stands as recorded.',
  },
  {
    value: 'reject',
    label: 'Reject',
    hint: 'The finding was correct. The content stays in its processed state.',
  },
  {
    value: 'restore_original',
    label: 'Restore original',
    hint: 'The redaction was wrong. The owning entity will be rewritten from the original text.',
  },
] as const satisfies readonly {
  readonly value: ModerationReviewDecision;
  readonly label: string;
  readonly hint: string;
}[];

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function ReviewModerationForm({
  logId,
}: ReviewModerationFormProps) {
  const router = useRouter();

  // -- Local form state --
  const [decision, setDecision] = useState<ModerationReviewDecision | null>(
    null,
  );
  const [note, setNote] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  // -- Pending state for the Server Action --
  // `isPending` drives both the disabled submit button AND the
  // pending visual class. See the companion CSS module for why the
  // two are separate.
  const [isPending, startTransition] = useTransition();

  const canSubmit = decision !== null && !isPending;

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();

    // Guard against a double-click firing two submissions. The
    // `disabled` attribute on the button should prevent this, but a
    // keyboard Enter in the textarea can still submit the form --
    // this check catches that path.
    if (decision === null || isPending) {
      return;
    }

    // Clear any prior error on a fresh submission. Fresh attempt,
    // fresh state.
    setError(null);

    // Trim the note. Empty after trim means "no note" -- OMIT the
    // field from the request body rather than sending an empty
    // string. See the file header "WHY THE NOTE IS TRIMMED BEFORE
    // SUBMISSION".
    const trimmedNote = note.trim();
    const input =
      trimmedNote.length > 0
        ? { decision, note: trimmedNote }
        : { decision };

    startTransition(async () => {
      const result = await reviewModeration(logId, input);

      if (result.success) {
        // Success. The action already revalidated the RSC tree.
        // Navigate back to the queue and refresh it.
        router.push('/admin/moderation');
        router.refresh();
        return;
      }

      if (result.code === 'MODERATION_LOG_NOT_FOUND') {
        // Log vanished between page load and submission. Benign --
        // navigate back to the queue where the log is no longer
        // pending (it may not even exist).
        router.push('/admin/moderation');
        router.refresh();
        return;
      }

      if (result.code === 'MODERATION_ALREADY_REVIEWED') {
        // Another admin reviewed first. Set an informative message
        // AND refresh so the page shows the reviewed state that now
        // exists. The operator needs to know their submission did
        // NOT take effect.
        setError(
          'This log was reviewed by another admin before your submission completed. The page will refresh to show the current state.',
        );
        router.refresh();
        return;
      }

      // Any other failure -- show the API's message inline. The
      // operator can retry after correcting whatever the message
      // describes (or wait, for a transient failure).
      setError(result.error);
    });
  }

  return (
    <form className={styles.reviewForm} onSubmit={handleSubmit}>
      <h2 className={styles.formTitle}>Record your decision</h2>
      <p className={styles.formHint}>
        A log can be reviewed once. Choose carefully \u2014 the decision
        is durable and cannot be changed after submission.
      </p>

      <div
        className={styles.decisionGroup}
        role="radiogroup"
        aria-label="Review decision"
      >
        {DECISION_OPTIONS.map((option) => {
          const selected = decision === option.value;
          return (
            <label key={option.value} className={styles.decisionOption}>
              <input
                type="radio"
                name="decision"
                value={option.value}
                checked={selected}
                onChange={() => setDecision(option.value)}
                disabled={isPending}
                className={styles.decisionInput}
              />
              <div
                className={`${styles.decisionContent} ${
                  selected ? styles.decisionContentActive : ''
                }`}
              >
                <span className={styles.decisionLabel}>{option.label}</span>
                <span className={styles.decisionHint}>{option.hint}</span>
              </div>
            </label>
          );
        })}
      </div>

      <div className={styles.noteField}>
        <label htmlFor="moderation-note" className={styles.noteLabel}>
          Note (optional)
        </label>
        <textarea
          id="moderation-note"
          className={styles.noteTextarea}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          disabled={isPending}
          maxLength={2000}
          placeholder="Why did you make this decision? This is stored for audit and is not shown to the original author."
        />
        <span className={styles.noteHint}>
          {note.length} / 2000 characters
        </span>
      </div>

      <div className={styles.formActions}>
        <button
          type="submit"
          className={`${styles.submitButton} ${
            isPending ? styles.submitButtonPending : ''
          }`}
          disabled={!canSubmit}
        >
          {isPending ? 'Recording\u2026' : 'Record decision'}
        </button>
      </div>

      {error !== null ? (
        <p className={styles.errorText} role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}