'use client';

/**
 * @businessplus/web -- decline a lead
 *
 * The provider's way to say "not for me" on /provider/leads/[id]. The API
 * (`POST /provider/leads/:id/decline`) and the `declineLead` Server Action
 * already existed; this is the button. The mobile app offers the same action.
 *
 * Same two-phase pattern as `CompleteJobButton`: an inline confirmation
 * panel, not window.confirm(). Declining cannot be undone -- after it the
 * lead is closed and no quotation can be sent -- so the confirm step names
 * that consequence. The optional reason is sent only when filled in.
 */

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';

import { declineLead } from '../../lib/actions/provider.action';

import styles from './DeclineLeadButton.module.css';

type Phase = 'idle' | 'confirming';

/** Same limit as the API's decline schema (max 500). */
const MAX_REASON = 500;

interface DeclineLeadButtonProps {
  /** The lead assignment id (`ProviderLeadView.leadAssignmentId`). */
  readonly leadId: string;
}

export function DeclineLeadButton({ leadId }: DeclineLeadButtonProps) {
  const router = useRouter();

  const [phase, setPhase] = useState<Phase>('idle');
  const [reason, setReason] = useState('');
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCancel = useCallback(() => {
    if (isPending) {
      return;
    }
    setPhase('idle');
    setError(null);
  }, [isPending]);

  const handleConfirm = useCallback(async (): Promise<void> => {
    if (isPending) {
      return;
    }
    setIsPending(true);
    setError(null);

    try {
      const trimmed = reason.trim();
      const result = await declineLead(
        leadId,
        trimmed.length > 0 ? { reason: trimmed } : {},
      );
      if (!result.success) {
        setError(result.message);
        setIsPending(false);
        return;
      }
      // The action revalidated the layout; refresh so the page shows the
      // declined state. isPending stays true while this component unmounts.
      router.refresh();
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[DeclineLeadButton] Unexpected error:', err);
      setError('Something went wrong. Please try again.');
      setIsPending(false);
    }
  }, [isPending, leadId, reason, router]);

  if (phase === 'idle') {
    return (
      <div className={styles.wrapper}>
        <button
          type="button"
          className={styles.trigger}
          onClick={() => {
            setPhase('confirming');
            setError(null);
          }}
        >
          Decline this lead
        </button>
      </div>
    );
  }

  return (
    <div className={styles.confirmBox}>
      <p className={styles.confirmTitle}>Decline this lead?</p>
      <p className={styles.confirmHint}>
        You will not be able to send a quotation for it afterwards.
      </p>

      <label className={styles.label} htmlFor="decline-reason">
        Reason (optional)
      </label>
      <textarea
        id="decline-reason"
        className={styles.reason}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={MAX_REASON}
        rows={2}
        disabled={isPending}
        placeholder="e.g. Fully booked that week"
      />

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
          {isPending ? 'Declining...' : 'Yes, decline'}
        </button>
      </div>
    </div>
  );
}
