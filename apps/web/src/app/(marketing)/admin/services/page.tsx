/**
 * @businessplus/web -- admin services list page
 *
 * Server Component rendering the full service catalog. Fetches from
 * `lib/admin-services.ts` and renders one row per service, sorted by
 * editorial `order` ascending then `name` ascending (the API owns
 * the sort; the client does not re-sort).
 *
 * ---------------------------------------------------------------------
 * WHY THIS IS A SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the categories list: the rows are pure `<Link>`
 *   elements with no per-row interactive state. Every action a row
 *   offers is a navigation. See Lesson #443.
 *
 * ---------------------------------------------------------------------
 * COLUMN CHOICES
 * ---------------------------------------------------------------------
 *
 *   Seven columns, chosen for what an operator actually scans for
 *   on this screen:
 *
 *     Order   -- editorial position (lower = earlier in the catalog)
 *     Name    -- the primary identifier; the link target.
 *                The service's SLUG renders as muted subtext UNDER
 *                the name rather than as its own column, because
 *                service slugs run up to 120 characters and would
 *                blow the table width for a value the operator
 *                rarely scans by eye.
 *     Category-- denormalized; drives whether the service appears
 *                under the right taxonomy row on the public site.
 *     Cities  -- the reach: N cities available, M paused.
 *                `cityCount: 0` gets a WARN treatment (see below).
 *     Starting-- the "starting from" price hint badge. Money is
 *                rendered as `CUR amount`, using the wire's
 *                `amountMinor` converted to major units.
 *     Status  -- active / inactive pill.
 *     Updated -- relative time; the operator's "what did I touch
 *                recently?" signal. Full timestamps live on the
 *                detail page.
 *
 *   What is NOT a column and why:
 *
 *     - Description / formSchema / mediaPublicIds: these are the
 *       heavy fields the summary shape deliberately omits. They
 *       exist only on the detail view. Rendering them here would
 *       defeat the summary/view split.
 *
 *     - A second "slug" column: folded into the name cell (see
 *       above).
 *
 * ---------------------------------------------------------------------
 * THE cityCount: 0 WARNING
 * ---------------------------------------------------------------------
 *
 *   A service with zero ServiceArea rows is a STALE STATE, not a
 *   normal state. It can arise when:
 *
 *     - The create-time fan-out was interrupted (see the API's
 *       "THE CREATE FAN-OUT -- ORCHESTRATION").
 *     - The service was created before any city existed as active.
 *
 *   In either case, the service is INVISIBLE to customers because
 *   no city claims it. The operator needs a signal that something
 *   is wrong, not a neutral "0 cities" badge.
 *
 *   The row renders "0 cities" in a warning-colored badge. Opening
 *   the service and clicking Save re-runs the fan-out (the update
 *   path re-derives availability), which resolves the state. The
 *   badge is the affordance that says "go fix this."
 *
 * ---------------------------------------------------------------------
 * NO PAGINATION, NO FILTERS
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the categories list: services are bounded by
 *   the taxonomy (dozens, not thousands). A search box, status tabs,
 *   or paging controls would add chrome without saving a scroll.
 *
 *   If the catalog ever grows past a screenful, the pagination work
 *   happens on the API side first, then here.
 *
 * ---------------------------------------------------------------------
 * WHY NO DELETE PATH ON THIS PAGE
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the categories list: destructive operations
 *   live on the detail page, where the operator has the full
 *   context in front of them. The list is for browsing and
 *   navigating.
 *
 * ---------------------------------------------------------------------
 * METADATA
 * ---------------------------------------------------------------------
 *
 *   Static title only. The admin console is not indexed.
 */

import Link from 'next/link';

import { fetchAdminServices } from '../../../../lib/admin-services';

import styles from './page.module.css';

