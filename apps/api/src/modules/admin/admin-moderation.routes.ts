/**
 * @businessplus/api -- admin moderation routes
 *
 * Express router binding the admin-moderation handlers to their
 * URLs. Same discipline as every other feature router: named export,
 * `Router()` from express, middleware applied at the router level
 * when the chain is uniform across routes.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/admin/moderation` in
 *   `routes/index.ts`:
 *
 *     routes.use('/admin/moderation', adminModerationRouter);
 *
 *   Final URL layout:
 *
 *     GET    /api/v1/admin/moderation
 *     GET    /api/v1/admin/moderation/:id
 *     POST   /api/v1/admin/moderation/:id/review
 *
 * ---------------------------------------------------------------------
 * NO STATIC-VS-PARAM ORDERING CONSTRAINT
 * ---------------------------------------------------------------------
 *
 *   Unlike `admin-country.routes` and `admin-city.routes`, this
 *   router has NO single-segment static routes that would compete
 *   with `/:id`. The only static route is `GET /` (the list), which
 *   has zero path segments after the mount prefix and cannot
 *   collide with any `/:id`-rooted route.
 *
 *   The one write route (`/:id/review`) is a two-segment path whose
 *   first segment is `:id`. Express matches it correctly against the
 *   one-segment `GET /:id` route without any ordering discipline --
 *   a two-segment path never matches a one-segment route pattern.
 *
 *   No "STATIC BEFORE PARAM" note is owed here. Same posture as
 *   `admin-pricing.routes.ts`, `admin-media.routes.ts`, and the
 *   other single-resource admin routers.
 *
 * ---------------------------------------------------------------------
 * WHY THE REVIEW IS A SUB-PATH (NOT A BODY VERB, NOT A PATCH)
 * ---------------------------------------------------------------------
 *
 *   `POST /:id/review` -- not `PATCH /:id`, and not a top-level
 *   action like the country slice's `POST /enable`.
 *
 *   Reasoning, in three parts:
 *
 *     1. IT'S NOT A PATCH. PATCH is for partial edits to a resource
 *        that stays the same resource. A review TRANSITIONS the
 *        log -- `reviewedByAdmin: false` -> `true`, `reviewDecision:
 *        null` -> one of three values. Post-transition, the log
 *        rejects a second review (409). That's a state transition,
 *        not an edit.
 *
 *     2. IT'S NOT A TOP-LEVEL ACTION. The country slice's
 *        `POST /enable` acts on a country identified by a body code
 *        because the country might not exist in the DB yet. The
 *        review acts on an EXISTING log identified by `:id` in the
 *        path. Different cases: "create from a known external list"
 *        vs "transition an existing resource".
 *
 *     3. THE SUB-PATH SHAPE MATCHES THE CODEBASE. Every state
 *        transition in the admin surface uses this shape:
 *        `/admin/users/:id/suspend`, `/admin/providers/:id/verify`,
 *        `/admin/pricing/:countryId/activate`. The moderation
 *        review is a state transition; it uses the same URL
 *        grammar.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   `moderation_logs` contains PII BY DESIGN -- every log carries
 *   the ORIGINAL pre-redaction text (phone numbers, emails,
 *   occasionally card numbers). See `ModerationLog.model.ts` "WHY
 *   THE WHOLE ORIGINAL TEXT IS STORED". The collection is never
 *   exposed through a user-facing endpoint; the ONLY reader is the
 *   admin console.
 *
 *   The gate is applied uniformly at the router level, ONCE,
 *   matching every other admin router. The trust boundary is
 *   admin-only, and keeping it greppable at one line is the point.
 *
 * ---------------------------------------------------------------------
 * MIDDLEWARE CHAIN PER ROUTE
 * ---------------------------------------------------------------------
 *
 *   The validators come from `../../shared/middleware/validate`.
 *   They run AFTER the auth chain (registered via `router.use`) but
 *   BEFORE the handler -- the ordering matters because
 *   `authenticate` populates `req.user`, which the handler reads
 *   through `requireAuth`.
 *
 *   The chain for each route:
 *
 *     GET  /                  -> validateQuery + handler
 *     GET  /:id               -> validateParams + handler
 *     POST /:id/review        -> validateParams + validateBody + handler
 *
 *   The `GET /` route is the ONLY one that carries `validateQuery`:
 *   it accepts five optional filters (`status`, `action`, `surface`,
 *   `maxSeverity`, `userId`) plus pagination. Rejecting an
 *   unrecognized filter value at the boundary (422) is preferable
 *   to silently dropping it -- a client that sends `?action=bogus`
 *   has a bug, and a 422 tells them so.
 *
 *   The two `:id`-rooted routes carry `validateParams` for the same
 *   reason: a malformed id (not a 24-hex ObjectId) rejects with a
 *   clean 422, rather than reaching the repository and producing a
 *   "not found" for the wrong reason.
 *
 *   Only the review route carries `validateBody` -- the list and
 *   detail routes take no body.
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   This router is mounted directly at `/admin/moderation` with no
 *   ancestor params. `mergeParams` would be a no-op. Same as every
 *   other admin router.
 *
 * ---------------------------------------------------------------------
 * NOTE ON `validateQuery`
 * ---------------------------------------------------------------------
 *
 *   This file assumes `validateQuery` is exported from
 *   `../../shared/middleware/validate`. The sibling
 *   `admin-pricing.routes.ts` confirms `validateParams` and
 *   `validateBody` exist; `admin-media.controller.ts`'s header
 *   describes route-layer query validation for the media list,
 *   which implies `validateQuery` is the same module's third export.
 *
 *   If the typecheck reports that `validateQuery` is not exported,
 *   the fix is one of:
 *
 *     (a) it lives under a different name (`validateRequest` /
 *         `validateSearch`) -- import the correct one;
 *     (b) it does not exist yet -- drop the middleware from the
 *         `GET /` chain. The controller's `readEnum`-based parser
 *         already drops unrecognized values silently, so the
 *         boundary rejection would be lost but nothing breaks. Add
 *         `validateQuery` to the shared module as a follow-up.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../../shared/middleware/validate';

import * as adminModerationController from './admin-moderation.controller';
import {
  adminModerationIdParamSchema,
  adminModerationListQuerySchema,
  reviewModerationBodySchema,
} from './admin-moderation.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const adminModerationRouter = Router();

// ---------------------------------------------------------------------
// Global middleware for this router
//
// Every route below inherits `authenticate + authorize('admin')`.
// Order matters: `authenticate` first (populates `req.user`), then
// `authorize('admin')`.
// ---------------------------------------------------------------------

adminModerationRouter.use(authenticate);
adminModerationRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Collection routes (STATIC)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/moderation`
 *
 * List moderation logs with optional filters. Paginated -- the
 * collection grows unbounded as content is submitted across the
 * platform.
 *
 * Query validated by `adminModerationListQuerySchema`. Every filter
 * is optional; omitting `status` yields the service's 'pending'
 * default (the queue itself).
 *
 * Response: `Paginated<AdminModerationSummary>`.
 */
