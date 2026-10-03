'use client';

/**
 * @businessplus/web -- DeleteBannerButton
 *
 * Client Component that owns the two-step confirmation for deleting a
 * banner. Rendered in the danger zone of `/admin/banners/[id]`.
 *
 * Two states, no modal:
 *
 *   IDLE       -> a single "Delete banner" button.
 *   CONFIRMING -> "Delete this banner?" with a Confirm + Cancel pair.
 *
 * On confirm: calls the `deleteBanner` Server Action. On success,
 * navigates back to `/admin/banners`. On failure, shows an inline
 * error banner and returns to IDLE.
 *
 * ---------------------------------------------------------------------
 * WHY INLINE CONFIRM, NOT A MODAL
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the inline delete confirm in
 *   `ServiceMediaManager.tsx`:
 *
 *     1. No modal state to manage -- no escape-key handler, no
 *        backdrop click-to-close, no focus trap to write by hand.
 *        The two-step inline reveal is ~30 lines total; a modal
 *        would be 3-4x that for the same user-facing outcome.
 *
 *     2. THE CONTEXT STAYS VISIBLE. The operator can still see the
 *        banner's title and the danger-zone copy while deciding.
 *        A modal dims the page and hides the very information the
 *        operator needs to make the decision.
 *
 *     3. THE PAUSE IS THE POINT. The two-step reveal requires an
 *        explicit click to open the confirmation and a second
 *        explicit click to confirm. That is exactly the amount of
 *        friction that prevents an accidental delete without
 *        becoming a chore on the intentional path.
 *
 *   The pattern is the same one used across the admin console --
 *   consistent friction is better than a per-surface reinvention.
 *
 * ---------------------------------------------------------------------
 * WHY NO TYPED-CONFIRMATION GUARD
 * ---------------------------------------------------------------------
 *
 *   Some admin tools require the operator to type the resource's
 *   name to enable the confirm button -- a stronger guard against
 *   accidental deletion. This button does NOT do that.
 *
 *   Rationale: banners are ephemeral marketing placements, not
 *   user data or financial records. The blast radius of an
 *   accidental banner deletion is a broken ad slot on a public
 *   page, recoverable by re-uploading the image and re-entering the
 *   window. The two-step reveal is proportionate; a typed
 *   confirmation would be overkill for the resource's value.
 *
 *   A future slice can add a typed confirmation to a HIGHER-VALUE
 *   delete (a country, a provider, a user) where the resource is
 *   harder to reconstruct. This file's shape -- a two-step reveal
 *   with a state machine -- is the pattern that variant would
 *   follow.
 *
 * ---------------------------------------------------------------------
 * WHY router.push, NOT router.refresh
 * ---------------------------------------------------------------------
 *
 *   After a successful delete, the banner no longer exists. Refreshing
 *   the current page would re-invoke `fetchAdminBannerById(id)`,
 *   receive `null`, and call `notFound()` -- a 404 page for a
 *   resource the operator JUST successfully deleted, which reads as
 *   an error. `router.push('/admin/banners')` sends them back to the
 *   list where the banner's absence is the correct, meaningful state.
 *
 *   Same verb choice as the moderation review flow's post-decision
 *   navigation.
 *
 * ---------------------------------------------------------------------
 * WHY THE ERROR BANNER IS NOT A TOAST
 * ---------------------------------------------------------------------
 *
 *   A delete failure is an ERROR the operator must see before doing
 *   anything else. A toast auto-dismisses; the operator might miss
 *   it while switching tabs. An inline banner stays until the next
 *   attempt, which is the correct persistence for a state-changing
 *   failure.
 *
 *   Same posture as `ServiceMediaManager`'s error banner, and every
 *   other inline error in the admin console.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No optimistic removal. The row is gone only when the Server
 *     Action confirms it.
 *   - No cache invalidation. That lives in the Server Action
 *     (`deleteBanner` calls `revalidatePath('/', 'layout')`).
 *   - No undo. Once confirmed, the delete is final. The danger-zone
 *     copy points at the "uncheck Active" alternative for the
 *     non-destructive path.
 */

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { deleteBanner } from '../../lib/actions/admin-banners.action';

import styles from './DeleteBannerButton.module.css';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

export interface DeleteBannerButtonProps {
  /**
   * The banner's Mongo ObjectId. Passed to the delete Server Action
   * on confirm.
   */
  readonly bannerId: string;

  /**
   * The banner's human-readable label (its slot label), used in the
   * confirmation prompt so the operator sees WHAT they are about to
   * delete -- "Delete Home Hero?" rather than "Delete this?".
   *
   * The label is passed as a prop rather than derived from the id
   * because the id is a Mongo ObjectId string and carries no
   * semantic meaning. The parent page already has the label; passing
   * it avoids a re-read.
   */
  readonly bannerLabel: string;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function DeleteBannerButton({
  bannerId,
  bannerLabel,
}: DeleteBannerButtonProps) {
  const router = useRouter();

  const [isConfirming, setIsConfirming] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  function handleOpenConfirm(): void {
    if (isSubmitting) {
      return;
    }
    setError(null);
    setIsConfirming(true);
  }

  function handleCancel(): void {
    if (isSubmitting) {
      return;
    }
    setError(null);
    setIsConfirming(false);
  }

  async function handleConfirm(): Promise<void> {
    if (isSubmitting) {
      return;
    }

    setError(null);
    setIsSubmitting(true);

    const result = await deleteBanner(bannerId);

    // On success we do NOT call setIsSubmitting(false) -- the
    // component is about to unmount because router.push navigates
    // away. Setting state on an unmounting component is a no-op in
    // React but produces a warning in dev; skipping it keeps the
    // console clean.
    if (result.success) {
      router.push('/admin/banners');
      return;
    }

    // Failure: reset pending state, show the banner, stay in the
    // confirm step so the operator can retry without re-opening.
    setIsSubmitting(false);
    setError(result.error);
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className={styles.root}>
      {error !== null ? (
        <div className={styles.errorBanner} role="alert">
          {error}
        </div>
      ) : null}

      {isConfirming ? (
        <div className={styles.confirmRow}>
          <p className={styles.confirmPrompt}>
            Delete <strong>{bannerLabel}</strong>?
          </p>
          <div className={styles.confirmActions}>
            <button
              type="button"
              className={`${styles.button} ${styles.buttonDanger}`}
              onClick={() => {
                void handleConfirm();
              }}
              disabled={isSubmitting}
            >
              {isSubmitting ? 'Deleting...' : 'Yes, delete'}
            </button>
            <button
              type="button"
              className={styles.button}
              onClick={handleCancel}
              disabled={isSubmitting}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className={`${styles.button} ${styles.buttonDangerOutline}`}
          onClick={handleOpenConfirm}
          disabled={isSubmitting}
        >
          Delete banner
        </button>
      )}
    </div>
  );
}