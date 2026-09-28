/**
 * @businessplus/web -- provider credits purchase page
 *
 * Renders `/provider/credits`. Fetches the pricing catalog for the
 * SIGNED-IN provider's country server-side, then either mounts the
 * purchase form (when credit purchase is enabled for that country)
 * or renders a "coming soon" state (when it is not).
 *
 * ─────────────────────────────────────────────────────────────
 * ROUTE PLACEMENT -- `(marketing)/provider/`, NOT `(standard)/provider/`
 * ─────────────────────────────────────────────────────────────
 *
 *   Lives under `(marketing)/provider/` -- the SAME route group as
 *   `/provider/leads`, `/provider/quotations`, `/provider/reviews`,
 *   `/provider/notifications`, and `/provider/profile`. That group
 *   has its own `layout.tsx` which renders `<ProviderHeader>` (the
 *   provider chrome with "PROVIDER" tag, Leads / Quotations /
 *   Reviews nav, bell, avatar).
 *
 *   A prior revision placed this page under `(standard)/provider/`
 *   and inherited the customer chrome. The route-group-in-parens
 *   rule means both locations produce the URL `/provider/credits`
 *   but DIFFERENT layouts -- so the bug was invisible at the URL
 *   level and only showed in the header. Fixed by moving the folder.
 *
 * ─────────────────────────────────────────────────────────────
 * PRICES COME FROM THE SERVER, NOT FROM THIS FILE
 * ─────────────────────────────────────────────────────────────
 *
 *   Before the pricing slice, `CreditsPurchaseForm.tsx` carried a
 *   hard-coded `CREDIT_PACKS` table in AED. That broke multi-country
 *   pricing: a Nepal-registered provider would have seen AED prices
 *   and been charged AED.
 *
 *   Now the source of truth is `pricing_catalogs` on the API side
 *   (one document per country, admin-editable). This page fetches
 *   the caller's catalog with `fetchPricingCatalog()` and passes the
 *   resolved packs + currency down to the form. The form NEVER
 *   hard-codes a price, a pack size, or a currency.
 *
 *   See `lib/payments.ts` for the fetcher's contract, and
 *   `shared-types/src/pricing.ts` for the wire shape.
 *
 * ─────────────────────────────────────────────────────────────
 * THREE RESPONSE SHAPES THE PAGE HANDLES
 * ─────────────────────────────────────────────────────────────
 *
 *   `fetchPricingCatalog()` returns a `PricingCatalogResponse`
 *   whose top-level fields (countryCode, currency, tax, version) can
 *   all be null in the "no country resolution" case. The page uses
 *   the `isCatalogResolved` type guard (from shared-types) to
 *   narrow, then branches on the `creditPurchase` union:
 *
 *   1. CATALOG UNRESOLVED -- the caller's country could not be
 *      resolved (data-integrity state; should not happen in prod).
 *      Renders the coming-soon state with the reason
 *      `COUNTRY_NOT_CONFIGURED`.
 *
 *   2. CATALOG RESOLVED, CREDITS DISABLED -- country exists but
 *      either has no active catalog yet (draft state), or the admin
 *      toggled `creditPurchaseEnabled` off for it. Renders the
 *      coming-soon state with the message from the response.
 *
 *   3. CATALOG RESOLVED, CREDITS ENABLED -- full purchase flow.
 *      Renders `<CreditsPurchaseForm>` with the resolved packs and
 *      currency.
 *
 *   Case (1) and (2) share the SAME visual component below -- the
 *   difference is only the message text, which comes from the API
 *   response. No client-side branching needed.
 *
 * ─────────────────────────────────────────────────────────────
 * WHY THE "COMING SOON" STATE IS INLINE (NOT A SHARED COMPONENT)
 * ─────────────────────────────────────────────────────────────
 *
 *   The subscription page (`/provider/subscription`) will need the
 *   same visual treatment in the next revision. Extracting a
 *   `PricingUnavailableCard` now would be speculative -- the two
 *   surfaces might want slightly different copy or a different
 *   primary action. When the SECOND consumer lands and the shape is
 *   identical, THAT is the moment to extract. Same discipline as
 *   `OrderRow` vs `JobRow`: two surfaces, same visual language,
 *   independent ownership until a third appears.
 *
 * ─────────────────────────────────────────────────────────────
 * AUTH + ROLE GATE
 * ─────────────────────────────────────────────────────────────
 *
 *   `requireSession()` redirects signed-out visitors to `/login`.
 *   The role gate bounces non-providers to `/dashboard`.
 *
 *   `fetchPricingCatalog()` returns `null` on 401 -- a signal that
 *   the session dropped between the guard and the fetch (rare, but
 *   possible across a long render). We redirect to `/login` rather
 *   than crash the route.
 */

