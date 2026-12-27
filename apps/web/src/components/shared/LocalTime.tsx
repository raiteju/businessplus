'use client';

/**
 * LocalTime -- shows a timestamp in the VISITOR'S own timezone.
 *
 * WHY THIS EXISTS
 *   Server components run on Vercel, whose clock is UTC, so a date
 *   formatted on the server is 4 hours off for a visitor in Dubai.
 *   This component formats in the browser instead.
 *
 * HYDRATION
 *   `useSyncExternalStore` returns 'UTC' during the server render
 *   and during hydration (so the HTML matches and React does not
 *   warn), then re-renders straight away with the browser's real
 *   timezone. The UTC text is never painted as final.
 *
 * DATE-ONLY VALUES
 *   Do not use this for calendar dates the user picked (a proposed
 *   start date, a "valid until" day). Those are stored as midnight
 *   UTC and would shift a day in some timezones.
 *
 * FORMATS
 *   'datetime' (default) -> lib/format formatDateTime  "27 Dec 2026 @ 10:01 PM"
 *   'date'               -> lib/format formatDate      "27 Dec 2026"
 *   'admin'              -> lib/format-time formatDateTime
 *   `options` (+ optional `locale`) for a page-specific style.
 *   Only plain objects cross the server -> client boundary, so a
 *   server page passes options, never a formatter function.
 */

import { useSyncExternalStore } from 'react';

import { formatDate, formatDateTime } from '../../lib/format';
import { formatDateTime as formatAdminDateTime } from '../../lib/format-time';

export type LocalTimeFormat = 'datetime' | 'date' | 'admin';

interface LocalTimeProps {
  readonly iso: string | null | undefined;
  readonly format?: LocalTimeFormat;
  readonly locale?: string;
  readonly options?: Intl.DateTimeFormatOptions;
  /** Shown when `iso` is missing or invalid. */
  readonly fallback?: string;
}

// The timezone never changes while a page is open, so there is
// nothing to subscribe to.
function subscribe(): () => void {
  return () => {};
}

function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

function serverTimeZone(): string {
  return 'UTC';
}

export function LocalTime({
  iso,
  format = 'datetime',
  locale,
  options,
  fallback = '',
}: LocalTimeProps) {
  const timeZone = useSyncExternalStore(
    subscribe,
    browserTimeZone,
    serverTimeZone,
  );

  if (iso === null || iso === undefined || iso === '') {
    return <>{fallback}</>;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return <>{fallback}</>;
  }

  let text: string;
  if (options !== undefined) {
    text = new Intl.DateTimeFormat(locale ?? 'en-US', {
      ...options,
      timeZone,
    }).format(date);
  } else if (format === 'date') {
    text = formatDate(iso, timeZone);
  } else if (format === 'admin') {
    text = formatAdminDateTime(iso, timeZone);
  } else {
    text = formatDateTime(iso, timeZone);
  }

  return <time dateTime={iso}>{text}</time>;
}
