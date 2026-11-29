/**
 * @businessplus/web -- /admin/banners/[id] (detail + edit)
 *
 * Server Component. Fetches one banner, calls `notFound()` when the
 * id does not resolve, and renders three sections:
 *
 *   1. The shared header.
 *   2. The edit form, delegating to `<BannerForm mode="edit">`.
 *   3. A danger zone at the bottom with `<DeleteBannerButton>`.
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
 *   `components/admin/AdminPageHeader.tsx`. This file passes four
 *   props and delegates:
 *
 *     backHref   --  '/admin/banners'
 *     backLabel  --  'Banners'
 *     title      --  SLOT_LABELS[banner.slot]
 *     subtitle   --  the prose paragraph describing banner editing
 *
 *   The route-level wrapper (`.wrapper`) has also been extracted to
 *   `components/admin/AdminRouteWrapper.tsx` so the four create/edit
 *   routes no longer need a companion `page.module.css` file for the
 *   shell.
 *
 * ---------------------------------------------------------------------
 * WHY A SERVER COMPONENT PAGE + CLIENT FORM
 * ---------------------------------------------------------------------
 *
 *   Same split as `/admin/banners/new`. The page's job is: read the
 *   id, fetch the banner, decide the not-found branch, and fetch the
 *   city list for the picker. The form's job is: own draft state and
 *   call the update Server Action.
 *
 * ---------------------------------------------------------------------
 * WHY notFound() ON NULL
 * ---------------------------------------------------------------------
 *
 *   `fetchAdminBannerById` translates the API's 404 into `null`
 *   (see `lib/admin-banners.ts` "404 -> null ON THE DETAIL FETCH").
 *   The page's policy decision -- "a missing banner is a 404 page" --
 *   is made HERE, not in the fetcher. Same discipline as
 *   `/admin/services/[id]` and `/admin/countries/[id]`.
 *
 * ---------------------------------------------------------------------
 * WHY THE FORM IS KEYED ON ${id}:${updatedAt}
 * ---------------------------------------------------------------------
 *
 *   `BannerForm` seeds its field state from props on mount. When the
 *   operator saves an edit, `handleSubmit` calls `router.refresh()`
 *   which re-renders this Server Component with fresh props. Without
 *   a `key`, React would reconcile the existing form instance and
 *   keep its old state -- the operator would still see the pre-save
 *   values even though the server has fresh data.
 *
 *   The `key` forces React to unmount the old instance and mount a
 *   new one seeded from the fresh props. Including `updatedAt` in
 *   the key (not just `id`) means the remount fires on EVERY save,
 *   not only when the operator navigates between banners.
 *
 * ---------------------------------------------------------------------
 * WHY THE DANGER ZONE IS BELOW THE FORM, NOT INSIDE IT
 * ---------------------------------------------------------------------
 *
 *   The delete button is a SEPARATE action from the form's Save --
 *   different verb, different confirmation, different post-success
 *   navigation (back to the list, not stay on the row). Nesting it
 *   inside `<BannerForm>`'s actions row would visually pair it with
 *   "Save changes" and "Cancel", inviting the mis-click that the
 *   confirm step exists to prevent.
 *
 *   A visually separated danger zone at the bottom is the standard
 *   admin-console idiom. The operator has to scroll past the entire
 *   form to reach it, which is the correct physical distance for a
 *   destructive action.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS PAGE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No auth check. The admin layout gates the whole console.
 *   - No client state. Everything interactive lives in the form or
 *     the delete button.
 *   - No inline preview of the banner. The operator already sees the
 *     image inside the form's picker.
 *   - No history / revisions. Banners do not carry a version
 *     history.
 */

import { notFound } from 'next/navigation';

import { AdminPageHeader } from '../../../../../components/admin/AdminPageHeader';
import { AdminRouteWrapper } from '../../../../../components/admin/AdminRouteWrapper';
import { BannerForm } from '../../../../../components/admin/BannerForm';
import { DeleteBannerButton } from '../../../../../components/admin/DeleteBannerButton';
import { fetchAdminBannerById } from '../../../../../lib/admin-banners';
import { fetchAllCitiesGrouped } from '../../../../../lib/geo';

import styles from './page.module.css';

import type { BannerSlot } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Display definitions
// -----------------------------------------------------------------------------

/**
 * Slot display labels -- duplicated from `BannerForm.tsx` and the
 * list page. The header wants the human-readable form of the banner's
 * slot for the `<h1>`, and the wire carries only the union member.
 *
 * Same "labels live in the render layer" discipline as the other two
 * files. If a third consumer arrives, extract to
 * `lib/banner-labels.ts`; two is a coincidence, three is a pattern.
 */
const SLOT_LABELS: Record<BannerSlot, string> = {
  home_hero: 'Home Hero',
  home_row_cta: 'Home Row CTA',
  service_detail_top: 'Service Detail Top',
  service_detail_side: 'Service Detail Side',
  cart_top: 'Cart Top',
  cart_bottom: 'Cart Bottom',
  dashboard_banner: 'Dashboard',
};

// -----------------------------------------------------------------------------
// Route props
// -----------------------------------------------------------------------------

/**
 * Next.js 16 route props for a dynamic route. `params` is a Promise
 * that resolves to the route's dynamic segments -- awaiting it inside
 * the component body is the current App Router contract.
 */
interface BannerDetailRouteProps {
  readonly params: Promise<{ readonly id: string }>;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function BannerDetailRoute({
  params,
}: BannerDetailRouteProps) {
  const { id } = await params;

  // Parallel fetch: the banner (needed to render or 404) and the
  // city list (needed by the form's picker). Running them together
  // means the page's total fetch latency is the slower of the two,
  // not the sum.
  const [banner, cityGroups] = await Promise.all([
    fetchAdminBannerById(id),
    fetchAllCitiesGrouped(),
  ]);

  // 404 policy: see "WHY notFound() ON NULL" in the file header.
  if (banner === null) {
    notFound();
  }

  return (
    <AdminRouteWrapper>
      <AdminPageHeader
        backHref="/admin/banners"
        backLabel="Banners"
        title={SLOT_LABELS[banner.slot]}
        subtitle={
          <>
            Edit this banner&rsquo;s image, window, priority, and target
            city. Changes are live on the next request after save.
          </>
        }
      />

      {/*
       * The form is keyed on `${id}:${updatedAt}` so a successful
       * save triggers a remount with fresh seeds.
       */}
      <BannerForm
        key={`${banner.id}:${banner.updatedAt}`}
        mode="edit"
        cityGroups={cityGroups}
        banner={banner}
      />

      {/*
       * Danger zone. Visually separated from the form. Owns its own
       * confirm state and calls `deleteBanner` on confirm.
       */}
      <section className={styles.dangerZone} aria-label="Delete banner">
        <div className={styles.dangerZoneText}>
          <h2 className={styles.dangerZoneTitle}>Delete this banner</h2>
          <p className={styles.dangerZoneHint}>
            Removes the banner permanently. To take it offline without
            deleting it, uncheck <strong>Active</strong> above instead.
          </p>
        </div>
        <DeleteBannerButton
          bannerId={banner.id}
          bannerLabel={SLOT_LABELS[banner.slot]}
        />
      </section>
    </AdminRouteWrapper>
  );
}