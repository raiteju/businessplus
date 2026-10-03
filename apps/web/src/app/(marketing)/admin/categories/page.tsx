/**
 * @businessplus/web -- admin categories list page
 *
 * Server Component rendering the full category taxonomy. Fetches
 * from `lib/admin-categories.ts` and renders one row per category,
 * sorted by editorial `order` ascending then `name` ascending (the
 * API owns the sort; the client does not re-sort).
 *
 * ---------------------------------------------------------------------
 * WHY THIS IS A SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   The list rows are pure `<Link>` elements with no per-row
 *   interactive state. There is no inline edit, no inline delete,
 *   no expand/collapse. Every action a row offers is a navigation.
 *   That is the exact shape §6.9 / lesson #443 identifies as a
 *   Server Component candidate: "a list row that is a pure <Link>
 *   ... is a Server Component."
 *
 *   Contrast the media list, whose rows own an inline delete
 *   confirm and therefore must be a Client Component.
 *
 * ---------------------------------------------------------------------
 * NO PAGINATION UI
 * ---------------------------------------------------------------------
 *
 *   The API returns the full set -- categories are a taxonomy, not
 *   a queue. See `lib/admin-categories.ts` "WHY THIS FILE HAS NO
 *   Params INTERFACE" for the reasoning. The list renders every row
 *   unconditionally.
 *
 *   If the taxonomy ever grows past a screenful, the pagination
 *   work happens on the API side first (repository + controller
 *   query params), then here (search-params-driven page controls).
 *   Adding a UI pagination bar over a full-set endpoint would be
 *   cosmetic and misleading.
 *
 * ---------------------------------------------------------------------
 * WHY THE DELETE PATH IS NOT ON THIS PAGE
 * ---------------------------------------------------------------------
 *
 *   The list is for browsing and navigating, not for destroying.
 *   Destructive operations belong on the detail page, where the
 *   operator has the full context -- name, slug, description,
 *   service count, timestamps -- in front of them before confirming.
 *
 *   The service-count badge on each row tells the operator WHERE
 *   delete is safe (a row with `0 services` is a candidate), but
 *   the operation itself lives one click away. That separation is
 *   the same discipline as the media console: the list shows, the
 *   detail acts.
 *
 * ---------------------------------------------------------------------
 * THE SERVICE-COUNT BADGE
 * ---------------------------------------------------------------------
 *
 *   Each row shows "N service(s)". The count comes from the wire
 *   shape -- `AdminCategoryView.serviceCount` -- computed by the
 *   API's batch aggregation, not by the client. The client does
 *   NOT re-derive it from a services list; it does not have one.
 *
 *   Two visual states:
 *     - 0 services   -- muted / neutral (delete is safe)
 *     - 1+ services  -- normal (delete is blocked)
 *
 *   The distinction is a hint, not a guard. The API enforces the
 *   guard; the badge only makes the state legible.
 *
 * ---------------------------------------------------------------------
 * NO CLIENT-SIDE FILTER
 * ---------------------------------------------------------------------
 *
 *   There is no search box, no "show only active" toggle, no
 *   status tabs. The list is small enough that filtering adds
 *   chrome without saving a scroll. Countries and cities have
 *   status tabs because their lists are paginated and long;
 *   categories are neither.
 *
 *   If the taxonomy grows, the same search-params-driven filter
 *   pattern the city list uses applies here.
 *
 * ---------------------------------------------------------------------
 * METADATA
 * ---------------------------------------------------------------------
 *
 *   The page title is set from a static `metadata` export. The
 *   admin console is not indexed, so there are no `og:` / `twitter:`
 *   fields -- the browser tab title is the only consumer.
 */

import Link from 'next/link';

import { fetchAdminCategories } from '../../../../lib/admin-categories';

import styles from './page.module.css';

