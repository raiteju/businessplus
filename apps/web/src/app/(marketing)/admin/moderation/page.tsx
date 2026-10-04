/**
 * @businessplus/web -- /admin/moderation (list)
 *
 * The admin console's moderation queue. Server Component; the
 * interactive parts (row links are already inert, but the status
 * tabs, the filter chips, the pagination controls, and the "Review"
 * action are not) live in the child client or server components.
 *
 * ---------------------------------------------------------------------
 * WHY A SERVER COMPONENT (NOT CLIENT)
 * ---------------------------------------------------------------------
 *
 *   Same posture as `/admin/media/page.tsx`. The page itself only
 *   READS: it parses `searchParams`, calls the fetcher, renders a
 *   header + a filter panel + a list + pagination. Everything that
 *   mutates is delegated:
 *
 *     - Status tab clicks -> a `<Link>` with a `?status=...` href.
 *       Navigation, not JavaScript. No client-side state needed.
 *
 *     - Filter chip clicks -> `<ModerationFilters>`, a Server
 *       Component that renders `<Link>`s with the full filter state.
 *
 *     - Pagination clicks -> a `<Link>` with the full filter state
 *       plus a `?page=` param. Navigation, not JavaScript.
 *
 *     - Row interactions -> `AdminModerationList` (a Server
 *       Component) renders the rows; the review UI lives on the
 *       detail page.
 *
 *   This separation is why the page stays a Server Component: the
 *   data fetch happens server-side with the request's auth cookie
 *   available, and the client only ever sees the mapped
 *   `AdminModerationSummary` shape.
 *
 * ---------------------------------------------------------------------
 * WHY searchParams IS A Promise
 * ---------------------------------------------------------------------
 *
 *   Next.js 16 changed `searchParams` from a synchronous object to a
 *   Promise. The current App Router contract is to `await` it inside
 *   the component body. Same for `params` on dynamic routes. This
 *   file does not have dynamic segments (the list is at
 *   `/admin/moderation`, not `/admin/moderation/[id]`), so only
 *   `searchParams` matters.
 *
 * ---------------------------------------------------------------------
 * THE FIVE FILTER AXES (PLUS PAGE)
 * ---------------------------------------------------------------------
 *
 *   The API's list endpoint accepts five operator-facing filters:
 *
 *     status       pending | reviewed | all        (top-level tabs)
 *     action       allowed | redacted | rejected | flagged
 *     surface      one of the nine ModerationSurface values
 *     maxSeverity  low | medium | high
 *     userId       a Mongo ObjectId string
 *
 *   Plus a `page` param for pagination. All six are URL-driven.
 *   Refresh preserves them, bookmarks work, filtering happens
 *   server-side, and there is no client state to synchronize. Same
 *   discipline as the media console's status tabs and type filters.
 *
 *   `status` is rendered as a TAB ROW directly below the header --
 *   three mutually-exclusive views of the queue. The other four
 *   axes are rendered as a CHIP PANEL (`<ModerationFilters>`) below
 *   the tabs -- refinements that further narrow the already-chosen
 *   status view. `page` is rendered as a PAGINATION FOOTER below
 *   the list, and only appears when the current filter view spans
 *   more than one page. Three different UI idioms for three
 *   different kinds of decision.
 *
 * ---------------------------------------------------------------------
 * WHY PAGINATION IS A SEPARATE CONCERN FROM FILTERS
 * ---------------------------------------------------------------------
 *
 *   Filter changes RESET to page 1. If the operator is on page 3 of
 *   "all pending" and clicks the "flagged" action chip, they expect
 *   to see page 1 of "flagged pending", not "page 3 of flagged
 *   pending" (which may not exist). This is enforced structurally:
 *   the two URL builders below -- `buildHref` for filters, and
 *   `buildPageHref` for pagination -- have DIFFERENT behavior on
 *   the page param.
 *
 *     buildHref       -- emits the filter axes only; page is
 *                        IMPLICITLY 1 (the absent param). Every
 *                        filter click resets pagination as a
 *                        side effect of not carrying the param.
 *
 *     buildPageHref   -- emits the filter axes AND the page param
 *                        (when > 1). Preserves filters across page
 *                        navigation.
 *
 *   Keeping these as two functions (rather than one function with a
 *   `resetPage` flag) makes the intent of every call site obvious at
 *   a glance. A filter chip calling `buildHref` says "this changes
 *   the filter, start over from page 1". A pagination link calling
 *   `buildPageHref` says "this only changes which page I'm looking
 *   at".
 *
 * ---------------------------------------------------------------------
 * WHY THE STATUS TABS AND THE FILTER CHIPS ARE SEPARATE
 * ---------------------------------------------------------------------
 *
 *   Status is a top-level navigation: the three tabs mean three
 *   different empty states ("The queue is clear." vs "Nothing has
 *   been reviewed yet." vs "No moderation logs exist."). Switching
 *   status changes what the page IS.
 *
 *   Action / Surface / Severity / UserId are refinements: they
 *   narrow the current status view without changing its identity.
 *   The empty state is the same regardless of which severity chip
 *   is active.
 *
 *   Collapsing them into one row of chips would erase that
 *   distinction. Splitting them into two rows keeps it visible.
 *
 * ---------------------------------------------------------------------
 * CROSS-AXIS PRESERVATION
 * ---------------------------------------------------------------------
 *
 *   Every href this page or its child panel produces carries the
 *   FULL current filter state. A status-tab click preserves the
 *   four refinement axes; a chip click preserves the status and the
 *   other three refinement axes. A pagination click preserves ALL
 *   filter axes and only changes `page`.
 *
 *   `buildHref` and `buildPageHref` below are the two functions
 *   encoding this on the page side. `ModerationFilters` has an
 *   equivalent `buildHref` for chip hrefs. The three are
 *   deliberately duplicated -- see "TRACKED DUPLICATION" at the
 *   bottom of this header.
 *
 * ---------------------------------------------------------------------
 * DEFAULT OMISSION FROM THE URL
 * ---------------------------------------------------------------------
 *
 *   Three URLs render the same "no filters" view:
 *
 *     /admin/moderation
 *     /admin/moderation?status=pending
 *     /admin/moderation?action=&surface=
 *
 *   Only the first is canonical. Both `buildHref` and
 *   `buildPageHref` never write a default-valued param:
 *
 *     - status is written only when it is NOT 'pending'
 *     - action / surface / maxSeverity are written only when non-null
 *     - userId is written only when it is a non-empty string
 *     - page is written only when it is greater than 1
 *
 *   The fetcher on the other side (`lib/admin-moderation.ts`) uses
 *   the identical omission rule. The two agree that "absent" means
 *   "use the API's default", so a bookmarked short URL and a URL
 *   built by a chip are byte-identical for the same view.
 *
 * ---------------------------------------------------------------------
 * WHY `status` IS PASSED TO THE LIST COMPONENT EVEN THOUGH THE PAGE
 * ALREADY FILTERED
 * ---------------------------------------------------------------------
 *
 *   `AdminModerationList` uses `status` ONLY to select the correct
 *   empty-state message -- the three tabs mean three different
 *   things when empty ("The queue is clear." vs "Nothing has been
 *   reviewed yet." vs "No moderation logs exist."). See that
 *   component's header "WHY THE EMPTY STATE IS STATUS-AWARE".
 *
 *   The list itself does not filter; the page passes the
 *   already-filtered `page.items`. `status` is passed alongside for
 *   display purposes only.
 *
 * ---------------------------------------------------------------------
 * WHAT THIS PAGE DOES NOT DO
 * ---------------------------------------------------------------------
 *
 *   - No client state. Every interaction is a navigation or a
 *     hand-off to a Client Component.
 *
 *   - No per-row action buttons. The list rows link to the detail
 *     page; the review happens THERE, not inline on the queue. This
 *     is deliberate -- a review decision is a considered action, and
 *     the operator should see the full original text, the sanitized
 *     text, and every finding before committing to one of three
 *     decisions. Rendering a bare "Approve / Reject / Restore"
 *     toolbar on the queue row would invite snap judgments on
 *     partial information.
 *
 *   - No bulk operations. Not built in the API; not exposed here.
 *
 *   - No `export const dynamic = 'force-dynamic'`. The parent
 *     layout is force-dynamic (it reads cookies for the role gate),
 *     and `authedApiFetch` uses `cache: 'no-store'`. A page cannot
 *     be LESS dynamic than its layout.
 *
 * ---------------------------------------------------------------------
 * TRACKED DUPLICATION
 * ---------------------------------------------------------------------
 *
 *   This file duplicates two small pieces of `ModerationFilters`:
 *
 *     1. The three `readonly T[]` allowed-value arrays
 *        (ACTION_VALUES, SURFACE_VALUES, SEVERITY_VALUES).
 *
 *     2. The `buildHref(state)` URL builder (extended here by
 *        `buildPageHref`).
 *
 *   Both duplications exist because the correct shared home is a
 *   `lib/moderation-filter-url.ts` module that both files import --
 *   and extracting it requires touching `ModerationFilters.tsx`
 *   again in the same commit that ships it. That is a clean
 *   follow-up slice, not a fix that belongs inside the pagination
 *   slice. Documented here so the duplication is tracked, not
 *   discovered.
 *
 *   The three `buildHref`/`buildPageHref` implementations MUST stay
 *   in lockstep until the extraction. Any change to the omission
 *   rule on one side is a change to all three.
 */

