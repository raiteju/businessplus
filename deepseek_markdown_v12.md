# BusinessPlus — Context Handoff File v12.0

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 12.0 | Last updated: End of Phase 9 — quotations subsystem complete on both provider and customer sides (models + services + controllers + routes + E2E smoke tests).
> Save as `handoff_v12.md` at the repo root. Delete `handoff_v11.md`. This is the ONLY handoff file you need.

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
18. Seed Commands
19. Known Issues / Open Items
20. Next Immediate Steps
21. Codebase Rules (Hard Constraints)
22. Critical Lessons From Phases 1–9
23. Development Workflow (PowerShell Recipes)
24. Locked Architectural Decisions
25. Resume Instructions

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant). Customers post quote requests for local services and verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Goal: free launch to validate PMF, then flip monetization on via a single `platformMode` toggle — no redeploy.

Core flow: customer browses catalog → adds services to cart → submits cart as a quote request → **matching engine assigns up to 3 providers per item asynchronously** → providers respond with quotations → **customer compares quotes, awards a winner** → reviews (Phase 11).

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
- Payments: PayPal Business SDK — Phase 10

### GeoIP
- Vercel native headers — fallback chain: query param → `X-City-Id` header → user default address → IP city → IP country → `PlatformConfig.defaultCitySlug`

---

## 3. FOLDER STRUCTURE (Verified On Disk)

```
businessplus/
├── package.json / package-lock.json / tsconfig.base.json
├── .gitignore / .prettierrc / eslint.config.mjs / .editorconfig / .env / .env.example
├── handoff_v12.md                     ← THIS FILE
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
│   │       ├── payment.ts
│   │       ├── platform-config.ts     ← PlatformConfig, PlatformMode, MatchingWeights
│   │       ├── provider.ts            ← Phase 8.1
│   │       ├── queues.ts              ← Phase 7
│   │       ├── quotation.ts           ← Phase 9 (COMPLETE — was stub in v11)
│   │       ├── quote-request.ts
│   │       ├── review.ts
│   │       └── subscription.ts        ← Subscription, CreditWallet, CreditLedger, Entitlement
│   │
│   ├── shared-config/                 ✅ COMPLETE (9 files)
│   │   └── src/                       — "type": "module" + "exports" map
│   │       ├── pagination.ts
│   │       ├── constants.ts
│   │       ├── moderation-patterns.ts
│   │       ├── matching-weights.ts
│   │       └── ...
│   │
│   └── ui-tokens/                     ✅ COMPLETE (6 files)
│
└── apps/
    ├── api/                           ✅ PHASES 1–9 COMPLETE
    │   ├── package.json               ← seed:config, seed:providers scripts
    │   ├── tsconfig.json
    │   ├── vercel.json
    │   ├── api/index.ts
    │   └── src/
    │       ├── app.ts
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
    │       │   │   └── Quotation.model.ts           ← Phase 9
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── auth/              ✅
    │       │   ├── geo/               ✅
    │       │   ├── address/           ✅
    │       │   ├── catalog/           ✅
    │       │   ├── cart/              ✅
    │       │   ├── quote-request/     ✅ (nested quotation-list sub-router mounted)
    │       │   ├── matching/          ✅ Phase 7 + 8.2 + Phase 9 fix
    │       │   │   ├── matching.repository.ts
    │       │   │   ├── matching.service.ts          ← applyStateTransition now plumbs quotationId
    │       │   │   ├── matching.controller.ts
    │       │   │   └── matching.routes.ts
    │       │   ├── provider/          ✅ Phase 8.1
    │       │   ├── admin/             ✅ Phase 8.3
    │       │   │   ├── matching.admin.service.ts
    │       │   │   ├── matching.admin.controller.ts
    │       │   │   └── matching.admin.routes.ts
    │       │   ├── subscription/      ✅ Phase 8.4 CORE
    │       │   │   ├── subscription.repository.ts
    │       │   │   ├── entitlement.service.ts
    │       │   │   └── subscription.service.ts
    │       │   │   (controller + routes — File 8, deferred to Phase 10)
    │       │   └── quotation/         ✅ Phase 9
    │       │       ├── quotation.repository.ts
    │       │       ├── quotation.service.ts               ← provider submission
    │       │       ├── quotation-customer.service.ts      ← customer decisions
    │       │       ├── quotation.controller.ts            ← provider HTTP
    │       │       ├── quotation.routes.ts                ← provider routes
    │       │       ├── quotation-customer.controller.ts   ← customer HTTP
    │       │       └── quotation-customer.routes.ts       ← customer routes (2 routers, one file)
    │       └── scripts/
    │           ├── seed-admin.ts        ← migrateStaleIndexes()
    │           ├── seed-geo.ts
    │           ├── seed-catalog.ts
    │           ├── seed-providers.ts    ← Phase 8.1
    │           ├── seed-config.ts       ← Phase 8.4 (singleton)
    │           ├── smoke-credits.ts     ← Phase 8.4 (41/41)
    │           ├── smoke-quotation.ts   ← Phase 9 (31/31)
    │           └── smoke-quotation-customer.ts ← Phase 9 (36/36)
    │
    ├── worker/                        ✅ PHASE 7 + 8.3 COMPLETE
    │   ├── package.json               ← @businessplus/api dep
    │   ├── tsconfig.json              ← types: ["node"]
    │   └── src/
    │       ├── index.ts               ← BullMQ Worker + graceful shutdown
    │       ├── config/{env,database,redis}.ts
    │       ├── lib/logger.ts
    │       └── jobs/matching.job.ts   ← handleDistributeLead + handleRerunForItem
    │
    ├── web/                           ⏳ skeleton
    └── mobile/                        ⏳ skeleton
```

---

## 4. PHASE COMPLETION STATUS

### ✅ Phases 0–8.4 — Complete and verified
- **Phase 0** — Repository skeleton, tooling, shared contracts
- **Phase 1** — Backend core runtime (Express on Vercel Functions)
- **Phase 2** — Auth, identity, roles (9 endpoints, JWT rotation + reuse detection)
- **Phase 3** — Geo routing + address book
- **Phase 4** — Catalog (categories, services, banners)
- **Phase 5** — Quote cart + quote request submission
- **Phase 6** — Anti-bypass moderation (23 rules, ModerationLog, verified live)
- **Phase 7** — Matching engine + BullMQ worker (verified end-to-end)
- **Phase 8.1** — Provider onboarding (`ProviderProfile`, auto-stub on register, 6-provider seed)
- **Phase 8.2** — Provider lead read endpoints (list/detail/decline, tier masking verified)
- **Phase 8.3** — Admin matching rerun (endpoint + worker handler, verified end-to-end)
- **Phase 8.4** — Subscription + Credit Subsystem (core complete; `smoke-credits.ts` **41/41**)

