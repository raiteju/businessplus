/**
 * @businessplus/web -- provider subscription page
 *
 * Renders `/provider/subscription`. Fetches the pricing catalog for
 * the SIGNED-IN provider's country server-side, then either mounts
 * the tier grid (when subscription is enabled for that country) or
 * renders a "coming soon" state (when it is not).
 *
 * ─────────────────────────────────────────────────────────────
 * ROUTE PLACEMENT -- `(marketing)/provider/`
 * ─────────────────────────────────────────────────────────────
 *
 *   Same route group as `/provider/credits`, `/provider/leads`,
 *   etc. The group's `layout.tsx` renders `<ProviderHeader>` (the
 *   provider chrome with "PROVIDER" tag, Leads / Quotations /
 *   Reviews nav, bell, avatar).
 *
 *   See `provider/credits/page.tsx` for the full explanation of why
 *   this folder must NOT live under `(marketing)/(standard)/`.
 *
 * ─────────────────────────────────────────────────────────────
 * UAE-ONLY SUBSCRIPTIONS TODAY
 * ─────────────────────────────────────────────────────────────
 *
 *   The seed (`seed-pricing.ts`) ships UAE with
 *   `subscriptionEnabled: true` and Nepal + USA with
 *   `subscriptionEnabled: false`. The reasons:
 *
 *     - PayPal subscriptions require pre-provisioned billing plans
 *       (one per currency × tier × period). Only AED plans exist
 *       today.
 *     - Nepal's subscription market is unproven. Launch credits
 *       first, measure usage, THEN price subscriptions against real
 *       data.
 *
 *   The frontend does not need to KNOW this -- it reads
 *   `catalog.subscription.enabled`. When the admin flips the toggle
 *   for a country (after provisioning its PayPal plans), the toggle
 *   propagates here on the next page load. No frontend deploy.
 *
 * ─────────────────────────────────────────────────────────────
 * THREE RESPONSE SHAPES THE PAGE HANDLES
 * ─────────────────────────────────────────────────────────────
 *
 *   Same three-way split as `/provider/credits`:
 *
 *   1. CATALOG UNRESOLVED -- country could not be resolved. Shows
 *      the coming-soon card with the "no region" message.
 *
 *   2. CATALOG RESOLVED, SUBS DISABLED -- country exists but the
 *      admin has subscriptions off for it (or the country has no
 *      active catalog yet). Shows the coming-soon card.
 *
 *   3. CATALOG RESOLVED, SUBS ENABLED -- renders `<SubscriptionTiers>`
 *      with the resolved tiers and currency.
 *
 *   The visual card is the SAME shape as the credits page's. Per
 *   the file header of `provider/credits/page.tsx` ("WHY THE
 *   'COMING SOON' STATE IS INLINE"), we do NOT extract a shared
 *   component until a THIRD consumer appears. Two surfaces with
 *   identical shapes is a coincidence, not yet a pattern.
 *
 * ─────────────────────────────────────────────────────────────
 * AUTH + ROLE GATE
 * ─────────────────────────────────────────────────────────────
 *
 *   `requireSession()` redirects signed-out visitors to `/login`.
 *   The role gate bounces non-providers to `/dashboard`.
 *
 *   `fetchPricingCatalog()` returning `null` on 401 (session
 *   dropped between the guard and the fetch) redirects to `/login`.
 */

import type { Metadata } from 'next';

import { redirect } from 'next/navigation';

import { isCatalogResolved } from '@businessplus/shared-types';

import { SubscriptionTiers } from '../../../../components/provider/SubscriptionTiers';
import { getCurrentUser } from '../../../../lib/auth';
import { fetchPricingCatalog } from '../../../../lib/payments';
import { requireSession } from '../../../../lib/session';

import styles from './page.module.css';

// ─────────────────────────────────────────────────────────────
// Metadata
// ─────────────────────────────────────────────────────────────

export const metadata: Metadata = {
  title: 'Subscription',
  description:
    'Subscribe to a BusinessPlus provider plan and respond to more customer leads.',
};

// ─────────────────────────────────────────────────────────────
// Page
// ─────────────────────────────────────────────────────────────

export default async function ProviderSubscriptionPage() {
  // Auth gate. Redirects to /login when signed out.
  await requireSession();

  // Parallel reads. See the sibling credits page for the rationale.
  const [user, catalog] = await Promise.all([
    getCurrentUser(),
    fetchPricingCatalog(),
  ]);

  // Role gate. Non-providers get bounced to the customer home base.
  if (user !== null && user.role !== 'provider') {
    redirect('/dashboard');
  }

  // Session dropped between the guard and the fetch.
  if (catalog === null) {
    redirect('/login');
  }

  // Resolve the state. See "THREE RESPONSE SHAPES" in the header.
  const canSubscribe =
    isCatalogResolved(catalog) && catalog.subscription.enabled;

  return (
    <div className="container">
      <header className={styles.header}>
        <h1 className={styles.title}>Subscription</h1>
        <p className={styles.subtitle}>
          Subscribe to respond to more customer leads. Pick a tier
          and billing period below.
        </p>
      </header>

      {canSubscribe && catalog.subscription.enabled ? (
        <section className={styles.tiersSection}>
          <SubscriptionTiers
            tiers={catalog.subscription.tiers}
            currency={catalog.currency}
          />
        </section>
      ) : (
        <section className={styles.tiersSection}>
          <UnavailableState
            countryName={catalog.countryName}
            message={
              catalog.subscription.enabled === false
                ? catalog.subscription.message
                : // Type-system fallback for the "resolved but
                  // enabled flag true" impossible case -- see the
                  // sibling credits page for the full rationale.
                  'Subscriptions are not yet available in your region. Please check back soon.'
            }
          />
        </section>
      )}

      <section
        className={styles.noteSection}
        aria-labelledby="how-subscriptions-work"
      >
        <h2 id="how-subscriptions-work" className={styles.noteHeading}>
          How subscriptions work
        </h2>
        <ul className={styles.noteList}>
          <li className={styles.noteItem}>
            Subscriptions are billed automatically through PayPal on
            the period you select. You can cancel any time from your
            PayPal account -- your plan stays active until the end of
            the current period.
          </li>
          <li className={styles.noteItem}>
            <strong>Limited</strong> allows three lead responses per
            billing period. <strong>Full</strong> removes the cap
            entirely.
          </li>
          <li className={styles.noteItem}>
            If you also purchase credit packs, those credits are
            spent first. A subscription only takes over once your
            credit balance reaches zero.
          </li>
          <li className={styles.noteItem}>
            You will receive a receipt by email for every charge, and
            each one appears in your{' '}
            <a className={styles.noteLink} href="/account/orders">
              Order History
            </a>
            .
          </li>
        </ul>
      </section>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Unavailable state
//
// See the sibling credits page for why this is inline rather than
// an extracted component.
// ─────────────────────────────────────────────────────────────

function UnavailableState({
  countryName,
  message,
}: {
  readonly countryName: string | null;
  readonly message: string;
}) {
  return (
    <div className={styles.unavailableCard} role="status">
      <h2 className={styles.unavailableTitle}>
        {countryName !== null
          ? `Coming soon to ${countryName}`
          : 'Coming soon'}
      </h2>
      <p className={styles.unavailableBody}>{message}</p>
      <p className={styles.unavailableHint}>
        In the meantime you can still respond to leads using a credit
        pack or any credits already on your balance.
      </p>
    </div>
  );
}