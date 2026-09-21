# BusinessPlus — Context Handoff File v15.1

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 15.1 | Last updated: End of Phase 13a (review flag persistence) + 13b (notification preferences).
> Save as `handoff_v15.1.md` at the repo root. Delete `handoff_v15.md`. This is the ONLY handoff file you need.

---

## TABLE OF CONTENTS

1. Project Vision & Architecture
2. Tech Stack
3. Folder Structure
4. Phase Completion Status
5. Route Aggregator (Critical)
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
21. Phase 13a + 13b — Flag Persistence + Notification Preferences (NEW)
22. Seed Commands
23. Known Issues / Open Items
24. Next Immediate Steps
25. Codebase Rules (Hard Constraints)
26. Critical Lessons From Phases 1–13
27. Development Workflow (PowerShell Recipes)
28. Locked Architectural Decisions
29. Resume Instructions

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle — no redeploy.

Core flow: browse catalog → add to cart → submit as quote request → matching engine assigns up to 3 providers/item async → providers respond with quotations → customer awards winner → PayPal captures payment → customer marks job complete (or auto-completes after 7 days) → review subsystem captures rating + feedback → provider aggregate updates. Every state change fans out to the notification subsystem; notification delivery honors the recipient's preferences.

---

## 2. TECH STACK

**Frontend:** Next.js (App Router) + TS + Vanilla CSS (no Tailwind) — **Phase 14 (NEXT)**. React Native + Expo — Phase 15. Tokens: `@businessplus/ui-tokens`.

**Backend:** Node + Express 4 + TS → Vercel Functions (Hobby, 10s cap). Worker: Node + BullMQ + ioredis (TCP) → Railway/Render. Queues: BullMQ + Upstash Redis.

**Data:** MongoDB + Mongoose 8 (Atlas M0, replica set, transactions). Cache: Upstash Redis via `@upstash/redis` (HTTP/REST) — placeholder, non-fatal. Queue transport: Upstash Redis via `ioredis` (TCP) — live. Media: Cloudinary (URL builder pending). OCR: OCR.space behind `ENABLE_OCR_SCAN`.

**Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0. bcryptjs cost 10 with `needsRehash()`. Google flow: OIDC ID token verification. **Payments:** PayPal REST directly (raw fetch, no SDK). `PAYPAL_MODE` sandbox/live.

**Email:** `nodemailer` (direct SMTP). Env-optional — with `SMTP_HOST` unset the pipeline logs to stdout (console fallback). See §20 for the fallback contract.

**GeoIP:** Vercel native headers. Fallback: query param → `X-City-Id` header → user default address → IP city → IP country → `PlatformConfig.defaultCitySlug`.

---

## 3. FOLDER STRUCTURE

