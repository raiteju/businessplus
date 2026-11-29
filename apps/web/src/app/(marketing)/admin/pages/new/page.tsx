/**
 * @businessplus/web -- admin create page route
 *
 * The Server Component behind /admin/pages/new. Renders a route-level
 * header via the SHARED `<AdminPageHeader>` component, then hands off
 * to `<PageForm />` with NO initial prop -- which puts the form into
 * create mode. See the file header of PageForm.tsx for the "the
 * presence of `initial` IS the mode" rationale.
 *
 * ---------------------------------------------------------------------
 * THE HEADER AND WRAPPER ARE NOW SHARED
 * ---------------------------------------------------------------------
 *
 *   Before this revision, this file carried an inline
 *   `<header className={styles.header}>` block with a back link, an
 *   `<h1>`, and a subtitle paragraph. So did the three sibling admin
 *   create/edit routes (pages edit, blogs new, blogs edit). All four
 *   were byte-identical modulo the copy, and their `page.module.css`
 *   files all declared the same header classes.
 *
 *   The header markup and its styles now live in
 *   `components/admin/AdminPageHeader.tsx` and
 *   `components/admin/AdminPageHeader.module.css`. This file passes
 *   four props and delegates:
 *
 *     backHref   --  '/admin/pages'
 *     backLabel  --  'Pages'
 *     title      --  'New page'
 *     subtitle   --  the JSX fragment below (contains <strong>draft</strong>,
 *                    which is why the prop is ReactNode, not string)
 *
 *   The route-level wrapper (`.wrapper`) has also been extracted to
 *   `components/admin/AdminRouteWrapper.tsx` so the four create/edit
 *   routes no longer need a companion `page.module.css` file.
 *
 * ---------------------------------------------------------------------
 * THIS FILE IS THE SHORTEST ROUTE IN THE ADMIN CONSOLE. ON PURPOSE.
 * ---------------------------------------------------------------------
 *
 *   Everything that makes create mode different from edit mode lives
 *   INSIDE PageForm, keyed on `initial === undefined`. Splitting the
 *   two modes across two Server Components would duplicate the
 *   route-level chrome and invite the two mode headers to drift.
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

import { AdminPageHeader } from '../../../../../components/admin/AdminPageHeader';
import { AdminRouteWrapper } from '../../../../../components/admin/AdminRouteWrapper';
import { PageForm } from '../../../../../components/admin/PageForm';

// -----------------------------------------------------------------------------
// Route
// -----------------------------------------------------------------------------

export default function NewPageRoute() {
  return (
    <AdminRouteWrapper>
      <AdminPageHeader
        backHref="/admin/pages"
        backLabel="Pages"
        title="New page"
        subtitle={
          <>
            The page is created as a <strong>draft</strong>. Publishing is a
            separate step, from the edit view.
          </>
        }
      />

      <PageForm />
    </AdminRouteWrapper>
  );
}