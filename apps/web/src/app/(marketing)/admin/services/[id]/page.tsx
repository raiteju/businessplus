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
 * WHY THREE FETCHES, IN PARALLEL
 * ---------------------------------------------------------------------
 *
 *   All three are independent -- no fetch depends on any other
 *   fetch's result. So they run under a single `Promise.all`, and
 *   the page's total latency is the SLOWEST of the three, not their
 *   sum. Same pattern the previous two-fetch version used; the
 *   third fetch joins without adding a sequential step.
 *
 *   The alternative -- sequential awaits -- would triple the page's
 *   time-to-first-render for no benefit. All three fetches share a
 *   session cookie and a single server round-trip each; there is
 *   nothing to serialize.
 *
 * ---------------------------------------------------------------------
 * WHY notFound() FOR A MISSING SERVICE
 * ---------------------------------------------------------------------
 *
 *   `fetchAdminServiceById` translates 404 AND 422
 *   `PARAMS_VALIDATION_FAILED` into `null` -- see
 *   `lib/admin-services.ts`. That translation exists so this page can
 *   do the standard thing: `null` means "no service lives at this
 *   URL" and the correct response is `notFound()`, which renders the
 *   app's nearest `not-found.tsx` boundary with a 404 status.
 *
 *   `notFound()` is called AFTER the `Promise.all` resolves. If the
 *   service fetch returns `null`, we still awaited the categories and
 *   areas fetches -- that is fine, both are cheap and the alternative
 *   (early-exit before the parallel batch) would require sequencing
 *   the three, defeating the parallel batch.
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
 *   their own Server Actions the moment a checkbox is clicked --
 *   there is no "Save" button for the area grid, and the panel does
 *   NOT participate in the form's dirty check.
 *
 *   The structural reason: a `<form>` element can only have one
 *   submit path. If the area toggles were inside the form, clicking
 *   a checkbox and then clicking "Save changes" would fire two
 *   mutations against the same service in one user action --
 *   confusing state, ambiguous error handling, and a dirty check
 *   that would have to reason about the panel's out-of-band writes.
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
 *   The area grid is small (bounded by the number of active cities --
 *   ten today, realistically under two hundred for years). It fits
 *   alongside the form without overwhelming the page. A separate
 *   `/admin/services/[id]/areas` route would add a navigation step
 *   for a task the operator typically performs WHILE editing the
 *   service (adjusting description and turning a city off in one
 *   session).
 *
 *   If the panel ever grows past one screen (hundreds of cities with
 *   filters, bulk actions, saved views), it earns its own route.
 *   Today it does not.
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
 *   Static title only. The admin console is not indexed. A dynamic
 *   `generateMetadata` that fetched the service would run a second
 *   fetch on the same request -- the title is not worth it.
 */

import Link from 'next/link';
import { notFound } from 'next/navigation';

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
    <div className={styles.page}>
      <nav className={styles.breadcrumb}>
        <Link href="/admin/services" className={styles.breadcrumbLink}>
          Services
        </Link>
        <span className={styles.breadcrumbSep} aria-hidden="true">
          /
        </span>
        <span className={styles.breadcrumbCurrent}>{service.name}</span>
      </nav>

      <header className={styles.header}>
        <h1 className={styles.title}>{service.name}</h1>
        <p className={styles.subtitle}>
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
        </p>
      </header>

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
    </div>
  );
}