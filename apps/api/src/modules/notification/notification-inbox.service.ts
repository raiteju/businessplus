/**
 * @businessplus/api - notification inbox service
 *
 * HTTP-facing operations on the notification inbox and the recipient's
 * preferences. Pairs with `notification.service.ts`, which is the
 * worker-side dispatcher (dispatch, templates, SMTP). Two services,
 * two callers, no shared imports beyond the repositories:
 *
 *   notification.service.ts       <- consumed by the worker
 *   notification-inbox.service.ts <- consumed by the HTTP controller
 *
 * ---------------------------------------------------------------------
 * SCOPE
 * ---------------------------------------------------------------------
 *
 *   Five public operations:
 *
 *     listNotificationsForUser(userId, input)  -> Paginated<Notification>
 *     getUnreadCount(userId)                   -> number
 *     markReadForUser(userId, input)           -> MarkReadResult
 *     getPreferences(userId)                   -> NotificationPreferences
 *     updatePreferences(userId, input)         -> NotificationPreferences
 *
 *   All five take a `userId` derived from the caller's JWT. The
 *   ownership boundary lives in the repository (every filter matches
 *   on userId); this service never re-checks.
 *
 * ---------------------------------------------------------------------
 * WIRE MAPPING
 * ---------------------------------------------------------------------
 *
 *   Every function returns a wire-format object from
 *   `@businessplus/shared-types`, never a lean Mongoose document. The
 *   `toNotificationView` and `toPreferencesView` helpers are the only
 *   mapping sites - same discipline as `quotation.service.ts`'s
 *   `toQuotationView`.
 *
 * ---------------------------------------------------------------------
 * PREFERENCES - "NO ROW" MEANS "ALL DEFAULTS ON"
 * ---------------------------------------------------------------------
 *
 *   A user who has never opened the settings panel has no
 *   preferences row. `toPreferencesView` synthesizes the default
 *   shape (every channel enabled, no overrides) rather than
 *   returning null - the wire contract has no null variant, and
 *   every caller wants the effective values, not the storage state.
 *
 * ---------------------------------------------------------------------
 * PREFERENCES - WIRE INPUT TO REPOSITORY PATCH
 * ---------------------------------------------------------------------
 *
 *   The wire contract's `UpdateNotificationPreferencesInput.perType`
 *   is a sparse map of overrides - values carry `{ email?, push? }`.
 *   An empty-object value (`{}`) means "clear this override" (the
 *   model's own validator allows it). The repository's patch shape
 *   exposes `perTypeSet` and `perTypeClear` as separate dimensions.
 *
 *   `updatePreferences` translates:
 *
 *     perType: { lead_assigned: { email: false } }  -> perTypeSet
 *     perType: { lead_assigned: {} }                -> perTypeClear
 *
 *   A key whose value is `undefined` is ignored entirely - the wire
 *   contract's `Partial` allows it, and the user's intent is
 *   "leave whatever was there."
 *
 * ---------------------------------------------------------------------
 * PAGINATION
 * ---------------------------------------------------------------------
 *
 *   Normalization is the CONTROLLER's job - the route layer runs the
 *   query params through `normalizePagination` before this service
 *   sees them. Same discipline as `matching.service.ts`'s provider
 *   lead operations.
 */

import {
  countUnreadForUser,
  findNotificationsForUser,
  markAllRead,
  markRead,
} from './notification.repository';
import {
  findPreferencesForUser,
  upsertPreferences,
} from './notification-preferences.repository';

import type {
  MarkNotificationsReadInput,
  Notification,
  NotificationPreferences,
  NotificationType,
  Paginated,
  UpdateNotificationPreferencesInput,
} from '@businessplus/shared-types';
import type { LeanNotification } from './notification.repository';
import type { LeanNotificationPreferences } from './notification-preferences.repository';

// -----------------------------------------------------------------------------
// Public input / output types
// -----------------------------------------------------------------------------

