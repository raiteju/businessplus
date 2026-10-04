/**
 * @businessplus/web -- /admin/homepage-config
 *
 * The admin console's homepage content editor. Server Component.
 *
 * Reads the singleton homepage-config document and delegates the
 * editable fields to `<HomepageConfigForm>` (a Client Component).
 *
 * ---------------------------------------------------------------------
 * WHY A SERVER COMPONENT (NOT CLIENT)
 * ---------------------------------------------------------------------
 *
 *   Same posture as every other admin page in the console: the page
 *   only READS. It calls `fetchHomepageConfig()` server-side (with
 *   the request's auth cookie available), handles the failure
 *   envelope, and renders a header + the form.
 *
 *   The FORM is a Client Component because it owns draft state for
 *   nineteen fields, a pending flag, and an error banner -- the same
 *   split as `CountryForm`, `BannerForm`, and `PlatformConfigForm`.
 *
 * ---------------------------------------------------------------------
 * WHY THE FORM IS KEYED ON `updatedAt`
 * ---------------------------------------------------------------------
 *
 *   `HomepageConfigForm` seeds its field state from `initial` on
 *   mount. When the operator saves an edit, the Server Action
 *   `updateHomepageConfig` calls `revalidatePath('/', 'layout')`
 *   which re-renders this Server Component with fresh props. Without
 *   a `key`, React would reconcile the existing form instance and
 *   keep its old state -- the operator would still see the pre-save
 *   values even though the server has fresh data.
 *
 *   The `key` forces React to unmount the old instance and mount a
 *   new one seeded from the fresh props. Including `updatedAt` in
 *   the key (not just a constant) means the remount fires on EVERY
 *   save, not only when the operator navigates away and back.
 *
 *   Same pattern as `BannerForm`, `ServiceForm`, `CategoryForm`, and
 *   `CountryForm` in the admin console.
 *
 * ---------------------------------------------------------------------
 * THE FAILURE PATH -- NO `notFound()`
 * ---------------------------------------------------------------------
 *
 *   Unlike the sibling admin detail pages
 *   (`/admin/banners/[id]`, `/admin/services/[id]`), this page does
 *   NOT call `notFound()` on any read result.
 *
 *   WHY: there is no "id does not resolve" branch here. The
 *   homepage-config fetcher returns `HomepageConfig | never` -- it
 *   throws on every failure (see `lib/homepage-config.ts` "WHY NO
 *   `null` RETURN"). The one failure mode the backend can produce
 *   for a missing singleton is `HOMEPAGE_CONFIG_NOT_FOUND` (500), a
 *   boot-time invariant violation that should surface as a loud
 *   error with an actionable message -- not as a generic 404 page.
 *
 *   An unhandled throw from this page reaches Next.js's error
 *   boundary and renders the framework's error UI. In development
 *   that shows the full stack; in production it renders the
 *   nearest `error.tsx` if one exists. Either is the honest response
 *   to "the seed did not run".
 *
 * ---------------------------------------------------------------------
 * WHY NO `dynamic = 'force-dynamic'` ON THIS FILE
 * ---------------------------------------------------------------------
 *
 *   The parent `(marketing)/admin/layout.tsx` reads cookies for the
 *   admin role gate, so it is already `force-dynamic`. A page cannot
 *   be LESS dynamic than its layout -- the framework propagates the
 *   dynamic posture downward. Declaring it here would be redundant.
 *
 *   `authedApiFetch` uses `cache: 'no-store'` by default anyway, so
 *   even if the layout ever stopped being force-dynamic, the read
 *   would still hit the API on every render.
 *
 * ---------------------------------------------------------------------
 * RELATIVE IMPORT DEPTH
 * ---------------------------------------------------------------------
 *
 *   This file lives at
 *   `apps/web/src/app/(marketing)/admin/homepage-config/page.tsx`.
 *
 *   The directory is FOUR levels below `src/`:
 *
 *     homepage-config/  ->  admin/  ->  (marketing)/  ->  app/  ->  src/
 *
 *   Therefore reaching `src/lib/` or `src/components/` requires
 *   exactly FOUR `../` segments:
 *
 *     ../../../../lib/homepage-config
 *     ../../../../components/admin/HomepageConfigForm
 *
 *   AN EARLIER REVISION OF THIS FILE USED FIVE `../` -- one level
 *   too deep, resolving to `apps/web/lib/...` and
 *   `apps/web/components/...`, neither of which exists. The
 *   typechecker caught it as `TS2307: Cannot find module`. Same
 *   depth discipline as `admin/banners/page.tsx` (four) vs
 *   `admin/banners/[id]/page.tsx` (five) -- the presence of a
 *   dynamic-segment folder is what changes the count.
 */

import { HomepageConfigForm } from '../../../../components/admin/HomepageConfigForm';
import { fetchHomepageConfig } from '../../../../lib/homepage-config';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function HomepageConfigRoute() {
  // Throws `ApiError` on every failure. See "THE FAILURE PATH" in the
  // file header for why there is no `try/catch` here -- the error
  // boundary is the correct place to render the missing-singleton
  // diagnosis.
  const config = await fetchHomepageConfig();

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <h1 className={styles.title}>Homepage config</h1>
        <p className={styles.subtitle}>
          The marketing copy that appears on the public homepage.
          Section order and layout stay in code; the words inside
          each section are editable here.
        </p>
      </header>

      {/*
       * The form is keyed on `updatedAt` so a successful save
       * triggers a remount with fresh seeds. See "WHY THE FORM IS
       * KEYED ON `updatedAt`" in the file header.
       */}
      <HomepageConfigForm
        key={config.updatedAt}
        initial={config}
      />
    </div>
  );
}