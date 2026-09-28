/**
 * @businessplus/api - top-level route aggregator
 *
 * Single mount point for every feature router AND the cross-cutting
 * request-scoped middleware that every `/api/v1/*` request needs.
 *
 * Why an aggregator instead of mounting feature routers directly in
 * app.ts:
 *   1. `app.ts` stays focused on framework-level middleware (logging,
 *      body parsers, error handler). Feature concerns never leak into
 *      it - app.ts is the same size whether we have 1 feature or 20.
 *   2. The version prefix (`/api/v1`) is applied in exactly one place.
 *      If we ever cut a v2 API that runs alongside v1, we add a second
 *      aggregator (`routes/v2.ts`) without touching feature routers.
 *   3. Tests can import the aggregator and mount it on a throwaway
 *      Express app without booting the whole middleware chain from
 *      app.ts (no DB, no pino, no helmet).
 *
 * WHAT LIVES HERE
 *
 *   1. CROSS-CUTTING MIDDLEWARE - `optionalAuthenticate` and
 *      `geoContext` are mounted ONCE, at the aggregator level, so every
 *      feature router automatically receives `req.user` (possibly
 *      undefined) and `req.geo` (always defined) without declaring
 *      anything. Feature routers must NOT re-mount either - that would
 *      cause duplicate JWT verifies and duplicate geo lookups.
 *
 *   2. FEATURE ROUTER WIRING - one `routes.use('<prefix>', router)`
 *      line per feature. Adding a feature means importing its router
 *      and adding one line.
 *
 *   3. DEPENDENCY INJECTION WIRING - the geo context middleware needs
 *      a resolver that lives in geo.service.ts, and that resolver
 *      needs `findDefaultCityIdForUser` from address.service.ts. Both
 *      are wired here exactly once, at module load, and the resulting
 *      middleware instance is reused for every request.
 *
 * WHAT THIS FILE DOES NOT DO
 *
 *   - No per-route paths. Each feature router owns its own paths; this
 *     file only sets the mount prefix per feature.
 *   - No direct request handling. Every request lands in a feature
 *     router's handler; this aggregator is transparent.
 *   - No DB access, no async boot work. Every operation here is
 *     synchronous and one-shot at module load.
 *
 * MIDDLEWARE ORDER (matters)
 *
 *   optionalAuthenticate  ->  geoContext  ->  feature router
 *
 *   `optionalAuthenticate` runs first so `req.user` is populated (or
 *   silently absent) before `geoContext` reads it at step 3 of the
 *   resolution chain (user's default saved address -> its cityId). If
 *   the order were reversed, step 3 could never fire - the resolver
 *   would see `userId: null` for every request including authenticated
 *   ones.
 *
 *   Neither middleware ever rejects. They are safe to mount globally.
 *   `optionalAuthenticate` passes through on missing/invalid tokens;
 *   `geoContext` falls through to the platform default city if nothing
 *   else resolves. Both behaviors are documented in their source files.
 *
 * FEATURE MOUNT CONVENTIONS (locked)
 *
 *   /api/v1/auth/*           -> authRouter                (Phase 2)
 *   /api/v1/geo/*            -> geoRouter                 (Phase 3)
 *   /api/v1/addresses/*      -> addressRouter             (Phase 3)
 *   /api/v1/catalog/*        -> catalogRouter             (Phase 4)
 *   /api/v1/cart/*           -> cartRouter                (Phase 5)
 *   /api/v1/quote-requests/* -> quoteRequestRouter        (Phase 5-6)
 *   /api/v1/provider/*       -> providerRouter            (Phase 8.1 profile; 8.2 leads; 9 quotations)
 *   /api/v1/admin/matching/* -> matchingAdminRouter       (Phase 8.3 rerun)
 *   /api/v1/quotations/*     -> quotationCustomerRouter   (Phase 9 customer actions)
 *   /api/v1/payments/*       -> paymentRouter             (Phase 10)
 *   /api/v1/reviews/*        -> reviewRouter              (Phase 11)
 *   /api/v1/uploads/*        -> uploadRouter              (Phase 14 Slice B)
 *   /api/v1/notifications/*  -> notificationRouter        (Phase 12 email + v20 in-app inbox)
 *
 * Kebab-case for multi-word paths (matches URL convention, Section 6
 * of the master handoff). Plural collection names within a feature
 * ("/quote-requests" is a collection; "/quote-requests/:id" is a
 * resource).
 *
 * ADMIN NAMESPACE - PHASE 8.3 SUB-MOUNT, PHASE 13 EXPANSION
 *
 *   Phase 8.3 introduces the first admin-namespaced mount:
 *   `/admin/matching`. Phase 13 will grow the admin surface
 *   substantially (users, catalog, moderation queue, platform-config).
 *   Each will be its own router mounted at its own sub-prefix under
 *   `/admin`.
 *
 *   Mounting `matchingAdminRouter` at `/admin/matching` (not at
 *   `/admin`) now means Phase 13's additions are strictly additive:
 *   new router files, new import lines, new `.use()` lines. No
 *   relocation of this router, no URL changes for existing admin
 *   consumers.
 *
 * PROVIDER ROUTER SCOPE
 *
 *   `providerRouter` owns both the self-scoped profile endpoints
 *   (`GET|PATCH /provider/profile`) and the lead read endpoints
 *   (`GET|POST /provider/leads/*`, delegated to `matchingLeadRouter`),
 *   plus the provider-side quotation submission surface (`POST|GET
 *   /provider/quotations/*`, delegated to `quotationProviderRouter`).
 *   Everything under `/provider/*` requires
 *   `authenticate + authorize('provider')`, and that invariant is
 *   visible at the mount line below.
 *
 * QUOTATIONS - TWO ROUTERS, TWO MOUNTS
 *
 *   Phase 9's quotation surface is split across two trust boundaries:
 *
 *     - `quotationProviderRouter` (provider actions: submit, list-own,
 *       detail) is mounted under `/provider/quotations/*` via the
 *       provider router - see the `/provider` mount below.
 *
 *     - `quotationCustomerRouter` (customer actions: view, best-value,
 *       reject, accept) is mounted directly at `/quotations/*` here.
 *       The nested list endpoint (`/quote-requests/:qrId/items/
 *       :itemId/quotations`) is delegated from the quote-request
 *       router and is intentionally NOT part of this aggregator's
 *       direct mounts.
 *
 * PAYMENTS - MIXED AUTH POSTURE ON ONE PREFIX
 *
 *   `paymentRouter` mounts a mix of authenticated and public endpoints
 *   under `/payments/*`:
 *
 *     - Authenticated (auth or provider-only): the two checkout
 *       initiation endpoints and the two order reads.
 *
 *     - Public: the PayPal webhook receiver (its authentication IS
 *       the PayPal signature, verified inside the service) and the
 *       return/cancel redirect endpoints (PayPal redirects the user's
 *       browser to them; the actual ownership check happens on the
 *       frontend).
 *
 *   The mix is intentional - one feature, one prefix. See
 *   `payment.routes.ts` for the per-route middleware chains.
 *
 * REVIEWS - MIXED AUTH POSTURE ON ONE PREFIX (PHASE 11)
 *
 *   `reviewRouter` follows the same one-feature-one-prefix posture as
 *   payments. Under `/reviews/*` it mounts:
 *
 *     - Public: `GET /` (provider-scoped list; `?providerId=` required).
 *       The service forces `status: 'published'` so a caller cannot
 *       leak a pending/flagged review.
 *
 *     - Customer-only: `POST /` (create), `GET /me` (own history),
 *       `PATCH /:id` (edit within 7-day window), `DELETE /:id`
 *       (soft-delete).
 *
 *     - Provider-only: `POST /:id/reply` (one reply per review).
 *
 *     - Provider-or-admin: `POST /:id/flag`. No `authorize(...)` gate -
 *       the service's ownership check enforces the two-role rule and
 *       rejects a customer with a 404 (not 403).
 *
 *     - Any-auth: `GET /:id`. Role-aware ownership in the service.
 *
 *   See `review.routes.ts` for the per-route middleware chains, and
 *   the "ROUTE ORDERING - STATIC BEFORE PARAM" note there for why
 *   `GET /me` is declared before `GET /:id`.
 *
 * UPLOADS - CROSS-CUTTING, ANY AUTHENTICATED ROLE (PHASE 14 SLICE B)
 *
 *   `uploadRouter` is mounted at `/uploads/*` and exposes one endpoint
 *   today: `POST /uploads/sign`, which returns a signed upload request
 *   for direct-to-Cloudinary uploads.
 *
 *   The mount is NOT nested under a feature prefix (`/cart/uploads`,
 *   `/provider/uploads`) because uploads are a cross-cutting concern -
 *   customers attach photos to cart items today, providers will
 *   attach verification documents in a future slice, and admins may
 *   attach moderation evidence in Phase 13. None of those features
 *   own the upload flow; they all consume the same signature
 *   endpoint.
 *
 *   Auth posture: signed-in, any role. The route mounts `authenticate`
 *   but no `authorize(...)` gate - a signed-out visitor has no
 *   business requesting upload credentials, but every signed-in role
 *   does. Per-role gating (if it ever becomes necessary) belongs
 *   inside the consuming feature's mutation, not on the signature
 *   endpoint.
 *
 * NOTIFICATIONS - PHASE 12 EMAIL + v20 IN-APP INBOX
 *
 *   `notificationRouter` is mounted at `/notifications/*` and exposes
 *   the caller's inbox surface:
 *
 *     - GET  /                   -- paginated list, newest first
 *     - GET  /unread-count       -- bell badge count
 *     - POST /mark-read          -- mark read (specific ids or all)
 *     - GET  /preferences        -- read preferences
 *     - PATCH /preferences       -- update preferences
 *
 *   Auth posture: signed-in, any role. Same reasoning as uploads -
 *   every signed-in user has an inbox and can hold preferences. No
 *   `authorize(...)` gate.
 *
 *   The producer side lives in the worker (see
 *   `apps/worker/src/jobs/notification.job.ts`); the API's
 *   `notification.service.ts` dispatches and persists. This router
 *   is the read/write HTTP surface on the persisted rows.
 */

