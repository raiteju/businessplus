'use client';

/**
 * CurrentPlanCard -- the provider's live subscription on
 * /provider/subscription: plan, price, renewal (or end) date, Limited
 * usage, any pending plan change, and a two-step Cancel button.
 *
 * Cancelling stops PayPal billing immediately; the plan keeps working
 * until the end of the period already paid for.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import type {
  BillingPeriod,
  CurrentSubscriptionView,
} from '@businessplus/shared-types';

import { cancelSubscription } from '../../lib/actions/payment.action';
import { formatMoney } from '../../lib/currency';

import styles from './CurrentPlanCard.module.css';

export interface CurrentPlanCardProps {
  readonly subscription: CurrentSubscriptionView;
}

const TIER_NAME: Readonly<Record<'limited' | 'full', string>> = {
  limited: 'Limited',
  full: 'Full',
};

const PERIOD_NAME: Readonly<Record<BillingPeriod, string>> = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
};

const PERIOD_SUFFIX: Readonly<Record<BillingPeriod, string>> = {
  monthly: '/ month',
  quarterly: '/ quarter',
  yearly: '/ year',
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function CurrentPlanCard({ subscription }: CurrentPlanCardProps) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const sub = subscription;
  const endDate = formatDate(sub.currentPeriodEndsAt);
  const isCancelled = sub.cancelAtPeriodEnd;
  const isPastDue = sub.status === 'past_due';

  async function handleCancel(): Promise<void> {
    setBusy(true);
    setErrorMessage(null);
    try {
      const result = await cancelSubscription();
      if (!result.success) {
        setErrorMessage(result.message);
        setBusy(false);
        return;
      }
      setConfirming(false);
      setBusy(false);
      // Drop any old ?change=... banner from the URL, then re-render.
      router.replace('/provider/subscription');
      router.refresh();
    } catch {
      setErrorMessage(
        'Could not reach the server. Please check your connection and try again.',
      );
      setBusy(false);
    }
  }

  const badge = isCancelled
    ? { label: 'Cancelled', className: styles.badgeMuted }
    : isPastDue
      ? { label: 'Payment issue', className: styles.badgeWarning }
      : { label: 'Active', className: styles.badgeActive };

  return (
    <section className={styles.card} aria-labelledby="current-plan-heading">
      <div className={styles.topRow}>
        <div>
          <p className={styles.eyebrow}>Current plan</p>
          <h2 id="current-plan-heading" className={styles.planName}>
            {TIER_NAME[sub.tier]}
            <span className={styles.planPeriod}>
              {' '}
              &middot; {PERIOD_NAME[sub.billingPeriod]}
            </span>
          </h2>
        </div>
        <span className={`${styles.badge} ${badge.className}`}>
          {badge.label}
        </span>
      </div>

      <dl className={styles.facts}>
        {sub.pricePerPeriod !== null && (
          <div className={styles.fact}>
            <dt className={styles.factLabel}>Price</dt>
            <dd className={styles.factValue}>
              {formatMoney(sub.pricePerPeriod)}{' '}
              <span className={styles.factMuted}>
                {PERIOD_SUFFIX[sub.billingPeriod]}
              </span>
            </dd>
          </div>
        )}
        <div className={styles.fact}>
          <dt className={styles.factLabel}>
            {isCancelled ? 'Access until' : 'Renews on'}
          </dt>
          <dd className={styles.factValue}>{endDate}</dd>
        </div>
        <div className={styles.fact}>
          <dt className={styles.factLabel}>Lead responses</dt>
          <dd className={styles.factValue}>
            {sub.responseLimit === null
              ? 'Unlimited'
              : `${sub.responsesUsed} of ${sub.responseLimit} used`}
          </dd>
        </div>
      </dl>

      {isCancelled && (
        <p className={styles.notice}>
          Your plan is cancelled. You will not be charged again, and you
          keep full access until <strong>{endDate}</strong>. You can
          subscribe to a new plan after that date.
        </p>
      )}

      {isPastDue && (
        <p className={`${styles.notice} ${styles.noticeWarning}`}>
          PayPal could not take your last payment. Please check the
          payment method in your PayPal account -- PayPal will retry
          automatically.
        </p>
      )}

      {!isCancelled && sub.pendingChange !== null && (
        <p className={styles.notice}>
          {sub.pendingChange.status === 'scheduled' ? (
            <>
              Changing to <strong>{TIER_NAME[sub.pendingChange.tier]}</strong>{' '}
              ({PERIOD_NAME[sub.pendingChange.billingPeriod]}) on{' '}
              <strong>{endDate}</strong>. Until then your current plan
              stays as it is.
            </>
          ) : (
            <>
              A change to <strong>{TIER_NAME[sub.pendingChange.tier]}</strong>{' '}
              ({PERIOD_NAME[sub.pendingChange.billingPeriod]}) is waiting
              for your confirmation on PayPal.
            </>
          )}
        </p>
      )}

      {errorMessage !== null && (
        <div className={styles.error} role="alert">
          {errorMessage}
        </div>
      )}

      {!isCancelled && (
        <div className={styles.actions}>
          {confirming ? (
            <div className={styles.confirmBox}>
              <p className={styles.confirmText}>
                Cancel your plan? PayPal stops billing now and your plan
                keeps working until <strong>{endDate}</strong>.
              </p>
              <div className={styles.confirmButtons}>
                <button
                  type="button"
                  className={styles.dangerButton}
                  onClick={() => {
                    void handleCancel();
                  }}
                  disabled={busy}
                  aria-busy={busy}
                >
                  {busy ? 'Cancelling...' : 'Yes, cancel plan'}
                </button>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => {
                    setConfirming(false);
                    setErrorMessage(null);
                  }}
                  disabled={busy}
                >
                  Keep my plan
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className={styles.linkButton}
              onClick={() => {
                setConfirming(true);
              }}
            >
              Cancel plan
            </button>
          )}
        </div>
      )}
    </section>
  );
}
