/**
 * @businessplus/web -- BlogsRow section
 *
 * Three article cards + a "Read All Blogs" link. Server Component.
 *
 * ---------------------------------------------------------------------
 * THE CARD MOVED OUT -- WHY
 * ---------------------------------------------------------------------
 *
 *   This file previously owned an inline `BlogCard` function. That
 *   function was byte-identical (modulo heading level) to the card
 *   the /blog list page rendered -- the same markup, the same
 *   triple-guard cover resolution, the same date format. Two
 *   consumers of the same shape IS the extraction threshold the
 *   codebase uses elsewhere (see ServiceCard.tsx).
 *
 *   The card now lives at `components/BlogCard.tsx` as a shared
 *   component. This file's job is the SECTION: heading, "Read All
 *   Blogs" link, empty-state, grid. The card's job is the CARD:
 *   image, title, date, excerpt, Read More pill.
 *
 *   THE HEADING LEVEL IS THE ONE DIVERGENCE. The section renders an
 *   <h2> ("Blogs and Articles"), so the cards are <h3>s to sit
 *   under it in the document outline. The /blog list page's H1 IS
 *   "Blogs and Articles", so its cards are <h2>s. The card takes a
 *   `headingLevel: 2 | 3` prop to keep both surfaces'
 *   outlines correct without forking the component.
 *
 * ---------------------------------------------------------------------
 * THE MOCK DATA IS GONE -- REAL DATA FROM THE BLOG CMS
 * ---------------------------------------------------------------------
 *
 *   This file previously hardcoded three fake posts (`MOCK_BLOGS`).
 *   The homepage now fetches the three most-recent published posts
 *   via `fetchPublishedBlogs({ pageSize: 3 })` and passes them as
 *   the `posts` prop. The component is a PURE RENDERER -- it does
 *   not fetch, does not own loading state, and does not decide how
 *   many posts to show. Same discipline as `<ServiceGrid>`.
 *
 * ---------------------------------------------------------------------
 * EMPTY STATE -- RENDER null, NOT A BROKEN SECTION
 * ---------------------------------------------------------------------
 *
 *   When the blog CMS has zero published posts (fresh install, all
 *   drafts, or the operator is mid-edit), this component renders
 *   `null`. A "Blogs and Articles" heading with nothing below it
 *   reads as a bug; hiding the section is honest.
 *
 *   Contrast with the homepage's other sections:
 *     - `<ServiceGrid>` renders an empty grid shell -- the section
 *       title ("Most Popular Services in Dubai") is meaningful even
 *       when empty, and the "Browse all" link still works.
 *     - `<HomeRowBanner>` renders `null` when no banner exists --
 *       same posture as this file, because a "Sponsored" band with
 *       no sponsor is confusing.
 *
 *   The distinction: sections with a FALLBACK CONTENT MODE stay
 *   visible; sections that only make sense with content hide
 *   themselves. Blog cards have no meaningful empty state, so
 *   they hide.
 */

import { BlogCard } from '../BlogCard';

import styles from './BlogsRow.module.css';

import type { BlogSummary } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface BlogsRowProps {
  /**
   * The posts to render, in display order. The caller decides the
   * order (the homepage passes "first 3, newest published first"
   * from `fetchPublishedBlogs({ pageSize: 3 })`).
   *
   * Every item is a `BlogSummary` -- the list-row shape from the
   * wire contract. It carries title, excerpt, cover image, author
   * byline, tags, and dates, but NOT the body or SEO block.
   */
  readonly posts: readonly BlogSummary[];
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function BlogsRow({ posts }: BlogsRowProps) {
  // Empty state: hide the whole section. See "EMPTY STATE" in the
  // file header for why `null` beats an empty shell here.
  if (posts.length === 0) {
    return null;
  }

  return (
    <section className={styles.root}>
      <div className="container">
        <div className={styles.header}>
          <span className={styles.eyebrow} aria-hidden="true" />
          <h2 className={styles.title}>Blogs and Articles</h2>
          <a href="/blog" className={styles.browseAll}>
            Read All Blogs
          </a>
        </div>

        <div className={styles.grid}>
          {posts.map((post) => (
            <BlogCard key={post.id} post={post} headingLevel={3} />
          ))}
        </div>
      </div>
    </section>
  );
}