import type { AdminCategoryView } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata = {
  title: 'Categories | Admin | BusinessPlus',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function AdminCategoriesPage() {
  const { categories } = await fetchAdminCategories();

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerText}>
          <h1 className={styles.title}>Categories</h1>
          <p className={styles.subtitle}>
            The taxonomy that organizes every service on the platform.
            Categories are global, not per-city -- availability is scoped one
            level down, on ServiceArea.
          </p>
        </div>
        <Link href="/admin/categories/new" className={styles.newButton}>
          New category
        </Link>
      </header>

      {categories.length === 0 ? (
        <EmptyState />
      ) : (
        <CategoryTable categories={categories} />
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Empty state
// -----------------------------------------------------------------------------

/**
 * Rendered when the list is empty. Distinct from the filtered-empty
 * case in other admin surfaces -- this list has no filter, so "empty"
 * can only mean "no categories exist" (a fresh database) or "every
 * category has been deleted" (unusual but possible). Both are the
 * same actionable message: create one.
 */
function EmptyState() {
  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyTitle}>No categories yet</p>
      <p className={styles.emptyBody}>
        Categories are the top-level taxonomy for services. Create the
        first one to start organizing the catalog.
      </p>
      <Link href="/admin/categories/new" className={styles.emptyButton}>
        Create category
      </Link>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Table
// -----------------------------------------------------------------------------

interface CategoryTableProps {
  readonly categories: readonly AdminCategoryView[];
}

function CategoryTable({ categories }: CategoryTableProps) {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead className={styles.thead}>
          <tr>
            <th className={styles.thOrder}>Order</th>
            <th className={styles.thName}>Name</th>
            <th className={styles.thSlug}>Slug</th>
            <th className={styles.thServices}>Services</th>
            <th className={styles.thStatus}>Status</th>
            <th className={styles.thUpdated}>Updated</th>
          </tr>
        </thead>
        <tbody>
          {categories.map((category) => (
            <CategoryRow key={category.id} category={category} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Row
// -----------------------------------------------------------------------------

interface CategoryRowProps {
  readonly category: AdminCategoryView;
}

function CategoryRow({ category }: CategoryRowProps) {
  const serviceLabel =
    category.serviceCount === 1
      ? '1 service'
      : `${category.serviceCount} services`;

  return (
    <tr className={category.isActive ? styles.row : styles.rowInactive}>
      <td className={styles.tdOrder}>{category.order}</td>
      <td className={styles.tdName}>
        <Link
          href={`/admin/categories/${category.id}`}
          className={styles.nameLink}
        >
          {category.name}
        </Link>
      </td>
      <td className={styles.tdSlug}>
        <code className={styles.slug}>{category.slug}</code>
      </td>
      <td className={styles.tdServices}>
        <span
          className={
            category.serviceCount === 0
              ? styles.serviceBadgeZero
              : styles.serviceBadge
          }
        >
          {serviceLabel}
        </span>
      </td>
      <td className={styles.tdStatus}>
        {category.isActive ? (
          <span className={styles.badgeActive}>Active</span>
        ) : (
          <span className={styles.badgeInactive}>Inactive</span>
        )}
      </td>
      <td className={styles.tdUpdated}>{formatRelative(category.updatedAt)}</td>
    </tr>
  );
}

// -----------------------------------------------------------------------------
// Relative time
// -----------------------------------------------------------------------------

/**
 * Render an ISO timestamp as a compact relative string ("2h ago",
 * "3d ago", "Mar 12"). The format is intentionally minimal -- the
 * admin console uses it to spot recently-touched rows, not to
 * display precise audit timestamps. Full timestamps live on the
 * detail page.
 *
 * MATCHING NOTE: the handoff's folder listing shows
 * `apps/web/src/lib/format-time.ts` exists. If that module exports
 * a helper with the same semantics (or close enough), THIS FUNCTION
 * SHOULD BE REPLACED WITH AN IMPORT FROM THERE. It is inlined here
 * because I have not seen that file this session and do not want to
 * assume its export signature. Flagging the substitution so it can
 * be made in a follow-up polish pass rather than silently drifting
 * from whatever the shared helper does.
 *
 * The implementation is deliberately simple:
 *   - "just now"        for < 1 minute
 *   - "Nm ago"          for < 1 hour
 *   - "Nh ago"          for < 1 day
 *   - "Nd ago"          for < 7 days
 *   - "Mon D" / "Mon D, YYYY"  for older
 *
 * The absolute fallback omits the year when it matches the current
 * year -- the same convention every mail client uses.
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