/**
 * @businessplus/web -- /admin/cities/new (create a city)
 *
 * The admin console's city creation page. A Server Component that
 * fetches the ACTIVE-countries list, then hands it to the `CityForm`
 * Client Component for the interactive form flow.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS PAGE IS (AND IS NOT)
 * ---------------------------------------------------------------------
 *
 *   This is a FORM, not a picker. Unlike `/admin/countries/new`,
 *   which presents the canonical ISO list and lets the operator
 *   turn an entry on, cities have NO closed reference list to draw
 *   from. The operator types the name, slug, coordinates, radius,
 *   and timezone by hand.
 *
 *   The vocabulary follows: the title is "New city" and the header
 *   button on `/admin/cities` reads "New city" -- not "Enable".
 *   Same distinction the country slice documents in the opposite
 *   direction. See `admin/countries/new/page.tsx` "THE ENABLE
 *   VOCABULARY" for the country-side reasoning.
 *
 * ---------------------------------------------------------------------
 * WHY THIS PAGE IS SO SMALL
 * ---------------------------------------------------------------------
 *
 *   All interactive work -- field state, submit handler, error
 *   banner, pending state -- lives in `CityForm.tsx`. This file
 *   exists only to:
 *
 *     1. Provide the route segment (`/admin/cities/new`).
 *     2. Fetch the active-countries list server-side (one
 *        round-trip, no client waterfall).
 *     3. Render page chrome (back link, title, subtitle).
 *     4. Hand off to `<CityForm mode="create" countries={...} />`.
 *
 *   Same shape as every sibling admin create/edit page. The chrome
 *   belongs here because it is route-level; the form belongs in
 *   the Client Component because it is behavior.
 *
 * ---------------------------------------------------------------------
 * WHY THE ACTIVE-COUNTRIES LIST IS FETCHED HERE
 * ---------------------------------------------------------------------
 *
 *   The form needs a list of VALID PARENT countries for its
 *   `<select>`. Only ACTIVE countries are valid parents -- the
 *   service rejects a create under an inactive country with
 *   `PARENT_COUNTRY_NOT_ACTIVE`. Filtering the picker to active
 *   countries makes that failure mode UNREACHABLE in the happy
 *   path; the server guard exists for the API-direct caller.
 *
 *   We fetch it here, server-side, for the same three reasons the
 *   country `new` page fetches its picker catalog here:
 *
 *     1. Single round-trip. The server fetches while rendering the
 *        page; the client receives a fully-populated prop on first
 *        paint. No flash of empty `<select>`.
 *
 *     2. No loading state to build. `CityForm` has no "loading"
 *        branch, no suspense boundary, no skeleton.
 *
 *     3. Cache alignment. `fetchAdminCountries` goes through
 *        `authedApiFetch` (`cache: 'no-store'`) -- the same policy
 *        every other admin read uses.
 *
 * ---------------------------------------------------------------------
 * WHY pageSize=100 (AND WHY THAT CEILING IS ACCEPTABLE TODAY)
 * ---------------------------------------------------------------------
 *
 *   The admin countries list endpoint caps `pageSize` at 100
 *   server-side. We request the maximum in one call and use the
 *   returned array directly.
 *
 *   Today the platform has SIX active countries (AE, US, NP, DE,
 *   AU, AX). Even the full ISO 3166-1 reference set is 249 entries
 *   -- so a single page suffices at launch and for the foreseeable
 *   future.
 *
 *   If the platform ever has more than 100 active countries, this
 *   becomes a paging problem: the `<select>` would silently omit
 *   the tail. At that point, the fix is a searchable picker (like
 *   `CountryPicker`) rather than a native `<select>`. Tracked as
 *   a follow-up the moment active-country count approaches 100 --
 *   not worth engineering against today.
 *
 * ---------------------------------------------------------------------
 * WHY NO `searchParams`
 * ---------------------------------------------------------------------
 *
 *   The city form has no URL-driven state. There is nothing to
 *   read -- no filter, no pre-filled country from a deep link.
 *   A `searchParams` prop would be dead weight.
 *
 *   If a future slice wants `/admin/cities/new?countryId=X` as a
 *   pre-fill entry point (e.g. from a "Create a city in Germany"
 *   link on the country detail page), this page gains
 *   `searchParams` and threads the initial `countryId` into
 *   `CityForm`'s default state. Until then, nothing.
 *
 * ---------------------------------------------------------------------
 * WHY NO `notFound()` HANDLING
 * ---------------------------------------------------------------------
 *
 *   There is no id in this route. A fetch failure (network, 5xx)
 *   propagates as an `ApiError` and bubbles to Next.js's error
 *   boundary -- the correct UI for "the API is unreachable", and
 *   distinct from "this city does not exist" (which is what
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
 */

import type { Metadata } from 'next';
import Link from 'next/link';

import { CityForm } from '../../../../../components/admin/CityForm';
import { fetchAdminCountries } from '../../../../../lib/admin-countries';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'New city - Admin',
  description: 'Add a market the platform will operate in.',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function NewCityPage() {
  // Fetch active countries for the parent-country <select>. See
  // "WHY THE ACTIVE-COUNTRIES LIST IS FETCHED HERE" and "WHY
  // pageSize=100" in the file header.
  //
  // The fetch throws on any API failure -- network, timeout, 5xx --
  // and the error bubbles to Next.js's error boundary. See "WHY NO
  // notFound() HANDLING" in the file header.
  const countriesResult = await fetchAdminCountries({
    isActive: true,
    pageSize: 100,
  });

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <Link href="/admin/cities" className={styles.backLink}>
          <span aria-hidden="true">&larr;</span> Cities
        </Link>
        <div>
          <h1 className={styles.title}>New city</h1>
          <p className={styles.subtitle}>
            Add a city to an active country. The city becomes
            selectable by customers and available to providers in
            that market once it is active.
          </p>
        </div>
      </header>

      <CityForm mode="create" countries={countriesResult.countries} />
    </div>
  );
}