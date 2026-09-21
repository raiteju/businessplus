/**
 * @businessplus/api — admin matching routes
 *
 * Express router for the admin-triggered matching surface. One route:
 *
 *   POST /api/v1/admin/matching/rerun   — force a rerun for a
 *                                          (quoteRequest, item) pair
 *
 * MOUNTED FROM `routes/index.ts`
 *
 *   The app-level aggregator mounts this router at `/admin/matching`:
 *
 *     router.use('/admin/matching', matchingAdminRouter);
 *
 *   The final URL is `/api/v1/admin/matching/rerun`. The router is
 *   mounted at the deepest sensible prefix so its internal path
 *   (`/rerun`) reads as an action on the resource the mount names.
 *
 * WHY THE MOUNT IS `/admin/matching` AND NOT `/admin`
 *
 *   Phase 13 will grow the admin surface substantially — users,
 *   catalog, moderation queue, platform-config, etc. Each will have
 *   its own router mounted at its own sub-prefix under `/admin`.
 *   Putting matching rerun under `/admin/matching` now means the
 *   Phase 13 addition of `/admin/users` and `/admin/catalog` is a
 *   new file + one new mount line, not a relocation of this router.
 *
 * MIDDLEWARE ORDER
 *
 *   authenticate → authorize('admin') → validateBody(schema) → handler
 *
 *   `authenticate` runs first so an unauthenticated request is
 *   rejected with 401 before any input parsing. `authorize('admin')`
 *   runs next so a non-admin (customer or provider) is rejected with
 *   403 before the body is parsed — the very existence of the endpoint
 *   is admin-only knowledge. Only then does the validator run.
 *
 *   Same discipline as every other feature router: reject cheap,
 *   reject early, keep the trust chain visible at the route
 *   declaration site.
 *
 * SINGLE-ROUTE ROUTER — WHY IT STILL EXISTS
 *
 *   A one-route router looks like overhead. The alternative — mounting
 *   the controller directly in `routes/index.ts` — would couple the
 *   aggregator to the controller's middleware chain and make it
 *   impossible to add a second admin-matching route (e.g. a bulk
 *   rerun, a dry-run preview) without a refactor.
 *
 *   Every other feature in the codebase owns its own router file, even
 *   where the router is currently one route. Consistency is worth more
 *   than saving a 20-line file.
 *
 * NO `:id` PARAM
 *
 *   Both target IDs (`quoteRequestId`, `itemId`) come from the request
 *   body, not from the URL path. Rationale: the target is a PAIR, not
 *   a single resource. Making one of them a path param
 *   (`/rerun/:quoteRequestId`) and the other a body field would be
 *   arbitrary and inconsistent with how the target is conceptualized
 *   (a (parent, child) composite). A POST body communicates "here is
 *   the composite target" more honestly than a mixed path+body shape.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import { validateBody } from '../../shared/middleware/validate';

import * as matchingAdminController from './matching.admin.controller';
import { rerunMatchingBodySchema } from './matching.admin.controller';

// ─────────────────────────────────────────────────────────────────────────────
// Router
// ─────────────────────────────────────────────────────────────────────────────

export const matchingAdminRouter = Router();

// ── Rerun one item ──────────────────────────────────────────────────────────
//
// POST /rerun — enqueue a `matching.rerun_for_item` job for the given
//               (quoteRequest, item) pair. Returns an enqueue receipt;
//               does NOT wait for the worker.

matchingAdminRouter.post(
  '/rerun',
  authenticate,
  authorize('admin'),
  validateBody(rerunMatchingBodySchema),
  matchingAdminController.rerunMatching,
);