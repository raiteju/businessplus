/**
 * @businessplus/web -- /admin/banners/new (create)
 *
 * Server Component. Renders the create-mode page shell and delegates
 * the form itself to `<BannerForm>` (a Client Component).
 *
 * ---------------------------------------------------------------------
 * WHY A SERVER COMPONENT PAGE + CLIENT FORM
 * ---------------------------------------------------------------------
 *
 *   The same split as every admin create/edit page in this codebase
 *   (`admin/services/new/page.tsx`, `admin/categories/new/page.tsx`).
 *
 *   The PAGE is a Server Component because:
 *
 *     - The admin layout already fetched the current user (the role
 *       gate above this route reads cookies and rejects non-admins).
 *       The page does not need to re-read auth.
 *
 *     - The city picker needs the full list of active cities grouped
 *       by country. That list is a server-side fetch
 *       (`fetchAllCitiesGrouped`) which is cached for an hour at the
 *       fetch layer -- doing it here avoids a client-side loading
 *       state for a list that never changes between sessions.
 *
 *     - No interactivity exists at the page level. The shell is
 *       static: a title, a subtitle, a "Back to banners" link, then
 *       the form.
 *
 *   The FORM is a Client Component because:
 *
 *     - It owns draft state for nine fields (slot, city, image,
 *       altText, linkUrl, openInNewTab, campaignTag, startsAt,
 *       endsAt, priority).
 *
 *     - It calls the create Server Action on submit and needs a
 *       pending state and error banner.
 *
 *     - It embeds a media picker (Cloudinary upload + library
 *       picker) -- inherently client-side.
 *
 *   Splitting at the page/form boundary means the city list crosses
 *   the boundary ONCE as a prop, and none of the mutable form state
 *   leaks up into the RSC tree.
 *
 * ---------------------------------------------------------------------
 * WHY THE CITY LIST IS FETCHED HERE, NOT IN THE FORM
 * ---------------------------------------------------------------------
 *
 *   `fetchAllCitiesGrouped()` is a server-only fetcher -- it uses
 *   `apiFetch` which reads the request-scoped `NEXT_PUBLIC_API_URL`
 *   and runs on the server. A Client Component cannot call it
 *   directly.
 *
 *   Two alternatives were considered and rejected:
 *
 *     1. A SERVER ACTION that returns the grouped list on mount.
 *        This is the pattern `ServiceMediaManager` uses for the
 *        media library -- but that library is unbounded, so lazy
 *        fetch is correct there. The city list is bounded (10
 *        cities today, ~50 at maturity) and cached for an hour. A
 *        lazy fetch would add a loading state and a client-side
 *        round trip for a list the page could have shipped in its
 *        initial payload.
 *
 *     2. A DIRECT CLIENT FETCH to `/api/v1/geo/cities`. This would
 *        need the auth cookie, which is `httpOnly` and unreadable
 *        from the browser. It would also bypass the fetch cache --
 *        hitting the API on every form render.
 *
 *   Fetching here and passing as a prop is the honest shape for a
 *   list this size and this stability.
 *
 * ---------------------------------------------------------------------
 * WHY THERE IS NO `key` ON BannerForm
 * ---------------------------------------------------------------------
 *
 *   Every other admin edit form in this codebase (`ServiceForm`,
 *   `CategoryForm`, `CountryForm`) is keyed on the row's
 *   `${id}:${updatedAt}` pair so a server-side change to the row
 *   forces a remount with fresh seeds. That pattern exists because
 *   the edit pages refresh the RSC tree after save.
 *
 *   THE CREATE PAGE HAS NO ROW TO KEY ON. There is no `updatedAt`
 *   to compare; the form starts empty every time the page renders.
 *   If the operator navigates away and back, the page re-renders
 *   from scratch with empty fields -- which is exactly what they
 *   expect on a create screen.
 *
 *   The `key` pattern remains in the EDIT page (a later file in
 *   this slice).
 *
 * ---------------------------------------------------------------------
 * WHAT THIS PAGE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No auth check. The admin layout above this route reads the
 *     cookie and rejects non-admins before this page renders.
 *
 *   - No client state. Every interactive element lives in the form.
 *
 *   - No breadcrumbs. Same discipline as every other admin page in
 *     the console -- the sidebar carries the section identity, and
 *     the page's `<h1>` carries the specific view.
 *
 *   - No "cancel" affordance at the page level. The form owns its
 *     action buttons (Save / Cancel) so the two live next to each
 *     other visually. The "Back to banners" link at the top is a
 *     secondary escape hatch for a mis-click.
 */

import Link from 'next/link';

import { BannerForm } from '../../../../../components/admin/BannerForm';
import { fetchAllCitiesGrouped } from '../../../../../lib/geo';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function NewBannerRoute() {
  // The city picker's data source. Cached at the fetch layer for
  // an hour under the `'geo'` tag -- see `lib/geo.ts` "CACHING".
  //
  // The list is bounded (one entry per active country, plus their
  // active cities) and stable across requests. Fetching here avoids
  // a client-side loading state on a screen the operator expects
  // to be immediately usable.
  const cityGroups = await fetchAllCitiesGrouped();

  return (
    <div className={styles.wrapper}>
      <nav className={styles.breadcrumb} aria-label="Breadcrumb">
        <Link href="/admin/banners" className={styles.breadcrumbLink}>
          ← Back to banners
        </Link>
      </nav>

      <header className={styles.header}>
        <h1 className={styles.title}>New banner</h1>
        <p className={styles.subtitle}>
          Pick a slot, optionally a city, and set a time window. New
          banners are created active — use the banner detail page to
          turn one off without deleting it.
        </p>
      </header>

      <BannerForm mode="create" cityGroups={cityGroups} />
    </div>
  );
}