/**
 * @businessplus/web -- /admin/cities/[id] (edit city)
 *
 * The admin console's city edit page. A thin Server Component
 * wrapper around `CityForm` (a Client Component).
 *
 * ---------------------------------------------------------------------
 * THE HEADER AND WRAPPER ARE NOW SHARED
 * ---------------------------------------------------------------------
 *
 *   Before this revision, this file carried an inline `<header>` block
 *   with a back link, a title, and an identity meta row (parent
 *   country code + slug + parent name).
 *
 *   The header markup and its styles now live in
 *   `components/admin/AdminPageHeader.tsx`. This file passes four
 *   props and delegates:
 *
 *     backHref   --  '/admin/cities'
 *     backLabel  --  'Cities'
 *     title      --  city.name
 *     subtitle   --  a React fragment containing the identity meta
 *                    (code + slug + parent name).
 *
 *   The route-level wrapper (`.wrapper`) has also been extracted to
 *   `components/admin/AdminRouteWrapper.tsx` so the four create/edit
 *   routes no longer need a companion `page.module.css` file for the
 *   shell.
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
 *   city does not exist".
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
 *   The key forces React to remount the form when EITHER the id OR
 *   the updatedAt changes.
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
 */

import { notFound } from 'next/navigation';

import { AdminPageHeader } from '../../../../../components/admin/AdminPageHeader';
import { AdminRouteWrapper } from '../../../../../components/admin/AdminRouteWrapper';
import { CityForm } from '../../../../../components/admin/CityForm';
import { fetchAdminCityById } from '../../../../../lib/admin-cities';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Route props
// -----------------------------------------------------------------------------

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
    <AdminRouteWrapper>
      <AdminPageHeader
        backHref="/admin/cities"
        backLabel="Cities"
        title={city.name}
        subtitle={
          <div className={styles.identityMeta}>
            <span className={styles.codeBadge}>{city.countryCode}</span>
            <span className={styles.slug}>/{city.slug}</span>
            <span className={styles.parentCountry}>
              in {city.countryName}
            </span>
          </div>
        }
      />

      <CityForm
        key={`${city.id}:${city.updatedAt}`}
        mode="edit"
        city={city}
      />
    </AdminRouteWrapper>
  );
}