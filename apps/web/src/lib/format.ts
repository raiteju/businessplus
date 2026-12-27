/**
 * @businessplus/web - display formatters
 *
 * Small pure functions for rendering timestamps consistently across
 * the Web app. Every screen that shows a timestamp imports from here
 * rather than declaring its own formatter.
 *
 * ---------------------------------------------------------------------
 * WHY A SHARED MODULE
 * ---------------------------------------------------------------------
 *
 *   Before this file, timestamp formatting lived locally in each
 *   component that needed it -- `ProviderHeader`, `MarketingHeader`,
 *   `QuotationRow` each had their own helper. Fine when one file owns
 *   one screen, but the same "24 Sep 2026 @ 7:11 PM" convention now
 *   spans the two headers, the provider lead list, the customer job
 *   list, and the provider quotation list. Five copies that can
 *   drift.
 *
 *   This module is the single source of truth. If the format ever
 *   changes (locale, separator, 24-hour time), one function changes
 *   and every consumer picks it up on the next build.
 *
 * ---------------------------------------------------------------------
 * ABSOLUTE DATE+TIME, NOT RELATIVE
 * ---------------------------------------------------------------------
 *
 *   The bell and list surfaces could render either:
 *
 *     Relative: "5m ago", "2h ago", "3d ago"   (GitHub, Slack, Linear)
 *     Absolute: "24 Sep 2026 @ 7:11 PM"        (Thumbtack, Angi, Uber)
 *
 *   For a services marketplace, ABSOLUTE wins. Users make
 *   time-sensitive decisions against these timestamps. A customer
 *   deciding whether to accept a quotation compares it against when
 *   their request was posted. A provider judging whether a lead is
 *   still worth responding to needs the exact moment.
 *
 *   "5m ago" and "2h ago" both read as recent -- the distinction
 *   matters to the user, not to the UI. Thumbtack, Angi, Urban
 *   Company, and every other supply/demand marketplace in this space
 *   shows absolute timestamps on both the lead list and the
 *   notification surface. That is the pattern.
 *
 * ---------------------------------------------------------------------
 * FORMAT: "24 Sep 2026 @ 7:11 PM"
 * ---------------------------------------------------------------------
 *
 *   Composed from two Intl.DateTimeFormat formatters:
 *
 *     Date part: "24 Sep 2026"  (en-GB -- day, short month, year)
 *     Time part: "7:11 PM"      (en-US -- 12-hour with AM/PM)
 *
 *   The " @ " separator is intentional -- it reads as a timestamp
 *   pairing, not a calendar entry with time-of-day. A comma (the
 *   default in en-US) is visually weaker and reads as a continuation.
 *
 *   The output is deterministic across environments -- no reliance
 *   on the visitor's OS locale. The same timestamp renders identically
 *   in the browser, on the server, and in tests.
 *
 * ---------------------------------------------------------------------
 * NO DEPENDENCIES, NO I/O
 * ---------------------------------------------------------------------
 *
 *   Pure functions. Input is an ISO string; output is a display
 *   string. Timezone handling is Intl's default -- render in the
 *   process's local timezone, which is what a browser-side render
 *   wants.
 *
 *   This module is CLIENT-SAFE. It imports nothing from `next/*`,
 *   nothing from Node, nothing from the API client. Both Server
 *   Components and Client Components can import from here without
 *   pulling the wrong runtime into the bundle.
 */

// -----------------------------------------------------------------------------
// Public formatters
// -----------------------------------------------------------------------------

/**
 * Format an ISO 8601 timestamp as a human-readable date+time string:
 *
 *   "2026-09-24T19:11:00.000Z"  ->  "24 Sep 2026 @ 7:11 PM"
 *
 * Returns an empty string for a malformed input. A bad timestamp
 * degrades silently (renders nothing) rather than crashing a render
 * or leaking "Invalid Date" to the user.
 *
 * Locale rationale: see the file header. The date part uses en-GB,
 * the time part en-US, and the output is joined with " @ ".
 */
export function formatDateTime(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }

  const datePart = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  }).format(date);

  const timePart = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone,
  }).format(date);

  return `${datePart} @ ${timePart}`;
}

/**
 * Format an ISO 8601 timestamp as a date-only string:
 *
 *   "2026-09-24T19:11:00.000Z"  ->  "24 Sep 2026"
 *
 * Returns an empty string for a malformed input, same as
 * `formatDateTime`.
 *
 * Use this where time-of-day adds no decision value -- "Valid until"
 * on a quotation detail page, "Expires on" labels. For any timestamp
 * tied to a user action (submitted, assigned, sent, received),
 * prefer `formatDateTime`.
 */
export function formatDate(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  }).format(date);
}