/**
 * @businessplus/api - top-level route aggregator
 *
 * Single mount point for every feature router AND the cross-cutting
 * request-scoped middleware that every `/api/v1/*` request needs.
 *
 * WHY AN AGGREGATOR INSTEAD OF MOUNTING FEATURE ROUTERS DIRECTLY IN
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
 *   /api/v1/auth/*          -> authRouter              (Phase 2)
 *   /api/v1/geo/*           -> geoRouter               (Phase 3)
 *   /api/v1/addresses/*     -> addressRouter           (Phase 3)
 *   /api/v1/catalog/*       -> catalogRouter           (Phase 4)
 *   /api/v1/cart/*          -> cartRouter              (Phase 5)
 *   /api/v1/quote-requests/* -> quoteRequestRouter     (Phase 5-6)
 *   /api/v1/provider/*      -> providerRouter          (Phase 8.1 profile; 8.2 leads; 9 quotations)
 *   /api/v1/admin/cities/*  -> adminCityRouter         (Phase 13 admin city management)
 *   /api/v1/admin/city-catalog/* -> adminCityCatalogRouter (Phase 13 admin catalog search)
 *   /api/v1/admin/countries/* -> adminCountryRouter    (Phase 13 admin country management)
 *   /api/v1/admin/matching/* -> matchingAdminRouter    (Phase 8.3 rerun)
 *   /api/v1/admin/pages/*   -> adminPageRouter         (Content CMS admin CRUD)
 *   /api/v1/admin/providers/* -> adminProviderRouter   (Phase 13 admin provider verification)
 *   /api/v1/admin/users/*   -> adminUserRouter         (Phase 13 admin user management)
 *   /api/v1/quotations/*    -> quotationCustomerRouter (Phase 9 customer actions)
 *   /api/v1/payments/*      -> paymentRouter           (Phase 10)
 *   /api/v1/reviews/*       -> reviewRouter            (Phase 11)
 *   /api/v1/uploads/*       -> uploadRouter            (Phase 14 Slice B)
 *   /api/v1/notifications/* -> notificationRouter      (Phase 12 email + v20 in-app inbox)
 *   /api/v1/pages/*         -> pageRouter              (Content CMS - public read)
 *
 *   Kebab-case for multi-word paths (matches URL convention, Section 6
 *   of the master handoff). Plural collection names within a feature
 *   ("/quote-requests" is a collection; "/quote-requests/:id" is a
 *   resource).
 *
 * ADMIN NAMESPACE - PHASE 8.3 SUB-MOUNT, PHASE 13 EXPANSION
 *
 *   Phase 8.3 introduced the first admin-namespaced mount:
 *   `/admin/matching`. The Content CMS admin CRUD (`/admin/pages`)
 *   followed in v27. Admin user management (`/admin/users`) is the
 *   third mount under `/admin`, shipped in v29. Admin provider
 *   verification (`/admin/providers`) is the fourth, shipped in v30.
 *   Admin country management (`/admin/countries`) is the fifth,
 *   shipped in v30. Admin city management (`/admin/cities`) is the
 *   sixth, shipped in the City CRUD slice. Admin city-CATALOG search
 *   (`/admin/city-catalog`) is the seventh, shipped in the same
 *   slice as a companion READ-ONLY reference surface -- the data
 *   source the city picker draws its candidates from.
 *
 *   Phase 13 will continue to grow the admin surface substantially
 *   (catalog, moderation queue, platform-config). Each will be its
 *   own router mounted at its own sub-prefix under `/admin`.
 *
 *   Mounting each admin router at its OWN sub-prefix (not at
 *   `/admin`) means additions are strictly additive: new router
 *   files, new import lines, new `.use()` lines. No relocation of
 *   existing routers, no URL changes for existing admin consumers.
 *   The commented-out `routes.use('/admin', adminRouter)` line in the
 *   future-mounts section below is a placeholder for a hypothetical
 *   umbrella router; individual admin concerns are mounted directly
 *   at their specific sub-prefixes today.
 *
 * CONTENT CMS (PUBLIC READ + ADMIN CRUD)
 *
 *   Two routers share the Content CMS:
 *
 *     - `pageRouter` at `/pages` -- PUBLIC read surface. Single
 *       endpoint: `GET /pages/:slug` returns a published Page. No
 *       authentication. The platform's legal and informational pages
 *       must be crawlable and shareable. See `page.controller.ts`
 *       "WHY THE READ IS UNGATED".
 *
 *     - `adminPageRouter` at `/admin/pages` -- ADMIN CRUD surface.
 *       Eight endpoints (list, detail, create, update, publish,
 *       unpublish, rename slug, delete). Every route is behind
 *       `authenticate + authorize('admin')`. See
 *       `admin-page.routes.ts` for the per-route chains.
 *
 *   The split mirrors the codebase's convention for admin-namespaced
 *   concerns (see `modules/admin/matching.admin.routes.ts`), and it
 *   makes the security boundary greppable: every handler in
 *   `page.controller.ts` is public; every handler in
 *   `admin-page.controller.ts` assumes an admin has already passed
 *   the routes-layer gate.
 *
 * ADMIN USER MANAGEMENT
 *
 *   `adminUserRouter` at `/admin/users` -- ADMIN user management
 *   surface. Five endpoints (list, detail, suspend, reinstate,
 *   change role). Every route is behind
 *   `authenticate + authorize('admin')`.
 *
 *   The service layer enforces four additional guards beyond the
 *   route gate, because "is an admin?" and "should this admin be
 *   allowed to act on THIS user?" are different questions:
 *
 *     - cannot suspend yourself (`CANNOT_SUSPEND_SELF`)
 *     - cannot change your own role (`CANNOT_CHANGE_OWN_ROLE`)
 *     - cannot remove the last active admin (`LAST_ADMIN`)
 *     - cannot act on a deleted user (`USER_DELETED`)
 *
 *   See `admin-user.service.ts` "THE FIVE GUARDS" for the ordering
 *   rationale and `admin-user.repository.ts` "THE ONE REAL RACE
 *   CONDITION" for the accepted TOCTOU window on the last-admin
 *   check.
 *
 * ADMIN PROVIDER VERIFICATION
 *
 *   `adminProviderRouter` at `/admin/providers` -- ADMIN provider
 *   verification surface. Four endpoints (list, detail, verify,
 *   reject). Every route is behind
 *   `authenticate + authorize('admin')`.
 *
 *   The service layer enforces an ordered guard set beyond the
 *   route gate:
 *
 *     - cannot act on yourself (`CANNOT_ACT_ON_SELF`)
 *     - cannot re-verify an already-verified provider
 *       (`ALREADY_VERIFIED`)
 *     - cannot re-reject an already-rejected provider
 *       (`ALREADY_REJECTED`)
 *     - cannot act on a missing provider (`PROVIDER_NOT_FOUND`)
 *
 *   The verification state (`verificationStatus`) is orthogonal to
 *   provider availability (`status`). Both are filtered as
 *   independent tab rows on the admin list. See
 *   `admin-provider.service.ts` "THE FOUR GUARDS" and the state-
 *   machine diagram in that file's header.
 *
 *   NOTIFICATION ON VERIFY / REJECT IS NOT YET WIRED. The queue
 *   contract (`@businessplus/shared-types/queues.ts`) has no
 *   notification job for provider verification. Adding one is a
 *   cross-package change (contract + worker handler + preference
 *   key) and is tracked as a follow-up slice. Until then, the
 *   provider learns the decision by refreshing their dashboard.
 *
 *   The matching-engine gate ("only verified providers receive
 *   leads") is deliberately NOT coupled to this slice. Adding it is
 *   a one-line change to the matching repository and ships
 *   independently.
 *
 * ADMIN COUNTRY MANAGEMENT
 *
 *   `adminCountryRouter` at `/admin/countries` -- ADMIN country
 *   management surface. Four endpoints (list, detail, create,
 *   update). Every route is behind
 *   `authenticate + authorize('admin')`.
 *
 *   NO DELETE ENDPOINT. Deactivating a country
 *   (`PATCH { isActive: false }`) is the terminal operation --
 *   a hard delete would orphan the country's cities, and the
 *   `isActive` flag already serves the market-retirement use case
 *   without destroying history. See the shared-types file
 *   `admin-country.ts` "NO DELETE ENDPOINT" for the full argument.
 *
 *   The service layer enforces an ordered guard set beyond the
 *   route gate:
 *
 *     - cannot act on a missing country (`COUNTRY_NOT_FOUND`)
 *     - cannot change a country's ISO code after creation
 *       (`COUNTRY_CODE_IMMUTABLE`)
 *     - cannot use a code another country already owns
 *       (`COUNTRY_CODE_CONFLICT`, create-only)
 *     - cannot use a slug another country already owns
 *       (`COUNTRY_SLUG_CONFLICT`)
 *
 *   `Country.isActive` and `City.isActive` are independent. The
 *   cascade -- deactivating a country hides its cities from public
 *   surfaces -- is enforced at the READ layer (the Web app's
 *   `fetchAllCitiesGrouped` fans out per active country), not by
 *   writing to City documents. See `admin-country.ts` "COUNTRY vs
 *   CITY -- SOFT CASCADE ON isActive" for why.
 *
 *   The sibling City CRUD slice shipped in the City CRUD session --
 *   see ADMIN CITY MANAGEMENT below.
 *
 * ADMIN CITY MANAGEMENT
 *
 *   `adminCityRouter` at `/admin/cities` -- ADMIN city management
 *   surface. Four endpoints (list, detail, create, update). Every
 *   route is behind `authenticate + authorize('admin')`.
 *
 *   NO DELETE ENDPOINT. Deactivating a city
 *   (`PATCH { isActive: false }`) is the terminal operation, same
 *   posture as the country slice. A hard delete orphans every
 *   provider profile whose `cityId` points at the city and removes
 *   a market from every public surface without leaving a
 *   recoverable record. See the shared-types file `admin-city.ts`
 *   "NO DELETE ENDPOINT" for the full argument.
 *
 *   NO PICKER, NO ENABLE. Unlike the country slice, this router
 *   has no enable-picker and no unified enable action. Cities are
 *   NOT drawn from a canonical world list -- the operator types
 *   each city by hand. See `admin-city.controller.ts` "NO PICKER,
 *   NO ENABLE" for the reasoning.
 *
 *   The service layer enforces an ordered guard set beyond the
 *   route gate:
 *
 *     - cannot act on a missing city (`CITY_NOT_FOUND`)
 *     - cannot re-parent a city to a different country after
 *       creation (`CITY_COUNTRY_IMMUTABLE`)
 *     - cannot use a slug another city in the SAME country already
 *       owns (`CITY_SLUG_CONFLICT`)
 *     - cannot create a city under a missing parent country
 *       (`PARENT_COUNTRY_NOT_FOUND`, create-only)
 *     - cannot create a city under an INACTIVE parent country
 *       (`PARENT_COUNTRY_NOT_ACTIVE`, create-only)
 *
 *   The `PARENT_COUNTRY_*` prefix (not `COUNTRY_*`) keeps this
 *   service's error-code union disjoint from `AdminCountryError`'s,
 *   so `errorHandler` can map by code alone. See the service
 *   header's "WHY PARENT_COUNTRY_* AND NOT COUNTRY_*" note.
 *
 *   Slug uniqueness is PER COUNTRY, not global -- see the City
 *   model header. Two cities in DIFFERENT countries may legitimately
 *   share a slug.
 *
 * ADMIN CITY CATALOG (REFERENCE DATA)
 *
 *   `adminCityCatalogRouter` at `/admin/city-catalog` -- ADMIN
 *   city-catalog SEARCH surface. ONE endpoint:
 *
 *     GET /api/v1/admin/city-catalog?countryCode=NP&q=kat&limit=20
 *
 *   Behind `authenticate + authorize('admin')`.
 *
 *   This is a READ-ONLY surface over the `city_catalog` collection
 *   -- the ~34,000-place GeoNames reference list seeded by
 *   `seed-city-catalog.ts`. The catalog is the CANDIDATE POOL an
 *   operator searches when adopting a new market; it is NOT a list
 *   of markets the platform operates in.
 *
 *   The split between this router and `adminCityRouter` mirrors the
 *   data-model split between `city_catalog` (reference, read-only,
 *   large) and `cities` (operational, admin-writable, small):
 *
 *     - `adminCityRouter` writes to `cities` (adopted markets).
 *     - `adminCityCatalogRouter` searches `city_catalog` (candidate
 *       places), and never writes anything.
 *
 *   NO WRITE ENDPOINTS. Adopting a catalog row is a CREATE on
 *   `/admin/cities` (with `catalogRef` set to the catalog row's
 *   id) -- not a mutation of the catalog row itself. See
 *   `admin-city-catalog.repository.ts` "WHY THIS REPOSITORY HAS NO
 *   WRITE METHODS" and `admin-city-catalog.controller.ts` "WHY THIS
 *   IS THE SMALLEST CONTROLLER IN THE ADMIN CONSOLE" for the same
 *   reasoning at the other two layers.
 *
 *   WHY `/admin/city-catalog` AND NOT `/admin/cities/catalog`: the
 *   catalog is conceptually a DISTINCT RESOURCE from adopted cities
 *   (different collection, different mutability, different lifecycle).
 *   Mounting it as a sibling of `/admin/cities` -- matching how
 *   `/admin/matching`, `/admin/pages`, and `/admin/providers` are
 *   each their own sub-prefix -- keeps the resource boundaries
 *   visible in the URL structure. Nesting it under
 *   `/admin/cities/catalog` would imply a sub-resource relationship
 *   that does not exist.
 *
 *   WHY THE CATALOG IS ADMIN-ONLY: exposing the full ~34k-row
 *   reference list to public callers would leak the platform's
 *   expansion roadmap (every country and city we COULD operate in)
 *   with no benefit -- the public geo picker reads from
 *   `GET /geo/cities`, which returns ADOPTED markets only.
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
 *   payment.routes.ts for the per-route middleware chains.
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
 * NOTIFICATIONS - PHASE 12 EMAIL + V20 IN-APP INBOX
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
 *   apps/worker/src/jobs/notification.job.ts); this mount is the
 *   read/write HTTP surface on the persisted rows.
 */

