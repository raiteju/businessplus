/**
 * @businessplus/web -- BlogCard
 *
 * The shared card component for a single blog post. Rendered by BOTH
 * public blog surfaces:
 *
 *   <BlogsRow>          -- the homepage strip (3 cards)
 *   /blog (list page)   -- the paginated public listing
 *
 * Both surfaces previously rendered their own inline card markup that
 * was byte-identical except for the title's heading level. That is
 * exactly the "second consumer" condition the codebase uses to justify
 * extraction (see ServiceCard.tsx for the same pattern).
 *
 * ---------------------------------------------------------------------
 * LAYOUT -- WHAT THE CARD IS
 * ---------------------------------------------------------------------
 *
 *   A self-contained, vertical-flow card:
 *
 *     [ ──── cover image, bleeds to edges ──── ]
 *     [                                       ]
 *     [  Article title (H2 or H3)             ]
 *     [  📅 05 Oct 2022                       ]
 *     [                                       ]
 *     [  Excerpt, three lines max.            ]
 *     [                                       ]
 *     [  ( Read More )                        ]
 *
 *   Rounded corners on the whole card (16px). The cover image gets
 *   rounded top corners ONLY -- it sits flush with the card's top
 *   edge, so the card's `overflow: hidden` is what actually clips it.
 *
 *   The whole card is a single `<a>` -- clicking anywhere navigates.
 *   The "Read More" pill is a `<span>`, NOT a `<button>`: it is a
 *   visual affordance, not a nested interactive element. Nesting a
 *   button inside an anchor is invalid HTML and would create a
 *   keyboard trap (Tab would land on two focusable elements for the
 *   same destination).
 *
 * ---------------------------------------------------------------------
 * HEADING LEVEL IS A PROP
 * ---------------------------------------------------------------------
 *
 *   The card's title is an H2 in one surface and an H3 in the other:
 *
 *     <BlogsRow>  -- the section has its own <h2> ("Blogs and
 *                    Articles"), so the cards are H3s to sit UNDER
 *                    that heading in the document outline.
 *
 *     /blog       -- the page's <h1> is "Blogs and Articles" itself,
 *                    so the cards are H2s -- the top-level content
 *                    headings on the page.
 *
 *   Passing the heading level as a prop (`headingLevel: 2 | 3`) keeps
 *   the outline correct on both surfaces without forking the
 *   component. The alternative -- two nearly-identical components --
 *   would defeat the point of extracting at all.
 *
 * ---------------------------------------------------------------------
 * DATE FORMAT
 * ---------------------------------------------------------------------
 *
 *   Formatted as "05 Oct 2022" (day-month-year, day zero-padded).
 *   This is the `en-GB` locale's natural output for
 *   `{ day: '2-digit', month: 'short', year: 'numeric' }` -- no
 *   manual string assembly needed.
 *
 *   WHY `en-GB` RATHER THAN A MANUAL FORMAT: the locale produces a
 *   specific, documented output that will not drift with library
 *   updates the way a hand-rolled `padStart` call might. Both the
 *   card and the detail page's own byline use the same formatter
 *   shape; extracting it to a shared helper is a follow-up if the
 *   same call site appears a third time.
 *
 *   `publishedAt` is `string | null` on the wire. A post reachable
 *   via this card is ALWAYS published (the public reads filter
 *   drafts), so `publishedAt` is non-null in practice. The `null`
 *   branch is defensive: it renders an empty date row rather than
 *   throwing. If a data-migration artifact ever produces a published
 *   post with a null `publishedAt`, the bug is cosmetic, not a
 *   crash.
 *
 * ---------------------------------------------------------------------
 * COVER IMAGE -- background-image DIV, NOT <img>
 * ---------------------------------------------------------------------
 *
 *   The cover is rendered as a `<div>` with an inline
 *   `background-image`, matching every other cover image on the
 *   marketing surface (BlogsRow's prior version, the /blog list's
 *   prior version, and the service detail hero).
 *
 *   WHY NOT <img>: at the card's fixed aspect ratio, the visual
 *   difference between `background-size: cover` on a div and
 *   `object-fit: cover` on an img is negligible. The div avoids
 *   adding another `@next/next/no-img-element` disable comment and
 *   keeps the surrounding markup simple. When the Cloudinary loader
 *   lands (see the marketing roadmap), the swap to next/image is a
 *   single-file change here.
 *
 *   THE TRIPLE-GUARD CHAIN: `buildCloudinaryUrl` can return
 *   `string | null | undefined` (see lib/cloudinary-url.ts):
 *
 *     - string   -- a valid CDN URL. Render it.
 *     - null     -- Cloudinary is not configured. Render placeholder.
 *     - undefined-- the public ID is malformed. Render placeholder.
 *
 *   Both non-string cases collapse to `null` locally, giving the
 *   JSX exactly ONE decision point (`hasCover`). Same shape as the
 *   service detail hero -- see that file's "WHY buildCloudinaryUrl
 *   RETURNS string | undefined" for the fuller reasoning.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS COMPONENT DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No author byline. The card's meta row shows the PUBLISH DATE,
 *     not the author name. The blog card design has one meta slot,
 *     and the date is more meaningful at the list level (when was
 *     this written?) than the author (who? -- answered on the
 *     detail page).
 *
 *   - No tag chips. A post can carry up to 20 tags; rendering them
 *     as chips in a list breaks the scan rhythm. Tags are the
 *     detail page's job (and a future "filter by tag" UI on /blog).
 *
 *   - No `<img loading="lazy">`. The cover is a background-image
 *     div; lazy loading is a browser behavior that does not apply
 *     to CSS backgrounds. When next/image lands, that is where lazy
 *     loading arrives.
 */

