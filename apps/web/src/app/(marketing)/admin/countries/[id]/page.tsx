/**
 * @businessplus/web -- /admin/countries/[id] (edit country)
 *
 * The admin console's country edit page. A thin Server Component
 * wrapper around `CountryForm` (a Client Component).
 *
 * ---------------------------------------------------------------------
 * 404 -> notFound()
 * ---------------------------------------------------------------------
 *
 *   `fetchAdminCountryById` returns null when the id does not
 *   resolve to a document. That null is the "this URL is stale or
 *   wrong" signal -- a hand-edited URL, a bookmark after cleanup,
 *   a stale link from an old tab.
 *
 *   Calling `notFound()` lets Next.js render its standard 404 UI
 *   for this route segment. Every OTHER failure mode from the
 *   fetcher (network, timeout, 5xx, malformed response) propagates
 *   as an ApiError and bubbles to the error boundary -- exactly
 *   the right UI for "the API is unreachable", distinct from "this
 *   country does not exist". Do not wrap the fetch in a try/catch;
 *   the two failure classes need different UIs and the framework
 *   already routes them correctly.
 *
 * ---------------------------------------------------------------------
 * WHY <CountryForm> IS KEYED ON `${country.id}:${country.updatedAt}`
 * ---------------------------------------------------------------------
 *
 *   The form seeds four `useState` hooks (name, currency, slug,
 *   isActive) from the country prop in their initializers. React
 *   runs useState initializers on FIRST MOUNT ONLY -- not on prop
 *   changes. After a successful edit, `router.refresh()` re-renders
 *   this Server Component and passes a NEW `country` prop -- but
 *   React reuses the form instance (same tree position, same
 *   component type) and does NOT re-run the initializers.
 *
 *   Without a key, the form's local field values would silently
 *   diverge from the server state after any refresh that was not
 *   triggered by the form's own submit. Concrete scenarios:
 *
 *     - The operator opens the edit page in two tabs. They save in
 *       tab A. Tab B refreshes (via some future revalidation) and
 *       receives the new country data -- but the form still shows
 *       the OLD values until the operator manually reloads.
 *
 *     - A future cross-cutting feature (live collaboration,
 *       websocket push) changes the country out from under the
 *       form. The refresh delivers the new data; the form ignores
 *       it.
 *
 *   The key forces React to remount the form when EITHER the id OR
 *   the updatedAt changes. A new key -> new instance -> fresh
 *   useState seed -> the form reflects the current server state.
 *
 *   WHY `updatedAt` RATHER THAN A CHECKSUM OF THE FIELDS: because
 *   `updatedAt` changes on EVERY successful write, and the only
 *   thing we actually care about is "did the server-side state
 *   change since we last saw it?". Mongoose's `timestamps: true`
 *   guarantees `updatedAt` is bumped by every `findByIdAndUpdate`,
 *   even a no-op PATCH. So `updatedAt` is the most precise
 *   available signal.
 *
 *   WHY NOT JUST `id`: because the ID never changes on an edit.
 *   Keying only on id would mean the form never remounts after a
 *   successful edit -- the exact bug this key exists to prevent.
 *
 *   Same pattern as `admin/users/[id]/page.tsx`'s
 *   `key={`${user.id}:${user.role}`}` and
 *   `admin/providers/[id]/page.tsx`'s
 *   `key={`${provider.id}:${provider.verificationStatus}`}`.
 *
 * ---------------------------------------------------------------------
 * CROSS-LINK TO THE CITY LIST (SHIPPED THIS SLICE)
 * ---------------------------------------------------------------------
 *
 *   The header now renders a "View cities in this country" link
 *   pointing at `/admin/cities?countryId=<id>`. The city list page
 *   detects the `?countryId=` param and renders a scope banner
 *   above the filter tabs ("Showing cities in Germany (DE)."),
 *   with a "Show all cities" escape hatch.
 *
 *   The link is a FORWARD navigation to a related resource, not a
 *   back link -- so it renders at the BOTTOM of the header, uses
 *   the forward arrow (after the text), and takes the blue
 *   register the filter tabs use. The back link at the top of the
 *   header stays grey and reads as "go up"; this link reads as
 *   "go deeper into this country's data".
 *
 *   WHY A QUERY PARAM, NOT A NESTED ROUTE
 *
 *     `/admin/cities?countryId=X` was chosen over
 *     `/admin/countries/X/cities`:
 *
 *       1. The city list page already exists at `/admin/cities`
 *          (shipped this slice) and already accepts
 *          `?countryId=`. The link is a one-line addition, no new
 *          route file, no new layout.
 *
 *       2. The city list is the SAME page regardless of scope.
 *          The country-scope banner is a filter, not a different
 *          page. A nested route would duplicate the list markup.
 *
 *       3. The escape hatch is trivial -- "Show all cities" drops
 *          the query param and lands on the unfiltered list.
 *
 *     If a genuine "country workspace" surface ever lands (charts,
 *     aggregate metrics, city-creation shortcuts scoped to one
 *     country), a nested route starts to earn its keep. Today it
 *     is a filter, not a workspace.
 *
 * ---------------------------------------------------------------------
 * WHY NO REDIRECT-ON-SUCCESS LOGIC HERE
 * ---------------------------------------------------------------------
 *
 *   The form's own `handleSubmit` calls `router.refresh()` on
 *   success. This page never sees the result of the submission; it
 *   just re-renders with fresh props when the refresh fires.
 *
 * ---------------------------------------------------------------------
 * WHY NO `export const dynamic = 'force-dynamic'`
 * ---------------------------------------------------------------------
 *
 *   The parent layout is already force-dynamic (it reads cookies
 *   for the role gate), and `authedApiFetch` uses `cache: 'no-store'`
 *   by default. A page cannot be LESS dynamic than its layout, and
 *   this page's fetch is not cached to begin with.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No form fields. All fields are in `CountryForm`.
 *   - No validation. All validation is in `CountryForm`.
 *   - No Server Action calls. All mutations go through the form.
 *   - No delete affordance. Deactivation (`isActive: false`) is
 *     the terminal operation -- see the shared-types file header.
 */

import Link from 'next/link';
import { notFound } from 'next/navigation';

import { CountryForm } from '../../../../../components/admin/CountryForm';
import { fetchAdminCountryById } from '../../../../../lib/admin-countries';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Route props
// -----------------------------------------------------------------------------

/**
 * Next.js 16 route props for a dynamic segment. `params` is a
 * Promise that resolves to the segment's typed payload; awaiting it
 * inside the component body is the current App Router contract.
 */
interface CountryDetailRouteProps {
  readonly params: Promise<{ readonly id: string }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function CountryDetailRoute({
  params,
}: CountryDetailRouteProps) {
  const { id } = await params;

  const country = await fetchAdminCountryById(id);

  if (country === null) {
    notFound();
  }

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <Link href="/admin/countries" className={styles.backLink}>
          <span aria-hidden="true">&larr;</span> Countries
        </Link>

        <div className={styles.identity}>
          <h1 className={styles.title}>{country.name}</h1>
          <div className={styles.identityMeta}>
            <span className={styles.codeBadge}>{country.code}</span>
            <span className={styles.slug}>/{country.slug}</span>
          </div>
        </div>

        <Link
          href={`/admin/cities?countryId=${country.id}`}
          className={styles.crossLink}
        >
          View cities in this country{' '}
          <span aria-hidden="true">&rarr;</span>
        </Link>
      </header>

      <CountryForm
        key={`${country.id}:${country.updatedAt}`}
        country={country}
      />
    </div>
  );
}