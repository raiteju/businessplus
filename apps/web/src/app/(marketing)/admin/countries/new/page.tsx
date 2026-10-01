/**
 * @businessplus/web -- /admin/countries/new (enable a country)
 *
 * The admin console's country enablement page. A Server Component
 * that fetches the picker catalog, then hands it to the
 * `CountryPicker` Client Component for the interactive search + click
 * flow.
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
 *   The old form still exists as `CountryForm mode="edit"`, used by
 *   `/admin/countries/[id]`. It is no longer used in create mode.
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
 *   Same shape as the sibling pages. The chrome belongs here because
 *   it is route-level; the picker belongs in the Client Component
 *   because it is behavior.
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
 * WHY NO `searchParams`
 * ---------------------------------------------------------------------
 *
 *   The picker's search is CLIENT-SIDE (see `CountryPicker.tsx`
 *   "WHY SEARCH IS CLIENT-SIDE"). There is nothing in the URL to
 *   read -- no pagination, no filter tabs, no saved state. A
 *   `searchParams` prop would be dead weight.
 *
 *   If we ever move search server-side (catalog > ~2000 entries),
 *   this page gains `searchParams`, and `fetchAdminCountryPicker`
 *   gains a `{ search }` param. Until then, nothing.
 *
 * ---------------------------------------------------------------------
 * WHY NO `notFound()` HANDLING
 * ---------------------------------------------------------------------
 *
 *   There is no id in this route. A fetch failure (network, 5xx)
 *   propagates as an `ApiError` and bubbles to Next.js's error
 *   boundary -- the correct UI for "the API is unreachable", and
 *   distinct from "this country does not exist" (which is what
 *   `notFound()` is for, and which this route cannot produce).
 *
 *   Same discipline as every other Server Component that does a
 *   read without a specific id to resolve.
 *
 * ---------------------------------------------------------------------
 * WHY NO `export const dynamic = 'force-dynamic'`
 * ---------------------------------------------------------------------
 *
 *   The parent layout (`admin/layout.tsx`) reads cookies for the
 *   role gate and is already force-dynamic. A page cannot be LESS
 *   dynamic than its parent layout. The fetch here uses
 *   `authedApiFetch` (`cache: 'no-store'`), which is also
 *   sufficient on its own.
 *
 *   The explicit export would be redundant.
 *
 * ---------------------------------------------------------------------
 * THE "ENABLE" VOCABULARY
 * ---------------------------------------------------------------------
 *
 *   The page title is "Enable a country", not "New country". The
 *   subtitle explains what enabling does in one sentence.
 *
 *   Vocabulary matters here. "New country" implies the operator is
 *   creating a country -- a thing the platform has now made
 *   unnecessary. "Enable a country" matches the operation the
 *   server actually performs (create-or-activate, transparent to
 *   the caller) and the mental model the operator should have
 *   ("turn this market on").
 *
 *   The header button on `/admin/countries` is relabeled in the
 *   same commit for the same reason.
 */

import type { Metadata } from 'next';
import Link from 'next/link';

import { CountryPicker } from '../../../../../components/admin/CountryPicker';
import { fetchAdminCountryPicker } from '../../../../../lib/admin-countries';

import styles from './page.module.css';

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
  // and the error bubbles to Next.js's error boundary. See "WHY NO
  // notFound() HANDLING" in the file header.
  const entries = await fetchAdminCountryPicker();

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <Link href="/admin/countries" className={styles.backLink}>
          <span aria-hidden="true">&larr;</span> Countries
        </Link>
        <div>
          <h1 className={styles.title}>Enable a country</h1>
          <p className={styles.subtitle}>
            Pick a country to turn on. Enabling a market makes it
            selectable for customers and available to providers.
            Countries whose currency is not yet supported by the
            platform appear greyed out.
          </p>
        </div>
      </header>

      <CountryPicker entries={entries} />
    </div>
  );
}