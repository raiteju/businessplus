/**
 * @businessplus/api - notification routes
 *
 * Express router for the notification inbox surface. Mounted by
 * `routes/index.ts` at `/notifications`, so the final URLs are:
 *
 *   GET    /api/v1/notifications                 (paginated list)
 *   GET    /api/v1/notifications/unread-count    (bell badge)
 *   POST   /api/v1/notifications/mark-read       (mark read)
 *   GET    /api/v1/notifications/preferences     (read preferences)
 *   PATCH  /api/v1/notifications/preferences     (update preferences)
 *
 * ---------------------------------------------------------------------
 * AUTH POSTURE -- AUTHENTICATED, NO ROLE GATE
 * ---------------------------------------------------------------------
 *
 *   Every route mounts `authenticate` but no `authorize(...)`. Every
 *   signed-in role has an inbox and can hold preferences. A role gate
 *   here would be wrong: the notification system is a per-recipient
 *   concern, not a provider or customer one.
 *
 *   A signed-out visitor receives 401 from `authenticate` before any
 *   handler runs. No route is public.
 *
 * ---------------------------------------------------------------------
 * MIDDLEWARE ORDER (per route)
 * ---------------------------------------------------------------------
 *
 *   authenticate -> validateX(schema) -> handler
 *
 *   `authenticate` runs FIRST so an unauthenticated request is
 *   rejected with 401 BEFORE we spend CPU parsing the query or body.
 *   Reject cheap, reject early -- same discipline as every other
 *   feature router.
 *
 * ---------------------------------------------------------------------
 * ROUTE ORDERING -- STATIC ONLY
 * ---------------------------------------------------------------------
 *
 *   All five paths are static. No `:id` param. Ordering between them
 *   is decorative; any order works. `/unread-count` and
 *   `/preferences` are declared before the collection root for
 *   readability.
 *
 *   A future `GET /:id` MUST be declared AFTER every static path, or
 *   Express will route `/unread-count` and `/preferences` into the
 *   param handler and `validateParams` will 422 them as invalid
 *   ObjectIds. Same rule as every other router in the codebase.
 *
 * ---------------------------------------------------------------------
 * VALIDATORS
 * ---------------------------------------------------------------------
 *
 *   The schemas are exported by `notification.controller.ts`, not
 *   declared here. Same convention as `matching.routes.ts` and
 *   `quotation.routes.ts` -- the controller owns what shape its
 *   handlers consume; the router wires them into the middleware
 *   chain.
 *
 *     listNotificationsQuerySchema   -> validateQuery (list route)
 *     markReadBodySchema             -> validateBody  (mark-read)
 *     updatePreferencesBodySchema    -> validateBody  (PATCH prefs)
 *
 *   `GET /unread-count` and `GET /preferences` have no body or query
 *   validators -- they read nothing from the request beyond the JWT.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import {
  validateBody,
  validateQuery,
} from '../../shared/middleware/validate';

import * as notificationController from './notification.controller';
import {
  listNotificationsQuerySchema,
  markReadBodySchema,
  updatePreferencesBodySchema,
} from './notification.controller';

// -----------------------------------------------------------------------------
// Router
// -----------------------------------------------------------------------------

export const notificationRouter = Router();

// -- Static: unread count ----------------------------------------------------
//
// GET /unread-count -- cheap count of unread rows for the caller.
// Declared before the collection root for readability. See "ROUTE
// ORDERING -- STATIC ONLY" in the file header.

notificationRouter.get(
  '/unread-count',
  authenticate,
  notificationController.getUnreadCount,
);

// -- Static: preferences -----------------------------------------------------
//
// GET /preferences -- read the caller's notification preferences.
// Returns the default shape when no row exists.

notificationRouter.get(
  '/preferences',
  authenticate,
  notificationController.getPreferences,
);

// -- Static: preferences (partial update) ------------------------------------
//
// PATCH /preferences -- partial update. Fields left undefined are
// not written. `perType` keys with empty-object values clear the
// override (back to inheriting the channel toggle).

notificationRouter.patch(
  '/preferences',
  authenticate,
  validateBody(updatePreferencesBodySchema),
  notificationController.updatePreferences,
);

// -- Collection action: mark-read --------------------------------------------
//
// POST /mark-read -- marks the caller's notifications as read. Body
// carries an optional `ids` array; omission or empty means "mark all
// unread."

notificationRouter.post(
  '/mark-read',
  authenticate,
  validateBody(markReadBodySchema),
  notificationController.markNotificationsRead,
);

// -- Collection root: list ---------------------------------------------------
//
// GET / -- paginated list, newest first. Query carries page, pageSize,
// and unreadOnly. Declared LAST so a future /:id param route (added
// above this line) does not shadow the static paths.

notificationRouter.get(
  '/',
  authenticate,
  validateQuery(listNotificationsQuerySchema),
  notificationController.listNotifications,
);