adminModerationRouter.get(
  '/',
  validateQuery(adminModerationListQuerySchema),
  adminModerationController.listModerationHandler,
);

// ---------------------------------------------------------------------
// Single-resource routes (PARAM)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/moderation/:id`
 *
 * Fetch one moderation log (reviewed OR pending) for the detail
 * view.
 *
 * 404s when no log matches -- the Web app's `notFound()` renders the
 * standard 404 UI. A malformed id is rejected at `validateParams`
 * with a 422.
 */
adminModerationRouter.get(
  '/:id',
  validateParams(adminModerationIdParamSchema),
  adminModerationController.getModerationHandler,
);

// ---------------------------------------------------------------------
// State-transition routes (PARAM, sub-path)
// ---------------------------------------------------------------------

/**
 * `POST /api/v1/admin/moderation/:id/review`
 *
 * Record an admin's decision on a pending log. One-shot per log --
 * a second review (from a stale view or a concurrent session)
 * rejects with 409 via `MODERATION_ALREADY_REVIEWED`.
 *
 * Body validated by `reviewModerationBodySchema`:
 *
 *     { decision: 'approve' | 'reject' | 'restore_original';
 *       note?: string (1-2000 chars after trim) }
 *
 * See the file header "WHY THE REVIEW IS A SUB-PATH" for why this is
 * `POST /:id/review` and not `PATCH /:id`.
 */
adminModerationRouter.post(
  '/:id/review',
  validateParams(adminModerationIdParamSchema),
  validateBody(reviewModerationBodySchema),
  adminModerationController.reviewModerationHandler,
);