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
 *   /api/v1/admin/banners/* -> adminBannerRouter       (Admin banner CRUD)
 *   /api/v1/admin/blogs/*   -> adminBlogRouter         (Admin blog CMS CRUD)
 *   /api/v1/admin/categories/* -> adminCategoryRouter  (Admin category taxonomy CRUD)
 *   /api/v1/admin/cities/*  -> adminCityRouter         (Phase 13 admin city management)
 *   /api/v1/admin/city-catalog/* -> adminCityCatalogRouter (Phase 13 admin catalog search)
 *   /api/v1/admin/countries/* -> adminCountryRouter    (Phase 13 admin country management)
 *   /api/v1/admin/homepage-config/* -> adminHomepageConfigRouter (Admin homepage content singleton)
 *   /api/v1/admin/matching/* -> matchingAdminRouter    (Phase 8.3 rerun)
 *   /api/v1/admin/media/*   -> adminMediaRouter        (Admin media console)
 *   /api/v1/admin/moderation/* -> adminModerationRouter (Admin moderation queue)
 *   /api/v1/admin/pages/*   -> adminPageRouter         (Content CMS admin CRUD)
 *   /api/v1/admin/platform-config/* -> adminPlatformConfigRouter (Admin platform config singleton)
 *   /api/v1/admin/pricing/* -> adminPricingRouter      (Phase 13 admin pricing management)
 *   /api/v1/admin/providers/* -> adminProviderRouter   (Phase 13 admin provider verification)
 *   /api/v1/admin/services/* -> adminServiceRouter     (Admin service catalog CRUD)
 *   /api/v1/admin/users/*   -> adminUserRouter         (Phase 13 admin user management)
 *   /api/v1/quotations/*    -> quotationCustomerRouter (Phase 9 customer actions)
 *   /api/v1/payments/*      -> paymentRouter           (Phase 10)
 *   /api/v1/reviews/*       -> reviewRouter            (Phase 11)
 *   /api/v1/uploads/*       -> uploadRouter            (Phase 14 Slice B)
 *   /api/v1/notifications/* -> notificationRouter      (Phase 12 email + v20 in-app inbox)
 *   /api/v1/homepage-config/* -> homepageConfigRouter  (Public homepage-config read)
 *   /api/v1/pages/*         -> pageRouter              (Content CMS - public read)
 *   /api/v1/blogs/*         -> blogRouter              (Blog CMS - public read)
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
 *   slice as a companion READ-ONLY reference surface. Admin PRICING
 *   management (`/admin/pricing`) is the eighth, shipped in the
 *   pricing editor slice -- the operator console for the per-country
 *   price books that gate premium monetization. Admin MEDIA
 *   management (`/admin/media`) is the ninth -- the platform-wide
 *   asset console, shipped as the first slice after the pricing
 *   version-history work. Admin MODERATION (`/admin/moderation`) is
 *   the tenth -- the review queue over the anti-bypass pipeline's
 *   audit trail, shipped in the moderation slice. Admin PLATFORM
 *   CONFIG (`/admin/platform-config`) is the eleventh -- the
 *   singleton editor for the platform mode and the global tunables,
 *   shipped in the platform-config slice. Admin CATEGORY management
 *   (`/admin/categories`) is the twelfth -- the taxonomy editor,
 *   shipped in the catalog-taxonomy slice. Admin SERVICE management
 *   (`/admin/services`) is the thirteenth -- the catalog-item editor,
 *   shipped in the same catalog-taxonomy sequence. Admin BANNER
 *   management (`/admin/banners`) is the fourteenth -- the
 *   marketing-owned ad-slot editor that closes the last of the three
 *   write paths the public catalog reads from. Admin HOMEPAGE CONFIG
 *   (`/admin/homepage-config`) is the fifteenth -- the SECOND
 *   singleton on the platform (after `platform-config`), and the
 *   first surface that makes marketing-authored copy editable WITHOUT
 *   turning the homepage into a page-builder. Admin BLOG
 *   (`/admin/blogs`) is the sixteenth -- the editorial CMS for the
 *   public blog surface, closing the last remaining hardcoded
 *   content on the marketing homepage (the `<BlogsRow>` section).
 *   See "TWO SINGLETONS, ONE PATTERN" below.
 *
 *   TWO DISTINCT MILESTONES, BOTH NOW GROWING. The platform-config
 *   slice closed the SIDEBAR milestone: every "Soon" entry that was
 *   a placeholder for an admin slice pointed at a live route, and
 *   the `href: undefined` convention in `AdminSidebar.tsx` was
 *   retired for that repo state. The capability-gap sequence that
 *   followed opened a DIFFERENT milestone: filling documented
 *   gaps that never had a sidebar entry at all. The taxonomy
 *   (`categories` / `services` / `service_areas`) was seed-only up
 *   to those slices -- editable by editing `seed-catalog.ts` and
 *   re-running, not by an operator through the console. Categories
 *   was the first gap closed; Services was the second; Banners was
 *   the first NON-taxonomy gap; Homepage Config closed a fourth class
 *   of gap: content that had NO seed-only precedent, that was
 *   simply hardcoded in the JSX with no admin surface ever
 *   contemplated. Blog closes a fifth: content that existed as
 *   MOCK DATA in the JSX (three hardcoded `<BlogsRow>` posts) with
 *   a full editorial CMS behind it. Each successive slice narrows
 *   the set of "things that require a code change to alter".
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
 * TWO SINGLETONS, ONE PATTERN
 *
 *   `platform-config` and `homepage-config` are the codebase's two
 *   singleton admin slices. They share a pattern file-for-file:
 *
 *     - The model declares `_id: 'singleton'` (string, not ObjectId).
 *     - The repository has exactly two functions: `findSingleton` and
 *       `updateSingleton` — no list, no filter, no pagination.
 *     - The service owns the patch builder, the empty-patch filter,
 *       and a `*_NOT_FOUND` (500) error for the missing-singleton
 *       case.
 *     - The controller exposes exactly two handlers, GET and PATCH,
 *       with no `:id` in the URL.
 *     - The router mounts at a bare resource path with two verbs.
 *
 *   The two slices differ ONLY in their payloads — platform-config
 *   carries operational toggles with derivations; homepage-config
 *   carries marketing copy with no cross-field rules. Neither needs
 *   a list endpoint, a delete endpoint, or an `:id` route. If a
 *   THIRD singleton ever lands, it should inherit this pattern
 *   wholesale; that would be the point at which a shared
 *   `createSingletonRouter` factory becomes worth extracting.
 *
 *   Until then, the two files coexist as siblings, each owning its
 *   own route prefix, each admin-only, each exempt from maintenance
 *   mode (otherwise there would be no way to leave maintenance
 *   mode).
 *
 * PUBLIC HOMEPAGE CONFIG (SPLIT FROM THE ADMIN SINGLETON)
 *
 *   The homepage-config singleton is exposed on TWO surfaces:
 *
 *     - `homepageConfigRouter` at `/homepage-config` -- PUBLIC
 *       read. One endpoint: `GET /homepage-config` returns the
 *       singleton. No authentication. The marketing homepage
 *       renders for anonymous visitors, which requires an
 *       unauthenticated read of the same data the admin console
 *       edits.
 *
 *     - `adminHomepageConfigRouter` at `/admin/homepage-config` --
 *       ADMIN CRUD. Two endpoints (GET, PATCH). Every route behind
 *       `authenticate + authorize('admin')`.
 *
 *   THE 401 BUG THAT MOTIVATED THE SPLIT. The v36 slice shipped the
 *   admin router with a router-level `router.use(authenticate)`,
 *   which gated the GET along with the PATCH. The public homepage
 *   called the admin GET, so anonymous visitors received a 401 and
 *   signed-in customers received a 403. The homepage was only ever
 *   verified from a signed-in admin tab, so the bug shipped silently.
 *
 *   THE FIX IS THE SAME SPLIT THE CONTENT CMS USES. `pageRouter`
 *   (public read at `/pages`) and `adminPageRouter` (admin CRUD at
 *   `/admin/pages`) share the Content CMS the same way. The security
 *   boundary stays greppable: everything under `/admin/*` is
 *   admin-only, and the sibling public router is the ONE
 *   unauthenticated read of the same underlying document.
 *
 *   THE SERVICE LAYER IS SHARED. Both controllers delegate to
 *   `admin-homepage-config.service.ts`. Duplicating the read into a
 *   parallel service would create two files that must stay
 *   byte-identical forever -- the first divergence would produce a
 *   silent inconsistency between what admins see and what the
 *   public homepage renders. ONE service, TWO exposure surfaces.
 *
 * CONTENT CMS (PUBLIC READ + ADMIN CRUD)
 *
 *   Two routers share the Content CMS:
 *
 *     - `pageRouter` at `/pages` -- PUBLIC read surface. Single
 *       endpoint: `GET /pages/:slug` returns a published Page. No
 *       authentication. The platform's legal and informational pages
 *       must be crawlable and shareable.
 *
 *     - `adminPageRouter` at `/admin/pages` -- ADMIN CRUD surface.
 *       Eight endpoints (list, detail, create, update, publish,
 *       unpublish, rename slug, delete). Every route is behind
 *       `authenticate + authorize('admin')`.
 *
 *   The split mirrors the codebase's convention for admin-namespaced
 *   concerns, and it makes the security boundary greppable: every
 *   handler in `page.controller.ts` is public; every handler in
 *   `admin-page.controller.ts` assumes an admin has already passed
 *   the routes-layer gate.
 *
 * BLOG CMS (PUBLIC READ + ADMIN CRUD)
 *
 *   Two routers share the Blog CMS:
 *
 *     - `blogRouter` at `/blogs` -- PUBLIC read surface. TWO
 *       endpoints:
 *         - `GET /blogs` returns a paginated list of published posts
 *           (optionally filtered by `?tag=`). Anonymous; the public
 *           /blog listing page consumes it.
 *         - `GET /blogs/:slug` returns a published post by slug. No
 *           authentication; drafts return 404.
 *       Blog has a PUBLIC LIST endpoint where Page does not -- see
 *       `blog.controller.ts` "WHY BLOG HAS A PUBLIC LIST (AND PAGE
 *       DOES NOT)" for the reasoning (a first-class listing page at
 *       /blog is a legitimate consumer need; the legal-doc CMS has
 *       no equivalent).
 *
 *     - `adminBlogRouter` at `/admin/blogs` -- ADMIN CRUD surface.
 *       Eight endpoints (list, detail, create, update, publish,
 *       unpublish, rename slug, delete). Every route is behind
 *       `authenticate + authorize('admin')`.
 *
 *   THE SPLIT MIRRORS THE CONTENT CMS EXACTLY. Public read on the
 *   unprefixed router; admin CRUD under `/admin/*`. The service
 *   layer (`modules/blog/blog.service.ts`) is shared by both
 *   controllers -- one service, two exposure surfaces. Same pattern
 *   as the Content CMS and the homepage-config singleton.
 *
 *   THE DIVERGENCES FROM PAGE are all editorial: author attribution
 *   stored verbatim (no FK to `users`), optional cover image
 *   (`coverImagePublicId: string | null`), freeform tags
 *   (`tags: string[]`, lowercase-normalized on write), a REQUIRED
 *   excerpt, and the public list endpoint. See
 *   `packages/shared-types/src/blog.ts` for the full wire contract
 *   and the design reasoning behind each divergence.
 *
 * ADMIN USER MANAGEMENT
 *
 *   `adminUserRouter` at `/admin/users` -- ADMIN user management
 *   surface. Five endpoints (list, detail, suspend, reinstate,
 *   change role). Every route is behind
 *   `authenticate + authorize('admin')`.
 *
 *   The service layer enforces four additional guards beyond the
 *   route gate:
 *
 *     - cannot suspend yourself (`CANNOT_SUSPEND_SELF`)
 *     - cannot change your own role (`CANNOT_CHANGE_OWN_ROLE`)
 *     - cannot remove the last active admin (`LAST_ADMIN`)
 *     - cannot act on a deleted user (`USER_DELETED`)
 *
 * ADMIN PROVIDER VERIFICATION
 *
 *   `adminProviderRouter` at `/admin/providers` -- ADMIN provider
 *   verification surface. Four endpoints (list, detail, verify,
 *   reject). Every route is behind
 *   `authenticate + authorize('admin')`.
 *
 *   The verification state (`verificationStatus`) is orthogonal to
 *   provider availability (`status`). Both are filtered as
 *   independent tab rows on the admin list.
 *
 *   NOTIFICATION ON VERIFY / REJECT IS NOT YET WIRED. The queue
 *   contract has no notification job for provider verification.
 *   Adding one is a cross-package change tracked as a follow-up.
 *
 *   The matching-engine gate ("only verified providers receive
 *   leads") is deliberately NOT coupled to this slice.
 *
 * ADMIN COUNTRY MANAGEMENT
 *
 *   `adminCountryRouter` at `/admin/countries` -- ADMIN country
 *   management surface. Six endpoints (list, detail, create,
 *   update, picker, enable). Every route is behind
 *   `authenticate + authorize('admin')`.
 *
 *   NO DELETE ENDPOINT. Deactivating a country
 *   (`PATCH { isActive: false }`) is the terminal operation.
 *
 *   `Country.isActive` and `City.isActive` are independent. The
 *   cascade -- deactivating a country hides its cities from public
 *   surfaces -- is enforced at the READ layer.
 *
 * ADMIN CITY MANAGEMENT
 *
 *   `adminCityRouter` at `/admin/cities` -- ADMIN city management
 *   surface. Four endpoints (list, detail, create, update). Every
 *   route is behind `authenticate + authorize('admin')`.
 *
 *   NO DELETE ENDPOINT. Deactivating a city
 *   (`PATCH { isActive: false }`) is the terminal operation.
 *
 *   Slug uniqueness is PER COUNTRY, not global.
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
 *   -- the ~34,000-place GeoNames reference list. The catalog is
 *   the CANDIDATE POOL an operator searches when adopting a new
 *   market; it is NOT a list of markets the platform operates in.
 *
 *   NO WRITE ENDPOINTS. Adopting a catalog row is a CREATE on
 *   `/admin/cities` (with `catalogRef` set).
 *
 * ADMIN PRICING MANAGEMENT
 *
 *   `adminPricingRouter` at `/admin/pricing` -- ADMIN pricing
 *   management surface. Six endpoints (list, detail, enable,
 *   update, activate, deactivate). Every route is behind
 *   `authenticate + authorize('admin')`.
 *
 *   NO DELETE ENDPOINT. Catalogs are never deleted -- the version
 *   history is a business record. Deactivation is the terminal
 *   operation.
 *
 *   THE STATE MACHINE: every country is in one of three states --
 *   `not_enabled` (no catalog exists), `draft` (catalog exists but
 *   is inactive), or `active` (catalog is live; providers can
 *   purchase). Four transitions:
 *
 *     enable      not_enabled -> draft
 *     activate    draft       -> active  (bumps version)
 *     deactivate  active      -> draft   (preserves version)
 *     update      draft       -> draft   (PATCH edits, draft-only)
 *
 *   WHY PATCH IS DRAFT-ONLY: a live catalog is an AGREEMENT with
 *   every customer who has already accepted it. Editing it in place
 *   would retroactively rewrite that agreement, and every version
 *   number would stop meaning anything. The admin must deactivate
 *   first, edit, and reactivate -- which forces a version bump. The
 *   discipline matches Stripe (you cannot edit a live Price) and
 *   Shopify Markets. See `admin-pricing.service.ts` "WHY PATCH IS
 *   DRAFT-ONLY".
 *
 *   VERSION HISTORY: every activation pushes a snapshot of the
 *   promoted state into `PricingCatalog.versions[]`. The `Order`
 *   model snapshots `pricingCatalogVersion` at checkout, so any
 *   historical order resolves to the exact price book it was priced
 *   against. See `PricingCatalog.model.ts` "WHY VERSION HISTORY
 *   LIVES EMBEDDED".
 *
 *   THE LIST READ IS COUNTRY-DRIVEN: `GET /admin/pricing` returns
 *   EVERY country in the platform (including `not_enabled` ones),
 *   joined with its catalog. This is the correct shape for the
 *   operator's workflow -- "which markets are still free, and which
 *   have pricing enabled?" -- and requires a LEFT OUTER join from
 *   countries into pricing_catalogs. See
 *   `admin-pricing.repository.ts` "THE LIST READ IS COUNTRY-DRIVEN".
 *
 *   SUBSCRIPTION CURRENCY GATE: the public read path
 *   (`payment/pricing.service.ts`) only offers subscriptions in
 *   currencies whose PayPal BILLING PLANS are provisioned. Today
 *   that is AED-only. Enabling `subscriptionEnabled` for a country
 *   in a currency without plans is a valid admin action, but
 *   providers see the "finalizing" state until plans ship. The two
 *   gates are independent by design.
 *
 * ADMIN MEDIA MANAGEMENT
 *
 *   `adminMediaRouter` at `/admin/media` -- ADMIN media console.
 *   Three endpoints (list, detail, delete). Every route is behind
 *   `authenticate + authorize('admin')`.
 *
 *   NO RESTORE, NO PURGE. The delete endpoint destroys the bytes on
 *   Cloudinary (irreversible) and soft-deletes the Mongo row. A
 *   worker sweep hard-deletes the row past a grace window. Exposing
 *   a manual "purge" to the console would let an operator skip the
 *   audit trail -- not built.
 *
 *   THE USER-SCOPED SIBLING: `/uploads/*` (see the UPLOADS note
 *   below) serves "show me MY assets"; `/admin/media/*` serves
 *   "show me ANYONE'S assets". Same collection, different ownership
 *   predicate -- and the ONLY thing distinguishing them at the
 *   boundary is the admin role.
 *
 *   THE STATUS FILTER IS THREE-VALUED: live | deleted | all. A
 *   boolean `includeDeleted` would collapse the last two and lose
 *   the "show me only the trash" workflow that operators run before
 *   a purge sweep or a GDPR response. See
 *   `shared-types/src/admin-media.ts` "STATUS FILTER -- THREE
 *   STATES, NOT TWO".
 *
 * ADMIN MODERATION
 *
 *   `adminModerationRouter` at `/admin/moderation` -- ADMIN review
 *   queue over the anti-bypass pipeline's audit trail. Three
 *   endpoints (list, detail, review). Every route is behind
 *   `authenticate + authorize('admin')`.
 *
 *   ONE-SHOT REVIEW: a log can be reviewed exactly once. A second
 *   review (from a stale view or a concurrent session) rejects with
 *   409 via `MODERATION_ALREADY_REVIEWED`. The model stores no
 *   "reviewed by whom" field, so permitting re-review would leave
 *   the audit trail unable to answer "which admin decided this?".
 *   See `admin-moderation.service.ts` "THE ONE-SHOT REVIEW
 *   CONTRACT".
 *
 *   THE REVIEW DECISION IS DURABLE, THE SIDE EFFECT IS DEFERRED:
 *   `restore_original` is persisted on the log, but the cross-module
 *   rewrite of the owning entity's content is a separate slice. The
 *   decision is recorded so the operator's judgment is not lost; the
 *   rewrite lands when the entity-write-back slice ships. See
 *   `ModerationLog.model.ts` "WHY REVIEW DECISION AND NOTE ARE
 *   PERSISTED".
 *
 *   THE PRODUCER IS SEPARATE: the pipeline (`shared/moderation/
 *   moderate.ts`) writes the logs; this router reads and reviews
 *   them. The two are not coupled -- a producer that stops writing
 *   does not break the queue, and a queue endpoint that is offline
 *   does not block content submission.
 *
 *   THE STATUS FILTER IS THREE-VALUED: pending | reviewed | all. A
 *   boolean `includeReviewed` would collapse the last two and lose
 *   the audit workflow that operators run to answer "what did we
 *   already decide?". Same reasoning as the media status filter --
 *   see Lesson #438 in the handoff.
 *
 * ADMIN PLATFORM CONFIG
 *
 *   `adminPlatformConfigRouter` at `/admin/platform-config` --
 *   ADMIN singleton editor for the platform mode and the global
 *   tunables. TWO endpoints (GET, PATCH). Every route is behind
 *   `authenticate + authorize('admin')`.
 *
 *   THE SINGLETON SHAPE: exactly one document exists (`_id:
 *   'singleton'`), created by `seed-config.ts` and NEVER overwritten
 *   on seed re-run. Consequently the router exposes no list route,
 *   no `:id` route, and no DELETE -- the URL is a bare resource
 *   path with two verbs. See `admin-platform-config.routes.ts`
 *   "WHY ONLY TWO ROUTES".
 *
 *   THE MODE-TO-FLAGS DERIVATION: the three monetization flags
 *   (`isQuoteRequestFree`, `subscriptionEnabled`,
 *   `creditSystemEnabled`) are the PRESET of `platformMode`. A
 *   PATCH that changes the mode re-derives all three from
 *   `PLATFORM_MODE_PRESETS` in `@businessplus/shared-config`.
 *   Setting a flag without `allowFlagOverride: true` is a 400 --
 *   the override path is guarded and audited. See
 *   `admin-platform-config.service.ts` "THE MODE-TO-FLAGS
 *   DERIVATION".
 *
 *   THE MODE-CHANGE AUDIT IS SELECTIVE: `lastModeChangeByUserId`
 *   and `lastModeChangedAt` are stamped ONLY when the mode ACTUALLY
 *   changes, not on every PATCH. A no-op PATCH that happens to send
 *   the same mode does not pollute the audit.
 *
 *   THE ADMIN CONSOLE IS EXEMPT FROM MAINTENANCE MODE: this router
 *   does NOT apply the `requireWritablePlatform` guard. The admin
 *   surface must remain writable during maintenance -- otherwise
 *   there would be no way to LEAVE maintenance mode. See
 *   `admin-platform-config.routes.ts` "WHY THE ADMIN CONSOLE IS
 *   EXEMPT FROM MAINTENANCE MODE".
 *
 * ADMIN CATEGORY MANAGEMENT
 *
 *   `adminCategoryRouter` at `/admin/categories` -- ADMIN category
 *   taxonomy surface. Five endpoints (list, detail, create, update,
 *   delete). Every route is behind
 *   `authenticate + authorize('admin')`.
 *
 *   THE FIRST CAPABILITY-GAP MOUNT. Unlike every other admin
 *   surface above, this one was NEVER a sidebar "Soon" placeholder
 *   -- the taxonomy was simply seed-only, with no console entry at
 *   all. `seed-catalog.ts` was the only writer for `categories`,
 *   `services`, and `service_areas`, which meant any content change
 *   went through editing the seed file and re-running.
 *
 *   HAS A DELETE ENDPOINT -- UNLIKE COUNTRIES, CITIES, AND PRICING.
 *   A category is pure taxonomy: it can be removed entirely IF
 *   nothing references it. The service layer enforces the
 *   precondition -- the delete is refused with 409
 *   `CATEGORY_IN_USE` when any service still references the
 *   category. Soft-hide remains available as
 *   `PATCH { isActive: false }`; DELETE is the destructive path and
 *   is deliberately narrower.
 *
 *   NO PAGINATION, NO QUERY FILTERS. Categories are a taxonomy, not
 *   a queue. The list endpoint returns every row (active and
 *   inactive) sorted by editorial `order`, decorated with each
 *   category's service count.
 *
 *   SLUG IS MUTABLE. The service re-checks uniqueness against every
 *   OTHER category before applying. Uniqueness is GLOBAL.
 *
 *   COMPANION FIX LANDED: `seed-catalog.ts` was changed from
 *   `$set` to `$setOnInsert` on every admin-owned field, matching
 *   `seed-config.ts`'s create-only pattern.
 *
 * ADMIN SERVICE MANAGEMENT
 *
 *   `adminServiceRouter` at `/admin/services` -- ADMIN service
 *   catalog surface. Five endpoints (list, detail, create, update,
 *   delete). Every route is behind
 *   `authenticate + authorize('admin')`.
 *
 *   THE SECOND CAPABILITY-GAP MOUNT.
 *
 *   THE SUMMARY / VIEW SPLIT. `GET /admin/services` returns
 *   `AdminServiceSummary[]` -- the row shape for the list, WITHOUT
 *   the heavy body fields (`description`, `formSchema`,
 *   `mediaPublicIds`, meta overrides). `GET /admin/services/:id`
 *   returns `AdminServiceView` -- the summary PLUS those fields.
 *
 *   THE CREATE-TIME SERVICEAREA FAN-OUT. A new service automatically
 *   gets one ServiceArea row per ACTIVE city, unpaused.
 *
 *   THE DELETE-TIME SERVICEAREA CASCADE. `DELETE /admin/services/:id`
 *   cascades every ServiceArea row for the service BEFORE deleting
 *   the service itself.
 *
 *   SLUG AND CATEGORYID ARE MUTABLE. Slug uniqueness is GLOBAL.
 *
 * ADMIN BANNER MANAGEMENT
 *
 *   `adminBannerRouter` at `/admin/banners` -- ADMIN banner CRUD
 *   surface. Five endpoints (list, detail, create, update, delete).
 *   Every route is behind `authenticate + authorize('admin')`.
 *
 *   THE FIRST NON-TAXONOMY CAPABILITY-GAP MOUNT. Categories and
 *   Services closed gaps in the catalog taxonomy. Banners closes a
 *   gap in MARKETING-authored content -- the `banners` collection
 *   has always been seed-only, and the public read path
 *   (`GET /catalog/banners/:slot`) has been resolving from it since
 *   Phase 4. This slice adds the write surface.
 *
 *   HAS A DELETE ENDPOINT. Nothing downstream holds a hard reference
 *   to a banner -- the public read path re-queries the winning row
 *   on every request.
 *
 *   NO PICKER, NO ENABLE, NO STATE-MACHINE VERBS. Banners express
 *   state through body fields, not dedicated endpoints:
 *
 *     - `isActive` is the kill switch -- a PATCH body field, not a
 *       `/deactivate` verb. Banners have no version history and no
 *       state machine.
 *
 *     - `cityId: null` makes a banner global.
 *
 *   PAGINATION, UNLIKE CATEGORIES AND SERVICES. Banners accumulate
 *   over time, so the list endpoint accepts `page` and `pageSize`
 *   and returns the usual `{ items, total }` shape.
 *
 *   THE WINDOW VALIDATION IS SERVICE-LEVEL. `startsAt < endsAt` is
 *   enforced by a model validator AND by the service's combined-
 *   effective check on PATCH.
 *
 * ADMIN HOMEPAGE CONFIG
 *
 *   `adminHomepageConfigRouter` at `/admin/homepage-config` -- the
 *   ADMIN singleton editor for the public homepage's marketing
 *   copy. TWO endpoints (GET, PATCH). Every route is behind
 *   `authenticate + authorize('admin')`.
 *
 *   THE SECOND SINGLETON. See "TWO SINGLETONS, ONE PATTERN" above.
 *   The router's shape is byte-identical to the platform-config
 *   router's: bare resource path, two verbs, no list, no `:id`, no
 *   DELETE.
 *
 *   THE PUBLIC SIBLING lives at `/homepage-config` and serves the
 *   unauthenticated GET the marketing homepage needs. See "PUBLIC
 *   HOMEPAGE CONFIG (SPLIT FROM THE ADMIN SINGLETON)" above for the
 *   401 bug that motivated the split.
 *
 *   THE SCOPE IS DELIBERATELY CONTENT-ONLY. This surface edits
 *   STRINGS, not structure. The homepage's section order and
 *   section presence live in `page.tsx`. Everything an operator
 *   would want to say differently in those sections -- the hero
 *   headline, the "How BusinessPlus Works?" steps, the "Let's Get
 *   Started" cards, the partner CTA band -- lives here.
 *
 *   NO PAGE-BUILDER. Adding, removing, or reordering sections is a
 *   code change, not a CMS operation. This is the correct shape for
 *   a marketplace homepage: it preserves design consistency, keeps
 *   the page statically optimizable, and avoids the combinatorial
 *   testing matrix a block editor would impose.
 *
 *   THE {city} PLACEHOLDER: `heroHeadlineTemplate` may contain the
 *   literal token `{city}`, which the public hero component
 *   substitutes with the visitor's resolved city name at render
 *   time. This is the one field with interpretive behavior; every
 *   other field renders verbatim.
 *
 *   THE AUDIT IS ABSENT, DELIBERATELY. The wire contract carries no
 *   `lastUpdatedByUserId` / `lastUpdatedAt`. Bumping a "who changed
 *   this copy" record is a product decision this slice does not
 *   make. If it lands later, it lands as fields on the wire DTO, on
 *   the model, and as a parameter on the service's update function.
 *
 * PROVIDER ROUTER SCOPE
 *
 *   `providerRouter` owns both the self-scoped profile endpoints
 *   (`GET|PATCH /provider/profile`) and the lead read endpoints
 *   (`GET|POST /provider/leads/*`, delegated to `matchingLeadRouter`),
 *   plus the provider-side quotation submission surface (`POST|GET
 *   /provider/quotations/*`, delegated to `quotationProviderRouter`).
 *   Everything under `/provider/*` requires
 *   `authenticate + authorize('provider')`.
 *
 * QUOTATIONS - TWO ROUTERS, TWO MOUNTS
 *
 *   Phase 9's quotation surface is split across two trust boundaries:
 *
 *     - `quotationProviderRouter` (provider actions) is mounted
 *       under `/provider/quotations/*`.
 *
 *     - `quotationCustomerRouter` (customer actions) is mounted
 *       directly at `/quotations/*` here. The nested list endpoint
 *       (`/quote-requests/:qrId/items/:itemId/quotations`) is
 *       delegated from the quote-request router.
 *
 * PAYMENTS - MIXED AUTH POSTURE ON ONE PREFIX
 *
 *   `paymentRouter` mounts a mix of authenticated and public
 *   endpoints under `/payments/*`. The public endpoints are the
 *   PayPal webhook receiver and the return/cancel redirects.
 *
 * REVIEWS - MIXED AUTH POSTURE ON ONE PREFIX (PHASE 11)
 *
 *   `reviewRouter` follows the same one-feature-one-prefix posture
 *   as payments.
 *
 * UPLOADS - CROSS-CUTTING, ANY AUTHENTICATED ROLE (PHASE 14 SLICE B)
 *
 *   `uploadRouter` is mounted at `/uploads/*` and exposes
 *   `POST /uploads/sign`, `POST /uploads/record`, `GET /uploads/mine`,
 *   and `DELETE /uploads/:id`. The delete destroys the bytes on
 *   Cloudinary and soft-deletes the row -- the same operation the
 *   admin media console exposes platform-wide; the two share the
 *   `destroyOnCloudinary` helper.
 *
 * NOTIFICATIONS - PHASE 12 EMAIL + V20 IN-APP INBOX
 *
 *   `notificationRouter` is mounted at `/notifications/*` and
 *   exposes the caller's inbox surface. Signed-in, any role.
 */

