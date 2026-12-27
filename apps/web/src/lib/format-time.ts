/**
 * @businessplus/web -- time formatting helpers
 *
 * Two pure functions for rendering ISO-8601 timestamps as
 * human-readable strings in the admin console:
 *
 *   formatRelativeTime(iso) -- "just now", "5m ago", "3d ago", "Mar 14"
 *   formatDateTime(iso)     -- "Mar 14, 2026, 03:47 PM"
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE EXISTS (extraction rationale)
 * ---------------------------------------------------------------------
 *
 *   Before this extraction, the two functions were duplicated
 *   byte-for-byte across five files:
 *
 *     app/(marketing)/admin/pages/page.tsx
 *     app/(marketing)/admin/users/page.tsx
 *     app/(marketing)/admin/users/[id]/page.tsx
 *     app/(marketing)/admin/providers/page.tsx
 *     app/(marketing)/admin/providers/[id]/page.tsx
 *
 *   The codebase's rule of thumb is to extract at the THIRD copy;
 *   these had reached five. The pre-extraction drift check
 *   confirmed the five copies were byte-identical, which is why the
 *   move could be made as a pure mechanical replacement with zero
 *   behavior change.
 *
 *   What the extraction buys:
 *
 *     1. A single place to fix a bug in the formatting logic. The
 *        "30 days" cutoff, the "just now" threshold, the locale
 *        choice -- today these live in five files. A fix in one
 *        place is now a fix everywhere.
 *
 *     2. A single place to change the format when the platform
 *        moves beyond its launch markets. See "LOCALE" below.
 *
 *     3. A stable home for the JSDoc that explains WHY the 30-day
 *        cutoff exists. That reasoning was previously copy-pasted
 *        into three files with slightly different comments; here
 *        it lives once.
 *
 * ---------------------------------------------------------------------
 * WHY THE 30-DAY CUTOFF FOR formatRelativeTime
 * ---------------------------------------------------------------------
 *
 *   "47d ago" is technically accurate and useless. Past a month,
 *   an operator reading a timestamp is trying to answer "when in
 *   the calendar did this happen?", not "how many days elapsed?".
 *   An absolute date ("Mar 14") answers that question directly.
 *
 *   The cutoff is a display choice, not a data error. Both the
 *   relative and the absolute forms are derived from the same
 *   ISO string; nothing is lost by switching representations.
 *
 * ---------------------------------------------------------------------
 * LOCALE
 * ---------------------------------------------------------------------
 *
 *   Both functions hardcode `'en-US'`. That is correct for the
 *   launch markets (Dubai, Abu Dhabi, Kathmandu, NYC -- all
 *   English-configured operator surfaces at launch) and matches
 *   every other date/time rendering in the admin console.
 *
 *   When per-user locale support lands (a `locale` field on User,
 *   threaded through the session), these functions gain an optional
 *   `locale` parameter defaulting to `'en-US'`. Existing call sites
 *   need no change; the parameter is additive.
 *
 *   Do NOT inline `Intl.DateTimeFormat` at call sites to work
 *   around this -- the whole point of this module is that every
 *   timestamp in the admin console goes through one of two
 *   functions. A third format is a new function HERE, not a new
 *   `toLocaleString` call elsewhere.
 *
 * ---------------------------------------------------------------------
 * WHY NO `'use client'` DIRECTIVE
 * ---------------------------------------------------------------------
 *
 *   These are pure functions of their arguments -- no browser APIs,
 *   no React, no hooks, no environment reads. They are safe to call
 *   from a Server Component, a Client Component, a Server Action,
 *   or a plain utility module.
 *
 *   Marking this file `'use client'` would force every consumer
 *   (including Server Components) to become a Client Component.
 *   The absence of the directive is deliberate and correct.
 *
 * ---------------------------------------------------------------------
 * WHY NO DEFAULT EXPORT
 * ---------------------------------------------------------------------
 *
 *   Named exports only. A default export would let a consumer
 *   import the module under an arbitrary local name, hiding which
 *   function is in use at the call site. The codebase is
 *   consistent about this across every `lib/` module.
 */

/**
 * Render an ISO-8601 timestamp as a short relative string.
 *
 * Output ladder:
 *
 *   < 60 seconds         -> "just now"
 *   < 60 minutes         -> "Nm ago"
 *   < 24 hours           -> "Nh ago"
 *   < 30 days            -> "Nd ago"
 *   >= 30 days           -> "Mon D" (e.g. "Mar 14")
 *
 * The 30-day cutoff is explained in the file header.
 *
 * The input is assumed to be a well-formed ISO-8601 string -- the
 * wire contract serializes every `*At` field as one. A malformed
 * input produces `Invalid Date`, whose `.getTime()` returns `NaN`;
 * the `seconds < 60` check then evaluates to `false` (any comparison
 * with `NaN` is `false`), and the function falls through to the
 * absolute-date branch, which calls `toLocaleString` on the same
 * invalid date. The result is the string `"Invalid Date"` rendered
 * with the month lookup returning `"Invalid Date"` -- ugly, but
 * non-throwing. Same behavior as the previous inlined copies; this
 * extraction does not change the malformed-input path.
 */
export function formatRelativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  const now = Date.now();
  const diffMs = now - then;

  const seconds = Math.floor(diffMs / 1000);
  if (seconds < 60) {
    return 'just now';
  }

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m ago`;
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }

  const days = Math.floor(hours / 24);
  if (days < 30) {
    return `${days}d ago`;
  }

  // Past 30 days, show an absolute date. See the file header for
  // why an absolute date beats "47d ago" at this scale.
  const d = new Date(iso);
  const month = d.toLocaleString('en-US', { month: 'short' });
  return `${month} ${d.getDate()}`;
}

/**
 * Render an ISO-8601 timestamp as an absolute date/time string.
 *
 * Output shape: `"Mar 14, 2026, 03:47 PM"` -- `en-US` locale, short
 * month, numeric day, 4-digit year, 12-hour clock with AM/PM.
 *
 * This is the format used for `title` tooltips on relative-time
 * elements and for the info grids on detail pages. It is
 * deliberately NOT the same as `formatRelativeTime`'s past-30-days
 * fallback (which omits year, time, and is not padded) -- the two
 * represent different intents:
 *
 *   - Relative-time fallback: a scannable label in a list row.
 *     Compact, no year (near-term history), no time.
 *
 *   - This function: an unambiguous, complete timestamp.
 *     Used where the operator needs to identify an exact moment.
 *
 * The same malformed-input caveat applies as for
 * `formatRelativeTime`: an invalid ISO string yields `"Invalid
 * Date"` from the underlying `toLocaleString`, without throwing.
 */
export function formatDateTime(iso: string, timeZone?: string): string {
  return new Date(iso).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  });
}