/**
 * @businessplus/web -- admin create page route
 *
 * The Server Component behind /admin/pages/new. Renders a minimal
 * route-level header (back link + title) and hands off to
 * <PageForm /> with NO initial prop -- which puts the form into
 * create mode. See the file header of PageForm.tsx for the "the
 * presence of `initial` IS the mode" rationale.
 *
 * ---------------------------------------------------------------------
 * THIS FILE IS THE SHORTEST ROUTE IN THE ADMIN CONSOLE. ON PURPOSE.
 * ---------------------------------------------------------------------
 *
 *   Everything that makes create mode different from edit mode lives
 *   INSIDE PageForm, keyed on `initial === undefined`. Splitting the
 *   two modes across two Server Components would duplicate the
 *   route-level chrome (back link, title) and invite the two mode
 *   headers to drift. The create route's only job is "render the
 *   header, then render the form with no initial."
 *
 *   This is the same discipline as the edit route: route files in
 *   the admin console are thin wrappers that fetch (when there is
 *   something to fetch) and delegate. The chrome lives in
 *   components/admin/.
 *
 * ---------------------------------------------------------------------
 * ROLE GATE IS THE LAYOUT'S JOB -- NOT THIS PAGE'S
 * ---------------------------------------------------------------------
 *
 *   admin/layout.tsx runs the three-gate role check and redirects
 *   non-admins. By the time this component's render function runs,
 *   the caller is already an admin. Re-checking here would be a
 *   redundant /auth/me call and a second source of truth for the
 *   access policy. See the equivalent section in
 *   admin/pages/[id]/page.tsx for the fuller argument.
 *
 * ---------------------------------------------------------------------
 * NO `export const dynamic = 'force-dynamic'`
 * ---------------------------------------------------------------------
 *
 *   This page has NO data fetch -- it renders an empty form. It
 *   would be a candidate for static rendering if the parent layout
 *   were not already force-dynamic (it reads cookies for the role
 *   gate). A page cannot be less dynamic than its layout, so the
 *   child export would be a no-op. See the equivalent section in
 *   admin/pages/[id]/page.tsx for the fuller argument.
 *
 * ---------------------------------------------------------------------
 * NO `key` PROP ON <PageForm />
 * ---------------------------------------------------------------------
 *
 *   The edit route uses `key={page.id}` to force React to
 *   re-initialize PageForm's useState hooks when the document
 *   identity changes (e.g. after a successful create that pushes to
 *   /admin/pages/<new-id>). This route has no identity -- it is a
 *   fresh mount every time the admin navigates to /admin/pages/new.
 *   No key is needed.
 *
 *   Do NOT add `key="new"` "for symmetry." A key that never changes
 *   is equivalent to no key, and the reader wastes a moment
 *   wondering what identity it encodes.
 */

import Link from 'next/link';

import { PageForm } from '../../../../../components/admin/PageForm';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Route
// -----------------------------------------------------------------------------

export default function NewPageRoute() {
  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <Link href="/admin/pages" className={styles.backLink}>
          <span aria-hidden="true">&larr;</span> Pages
        </Link>
        <h1 className={styles.title}>New page</h1>
        <p className={styles.subtitle}>
          The page is created as a <strong>draft</strong>. Publishing is a
          separate step, from the edit view.
        </p>
      </header>

      <PageForm />
    </div>
  );
}