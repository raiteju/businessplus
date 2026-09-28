/**
 * @businessplus/api - notification controller (HTTP layer)
 *
 * Thin HTTP adapters over `notification-inbox.service.ts`. Five
 * endpoints, all under `/notifications`:
 *
 *   GET    /api/v1/notifications                -- paginated list
 *   GET    /api/v1/notifications/unread-count   -- bell badge count
 *   POST   /api/v1/notifications/mark-read      -- mark read
 *   GET    /api/v1/notifications/preferences    -- read preferences
 *   PATCH  /api/v1/notifications/preferences    -- update preferences
 *
 * ALL routes authenticated. No `authorize(...)` gate -- every
 * signed-in role (customer, provider, admin) has an inbox and can
 * hold preferences. Per-role restrictions, if they ever become
 * necessary, would live inside the service, not at the route.
 *
 * ---------------------------------------------------------------------
 * WHY THESE LIVE IN modules/notification/ AND NOT modules/user/
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as the provider lead surface living in
 *   modules/matching: the URL describes WHAT, the module describes
 *   WHO OWNS IT. Notifications are a cross-cutting per-recipient
 *   concern; no single domain "owns" them. The notification module
 *   owns both the dispatcher (worker-side) and this inbox surface
 *   (HTTP-side) because both read from the same collections.
 *
 * ---------------------------------------------------------------------
 * QUERY PARSING -- INLINE, NOT MIDDLEWARE
 * ---------------------------------------------------------------------
 *
 *   The list endpoint accepts `page`, `pageSize`, and `unreadOnly` as
 *   query strings. Same inline-parse posture as the matching and
 *   quotation controllers: trivial fields, explicit defaults,
 *   invalid values fall back to the default rather than 400-ing.
 *
 * ---------------------------------------------------------------------
 * ROUTE ORDERING -- STATIC ONLY, NO PARAM
 * ---------------------------------------------------------------------
 *
 *   All five paths are static. No `:id` route, so Express ordering
 *   between them is decorative -- any order works. `/unread-count`
 *   and `/preferences` are declared before `/` for readability only.
 *
 *   If a future phase adds `GET /:id`, it MUST be declared LAST so it
 *   does not shadow `/unread-count` and `/preferences`.
 *
 * ---------------------------------------------------------------------
 * RESPONSE ENVELOPE
 * ---------------------------------------------------------------------
 *
 *   Per `@businessplus/shared-types/api.ts`, resources sit directly
 *   inside `ApiSuccessResponse.data` -- no extra wrapping. The list
 *   handler returns `Paginated<Notification>`; the count handler
 *   returns `{ count: number }`; preferences handlers return
 *   `NotificationPreferences`; mark-read returns `MarkReadResult`.
 *
 *   No `sendCreated` -- none of these endpoints creates a resource
 *   (the worker's dispatcher does, via the repository, not via HTTP).
 */

import { z } from 'zod';

import { normalizePagination } from '@businessplus/shared-config';

import { asyncHandler } from '../../shared/core/asyncHandler';
import { sendSuccess } from '../../shared/core/ApiResponse';
import { requireAuth } from '../../shared/middleware/authenticate';

import * as inbox from './notification-inbox.service';

import type { RequestHandler } from 'express';
import type {
  MarkNotificationsReadInput,
  NotificationType,
  UpdateNotificationPreferencesInput,
} from '@businessplus/shared-types';

// -----------------------------------------------------------------------------
// Runtime union mirrors
//
// Declared locally (not imported from shared-types) to match the
// DURATION_UNITS pattern -- runtime value exports from shared-types
// do not resolve under the API workspace's tsx/ESM setup (Lesson
// #230). Each array is guarded with `as const satisfies` so drift
// from the shared type is a compile error.
// -----------------------------------------------------------------------------

const NOTIFICATION_TYPES_LOCAL = [
  'lead_assigned',
  'lead_expiring_soon',
  'lead_digest',
  'quotation_submitted',
  'quotation_viewed',
  'quotation_accepted',
  'quotation_rejected',
  'quotation_withdrawn',
  'job_completed',
  'review_published',
  'review_reply_posted',
  'subscription_expiring_soon',
  'subscription_expired',
  'credits_low',
  'account_verified',
  'password_changed',
  'moderation_action_applied',
  'welcome',
] as const satisfies readonly NotificationType[];

// -----------------------------------------------------------------------------
// Schemas
// -----------------------------------------------------------------------------

/**
 * `GET /notifications` query.
 *
 * `unreadOnly` arrives as a string on the wire ("true" or "false") or
 * as undefined. Coerce via a narrow literal enum so "yes" / "1" /
 * "TRUE" all reject to the default (false) rather than being
 * interpreted loosely. The browser sends "true" / "false" from a URL
 * search-param writer, so the strict enum is sufficient.
 */
export const listNotificationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).optional(),
  unreadOnly: z.enum(['true', 'false']).optional(),
});

export type ListNotificationsQuery = z.infer<
  typeof listNotificationsQuerySchema
>;

/**
 * `POST /notifications/mark-read` body.
 *
 * `ids` is optional. Omitted or empty means "mark all unread as
 * read" -- see the wire contract's MarkNotificationsReadInput
 * docstring. Each id is validated as a 24-char ObjectId; a malformed
 * id yields a 422 at the wire boundary rather than a silent no-op in
 * the repository.
 *
 * `.max(500)` bounds the request size -- the UI never sends more than
 * one page worth of ids, and 500 is comfortably above the default
 * page size of 20. Protects against an unbounded array in a
 * compromised client.
 */
export const markReadBodySchema = z.object({
  ids: z
    .array(z.string().trim().regex(/^[a-fA-F0-9]{24}$/))
    .max(500)
    .optional(),
});

