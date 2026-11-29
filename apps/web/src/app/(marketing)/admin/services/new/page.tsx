/**
 * @businessplus/web -- admin services create page
 *
 * Thin Server Component that:
 *
 *   1. Fetches the category list (for the form's dropdown).
 *   2. Renders the page chrome via the shared `<AdminPageHeader>`.
 *   3. Renders `<ServiceForm mode="create" categories={...} />`.
 *
 * No client state at this layer. Every interactive concern -- field
 * state, submit handling, the category dropdown's value, the
 * starting-price / JSON-formSchema sub-editors, error rendering --
 * lives inside `ServiceForm`.
 *
 * ---------------------------------------------------------------------
 * THE HEADER AND WRAPPER ARE NOW SHARED
 * ---------------------------------------------------------------------
 *
 *   Before this revision, this file carried an inline `<nav>` for the
 *   breadcrumb and an `<header>` block with an `<h1>` and a subtitle
 *   paragraph. So did the sibling create/edit routes for Pages, Blogs,
 *   and Categories. All of them were byte-identical modulo the copy,
 *   and their `page.module.css` files all declared the same header
 *   classes.
 *
 *   The header markup and its styles now live in
 *   `components/admin/AdminPageHeader.tsx` and
 *   `components/admin/AdminPageHeader.module.css`. This file passes
 *   three props and delegates:
 *
 *     backHref   --  '/admin/services'
 *     backLabel  --  'Services'
 *     title      --  'New service'
 *     subtitle   --  the prose paragraph describing service creation
 *
 *   The route-level wrapper (`.wrapper`) has also been extracted to
 *   `components/admin/AdminRouteWrapper.tsx` so the four create/edit
 *   routes no longer need a companion `page.module.css` file.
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
 *   to the Client Component as a prop.
 *
 * ---------------------------------------------------------------------
 * WHY THERE IS NO SIGNED-OUT GUARD HERE
 * ---------------------------------------------------------------------
 *
 *   The `/admin/*` route group is gated by
 *   `app/(marketing)/admin/layout.tsx`, which performs a three-stage
 *   role check and redirects before this page renders.
 *
 * ---------------------------------------------------------------------
 * THE CATEGORY LIST IS UNFILTERED
 * ---------------------------------------------------------------------
 *
 *   `fetchAdminCategories()` returns EVERY category -- active and
 *   inactive. The API's create-time check (`SERVICE_CATEGORY_INACTIVE`)
 *   will reject a submission against an inactive category with an
 *   actionable error. Hiding inactive categories here would produce a
 *   "why isn't my category in the dropdown?" support question.
 *
 * ---------------------------------------------------------------------
 * METADATA
 * ---------------------------------------------------------------------
 *
 *   Static title only. The admin console is not indexed.
 */

import { AdminPageHeader } from '../../../../../components/admin/AdminPageHeader';
import { AdminRouteWrapper } from '../../../../../components/admin/AdminRouteWrapper';
import { ServiceForm } from '../../../../../components/admin/ServiceForm';
import { fetchAdminCategories } from '../../../../../lib/admin-categories';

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
    <AdminRouteWrapper>
      <AdminPageHeader
        backHref="/admin/services"
        backLabel="Services"
        title="New service"
        subtitle="Define a catalog item customers can request quotes for. New services are automatically made available in every active city -- specific cities can be paused later from the service's detail page."
      />

      <ServiceForm mode="create" categories={categories} />
    </AdminRouteWrapper>
  );
}