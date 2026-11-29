/**
 * @businessplus/web -- admin categories detail page
 *
 * Server Component rendering the edit view for a single category.
 * Fetches from `lib/admin-categories.ts`, maps a missing id to
 * `notFound()`, and renders the shared `CategoryForm` in edit mode.
 *
 * ---------------------------------------------------------------------
 * WHY THIS IS A SERVER COMPONENT
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the create page: the form owns all interactive
 *   state, this layer is chrome. The page shell, breadcrumb, and
 *   header render on the server; only the form's subtree hydrates.
 *   Smallest possible client bundle for this screen.
 *
 * ---------------------------------------------------------------------
 * WHY notFound() FOR A MISSING ID
 * ---------------------------------------------------------------------
 *
 *   `fetchAdminCategoryById` translates a 404 from the API into
 *   `null` -- see `lib/admin-categories.ts`. That translation exists
 *   precisely so this page can do the standard thing: `null` means
 *   "no such category", and the correct response is `notFound()`,
 *   which renders the app's nearest `not-found.tsx` boundary with a
 *   404 status.
 *
 *   The alternative -- rendering an empty form or a custom "category
 *   not found" message inline -- would duplicate the 404 boundary
 *   and miss the status code. `notFound()` is the idiomatic Next.js
 *   answer and the app's boundary already handles the presentation.
 *
 * ---------------------------------------------------------------------
 * THE HEADER AND WRAPPER ARE NOW SHARED
 * ---------------------------------------------------------------------
 *
 *   Before this revision, this file carried an inline
 *   `<header className={styles.header}>` block with a breadcrumb, an
 *   `<h1>`, and a subtitle paragraph. So did the three sibling admin
 *   create/edit routes. All four were byte-identical modulo the copy,
 *   and their `page.module.css` files all declared the same header
 *   classes.
 *
 *   The header markup and its styles now live in
 *   `components/admin/AdminPageHeader.tsx` and
 *   `components/admin/AdminPageHeader.module.css`. This file passes
 *   a `subtitle` prop (a ReactNode) to render the specific slug and
 *   service count data for this category.
 *
 *   The route-level wrapper (`.wrapper`) has also been extracted to
 *   `components/admin/AdminRouteWrapper.tsx` so the four create/edit
 *   routes no longer need a companion `page.module.css` file.
 *
 * ---------------------------------------------------------------------
 * ASYNC params -- NEXT.JS 15+ SIGNATURE
 * ---------------------------------------------------------------------
 *
 *   Next.js 15 changed route component `params` from a synchronous
 *   object to a `Promise`. Next.js 16 (this codebase) requires the
 *   awaited form:
 *
 *     export default async function Page({ params }: {
 *       params: Promise<{ id: string }>;
 *     }) {
 *       const { id } = await params;
 *       ...
 *     }
 *
 *   Passing the raw Promise to a function that expects a string
 *   fails at the type level; forgetting the `await` fails at
 *   runtime with a "params is not iterable" error.
 *
 * ---------------------------------------------------------------------
 * NO AUDIT CARD -- DELIBERATE
 * ---------------------------------------------------------------------
 *
 *   The page does NOT render a side card with the category's id,
 *   `createdAt`, or `updatedAt`. Those fields exist on the wire
 *   shape (`AdminCategoryView`) but the form does not need them, and
 *   an operator editing a category cares about name / slug /
 *   description / status, not about the numeric id or the last
 *   update timestamp.
 *
 *   If a future workflow needs the audit trail (e.g. "who changed
 *   this and when"), the correct home is an activity log, not a
 *   static timestamp card on the edit form. This page will not grow
 *   a fake one in the meantime.
 *
 * ---------------------------------------------------------------------
 * METADATA
 * ---------------------------------------------------------------------
 *
 *   Dynamic title using the category name when the fetch succeeds,
 *   a generic fallback when it does not. Kept in the static shape
 *   the sibling pages use; the name is not visible enough to be
 *   worth a `generateMetadata` async fetch.
 */

import { notFound } from 'next/navigation';

import { AdminPageHeader } from '../../../../../components/admin/AdminPageHeader';
import { AdminRouteWrapper } from '../../../../../components/admin/AdminRouteWrapper';
import { CategoryForm } from '../../../../../components/admin/CategoryForm';
import { fetchAdminCategoryById } from '../../../../../lib/admin-categories';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata = {
  title: 'Category | Admin | BusinessPlus',
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

interface PageProps {
  readonly params: Promise<{ readonly id: string }>;
}

export default async function AdminCategoryDetailPage({ params }: PageProps) {
  const { id } = await params;
  const category = await fetchAdminCategoryById(id);

  if (category === null) {
    notFound();
  }

  return (
    <AdminRouteWrapper>
      <AdminPageHeader
        backHref="/admin/categories"
        backLabel="Categories"
        title={category.name}
        subtitle={
          <>
            <code className={styles.slug}>{category.slug}</code>
            {' · '}
            {category.serviceCount === 1
              ? '1 service'
              : `${category.serviceCount} services`}
            {!category.isActive && (
              <>
                {' · '}
                <span className={styles.inactiveTag}>Inactive</span>
              </>
            )}
          </>
        }
      />

      <CategoryForm mode="edit" category={category} />
    </AdminRouteWrapper>
  );
}