/**
 * @businessplus/web -- admin edit page route
 *
 * The Server Component behind /admin/pages/[id]. Fetches the page by
 * id (ANY status -- drafts included; see fetchAdminPageById's header),
 * renders a route-level header via the SHARED `<AdminPageHeader>`
 * component with the breadcrumb slot, and hands off to
 * `<PageForm initial={page} />`.
 *
 * ---------------------------------------------------------------------
 * THE HEADER AND WRAPPER ARE NOW SHARED
 * ---------------------------------------------------------------------
 *
 *   Before this revision, this file carried an inline
 *   `<header className={styles.header}>` block with a back link, an
 *   `<h1>` set to the document's title, and a slug/status breadcrumb
 *   paragraph. So did the three sibling admin create/edit routes
 *   (pages new, blogs new, blogs edit). All four were byte-identical
 *   modulo the copy, and their `page.module.css` files all declared
 *   the same header classes.
 *
 *   The header markup and its styles now live in
 *   `components/admin/AdminPageHeader.tsx` and
 *   `components/admin/AdminPageHeader.module.css`. This file passes
 *   five props and delegates:
 *
 *     backHref    --  '/admin/pages'
 *     backLabel   --  'Pages'
 *     title       --  page.title (the document's own H1)
 *     slug        --  page.slug  (the component renders /{slug})
 *     statusText  --  computed from page.status (see below)
 *
 *   See `AdminPageHeader.tsx`'s file header for the extraction
 *   rationale and the "all-or-nothing breadcrumb" reasoning.
 *
 *   The route-level wrapper (`.wrapper`) has also been extracted to
 *   `components/admin/AdminRouteWrapper.tsx` so the four create/edit
 *   routes no longer need a companion `page.module.css` file.
 *
 *   Note the create/edit asymmetry in the header's optional slots:
 *   the create route uses `subtitle` (a prose paragraph), the edit
 *   route uses `slug` + `statusText` (a data breadcrumb). The
 *   component supports both independently.
 *
 * ---------------------------------------------------------------------
 * ROLE GATE IS THE LAYOUT'S JOB -- NOT THIS PAGE'S
 * ---------------------------------------------------------------------
 *
 *   admin/layout.tsx runs the three-gate role check (signed in ->
 *   role === 'admin' -> fall through) and redirects non-admins to /.
 *   By the time this page's render function runs, the caller is
 *   already known to be an admin.
 *
 *   Re-checking here would be a redundant network call to /auth/me
 *   on every edit-page render, and worse -- it would establish a
 *   second source of truth for "who may see this page." If the
 *   layout's gate ever changes (e.g. to add a super-admin tier),
 *   every page re-checking independently would have to be updated
 *   in lockstep. The gate lives in exactly one place.
 *
 *   If a future route needs a DIFFERENT gate than the layout's (say,
 *   a "super-admin-only" sub-area), that route goes under a new
 *   nested layout -- not into this file.
 *
 * ---------------------------------------------------------------------
 * 404 -> notFound()
 * ---------------------------------------------------------------------
 *
 *   fetchAdminPageById returns null when the id does not resolve to
 *   a document (see its JSDoc in lib/admin-pages.ts). That null is
 *   the "this URL is stale or wrong" signal -- a link to a deleted
 *   page, a hand-edited URL, a bookmark after a delete.
 *
 *   Calling notFound() lets Next.js render its standard 404 UI for
 *   this route segment. The alternative -- rendering an "empty form"
 *   that would create a NEW page on submit -- is worse: an admin
 *   who bookmarked /admin/pages/<deleted-id> would silently create
 *   a duplicate on their next save.
 *
 *   Every OTHER failure mode from the fetcher (network, timeout,
 *   5xx, malformed response) propagates as an ApiError. It bubbles
 *   to Next.js's error boundary, which is exactly the right UI for
 *   "the API is unreachable" -- distinct from "this page doesn't
 *   exist." Do not wrap the fetch in a try/catch; the two failure
 *   classes need different UIs and the framework already routes
 *   them correctly.
 *
 * ---------------------------------------------------------------------
 * WHY PageForm IS KEYED ON page.id
 * ---------------------------------------------------------------------
 *
 *   <PageForm key={page.id} initial={page} /> -- the key is not
 *   decorative. It is a correctness guarantee for one specific
 *   sequence:
 *
 *     1. Admin is on /admin/pages/new.  They fill the form and hit
 *        Create.
 *
 *     2. createPage() succeeds.  PageForm calls
 *        router.push('/admin/pages/<new-id>').
 *
 *     3. Next.js performs a soft navigation.  The layout is reused;
 *        the edit-page Server Component re-renders with the new id;
 *        PageForm appears in the same position in the tree.
 *
 *   Without a key, React's default reconciliation keys components
 *   by their position in the tree. Same position, same component
 *   type -- React reuses the instance. useState initializers DO
 *   NOT re-run on a reused instance. The form would render with
 *   the create-mode state (empty fields) even though `initial` is
 *   now the newly created page.
 *
 *   key={page.id} forces React to treat a different document as a
 *   different component. New id -> new key -> new instance -> fresh
 *   useState initializers seeded from the new `initial` prop.
 *
 *   This is the same reason React docs recommend keying list items
 *   on identity, not index -- here the "list" is a single-element
 *   subtree whose identity can change.
 *
 * ---------------------------------------------------------------------
 * WHY NO `export const dynamic = 'force-dynamic'`
 * ---------------------------------------------------------------------
 *
 *   The codebase rule (handoff v27 Section 18) is: "Layouts that
 *   read per-request state need export const dynamic = 'force-
 *   dynamic'." That rule applies to LAYOUTS, and it is satisfied
 *   by admin/layout.tsx (which reads cookies for the role gate).
 *
 *   This page does not need its own export, for two reasons:
 *
 *     1. A page cannot be LESS dynamic than its layout. If the
 *        layout is force-dynamic, every segment under it re-renders
 *        per request. The child's export would be redundant.
 *
 *     2. Even without (1), the data fetch here uses authedApiFetch,
 *        which defaults to cache: 'no-store'. A route whose only
 *        data source is no-store is automatically opted out of
 *        static rendering by Next.js. The explicit export would be
 *        belt-and-suspenders with no observable effect.
 *
 *   Do not add it. Redundant exports drift -- a future reader sees
 *   one and wonders whether the OTHER page is missing something.
 */

