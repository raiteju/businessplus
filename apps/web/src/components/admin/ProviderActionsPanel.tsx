'use client';

/**
 * @businessplus/web -- ProviderActionsPanel
 *
 * The Client Component behind the admin provider detail page. Owns
 * the two mutation controls (Verify, Reject), their pending flags,
 * and the reject-with-reason confirmation flow.
 *
 * The two actions are the ONLY way to change a provider's
 * verification state from the admin console. Every action calls a
 * Server Action from `lib/actions/admin-providers.action.ts`, and
 * every successful action triggers `router.refresh()` so the parent
 * Server Component re-reads the updated provider and re-renders the
 * header badges. The panel itself does NOT optimistically update
 * its local view of the provider -- the parent owns the single
 * source of truth. See "WHY NO OPTIMISTIC UPDATE" below.
 *
 * ---------------------------------------------------------------------
 * WHY THE PANEL OWNS ITS OWN PENDING FLAGS
 * ---------------------------------------------------------------------
 *
 *   Two independent actions, two independent pending flags.
 *   Verifying a provider must not disable the Reject button's
 *   confirm flow; the two are peers on the same state transition.
 *
 *   A single `isPending` shared across both would produce a UI
 *   where any in-flight action visually locks the entire panel for
 *   its duration. Independent flags keep the controls honest --
 *   only the button that fired is disabled.
 *
 *   Codebase rule: `useState<boolean>` for pending flags, not
 *   `useTransition`. Same pattern as `UserActionsPanel.tsx` and
 *   `PageForm.tsx`.
 *
 * ---------------------------------------------------------------------
 * REJECT IS DESTRUCTIVE-ISH AND GETS A CONFIRM + REASON
 * ---------------------------------------------------------------------
 *
 *   Verify has no side effects beyond the audit trio and is
 *   reversed by a later reject -- one click, no confirm. Reject
 *   PERSISTS a reason that the provider will see, and is the
 *   action an operator is most likely to fumble. Both reasons
 *   justify the inline confirm panel.
 *
 *   The confirm panel is inline (not a portal / modal) -- it
 *   renders in place, below the actions row, styled with the same
 *   red-surface treatment `UserActionsPanel.tsx` uses for its
 *   suspend confirmation. Consistency across the admin console
 *   beats a bespoke modal every time.
 *
 * ---------------------------------------------------------------------
 * THE REASON IS CLIENT-VALIDATED BEFORE SUBMIT
 * ---------------------------------------------------------------------
 *
 *   The server validates the reason length (5-500 after trim) via
 *   `rejectVerificationBodySchema`. This panel mirrors that
 *   contract client-side so the operator gets immediate feedback
 *   instead of a round-trip 422:
 *
 *     - The submit button is disabled until the trimmed reason is
 *       >= 5 characters.
 *     - A character counter shows the current length against the
 *       500-char ceiling.
 *     - The counter turns red when the reason is non-empty but
 *       still under the minimum.
 *
 *   The client-side check is a UX guard, not a security boundary.
 *   The server re-validates authoritatively -- a caller bypassing
 *   this panel with a 3-char reason gets a 422, not a silent pass.
 *
 * ---------------------------------------------------------------------
 * THE REJECT PANEL STAYS OPEN ON FAILURE, REASON PRESERVED
 * ---------------------------------------------------------------------
 *
 *   If the reject action fails server-side (e.g. `ALREADY_REJECTED`
 *   from a race with another admin, or a `PROVIDER_NOT_FOUND` if
 *   the profile was deleted mid-session), the panel stays open and
 *   the reason text is NOT cleared. The operator can read the
 *   error banner, adjust if needed, and retry -- without re-typing.
 *
 *   This is a small deliberate divergence from `UserActionsPanel`,
 *   whose suspend confirm dismisses unconditionally. The suspend
 *   case has no typed input to preserve; the reject case does.
 *
 *   On SUCCESS, the panel closes and the reason is cleared
 *   explicitly before `router.refresh()`. The key on the parent
 *   (`${provider.id}:${provider.verificationStatus}`) also forces a
 *   remount, but being explicit here means the local state is
 *   clean even in the brief window before the refresh resolves.
 *
 * ---------------------------------------------------------------------
 * WHY NO OPTIMISTIC UPDATE
 * ---------------------------------------------------------------------
 *
 *   On success, the panel calls `router.refresh()` and does NOT
 *   mutate any local state representing the provider. The parent
 *   Server Component re-fetches the provider and re-renders both
 *   the header (badges + rejection callout) and this panel (with
 *   fresh props).
 *
 *   Optimistic update would mean maintaining a local copy of the
 *   provider that could drift from the server on a slow request or
 *   a transient network failure. The panel already disables the
 *   button during the request; the perceived latency cost of
 *   waiting for the refresh is small (the detail fetch is a single
 *   aggregated read). Correctness over cosmetics.
 *
 * ---------------------------------------------------------------------
 * ERROR HANDLING -- ONE BANNER, NO DIALOG
 * ---------------------------------------------------------------------
 *
 *   Every action failure surfaces in a single inline error banner
 *   above the controls. No modal, no toast -- the admin is looking
 *   at the same page they clicked from; the error appears in the
 *   context they already have.
 *
 *   The banner is cleared at the START of every action attempt. A
 *   stale error from a previous attempt must not linger next to a
 *   new action the user just triggered. The `Cancel` handler on the
 *   reject panel also clears the banner -- the operator explicitly
 *   abandoned the flow, so its error is no longer relevant.
 *
 *   Unlike `UserActionsPanel`, this panel does NOT special-case any
 *   error code. The sibling treats `ROLE_UNCHANGED` as a silent
 *   reset because a no-op role change has no operator-facing fix.
 *   Every provider-slice error code (`ALREADY_VERIFIED`,
 *   `ALREADY_REJECTED`, `CANNOT_ACT_ON_SELF`, `PROVIDER_NOT_FOUND`,
 *   `VALIDATION_ERROR`) corresponds to a real state the operator
 *   needs to know about -- they are all shown verbatim.
 */

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type { AdminProviderView } from '@businessplus/shared-types';

