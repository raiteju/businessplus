/**
 * @businessplus/web -- admin create blog route
 *
 * The Server Component behind /admin/blogs/new. Renders a route-level
 * header via the SHARED `<AdminPageHeader>` component, then hands off
 * to `<BlogForm />` with NO initial prop -- which puts the form into
 * create mode. See the file header of BlogForm.tsx for the "the
 * presence of `initial` IS the mode" rationale.
 *
 * ---------------------------------------------------------------------
 * THE HEADER AND WRAPPER ARE NOW SHARED
 * ---------------------------------------------------------------------
 *
 *   Before this revision, this file carried an inline
 *   `<header className={styles.header}>` block with a back link, an
 *   `<h1>`, and a subtitle paragraph. So did the three sibling admin
 *   create/edit routes (blogs edit, pages new, pages edit). All four
 *   were byte-identical modulo the copy, and their `page.module.css`
 *   files all declared the same header classes.
 *
 *   The header markup and its styles now live in
 *   `components/admin/AdminPageHeader.tsx` and
 *   `components/admin/AdminPageHeader.module.css`. This file passes
 *   four props and delegates:
 *
 *     backHref   --  '/admin/blogs'
 *     backLabel  --  'Blogs'
 *     title      --  'New post'
 *     subtitle   --  the JSX fragment below (contains <strong>draft</strong>,
 *                    which is why the prop is ReactNode, not string)
 *
 *   The route-level wrapper (`.wrapper`) has also been extracted to
 *   `components/admin/AdminRouteWrapper.tsx` so the four create/edit
 *   routes no longer need a companion `page.module.css` file.
 *
 * ---------------------------------------------------------------------
 * THIS FILE IS THE SHORTEST ROUTE IN THE BLOG CMS. ON PURPOSE.
 * ---------------------------------------------------------------------
 *
 *   Everything that makes create mode different from edit mode lives
 *   INSIDE BlogForm, keyed on `initial === undefined`. Splitting the
 *   two modes across two Server Components would duplicate the
 *   route-level chrome (back link, title) and invite the two mode
 *   headers to drift. This route's only job is "render the header,
 *   then render the form with no initial."
 *
 *   Same discipline as the Pages create route -- see
 *   `admin/pages/new/page.tsx` for the fuller argument (role gate
 *   belongs to the layout, no `force-dynamic` export, no `key` prop
 *   on the form in create mode).
 *
 *   The ONLY divergence from the pages create route is the copy:
 *   "New post" instead of "New page", and the subtitle references
 *   the Blog lifecycle. The structural shape -- wrapper, header,
 *   back link, title, subtitle, form -- is byte-identical.
 *
 * ---------------------------------------------------------------------
 * ROLE GATE IS THE LAYOUT'S JOB -- NOT THIS PAGE'S
 * ---------------------------------------------------------------------
 *
 *   `admin/layout.tsx` runs the three-gate role check and redirects
 *   non-admins. By the time this component's render function runs,
 *   the caller is already an admin. Re-checking here would be a
 *   redundant /auth/me call and a second source of truth for the
 *   access policy.
 *
 * ---------------------------------------------------------------------
 * NO `export const dynamic = 'force-dynamic'`
 * ---------------------------------------------------------------------
 *
 *   This page has NO data fetch -- it renders an empty form. It
 *   would be a candidate for static rendering if the parent layout
 *   were not already force-dynamic (it reads cookies for the role
 *   gate). A page cannot be less dynamic than its layout, so the
 *   child export would be a no-op.
 *
 * ---------------------------------------------------------------------
 * NO `key` PROP ON <BlogForm />
 * ---------------------------------------------------------------------
 *
 *   The edit route uses `key={post.id}` to force React to
 *   re-initialize BlogForm's useState hooks when the document
 *   identity changes (e.g. after a successful create that pushes to
 *   /admin/blogs/<new-id>). This route has no identity -- it is a
 *   fresh mount every time the admin navigates to /admin/blogs/new.
 *   No key is needed.
 *
 *   Do NOT add `key="new"` "for symmetry." A key that never changes
 *   is equivalent to no key, and the reader wastes a moment
 *   wondering what identity it encodes.
 */

import { AdminPageHeader } from '../../../../../components/admin/AdminPageHeader';
import { AdminRouteWrapper } from '../../../../../components/admin/AdminRouteWrapper';
import { BlogForm } from '../../../../../components/admin/BlogForm';

// -----------------------------------------------------------------------------
// Route
// -----------------------------------------------------------------------------

export default function NewBlogRoute() {
  return (
    <AdminRouteWrapper>
      <AdminPageHeader
        backHref="/admin/blogs"
        backLabel="Blogs"
        title="New post"
        subtitle={
          <>
            The post is created as a <strong>draft</strong>. Publishing is a
            separate step, from the edit view.
          </>
        }
      />

      <BlogForm />
    </AdminRouteWrapper>
  );
}