import { Router } from 'express';

import { findDefaultCityIdForUser } from '../modules/address/address.service';
import { createGeoContextResolver } from '../modules/geo/geo.service';
import { optionalAuthenticate } from '../shared/middleware/authenticate';
import { createGeoContextMiddleware } from '../shared/middleware/geoContext';

import { addressRouter } from '../modules/address/address.routes';
import { adminCityRouter } from '../modules/admin/admin-city.routes';
import { adminCityCatalogRouter } from '../modules/admin/admin-city-catalog.routes';
import { adminCountryRouter } from '../modules/admin/admin-country.routes';
import { adminPageRouter } from '../modules/admin/admin-page.routes';
import { adminProviderRouter } from '../modules/admin/admin-provider.routes';
import { adminUserRouter } from '../modules/admin/admin-user.routes';
import { matchingAdminRouter } from '../modules/admin/matching.admin.routes';
import { authRouter } from '../modules/auth/auth.routes';
import { cartRouter } from '../modules/cart/cart.routes';
import { catalogRouter } from '../modules/catalog/catalog.routes';
import { geoRouter } from '../modules/geo/geo.routes';
import { notificationRouter } from '../modules/notification/notification.routes';
import { pageRouter } from '../modules/page/page.routes';
import { paymentRouter } from '../modules/payment/payment.routes';
import { providerRouter } from '../modules/provider/provider.routes';
import { quotationCustomerRouter } from '../modules/quotation/quotation-customer.routes';
import { quoteRequestRouter } from '../modules/quote-request/quote-request.routes';
import { reviewRouter } from '../modules/review/review.routes';
import { uploadRouter } from '../modules/upload/upload.routes';