import type { AdminServiceSummary } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata = {
  title: 'Services | Admin | BusinessPlus',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function AdminServicesPage() {
  const { services } = await fetchAdminServices();

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerText}>
          <h1 className={styles.title}>Services</h1>
          <p className={styles.subtitle}>
            The catalog items customers request quotes for. Services are
            defined once globally; availability in specific cities is
            scoped one level down, on ServiceArea.
          </p>
        </div>
        <Link href="/admin/services/new" className={styles.newButton}>
          New service
        </Link>
      </header>

      {services.length === 0 ? (
        <EmptyState />
      ) : (
        <ServiceTable services={services} />
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Empty state
// -----------------------------------------------------------------------------

function EmptyState() {
  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyTitle}>No services yet</p>
      <p className={styles.emptyBody}>
        Services are the catalog items customers request quotes for.
        Create the first one to start building the catalog.
      </p>
      <Link href="/admin/services/new" className={styles.emptyButton}>
        Create service
      </Link>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Table
// -----------------------------------------------------------------------------

interface ServiceTableProps {
  readonly services: readonly AdminServiceSummary[];
}

function ServiceTable({ services }: ServiceTableProps) {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead className={styles.thead}>
          <tr>
            <th className={styles.thOrder}>Order</th>
            <th className={styles.thName}>Name</th>
            <th className={styles.thCategory}>Category</th>
            <th className={styles.thCities}>Cities</th>
            <th className={styles.thPrice}>Starting</th>
            <th className={styles.thStatus}>Status</th>
            <th className={styles.thUpdated}>Updated</th>
          </tr>
        </thead>
        <tbody>
          {services.map((service) => (
            <ServiceRow key={service.id} service={service} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Row
// -----------------------------------------------------------------------------

interface ServiceRowProps {
  readonly service: AdminServiceSummary;
}

function ServiceRow({ service }: ServiceRowProps) {
  const isStale = service.cityCount === 0;
  const hasPaused = service.pausedCityCount > 0;

  return (
    <tr className={service.isActive ? styles.row : styles.rowInactive}>
      <td className={styles.tdOrder}>{service.order}</td>
      <td className={styles.tdName}>
        <Link
          href={`/admin/services/${service.id}`}
          className={styles.nameLink}
        >
          {service.name}
        </Link>
        <code className={styles.slugInline}>{service.slug}</code>
      </td>
      <td className={styles.tdCategory}>
        <span className={styles.categoryText}>{service.categoryName}</span>
      </td>
      <td className={styles.tdCities}>
        {isStale ? (
          <span
            className={styles.cityBadgeWarn}
            title="No city claims this service. Open it and click Save to re-run the availability fan-out."
          >
            0 cities
          </span>
        ) : (
          <span className={styles.cityBadge}>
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
      </td>
      <td className={styles.tdPrice}>
        {service.startingPrice === null ? (
          <span className={styles.priceEmpty} aria-label="No starting price">
            —
          </span>
        ) : (
          <span className={styles.price}>
            {formatMoney(service.startingPrice)}
          </span>
        )}
      </td>
      <td className={styles.tdStatus}>
        {service.isActive ? (
          <span className={styles.badgeActive}>Active</span>
        ) : (
          <span className={styles.badgeInactive}>Inactive</span>
        )}
      </td>
      <td className={styles.tdUpdated}>{formatRelative(service.updatedAt)}</td>
    </tr>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Render a `Money` value as `CUR amount` in MAJOR units.
 *
 * `Money.amountMinor` is stored in integer minor units (fils, paisa,
 * cents) per §6.6. The display divides by 100 -- an assumption that
 * is correct for every currency the platform currently seeds
 * (AED / USD / NPR / etc., all of which use 2-decimal minor units)
 * but is a KNOWN SIMPLIFICATION: a future currency with 0 or 3
 * decimals (JPY, KWD) would need a per-currency decimals lookup.
 *
 * The canonical source of `decimals` per currency is
 * `@businessplus/shared-config`'s currency config (the handoff notes
 * a 38-currency table exists). Wiring that lookup here is a small
 * follow-up; it is NOT done inline because this file should not be
 * the first consumer of a table it does not yet import.
 *
 * The formatter does NOT use `Intl.NumberFormat` with a currency
 * style -- that would inject the platform locale's symbol and
 * placement, which varies by deployment. The admin console renders
 * the code (`AED 250`) explicitly, matching the wire contract's
 * "money is a value + a code" model.
 *
 * Zero-decimal rounding is applied via `toLocaleString` with no
 * fraction digits -- pricing hints are inherently approximate
 * ("starting from 250", not "starting from 249.99").
 */
function formatMoney(money: {
  readonly amountMinor: number;
  readonly currency: string;
}): string {
  const major = money.amountMinor / 100;
  return `${money.currency} ${major.toLocaleString(undefined, {
    maximumFractionDigits: 0,
  })}`;
}

/**
 * Render an ISO timestamp as a compact relative string. Inlined for
 * the same reason the categories list inlines it -- the handoff's
 * folder listing shows `apps/web/src/lib/format-time.ts` exists but
 * this session has not seen its export signature. A follow-up
 * polish pass should replace both inlined copies with a single
 * import from that module.
 */
function formatRelative(iso: string): string {
  const then = new Date(iso).getTime();
  const now = Date.now();
  const diffMs = now - then;

  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const week = 7 * day;

  if (diffMs < minute) return 'just now';

  if (diffMs < hour) {
    const m = Math.floor(diffMs / minute);
    return `${m}m ago`;
  }

  if (diffMs < day) {
    const h = Math.floor(diffMs / hour);
    return `${h}h ago`;
  }

  if (diffMs < week) {
    const d = Math.floor(diffMs / day);
    return `${d}d ago`;
  }

  const thenDate = new Date(iso);
  const sameYear = thenDate.getUTCFullYear() === new Date().getUTCFullYear();

  return thenDate.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: sameYear ? undefined : 'numeric',
  });
}