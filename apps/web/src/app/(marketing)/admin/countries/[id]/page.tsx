/**
 * @businessplus/web -- /admin/countries/[id] (edit country)
 *
 * The admin console's country edit page. A thin Server Component
 * wrapper around `CountryForm` (a Client Component).
 *
 * ---------------------------------------------------------------------
 * THE HEADER AND WRAPPER ARE NOW SHARED
 * ---------------------------------------------------------------------
 *
 *   Before this revision, this file carried an inline `<header>` block
 *   with a back link, a title, an identity meta row (code + slug), and
 *   a cross-link to the city list.
 *
 *   The header markup and its styles now live in
 *   `components/admin/AdminPageHeader.tsx`. This file passes four
 *   props and delegates:
 *
 *     backHref   --  '/admin/countries'
 *     backLabel  --  'Countries'
 *     title      --  country.name
 *     subtitle   --  a React fragment containing the identity meta
 *                    (code + slug) and the cross-link.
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
 *   country does not exist".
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
 *   The key forces React to remount the form when EITHER the id OR
 *   the updatedAt changes. A new key -> new instance -> fresh
 *   useState seed -> the form reflects the current server state.
 *
 * ---------------------------------------------------------------------
 * CROSS-LINK TO THE CITY LIST
 * ---------------------------------------------------------------------
 *
 *   The header now renders a "View cities in this country" link
 *   pointing at `/admin/cities?countryId=<id>`. The city list page
 *   detects the `?countryId=` param and renders a scope banner
 *   above the filter tabs ("Showing cities in Germany (DE)."),
 *   with a "Show all cities" escape hatch.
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

import { AdminPageHeader } from '../../../../../components/admin/AdminPageHeader';
import { AdminRouteWrapper } from '../../../../../components/admin/AdminRouteWrapper';
import { CountryForm } from '../../../../../components/admin/CountryForm';
import { fetchAdminCountryById } from '../../../../../lib/admin-countries';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Route props
// -----------------------------------------------------------------------------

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
    <AdminRouteWrapper>
      <AdminPageHeader
        backHref="/admin/countries"
        backLabel="Countries"
        title={country.name}
        subtitle={
          <div className={styles.identity}>
            <div className={styles.identityMeta}>
              <span className={styles.codeBadge}>{country.code}</span>
              <span className={styles.slug}>/{country.slug}</span>
            </div>
            <Link
              href={`/admin/cities?countryId=${country.id}`}
              className={styles.crossLink}
            >
              View cities in this country{' '}
              <span aria-hidden="true">&rarr;</span>
            </Link>
          </div>
        }
      />

      <CountryForm
        key={`${country.id}:${country.updatedAt}`}
        country={country}
      />
    </AdminRouteWrapper>
  );
}