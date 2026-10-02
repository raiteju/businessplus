/**
 * @businessplus/web -- /admin/pricing (Pricing overview)
 *
 * The admin console's pricing management landing page. Shows every
 * ACTIVE country on the platform with its pricing state, and links
 * into the per-country edit view.
 *
 * ---------------------------------------------------------------------
 * URL-DRIVEN VIA <Link>, NOT STATE-DRIVEN
 * ---------------------------------------------------------------------
 *
 *   Same discipline as `/admin/pages`, `/admin/users`,
 *   `/admin/providers`, `/admin/cities`, and `/admin/countries` --
 *   every interaction is a `<Link href>` pointing at a URL, not a
 *   click handler that mutates `useState`.
 *
 *   Every internal href in this file is a `<Link>`. A bare `<a href>`
 *   forces a full document reload that discards the RSC payload and
 *   the admin shell chrome. `<a>` is reserved for external URLs,
 *   `target="_blank"`, `download`, `mailto:`, and `tel:` -- none of
 *   which appear here.
 *
 * ---------------------------------------------------------------------
 * NO FILTER TABS
 * ---------------------------------------------------------------------
 *
 *   The pricing list has three states (not_enabled, draft, active)
 *   and could support a filter tab row. It does not have one today.
 *
 *   REASON: the list is bounded by the number of ACTIVE countries
 *   (six today, at most 249 by ISO 3166-1). Six rows fit on one
 *   screen; a filter strip would add chrome for a workflow that does
 *   not need it. See `admin-pricing.repository.ts` "WHY THE LIST IS
 *   UNPAGINATED" for the same reasoning applied to page size.
 *
 *   WHEN TO ADD FILTERS: when the active-country count crosses ~15.
 *   At that point a `?state=` filter becomes useful and slots into
 *   the same URL-driven pattern the sibling admin lists use. The
 *   endpoint already returns the state on every row, so a filter is
 *   a pure client-side presentation change -- the API needs no
 *   change.
 *
 * ---------------------------------------------------------------------
 * NO INLINE ACTIONS -- EVERY STATE CHANGE LIVES ON THE DETAIL PAGE
 * ---------------------------------------------------------------------
 *
 *   Enabling, editing, activating, and deactivating all happen on
 *   `/admin/pricing/[countryId]`. This list does NOT render an
 *   "Enable pricing" button, an "Activate" button, or any other
 *   state-changing affordance on the row.
 *
 *   REASONS:
 *
 *     1. Server Component purity. Inline actions require either a
 *        Client Component subtree per row, or a form-action pattern.
 *        Both add complexity to a page whose only job is display.
 *
 *     2. Consistency of confirmation. Every state change should
 *        appear in the same context -- the detail page -- with the
 *        same surrounding metadata (the current catalog contents,
 *        the version, the last editor). A row-level "activate"
 *        button that fires without the operator seeing the prices is
 *        a footgun on a page about prices.
 *
 *     3. The click path is the same length either way. The operator
 *        sees "Not enabled" on the row, clicks the row, lands on the
 *        detail page, and clicks "Enable pricing" there. Two clicks.
 *        The same two clicks with an inline button that navigates
 *        after success.
 *
 *   The row's AFFORDANCE text varies by state to signal what the
 *   detail page will offer:
 *
 *     not_enabled  -> "Not enabled -- click to set up"
 *     draft        -> "Continue editing"
 *     active       -> "View or edit"
 *
 *   All three route to the same URL. Only the label differs.
 *
 * ---------------------------------------------------------------------
 * WHAT THE ROW SHOWS
 * ---------------------------------------------------------------------
 *
 *   Four pieces of information, in reading order:
 *
 *     [Country name + code]  -- the primary identity
 *     [Currency]             -- the country's pricing currency
 *     [State badge]          -- not_enabled / draft / active
 *     [Last activity]        -- relative time when a catalog exists
 *
 *   Plus a small set of contextual chips that only appear when a
 *   catalog exists:
 *
 *     [Credits]        -- credit purchases enabled
 *     [Subscriptions]  -- subscription purchases enabled
 *     [vN]             -- the catalog's current version
 *
 *   The chips are ABSENT on not_enabled rows -- a country with no
 *   catalog has no feature flags and no version to show. Rendering
 *   "Credits: off" on a country that has never had pricing enabled
 *   would be misleading; the fact that it has no catalog IS the
 *   signal.
 *
 * ---------------------------------------------------------------------
 * WHY THE STATE BADGE IS THE PRIMARY SIGNAL
 * ---------------------------------------------------------------------
 *
 *   The state badge (not_enabled / draft / active) is the column the
 *   operator's eye lands on. It answers the one question the list
 *   exists to answer: "which markets have pricing, and which don't?"
 *
 *   Same three-color convention as the sibling admin lists:
 *
 *     grey  = not_enabled (neutral -- no action taken yet)
 *     amber = draft       (in-progress -- needs operator attention)
 *     green = active      (positive terminal state)
 *
 *   Grey (not red) for not_enabled is deliberate. A country without
 *   pricing is a NORMAL state during free launch -- every country
 *   starts here. Red would imply a problem to fix; grey says "this
 *   is intentionally off."
 *
 *   Same reasoning as `admin/cities/page.module.css`'s inactive
 *   badge.
 *
 * ---------------------------------------------------------------------
 * SERVER-COMPONENT-ONLY, NO CLIENT BUNDLE
 * ---------------------------------------------------------------------
 *
 *   This file has no `'use client'` directive and no client-side
 *   state. Every interaction is a navigation. The only interactive
 *   affordances on the row are `<Link>` elements, which render as
 *   plain anchors and ship no JavaScript of their own.
 */