### ✅ Phase 9 — Quotation Subsystem (COMPLETE)

**Delivered (13 files across the phase):**

**Wire contract:**
- `packages/shared-types/src/quotation.ts` — full contract (`Quotation`, `QuotationStatus`, `QuotationProviderSnapshot`, `QuotationProviderRow`, `QuotationCustomerRow`, `CreateQuotationInput`, `UpdateQuotationInput`, `AcceptQuotationInput`, `RejectQuotationInput`, `WithdrawQuotationInput`)

**Model:**
- `apps/api/src/shared/models/Quotation.model.ts` — the `quotations` collection; partial unique index on in-flight `(qr, item, provider)` triples; provider snapshot subdoc; five query indexes

**Provider-side (submission):**
- `quotation.repository.ts` — CRUD + `rejectInFlightSiblingsOfItem` (bulk sibling close for customer accept)
- `quotation.service.ts` — `createQuotation` orchestration: validate → moderate → insert → back-fill log → `consumeResponseForQuotation` (the Phase 8.4 money path, first real consumer) → bump QR counters → fire `notified|viewed → quoted` transition → return wire view
- `quotation.controller.ts` + `quotation.routes.ts` — `POST/GET /provider/quotations`, `GET /provider/quotations/:id`

**Customer-side (decisions):**
- `quotation-customer.service.ts` — `listQuotationsForItem`, `viewQuotation`, `toggleBestValue`, `rejectQuotation`, `acceptQuotation` (cascade across 4 collections with ordered writes + idempotent fast-path + per-step recovery)
- `quotation-customer.controller.ts` — 5 HTTP handlers
- `quotation-customer.routes.ts` — two routers: `quotationCustomerRouter` (flat actions at `/quotations/*`) and `quotationItemListRouter` (nested list at `/quote-requests/:qrId/items/:itemId/quotations`, `mergeParams: true`)

**Cross-cutting fix discovered during Phase 9:**
- `matching.service.ts applyStateTransition` now plumbs `metadata.quotationId` (a valid ObjectId string) into `LeadAssignment.quotationId` in the same atomic write as `state`. Signature unchanged; behavior additive. Required for the provider-side idempotent retry path.

**Route mounts (2 files edited):**
- `apps/api/src/routes/index.ts` — added `routes.use('/quotations', quotationCustomerRouter)`
- `apps/api/src/modules/provider/provider.routes.ts` — added `providerRouter.use('/quotations', quotationProviderRouter)`
- `apps/api/src/modules/quote-request/quote-request.routes.ts` — added `quoteRequestRouter.use('/:qrId/items/:itemId/quotations', quotationItemListRouter)`

**E2E verification:**
- `apps/api/src/scripts/smoke-quotation.ts` — **31/31 passing** (provider-side submission flow)
- `apps/api/src/scripts/smoke-quotation-customer.ts` — **36/36 passing** (customer-side decision flow)

**Known Phase 9 limitations (documented, not bugs):**
- Rejected-bid assignments stay at `quoted` (no `quoted → rejected` LeadState edge). The lead outlives the bid.
- No DB transaction on the accept cascade. Ordered writes + idempotent fast-path is the recovery model.
- `reason` on reject is accepted but not persisted (no `rejectReason` field on the model).
- Withdraw endpoint not shipped — the state machine has no `quoted → viewed` back-edge, so a withdrawn bid cannot be re-submitted.
- Quotation currency uses `PlatformConfig.defaultCurrency` (not per-city). Wrong for non-default-currency cities.

### 🎯 Phase 8.5 — Shared-Matching Extraction (SKIPPED)

Deliberately skipped. The refactor is architecturally correct but functionally inert — it would risk breaking the verified Phase 7–9 integration for no behavioral gain. May be revisited if the worker's deep-import ever becomes a real problem (e.g. when Phase 10 lands payment logic the worker needs).

### 🎯 Phase 10 — Payments (NEXT)

PayPal Business SDK. Likely candidates:
- `POST /subscriptions/checkout` — PayPal subscription create (Phase 8.4 File 8 was deferred for this)
- `POST /credits/purchase` — PayPal order for credit bundles
- PayPal webhook handler — activates subscription, grants credits
- Uses `grantCredits(providerId, amount, 'purchase', 'paypal-order-{orderId}', 'paypal_order', orderId)` and `createSubscription` from Phase 8.4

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
- **Commented future:** `/reviews` (11), `/subscriptions` (8.4 File 8 → Phase 10), `/payments` (10), `/notifications` (12), `/admin` (13)

**Rules:** Do NOT re-mount `optionalAuthenticate` or `geoContext` on feature routers. Handlers read `req.geo!`. `authenticate` (strict) IS mounted per-route.

**Middleware order:** `authenticate → authorize('role') → validateBody/Query/Params → handler`.

**Nested-subrouter pattern:** `providerRouter.use('/leads', matchingLeadRouter)`, `providerRouter.use('/quotations', quotationProviderRouter)`, `quoteRequestRouter.use('/:qrId/items/:itemId/quotations', quotationItemListRouter)`. Sub-routers with URL params MUST use `Router({ mergeParams: true })`.

**Route ordering:** static before param. Always.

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

### Subscription (Phase 8.4 — no external endpoints yet)
Deferred to Phase 10 (PayPal integration gates real checkout flows). Entitlement is consumed internally by Phase 9's quotation service.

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

### QuoteRequest status unions
- `QuoteRequestStatus = 'active' | 'in_review' | 'awarded' | 'completed' | 'cancelled' | 'expired'`
- `QuoteRequestItemStatus = 'pending' | 'quotations_received' | 'awarded' | 'completed' | 'cancelled'`
- `QuoteRequestWarningCode = 'schema_outdated' | 'field_missing' | 'moderation_redacted' | 'attachment_rejected'`

### Moderation unions (Phase 6)
- `ModerationFindingType` — 8 values
- `ModerationSeverity = 'low' | 'medium' | 'high'`
- `ModerationAction = 'allowed' | 'redacted' | 'rejected' | 'flagged'`
- `ModerationSurface` — 9 values (includes `'quotation_message'`)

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
- **In-flight subset** (used for uniqueness + bulk ops + acceptance): `'submitted' | 'viewed' | 'shortlisted'`
- `QuotationProviderSnapshot` — denormalized provider data at submission time
- `CreateQuotationInput` — no `currency` field; service derives from PlatformConfig
- `UpdateQuotationInput`, `AcceptQuotationInput` (`Record<string, never>`), `RejectQuotationInput`, `WithdrawQuotationInput`

