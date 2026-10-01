/**
 * @businessplus/api -- admin country routes
 *
 * Express router binding the admin-country handlers to their URLs.
 * Same discipline as every other feature router: named export,
 * `Router()` from express, middleware per route.
 *
 * MOUNTING
 *
 *   This router is mounted at `/api/v1/admin/countries` in
 *   `routes/index.ts`:
 *
 *     routes.use('/admin/countries', adminCountryRouter);
 *
 *   Final URL layout:
 *
 *     GET    /api/v1/admin/countries
 *     GET    /api/v1/admin/countries/:id
 *     POST   /api/v1/admin/countries
 *     PATCH  /api/v1/admin/countries/:id
 *
 *   NO DELETE. See the controller header and the shared-types file
 *   header for why deactivation is the terminal operation.
 *
 * ---------------------------------------------------------------------
 * WHY THIS ROUTER IS IN `modules/admin/` (NOT `modules/geo/`)
 * ---------------------------------------------------------------------
 *
 *   `modules/geo/` owns the PUBLIC geo read surface
 *   (`GET /geo/countries`, `GET /geo/cities?countryCode=`). Those
 *   endpoints are unauthenticated by design -- the geo selector is
 *   a public picker and the data must be crawlable.
 *
 *   This router is the opposite: every route is a write or an
 *   admin-only read. Different trust boundary, same folder as the
 *   other admin surfaces (`admin-page.*`, `admin-user.*`,
 *   `admin-provider.*`, `matching.admin.*`).
 *
 *   The split mirrors `admin-page.*` vs `page.*` and `admin-user.*`
 *   vs `auth.*`. Same principle: the security boundary is
 *   greppable -- every handler under `modules/geo/` is public,
 *   every handler under `modules/admin/` assumes an admin gate has
 *   already fired.
 *
 * ---------------------------------------------------------------------
 * WHY EVERY ROUTE IS BEHIND `authenticate + authorize('admin')`
 * ---------------------------------------------------------------------
 *
 *   Every endpoint in this router reads or mutates the platform's
 *   geographic hierarchy -- which markets exist, which are active,
 *   what currencies they use. That is foundational, cross-tenant
 *   configuration data. An anonymous visitor calling any of them
 *   must get a 401; a signed-in non-admin (customer or provider)
 *   must get a 403.
 *
 *   The gate is applied uniformly at the router level, ONCE, not
 *   per-route -- a future contributor adding a new endpoint to
 *   this router cannot forget the gate, because there is no
 *   per-route gate to forget. Same posture as
 *   `admin-user.routes.ts`, `admin-provider.routes.ts`,
 *   `admin-page.routes.ts`, and `matching.admin.routes.ts`.
 *
 *   The `authenticate` middleware populates `req.user` (which the
 *   controller reads via `requireAuth(req)`); the
 *   `authorize('admin')` middleware then rejects any user whose
 *   role is not `'admin'` BEFORE the handler runs. Neither
 *   middleware is optional.
 *
 * ---------------------------------------------------------------------
 * ROUTE ORDERING -- STATIC BEFORE PARAM
 * ---------------------------------------------------------------------
 *
 *   The rule (handoff §20): static paths MUST be declared before
 *   any `/:param` route that would otherwise swallow them.
 *
 *   In this file:
 *
 *     GET    /        (static -- collection list)
 *     POST   /        (static -- collection create)
 *     GET    /:id     (param  -- detail)
 *     PATCH  /:id     (param  -- update)
 *
 *   The two collection-level routes (`/`) and the two
 *   resource-level routes (`/:id`) do not collide today -- Express
 *   distinguishes them by segment count. The ordering is discipline
 *   for the FUTURE case: if a route like `GET /active` or
 *   `GET /by-code/:code` is ever added to this router, it MUST be
 *   declared BEFORE `/:id`, or Express will route the request to
 *   `getAdminCountry` with `id === 'active'`, which the param
 *   validator (`adminCountryIdParamSchema`) will reject with a 400
 *   -- a confusing error for what should be a valid route.
 *
 *   The discipline is written here, not relied on by accident.
 *
 * ---------------------------------------------------------------------
 * WHY THE UPDATE ROUTE IS PATCH, NOT PUT
 * ---------------------------------------------------------------------
 *
 *   `PATCH /:id` is a partial update -- every field on the body is
 *   optional, and the service writes only the fields present. A
 *   `PUT /:id` would imply a full replacement of the resource; the
 *   controller's `updateCountryBodySchema` would have to reject an
 *   incomplete body, and the service would have to null-out
 *   unspecified fields. Neither is desirable.
 *
 *   The codebase is consistent about this: `PATCH /:id/role` on
 *   the user surface, `PATCH /provider/profile` on the provider
 *   self-service surface, and now `PATCH /:id` here. PATCH means
 *   "update the fields I named"; PUT means "replace the whole
 *   thing". We do PATCH.
 *
 *   Contrast: the CREATE route is POST, not PUT, and the URL is the
 *   collection root (`/`), not a specific resource (`/:id`). The
 *   server assigns the id; the client does not know it at write
 *   time. This is the POST-creates-into-collection convention.
 *
 * ---------------------------------------------------------------------
 * WHY NO `Router({ mergeParams: true })`
 * ---------------------------------------------------------------------
 *
 *   The codebase rule: nested sub-routers whose handlers need to
 *   read params declared on the PARENT route must use
 *   `Router({ mergeParams: true })`.
 *
 *   This router is mounted directly at `/admin/countries` with no
 *   ancestor params. `req.params.id` is declared entirely by the
 *   routes on THIS router. `mergeParams` would be a no-op.
 *
 *   Same reasoning as the sibling admin routers.
 *
 * ---------------------------------------------------------------------
 * ERROR HANDLER DEPENDENCY
 * ---------------------------------------------------------------------
 *
 *   The four error codes this slice introduces
 *   (`COUNTRY_NOT_FOUND`, `COUNTRY_CODE_IMMUTABLE`,
 *   `COUNTRY_CODE_CONFLICT`, `COUNTRY_SLUG_CONFLICT`) need to be
 *   mapped to HTTP statuses by `errorHandler`. If that middleware
 *   uses a code-to-status map and does not know these codes, they
 *   will fall through to its default behavior -- most likely a 400
 *   or 500.
 *
 *   The INTENDED mapping is documented here so the shape is
 *   auditable:
 *
 *     404  COUNTRY_NOT_FOUND
 *     400  COUNTRY_CODE_IMMUTABLE
 *     409  COUNTRY_CODE_CONFLICT
 *     409  COUNTRY_SLUG_CONFLICT
 *
 *   If `errorHandler` needs to be extended, that is a separate
 *   change to `shared/middleware/errorHandler.ts`. This router
 *   does not translate codes; it lets every `AdminCountryError`
 *   propagate unchanged, matching the sibling slices.
 */

