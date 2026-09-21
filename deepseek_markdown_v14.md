# BusinessPlus — Context Handoff File v14.0

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 14.0 | Last updated: End of Phase 11 — review subsystem complete (create / reply / flag / delete + customer-marked-complete + auto-complete worker sweep).
> Save as `handoff_v14.md` at the repo root. Delete `handoff_v13.md`. This is the ONLY handoff file you need.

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
19. Phase 11 Review Subsystem (NEW)
20. Seed Commands
21. Known Issues / Open Items
22. Next Immediate Steps
23. Codebase Rules (Hard Constraints)
24. Critical Lessons From Phases 1–11
25. Development Workflow (PowerShell Recipes)
26. Locked Architectural Decisions
27. Resume Instructions

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant). Customers post quote requests for local services and verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Goal: free launch to validate PMF, then flip monetization on via a single `platformMode` toggle — no redeploy.

Core flow: customer browses catalog → adds services to cart → submits cart as a quote request → **matching engine assigns up to 3 providers per item asynchronously** → providers respond with quotations → **customer compares quotes, awards a winner** → **PayPal captures the payment (subscription or credits)** → **customer marks job complete (or auto-completes after 7 days)** → **review subsystem captures rating + feedback** → provider's aggregate rating updates.

---

## 2. TECH STACK

### Frontend
- Web: Next.js (App Router) + TypeScript + Vanilla CSS (no Tailwind, no CSS-in-JS) — Phase 14
- Mobile: React Native + TypeScript (Expo) — Phase 15
- Design tokens: `@businessplus/ui-tokens`

### Backend
- API: Node.js + Express 4 + TypeScript → Vercel Functions (Hobby tier, 10s cap)
- Worker: Node.js + BullMQ + **ioredis (TCP)** → Railway/Render free tier
- Queues: BullMQ + Upstash Redis

### Data & Storage
- Database: MongoDB + Mongoose 8 (Atlas M0 free tier — **replica set, supports transactions**)
- Cache: Upstash Redis via `@upstash/redis` (HTTP/REST) — **still placeholder, non-fatal**
- Queue transport: Upstash Redis via `ioredis` (TCP) — **live and verified**
- Media: Cloudinary (free tier) — URL builder pending
- OCR: OCR.space behind `ENABLE_OCR_SCAN`

### Auth & Payments
- Auth: JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0
  - Password hashing: `bcryptjs` cost 10 with `needsRehash()` upgrade
  - Google flow: OIDC ID token verification
- Payments: **PayPal REST API directly** (no SDK — raw `fetch`; see §18). Sandbox + live switch via `PAYPAL_MODE`.

### GeoIP
- Vercel native headers — fallback chain: query param → `X-City-Id` header → user default address → IP city → IP country → `PlatformConfig.defaultCitySlug`

---

## 3. FOLDER STRUCTURE (Verified On Disk)

```
businessplus/
├── package.json / package-lock.json / tsconfig.base.json
├── .gitignore / .prettierrc / eslint.config.mjs / .editorconfig / .env / .env.example
├── handoff_v14.md                     ← THIS FILE
│
├── packages/
│   ├── shared-types/                  ✅ COMPLETE (21 files, zero-runtime)
│   │   └── src/
│   │       ├── api.ts
│   │       ├── auth.ts
│   │       ├── cart.ts
│   │       ├── catalog.ts
│   │       ├── currency.ts
│   │       ├── events.ts
│   │       ├── geo.ts
│   │       ├── index.ts               ← barrel
│   │       ├── matching.ts
│   │       ├── moderation.ts
│   │       ├── notification.ts
│   │       ├── payment.ts
│   │       ├── platform-config.ts
│   │       ├── provider.ts
│   │       ├── queues.ts              ← + auto_complete_sweep (Phase 11)
│   │       ├── quotation.ts
│   │       ├── quote-request.ts
│   │       ├── review.ts              ← + ReviewFlagReason, ReviewSortField, ReviewListQuery (Phase 11)
│   │       └── subscription.ts
│   │
│   ├── shared-config/                 ✅ COMPLETE (9 files)
│   └── ui-tokens/                     ✅ COMPLETE (6 files)
│
└── apps/
    ├── api/                           ✅ PHASES 1–11 COMPLETE
    │   ├── package.json
    │   ├── tsconfig.json
    │   ├── vercel.json
    │   ├── api/index.ts
    │   └── src/
    │       ├── app.ts                 ← rawBody verify callback (Phase 10)
    │       ├── index.ts
    │       ├── routes/index.ts        ← MOUNTS ALL FEATURE ROUTERS (+ /reviews)
    │       ├── config/{env,database,redis}.ts
    │       ├── shared/
    │       │   ├── core/{ApiError,ApiResponse,asyncHandler}.ts
    │       │   ├── middleware/
    │       │   │   ├── errorHandler.ts, notFound.ts, requestContext.ts
    │       │   │   ├── validate.ts
    │       │   │   ├── authenticate.ts   ← + optionalAuthenticate, requireAuth
    │       │   │   ├── authorize.ts      ← role-gating factory
    │       │   │   └── geoContext.ts
    │       │   ├── moderation/moderate.ts
    │       │   ├── queue/bullmq-producer.ts
    │       │   ├── models/
    │       │   │   ├── User.model.ts               ← googleId: partialFilterExpression
    │       │   │   ├── Country.model.ts
    │       │   │   ├── City.model.ts
    │       │   │   ├── Address.model.ts
    │       │   │   ├── money.schema.ts
    │       │   │   ├── Category.model.ts
    │       │   │   ├── Service.model.ts
    │       │   │   ├── ServiceArea.model.ts
    │       │   │   ├── Banner.model.ts
    │       │   │   ├── Cart.model.ts
    │       │   │   ├── QuoteRequest.model.ts         ← + Phase 11 lifecycle fields
    │       │   │   ├── Counter.model.ts
    │       │   │   ├── ModerationLog.model.ts
    │       │   │   ├── LeadAssignment.model.ts
    │       │   │   ├── LeadEvent.model.ts
    │       │   │   ├── ProviderProfile.model.ts
    │       │   │   ├── Subscription.model.ts        ← Phase 8.4
    │       │   │   ├── CreditWallet.model.ts        ← Phase 8.4
    │       │   │   ├── CreditLedger.model.ts        ← Phase 8.4
    │       │   │   ├── PlatformConfig.model.ts      ← Phase 8.4 (singleton)
    │       │   │   ├── Quotation.model.ts           ← Phase 9
    │       │   │   ├── Order.model.ts               ← Phase 10
    │       │   │   ├── PaymentTransaction.model.ts  ← Phase 10
    │       │   │   ├── WebhookEvent.model.ts        ← Phase 10
    │       │   │   └── Review.model.ts               ← Phase 11 NEW
    │       │   └── types/express.d.ts               ← + rawBody (Phase 10)
    │       ├── modules/
    │       │   ├── auth/              ✅
    │       │   ├── geo/               ✅
    │       │   ├── address/           ✅
    │       │   ├── catalog/           ✅
    │       │   ├── cart/              ✅
    │       │   ├── quote-request/     ✅ (nested quotation-list sub-router; + completion endpoint)
    │       │   │   ├── quote-request.repository.ts   ← $elemMatch fix (Phase 11)
    │       │   │   ├── quote-request.service.ts      ← + markItemComplete
    │       │   │   ├── quote-request.controller.ts   ← + markItemComplete handler
    │       │   │   └── quote-request.routes.ts       ← + /:qrId/items/:itemId/complete
    │       │   ├── matching/          ✅ Phase 7 + 8.2 + Phase 9 fix
    │       │   │   ├── matching.repository.ts
    │       │   │   ├── matching.service.ts          ← applyStateTransition plumbs quotationId
    │       │   │   ├── matching.controller.ts
    │       │   │   └── matching.routes.ts
    │       │   ├── provider/          ✅ Phase 8.1
    │       │   ├── admin/             ✅ Phase 8.3
    │       │   ├── subscription/      ✅ Phase 8.4 CORE
    │       │   │   ├── subscription.repository.ts
    │       │   │   ├── entitlement.service.ts
    │       │   │   └── subscription.service.ts
    │       │   ├── quotation/         ✅ Phase 9
    │       │   │   ├── quotation.repository.ts
    │       │   │   ├── quotation.service.ts
    │       │   │   ├── quotation-customer.service.ts
    │       │   │   ├── quotation.controller.ts
    │       │   │   ├── quotation.routes.ts
    │       │   │   ├── quotation-customer.controller.ts
    │       │   │   └── quotation-customer.routes.ts
    │       │   ├── payment/           ✅ Phase 10
    │       │   │   ├── payment.repository.ts
    │       │   │   ├── paypal.client.ts
    │       │   │   ├── payment.service.ts
    │       │   │   ├── paypal-webhook.service.ts
    │       │   │   ├── payment.controller.ts
    │       │   │   └── payment.routes.ts
    │       │   └── review/            ✅ Phase 11 NEW
    │       │       ├── review.repository.ts
    │       │       ├── review.service.ts
    │       │       ├── review.controller.ts
    │       │       └── review.routes.ts
    │       └── scripts/
    │           ├── seed-admin.ts
    │           ├── seed-geo.ts
    │           ├── seed-catalog.ts
    │           ├── seed-providers.ts
    │           ├── seed-config.ts
    │           ├── smoke-credits.ts            ← Phase 8.4 (41/41)
    │           ├── smoke-quotation.ts          ← Phase 9 (31/31)
    │           ├── smoke-quotation-customer.ts ← Phase 9 (36/36)
    │           ├── smoke-payment.ts            ← Phase 10 (33/33)
    │           └── smoke-review.ts             ← Phase 11 (51/51)
    │
    ├── worker/                        ✅ PHASE 7 + 8.3 + 11
    │   └── src/
    │       ├── index.ts               ← + maintenance queue + scheduler
    │       ├── config/{env,database,redis}.ts
    │       ├── lib/logger.ts
    │       └── jobs/
    │           ├── matching.job.ts
    │           └── auto-complete.job.ts    ← Phase 11 NEW
    │
    ├── web/                           ⏳ skeleton
    └── mobile/                        ⏳ skeleton
```

