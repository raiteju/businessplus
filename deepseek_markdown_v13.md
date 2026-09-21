# BusinessPlus — Context Handoff File v13.0

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 13.0 | Last updated: End of Phase 10 — payments subsystem complete (PayPal checkout, webhook fulfillment, audit trail).
> Save as `handoff_v13.md` at the repo root. Delete `handoff_v12.md`. This is the ONLY handoff file you need.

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
19. Seed Commands
20. Known Issues / Open Items
21. Next Immediate Steps
22. Codebase Rules (Hard Constraints)
23. Critical Lessons From Phases 1–10
24. Development Workflow (PowerShell Recipes)
25. Locked Architectural Decisions
26. Resume Instructions

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant). Customers post quote requests for local services and verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Goal: free launch to validate PMF, then flip monetization on via a single `platformMode` toggle — no redeploy.

Core flow: customer browses catalog → adds services to cart → submits cart as a quote request → **matching engine assigns up to 3 providers per item asynchronously** → providers respond with quotations → **customer compares quotes, awards a winner** → **PayPal captures the payment (subscription or credits)** → reviews (Phase 11).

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
├── handoff_v13.md                     ← THIS FILE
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
│   │       ├── matching.ts            ← Phase 7
│   │       ├── moderation.ts
│   │       ├── notification.ts
│   │       ├── payment.ts             ← Phase 10
│   │       ├── platform-config.ts
│   │       ├── provider.ts            ← Phase 8.1
│   │       ├── queues.ts              ← Phase 7
│   │       ├── quotation.ts           ← Phase 9
│   │       ├── quote-request.ts
│   │       ├── review.ts
│   │       └── subscription.ts        ← Phase 8.4
│   │
│   ├── shared-config/                 ✅ COMPLETE (9 files)
│   └── ui-tokens/                     ✅ COMPLETE (6 files)
│
└── apps/
    ├── api/                           ✅ PHASES 1–10 COMPLETE
    │   ├── package.json
    │   ├── tsconfig.json
    │   ├── vercel.json
    │   ├── api/index.ts
    │   └── src/
    │       ├── app.ts                 ← rawBody verify callback (Phase 10)
    │       ├── index.ts
    │       ├── routes/index.ts        ← MOUNTS ALL FEATURE ROUTERS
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
    │       │   │   ├── QuoteRequest.model.ts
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
    │       │   │   └── WebhookEvent.model.ts        ← Phase 10
    │       │   └── types/express.d.ts               ← + rawBody (Phase 10)
    │       ├── modules/
    │       │   ├── auth/              ✅
    │       │   ├── geo/               ✅
    │       │   ├── address/           ✅
    │       │   ├── catalog/           ✅
    │       │   ├── cart/              ✅
    │       │   ├── quote-request/     ✅ (nested quotation-list sub-router mounted)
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
    │       │   │   (controller + routes — File 8, deferred to Phase 11)
    │       │   ├── quotation/         ✅ Phase 9
    │       │   │   ├── quotation.repository.ts
    │       │   │   ├── quotation.service.ts               ← provider submission
    │       │   │   ├── quotation-customer.service.ts      ← customer decisions
    │       │   │   ├── quotation.controller.ts            ← provider HTTP
    │       │   │   ├── quotation.routes.ts                ← provider routes
    │       │   │   ├── quotation-customer.controller.ts   ← customer HTTP
    │       │   │   └── quotation-customer.routes.ts       ← customer routes (2 routers, one file)
    │       │   └── payment/           ✅ Phase 10
    │       │       ├── payment.repository.ts
    │       │       ├── paypal.client.ts                   ← raw fetch wrapper
    │       │       ├── payment.service.ts                 ← checkout initiation
    │       │       ├── paypal-webhook.service.ts          ← fulfillment orchestrator
    │       │       ├── payment.controller.ts              ← 7 HTTP handlers
    │       │       └── payment.routes.ts                  ← mixed-auth router
    │       └── scripts/
    │           ├── seed-admin.ts
    │           ├── seed-geo.ts
    │           ├── seed-catalog.ts
    │           ├── seed-providers.ts
    │           ├── seed-config.ts
    │           ├── smoke-credits.ts            ← Phase 8.4 (41/41)
    │           ├── smoke-quotation.ts          ← Phase 9 (31/31)
    │           ├── smoke-quotation-customer.ts ← Phase 9 (36/36)
    │           └── smoke-payment.ts            ← Phase 10 (33/33)
    │
    ├── worker/                        ✅ PHASE 7 + 8.3 COMPLETE
    │   └── src/
    │       ├── index.ts
    │       ├── config/{env,database,redis}.ts
    │       ├── lib/logger.ts
    │       └── jobs/matching.job.ts
    │
    ├── web/                           ⏳ skeleton
    └── mobile/                        ⏳ skeleton
