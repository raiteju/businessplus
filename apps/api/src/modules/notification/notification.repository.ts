/**
 * @businessplus/api - notification repository (data access)
 *
 * Pure data access for the `notifications` collection - the in-app
 * record the Web bell reads. Separate from
 * `notification-preferences.repository.ts`, which handles the
 * `notification_preferences` collection. Two collections, two files.
 *
 * ---------------------------------------------------------------------
 * SCOPE
 * ---------------------------------------------------------------------
 *
 *   One write (`insertNotification`) and four reads / read-mutations:
 *
 *     insertNotification          -- worker dispatcher writes a row
 *     findNotificationsForUser    -- paginated list, newest first
 *     countUnreadForUser          -- bell badge count
 *     markRead                    -- mark specific ids as read
 *     markAllRead                 -- mark all unread for the user
 *
 *   Ownership enforcement: every read filters on `userId`. A caller
 *   cannot observe, count, or mutate another user's notifications
 *   even if they supply arbitrary `_id` values. The `userId` filter
 *   IS the authorization boundary; the service layer does not
 *   re-check ownership.
 *
 * ---------------------------------------------------------------------
 * WRITE CONTEXT -- WHO CALLS THIS
 * ---------------------------------------------------------------------
 *
 *   Only `notification.service.ts` calls `insertNotification`, and
 *   only from its `dispatch()` function after an SMTP send (or
 *   console fallback). The service is the single writer. No HTTP
 *   handler inserts directly - a route that let a client craft a
 *   notification would be a forgery vector.
 *
 *   Reads and read-mutations are called by the controller's handlers
 *   (via the service), always with a `userId` derived from the JWT.
 *   The repository has no opinion about who the caller is.
 *
 * ---------------------------------------------------------------------
 * IDEMPOTENCY
 * ---------------------------------------------------------------------
 *
 *   `insertNotification` is NOT idempotent. A retried dispatch
 *   creates a second row. The caller (`notification.service.ts`) runs
 *   inside a BullMQ job whose producer assigns an `idempotencyKey`,
 *   so a duplicate enqueue does not produce duplicate work in the
 *   first place. If a retry IS needed at the service level, the
 *   service is responsible for guarding it - not this repository.
 *
 *   `markRead` and `markAllRead` ARE idempotent. They only match
 *   rows where `readAt: null`; a second call matches zero documents
 *   and returns 0. Re-running is safe and cheap.
 *
 * ---------------------------------------------------------------------
 * RETURN SHAPES
 * ---------------------------------------------------------------------
 *
 *   Reads return `LeanNotification` - the Mongoose schema interface,
 *   unmodified. The service maps to the wire `Notification` contract
 *   via a `toNotificationView` helper (same pattern as
 *   `quotation.service.ts`'s `toQuotationView`). The repository does
 *   no field renaming or stringification.
 *
 *   Mutations return a `modifiedCount` number for observability. A
 *   zero means "nothing matched" - typically because the target was
 *   already read, or the id does not belong to the caller.
 *
 * ESM import note:
 *   `Types` is imported as a value because this file constructs
 *   ObjectIds at runtime. See Lesson #16.
 */

import { Types } from 'mongoose';

import { Notification } from '../../shared/models/Notification.model';

import type {
  NotificationChannel,
  NotificationType,
} from '@businessplus/shared-types';
import type { NotificationSchema } from '../../shared/models/Notification.model';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

/**
 * The lean document shape returned by every read in this file.
 * Derived from the Mongoose document interface - the model is the
 * single source of truth for the shape.
 */
export type LeanNotification = NotificationSchema;

/**
 * Everything needed to insert a notification record. All fields are
 * required because the dispatcher always has them at the moment of
 * dispatch: the resolver produced the title and body, the template
 * produced the deepLink, and the enqueue payload carries the type and
 * recipient.
 *
 * `channelsSent` is an array rather than a single value because a
 * dispatch can (and often does) fan out to more than one channel in
 * a single call - email + in-app is the common case today.
 */
export interface InsertNotificationInput {
  readonly userId: string;
  readonly type: NotificationType;
  readonly title: string;
  readonly body: string;
  readonly deepLink: string | null;
  readonly data: Record<string, unknown>;
  readonly channelsSent: readonly NotificationChannel[];
}

/**
 * Options for `findNotificationsForUser`. Pagination is normalized
 * by the caller (controller) before reaching this layer - this
 * function does not apply defaults.
 *
 * `unreadOnly` is optional. The bell dropdown uses it to show only
 * unread items; the full `/notifications` page omits it to show
 * everything.
 */
export interface ListNotificationsOptions {
  readonly page: number;
  readonly pageSize: number;
  readonly unreadOnly?: boolean;
}

export interface ListNotificationsResult {
  readonly items: readonly LeanNotification[];
  readonly totalItems: number;
}

// -----------------------------------------------------------------------------
// Writes
// -----------------------------------------------------------------------------

