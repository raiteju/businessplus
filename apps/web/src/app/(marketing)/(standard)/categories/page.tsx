/**
 * @businessplus/web -- category index page
 *
 * The `/categories` route inside the `(marketing)` route group,
 * nested under `(standard)` for the two-tier MarketingHeader.
 * Renders every active category as a card that links into the
 * catalog pre-filtered to that category.
 *
 * ---------------------------------------------------------------------
 * WHY THIS PAGE EXISTS
 * ---------------------------------------------------------------------
 *
 *   Before this page, the signed-out nav in `MarketingHeader.tsx`
 *   carried a link labeled "Categories" that pointed at `/catalog`
 *   -- the SAME destination as the primary "Start Now" CTA. The
 *   label promised a taxonomy index; the href delivered a service
 *   listing.
 *
 *   The `?category=<slug>` filter on `/catalog` has existed since
 *   Phase 4 (see `catalog/page.tsx`), so the DESTINATION this page
 *   links into was already built. The missing piece was the
 *   DISCOVERY surface -- the page that shows "here are the
 *   categories you can browse". That is what `/categories` is.
 *
 * ---------------------------------------------------------------------
 * WHY THIS IS NOT `/categories/<slug>`
 * ---------------------------------------------------------------------
 *
 *   A category DETAIL page -- services within one category -- would
 *   semantically duplicate `/catalog?category=<slug>`. Two URLs for
 *   the same content is a caching and SEO liability: search engines
 *   would index both, users would land on whichever their source
 *   happened to link to, and Next.js's fetch cache would key them
 *   separately even though they render the same data.
 *
 *   If a category EVER needs its own page (category-specific hero,
 *   intro copy, curated subcategories), that's a different slice
 *   with an API change to add those fields to the Category shape.
 *   Today's Category has `name`, `slug`, `description`, `icon` --
 *   enough to render a card, not enough to justify a dedicated
 *   landing surface.
 *
 * ---------------------------------------------------------------------
 * CARD CONTENT -- WHAT EACH CARD RENDERS
 * ---------------------------------------------------------------------
 *
 *     [icon]  Category name
 *             Short description              →
 *
 *   Three pieces from the wire `Category`:
 *
 *     - `name`         -- the H2 on the card
 *     - `description`  -- a short blurb, non-null on the wire
 *     - `icon`         -- an icon IDENTIFIER string; the frontend
 *                         maps known values to SVG components
 *
 *   NO SERVICE COUNT. The public `Category` shape does not carry a
 *   `serviceCount` field (only the admin `AdminCategoryView` does).
 *   Adding a count here would require either an API change or a
 *   per-category fetch on render -- neither is justified for a
 *   navigation surface. When the wire carries a count, this card
 *   gains a muted "12 services" line.
 *
 * ---------------------------------------------------------------------
 * ICON RESOLUTION -- TWO-TIER LOOKUP PLUS A FALLBACK
 * ---------------------------------------------------------------------
 *
 *   The wire's `Category.icon` is deliberately a plain string, not
 *   a union. The docblock on that field says two things that pull
 *   in different directions:
 *
 *     "Icon identifier. Deliberately a string, not a union -- the
 *      icon library is a frontend concern..."  (implies icon NAME)
 *
 *     "The frontend maps known slugs to actual SVG/icon
 *       components..."  (implies CATEGORY SLUG)
 *
 *   Rather than pick an interpretation and hope, `resolveCategoryIcon`
 *   below tries BOTH, in this order:
 *
 *     1. Look up `category.icon` in the icon map.
 *     2. Look up `category.slug` in the icon map.
 *     3. Return the generic default icon.
 *
 *   The three seeded categories today (`cleaning`, `plumbing`,
 *   `maintenance`) have entries under BOTH keys, so the map works
 *   regardless of which convention the seed actually used. A new
 *   category added via the admin console without a map entry falls
 *   through to the default -- an honest "we don't have an icon for
 *   this yet" rather than a broken render.
 *
 *   The map is a MODULE-SCOPE CONSTANT so it lives outside the
 *   component's render scope. Adding an icon is one line here, not
 *   a schema change, not an API change.
 *
 * ---------------------------------------------------------------------
 * NO PAGINATION, NO FILTERS
 * ---------------------------------------------------------------------
 *
 *   Categories are a fixed, admin-curated taxonomy -- the same
 *   property that made them a table without pagination in the admin
 *   console (see `admin/categories/page.tsx`). The index page
 *   inherits that discipline: every active category renders, no
 *   "load more", no search-within-categories. A category index
 *   large enough to need pagination is a taxonomy that needs
 *   re-thinking, not a pagination UI.
 *
 * ---------------------------------------------------------------------
 * IMPORT DEPTH -- FOUR `../` (SAME AS /catalog AND /blog)
 * ---------------------------------------------------------------------
 *
 *   This file lives at:
 *
 *     src/app/(marketing)/(standard)/categories/page.tsx
 *
 *   Same depth as `catalog/page.tsx`, so the same four `../` reach
 *   `src/`. From there, `lib/catalog` resolves to
 *   `src/lib/catalog.ts`.
 *
 * ---------------------------------------------------------------------
 * OUTER ELEMENT IS <div>, NOT <main>
 * ---------------------------------------------------------------------
 *
 *   `(marketing)/(standard)/layout.tsx` already renders the page
 *   shell with `<main id="main-content">` and `<SiteFooter />`. This
 *   page returns a plain `<div>` as its root -- nesting a second
 *   `<main>` would produce invalid HTML and break the skip-link
 *   target. Same posture as `catalog/page.tsx`.
 *
 * ---------------------------------------------------------------------
 * ERROR POSTURE -- LOUD, SAME AS EVERY OTHER PUBLIC PAGE
 * ---------------------------------------------------------------------
 *
 *   `fetchCategories` throws on any non-2xx response. This page does
 *   NOT catch. If the API is unreachable, Next.js's error overlay
 *   surfaces the underlying fetch error.
 *
 *   AN EMPTY CATEGORY LIST IS NOT AN ERROR. `[]` is technically
 *   renderable -- a fresh install before the seed runs, or a
 *   maintenance window where every category was deactivated. The
 *   page renders an empty state rather than throwing.
 */