import { Router } from 'express';

import { findDefaultCityIdForUser } from '../modules/address/address.service';
import { createGeoContextResolver } from '../modules/geo/geo.service';
import { optionalAuthenticate } from '../shared/middleware/authenticate';
import { createGeoContextMiddleware } from '../shared/middleware/geoContext';

import { addressRouter } from '../modules/address/address.routes';
import { adminBannerRouter } from '../modules/admin/admin-banner.routes';
import { adminBlogRouter } from '../modules/admin/admin-blog.routes';
import { adminCategoryRouter } from '../modules/admin/admin-category.routes';
import { adminCityRouter } from '../modules/admin/admin-city.routes';
import { adminCityCatalogRouter } from '../modules/admin/admin-city-catalog.routes';
import { adminCountryRouter } from '../modules/admin/admin-country.routes';
import { adminHomepageConfigRouter } from '../modules/admin/admin-homepage-config.routes';
import { adminMediaRouter } from '../modules/admin/admin-media.routes';
import { adminModerationRouter } from '../modules/admin/admin-moderation.routes';
import { adminPageRouter } from '../modules/admin/admin-page.routes';
import { adminPlatformConfigRouter } from '../modules/admin/admin-platform-config.routes';
import { adminPricingRouter } from '../modules/admin/admin-pricing.routes';
import { adminProviderRouter } from '../modules/admin/admin-provider.routes';
import { adminServiceRouter } from '../modules/admin/admin-service.routes';
import { adminUserRouter } from '../modules/admin/admin-user.routes';
import { matchingAdminRouter } from '../modules/admin/matching.admin.routes';
import { authRouter } from '../modules/auth/auth.routes';
import { blogRouter } from '../modules/blog/blog.routes';
import { cartRouter } from '../modules/cart/cart.routes';
import { catalogRouter } from '../modules/catalog/catalog.routes';
import { geoRouter } from '../modules/geo/geo.routes';
import { homepageConfigRouter } from '../modules/homepage-config/homepage-config.routes';
import { notificationRouter } from '../modules/notification/notification.routes';
import { pageRouter } from '../modules/page/page.routes';
import { paymentRouter } from '../modules/payment/payment.routes';
import { providerRouter, publicProviderRouter } from '../modules/provider/provider.routes';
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
routes.use('/providers', publicProviderRouter);