import type { Metadata } from 'next';
import Link from 'next/link';

import { fetchAdminPricingOverview } from '../../../../lib/admin-pricing';
import { formatRelativeTime } from '../../../../lib/format-time';

import styles from './page.module.css';

import type {
  AdminPricingCountrySummary,
  AdminPricingState,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Pricing - Admin',
  description: 'Manage pricing per country across the platform.',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function AdminPricingListPage() {
  const countries = await fetchAdminPricingOverview();

  // Compute a subtitle that reflects the operator's real question:
  // "how many markets have pricing live?"
  const activeCount = countries.filter(
    (c) => c.pricingState === 'active',
  ).length;
  const draftCount = countries.filter(
    (c) => c.pricingState === 'draft',
  ).length;

  const subtitle =
    countries.length === 0
      ? 'No active countries. Enable a country first.'
      : `${countries.length} countr${countries.length === 1 ? 'y' : 'ies'} total \u00B7 ` +
        `${activeCount} active \u00B7 ${draftCount} draft.`;

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>Pricing</h1>
          <p className={styles.subtitle}>{subtitle}</p>
        </div>
      </header>

      {countries.length === 0 ? (
        <EmptyState />
      ) : (
        <ul className={styles.list}>
          {countries.map((country) => (
            <li key={country.countryId} className={styles.row}>
              <Link
                href={`/admin/pricing/${country.countryId}`}
                className={styles.rowLink}
              >
                {/* -- Identity cluster -- */}
                <div className={styles.rowMain}>
                  <div className={styles.rowIdentity}>
                    <span className={styles.rowName}>
                      {country.countryName}
                    </span>
                    <span className={styles.rowCode}>
                      {country.countryCode}
                    </span>
                  </div>
                  <span className={styles.rowCurrency}>
                    {country.currency}
                  </span>
                </div>

                {/* -- Context chips (catalog-only) -- */}
                <div className={styles.rowChips}>
                  {country.creditPurchaseEnabled ? (
                    <span className={styles.featureChip}>Credits</span>
                  ) : null}
                  {country.subscriptionEnabled ? (
                    <span className={styles.featureChip}>Subscriptions</span>
                  ) : null}
                  {country.version !== null ? (
                    <span className={styles.versionChip}>
                      v{country.version}
                    </span>
                  ) : null}
                </div>

                {/* -- State + time -- */}
                <div className={styles.rowMeta}>
                  <StateBadge state={country.pricingState} />
                  {country.updatedAt !== null ? (
                    <time
                      className={styles.rowTime}
                      dateTime={country.updatedAt}
                    >
                      {formatRelativeTime(country.updatedAt)}
                    </time>
                  ) : (
                    <span className={styles.rowTimePlaceholder} />
                  )}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Sub-components
// -----------------------------------------------------------------------------

/**
 * The three-state pricing badge. Grey for not_enabled, amber for
 * draft, green for active. See "WHY THE STATE BADGE IS THE PRIMARY
 * SIGNAL" in the file header.
 */
function StateBadge({
  state,
}: {
  readonly state: AdminPricingState;
}) {
  const className =
    state === 'active'
      ? styles.stateBadgeActive
      : state === 'draft'
        ? styles.stateBadgeDraft
        : styles.stateBadgeNotEnabled;

  const label =
    state === 'active'
      ? 'Active'
      : state === 'draft'
        ? 'Draft'
        : 'Not enabled';

  return (
    <span className={`${styles.stateBadge} ${className}`}>{label}</span>
  );
}

function EmptyState() {
  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyText}>
        No active countries. Enable a country first from the Countries
        section.
      </p>
      <Link href="/admin/countries" className={styles.emptyCta}>
        Go to Countries
      </Link>
    </div>
  );
}