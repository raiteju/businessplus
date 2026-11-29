/**
 * @businessplus/web -- admin edit blog route
 *
 * The Server Component behind /admin/blogs/[id]. Fetches the post
 * by id (ANY status -- drafts included; see fetchAdminBlogById's
 * header), renders a route-level header via the SHARED
 * `<AdminPageHeader>` component with the breadcrumb slot, and hands
 * off to `<BlogForm initial={post} />`.
 *
 * ---------------------------------------------------------------------
 * THE HEADER AND WRAPPER ARE NOW SHARED
 * ---------------------------------------------------------------------
 *
 *   Before this revision, this file carried an inline
 *   `<header className={styles.header}>` block with a back link, an
 *   `<h1>` set to the document's title, and a slug/status breadcrumb
 *   paragraph. So did the three sibling admin create/edit routes
 *   (blogs new, pages new, pages edit). All four were byte-identical
 *   modulo the copy, and their `page.module.css` files all declared
 *   the same header classes.
 *
 *   The header markup and its styles now live in
 *   `components/admin/AdminPageHeader.tsx` and
 *   `components/admin/AdminPageHeader.module.css`. This file passes
 *   five props and delegates:
 *
 *     backHref    --  '/admin/blogs'
 *     backLabel   --  'Blogs'
 *     title       --  post.title (the document's own H1)
 *     slug        --  post.slug  (the component renders /{slug})
 *     statusText  --  computed from post.status (see below)
 *
 *   The route-level wrapper (`.wrapper`) has also been extracted to
 *   `components/admin/AdminRouteWrapper.tsx` so the four create/edit
 *   routes no longer need a companion `page.module.css` file.
 *
 *   See `AdminPageHeader.tsx`'s file header for the extraction
 *   rationale and the "all-or-nothing breadcrumb" reasoning.
 *
 *   The create/edit asymmetry in the header's optional slots is the
 *   same here as on the Pages edit route: `subtitle` (prose) is the
 *   create-mode slot; `slug` + `statusText` (data breadcrumb) is the
 *   edit-mode slot. The component supports both independently.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE MIRRORS admin/pages/[id]/page.tsx
 * ---------------------------------------------------------------------
 *
 *   Blog and Page share the same admin edit route shape: fetch by
 *   id, 404 on null, render a chrome header, delegate the form.
 *   Every convention the pages edit route settled is COPIED
 *   verbatim -- see `admin/pages/[id]/page.tsx` for the fuller
 *   reasoning:
 *
 *     - ROLE GATE IS THE LAYOUT'S JOB. `admin/layout.tsx` runs the
 *       three-gate role check and redirects non-admins. Re-checking
 *       here would be a redundant /auth/me call and a second source
 *       of truth for the access policy.
 *
 *     - 404 -> notFound(). A null from the fetcher means "this URL
 *       is stale or wrong" -- a deleted post, a hand-edited URL, a
 *       bookmark after a delete. Rendering an empty form instead
 *       would let an admin who bookmarked /admin/blogs/<deleted-id>
 *       silently create a duplicate on their next save.
 *
 *     - OTHER FAILURES PROPAGATE. Network drops, timeouts, 5xx, and
 *       malformed responses throw. Do not wrap the fetch in a
 *       try/catch -- the two failure classes (missing vs. broken)
 *       need different UIs and Next.js already routes them
 *       correctly.
 *
 *     - THE FORM IS KEYED ON post.id. See "WHY BlogForm IS KEYED ON
 *       post.id" below -- the reasoning is identical to the pages
 *       edit route's `key={page.id}`, just restated here for the
 *       Blog sequence.
 *
 *     - NO `export const dynamic = 'force-dynamic'`. A page cannot
 *       be less dynamic than its layout, and the fetcher uses
 *       `cache: 'no-store'` by default (via `authedApiFetch`). The
 *       explicit export would be a no-op.
 *
 *   Where Blog DIVERGES from Page is only copy -- "Blogs" instead
 *   of "Pages" in the back-link label, "post" instead of "page" in
 *   the draft-notice text, and the type of the fetched document
 *   (`BlogView` vs `PageView`). The structural shape -- wrapper,
 *   header, back link, title, breadcrumb, form -- is byte-identical.
 *
 * ---------------------------------------------------------------------
 * WHY BlogForm IS KEYED ON post.id
 * ---------------------------------------------------------------------
 *
 *   <BlogForm key={post.id} initial={post} /> -- the key is not
 *   decorative. It is a correctness guarantee for one specific
 *   sequence:
 *
 *     1. Admin is on /admin/blogs/new.  They fill the form and hit
 *        Create.
 *
 *     2. createBlog() succeeds.  BlogForm calls
 *        router.push('/admin/blogs/<new-id>').
 *
 *     3. Next.js performs a soft navigation.  The layout is reused;
 *        the edit-page Server Component re-renders with the new id;
 *        BlogForm appears in the same position in the tree.
 *
 *   Without a key, React's default reconciliation keys components
 *   by their position in the tree. Same position, same component
 *   type -- React reuses the instance. useState initializers DO
 *   NOT re-run on a reused instance. The form would render with
 *   the create-mode state (empty fields) even though `initial` is
 *   now the newly created post.
 *
 *   key={post.id} forces React to treat a different document as a
 *   different component. New id -> new key -> new instance -> fresh
 *   useState initializers seeded from the new `initial` prop.
 */

import { notFound } from 'next/navigation';

import { AdminPageHeader } from '../../../../../components/admin/AdminPageHeader';
import { AdminRouteWrapper } from '../../../../../components/admin/AdminRouteWrapper';
import { BlogForm } from '../../../../../components/admin/BlogForm';
import { fetchAdminBlogById } from '../../../../../lib/admin-blogs';

// -----------------------------------------------------------------------------
// Route props
// -----------------------------------------------------------------------------

/**
 * Next.js 16 route props for a dynamic segment. `params` is a
 * Promise that resolves to the segment's typed payload; awaiting it
 * inside the component body is the current App Router contract.
 */
interface EditBlogRouteProps {
  readonly params: Promise<{ readonly id: string }>;
}

// -----------------------------------------------------------------------------
// Route
// -----------------------------------------------------------------------------

export default async function EditBlogRoute({ params }: EditBlogRouteProps) {
  const { id } = await params;

  const post = await fetchAdminBlogById(id);

  if (post === null) {
    notFound();
  }

  return (
    <AdminRouteWrapper>
      <AdminPageHeader
        backHref="/admin/blogs"
        backLabel="Blogs"
        title={post.title}
        slug={post.slug}
        statusText={
          post.status === 'published'
            ? 'Live'
            : 'Draft -- not visible to visitors'
        }
      />

      <BlogForm key={post.id} initial={post} />
    </AdminRouteWrapper>
  );
}