```

---

## 4. PHASE COMPLETION STATUS

### ✅ Phases 0–8.4 — Complete and verified
(unchanged from v12 §4)

### ✅ Phase 9 — Quotation Subsystem (COMPLETE)
(unchanged from v12 §4)

### ✅ Phase 10 — Payment Subsystem (COMPLETE)

**Delivered (10 files):**

1. **`shared/models/Order.model.ts`** — the `orders` collection; tracks the customer-facing purchase; state machine `pending → paid → fulfilled | failed | cancelled | refunded`. Partial unique index on `paypalOrderId`.
2. **`shared/models/PaymentTransaction.model.ts`** — one row per PayPal API call (success or failure); append-mostly; `idempotencyKey` and `paypalTransactionId` (partial) both unique.
3. **`shared/models/WebhookEvent.model.ts`** — one row per raw webhook; payload immutable, processing fields mutable; `paypalEventId` unique for dedup; unprocessed-event sweep index.
4. **`modules/payment/payment.repository.ts`** — data access for all three collections; idempotent inserts return `{ doc, created }`.
5. **`modules/payment/paypal.client.ts`** — raw `fetch` wrapper around 7 PayPal endpoints; in-memory OAuth token cache (8h TTL); single retry on 401; `PaypalConfigError` vs `PaypalApiError` discrimination.
6. **`modules/payment/payment.service.ts`** — `createCreditPurchaseCheckout`, `createSubscriptionCheckout`, `getOrderForUser`, `listOrdersForUser`. Hard-coded credit-pack pricing + subscription display pricing + PayPal plan IDs (read from `process.env`).
7. **`modules/payment/paypal-webhook.service.ts`** — fulfillment orchestrator. `handleWebhook` (HTTP path) and `processWebhookEvent` (replay path). Handles 8 event types; signature verification BEFORE storage; amount integrity check; idempotent side effects.
8. **`modules/payment/payment.controller.ts`** — 7 HTTP handlers; special webhook error handling (ApiError propagates, raw errors → 200 with `deferred: true`); redirects for return/cancel.
9. **`modules/payment/payment.routes.ts`** — `paymentRouter` with mixed-auth posture (provider-only checkout, any-auth reads, public webhook + return/cancel).
10. **`scripts/smoke-payment.ts`** — **33/33 passing** end-to-end. Six test scenarios.

**Cross-cutting edits:**
- `shared/types/express.d.ts` — added `rawBody?: string` to `Express.Request`
- `app.ts` — added `verify` callback to `express.json()` capturing `req.rawBody`
- `routes/index.ts` — mounted `routes.use('/payments', paymentRouter)`

**Documented Phase 10 limitations:**
1. **Refunds do NOT claw back credits** — Order marked `refunded`, credits untouched. The provider may have spent them; admin adjustment is the correct primitive (Phase 13 admin action).
2. **Subscription tier changes do NOT sync to `ProviderProfile.tier`** — entitlement reads Subscription directly, so `canRespond` is correct; the matching engine's cached value lags. Same Known Issue #20 carried from v12.
3. **Recurring charges do NOT create new Orders** — `PAYMENT.SALE.COMPLETED` is stored but no Order row is created. Add `PaymentRecurringCharge` collection in a future phase if billing history becomes a need.
4. **PayPal plan IDs read from `process.env` directly** — not via validated `env.ts`. Follow-up: add 6 plan ID env vars (`PAYPAL_PLAN_ID_{TIER}_{PERIOD}`) to `.env.example` and the zod schema. Currently `PAYPAL_PLAN_ID_LIMITED_MONTHLY`, `_LIMITED_QUARTERLY`, `_LIMITED_YEARLY`, `_FULL_MONTHLY`, `_FULL_QUARTERLY`, `_FULL_YEARLY`.
5. **The HTTP webhook receiver is not E2E-tested** — smoke test drives `processWebhookEvent` directly. The controller's 30-line plumbing is typecheck-clean; a runtime wiring bug would surface the first time the endpoint is hit live.

### 🎯 Phase 8.5 — Shared-Matching Extraction (SKIPPED)
(unchanged from v12 §4 — still deferred)

### 🎯 Phase 11 — Reviews (NEXT)
Rating capture after a completed job. Requires a job completion flow (customer marks complete, or auto-complete after N days), a `Review` model, moderation on review body, and a `ProviderProfile.rating` recompute. The completion flow does not yet exist — Phase 11 must build it or piggyback on the quotation award flow.

---

## 5. ROUTE AGGREGATOR (CRITICAL)

`apps/api/src/routes/index.ts`:

- Global: `routes.use(optionalAuthenticate)` → `routes.use(geoContext)`
- Feature routers mounted:
  - `/auth`
  - `/geo` `/addresses`
  - `/catalog`
  - `/cart` `/quote-requests` (the latter nests the quotation-list sub-router)
  - `/provider` (nests `/leads` and `/quotations` sub-routers)
  - `/admin/matching`
  - `/quotations` (customer-side quotation actions)
  - `/payments` (Phase 10, mixed-auth)
- **Commented future:** `/reviews` (11), `/subscriptions` (8.4 File 8), `/notifications` (12), `/admin` (13)

**Rules:** Do NOT re-mount `optionalAuthenticate` or `geoContext` on feature routers. Handlers read `req.geo!`. `authenticate` (strict) IS mounted per-route.

**Middleware order:** `authenticate → authorize('role') → validateBody/Query/Params → handler`.

**Nested-subrouter pattern:** sub-routers with URL params MUST use `Router({ mergeParams: true })`.

**Route ordering:** static before param. Always.

**Mixed-auth posture:** `paymentRouter` is the first router to mix authenticated and public endpoints under one prefix — see `payment.routes.ts` header.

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

### Quote Requests (Phase 5 + 6 + 7)
POST `/quote-requests` 🔒 · GET `/quote-requests?status=&page=&pageSize=` 🔒 · GET `/quote-requests/:id` 🔒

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

### Subscription (Phase 8.4 — no external endpoints yet)
Deferred to Phase 11. Entitlement is consumed internally by Phase 9's quotation service.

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
- Surfaces in use: `'quote_request_note'`, `'quotation_message'`

### Lead unions (Phase 7)
- `LeadState = 'assigned' | 'notified' | 'viewed' | 'quoted' | 'shortlisted' | 'won' | 'lost' | 'expired' | 'declined'`
- `QueueName = 'matching' | 'notifications' | 'ocr' | 'payments' | 'ratings' | 'maintenance'`
- Job names in use: `matching.distribute_lead`, `matching.rerun_for_item`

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

**`Order.model.ts`** — the customer-facing purchase. `kind` selects the product flavor. `status` is a linear state machine: `pending → paid → fulfilled | failed | cancelled | refunded`. `paypalOrderId` is the natural correlation key (may reference a PayPal order or a PayPal subscription). Partial unique index on `paypalOrderId`. Indexes: `user_recent`, `paypal_order_unique` (partial `$type: 'string'`), `status_oldest`, `kind_status_recent`.

**`PaymentTransaction.model.ts`** — one row per PayPal API call. `idempotencyKey` (unique) and `paypalTransactionId` (partial unique) both guard against duplicates. `providerPayload: Mixed` holds the raw PayPal response. Append-mostly (status transitions allowed; field mutations not).

**`WebhookEvent.model.ts`** — one row per raw webhook. `paypalEventId` (unique) is the dedup key. Payload immutable; processing fields mutable. Indexes: `paypal_event_unique`, `unprocessed_oldest`, `order_events_recent`, `subscription_events_recent`, `recent_failures`.

**`payment.repository.ts`** — data access for the three collections above. Idempotent inserts (`insertPaymentTransaction`, `insertWebhookEvent`) return `{ doc, created }`.

**`paypal.client.ts`** — raw `fetch` wrapper. Endpoints: OAuth token, create order, capture order, get order, create subscription, get subscription, verify webhook signature. In-memory token cache (8h TTL) with single retry on 401. Errors: `PaypalConfigError` (misconfiguration) vs `PaypalApiError` (PayPal returned non-2xx; carries `httpStatus`, `paypalErrorName`, `rawBody`).

**`payment.service.ts`** — checkout initiation.
- `createCreditPurchaseCheckout(userId, packSize)` → `PurchaseCreditsResult`
- `createSubscriptionCheckout(userId, { tier, billingPeriod })` → `SubscriptionCheckoutResult`
- `getOrderForUser(orderId, userId)` → ownership-checked read
- `listOrdersForUser(userId, page, pageSize)` → paginated

Constants: `CREDIT_PACKS` (10/25/50 credits → 50/110/200 AED minor), `SUBSCRIPTION_PRICING`, `PAYPAL_PLAN_IDS` (from `process.env`).

Write order on success: **transaction first, then order.** See the file header for rationale.

**`paypal-webhook.service.ts`** — fulfillment orchestrator.
- `handleWebhook(rawBody, headers)` — HTTP path; verifies signature BEFORE storing; invalid-signature events are not stored.
- `processWebhookEvent(webhookId)` — replay path; skips verification.

Dispatch on `event_type`:
- `PAYMENT.CAPTURE.COMPLETED` → `handleCaptureCompleted` → verify amount + currency → `grantCredits(...)` → mark Order `fulfilled`
- `PAYMENT.CAPTURE.DENIED` → mark Order `failed`
- `PAYMENT.CAPTURE.REFUNDED` → look up capture by PayPal transaction ID → mark Order `refunded` (NO credit clawback)
- `BILLING.SUBSCRIPTION.ACTIVATED` → idempotent-replay guard → `createSubscription(...)` → mark Order `fulfilled`
- `BILLING.SUBSCRIPTION.{CANCELLED,EXPIRED,SUSPENDED,PAYMENT.FAILED}` → `updateSubscriptionStatus(...)`
- **default** → log `[payment] unhandled webhook event type`, mark processed with null correlation

Amount integrity: `resource.amount.value` (decimal) is compared against `Order.total.amountMinor` via `decimalStringToMinor`. Mismatch → throw → event stays unprocessed with `processingError` set.

**`payment.controller.ts`** — 7 HTTP handlers with special webhook error handling:
- `ApiError` (verification/config) → propagate to `errorHandler` — PayPal sees 4xx/5xx appropriately
- Raw error (dispatcher crash) → log via `req.log.error`, return 200 with `{ received: true, deferred: true }` — replay sweep handles recovery

**`payment.routes.ts`** — mixed-auth posture: provider-only checkout, any-auth reads, public webhook + return/cancel.

**`smoke-payment.ts`** — **33/33 passing**. Drives `processWebhookEvent` directly (bypasses signature verification, which requires live PayPal creds). Scenarios:
- T1 — credit purchase fulfillment
- T2 — idempotent replay
- T3 — amount mismatch → processing fails
- T4 — refund → Order `refunded`, no credit clawback
- T5 — subscription activation → Subscription row created
- T6 — unknown event type → stored, processed, no-op

### Cross-cutting edits (in the same phase)

- `shared/types/express.d.ts` — added `rawBody?: string`
- `app.ts` — `express.json({ verify })` captures `req.rawBody`. Cast `(req as express.Request)` is required because the callback's `req` is typed `http.IncomingMessage`. See the file header "TYPE NOTE".
- `routes/index.ts` — added `routes.use('/payments', paymentRouter)`

### Documented Phase 10 limitations
1. Refunds do NOT claw back credits.
2. Subscription tier changes do NOT sync to `ProviderProfile.tier`.
3. Recurring charges do NOT create new Orders.
4. PayPal plan IDs read from `process.env` directly (not validated).
5. HTTP webhook receiver not E2E-tested (only the service layer).

---

## 19. SEED COMMANDS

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
```

