/**
 * @businessplus/web -- /admin/banners/new (create)
 *
 * Server Component. Renders the create-mode page shell and delegates
 * the form itself to `<BannerForm>` (a Client Component).
 *
 * ---------------------------------------------------------------------
 * THE HEADER AND WRAPPER ARE NOW SHARED
 * ---------------------------------------------------------------------
 *
 *   Before this revision, this file carried an inline `<nav>` for the
 *   breadcrumb and an `<header>` block with an `<h1>` and a subtitle
 *   paragraph. So did the sibling create/edit routes.
 *
 *   The header markup and its styles now live in
 *   `components/admin/AdminPageHeader.tsx` and
 *   `components/admin/AdminPageHeader.module.css`. This file passes
 *   four props and delegates:
 *
 *     backHref   --  '/admin/banners'
 *     backLabel  --  'Banners'
 *     title      --  'New banner'
 *     subtitle   --  the prose paragraph describing banner creation
 *
 *   The route-level wrapper (`.wrapper`) has also been extracted to
 *   `components/admin/AdminRouteWrapper.tsx` so the four create/edit
 *   routes no longer need a companion `page.module.css` file.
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
 *       static: a title, a subtitle, a back link, then the form.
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
 * ---------------------------------------------------------------------
 * METADATA
 * ---------------------------------------------------------------------
 *
 *   Static title only. The admin console is not indexed.
 */

import { AdminPageHeader } from '../../../../../components/admin/AdminPageHeader';
import { AdminRouteWrapper } from '../../../../../components/admin/AdminRouteWrapper';
import { BannerForm } from '../../../../../components/admin/BannerForm';
import { fetchAllCitiesGrouped } from '../../../../../lib/geo';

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
    <AdminRouteWrapper>
      <AdminPageHeader
        backHref="/admin/banners"
        backLabel="Banners"
        title="New banner"
        subtitle="Pick a slot, optionally a city, and set a time window. New banners are created active — use the banner detail page to turn one off without deleting it."
      />

      <BannerForm mode="create" cityGroups={cityGroups} />
    </AdminRouteWrapper>
  );
}