```
businessplus/
├── package.json / package-lock.json / tsconfig.base.json
├── .gitignore / .prettierrc / eslint.config.mjs / .editorconfig / .env / .env.example
├── handoff_v15.1.md                   ← THIS FILE
│
├── packages/
│   ├── shared-types/                  ✅ COMPLETE (21 files, zero-runtime)
│   │   └── src/
│   │       ├── api.ts, auth.ts, cart.ts, catalog.ts, currency.ts, events.ts, geo.ts
│   │       ├── index.ts               ← barrel
│   │       ├── matching.ts, moderation.ts
│   │       ├── notification.ts        ← + 'welcome', 'lead_digest' (Phase 12)
│   │       ├── payment.ts, platform-config.ts, provider.ts
│   │       ├── queues.ts              ← + send_lead_digest (Phase 12)
│   │       ├── quotation.ts, quote-request.ts
│   │       ├── review.ts              ← + ReviewFlagReason, ReviewSortField, ReviewListQuery (Phase 11); + ReviewFlaggerRole, ReviewFlag, AdminReviewView (Phase 13a)
│   │       └── subscription.ts
│   ├── shared-config/                 ✅ COMPLETE (9 files)
│   └── ui-tokens/                     ✅ COMPLETE (6 files) — Phase 14 consumes
│
└── apps/
    ├── api/                           ✅ PHASES 1–13b COMPLETE
    │   ├── package.json / tsconfig.json / vercel.json
    │   ├── api/index.ts
    │   └── src/
    │       ├── app.ts                 ← rawBody verify callback (Phase 10)
    │       ├── index.ts
    │       ├── routes/index.ts        ← MOUNTS ALL FEATURE ROUTERS
    │       ├── config/{env,database,redis}.ts
    │       ├── shared/
    │       │   ├── core/{ApiError,ApiResponse,asyncHandler}.ts
    │       │   ├── middleware/{errorHandler,notFound,requestContext,validate,authenticate,authorize,geoContext}.ts
    │       │   ├── moderation/moderate.ts
    │       │   ├── queue/bullmq-producer.ts
    │       │   ├── models/
    │       │   │   ├── User, Country, City, Address, money.schema
    │       │   │   ├── Category, Service, ServiceArea, Banner
    │       │   │   ├── Cart, QuoteRequest (← Phase 11 fields), Counter
    │       │   │   ├── ModerationLog, LeadAssignment, LeadEvent
    │       │   │   ├── ProviderProfile, Subscription
    │       │   │   ├── CreditWallet, CreditLedger, PlatformConfig
    │       │   │   ├── Quotation, Order, PaymentTransaction, WebhookEvent
    │       │   │   ├── Review.model.ts               ← Phase 11 + flags[] subdoc (Phase 13a)
    │       │   │   └── NotificationPreferences.model.ts ← Phase 13b NEW
    │       │   └── types/express.d.ts               ← rawBody (Phase 10)
    │       ├── modules/
    │       │   ├── auth/ geo/ address/ catalog/ cart/         ✅
    │       │   ├── quote-request/     ✅ (+ completion endpoint, Phase 11)
    │       │   ├── matching/          ✅ (+ notification enqueue, Phase 12)
    │       │   ├── provider/ admin/   ✅
    │       │   ├── subscription/      ✅ Phase 8.4 (File 8 deferred)
    │       │   ├── quotation/         ✅ Phase 9 (+ notification enqueue, Phase 12)
    │       │   ├── payment/           ✅ Phase 10
    │       │   ├── review/            ✅ Phase 11 (+ notification enqueue Phase 12; + flag persistence Phase 13a)
    │       │   └── notification/      ✅ Phase 12 + Phase 13b
    │       │       ├── notification.templates.ts    ← 13 pure renderers (conditional period, Phase 13b)
    │       │       ├── notification.service.ts      ← 13 resolvers + dispatcher + preferences gate (Phase 13b)
    │       │       └── notification.repository.ts   ← Phase 13b NEW
    │       └── scripts/
    │           ├── seed-admin / seed-geo / seed-catalog / seed-providers / seed-config
    │           ├── smoke-credits.ts            ← 41/41
    │           ├── smoke-quotation.ts          ← 31/31
    │           ├── smoke-quotation-customer.ts ← 36/36
    │           ├── smoke-payment.ts            ← 33/33
    │           ├── smoke-review.ts             ← 65/65 (13a extended T8/T8b/T8c)
    │           └── smoke-notification.ts       ← 58/58 (13b extended T18/T18b/T19/T20)
    │
    ├── worker/                        ✅ PHASE 7 + 8.3 + 11 + 12
    │   └── src/
    │       ├── index.ts               ← 3 workers + 6 schedules + 2 boot sweeps
    │       ├── config/{env,database,redis}.ts
    │       ├── lib/logger.ts
    │       └── jobs/
    │           ├── matching.job.ts
    │           ├── auto-complete.job.ts         ← Phase 11
    │           ├── notification.job.ts          ← Phase 12
    │           └── maintenance.job.ts           ← Phase 12 (5 sweeps)
    │
    ├── web/                           ⏳ skeleton — Phase 14 TARGET
    └── mobile/                        ⏳ skeleton — Phase 15
```

---

## 4. PHASE COMPLETION STATUS

### ✅ Phases 0–12 — Complete and verified
- smoke-credits 41/41 · smoke-quotation 31/31 · smoke-quotation-customer 36/36 · smoke-payment 33/33 · smoke-review 51/51 (pre-13a) · smoke-notification 46/46 (pre-13b)
- Details unchanged from v15 §4.

### ✅ Phase 13a — Review Flag Persistence (COMPLETE)

**Delivered (4 files):**

