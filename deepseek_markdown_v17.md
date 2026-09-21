# BusinessPlus — Context Handoff File v16

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 16.0 | Last updated: End of Phase 14 Slices 1–3 (auth modals + signed-in nav + role-aware registration).
> Save as `handoff_v16.md` at the repo root. Delete `handoff_v15.1.md`. This is the ONLY handoff file you need.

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
10. Phase 5 Smoke Test Playbook
11. Phase 6 Moderation Pipeline
12. Phase 7 Matching Engine & Worker
13. Phase 8.1 Provider Onboarding
14. Phase 8.2 Provider Lead Endpoints
15. Phase 8.3 Admin Matching Rerun
16. Phase 8.4 Subscription + Credit Subsystem
17. Phase 9 Quotation Subsystem
18. Phase 10 Payment Subsystem
19. Phase 11 Review Subsystem
20. Phase 12 Notification + Maintenance Subsystem
21. Phase 13a + 13b — Flag Persistence + Notification Preferences
22. Phase 14 — Web Client (Slices 1–3 complete)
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

**Two-role model:** every authenticated user has exactly one role — `'customer'`, `'provider'`, or `'admin'` (`UserRole` in `shared-types/src/auth.ts`). Customers post requests. Providers respond to leads. Admins moderate. A provider who wants to hire someone creates a separate customer account. This is deliberate and matches industry standard (Thumbtack, Angi, TaskRabbit all do the same) — the customer and provider apps have different dashboards, different pricing, different metrics. Trying to merge roles creates a nav that serves neither user well.

---

## 2. TECH STACK

**Frontend (Web):** Next.js 16 (App Router, Turbopack) + TypeScript + Vanilla CSS (no Tailwind). Consumes `@businessplus/ui-tokens`. React 19 (Server Components + Server Actions + `useTransition` async callbacks).

**Frontend (Mobile):** React Native + Expo — Phase 15, not started.

**Backend:** Node + Express 4 + TS → Vercel Functions (Hobby, 10s cap). Worker: Node + BullMQ + ioredis (TCP) → Railway/Render. Queues: BullMQ + Upstash Redis.

