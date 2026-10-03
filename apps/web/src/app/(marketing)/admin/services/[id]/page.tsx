/**
 * @businessplus/web -- admin services detail page
 *
 * Server Component rendering the edit view for a single service.
 * Fetches the service AND the category list (for the form's
 * dropdown) in parallel, maps a missing service id to
 * `notFound()`, and renders the shared `ServiceForm` in edit mode.
 *
 * ---------------------------------------------------------------------
 * WHY TWO FETCHES, IN PARALLEL
 * ---------------------------------------------------------------------
 *
 *   The form needs both:
 *
 *     1. The service itself (to seed field state).
 *     2. The categories list (to populate the dropdown).
 *
 *   They are INDEPENDENT -- the categories fetch does not depend on
 *   anything the service fetch returns. So they run under
 *   `Promise.all`, and the page's total latency is the SLOWEST of
 *   the two, not their sum. Same pattern the create page uses
 *   implicitly (single fetch) but explicit here because there are
 *   two.
 *
 *   The alternative -- sequential awaits -- would double the page's
 *   time-to-first-render for no benefit. The two fetches share a
 *   session cookie and a single server round-trip each; there is
 *   nothing to serialize.
 *
 * ---------------------------------------------------------------------
 * WHY notFound() FOR A MISSING SERVICE
 * ---------------------------------------------------------------------
 *
 *   `fetchAdminServiceById` translates 404 AND 422
 *   `PARAMS_VALIDATION_FAILED` into `null` -- see `lib/admin-services.ts`.
 *   That translation exists so this page can do the standard thing:
 *   `null` means "no service lives at this URL" and the correct
 *   response is `notFound()`, which renders the app's nearest
 *   `not-found.tsx` boundary with a 404 status.
 *
 *   The alternative -- rendering an empty form or a custom message
 *   -- would duplicate the 404 boundary and miss the status code.
 *
 *   `notFound()` is called AFTER the `Promise.all` resolves. If the
 *   service fetch returns `null`, we still awaited the categories
 *   fetch -- that is fine, the categories fetch is cheap and the
 *   alternative (early-exit before the parallel batch) would require
 *   sequencing the two, defeating the parallel batch.
 *
 * ---------------------------------------------------------------------
 * ASYNC params -- NEXT.JS 15+ SIGNATURE
 * ---------------------------------------------------------------------
 *
 *   Same as the categories detail page. `params` is a `Promise<{ id }>`
 *   in Next.js 15+; Next.js 16 (this codebase) requires the awaited
 *   form.
 *
 * ---------------------------------------------------------------------
 * THE HEADER LINE
 * ---------------------------------------------------------------------
 *
 *   Renders three facts the operator wants at a glance:
 *
 *     - the service slug (muted, in a `<code>` chip)
 *     - the parent category name (so they know the taxonomy bucket)
 *     - the availability summary (N cities, M paused, or the "no
 *       cities" warn)
 *
 *   All three come from the wire summary fields on
 *   `AdminServiceView`. Nothing here is computed client-side.
 *
 *   The catalog-availability warn mirrors the LIST page's
 *   `cityBadgeWarn` treatment: a service with `cityCount === 0` is
 *   in a stale state, and this page is where the operator opens it
 *   to fix that (via a re-save that triggers the API's re-fan).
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

import { ServiceForm } from '../../../../../components/admin/ServiceForm';
import { fetchAdminCategories } from '../../../../../lib/admin-categories';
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

  const [service, categoriesResult] = await Promise.all([
    fetchAdminServiceById(id),
    fetchAdminCategories(),
  ]);

  if (service === null) {
    notFound();
  }

  const { categories } = categoriesResult;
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
    </div>
  );
}