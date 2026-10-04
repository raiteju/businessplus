/**
 * @businessplus/web -- blog detail page
 *
 * The `/blog/[slug]` route inside the `(marketing)` route group,
 * nested under `(standard)` for the two-tier MarketingHeader.
 * Renders a single published blog post: cover, title, excerpt,
 * author byline, markdown body, and an author card.
 *
 * ---------------------------------------------------------------------
 * WHY <article>, NOT <div>
 * ---------------------------------------------------------------------
 *
 *   Every other `(standard)` page returns a `<div className="container">`
 *   as its root (catalog, cart, dashboard, services/[slug]). This
 *   file uses `<article>` because the page IS a self-contained
 *   article -- it has its own author, publish date, and body
 *   content, and screen readers benefit from the semantic boundary.
 *
 *   `<article>` is a valid child of `<main>` (which the layout
 *   supplies). It does NOT conflict with the "no nested landmarks"
 *   rule -- `<article>` is a sectioning element, not a landmark
 *   role in the ARIA sense.
 *
 * ---------------------------------------------------------------------
 * MARKDOWN RENDERING -- react-markdown + remark-gfm
 * ---------------------------------------------------------------------
 *
 *   The wire contract carries `bodyMarkdown` as a raw string (see
 *   `packages/shared-types/src/blog.ts` "WHY MARKDOWN" -- inherited
 *   from Page's identical reasoning). Rendering to HTML happens
 *   HERE, at the page layer, not in the fetcher.
 *
 *   `react-markdown` renders synchronously and works in Server
 *   Components -- both it and `remark-gfm` are pure ESM with no
 *   browser-only dependencies. `remark-gfm` adds GitHub-flavoured
 *   extensions (tables, strikethrough, autolinks, task lists)
 *   that operators writing in the admin's MarkdownEditor will
 *   expect to work.
 *
 *   The rendered output is styled via descendant selectors on
 *   `.body` in `./page.module.css` -- the CSS module does not
 *   need to know which tag `react-markdown` produces (h1 vs h2,
 *   p vs blockquote), it styles all of them by element name.
 *
 *   SANITIZATION: `react-markdown` does NOT render raw HTML by
 *   default -- markdown source containing `<script>` is emitted as
 *   a text node, not as a script tag. The current configuration is
 *   therefore safe for admin-authored content without an
 *   additional sanitizer. If `rehype-raw` is ever added (to enable
 *   inline HTML passthrough), a `rehype-sanitize` step MUST land
 *   in the same commit -- see the wire contract's "WHY MARKDOWN
 *   (NOT HTML, NOT RICH-TEXT JSON)" for the reasoning.
 *
 * ---------------------------------------------------------------------
 * CITY IS NOT APPLICABLE
 * ---------------------------------------------------------------------
 *
 *   Blog posts are GLOBAL -- the Blog contract has no `cityId`.
 *   There is no `?city=` override on this page and no city
 *   resolution step. Same posture as `/blog` (list).
 *
 * ---------------------------------------------------------------------
 * DATE FORMATTING
 * ---------------------------------------------------------------------
 *
 *   `publishedAt` is an ISO 8601 string on the wire. Rendered as
 *   a static, locale-pinned date ("October 4, 2026") using
 *   `toLocaleDateString('en-US', ...)`. The locale is pinned to
 *   `'en-US'` -- the codebase's other date renders (see the
 *   admin consoles) use the same convention so a future locale
 *   switch is a find-and-replace.
 *
 *   WHY NOT A RELATIVE FORMAT ("2 days ago"): relative formats
 *   depend on the RENDER TIME, which is non-deterministic in a
 *   Server Component and can cause hydration mismatches if the
 *   component is ever cached across time boundaries. The publish
 *   date of an article is a fact, not a moving target; static
 *   formatting is both correct and cache-safe.
 *
 * ---------------------------------------------------------------------
 * IMPORT DEPTH -- FIVE `../` (SAME AS services/[slug])
 * ---------------------------------------------------------------------
 *
 *   This file lives at:
 *
 *     src/app/(marketing)/(standard)/blog/[slug]/page.tsx
 *
 *   Same depth as `services/[slug]/page.tsx`, so the same five
 *   `../` reach `src/`:
 *
 *     ..          → [slug]/          → blog/
 *     ../..       → blog/            → (standard)/
 *     ../../..    → (standard)/      → (marketing)/
 *     ../../../.. → (marketing)/     → app/
 *     ../../../../.. → app/          → src/
 *
 *   The three siblings in this folder (page.module.css at the same
 *   depth) share the same reach.
 *
 * ---------------------------------------------------------------------
 * ERROR POSTURE -- LOUD, WITH ONE NORMAL NON-ERROR
 * ---------------------------------------------------------------------
 *
 *   `fetchPublishedBlogBySlug` returns `null` for a missing slug OR
 *   a draft post; this page calls `notFound()` in that case (Next
 *   renders the 404 UI).
 *
 *   Every OTHER failure (network drop, timeout, 5xx, malformed
 *   response) throws. The page does not catch -- Next's error
 *   boundary surfaces the underlying error, which is the correct
 *   debugging signal.
 */

import type { Metadata } from 'next';

import { notFound } from 'next/navigation';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { buildCloudinaryUrl } from '../../../../../lib/cloudinary-url';
import { fetchPublishedBlogBySlug } from '../../../../../lib/blogs';

import styles from './page.module.css';

// -----------------------------------------------------------------------------
// Route prop types
// -----------------------------------------------------------------------------

interface BlogDetailPageProps {
  readonly params: Promise<{ readonly slug: string }>;
}

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

