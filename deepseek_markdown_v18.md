# BusinessPlus — Context Handoff File v17

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 17.0 | Last updated: End of Phase 14 Slices 1–4 + structural refactor + role-adaptive nav + header polish.
> Save as `handoff_v17.md` at the repo root. Delete `handoff_v16.md`. This is the ONLY handoff file you need.

---

## TABLE OF CONTENTS

1. Project Vision & Architecture
2. Tech Stack
3. Folder Structure
4. Phase Completion Status
5. Route Aggregator (Critical — API)
6. Full API Endpoint Inventory
7. Wire Contracts (Key DTOs)
8. Environment Variables
9. Test Data & Credentials
10–20. Phases 5–12 (Details — Unchanged from v16)
21. Phase 13a + 13b — Flag Persistence + Notification Preferences
22. Phase 14 — Web Client (Slices 1–4 complete + structural refactor)
23. Seed Commands
24. Known Issues / Open Items
25. Next Immediate Steps
26. Codebase Rules (Hard Constraints)
27. Critical Lessons From Phases 1–14
28. Development Workflow (PowerShell Recipes)
29. Locked Architectural Decisions
30. Resume Instructions

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle — no redeploy.

Core flow: browse catalog → add to cart → submit as quote request → matching engine assigns up to 3 providers/item async → providers respond with quotations → customer awards winner → PayPal captures payment → customer marks job complete (or auto-completes after 7 days) → review subsystem captures rating + feedback → provider aggregate updates. Every state change fans out to the notification subsystem; notification delivery honors the recipient's preferences.

**Two-role model:** every authenticated user has exactly one role — `'customer'`, `'provider'`, or `'admin'` (`UserRole` in `shared-types/src/auth.ts`). Customers post requests. Providers respond to leads. Admins moderate. A provider who wants to hire someone creates a separate customer account. This is deliberate and matches industry standard (Thumbtack, Angi, TaskRabbit all do the same).

---

## 2. TECH STACK

**Frontend (Web):** Next.js 16 (App Router, Turbopack) + TypeScript + Vanilla CSS (no Tailwind). Consumes `@businessplus/ui-tokens`. React 19 (Server Components + Server Actions + `useTransition` async callbacks).

**Frontend (Mobile):** React Native + Expo — Phase 15, not started.

**Backend:** Node + Express 4 + TS → Vercel Functions (Hobby, 10s cap). Worker: Node + BullMQ + ioredis (TCP) → Railway/Render. Queues: BullMQ + Upstash Redis.

