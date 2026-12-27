/**
 * @businessplus/web -- /admin/moderation/[id] (log detail)
 *
 * The admin console's review surface for a single moderation log.
 * Server Component -- fetches the log by id, renders the original +
 * sanitized text, every finding, the metadata, and (for a pending
 * log) the review form.
 *
 * -------------------------------------------------------------------
 * WHY A SERVER COMPONENT (THE FORM IS THE ONLY CLIENT PIECE)
 * -------------------------------------------------------------------
 *
 *   Same split as the media detail page. The page itself only READS
 *   -- `fetchAdminModerationLog(id)`, then render. The review form
 *   is a Client Component (`ReviewModerationForm`) that owns its own
 *   `useState` and `useTransition`; the page never touches them.
 *
 *   This is why the page stays a Server Component even though the
 *   slice HAS a mutating action: the action's client-side machinery
 *   is confined to one leaf component, not spread across the page.
 *
 * -------------------------------------------------------------------
 * WHY 404 -> notFound()
 * -------------------------------------------------------------------
 *
 *   `fetchAdminModerationLog` returns null when the API responds 404
 *   with `MODERATION_LOG_NOT_FOUND` (malformed id OR no matching
 *   document -- indistinguishable to the caller by design). That
 *   null is the "this URL is stale or wrong" signal: a hand-edited
 *   URL, a bookmark after a retention purge, a stale tab.
 *
 *   Calling `notFound()` lets Next.js render its standard 404 UI
 *   for this route segment. Every OTHER failure mode (network,
 *   timeout, 5xx, malformed response) propagates as an ApiError
 *   and bubbles to the error boundary -- exactly the right UI for
 *   "the API is unreachable", distinct from "this log does not
 *   exist". Same discipline as `admin/media/[id]/page.tsx` and
 *   every sibling admin detail page.
 *
 * -------------------------------------------------------------------
 * WHY THE REVIEW FORM IS CONDITIONALLY RENDERED
 * -------------------------------------------------------------------
 *
 *   The review contract is ONE-SHOT: a log can be reviewed exactly
 *   once. A reviewed log has no review action available -- the
 *   decision is durable. So the page renders:
 *
 *     - For a PENDING log:   the reviewed-notice is absent, the
 *                            review form is present at the bottom.
 *
 *     - For a REVIEWED log:  the reviewed-notice appears near the
 *                            top (with the decision and the note),
 *                            the review form is NOT rendered.
 *
 *   Rendering a disabled form on a reviewed log was considered and
 *   rejected: the disabled form implies "you could act here if the
 *   state were different", which is misleading for a terminal state.
 *   The reviewed-notice IS the terminal UI.
 *
 * -------------------------------------------------------------------
 * WHY THE SANITIZED BLOCK NOTES WHEN IT MATCHES THE ORIGINAL
 * -------------------------------------------------------------------
 *
 *   When `action` is 'allowed' (no findings) or 'flagged' (findings
 *   found but content stored as-is), `sanitized === original`. The
 *   block's subtitle says so explicitly ("Unchanged by the
 *   pipeline"), because otherwise the operator would have to
 *   diff-by-eye to figure out whether the redaction was correct.
 *   The signal is worth surfacing.
 *
 * -------------------------------------------------------------------
 * WHY THE METADATA DL COMES LAST
 * -------------------------------------------------------------------
 *
 *   The order of the page is a priority order for the operator:
 *
 *     1. Identity header     -- what am I looking at?
 *     2. Reviewed notice     -- is this already decided?
 *     3. Original text       -- what did the user type?
 *     4. Sanitized text      -- what did the pipeline produce?
 *     5. Findings            -- what tripped the pipeline?
 *     6. Review form         -- act
 *     7. Metadata            -- reference
 *
 *   Metadata (timestamps, ids, entity reference) is REFERENCE
 *   material -- useful when needed, not the thing the operator came
 *   here to do. It lives at the bottom so it doesn't push the
 *   content down. Same posture as the media detail page's details
 *   list.
 *
 * -------------------------------------------------------------------
 * WHY THE LABEL MAPS ARE DUPLICATED FROM AdminModerationList.tsx
 * -------------------------------------------------------------------
 *
 *   Per the codebase rule on helper sharing: an I/O-heavy helper
 *   with a nontrivial error taxonomy is worth exporting; a pure
 *   label map is worth duplicating with a pointer comment. These
 *   maps are the latter -- the divergence risk between the two
 *   copies is cosmetic (one view says "Approved", the other says
 *   "Approved"), and extraction into a shared module would be
 *   premature for four map literals whose entire bodies are string
 *   assignments.
 *
 *   If a THIRD consumer ever appears, extract to
 *   `apps/web/src/lib/moderation-labels.ts` and delete both copies.
 *
 *   The CLASS maps (ACTION_CLASS, SEVERITY_CLASS, DECISION_CLASS)
 *   cannot be shared at all -- they reference `styles.X` from THIS
 *   file's CSS module, and each CSS module has its own scope. That
 *   is why the class maps live next to the labels here rather than
 *   in a shared util.
 */

