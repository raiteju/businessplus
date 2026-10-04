/**
 * @businessplus/web -- admin page header
 *
 * The route-level header rendered at the top of every admin CREATE and
 * EDIT page. Three slots:
 *
 *   - ALWAYS: a back link ("<- Pages" / "<- Blogs") and the page title.
 *   - OPTIONALLY: a subtitle paragraph (used in create mode: "The page
 *     is created as a draft...").
 *   - OPTIONALLY: a slug + status breadcrumb (used in edit mode: a
 *     `<code>` pill with the URL, a middot separator, then the status
 *     text "Live" or "Draft -- not visible to visitors").
 *
 * Both optional slots can coexist; today's pages use one or the other,
 * but a future route with both (e.g. a subtitle that explains an edit
 * flow and a breadcrumb that shows state) renders correctly without a
 * component change.
 *
 * ---------------------------------------------------------------------
 * WHY THIS EXISTS
 * ---------------------------------------------------------------------
 *
 *   Before this component, `admin/pages/new/page.tsx`,
 *   `admin/pages/[id]/page.tsx`, `admin/blogs/new/page.tsx`, and
 *   `admin/blogs/[id]/page.tsx` each carried the same header markup
 *   inline, and their respective `page.module.css` files carried
 *   byte-identical header classes. Two consumers with identical shape
 *   is the extraction threshold the codebase uses elsewhere (see
 *   `BlogCard.tsx` for the same move on the public blog surfaces).
 *
 *   The routes that adopt this component keep their own
 *   `page.module.css` for the page-LEVEL wrapper (`.wrapper` -- the
 *   vertical flex column that stacks the header above the form).
 *   That wrapper is page structure, not header structure, and stays
 *   where it belongs.
 *
 * ---------------------------------------------------------------------
 * WHY `subtitle` IS A `ReactNode`, NOT A `string`
 * ---------------------------------------------------------------------
 *
 *   The create-mode subtitle contains inline markup:
 *
 *     "The page is created as a <strong>draft</strong>. Publishing
 *      is a separate step, from the edit view."
 *
 *   A `string` prop would force the component to invent markup or
 *   force the caller to strip it. `ReactNode` lets the caller compose
 *   the paragraph without the component guessing. Same reasoning as
 *   the `statusText` slot, which the edit routes build from a
 *   ternary on `page.status`.
 *
 *   No `dangerouslySetInnerHTML` anywhere -- the caller supplies real
 *   JSX, the component just renders it inside the styled `<p>`.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT, NO `'use client'`
 * ---------------------------------------------------------------------
 *
 *   Every interactive element (the back link) is a plain `<Link>`,
 *   which is a Server Component in the App Router. Nothing here
 *   holds state, listens for events, or reads the pathname. The
 *   component is a pure function of its props.
 *
 *   This matters because it can be rendered inside the many
 *   Server Component admin routes without pulling a client bundle
 *   into each one. The routes it replaces were all Server
 *   Components for the same reason.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS COMPONENT DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No `<h2>` or lower. The title is the route's `<h1>`; anything
 *     below it in the page body owns its own heading levels.
 *
 *   - No `metadata` export. Metadata is per-route and lives in the
 *     page files.
 *
 *   - No wrapper `<div>`. The page-level `.wrapper` (the flex
 *     column that stacks header + form) stays in each page's
 *     `page.module.css`. See "WHY THIS EXISTS".
 *
 *   - No status-aware styling. The `statusText` slot renders as
 *     plain muted text -- it does not parse "Draft" or "Live" and
 *     paint a badge. The pages that show status badges (the
 *     /admin/pages list, the admin shell) do so on their own terms.
 *     If a future edit-page header wants a real badge, that is a
 *     `statusBadge?: ReactNode` slot added to this component --
 *     not a change to `statusText`'s contract.
 */

import Link from 'next/link';

import type { ReactNode } from 'react';

import styles from './AdminPageHeader.module.css';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

export interface AdminPageHeaderProps {
  /**
   * The URL the back link points at -- typically the LIST page for
   * this section (`/admin/pages`, `/admin/blogs`, etc.). Rendered
   * through Next.js's `<Link>` so navigation is a soft transition
   * that preserves the admin shell chrome.
   */
  readonly backHref: string;

  /**
   * The back link's visible label -- typically the section name
   * ("Pages", "Blogs") without an arrow, because the arrow is
   * rendered by the component. Passing "Pages" renders
   * "<- Pages".
   */
  readonly backLabel: string;

  /**
   * The `<h1>`. Every admin create/edit route has exactly one of
   * these. Callers pass the human-readable title: for create routes
   * it is a literal ("New page"); for edit routes it is the
   * document's own title (`page.title`, `post.title`).
   */
  readonly title: string;

  /**
   * Optional subtitle paragraph rendered below the title. Used
   * primarily by create routes to explain the draft-first workflow.
   * Contains inline markup -- see "WHY `subtitle` IS A `ReactNode`".
   *
   * When `undefined`, the paragraph is not rendered. An empty string
   * would render an empty `<p>` (a visual gap); callers should
   * omit the prop entirely to skip the slot.
   */
  readonly subtitle?: ReactNode;

  /**
   * The document's URL slug, WITHOUT the leading slash. Rendered
   * inside a `<code>` pill in the breadcrumb row as `/{slug}`.
   *
   * The LEADING SLASH IS ADDED BY THIS COMPONENT, not by the
   * caller. This is a small consistency guarantee: every breadcrumb
   * reads `/{slug}` even if a caller forgot to prefix.
   *
   * Must be provided together with `statusText` for the breadcrumb
   * to render. Providing only one of the pair is a caller bug --
   * the component renders nothing rather than a half-built
   * breadcrumb.
   */
  readonly slug?: string;

  /**
   * The status text shown after the slug pill in the breadcrumb row.
   * Typically "Live" or "Draft -- not visible to visitors", computed
   * by the caller from the document's `status` field.
   *
   * Must be provided together with `slug`; see that prop's docblock.
   */
  readonly statusText?: ReactNode;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function AdminPageHeader({
  backHref,
  backLabel,
  title,
  subtitle,
  slug,
  statusText,
}: AdminPageHeaderProps) {
  // The breadcrumb renders only when BOTH `slug` and `statusText`
  // are present. A caller who provides one but not the other gets
  // a header without a breadcrumb -- not a half-built row. The
  // check is `!== undefined` (not truthiness) so a caller who
  // passes `statusText=""` gets the breadcrumb rendered with an
  // empty text span; there is no "empty means skip" magic.
  const showBreadcrumb = slug !== undefined && statusText !== undefined;

  return (
    <header className={styles.header}>
      <Link href={backHref} className={styles.backLink}>
        <span aria-hidden="true">&larr;</span> {backLabel}
      </Link>

      <h1 className={styles.title}>{title}</h1>

      {subtitle !== undefined ? (
        <p className={styles.subtitle}>{subtitle}</p>
      ) : null}

      {showBreadcrumb ? (
        <p className={styles.breadcrumb}>
          <code className={styles.slugCode}>/{slug}</code>
          <span className={styles.breadcrumbSeparator} aria-hidden="true">
            &middot;
          </span>
          <span className={styles.breadcrumbMeta}>{statusText}</span>
        </p>
      ) : null}
    </header>
  );
}