import { Router } from 'express';

import { authenticate } from '../../shared/middleware/authenticate';
import { authorize } from '../../shared/middleware/authorize';
import {
  validateBody,
  validateParams,
} from '../../shared/middleware/validate';

import * as adminCountryController from './admin-country.controller';
import {
  adminCountryIdParamSchema,
  createCountryBodySchema,
  updateCountryBodySchema,
} from './admin-country.controller';

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export const adminCountryRouter = Router();

// ---------------------------------------------------------------------
// Global middleware for this router
//
// Every route below inherits `authenticate + authorize('admin')`.
// See the file header "WHY EVERY ROUTE IS BEHIND `authenticate +
// authorize('admin')`" for the full rationale.
//
// Order matters: `authenticate` first (populates `req.user`), then
// `authorize('admin')` (rejects non-admins using the populated
// user). Reversing them would leave `authorize` with no user to
// inspect.
// ---------------------------------------------------------------------

adminCountryRouter.use(authenticate);
adminCountryRouter.use(authorize('admin'));

// ---------------------------------------------------------------------
// Collection routes (STATIC -- declared before any `/:id` route)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/countries`
 *
 * Paginated list of ALL countries, newest-created first. Query
 * params: `?page`, `?pageSize`, `?isActive` -- see the controller's
 * `listAdminCountries` JSDoc for the exact parsing and clamping
 * rules.
 *
 * No `validateParams` -- there are no path params. No
 * `validateBody` -- this is a GET. Query params are parsed inline
 * in the handler (same pattern the sibling admin list handlers
 * use).
 */
adminCountryRouter.get(
  '/',
  adminCountryController.listAdminCountries,
);

/**
 * `POST /api/v1/admin/countries`
 *
 * Create a new country. Body validated by
 * `createCountryBodySchema` -- `code`, `name`, `currency`, and
 * `slug` are required; `isActive` is not a legal field (new
 * countries are created active; deactivation is a separate PATCH).
 *
 * The service enforces the two uniqueness guards
 * (`COUNTRY_CODE_CONFLICT`, `COUNTRY_SLUG_CONFLICT`).
 */
adminCountryRouter.post(
  '/',
  validateBody(createCountryBodySchema),
  adminCountryController.createAdminCountry,
);

// ---------------------------------------------------------------------
// Single-resource routes (PARAM -- declared after the collection)
// ---------------------------------------------------------------------

/**
 * `GET /api/v1/admin/countries/:id`
 *
 * Detail read for any country. Returns 404 with code
 * `COUNTRY_NOT_FOUND` when no country exists with the given id
 * (including malformed ObjectId -- the repository returns null for
 * both, and the service maps null to 404).
 */
adminCountryRouter.get(
  '/:id',
  validateParams(adminCountryIdParamSchema),
  adminCountryController.getAdminCountry,
);

/**
 * `PATCH /api/v1/admin/countries/:id`
 *
 * Update an existing country. Body validated by
 * `updateCountryBodySchema` -- every field is optional; an empty
 * body is a legal no-op.
 *
 * The service enforces:
 *   - `COUNTRY_NOT_FOUND`      (404) -- no country with that id
 *   - `COUNTRY_CODE_IMMUTABLE` (400) -- body carries a differing code
 *   - `COUNTRY_SLUG_CONFLICT`  (409) -- new slug owned by another row
 *
 * `PATCH`, not `PUT` -- see the file header "WHY THE UPDATE ROUTE
 * IS PATCH, NOT PUT".
 */
adminCountryRouter.patch(
  '/:id',
  validateParams(adminCountryIdParamSchema),
  validateBody(updateCountryBodySchema),
  adminCountryController.updateAdminCountry,
);