import { notFound } from 'next/navigation';

import { AdminPageHeader } from '../../../../../components/admin/AdminPageHeader';
import { AdminRouteWrapper } from '../../../../../components/admin/AdminRouteWrapper';
import { PageForm } from '../../../../../components/admin/PageForm';
import { fetchAdminPageById } from '../../../../../lib/admin-pages';

// -----------------------------------------------------------------------------
// Route props
// -----------------------------------------------------------------------------

/**
 * Next.js 16 route props for a dynamic segment. `params` is a
 * Promise that resolves to the segment's typed payload; awaiting it
 * inside the component body is the current App Router contract
 * (asynchronous params landed so that layouts, pages, and metadata
 * exports can all share a single resolution pass).
 */
interface EditPageRouteProps {
  readonly params: Promise<{ readonly id: string }>;
}

// -----------------------------------------------------------------------------
// Route
// -----------------------------------------------------------------------------

export default async function EditPageRoute({ params }: EditPageRouteProps) {
  const { id } = await params;

  const page = await fetchAdminPageById(id);

  if (page === null) {
    notFound();
  }

  return (
    <AdminRouteWrapper>
      <AdminPageHeader
        backHref="/admin/pages"
        backLabel="Pages"
        title={page.title}
        slug={page.slug}
        statusText={
          page.status === 'published'
            ? 'Live'
            : 'Draft -- not visible to visitors'
        }
      />

      <PageForm key={page.id} initial={page} />
    </AdminRouteWrapper>
  );
}