export type MarkReadBody = z.infer<typeof markReadBodySchema>;

/**
 * One per-type override value. Both fields optional -- a user can
 * flip just `email` while leaving `push` untouched. `.strict()`
 * rejects unknown keys so a client sending `{ email: true, sms:
 * false }` gets a clear 422 rather than a silent partial write.
 *
 * Empty object (`{}`) is valid and semantically distinct: it means
 * "clear this override" -- the service translates it to a
 * `perTypeClear` entry.
 */
const perTypeOverrideSchema = z
  .object({
    email: z.boolean().optional(),
    push: z.boolean().optional(),
  })
  .strict();

/**
 * `PATCH /notifications/preferences` body.
 *
 * Every field optional -- this is a partial update. Fields left
 * `undefined` are not written by the repository.
 *
 * `perType` is a sparse map. The Zod record key type is `string`
 * rather than the enum because Zod's `z.record(z.enum(...), ...)`
 * would require EVERY key in the enum to be present (records are
 * total over their key type). We accept string keys and refine that
 * each one is a `NotificationType`. Same pattern as the model's
 * `validatePerType` -- the model is the second gate.
 */
export const updatePreferencesBodySchema = z
  .object({
    emailEnabled: z.boolean().optional(),
    inappEnabled: z.boolean().optional(),
    pushEnabled: z.boolean().optional(),
    perType: z
      .record(z.string(), perTypeOverrideSchema)
      .refine(
        (map) =>
          Object.keys(map).every((k) =>
            (NOTIFICATION_TYPES_LOCAL as readonly string[]).includes(k),
          ),
        {
          message: `perType keys must be one of: ${NOTIFICATION_TYPES_LOCAL.join(', ')}`,
        },
      )
      .optional(),
  })
  .strict();

export type UpdatePreferencesBody = z.infer<
  typeof updatePreferencesBodySchema
>;

// -----------------------------------------------------------------------------
// Localized readers
// -----------------------------------------------------------------------------

function readListQuery(req: {
  query: unknown;
}): ListNotificationsQuery {
  return req.query as ListNotificationsQuery;
}

function readMarkReadBody(req: { body: unknown }): MarkReadBody {
  return (req.body ?? {}) as MarkReadBody;
}

function readUpdatePreferencesBody(req: {
  body: unknown;
}): UpdatePreferencesBody {
  return req.body as UpdatePreferencesBody;
}

// -----------------------------------------------------------------------------
// Handlers
// -----------------------------------------------------------------------------

/**
 * `GET /api/v1/notifications`
 *
 * Authenticated. Returns a page of the caller's notifications,
 * newest first. Query params:
 *
 *   - page        -- default 1
 *   - pageSize    -- default 20, max 100
 *   - unreadOnly  -- "true" | "false", default false
 *
 * A malformed `page` or `pageSize` falls back to the default rather
 * than 400-ing -- same posture as every other list endpoint.
 */
export const listNotifications: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const query = readListQuery(req);
    const paging = normalizePagination(query);
    const unreadOnly = query.unreadOnly === 'true';

    const page = await inbox.listNotificationsForUser(userId, {
      page: paging.page,
      pageSize: paging.pageSize,
      unreadOnly,
    });

    sendSuccess(res, page, 'Notifications fetched');
  },
);

/**
 * `GET /api/v1/notifications/unread-count`
 *
 * Authenticated. Returns `{ count: number }` -- the number of the
 * caller's unread notifications. Powers the bell badge. Cheap: a
 * single countDocuments on the user_read_state index.
 */
export const getUnreadCount: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const count = await inbox.getUnreadCount(userId);
    sendSuccess(res, { count }, 'Unread count fetched');
  },
);

/**
 * `POST /api/v1/notifications/mark-read`
 *
 * Authenticated. Marks notifications as read.
 *
 * Body: `{ ids?: string[] }`. Present and non-empty -- mark those
 * rows. Absent or empty -- mark every unread row for the caller.
 *
 * Returns `{ modified: number, unreadRemaining: number }` so the
 * bell can update its badge without a follow-up GET.
 *
 * Idempotent: a second call with the same input modifies zero rows
 * and returns the current unread count.
 */
export const markNotificationsRead: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const body = readMarkReadBody(req);

    const input: MarkNotificationsReadInput = body;

    const result = await inbox.markReadForUser(userId, input);
    sendSuccess(res, result, 'Notifications marked as read');
  },
);

/**
 * `GET /api/v1/notifications/preferences`
 *
 * Authenticated. Returns the caller's preferences. A user with no
 * stored row gets the synthesized default shape (every channel on,
 * no overrides) -- the wire contract has no null variant.
 */
export const getPreferences: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const prefs = await inbox.getPreferences(userId);
    sendSuccess(res, prefs, 'Preferences fetched');
  },
);

/**
 * `PATCH /api/v1/notifications/preferences`
 *
 * Authenticated. Partial update. Fields left `undefined` are not
 * written.
 *
 * `perType` semantics: a key with an empty object value clears the
 * override (back to inheriting the channel-level toggle); a key with
 * a populated value sets it. See `notification-inbox.service.ts`
 * `updatePreferences` for the translation.
 *
 * Returns the post-write preferences -- the caller does not need a
 * follow-up GET.
 */
export const updatePreferences: RequestHandler = asyncHandler(
  async (req, res) => {
    const { userId } = requireAuth(req);
    const body = readUpdatePreferencesBody(req);

    const input: UpdateNotificationPreferencesInput = body;

    const prefs = await inbox.updatePreferences(userId, input);
    sendSuccess(res, prefs, 'Preferences updated');
  },
);