/**
 * Insert one notification row. Called by the worker dispatcher after
 * a successful (or console-fallback) email send.
 *
 * The `data` field defaults to `{}` at the model layer, but this
 * function requires the caller to supply it explicitly. Rationale:
 * the dispatcher always has structured metadata available (the
 * resolver read the domain object), and forcing the caller to pass it
 * - even as `{}` - makes the "no metadata" case a deliberate
 * decision rather than an oversight.
 *
 * `channelsSent` is coerced from a readonly array to a mutable one
 * because Mongoose's array setter expects a mutable `unknown[]`.
 * Same pattern as `insertQuotation` in `quotation.repository.ts`.
 *
 * Throws on Mongoose validation failure - the caller is a worker job
 * with retry semantics, and a validation error is a producer bug
 * (a template produced an over-long title, an unknown NotificationType
 * was dispatched). Failing loudly beats writing a malformed row.
 */
export async function insertNotification(
  input: InsertNotificationInput,
): Promise<LeanNotification> {
  const [doc] = await Notification.create([
    {
      userId: new Types.ObjectId(input.userId),
      type: input.type,
      title: input.title,
      body: input.body,
      deepLink: input.deepLink,
      data: input.data,
      channelsSent: [...input.channelsSent],
      readAt: null,
    },
  ]);

  if (!doc) {
    // Defensive: Mongoose's `create([...])` returns an array; the
    // single-element form always has index 0. A missing doc here is a
    // database-integrity anomaly worth failing loudly on. Same
    // posture as `insertQuotation`.
    throw new Error(
      'insertNotification: Mongoose returned no document after insert.',
    );
  }

  return doc.toObject() as LeanNotification;
}

/**
 * Mark specific notifications as read. The `userId` filter IS the
 * ownership check - a caller cannot mark another user's notification
 * as read by supplying its `_id`, because the query also matches on
 * `userId`.
 *
 * The `readAt: null` filter makes this idempotent: already-read rows
 * are not touched, and the second call returns 0.
 *
 * Invalid ObjectIds in `ids` are silently dropped - a malformed id
 * cannot match a stored row, so filtering them out produces the same
 * result as a query that ignores them. The alternative (throwing)
 * would make a single bad id in a batch fail the whole request.
 *
 * Returns the number of documents actually modified. Callers should
 * not special-case zero - it is a valid outcome (all ids already
 * read, or none of them belonged to the caller).
 */
export async function markRead(
  ids: readonly string[],
  userId: string,
): Promise<number> {
  if (ids.length === 0) {
    return 0;
  }
  if (!Types.ObjectId.isValid(userId)) {
    return 0;
  }

  const validObjectIds = ids
    .filter((id) => Types.ObjectId.isValid(id))
    .map((id) => new Types.ObjectId(id));

  if (validObjectIds.length === 0) {
    return 0;
  }

  const result = await Notification.updateMany(
    {
      _id: { $in: validObjectIds },
      userId: new Types.ObjectId(userId),
      readAt: null,
    },
    {
      $set: { readAt: new Date() },
    },
  ).exec();

  return result.modifiedCount;
}

/**
 * Mark every unread notification for a user as read. Used by the
 * "mark all read" affordance in the bell dropdown.
 *
 * Idempotent - a second call matches zero documents (all rows have
 * `readAt` set) and returns 0. No error state.
 *
 * Returns the number of documents actually modified.
 */
export async function markAllRead(userId: string): Promise<number> {
  if (!Types.ObjectId.isValid(userId)) {
    return 0;
  }

  const result = await Notification.updateMany(
    {
      userId: new Types.ObjectId(userId),
      readAt: null,
    },
    {
      $set: { readAt: new Date() },
    },
  ).exec();

  return result.modifiedCount;
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/**
 * Count unread notifications for a user. Powers the bell badge.
 *
 * Uses the `user_read_state` index (userId + readAt). A count on a
 * partial match against `readAt: null` walks the index range for that
 * user and counts entries - fast even for users with many rows,
 * because the TTL keeps the collection bounded.
 *
 * Returns 0 for an invalid `userId` - same defensive posture as the
 * preferences repository. A malformed id cannot match any row.
 */
export async function countUnreadForUser(userId: string): Promise<number> {
  if (!Types.ObjectId.isValid(userId)) {
    return 0;
  }
  return Notification.countDocuments({
    userId: new Types.ObjectId(userId),
    readAt: null,
  }).exec();
}

/**
 * Paginated list of a user's notifications, newest first.
 *
 * When `unreadOnly` is true, filters to `readAt: null` - the bell
 * dropdown's default view. When false or omitted, returns every row
 * the TTL has not yet expired - the full `/notifications` page.
 *
 * Uses the `user_recent` index (userId + createdAt desc) for the
 * unfiltered case and `user_read_state` for the filtered case. Both
 * are covered by existing indexes; Mongo's planner picks.
 */
export async function findNotificationsForUser(
  userId: string,
  options: ListNotificationsOptions,
): Promise<ListNotificationsResult> {
  if (!Types.ObjectId.isValid(userId)) {
    return { items: [], totalItems: 0 };
  }

  const filter: Record<string, unknown> = {
    userId: new Types.ObjectId(userId),
  };
  if (options.unreadOnly === true) {
    filter.readAt = null;
  }

  const skip = (options.page - 1) * options.pageSize;

  const [items, totalItems] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(options.pageSize)
      .lean<LeanNotification[]>()
      .exec(),
    Notification.countDocuments(filter).exec(),
  ]);

  return { items, totalItems };
}