import { Router } from 'express';

import { findDefaultCityIdForUser } from '../modules/address/address.service';
import { createGeoContextResolver } from '../modules/geo/geo.service';
import { optionalAuthenticate } from '../shared/middleware/authenticate';
import { createGeoContextMiddleware } from '../shared/middleware/geoContext';

import { addressRouter } from '../modules/address/address.routes';
import { matchingAdminRouter } from '../modules/admin/matching.admin.routes';
import { authRouter } from '../modules/auth/auth.routes';
import { cartRouter } from '../modules/cart/cart.routes';
import { catalogRouter } from '../modules/catalog/catalog.routes';
import { geoRouter } from '../modules/geo/geo.routes';
import { notificationRouter } from '../modules/notification/notification.routes';
import { paymentRouter } from '../modules/payment/payment.routes';
import { providerRouter } from '../modules/provider/provider.routes';
import { quotationCustomerRouter } from '../modules/quotation/quotation-customer.routes';
import { quoteRequestRouter } from '../modules/quote-request/quote-request.routes';
import { reviewRouter } from '../modules/review/review.routes';
import { uploadRouter } from '../modules/upload/upload.routes';

// -----------------------------------------------------------------------------
// Dependency-injected middleware wiring (runs once at module load)
//
// The geo middleware factory takes a resolver; the resolver factory
// takes a "find default city for user" function. Both are constructed
// here, once, and reused for every request - the middleware instance
// is stateless, so this is safe.
//
// Why not inline the two calls at the `routes.use(...)` site below?
// Because they would then be constructed on every read of this module
// by a module loader (in theory - in practice Node caches modules, but
// the intent-revealing name at the top of the file is worth it, and it
// gives us one obvious place to add future cross-cutting middleware).
// -----------------------------------------------------------------------------