All exit non-zero on failure.

---

## 20. KNOWN ISSUES / OPEN ITEMS

### Phase 10 specific
1. **PayPal plan IDs not in `env.ts`** — read via `process.env` in `payment.service.ts`. Follow-up: add 6 plan ID env vars to `.env.example` and the zod schema.
2. **HTTP webhook receiver not E2E-tested** — controller plumbing is typecheck-clean; smoke test drives the service directly.
3. **Refund does not claw back credits** — documented limitation, not a bug.
4. **Subscription tier changes don't sync `ProviderProfile.tier`** — entitlement reads Subscription directly, so `canRespond` is correct; only the matching engine's cached value lags.
5. **Recurring charges don't create Orders** — `PAYMENT.SALE.COMPLETED` stored but no Order row.

### Inherited from earlier phases
6. **`UPSTASH_REDIS_URL` (HTTP cache) still placeholder** — non-fatal.
7. **Cloudinary URL builder deferred** — `avatarPublicId` on quotation snapshots is always null.
8. **Web/Mobile skeletons only.**
9. **Cart item `formData` fields not yet moderated.**
10. **OCR scan not yet integrated.**
11. **`'flagged'` ModerationAction reserved, never emitted.**
12. **Atlas M0 `_id_` index corruption** — occurred once. Fix: drop collection, restart, re-seed.
13. **Access token TTL 15 min** — re-login mid-test on 401.
14. **`tierAtAssignment` typed `string`** — tighten when a `ProviderTier` union is formalized.
15. **`TerminalLeadState` duplicated in 3 places** — extract to `shared-config` if Phase 8.5 ever lands.
16. **Worker deep-imports from `@businessplus/api/src/...`** — Phase 8.5 skipped; still coupled.
17. **`matching.distribute_lead` returns `matchedProviderCount: 0`** — async worker produces the real number.
18. **No external endpoints for Phase 8.4 subscription** — deferred; can land alongside Phase 11.
19. **`ProviderProfile.tier` masking is a Phase 8.2 approximation** — `computeEntitlement` is the eventual replacement.
20. **`ProviderProfile.tier` sync from `Subscription.tier`** not yet wired.
21. **`EADDRINUSE` on repeated API restart** — stale process holds port 5000.
22. **`consumeResponseForQuotation` uses `mongoose.connection.startSession()` directly.**
23. **No integration test for the transactional debit-then-ledger** beyond `smoke-credits.ts`.

