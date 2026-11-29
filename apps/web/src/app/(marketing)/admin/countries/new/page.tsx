/**
 * @businessplus/web -- /admin/countries/new (enable a country)
 *
 * The admin console's country enablement page. A Server Component
 * that fetches the picker catalog, then hands it to the
 * `CountryPicker` Client Component for the interactive search + click
 * flow.
 *
 * ---------------------------------------------------------------------
 * THE HEADER AND WRAPPER ARE NOW SHARED
 * ---------------------------------------------------------------------
 *
 *   Before this revision, this file carried an inline `<header>` block
 *   with a back link, a title, and a subtitle paragraph.
 *
 *   The header markup and its styles now live in
 *   `components/admin/AdminPageHeader.tsx`. This file passes four
 *   props and delegates:
 *
 *     backHref   --  '/admin/countries'
 *     backLabel  --  'Countries'
 *     title      --  'Enable a country'
 *     subtitle   --  the prose paragraph explaining country enablement
 *
 *   The route-level wrapper (`.wrapper`) has also been extracted to
 *   `components/admin/AdminRouteWrapper.tsx` so the four create/edit
 *   routes no longer need a companion `page.module.css` file for the
 *   shell.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS PAGE REPLACES
 * ---------------------------------------------------------------------
 *
 *   An earlier version of this route rendered a manual-entry form
 *   (`CountryForm mode="create"`). That shape was correct before the
 *   platform shipped the ISO reference list -- an operator typed a
 *   country's name, code, currency, and slug from memory.
 *
 *   Now that the reference list is seeded (~108 countries in the DB,
 *   the other 141 present in `ISO_COUNTRIES` but gated by currency
 *   support), manual entry is the wrong UX. The operator does not
 *   type a country into existence; they turn one on. The picker is
 *   the surface that reflects this model.
 *
 * ---------------------------------------------------------------------
 * WHY THIS PAGE IS SO SMALL
 * ---------------------------------------------------------------------
 *
 *   All the interactive work -- search filter, click-to-enable,
 *   pending state, error banner -- lives in `CountryPicker.tsx`.
 *   This file exists only to:
 *
 *     1. Provide the route segment (`/admin/countries/new`).
 *     2. Fetch the picker catalog server-side (one round-trip, no
 *        client waterfall).
 *     3. Render page chrome (back link, title, subtitle).
 *     4. Hand off to `<CountryPicker entries={...} />`.
 *
 * ---------------------------------------------------------------------
 * WHY THE FETCH HAPPENS HERE, NOT IN THE CLIENT COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Three reasons:
 *
 *     1. Single round-trip. The server fetches the catalog while
 *        rendering the page; the client receives a fully-populated
 *        prop on first paint. If the client fetched instead, the
 *        page would paint an empty state, then fill in a moment
 *        later -- a visible flash.
 *
 *     2. No loading state to build. Because the data is present at
 *        render time, `CountryPicker` has no "loading" branch, no
 *        suspense boundary, no skeleton. Simpler component, less
 *        to get wrong.
 *
 *     3. Cache alignment. `fetchAdminCountryPicker` goes through
 *        `authedApiFetch` (`cache: 'no-store'`) -- the same cache
 *        policy every other admin read uses. Fetching here means
 *        the policy lives in one layer, not duplicated in a client
 *        `useEffect`.
 *
 * ---------------------------------------------------------------------
 * METADATA
 * ---------------------------------------------------------------------
 *
 *   Static title only. The admin console is not indexed.
 */

import type { Metadata } from 'next';

import { AdminPageHeader } from '../../../../../components/admin/AdminPageHeader';
import { AdminRouteWrapper } from '../../../../../components/admin/AdminRouteWrapper';
import { CountryPicker } from '../../../../../components/admin/CountryPicker';
import { fetchAdminCountryPicker } from '../../../../../lib/admin-countries';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Enable a country - Admin',
  description: 'Turn on a market the platform will operate in.',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function EnableCountryPage() {
  // Fetch the picker catalog server-side. Every ISO country that is
  // not currently active, sorted alphabetically by name, annotated
  // with a `currencySupported` flag. See
  // `admin-country.service.ts` `listPickerCatalog` for the
  // composition rules.
  //
  // The fetch throws on any API failure -- network, timeout, 5xx --
  // and the error bubbles to Next.js's error boundary.
  const entries = await fetchAdminCountryPicker();

  return (
    <AdminRouteWrapper>
      <AdminPageHeader
        backHref="/admin/countries"
        backLabel="Countries"
        title="Enable a country"
        subtitle="Pick a country to turn on. Enabling a market makes it selectable for customers and available to providers. Countries whose currency is not yet supported by the platform appear greyed out."
      />

      <CountryPicker entries={entries} />
    </AdminRouteWrapper>
  );
}