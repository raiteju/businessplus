/**
 * @businessplus/web -- notification read fetchers
 *
 * Server-Component-safe read fetchers for the notification inbox
 * surface. Parallel to `lib/provider.ts` and `lib/quotation.ts`: this
 * file is the single boundary between the Web app and the
 * authenticated notification endpoints. Components import from here;
 * they never call `authedApiFetch` for `/notifications/*` directly.
 *
 * ---------------------------------------------------------------------
 * THREE READS
 * ---------------------------------------------------------------------
 *
 *   fetchUnreadCount()      GET /notifications/unread-count
 *   fetchNotifications()    GET /notifications
 *   fetchPreferences()      GET /notifications/preferences
 *
 *   The mutation side -- mark-read, update preferences -- lives in
 *   `lib/actions/notification.action.ts`. Reads and writes split the
 *   same way as cart / provider / quotation.
 *
 * ---------------------------------------------------------------------
 * RETURN CONVENTIONS -- SAME AS THE REST OF THE CODEBASE
 * ---------------------------------------------------------------------
 *
 *   Every fetcher returns `T | null`:
 *
 *     null -- the visitor is signed out (401).
 *     T    -- success.
 *
 *   Every other failure -- 500, timeout, malformed envelope -- throws
 *   `ApiError`.
 *
 *   `fetchUnreadCount` returns `0` (not null) when the response shape
 *   is unrecognizable. A bell with a broken count renders "0" -- an
 *   empty badge is correct behavior for a data anomaly; a null badge
 *   would imply the whole notification system is offline.
 *
 * ---------------------------------------------------------------------
 * NO React.cache()
 * ---------------------------------------------------------------------
 *
 *   Notification data is user-scoped and mutates on every read. Same
 *   discipline as `lib/cart.ts` and `lib/provider.ts`. See handoff
 *   Lesson #199.
 */

import type {
  Notification,
  NotificationPreferences,
  Paginated,
} from '@businessplus/shared-types';

import { ApiError, authedApiFetch } from './api';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

const NOTIFICATIONS_PATH = '/notifications';

/**
 * Default page size for the bell dropdown and the full list page.
 * Twenty matches the provider leads list; the dropdown itself only
 * reads the first five.
 */
const DEFAULT_PAGE_SIZE = 20;

// -----------------------------------------------------------------------------
// Query types
// -----------------------------------------------------------------------------

/**
 * Filter and pagination options for `fetchNotifications`.
 *
 * `unreadOnly` narrows to `readAt: null`. The bell dropdown uses it
 * to show only unread items; the full page omits it to show
 * everything the TTL has not yet expired.
 */
export interface FetchNotificationsQuery {
  /** 1-based page number. Defaults to 1. */
  readonly page?: number;

  /** Rows per page. Defaults to `DEFAULT_PAGE_SIZE`. */
  readonly pageSize?: number;

  /** Restrict to unread rows only. */
  readonly unreadOnly?: boolean;
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/**
 * Fetch the caller's unread notification count. Powers the bell badge.
 *
 * Returns `0` -- not `null` -- when the payload shape is
 * unrecognizable. See the file header for the reasoning.
 *
 * Returns `null` when signed out (401). A signed-out user should not
 * see a bell badge, but the header is not rendered on signed-out
 * routes anyway; this is defensive.
 */
export async function fetchUnreadCount(): Promise<number | null> {
  try {
    const payload = await authedApiFetch<unknown>(
      `${NOTIFICATIONS_PATH}/unread-count`,
    );
    if (
      payload === null ||
      typeof payload !== 'object' ||
      typeof (payload as { count?: unknown }).count !== 'number'
    ) {
      return 0;
    }
    return (payload as { count: number }).count;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

/**
 * Fetch a page of the caller's notifications, newest first.
 *
 * Returns `null` when signed out (401) or when the payload shape is
 * unrecognizable. Callers treat null as "render an empty list" -- same
 * posture as the customer dashboard and provider leads list pages.
 */
export async function fetchNotifications(
  query: FetchNotificationsQuery = {},
): Promise<Paginated<Notification> | null> {
  try {
    const payload = await authedApiFetch<unknown>(NOTIFICATIONS_PATH, {
      query: {
        page: query.page ?? 1,
        pageSize: query.pageSize ?? DEFAULT_PAGE_SIZE,
        ...(query.unreadOnly === true ? { unreadOnly: 'true' } : {}),
      },
    });

    if (payload === null || typeof payload !== 'object') {
      return null;
    }

    // Canonical shape: { items, page, pageSize, totalItems, ... }.
    // Defense in depth against an envelope change upstream -- the
    // fallback fields preserve a stable shape for the caller.
    if (
      'items' in payload &&
      Array.isArray((payload as { items: unknown }).items)
    ) {
      const asRecord = payload as Record<string, unknown>;
      const items = asRecord.items as readonly Notification[];
      return {
        items,
        page: typeof asRecord.page === 'number' ? asRecord.page : 1,
        pageSize:
          typeof asRecord.pageSize === 'number'
            ? asRecord.pageSize
            : DEFAULT_PAGE_SIZE,
        totalItems:
          typeof asRecord.totalItems === 'number'
            ? asRecord.totalItems
            : items.length,
        totalPages:
          typeof asRecord.totalPages === 'number' ? asRecord.totalPages : 1,
        hasNextPage:
          typeof asRecord.hasNextPage === 'boolean'
            ? asRecord.hasNextPage
            : false,
        hasPrevPage:
          typeof asRecord.hasPrevPage === 'boolean'
            ? asRecord.hasPrevPage
            : false,
      };
    }

    return null;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

/**
 * Fetch the caller's notification preferences.
 *
 * The API always returns a fully-populated shape -- a user with no
 * stored row receives the synthesized default (every channel on, no
 * overrides). There is no null case for "never customized."
 *
 * Returns `null` when signed out (401).
 *
 * Not consumed by the header today. Kept here because the settings
 * UI (a future slice on `/provider/settings` or `/account/settings`)
 * will read from this file, not from a fresh one.
 */
export async function fetchPreferences(): Promise<NotificationPreferences | null> {
  try {
    const payload = await authedApiFetch<unknown>(
      `${NOTIFICATIONS_PATH}/preferences`,
    );
    if (payload === null || typeof payload !== 'object') {
      return null;
    }
    return payload as NotificationPreferences;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}