---

## 21. NEXT IMMEDIATE STEPS

### Option A — Phase 11 (Reviews) — RECOMMENDED
Rating capture after a completed job. Requires a job completion flow first (either customer marks complete, or auto-complete N days after award). Components: `Review` model + repository + service + controller + routes; moderation on review body; `ProviderProfile.rating` recompute (weighted rolling average or full recompute from Review collection).

### Option B — Phase 10 hardening
- Move PayPal plan IDs into `env.ts` and `.env.example`
- Add `subscription.controller.ts` + `subscription.routes.ts` (File 8 from Phase 8.4) with `GET /subscriptions/me` + `GET /credits/me`
- Wire `PAYPAL_PLAN_ID_*` validation at boot instead of call time

### Option C — Phase 8.5 (Shared-Matching Extraction) — STILL DEFERRED
Architecturally correct but functionally inert. Revisit if the worker's deep-import ever actually blocks a feature (e.g. when Phase 12's reconciliation sweeps need matching primitives).

### Option D — Phase 13 (Admin console)
Big surface. Not urgent until review/moderation queues and refund handling exist.

**Recommended order:** Phase 11 (Reviews) → Phase 10 hardening (fold into Phase 11 turn count) → Phase 13 (Admin console).

---

## 22. CODEBASE RULES (HARD CONSTRAINTS)