### Subscription service outcome types (internal, not on wire)
- `ConsumeResponseOutcome = { kind: 'full_tier' | 'quota_consumed' | 'credit_consumed' | 'idempotent_replay' }`
- `GrantCreditsResult = { kind: 'granted' | 'idempotent_replay' }`

### Service outcome types (Phase 9, internal)
- `AcceptQuotationResult = { quotation: Quotation; siblingsRejected: number }`

---

## 8. ENVIRONMENT VARIABLES

`.env` at repo root. Loaded by `apps/api` and `apps/worker` via `--env-file=../../.env`.

### Required (API + Worker)
`NODE_ENV`, `MONGODB_URI`, `MONGODB_DB_NAME`

### API-only required
`PORT`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL`

### Phase 7 — Queue (LIVE)
- **`WORKER_REDIS_URL`** — real Upstash ioredis URL:
  ```
  rediss://default:<password>@daring-snipe-43962.upstash.io:6379
  ```
  - Region: Belgium (`europe-west1`), GCP, Free tier
  - **TCP URL only** — HTTP REST URL does NOT work for BullMQ

### Worker-only optional (with defaults)
- `LOG_LEVEL` — default `info`
- `WORKER_CONCURRENCY` — int `[1, 50]`, default `1`
- `WORKER_VERBOSE_JOB_LOGS` — `'true' | 'false'`, default `'false'`

### API-only optional (graceful degradation, placeholder)
- `UPSTASH_REDIS_URL` + `UPSTASH_REDIS_TOKEN` — **still placeholder `your-db.upstash.io`**
  - Cache calls log `[geo] cache read/write failed` — non-fatal
  - Fix: swap in real REST URL from Upstash "Redis Connect → REST" tab

### Seed
- `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME`

### API-only optional (Google / Cloudinary / OCR)
- `GOOGLE_CLIENT_ID`, `CLOUDINARY_*`, `ENABLE_OCR_SCAN`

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

**Eligible for Dubai deep-cleaning:** 3 of 6 (providers 1, 2, 3).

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
- Provider wallet for `provider1@test.local` — balance drifts with each smoke run; **accounting invariant always holds** (`balance === totalPurchased - totalConsumed`). To reset: drop the `credit_*` collections and re-seed.

### Reference Number Format
`REF-JB` + 5-digit zero-padded seq

---

## 10. PHASE 5 SMOKE TEST PLAYBOOK

Terminal 1: `npm run dev --workspace=@businessplus/api`. Terminal 2: PowerShell.

```
# Free port 5000
Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }

# Login
$login = Invoke-RestMethod "http://localhost:5000/api/v1/auth/login" -Method POST -ContentType "application/json" -Body '{"email":"customer@test.local","password":"password123"}'
$tok = "Bearer $($login.data.tokens.accessToken)"

# Fetch address
$addr = Invoke-RestMethod "http://localhost:5000/api/v1/addresses" -Headers @{Authorization=$tok}
$addrId = $addr.data.addresses[0].id

# Cart add
Invoke-RestMethod "http://localhost:5000/api/v1/cart/items" -Method POST -ContentType "application/json" -Headers @{Authorization=$tok} -Body '{"serviceId":"6aaaef3a28f2c7fb254dc26e","formData":{"serviceType":"deep_clean","residenceType":"2_bedroom","whenNeeded":"within_week","details":"Test note"}}'

# Submit
Invoke-RestMethod "http://localhost:5000/api/v1/quote-requests" -Method POST -ContentType "application/json" -Headers @{Authorization=$tok} -Body (@{addressId=$addrId;customerNote="Test note"}|ConvertTo-Json)
```

**Negative tests:** empty cart → 422 `CART_EMPTY` · foreign address → 404 · cross-city → 422 `ADDRESS_CITY_MISMATCH`

---

## 11. PHASE 6 MODERATION PIPELINE

### Architecture
Service-layer library in `shared/moderation/moderate.ts`. Public functions:

1. `moderateText(text, surface)` → `ModerationResult` (pure scan)
2. `moderateTextAndLog(text, surface, { userId })` → `{ result: ModerationResult, logId: string }` (scan + write `ModerationLog`)
3. `backfillModerationEntity(logId, entityType, entityId)` → `boolean` (link log after entity insert)

**IMPORTANT SHAPE NOTE (Phase 9):** `ModerationLogResult.result` is NESTED. Access `result.action`, `result.sanitized`, `result.findings`, `result.maxSeverity` — NOT `result.sanitized` directly on the outer object.

### Detection algorithm
Normalize → run patterns against raw + normalized → dedupe → redact end-to-start → action (`allowed` / `redacted` / `rejected`; rejected at 3+ high-severity findings).

### Rules inventory (23 rules)
`contact.{email,phone,url}`, `contact.social.*` (7), `contact.messaging.*` (6), `contact.obfuscation.*` (3), `payment.{off_platform,named_processor}`, `sensitive.{credit_card,national_id}`.

### Surfaces in use
`'quote_request_note'`, `'quotation_message'`. Others reserved.

### Deferred
Cart item `formData` text/textarea fields not yet moderated.

---

## 12. PHASE 7 MATCHING ENGINE & WORKER

### Flow
Customer submits cart → `submitCartAsQuoteRequest` persists QR → Step 9 `enqueue('matching.distribute_lead', ...)` (non-fatal) → worker picks up job → loads QR + City → `runMatchingForQuoteRequest` iterates items → `findCandidates` ($geoNear) → `isEligible` filter → score → top-3 → `insertAssignments`

### Scoring formula
```
score = w.proximity     * proximityScore      // linear falloff from job to city radius
      + w.rating        * ratingScore         // unrated → 0.5; below MINIMUM → excluded
      + w.experience    * experienceScore     // log1p(jobs) / log1p(500); halved if <5 jobs
      + w.freshness     * freshnessScore      // 30-day linear decay from lastLeadAt
      - w.activePenalty * activeLeadLoad      // linear to 1.0 at 3 active leads
