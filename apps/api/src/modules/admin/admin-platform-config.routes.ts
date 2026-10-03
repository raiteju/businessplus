/**
 * @businessplus/api -- admin platform config routes
 *
 * Express router binding the admin-platform-config handlers to their
 * URLs. Same discipline as every other feature router: named export,
 * `Router()` from express, middleware applied at the router level
 * when the chain is uniform across routes.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/admin/platform-config` in
 *   `routes/index.ts`:
 *
 *     routes.use('/admin/platform-config', adminPlatformConfigRouter);
 *
 *   Final URL layout:
 *
 *     GET    /api/v1/admin/platform-config
 *     PATCH  /api/v1/admin/platform-config
 *
 * ---------------------------------------------------------------------
 * WHY ONLY TWO ROUTES (NO LIST, NO :id, NO DELETE)
 * ---------------------------------------------------------------------
 *
 *   Every other admin slice exposes a list route plus a `:id`-rooted
 *   detail route, and every other admin slice exposes a write to a
 *   specific resource. This router has NONE of those shapes because
 *   the resource is a SINGLETON:
 *
 *     - No list route. Listing one thing is not a list. A
 *       `GET /admin/platform-config/list` would return an array of
 *       length 1 forever -- noise.
 *
 *     - No `:id` route. The id is a CONSTANT (`'singleton'`), not a
 *       caller choice. A URL like
 *       `GET /admin/platform-config/singleton` would ask the
 *       operator to remember a value that is not interesting to
 *       them.
 *
 *     - No DELETE route. A config that can be deleted is a config
 *       that can break the platform. The seed is the creator
 *       (`seed-config.ts` — see its header "IDEMPOTENT --
 *       CREATE-ONLY"), and no runtime path removes the row.
 *
 *   The URL is therefore a bare resource path with two verbs
 *   (GET, PATCH). Same shape as a singleton REST resource. The
 *   sibling singleton in this codebase (`Counter.model.ts`) has no
 *   HTTP surface at all -- it is worker-internal -- so there is no
 *   precedent to inherit, only the shape to design.
 *
 * ---------------------------------------------------------------------
 * WHY PATCH (NOT PUT)
 * ---------------------------------------------------------------------
 *
 *   The wire contract (`UpdatePlatformConfigInput`) declares every
 *   field optional. Admins update ONE knob at a time ("flip to
 *   monetized", "change the expected quote count", "swap the
 *   default city"). A PUT would require the caller to send the
 *   complete config every time -- an anti-pattern for a document
 *   with 15+ fields and no natural "load, mutate, save" flow in the
 *   UI.
 *
 *   PATCH semantics ("apply this partial update") match the wire
 *   type exactly. Same convention as every other admin update
 *   route in the codebase (`PATCH /admin/pricing/:countryId`,
 *   `PATCH /admin/cities/:id`, etc.).
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   `platform_config` carries every platform-wide toggle: the
 *   platform mode (launch / soft_launch / monetized / maintenance),
 *   the monetization flags, the matching weights, the OCR gate,
 *   the guest-quote gate, the auto-approve-providers gate.
 *
 *   Two of these are especially consequential:
 *
 *     - `platformMode: 'maintenance'` puts the platform into
 *       read-only posture. Any consumer that reads the config and
 *       honors `isPlatformWritable(mode)` will reject mutations.
 *
 *     - `autoApproveProviders: true` changes the provider
 *       onboarding flow. Flipping it is a policy decision, not a
 *       technical one.
 *
 *   The gate is applied uniformly at the router level, ONCE,
 *   matching every other admin router. The trust boundary is
 *   admin-only, and keeping it greppable at one line is the point.
 *
 * ---------------------------------------------------------------------
 * WHY THE ADMIN CONSOLE IS EXEMPT FROM MAINTENANCE MODE
 * ---------------------------------------------------------------------
 *
 *   `isPlatformWritable(mode)` (exported from
 *   `@businessplus/shared-config`) returns `false` for
 *   `'maintenance'`. That guard is applied to the WRITE endpoints
 *   of the CUSTOMER and PROVIDER surfaces -- the endpoints that
 *   would accept content during maintenance.
 *
 *   THIS ROUTER DOES NOT APPLY THAT GUARD. The admin console must
 *   remain writable during maintenance; otherwise there would be no
 *   way to LEAVE maintenance mode. An admin who accidentally flips
 *   the platform into read-only would have no recourse through the
 *   API.
 *
 *   The trade-off is that the admin surface is a single point of
 *   privilege escape. That is correct for a singleton config: the
 *   admin role already owns every other consequential decision, and
 *   denying it the ability to fix its own mistakes would be worse
 *   than the hypothetical risk of an admin abusing it.
 *
 *   See `admin-platform-config.service.ts` "NO maintenance-mode
 *   guard" for the service-layer note that documents the same
 *   decision.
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
 *     GET    /   -> handler only
 *     PATCH  /   -> validateBody + handler
 *
 *   Only the PATCH route carries `validateBody` -- the GET route
 *   takes no body and has no query params to validate (the
 *   singleton is addressed by URL, not by filter).
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   This router is mounted directly at `/admin/platform-config` with
 *   no ancestor params. `mergeParams` would be a no-op. Same as
 *   every other admin router.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import { validateBody } from '../../shared/middleware/validate';

import * as adminPlatformConfigController from './admin-platform-config.controller';
import { updatePlatformConfigBodySchema } from './admin-platform-config.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const adminPlatformConfigRouter = Router();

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

adminPlatformConfigRouter.use(authenticate);
adminPlatformConfigRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Singleton routes
//
// The URL is `/` for both verbs -- see the file header "WHY ONLY
// TWO ROUTES". The `_id: 'singleton'` constant is a service-layer
// detail, not a caller-visible identifier.
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/platform-config`
 *
 * Return the singleton config document.
 *
 * Response: `PlatformConfig` in the success envelope.
 */
adminPlatformConfigRouter.get(
  '/',
  adminPlatformConfigController.getPlatformConfigHandler,
);

/**
 * `PATCH /api/v1/admin/platform-config`
 *
 * Apply a partial update to the singleton config. Every field in
 * the body is optional; the service derives the three monetization
 * flags when `platformMode` changes, validates and re-derives
 * `defaultCurrency` when `defaultCitySlug` changes, and stamps the
 * mode-change audit fields only when the mode ACTUALLY changes.
 *
 * Body validated by `updatePlatformConfigBodySchema` -- see
 * `admin-platform-config.controller.ts` for the field list, the
 * constraint bounds, and why `defaultCurrency` is deliberately
 * absent from the schema.
 *
 * Response: the updated `PlatformConfig` in the success envelope.
 */
adminPlatformConfigRouter.patch(
  '/',
  validateBody(updatePlatformConfigBodySchema),
  adminPlatformConfigController.updatePlatformConfigHandler,
);