**Data:** MongoDB + Mongoose 8 (Atlas M0, replica set, transactions). Cache: Upstash Redis via `@upstash/redis` (HTTP/REST) — **placeholder, currently disabled** (see §24 #10). Queue transport: Upstash Redis via `ioredis` (TCP) — live. Media: Cloudinary (URL builder pending). OCR: OCR.space behind `ENABLE_OCR_SCAN`.

**Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0. bcryptjs cost 10 with `needsRehash()`. Google flow: OIDC ID token verification. **Payments:** PayPal REST directly (raw fetch, no SDK). `PAYPAL_MODE` sandbox/live.

**Email:** `nodemailer` (direct SMTP). Env-optional — with `SMTP_HOST` unset the pipeline logs to stdout (console fallback).

**GeoIP:** Vercel native headers. Web-side fallback chain (in `apps/web/src/proxy.ts`): cookie `bp_city` → IP city header → IP country header → unsupported-but-known → `getDefaultCity()` (Dubai). API-side six-step chain: query param → `X-City-Id` → user default address → IP city → IP country → `PlatformConfig.defaultCitySlug`.

---

## 3. FOLDER STRUCTURE

```
businessplus/
├── package.json / package-lock.json / tsconfig.base.json
├── .gitignore / .prettierrc / eslint.config.mjs / .editorconfig / .env / .env.example
├── handoff_v17.md                     ← THIS FILE
│
├── packages/
│   ├── shared-types/                  ✅ COMPLETE (21 files, zero-runtime)
│   │   └── src/
│   │       ├── api.ts, auth.ts, cart.ts, catalog.ts, currency.ts, events.ts, geo.ts
│   │       ├── index.ts               ← barrel
│   │       ├── matching.ts, moderation.ts
│   │       ├── notification.ts        ← + 'welcome', 'lead_digest'
│   │       ├── payment.ts, platform-config.ts, provider.ts
│   │       ├── queues.ts
│   │       ├── quotation.ts, quote-request.ts
│   │       ├── review.ts              ← + ReviewFlagReason, ReviewFlag, AdminReviewView
│   │       └── subscription.ts
│   ├── shared-config/                 ✅ COMPLETE (9 files)
│   └── ui-tokens/                     ✅ COMPLETE (6 files)
│
└── apps/
    ├── api/                           ✅ PHASES 1–13b COMPLETE
    │   ├── package.json / tsconfig.json / vercel.json
    │   ├── api/index.ts
    │   └── src/
    │       ├── app.ts, index.ts
    │       ├── routes/index.ts        ← MOUNTS ALL FEATURE ROUTERS
    │       ├── config/{env,database,redis}.ts
    │       ├── shared/
    │       │   ├── core/{ApiError,ApiResponse,asyncHandler}.ts
    │       │   ├── middleware/{errorHandler,notFound,requestContext,validate,authenticate,authorize,geoContext}.ts
    │       │   ├── moderation/moderate.ts
    │       │   ├── queue/bullmq-producer.ts
    │       │   ├── models/            ← 21 models
    │       │   └── types/express.d.ts
    │       ├── modules/               ← auth, geo, address, catalog, cart, quote-request,
    │       │                             matching, provider, admin, subscription,
    │       │                             quotation, payment, review, notification
    │       └── scripts/
    │           ├── seed-{admin,geo,catalog,providers,config}
    │           └── smoke-{credits,quotation,quotation-customer,payment,review,notification}.ts
    │
    ├── worker/                        ✅ PHASE 7 + 8.3 + 11 + 12
    │   └── src/
    │       ├── index.ts               ← 3 workers + 6 schedules + 2 boot sweeps
    │       ├── config/{env,database,redis}.ts
    │       ├── lib/logger.ts
    │       └── jobs/
    │           ├── matching.job.ts
    │           ├── auto-complete.job.ts
    │           ├── notification.job.ts
    │           └── maintenance.job.ts
    │
    ├── web/                           🔄 PHASE 14 — SLICES 1–4 + refactor complete
    │   ├── .env.local                 ← Web-only env vars
    │   ├── package.json / tsconfig.json / next.config.js
    │   ├── src/
    │   │   ├── proxy.ts               ← Next.js 16 edge middleware (city resolution)
    │   │   ├── lib/
    │   │   │   ├── api.ts             ✅ fetch primitive + ApiError
    │   │   │   ├── auth.ts            ✅ getCurrentUser (React.cache)
    │   │   │   ├── catalog.ts         ✅ 5 catalog fetchers + extractItems
    │   │   │   ├── session.ts         ✅ cookie contract
    │   │   │   ├── cities.ts          ✅ LAUNCH_CITIES + normalizers
    │   │   │   ├── city.ts            ✅ getResolvedCity()
    │   │   │   └── actions/
    │   │   │       ├── auth.action.ts ✅ signIn / signUp / signOut
    │   │   │       └── city.action.ts ✅ setCity
    │   │   ├── app/
    │   │   │   ├── layout.tsx         ✅ MODIFIED — <body suppressHydrationWarning>
    │   │   │   ├── tokens.css, globals.css
    │   │   │   └── (marketing)/
    │   │   │       ├── layout.tsx     ✅ MODIFIED — now only AuthModalProvider +
    │   │   │       │                       skip link. NO <main>, NO <SiteFooter>.
    │   │   │       ├── layout.module.css  ⚠️ DEAD (orphaned by refactor)
    │   │   │       ├── ServiceGrid.tsx    ⚠️ DEAD (orphan — flagged §24 #33)
    │   │   │       ├── ServiceGrid.module.css ⚠️ DEAD (orphan)
    │   │   │       ├── (homepage)/
    │   │   │       │   ├── layout.tsx     ✅ NEW — <main> + <SiteFooter>
    │   │   │       │   ├── layout.module.css ✅ NEW
    │   │   │       │   └── page.tsx       ✅ MOVED from (marketing)/page.tsx
    │   │   │       └── (standard)/
    │   │   │           ├── layout.tsx     ✅ async — fetches city + user,
    │   │   │           │                       renders MarketingHeader +
    │   │   │           │                       <main> + <SiteFooter>
    │   │   │           ├── layout.module.css ✅ NEW
    │   │   │           └── catalog/
    │   │   │               ├── page.tsx   ✅ Server Component, filters in-memory
    │   │   │               └── page.module.css ✅ NEW
    │   │   ├── components/
    │   │   │   ├── MarketingHeader.tsx        ✅ 'use client' — 2-tier responsive
    │   │   │   ├── MarketingHeader.module.css ✅ + drawer + tagline
    │   │   │   ├── ServiceCard.tsx            ✅ extracted from catalog page
    │   │   │   ├── ServiceCard.module.css     ✅
    │   │   │   ├── brand/
    │   │   │   │   └── Logo.tsx               ← two-tone, CSS-var color overrides
    │   │   │   └── marketing/
    │   │   │       ├── HeroBanner.tsx / .module.css       ✅
    │   │   │       ├── HeroNav.tsx / .module.css          ✅ role-adaptive primary action
    │   │   │       ├── PopularSearches.tsx / .module.css  ✅
    │   │   │       ├── CityPickerModal.tsx / .module.css  ✅
    │   │   │       ├── AuthModalProvider.tsx              ✅
    │   │   │       ├── AuthModal.tsx / .module.css        ✅
    │   │   │       ├── UserMenu.tsx / .module.css         ✅
    │   │   │       ├── GetStarted.tsx / .module.css       ✅
    │   │   │       ├── HowItWorks.tsx / .module.css       (static)
    │   │   │       ├── BlogsRow.tsx / .module.css         (mock data)
    │   │   │       ├── PartnerCTA.tsx / .module.css       (static)
    │   │   │       ├── SiteFooter.tsx / .module.css       (static)
    │   │   │       ├── ServiceCarousel.tsx / .module.css
    │   │   │       └── ServiceGrid.tsx / .module.css
    │   │   └── middleware.ts          (if present — separate from proxy.ts)
    │   └── public/
    │
    └── mobile/                        ⏳ skeleton — Phase 15
```

**Note on `components/` structure:** the repo has TWO conventions running in parallel:
- `src/components/marketing/*` — HeroBanner, HeroNav, UserMenu, AuthModal, ServiceCarousel, ServiceGrid, PopularSearches, CityPickerModal, GetStarted, HowItWorks, BlogsRow, PartnerCTA, SiteFooter
- `src/components/*` — `MarketingHeader.tsx`, `ServiceCard.tsx`
- `src/components/brand/*` — `Logo.tsx`

This split is pre-existing (MarketingHeader predates the `marketing/` subfolder convention). Unifying is a future move-only slice when the diff is small.

---

## 4. PHASE COMPLETION STATUS

### ✅ Phases 0–13b — Complete and verified (unchanged from v16)

- smoke-credits 41/41 · smoke-quotation 31/31 · smoke-quotation-customer 36/36 · smoke-payment 33/33 · smoke-review 65/65 (13a) · smoke-notification 58/58 (13b)

### ✅ Phase 14 — Web Client

**Slice 1 — Web foundation + first data-fetched homepage:**
- `lib/api.ts`, `lib/session.ts`, `lib/catalog.ts`, `lib/auth.ts`
- `app/(marketing)/page.tsx` — real backend data, three service grids from single fetch
- `PopularSearches.tsx`, `HeroNav.tsx`

**Slice 2 — Change City picker:**
- `lib/actions/city.action.ts` — writes `bp_city`, `revalidatePath('/')`
- `CityPickerModal.tsx` — 4 launch cities, portal + focus trap

**Slice 3 — Auth modals:**
- `lib/actions/auth.action.ts` — `signIn` / `signUp` / `signOut`
- `AuthModalProvider.tsx`, `AuthModal.tsx`, `UserMenu.tsx`
- Role-aware registration (`role: 'customer' | 'provider'`)

**Slice 4 — Catalog page + extracted ServiceCard:**
- `(marketing)/(standard)/catalog/page.tsx` — Server Component, URL-as-state filters
- `components/ServiceCard.tsx` + `.module.css` — extracted from inline `CatalogCard`
- `catalog/page.module.css` — page-level styles out of inline
- Server-side in-memory filtering (category, city, text search)

**Structural refactor — `<main>` and `<SiteFooter>` moved into per-group layouts:**
- Outer `(marketing)/layout.tsx` now: `AuthModalProvider` + skip link only
- `(homepage)/layout.tsx` (NEW) — shell + `<main id="main-content">` + `<SiteFooter>`
- `(standard)/layout.tsx` (UPDATED) — async, fetches city + user, renders `<MarketingHeader />` then `<main>` then `<SiteFooter>`
- **Consequence:** `<header>` is now a sibling of `<main>`, not a descendant. Skip link lands past the header. Banner semantics correct.

**Role-adaptive primary action (handoff §24 #27 → closed):**
- Both `HeroNav` and `MarketingHeader` compute right-side action via `getPrimaryAction(currentUser, cartCount)`
- Signed out → no action. Customer → "Quote Cart (N)". Provider → "My Leads (0)". Admin → none.
- Duplicated logic across two files (flagged for extraction when a third consumer appears)

**Header polish:**
- `MarketingHeader` converted to `'use client'` — mobile drawer with focus trap, scroll lock, Escape, portal
- Mobile wordmark in blue strip renders white (`--logo-primary` / `--logo-ink` override)
- Sign In (desktop) — filled variant (`#fff` bg, blue text). Register — outlined variant. Both share `.registerBtn` shape class.
- Drawer Register CTA — explicit 1px border to override UA default
- City tagline next to wordmark at 10px, muted color

**Bugs fixed:**
- Nested response shape (`data.tokens.accessToken`)
- `'use server'` file constraint
- Env var placement (`apps/web/.env.local`)
- JSDoc `**/` sequence
- Route collision after moving `catalog/` into `(standard)/`
- Relative import depth after moves (three `../` vs four)
- `MarketingHeader.tsx` at `src/components/` not `src/components/marketing/`
- `ServiceCard.module.css` overwritten with MarketingHeader content — restored
- Grammarly body attribute hydration warning → `suppressHydrationWarning` on `<body>`

### 🎯 Phase 8.5 — Shared-Matching Extraction (STILL SKIPPED)

4 worker jobs deep-import from `@businessplus/api/src/...`. Largest architectural liability. 1 focused session resolves it.

### 🎯 Phase 13c — Admin HTTP surface (NOT STARTED)

`/admin/moderation/reviews`, `/admin/reviews/:id/resolve`, `/admin/config/*`.

### 🎯 Phase 15 — Mobile (NOT STARTED)

---

## 5. ROUTE AGGREGATOR (API — CRITICAL)

`apps/api/src/routes/index.ts`:
- Global: `routes.use(optionalAuthenticate)` → `routes.use(geoContext)`
- Mounted: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`, `/provider`, `/admin/matching`, `/quotations`, `/payments`, `/reviews`
- **Commented future:** `/subscriptions`, `/notifications`, `/admin`

**Rules:** Do NOT re-mount `optionalAuthenticate` or `geoContext` on feature routers. Handlers read `req.geo!`. `authenticate` (strict) per-route. Middleware order: `authenticate → authorize('role') → validateBody/Query/Params → handler`. Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`. Static paths before param.

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. 🌐 public · 🔒 auth · 👤 provider · 🧑 customer · 🛡️ admin

**Auth (Phase 2):**
POST `/auth/register` · POST `/auth/login` · POST `/auth/google` · POST `/auth/refresh` · POST `/auth/logout` 🔒 · GET `/auth/me` 🔒 · POST `/auth/forgot-password` · POST `/auth/reset-password` · POST `/auth/change-password` 🔒

**Geo & Address (Phase 3):**
GET `/geo/countries` · GET `/geo/cities?countryCode=AE` · GET `/addresses` 🔒 · POST `/addresses` 🔒 · GET/PATCH/DELETE `/addresses/:id` 🔒

**Catalog (Phase 4):**
GET `/catalog/categories` · GET `/catalog/categories/:slug` · GET `/catalog/services?city=dubai` · GET `/catalog/services/:slug` · GET `/catalog/banners/:slot`

**Cart (Phase 5):**
GET `/cart` 🔒 · POST `/cart/items` 🔒 · PATCH/DELETE `/cart/items/:itemId` 🔒 · POST `/cart/clear` 🔒

**Quote Requests (Phase 5 + 6 + 7 + 11):**
POST `/quote-requests` 🔒 · GET `/quote-requests?status=&page=&pageSize=` 🔒 · GET `/quote-requests/:id` 🔒 · POST `/quote-requests/:qrId/items/:itemId/complete` 🔒

**Provider Profile (Phase 8.1):**
GET `/provider/profile` 👤 · PATCH `/provider/profile` 👤

**Provider Leads (Phase 8.2):**
GET `/provider/leads?state=&page=&pageSize=` 👤 · GET `/provider/leads/:id` 👤 · POST `/provider/leads/:id/decline` 👤

**Admin Matching (Phase 8.3):**
POST `/admin/matching/rerun` 🛡️

**Provider Quotations (Phase 9):**
POST `/provider/quotations` 👤 · GET `/provider/quotations?page=&pageSize=` 👤 · GET `/provider/quotations/:id` 👤

**Customer Quotations (Phase 9):**
GET `/quote-requests/:qrId/items/:itemId/quotations` 🧑 · POST `/quotations/:id/view` 🧑 · PATCH `/quotations/:id/best-value` 🧑 · POST `/quotations/:id/reject` 🧑 · POST `/quotations/:id/accept` 🧑 (cascading)

**Payments (Phase 10):**
POST `/payments/credits/purchase` 👤 · POST `/payments/subscriptions/checkout` 👤 · GET `/payments/orders` 🔒 · GET `/payments/orders/:id` 🔒 · POST `/payments/webhook` 🌐 · GET `/payments/return/:flow/:orderId` 🌐 · GET `/payments/cancel/:flow/:orderId` 🌐

**Reviews (Phase 11):**
POST `/reviews` 🧑 · GET `/reviews/me` 🧑 · GET `/reviews?providerId=<id>` 🌐 · GET `/reviews/:id` 🔒 · PATCH `/reviews/:id` 🧑 · DELETE `/reviews/:id` 🧑 · POST `/reviews/:id/reply` 👤 · POST `/reviews/:id/flag` 🔒 (provider-or-admin)

---

## 7. WIRE CONTRACTS (KEY DTOs)

**Envelope:** `{ success: true; data: T; message: string } | { success: false; data: null; message: string; errors?: readonly string[] }`

**Pagination:** `{ items, page, pageSize, totalItems, totalPages, hasNextPage, hasPrevPage }`

**Money:** `{ amountMinor: number; currency: 'AED' | 'USD' | 'NPR' }`

**Catalog (relevant to Phase 14):**
- `Category { id, slug, name, order, iconUrl?, serviceCount }`
- `ServiceCardData { id, slug, name, thumbnailUrl: string | null, categorySlug, categoryName, cityName, providerCount }` — note `thumbnailUrl` may be null
- `ServiceWithMeta { … + description, formSchema, category, city }`

**QuoteRequest / Moderation / Lead / Provider / Subscription / PlatformConfig / Quotation / Payment / Review / Notification unions:** unchanged from v16 §7.

**Auth:**
- `UserRole = 'customer' | 'provider' | 'admin'`
- `UserStatus = 'pending_verification' | 'active' | 'suspended' | 'deleted'`
- `OAuthProvider = 'google'`
- `PublicUser { id, email, name, role, status, avatarUrl, emailVerified, createdAt, updatedAt }`
- `OwnProfile extends PublicUser { linkedProviders, lastLoginAt, hasPassword, hasGoogleLinked }`
- `RegisterInput { email, password, name, role: Extract<UserRole, 'customer' | 'provider'> }`
- `LoginInput { email, password }`
- `AuthResult { user: PublicUser, tokens: TokenPair }`
- `TokenPair { accessToken, refreshToken, accessTokenExpiresAt, refreshTokenExpiresAt }`

**Web-side import rule:** ALWAYS use the shared type from `@businessplus/shared-types`. **NEVER declare a local interface to shape an API response.** This caused the nested-response bug (§27 lesson #133).

---

## 8. ENVIRONMENT VARIABLES

**Root `.env`** — read by API and Worker (via `tsx watch --env-file=../../.env`).

**`apps/web/.env.local`** — read by Web app.

⚠️ **CRITICAL — monorepo env placement.** Next.js does NOT walk up to the monorepo root. `NEXT_PUBLIC_*` vars for the Web app must be in `apps/web/.env.local`.

**Required (API + Worker):** `NODE_ENV`, `MONGODB_URI`, `MONGODB_DB_NAME`.
**API-only required:** `PORT` (**currently 5000**), `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL`.
**Queue (LIVE):** `WORKER_REDIS_URL`.
**Worker-only optional:** `LOG_LEVEL`, `WORKER_CONCURRENCY`, `WORKER_VERBOSE_JOB_LOGS`.
**API-only optional (currently disabled — see §24 #10):**
```
# UPSTASH_REDIS_REST_URL=...
# UPSTASH_REDIS_REST_TOKEN=...
```
**PayPal (Phase 10):** `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_MODE`, `PAYPAL_WEBHOOK_ID`, `PAYPAL_PLAN_ID_{LIMITED,FULL}_{MONTHLY,QUARTERLY,YEARLY}`.
**SMTP (Phase 12):** `SMTP_HOST` (optional — unset enables console fallback), `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`, `MAIL_FROM`.
**Seed:** `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME`.

**Web (`apps/web/.env.local`):**
```
NEXT_PUBLIC_API_BASE_URL=http://localhost:5000/api/v1
```

**Google OAuth (deferred — Slice 3.5+):**
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (Web-side, for OAuth redirect flow).

---

## 9. TEST DATA & CREDENTIALS

**Accounts:** `admin@businessplus.local` (admin), `customer@test.local` (`password123`), `provider1@test.local` … `provider6@test.local` (`password123`).

**Providers (Dubai only):** provider1 4.8(120) 145 jobs active full · provider2 4.9(400) 450 active full · provider3 0(0) 0 active full · provider4 2.1(40) 42 active full · provider5 3.8(20) 22 paused limited · provider6 4.5(80) 95 suspended inactive.

**Note on seed ratings:** seed sets `ProviderProfile.rating` / `.ratingCount` to synthetic values WITHOUT `Review` rows.

**Geo:** `AE` (AED), `US` (USD), `NP` (NPR). Cities: Dubai `6aaae34f28f2c7fb254d640f`, Abu Dhabi `6aaae34f28f2c7fb254d6410`, Kathmandu, NYC.

**Catalog:** `cleaning`, `plumbing`, `maintenance`. Deep Cleaning id `6aaaef3a28f2c7fb254dc26e`.

**PlatformConfig:** singleton `_id: 'singleton'` (`platformMode: 'launch'`, `defaultCitySlug: 'dubai'`, `defaultCurrency: 'AED'`).

**Smoke artifacts:** provider1 wallet balance drifts. `ModerationLog` rows accumulate — do NOT delete. `smoke-review.ts` and `smoke-notification.ts` clean up their own ephemeral fixtures.

**Reference format:** `REF-JB` + 5-digit zero-padded seq.

---

## 10–20. PHASES 5–12 (DETAILS — UNCHANGED FROM v16)

Highlights preserved:

**§11 Moderation:** `ModerationLogResult.result` is NESTED.

**§12 Matching:** `applyStateTransition` recognizes `metadata.quotationId`; `runMatchingForItem` enqueues `notifications.send_lead_assigned`.

**§17 Quotation:** `createQuotation` enqueues `send_quotation_submitted` as step 18. `acceptQuotation` enqueues the accept/reject decision pair as step 12.

**§19 Review:** `createReview` gated on quotation `status === 'accepted'`, item `status === 'completed'` with `completedAt` set, no live review for the quotation. Unique partial index `review_quotation_unique_live`. `AUTO_PUBLISH_ENABLED = true` module constant. `createReview` enqueues `send_review_published`. `replyToReview` enqueues `send_review_reply`. `updateReview` and `flagReview` do NOT notify.

**§20 Notification:** Producer/consumer split. Non-fatal posture at every enqueue. Resolvers re-query live entities. SMTP fallback logs to stdout. Six scheduled sweeps on `maintenance` queue. Digest sweep aggregates un-acted leads by `(providerId, cityId)`, filters ≥2 leads aged ≥24h.

---

## 21. PHASE 13a + 13b — FLAG PERSISTENCE + NOTIFICATION PREFERENCES

Unchanged from v16. Key points:

**13a:** Embedded `flags[]` subdoc array on `Review.model.ts`. Subdoc shape: `{ _id: ObjectId, flaggerId: ObjectId, flaggerRole: 'provider' | 'admin', reason: ReviewFlagReason, note: string | null, createdAt: Date }`. Two-write ordering: status transition first, flag append second. `reason === 'other'` + no note → 422 `REVIEW_FLAG_NOTE_REQUIRED`.

**13b:** `NotificationPreferences` collection, one row per user. Opt-out model — absence of row = all channels on. Precedence: per-type override wins over channel toggle. `ALWAYS_SEND_TYPES` bypass: `account_verified`, `password_changed`. Suppressed sends return `channel: 'skipped'`.

---

## 22. PHASE 14 — WEB CLIENT (SLICES 1–4 + REFACTOR COMPLETE)

### Architecture

**Rendering model:** Server Components by default. Client Components only where interactivity is needed.

**Server/Client boundary rules:**
- Server → Client props must be serializable.
- Client Components CANNOT read `next/headers`. Auth state must be resolved on the Server and passed down as a prop.
- Client Components CANNOT set cookies. Writes must happen in Server Actions or Route Handlers.
- Server Actions are the API for authenticated writes. Route Handlers are for external clients.

### Route tree (current)

```
app/
├── layout.tsx                       — root, <body suppressHydrationWarning>
├── tokens.css, globals.css
└── (marketing)/
    ├── layout.tsx                   — AuthModalProvider + skip link ONLY
    ├── (homepage)/
    │   ├── layout.tsx               — shell + <main id="main-content"> + <SiteFooter>
    │   └── page.tsx                 — GET / (hero + 3 service grids + …)
    └── (standard)/
        ├── layout.tsx               — async; MarketingHeader + <main> + <SiteFooter>
        └── catalog/
            └── page.tsx             — GET /catalog
```

**Why this shape:** the outer `(marketing)/layout.tsx` used to own a single `<main>` and one `<SiteFooter>`. That forced `MarketingHeader` (rendered by the nested group) to sit INSIDE `<main>`, breaking banner semantics and the skip link. The refactor moved `<main>` and `<SiteFooter>` into the two sibling route groups, so each group composes its own shell. Result: on inner pages, `<header>` and `<main>` are siblings.

### Cookie model

- `bp_access` — access token, `httpOnly: true`, `sameSite: 'lax'`, `path: '/'`, `maxAge: 15m`
- `bp_refresh` — refresh token, same flags, `maxAge: 30d`
- `bp_city` — city preference, `httpOnly: false` (client reads for picker), `path: '/'`, `maxAge: 30d`
- **API-side refresh cookie:** `bp_refresh` scoped to `/api/v1/auth` — different scope from the Web-side cookies; not a conflict.

### File-by-file contracts (Phase 14)

**`lib/api.ts`** — `apiFetch<T>`, `authedApiFetch<T>`, `ApiError { status, code, errors }`. 10s default timeout. `AbortSignal.any()` composes internal timeout with caller signal.

**`lib/session.ts`** — `getSession`, `requireSession`, `setSessionCookies`, `clearSessionCookies` (uses `maxAge: 0`, not `.delete()`).

**`lib/catalog.ts`** — `fetchCategories`, `fetchCategoryBySlug`, `fetchServicesForCity`, `fetchServiceBySlug`, `fetchBannersForSlot`. `extractItems<T>` defensive unwrap. `CATALOG_TAGS` cache namespace.

**`lib/auth.ts`** — `getCurrentUser()` — `React.cache()`-wrapped. 401 → `null` silently.

**`lib/actions/auth.action.ts`** — `signIn(email, password)`, `signUp(name, email, password, role)`, `signOut()`. `extractValidTokens()` runtime guard.

**`lib/actions/city.action.ts`** — `setCity(slug)`, validates against `LAUNCH_CITIES`, writes cookie, `revalidatePath('/')`.

**`components/MarketingHeader.tsx`** — `'use client'`. 2-tier header. Props: `cityName`, `currentUser`, `cartCount?`. Owns: mobile drawer state, city picker state, auth modal triggers. Uses `useAuthModal()`. Wordmark + city tagline (`<Logo height={40} />` + `<span className={styles.tagline}>{cityName}</span>`), search form, mobile drawer with portal + focus trap + scroll lock.

**`components/MarketingHeader.module.css`** — 2-tier layout, responsive breakpoints at 900px (hide location) and 767px (mobile top bar + drawer).

**`components/HeroNav.tsx`** — `'use client'`. Homepage hero nav. Same pattern as `MarketingHeader` but overlay variant (transparent on hero blue). Desktop: wordmark + tagline below, center links (Change City · Categories · FAQ), actions (Sign In filled + Register outlined | UserMenu + primaryAction).

**`components/HeroNav.module.css`** — `.registerBtn` base shape (height 40, padding, border 1px solid #fff, transparent bg, white text), `.signInBtn` modifier (white fill, blue text), `.cartBtn` (outlined), `.drawerCta` (blue with explicit border to override UA default).

**`components/ServiceCard.tsx`** — Server Component. Props: `{ service: ServiceCardData }`. Renders thumbnail (CSS background), category badge, name (`<h3>`), meta (city · N providers).

**`components/ServiceCard.module.css`** — `.root`, `.thumbnail` (16/10), `.body`, `.badge`, `.title`, `.meta`.

**`components/brand/Logo.tsx`** — two-tone SVG wordmark. Uses `--logo-primary` (default `#0058f9`) and `--logo-ink` (default `#0f172a`). Override by setting those CSS variables on an ancestor. NOT `currentColor`.

**`app/(marketing)/(standard)/catalog/page.tsx`** — async Server Component. Reads `searchParams` (`q`, `city`, `category`), resolves active city (URL param overrides visitor city via `getResolvedCity()`), fetches `Promise.all([fetchServicesForCity(citySlug), fetchCategories()])`, filters in memory, renders grid of `<ServiceCard />` items. Renders `<div className="container">` — NOT `<main>` (the group layout owns that).

**`app/(marketing)/(standard)/layout.tsx`** — async. `Promise.all([getResolvedCity(), getCurrentUser()])`. Renders `<MarketingHeader cityName={city.name} currentUser={user} cartCount={0} />` then `<main id="main-content">` then `<SiteFooter />`.

**`app/(marketing)/(homepage)/layout.tsx`** — sync. Renders `<main id="main-content">` + `<SiteFooter />`. The homepage's own content (with `<HeroBanner />`) lives inside.

**`app/(marketing)/layout.tsx`** — sync. Renders `<AuthModalProvider>` wrapping a skip link + `{children}`. No `<main>`, no `<SiteFooter>`.

**`app/layout.tsx`** — root. Renders `<html lang="en"><body suppressHydrationWarning>{children}</body></html>`. Imports `tokens.css` then `globals.css`. Exports `metadata` and `viewport`.

### Role-adaptive nav rules

Duplicated across `HeroNav.tsx` and `MarketingHeader.tsx` as `getPrimaryAction(currentUser, cartCount)`:

| User | Right-side action |
|---|---|
| Signed out | none |
| Customer | `Quote Cart (N)` → `/cart` |
| Provider | `My Leads (0)` → `/provider/leads` |
| Admin | none |

`cartCount` is hardcoded `0` by both layout call sites today — will be wired when the cart API client lands. Provider lead count is a placeholder.

### Known Web-side follow-ups

See §24 (Known Issues) and §25 (Next Immediate Steps).

---

## 23. SEED COMMANDS

From repo root:
```
npm run seed:admin      --workspace=@businessplus/api
npm run seed:geo        --workspace=@businessplus/api
npm run seed:catalog    --workspace=@businessplus/api
npm run seed:providers  --workspace=@businessplus/api
npm run seed:config     --workspace=@businessplus/api
```

Smoke tests:
```
npx tsx --env-file=./.env apps/api/src/scripts/smoke-credits.ts
npx tsx --env-file=./.env apps/api/src/scripts/smoke-quotation.ts
npx tsx --env-file=./.env apps/api/src/scripts/smoke-quotation-customer.ts
npx tsx --env-file=./.env apps/api/src/scripts/smoke-payment.ts
npx tsx --env-file=./.env apps/api/src/scripts/smoke-review.ts
npx tsx --env-file=./.env apps/api/src/scripts/smoke-notification.ts
```

All exit non-zero on failure.

---

## 24. KNOWN ISSUES / OPEN ITEMS

### Closed this session (Phase 14 Slices 1–4 + refactor)

- ~~Web app has no API client~~ → closed by `lib/api.ts`
- ~~Homepage renders mock data~~ → closed
- ~~Auth modals do not exist~~ → closed
- ~~Sign In / Register navigate to 404s~~ → closed
- ~~Register fails Zod validation~~ → closed (`role` field added)
- ~~Cookies set to `"undefined"`~~ → closed (nested-response fix)
- ~~`/catalog` 404s from search form~~ → closed (Slice 4)
- ~~Header missing on `/catalog`~~ → closed (nested `(standard)` group)
- ~~Header renders inside `<main>`~~ → closed (structural refactor)
- ~~Role-adaptive nav (was §24 #27)~~ → **CLOSED** — signed-out visitors and providers no longer see "Quote Cart"
- ~~Mobile drawer in MarketingHeader missing~~ → closed

### NEW — deferred this session

**37. `/services/[slug]` service detail page does not exist.** Every card in the catalog grid and homepage grid links to `/services/<slug>`. Currently 404s. Blocks the natural "browse → view → add to cart" flow. **Target: next slice.**

**38. `/cart` page does not exist.** Header shows "Quote Cart (0)" to signed-in customers, links to `/cart` → 404.

**39. `/provider/leads` page does not exist.** Header shows "My Leads (0)" to signed-in providers, links to `/provider/leads` → 404.

**40. `/faq`, `/blog` pages do not exist.** Header nav links → 404.

**41. Add-to-cart entry point does not exist.** No button on cards, no interactive control on any page. The cart cannot be exercised until this lands. Precondition for Slice 5.

**42. `cartCount` hardcoded `0` in both `(homepage)/layout.tsx` and `(standard)/layout.tsx` call sites.** Becomes a real prop once the cart API client exists.

**43. Provider lead count hardcoded `0` in `getPrimaryAction()`.** Same evolution — a real prop once `/provider/leads` returns counts.

**44. Header city vs. page city mismatch.** When `?city=` overrides the visitor's resolved city, the header still shows the visitor's city (from `getResolvedCity()`), while the page shows the override. Both are correct by source-of-truth, but they visibly disagree. Two options: (a) pass `searchParams.city` into the header when present, or (b) accept the mismatch as a design choice. Deferred.

**45. Wordmark SVG is duplicated in three files.** `HeroBanner.tsx`, `HeroNav.tsx` (inline `WordmarkSVG`), and `MarketingHeader.tsx` (uses `<Logo />` from `components/brand/`). The `Logo` component is the correct long-term shape. Extract once a fourth consumer appears or when polishing.

**46. `getPrimaryAction()` is duplicated in `HeroNav.tsx` and `MarketingHeader.tsx`.** Extract to `lib/primary-action.ts` when a third consumer appears (§26 rule).

**47. Two marketing component conventions in parallel.** `src/components/marketing/*` (most) and `src/components/*` (`MarketingHeader.tsx`, `ServiceCard.tsx`). Move-only slice to unify when the diff is small.

**48. `(marketing)/layout.module.css` is dead.** Orphaned by the structural refactor. Safe to delete.

**49. `(marketing)/ServiceGrid.tsx` and `ServiceGrid.module.css` are dead orphans.** Live versions are under `components/marketing/`. Safe to delete.

### Inherited from earlier phases (unchanged)

6. `Review.providerId` declared `ref: 'ProviderProfile'` (should be `'User'`). Metadata-only.
7. `AUTO_PUBLISH_ENABLED` module constant — Phase 13c moves to `PlatformConfig`.
8. Diagnostic block still in `smoke-review.ts` — removable.
9. Direct `User` model imports in `review.service.ts` and `notification.service.ts` — promotion candidates.
10. **`UPSTASH_REDIS_URL` (HTTP cache) placeholder — currently disabled in `.env` because it caused 36-second response times.** Needs `AbortController` with ~500ms budget in `apps/api/src/modules/geo/geo.service.ts` (grep `cache read failed`).
11. Cloudinary URL builder deferred — `avatarPublicId` on quotation/review snapshots always null.
13. Cart item `formData` not moderated.
14. OCR scan not integrated.
15. `'flagged'` ModerationAction reserved, never emitted.
16. Atlas M0 `_id_` index corruption — occurred once.
17. Access token TTL 15 min.
18. `tierAtAssignment` typed `string`.
19. `TerminalLeadState` duplicated in 3 places.
20. **Worker deep-imports from `@businessplus/api/src/...`** — 4 jobs. Phase 8.5 target.
21. `matching.distribute_lead` returns `matchedProviderCount: 0`.
22. No external endpoints for Phase 8.4 subscription.
23. `ProviderProfile.tier` sync from `Subscription.tier` not wired.
24. `EADDRINUSE` on repeated API restart — see §28.
25. `consumeResponseForQuotation` uses `mongoose.connection.startSession()` directly.
26. No integration test for the transactional debit-then-ledger beyond `smoke-credits.ts`.

### Product decisions to make

**36. Card DTO mismatch.** Design mockups show address + freshness lines. Real `ServiceCardData` has neither. Current mapping uses `cityName` + `${providerCount} providers`. **Decision needed:** extend the API DTO with `address` + `postedAt`, or update the design.

---

## 25. NEXT IMMEDIATE STEPS

### Immediate next slice — `/services/[slug]` service detail page

Reasons:
1. Every card in the catalog grid and homepage grid already links there.
2. Blocks the natural "browse → view → add to cart" path.
3. `fetchServiceBySlug(slug, citySlug?)` already exists in `lib/catalog.ts`.
4. Unblocks the cart-adjacent flows and gives a real target for Add-to-Quote later.

**Files expected:**
- `app/(marketing)/(standard)/services/[slug]/page.tsx` — Server Component, `notFound()` on null
- `app/(marketing)/(standard)/services/[slug]/page.module.css`
- Possibly reuse `ServiceCard` from the catalog page for the "Related services" section

### Then Slice 5 — cart flow

Requires: `lib/cart.ts` API client, `/cart` page, add-to-cart wiring on either the detail page or on the service card. `Add to Quote` interaction needs a Client Component boundary.

**Precondition:** role-adaptive nav — already done.

### Then customer dashboard (Slice 6)

Where the user sees their posted quote requests, compares quotations, awards a winner. `/dashboard` route + `authedApiFetch` to `/quote-requests`.

### Deferred hardening queue (pre-launch)

- **API geo cache `AbortController`** (see §24 #10) — one file, ~10 lines
- **Phase 8.5 Worker extraction** — one focused session
- **Provider onboarding page `/become-a-provider`** — Phase 8.1 territory
- **Google OAuth** — disabled placeholder in `AuthModal`

### Deliberately deferred

- Phase 13c (Admin console) — after Phase 14 ships
- Phase 15 (Mobile) — after Phase 14

---

## 26. CODEBASE RULES (HARD CONSTRAINTS)

### AI Execution Rules

- **ONE FILE PER TURN** — exception: coupled files (flagged).
- **FULL-FILE OUTPUTS ONLY.** No snippets.
- **FOLDER / FILE / FULL PATH header** on every delivered file. Prefix with 🆕 NEW or 🔁 EXISTING.
- **VERIFY EVERY STEP.** Every file ships with `npm run typecheck --workspace=<workspace>`.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't yet exist.
- **NO ESSAYS.** Short design notes only.
- **NEVER give partial code.**
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Entire document inside a single fenced `markdown` code block. **Use a 4-backtick outer fence** so internal 3-backtick code blocks stay contained. Fence must close. **Nothing else in the message.**
- **PATH FORMAT:** repo-root-relative.
- **SMOKE TESTS ARE MANDATORY** for money/revenue paths and any cross-collection write.

### TypeScript Rules

- `strict: true`, all flags on. Including `noUnusedLocals` and `noUnusedParameters`.
- Underscore prefix honored ONLY on parameters. Local variables named `_foo` still error.
- String literal unions over `enum`. `import type` for type-only. `readonly` on every field. Discriminated unions. Never `any`. `satisfies` for exhaustive checks.
- **`import type` vs value import discipline:** `Types.ObjectId` as TYPE → `import type`. `new Types.ObjectId()` as VALUE → `import { Types }`.

### Folder Rules

- `shared/models/*.model.ts` — full Mongoose models, FLAT.
- `shared/models/*.schema.ts` — reusable sub-schema fragments, FLAT.
- `modules/<feature>/{repository,service,controller,routes,constants}.ts`.
- Web: `app/<route>/page.tsx` for routes, `components/<feature>/<Component>.tsx` for shared UI, `lib/*.ts` for primitives, `lib/actions/*.action.ts` for Server Actions.

### Server Action Rules ('use server' files)

- **ONLY async functions may be exported.** Constants, classes, sync functions, and type aliases must be module-private OR moved to a sibling non-`'use server'` file.
- Types can't be exported either — callers use `Awaited<ReturnType<typeof actionName>>`.
- Cookie writes via `cookies()` from `next/headers` — allowed in Server Actions and Route Handlers, NOT in Server Components.
- Server Actions must call `revalidatePath('/')` or the caller must `router.refresh()` to reflect new state.

### ApiError

No 402 factory — insufficient credits surface as 422 with `PROVIDER_INSUFFICIENT_CREDITS`.

### Architecture Rules

- Source-first monorepo. Money always integer minor + ISO code. `cityId` scoping — no `tenantId`.
- Cross-cutting middleware mounted ONCE at `/api/v1`.
- Static paths BEFORE param paths.
- Mongoose `autoIndex: false`.
- `sparse: true` NEVER on fields with defaults — use `partialFilterExpression`.
- Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`.
- Ownership violations yield 404, not 403.
- **Never declare a local interface to shape an API response.** Use `@businessplus/shared-types`.

### Response Envelope Rules

- All success via `sendSuccess` / `sendCreated` / `sendEmpty` / `sendPaginated`.
- **204 No Content is NOT USED.** "Success but no resource" → 200 with `data: {}` via `sendEmpty`.
- Handlers behind `authenticate` open with `const user = requireAuth(req);` — never `req.user!`.

### Naming

Files `kebab-case.ts`, `PascalCase.model.ts`. Types `PascalCase`. Functions `camelCase`. Constants `SCREAMING_SNAKE_CASE`. Union members `snake_case` literals.

### Style

2-space indent, single quotes, trailing commas, 100-char width, LF, semicolons. No `console.log` in app code (except explicit `console.warn`/`console.error` in documented error paths). Braces on every `if`/`for`/`while`.

### JSDoc Comment Rules

- **Never write `**/` inside a `/* ... */` comment.** Use `<segment>/route.ts` or drop the trailing slash.

### Web-specific rules (Phase 14)

- **Route groups `(name)` do not appear in URLs.** Moving `page.tsx` between `(marketing)/` and `(marketing)/(standard)/` does not change its URL.
- **Recalculate relative import depth on every file move.** A file that moves one level deeper needs one more `../` on every `../../` import it already has.
- **Server Component default; Client Component opt-in** with `'use client'`. Client Components cannot read `next/headers`.
- **Always declare `border` explicitly on `<button>` elements** — otherwise the UA default (~2px outset ButtonBorder) shows through. This class of bug is now documented twice in the codebase (`HeroNav.module.css` `.drawerCta`, `MarketingHeader.module.css` `.drawerCta`).
- **Two-variant buttons: shared base class + modifier.** Both auth buttons share `.registerBtn` shape, `.signInBtn` only overrides fill and color.
- **`<Logo />` color overrides go on ancestors via `--logo-primary` / `--logo-ink`**, not via `color: ...`.
- **`<body suppressHydrationWarning>`** on the root layout — suppresses Grammarly / LastPass body-attribute hydration noise without masking real mismatches.

---

## 27. CRITICAL LESSONS FROM PHASES 1–14

Phases 1–12: lessons 1–121 (unchanged from v15.1 §25).

**Phase 13a + 13b (unchanged):** 122–128.

**Phase 14 (Slices 1–3, unchanged):** 129–150.

**Phase 14 (Slices 4 + refactor — new this session):**

**151. Route groups `(name)` are URL-transparent.** Moving a page between `(marketing)/` and `(marketing)/(standard)/` does not change its URL. This is the mechanism that lets `(standard)` supply different chrome to inner pages without touching the file's public path. Do not confuse route groups with route segments.

**152. Recalculate relative import depth on every file move.** A page that moves one directory level deeper (e.g. `(marketing)/catalog/page.tsx` → `(marketing)/(standard)/catalog/page.tsx`) needs one additional `../` on every relative import. Failure mode: `TS2307: Cannot find module`. Symptom is unambiguous; fix is one-line per affected import.

**153. PowerShell is the source of truth for file location; the VS Code tree is not.** The VS Code explorer indentation can make a file appear nested under a folder when it is actually a sibling. When a file's location is in question, `Get-ChildItem -Recurse -Filter '<name>'` is authoritative. Two files in this session (`MarketingHeader.tsx`, `ServiceCard.tsx`) turned out to live at `src/components/` when the initial tree screenshot suggested `src/components/marketing/`.

**154. `<button>` elements carry a UA default border.** Every major browser applies a ~2px outset `ButtonBorder`. A CSS class that sets `background` and `color` but omits `border` leaves that default in place — producing a heavy dark ring that looks broken. **Always declare `border` explicitly**, even when the intended border is invisible (`border: 1px solid <fill-color>`). This bug reproduced twice this session (auth buttons, drawer CTA).

**155. Two-variant components: shared base class + modifier class.** When two visual variants share a shape but differ in fill, put the shape in the base class and the fill in the modifier. Both auth buttons in `HeroNav` share `.registerBtn` shape (height, padding, border-width, radius, font, focus ring). Only `.signInBtn` overrides `background` and `color`. This prevents the two variants from drifting on any property except the one that intentionally differs.

**156. `<Logo />` does not use `currentColor`.** It reads two CSS custom properties — `--logo-primary` (default `#0058f9`) and `--logo-ink` (default `#0f172a`). Setting `color: white` on an ancestor has no effect. To force the logo white (e.g. on a blue mobile strip), set BOTH variables on an ancestor. Missing one leaves that half of the wordmark in its brand color, producing an inconsistent "half-white, half-blue" look.

**157. Browser extensions mutate `<body>` before React hydrates.** Grammarly adds `data-new-gr-c-s-check-loaded` and `data-gr-ext-installed`; LastPass adds `data-lastpass-*`. React sees attributes it did not render, warns about an unfixable hydration mismatch. `<body suppressHydrationWarning>` is the standard, documented fix. It silences the warning only for that element's attribute set, not for real mismatches in descendants.

**158. Read the error overlay's "Error Type" line, not just the stack.** When the Next.js dev overlay flagged a hydration mismatch, the first instinct was to look at the file path in the code frame. The actual cause was environmental (browser extension). The "Error Type: Console Error" classification and the "It can also happen if the client has a browser extension installed" hint in the message body were the real diagnostic. Read the message, not just the location.

**159. Ask before assuming a file's location from a screenshot.** Twice this session, a partial tree screenshot led to writing an import path that pointed at the wrong folder. The correct move is to ask for a `Get-ChildItem` confirmation of the specific file before writing code that imports it.

**160. A coupled file move + content edit is one atomic action.** When a page moves to a new directory AND its imports need updating, the two changes must land together or the build breaks. Splitting them across turns requires the user to accept a broken build for one intermediate step — acceptable if the fix is trivial, but best avoided when possible.

**161. `ServiceCard.module.css` and `MarketingHeader.module.css` are different files — do not confuse them.** A user pasted the wrong file's content into the wrong path this session, breaking the catalog card rendering (all class names resolved to `undefined`, browser fell back to UA defaults: blue links, no card box, no badge). When a component renders unstyled, check the CSS module content against the component's referenced class names before anything else.

**162. Move-only refactors deserve their own turn.** Extracting `ServiceCard` was split into two turns: (1) create the new component + its CSS in isolation — this produces the exact same rendered output because nothing imports it yet; (2) wire the page to use it, delete the local version. Each turn's output is verifiable in isolation. Combining them risks a regression where the cause is ambiguous.

**163. Skip the `<main>` landmark duplication — one page, one main.** A page that renders `<main>` inside a layout that also renders `<main>` produces invalid nested-landmark HTML. Server Components returning page content should return a `<div>` or `<Fragment>`, not `<main>`. The landmark is a layout responsibility.

**164. Skip link target must be unique in the rendered document.** Only one `id="main-content"` per page. This is why the structural refactor moved `<main>` out of the outer layout and into sibling group layouts: two layouts composed in one tree cannot both render `<main id="main-content">` if any page might render under either.

**165. `React.cache()` for per-request memoization of Server-side helpers.** `getCurrentUser` and `getResolvedCity` are called by multiple Server Components per render. Without `cache()`, each caller fires its own request or header read. With `cache()`, the work happens once per render tree. Standard pattern for Server-side data helpers in Next.js 15+.

**166. Runtime-validate API responses even when TypeScript says you don't have to.** `apiFetch<T>` returns whatever the caller declared, not what the server sent. Every API boundary is a place where a schema change on one side can silently break the other. Cheap runtime guards catch contract drift as a graceful failure instead of corruption.

**167. Defensive list-payload unwrap beats strict typing at the client boundary.** When the exact envelope key is uncertain (`items` vs `data` vs `services` vs `list`), a helper that tries all known keys and logs a warning on unknown shapes is more robust than a strict `.items` access that crashes the page.

**168. Client Components cannot read `next/headers`.** Auth state must be resolved on the Server and passed down as a prop. Symptom if attempted: build error about `next/headers` not being available in the browser bundle.

**169. Role at the TRIGGER, not in the form.** For products with customer/provider role split, do not put a role picker inside the register modal. The user's intent is expressed by which CTA they clicked ("Get Started Now" vs "Join BusinessPlus"). The modal reads the role as a prop.

**170. Never show a tool button to a user who can't use it.** Showing "Quote Cart" to a signed-out visitor or to a provider is a false affordance. Match the nav to what the user can actually do. This is the rule behind the role-adaptive primary action fix.

**171. Deferred decisions must be captured in writing — in three places.** (a) as a numbered entry in the handoff's Known Issues with rationale and target slice, (b) as a precondition under the next relevant slice in Next Steps, (c) as a code comment at the point of deferral. The worst outcome is not the deferral — it's the deferral being forgotten.

**172. Sign-out must clear cookies unconditionally.** The API call to revoke the refresh token is security-critical but network-dependent. If it fails, the user must still be signed out from the Web app. Order: try API call in try/catch (log on failure), then unconditionally clear cookies. The action always returns `{ success: true }`.

**173. Server-side validation is defense in depth, not redundancy — even in Server Actions.** `setCity` re-validates the slug against `LAUNCH_CITIES` even though the caller is our own Client Component. Server Actions are network-reachable and can be invoked directly by a hand-crafted request.

**174. `AbortSignal.any()` composes timeout + caller signal cleanly.** For a fetch that needs both an internal timeout (10s) and caller-supplied abort support: `AbortSignal.any([timeoutSignal, callerSignal])`. Node 20+ and modern browsers support it.

**175. Port-cleanup commands on Windows require `Get-NetTCPConnection`, not `netstat` piping.** `Get-NetTCPConnection -LocalPort 3000 | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force }` handles the API port and dev server port cleanly.

**176. Order API and Web dev server startups.** API first (wait for `listening on http://localhost:5000`), then Web. The Web app's first page load immediately fetches from the API.

**177. `revalidatePath('/')` on a mutation re-runs middleware, which re-attaches request headers.** The cookie-based city change flow: Server Action writes `bp_city` → `revalidatePath('/')` → Next.js re-renders the page → middleware runs with the new cookie → attaches new `x-resolved-city-*` headers.

**178. Turbopack sometimes serves a stale CSS-module cache after a file is overwritten.** Symptom: a CSS change lands on disk but the browser still shows the old styling (or a completely stale version). Fix: kill the dev server, `Remove-Item -Recurse -Force 'apps/web/.next'`, restart. This is a known dev-server quirk, not a code bug.

**179. `<h3>` in a `<li>` inside a `<ul>` is valid.** The catalog grid uses `<ul><li><ServiceCard /></li></ul>` and the card's title is `<h3>`. The heading hierarchy (page `<h1>` → card `<h3>`) is legal even without an intervening `<h2>` — heading levels may skip. Screen readers use the outline for navigation, not for sequential validation.

**180. Two conventions can coexist in `components/` — don't refactor them mid-slice.** `MarketingHeader.tsx` and `ServiceCard.tsx` live at `src/components/`; most other marketing components live at `src/components/marketing/`. This is pre-existing. Move-only refactors of this shape are their own slice, not an incidental change while building features on top.

**181. Server → Client prop serialization is one-way and shallow.** Plain objects, strings, numbers, arrays, Dates. Not functions. Not class instances. Not Symbols. Passing `ReactNode` as children through a Client Component is fine (the client wrapper sees a composed tree, not a function).

**182. `createPortal` requires a `mounted` state guard for SSR safety.** `document` does not exist on the server. `useState(false)` + `useEffect(() => setMounted(true), [])` renders `null` on the server and the portal on the first client render. Standard pattern for every modal / drawer in the codebase.

**183. Focus trap, scroll lock, and Escape handler are three independent effects.** Each should be its own `useEffect` with its own dependency array. Bundling them into one effect makes the cleanup logic fragile (three different teardowns in one function). Split them.

**184. When moving a folder (not just a file), every relative import in every moved file recalculates.** We moved `catalog/` into `(standard)/catalog/` this session. Only `catalog/page.tsx` had imports to fix because it was the only file. A folder with N files needs N fixes.

**185. `Get-ChildItem` with `-Filter` is case-insensitive on Windows PowerShell.** `-Filter 'catalog'` matches `Catalog`, `CATALOG`, `catalog`. When you need case sensitivity for a diagnostic, use `-Recurse | Where-Object { $_.Name -cmatch 'pattern' }`. Not an issue in this session but worth knowing.

**186. Never combine a folder move with a content edit in one turn.** Move first (contents unchanged, verify only file location). Then edit (path-adjust imports, verify typecheck). Two turns, two verifiable states.

**187. `<span>` inside `<a>` is fine; `<a>` inside `<a>` is not.** The wordmark anchor wraps `<Logo />` (SVG) and `<span className={styles.tagline}>` (text). Both are non-interactive children. If a future tagline ever needs its own click target, it must NOT be a nested `<a>` — that's invalid HTML and behaves unpredictably.

**188. CSS Modules class names must match between TSX and CSS.** When `ServiceCard.tsx` references `styles.thumbnail`, `styles.badge`, etc., the `.module.css` file for that component must define `.thumbnail`, `.badge`, etc. If it contains class names from a different component (as happened this session), every `styles.foo` resolves to `undefined` and the browser silently falls back to UA defaults. Visual symptom: unstyled cards, blue link text, no borders.

**189. A dev-server "1 Issue" badge is not always an error you introduced.** Before assuming a warning came from the current change, look at the file path in the code frame. If the path points at a root-layout `<body>` mismatch with attributes you never set (`data-new-gr-c-s-check-loaded` etc.), it's environmental (browser extension). The fix belongs in the root layout (`suppressHydrationWarning`), not in the file you were editing.

**190. Turbopack Hot Reload emits `[Fast Refresh] rebuilding` / `[Fast Refresh] done in NNNms` noise.** These are informational, not errors. They appear in the browser console on every file save. Ignore them.

**191. An empty `h3` container with a click-handler ancestor is not clickable by default.** All cards must be `<a href>` wrapping the content, not a `<div>` with an `onClick`. The codebase uses `<a>` for every card and every drawer row that navigates. Preserve this — it's what makes cards keyboard-accessible for free.

**192. `<select>` elements have a native appearance that varies by browser.** The catalog filter `<select>` retains default background (white) and native arrow. Setting `appearance: none` would require re-implementing the arrow. Until the design calls for a custom select, native is correct.

**193. `minWidth: 0` on flex/grid children prevents content-driven overflow.** `minmax(0, 1fr)` in a grid, or `min-width: 0` on a flex child, is what allows a long unbreakable string (e.g. long city name) to shrink rather than force the container to overflow. The `HeroNav.module.css` `.root` grid uses `minmax(0, 1fr)` for this reason.

**194. A `/catalog` route group's `layout.tsx` and its `page.tsx` sit at different depths — different `../` counts.** `(standard)/layout.tsx` uses three `../` to reach `src/`. `(standard)/catalog/page.tsx` uses four. Both are correct for their own depth. Don't assume one path works in both files.

**195. `<body suppressHydrationWarning>` goes on the JSX element, not in metadata.** It is a React DOM attribute; the App Router's `metadata` export has no field for it.

---

## 28. DEVELOPMENT WORKFLOW (PowerShell Recipes)

**Port cleanup (used repeatedly this session):**

```powershell
foreach ($port in 3000, 5000) {
  Get-NetTCPConnection -LocalPort $port -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique |
    ForEach-Object {
      Write-Host "Killing PID $_ on port $port"
      Stop-Process -Id $_ -Force
    }
}
```

**Clear Turbopack cache (used this session when CSS module changes did not propagate):**

```powershell
Remove-Item -Recurse -Force 'apps/web/.next' -ErrorAction SilentlyContinue
```

**Verify a port is clear:**

```powershell
Test-NetConnection -ComputerName localhost -Port 5000 | Select-Object TcpTestSucceeded
```

**Find every `layout.tsx` in the app tree:**

```powershell
Get-ChildItem -Path 'apps/web/src/app' -Filter 'layout.tsx' -Recurse | Select-Object FullName
```

**Find a specific file anywhere under `src/` (case-insensitive on Windows):**

```powershell
Get-ChildItem -Path 'apps/web/src' -Recurse -Filter 'ServiceCard*' | Select-Object FullName
```

**Move a folder (parentheses in route-group names require quotes):**

```powershell
Move-Item 'apps/web/src/app/(marketing)/catalog' 'apps/web/src/app/(marketing)/(standard)/catalog'
```

**Time an API call:**

```powershell
curl.exe -w "`nTime: %{time_total}s`n" "http://localhost:5000/api/v1/catalog/services?city=dubai"
```

**Never run anything else in the API's terminal.** When `tsx watch` is running, the prompt should NOT return. Its return means the process died.

**Smoke test ordering matters.** `smoke-review.ts` clears all reviews for `provider1@test.local` at setup; `smoke-notification.ts` creates fixtures for the same provider. Run sequentially.

---

## 29. LOCKED ARCHITECTURAL DECISIONS

1–126 (unchanged from v15.1 §27).

**Phase 14 Web client decisions (Slices 1–3, unchanged):** 127–142.

**Phase 14 (Slices 4 + refactor — new this session):**

**143. `<main>` and `<SiteFooter>` belong to route-group layouts, not the outer marketing layout.** Every chrome variant composes its own shell. This makes the header and main siblings in the DOM, and it makes the skip link target unique per rendered page.

**144. Two sibling groups under `(marketing)/`: `(homepage)` and `(standard)`.** The homepage has an integrated hero nav; inner pages get the 2-tier `MarketingHeader`. Encoding this difference in the route tree (rather than conditionals in one layout) keeps each shell honest.

**145. `MarketingHeader` is a Client Component.** It needs mobile drawer state, city picker state, and auth-modal context access. Server layout passes `cityName` and `currentUser` as props.

**146. `ServiceCard` is a Server Component.** No interactivity needed today. When an Add-to-Quote button is added, it becomes the Client Component boundary — the shape stays, the interactivity moves with the feature.

**147. `ServiceCard` lives at `src/components/ServiceCard.tsx`.** Sibling of `MarketingHeader.tsx`. The `components/marketing/` subfolder convention is pre-existing and predated these two components. Move-only unification is a future slice.

**148. Card thumbnails use CSS `background-image`, not `next/image`.** Cloudinary loader is deferred (§24 #11). When it lands, swap to `<Image fill />` in `ServiceCard.tsx` — one file.

**149. Role-adaptive primary action is computed by a duplicated helper, not a shared module.** `getPrimaryAction()` lives in both `HeroNav.tsx` and `MarketingHeader.tsx`. Per §26, extraction happens when a third consumer appears.

**150. Auth buttons use shared base + modifier CSS classes.** `.registerBtn` (shape) + `.signInBtn` (fill). Register uses base only. If a second variant of the primary action button ever needs a distinct fill, same pattern applies.

**151. `<Logo />` color is overridden via CSS custom properties on an ancestor.** Not via `currentColor`. See §27 lesson #156.

**152. `<body suppressHydrationWarning>` is permanent on the root layout.** Browser extensions are out of our control. The flag is the correct declaration.

**153. Filter state is URL state.** Every filter change is a GET navigation. Zero client-side JS for the flow. Preserves back-button and shareable URLs at the cost of full navigations — acceptable for a marketing-grade listing page.

**154. Service detail pages (when they exist) will live at `(marketing)/(standard)/services/[slug]/page.tsx`.** Uses the same `(standard)` chrome. `notFound()` on null from `fetchServiceBySlug`.

---

## 30. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0–13b complete on the API/worker side. Phase 14 Slices 1–4 complete on the Web side, plus the structural route-group refactor (main + footer moved into `(homepage)`/`(standard)` group layouts) and the role-adaptive nav fix. The MarketingHeader is now a Client Component with a mobile drawer. The catalog page (`/catalog`) is fully wired with URL-as-state filters. `ServiceCard` is extracted. **Next: Phase 14 Slice 5 — `/services/[slug]` service detail page.** Follow the ONE FILE PER TURN rule and FOLDER/FILE/FULL PATH header format. Path format must be repo-root-relative. Smoke tests mandatory for cross-collection write paths.

**Context budget:** Start a fresh chat every 8–12 files. Re-paste this document at the top of each new chat.

**Next handoff trigger:** After Phase 14 Slice 5 (service detail) + Slice 6 (cart) land, produce `handoff_v18.md` — fold in v17 + those slices, keep every locked decision and lesson, update the folder tree, append new lessons.

**Pre-launch hardening queue (must be cleared before `platformMode` flips to `monetized`):**
1. API geo cache `AbortController` (see §24 #10)
2. Phase 8.5 Worker extraction (see §24 #20)
3. Provider onboarding page (see §25)
4. Google OAuth (see §25)

**Known dead files, safe to delete when convenient:**
- `apps/web/src/app/(marketing)/layout.module.css`
- `apps/web/src/app/(marketing)/ServiceGrid.tsx` (orphan; live version is in `components/marketing/`)
- `apps/web/src/app/(marketing)/ServiceGrid.module.css` (same)
- `apps/web/src/index.ts` (placeholder workspace file)

---

*End of handoff v17.0 — Single comprehensive document. Total files built across all phases: ~310 (~20 new this session). Phases 0–13b complete (API/worker). Phase 14 Slices 1–4 + structural refactor complete (Web). Nine architectural pillars preserved: payment audit trail, entitlement gate, transactional money path, quotation state machine, review aggregate, notification dispatch with preferences, moderation audit trail, route-group chrome separation, role-adaptive primary action. Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, nothing else in the message.*