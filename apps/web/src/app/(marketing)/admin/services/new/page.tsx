/**
 * @businessplus/web -- admin services create page
 *
 * Thin Server Component that:
 *
 *   1. Fetches the category list (for the form's dropdown).
 *   2. Renders the page chrome.
 *   3. Renders `<ServiceForm mode="create" categories={...} />`.
 *
 * No client state at this layer. Every interactive concern -- field
 * state, submit handling, the category dropdown's value, the
 * starting-price / JSON-formSchema sub-editors, error rendering --
 * lives inside `ServiceForm`.
 *
 * ---------------------------------------------------------------------
 * WHY THE CATEGORIES FETCH LIVES HERE, NOT INSIDE THE FORM
 * ---------------------------------------------------------------------
 *
 *   The form is a Client Component. Fetching the category list from
 *   inside it would require either:
 *
 *     (a) a `useEffect` that fires on mount, adds a loading state,
 *         and cannot use the session cookie for server-side auth
 *         (the browser cannot read httpOnly cookies), OR
 *
 *     (b) a server-side call from the client, which is not possible
 *         without an API route -- and this codebase uses Server
 *         Actions for writes and server fetchers for reads, not
 *         client-initiated API calls.
 *
 *   The correct pattern is what this file does: the Server Component
 *   fetches via `fetchAdminCategories()` (which has access to the
 *   session cookie on the server), then passes the resolved array
 *   to the Client Component as a prop. The form renders the dropdown
 *   from the prop and never fetches anything.
 *
 *   This is the SAME reasoning the dashboard uses for its KPI cards
 *   (data on the server, presentation on the client). No client
 *   fetch, no loading state, no race condition between the form
 *   rendering and the dropdown's options arriving.
 *
 * ---------------------------------------------------------------------
 * WHY THERE IS NO SIGNED-OUT GUARD HERE
 * ---------------------------------------------------------------------
 *
 *   The `/admin/*` route group is gated by
 *   `app/(marketing)/admin/layout.tsx`, which performs a three-stage
 *   role check and redirects before this page renders. A signed-out
 *   or non-admin visitor never reaches this file.
 *
 *   Adding a second check here would be redundant and would risk
 *   diverging from the layout's gate.
 *
 * ---------------------------------------------------------------------
 * THE CATEGORY LIST IS UNFILTERED
 * ---------------------------------------------------------------------
 *
 *   `fetchAdminCategories()` returns EVERY category -- active and
 *   inactive. The dropdown shows all of them.
 *
 *   Why not filter to `isActive: true` only? Because an operator
 *   creating a service might legitimately need to see the full
 *   taxonomy to understand what exists -- and the API's create-time
 *   check (`SERVICE_CATEGORY_INACTIVE`) will reject a submission
 *   against an inactive category with an actionable error. Hiding
 *   inactive categories here would produce a "why isn't my category
 *   in the dropdown?" support question; showing them and letting
 *   the API reject the specific attempt produces a "the category
 *   you picked is inactive" error the operator can act on.
 *
 *   The alternative -- showing only active ones -- would need to be
 *   paired with showing the CURRENTLY-SELECTED one even if it later
 *   became inactive on the edit page. That split logic is not worth
 *   the small benefit.
 *
 * ---------------------------------------------------------------------
 * METADATA
 * ---------------------------------------------------------------------
 *
 *   Static title only. The admin console is not indexed.
 */

import Link from 'next/link';

import { ServiceForm } from '../../../../../components/admin/ServiceForm';
import { fetchAdminCategories } from '../../../../../lib/admin-categories';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata = {
  title: 'New service | Admin | BusinessPlus',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function AdminNewServicePage() {
  const { categories } = await fetchAdminCategories();

  return (
    <div className={styles.page}>
      <nav className={styles.breadcrumb}>
        <Link href="/admin/services" className={styles.breadcrumbLink}>
          Services
        </Link>
        <span className={styles.breadcrumbSep} aria-hidden="true">
          /
        </span>
        <span className={styles.breadcrumbCurrent}>New</span>
      </nav>

      <header className={styles.header}>
        <h1 className={styles.title}>New service</h1>
        <p className={styles.subtitle}>
          Define a catalog item customers can request quotes for. New
          services are automatically made available in every active city
          -- specific cities can be paused later from the service's
          detail page.
        </p>
      </header>

      <ServiceForm mode="create" categories={categories} />
    </div>
  );
}