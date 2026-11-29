/**
 * @businessplus/web -- Admin route wrapper
 *
 * A shared Server Component that provides the vertical flex layout
 * for admin create/edit routes.
 *
 * ---------------------------------------------------------------------
 * WHY THIS COMPONENT EXISTS
 * ---------------------------------------------------------------------
 *
 *   The four admin create/edit routes (`/admin/pages/new`,
 *   `/admin/pages/[id]`, `/admin/blogs/new`, `/admin/blogs/[id]`) all
 *   wrapped their content in the exact same `<div className={styles.wrapper}>`
 *   paired with an identical `.wrapper` CSS rule.
 *
 *   This component extracts that pattern. The route-level `page.tsx`
 *   files now wrap their `<AdminPageHeader>` and form in this component,
 *   and the route-level `page.module.css` files can be deleted.
 *
 * ---------------------------------------------------------------------
 * NO PROPS EXCEPT CHILDREN
 * ---------------------------------------------------------------------
 *
 *   This is a pure layout component. It does not take a title, a back
 *   link, or any other chrome. The header is handled separately by
 *   `<AdminPageHeader>`.
 *
 *   Keeping this component "dumb" means it can wrap ANY future admin
 *   route that needs the standard 20px gap and 24px vertical padding.
 */

import type { ReactNode } from 'react';

import styles from './AdminRouteWrapper.module.css';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface AdminRouteWrapperProps {
  readonly children: ReactNode;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function AdminRouteWrapper({ children }: AdminRouteWrapperProps) {
  return <div className={styles.wrapper}>{children}</div>;
}