/**
 * Input to `listNotificationsForUser`. Pagination is normalized by
 * the caller (controller) before reaching this service.
 */
export interface ListNotificationsInput {
  readonly page: number;
  readonly pageSize: number;
  readonly unreadOnly: boolean;
}

/**
 * Result of `markReadForUser`. `modified` is the count of documents
 * that changed state (idempotent - a second call returns 0).
 * `unreadRemaining` is the post-operation unread count, so the bell
 * can update its badge without a follow-up fetch.
 */
export interface MarkReadResult {
  readonly modified: number;
  readonly unreadRemaining: number;
}

// -----------------------------------------------------------------------------
// Wire mappers
// -----------------------------------------------------------------------------

/**
 * Map a lean notification document to the wire contract. Single
 * mapping site - no field renaming happens anywhere else in the
 * pipeline.
 */
function toNotificationView(n: LeanNotification): Notification {
  return {
    id: n._id.toString(),
    userId: n.userId.toString(),
    type: n.type,
    title: n.title,
    body: n.body,
    deepLink: n.deepLink,
    data: n.data,
    channelsSent: n.channelsSent,
    readAt: n.readAt !== null ? n.readAt.toISOString() : null,
    createdAt: n.createdAt.toISOString(),
  };
}

/**
 * Map the stored `perType` map to the wire shape. The model's
 * validator guarantees every key is a `NotificationType` and every
 * value has only `email` / `push` booleans - so the cast is
 * structurally sound. The wire contract's stricter key type
 * (`NotificationType` instead of `string`) is preserved by the cast,
 * not by a runtime filter.
 */
function toPerTypeWire(
  stored: Readonly<
    Record<string, { readonly email?: boolean; readonly push?: boolean }>
  >,
): NotificationPreferences['perType'] {
  return stored as NotificationPreferences['perType'];
}

/**
 * Map a preferences document (or null) to the wire contract.
 *
 * `null` - the user has no row - is synthesized into the default
 * shape: every channel enabled, no overrides. The wire contract has
 * no null variant, and every UI wants the effective values.
 *
 * `updatedAt` for the synthesized case is the empty string - there is
 * no meaningful timestamp. Callers that need "when was this last
 * changed?" should check the boolean values (`true` / `true` / `true`
 * / `{}` = never customized).
 */
function toPreferencesView(
  prefs: LeanNotificationPreferences | null,
  userId: string,
): NotificationPreferences {
  if (prefs === null) {
    return {
      userId,
      inappEnabled: true,
      emailEnabled: true,
      pushEnabled: true,
      perType: {},
      updatedAt: '',
    };
  }
  return {
    userId: prefs.userId.toString(),
    inappEnabled: prefs.inappEnabled,
    emailEnabled: prefs.emailEnabled,
    pushEnabled: prefs.pushEnabled,
    perType: toPerTypeWire(prefs.perType),
    updatedAt: prefs.updatedAt.toISOString(),
  };
}

// -----------------------------------------------------------------------------
// Public operations
// -----------------------------------------------------------------------------

/**
 * Paginated list of the caller's notifications, newest first.
 *
 * `unreadOnly` narrows to `readAt: null` - the bell dropdown's default
 * view. When false, returns everything the TTL has not yet expired -
 * the full `/notifications` page.
 *
 * A malformed `userId` cannot reach this function in practice (the
 * JWT is always valid), but the repository absorbs the case and this
 * function surfaces it as an empty page rather than a crash - same
 * posture as `listProviderQuotations`.
 */
export async function listNotificationsForUser(
  userId: string,
  input: ListNotificationsInput,
): Promise<Paginated<Notification>> {
  const result = await findNotificationsForUser(userId, {
    page: input.page,
    pageSize: input.pageSize,
    ...(input.unreadOnly ? { unreadOnly: true } : {}),
  });

  const totalPages = Math.max(
    1,
    Math.ceil(result.totalItems / input.pageSize),
  );

  return {
    items: result.items.map(toNotificationView),
    page: input.page,
    pageSize: input.pageSize,
    totalItems: result.totalItems,
    totalPages,
    hasNextPage: input.page < totalPages,
    hasPrevPage: input.page > 1,
  };
}

