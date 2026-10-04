/**
 * @businessplus/api -- admin homepage config routes
 *
 * Express router binding the admin-homepage-config handlers to their
 * URLs. Same discipline as every other feature router: named export,
 * `Router()` from express, middleware applied at the router level
 * when the chain is uniform across routes.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/admin/homepage-config` in
 *   `routes/index.ts`:
 *
 *     routes.use('/admin/homepage-config', adminHomepageConfigRouter);
 *
 *   Final URL layout:
 *
 *     GET    /api/v1/admin/homepage-config
 *     PATCH  /api/v1/admin/homepage-config
 *
 * ---------------------------------------------------------------------
 * WHY ONLY TWO ROUTES (NO LIST, NO :id, NO DELETE)
 * ---------------------------------------------------------------------
 *
 *   The resource is a SINGLETON — the homepage copy document. There
 *   is exactly one row (`_id: 'singleton'`), and its lifecycle is
 *   owned by the seed script:
 *
 *     - No list route. Listing one thing is not a list. A
 *       `GET /admin/homepage-config/list` would return an array of
 *       length 1 forever — noise.
 *
 *     - No `:id` route. The id is a CONSTANT (`'singleton'`), not a
 *       caller choice. A URL like
 *       `GET /admin/homepage-config/singleton` would ask the
 *       operator to remember a value that is not interesting to
 *       them.
 *
 *     - No DELETE route. A config that can be deleted is a config
 *       that can break the homepage. The seed is the creator
 *       (`seed-homepage-config.ts`), and no runtime path removes the
 *       row. Deleting it via the admin console would leave the
 *       public homepage unable to render (see the Web-side component
 *       that throws on a missing singleton) until the seed was
 *       re-run — an outage in exchange for nothing.
 *
 *   The URL is therefore a bare resource path with two verbs
 *   (GET, PATCH). Same shape as
 *   `admin-platform-config.routes.ts`, the codebase's other
 *   singleton.
 *
 * ---------------------------------------------------------------------
 * WHY PATCH (NOT PUT)
 * ---------------------------------------------------------------------
 *
 *   The wire contract (`UpdateHomepageConfigInput`) declares every
 *   field optional. Admins update ONE field at a time ("fix a typo
 *   in the headline", "reword the How It Works subtitle", "swap the
 *   CTA label"). A PUT would require the caller to send the complete
 *   document every time — an anti-pattern for a document with 19
 *   fields and no natural "load, mutate, save" flow in the UI.
 *
 *   PATCH semantics ("apply this partial update") match the wire
 *   type exactly. Same convention as every other admin update route
 *   in the codebase and the sibling singleton
 *   (`PATCH /admin/platform-config`).
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   The homepage copy is a public-facing surface — anything written
 *   here renders verbatim on the marketing homepage. The trust
 *   boundary is the same as every other admin slice: `admin` role
 *   only.
 *
 *   The gate is applied uniformly at the router level, ONCE,
 *   matching every other admin router. The trust boundary is
 *   admin-only, and keeping it greppable at one line is the point.
 *
 * ---------------------------------------------------------------------
 * WHY THE ADMIN CONSOLE IS EXEMPT FROM MAINTENANCE MODE
 * ---------------------------------------------------------------------
 *
 *   Same reasoning as `admin-platform-config.routes.ts`: the admin
 *   console must remain writable during maintenance, or there would
 *   be no way to leave it. `isPlatformWritable(mode)` is applied to
 *   customer and provider write endpoints, NOT to admin routers.
 *
 *   This is not just consistent — it is necessary. An operator who
 *   wants to fix a typo in the homepage hero should not have to flip
 *   the platform out of maintenance mode first.
 *
 * ---------------------------------------------------------------------
 * MIDDLEWARE CHAIN PER ROUTE
 * ---------------------------------------------------------------------
 *
 *   The validator comes from `../../shared/middleware/validate`. It
 *   runs AFTER the auth chain (registered via `router.use`) but
 *   BEFORE the handler — the ordering matters because
 *   `authenticate` populates `req.user`, which the handler reads
 *   through `requireAuth`.
 *
 *   The chain for each route:
 *
 *     GET    /   -> handler only
 *     PATCH  /   -> validateBody + handler
 *
 *   Only the PATCH route carries `validateBody` — the GET route
 *   takes no body and has no query params to validate (the singleton
 *   is addressed by URL, not by filter).
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   This router is mounted directly at `/admin/homepage-config` with
 *   no ancestor params. `mergeParams` would be a no-op. Same as
 *   every other admin router.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import { validateBody } from '../../shared/middleware/validate';

import * as adminHomepageConfigController from './admin-homepage-config.controller';
import { updateHomepageConfigBodySchema } from './admin-homepage-config.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const adminHomepageConfigRouter = Router();

// ---------------------------------------------------------------------
// Global middleware for this router
//
// Every route below inherits `authenticate + authorize('admin')`.
// Order matters: `authenticate` first (populates `req.user`), then
// `authorize('admin')`.
//
// NOTE: no `requireWritablePlatform` middleware here -- the admin
// console is deliberately exempt from maintenance mode. See the
// file header "WHY THE ADMIN CONSOLE IS EXEMPT FROM MAINTENANCE
// MODE".
// ---------------------------------------------------------------------

adminHomepageConfigRouter.use(authenticate);
adminHomepageConfigRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Singleton routes
//
// The URL is `/` for both verbs -- see the file header "WHY ONLY
// TWO ROUTES". The `_id: 'singleton'` constant is a service-layer
// detail, not a caller-visible identifier.
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/homepage-config`
 *
 * Return the singleton homepage-config document.
 *
 * Response: `HomepageConfig` in the success envelope.
 */
adminHomepageConfigRouter.get(
  '/',
  adminHomepageConfigController.getHomepageConfigHandler,
);

/**
 * `PATCH /api/v1/admin/homepage-config`
 *
 * Apply a partial update to the singleton homepage config. Every
 * field in the body is optional; the service applies only the
 * fields present, filters an empty patch to a no-op, and returns
 * the updated document.
 *
 * Body validated by `updateHomepageConfigBodySchema` -- see
 * `admin-homepage-config.controller.ts` for the field list, the
 * per-family length bounds, the exactly-three-steps constraint on
 * `howItWorksSteps`, and the reasoning behind the strict-inner /
 * lenient-outer schema split.
 *
 * Response: the updated `HomepageConfig` in the success envelope.
 */
adminHomepageConfigRouter.patch(
  '/',
  validateBody(updateHomepageConfigBodySchema),
  adminHomepageConfigController.updateHomepageConfigHandler,
);