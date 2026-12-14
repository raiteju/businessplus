/**
 * @businessplus/web -- /admin/pricing/[countryId] (detail/edit)
 *
 * The admin console's per-country pricing management page. A thin
 * Server Component wrapper that loads the country identity and its
 * pricing catalog (if any), then delegates every interactive surface
 * to `PricingDetailPanel` -- a Client Component that dispatches on
 * the catalog's state.
 *
 * ---------------------------------------------------------------------
 * THE PAGE HANDLES THREE STATES, THE PANEL RENDERS THEM
 * ---------------------------------------------------------------------
 *
 *   A country can be in one of three pricing states:
 *
 *     not_enabled  No catalog exists. The panel renders a "Enable
 *                  pricing" CTA that creates the initial draft.
 *
 *     draft        Catalog exists but is inactive. The panel
 *                  renders the full edit form (credit packs,
 *                  subscription tiers, tax config) plus Activate
 *                  and Save Changes actions.
 *
 *     active       Catalog is live. The panel renders a read-only
 *                  price view plus a "Deactivate to edit" CTA --
 *                  live catalogs cannot be edited in place (see
 *                  admin-pricing.service.ts "WHY PATCH IS
 *                  DRAFT-ONLY").
 *
 *   THIS PAGE does not branch on state. It resolves the country
 *   identity and the (possibly null) catalog, then hands both to
 *   the panel. The panel -- a Client Component -- dispatches on
 *   `catalog === null` and `catalog.isActive`. Keeping the branch
 *   in the panel means the three state views share the same
 *   confirmation dialogs, error banner, and pending-state plumbing,
 *   rather than being three separate Client Components with
 *   duplicated behavior.
 *
 * ---------------------------------------------------------------------
 * WHY THE PAGE FETCHES BOTH OVERVIEW AND CATALOG IN PARALLEL
 * ---------------------------------------------------------------------
 *
 *   The not_enabled case needs country identity (name, code,
 *   currency) for the header, but `fetchAdminPricingCatalog` returns
 *   `null` for that case -- the API responds 404 with
 *   `PRICING_CATALOG_NOT_FOUND`, and the fetcher translates that to
 *   null. So we need a second source for the country's identity.
 *
 *   The overview list carries it. We fetch BOTH resources in
 *   parallel:
 *
 *     const [countries, catalog] = await Promise.all([
 *       fetchAdminPricingOverview(),
 *       fetchAdminPricingCatalog(countryId),
 *     ]);
 *
 *   Then find the country in `countries` by `countryId`. If it is
 *   not there, the URL is stale (the country was deactivated or the
 *   id is garbage) -- `notFound()` renders the standard 404.
 *
 *   WHY NOT A DEDICATED "FETCH ONE COUNTRY" ENDPOINT:
 *
 *     The overview endpoint returns six rows today. Fetching all of
 *     them to render one page is a trivial cost, and the alternative
 *     -- a new `/admin/countries/:id` fetch for a name and a
 *     currency code -- adds an endpoint and a fetcher for a page
 *     that gets visited rarely.
 *
 *     If the country count ever grows past a few dozen, this is the
 *     first place to revisit: swap to a dedicated country fetch and
 *     the extra payload disappears. Tracked as follow-up debt, not
 *     worth solving now.
 *
 * ---------------------------------------------------------------------
 * 404 -> notFound() FOR BOTH FAILURE MODES
 * ---------------------------------------------------------------------
 *
 *   TWO cases resolve to `notFound()`:
 *
 *     1. The country id does not appear in the overview list. Either
 *        the id is malformed, or the country is inactive (the
 *        overview filters on `isActive: true`), or the country was
 *        deleted (impossible through the API, but the belt is cheap).
 *
 *     2. (Not applicable here.) Unlike the provider / user detail
 *        pages, the pricing detail page does NOT 404 when the
 *        CATALOG is missing -- a missing catalog is the "not_enabled"
 *        state, which is exactly what this page exists to enable.
 *
 *   Every OTHER failure mode from either fetcher (network, timeout,
 *   5xx, malformed response) propagates as an ApiError and bubbles
 *   to the error boundary -- the correct UI for "the API is
 *   unreachable", distinct from "this URL is wrong".
 *
 * ---------------------------------------------------------------------
 * WHY <PricingDetailPanel> IS KEYED ON A COMPOSITE STATE STRING
 * ---------------------------------------------------------------------
 *
 *   The panel manages local state (form field values, pending flags,
 *   error banner, confirmation dialogs). After every successful
 *   mutation, `router.refresh()` re-renders this Server Component
 *   and passes fresh `country` and `catalog` props -- but React
 *   reuses the panel instance (same tree position, same component
 *   type) and does NOT remount it.
 *
 *   Without a key, local form state would silently diverge from the
 *   server state after any refresh that was not triggered by the
 *   panel's own submit. Concrete scenarios:
 *
 *     - The admin opens the edit page in two tabs. They save in tab
 *       A. Tab B refreshes (via some future revalidation) and
 *       receives the new catalog -- but the form still shows the
 *       OLD prices until the operator manually reloads.
 *
 *     - After a successful activate, the panel would still hold
 *       "draft" UI state until it remounts. The key forces a remount
 *       the moment `catalog.isActive` flips.
 *
 *   The key is built from the three values that determine the
 *   panel's initial state:
 *
 *     countryId              -- the resource identity
 *     catalog.isActive       -- 'active' | 'draft' | 'none' (the state)
 *     catalog.updatedAt      -- changes on every write, forcing a
 *                               remount after any edit
 *
 *   Any change to any of the three produces a different key -> React
 *   unmounts the old instance and mounts a fresh one -> all local
 *   state (form fields, pending flags, error banners) resets to
 *   reflect the current server state.
 *
 *   Same pattern as `admin/providers/[id]/page.tsx` (keyed on id +
 *   verificationStatus) and `admin/users/[id]/page.tsx` (keyed on
 *   id + role).
 *
 * ---------------------------------------------------------------------
 * WHY THE HEADER IS MINIMAL
 * ---------------------------------------------------------------------
 *
 *   The header renders ONLY the identity that does not change
 *   between states:
 *
 *     [Back link]
 *     [Country name]  [CODE]  [CURRENCY]
 *
 *   Everything state-dependent -- the state badge, the version, the
 *   last editor, the activatedAt timestamp -- lives in the panel.
 *   Reason: the panel is what re-renders on state changes, and
 *   keeping state-dependent chrome inside the panel means the
 *   header never has to re-derive "what changed?" from prop diffs.
 *
 *   Same discipline as the provider detail page: the header shows
 *   name + email + status badges; the panel handles mutation state.
 *   The header here is deliberately thinner because the panel is
 *   thicker (three state views vs. one).
 *
 * ---------------------------------------------------------------------
 * WHY NO `export const dynamic = 'force-dynamic'`
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as every sibling detail page -- a page cannot be
 *   LESS dynamic than its parent layout. `admin/layout.tsx` reads
 *   cookies for the role gate and is already force-dynamic. Both
 *   fetches use `authedApiFetch` (`cache: 'no-store'`), which is
 *   also sufficient on its own. The explicit export would be
 *   redundant.
 *
 * ---------------------------------------------------------------------
 * WHY NO `generateMetadata`
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the sibling detail pages -- the admin console
 *   is behind a role gate, search engines cannot reach it, and a
 *   second fetch for a value that only appears in a browser tab is
 *   not worth the cost.
 */