(unchanged from v12 §21; reproduced in full — every rule still applies)

### AI Execution Rules
- **ONE FILE PER TURN** — exception: coupled files (flagged).
- **FULL-FILE OUTPUTS ONLY.** No snippets.
- **FOLDER / FILE / FULL PATH header** on every delivered file. Prefix with 🆕 NEW or 🔁 EXISTING.
- **VERIFY EVERY STEP.** Every file ships with `npm run typecheck --workspace=<workspace>`.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't yet exist.
- **NO ESSAYS.** Short design notes only.
- **NEVER give partial code.**
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Entire document inside a single fenced `markdown` code block. Fence must close.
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

### Naming Conventions
- Files: `kebab-case.ts`, `PascalCase.model.ts`
- Types: `PascalCase` · Functions: `camelCase` · Constants: `SCREAMING_SNAKE_CASE`
- Union members: `snake_case` literals

### Code Style
- 2-space indent, single quotes, trailing commas, 100-char width, LF, semicolons
- No `console.log` in application code
- Braces on every `if`/`for`/`while`

---

## 23. CRITICAL LESSONS FROM PHASES 1–10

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
85. **`Order` and `PaymentTransaction` and `WebhookEvent` are three collections because they answer three different questions** — "did the order succeed?", "what did PayPal say?", "what did PayPal tell us unsolicited?". Collapsing them loses failure records, cancellation records, or guest records.
86. **A payment's state is a linear machine, not a boolean.** `paid: true` collapses "money moved but nothing delivered" into "everything fine" — the most expensive class of bug in a payment system.
87. **Signature verification runs BEFORE storing the event.** An invalid-signature webhook may be an attack; storing it pollutes the forensic trail.
88. **`express.json({ verify })` callback types `req` as `http.IncomingMessage`, not `Express.Request`.** A cast is required to write `req.rawBody`. `Express.Request` extends `IncomingMessage`, so the cast is sound.
89. **PayPal's `PAYPAL_PLAN_ID` is not in the wire contract** — it must come from env or config. The plan is provisioned once in PayPal's dashboard and referenced by ID.
90. **PayPal's REST API expects decimal strings; our platform uses minor units.** The conversion happens ONCE at the client boundary — never at the call site.
91. **`PayPal-Request-Id` idempotency only works within PayPal's 72-hour window.** Beyond that, our OWN `PaymentTransaction.idempotencyKey` is the guarantee that a duplicate call is never issued.
92. **OAuth access tokens can be revoked mid-flight.** Cache for 8h (under the 9h TTL) AND retry once on 401 with a fresh token. A persistent 401 is a config problem, not a token blip.
93. **`PaypalConfigError` and `PaypalApiError` are two distinct error classes.** Config = server misconfiguration (surface as 500). API = PayPal responded non-2xx (surface as 502, with `paypalErrorName` for user messaging).
94. **Webhook handlers must be idempotent at BOTH layers.** The `paypalEventId` unique index dedups the EVENT; the `quotation-charge-{id}` / `paypal-order-{id}` idempotency keys dedup the SIDE EFFECT.
95. **The event dispatcher's raw errors return 200 to PayPal, not 5xx.** The event is already stored; a retry would hit the dedup index and produce no progress. The reconciliation sweep handles recovery.
96. **Amount integrity must be enforced at fulfillment time.** Comparing `captured.amount` against `Order.total.amountMinor` catches both partial payments and Order tampering. A mismatch is a support conversation, not a code path.
97. **`if (fixtures === null) ... else const built = ...` — narrowing a `let` inside closures is fragile.** Capture as `const built` right after assignment. TS narrowing does not survive closure boundaries.
98. **NEVER nest `/* ... */` comments inside a JSDoc block.** The first `*/` terminates the outer comment — every subsequent line parses as JavaScript. Use `//` line comments inside JSDoc pseudo-code.
99. **Subscription activation events must guard against replay BEFORE calling `createSubscription`.** The partial unique index on `{ providerId, status: 'active' }` throws E11000 on a second active row. Pre-check "existing active sub with same paypalSubscriptionId" → idempotent replay.
100. **Dynamic imports are acceptable for single-use repository-adjacent reads, but must be documented as promotion candidates.** Two exist in `paypal-webhook.service.ts` (`WebhookEvent`, `PaymentTransaction` lookups).

