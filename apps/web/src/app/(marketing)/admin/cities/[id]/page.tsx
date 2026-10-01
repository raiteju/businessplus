/**
 * @businessplus/web -- /admin/cities/[id] (edit city)
 *
 * The admin console's city edit page. A thin Server Component
 * wrapper around `CityForm` (a Client Component).
 *
 * ---------------------------------------------------------------------
 * 404 -> notFound()
 * ---------------------------------------------------------------------
 *
 *   `fetchAdminCityById` returns null when the id does not resolve
 *   to a document. That null is the "this URL is stale or wrong"
 *   signal -- a hand-edited URL, a bookmark after cleanup, a stale
 *   link from an old tab.
 *
 *   Calling `notFound()` lets Next.js render its standard 404 UI
 *   for this route segment. Every OTHER failure mode from the
 *   fetcher (network, timeout, 5xx, malformed response) propagates
 *   as an ApiError and bubbles to the error boundary -- exactly
 *   the right UI for "the API is unreachable", distinct from "this
 *   city does not exist". Do not wrap the fetch in a try/catch;
 *   the two failure classes need different UIs and the framework
 *   already routes them correctly.
 *
 * ---------------------------------------------------------------------
 * WHY THE PARENT COUNTRY IS NOT A FORM FIELD
 * ---------------------------------------------------------------------
 *
 *   Unlike `/admin/cities/new`, this page does NOT fetch the
 *   active-countries list. Reason: `countryId` is IMMUTABLE after
 *   creation. The service rejects a DIFFERING `countryId` with
 *   `CITY_COUNTRY_IMMUTABLE` -- see `admin-city.service.ts`
 *   "WHY countryId IS IMMUTABLE". There is no legitimate operation
 *   this form could offer that would produce a valid PATCH with a
 *   changed parent.
 *
 *   A disabled `<select>` was considered and rejected. To render
 *   one, this page would fetch a list of countries purely to
 *   produce a single-option dropdown the operator cannot change.
 *   That is a second round-trip to the API and a heavier form
 *   control, in exchange for zero interactive value. The parent
 *   country renders as read-only display (name + code pill) from
 *   the city's own denormalized fields (`countryName`,
 *   `countryCode`) -- already present on the wire view, already
 *   fetched by the id lookup.
 *
 *   The update payload therefore OMITS `countryId` entirely. The
 *   service's immutability guard fires only on `input.countryId !==
 *   undefined`, so an update that never sends the field cannot
 *   trip it. This is the correct shape, not a workaround.
 *
 * ---------------------------------------------------------------------
 * WHY <CityForm> IS KEYED ON `${city.id}:${city.updatedAt}`
 * ---------------------------------------------------------------------
 *
 *   The form seeds `useState` hooks from the city prop in their
 *   initializers. React runs useState initializers on FIRST MOUNT
 *   ONLY -- not on prop changes. After a successful edit,
 *   `router.refresh()` re-renders this Server Component and passes
 *   a NEW `city` prop -- but React reuses the form instance (same
 *   tree position, same component type) and does NOT re-run the
 *   initializers.
 *
 *   Without a key, the form's local field values would silently
 *   diverge from the server state after any refresh that was not
 *   triggered by the form's own submit.
 *
 *   The key forces React to remount the form when EITHER the id OR
 *   the updatedAt changes. Same pattern as every sibling admin
 *   edit page -- see `admin/countries/[id]/page.tsx` "WHY
 *   <CountryForm> IS KEYED ON `${country.id}:${country.updatedAt}`"
 *   for the full rationale.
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
 *   - No form fields. All fields are in `CityForm`.
 *   - No validation. All validation is in `CityForm`.
 *   - No Server Action calls. All mutations go through the form.
 *   - No delete affordance. Deactivation (`isActive: false`) is
 *     the terminal operation -- see the shared-types file header.
 *   - No "back to parent country" link in the header. The country
 *     detail page's cross-link TO this city list is delivered
 *     separately as part of this slice; the reciprocal navigation
 *     is available via the country code pill on the list row.
 */

import Link from 'next/link';
import { notFound } from 'next/navigation';

import { CityForm } from '../../../../../components/admin/CityForm';
import { fetchAdminCityById } from '../../../../../lib/admin-cities';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Route props
// -----------------------------------------------------------------------------

/**
 * Next.js 16 route props for a dynamic segment. `params` is a
 * Promise that resolves to the segment's typed payload; awaiting it
 * inside the component body is the current App Router contract.
 */
interface CityDetailRouteProps {
  readonly params: Promise<{ readonly id: string }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function CityDetailRoute({
  params,
}: CityDetailRouteProps) {
  const { id } = await params;

  const city = await fetchAdminCityById(id);

  if (city === null) {
    notFound();
  }

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <Link href="/admin/cities" className={styles.backLink}>
          <span aria-hidden="true">&larr;</span> Cities
        </Link>

        <div className={styles.identity}>
          <h1 className={styles.title}>{city.name}</h1>
          <div className={styles.identityMeta}>
            <span className={styles.codeBadge}>{city.countryCode}</span>
            <span className={styles.slug}>/{city.slug}</span>
            <span className={styles.parentCountry}>
              in {city.countryName}
            </span>
          </div>
        </div>
      </header>

      <CityForm
        key={`${city.id}:${city.updatedAt}`}
        mode="edit"
        city={city}
      />
    </div>
  );
}