// Phase 8.3 - Admin matching surface (rerun endpoint)
// Content CMS admin CRUD surface (list, detail, create, update,
// publish, unpublish, rename, delete).
// Admin provider verification surface (list, detail, verify, reject).
// Admin user management surface (list, detail, suspend, reinstate,
// change role).
// Admin country management surface (list, detail, create, update,
// picker, enable).
//   -- no delete; deactivation is the terminal operation.
// Admin city management surface (list, detail, create, update).
//   -- no delete; deactivation is the terminal operation.
//   -- no picker, no enable; cities are typed by hand OR drawn from
//      the catalog via the create form's search.
// Admin city-catalog SEARCH surface (one GET endpoint).
//   -- read-only reference data; no write endpoints.
// Admin CATEGORY taxonomy surface (list, detail, create, update,
// delete).
//   -- HAS a delete; refused with 409 CATEGORY_IN_USE when any
//      service still references the category.
//   -- no pagination, no query filters; taxonomy, not a queue.
// Admin SERVICE catalog surface (list, detail, create, update,
// delete).
//   -- HAS a delete; cascades ServiceArea rows BEFORE the service
//      delete. NO SERVICE_IN_USE equivalent -- downstream collections
//      snapshot the service at submission time.
//   -- summary / view split: list rows omit the heavy body fields.
//   -- create auto-fans-out ServiceArea rows for every active city.
// Admin BANNER CRUD surface (list, detail, create, update, delete).
//   -- HAS a delete; nothing structural references a banner.
//   -- paginated list (banners accumulate over time).
//   -- isActive is a PATCH body field, not a verb.
// Admin BLOG CRUD surface (list, detail, create, update, publish,
// unpublish, rename, delete).
//   -- HAS a delete; nothing structural references a blog post.
//   -- paginated list (posts accumulate over time).
//   -- publish/unpublish/rename are dedicated POST routes, not PATCH
//      body fields.
//   -- the PUBLIC sibling is `blogRouter` at `/blogs` below.
// Admin HOMEPAGE CONFIG singleton surface (GET, PATCH).
//   -- singleton resource; no list, no :id, no DELETE.
//   -- content-only: strings for the marketing homepage; no
//      structure, no page-builder, no section reordering.
//   -- `heroHeadlineTemplate` may contain the {city} placeholder,
//      substituted at render time by the public hero component.
//   -- no audit fields (deliberately deferred).
//   -- THE PUBLIC SIBLING is mounted at `/homepage-config` below.
//      See "PUBLIC HOMEPAGE CONFIG (SPLIT FROM THE ADMIN SINGLETON)"
//      in the file header for the 401 bug that motivated the split.
// Admin PRICING management surface (list, detail, enable, update,
// activate, deactivate).
//   -- no delete; deactivation is the terminal operation.
//   -- three-state machine: not_enabled | draft | active.
//   -- PATCH is draft-only; version history is embedded.
// Admin MEDIA management surface (list, detail, delete).
//   -- no restore, no purge; delete is soft on our side and hard on
//      Cloudinary's side.
//   -- three-state status filter: live | deleted | all.
// Admin MODERATION surface (list, detail, review).
//   -- one-shot review; 409 on a second decision.
//   -- three-state status filter: pending | reviewed | all.
//   -- restore_original is persisted but the entity rewrite is a
//      separate slice (see the ADMIN MODERATION note above).
// Admin PLATFORM CONFIG surface (GET, PATCH).
//   -- singleton resource; no list, no :id, no DELETE.
//   -- mode-to-flags derivation on every mode change.
//   -- admin console is EXEMPT from maintenance mode; otherwise
//      there would be no way to LEAVE maintenance mode.
// The admin namespace has moved BEYOND the sidebar milestone:
// every sidebar "Soon" placeholder points at a live route (closed
// with platform-config), and the capability-gap sequence has closed
// five distinct classes of gap: catalog taxonomy (categories,
// services), marketing-authored content with seed-only precedent
// (banners), hardcoded marketing copy with NO prior admin surface
// at all (homepage-config), and mock-content-in-JSX with a full CMS
// behind it (blogs). Each admin concern mounts at its own
// sub-prefix; additions remain strictly additive. The two
// singletons (platform-config, homepage-config) share a single
// file-for-file pattern; a third singleton would be the point at
// which a shared factory becomes worth extracting.
routes.use('/admin/banners', adminBannerRouter);
routes.use('/admin/blogs', adminBlogRouter);
routes.use('/admin/categories', adminCategoryRouter);
routes.use('/admin/cities', adminCityRouter);
routes.use('/admin/city-catalog', adminCityCatalogRouter);
routes.use('/admin/countries', adminCountryRouter);
routes.use('/admin/homepage-config', adminHomepageConfigRouter);
routes.use('/admin/matching', matchingAdminRouter);
routes.use('/admin/media', adminMediaRouter);
routes.use('/admin/moderation', adminModerationRouter);
routes.use('/admin/pages', adminPageRouter);
routes.use('/admin/platform-config', adminPlatformConfigRouter);
routes.use('/admin/pricing', adminPricingRouter);
routes.use('/admin/providers', adminProviderRouter);
routes.use('/admin/services', adminServiceRouter);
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