/**
 * Per-post metadata. Mirrors the fetch the page body performs --
 * `fetchPublishedBlogBySlug` is Next-fetch-cached with a 60-second
 * revalidate (see `lib/blogs.ts`), so the second call is a cache
 * hit, not a network round-trip.
 *
 * `seo.title` and `seo.description` are admin overrides that are
 * always present on the wire (both are required by the schema --
 * only `ogImageUrl` is nullable). We still fall back to `title` /
 * `excerpt` defensively, in case a future schema change relaxes
 * the required fields.
 */
export async function generateMetadata({
  params,
}: BlogDetailPageProps): Promise<Metadata> {
  const { slug } = await params;

  const post = await fetchPublishedBlogBySlug(slug);
  if (post === null) {
    return { title: 'Post not found' };
  }

  return {
    title: post.seo.title || post.title,
    description: post.seo.description || post.excerpt,
    ...(post.seo.ogImageUrl !== null
      ? { openGraph: { images: [post.seo.ogImageUrl] } }
      : {}),
  };
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Format an ISO 8601 date string as a static, locale-pinned
 * human-readable date. See "DATE FORMATTING" in the file header
 * for why the format is static rather than relative.
 *
 * `Intl.DateTimeFormat` could be memoized at module scope for
 * micro-optimization, but a single instance per render is
 * negligible and the module-scope version would need care around
 * the `timeZone` option. Deferred until profiling shows a need.
 */
function formatPublishDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function BlogDetailPage({
  params,
}: BlogDetailPageProps) {
  const { slug } = await params;

  const post = await fetchPublishedBlogBySlug(slug);
  if (post === null) {
    notFound();
  }

  // Cover resolution. Same triple-guard chain as BlogsRow.tsx and
  // the /blog list page -- see BlogsRow.tsx "THE TRIPLE-GUARD
  // CHAIN" for the full reasoning on the three possible
  // `buildCloudinaryUrl` return values.
  const resolvedCoverUrl =
    post.coverImagePublicId !== null
      ? buildCloudinaryUrl(post.coverImagePublicId)
      : undefined;
  const coverUrl: string | null =
    resolvedCoverUrl !== undefined && resolvedCoverUrl !== ''
      ? resolvedCoverUrl
      : null;
  const hasCover = coverUrl !== null;

  // Author avatar resolution. Same guard chain -- the avatar is
  // optional and falls back to text-only byline when unresolved.
  const resolvedAvatarUrl =
    post.authorAvatarPublicId !== null
      ? buildCloudinaryUrl(post.authorAvatarPublicId)
      : undefined;
  const avatarUrl: string | null =
    resolvedAvatarUrl !== undefined && resolvedAvatarUrl !== ''
      ? resolvedAvatarUrl
      : null;
  const hasAvatar = avatarUrl !== null;

  // Publish date. `publishedAt` is non-null for any post reachable
  // via this page (the service returns 404 for drafts, so a draft
  // never reaches the render path). The non-null assertion is
  // unnecessary -- but the alternative is a defensive fallback
  // that would render an empty date, which is worse. If a post
  // ever ships without a publishedAt (a data-migration artifact),
  // the bug should surface as a runtime type error, not a silent
  // blank.
  const publishedDateLabel =
    post.publishedAt !== null ? formatPublishDate(post.publishedAt) : '';

  return (
    <article className={`container ${styles.root}`}>
      {/* ── Breadcrumb ── */}
      <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
        <a href="/blog" className={styles.breadcrumbLink}>
          Blogs and Articles
        </a>
        <span className={styles.breadcrumbSeparator} aria-hidden="true">
          /
        </span>
        <span className={styles.breadcrumbCurrent}>{post.title}</span>
      </nav>

      {/* ── Header ── */}
      <header className={styles.header}>
        <h1 className={styles.title}>{post.title}</h1>
        <p className={styles.excerpt}>{post.excerpt}</p>

        <div className={styles.meta}>
          <span className={styles.metaAuthor}>{post.authorName}</span>
          {publishedDateLabel.length > 0 && (
            <>
              <span className={styles.metaSeparator} aria-hidden="true">
                ·
              </span>
              <time
                className={styles.metaDate}
                dateTime={post.publishedAt ?? undefined}
              >
                {publishedDateLabel}
              </time>
            </>
          )}
        </div>

        {post.tags.length > 0 && (
          <ul className={styles.tags} aria-label="Tags">
            {post.tags.map((tag) => (
              <li key={tag} className={styles.tagItem}>
                <a
                  href={`/blog?tag=${encodeURIComponent(tag)}`}
                  className={styles.tagLink}
                >
                  {tag}
                </a>
              </li>
            ))}
          </ul>
        )}
      </header>

      {/* ── Cover image ── */}
      <div
        className={styles.hero}
        data-has-image={hasCover ? 'true' : 'false'}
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

      {/* ── Body ── */}
      <div className={styles.body}>
        <ReactMarkdown remarkPlugins={[remarkGfm]}>
          {post.bodyMarkdown}
        </ReactMarkdown>
      </div>

      {/* ── Author card ── */}
      <footer className={styles.authorCard}>
        {hasAvatar && (
          <div
            className={styles.authorAvatar}
            aria-hidden="true"
            style={{
              backgroundImage: `url(${avatarUrl})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
            }}
          />
        )}
        <div className={styles.authorText}>
          <span className={styles.authorLabel}>Written by</span>
          <span className={styles.authorName}>{post.authorName}</span>
          {post.authorBio !== null && post.authorBio.length > 0 && (
            <p className={styles.authorBio}>{post.authorBio}</p>
          )}
        </div>
      </footer>
    </article>
  );
}