// -----------------------------------------------------------------------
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
// -----------------------------------------------------------------------

const geoResolver = createGeoContextResolver({
  findDefaultCityIdForUser,
});

const geoContext = createGeoContextMiddleware({
  resolve: geoResolver,
});

// -----------------------------------------------------------------------
// Router
// -----------------------------------------------------------------------

export const routes = Router();

// -- Cross-cutting request-scoped middleware (order matters) ------------

routes.use(optionalAuthenticate);
routes.use(geoContext);

// -- Feature routers ----------------------------------------------------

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
// Content CMS admin CRUD surface (list, detail, create, update,
// publish, unpublish, rename, delete).
// Admin provider verification surface (list, detail, verify, reject).
// Admin user management surface (list, detail, suspend, reinstate,
// change role).
// Admin country management surface (list, detail, create, update).
//   -- no delete; deactivation is the terminal operation.
// Admin city management surface (list, detail, create, update).
//   -- no delete; deactivation is the terminal operation.
//   -- no picker, no enable; cities are typed by hand.
// Admin city-catalog SEARCH surface (one GET endpoint).
//   -- read-only reference data; no write endpoints.
//   -- the data source the city picker draws candidates from.
// Phase 13 will add /admin/catalog, /admin/moderation,
// /admin/platform-config, etc. as sibling mounts under `/admin`.
// Each admin concern mounts at its own sub-prefix -- additions are
// strictly additive, no relocation of existing routers.
routes.use('/admin/cities', adminCityRouter);
routes.use('/admin/city-catalog', adminCityCatalogRouter);
routes.use('/admin/countries', adminCountryRouter);
routes.use('/admin/matching', matchingAdminRouter);
routes.use('/admin/pages', adminPageRouter);
routes.use('/admin/providers', adminProviderRouter);
routes.use('/admin/users', adminUserRouter);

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

// Content CMS - public read surface.
// Single endpoint: `GET /pages/:slug` returns a published Page.
// No auth - the platform's legal and informational pages must be
// crawlable and shareable. See page.controller.ts "WHY THE READ IS
// UNGATED" for the full reasoning.
//
// The matching ADMIN CRUD router (`adminPageRouter`) is mounted
// under `/admin/pages` in the ADMIN NAMESPACE section above.
routes.use('/pages', pageRouter);

// -- Future mount points (uncomment as features land) -------------------
//
// Each line becomes live when its module exists. Keeping them as
// comments (instead of importing non-existent files) is what lets this
// file compile today. When a feature lands, import its router at the
// top of the file, then uncomment its line below.
//
// routes.use('/subscriptions', subscriptionRouter);
// routes.use('/admin', adminRouter);

// -----------------------------------------------------------------------
// Version info (diagnostic)
// -----------------------------------------------------------------------

/**
 * Exposed so that `/api/v1` - hit directly, without a subpath - returns
 * something useful instead of a 404. Helps clients and health checks
 * confirm the API version and that the aggregator is mounted.
 *
 * Phase 13's admin console will read this too, to display "API v1" in
 * its status panel without hardcoding the string.
 */
export const API_VERSION = 'v1' as const;