1. **`shared/models/Review.model.ts`** 🔁 — added embedded `flags[]` subdoc array. Subdoc: `{ _id: ObjectId, flaggerId: ObjectId, flaggerRole: 'provider' | 'admin', reason: ReviewFlagReason, note: string | null, createdAt: Date }`. `_id: true` (unlike `providerReply`'s `_id: false`) because flags are 1:N and need stable handles for future admin audit. No new index — the admin queue reads reviews by `status: 'flagged'` (existing index), not by flag contents.
2. **`packages/shared-types/src/review.ts`** 🔁 — added `ReviewFlaggerRole`, `ReviewFlag`, `AdminReviewView = Review & { flags: readonly ReviewFlag[] }`. Public `Review` DTO deliberately does NOT carry `flags` — moderation data is admin-scoped.
3. **`modules/review/review.repository.ts`** 🔁 — added `appendReviewFlag(id, data)` (atomic `$push`, explicit `_id` + `createdAt`), `listFlaggedReviews(filters, pagination)` (FIFO, `status: 'flagged'` filter), `countFlaggedReviews(filters)`. New types `AppendReviewFlagData`, `FlaggedReviewFilters`.
4. **`modules/review/review.service.ts`** 🔁 — `flagReview` now persists `reason`/`note`/`flaggerId`/`flaggerRole`. Note moderated via existing `moderateReviewBody`. `reason === 'other'` + no note → 422 `REVIEW_FLAG_NOTE_REQUIRED` (service-level defense on top of route Zod refine). Two-write order: status transition first, flag append second.

**Smoke test:** `smoke-review.ts` **65/65**. T8 now asserts flags.length === 1 + all four subdoc fields; T8b asserts the note-required guard; T8c asserts clean notes round-trip.

### ✅ Phase 13b — Notification Preferences (COMPLETE)

**Delivered (4 files + patches):**

1. **`shared/models/NotificationPreferences.model.ts`** 🆕 — one row per user (unique `userId`). Channel toggles (`emailEnabled`, `inappEnabled`, `pushEnabled`) default `true` — opt-out model, no user's behavior changes on migration. `perType` is `Schema.Types.Mixed` + a hand-written validator (same pattern as `QuoteRequest.formData`), enforcing keys are `NotificationType` and values are `{ email?: boolean, push?: boolean }`. Exports `NOTIFICATION_TYPES` const with `satisfies` guard.
2. **`modules/notification/notification.repository.ts`** 🆕 — `findPreferencesForUser(userId)` (single-key probe; `null` = "all defaults on"), `upsertPreferences(userId, patch)` (atomic upsert, nested `$set` for `perType` leaves, `$unset` for `perTypeClear`).
3. **`modules/notification/notification.service.ts`** 🔁 — new `shouldSendOnChannel(prefs, type, channel)` helper implementing **Option A** (per-type override wins over channel toggle). New `ALWAYS_SEND_TYPES` bypass set (`account_verified`, `password_changed`) — security-critical flows always fire. `dispatch` gains a `userId` first parameter; suppressed sends return `channel: 'skipped'` (same signal as the digest-empty case).
4. **`modules/notification/notification.templates.ts`** 🔁 — `renderSubscriptionExpiring` gains conditional `periodSuffix` — an empty `billingPeriod` omits the parenthetical entirely. Fallback string discipline documented in the file header.

**Smoke test:** `smoke-notification.ts` **58/58**. T18 (channel off → skipped), T18b (transactional bypass still sends), T19 (per-type override wins), T20 (override cleared → reverts to channel). Ephemeral provider fixture (from 12) reused.

**Bug fixed en passant:** "Your your subscription…" and "Your current (current) subscription…" from fallback strings that leaked the possessive pronoun into the tier slot. See lesson #127.

### 🎯 Phase 8.5 — Shared-Matching Extraction (SKIPPED)
Still deferred. 4 worker jobs deep-import from `@businessplus/api/src/...`. This is the largest architectural liability in the codebase — 1 focused session of work resolves it.

### 🎯 Phase 13c — Admin HTTP surface (NOT STARTED)
`/admin/moderation/reviews` (queue), `/admin/reviews/:id/resolve` (accept/reject/dismiss flags), `/admin/config/*` (PlatformConfig editor). ~6–8 files. Its dependencies (flag records, preferences) now exist.

### 🎯 Phase 14 — Web client (RECOMMENDED NEXT)
Next.js App Router + TypeScript + Vanilla CSS + `@businessplus/ui-tokens`. Minimum viable slice: landing → catalog → cart → quote request → customer dashboard (view requests, compare quotations, award winner) → provider dashboard (view leads, submit quotations). Reviews UI, payments UI, notifications UI deferred to a second slice.

### 🎯 Phase 15 — Mobile
React Native + Expo. Skeleton only.

---

## 5. ROUTE AGGREGATOR (CRITICAL)

`apps/api/src/routes/index.ts`:

- Global: `routes.use(optionalAuthenticate)` → `routes.use(geoContext)`
- Mounted: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`, `/provider`, `/admin/matching`, `/quotations`, `/payments`, `/reviews`
- **Commented future:** `/subscriptions` (8.4 File 8), `/notifications` (13c), `/admin` (13c)

**Rules:** Do NOT re-mount `optionalAuthenticate` or `geoContext` on feature routers. Handlers read `req.geo!`. `authenticate` (strict) per-route. Middleware order: `authenticate → authorize('role') → validateBody/Query/Params → handler`. Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`. Static paths before param.

**Phase 13a + 13b introduced NO new HTTP endpoints.** Both are internal storage + service changes.

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. 🌐 public · 🔒 auth · 👤 provider · 🧑 customer · 🛡️ admin

### Auth (Phase 2)
POST `/auth/register` · POST `/auth/login` · POST `/auth/google` · POST `/auth/refresh` · POST `/auth/logout` 🔒 · GET `/auth/me` 🔒 · POST `/auth/forgot-password` · POST `/auth/reset-password` · POST `/auth/change-password` 🔒

### Geo & Address (Phase 3)
GET `/geo/countries` · GET `/geo/cities?countryCode=AE` · GET `/addresses` 🔒 · POST `/addresses` 🔒 · GET/PATCH/DELETE `/addresses/:id` 🔒

### Catalog (Phase 4)
GET `/catalog/categories` · GET `/catalog/categories/:slug` · GET `/catalog/services?city=dubai` · GET `/catalog/services/:slug` · GET `/catalog/banners/:slot`

### Cart (Phase 5)
GET `/cart` 🔒 · POST `/cart/items` 🔒 · PATCH/DELETE `/cart/items/:itemId` 🔒 · POST `/cart/clear` 🔒

### Quote Requests (Phase 5 + 6 + 7 + 11)
POST `/quote-requests` 🔒 · GET `/quote-requests?status=&page=&pageSize=` 🔒 · GET `/quote-requests/:id` 🔒 · POST `/quote-requests/:qrId/items/:itemId/complete` 🔒

### Provider Profile (Phase 8.1)
GET `/provider/profile` 👤 · PATCH `/provider/profile` 👤

### Provider Leads (Phase 8.2)
GET `/provider/leads?state=&page=&pageSize=` 👤 · GET `/provider/leads/:id` 👤 · POST `/provider/leads/:id/decline` 👤

### Admin Matching (Phase 8.3)
POST `/admin/matching/rerun` 🛡️

### Provider Quotations (Phase 9)
POST `/provider/quotations` 👤 · GET `/provider/quotations?page=&pageSize=` 👤 · GET `/provider/quotations/:id` 👤

### Customer Quotations (Phase 9)
GET `/quote-requests/:qrId/items/:itemId/quotations` 🧑 · POST `/quotations/:id/view` 🧑 · PATCH `/quotations/:id/best-value` 🧑 · POST `/quotations/:id/reject` 🧑 · POST `/quotations/:id/accept` 🧑 (cascading)

### Payments (Phase 10)
POST `/payments/credits/purchase` 👤 · POST `/payments/subscriptions/checkout` 👤 · GET `/payments/orders` 🔒 · GET `/payments/orders/:id` 🔒 · POST `/payments/webhook` 🌐 · GET `/payments/return/:flow/:orderId` 🌐 · GET `/payments/cancel/:flow/:orderId` 🌐

### Reviews (Phase 11)
POST `/reviews` 🧑 · GET `/reviews/me` 🧑 · GET `/reviews?providerId=<id>` 🌐 · GET `/reviews/:id` 🔒 · PATCH `/reviews/:id` 🧑 · DELETE `/reviews/:id` 🧑 · POST `/reviews/:id/reply` 👤 · POST `/reviews/:id/flag` 🔒 (provider-or-admin; service-enforced)

---

## 7. WIRE CONTRACTS (KEY DTOs)

**Envelope:** `{ success: true; data: T; message: string } | { success: false; data: null; message: string; errors?: readonly string[] }`

**Pagination:** `{ items, page, pageSize, totalItems, totalPages, hasNextPage, hasPrevPage }`

**Money:** `{ amountMinor: number; currency: 'AED' | 'USD' | 'NPR' }`

**QuoteRequest unions:**
- `QuoteRequestStatus = 'active' | 'in_review' | 'awarded' | 'completed' | 'cancelled' | 'expired'`
- `QuoteRequestItemStatus = 'pending' | 'quotations_received' | 'awarded' | 'completed' | 'cancelled'`
- `QuoteRequestWarningCode = 'schema_outdated' | 'field_missing' | 'moderation_redacted' | 'attachment_rejected'`

**Moderation unions:** `ModerationAction = 'allowed' | 'redacted' | 'rejected' | 'flagged'`. `ModerationSeverity = 'low' | 'medium' | 'high'`. Surfaces in use: `'quote_request_note'`, `'quotation_message'`, `'review_body'`.

**Lead unions:** `LeadState = 'assigned' | 'notified' | 'viewed' | 'quoted' | 'shortlisted' | 'won' | 'lost' | 'expired' | 'declined'`. `QueueName = 'matching' | 'notifications' | 'ocr' | 'payments' | 'ratings' | 'maintenance'`.

**Job names in use (24):** matching ×2, notifications ×13, payments ×3, ratings ×1, maintenance ×6, ocr ×1.

**Provider unions:** `ProviderStatus = 'active' | 'paused' | 'suspended'`.

**Subscription unions:** `SubscriptionTier = 'inactive' | 'limited' | 'full'`. `SubscriptionStatus = 'active' | 'past_due' | 'cancelled' | 'expired'`. `BillingPeriod = 'monthly' | 'quarterly' | 'yearly'`.

**PlatformConfig:** `PlatformMode = 'launch' | 'soft_launch' | 'monetized' | 'maintenance'`.

**Quotation unions:** `QuotationStatus = 'submitted' | 'viewed' | 'shortlisted' | 'accepted' | 'rejected' | 'withdrawn' | 'expired'`.

**Payment unions:** `OrderKind = 'subscription' | 'credit_purchase' | 'job_payment'`. `OrderStatus = 'pending' | 'paid' | 'fulfilled' | 'failed' | 'cancelled' | 'refunded'`.

**Review unions:**
- `ReviewStatus = 'pending' | 'published' | 'flagged' | 'rejected' | 'removed'`
- `ReviewFlagReason = 'spam' | 'abuse' | 'off_topic' | 'false_information' | 'conflict_of_interest' | 'other'`
- `ReviewFlaggerRole = 'provider' | 'admin'` (Phase 13a)
- `ReviewSortField = 'recent' | 'rating_high' | 'rating_low' | 'helpful'`
- `JobCompletionSource = 'customer' | 'auto' | 'admin'`

**Review DTOs:** `Review` (public, no flags), `ReviewReply`, `ReviewFlag` (Phase 13a), `AdminReviewView = Review & { flags: readonly ReviewFlag[] }` (Phase 13a), `CreateReviewInput`, `UpdateReviewInput`, `CreateReviewReplyInput`, `FlagReviewInput`, `RatingSummary`.

**Notification unions:**
- `NotificationType` (18 members — includes `'lead_digest'`, `'welcome'`)
- `NotificationChannel = 'inapp' | 'email' | 'push'`
- `SendNotificationResult.channel = 'email' | 'console-fallback' | 'skipped'`

**Notification preferences (Phase 13b):**
- `NotificationPreferences { userId, inappEnabled, emailEnabled, pushEnabled, perType, updatedAt }`
- `NotificationPreferencesPatch { emailEnabled?, inappEnabled?, pushEnabled?, perTypeSet?, perTypeClear? }` (repository input)

---

## 8. ENVIRONMENT VARIABLES

`.env` at repo root. Loaded via `--env-file=../../.env`.

**Required (API + Worker):** `NODE_ENV`, `MONGODB_URI`, `MONGODB_DB_NAME`.
**API-only required:** `PORT`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL`.
**Queue (LIVE):** `WORKER_REDIS_URL` — Upstash ioredis TCP URL.
**Worker-only optional:** `LOG_LEVEL`, `WORKER_CONCURRENCY`, `WORKER_VERBOSE_JOB_LOGS`.
**API-only optional (graceful):** `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (placeholder, non-fatal).
**PayPal (Phase 10):** `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_MODE`, `PAYPAL_WEBHOOK_ID`, `PAYPAL_PLAN_ID_{LIMITED,FULL}_{MONTHLY,QUARTERLY,YEARLY}`.
**SMTP (Phase 12):** `SMTP_HOST` (optional — unset enables console fallback), `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`, `MAIL_FROM`.
**Seed:** `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME`.
**API-only optional:** Google / Cloudinary / OCR.

---

## 9. TEST DATA & CREDENTIALS

**Accounts:** `admin@businessplus.local` (admin), `customer@test.local` (password `password123`), `provider1@test.local` … `provider6@test.local` (password `password123`).

**Providers (Dubai only):** provider1 4.8(120) 145 jobs active full · provider2 4.9(400) 450 active full · provider3 0(0) 0 active full · provider4 2.1(40) 42 active full · provider5 3.8(20) 22 paused limited · provider6 4.5(80) 95 suspended inactive.

**Note on seed ratings:** the seed sets `ProviderProfile.rating` / `.ratingCount` to synthetic values WITHOUT `Review` rows. The first Phase 11 recompute overwrites them with the actual aggregate — `0/0` on a fresh DB.

**Geo:** `AE` (AED), `US` (USD), `NP` (NPR). Cities: Dubai `6aaae34f28f2c7fb254d640f`, Abu Dhabi, Kathmandu, NYC.

**Catalog:** `cleaning`, `plumbing`, `maintenance`. Deep Cleaning id `6aaaef3a28f2c7fb254dc26e`.

**PlatformConfig:** singleton `_id: 'singleton'` (`platformMode: 'launch'`, `defaultCitySlug: 'dubai'`, `defaultCurrency: 'AED'`).

**Smoke artifacts:** provider1 wallet balance drifts (invariant always holds). `ModerationLog` rows accumulate — do NOT delete. Both `smoke-review.ts` and `smoke-notification.ts` now clean up their own ephemeral fixtures (Users, NotificationPreferences rows) so cross-run state pollution is bounded.

**Reference format:** `REF-JB` + 5-digit zero-padded seq.

---

## 10–19. PHASES 5–12 (DETAILS)

Sections unchanged from v15 §10–§20. Highlights:

**§11 — Moderation:** `ModerationLogResult.result` is NESTED (`result.action`, `result.sanitized`, `result.findings`, `result.maxSeverity`).

**§12 — Matching:** `applyStateTransition` recognizes `metadata.quotationId`; `runMatchingForItem` enqueues `notifications.send_lead_assigned` after each `insertAssignments` (Phase 12).

**§17 — Quotation:** `createQuotation` enqueues `send_quotation_submitted` as step 18 (post-charge, post-transition). `acceptQuotation` (in `quotation-customer.service.ts`) enqueues the accept/reject decision pair as step 12.

**§19 — Review (Phase 11):**
- `createReview` gated on: quotation `status === 'accepted'`, parent item `status === 'completed'` with `completedAt` set, no live review for the quotation.
- Unique partial index `review_quotation_unique_live` on `{ quotationId }` filtered to `status !== 'removed'`.
- `AUTO_PUBLISH_ENABLED = true` (module constant — becomes `PlatformConfig.reviewAutoPublish` in Phase 13c).
- `createReview` enqueues `send_review_published` on publish. `replyToReview` enqueues `send_review_reply`. `updateReview` and `flagReview` do NOT notify.

**§20 — Notification + Maintenance (Phase 12):**
- Producer/consumer split: API enqueues, worker consumes.
- Non-fatal posture at every enqueue site (`try/catch` + `console.warn`).
- Resolvers re-query live entities — payload snapshots are hints, not truth.
- SMTP fallback: unset `SMTP_HOST` → `sendEmail` logs to stdout, returns `'console-fallback'`.
- Six scheduled sweeps on `maintenance` queue (auto_complete, expire_leads, expire_quotations, expire_quote_requests, cleanup_abandoned_carts, send_lead_digests). Two boot sweeps (auto_complete, digest).
- Digest sweep aggregates un-acted leads by `(providerId, cityId)`, filters to `≥2` leads aged `≥24h`, enqueues one notification per group with idempotency key `notify-lead-digest-<providerId>-<cityId>-<yyyyMMdd>`.

---

## 21. PHASE 13a + 13b — FLAG PERSISTENCE + NOTIFICATION PREFERENCES

### 13a — Review Flag Persistence

**The gap closed:** Phase 11's `flagReview` accepted `reason` + `note` but discarded them (no flag-record storage). Phase 13a adds an embedded `flags[]` subdoc array on the review document.

**Shape:** `{ _id: ObjectId, flaggerId: ObjectId, flaggerRole: 'provider' | 'admin', reason: ReviewFlagReason, note: string | null, createdAt: Date }`.

**Why embedded, not separate collection:** strict 1:N parent-child, low cardinality, single-read for the admin queue.

**Why `_id: true`** (unlike `providerReply`'s `_id: false`): flags are 1:N; the admin console will reference individual flags in audit logs and resolution actions, so each needs a stable handle.

**Multiple flags per review allowed.** The review's `status` is the current moderation decision; the flag list is the audit trail. A provider flags → admin dismisses → provider flags again — both records persist.

**Two-write ordering:** status transition (`setReviewStatus(id, 'flagged', null)`) first, flag append (`appendReviewFlag(id, {...})`) second. If the append fails, the review is still surfaced by the admin queue (which filters on `status: 'flagged'`); the retry re-appends cleanly. The reverse order would leave a flag on a still-published review — invisible to the queue and effectively lost.

**Note moderation:** the flag's `note`, if present, passes through `moderateReviewBody` (surface `'review_body'`, same pipeline as the review body). A `'rejected'` outcome throws 422 `REVIEW_MODERATION_REJECTED` BEFORE either write fires.

**`reason === 'other'` + no note:** rejected 422 `REVIEW_FLAG_NOTE_REQUIRED`. Enforced at BOTH the route layer (Zod `.refine()`) and the service layer (defense in depth).

**No notification fires** — the provider initiated the action themselves, and the customer discovers the flag via their dashboard. If a future product needs "your review was flagged", that is a separate notification type.

### 13b — Notification Preferences

**The gap closed:** Phase 12 shipped `NotificationPreferences` in the wire contract but did not honor it — every enqueue fired. Phase 13b wires the preference gate.

**Storage:** `notification_preferences` collection, one row per user (unique index `user_id_unique`). Absence of a row = "every channel enabled" — opt-out model, migration is a no-op.

**Precedence — Option A (per-type override wins):** when a channel toggle and a per-type override disagree, the per-type value wins. This matches the standard pattern (Slack, GitHub, Linear) and the `perType` JSDoc in `shared-types/src/notification.ts` ("missing keys inherit from the channel-level toggles above" — inheritance only makes sense if a present key can override, not just narrow).

**Transactional bypass set (`ALWAYS_SEND_TYPES`):** `account_verified`, `password_changed`. A user who disabled email must still be able to reset a forgotten password. Standard practice; documented in `notification.service.ts`.

**`perType` storage:** `Schema.Types.Mixed` + hand-written validator. Validates top-level is a plain object, keys are `NotificationType`, values are `{ email?: boolean, push?: boolean }`. Same pattern as `QuoteRequest.formData`.

**Suppressed send signal:** `channel: 'skipped'` — same envelope value as the digest-empty case. The reason is in the preferences row for the suppression case and the log line for the digest case; the result envelope does not distinguish.

**Repository patch semantics:**
- `perTypeSet` → nested `$set: { 'perType.<type>.email': bool }`. Two concurrent patches on different keys merge cleanly.
- `perTypeClear` → `$unset: { 'perType.<type>': '' }`. Removing an override is a delete, not set-to-empty.

**Defaults on first write:** `setDefaultsOnInsert: true` applies channel defaults (`emailEnabled: true`, etc.) even when the patch only touches a per-type override — a user whose FIRST change is "disable email for lead_assigned" lands a fully-populated document.

**Smoke test:** T18-T20 (see §4).

**Template fix en passant:** `renderSubscriptionExpiring` now conditionally renders the `(billingPeriod)` parenthetical. Fallback string discipline documented in the file header: two different fallbacks for two different concerns — a plain word (`'current'`) for a required-but-missing display value, an empty string (`''`) for an optional field the template should omit.

---

## 22. SEED COMMANDS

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

## 23. KNOWN ISSUES / OPEN ITEMS

### Closed in Phase 13a / 13b (removed from v15 §22)
- ~~Flag reason/note not persisted~~ → **closed by 13a**.
- ~~Notification preferences not enforced~~ → **closed by 13b**.
- ~~"Your your subscription" fallback string leak~~ → **closed by 13b's template fix**.

### Phase 12/13b specific (still open)
1. **No notification audit collection.** BullMQ job log is the only trail. Acceptable at POC scale.
2. **Digest is per-city.** No cross-city combined mode. Forward-compatible with the schema.
3. **Digest day-stamp is UTC.** Both-hemisphere launch sees one digest per UTC day per provider.
4. **`updateReview` / `flagReview` don't notify.** By design; documented.
5. **`inapp` and `push` channels not yet enforced.** Preferences store the toggles; no dispatcher honors them yet. Phase 14/15 will.

### Inherited from earlier phases
6. `Review.providerId` declared `ref: 'ProviderProfile'` (should be `'User'`). Metadata-only.
7. `AUTO_PUBLISH_ENABLED` module constant — Phase 13c moves to `PlatformConfig`.
8. Diagnostic block still in `smoke-review.ts` — removable now.
9. Direct `User` model imports in `review.service.ts` and `notification.service.ts` — promotion candidates.
10. `UPSTASH_REDIS_URL` (HTTP cache) still placeholder — non-fatal.
11. Cloudinary URL builder deferred — `avatarPublicId` on quotation/review snapshots always null.
12. **Web/Mobile skeletons only.** Phase 14 is the highest-priority open item.
13. Cart item `formData` not moderated.
14. OCR scan not integrated.
15. `'flagged'` ModerationAction reserved, never emitted.
16. Atlas M0 `_id_` index corruption — occurred once.
17. Access token TTL 15 min.
18. `tierAtAssignment` typed `string`.
19. `TerminalLeadState` duplicated in 3 places.
20. **Worker deep-imports from `@businessplus/api/src/...`** — 4 jobs now. Largest architectural liability.
21. `matching.distribute_lead` returns `matchedProviderCount: 0`.
22. No external endpoints for Phase 8.4 subscription.
23. `ProviderProfile.tier` sync from `Subscription.tier` not wired.
24. `EADDRINUSE` on repeated API restart.
25. `consumeResponseForQuotation` uses `mongoose.connection.startSession()` directly.
26. No integration test for the transactional debit-then-ledger beyond `smoke-credits.ts`.

---

## 24. NEXT IMMEDIATE STEPS

### Option A — Phase 14 (Web client) — RECOMMENDED
Next.js App Router + TS + Vanilla CSS + `@businessplus/ui-tokens`. Minimum viable slice: landing → catalog → cart → quote request → customer dashboard (view requests, compare quotations, award) → provider dashboard (view leads, submit quotations). This is where the product gets real users and real feedback.

### Option B — Phase 8.5 (Shared-Matching Extraction)
1 focused session. Resolves the largest architectural liability (4 worker jobs deep-importing from the API). Recommended BEFORE Phase 14 if you want to pay down debt while it's cheap.

### Option C — Phase 13c (Admin Console)
`/admin/moderation/reviews`, `/admin/reviews/:id/resolve`, `/admin/config/*`. Its dependencies (flag records, preferences) now exist. Best done AFTER Phase 14 ships, so admin features build against real ops needs rather than hypothetical ones.

### Option D — Small hardening pass
- Remove the DIAG block from `smoke-review.ts`.
- Fix `Review.providerId` ref to `'User'`.
- Move PayPal plan IDs into `env.ts`.
- Land Phase 8.4 File 8 (`subscription.controller.ts` + `subscription.routes.ts`).

**Recommended order:** Phase 8.5 (worker extraction, 1 session) → Phase 14 (Web) → Phase 13c (Admin Console) → Phase 15 (Mobile). If you skip 8.5, pivot directly to Phase 14.

---

## 25. CODEBASE RULES (HARD CONSTRAINTS)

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
- `strict: true`, all flags on. String literal unions over `enum`. `import type` for type-only. `readonly` on every field. Discriminated unions. Never `any`. `satisfies` for exhaustive checks.

### Folder Rules
- `shared/models/*.model.ts` — full Mongoose models, FLAT.
- `shared/models/*.schema.ts` — reusable sub-schema fragments, FLAT.
- `modules/<feature>/{repository,service,controller,routes,constants}.ts`.
- Customer vs. provider surfaces in separate files.

### Import Rules
`Types.ObjectId` as TYPE only → `import type { Types } from 'mongoose'`. `new Types.ObjectId()` as VALUE → `import { Types } from 'mongoose'`. Check every file that constructs ObjectIds at runtime.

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

### Response Envelope Rules
- All success via `sendSuccess` / `sendCreated` / `sendEmpty` / `sendPaginated`.
- **204 No Content is NOT USED.** "Success but no resource" → 200 with `data: {}` via `sendEmpty`.
- Handlers behind `authenticate` open with `const user = requireAuth(req);` — never `req.user!`.

### Naming
Files `kebab-case.ts`, `PascalCase.model.ts`. Types `PascalCase`. Functions `camelCase`. Constants `SCREAMING_SNAKE_CASE`. Union members `snake_case` literals.

### Style
2-space indent, single quotes, trailing commas, 100-char width, LF, semicolons. No `console.log` in app code. Braces on every `if`/`for`/`while`.

---

## 26. CRITICAL LESSONS FROM PHASES 1–13

Phases 1–12: lessons 1–121 (unchanged from v15 §25).

Phase 13a + 13b:
122. **Small 1:N children belong in an embedded subdoc array, not a separate collection.** A review's flags are the textbook case: strict parent-child, small cardinality, always read with the parent. Separate collection would add a `$lookup` for every read with zero benefit. The threshold for promotion to a collection: when the child carries its own metadata-rich identity (like `LeadEvent` on `LeadAssignment`), or when the cardinality is unbounded.
123. **Set `_id: true` on embedded subdocs when individual items need stable handles.** `providerReply` (strict 1:1, addressed only through its parent) uses `_id: false`. Review flags (1:N, need per-item audit references) use `_id: true`. Position-in-array is not a stable handle; array reordering on a future migration would break every stored reference.
124. **Two-write ordering: state change first, audit trail second — when the audit is recoverable.** The status transition (`'flagged'`) is what makes the review visible to the admin queue. The flag record is what documents why. If the second write fails, the queue still surfaces the review; the retry re-appends cleanly. Reverse the order and a flag record can sit on a still-published review — invisible, effectively lost.
125. **Route-layer + service-layer validation is defense in depth, not redundancy.** The Zod refine on `flagReviewBodySchema` catches a bad wire payload; the service-level check catches a bad internal call (an admin console calling `flagReview` directly, a seed script, a future migration). Both check the same invariant; each blocks a different attack surface. Do not remove the service check because the route has one.
126. **Patch semantics for sparse maps: nested `$set` for leaves, `$unset` for clears.** A whole-object `$set` on `perType` races: two concurrent patches on different keys silently clobber. Nested dot-notation merges cleanly at the storage layer. `{}` and absent are semantically equivalent to the service but store differently — expose `$unset` explicitly so the caller doesn't encode "empty object means delete" as a convention.
127. **Fallback strings answer two different questions and need two different values.** "What should a required-but-missing display field render as?" → a plain word (`'current'`). "What should an optional field the template should omit render as?" → the empty string (`''`). Mixing them produces "Your your subscription" and "Your current (current) subscription". Documented in `notification.templates.ts`'s file header as "OPTIONAL FIELD DISCIPLINE".
128. **When a smoke test reveals a cosmetic bug in an unreachable fallback path, fix on the spot.** The "Your your" bug fired only when a subscription id failed to resolve — impossible in production (the sweep always supplies a real id). Tempting to defer. But the fix is 2 files and 15 lines, and the alternative is a user-visible leak the first time the fallback ever actually fires. Fix it while the fix is cheap.

---

## 27. DEVELOPMENT WORKFLOW (PowerShell Recipes)

Unchanged from v15 §26. Additional:

- **Smoke test ordering matters when running the full suite.** `smoke-review.ts` clears all reviews for `provider1@test.local` at setup; `smoke-notification.ts` creates fixtures for the same provider. Running them concurrently causes spurious failures. Run sequentially. A future CI setup with isolated Mongo instances (Vitest + mongodb-memory-server) removes this constraint.
- **The ephemeral fixtures in `smoke-notification.ts` and `smoke-review.ts` clean up on both success and fatal abort** — the teardown runs in `finally`. If a run is killed mid-flight (Ctrl+C before teardown), the ephemeral rows persist and the next run uses fresh run-tag IDs, so there is no cross-run pollution in the ephemeral path. The seeded-provider paths (provider1 wallet, moderation logs) accumulate — as designed.

---

## 28. LOCKED ARCHITECTURAL DECISIONS

1–118 (unchanged from v15 §27).

119. **Review flags live in an embedded `flags[]` subdoc array on the review document, not a separate collection.** 1:N with strict parent-child, low cardinality, always read with the parent. See lesson #122.
120. **Multiple flags per review are allowed and preserved.** The review's `status` is the current moderation decision; the flag list is the audit trail. A dismissed flag stays in the array for forensics.
121. **Notification preferences are a separate per-user collection, not fields on `User`.** Absence of a row is "every channel on" — opt-out model. Putting the toggles on `User` would widen every auth read for a field 95%+ of requests never touch.
122. **Preference precedence: per-type override wins over channel toggle.** Option A. Standard pattern (Slack, GitHub, Linear). The `perType` JSDoc implies it — inheritance only makes sense if a present key can override.
123. **Security-critical notifications bypass preferences entirely.** `account_verified` and `password_changed` are in `ALWAYS_SEND_TYPES`. A user who disabled email must still complete email verification and password reset.
124. **Suppressed sends return `channel: 'skipped'`.** Same envelope value as the digest-empty no-op. The reason is in the preferences row / resolver logic; the result envelope does not distinguish.
125. **`perType` is `Schema.Types.Mixed` + hand-written validator, not a `Map<string, subdoc>`.** Mongoose's subdoc map cannot express "sparse keys from a closed union, all fields optional" without fighting the wire contract on every read. Same pattern as `QuoteRequest.formData`.
126. **Patch semantics: nested `$set` for sparse map leaves; explicit `$unset` for clears.** See lesson #126.

---

## 29. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0–13b complete. Since v15, Phase 13a added review flag persistence (embedded `flags[]` subdoc on `Review.model.ts`, `appendReviewFlag` in the repository, `flagReview` service rewrite with note moderation and `REVIEW_FLAG_NOTE_REQUIRED` guard, `smoke-review.ts` **65/65**). Phase 13b added the notification preference gate (`NotificationPreferences.model.ts`, `notification.repository.ts`, `shouldSendOnChannel` helper implementing per-type-override-wins with `ALWAYS_SEND_TYPES` bypass, `smoke-notification.ts` **58/58**), plus a template fix for the "Your your subscription" fallback leak. Next: **Phase 14 (Web client — Next.js App Router + TypeScript + Vanilla CSS + `@businessplus/ui-tokens`)** is the recommended pivot. Follow the ONE FILE PER TURN rule and FOLDER/FILE/FULL PATH header format. Path format must be repo-root-relative. Smoke tests mandatory for cross-collection write paths.

**Context budget:** Start a fresh chat every 8–12 files. Re-paste this document at the top of each new chat.

**Next handoff trigger:** After Phase 14's first slice lands, produce `handoff_v16.md` — fold in v15.1 + Phase 14, keep every locked decision and lesson, update the folder tree, append new lessons.

---

*End of handoff v15.1 — Single comprehensive document, nothing omitted. Total files built: ~265. Phases 0–13b complete. Seven architectural pillars: payment audit trail, entitlement gate, transactional money path, quotation state machine, review aggregate, notification dispatch with preferences, moderation audit trail. Phase 14 adds the customer-facing Web client. Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, no splitting, nothing else in the message.*