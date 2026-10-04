/**
 * @businessplus/web -- blog listing page
 *
 * The `/blog` route inside the `(marketing)` route group, nested
 * under `(standard)` for the two-tier MarketingHeader. Renders a
 * paginated grid of published blog posts.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE EXISTS (AND WHY IT IS NOT THE HOMEPAGE STRIP)
 * ---------------------------------------------------------------------
 *
 *   The homepage's `<BlogsRow>` renders the THREE most-recent posts
 *   as a compact promotional strip. Its "Read All Blogs" link
 *   points here. This page is the DESTINATION of that link -- the
 *   full editorial listing.
 *
 *   The two surfaces are DIFFERENT by design:
 *
 *     BlogsRow (homepage)   -- fixed 3 posts, no pagination, no
 *                              filters, no page chrome. Purely
 *                              promotional.
 *
 *     /blog (this file)     -- paginated, tag-filterable, page
 *                              chrome (heading, subheading), SEO
 *                              metadata, prev/next navigation.
 *
 *   Both render the SAME CARD COMPONENT (`components/BlogCard.tsx`).
 *   The heading-level prop is the one thing that differs:
 *   BlogsRow's cards are `<h3>` (under the section's `<h2>`); this
 *   page's cards are `<h2>` (top-level content under the page's
 *   `<h1>`). See `BlogCard.tsx` "HEADING LEVEL IS A PROP".
 *
 * ---------------------------------------------------------------------
 * THE CARD MOVED OUT OF THIS FILE
 * ---------------------------------------------------------------------
 *
 *   Earlier revisions of this file owned an inline `BlogCard`
 *   function. That function was byte-identical (modulo heading level
 *   and hover styling) to the card the homepage's `<BlogsRow>` was
 *   rendering -- the same cover resolution, the same markup, the
 *   same date/excerpt/Read-More layout.
 *
 *   Two consumers of the same card IS the extraction threshold the
 *   codebase uses elsewhere (see `ServiceCard.tsx`). The card now
 *   lives at `components/BlogCard.tsx` as a shared component. This
 *   file's remaining job is pagination, filter state, empty state,
 *   and page chrome.
 *
 * ---------------------------------------------------------------------
 * PAGINATION -- URL-AS-STATE, SAME AS /catalog
 * ---------------------------------------------------------------------
 *
 *   `?page=N` is 1-indexed. `?tag=X` filters by tag. Both are
 *   read from `searchParams` (Next.js 15+ Promise shape) and used
 *   verbatim in the fetch.
 *
 *   The pagination footer is a pair of `<a href>` prev/next links
 *   built from the CURRENT URL state -- no client-side state, no
 *   JS for pagination, back-button correct, shareable.
 *
 *   Same "URL is the source of truth" discipline as
 *   `catalog/page.tsx`.
 *
 * ---------------------------------------------------------------------
 * CITY IS NOT A FILTER
 * ---------------------------------------------------------------------
 *
 *   Unlike `/catalog`, blog posts are GLOBAL -- the Blog contract
 *   has no `cityId`. A post about plumbing pricing in Dubai is
 *   readable by anyone in any market. There is therefore no
 *   `?city=` param on this page and no city resolution step.
 *
 * ---------------------------------------------------------------------
 * IMPORT DEPTH -- FOUR `../` (SAME AS /catalog)
 * ---------------------------------------------------------------------
 *
 *   This file lives at:
 *
 *     src/app/(marketing)/(standard)/blog/page.tsx
 *
 *   Same depth as `catalog/page.tsx`, so the same four `../`
 *   reach `src/`. From there, `components/BlogCard` resolves to
 *   `src/components/BlogCard.tsx`, and `lib/blogs` resolves to
 *   `src/lib/blogs.ts`.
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
 *   `fetchPublishedBlogs` throws on any non-2xx response. This page
 *   does NOT catch. If the API is unreachable, Next.js's error
 *   overlay surfaces the underlying fetch error.
 *
 *   AN EMPTY LIST IS NOT AN ERROR. `{ blogs: [], total: 0, ... }`
 *   is the normal state on a fresh install (no posts published
 *   yet). The page renders an empty state; it does not throw.
 */

import type { Metadata } from 'next';