import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import Link from 'next/link';

import { fetchCategories } from '../../../../lib/catalog';

import styles from './page.module.css';

import type { Category } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Browse Categories',
  description:
    'Browse every service category on BusinessPlus — from cleaning and ' +
    'plumbing to maintenance and beyond.',
};

// -----------------------------------------------------------------------------
// Icon resolution
// -----------------------------------------------------------------------------

/**
 * Icon map. Keyed by whatever value the seed happens to use for
 * `Category.icon` OR by the category slug -- see "ICON RESOLUTION --
 * TWO-TIER LOOKUP PLUS A FALLBACK" in the file header for the
 * two-tier lookup rationale.
 *
 * Adding a new entry is one line. The map is a compile-time-safe
 * `Record<string, ReactNode>` because JSX values are React elements,
 * not strings.
 */
const CATEGORY_ICONS: Record<string, ReactNode> = {
  // By slug (matches the seeded categories in the launch install)
  cleaning: <SparklesIcon />,
  plumbing: <WrenchIcon />,
  maintenance: <GearIcon />,

  // By icon identifier -- same entries, in case the seed used these
  // names instead of the slug. See the file header for the ambiguity.
  sparkles: <SparklesIcon />,
  wrench: <WrenchIcon />,
  gear: <GearIcon />,
  cog: <GearIcon />,
  tools: <WrenchIcon />,
};

/**
 * Resolve an icon for a category. See "ICON RESOLUTION" in the file
 * header for the two-tier lookup order and the fallback contract.
 *
 * The lookup order is deliberate: `icon` first because the field
 * exists for that purpose; `slug` second because the field's docblock
 * also names it; `default` third because a new category without a map
 * entry should render something rather than nothing.
 */
function resolveCategoryIcon(category: Category): ReactNode {
  const byIcon = CATEGORY_ICONS[category.icon];
  if (byIcon !== undefined) {
    return byIcon;
  }
  const bySlug = CATEGORY_ICONS[category.slug];
  if (bySlug !== undefined) {
    return bySlug;
  }
  return <TagIcon />;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function CategoriesIndexPage() {
  // The API returns active categories only, already sorted by
  // editorial `order` ascending. No client-side filtering or
  // re-sorting is needed -- see `lib/catalog.ts`'s `fetchCategories`
  // JSDoc.
  const categories = await fetchCategories();

  return (
    <div className={`container ${styles.root}`}>
      <header className={styles.header}>
        <h1 className={styles.heading}>Browse Categories</h1>
        <p className={styles.subheading}>
          {categories.length === 1
            ? '1 category available'
            : `${categories.length} categories available`}
        </p>
      </header>

      {categories.length === 0 ? (
        <div className={styles.empty}>
          <p className={styles.emptyTitle}>No categories yet.</p>
          <p className={styles.emptyHint}>
            Check back soon — the catalog is being set up.
          </p>
        </div>
      ) : (
        <ul className={styles.grid}>
          {categories.map((category) => (
            <li key={category.id} className={styles.gridItem}>
              <CategoryCard category={category} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Card
//
// Extracted so the page body stays a thin list + header. Same
// discipline as `catalog/page.tsx` (whose card extraction to
// `ServiceCard.tsx` predates this page) and `BlogCard.tsx`.
//
// The card is a single <Link> -- clicking anywhere navigates to the
// filtered catalog. No nested interactive elements; the chevron is a
// decorative <span>.
// -----------------------------------------------------------------------------

function CategoryCard({ category }: { readonly category: Category }) {
  return (
    <Link
      href={`/catalog?category=${encodeURIComponent(category.slug)}`}
      className={styles.card}
    >
      <span className={styles.cardIcon} aria-hidden="true">
        {resolveCategoryIcon(category)}
      </span>

      <span className={styles.cardBody}>
        <span className={styles.cardTitle}>{category.name}</span>
        <span className={styles.cardDescription}>{category.description}</span>
      </span>

      <span className={styles.cardChevron} aria-hidden="true">
        <ChevronRightIcon />
      </span>
    </Link>
  );
}

// -----------------------------------------------------------------------------
// Icons
//
// All icons are single-color, `stroke="currentColor"`, `aria-hidden`.
// The parent card's `cardIcon` wrapper controls size and color; the
// SVGs just draw the shape.
// -----------------------------------------------------------------------------

function SparklesIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
      <path d="M20 3v4" />
      <path d="M22 5h-4" />
    </svg>
  );
}

function WrenchIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
    </svg>
  );
}

function GearIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3" />
      <path d="M12 19v3" />
      <path d="M4.22 4.22l2.12 2.12" />
      <path d="M17.66 17.66l2.12 2.12" />
      <path d="M2 12h3" />
      <path d="M19 12h3" />
      <path d="M4.22 19.78l2.12-2.12" />
      <path d="M17.66 6.34l2.12-2.12" />
    </svg>
  );
}

function TagIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <line x1="7" y1="7" x2="7.01" y2="7" />
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}