// Phase 14 Slice B - Uploads (Cloudinary signature generation +
// user-scoped registry). Cross-cutting, any authenticated role - see
// the UPLOADS note in the file header for why this is not nested
// under a feature prefix.
//
// The matching ADMIN media console router (`adminMediaRouter`) is
// mounted under `/admin/media` in the ADMIN NAMESPACE section above.
routes.use('/uploads', uploadRouter);

// Phase 12 email + v20 in-app inbox - Notifications.
// Signed-in, any role - see the NOTIFICATIONS note in the file header.
// The producer side lives in the worker; this mount is the
// read/write HTTP surface on the persisted rows.
routes.use('/notifications', notificationRouter);

// Public homepage-config read surface.
//
// Single endpoint: `GET /homepage-config` returns the singleton
// HomepageConfig the marketing homepage renders. NO AUTH -- see
// "PUBLIC HOMEPAGE CONFIG (SPLIT FROM THE ADMIN SINGLETON)" in the
// file header for the 401 bug that motivated the split.
//
// The matching ADMIN singleton router (`adminHomepageConfigRouter`)
// is mounted under `/admin/homepage-config` in the ADMIN NAMESPACE
// section above. Both controllers delegate to the same service --
// one service, two exposure surfaces.
//
// This mount MUST NOT be moved under `/admin/*`, and the admin
// router MUST NOT have its `router.use(authenticate)` relaxed. The
// split is the fix; collapsing either side re-introduces the bug.
routes.use('/homepage-config', homepageConfigRouter);