import { buildCloudinaryUrl } from '../lib/cloudinary-url';

import styles from './BlogCard.module.css';

import type { BlogSummary } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface BlogCardProps {
  /**
   * The post to render. Every `BlogSummary` field the card shows
   * comes directly from the wire: title, excerpt, cover public ID,
   * and publishedAt.
   */
  readonly post: BlogSummary;

  /**
   * The heading level for the card's title. See the file header
   * "HEADING LEVEL IS A PROP" for why this varies per surface.
   *
   *   2 -- the /blog list page (cards are top-level page content)
   *   3 -- the homepage <BlogsRow> (cards sit under the section's H2)
   */
  readonly headingLevel: 2 | 3;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function BlogCard({ post, headingLevel }: BlogCardProps) {
  // Cover resolution. See "THE TRIPLE-GUARD CHAIN" in the file header.
  const resolvedCoverUrl =
    post.coverImagePublicId !== null
      ? buildCloudinaryUrl(post.coverImagePublicId)
      : undefined;
  const coverUrl: string | null =
    resolvedCoverUrl !== undefined && resolvedCoverUrl !== ''
      ? resolvedCoverUrl
      : null;
  const hasCover = coverUrl !== null;

  // Choose the tag once, outside the JSX, so the element type is a
  // stable reference (React reconciles by identity -- a conditional
  // tag name inside JSX would remount the element on every render).
  const TitleTag = headingLevel === 2 ? 'h2' : 'h3';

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

        <div className={styles.body}>
          <TitleTag className={styles.title}>{post.title}</TitleTag>

          {/*
            The meta row: calendar icon + formatted publish date.
            Rendered only when publishedAt is non-null -- see "DATE
            FORMAT" in the file header for why null is possible on
            the wire (and why it is defensive, not expected).

            The icon is inline SVG with `aria-hidden`, so it is not
            announced. The date itself carries the meaning; the icon
            is a visual cue.
          */}
          {post.publishedAt !== null ? (
            <div className={styles.meta}>
              <CalendarIcon />
              <time
                className={styles.metaDate}
                dateTime={post.publishedAt}
              >
                {formatPublishDate(post.publishedAt)}
              </time>
            </div>
          ) : null}

          <p className={styles.excerpt}>{post.excerpt}</p>

          <span className={styles.readMore}>Read More</span>
        </div>
      </a>
    </article>
  );
}

// -----------------------------------------------------------------------------
// Sub-components
// -----------------------------------------------------------------------------

/**
 * A small outlined calendar glyph, sized to match the meta row's
 * text height. `currentColor` lets the surrounding text colour
 * control the icon's stroke.
 *
 * `aria-hidden` is set by the parent usage -- see the JSX above.
 */
function CalendarIcon() {
  return (
    <svg
      className={styles.metaIcon}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Format an ISO 8601 date string as "05 Oct 2022".
 *
 * `en-GB` with `{ day: '2-digit', month: 'short', year: 'numeric' }`
 * produces exactly that output. See "DATE FORMAT" in the file header.
 *
 * Pure function. Callers are Server Components (both surfaces), so
 * there is no hydration risk from running this at request time -- the
 * output is deterministic given the same input string.
 */
function formatPublishDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}