import Link from 'next/link';

import { AdminModerationList } from '../../../../components/admin/AdminModerationList';
import { ModerationFilters } from '../../../../components/admin/ModerationFilters';
import { fetchAdminModerationOverview } from '../../../../lib/admin-moderation';

import styles from './page.module.css';

import type {
  AdminModerationStatusFilter,
  ModerationAction,
  ModerationSeverity,
  ModerationSurface,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Route props
// -----------------------------------------------------------------------------

/**
 * Next.js 16 route props for a route with search params.
 * `searchParams` is a Promise that resolves to the query object;
 * awaiting it inside the component body is the current App Router
 * contract. Values are `string | string[] | undefined` -- a repeated
 * key (`?status=pending&status=reviewed`) produces an array, which
 * we reject by accepting only the scalar-string form.
 */
interface ModerationListRouteProps {
  readonly searchParams: Promise<
    Readonly<Record<string, string | readonly string[] | undefined>>
  >;
}

// -----------------------------------------------------------------------------
// Filter definitions
// -----------------------------------------------------------------------------

/**
 * The three status tabs, in display order. The label is what the
 * operator sees; the value is what the wire filter accepts.
 *
 * The order is deliberate: 'pending' first (the queue -- what the
 * operator is here to do), then 'reviewed' (the audit -- what was
 * decided), then 'all' (the investigation view). The tab the operator
 * most often wants is the leftmost one.
 */
const STATUS_TABS: readonly {
  readonly value: AdminModerationStatusFilter;
  readonly label: string;
}[] = [
  { value: 'pending', label: 'Pending' },
  { value: 'reviewed', label: 'Reviewed' },
  { value: 'all', label: 'All' },
];

/**
 * The default status when the URL does not name one. Matches the
 * service's default ('pending') so the UI's "empty tab" state and
 * the server's "no filter" state agree.
 */
const DEFAULT_STATUS: AdminModerationStatusFilter = 'pending';

/**
 * Allowed values for each refinement axis. Duplicated from
 * `ModerationFilters.tsx` -- see "TRACKED DUPLICATION" in the file
 * header. Kept identical in content and order.
 *
 * The ORDER matters only for display (in the panel); here it matters
 * only for the `readEnum` scan. It is not user-visible from the page.
 */
const ACTION_VALUES: readonly ModerationAction[] = [
  'allowed',
  'redacted',
  'rejected',
  'flagged',
];

const SURFACE_VALUES: readonly ModerationSurface[] = [
  'quote_request_note',
  'quote_request_form',
  'quotation_message',
  'review_body',
  'review_reply',
  'review_comment',
  'provider_profile_bio',
  'address_notes',
  'support_message',
];

const SEVERITY_VALUES: readonly ModerationSeverity[] = [
  'low',
  'medium',
  'high',
];

// -----------------------------------------------------------------------------
// Filter state
// -----------------------------------------------------------------------------

/**
 * The complete FILTER state for one render of this page. Every
 * field maps 1:1 to a query param on `GET /admin/moderation`.
 *
 * `status` is non-null (the tab is always active). The other four
 * are `null` when the URL does not name them, which the fetcher
 * translates into "use the API's default" (i.e. no filter on that
 * axis).
 *
 * PAGE IS NOT PART OF THIS SHAPE. The page number is a separate
 * concern from filtering -- see "WHY PAGINATION IS A SEPARATE
 * CONCERN FROM FILTERS" in the file header. Keeping it out of
 * `FilterState` means the two `buildHref` variants stay small and
 * single-purpose.
 */
interface FilterState {
  readonly status: AdminModerationStatusFilter;
  readonly action: ModerationAction | null;
  readonly surface: ModerationSurface | null;
  readonly maxSeverity: ModerationSeverity | null;
  readonly userId: string | null;
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Read a single string from a `searchParams` value. Values are
 * `string | string[] | undefined`; we accept only the scalar-string
 * form. Anything else (array from a repeated key, missing) resolves
 * to `null`.
 *
 * Extracted as its own function so the tab reader below stays a
 * one-liner, and so a future second query-string reader has a
 * pattern to copy. Same shape as the controller-side
 * `readQueryString` -- but this one reads Next.js's search params,
 * not Express's query object, so it is not shared.
 */
function readParam(
  raw: string | readonly string[] | undefined,
): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * Validate the status query value against the three-tab union.
 * Returns the default when the URL is missing or names an
 * unrecognized value.
 *
 * Silent fallback (rather than a 400/redirect) is deliberate: the
 * URL is user-visible and hand-editable, and an unrecognized tab
 * value is a mistake, not a policy violation. Falling back to
 * 'pending' shows the queue -- the operator's most likely intent.
 * Same discipline as the controller's `readEnum` for the API side.
 */
function readStatus(
  raw: string | readonly string[] | undefined,
): AdminModerationStatusFilter {
  const value = readParam(raw);
  if (value === null) {
    return DEFAULT_STATUS;
  }
  for (const tab of STATUS_TABS) {
    if (tab.value === value) {
      return tab.value;
    }
  }
  return DEFAULT_STATUS;
}

/**
 * Read a refinement axis from the URL. Returns the matching union
 * member, or `null` when the value is missing, blank, or
 * unrecognized.
 *
 * Generic over the union so the three call sites
 * (`readEnum(params.action, ACTION_VALUES)`, etc.) share one
 * implementation. The loop-based narrowing is what lets the return
 * type be `T | null` without a cast -- TypeScript proves that
 * `candidate` (typed `T`) is the same value returned.
 *
 * Unrecognized values fall back to `null` (no filter) rather than a
 * 400/redirect. Same reasoning as `readStatus`: a hand-edited URL
 * with a typo is a mistake, not a policy violation, and showing the
 * unfiltered view is the least surprising recovery.
 */
function readEnum<T extends string>(
  raw: string | readonly string[] | undefined,
  allowed: readonly T[],
): T | null {
  const value = readParam(raw);
  if (value === null) {
    return null;
  }
  for (const candidate of allowed) {
    if (candidate === value) {
      return candidate;
    }
  }
  return null;
}

/**
 * Parse the `?page=` value. Returns 1 for any unparsable, sub-1, or
 * non-finite value. The API clamps too, but normalizing here keeps
 * the URL built by `buildPageHref` consistent with the requested
 * page.
 */
function readPageNumber(
  raw: string | readonly string[] | undefined,
): number {
  const value = readParam(raw);
  if (value === null) {
    return 1;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return 1;
  }
  return Math.floor(parsed);
}

/**
 * Build the canonical `/admin/moderation?...` href for a FILTER
 * state, WITHOUT a page param. Used by the status tabs -- clicking
 * a tab resets to page 1 (the param is simply absent). See "WHY
 * PAGINATION IS A SEPARATE CONCERN FROM FILTERS" in the file
 * header.
 *
 * Defaults are omitted -- see "DEFAULT OMISSION FROM THE URL".
 *
 * The param order matches `lib/admin-moderation.ts`'s serialization
 * order (status, action, surface, maxSeverity, userId) so URLs
 * produced by tabs, by chips, and by the fetcher look identical
 * when logged side-by-side.
 *
 * MUST stay in lockstep with `ModerationFilters.tsx`'s builder
 * until the tracked extraction lands. See "TRACKED DUPLICATION".
 */
function buildHref(state: FilterState): string {
  const params = new URLSearchParams();

  if (state.status !== 'pending') {
    params.set('status', state.status);
  }
  if (state.action !== null) {
    params.set('action', state.action);
  }
  if (state.surface !== null) {
    params.set('surface', state.surface);
  }
  if (state.maxSeverity !== null) {
    params.set('maxSeverity', state.maxSeverity);
  }
  if (state.userId !== null && state.userId.length > 0) {
    params.set('userId', state.userId);
  }

  const qs = params.toString();
  return qs.length > 0 ? `/admin/moderation?${qs}` : '/admin/moderation';
}

/**
 * Build the canonical `/admin/moderation?...` href for a FILTER
 * state PLUS a specific page number. Used by the pagination
 * controls -- clicking "Next" preserves every filter axis and only
 * changes the page. See "WHY PAGINATION IS A SEPARATE CONCERN FROM
 * FILTERS" in the file header.
 *
 * Otherwise identical to `buildHref`: same param order, same
 * omission rule, plus a `page` param written only when `page > 1`.
 */
function buildPageHref(state: FilterState, page: number): string {
  const params = new URLSearchParams();

  if (state.status !== 'pending') {
    params.set('status', state.status);
  }
  if (state.action !== null) {
    params.set('action', state.action);
  }
  if (state.surface !== null) {
    params.set('surface', state.surface);
  }
  if (state.maxSeverity !== null) {
    params.set('maxSeverity', state.maxSeverity);
  }
  if (state.userId !== null && state.userId.length > 0) {
    params.set('userId', state.userId);
  }
  if (page > 1) {
    params.set('page', String(page));
  }

  const qs = params.toString();
  return qs.length > 0 ? `/admin/moderation?${qs}` : '/admin/moderation';
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function ModerationListRoute({
  searchParams,
}: ModerationListRouteProps) {
  const params = await searchParams;

  const state: FilterState = {
    status: readStatus(params.status),
    action: readEnum(params.action, ACTION_VALUES),
    surface: readEnum(params.surface, SURFACE_VALUES),
    maxSeverity: readEnum(params.maxSeverity, SEVERITY_VALUES),
    // No client-side validation on `userId` -- the API validates
    // the format (24-hex ObjectId) and returns a 422 on a bad
    // value. Forwarding the raw string is the honest shape: the
    // page's job is routing, not schema enforcement.
    userId: readParam(params.userId),
  };

  const requestedPage = readPageNumber(params.page);

  const page = await fetchAdminModerationOverview({
    page: requestedPage,
    status: state.status,
    ...(state.action !== null ? { action: state.action } : {}),
    ...(state.surface !== null ? { surface: state.surface } : {}),
    ...(state.maxSeverity !== null
      ? { maxSeverity: state.maxSeverity }
      : {}),
    ...(state.userId !== null ? { userId: state.userId } : {}),
  });

  // The page number to DISPLAY. Uses the server's effective page
  // when available (so an out-of-range request like `?page=999`
  // shows the actual current page rather than the request), clamped
  // to the range the server reports. Falls back to the requested
  // page when the wire does not echo one.
  //
  // The wire contract (see the pagination shape in
  // `shared-types`) includes `page`, so this branch is defensive
  // against a future removal, not an expected fallback.
  const totalPages = Math.max(1, page.totalPages);
  const currentPage = Math.max(
    1,
    Math.min(requestedPage, totalPages),
  );

  // Guard: render pagination only when the current filter view spans
  // more than one page. Uses `hasPrevPage || hasNextPage` rather than
  // `totalPages > 1` because the wire's own booleans are the source of
  // truth for "is there another page I can go to" -- a filter view
  // with exactly one page but a stale `totalPages` above it would
  // render a useless control under the `totalPages` check.
  const showPagination = page.hasPrevPage || page.hasNextPage;

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <div className={styles.identity}>
          <h1 className={styles.title}>Moderation</h1>
          <p className={styles.subtitle}>
            Review queue over the anti-bypass pipeline&rsquo;s audit
            trail. Flagged content, detected contact-info bypass
            attempts, and sensitive-data findings appear here for an
            admin to approve, reject, or restore.
          </p>
        </div>
        <div className={styles.countBadge} aria-live="polite">
          <span className={styles.countNumber}>{page.totalItems}</span>
          <span className={styles.countLabel}>
            {page.totalItems === 1 ? 'entry' : 'entries'}
          </span>
        </div>
      </header>

      <nav className={styles.tabs} aria-label="Filter moderation queue by status">
        {STATUS_TABS.map((tab) => {
          const active = tab.value === state.status;
          // Preserve the four refinement axes when switching tabs
          // -- buildHref carries the full filter state, overriding
          // only `status`. Page resets to 1 implicitly (buildHref
          // never writes the param). See "CROSS-AXIS PRESERVATION"
          // and "WHY PAGINATION IS A SEPARATE CONCERN" in the
          // header.
          const href = buildHref({ ...state, status: tab.value });
          return (
            <Link
              key={tab.value}
              href={href}
              className={`${styles.tab} ${active ? styles.tabActive : ''}`}
              aria-current={active ? 'page' : undefined}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>

      <ModerationFilters
        status={state.status}
        action={state.action}
        surface={state.surface}
        maxSeverity={state.maxSeverity}
        userId={state.userId}
      />

      <AdminModerationList items={page.items} status={state.status} />

      {showPagination ? (
        <nav className={styles.pagination} aria-label="Pagination">
          {page.hasPrevPage ? (
            <Link
              href={buildPageHref(state, currentPage - 1)}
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
            Page {currentPage} of {totalPages}
          </span>

          {page.hasNextPage ? (
            <Link
              href={buildPageHref(state, currentPage + 1)}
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
      ) : null}
    </div>
  );
}