import type { Metadata } from 'next';

import { redirect } from 'next/navigation';

import { isCatalogResolved } from '@businessplus/shared-types';

import { CreditsPurchaseForm } from '../../../../components/provider/CreditsPurchaseForm';
import { getCurrentUser } from '../../../../lib/auth';
import { fetchPricingCatalog } from '../../../../lib/payments';
import { requireSession } from '../../../../lib/session';

import styles from './page.module.css';

// ─────────────────────────────────────────────────────────────
// Metadata
// ─────────────────────────────────────────────────────────────

export const metadata: Metadata = {
  title: 'Buy Credits',
  description:
    'Purchase credits to respond to leads and send quotations on BusinessPlus.',
};

// ─────────────────────────────────────────────────────────────
// Page
// ─────────────────────────────────────────────────────────────

export default async function ProviderCreditsPage() {
  // Auth gate. Redirects to /login when signed out.
  await requireSession();

  // Parallel reads. `getCurrentUser` and `fetchPricingCatalog` are
  // both session-scoped but independent of each other -- fetching
  // them in parallel halves the wall time before the first byte.
  const [user, catalog] = await Promise.all([
    getCurrentUser(),
    fetchPricingCatalog(),
  ]);

  // Role gate. Non-providers get bounced to the customer home base.
  // `getCurrentUser()` is React.cache-wrapped, so if the layout
  // above this page already called it, this is a cache hit.
  if (user !== null && user.role !== 'provider') {
    redirect('/dashboard');
  }

  // Session dropped between `requireSession()` and the catalog
  // fetch. Same handling as an unauthenticated visit -- send the
  // visitor to /login rather than crash the render.
  if (catalog === null) {
    redirect('/login');
  }

  // Resolve the state. See "THREE RESPONSE SHAPES THE PAGE HANDLES"
  // in the file header.
  const canPurchase =
    isCatalogResolved(catalog) && catalog.creditPurchase.enabled;

  return (
    <div className="container">
      <header className={styles.header}>
        <h1 className={styles.title}>Buy Credits</h1>
        <p className={styles.subtitle}>
          Credits are spent when you respond to a customer lead.
          Purchase a pack below to top up your balance.
        </p>
      </header>

      {canPurchase && catalog.creditPurchase.enabled ? (
        <section className={styles.formSection}>
          <CreditsPurchaseForm
            packs={catalog.creditPurchase.packs}
            currency={catalog.currency}
          />
        </section>
      ) : (
        <section className={styles.formSection}>
          <UnavailableState
            countryName={catalog.countryName}
            message={
              catalog.creditPurchase.enabled === false
                ? catalog.creditPurchase.message
                : // Type-system fallback: `creditPurchase.enabled`
                  // is true but the catalog is unresolved (no
                  // country / currency). Logically unreachable, but
                  // the union does not encode the invariant. A
                  // generic message beats a crash.
                  'Credit purchases are not yet available in your region. Please check back soon.'
            }
          />
        </section>
      )}

      <section
        className={styles.noteSection}
        aria-labelledby="how-credits-work"
      >
        <h2 id="how-credits-work" className={styles.noteHeading}>
          How credits work
        </h2>
        <ul className={styles.noteList}>
          <li className={styles.noteItem}>
            Credits are consumed per-lead when you submit a
            quotation. The cost per lead is shown on each lead
            card before you respond.
          </li>
          <li className={styles.noteItem}>
            Credit packs never expire. Unused credits stay on your
            balance until you spend them.
          </li>
          <li className={styles.noteItem}>
            Payment is processed by PayPal. BusinessPlus never
            touches your card data.
          </li>
          <li className={styles.noteItem}>
            You will receive a receipt by email and can review your
            purchase at{' '}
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
// Shown when the caller's country cannot purchase credits today --
// either the catalog is not yet active, or the admin disabled the
// feature for that country. See the file header for why this is
// inline rather than an extracted component.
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
        In the meantime you can still respond to leads using any
        credits already on your balance.
      </p>
    </div>
  );
}