import { BlogCard } from '../../../../components/BlogCard';
import { fetchPublishedBlogs } from '../../../../lib/blogs';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Blogs and Articles',
  description:
    'Guides, tips, and stories from BusinessPlus — helping you get more ' +
    'from local service providers.',
};

// -----------------------------------------------------------------------------
// Search-param shape (mirrors catalog/page.tsx)
// -----------------------------------------------------------------------------

type SearchParamsRecord = Record<
  string,
  string | readonly string[] | undefined
>;

interface BlogListPageProps {
  readonly searchParams: Promise<SearchParamsRecord>;
}

/**
 * Reduce a `searchParams` value to a single trimmed string. Same
 * helper as `catalog/page.tsx` -- duplicated locally rather than
 * extracted, because it is three lines and the codebase's
 * convention is to keep tiny param normalisers page-local.
 */
function readParam(value: string | readonly string[] | undefined): string {
  if (value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value.trim();
  }
  const first = value[0];
  return first !== undefined ? first.trim() : '';
}

/**
 * Parse the `?page=` param. Anything that is not a positive integer
 * falls back to 1. A `?page=999` on a 2-page list returns an empty
 * `blogs` array with the correct total — the empty state handles it
 * gracefully.
 */
function readPageParam(raw: string): number {
  if (raw.length === 0) {
    return 1;
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) {
    return 1;
  }
  return Math.floor(n);
}

/**
 * Build a `/blog` URL with the given page number, preserving the
 * current tag filter. Used for the prev/next links so pagination
 * does not silently drop the active tag.
 */
function buildPageHref(page: number, tag: string): string {
  const params = new URLSearchParams();
  if (page > 1) {
    params.set('page', String(page));
  }
  if (tag.length > 0) {
    params.set('tag', tag);
  }
  const qs = params.toString();
  return qs.length > 0 ? `/blog?${qs}` : '/blog';
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function BlogListPage({
  searchParams,
}: BlogListPageProps) {
  const params = await searchParams;

  const pageParam = readParam(params.page);
  const tagParam = readParam(params.tag);

  const page = readPageParam(pageParam);

  const result = await fetchPublishedBlogs({
    page,
    ...(tagParam.length > 0 ? { tag: tagParam } : {}),
  });

  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const hasPrev = page > 1;
  const hasNext = page < totalPages;

  const subheading =
    tagParam.length > 0
      ? `${result.total} post${result.total === 1 ? '' : 's'} tagged "${tagParam}"`
      : `${result.total} post${result.total === 1 ? '' : 's'}`;

  return (
    <div className={`container ${styles.root}`}>
      <header className={styles.header}>
        <h1 className={styles.heading}>
          {tagParam.length > 0 ? `Tagged: ${tagParam}` : 'Blogs and Articles'}
        </h1>
        <p className={styles.subheading}>{subheading}</p>
      </header>

      {tagParam.length > 0 && (
        <a href="/blog" className={styles.clearTag}>
          ← Back to all posts
        </a>
      )}

      {result.blogs.length === 0 ? (
        <div className={styles.empty}>
          <p className={styles.emptyTitle}>
            {tagParam.length > 0
              ? 'No posts match this tag yet.'
              : 'No blog posts yet.'}
          </p>
          <p className={styles.emptyHint}>
            {tagParam.length > 0
              ? 'Try browsing all posts instead.'
              : 'Check back soon — new articles are on the way.'}
          </p>
        </div>
      ) : (
        <ul className={styles.grid}>
          {result.blogs.map((post) => (
            <li key={post.id} className={styles.gridItem}>
              <BlogCard post={post} headingLevel={2} />
            </li>
          ))}
        </ul>
      )}

      {(hasPrev || hasNext) && (
        <nav
          aria-label="Blog pagination"
          className={styles.pagination}
        >
          {hasPrev ? (
            <a
              href={buildPageHref(page - 1, tagParam)}
              className={styles.pageLink}
            >
              ← Previous
            </a>
          ) : (
            <span className={styles.pageLinkDisabled}>← Previous</span>
          )}

          <span className={styles.pageIndicator}>
            Page {page} of {totalPages}
          </span>

          {hasNext ? (
            <a
              href={buildPageHref(page + 1, tagParam)}
              className={styles.pageLink}
            >
              Next →
            </a>
          ) : (
            <span className={styles.pageLinkDisabled}>Next →</span>
          )}
        </nav>
      )}
    </div>
  );
}