import Link from 'next/link';
import { notFound } from 'next/navigation';

import { PricingDetailPanel } from '../../../../../components/admin/PricingDetailPanel';
import {
  fetchAdminPricingCatalog,
  fetchAdminPricingOverview,
} from '../../../../../lib/admin-pricing';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Route props
// -----------------------------------------------------------------------------

/**
 * Next.js 16 route props for a dynamic segment. `params` is a
 * Promise that resolves to the segment's typed payload; awaiting it
 * inside the component body is the current App Router contract.
 */
interface PricingDetailRouteProps {
  readonly params: Promise<{ readonly countryId: string }>;
}

// -----------------------------------------------------------------------------
// Route
// -----------------------------------------------------------------------------

export default async function PricingDetailRoute({
  params,
}: PricingDetailRouteProps) {
  const { countryId } = await params;

  // Parallel fetch -- see "WHY THE PAGE FETCHES BOTH OVERVIEW AND
  // CATALOG IN PARALLEL" in the file header.
  const [countries, catalog] = await Promise.all([
    fetchAdminPricingOverview(),
    fetchAdminPricingCatalog(countryId),
  ]);

  const country = countries.find((c) => c.countryId === countryId);

  if (country === undefined) {
    notFound();
  }

  // Prices are entered and charged in the BILLING currency (USD for every
  // market since 2026-12, see apps/api/.../payment/billing-currency.ts),
  // not the country's local currency. Show the catalog's own currency;
  // a country with no catalog yet will be created in USD.
  const billingCountry = {
    ...country,
    currency: catalog?.currency ?? 'USD',
  } as typeof country;

  // The key forces a remount of the panel whenever the resource
  // identity, its pricing state, or its content (via updatedAt)
  // changes. See "WHY <PricingDetailPanel> IS KEYED ON A COMPOSITE
  // STATE STRING" in the file header.
  const panelKey =
    `${country.countryId}:` +
    `${catalog?.isActive === true ? 'active' : catalog === null ? 'none' : 'draft'}:` +
    `${catalog?.updatedAt ?? 'never'}`;

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <Link href="/admin/pricing" className={styles.backLink}>
          <span aria-hidden="true">&larr;</span> Pricing
        </Link>

        <div className={styles.identity}>
          <h1 className={styles.title}>{country.countryName}</h1>
          <div className={styles.identityMeta}>
            <span className={styles.codeBadge}>{country.countryCode}</span>
            <span className={styles.currency}>{billingCountry.currency}</span>
          </div>
        </div>
      </header>

      <PricingDetailPanel
        key={panelKey}
        country={billingCountry}
        catalog={catalog}
      />
    </div>
  );
}