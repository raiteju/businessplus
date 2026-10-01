/**
 * @businessplus/web -- /admin/countries/[id] (edit country)
 *
 * The admin console's country edit page. A thin Server Component
 * wrapper around the shared `CountryForm` Client Component (in
 * `mode: 'edit'`).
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
 *   already routes them correctly. Same discipline as the sibling
 *   detail pages.
 *
 * ---------------------------------------------------------------------
 * WHY <CountryForm> IS KEYED ON `${country.id}:${country.updatedAt}`
 * ---------------------------------------------------------------------
 *
 *   The form seeds five `useState` hooks (code, name, currency,
 *   slug, isActive) from the country prop in their initializers.
 *   React runs useState initializers on FIRST MOUNT ONLY -- not on
 *   prop changes. After a successful edit, `router.refresh()`
 *   re-renders this Server Component and passes a NEW `country`
 *   prop -- but React reuses the form instance (same tree position,
 *   same component type) and does NOT re-run the initializers.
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
 *   even a no-op PATCH that only re-writes the same values. So
 *   `updatedAt` is the most precise available signal.
 *
 *   WHY NOT JUST `id`: because the ID never changes on an edit.
 *   Keying only on id would mean the form never remounts after a
 *   successful edit -- the exact bug this key exists to prevent.
 *
 *   Same pattern as `admin/users/[id]/page.tsx`'s
 *   `key={`${user.id}:${user.role}`}` and `admin/providers/[id]/
 *   page.tsx`'s `key={`${provider.id}:${provider.verificationStatus}`}`.
 *   Those keyed on the field the panel mutated; this page keys on
 *   the field the SERVER bumps on any mutation, because the form
 *   mutates several fields at once.
 *
 * ---------------------------------------------------------------------
 * WHY NO REDIRECT-ON-SUCCESS LOGIC HERE
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `/admin/countries/new/page.tsx`. The form's
 *   own `handleSubmit` calls `router.refresh()` on success (edit
 *   mode). This page never sees the result of the submission; it
 *   just re-renders with fresh props when the refresh fires.
 *
 * ---------------------------------------------------------------------
 * WHY NO `export const dynamic = 'force-dynamic'`
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the sibling detail pages. The parent layout
 *   is already force-dynamic (it reads cookies for the role gate),
 *   and `authedApiFetch` uses `cache: 'no-store'` by default. A
 *   page cannot be LESS dynamic than its layout, and this page's
 *   fetch is not cached to begin with.
 *
 * ---------------------------------------------------------------------
 * WHY NO `generateMetadata`
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the sibling detail pages -- the admin
 *   console is behind a role gate, search engines cannot reach it,
 *   and a second fetch for a value that only appears in a browser
 *   tab is not worth the cost.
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
 *   - No cross-link to Cities. The City CRUD slice is separate
 *     and will eventually add a "View cities in this country"
 *     link. Today, no such route exists to link to.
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
 * Same shape as the sibling detail pages.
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
      </header>

      <CountryForm
        key={`${country.id}:${country.updatedAt}`}
        mode="edit"
        country={country}
      />
    </div>
  );
}