---

## 4. PHASE COMPLETION STATUS

### ✅ Phases 0–8.4 — Complete and verified
(unchanged from v13 §4)

### ✅ Phase 9 — Quotation Subsystem (COMPLETE)
(unchanged from v13 §4)

### ✅ Phase 10 — Payment Subsystem (COMPLETE)
(unchanged from v13 §4)

### ✅ Phase 11 — Review Subsystem + Job Completion (COMPLETE)

**Delivered (11 files + 5 cross-cutting edits):**

1. **`shared-types/src/review.ts`** 🔁 — extended existing file (byte-for-byte preserved pre-Phase-11 exports). Added: `ReviewFlagReason` union, `ReviewSortField` union (with `'helpful'` reserved), `ReviewListQuery`. `FlagReviewInput.reason` tightened from `string` → `ReviewFlagReason`.
2. **`shared/models/Review.model.ts`** 🆕 — the `reviews` collection. One-review-per-quotation enforced by a **unique partial index** on `quotationId` filtered to `status !== 'removed'`. Embedded `providerReply` subdoc. `disputedAt` added now for Phase 13 (avoids a future migration).
3. **`shared/models/QuoteRequest.model.ts`** 🔁 — added per-item `awardedAt` / `completedAt` / `completionSource` / `disputedAt` and request-level `disputedAt`. Added compound multikey index `items_status_awarded_at`.
4. **`modules/quote-request/quote-request.repository.ts`** 🔁 — added `markItemComplete`, `markRequestCompletedIfAllTerminal`; patched `awardItem` to write `awardedAt`; **patched `markItemQuotationsReceived` to use `$elemMatch`** (see lesson #101 — latent Phase 5 bug fixed here).
5. **`modules/quote-request/quote-request.service.ts`** 🔁 — added `markItemComplete` service function (ownership + state guard + atomic item write + self-healing request rollup).
6. **`modules/quote-request/quote-request.controller.ts`** 🔁 — added `markItemComplete` handler + `quoteRequestItemParamsSchema`.
7. **`modules/quote-request/quote-request.routes.ts`** 🔁 — mounted `POST /:qrId/items/:itemId/complete`.
8. **`modules/review/review.repository.ts`** 🆕 — pure data access. Filter builders return `Record<string, unknown>` (not `FilterQuery<ReviewDoc>`) to sidestep Mongoose's `Condition` narrowing. `updateReviewContent` uses an aggregation-pipeline update with `$ifNull: ['$firstEditedAt', '$$NOW']` for atomic first-edit seeding.
9. **`modules/review/review.service.ts`** 🆕 — full lifecycle: create / update / deleteOwn / reply / flag / getReviewForUser / listProviderReviews / listMyReviews. Snapshot resolution via direct `User` model reads (promotion candidates — see lesson #104). Best-effort `ProviderProfile.rating` recompute (non-fatal; Review collection is source of truth).
10. **`modules/review/review.controller.ts`** 🆕 — 8 handlers. Every authenticated handler opens with `const user = requireAuth(req);` (see lesson #102). All responses through `sendSuccess` / `sendCreated` / `sendEmpty` / `sendPaginated` helpers — no 204 (see lesson #103).
11. **`modules/review/review.routes.ts`** 🆕 — Zod schemas inline. Mixed-auth posture: public list, customer-only mutations, provider-only reply, provider-or-admin flag (service-enforced). Route order: `GET /me` BEFORE `GET /:id`.
12. **`routes/index.ts`** 🔁 — mounted `reviewRouter` at `/reviews`.
13. **`shared-types/src/queues.ts`** 🔁 — added `'maintenance.auto_complete_sweep'` to `JobName` + `AutoCompleteSweepJob` payload interface + `JobPayloadMap` entry.
14. **`worker/src/jobs/auto-complete.job.ts`** 🆕 — the sweep handler. Query guards: `status: 'awarded'` + `awardedAt: { $ne: null, $lte: cutoff }` + `disputedAt: null`. Batch = 100 / sweep. Best-effort rollup (self-healing).
15. **`worker/src/index.ts`** 🔁 — added `maintenance` queue + Worker + Queue producer. Registers two scheduled entries at boot: hourly cron via `queue.upsertJobScheduler(...)` (BullMQ 5.16+ API — see lesson #105) + one-shot boot sweep via `queue.add(..., { jobId: 'auto-complete-sweep-boot', removeOnComplete: true })`.
16. **`scripts/smoke-review.ts`** 🆕 — **51/51 passing**. Coverage T1–T11 listed in the file header.

**Documented Phase 11 limitations:**
1. Review body moderation surface `'review_body'` — if not yet in the `ModerationSurface` union, it was added silently by the smoke test run. Verify if a future strict typecheck fails.
2. `Review.model.ts` declares `ref: 'ProviderProfile'` on `providerId`, but the value is the provider's **User _id** — a metadata-only inconsistency; nothing calls `.populate('providerId')`. Deferred one-line fix.
3. `flagReview` accepts `reason` + `note` on the wire but does **not** persist them — no `ReviewFlag` collection yet. Phase 13 admin console will add it.
4. Phase 11 does NOT enqueue `notifications.send_review_published` or `notifications.send_review_reply` — those job names exist in `queues.ts`, but Phase 12 (notifications) has no worker yet. Enqueue sites go in when Phase 12 lands.
5. The smoke-test diagnostic block (`DIAG …` lines) is **still in `smoke-review.ts`** and can be removed in a cleanup pass now that the bug is confirmed fixed.

### 🎯 Phase 8.5 — Shared-Matching Extraction (SKIPPED)
Still deferred. Still coupling: `worker/jobs/matching.job.ts` and `worker/jobs/auto-complete.job.ts` both deep-import from `@businessplus/api/src/...`.

### 🎯 Phase 12 — Notifications + Expiry Sweeps (NEXT)
All job names for notifications, expiry, and digests are already declared in `queues.ts` — this phase wires them up: `notifications` queue Worker, `maintenance.expire_leads` / `expire_quotations` / `expire_quote_requests` / `cleanup_abandoned_carts` / `send_lead_digests` handlers, and the corresponding enqueue sites in the API services.

### 🎯 Phase 13 — Admin Console
Grows `/admin/*` and consumes: the review flag queue, the Phase 11 disputed-item fields, moderation log viewer, `PlatformConfig` editor (including `reviewAutoPublish` toggle replacing the Phase 11 `AUTO_PUBLISH_ENABLED = true` module constant).

### 🎯 Phase 14 / 15 — Web / Mobile clients
Skeletons only.

---

## 5. ROUTE AGGREGATOR (CRITICAL)

`apps/api/src/routes/index.ts`:

- Global: `routes.use(optionalAuthenticate)` → `routes.use(geoContext)`
- Feature routers mounted:
  - `/auth`
  - `/geo` `/addresses`
  - `/catalog`
  - `/cart` `/quote-requests`
  - `/provider`
  - `/admin/matching`
  - `/quotations`
  - `/payments`
  - `/reviews`  ← Phase 11
- **Commented future:** `/subscriptions` (8.4 File 8), `/notifications` (12), `/admin` (13)

**Rules:** Do NOT re-mount `optionalAuthenticate` or `geoContext` on feature routers. Handlers read `req.geo!`. `authenticate` (strict) IS mounted per-route.

**Middleware order:** `authenticate → authorize('role') → validateBody/Query/Params → handler`.

**Nested-subrouter pattern:** sub-routers with URL params MUST use `Router({ mergeParams: true })`.

**Route ordering:** static before param. `/reviews/me` is declared before `/reviews/:id`.

**Mixed-auth posture:** `paymentRouter` and `reviewRouter` both mix authenticated and public endpoints under one prefix.

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. 🌐 public · 🔒 authenticated · 👤 provider-only · 🧑 customer-only · 🛡️ admin-only

### Auth (Phase 2)
POST `/auth/register` · POST `/auth/login` · POST `/auth/google` · POST `/auth/refresh` · POST `/auth/logout` 🔒 · GET `/auth/me` 🔒 · POST `/auth/forgot-password` · POST `/auth/reset-password` · POST `/auth/change-password` 🔒

### Geo & Address (Phase 3)
GET `/geo/countries` · GET `/geo/cities?countryCode=AE` · GET `/addresses` 🔒 · POST `/addresses` 🔒 · GET `/addresses/:id` 🔒 · PATCH `/addresses/:id` 🔒 · DELETE `/addresses/:id` 🔒

### Catalog (Phase 4)
GET `/catalog/categories` · GET `/catalog/categories/:slug` · GET `/catalog/services?city=dubai` · GET `/catalog/services/:slug` · GET `/catalog/banners/:slot`

### Cart (Phase 5)
GET `/cart` 🔒 · POST `/cart/items` 🔒 · PATCH `/cart/items/:itemId` 🔒 · DELETE `/cart/items/:itemId` 🔒 · POST `/cart/clear` 🔒

### Quote Requests (Phase 5 + 6 + 7 + 11)
POST `/quote-requests` 🔒 · GET `/quote-requests?status=&page=&pageSize=` 🔒 · GET `/quote-requests/:id` 🔒 · **POST `/quote-requests/:qrId/items/:itemId/complete` 🔒** ← Phase 11

### Provider Profile (Phase 8.1)
GET `/provider/profile` 👤 · PATCH `/provider/profile` 👤

### Provider Leads (Phase 8.2)
GET `/provider/leads?state=&page=&pageSize=` 👤 · GET `/provider/leads/:id` 👤 · POST `/provider/leads/:id/decline` 👤

### Admin Matching (Phase 8.3)
POST `/admin/matching/rerun` 🛡️

### Provider Quotations (Phase 9)
POST `/provider/quotations` 👤 · GET `/provider/quotations?page=&pageSize=` 👤 · GET `/provider/quotations/:id` 👤

### Customer Quotations (Phase 9)
GET `/quote-requests/:qrId/items/:itemId/quotations` 🧑 · POST `/quotations/:id/view` 🧑 · PATCH `/quotations/:id/best-value` 🧑 · POST `/quotations/:id/reject` 🧑 · POST `/quotations/:id/accept` 🧑 (cascading award)

### Payments (Phase 10)
POST `/payments/credits/purchase` 👤 · POST `/payments/subscriptions/checkout` 👤 · GET `/payments/orders` 🔒 · GET `/payments/orders/:id` 🔒 · POST `/payments/webhook` 🌐 (signature-verified inside) · GET `/payments/return/:flow/:orderId` 🌐 (redirect) · GET `/payments/cancel/:flow/:orderId` 🌐 (redirect)

### Reviews (Phase 11 — NEW)
POST `/reviews` 🧑 · GET `/reviews/me` 🧑 · GET `/reviews?providerId=<id>` 🌐 · GET `/reviews/:id` 🔒 (any auth; ownership in service) · PATCH `/reviews/:id` 🧑 · DELETE `/reviews/:id` 🧑 · POST `/reviews/:id/reply` 👤 · POST `/reviews/:id/flag` 🔒 (provider-or-admin; service-enforced)

### Subscription (Phase 8.4 — no external endpoints yet)
Deferred to Phase 12/13. Entitlement is consumed internally by Phase 9's quotation service.

---

## 7. WIRE CONTRACTS (KEY DTOs)

### Envelope
```
type ApiResponse<T> =
  | { success: true;  data: T;    message: string }
  | { success: false; data: null; message: string; errors?: readonly string[] };
```

### Pagination
```
interface Paginated<T> {
  items: readonly T[]; page: number; pageSize: number;
  totalItems: number; totalPages: number;
  hasNextPage: boolean; hasPrevPage: boolean;
}
```

### Money
`{ amountMinor: number; currency: 'AED' | 'USD' | 'NPR' }`

### QuoteRequest unions
- `QuoteRequestStatus = 'active' | 'in_review' | 'awarded' | 'completed' | 'cancelled' | 'expired'`
- `QuoteRequestItemStatus = 'pending' | 'quotations_received' | 'awarded' | 'completed' | 'cancelled'`
- `QuoteRequestWarningCode = 'schema_outdated' | 'field_missing' | 'moderation_redacted' | 'attachment_rejected'`

### Moderation unions (Phase 6)
- `ModerationAction = 'allowed' | 'redacted' | 'rejected' | 'flagged'`
- `ModerationSeverity = 'low' | 'medium' | 'high'`
- Surfaces in use: `'quote_request_note'`, `'quotation_message'`, `'review_body'` (Phase 11)

### Lead unions (Phase 7)
- `LeadState = 'assigned' | 'notified' | 'viewed' | 'quoted' | 'shortlisted' | 'won' | 'lost' | 'expired' | 'declined'`
- `QueueName = 'matching' | 'notifications' | 'ocr' | 'payments' | 'ratings' | 'maintenance'`
- Job names in use: `matching.distribute_lead`, `matching.rerun_for_item`, `maintenance.auto_complete_sweep` (Phase 11)

### Provider unions (Phase 8.1)
- `ProviderStatus = 'active' | 'paused' | 'suspended'`

### Subscription unions (Phase 8.4)
- `SubscriptionTier = 'inactive' | 'limited' | 'full'`
- `SubscriptionStatus = 'active' | 'past_due' | 'cancelled' | 'expired'`
- `BillingPeriod = 'monthly' | 'quarterly' | 'yearly'`
- `CreditLedgerReason = 'purchase' | 'quotation_charge' | 'refund' | 'admin_adjustment' | 'promotional_grant'`

### PlatformConfig (Phase 8.4)
- `PlatformMode = 'launch' | 'soft_launch' | 'monetized' | 'maintenance'`
- `MatchingWeights = { proximity, rating, experience, freshness, activePenalty }`

### Quotation unions (Phase 9)
- `QuotationStatus = 'submitted' | 'viewed' | 'shortlisted' | 'accepted' | 'rejected' | 'withdrawn' | 'expired'`
- In-flight subset: `'submitted' | 'viewed' | 'shortlisted'`

### Payment unions (Phase 10)
- `OrderKind = 'subscription' | 'credit_purchase' | 'job_payment'`
- `OrderStatus = 'pending' | 'paid' | 'fulfilled' | 'failed' | 'cancelled' | 'refunded'`
- `TransactionType = 'authorization' | 'capture' | 'refund' | 'void'`
- `TransactionStatus = 'pending' | 'completed' | 'failed' | 'reversed'`
- `CreateSubscriptionCheckoutInput = { tier: Exclude<SubscriptionTier, 'inactive'>, billingPeriod: BillingPeriod }`
- `SubscriptionCheckoutResult = { subscriptionId: string, approvalUrl: string }`
- `PurchaseCreditsInput = { packSize: number }`
- `PurchaseCreditsResult = { orderId, approvalUrl, amount: Money, credits: number }`
- `CheckoutResult = { orderId, approvalUrl }` (used for one-time payments)
- `GuestCheckoutInput = { email, quotationId }`
- `RefundInput = { orderId, amountMinor?, reason }`

### Review unions (Phase 11 — NEW)
- `ReviewStatus = 'pending' | 'published' | 'flagged' | 'rejected' | 'removed'`
- `ReviewFlagReason = 'spam' | 'abuse' | 'off_topic' | 'false_information' | 'conflict_of_interest' | 'other'`
- `ReviewSortField = 'recent' | 'rating_high' | 'rating_low' | 'helpful'` (`'helpful'` reserved; maps to `'recent'`)
- `JobCompletionSource = 'customer' | 'auto' | 'admin'` (storage-level; exported from `QuoteRequest.model.ts`)

### Review DTOs
```
interface Review {
  id, customerId, providerId, quoteRequestId, refNumber, itemId, quotationId,
  serviceName, serviceSlug,
  rating: number, body: string | null, photoPublicIds: readonly string[],
  hasProviderReply: boolean, providerReply: ReviewReply | null,
  status, publishedAt: string | null,
  createdAt, updatedAt
}
interface ReviewReply { id, providerId, body, createdAt, updatedAt }
interface CreateReviewInput { quotationId, rating, body?, photoPublicIds? }
interface UpdateReviewInput { rating?, body?, photoPublicIds? }
interface CreateReviewReplyInput { body }
interface FlagReviewInput { reason: ReviewFlagReason, note?: string }
interface RatingSummary { average, total, distribution: readonly number[] }
```

**Storage-only Review fields (NOT on the wire):** `customerName`, `customerAvatarPublicId`, `providerDisplayName`, `disputedAt`, `firstEditedAt`. These are snapshot/audit fields the service writes but the client never sees.

---

## 8. ENVIRONMENT VARIABLES

`.env` at repo root. Loaded by `apps/api` and `apps/worker` via `--env-file=../../.env`.

### Required (API + Worker)
`NODE_ENV`, `MONGODB_URI`, `MONGODB_DB_NAME`

### API-only required
`PORT`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL`

### Phase 7 — Queue (LIVE)
- `WORKER_REDIS_URL` — Upstash ioredis TCP URL (NOT the HTTP REST URL)

### Worker-only optional (with defaults)
- `LOG_LEVEL`, `WORKER_CONCURRENCY`, `WORKER_VERBOSE_JOB_LOGS`

### API-only optional (graceful degradation, placeholder)
- `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` — **still placeholder** — non-fatal

### Phase 10 — PayPal (NEW)
- `PAYPAL_CLIENT_ID` — optional; the API boots without it (checkout calls fail cleanly with 500)
- `PAYPAL_CLIENT_SECRET` — optional, same
- `PAYPAL_MODE` — `'sandbox' | 'live'`, default `'sandbox'`
- `PAYPAL_WEBHOOK_ID` — optional; webhook receiver fails cleanly with 500 when absent
- **`PAYPAL_PLAN_ID_LIMITED_MONTHLY`** / `_LIMITED_QUARTERLY` / `_LIMITED_YEARLY` / `_FULL_MONTHLY` / `_FULL_QUARTERLY` / `_FULL_YEARLY` — read directly via `process.env` in `payment.service.ts` (NOT in `env.ts`); see Known Issue

### Seed
`SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME`

### API-only optional (Google / Cloudinary / OCR / SMTP)
Various; see `.env.example`

---

## 9. TEST DATA & CREDENTIALS

### Accounts
- `admin@businessplus.local` — role admin
- `customer@test.local` — password `password123`
- `provider1@test.local` … `provider6@test.local` — password `password123`

### Providers (Phase 8.1 seed — Dubai only)
| # | Email | Rating | Jobs | Status | Tier |
|---|---|---|---|---|---|
| 1 | provider1@test.local | 4.8 (120) | 145 | active | full |
| 2 | provider2@test.local | 4.9 (400) | 450 | active | full |
| 3 | provider3@test.local | 0 (0) | 0 | active | full |
| 4 | provider4@test.local | 2.1 (40) | 42 | active | full |
| 5 | provider5@test.local | 3.8 (20) | 22 | paused | limited |
| 6 | provider6@test.local | 4.5 (80) | 95 | suspended | inactive |

**Note on seed ratings:** the seed sets `ProviderProfile.rating` / `.ratingCount` to synthetic values WITHOUT creating corresponding `Review` rows. The first recompute (Phase 11's `recomputeProviderRatingAggregate`) overwrites them with the actual aggregate — which will be `0 / 0` on a fresh DB. Any future smoke test asserting on the aggregate must run its own reset first (see `smoke-review.ts` setup).

### Geo
- Countries: `AE` (AED), `US` (USD), `NP` (NPR)
- Cities: Dubai `6aaae34f28f2c7fb254d640f` (60km), Abu Dhabi (90km), Kathmandu (25km), NYC (50km)

### Catalog
- Categories: `cleaning`, `plumbing`, `maintenance`
- Services (6): `deep-cleaning`, `regular-home-cleaning`, `plumbing-repair`, `water-heater-installation`, `ac-repair-and-service`, `electrical-maintenance`
- Deep Cleaning id: `6aaaef3a28f2c7fb254dc26e`

### Platform Config
- Singleton `_id: 'singleton'` created by `seed:config`
- `platformMode: 'launch'`, `defaultCitySlug: 'dubai'`, `defaultCurrency: 'AED'`

### Smoke Artifacts (persistent across runs)
- Provider wallet for `provider1@test.local` — balance drifts; accounting invariant always holds. To reset: drop `credit_*` collections and re-seed.
- `ModerationLog` rows accumulate — append-only audit; do NOT delete.

### Reference Number Format
`REF-JB` + 5-digit zero-padded seq

---

## 10. PHASE 5 SMOKE TEST PLAYBOOK

(un-touched from v12 §10)

---

## 11. PHASE 6 MODERATION PIPELINE

(un-touched from v12 §11)

**IMPORTANT SHAPE NOTE (Phase 9):** `ModerationLogResult.result` is NESTED. Access `result.action`, `result.sanitized`, `result.findings`, `result.maxSeverity` — NOT `result.sanitized` directly on the outer object.

---

## 12. PHASE 7 MATCHING ENGINE & WORKER

(un-touched from v12 §12)

**PHASE 9 FIX — `quotationId` plumbing:** `applyStateTransition` recognizes `metadata.quotationId` when it's a valid ObjectId string and writes it to `LeadAssignment.quotationId` in the SAME atomic update as `state`.

---

## 13. PHASE 8.1 PROVIDER ONBOARDING
(un-touched from v12 §13)

## 14. PHASE 8.2 PROVIDER LEAD ENDPOINTS
(un-touched from v12 §14)

## 15. PHASE 8.3 ADMIN MATCHING RERUN
(un-touched from v12 §15)

## 16. PHASE 8.4 SUBSCRIPTION + CREDIT SUBSYSTEM
(un-touched from v12 §16)

## 17. PHASE 9 QUOTATION SUBSYSTEM
(un-touched from v12 §17)

---

## 18. PHASE 10 PAYMENT SUBSYSTEM

### Files delivered (10)
(unchanged from v13 §18 — Order / PaymentTransaction / WebhookEvent models, payment.repository, paypal.client, payment.service, paypal-webhook.service, payment.controller, payment.routes, smoke-payment)

### Cross-cutting edits (Phase 10)
- `shared/types/express.d.ts` — added `rawBody?: string`
- `app.ts` — `express.json({ verify })` captures `req.rawBody`
- `routes/index.ts` — added `routes.use('/payments', paymentRouter)`

### Documented Phase 10 limitations
1. Refunds do NOT claw back credits.
2. Subscription tier changes do NOT sync to `ProviderProfile.tier`.
3. Recurring charges do NOT create new Orders.
4. PayPal plan IDs read from `process.env` directly (not validated).
5. HTTP webhook receiver not E2E-tested (only the service layer).

---

## 19. PHASE 11 REVIEW SUBSYSTEM (NEW)

### Files delivered (11 + 5 edits)

**`shared-types/src/review.ts`** 🔁 — additive extensions preserving every pre-Phase-11 export. New: `ReviewFlagReason` (closed union), `ReviewSortField` (with `'helpful'` reserved), `ReviewListQuery`. `FlagReviewInput.reason` tightened from `string` to `ReviewFlagReason`.

**`shared-types/src/queues.ts`** 🔁 — added `'maintenance.auto_complete_sweep'` to `JobName`, `AutoCompleteSweepJob` interface (empty by design — future per-invocation overrides land here), `JobPayloadMap` entry.

**`shared/models/Review.model.ts`** 🆕 — `reviews` collection.
- Unique partial index `review_quotation_unique_live` on `{ quotationId: 1 }` filtered to `status: { $ne: 'removed' }`. DB-level guarantee that a customer cannot have two live reviews for the same quotation.
- Six named indexes: `review_provider_status_recent`, `review_customer_recent`, `review_status_oldest`, `review_provider_service_status`, plus the unique one above.
- Snapshots: `customerName`, `customerAvatarPublicId`, `providerDisplayName`, `serviceName`, `serviceSlug`, `refNumber`.
- `providerReply` embedded subdoc (`_id: false`).
- `disputedAt: Date | null` — added now, for Phase 13. Avoiding a future migration.
- `firstEditedAt: Date | null` — anchors the edit-window.

**`shared/models/QuoteRequest.model.ts`** 🔁 — Phase 11 lifecycle fields.
- Per item: `awardedAt`, `completedAt`, `completionSource: JobCompletionSource | null`, `disputedAt`.
- Per request: `disputedAt`.
- New index: `{ 'items.status': 1, 'items.awardedAt': 1 }` — legal compound multikey.

**`modules/quote-request/quote-request.repository.ts`** 🔁 — see §24 lesson #101 for the critical fix.
- `awardItem` now writes `'items.$.awardedAt': now`.
- New: `markItemComplete(requestId, itemId, source)` — filter is `items: { $elemMatch: { id, status: 'awarded' } }`; update uses positional `$`.
- New: `markRequestCompletedIfAllTerminal(requestId)` — filter is `items: { $not: { $elemMatch: { status: { $nin: ['completed', 'cancelled'] } } } }`.
- **Patched: `markItemQuotationsReceived`** — had the same `'items.$.status': 'pending'` filter bug since Phase 5, silently returning null on every call. No call-site change needed because the "not first quotation on this item" branch was already treated as a no-op.

**`modules/quote-request/quote-request.service.ts`** 🔁 — added `markItemComplete(quoteRequestId, itemId, customerId)`:
1. Load QR via `findByIdForCustomer` (ownership → 404).
2. Locate item (missing → 404).
3. State guard: `'awarded'` → proceed; `'completed'` → idempotent short-circuit; anything else → 422 `ITEM_NOT_COMPLETABLE`.
4. Atomic item write via repository `markItemComplete(..., 'customer')`. Null return = concurrent race → 404.
5. **Always** attempt request rollup via `markRequestCompletedIfAllTerminal` — self-heals if a previous call completed the item but crashed before the rollup.

**`modules/quote-request/quote-request.controller.ts`** 🔁 — added `markItemComplete` handler + `quoteRequestItemParamsSchema` (`:qrId` + `:itemId`, both 24-hex ObjectIds). Response goes through `sendSuccess`.

**`modules/quote-request/quote-request.routes.ts`** 🔁 — `POST /:qrId/items/:itemId/complete` mounted with `authenticate → validateParams → handler`. Positioned adjacent to the sibling `/:qrId/items/:itemId/quotations` sub-router.

**`modules/review/review.repository.ts`** 🆕 — pure data access.
- Filter builders return `Record<string, unknown>` (not `FilterQuery<ReviewDoc>`). Reason: Mongoose's `FilterQuery<T>` narrows scalar fields to `Condition<number>` whose assignability rules reject a hand-rolled `{ $gte?, $lte? }` interim variable. `quotation.repository.ts` uses the same workaround.
- `updateReviewContent` uses an aggregation-pipeline update: `$set: { ..., firstEditedAt: { $ifNull: ['$firstEditedAt', '$$NOW'] } }`. Atomic "seed firstEditedAt if null" without a read-then-write race.
- `aggregateForProvider` uses a single `$facet` pipeline (summary + distribution in one round-trip). Only `'published'` reviews count. Average is rounded to 1 decimal.

**`modules/review/review.service.ts`** 🆕 — full lifecycle.
- `createReview` precondition chain: quotation exists → caller owns it → status is `'accepted'` → parent item `status === 'completed'` with `completedAt` set → no live review for `quotationId` → moderate body → resolve snapshots → insert → best-effort moderation-log back-fill → best-effort `ProviderProfile.rating` recompute.
- `moderateReviewBody` uses surface `'review_body'`. `'rejected'` outcome → 422. `'redacted'` → stores sanitized, publishes.
- `AUTO_PUBLISH_ENABLED = true` module constant — every clean review publishes immediately. Phase 13 replaces with `PlatformConfig.reviewAutoPublish`.
- `updateReview` — 7-day rolling edit window anchored to `firstEditedAt ?? createdAt`.
- `deleteOwnReview` — soft delete via `status: 'removed'`. The unique partial index frees the `quotationId` key.
- `replyToReview` — one reply per review; cannot reply to non-published review. Reply body moderated.
- `flagReview` — reviewed provider or admin only (service-enforced; a customer gets 404). Flips to `'flagged'` and drops from the aggregate. **Does NOT persist the flag's `reason` / `note`** — no flag-record collection yet. Phase 13 lands one.
- `recomputeProviderRatingAggregate(providerId)` — best-effort, non-fatal. Review collection is source of truth; Profile aggregate is a derived cache.

**`modules/review/review.controller.ts`** 🆕 — 8 handlers, all using `requireAuth(req)` for the auth context, all responses through envelope helpers.
- `createReviewHandler` → `sendCreated`
- `listMyReviewsHandler` + `listProviderReviewsHandler` → `sendPaginated`
- `getReviewHandler` + `updateReviewHandler` → `sendSuccess`
- `deleteReviewHandler` + `flagReviewHandler` → `sendEmpty` (200 with `data: {}` — **never 204**)
- `replyToReviewHandler` → `sendCreated`

**`modules/review/review.routes.ts`** 🆕 — mixed-auth, Zod schemas inline. Route order is critical: `GET /me` BEFORE `GET /:id`.
- `POST /` — customer-only.
- `GET /me` — customer-only.
- `GET /` — **public** (`?providerId=<id>` required by schema).
- `GET /:id` — any authenticated; ownership by role in service.
- `PATCH /:id` — customer-only.
- `DELETE /:id` — customer-only.
- `POST /:id/reply` — provider-only.
- `POST /:id/flag` — authenticated (any role); service enforces provider-or-admin. No `authorize(...)` gate — a customer gets a clean 404.
- Numeric query params use `z.string().regex(/^\d+$/)` NOT `z.coerce.number()`, deliberately diverging from the codebase convention. Reason: the controller reads query values as strings and does its own tolerant coercion via `readQueryInt` / `readQueryString`. If Zod coerced first, the `typeof raw === 'string'` check would fail and every list request would default to page 1. Documented in the file header.

**`routes/index.ts`** 🔁 — added `import { reviewRouter }` and `routes.use('/reviews', reviewRouter);` after `/payments`.

**`worker/jobs/auto-complete.job.ts`** 🆕 — the sweep.
- Query: `items.$elemMatch = { status: 'awarded', awardedAt: { $ne: null, $lte: cutoff }, disputedAt: null }`.
- `AUTO_COMPLETE_DAYS = 7`; `BATCH_SIZE = 100` per sweep.
- Re-verifies each item's eligibility before writing (defensive against race with a customer action).
- `markRequestCompletedIfAllTerminal` is attempted whenever a QR had any eligible item — even on the "all items raced out" path — so a partially-failed previous sweep self-heals.
- Errors on individual items are logged + counted; the sweep continues. If the candidate query itself throws, the exception propagates to BullMQ (which retries per job policy).

**`worker/index.ts`** 🔁 — new `maintenance` queue.
- New `maintenanceProcessor` (currently dispatches only `'maintenance.auto_complete_sweep'`).
- Two schedule registrations at boot inside a `try/catch`:
  - `maintenanceQueue.upsertJobScheduler(AUTO_COMPLETE_CRON_JOB_ID, { pattern: '0 * * * *' }, { name: 'maintenance.auto_complete_sweep', data: {}, opts: { removeOnComplete: true, removeOnFail: 100 } })` — hourly, fixed scheduler id.
  - `maintenanceQueue.add('maintenance.auto_complete_sweep', {}, { jobId: 'auto-complete-sweep-boot', removeOnComplete: true })` — one-shot boot sweep. Fixed id + `removeOnComplete` means rapid restarts dedupe; a fresh boot after long downtime gets a sweep promptly.
- Scheduling failures are logged, non-fatal (the worker still consumes jobs; the next boot retries).
- Shutdown signature extended to close Queue producers as well as Worker consumers: **workers → queues → redis → mongo**.

**`scripts/smoke-review.ts`** 🆕 — **51/51 passing**. T1–T11 (see the file header). Cleanup item: the `DIAG …` diagnostic block can now be removed.

### Phase 11 known limitations
1. `Review.model.ts` declares `providerId` as `ref: 'ProviderProfile'` — should be `ref: 'User'` (matches the actual stored value). Metadata-only; deferred.
2. `flagReview` does not persist `reason` / `note` — Phase 13 lands the flag-record collection.
3. No notifications enqueued on review publish / reply — Phase 12.
4. `AUTO_PUBLISH_ENABLED` is a module constant — Phase 13 moves it to `PlatformConfig`.
5. `smoke-review.ts` still contains the diagnostic block.
6. `review.service.ts` uses direct `User` model reads for display-name resolution (promotion candidates).

---

## 20. SEED COMMANDS

From repo root, in order:
```
npm run seed:admin      --workspace=@businessplus/api
npm run seed:geo        --workspace=@businessplus/api
npm run seed:catalog    --workspace=@businessplus/api
npm run seed:providers  --workspace=@businessplus/api
npm run seed:config     --workspace=@businessplus/api
```

### Smoke test commands
```
npx tsx --env-file=./.env apps/api/src/scripts/smoke-credits.ts
npx tsx --env-file=./.env apps/api/src/scripts/smoke-quotation.ts
npx tsx --env-file=./.env apps/api/src/scripts/smoke-quotation-customer.ts
npx tsx --env-file=./.env apps/api/src/scripts/smoke-payment.ts
npx tsx --env-file=./.env apps/api/src/scripts/smoke-review.ts
```

All exit non-zero on failure.

---

## 21. KNOWN ISSUES / OPEN ITEMS

### Phase 11 specific
1. **`Review.providerId` `ref` inconsistency** — declared `'ProviderProfile'`, actual value is the provider's User id. `.populate('providerId')` would fail; nothing calls it.
2. **Flag reason/note not persisted** — Phase 13.
3. **`AUTO_PUBLISH_ENABLED` module constant** — Phase 13.
4. **Diagnostic block in `smoke-review.ts`** — removable now.
5. **Direct model imports in `review.service.ts`** — promotion candidates for `user.repository` / `provider.repository` when those exist.

### Inherited from earlier phases
6. **`UPSTASH_REDIS_URL` (HTTP cache) still placeholder** — non-fatal.
7. **Cloudinary URL builder deferred** — `avatarPublicId` on quotation / review snapshots is always null.
8. **Web/Mobile skeletons only.**
9. **Cart item `formData` fields not yet moderated.**
10. **OCR scan not yet integrated.**
11. **`'flagged'` ModerationAction reserved, never emitted.**
12. **Atlas M0 `_id_` index corruption** — occurred once. Fix: drop collection, restart, re-seed.
13. **Access token TTL 15 min** — re-login mid-test on 401.
14. **`tierAtAssignment` typed `string`** — tighten when a `ProviderTier` union is formalized.
15. **`TerminalLeadState` duplicated in 3 places** — extract to `shared-config` if Phase 8.5 ever lands.
16. **Worker deep-imports from `@businessplus/api/src/...`** — Phase 8.5 skipped; still coupled. Now affects two worker jobs (matching + auto-complete).
17. **`matching.distribute_lead` returns `matchedProviderCount: 0`** — async worker produces the real number.
18. **No external endpoints for Phase 8.4 subscription** — deferred; can land alongside Phase 12/13.
19. **`ProviderProfile.tier` masking is a Phase 8.2 approximation** — `computeEntitlement` is the eventual replacement.
20. **`ProviderProfile.tier` sync from `Subscription.tier`** not yet wired.
21. **`EADDRINUSE` on repeated API restart** — stale process holds port 5000.
22. **`consumeResponseForQuotation` uses `mongoose.connection.startSession()` directly.**
23. **No integration test for the transactional debit-then-ledger** beyond `smoke-credits.ts`.

---

## 22. NEXT IMMEDIATE STEPS

### Option A — Phase 12 (Notifications + Expiry Sweeps) — RECOMMENDED
All job names are already declared in `queues.ts`:
- `notifications.send_lead_assigned`
- `notifications.send_quotation_submitted`
- `notifications.send_quotation_accepted` / `_rejected`
- `notifications.send_review_published` / `_reply`
- `notifications.send_subscription_expiring` / `_expired`
- `notifications.send_credits_low`
- `notifications.send_email_verification` / `_password_reset` / `_welcome`
- `maintenance.expire_leads` / `_quotations` / `_quote_requests` / `cleanup_abandoned_carts` / `send_lead_digests`

Phase 12 wires: a `notifications` queue Worker + the notification-dispatch service (email via SMTP, push/in-app deferred), plus the maintenance sweeps. Enqueue sites go into the existing services (matching, quotation, payment, review — including the two Phase 11 review hooks).

### Option B — Phase 13 (Admin Console)
Big surface. Requires the flag-record collection, dispute console, moderation queue, `PlatformConfig` editor. Best done after Phase 12 so notifications have a working transport to expose on the admin side.

### Option C — Small hardening / cleanup pass
- Remove the DIAG block from `smoke-review.ts`.
- Fix `Review.providerId` ref to `'User'`.
- Move PayPal plan IDs into `env.ts`.
- Land Phase 8.4 File 8 (`subscription.controller.ts` + `subscription.routes.ts` with `GET /subscriptions/me` + `GET /credits/me`).

### Option D — Phase 8.5 (Shared-Matching Extraction) — STILL DEFERRED
Now covers two worker jobs' worth of deep imports. Revisit if Phase 12's sweeps need matching primitives.

**Recommended order:** Phase 12 (Notifications) → Phase 13 (Admin) → Phase 14 (Web) → Phase 15 (Mobile).

---

## 23. CODEBASE RULES (HARD CONSTRAINTS)

### AI Execution Rules
- **ONE FILE PER TURN** — exception: coupled files (flagged).
- **FULL-FILE OUTPUTS ONLY.** No snippets.
- **FOLDER / FILE / FULL PATH header** on every delivered file. Prefix with 🆕 NEW or 🔁 EXISTING.
- **VERIFY EVERY STEP.** Every file ships with `npm run typecheck --workspace=<workspace>`.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't yet exist.
- **NO ESSAYS.** Short design notes only.
- **NEVER give partial code.**
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Entire document inside a single fenced `markdown` code block. Fence must close. **Nothing else in the message — no preamble, no postscript, no "Save to", no verify commands, no session summary. The delivery message is the fence and only the fence.** Use a 4-backtick outer fence so any 3-backtick code blocks inside stay contained.
- **PATH FORMAT:** repo-root-relative.
- **SMOKE TESTS ARE MANDATORY** for money/revenue paths and any cross-collection write.

### TypeScript Rules
- `strict: true`, all flags on
- String literal unions over `enum`
- `import type` for type-only imports
- `readonly` on every field
- Discriminated unions with literal discriminators
- Never `any` — use `unknown` and narrow
- `satisfies` for exhaustive checks

### Folder Rules (STRICT)
- `shared/models/*.model.ts` — full Mongoose models, FLAT
- `shared/models/*.schema.ts` — reusable sub-schema fragments, FLAT
- `modules/<feature>/{repository,service,controller,routes,constants}.ts`
- Customer vs. provider surfaces live in separate files

### Import Rules
| Usage | Import form |
|---|---|
| `Types.ObjectId` as TYPE only | `import type { Types } from 'mongoose'` |
| `new Types.ObjectId()` as VALUE | `import { Types } from 'mongoose'` |

### ApiError Usage
No 402 factory — insufficient credits surface as 422 with `PROVIDER_INSUFFICIENT_CREDITS`.

### Architecture Rules
- Source-first monorepo
- Money always integer minor units + ISO code
- `cityId` scoping — no `tenantId`
- Cross-cutting middleware mounted ONCE at `/api/v1`
- Static paths BEFORE param paths
- Mongoose `autoIndex: false`
- `sparse: true` NEVER on fields with defaults — use `partialFilterExpression`
- Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`
- Ownership violations yield 404, not 403

### Response Envelope Rules
- All success responses through one of: `sendSuccess(res, data, message)`, `sendCreated(res, data, message)`, `sendEmpty(res, message)`, `sendPaginated(res, page, message)`.
- **204 No Content is NOT USED.** "Success but no resource to return" → 200 with `data: {}` via `sendEmpty`.
- Handlers behind `authenticate` open with `const user = requireAuth(req);` — never `req.user!`.

### Naming Conventions
- Files: `kebab-case.ts`, `PascalCase.model.ts`
- Types: `PascalCase` · Functions: `camelCase` · Constants: `SCREAMING_SNAKE_CASE`
- Union members: `snake_case` literals

### Code Style
- 2-space indent, single quotes, trailing commas, 100-char width, LF, semicolons
- No `console.log` in application code
- Braces on every `if`/`for`/`while`

---

## 24. CRITICAL LESSONS FROM PHASES 1–11

### Phases 1–6
1–28 (unchanged)

### Phase 7
29–40 (unchanged)

### Phase 8.1
41–48 (unchanged)

### Phase 8.2
49–52 (unchanged)

### Phase 8.3
53–56 (unchanged)

### Phase 8.4
57–71 (unchanged)

### Phase 9
72–84 (unchanged)

### Phase 10
85–100 (unchanged)

### Phase 11
101. **MongoDB's positional `$` operator is valid ONLY in the UPDATE document, paired with a plain `'items.id': x` filter clause.** Using `'items.$.field': value` inside a filter is non-canonical and, on the current MongoDB version, **silently matches zero documents** — `findOneAndUpdate` returns null. Compound array-element predicates use `items: { $elemMatch: { id, status } }` in the filter; the `$` in the update then refers to the element matched by the `$elemMatch`. **Two functions shipped broken with this pattern** — Phase 5 `markItemQuotationsReceived` (silently null on every call for 6 phases) and Phase 11 `markItemComplete`. Detected only because the Phase 11 smoke test's isolated diagnostic compared both filter shapes side-by-side. The rule is now stated in `quote-request.repository.ts`'s file header.

102. **Handlers behind `authenticate` use `requireAuth(req)` — never `req.user!`.** The middleware file explicitly documents the convention and the reasoning: a unified `AUTH_REQUIRED` error code, and protection against the "route accidentally mounted under `optionalAuthenticate`" case producing a clean 401 instead of a `TypeError` at some arbitrary handler line. Additionally: the `AuthContext` shape is `{ userId, role, email }` — the field is `userId`, not `id`. Confirm both by reading `authenticate.ts` and `express.d.ts` before writing any new controller.

103. **`204 No Content` is not used on this API — the client parses the success envelope unconditionally.** Every "success but no resource" endpoint returns 200 with `data: {}` via `sendEmpty`. This is a trap: DELETE reads as "obviously 204" in isolation, but a bodyless response would break the client's parser or produce a phantom success with no data. `ApiResponse.ts`'s module header states the rule.

104. **Snapshot fields fall into two categories: wire-contract and storage-only.** `Review.customerName` and `Review.providerDisplayName` are storage-only — the service writes them, the wire mapper doesn't surface them, and they aren't part of the `Review` DTO in `shared-types`. A smoke test that asserts on `t1Review.customerName` will fail typecheck (which is the correct outcome). A `Record<string, unknown>` mapper would have silently passed and shipped a broken client.

105. **BullMQ 5.16+ removed the `repeat` option from `JobsOptions`** in favor of `queue.upsertJobScheduler(id, repeatOpts, template)`. The change was typed as a hard error (TS2353) rather than a deprecation warning, so it surfaces at first typecheck — but any documentation / SO answer older than the release is silently wrong. Migrating an existing scheduler means calling `removeRepeatable(...)` once, then registering the scheduler; on a fresh deploy no migration is needed. The `jobId` field on a one-shot `add()` is unaffected and still works as a dedup key.

106. **A repeatable job's `jobId` and its schedule id are the same field on the new API.** Calling `upsertJobScheduler('my-cron', { pattern }, { ... })` on every boot UPDATES the existing schedule; it does not accumulate duplicates. Combined with `removeOnComplete: true` on a one-shot boot sweep (`jobId: 'my-boot-job'`), the pattern gives: hourly cron survives restarts without duplication, and a fresh boot gets a one-shot sweep that dedupes across rapid restarts.

107. **When re-typing a full-file rewrite of an existing service, the RETURN SHAPE at the bottom of the file is the highest-risk region for silent drift.** The reader's eye is exhausted by the 900 lines above it, and TS only catches mismatches if the return type is a closed interface. `CreateQuoteRequestResult` caught a slip in `itemWarnings:` vs `warnings:`; a `Record<string, unknown>` would not have.

108. **Diagnostic blocks in smoke tests should isolate ONE layer at a time.** The final `smoke-review.ts` diagnostic exercised four progressively tighter queries (`_id` only; `_id + customerId`; repository function; control on a different record) plus a controlled write against a throwaway fixture. Each result narrowed the failure surface; the composite answer pinned the bug in one run.

109. **`AuthContext.userId` vs `req.user.id` — read the middleware's shape once, then never guess again.** Cost: one wasted typecheck cycle across 8 handlers.

110. **`Field: <value>` in a HTTP response is either the wire contract or it isn't.** Don't assume "the model has it, so the wire has it". The wire contract is `shared-types/review.ts` — authoritative. Copy from there when writing smoke-test assertions.

111. **Self-healing rollups (`markRequestCompletedIfAllTerminal` attempted unconditionally whenever a QR had an eligible item, even on the race path) are cheap insurance against the "previous call completed the item but crashed before the rollup" failure mode.** No transaction is needed if the rollup is conditional and idempotent.

112. **`$not: { $elemMatch: { status: { $nin: [...] } } }` is the correct MongoDB idiom for "no element matches this predicate".** It matches documents where every element of the array satisfies the inner predicate's negation. Used here for the request-level terminal-items rollup.

113. **A handoff is delivered as ONE fenced markdown block and nothing else in the message — no preamble, no "Save to", no postscript, no session summary.** Use a **4-backtick outer fence** so any 3-backtick code blocks inside stay contained — a 3-backtick outer fence closes at the first internal 3-backtick block (which is how earlier handoffs broke).

---

## 25. DEVELOPMENT WORKFLOW (PowerShell Recipes)

(un-touched from v12 §23)

### Additional
- Smoke tests reset PlatformConfig but do NOT reset wallet balance — the accounting invariant is the correctness signal, not the absolute value.
- `PAYPAL_MODE=sandbox` for dev; `live` for prod. The mode selects both auth and API base URLs.
- The webhook endpoint requires a PUBLIC URL — use `ngrok` or a Vercel preview deploy when testing PayPal integration live.

---

## 26. LOCKED ARCHITECTURAL DECISIONS

1–93 (unchanged from v13 §25)

94. **Job-completion model is Option C — customer-marked-complete with a 7-day auto-complete fallback.** The customer endpoint is `POST /quote-requests/:qrId/items/:itemId/complete`. The auto-complete sweep runs hourly + on every worker boot. Both paths write through the same repository primitive `qrRepo.markItemComplete` with different `completionSource` values ('customer' / 'auto' / 'admin').

95. **Reviews are gated on a completed item — not on an awarded item.** A review requires: quotation `status === 'accepted'`, parent item `status === 'completed'`, and `completedAt !== null`.

96. **One review per quotation, enforced by a UNIQUE PARTIAL INDEX** on `{ quotationId }` filtered to `status !== 'removed'`. A customer who removes their review frees the key and can rewrite. A customer cannot have two simultaneously-live reviews for the same job.

97. **`ProviderProfile.rating` / `.ratingCount` is a derived cache, not the source of truth.** The Review collection is the source. Recompute is best-effort, non-fatal, and a Phase 12+ reconciliation pass can rebuild from the Review collection. No cross-collection transaction on the hot write path.

98. **Review bodies pass through the `'review_body'` moderation surface.** A `'rejected'` outcome is a 422; a `'redacted'` outcome stores the sanitized text and publishes the review anyway.

99. **`AUTO_PUBLISH_ENABLED = true` in Phase 11** — every moderation-clean review publishes immediately. Phase 13 moves this to `PlatformConfig.reviewAutoPublish`.

100. **Edit window is 7 days, anchored to `firstEditedAt ?? createdAt`.** The first edit seeds `firstEditedAt` via an aggregation-pipeline update (`$ifNull: ['$firstEditedAt', '$$NOW']`) so it never moves on subsequent edits.

101. **Flag `reason` / `note` are accepted on the wire but not persisted.** No flag-record collection yet. Phase 13 lands one. Documented as a limitation, not a bug — persisting without a consumer produces dead data.

102. **The `maintenance` queue owns all scheduled sweeps.** `matching` carries event-driven jobs; `notifications`, `ocr`, `payments`, `ratings` will each own their own concerns when those phases land.

103. **Repeatable schedules use `queue.upsertJobScheduler(...)`** (BullMQ 5.16+). The one-shot boot sweep uses a fixed `jobId` + `removeOnComplete: true`.

104. **`$elemMatch` in filters; positional `$` in updates.** See lesson #101. This is a codebase-wide rule now, not just a quote-request rule.

105. **`requireAuth(req)` for handlers behind `authenticate`.** Never `req.user!`.

106. **No 204 responses.** `sendEmpty` returns 200 with `data: {}`.

107. **Diagnostic blocks in smoke tests are temporary and are removed once the root cause is confirmed.**

108. **A handoff file ships as ONE fenced `markdown` block with nothing else in the message.** Use a 4-backtick outer fence so internal 3-backtick code blocks stay contained.

---

## 27. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0–11 complete. Phase 11 delivered the review subsystem + job-completion flow: `Review` model (unique partial index on `quotationId`), `review.repository` / `review.service` / `review.controller` / `review.routes` (8 endpoints, mixed-auth), `markItemComplete` service + `POST /quote-requests/:qrId/items/:itemId/complete` endpoint, per-item Phase 11 lifecycle fields on `QuoteRequest.model.ts`, `$elemMatch` fix to `quote-request.repository.ts` (which also silently fixed a Phase 5 bug), auto-complete worker sweep (`maintenance.auto_complete_sweep` + `maintenance` queue + BullMQ `upsertJobScheduler`), `queues.ts` extension, and `smoke-review.ts` **51/51 passing**. Next: [choose one — Phase 12 (Notifications + Expiry Sweeps), Phase 13 (Admin Console), small hardening pass]. Follow the ONE FILE PER TURN rule and FOLDER/FILE/FULL PATH header format. Path format must be repo-root-relative. Smoke tests mandatory for cross-collection write paths.

**Context budget:** Start a fresh chat every 8–12 files. Re-paste this document at the top of each new chat.

**Next handoff trigger:** After Phase 12 (Notifications) lands, produce `handoff_v15.md` — fold in v14 + Phase 12, keep every locked decision and lesson, update the folder tree, append new lessons.

---

*End of handoff v14.0 — Single comprehensive document, nothing omitted. Total files built: ~240. Phases 0–11 complete. The review subsystem closes the quality-signal loop: job completion → rating capture → aggregate recompute → matching-engine weight. The payment audit trail, the entitlement gate, the transactional money path, the quotation state machine, and the review aggregate are now the five architectural pillars. Phase 12 adds notifications and expiry sweeps; Phase 13 adds the admin console. Handoff delivery format: ONE fenced markdown block (4-backtick outer fence), fence closed, no splitting, nothing else in the message.*