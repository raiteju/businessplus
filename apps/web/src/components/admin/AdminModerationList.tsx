/**
 * @businessplus/web -- AdminModerationList (server)
 *
 * The list of moderation log rows on `/admin/moderation`. Server
 * Component -- each row is a `<Link>` to the log's detail page, and
 * nothing on this surface mutates state.
 *
 * ---------------------------------------------------------------------
 * WHY A SERVER COMPONENT (NOT 'use client')
 * ---------------------------------------------------------------------
 *
 *   This is a DELIBERATE divergence from `AdminMediaList.tsx`, which
 *   IS a Client Component. The media list owns the delete
 *   affordance -- an inline confirmation flow that needs `useState`,
 *   `useTransition`, and a Server Action call. That is real client
 *   state, and it earns the `'use client'` directive.
 *
 *   The moderation list owns NOTHING interactive. A row is a link.
 *   Clicking a row navigates to `/admin/moderation/[id]`, where the
 *   operator sees the full original text, the sanitized text, every
 *   finding, and the review form. The review decision is a
 *   considered action that requires that context; putting an
 *   "Approve / Reject / Restore" toolbar on the queue row would
 *   invite snap judgments on partial information, which is exactly
 *   what the detail page exists to prevent.
 *
 *   So this component stays a Server Component: no client bundle,
 *   no hydration, no `useState`. It renders the props it is given
 *   and nothing else.
 *
 * ---------------------------------------------------------------------
 * WHY THE PREVIEW TEXT IS NOT RE-TRUNCATED
 * ---------------------------------------------------------------------
 *
 *   The API already trims `original` to `DEFAULT_PREVIEW_LENGTH`
 *   (200 code points) via `$substrCP` in the aggregation pipeline --
 *   see `admin-moderation.repository.ts` "THE PREVIEW IS TRIMMED IN
 *   THE PIPELINE". Sending the full text here and trimming again
 *   would defeat the pipeline's purpose (bound the wire payload).
 *
 *   The visual overflow of 200 characters in a queue row is handled
 *   by CSS (`-webkit-line-clamp: 2` in the companion stylesheet),
 *   not by another JS slice. Rendering the full 200-char string and
 *   letting the browser clamp it keeps the row's truncation logic
 *   in exactly one place.
 *
 * ---------------------------------------------------------------------
 * WHY THE EMPTY STATE IS STATUS-AWARE
 * ---------------------------------------------------------------------
 *
 *   The three tabs mean three different things when empty:
 *
 *     'pending'  -- GOOD NEWS. "The queue is clear."
 *     'reviewed' -- A STATE. "Nothing has been reviewed yet."
 *     'all'      -- A STATE. "No moderation logs exist."
 *
 *   A single generic "No entries" would misrepresent the first case
 *   as a problem when it is a success. The component reads `status`
 *   from its props and varies the message accordingly.
 *
 *   This is why `status` is a required prop even though the list
 *   itself does not filter by it -- the filter runs server-side (the
 *   page passes the already-filtered `items`), but the EMPTY STATE
 *   needs to know what filter produced the empty result.
 *
 * ---------------------------------------------------------------------
 * WHY THE LABEL MAPS ARE `Record<Union, string>` AND THE CLASS MAPS
 * ARE `Record<Union, string | undefined>`
 * ---------------------------------------------------------------------
 *
 *   Both maps are `Record<Union, ...>` against a shared-types union,
 *   so widening the union produces a compile error here until every
 *   new member is added. That is the correct outcome: an unlabeled
 *   surface or action value would render as its raw snake_case token
 *   in the operator's queue, which is worse than a build failure.
 *
 *   The VALUE TYPES differ because the sources differ:
 *
 *     - Label maps hold string literals ('Allowed', 'Quote request
 *       note'). The value type is `string` -- no undefined possible.
 *
 *     - Class maps hold `styles.X` references. Under the codebase's
 *       `noUncheckedIndexedAccess` flag (see handoff section 6.4),
 *       `styles.X` resolves to `string | undefined` -- TypeScript
 *       cannot prove a CSS Modules export exists at compile time.
 *       Annotating the map as `Record<Union, string>` would claim a
 *       narrower type than the assignments provide, and fail.
 *
 *   At runtime, an `undefined` class in a template literal coerces
 *   to the string `"undefined"` and produces a harmless no-match
 *   class name in the DOM. Same behavior the shipped
 *   `AdminMediaList.tsx` relies on at
 *   `${styles.thumb} ${styles.thumbFallback}`.
 *
 * ---------------------------------------------------------------------
 * WHY NO PAGINATION CONTROLS HERE
 * ---------------------------------------------------------------------
 *
 *   Pagination UI is a follow-up slice. The wire already carries
 *   `totalPages` / `hasNextPage` / `hasPrevPage` (see
 *   `AdminModerationSummary`'s parent type in
 *   `@businessplus/shared-types`), and the LIST page
 *   (`/admin/moderation/page.tsx`) documents the deferral. The queue
 *   is small enough today that page 1 covers it. When a real page-2
 *   need appears, the controls land in the page component (they are
 *   links, so the page -- not this list -- should own them).
 */