```

**Weights:** `proximity: 0.40, rating: 0.25, experience: 0.15, freshness: 0.10, activePenalty: 0.10`

**Tunables:** `EXPERIENCE_CAP=500`, `ACTIVE_LEAD_SATURATION=3`, `FRESHNESS_WINDOW_DAYS=30`, `MINIMUM_ACCEPTABLE_RATING=3.0`, `NEW_PROVIDER_JOB_THRESHOLD=5`, `MATCH_TARGET_SIZE=3`

**Tie-breaking:** score desc → distance asc → providerId asc. Epsilon `1e-9`.

### Candidate discovery — `findCandidates`
Single `$geoNear` aggregation:
- Filter: `{ cityId, status: 'active', services: serviceId, userId: { $nin: excludeProviderIds } }`
- `distanceField: 'distanceMeters'`, `maxDistance: cityRadiusMeters`, `key: 'location'`

### State machine — `VALID_TRANSITIONS`
```
assigned    → notified | expired | declined
notified    → viewed   | expired | declined
viewed      → quoted   | expired | declined
quoted      → shortlisted | won | lost | expired
shortlisted → won | lost | expired
won | lost | expired | declined → []  (terminal)
```

`applyStateTransition(id, toState, actor, metadata, deps)`: read → validate → stamp timestamps → update assignment → append `LeadEvent` (update-first, event-second).

**PHASE 9 FIX — `quotationId` plumbing:** `applyStateTransition` recognizes `metadata.quotationId` when it's a valid ObjectId string and writes it to `LeadAssignment.quotationId` in the SAME atomic update as `state`. This makes the provider-side idempotent retry work. Backward compatible — callers without `metadata.quotationId` (decline, implicit-view, expiry sweep) are byte-identical to pre-fix behavior.

### Producer — `bullmq-producer.ts`
ioredis TCP; cached Queue instances on `globalThis`; typed `enqueue(name, payload, options)`; `defaultJobOptions` with 3 retries, exponential backoff, retention policies.

### Worker bootstrap — `index.ts`
**Startup order:** env → logger → Mongo → Redis → Workers → signal handlers
**Shutdown order:** `Worker.close()` (races 25s timeout) → `closeRedis()` → `disconnectDatabase()` → `process.exit`

### Deep-import coupling (still flagged, extraction skipped)
Worker imports from `@businessplus/api/src/...`. Extraction to `packages/shared-matching/` was scheduled for Phase 8.5 but deliberately SKIPPED — the refactor is architecture-correct but functionally inert, and would risk breaking the verified Phase 7–9 integration. Revisit if the coupling ever actually blocks a feature.

---

## 13. PHASE 8.1 PROVIDER ONBOARDING

- **`ProviderProfile` model** — 1:1 with `User` (role `provider`), unique on `userId`
- **Repository, service, controller, routes** — CRUD + PATCH semantics + self-scoped endpoints
- **Auth integration** — `register(input, city)` auto-creates a stub profile for `role: 'provider'`. On failure, rolls back the User (hard delete) and throws 500.
- **`seed-providers.ts`** — 6 test providers with deliberate variation
- **`migrateStaleIndexes()`** — self-healing migration in `seed-admin.ts` for the `google_id_unique` sparse → partialFilter fix

---

## 14. PHASE 8.2 PROVIDER LEAD ENDPOINTS

- **`matching.service.ts`** — `listProviderLeads`, `getProviderLeadDetail`, `declineLeadAsProvider`, tier masking helpers, `FALLBACK_DEPS`
- **`matching.controller.ts`** — three handlers + Zod schemas
- **`matching.routes.ts`** — `matchingLeadRouter` mounted at `/leads` from `provider.routes.ts`

### Tier masking (Phase 8.2 approximation)
- `full` — all fields visible
- `limited` — street-level address nulled; formData and note visible
- `inactive` — street-level nulled, formData empty, note hidden

Source: `ProviderProfile.tier`. Phase 8.4's `computeEntitlement` is the eventual replacement.

### Ownership discipline
Foreign assignment yields 404, not 403.

---

## 15. PHASE 8.3 ADMIN MATCHING RERUN

- **`admin/matching.admin.service.ts`** — `requestMatchingRerun` with verification + nonce idempotency
- **`admin/matching.admin.controller.ts`** — one handler
- **`admin/matching.admin.routes.ts`** — router at `/admin/matching`
- **`worker/jobs/matching.job.ts`** — added `handleRerunForItem`
- **`worker/index.ts`** — added `case 'matching.rerun_for_item'`

### Verified idempotency
Rerun on a fully-matched item: `candidateCount: 1, assignedCount: 0, shortfall: true` — correct refusal to double-assign.

---

## 16. PHASE 8.4 SUBSCRIPTION + CREDIT SUBSYSTEM

### Files delivered
- `Subscription.model.ts` — one-active-per-provider via partial unique index
- `CreditWallet.model.ts` — atomic `$inc`-only; `min: 0` schema backstop
- `CreditLedger.model.ts` — append-only; unique `idempotencyKey`
- `subscription.repository.ts` — all writes accept optional `ClientSession`
- `PlatformConfig.model.ts` — singleton (`_id: 'singleton'`), no custom indexes
- `seed-config.ts` — idempotent singleton creation
- `entitlement.service.ts` — composes PlatformConfig + ProviderProfile + Subscription + Wallet → `Entitlement`
- `subscription.service.ts` — transactional debit-then-ledger + credit grants

### Entitlement decision tree (Fix A — Locked Decision #72)
1. Maintenance mode → `canRespond: false`, `canViewLeads: false`
2. `isQuoteRequestFree` OR `isTierBypassed(config)` → everyone is `full`, `canRespond: true`
3. Active subscription exists:
   - `full` → `canRespond: true`
   - `limited` with quota → `canRespond: true`, `responsesRemaining` computed
   - `limited` without quota → `canRespond: false`, prompt = `'Upgrade to respond to more leads'`
4. No active subscription → `tier: 'inactive'`, credit balance is the sole gate:
   - Credits available → `canRespond: true`
   - No credits → `canRespond: false`, prompt derived from config

**`profile.tier` is NO LONGER CONSULTED by entitlement** — the cache used to allow bypass (seeded providers had `tier: 'full'`), which made the credit path unreachable. Removed in Phase 9 pre-flight.

### Transaction architecture
```
consumeResponseForQuotation
  ├── fast-path: findLedgerByIdempotencyKey (outside txn)
  ├── entitlement.computeEntitlement()
  ├── if !canRespond → 422 PROVIDER_CANNOT_RESPOND
  ├── if tier === 'full' → no-op
  ├── if tier === 'limited' + active sub → incrementResponsesUsed
  └── else → consumeCreditForQuotation
       ├── fast-path pre-check (again, defensive)
       ├── session.withTransaction:
       │    ├── debitWalletAtomically($gte guard) → null → throw InsufficientCreditsError
       │   └── insertLedgerEntry (E11000 aborts txn, rolls back debit)
       └── on duplicate → re-read winner, return idempotent_replay