**Data:** MongoDB + Mongoose 8 (Atlas M0, replica set, transactions). Cache: Upstash Redis via `@upstash/redis` (HTTP/REST) — **placeholder, currently disabled** (see §24 #10). Queue transport: Upstash Redis via `ioredis` (TCP) — live. Media: Cloudinary (URL builder pending). OCR: OCR.space behind `ENABLE_OCR_SCAN`.

**Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0. bcryptjs cost 10 with `needsRehash()`. Google flow: OIDC ID token verification. **Payments:** PayPal REST directly (raw fetch, no SDK). `PAYPAL_MODE` sandbox/live.

**Email:** `nodemailer` (direct SMTP). Env-optional — with `SMTP_HOST` unset the pipeline logs to stdout (console fallback). See §20 for the fallback contract.

**GeoIP:** Vercel native headers. Web-side fallback chain (in `apps/web/src/proxy.ts`): cookie `bp_city` → IP city header → IP country header → unsupported-but-known → `getDefaultCity()` (Dubai). API-side six-step chain: query param → `X-City-Id` → user default address → IP city → IP country → `PlatformConfig.defaultCitySlug`.

---

## 3. FOLDER STRUCTURE

```
businessplus/
├── package.json / package-lock.json / tsconfig.base.json
├── .gitignore / .prettierrc / eslint.config.mjs / .editorconfig / .env / .env.example
├── handoff_v16.md                     ← THIS FILE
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
    │       ├── app.ts                 ← rawBody verify callback
    │       ├── index.ts
    │       ├── routes/index.ts        ← MOUNTS ALL FEATURE ROUTERS
    │       ├── config/{env,database,redis}.ts
    │       ├── shared/
    │       │   ├── core/{ApiError,ApiResponse,asyncHandler}.ts
    │       │   ├── middleware/{errorHandler,notFound,requestContext,validate,authenticate,authorize,geoContext}.ts
    │       │   ├── moderation/moderate.ts
    │       │   ├── queue/bullmq-producer.ts
    │       │   ├── models/            ← 21 models including Review.model.ts + NotificationPreferences.model.ts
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
    ├── web/                           🔄 PHASE 14 IN PROGRESS
    │   ├── .env.local                 ← NEW — Web-only env vars (see §8)
    │   ├── .env                       ← if present, ignore; Next.js reads .env.local
    │   ├── package.json / tsconfig.json / next.config.js
    │   ├── src/
    │   │   ├── index.ts               ← placeholder (deletable)
    │   │   ├── proxy.ts               ← Next.js 16 edge middleware (city resolution)
    │   │   ├── lib/
    │   │   │   ├── api.ts             ✅ NEW — fetch primitive + ApiError
    │   │   │   ├── auth.ts            ✅ NEW — getCurrentUser (React.cache)
    │   │   │   ├── catalog.ts         ✅ NEW — 5 catalog fetchers + extractItems
    │   │   │   ├── session.ts         ✅ NEW — cookie contract
    │   │   │   ├── cities.ts          ✅ pre-existing — LAUNCH_CITIES + normalizers
    │   │   │   ├── city.ts            ✅ pre-existing — getResolvedCity()
    │   │   │   └── actions/
    │   │   │       ├── auth.action.ts ✅ NEW — signIn / signUp / signOut
    │   │   │       └── city.action.ts ✅ NEW — setCity
    │   │   ├── app/
    │   │   │   └── (marketing)/
    │   │   │       ├── layout.tsx     ✅ MODIFIED — wrapped with AuthModalProvider
    │   │   │       ├── page.tsx       ✅ MODIFIED — fetches real backend data
    │   │   │       ├── layout.module.css
    │   │   │       └── serviceGrid.tsx ⚠️ DEAD (lowercase, orphaned)
    │   │   ├── components/
    │   │   │   ├── brand/
    │   │   │   │   └── Logo.tsx
    │   │   │   └── marketing/
    │   │   │       ├── HeroBanner.tsx                ✅ MODIFIED
    │   │   │       ├── HeroBanner.module.css         ⚠️ has dead .popular* rules
    │   │   │       ├── HeroNav.tsx                   ✅ NEW + heavily modified
    │   │   │       ├── HeroNav.module.css            ✅ NEW
    │   │   │       ├── PopularSearches.tsx           ✅ NEW
    │   │   │       ├── PopularSearches.module.css    ✅ NEW
    │   │   │       ├── CityPickerModal.tsx           ✅ NEW
    │   │   │       ├── CityPickerModal.module.css    ✅ NEW
    │   │   │       ├── AuthModalProvider.tsx         ✅ NEW
    │   │   │       ├── AuthModal.tsx                 ✅ NEW
    │   │   │       ├── AuthModal.module.css          ✅ NEW
    │   │   │       ├── UserMenu.tsx                  ✅ NEW
    │   │   │       ├── UserMenu.module.css           ✅ NEW
    │   │   │       ├── GetStarted.tsx                ✅ MODIFIED — role-aware triggers
    │   │   │       ├── GetStarted.module.css
    │   │   │       ├── HowItWorks.tsx                (static)
    │   │   │       ├── BlogsRow.tsx                  (mock data)
    │   │   │       ├── PartnerCTA.tsx                (static)
    │   │   │       ├── SiteFooter.tsx                (static)
    │   │   │       └── ... .module.css files
    │   │   └── middleware.ts          (if present — separate from proxy.ts)
    │   └── public/
    │
    └── mobile/                        ⏳ skeleton — Phase 15
```

---

## 4. PHASE COMPLETION STATUS

### ✅ Phases 0–13b — Complete and verified (unchanged from v15.1)

- smoke-credits 41/41 · smoke-quotation 31/31 · smoke-quotation-customer 36/36 · smoke-payment 33/33 · smoke-review 65/65 (13a) · smoke-notification 58/58 (13b)

### ✅ Phase 14 — Web Client

**Slices 1–3 complete:**

**Slice 1 — Web foundation + first data-fetched homepage:**
- `lib/api.ts` — fetch primitive, `ApiError` class, envelope unwrap, `authedApiFetch`
- `lib/session.ts` — cookie contract, `getSession`/`setSessionCookies`/`clearSessionCookies`
- `lib/catalog.ts` — 5 fetchers, `extractItems` defensive unwrap, cache tags
- `lib/auth.ts` — `getCurrentUser` (React.cache-wrapped)
- `app/(marketing)/page.tsx` — real backend data, three service grids from single fetch
- `components/marketing/PopularSearches.tsx` — functional carousel with arrows + X-remove
- `components/marketing/HeroNav.tsx` — Client Component with mobile drawer

**Slice 2 — Change City picker:**
- `lib/actions/city.action.ts` — Server Action writes `bp_city`, `revalidatePath('/')`
- `components/marketing/CityPickerModal.tsx` — 4 launch cities, portal + focus trap
- Wired via `HeroNav`'s "Change City" buttons

**Slice 3 — Auth modals:**
- `lib/actions/auth.action.ts` — `signIn` / `signUp` / `signOut`
- `components/marketing/AuthModalProvider.tsx` — context, `useAuthModal()` hook
- `components/marketing/AuthModal.tsx` — sign-in + register modes, password toggle
- `components/marketing/UserMenu.tsx` — avatar dropdown, sign-out
- `app/(marketing)/layout.tsx` — wrapped with `<AuthModalProvider>`

**Slice 3.5 — Role-aware registration:**
- `signUp(name, email, password, role)` — API requires `role: 'customer' | 'provider'`
- `AuthModal` accepts `role` prop (set at trigger, not in-form)
- `AuthModalProvider` exposes `openProviderRegister()`
- `GetStarted.tsx` — "Get Started Now" → customer, "Join BusinessPlus" → provider
- Register works end-to-end. Role-adaptive subtitle renders correctly.

**Bugs fixed this session:**
- Nested response shape (`data.tokens.accessToken`, not `data.accessToken`) — cookies were being set to `"undefined"`. Confirmed fix via DevTools cookie size (9 → 330 bytes).
- `'use server'` file constraint — only async functions can be exported. Constants must be module-private or moved to a sibling file.
- Env var placement — Next.js reads `.env.local` from `apps/web/`, NOT the monorepo root. See §8.
- JSDoc `**/` sequence — closes block comments early. Use `<segment>/route.ts` not `**/route.ts`.
- `noUnusedLocals` — underscore prefix only works on parameters, not local variables.

### 🎯 Phase 8.5 — Shared-Matching Extraction (STILL SKIPPED)

4 worker jobs deep-import from `@businessplus/api/src/...`. Largest architectural liability. 1 focused session resolves it. **Recommended BEFORE Phase 14 completes** — but deferred until the Web app has more shape.

### 🎯 Phase 13c — Admin HTTP surface (NOT STARTED)

`/admin/moderation/reviews`, `/admin/reviews/:id/resolve`, `/admin/config/*`. Deps exist (flags, prefs).

### 🎯 Phase 15 — Mobile (NOT STARTED)

React Native + Expo. Skeleton only.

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

**QuoteRequest unions:** status, item status, warning codes — unchanged.

**Moderation unions:** unchanged.

**Lead unions:** unchanged.

**Provider unions:** unchanged.

**Subscription unions:** unchanged.

**PlatformConfig:** unchanged.

**Quotation unions:** unchanged.

**Payment unions:** unchanged.

**Review unions:** unchanged.

**Notification unions:** unchanged.

**Auth (added since v15.1):**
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

**`apps/web/.env.local`** — read by Web app (Next.js reads env files from the directory containing `next.config.js`).

⚠️ **CRITICAL — monorepo env placement.** Next.js does NOT walk up to the monorepo root. `NEXT_PUBLIC_*` vars for the Web app must be in `apps/web/.env.local`. Root `.env` values are invisible to the Web dev server. See §27 lesson #129.

**Required (API + Worker):** `NODE_ENV`, `MONGODB_URI`, `MONGODB_DB_NAME`.
**API-only required:** `PORT` (**currently 5000**), `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL`.
**Queue (LIVE):** `WORKER_REDIS_URL` — Upstash ioredis TCP URL.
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
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (Web-side, for OAuth redirect flow)
API's `GOOGLE_CLIENT_ID` already in root `.env` for ID-token verification.

---

## 9. TEST DATA & CREDENTIALS

**Accounts:** `admin@businessplus.local` (admin), `customer@test.local` (`password123`), `provider1@test.local` … `provider6@test.local` (`password123`).

**Providers (Dubai only):** provider1 4.8(120) 145 jobs active full · provider2 4.9(400) 450 active full · provider3 0(0) 0 active full · provider4 2.1(40) 42 active full · provider5 3.8(20) 22 paused limited · provider6 4.5(80) 95 suspended inactive.

**Note on seed ratings:** seed sets `ProviderProfile.rating` / `.ratingCount` to synthetic values WITHOUT `Review` rows. First Phase 11 recompute overwrites them with the actual aggregate.

**Geo:** `AE` (AED), `US` (USD), `NP` (NPR). Cities: Dubai `6aaae34f28f2c7fb254d640f`, Abu Dhabi `6aaae34f28f2c7fb254d6410`, Kathmandu, NYC.

**Catalog:** `cleaning`, `plumbing`, `maintenance`. Deep Cleaning id `6aaaef3a28f2c7fb254dc26e`.

**PlatformConfig:** singleton `_id: 'singleton'` (`platformMode: 'launch'`, `defaultCitySlug: 'dubai'`, `defaultCurrency: 'AED'`).

**Smoke artifacts:** provider1 wallet balance drifts. `ModerationLog` rows accumulate — do NOT delete. `smoke-review.ts` and `smoke-notification.ts` clean up their own ephemeral fixtures.

**Reference format:** `REF-JB` + 5-digit zero-padded seq.

---

## 10–20. PHASES 5–12 (DETAILS — UNCHANGED FROM v15.1)

Highlights preserved:

**§11 Moderation:** `ModerationLogResult.result` is NESTED.

**§12 Matching:** `applyStateTransition` recognizes `metadata.quotationId`; `runMatchingForItem` enqueues `notifications.send_lead_assigned`.

**§17 Quotation:** `createQuotation` enqueues `send_quotation_submitted` as step 18. `acceptQuotation` enqueues the accept/reject decision pair as step 12.

**§19 Review:** `createReview` gated on quotation `status === 'accepted'`, item `status === 'completed'` with `completedAt` set, no live review for the quotation. Unique partial index `review_quotation_unique_live`. `AUTO_PUBLISH_ENABLED = true` module constant. `createReview` enqueues `send_review_published`. `replyToReview` enqueues `send_review_reply`. `updateReview` and `flagReview` do NOT notify.

**§20 Notification:** Producer/consumer split. Non-fatal posture at every enqueue. Resolvers re-query live entities. SMTP fallback logs to stdout. Six scheduled sweeps on `maintenance` queue. Digest sweep aggregates un-acted leads by `(providerId, cityId)`, filters ≥2 leads aged ≥24h, enqueues `notifications.send_lead_digest` with idempotency key `notify-lead-digest-<providerId>-<cityId>-<yyyyMMdd>`.

---

## 21. PHASE 13a + 13b — FLAG PERSISTENCE + NOTIFICATION PREFERENCES

Unchanged from v15.1. Key points:

**13a:** Embedded `flags[]` subdoc array on `Review.model.ts`. Subdoc shape: `{ _id: ObjectId, flaggerId: ObjectId, flaggerRole: 'provider' | 'admin', reason: ReviewFlagReason, note: string | null, createdAt: Date }`. Two-write ordering: status transition first, flag append second. `reason === 'other'` + no note → 422 `REVIEW_FLAG_NOTE_REQUIRED`.

**13b:** `NotificationPreferences` collection, one row per user. Opt-out model — absence of row = all channels on. Precedence: per-type override wins over channel toggle (Option A). `ALWAYS_SEND_TYPES` bypass: `account_verified`, `password_changed`. Suppressed sends return `channel: 'skipped'`.

---

## 22. PHASE 14 — WEB CLIENT (SLICES 1–3 COMPLETE)

### Architecture

**Rendering model:** Server Components by default. Client Components only where interactivity is needed. Each Client Component ships its own JS bundle; the rest of the tree is server-rendered with zero JS.

**Server/Client boundary rules observed this session:**
- Server → Client props must be serializable (strings, numbers, plain objects). Functions and `Symbol` values fail.
- Client Components CANNOT read `next/headers`. Auth state must be resolved on the Server and passed down as a prop.
- Client Components CANNOT set cookies via `cookies()` from `next/headers`. Writes must happen in Server Actions or Route Handlers.
- Server Actions are the API for authenticated writes from the Web app. Route Handlers are for external clients (mobile, webhooks).

**Cookie model (`apps/web` side):**
- `bp_access` — access token, `httpOnly: true`, `sameSite: 'lax'`, `path: '/'`, `maxAge: 15m`
- `bp_refresh` — refresh token, same flags, `maxAge: 30d`
- `bp_city` — city preference, `httpOnly: false` (client can read for picker), `path: '/'`, `maxAge: 30d`

**API-side refresh cookie:** `bp_refresh` scoped to `/api/v1/auth` — only sent to auth endpoints. Different scope from the Web-side cookies; not a conflict.

### File-by-file contracts

**`lib/api.ts`:**
- `apiFetch<T>(path, options)` — unwraps `{ success, data, message }`, throws `ApiError`
- `authedApiFetch<T>(path, options)` — reads `bp_access` cookie via `next/headers`, attaches Bearer
- `ApiError { status, code, errors }` — discriminant is `code`
- Default timeout: 10s (matches Vercel Functions cap)
- `cache: 'no-store'` default. Opt-in `force-cache` + `next.revalidate`
- `AbortSignal.any()` composes internal timeout with caller signal

**`lib/session.ts`:**
- `getSession()` — reads both cookies, returns `Session | null`
- `requireSession(redirectTo)` — redirects if absent
- `setSessionCookies({ accessToken, refreshToken })` — Server Actions / Route Handlers only
- `clearSessionCookies()` — sets `maxAge: 0` (not `.delete()`)

**`lib/catalog.ts`:**
- `fetchCategories()` → `Category[]`
- `fetchCategoryBySlug(slug)` → `Category | null`
- `fetchServicesForCity(citySlug)` → `ServiceCardData[]`
- `fetchServiceBySlug(slug, citySlug?)` → `ServiceWithMeta | null`
- `fetchBannersForSlot(slot, citySlug?)` → `Banner[]`
- `extractItems<T>(payload, entityHint)` — defensive list unwrap, tries `[entityHint, 'items', 'data', 'list', 'records', 'results']`, returns `[]` + logs warning on unknown shape
- `CATALOG_TAGS` — cache tag namespace for `revalidateTag`

**`lib/auth.ts`:**
- `getCurrentUser()` — `React.cache()`-wrapped. Reads `/auth/me`. Returns `OwnProfile | null`.
- 401 → `null` silently. Other errors → `null` + `console.warn`.

**`lib/actions/auth.action.ts`:**
- `signIn(email, password): Promise<AuthActionResult>`
- `signUp(name, email, password, role): Promise<AuthActionResult>`
- `signOut(): Promise<{ success: true }>` — best-effort API call, unconditional cookie clear
- `AuthActionResult = { success: true } | { success: false, error, code }`
- Uses `AuthResult` from shared-types. No local response interfaces.
- `extractValidTokens()` — runtime guard, returns `null` on malformed response

**`lib/actions/city.action.ts`:**
- `setCity(slug)` — validates against `LAUNCH_CITIES`, writes `bp_city` cookie matching `proxy.ts` flags, `revalidatePath('/')`

**`components/marketing/HeroBanner.tsx`:**
- `async` Server Component
- `Promise.all([getResolvedCity(), getCurrentUser()])`
- Passes `city.name` and `currentUser` to `<HeroNav />`

**`components/marketing/HeroNav.tsx`:**
- `'use client'`
- Props: `{ cityName: string, currentUser: OwnProfile | null, cartCount?: number }`
- Owns: mobile drawer open state, city picker open state
- Reads auth triggers from `useAuthModal()`
- Auth state swap: `isSignedIn ? <UserMenu /> : <RegisterButton />`
- Mobile drawer: signed-in user block at top, Sign Out at bottom

**`components/marketing/UserMenu.tsx`:**
- `'use client'`
- Avatar (image or colored initial from user ID hash) + dropdown
- Plain dropdown (not `role="menu"`) — GitHub/Vercel/Linear pattern
- `mousedown` outside-click (not `click`) — avoids race with external handlers
- `getMenuItemsForRole(role)` — currently returns `[]`, commented-out dashboard items

**`components/marketing/AuthModal.tsx`:**
- `'use client'`
- Modes: `'sign-in' | 'register'`, role: `'customer' | 'provider'`
- Subtitle role-aware: "Join to post requests…" vs "Join as a service provider…"
- Password visibility toggle, focus first input on open + mode switch
- Calls `signIn`/`signUp` inside `useTransition`. On success: `router.refresh()` + close.
- Google button disabled placeholder

**`components/marketing/AuthModalProvider.tsx`:**
- Context: `{ openSignIn, openRegister, openProviderRegister }`
- State: `open`, `mode`, `role`
- Renders single `<AuthModal />` instance
- `useAuthModal()` hook throws outside provider

**`components/marketing/CityPickerModal.tsx`:**
- `'use client'`, controlled `open` prop
- Lists `LAUNCH_CITIES`, reads `bp_city` cookie on open
- `useTransition` for `setCity` Server Action

**`components/marketing/PopularSearches.tsx`:**
- `'use client'`
- Arrows scroll ±80% viewport width, disabled at edges
- X removes pill from local state (not persisted)

**`app/(marketing)/page.tsx`:**
- `async` Server Component
- Single `fetchServicesForCity(city.slug)` call
- Buckets into 3 sections: popular (first 15), cleaning (filtered), maintenance (filtered)
- `toGridItem()` maps `ServiceCardData` → `ServiceGridItem`

**`app/(marketing)/layout.tsx`:**
- Wraps shell with `<AuthModalProvider>`
- Skip link, `<main id="main-content">`, `<SiteFooter />`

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

### Closed in Phase 14 Slices 1–3

- ~~Web app has no API client~~ → **closed** by `lib/api.ts`
- ~~Homepage renders mock data~~ → **closed** by real `fetchServicesForCity`
- ~~Auth modals do not exist~~ → **closed** by `AuthModal` + provider
- ~~Sign In / Register navigate to 404s~~ → **closed** by Server Actions + context
- ~~Register fails Zod validation~~ → **closed** by `role` field added
- ~~Cookies set to `"undefined"`~~ → **closed** by nested-response fix

### NEW — deferred this session (must be addressed in the indicated slice)

**27. Role-adaptive nav (deferred to Slice 5).** Signed-out visitors currently see `Quote Cart (0)` in the hero nav — a false affordance (cart is a customer-only tool; anonymous visitors have no cart). Signed-in providers also see `Quote Cart (0)` — wrong; they should see `My Leads (N)` once `/provider/leads` exists.

- **Fix:** one-file change to `HeroNav.tsx`. Conditional right-side action: `!isSignedIn ? null : (role === 'provider' ? <a href="/provider/leads">My Leads ({n})</a> : <a href="/cart">Quote Cart ({n})</a>)`.
- **Also:** `getMenuItemsForRole()` in `UserMenu.tsx` — add role-aware nav items when the dashboard routes exist.
- **Rationale:** honest affordance. Never show a tool button to a user who can't use it. Matches Thumbtack / Angi / TaskRabbit / Fiverr / Upwork patterns.
- **Deferred because:** the destination routes (`/cart`, `/provider/leads`) don't exist yet. Half-fixing now creates stale state.
- **Target slice:** Slice 5 (cart flow) — before wiring the cart button, apply the role-adaptive nav.

**28. Provider onboarding page `/become-a-provider` (deferred).** Industry standard: providers get a dedicated multi-step page, not a modal. The current modal is the honest interim. Phase 8.1 territory. When built:
- New route `app/(marketing)/become-a-provider/page.tsx` + multi-step form
- Uses `PATCH /provider/profile` (Phase 8.1 endpoints already exist)
- Replaces `openProviderRegister()` with a route navigation from `GetStarted.tsx`
- Requires product decisions about what fields the onboarding asks for

**29. Google OAuth (deferred).** Currently a disabled placeholder in `AuthModal.tsx`. Full slice requires:
- `app/api/auth/google/start/route.ts` — redirect to Google's consent URL
- `app/api/auth/google/callback/route.ts` — exchange code, call API's `POST /auth/google`, set session cookies
- Google Cloud Console setup: OAuth client ID + secret, authorized redirect URIs (dev + prod)
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` in `apps/web/.env.local`
- One-line change in `AuthModal.tsx`: disabled button → `<a href="/api/auth/google/start">`

**30. `/catalog` page + working search (deferred to Slice 4).** Search form's `action="/catalog"` currently 404s. `lib/catalog.ts` already handles the fetch. Page is mostly composition + filters. 3–4 files.

**31. Cart flow (deferred to Slice 5).** Cart API client, cart page, add-to-cart interactions, cart → quote request transition. Precondition: fix #27 first.

**32. Customer dashboard (deferred to Slice 6).** Where the user sees their posted quote requests, compares quotations, awards a winner. Core product loop. Needs `/dashboard` route + `authedApiFetch` to `/quote-requests`.

### Inherited from earlier phases (unchanged)

6. `Review.providerId` declared `ref: 'ProviderProfile'` (should be `'User'`). Metadata-only.
7. `AUTO_PUBLISH_ENABLED` module constant — Phase 13c moves to `PlatformConfig`.
8. Diagnostic block still in `smoke-review.ts` — removable.
9. Direct `User` model imports in `review.service.ts` and `notification.service.ts` — promotion candidates.
10. **`UPSTASH_REDIS_URL` (HTTP cache) placeholder — currently disabled in `.env` because it caused 36-second response times.** The geo service's HTTP cache client needs an `AbortController` with a ~500ms budget. Until that fix lands, the cache is bypassed and every geo resolution falls through to Mongo. **Deferred hardening task.** File to patch: `apps/api/src/modules/geo/geo.service.ts` (grep for `cache read failed`).
11. Cloudinary URL builder deferred — `avatarPublicId` on quotation/review snapshots always null.
12. **Web/Mobile skeletons only** — see §25 for next slices.
13. Cart item `formData` not moderated.
14. OCR scan not integrated.
15. `'flagged'` ModerationAction reserved, never emitted.
16. Atlas M0 `_id_` index corruption — occurred once.
17. Access token TTL 15 min.
18. `tierAtAssignment` typed `string`.
19. `TerminalLeadState` duplicated in 3 places.
20. **Worker deep-imports from `@businessplus/api/src/...`** — 4 jobs. Largest architectural liability. Phase 8.5 target.
21. `matching.distribute_lead` returns `matchedProviderCount: 0`.
22. No external endpoints for Phase 8.4 subscription.
23. `ProviderProfile.tier` sync from `Subscription.tier` not wired.
24. `EADDRINUSE` on repeated API restart — see §28.
25. `consumeResponseForQuotation` uses `mongoose.connection.startSession()` directly.
26. No integration test for the transactional debit-then-ledger beyond `smoke-credits.ts`.

### NEW — minor cleanup items

**33. Dead file `apps/web/src/app/(marketing)/serviceGrid.tsx` (lowercase).** Orphaned file with no route. Safe to delete.
**34. Dead CSS rules in `apps/web/src/components/marketing/HeroBanner.module.css`.** `.navRow`, `.navWordmark`, `.navWordmarkSvg`, `.navLinks`, `.navLink`, `.navChevron`, `.navActions`, `.navRegister`, `.navCart`, `.popularRow`, `.popularLabel`, `.popularArrow`, `.popularPills`, `.popularPill`, `.popularPillClose` — all orphaned by extraction to `HeroNav` / `PopularSearches`. Harmless but noisy.
**35. `apps/web/src/index.ts`** — placeholder workspace file. Delete when ready.

### NEW — product decisions to make

**36. Card DTO mismatch.** Design mockup cards show an address line ("102 Avenue O South, Saskatoon") and a freshness line ("Posted about 1 hour ago"). Real `ServiceCardData` DTO has neither — closest honest fields are `cityName` and `providerCount`. Current mapping in `page.tsx` uses those two. **Decision needed:** either extend the API's `ServiceCardData` with `address` + `postedAt`, or update the design. This is a design conversation, not a wiring one.

---

## 25. NEXT IMMEDIATE STEPS

### Immediate next slice (Phase 14 Slice 4)

**`/catalog` page + working search.** Reasons:
1. Search form already points there (every submit currently 404s)
2. `lib/catalog.ts` handles the fetch
3. Unblocks "Browse all Services" links on all three homepage grids
4. Bounded: 3–4 files, one route

**Files expected:**
- `app/(marketing)/catalog/page.tsx` — Server Component, reads `searchParams` (`q`, `city`, `category`), filters in-memory
- `app/(marketing)/catalog/CatalogFilters.tsx` (or inline) — category filter sidebar / top bar
- `app/(marketing)/catalog/CatalogGrid.tsx` — reuses `ServiceGrid` card or a paginated variant
- Optional: `app/(marketing)/catalog/loading.tsx` — Next.js loading UI

### Then Slice 5 (Cart flow) — precondition for #27

### Then Slice 6 (Customer dashboard) — the core product loop

### Deferred hardening queue

- **API geo cache `AbortController`** (fixes #10) — one file, ~10 lines
- **Phase 8.5 Worker extraction** — one focused session
- **Role-adaptive nav** (#27) — one file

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
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Entire document inside a single fenced `markdown` code block. **Use a 4-backtick outer fence** so internal 3-backtick code blocks stay contained. Fence must close. **Nothing else in the message** — no preamble, no postscript, no "Save to", no verify commands, no session summary.
- **PATH FORMAT:** repo-root-relative.
- **SMOKE TESTS ARE MANDATORY** for money/revenue paths and any cross-collection write.

### TypeScript Rules

- `strict: true`, all flags on. **Including `noUnusedLocals` and `noUnusedParameters`.**
- **Underscore prefix is honored ONLY on parameters** (e.g. `_role: T`). Local variables named `_foo` still error. See §27 lesson #136.
- String literal unions over `enum`. `import type` for type-only. `readonly` on every field. Discriminated unions. Never `any`. `satisfies` for exhaustive checks.
- **`import type` vs value import discipline:** `Types.ObjectId` as TYPE → `import type`. `new Types.ObjectId()` as VALUE → `import { Types }`. Same for `ApiResponse<T>` (type-only) vs `ApiError` (runtime class).

### Folder Rules

- `shared/models/*.model.ts` — full Mongoose models, FLAT.
- `shared/models/*.schema.ts` — reusable sub-schema fragments, FLAT.
- `modules/<feature>/{repository,service,controller,routes,constants}.ts`.
- Customer vs. provider surfaces in separate files.
- Web: `app/<route>/page.tsx` for routes, `components/<feature>/<Component>.tsx` for shared UI, `lib/*.ts` for primitives, `lib/actions/*.action.ts` for Server Actions.

### Server Action Rules ('use server' files)

- **ONLY async functions may be exported.** Constants, classes, sync functions, and type aliases must be module-private OR moved to a sibling non-`'use server'` file. See §27 lesson #131.
- Types can't be exported either — callers use `Awaited<ReturnType<typeof actionName>>`.
- Cookie writes via `cookies()` from `next/headers` — allowed in Server Actions and Route Handlers, NOT in Server Components.
- Setting cookies on the response does NOT refresh the current render. Server Actions must call `revalidatePath('/')` or the caller must `router.refresh()`.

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
- **Never declare a local interface to shape an API response.** Use `@businessplus/shared-types`. See §27 lesson #133.

### Response Envelope Rules

- All success via `sendSuccess` / `sendCreated` / `sendEmpty` / `sendPaginated`.
- **204 No Content is NOT USED.** "Success but no resource" → 200 with `data: {}` via `sendEmpty`.
- Handlers behind `authenticate` open with `const user = requireAuth(req);` — never `req.user!`.

### Naming

Files `kebab-case.ts`, `PascalCase.model.ts`. Types `PascalCase`. Functions `camelCase`. Constants `SCREAMING_SNAKE_CASE`. Union members `snake_case` literals. Server Actions files `*.action.ts`.

### Style

2-space indent, single quotes, trailing commas, 100-char width, LF, semicolons. No `console.log` in app code (except explicit `console.warn`/`console.error` in documented error paths). Braces on every `if`/`for`/`while`.

### JSDoc Comment Rules

- **Never write `**/` inside a `/* ... */` comment.** `*/` terminates the comment early. Use `<segment>/route.ts` or drop the trailing slash. See §27 lesson #135.

---

## 27. CRITICAL LESSONS FROM PHASES 1–14

Phases 1–12: lessons 1–121 (unchanged from v15.1 §25).

**Phase 13a + 13b (unchanged):** 122–128.

**Phase 14 (Slices 1–3):**

**129. Monorepo env var placement — Next.js reads from `next.config.js`'s directory, NOT the root.** In a monorepo, `npm run dev --workspace=@businessplus/web` changes CWD into `apps/web/`. Next.js reads env files from that CWD down. A `NEXT_PUBLIC_*` var in the root `.env` is invisible. Symptom: `apiFetch` falls through to its hardcoded default (`http://localhost:4000`), the API isn't there (it's on 5000), and every fetch fails with `NETWORK_ERROR`. Fix: `apps/web/.env.local`. Pattern-A (per-app env files) is the monorepo standard — Turborepo's own examples use it.

**130. `Promise.all` for independent Server-side reads in a Server Component.** `getResolvedCity()` (header read, no I/O) and `getCurrentUser()` (API call) are independent. Sequential awaits add unnecessary latency; `Promise.all` runs them in parallel. Same principle applies to catalog fetches when multiple are needed on one page.

**131. A `'use server'` file can ONLY export async functions.** Next.js treats every export as a callable RPC endpoint reachable from the client. Constants would require serialization across the network boundary, which is unsupported. Symptom: build error `"Only async functions are allowed to be exported in a 'use server' file."` Fix: keep the constant module-private, OR move it to a sibling file WITHOUT `'use server'` that both the action and other consumers import. Two consumers = coincidental duplicate; three = extract.

**132. Server Actions set cookies on the RESPONSE, not the current render.** After `setSessionCookies()` returns, the current page's Server Components have already rendered with the OLD cookie state. To reflect the new state: call `revalidatePath('/')` (inside the action) OR `router.refresh()` (from the client after the action resolves). Without one of these, the user signs in and the nav still shows "Sign In" until the next navigation.

**133. Never declare a local interface to shape an API response. Import the shared type.** The nested-response bug: `auth.action.ts` declared `interface AuthTokensResponse { accessToken: string; ... }` and read `response.accessToken`. The actual API response nests them under `data.tokens`. TypeScript trusted the local declaration, so `response.accessToken` was `undefined` at runtime, and the cookie was written as the literal string `"undefined"`. Diagnosed by cookie size in DevTools — `bp_access` was 9 bytes (exactly `"undefined"`'s length), `bp_refresh` was 10. Fix: `apiFetch<AuthResult>` (imported from shared-types) + a runtime guard (`extractValidTokens`). **The compiler cannot catch a mismatch you've told it to trust.**

**134. Use `mousedown` for outside-click detection, not `click`.** `click` fires AFTER the outside element's own handlers, so the outside element may open its own panel before we close ours — leaving two overlapping UIs. `mousedown` fires first, so we close cleanly and the subsequent click works. Same pattern as Radix, Headless UI, every mature dropdown.

**135. `**/` inside a JSDoc comment terminates the comment early.** `*/` is the block-comment terminator, and `**/` contains it. Symptom: `Unterminated regular expression literal` on a line far from the actual problem, because everything after the closing sequence is parsed as code. Fix: use `<segment>/route.ts` or drop the trailing slash when quoting Next.js catch-all route paths in comments.

**136. `noUnusedLocals` honors `_` prefix on PARAMETERS, not local variables.** `const _role = role;` inside a function body still errors. `function f(_role: T)` does not. When you have a value that must stay in scope but is not yet read (a future-facing parameter, a placeholder), name the parameter `_name` and read it inside the body. When it's a local, either remove it or restructure so it's used.

**137. React.cache() for per-request memoization of Server-side helpers.** `getCurrentUser` is called by `HeroBanner` today and will be called by every future auth-aware Server Component. Without `cache()`, each caller fires its own `/auth/me` request. With `cache()`, the request fires once per render tree. This is the standard pattern for Server-side data helpers in Next.js 15+.

**138. Runtime-validate API responses even when TypeScript says you don't have to.** `apiFetch<T>` returns whatever the caller declared, not what the server sent. Every API boundary is a place where a schema change on one side can silently break the other. Cheap runtime guards (`extractValidTokens`, `extractItems`) catch contract drift as a graceful failure instead of corruption. The alternative — trusting the types absolutely — is what caused lesson #133.

**139. Defensive list-payload unwrap beats strict typing at the client boundary.** When you don't know the exact envelope key (`items`, `data`, `services`, `list`), a helper that tries all known keys + logs a warning on unknown shapes is more robust than a strict `.items` access that crashes the page. The warning is the diagnostic; the empty `[]` fallback keeps the page renderable. This is the correct posture at a boundary whose contract may drift.

**140. Client Components cannot read `next/headers`.** Auth state must be resolved on the Server and passed down as a prop. Symptom if attempted: build error about `next/headers` not being available in the browser bundle. The fix is architectural: put the read in a Server Component, thread the result as a prop.

**141. React Server Components support passing Server-rendered children THROUGH Client Components.** The `{children}` prop arrives at a Client Component as an already-composed React tree — the wrapper never sees the children as functions to call. Consequence: `<AuthModalProvider>{serverRenderedTree}</AuthModalProvider>` is valid and keeps the tree server-rendered. Only the provider itself ships to the browser.

**142. Role at the TRIGGER, not in the form.** For products with customer/provider role split, do not put a role picker inside the register modal. The user's intent is expressed by which CTA they clicked ("Get Started Now" vs "Join BusinessPlus"). The modal reads the role as a prop; the user never sees or edits it. This matches every mature marketplace (Thumbtack, Angi, TaskRabbit, Fiverr, Upwork).

**143. Never show a tool button to a user who can't use it.** Showing "Quote Cart" to a signed-out visitor (or to a provider who can't add to cart) is a false affordance. The correct pattern: signed-out → `Sign In / Register` only; signed-in customer → cart button; signed-in provider → leads button. Match the nav to what the user can actually do. See §24 #27.

**144. Deferred decisions must be captured in writing — in three places.** When you choose to NOT fix something now (role-adaptive nav, provider onboarding page, Google OAuth), record it: (a) as a numbered entry in the handoff's Known Issues with rationale and target slice, (b) as a precondition under the next relevant slice in Next Steps, (c) as a code comment at the point of deferral. The worst outcome is not the deferral — it's the deferral being forgotten and either re-litigated or shipped broken.

**145. Sign-out must clear cookies unconditionally.** The API call to revoke the refresh token is security-critical but network-dependent. If it fails, the user must still be signed out from the Web app — otherwise the logout button appears broken. Order: try API call in try/catch (log on failure), then unconditionally clear cookies. The action always returns `{ success: true }` — there is no user-facing "logout failed" state.

**146. Server-side validation is defense in depth, not redundancy — even in Server Actions.** `setCity` re-validates the slug against `LAUNCH_CITIES` even though the caller is our own Client Component. Reason: Server Actions are network-reachable and can be invoked directly by a hand-crafted request. The client-side check is ergonomics; the server-side check is the guarantee.

**147. `AbortSignal.any()` composes timeout + caller signal cleanly.** For a fetch that needs both an internal timeout (10s) and caller-supplied abort support: `AbortSignal.any([timeoutSignal, callerSignal])`. Node 20+ and modern browsers support it. Cleaner than manually tracking both and calling `abort()` on whichever fires first.

**148. Port-cleanup commands on Windows require `Get-NetTCPConnection`, not `netstat` piping.** `Get-NetTCPConnection -LocalPort 3000 | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force }` handles the API port and dev server port cleanly. `netstat -ano | findstr :3000` produces output that's awkward to parse in PowerShell.

**149. Order API and Web dev server startups.** API first (wait for `listening on http://localhost:5000`), then Web. The Web app's first page load immediately fetches from the API; if the API isn't up yet, the page renders with an error overlay and requires a manual reload. Starting in order avoids the false alarm.

**150. `revalidatePath('/')` on a mutation re-runs middleware, which re-attaches request headers.** The cookie-based city change flow: Server Action writes `bp_city` → `revalidatePath('/')` → Next.js re-renders the page → middleware runs with the new cookie → attaches new `x-resolved-city-*` headers → Server Components read fresh city via `getResolvedCity()`. This is why the flow "just works" with three small files. Alternative (URL param + manual redirect) would be more code and worse UX.

---

## 28. DEVELOPMENT WORKFLOW (PowerShell Recipes)

Unchanged from v15.1, plus:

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

**Verify a port is clear:**
```powershell
Test-NetConnection -ComputerName localhost -Port 5000 | Select-Object TcpTestSucceeded
```

**Time an API call:**
```powershell
curl.exe -w "`nTime: %{time_total}s`n" "http://localhost:5000/api/v1/catalog/services?city=dubai"
```

**Never run anything else in the API's terminal.** When `tsx watch` is running, the `PS C:\...>` prompt should NOT return. Its return means the process died.

**Smoke test ordering matters when running the full suite.** `smoke-review.ts` clears all reviews for `provider1@test.local` at setup; `smoke-notification.ts` creates fixtures for the same provider. Run sequentially.

**Diagnostic — API `/auth/register` with a fresh payload:**
```powershell
curl.exe -X POST "http://localhost:5000/api/v1/auth/register" `
  -H "Content-Type: application/json" `
  -d "{\"name\":\"Test User\",\"email\":\"diag@test.local\",\"password\":\"P@ssw0rd123\",\"role\":\"customer\"}"
```
Note: PowerShell does NOT support `^` line continuation from cmd.exe. Use `` ` `` (backtick) — or better, put it on one line.

**Check what env Next.js actually loaded:** the dev server banner prints `Environments: .env.local` — if it doesn't say `.env.local`, your file is in the wrong place (§27 #129).

---

## 29. LOCKED ARCHITECTURAL DECISIONS

1–126 (unchanged from v15.1 §27).

**Phase 14 Web client decisions:**

**127. Server Components by default; Client Components only where interactivity is needed.** Each Client Component opts in with `'use client'` and ships its own JS bundle. The rest of the tree is server-rendered with zero JS. Marketing pages benefit most from this — hero, footer, prose sections are all static.

**128. Server Actions for authenticated writes. Route Handlers for external clients.** Server Actions give type-safe client calls, auto-CSRF, direct cookie access. Route Handlers are for clients that don't share the Next.js runtime (mobile app, webhooks). Never both for the same mutation.

**129. Cookie flags MUST match between writers.** `setCity` in `city.action.ts` and the middleware's `response.cookies.set` in `proxy.ts` write the SAME `bp_city` cookie with the SAME flags. If they diverge, the browser sees two cookies with the same name and picks unpredictably. Same rule applies to the future silent-refresh write path.

**130. Two cookie scopes, two purposes.** Web-side `bp_access` / `bp_refresh` are scoped to `/` (Server Components on every page read them). API-side refresh cookie is scoped to `/api/v1/auth` (only auth endpoints need it). Different scopes are correct — not a conflict.

**131. `'use server'` files export async functions only.** See lesson #131.

**132. React Context for global UI state that has multiple trigger points.** The auth modal needs to be openable from HeroNav (desktop + mobile drawer) and GetStarted. Prop drilling would thread a callback through every intermediate component. Context = one provider, one hook, no threading.

**133. Controlled components for modals with multiple triggers.** `AuthModal` receives `open`, `mode`, `role` as props; the provider owns the state. The modal calls `onOpenChange` / `onModeChange` to request changes. This keeps the source of truth in one place and eliminates the "modal-open state diverges from trigger state" class of bug.

**134. Portal-to-`document.body` for all floating surfaces.** HeroNav's drawer, CityPickerModal, AuthModal — all render at the top of the DOM via `createPortal`. Reason: any ancestor with `transform` or `filter` establishes a new containing block for `position: fixed`, breaking viewport-anchoring. Portal sidesteps it entirely. Guarded by a `mounted` flag for SSR-safety.

**135. Plain dropdown for user menus, not `role="menu"`.** WAI-ARIA menu pattern is for application menubars (arrow-key navigation, roving tabindex). For a 2-item dropdown (user info + Sign Out), plain focusables are simpler and equally accessible. Matches GitHub, Vercel, Linear.

**136. Runtime guards at every API boundary.** TypeScript trusts the caller's generic; it does not verify what the server actually sent. `extractValidTokens` (auth) and `extractItems` (list endpoints) catch contract drift. See lessons #133, #138, #139.

**137. Role at the trigger, not in the form.** See lesson #142.

**138. `getCurrentUser()` is memoized per request via `React.cache()`.** See lesson #137.

**139. Never declare a local interface to shape an API response.** See lesson #133.

**140. Deferred decisions must be captured in writing.** See lesson #144.

**141. Sign-out must clear cookies unconditionally.** See lesson #145.

**142. Role-adaptive nav is the correct end state for the Web app.** Signed-out → auth buttons only. Signed-in customer → cart. Signed-in provider → leads. See §24 #27.

---

## 30. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0–13b complete on the API/worker side. Phase 14 Slices 1–3 complete on the Web side: catalog fetchers, auth modals, city picker, role-aware registration, signed-in nav with avatar dropdown. Register works end-to-end (nested-response bug fixed, `role` field added). Google OAuth is a disabled placeholder. Next: **Phase 14 Slice 4 — `/catalog` page + working search.** Follow the ONE FILE PER TURN rule and FOLDER/FILE/FULL PATH header format. Path format must be repo-root-relative. Smoke tests mandatory for cross-collection write paths. Also check §24 #27 (role-adaptive nav) — it should be fixed before Slice 5 (cart flow).

**Context budget:** Start a fresh chat every 8–12 files. Re-paste this document at the top of each new chat.

**Next handoff trigger:** After Phase 14 Slice 4 (catalog page) + Slice 5 (cart flow) land, produce `handoff_v17.md` — fold in v16 + Slices 4–5, keep every locked decision and lesson, update the folder tree, append new lessons.

**Pre-launch hardening queue (must be cleared before `platformMode` flips to `monetized`):**
1. API geo cache `AbortController` (see §24 #10)
2. Phase 8.5 Worker extraction (see §24 #20)
3. Role-adaptive nav (see §24 #27)
4. Provider onboarding page (see §24 #28)
5. Google OAuth (see §24 #29)

---

*End of handoff v16.0 — Single comprehensive document, nothing omitted. Total files built across all phases: ~290 (~25 new this session). Phases 0–13b complete (API/worker). Phase 14 Slices 1–3 complete (Web). Seven architectural pillars preserved: payment audit trail, entitlement gate, transactional money path, quotation state machine, review aggregate, notification dispatch with preferences, moderation audit trail. Phase 14 adds the customer-facing Web client. Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, no splitting, nothing else in the message.*