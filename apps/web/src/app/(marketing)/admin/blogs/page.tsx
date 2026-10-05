/**
 * @businessplus/web -- /admin/blogs (blog post list)
 *
 * The admin console's blog post list. Shows every post in the
 * system -- drafts and published alike -- with a status filter,
 * pagination, and links into the create and edit flows.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE MIRRORS /admin/pages/page.tsx
 * ---------------------------------------------------------------------
 *
 *   Blog and Page share the same admin list shape: a URL-driven
 *   filter tab strip, a `<ul>` of `<li>` rows (not a `<table>`), a
 *   pagination footer that preserves the status filter, and an
 *   empty state whose copy changes with the active filter. Every
 *   convention the pages list settled is COPIED verbatim -- see
 *   `admin/pages/page.tsx` for the fuller reasoning:
 *
 *     - URL-DRIVEN VIA <Link>, NOT STATE-DRIVEN. Every filter and
 *       page change is a navigation. See "URL-DRIVEN VIA <Link>"
 *       in the pages file.
 *
 *     - DEFAULT IS "ALL". The admin console shows the whole
 *       inventory; the public view filters to published. Different
 *       audiences, different defaults.
 *
 *     - <ul>+<li>, NOT <table>. A list of "click one to open" rows.
 *       See "WHY THE TABLE IS <ul>+<li>" in the pages file.
 *
 *     - TITLE IS THE PRIMARY LINK. Slug and metadata follow.
 *
 *     - HELPERS ARE LOCAL. Same `readParam` / `parsePageNumber` /
 *       `parseStatus` / `buildFilterHref` / `buildPageHref` set.
 *
 *   Where Blog DIVERGES from Page is where the domain diverges:
 *   the row shows the AUTHOR name (a Blog-only field), the empty
 *   state copy mentions "posts" instead of "pages", and the
 *   status filter operates on `BlogStatus` instead of `PageStatus`.
 *   Each divergence is small and documented inline where it
 *   matters.
 *
 * ---------------------------------------------------------------------
 * THE AUTHOR IS RENDERED IN THE ROW -- WHY
 * ---------------------------------------------------------------------
 *
 *   Page rows show `title` + `slug` on the left. Blog rows show
 *   `title` + `slug` + `by {authorName}`. The author is a
 *   first-class editorial attribute of a blog post -- it tells the
 *   operator who wrote the piece, which is a meaningful distinction
 *   when several people contribute.
 *
 *   The author is muted (smaller, lighter grey) so it does not
 *   compete with the title or the slug. It sits inline on the same
 *   baseline as the slug, separated by a middle dot.
 *
 *   TAGS ARE NOT RENDERED IN THE ROW. A post can carry up to 20
 *   tags, and rendering them as pills in a list row produces a wall
 *   of chips that breaks the scan rhythm. Tags are visible on the
 *   edit page (where there is room). A future "filter by tag" UI
 *   would add a `?tag=` axis to the filter strip, not inline pills.
 */

import type { Metadata } from 'next';
import Link from 'next/link';

import { fetchAdminBlogs } from '../../../../lib/admin-blogs';
import {
  formatDateTime,
  formatRelativeTime,
} from '../../../../lib/format-time';

import styles from './page.module.css';

import type { BlogStatus } from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Metadata
// -----------------------------------------------------------------------------

export const metadata: Metadata = {
  title: 'Blogs - Admin',
  description: 'Manage every blog post on the platform.',
};

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/**
 * Page size for the admin list. Matches the API's default. Same
 * value as the pages list -- the two admin surfaces share a visual
 * rhythm.
 */
const PAGE_SIZE = 20;

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

/**
 * Next.js 15+ types `searchParams` as a Promise. Every value is
 * `string | string[] | undefined` because a URL can repeat a key.
 * We only ever read the first value if the array form appears --
 * see `readParam` below.
 */
