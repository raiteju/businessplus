/**
 * @businessplus/web -- job row component
 *
 * One row in a customer's "My Jobs" list. Presentational only -- no
 * state, no hooks, no data fetching. Takes a `QuoteRequestSummary`
 * and renders the four-column layout shared by every screen that
 * lists quote requests.
 *
 * ---------------------------------------------------------------------
 * FOUR COLUMNS NOW, NOT THREE
 * ---------------------------------------------------------------------
 *
 *   [ ref | title | submitted | actions ]
 *
 *   A "submitted at" column was added between the title and the
 *   action buttons so a customer scanning their jobs knows when each
 *   request went out. This matters for two reasons:
 *
 *     1. Requests expire. The customer needs to know whether the
 *        request is fresh (still worth waiting on) or old (time to
 *        accept what's on the table).
 *     2. When a customer has multiple open requests, ordering by
 *        age is how they mentally triage them.
 *
 *   The timestamp uses `formatDateTime` from `lib/format.ts` --
 *   absolute date+time, not relative. Rationale is in that file's
 *   header.
 *
 * ---------------------------------------------------------------------
 * SERVER COMPONENT, NO DIRECTIVE
 * ---------------------------------------------------------------------
 *
 *   No `'use client'`. No hooks. No interactivity. The row is pure
 *   markup plus two `<a>` links. Importing this from a Server
 *   Component keeps it a Server Component; importing it from a
 *   Client Component would promote it to a Client Component.
 *
 * ---------------------------------------------------------------------
 * RENDERS AN `<li>`, NOT A `<ul>`
 * ---------------------------------------------------------------------
 *
 *   The caller owns the `<ul>` container and its list-level layout
 *   (flex column + gap + list-reset). Standard split: the container
 *   owns spacing between items, the item owns its internal layout.
 *
 * ---------------------------------------------------------------------
 * CSS CLASS NAMES
 * ---------------------------------------------------------------------
 *
 *   Short names (`row`, `ref`, `title`, `actions`, `submitted`)
 *   rather than prefixed originals. CSS module scope already
 *   isolates these from any other file's classes.
 */

import type { QuoteRequestSummary } from '@businessplus/shared-types';

import { formatDateTime } from '../../lib/format';

import styles from './JobRow.module.css';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface JobRowProps {
  readonly job: QuoteRequestSummary;
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

export function JobRow({ job }: JobRowProps) {
  const detailHref = `/dashboard/jobs/${encodeURIComponent(job.id)}`;
  const submittedAt = formatDateTime(job.createdAt);

  return (
    <li className={styles.row}>
      <span className={styles.ref}>{job.refNumber}</span>
      <span className={styles.title}>{job.title}</span>
      {submittedAt !== '' && (
        <span className={styles.submitted}>{submittedAt}</span>
      )}
      <div className={styles.actions}>
        <a href={detailHref} className={styles.btnOutline}>
          View Details
        </a>
        <a
          href={`${detailHref}#quotations`}
          className={styles.btnFilled}
        >
          View Quotations ({job.totalQuotationCount})
        </a>
      </div>
    </li>
  );
}