import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ReviewModerationForm } from '../../../../../components/admin/ReviewModerationForm';
import { LocalTime } from '../../../../../components/shared/LocalTime';
import { fetchAdminModerationLog } from '../../../../../lib/admin-moderation';
import { formatRelativeTime } from '../../../../../lib/format-time';

import styles from './page.module.css';

import type {
  AdminModerationView,
  ModerationAction,
  ModerationReviewDecision,
  ModerationSeverity,
  ModerationSurface,
} from '@businessplus/shared-types';
import type { ReactNode } from 'react';

// -----------------------------------------------------------------------------
// Route props
// -----------------------------------------------------------------------------

/**
 * Next.js 16 route props for a dynamic segment. `params` is a
 * Promise that resolves to the segment's typed payload; awaiting it
 * inside the component body is the current App Router contract.
 */
interface ModerationDetailRouteProps {
  readonly params: Promise<{ readonly id: string }>;
}

// -----------------------------------------------------------------------------
// Label maps (mirror AdminModerationList.tsx)
//
// See the file header "WHY THE LABEL MAPS ARE DUPLICATED FROM
// AdminModerationList.tsx".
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

/**
 * The type-label for a finding, humanized from the wire union. Same
 * enum as the pipeline's `ModerationFindingType`. Rendered on the
 * finding row so the operator does not have to decode the ruleId.
 */
const FINDING_TYPE_LABELS: Readonly<Record<string, string>> = {
  email: 'Email address',
  phone: 'Phone number',
  url: 'External URL',
  social_handle: 'Social handle',
  messaging_handle: 'Messaging handle',
  obfuscated_contact: 'Obfuscated contact',
  payment_redirect: 'Payment redirect',
  sensitive_data: 'Sensitive data',
};

// -----------------------------------------------------------------------------
// Class maps
//
// See the file header for why these are file-local (they reference
// `styles.X` from THIS file's CSS module).
// -----------------------------------------------------------------------------

const ACTION_CLASS: Readonly<Record<ModerationAction, string | undefined>> = {
  allowed: styles.badgeAllowed,
  redacted: styles.badgeRedacted,
  rejected: styles.badgeRejected,
  flagged: styles.badgeFlagged,
};

const SEVERITY_CLASS: Readonly<Record<ModerationSeverity, string | undefined>> = {
  low: styles.badgeLow,
  medium: styles.badgeMedium,
  high: styles.badgeHigh,
};

const DECISION_CLASS: Readonly<
  Record<ModerationReviewDecision, string | undefined>
> = {
  approve: styles.badgeApprove,
  reject: styles.badgeReject,
  restore_original: styles.badgeRestore,
};

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