interface AdminBlogsListPageProps {
  readonly searchParams: Promise<
    Readonly<Record<string, string | readonly string[] | undefined>>
  >;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function AdminBlogsListPage({
  searchParams,
}: AdminBlogsListPageProps) {
  const params = await searchParams;

  const requestedPage = parsePageNumber(readParam(params, 'page'));
  const statusFilter = parseStatus(readParam(params, 'status'));

  // Fetch from the API. The list endpoint echoes back the EFFECTIVE
  // page and pageSize (after clamping), which we use for the
  // pagination footer rather than re-deriving here.
  const result = await fetchAdminBlogs({
    page: requestedPage,
    pageSize: PAGE_SIZE,
    ...(statusFilter !== undefined ? { status: statusFilter } : {}),
  });

  const totalPages = Math.max(
    1,
    Math.ceil(result.total / result.pageSize),
  );
  const hasPrev = result.page > 1;
  const hasNext = result.page < totalPages;

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>Blogs</h1>
          <p className={styles.subtitle}>
            {result.total === 0
              ? 'No blog posts yet.'
              : `${result.total} post${result.total === 1 ? '' : 's'} total.`}
          </p>
        </div>
        <Link href="/admin/blogs/new" className={styles.newButton}>
          New post
        </Link>
      </header>

      {/* -- Filter tabs -- */}
      <nav className={styles.filters} aria-label="Filter by status">
        <FilterTab
          href={buildFilterHref(undefined)}
          label="All"
          active={statusFilter === undefined}
        />
        <FilterTab
          href={buildFilterHref('published')}
          label="Published"
          active={statusFilter === 'published'}
        />
        <FilterTab
          href={buildFilterHref('draft')}
          label="Drafts"
          active={statusFilter === 'draft'}
        />
      </nav>

      {/* -- List -- */}
      {result.blogs.length === 0 ? (
        <EmptyState status={statusFilter} />
      ) : (
        <ul className={styles.list}>
          {result.blogs.map((post) => (
            <li key={post.id} className={styles.row}>
              <div className={styles.rowMain}>
                <Link
                  href={`/admin/blogs/${post.id}`}
                  className={styles.rowTitle}
                >
                  {post.title}
                </Link>
                <span className={styles.rowSlug}>/{post.slug}</span>
                <span className={styles.rowAuthor}>
                  <span className={styles.rowAuthorDot} aria-hidden="true">
                    ·
                  </span>
                  {post.authorName}
                </span>
              </div>

              <div className={styles.rowMeta}>
                <StatusBadge status={post.status} />
                <time
                  className={styles.rowTime}
                  dateTime={post.updatedAt}
                  title={`Last updated ${formatDateTime(post.updatedAt)}`}
                >
                  {formatRelativeTime(post.updatedAt)}
                </time>
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* -- Pagination -- */}
      {totalPages > 1 && (
        <nav className={styles.pagination} aria-label="Pagination">
          {hasPrev ? (
            <Link
              href={buildPageHref(result.page - 1, statusFilter)}
              className={styles.paginationButton}
            >
              Previous
            </Link>
          ) : (
            <span
              className={`${styles.paginationButton} ${styles.paginationDisabled}`}
              aria-disabled="true"
            >
              Previous
            </span>
          )}

          <span className={styles.paginationInfo}>
            Page {result.page} of {totalPages}
          </span>

          {hasNext ? (
            <Link
              href={buildPageHref(result.page + 1, statusFilter)}
              className={styles.paginationButton}
            >
              Next
            </Link>
          ) : (
            <span
              className={`${styles.paginationButton} ${styles.paginationDisabled}`}
              aria-disabled="true"
            >
              Next
            </span>
          )}
        </nav>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Sub-components
// -----------------------------------------------------------------------------

function FilterTab({
  href,
  label,
  active,
}: {
  readonly href: string;
  readonly label: string;
  readonly active: boolean;
}) {
  return (
    <Link
      href={href}
      className={`${styles.filterTab} ${active ? styles.filterTabActive : ''}`}
      aria-current={active ? 'page' : undefined}
    >
      {label}
    </Link>
  );
}

function StatusBadge({ status }: { readonly status: BlogStatus }) {
  const className =
    status === 'published'
      ? styles.statusBadgePublished
      : styles.statusBadgeDraft;

  return (
    <span className={`${styles.statusBadge} ${className}`}>
      {status === 'published' ? 'Published' : 'Draft'}
    </span>
  );
}

function EmptyState({
  status,
}: {
  readonly status: BlogStatus | undefined;
}) {
  const message =
    status === 'draft'
      ? 'No drafts. Every post has been published.'
      : status === 'published'
        ? 'No published posts yet. Publish a draft to see it here.'
        : 'No blog posts yet. Create the first one to get started.';

  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyText}>{message}</p>
      {status === undefined && (
        <Link href="/admin/blogs/new" className={styles.emptyCta}>
          New post
        </Link>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Read a single value from a search-param bag. When the value is an
 * array (a repeated query key), take the first element. Same posture
 * as `admin/pages/page.tsx`'s identical helper.
 */
function readParam(
  params: Readonly<Record<string, string | readonly string[] | undefined>>,
  key: string,
): string | undefined {
  const raw = params[key];
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw === 'string') {
    return raw;
  }
  return raw[0];
}

/**
 * Parse the `?page=` value. Returns 1 for any unparsable or
 * sub-1 value.
 */
function parsePageNumber(raw: string | undefined): number {
  if (raw === undefined) {
    return 1;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return 1;
  }
  return Math.floor(parsed);
}

/**
 * Parse the `?status=` value. Anything other than `'draft'` or
 * `'published'` is treated as "no filter".
 */
function parseStatus(raw: string | undefined): BlogStatus | undefined {
  if (raw === 'draft' || raw === 'published') {
    return raw;
  }
  return undefined;
}

/**
 * Build the href for a filter tab. Clicking a tab always resets to
 * page 1.
 */
function buildFilterHref(status: BlogStatus | undefined): string {
  if (status === undefined) {
    return '/admin/blogs';
  }
  return `/admin/blogs?status=${status}`;
}

/**
 * Build the href for a pagination button. Preserves the current
 * status filter when navigating pages.
 */
function buildPageHref(
  page: number,
  status: BlogStatus | undefined,
): string {
  const params = new URLSearchParams();
  if (status !== undefined) {
    params.set('status', status);
  }
  if (page > 1) {
    params.set('page', String(page));
  }
  const qs = params.toString();
  return qs.length > 0 ? `/admin/blogs?${qs}` : '/admin/blogs';
}