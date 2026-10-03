/**
 * @businessplus/web -- admin categories create page
 *
 * Thin Server Component that renders the header and the shared
 * `CategoryForm` in create mode. No fetches, no data, no client
 * state at this layer.
 *
 * ---------------------------------------------------------------------
 * WHY THIS PAGE IS SO SMALL
 * ---------------------------------------------------------------------
 *
 *   Every interactive concern -- field state, submit handling,
 *   validation feedback, error banner, post-submit navigation --
 *   lives inside `CategoryForm`. This page's entire job is:
 *
 *     1. Render the page chrome (title, back link, layout shell).
 *     2. Render `<CategoryForm mode="create" />`.
 *
 *   The detail page (`/admin/categories/[id]`) has the same shape
 *   with `mode="edit"` and the category passed through. Everything
 *   else about the two pages is identical.
 *
 * ---------------------------------------------------------------------
 * WHY THIS IS A SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   There is no interactivity at the page level -- the form owns
 *   all of it. Keeping this as a Server Component means the page
 *   shell and the header render on the server, the back link is a
 *   plain `<Link>`, and only the form's subtree hydrates. That is
 *   the smallest possible client bundle for this screen.
 *
 * ---------------------------------------------------------------------
 * NO REDIRECT GUARD FOR SIGNED-OUT USERS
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
 * METADATA
 * ---------------------------------------------------------------------
 *
 *   Static title only. The admin console is not indexed; there are
 *   no `og:` / `twitter:` fields.
 */

import Link from 'next/link';

import { CategoryForm } from '../../../../../components/admin/CategoryForm';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata = {
  title: 'New category | Admin | BusinessPlus',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default function AdminNewCategoryPage() {
  return (
    <div className={styles.page}>
      <nav className={styles.breadcrumb}>
        <Link href="/admin/categories" className={styles.breadcrumbLink}>
          Categories
        </Link>
        <span className={styles.breadcrumbSep} aria-hidden="true">
          /
        </span>
        <span className={styles.breadcrumbCurrent}>New</span>
      </nav>

      <header className={styles.header}>
        <h1 className={styles.title}>New category</h1>
        <p className={styles.subtitle}>
          Define a top-level taxonomy entry. Categories are global, not
          per-city -- a service is made available in a specific city one
          level down, on ServiceArea.
        </p>
      </header>

      <CategoryForm mode="create" />
    </div>
  );
}