import {
  rejectProviderVerification,
  verifyProvider,
} from '../../lib/actions/admin-providers.action';

import styles from './ProviderActionsPanel.module.css';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface ProviderActionsPanelProps {
  /**
   * The provider this panel acts on. Comes from the parent Server
   * Component; re-supplied on every re-render (which happens after
   * `router.refresh()` following a successful action).
   */
  readonly provider: AdminProviderView;
}

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Client-side mirror of the server's reason-length contract. The
 * authoritative check is `rejectVerificationBodySchema` in
 * `admin-provider.controller.ts` (5-500 after trim); this is a UX
 * guard so the operator gets immediate feedback instead of a
 * round-trip 422.
 */
const MIN_REASON_LENGTH = 5;
const MAX_REASON_LENGTH = 500;

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function ProviderActionsPanel({
  provider,
}: ProviderActionsPanelProps) {
  const router = useRouter();

  // -- Pending flags (one per action) --
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [isRejecting, setIsRejecting] = useState<boolean>(false);

  // -- Reject flow state --
  const [confirmReject, setConfirmReject] = useState<boolean>(false);
  const [reason, setReason] = useState<string>('');

  // -- Error banner --
  const [error, setError] = useState<string | null>(null);

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  async function handleVerify() {
    setError(null);
    setIsVerifying(true);

    const result = await verifyProvider(provider.id);

    setIsVerifying(false);

    if (!result.success) {
      setError(result.error);
      return;
    }

    router.refresh();
  }

  async function handleReject() {
    const trimmedReason = reason.trim();
    // Guard: the submit button is already disabled when the reason
    // is invalid, but a keyboard Enter on the textarea can reach
    // here. Silent no-op is correct -- the hint text already
    // explains the requirement.
    if (
      trimmedReason.length < MIN_REASON_LENGTH ||
      trimmedReason.length > MAX_REASON_LENGTH
    ) {
      return;
    }

    setError(null);
    setIsRejecting(true);

    const result = await rejectProviderVerification(
      provider.id,
      trimmedReason,
    );

    setIsRejecting(false);

    if (!result.success) {
      // Panel stays open, reason preserved -- see the file header
      // "THE REJECT PANEL STAYS OPEN ON FAILURE".
      setError(result.error);
      return;
    }

    // Success: close the panel and clear local state before the
    // refresh resolves. The parent key will also remount, but being
    // explicit here means the UI has no flash of stale state.
    setConfirmReject(false);
    setReason('');
    router.refresh();
  }

  function handleOpenReject() {
    setConfirmReject(true);
    setError(null);
  }

  function handleCancelReject() {
    setConfirmReject(false);
    setReason('');
    setError(null);
  }

  // ---------------------------------------------------------------------------
  // Derived
  // ---------------------------------------------------------------------------

  const canVerify = provider.verificationStatus !== 'verified';
  const canReject = provider.verificationStatus !== 'rejected';

  const anyActionPending = isVerifying || isRejecting;

  const trimmedReason = reason.trim();
  const isReasonValid =
    trimmedReason.length >= MIN_REASON_LENGTH &&
    trimmedReason.length <= MAX_REASON_LENGTH;

  // Show the counter in an error state only after the operator has
  // typed something. An empty field showing "0 / 500 (minimum 5)"
  // in red before any input would be scolding the user for a state
  // they haven't entered yet.
  const reasonHintIsError =
    reason.length > 0 && !isReasonValid;

  const verificationHint = hintFor(provider.verificationStatus);

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>Actions</h2>

      {error !== null ? (
        <div className={styles.banner} role="alert">
          {error}
        </div>
      ) : null}

      {/* -- Verification actions -- */}
      <div className={styles.actionRow}>
        <div className={styles.actionText}>
          <p className={styles.actionLabel}>Verification</p>
          <p className={styles.actionHint}>{verificationHint}</p>
        </div>

        <div className={styles.actionButtons}>
          {canVerify ? (
            <button
              type="button"
              className={`${styles.button} ${styles.buttonPrimary}`}
              onClick={handleVerify}
              disabled={anyActionPending}
            >
              {isVerifying ? 'Verifying...' : 'Verify'}
            </button>
          ) : null}

          {canReject ? (
            <button
              type="button"
              className={`${styles.button} ${styles.buttonDanger}`}
              onClick={handleOpenReject}
              disabled={anyActionPending || confirmReject}
            >
              Reject
            </button>
          ) : null}
        </div>
      </div>

      {/* -- Reject confirmation -- */}
      {confirmReject ? (
        <div
          className={styles.confirmPanel}
          role="alertdialog"
          aria-modal="false"
        >
          <p className={styles.confirmText}>
            Reject the verification of <strong>{provider.name}</strong>?
            The reason below will be persisted and shown to the
            provider, who can reapply after remediating.
          </p>

          <div className={styles.fieldGroup}>
            <label
              htmlFor="reject-reason"
              className={styles.fieldLabel}
            >
              Reason
            </label>
            <textarea
              id="reject-reason"
              className={styles.textarea}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={MAX_REASON_LENGTH}
              placeholder="Explain what needs to be fixed before verification can be granted."
              disabled={isRejecting}
              aria-describedby="reject-reason-hint"
            />
            <p
              id="reject-reason-hint"
              className={
                reasonHintIsError
                  ? `${styles.fieldHint} ${styles.fieldHintError}`
                  : styles.fieldHint
              }
            >
              {trimmedReason.length} / {MAX_REASON_LENGTH} characters
              (minimum {MIN_REASON_LENGTH})
            </p>
          </div>

          <div className={styles.confirmActions}>
            <button
              type="button"
              className={`${styles.button} ${styles.buttonDanger}`}
              onClick={handleReject}
              disabled={isRejecting || !isReasonValid}
            >
              {isRejecting ? 'Rejecting...' : 'Yes, reject'}
            </button>
            <button
              type="button"
              className={styles.button}
              onClick={handleCancelReject}
              disabled={isRejecting}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Operator-facing hint for the current verification status. Explains
 * what the two buttons will do given the state the provider is in --
 * an operator should not have to consult a state-machine diagram to
 * know that "Verify" on a rejected provider grants an appeal.
 */
function hintFor(
  status: AdminProviderView['verificationStatus'],
): string {
  if (status === 'verified') {
    return 'This provider is verified. Reject to revoke verification.';
  }
  if (status === 'rejected') {
    return 'This provider was rejected. Verify to grant an appeal.';
  }
  return 'Awaiting review. Verify to approve, or reject with a reason.';
}