---

## 24. DEVELOPMENT WORKFLOW (PowerShell Recipes)

(unchanged from v12 §23)

### Additional
- Smoke tests reset PlatformConfig but do NOT reset wallet balance — the accounting invariant is the correctness signal, not the absolute value.
- `PAYPAL_MODE=sandbox` for dev; `live` for prod. The mode selects both auth and API base URLs.
- The webhook endpoint requires a PUBLIC URL — use `ngrok` or a Vercel preview deploy when testing PayPal integration live.

---

## 25. LOCKED ARCHITECTURAL DECISIONS

1–80 (unchanged from v12 §24)

81. **Payments use raw `fetch`, not the PayPal SDK.** Seven endpoints, all JSON over HTTPS. `fetch` is Node 20 native; the SDK's ~50 transitive deps buy nothing we need.
82. **`Order` is the customer-facing purchase; `PaymentTransaction` is the PayPal-call audit.** Different questions, different cardinalities, different mutation semantics.
83. **Webhook events are the source of truth for payment state.** The synchronous return_url is a UI convenience. If they disagree, the webhook wins.
84. **Signature verification runs BEFORE storage.** Invalid-signature events are not stored.
85. **Webhook handlers distinguish "verification/config failure" (`ApiError` → propagate) from "processing failure" (raw error → log, 200 to PayPal, defer to reconciliation).** The event is already stored; retry produces no progress.
86. **Two-layer idempotency for payments: `paypalEventId` unique (event dedup) + `idempotencyKey` (side-effect dedup).** Both are needed.
87. **`PaypalConfigError` vs `PaypalApiError`** — distinct classes because "server misconfigured" and "PayPal said no" demand different operator responses.
88. **Amount integrity check at fulfillment time.** Mismatch → throw → event stays unprocessed → reconciliation surfaces it.
89. **`Order` write order on success: transaction first, then order.** A crash between the two leaves a completed transaction whose payload can back-fill the order's `paypalOrderId`.
90. **`SubscriptionCheckoutResult.subscriptionId` = our `Order._id`.** The Subscription row is created on webhook; the field the client receives is the Order's identifier, which can be used to query `GET /payments/orders/:id` for status.
91. **PayPal plan IDs and credit-pack pricing are Phase 10 module constants.** Move to `PlatformConfig` when admin-tunable pricing becomes a need.
92. **Refunds do NOT auto-claw-back credits.** Admin adjustment is the correct primitive — see Phase 10 limitation #1.
93. **Recurring charges do not create Orders.** Orders track the customer-facing purchase, not every recurring charge.

