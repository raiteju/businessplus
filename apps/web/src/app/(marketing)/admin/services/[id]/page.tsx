/**
 * @businessplus/web -- admin services detail page
 *
 * Server Component rendering the edit view for a single service.
 * Fetches THREE independent resources in parallel:
 *
 *   1. The service itself (to seed `ServiceForm`).
 *   2. The category list (to populate the form's dropdown).
 *   3. The service's per-city area rows (to seed `ServiceAreaPanel`).
 *
 * Maps a missing service id to `notFound()`, then renders the shared
 * `ServiceForm` in edit mode followed by the `ServiceAreaPanel`.
 *
 * ---------------------------------------------------------------------
 * THE HEADER AND WRAPPER ARE NOW SHARED
 * ---------------------------------------------------------------------
 *
 *   Before this revision, this file carried an inline `<nav>` for the
 *   breadcrumb and an `<header>` block with an `<h1>` and a subtitle
 *   paragraph. So did the sibling create/edit routes for Pages, Blogs,
 *   and Categories.
 *
 *   The header markup and its styles now live in
 *   `components/admin/AdminPageHeader.tsx` and
 *   `components/admin/AdminPageHeader.module.css`. This file passes
 *   a complex `subtitle` prop (a ReactNode) to render the specific
 *   slug, category name, and city counts for this service.
 *
 *   The route-level wrapper (`.wrapper`) has also been extracted to
 *   `components/admin/AdminRouteWrapper.tsx` so the four create/edit
 *   routes no longer need a companion `page.module.css` file for the
 *   shell.
 *
 * ---------------------------------------------------------------------
 * WHY THREE FETCHES, IN PARALLEL
 * ---------------------------------------------------------------------
 *
 *   All three are independent -- no fetch depends on any other
 *   fetch's result. So they run under a single `Promise.all`, and
 *   the page's total latency is the SLOWEST of the three, not their
 *   sum.
 *
 * ---------------------------------------------------------------------
 * WHY notFound() FOR A MISSING SERVICE
 * ---------------------------------------------------------------------
 *
 *   `fetchAdminServiceById` translates 404 AND 422
 *   `PARAMS_VALIDATION_FAILED` into `null`. `null` means "no service
 *   lives at this URL" and the correct response is `notFound()`.
 *
 * ---------------------------------------------------------------------
 * THE FORM AND THE PANEL ARE SEPARATE MUTATION SURFACES
 * ---------------------------------------------------------------------
 *
 *   `ServiceForm` renders inside a `<form>` element -- its submit
 *   handler sends the WHOLE form's state as a PATCH when the
 *   operator clicks "Save changes".
 *
 *   `ServiceAreaPanel` renders OUTSIDE that form. Its toggles fire
 *   their own Server Actions the moment a checkbox is clicked.
 *
 *   Keeping the panel outside the form makes each surface own its
 *   own mutation lifecycle. An operator who edits the description
 *   and pauses a city performs two independent, independently
 *   confirmable operations.
 *
 * ---------------------------------------------------------------------
 * WHY THE PANEL RENDERS ON THIS PAGE, NOT A SEPARATE ROUTE
 * ---------------------------------------------------------------------
 *
 *   The area grid is small (bounded by the number of active cities).
 *   It fits alongside the form without overwhelming the page. A
 *   separate `/admin/services/[id]/areas` route would add a
 *   navigation step for a task the operator typically performs WHILE
 *   editing the service.
 *
 * ---------------------------------------------------------------------
 * ASYNC params -- NEXT.JS 15+ SIGNATURE
 * ---------------------------------------------------------------------
 *
 *   Same as every sibling detail page. `params` is a `Promise<{ id }>`
 *   in Next.js 15+; Next.js 16 (this codebase) requires the awaited
 *   form.
 *
 * ---------------------------------------------------------------------
 * METADATA
 * ---------------------------------------------------------------------
 *
 *   Static title only. The admin console is not indexed.
 */

import { notFound } from 'next/navigation';

import { AdminPageHeader } from '../../../../../components/admin/AdminPageHeader';
import { AdminRouteWrapper } from '../../../../../components/admin/AdminRouteWrapper';
import { ServiceAreaPanel } from '../../../../../components/admin/ServiceAreaPanel';
import { ServiceForm } from '../../../../../components/admin/ServiceForm';
import { fetchAdminCategories } from '../../../../../lib/admin-categories';
import { fetchAdminServiceAreas } from '../../../../../lib/admin-service-areas';
import { fetchAdminServiceById } from '../../../../../lib/admin-services';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata = {
  title: 'Service | Admin | BusinessPlus',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

interface PageProps {
  readonly params: Promise<{ readonly id: string }>;
}

export default async function AdminServiceDetailPage({ params }: PageProps) {
  const { id } = await params;

  const [service, categoriesResult, areasResult] = await Promise.all([
    fetchAdminServiceById(id),
    fetchAdminCategories(),
    fetchAdminServiceAreas(id),
  ]);

  if (service === null) {
    notFound();
  }

  const { categories } = categoriesResult;
  const { areas } = areasResult;
  const isStale = service.cityCount === 0;
  const hasPaused = service.pausedCityCount > 0;

  return (
    <AdminRouteWrapper>
      <AdminPageHeader
        backHref="/admin/services"
        backLabel="Services"
        title={service.name}
        subtitle={
          <>
            <code className={styles.slug}>{service.slug}</code>
            {' · '}
            <span className={styles.category}>{service.categoryName}</span>
            {' · '}
            {isStale ? (
              <span
                className={styles.cityWarn}
                title="No city claims this service. Save the form to re-run the availability fan-out."
              >
                0 cities
              </span>
            ) : (
              <span className={styles.cityInfo}>
                {service.cityCount}{' '}
                {service.cityCount === 1 ? 'city' : 'cities'}
                {hasPaused && (
                  <span className={styles.cityPaused}>
                    {' '}
                    ({service.pausedCityCount} paused)
                  </span>
                )}
              </span>
            )}
            {!service.isActive && (
              <>
                {' · '}
                <span className={styles.inactiveTag}>Inactive</span>
              </>
            )}
          </>
        }
      />

      <ServiceForm
        mode="edit"
        service={service}
        categories={categories}
      />

      <section className={styles.areaSection}>
        <header className={styles.areaSectionHeader}>
          <h2 className={styles.areaSectionTitle}>City availability</h2>
          <p className={styles.areaSectionDescription}>
            Control which cities this service appears in on the public
            catalog. Paused cities keep the availability row but hide
            the service from that city's listing.
          </p>
        </header>

        <ServiceAreaPanel serviceId={service.id} initialAreas={areas} />
      </section>
    </AdminRouteWrapper>
  );
}