import Link from 'next/link';

import { formatRelativeTime } from '../../lib/format-time';

import styles from './AdminModerationList.module.css';

import type {
  AdminModerationStatusFilter,
  AdminModerationSummary,
  ModerationAction,
  ModerationReviewDecision,
  ModerationSeverity,
  ModerationSurface,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Label maps
//
// Each is `Record<Union, string>` so widening the union in
// shared-types produces a compile error until the new member is
// labeled. See the file header "WHY THE LABEL MAPS ARE
// Record<Union, string> AND THE CLASS MAPS ARE Record<Union,
// string | undefined>".
// -----------------------------------------------------------------------------

const SURFACE_LABELS: Readonly<Record<ModerationSurface, string>> = {
  quote_request_note: 'Quote request note',
  quote_request_form: 'Quote request form',
  quotation_message: 'Quotation message',
  review_body: 'Review body',
  review_reply: 'Review reply',
  review_comment: 'Review comment',
  provider_profile_bio: 'Provider profile bio',
  address_notes: 'Address notes',
  support_message: 'Support message',
};

const ACTION_LABELS: Readonly<Record<ModerationAction, string>> = {
  allowed: 'Allowed',
  redacted: 'Redacted',
  rejected: 'Rejected',
  flagged: 'Flagged',
};

const SEVERITY_LABELS: Readonly<Record<ModerationSeverity, string>> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

const DECISION_LABELS: Readonly<Record<ModerationReviewDecision, string>> = {
  approve: 'Approved',
  reject: 'Rejected',
  restore_original: 'Restored',
};

// -----------------------------------------------------------------------------
// Props
// -----------------------------------------------------------------------------

interface AdminModerationListProps {
  readonly items: readonly AdminModerationSummary[];

  /**
   * The status filter that produced `items`. Used ONLY to select the
   * empty-state message -- see the file header "WHY THE EMPTY STATE
   * IS STATUS-AWARE". The list does not filter; the page already
   * passed the filtered result.
   */
  readonly status: AdminModerationStatusFilter;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function AdminModerationList({
  items,
  status,
}: AdminModerationListProps) {
  if (items.length === 0) {
    return <EmptyState status={status} />;
  }

  return (
    <ul className={styles.list}>
      {items.map((item) => (
        <li key={item.id} className={styles.item}>
          <Link
            href={`/admin/moderation/${item.id}`}
            className={styles.link}
          >
            <div className={styles.header}>
              <div className={styles.badges}>
                <span
                  className={`${styles.badge} ${ACTION_CLASS[item.action]}`}
                >
                  {ACTION_LABELS[item.action]}
                </span>
                {item.maxSeverity !== null ? (
                  <span
                    className={`${styles.badge} ${SEVERITY_CLASS[item.maxSeverity]}`}
                  >
                    {SEVERITY_LABELS[item.maxSeverity]}
                  </span>
                ) : null}
                {item.reviewedByAdmin && item.reviewDecision !== null ? (
                  <span
                    className={`${styles.badge} ${DECISION_CLASS[item.reviewDecision]}`}
                  >
                    {DECISION_LABELS[item.reviewDecision]}
                  </span>
                ) : null}
              </div>
              <time
                className={styles.timestamp}
                dateTime={item.createdAt}
              >
                {formatRelativeTime(item.createdAt)}
              </time>
            </div>

            <p className={styles.preview}>{item.preview}</p>

            <div className={styles.meta}>
              <span className={styles.metaText}>{displayUser(item)}</span>
              <span className={styles.separator} aria-hidden="true">
                ·
              </span>
              <span className={styles.metaText}>
                {SURFACE_LABELS[item.surface]}
              </span>
              <span className={styles.separator} aria-hidden="true">
                ·
              </span>
              <span className={styles.metaText}>
                {item.findingsCount}{' '}
                {item.findingsCount === 1 ? 'finding' : 'findings'}
              </span>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

// -----------------------------------------------------------------------------
// Sub-components
// -----------------------------------------------------------------------------

function EmptyState({ status }: { readonly status: AdminModerationStatusFilter }) {
  const { message, hint } = EMPTY_STATES[status];
  return (
    <div className={styles.emptyState}>
      <p className={styles.emptyText}>{message}</p>
      <p className={styles.emptyHint}>{hint}</p>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Static lookup tables
// -----------------------------------------------------------------------------

/**
 * Badge CSS class per action.
 *
 * The value type is `string | undefined` -- NOT `string`. See the
 * file header "WHY THE LABEL MAPS ARE Record<Union, string> AND THE
 * CLASS MAPS ARE Record<Union, string | undefined>". The exhaustive
 * `Record<ModerationAction, ...>` shape still enforces completeness:
 * adding a fifth action in shared-types produces a compile error
 * here until a class is assigned.
 */
const ACTION_CLASS: Readonly<Record<ModerationAction, string | undefined>> = {
  allowed: styles.badgeAllowed,
  redacted: styles.badgeRedacted,
  rejected: styles.badgeRejected,
  flagged: styles.badgeFlagged,
};

/**
 * Badge CSS class per severity. See `ACTION_CLASS` above for the
 * `string | undefined` note and the exhaustiveness guarantee.
 */
const SEVERITY_CLASS: Readonly<Record<ModerationSeverity, string | undefined>> = {
  low: styles.badgeLow,
  medium: styles.badgeMedium,
  high: styles.badgeHigh,
};

/**
 * Badge CSS class per review decision. See `ACTION_CLASS` above for
 * the `string | undefined` note and the exhaustiveness guarantee.
 */
const DECISION_CLASS: Readonly<
  Record<ModerationReviewDecision, string | undefined>
> = {
  approve: styles.badgeApprove,
  reject: styles.badgeReject,
  restore_original: styles.badgeRestore,
};

/**
 * Empty-state copy per status. See the file header "WHY THE EMPTY
 * STATE IS STATUS-AWARE".
 */
const EMPTY_STATES: Readonly<
  Record<AdminModerationStatusFilter, { readonly message: string; readonly hint: string }>
> = {
  pending: {
    message: 'The queue is clear.',
    hint: 'No flagged or rejected content is awaiting review.',
  },
  reviewed: {
    message: 'Nothing has been reviewed yet.',
    hint: 'Reviewed entries will appear here once a decision is recorded.',
  },
  all: {
    message: 'No moderation logs exist.',
    hint: 'Logs are written automatically when content is submitted across the platform.',
  },
};

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * The user-facing display string for a log's submitter.
 *
 * Falls back in this order:
 *   1. `userName` -- the display name, if the User has one.
 *   2. `userEmail` -- the identity, if the User has no name.
 *   3. `'Guest'` -- for a log with no `userId` at all (guest
 *      submission) OR a log whose owning User was deleted
 *      out-of-band.
 *
 * The two null cases collapse to the same label because the queue
 * cannot distinguish them at a glance -- and does not need to. The
 * detail page surfaces the underlying cause on click.
 */
function displayUser(item: AdminModerationSummary): string {
  if (item.userName !== null && item.userName.length > 0) {
    return item.userName;
  }
  if (item.userEmail !== null && item.userEmail.length > 0) {
    return item.userEmail;
  }
  return 'Guest';
}