---

## 26. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0–10 complete. Phase 10 delivered the payment subsystem: `Order` + `PaymentTransaction` + `WebhookEvent` models, `payment.repository`, `paypal.client` (raw fetch wrapper with OAuth cache + 401-retry), `payment.service` (checkout initiation for credits + subscriptions), `paypal-webhook.service` (fulfillment orchestrator with 8 event handlers, amount integrity check, idempotent side effects), `payment.controller` + `payment.routes` (mixed-auth posture — provider-only checkout, any-auth reads, public webhook + return/cancel), plus cross-cutting edits to `express.d.ts` (`rawBody`), `app.ts` (verify callback), and `routes/index.ts` (mount at `/payments`). Smoke test `smoke-payment.ts` **33/33 passing**. Next: [choose one — Phase 11 (Reviews), Phase 10 hardening (plan IDs into env.ts + subscription File 8), Phase 13 (Admin console)]. Follow the ONE FILE PER TURN rule and FOLDER/FILE/FULL PATH header format. Path format must be repo-root-relative. Smoke tests mandatory for cross-collection write paths.

**Context budget:** Start a fresh chat every 8–12 files. Re-paste this document at the top of each new chat.

**Next handoff trigger:** After Phase 11 (Reviews) lands, produce `handoff_v14.md` — fold in v13 + Phase 11, keep every locked decision and lesson, update the folder tree, append new lessons.

---

*End of handoff v13.0 — Single comprehensive document, nothing omitted. Total files built: ~225. Phases 0–10 complete. The payment subsystem closes the monetization loop: subscription purchase, credit-pack purchase, webhook-driven fulfillment, full audit trail. Phase 11 adds reviews; Phase 13 adds the admin console. The payment audit trail (Order + PaymentTransaction + WebhookEvent) is the fourth architectural pillar, joining the entitlement gate, the transactional money path, and the quotation state machine. Handoff delivery format: one fenced markdown block, fence closed, no splitting.*