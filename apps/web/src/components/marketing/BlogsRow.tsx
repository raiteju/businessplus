/**
 * @businessplus/web -- BlogsRow section
 *
 * Three article cards + a "Read All Blogs" link. Server Component.
 *
 * ---------------------------------------------------------------------
 * THE MOCK DATA IS GONE -- REAL DATA FROM THE BLOG CMS
 * ---------------------------------------------------------------------
 *
 *   This file previously hardcoded three fake posts (`MOCK_BLOGS`)
 *   as a placeholder while the Blog CMS backend was being built.
 *   The backend landed in sub-slice 1 (`fb9d1d7`); this revision
 *   accepts real `BlogSummary` items via the `posts` prop, fetched
 *   by the homepage from `fetchPublishedBlogs({ pageSize: 3 })`.
 *
 *   The component is now a PURE RENDERER. It does not fetch, does
 *   not own loading state, and does not decide how many posts to
 *   show -- the caller does all three. Same discipline as
 *   `<ServiceGrid>` (accepts `items`) and `<HomeRowBanner>`
 *   (accepts `slot` + `citySlug`).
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
 *
 * ---------------------------------------------------------------------
 * COVER IMAGE -- INLINE background-image ON THE EXISTING PLACEHOLDER
 * ---------------------------------------------------------------------
 *
 *   The card's `coverImagePublicId` is a Cloudinary PUBLIC ID (not
 *   a URL -- see `packages/shared-types/src/blog.ts`). It resolves
 *   to a CDN URL via `buildCloudinaryUrl` at render time.
 *
 *   WHEN PRESENT: the existing `.imagePlaceholder` div gets an
 *   inline `background-image` (plus `background-size: cover` and
 *   `background-position: center`). This is the SAME pattern
 *   `services/[slug]/page.tsx` uses for its hero -- a decorative,
 *   aspect-ratio-locked slot with a classed div and a conditional
 *   inline background. The class supplies the sizing; the inline
 *   style supplies the pixels.
 *
 *   WHY NOT AN `<img>` ELEMENT: the existing `.imageWrap` /
 *   `.imagePlaceholder` CSS was authored for a background-only
 *   placeholder (the mock data had no real images). Introducing an
 *   `<img>` would require CSS additions (object-fit, sizing
 *   fallbacks) that are not in the current module. The inline
 *   background override needs zero CSS changes -- the placeholder
 *   class's own `background-image` declaration is overridden by
 *   the inline style at the element level, which wins.
 *
 *   WHEN null: the placeholder div renders with its default
 *   styling (the design's intended "no image yet" look). No inline
 *   style is attached. This branch is byte-identical to the old
 *   mock's render path.
 *
 *   THE TRIPLE-GUARD CHAIN. `buildCloudinaryUrl` can return THREE
 *   values, and each requires different handling:
 *
 *     - `string`   -- a valid CDN URL. Render it.
 *     - `null`     -- Cloudinary is not configured
 *                     (`NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` unset).
 *                     Falls through to the placeholder.
 *     - `undefined`-- the public ID is malformed or unregistered.
 *                     Falls through to the placeholder.
 *
 *   The narrowing chain below collapses all three non-string cases
 *   into a single `string | null` local, so the JSX has exactly
 *   ONE decision point (`hasCover`) instead of three inline checks.
 *   Same shape `services/[slug]/page.tsx` uses for its hero image
 *   -- see that file's "WHY buildCloudinaryUrl RETURNS string |
 *   undefined, AND WHY THE PAGE GUARDS IT" for the fuller reasoning.
 *
 *   KNOWN OPEN ITEM: the CSS module does not yet have an
 *   aspect-ratio constraint on `.imagePlaceholder`. A wide cover
 *   image and a tall cover image will render at different heights
 *   unless the underlying image itself is already the target
 *   aspect. A follow-up should add `aspect-ratio: 16 / 9` (or
 *   whatever the design calls for) plus `background-size: cover`
 *   as DEFAULTS in the module, removing the need for the inline
 *   sizing overrides below. Until then, the inline overrides make
 *   the current render acceptable.
 */

import { buildCloudinaryUrl } from '../../lib/cloudinary-url';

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
   * byline, tags, and dates, but NOT the body or SEO block (see
   * `packages/shared-types/src/blog.ts` "Summary (list-row shape)"
   * for why the split exists).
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
            <BlogCard key={post.id} post={post} />
          ))}
        </div>
      </div>
    </section>
  );
}

// -----------------------------------------------------------------------------
// Card
//
// Extracted so the outer component stays a thin list + header.
// Pure function, no state -- the entire tree is a Server Component
// fragment. This mirrors how `ServiceGrid` composes its rows.
// -----------------------------------------------------------------------------

function BlogCard({ post }: { readonly post: BlogSummary }) {
  // Resolve the cover image. See "THE TRIPLE-GUARD CHAIN" in the
  // file header for the three possible `buildCloudinaryUrl` return
  // values and why they collapse into a single decision point.
  //
  // The first ternary: skip the helper call entirely when the post
  // has no public ID (the common case for text-only posts).
  //
  // The second assignment: narrow `string | null | undefined` down
  // to `string | null`. Empty strings are treated as absent -- a
  // defensive posture, since a zero-length background-image URL
  // would render an inline `url()` with nothing inside, which
  // browsers silently ignore but which pollutes the DOM.
  const resolvedCoverUrl =
    post.coverImagePublicId !== null
      ? buildCloudinaryUrl(post.coverImagePublicId)
      : undefined;
  const coverUrl: string | null =
    resolvedCoverUrl !== undefined && resolvedCoverUrl !== ''
      ? resolvedCoverUrl
      : null;
  const hasCover = coverUrl !== null;

  return (
    <article className={styles.card}>
      <a href={`/blog/${post.slug}`} className={styles.cardLink}>
        <div className={styles.imageWrap}>
          <div
            className={styles.imagePlaceholder}
            aria-hidden="true"
            style={
              hasCover
                ? {
                    backgroundImage: `url(${coverUrl})`,
                    backgroundSize: 'cover',
                    backgroundPosition: 'center',
                  }
                : undefined
            }
          />
        </div>

        <h3 className={styles.cardTitle}>{post.title}</h3>
        <p className={styles.cardExcerpt}>{post.excerpt}</p>

        {/*
          Author byline. Rendered as plain text (no avatar in this
          compact card -- the design shows the byline in the detail
          page's hero, not on the homepage strip). When `authorName`
          is present but the design later wants an avatar, the
          `authorAvatarPublicId` field is already on the wire; the
          swap is one `<img>` here.

          The `.readMore` class is reused here for styling
          convenience -- the CSS module does not yet have a
          dedicated `.cardAuthor` class. A follow-up CSS pass
          should add `.cardAuthor` (muted, smaller than the CTA)
          and this span should switch to it. Functionally correct
          as-is; visually a small divergence from the ideal
          treatment.
        */}
        <span className={styles.readMore}>
          {post.authorName}
        </span>

        <span className={styles.readMore}>Read More</span>
      </a>
    </article>
  );
}