// Content CMS - public read surface.
// Single endpoint: `GET /pages/:slug` returns a published Page.
// No auth - the platform's legal and informational pages must be
// crawlable and shareable. See page.controller.ts "WHY THE READ IS
// UNGATED" for the full reasoning.
//
// The matching ADMIN CRUD router (`adminPageRouter`) is mounted
// under `/admin/pages` in the ADMIN NAMESPACE section above.
routes.use('/pages', pageRouter);

// Blog CMS - public read surface.
// TWO endpoints: `GET /blogs` (paginated list, optional ?tag= filter)
// and `GET /blogs/:slug` (single post). No auth - the blog is a
// marketing surface that must be crawlable and shareable. Drafts are
// filtered out by the service; a draft slug returns 404.
//
// The matching ADMIN CRUD router (`adminBlogRouter`) is mounted
// under `/admin/blogs` in the ADMIN NAMESPACE section above. Both
// controllers delegate to `modules/blog/blog.service.ts` -- one
// service, two exposure surfaces.
//
// Blog has a PUBLIC LIST endpoint where Page does not. The public
// /blog listing page (with pagination and tag filters) is a
// first-class consumer; the legal-doc CMS has no equivalent. See
// `blog.controller.ts` "WHY BLOG HAS A PUBLIC LIST (AND PAGE DOES
// NOT)" for the reasoning.
routes.use('/blogs', blogRouter);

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