const geoResolver = createGeoContextResolver({
  findDefaultCityIdForUser,
});

const geoContext = createGeoContextMiddleware({
  resolve: geoResolver,
});

// -----------------------------------------------------------------------------
// Router
// -----------------------------------------------------------------------------

export const routes = Router();

// -- Cross-cutting request-scoped middleware (order matters) ----------------

routes.use(optionalAuthenticate);
routes.use(geoContext);

// -- Feature routers ---------------------------------------------------------

// Phase 2 - Authentication, Identity & Roles
routes.use('/auth', authRouter);

// Phase 3 - Geo-Location Routing & Address Book
routes.use('/geo', geoRouter);
routes.use('/addresses', addressRouter);

// Phase 4 - Catalog: Categories, Services, Banners
routes.use('/catalog', catalogRouter);

// Phase 5 - Quote Cart & Quote Request Submission
routes.use('/cart', cartRouter);
routes.use('/quote-requests', quoteRequestRouter);

// Phase 8.1 - Provider profile (self-scoped, provider-only)
// Phase 8.2 - Provider lead read endpoints (delegated from providerRouter)
// Phase 9  - Provider-side quotation submission (delegated from providerRouter)
routes.use('/provider', providerRouter);

// Phase 8.3 - Admin matching surface (rerun endpoint)
// Phase 13 will add /admin/users, /admin/catalog, etc. as sibling mounts.
routes.use('/admin/matching', matchingAdminRouter);