/**
 * The number of unread notifications for the caller. Powers the bell
 * badge. Counts only `readAt: null` rows.
 */
export async function getUnreadCount(userId: string): Promise<number> {
  return countUnreadForUser(userId);
}

/**
 * Mark notifications as read.
 *
 * - `input.ids` present and non-empty: mark those specific rows.
 * - `input.ids` absent, empty, or all-invalid: mark every unread row
 *   for the caller. This matches the wire contract's
 *   `MarkNotificationsReadInput` docstring: "If empty or omitted, all
 *   unread notifications are marked read."
 *
 * Returns the count of rows actually modified plus the caller's
 * post-operation unread count. Idempotent: a second call with the
 * same input returns `{ modified: 0, unreadRemaining: N }` where N
 * is whatever remains after any concurrent writes.
 */
export async function markReadForUser(
  userId: string,
  input: MarkNotificationsReadInput,
): Promise<MarkReadResult> {
  let modified: number;
  if (input.ids !== undefined && input.ids.length > 0) {
    modified = await markRead(input.ids, userId);
  } else {
    modified = await markAllRead(userId);
  }
  const unreadRemaining = await countUnreadForUser(userId);
  return { modified, unreadRemaining };
}

/**
 * Read the caller's notification preferences. Synthesizes the default
 * shape when no row exists - see `toPreferencesView`.
 */
export async function getPreferences(
  userId: string,
): Promise<NotificationPreferences> {
  const prefs = await findPreferencesForUser(userId);
  return toPreferencesView(prefs, userId);
}

/**
 * Update the caller's notification preferences.
 *
 * Translates the wire `perType` map into the repository's
 * `perTypeSet` / `perTypeClear` patch shape:
 *
 *   - A key whose value has at least one field -> `perTypeSet`
 *   - A key whose value is `{}`                -> `perTypeClear`
 *   - A key whose value is `undefined`         -> ignored
 *
 * Channel-level toggles (`emailEnabled`, etc.) pass through directly.
 * Fields left `undefined` on the input are not written - they keep
 * whatever value the row already had.
 *
 * Returns the post-write state. When the row did not previously exist
 * and the patch is empty, `upsertPreferences` returns null and this
 * function synthesizes the default view - consistent with
 * `getPreferences`.
 */
export async function updatePreferences(
  userId: string,
  input: UpdateNotificationPreferencesInput,
): Promise<NotificationPreferences> {
  const perTypeSet: Partial<
    Record<
      NotificationType,
      { readonly email?: boolean; readonly push?: boolean }
    >
  > = {};
  const perTypeClear: NotificationType[] = [];

  if (input.perType !== undefined) {
    for (const rawKey of Object.keys(input.perType)) {
      const key = rawKey as NotificationType;
      const override = input.perType[key];
      if (override === undefined) {
        continue;
      }
      if (Object.keys(override).length === 0) {
        perTypeClear.push(key);
      } else {
        perTypeSet[key] = override;
      }
    }
  }

  const updated = await upsertPreferences(userId, {
    ...(input.emailEnabled !== undefined
      ? { emailEnabled: input.emailEnabled }
      : {}),
    ...(input.inappEnabled !== undefined
      ? { inappEnabled: input.inappEnabled }
      : {}),
    ...(input.pushEnabled !== undefined
      ? { pushEnabled: input.pushEnabled }
      : {}),
    ...(Object.keys(perTypeSet).length > 0 ? { perTypeSet } : {}),
    ...(perTypeClear.length > 0 ? { perTypeClear } : {}),
  });

  return toPreferencesView(updated, userId);
}