```

### Smoke verification
`smoke-credits.ts` — **41/41** (grant, replay, full_tier no-op, direct debit, rollback, guard, invariant, quota consumption, credit path end-to-end, idempotent replay on quotationId).

---

## 17. PHASE 9 QUOTATION SUBSYSTEM

### Files delivered

**Wire contract (`@businessplus/shared-types/quotation.ts`):**
- `Quotation`, `QuotationStatus`, `QuotationProviderSnapshot`, `QuotationProviderRow`, `QuotationCustomerRow`
- Inputs: `CreateQuotationInput`, `UpdateQuotationInput`, `AcceptQuotationInput`, `RejectQuotationInput`, `WithdrawQuotationInput`

**Model (`Quotation.model.ts`):**
- Collection `quotations`
- Indexes:
  - `qr_item_provider_active_unique` — partial unique on `(quoteRequestId, itemId, providerId)` where `status ∈ {submitted, viewed, shortlisted}`
  - `qr_item_recent` — `(quoteRequestId, itemId, createdAt: -1)`
  - `provider_recent` — `(providerId, createdAt: -1)`
  - `customer_status_recent` — `(customerId, status, createdAt: -1)`
  - `status_valid_until` — `(status, validUntil)` (expiry sweep)
- Provider snapshot embedded as `provider` subdoc (denormalized from `User.name`, `ProviderProfile.{rating, ratingCount, completedJobs}`, `verified: false` placeholder)
- `itemId` stored as ObjectId (String id on QR converted at boundary)

**Provider-side service (`quotation.service.ts`):**
`createQuotation(providerId, input)` — the ordered flow:
1. Validate shape (defense in depth)
2. Load QR, verify item exists and item is in an accept-quotations state
3. Locate provider's `LeadAssignment` (404 if not assigned)
4. Idempotent-retry fast-path: if `assignment.quotationId` points at a non-tombstoned quotation, return it
5. Reject if assignment is in post-quote state → 409
6. Reject if assignment state is not `viewed` or `notified`
7. **Implicit view** — if `notified`, fire `notified → viewed` (system actor, metadata reason)
8. **Moderate message** — `moderateTextAndLog(...)` → `{ result, logId }`. If `result.action === 'rejected'` → 422. Store `result.sanitized`.
9. Build provider snapshot
10. Resolve currency from `PlatformConfig.defaultCurrency` (**documented limitation** — not per-city)
11. **Insert** the quotation
12. **Back-fill** the moderation log with the new quotation's id (non-fatal)
13. **Charge** — `consumeResponseForQuotation(providerId, inserted._id.toString())` → on failure tombstone to `rejected`
14. **Bump QR counters** — `$inc totalQuotationCount + items.$.quotationCount`, `$set items.$.status = 'quotations_received'`
15. **Transition assignment** — `applyStateTransition(assignmentId, 'quoted', { providerId, type: 'provider' }, { quotationId: inserted._id })` → the `quotationId` plumbing writes to `LeadAssignment.quotationId` in the same atomic update

**Customer-side service (`quotation-customer.service.ts`):**
- `listQuotationsForItem(qrId, itemId, customerId)` — 404 on foreign QR
- `viewQuotation(id, customerId)` — `submitted → viewed`, idempotent (no `viewedAt` refresh on repeat)
- `toggleBestValue(id, customerId, isBestValue)` — in-flight only, orthogonal to status
- `rejectQuotation(id, customerId, reason?)` — in-flight → `rejected`; no cascade to assignments; reason accepted but not persisted
- `acceptQuotation(id, customerId)` — **THE CASCADE**:
  1. Load + ownership check (404 on foreign)
  2. Load QR + item
  3. **Idempotent fast-path** — if item already `awarded` to this quotation, return current state
  4. Reject if item awarded to a DIFFERENT quotation → 409 `ITEM_ALREADY_AWARDED`
  5. Reject if QR closed → 422
  6. Reject if quotation is terminal → 422
  7. Snapshot in-flight quotation siblings (BEFORE reject)
  8. **Bulk reject siblings** — `rejectInFlightSiblingsOfItem`
  9. **Accept winner** — `updateQuotationStatus({status: 'accepted', acceptedAt})`
  10. **Award item** — `quoteRequestRepo.awardItem(qrId, itemId, { quotationId, providerId, amount, isFirstAwardOnRequest })`
  11. **Transition assignments** — winner → `won`, loser (only those with pre-reject in-flight bids) → `lost`. Skip if already in target state. Individual failures logged but not fatal.
  12. **Roll up QR status** — `updateStatus(qrId, 'awarded')` if not already

**Controllers + routes:**
- `quotation.controller.ts` + `quotation.routes.ts` → `quotationProviderRouter` (mounted at `/provider/quotations`)
- `quotation-customer.controller.ts` + `quotation-customer.routes.ts` → two routers: `quotationCustomerRouter` (flat, mounted at `/quotations`) + `quotationItemListRouter` (nested, mounted under `/:qrId/items/:itemId/quotations`)

### Documented Phase 9 limitations
1. **Rejected-bid assignments stay at `quoted`** — no `quoted → rejected` LeadState edge. The lead outlives the bid. Fix requires extending the state machine.
2. **No DB transaction on the accept cascade** — ordered writes + idempotent fast-path is the recovery model. Partial failures are recoverable via re-run; customer-visible state (awarded item, accepted winner, rejected siblings) is durable before audit/reporting steps.
3. **`rejectReason` not persisted** — accepted for API shape compatibility; model has no field.
4. **Withdraw endpoint not shipped** — state machine has no `quoted → viewed` back-edge; a withdrawn bid would be un-resubmittable. Deferred until a product need arises.
5. **Currency uses platform default** — `PlatformConfig.defaultCurrency` instead of per-city. Wrong for non-default-currency cities (NYC/USD, Kathmandu/NPR). Fix: add `currency` field on `QuoteRequest` at submit time from the City.

### Verification
- `smoke-quotation.ts` — **31/31** (T1 happy path, T2 side effects, T3 idempotent retry, T4 unassigned item, T5 past validUntil, T6 monetized credit path, +)
- `smoke-quotation-customer.ts` — **36/36** (T1 list, T2 view+idempotency, T3 best-value, T4 reject-no-cascade, T5 accept cascade, T6 re-accept, T7 foreign 404, T8 second accept 409)

---

## 18. SEED COMMANDS

From repo root, in order:
```
npm run seed:admin      --workspace=@businessplus/api
npm run seed:geo        --workspace=@businessplus/api
npm run seed:catalog    --workspace=@businessplus/api
npm run seed:providers  --workspace=@businessplus/api
npm run seed:config     --workspace=@businessplus/api
```

Ad-hoc scripts: `npx tsx --env-file=./.env apps/api/src/scripts/<script>.ts`

### Smoke test commands
```
npx tsx --env-file=./.env apps/api/src/scripts/smoke-credits.ts
npx tsx --env-file=./.env apps/api/src/scripts/smoke-quotation.ts
npx tsx --env-file=./.env apps/api/src/scripts/smoke-quotation-customer.ts
```

All three exit non-zero on failure.

---

## 19. KNOWN ISSUES / OPEN ITEMS

### Phase 9 specific
1. **`rejectReason` not persisted** — the model has no field; the reason is accepted and dropped. Add a field when a consumer needs the data.
2. **No `withdrawQuotation`** — the state machine has no `quoted → viewed` back-edge. Fix requires a LeadState addition; defer until product need.
3. **Accept cascade not transactional** — per-step recovery model; documented above.
4. **Currency uses platform default** — not per-city. Fix in a Phase 10 refinement.
5. **Rejected-bid assignments stay at `quoted`** — documented limitation; fix requires state-machine extension.

### Inherited from earlier phases
6. **`UPSTASH_REDIS_URL` (HTTP cache) still placeholder** — non-fatal.
7. **Cloudinary URL builder deferred** — `avatarPublicId` on quotation snapshots is always null.
8. **Web/Mobile skeletons only.**
9. **Cart item `formData` fields not yet moderated** — Phase 6 follow-up.
10. **OCR scan not yet integrated.**
11. **`'flagged'` ModerationAction reserved, never emitted.**
12. **Atlas M0 `_id_` index corruption** — occurred once. Fix: drop collection, restart, re-seed.
13. **Access token TTL 15 min** — re-login mid-test on 401.
14. **`tierAtAssignment` typed `string`** — tighten once a `ProviderTier` union is formalized.
15. **`TerminalLeadState` duplicated in 3 places** — extract to `shared-config` in Phase 8.5 if that lands.
16. **Worker deep-imports from `@businessplus/api/src/...`** — Phase 8.5 refactor SKIPPED; still coupled.
17. **`matching.distribute_lead` returns `matchedProviderCount: 0`** — async worker produces the real number.
18. **No external endpoints for Phase 8.4 subscription** — deferred to Phase 10.
19. **`ProviderProfile.tier` masking is a Phase 8.2 approximation** — `computeEntitlement` is the eventual replacement. Phase 9 `toProviderLeadView` still reads `profile.tier`.
20. **`ProviderProfile.tier` sync from `Subscription.tier`** not yet wired — a future file will call `providerService.setTier()` when a subscription changes.
21. **`EADDRINUSE` on repeated API restart** — stale process holds port 5000. Force-kill if needed.
22. **`consumeResponseForQuotation` uses `mongoose.connection.startSession()` directly** — the connection must be open. Fine at POC scale.
23. **No integration test for the transactional debit-then-ledger** beyond `smoke-credits.ts`. Phase 9's smoke tests exercise it indirectly via `createQuotation`.

---

## 20. NEXT IMMEDIATE STEPS

### Option A — Phase 10 (Payments) — RECOMMENDED

PayPal Business SDK integration. First real consumer of Phase 8.4's subscription primitives:
- `POST /subscriptions/checkout` — creates a PayPal subscription, returns the approval URL
- `POST /credits/purchase` — creates a PayPal order for a credit bundle
- Webhook handler — `paypal-order-{orderId}` idempotency key into `grantCredits`
- Acts on `Subscription` creation via `createSubscription`
- Reuses `subscription.repository` as-is

### Option B — Phase 9 hardening

Fold in any of the deferred limitations:
- Add `quoted → viewed` transition (enables withdraw)
- Add `rejectReason` field
- Add per-city currency
- Extract `TerminalLeadState` to `shared-config`

### Option C — Phase 9 File 8 (subscription controller + routes)

Only `GET /subscriptions/me` and `GET /credits/me` would be useful today. Checkout endpoints need PayPal (Phase 10). Recommendation: **skip until Phase 10 needs them.**

### Option D — Phase 11 (Reviews)

Anchored to completed jobs. Requires:
- A completion flow (customer marks job complete, or auto-complete after N days)
- `Review` model
- Moderation on review body
- Rating recompute on `ProviderProfile`

The completion flow doesn't yet exist — Phase 10 should probably land first.

**Recommended order:** Phase 10 (Payments) → Phase 11 (Reviews) → Phase 13 (Admin console).

---

## 21. CODEBASE RULES (HARD CONSTRAINTS)

### AI Execution Rules
- **ONE FILE PER TURN** — exception: coupled files (one can't compile without the other) ship together, flagged.
- **FULL-FILE OUTPUTS ONLY.** No snippets.
- **FOLDER / FILE / FULL PATH header** on every delivered file. Prefix with 🆕 NEW or 🔁 EXISTING.
- **VERIFY EVERY STEP.** Every file ships with `npm run typecheck --workspace=<workspace>`.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't yet exist.
- **NO ESSAYS.** Short design notes only.
- **NEVER give partial code.**
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Entire document inside a single fenced `markdown` code block. Fence must close.
- **PATH FORMAT:** repo-root-relative (`apps/api/src/...`), never absolute.
- **SMOKE TESTS ARE MANDATORY** for money/revenue paths and any cross-collection write. Do not ship a feature whose E2E integration has never executed against a real DB.

### TypeScript Rules
- `strict: true`, all flags on
- String literal unions over `enum`
- `import type` for type-only imports
- `readonly` on every field of every interface
- Discriminated unions with literal discriminators
- Never `any` — use `unknown` and narrow
- `satisfies` for exhaustive checks
- No bottom `export { X }` block when already `export const X`

### Folder Rules (STRICT)
- `shared/models/*.model.ts` — full Mongoose models, FLAT
- `shared/models/*.schema.ts` — reusable sub-schema fragments, FLAT
- `shared/moderation/` — service-layer libraries
- `shared/queue/` — cross-cutting queue infrastructure
- `modules/<feature>/{repository,service,controller,routes,constants}.ts`
- Customer vs. provider surfaces of the same domain live in separate files (e.g. `quotation.service.ts` vs `quotation-customer.service.ts`)

### Import Rules
| Usage | Import form |
|---|---|
| `Types.ObjectId` as TYPE only | `import type { Types } from 'mongoose'` |
| `new Types.ObjectId()` as VALUE | `import { Types } from 'mongoose'` |

### ApiError Usage
Constructor: `new ApiError(message, options)`.

| Status | Factory |
|---|---|
| 400 | `ApiError.badRequest(msg, opts)` |
| 401 | `ApiError.unauthorized(msg?, opts)` |
| 403 | `ApiError.forbidden(msg?, opts)` |
| 404 | `ApiError.notFound(msg?, opts)` |
| 409 | `ApiError.conflict(msg, opts)` |
| 422 | `ApiError.unprocessableEntity(msg, errors[], opts)` |
| 429 | `ApiError.tooManyRequests(msg?, opts)` |
| 500 | `ApiError.internal(msg?, opts)` |
| 502 | `ApiError.badGateway(msg?, opts)` |
| 503 | `ApiError.serviceUnavailable(msg?, opts)` |

**No 402 factory** — insufficient credits surface as 422 with `PROVIDER_INSUFFICIENT_CREDITS`.

### Architecture Rules
- Source-first monorepo — no build step between workspaces
- Workspace tsconfigs minimal: `extends` base + `noEmit: true` (+ `types: ["node"]` where needed)
- Workspace packages with runtime values need `"type": "module"` + `"exports"` map
- Money always integer minor units + ISO code
- `cityId` scoping — no `tenantId`
- `apps/api` and `apps/worker` ESM only
- Cross-cutting middleware mounted ONCE at `/api/v1`
- Static paths BEFORE param paths
- DELETE = soft delete
- PATCH with empty body = 422
- Mongoose `autoIndex: false`
- `sparse: true` NEVER on fields with defaults — use `partialFilterExpression`
- Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`
- Ownership violations yield 404, not 403 (do not leak existence)

### Naming Conventions
- Files: `kebab-case.ts`, `PascalCase.model.ts`, `PascalCase.schema.ts`
- Types: `PascalCase` · Functions: `camelCase` · Constants: `SCREAMING_SNAKE_CASE`
- Union members: `snake_case` literals
- Routes: `kebab-case` · Params: `camelCase`

### Code Style
- 2-space indent, single quotes, trailing commas, 100-char width, LF, semicolons
- No `console.log` — use `console.warn`/`console.error` or injected logger
- Braces on every `if`/`for`/`while`

---

## 22. CRITICAL LESSONS FROM PHASES 1–9

### Phases 1–6
1–28 (unchanged from v10 §21)

### Phase 7
29. Contracts beat handoff sketches.
30. Domain fields belong on their own model, not on `User`.
31. `as const satisfies Record<K, V>` breaks `.includes()` — widen the lookup result.
32. `@types/node` auto-discovery fails in npm workspaces.
33. Audit trail write order: update-first, event-second.
34. BullMQ requires `maxRetriesPerRequest: null` and `enableReadyCheck: false`.
35. Producer idempotency keys must not contain `:`.
36. POC deep imports beat premature extraction — only when SAFE and DOCUMENTED.
37. `pino-pretty` is dev-only.
38. Worker `--env-file` is a no-op on Railway/Render.
39. PowerShell doesn't accept bash-style `VAR=value command`.
40. `setTimeout(...).unref()` in a `Promise.race` shutdown timer.

### Phase 8.1
41. Upstash REST URL ≠ Upstash TCP URL.
42. `createIndexes()` will NOT rebuild an index whose name matches but options differ.
43. `Invoke-RestMethod` beats `curl.exe` in PowerShell smoke tests.
44. Never trust a multi-line paste in PowerShell.
45. Access token TTL is 15 minutes.
46. Compensating rollback needs hard-delete when soft would lock a unique index.
47. Register flow coupled to geo context.
48. Handoffs ship as one fenced markdown block, fence closed.

### Phase 8.2
49. Tier masking belongs in the service.
50. Ownership scoping is 404-not-403.
51. Batched QR load on list endpoints.
52. PowerShell variables are per-terminal.

### Phase 8.3
53. Reruns use a nonce idempotency key.
54. Non-fatal posture is context-specific.
55. Verification-before-enqueue prevents admin footguns.
56. `authorize('admin')` before `validateBody`.

### Phase 8.4
57. **Partial unique index on `{ providerId }` + `status: 'active'`** — permits history while enforcing one active subscription.
58. **`balance: { min: 0 }` is a backstop; the atomic `$gte` guard is the real gate.**
59. **Counter fields bumped in the same `$inc` as `balance`** — accounting invariant never transiently violated.
60. **`insertLedgerEntry` behaves differently inside vs outside a session.**
61. **`renewSubscriptionPeriod` resets `responsesUsed` in the same `$set`.**
62. **`PlatformConfig` is a singleton with string `_id: 'singleton'`** — second (and final) exception to the ObjectId `_id` rule.
63. **Mongoose `create()` accepts a session only via the array form.**
64. **MongoDB transactions are the correct primitive for money.** Atlas M0 supports them.
65. **Two-layer idempotency for money operations.** Fast-path pre-check + unique-index guard inside the transaction.
66. **Sentinel error classes for transactional discrimination.**
67. **Namespaced idempotency keys.** `quotation-charge-{id}`, `paypal-order-{id}`, etc.
68. **`full` tier is a no-op for consumption.** No counter, no ledger. The `LeadAssignment` state transition is the audit trail.
69. **The entitlement service is the SINGLE source of truth** for "who can do what".
70. **`PlatformConfig` missing → throw 500, not fall back to defaults.**
71. **`ProviderProfile.status` gates MATCHING; entitlement gates RESPONDING.**

### Phase 9
72. **Entitlement gap — `profile.tier` fallback masked the credit path.** Fix A (Locked Decision #72): when no active subscription exists, tier rules do not apply and the credit balance is the sole gate. `profile.tier` is no longer consulted by entitlement.
73. **Moderation result shape is nested** — `moderateTextAndLog` returns `{ result: ModerationResult, logId }`. Accessing `.sanitized` / `.action` at the top level is wrong; use `.result.sanitized` / `.result.action`.
74. **Moderation back-fill is a caller responsibility** — the log is written before the entity exists; the owning service must call `backfillModerationEntity(logId, type, id)` after insert. Non-fatal on failure.
75. **`applyStateTransition` can plumb well-known metadata keys** — `metadata.quotationId` (valid ObjectId string) is written to `LeadAssignment.quotationId` in the SAME atomic update as `state`. Signature unchanged. This closes the "state moved, FK not stamped" gap that broke the provider-side idempotent retry.
76. **Item-level state lives in two places** — `LeadAssignment.state` tracks the lead; `Quotation.status` tracks the bid. A rejected bid does NOT transition its assignment to a terminal state; the lead outlives the bid until award/expiry. Documented Phase 9 limitation, not a bug.
77. **Accept is a cascade, not a write.** Four collections, six logical writes. Ordered writes + idempotent fast-path + per-step recovery is the POC recovery model when a real transaction would require signature changes to verified files.
78. **Award-cascade direction: customer-visible state first, telemetry second.** Item awarded and winner accepted are durable before assignment transitions. A partial failure leaves the UI correct and the audit incomplete — recoverable in the safe direction.
79. **Bulk sibling reject must be one `updateMany`, not N `updateOne`s.** A partial close leaves the customer UI inconsistent ("some bids still open on an awarded item").
80. **`Router({ mergeParams: true })` is REQUIRED for nested sub-routers with URL params.** Without it, Express creates a fresh `req.params` on the child router and the parent's captured segments are lost.
81. **Two routers in one file when they share a domain but differ in URL topology.** `quotation-customer.routes.ts` exports `quotationCustomerRouter` (flat, mounted at `/quotations`) and `quotationItemListRouter` (nested under `/quote-requests/:qrId/items/:itemId/quotations`) — same controller, same audience, two URL shapes.
82. **Purity duplication is cheaper than a cross-file export when a file is already large and verified.** `FALLBACK_DEPS` and `toQuotationView` are duplicated across three services; the alternative (exporting from an 800-line verified file) is a touch to a load-bearing artifact for a one-word save.
83. **Smoke tests catch integration gaps that typecheck cannot.** Phase 9's first smoke test revealed the `applyStateTransition` plumbing gap that typecheck passed cleanly. Every cross-collection write path needs a smoke test before the phase closes.
84. **Smoke tests should assert KNOWN limitations explicitly** so a future change to the state machine is a deliberate decision, not a surprise. `T4 rejected-bid assignment stays "quoted"` documents behavior that looks like a bug but isn't.

---

## 23. DEVELOPMENT WORKFLOW (PowerShell Recipes)

**Terminal 1 — Worker:** `npm run dev --workspace=@businessplus/worker`
**Terminal 2 — API:** `npm run dev --workspace=@businessplus/api`
**Terminal 3 — Commands:**

**Free port 5000:**
```
Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

**Login + capture token:**
```
$login = Invoke-RestMethod "http://localhost:5000/api/v1/auth/login" -Method POST -ContentType "application/json" -Body '{"email":"customer@test.local","password":"password123"}'; $tok = "Bearer $($login.data.tokens.accessToken)"; "token length: $($tok.Length)"
```

**Rules:**
- Never multi-line PowerShell.
- Prefer `Invoke-RestMethod` over `curl.exe`.
- Use `curl.exe` (not `curl`) only for raw HTTP status inspection.
- Never hand-type ObjectIds.
- After every file save: `npm run typecheck --workspace=<workspace>`. Silent = success.
- Setting env vars: edit `.env` directly.
- Variables are per-terminal. Re-login in the tab you'll use.
- Smoke tests reset PlatformConfig but do NOT reset wallet balance — the accounting invariant is the correctness signal, not the absolute value.

---

## 24. LOCKED ARCHITECTURAL DECISIONS

1–52 (unchanged from v10 §23)

53. Tier masking is a service-layer concern.
54. Admin surfaces live in `modules/admin/` even for one route.
55. Reruns use nonce idempotency keys.
56. Non-fatal posture is context-specific.
57. Subscription uses a partial unique index.
58. `CreditWallet.balance: { min: 0 }` is a backstop.
59. Wallet balance + accounting counters incremented in the same `$inc`.
60. `CreditLedger.idempotencyKey` unique is the atomic retry guard.
61. `PlatformConfig` singleton with string `_id: 'singleton'` — the second and final exception to the ObjectId `_id` rule.
62. File-mount ordering under `/admin/*` follows the trust boundary.
63. **MongoDB transactions are the primitive for money movement.**
64. **Optional `ClientSession` params on repository write methods.**
65. **Two-layer idempotency for money operations.**
66. **Sentinel error classes for transactional branch discrimination.**
67. **Namespaced idempotency keys** (`quotation-charge-{id}`, `paypal-order-{id}`, etc.).
68. **`entitlement.service.ts` is the SINGLE source of truth** for response capability.
69. **`full` tier consumption is a no-op.**
70. **`PlatformConfig` missing → 500, not silent defaults.**
71. **`ProviderProfile.status` gates matching; entitlement gates responding.**
72. **Subscription gates quota; credits gate pay-per-use.** When no active subscription exists, tier rules do not apply and the credit balance is the sole gate. `effectiveTier` reports `'inactive'` in this state.
73. **One in-flight quotation per (QR, item, provider) triple** — enforced by a partial unique index on `status ∈ {submitted, viewed, shortlisted}`.
74. **Provider submission inserts before charging.** The credit-charge idempotency key is `quotation-charge-{quotationId}`; the quotation must exist first. On charge failure, tombstone to `rejected` (which releases the unique index) rather than delete.
75. **`applyStateTransition` plumbs well-known `metadata` keys into the assignment document.** Currently only `quotationId`. Signature unchanged; behavior additive. All other metadata keys remain pure audit.
76. **Customer-side and provider-side of a domain live in separate service files.** Two audiences, two trust boundaries, two ownership models. The folder makes the split visible.
77. **Nested sub-routers use `Router({ mergeParams: true })`** when they need the parent's URL params.
78. **The accept cascade is ordered writes + idempotent fast-path**, not a transaction. Customer-visible state (awarded item, accepted winner, rejected siblings) is durable before audit/reporting steps.
79. **A rejected bid does NOT close its lead.** `LeadAssignment` tracks the lead lifecycle; `Quotation.status` tracks the bid lifecycle. Rejected-bid assignments stay at `quoted` — the lead outlives the bid until award or expiry.
80. **Smoke tests are mandatory for cross-collection write paths.** Typecheck cannot catch integration gaps; only E2E execution can.

---

## 25. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0–9 complete. Phase 9 delivered the quotation subsystem on both provider and customer sides: `Quotation` model + repository + provider service (`createQuotation` — first real consumer of Phase 8.4's `consumeResponseForQuotation`) + customer service (`acceptQuotation` cascade across 4 collections, ordered writes + idempotent fast-path). Two routers mounted: provider at `/provider/quotations`, customer flat at `/quotations` plus nested list under `/quote-requests/:qrId/items/:itemId/quotations`. Fixed `applyStateTransition` to plumb `metadata.quotationId` into `LeadAssignment.quotationId`. Two E2E smoke tests pass: provider-side 31/31, customer-side 36/36. Phase 8.5 (shared-matching extraction) deliberately skipped. Next: [choose one — Phase 10 payments/PayPal, Phase 9 hardening, Phase 11 reviews]. Follow the ONE FILE PER TURN rule and FOLDER/FILE/FULL PATH header format. Path format must be repo-root-relative. Smoke tests mandatory for cross-collection write paths.

**Context budget:** Start a fresh chat every 8–12 files. Re-paste this document at the top of each new chat.

**Next handoff trigger:** After Phase 10 (Payments) lands, produce `handoff_v13.md` — fold in v12 + Phase 10 + Phase 11 kickoff, keep every locked decision and lesson, update the folder tree, append new lessons.

---

*End of handoff v12.0 — Single comprehensive document, nothing omitted. Total files built: ~215. Phases 0–9 complete. The quotation subsystem closes the marketplace loop: customer requests → matching assigns providers → providers respond with quotes → customer awards → job begins. Phase 10 adds the payment rails; Phase 11 closes the loop with reviews. The entitlement gate, the transactional money path, and the quotation state machine are the three architectural pillars that will carry Phases 10–13. Handoff delivery format: one fenced markdown block, fence closed, no splitting.*