// Phase 9 - Customer-side quotation actions (view / best-value /
// reject / accept). The nested LIST endpoint lives under
// /quote-requests/:qrId/items/:itemId/quotations - delegated from
// `quoteRequestRouter`, not mounted here.
routes.use('/quotations', quotationCustomerRouter);

// Phase 10 - Payments (PayPal checkout, order reads, webhook receiver).
// Mixed auth posture - see the PAYMENTS note in the file header.
routes.use('/payments', paymentRouter);

// Phase 11 - Reviews (create / read / edit / delete / reply / flag).
// Mixed auth posture - see the REVIEWS note in the file header.
// `GET /me` is declared before `GET /:id` inside reviewRouter to keep
// `/reviews/me` from matching the param route - see review.routes.ts.
routes.use('/reviews', reviewRouter);

// Phase 14 Slice B - Uploads (Cloudinary signature generation).
// Cross-cutting, any authenticated role - see the UPLOADS note in the
// file header for why this is not nested under a feature prefix.
routes.use('/uploads', uploadRouter);

// Phase 12 email + v20 in-app inbox - Notifications.
// Signed-in, any role - see the NOTIFICATIONS note in the file header.
// The producer side lives in the worker; this mount is the
// read/write HTTP surface on the persisted rows.
routes.use('/notifications', notificationRouter);

// -- Future mount points (uncomment as features land) ------------------------
//
// Each line becomes live when its module exists. Keeping them as
// comments (instead of importing non-existent files) is what lets this
// file compile today. When a feature lands, import its router at the
// top of the file, then uncomment its line below.
//
// routes.use('/subscriptions', subscriptionRouter);
// routes.use('/admin', adminRouter);

// -----------------------------------------------------------------------------
// Version info (diagnostic)
// -----------------------------------------------------------------------------

/**
 * Exposed so that `/api/v1` - hit directly, without a subpath - returns
 * something useful instead of a 404. Helps clients and health checks
 * confirm the API version and that the aggregator is mounted.
 *
 * Phase 13's admin console will read this too, to display "API v1" in
 * its status panel without hardcoding the string.
 */
export const API_VERSION = 'v1' as const;