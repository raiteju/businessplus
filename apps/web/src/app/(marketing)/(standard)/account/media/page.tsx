/**
 * @businessplus/web - account media library page
 *
 * Renders `/account/media` -- the signed-in user's full asset library.
 * Every image, video, and document the user has uploaded through any
 * surface in the app (avatars, review photos, quotation attachments)
 * appears here. From this page the user can browse, inspect, and
 * delete their uploads.
 *
 * ---------------------------------------------------------------------
 * ROUTE PLACEMENT -- (standard), NOT (auth)
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `/account/profile`: this is a signed-in
 *   settings page, not an auth-page. It inherits the marketing
 *   chrome (header, footer) that every other signed-in surface
 *   carries. `(auth)` remains reserved for the chrome-less modal
 *   pages (`/login`, `/register`, `/signup`).
 *
 * ---------------------------------------------------------------------
 * ROLE -- ANY SIGNED-IN USER
 * ---------------------------------------------------------------------
 *
 *   The media registry is user-scoped, not role-scoped -- a customer,
 *   provider, and admin all see only their own uploads. There is no
 *   role gate beyond "signed in". A provider who types this URL
 *   sees a working library; the same providers who uploaded
 *   quotation attachments and avatars land here to manage them.
 *
 *   `/provider/profile` remains the provider-specific settings page
 *   (base city, services, radius). This page is complementary, not
 *   competing: it is the ONE place to see and delete every asset,
 *   regardless of where in the app it was uploaded.
 *
 * ---------------------------------------------------------------------
 * PAGE SIZE -- 60, NOT THE DEFAULT 24
 * ---------------------------------------------------------------------
 *
 *   `fetchMyUploads` defaults to 24 items per page (matching the
 *   picker's grid density). The library page overrides to 60:
 *
 *     - This is a BROWSE surface. A user who opens their library
 *       expects to see everything they have, not a small slice with
 *       a pagination control. 60 fills 10 rows at 6 columns on
 *       desktop, or 30 rows at 2 columns on mobile -- a reasonable
 *       "enough that you don't miss things" cutoff.
 *
 *     - 60 is still well under the API's `MAX_PAGE_SIZE` (100). We
 *       are not pushing the ceiling; we are picking a density that
 *       matches the browsing intent.
 *
 *     - Pagination controls for this page are a follow-up slice.
 *       Until they ship, the honest posture is "show up to 60 and
 *       note the total". A user with more than 60 uploads sees the
 *       first 60 and the total count; adding pagination is a
 *       mechanical change to this file plus a new component.
 *
 * ---------------------------------------------------------------------
 * WHY getCurrentUser CAN BE CALLED AGAIN HERE
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `/account/profile`: `getCurrentUser()` is
 *   wrapped in `React.cache()`, so the `(standard)` layout's call and
 *   this page's call are one HTTP request within the same render.
 *   Zero additional latency; the two calls return identical data.
 *
 * ---------------------------------------------------------------------
 * WHY A NULL USER REDIRECTS TO `/` AND NOT TO `/login`
 * ---------------------------------------------------------------------
 *
 *   Same posture as every other signed-in page in the app. Auth is
 *   modal-only; the homepage hosts the "Sign In" button. A visitor
 *   who bookmarks this URL and visits it signed-out lands on the
 *   homepage and can open the modal from there.
 *
 * ---------------------------------------------------------------------
 * IMPORT DEPTH -- FIVE LEVELS UP
 * ---------------------------------------------------------------------
 *
 *   This file lives at:
 *     apps/web/src/app/(marketing)/(standard)/account/media/page.tsx
 *
 *   To reach `src/lib/*` or `src/components/*`, the path climbs:
 *     media -> account -> (standard) -> (marketing) -> app -> src
 *   That is five `../`. A sixth level lands at `apps/web/`, which has
 *   no `lib/` or `components/` directory.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   No `'use client'`. The page fetches the initial page of assets
 *   server-side and renders a shell. The interactive sub-tree (the
 *   grid with delete buttons) is isolated to `<MediaLibraryGrid>`,
 *   a Client Component.
 *
 *   The fetch happens here (not in the client) so the first paint
 *   already contains the assets -- no loading spinner on initial
 *   render, no client-side waterfall. Deletes flow through the
 *   Server Action + `router.refresh()` cycle, which re-renders this
 *   page and refetches with the updated list.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS FILE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No filter UI. The library shows every asset type. The API
 *     accepts `resourceTypes` for a reason, but the correct filter
 *     affordance (tabs? chips? a dropdown?) is a design decision
 *     that belongs with the library's first usability pass -- not
 *     guessed at in the initial slice.
 *
 *   - No pagination controls. See the "PAGE SIZE" section. If the
 *     user has more than 60 uploads, the grid header shows
 *     "showing N of TOTAL" so the truncation is honest.
 *
 *   - No upload affordance. Uploads happen at the point of use --
 *     avatar picker, review photo picker, quotation attachment
 *     picker. A "upload anything" button on the library page would
 *     produce orphaned assets (uploaded but referenced nowhere),
 *     which is the exact problem the registry exists to prevent.
 */

import type { Metadata } from 'next';

import { redirect } from 'next/navigation';

import { MediaLibraryGrid } from '../../../../../components/shared/MediaLibraryGrid';
import { getCurrentUser } from '../../../../../lib/auth';
import { fetchMyUploads } from '../../../../../lib/media';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * The library page's page size. See "PAGE SIZE" in the file header
 * for the reasoning behind 60.
 *
 * MUST stay at or below the API's `MAX_PAGE_SIZE` (100). 60 leaves
 * headroom for a future user-configurable density (24, 60, 100)
 * without hitting the cap.
 */
const LIBRARY_PAGE_SIZE = 60;

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Media library',
  description:
    'Every photo, video, and document you have uploaded. Reuse them anywhere in the app.',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function AccountMediaPage() {
  const user = await getCurrentUser();
  if (user === null) {
    redirect('/');
  }

  // Server-side fetch. A `null` return means the visitor is signed
  // out between the `getCurrentUser()` check and this call -- a race
  // that is possible but exceedingly rare. The grid renders the
  // empty state in either case, so no additional guard is needed.
  const initialPage = await fetchMyUploads({
    page: 1,
    pageSize: LIBRARY_PAGE_SIZE,
  });

  return (
    <div className="container">
      <header className={styles.header}>
        <h1 className={styles.title}>Media library</h1>
        <p className={styles.subtitle}>
          Every photo, video, and document you have uploaded.
          Reuse them anywhere in the app.
        </p>
      </header>

      <div className={styles.card}>
        <MediaLibraryGrid initialPage={initialPage} />
      </div>
    </div>
  );
}