export default async function ModerationDetailRoute({
  params,
}: ModerationDetailRouteProps) {
  const { id } = await params;

  const log = await fetchAdminModerationLog(id);

  if (log === null) {
    notFound();
  }

  const isReviewed = log.reviewedByAdmin;
  const sanitizedUnchanged = log.sanitized === log.original;

  return (
    <div className={styles.wrapper}>
      <header className={styles.header}>
        <Link href="/admin/moderation" className={styles.backLink}>
          <span aria-hidden="true">&larr;</span> Moderation
        </Link>

        <div className={styles.identity}>
          <h1 className={styles.title}>{SURFACE_LABELS[log.surface]}</h1>
          <div className={styles.identityMeta}>
            <span className={`${styles.badge} ${ACTION_CLASS[log.action]}`}>
              {ACTION_LABELS[log.action]}
            </span>
            {log.maxSeverity !== null ? (
              <span
                className={`${styles.badge} ${SEVERITY_CLASS[log.maxSeverity]}`}
              >
                {SEVERITY_LABELS[log.maxSeverity]}
              </span>
            ) : null}
            {isReviewed && log.reviewDecision !== null ? (
              <span
                className={`${styles.badge} ${DECISION_CLASS[log.reviewDecision]}`}
              >
                {DECISION_LABELS[log.reviewDecision]}
              </span>
            ) : null}
            <span>{displayUser(log)}</span>
            <span aria-hidden="true">·</span>
            <time dateTime={log.createdAt}>
              {formatRelativeTime(log.createdAt)}
            </time>
          </div>
        </div>
      </header>

      {isReviewed && log.reviewedAt !== null && log.reviewDecision !== null ? (
        <div className={styles.reviewedNotice}>
          <p className={styles.reviewedNoticeText}>
            This log was reviewed {formatRelativeTime(log.reviewedAt)}.
            Decision: <strong>{DECISION_LABELS[log.reviewDecision]}</strong>.
            The decision is durable -- a log can be reviewed only once.
          </p>
          {log.reviewNote !== null && log.reviewNote.length > 0 ? (
            <p className={styles.reviewedNoticeNote}>{log.reviewNote}</p>
          ) : null}
        </div>
      ) : null}

      <section className={styles.block}>
        <div className={styles.blockHeader}>
          <span className={styles.blockTitle}>Original text</span>
          <span className={styles.blockSubtitle}>
            {log.findings.length}{' '}
            {log.findings.length === 1 ? 'finding' : 'findings'}
          </span>
        </div>
        <pre className={styles.blockBody}>
          {log.original.length > 0 ? (
            log.original
          ) : (
            <span className={styles.blockEmpty}>(empty)</span>
          )}
        </pre>
      </section>

      <section className={styles.block}>
        <div className={styles.blockHeader}>
          <span className={styles.blockTitle}>Sanitized text</span>
          <span className={styles.blockSubtitle}>
            {sanitizedUnchanged
              ? 'Unchanged by the pipeline'
              : 'Redactions applied'}
          </span>
        </div>
        <pre className={styles.blockBody}>
          {log.sanitized.length > 0 ? (
            log.sanitized
          ) : (
            <span className={styles.blockEmpty}>(empty)</span>
          )}
        </pre>
      </section>

      <section className={styles.block}>
        <div className={styles.blockHeader}>
          <span className={styles.blockTitle}>Findings</span>
          <span className={styles.blockSubtitle}>
            Rule IDs are stable analytics keys
          </span>
        </div>
        {log.findings.length === 0 ? (
          <p className={styles.findingsEmpty}>
            The pipeline found nothing of concern in this text.
          </p>
        ) : (
          <ul className={styles.findingsList}>
            {log.findings.map((finding, index) => (
              <li
                key={`${finding.ruleId}-${finding.startIndex}-${index}`}
                className={styles.findingItem}
              >
                <div className={styles.findingHeader}>
                  <span className={styles.findingType}>
                    {FINDING_TYPE_LABELS[finding.type] ?? finding.type}
                  </span>
                  <span
                    className={`${styles.badge} ${SEVERITY_CLASS[finding.severity]}`}
                  >
                    {SEVERITY_LABELS[finding.severity]}
                  </span>
                  <span className={styles.findingRule}>{finding.ruleId}</span>
                </div>
                <div className={styles.findingDetail}>
                  <span className={styles.findingDetailLabel}>Matched</span>
                  <span className={styles.findingDetailValue}>
                    {finding.original}
                  </span>
                  <span className={styles.findingDetailLabel}>Positions</span>
                  <span className={styles.findingDetailValue}>
                    {finding.startIndex}\u2013{finding.endIndex}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {!isReviewed ? (
        <ReviewModerationForm logId={log.id} />
      ) : null}

      <section className={styles.details}>
        <div className={styles.detailsHeader}>Log details</div>
        <dl className={styles.detailList}>
          <DetailRow label="Surface" value={SURFACE_LABELS[log.surface]} />
          <DetailRow label="Pipeline action" value={ACTION_LABELS[log.action]} />
          <DetailRow
            label="Max severity"
            value={
              log.maxSeverity !== null
                ? SEVERITY_LABELS[log.maxSeverity]
                : '\u2014'
            }
          />
          <DetailRow label="Findings count" value={String(log.findings.length)} />
          <DetailRow
            label="Entity type"
            value={
              log.entityType !== null ? (
                <span className={styles.detailValueMono}>{log.entityType}</span>
              ) : (
                '\u2014'
              )
            }
          />
          <DetailRow
            label="Entity ID"
            value={
              log.entityId !== null ? (
                <span className={styles.detailValueMono}>{log.entityId}</span>
              ) : (
                '\u2014'
              )
            }
          />
          <DetailRow
            label="User"
            value={
              log.userId !== null ? (
                <Link
                  href={`/admin/users/${log.userId}`}
                  className={styles.userLink}
                >
                  {displayUser(log)}
                </Link>
              ) : (
                'Guest submission'
              )
            }
          />
          <DetailRow
            label="Created"
            value={
              <time dateTime={log.createdAt}>
                <LocalTime iso={log.createdAt} options={ABSOLUTE_FORMAT} /> (
                {formatRelativeTime(log.createdAt)})
              </time>
            }
          />
          <DetailRow
            label="Last updated"
            value={
              <time dateTime={log.updatedAt}>
                <LocalTime iso={log.updatedAt} options={ABSOLUTE_FORMAT} /> (
                {formatRelativeTime(log.updatedAt)})
              </time>
            }
          />
          {isReviewed && log.reviewedAt !== null ? (
            <DetailRow
              label="Reviewed"
              value={
                <time dateTime={log.reviewedAt}>
                  <LocalTime iso={log.reviewedAt} options={ABSOLUTE_FORMAT} /> (
                  {formatRelativeTime(log.reviewedAt)})
                </time>
              }
            />
          ) : null}
          {isReviewed && log.reviewDecision !== null ? (
            <DetailRow
              label="Decision"
              value={DECISION_LABELS[log.reviewDecision]}
            />
          ) : null}
        </dl>
      </section>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Sub-components
// -----------------------------------------------------------------------------

/**
 * One row of the metadata definition list. Wrapping the `<dt>` /
 * `<dd>` pair in a `<div>` is HTML5-valid and lets the row itself
 * carry the grid styling. Same shape as the media detail page's
 * `DetailRow` and the pricing detail panel's summary rows.
 */
function DetailRow({
  label,
  value,
}: {
  readonly label: string;
  readonly value: ReactNode;
}) {
  return (
    <div className={styles.detailRow}>
      <dt className={styles.detailLabel}>{label}</dt>
      <dd className={styles.detailValue}>{value}</dd>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * The user-facing display string for a log's submitter.
 *
 * Same fallback chain as `AdminModerationList.tsx`: `userName` ->
 * `userEmail` -> `'Guest'`. Kept file-local rather than extracted --
 * see the file header "WHY THE LABEL MAPS ARE DUPLICATED FROM
 * AdminModerationList.tsx".
 */
function displayUser(log: AdminModerationView): string {
  if (log.userName !== null && log.userName.length > 0) {
    return log.userName;
  }
  if (log.userEmail !== null && log.userEmail.length > 0) {
    return log.userEmail;
  }
  return 'Guest';
}

/**
 * Absolute timestamp for the details list. Rendered alongside the
 * relative form so the operator sees both "3 days ago" (scan) and
 * the exact moment (copy, ticket, log correlation). Same helper the
 * media detail page inlines; kept local for the same reason.
 */
const ABSOLUTE_FORMAT: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
};