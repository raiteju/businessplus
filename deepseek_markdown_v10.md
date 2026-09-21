# BusinessPlus — Context Handoff File v10.0

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 10.0 | Last updated: End of Phase 8.4 files 1–4 — three payment models + subscription repository shipped, verified via typecheck.
> Save as `handoff_v10.md` at the repo root. Delete `handoff_v9.md`. This is the ONLY handoff file you need.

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
10. Phase 5 Smoke Test Playbook (Replayable)
11. Phase 6 Moderation Pipeline
12. Phase 7 Matching Engine & Worker (Verified End-to-End)
13. Phase 8.1 Provider Onboarding
14. Phase 8.2 Provider Lead Endpoints
15. Phase 8.3 Admin Matching Rerun
16. Phase 8.4 Subscription Models & Repository (In Progress)
17. Seed Commands
18. Known Issues / Open Items
19. Next Immediate Steps (Phase 8.4 files 5–7, then 8.5)
20. Codebase Rules (Hard Constraints)
21. Critical Lessons From Phases 1–8.4
22. Development Workflow (PowerShell Recipes)
23. Locked Architectural Decisions
24. Resume Instructions

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant). Customers post quote requests for local services and verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Goal: free launch to validate PMF, then flip monetization on via a single `platformMode` toggle — no redeploy.

Core flow: customer browses catalog → adds services to cart → submits cart as a quote request → **matching engine assigns up to 3 providers per item asynchronously** → providers respond with quotations (Phase 9) → customer awards → reviews (Phase 11).

---

## 2. TECH STACK

### Frontend
- Web: Next.js (App Router) + TypeScript + Vanilla CSS (no Tailwind, no CSS-in-JS) — Phase 14
- Mobile: React Native + TypeScript (Expo) — Phase 15
- Design tokens: `@businessplus/ui-tokens`

### Backend
- API: Node.js + Express 4 + TypeScript → Vercel Functions (Hobby tier, 10s cap)
- Worker: Node.js + BullMQ + **ioredis (TCP)** → Railway/Render free tier (MUST be outside Vercel)
- Queues: BullMQ + Upstash Redis

### Data & Storage
- Database: MongoDB + Mongoose 8 (Atlas M0 free tier, 512MB, no backups — POC only)
- Cache: Upstash Redis via `@upstash/redis` (HTTP/REST) — **still placeholder, non-fatal**
- Queue transport: Upstash Redis via `ioredis` (TCP) — **live and verified**
- Media: Cloudinary (free tier) — URL builder pending
- OCR: OCR.space behind `ENABLE_OCR_SCAN` — Phase 6 follow-up

### Auth & Payments
- Auth: JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0
  - Password hashing: `bcryptjs` cost 10 with `needsRehash()` upgrade
  - Google flow: OIDC ID token verification (not redirect)
- Payments: PayPal Business SDK — Phase 10

### GeoIP
- Vercel native headers — fallback chain: query param → `X-City-Id` header → user default address → IP city → IP country → `PlatformConfig.defaultCitySlug`

---

## 3. FOLDER STRUCTURE (Verified On Disk)

```
businessplus/
├── package.json / package-lock.json / tsconfig.base.json
├── .gitignore / .prettierrc / eslint.config.mjs / .editorconfig / .env / .env.example
├── handoff_v10.md                     ← THIS FILE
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
│   │       ├── index.ts               ← barrel, exports all files below
│   │       ├── matching.ts            ← Phase 7
│   │       ├── moderation.ts
│   │       ├── notification.ts
│   │       ├── payment.ts
│   │       ├── platform-config.ts     ← contains MatchingWeights
│   │       ├── provider.ts            ← Phase 8.1
│   │       ├── queues.ts              ← Phase 7
│   │       ├── quotation.ts
│   │       ├── quote-request.ts
│   │       ├── review.ts
│   │       └── subscription.ts        ← Subscription, CreditWallet, CreditLedger contracts
│   │
│   ├── shared-config/                 ✅ COMPLETE (9 files)
│   │   └── src/                       — has "type": "module" + "exports" map
│   │       ├── pagination.ts
│   │       ├── constants.ts
│   │       ├── moderation-patterns.ts
│   │       ├── matching-weights.ts
│   │       └── ... (5 more)
│   │
│   └── ui-tokens/                     ✅ COMPLETE (6 files)
│
└── apps/
    ├── api/                           ✅ PHASES 1–8.4 (partial) COMPLETE
    │   ├── package.json               ← includes seed:providers script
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
    │       │   │   ├── errorHandler.ts
    │       │   │   ├── notFound.ts
    │       │   │   ├── requestContext.ts
    │       │   │   ├── validate.ts
    │       │   │   ├── authenticate.ts    ← authenticate, optionalAuthenticate, requireAuth
    │       │   │   ├── authorize.ts       ← role-gating factory
    │       │   │   └── geoContext.ts
    │       │   ├── moderation/moderate.ts
    │       │   ├── queue/bullmq-producer.ts
    │       │   ├── models/
    │       │   │   ├── User.model.ts              ← googleId: partialFilterExpression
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
    │       │   │   ├── ModerationLog.model.ts     ← Phase 6
    │       │   │   ├── LeadAssignment.model.ts    ← Phase 7
    │       │   │   ├── LeadEvent.model.ts         ← Phase 7
    │       │   │   ├── ProviderProfile.model.ts   ← Phase 8.1
    │       │   │   ├── Subscription.model.ts      ← Phase 8.4 (File 1)
    │       │   │   ├── CreditWallet.model.ts      ← Phase 8.4 (File 2)
    │       │   │   └── CreditLedger.model.ts      ← Phase 8.4 (File 3)
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── auth/              ✅ COMPLETE
    │       │   ├── geo/               ✅ COMPLETE
    │       │   ├── address/           ✅ COMPLETE
    │       │   ├── catalog/           ✅ COMPLETE
    │       │   ├── cart/              ✅ COMPLETE
    │       │   ├── quote-request/     ✅ COMPLETE
    │       │   ├── matching/          ✅ Phase 7 core + Phase 8.2 lead endpoints
    │       │   │   ├── matching.repository.ts
    │       │   │   ├── matching.service.ts
    │       │   │   ├── matching.controller.ts     ← Phase 8.2
    │       │   │   └── matching.routes.ts         ← Phase 8.2
    │       │   ├── provider/          ✅ Phase 8.1 COMPLETE
    │       │   │   ├── provider.repository.ts
    │       │   │   ├── provider.service.ts
    │       │   │   ├── provider.controller.ts
    │       │   │   └── provider.routes.ts         ← mounts /leads sub-router
    │       │   ├── admin/             ✅ Phase 8.3 COMPLETE (matching rerun only)
    │       │   │   ├── matching.admin.service.ts
    │       │   │   ├── matching.admin.controller.ts
    │       │   │   └── matching.admin.routes.ts
    │       │   └── subscription/      ⏳ Phase 8.4 IN PROGRESS
    │       │       └── subscription.repository.ts ← Phase 8.4 (File 4)
    │       │       └── (subscription.service.ts + controller + routes — FILES 5-7 pending)
    │       └── scripts/
    │           ├── seed-admin.ts        ← includes migrateStaleIndexes()
    │           ├── seed-geo.ts
    │           ├── seed-catalog.ts
    │           └── seed-providers.ts    ← Phase 8.1
    │
    ├── worker/                        ✅ PHASE 7 + 8.3 COMPLETE, VERIFIED END-TO-END
    │   ├── package.json               ← includes @businessplus/api dep (deep imports)
    │   ├── tsconfig.json              ← types: ["node"]
    │   └── src/
    │       ├── index.ts               ← BullMQ Worker + graceful shutdown + dispatch switch
    │       ├── config/{env,database,redis}.ts
    │       ├── lib/logger.ts
    │       └── jobs/matching.job.ts   ← handleDistributeLead + handleRerunForItem
    │
    ├── web/                           ⏳ skeleton only
    └── mobile/                        ⏳ skeleton only
```

---

## 4. PHASE COMPLETION STATUS

### ✅ Phase 0 — Repository Skeleton, Tooling & Shared Contracts

### ✅ Phase 1 — Backend Core Runtime
Express on Vercel Functions, `/health` + `/api/health`. Middleware chain: `requestContext` → `cookieParser` → body parsers → routes → `notFound` → `errorHandler`. `ApiError`, `ApiResponse`, `asyncHandler`, Zod env loader, Mongoose singleton, Upstash Redis with fallback, pino logging, graceful shutdown.

### ✅ Phase 2 — Authentication, Identity & Roles
9 endpoints. JWT rotation with reuse detection, constant-time login, OAuth-only detection, Google account linking, bcrypt transparent upgrade. Dual refresh delivery.

### ✅ Phase 3 — Geo-Location Routing & Address Book
`Country`, `City` (2dsphere), `Address`. `geoContext` middleware with DI resolver. 7/7 endpoints verified.

### ✅ Phase 4 — Catalog: Categories, Services, Banners
`Category`, `Service`, `ServiceArea`, `Banner`. Two-step joins (no `$lookup`). Redis cache layer. Seed: 3 categories, 6 services, 24 ServiceArea rows.

### ✅ Phase 5 — Quote Cart & Quote Request Submission
Full cart module + quote-request submission flow + read endpoints. Soft validation with per-item warnings. Atomic counter for refNumber.

### ✅ Phase 6 — Anti-Bypass Moderation
`shared-config/src/moderation-patterns.ts` (23 rules + 3 synced maps), `ModerationLog` model, `shared/moderation/moderate.ts` library. Verified live with phone-number redaction + back-fill.

### ✅ Phase 7 — Matching Engine + BullMQ Worker (VERIFIED END-TO-END)

**Delivered (14 files):**
1. `LeadAssignment.model.ts` — flat row per (QR, item, provider), 4 indexes
2. `LeadEvent.model.ts` — append-only audit trail, 4 indexes
3. `ProviderProfile.model.ts` — provider domain fields, 4 indexes
4. `matching.repository.ts` — `$geoNear` candidate discovery
5. `matching.service.ts` — 3-Match algorithm (pure scoring functions + DI)
6a. `bullmq-producer.ts` — ioredis producer, typed `enqueue()`
6b. `quote-request.service.ts` — Step 9 non-fatal enqueue
7a–7h. Worker workspace: `package.json`, `tsconfig.json`, `env.ts`, `redis.ts`, `database.ts`, `logger.ts`, `matching.job.ts`, `index.ts`

**Verified end-to-end:**
- **REF-JB00003** at `08:00:48` — `candidateCount: 4, eligibleCount: 3, assignedCount: 3, shortfall: false, durationMs: 1071`
- **REF-JB00004** at `08:14:45` — `candidateCount: 4, eligibleCount: 3, assignedCount: 3, shortfall: false, durationMs: 871`

### ✅ Phase 8.1 — Provider Onboarding (COMPLETE)

**Delivered (16 files):**
- `packages/shared-types/src/provider.ts` + barrel update
- `ProviderProfile.model.ts`
- `provider.repository.ts`, `provider.service.ts`, `provider.controller.ts`, `provider.routes.ts`
- `routes/index.ts` — mounted `/provider`
- `seed-providers.ts` — 6 test providers
- `seed-admin.ts` — added `migrateStaleIndexes()` self-healing migration
- `auth.repository.ts` — added `deleteUserById`
- `auth.service.ts` — `register(input, city)` + stub + rollback
- `auth.controller.ts` — passes `req.geo!.city`
- `User.model.ts` — `googleId` index: `partialFilterExpression`
- `authorize.ts` — pre-existing role-gating factory
- `package.json` — added `seed:providers` script

**Verified:** `seed:providers` created 6 providers (4 active in Dubai). Index migration self-heals on first run.

### ✅ Phase 8.2 — Provider Lead Read Endpoints (COMPLETE, VERIFIED END-TO-END)

**Delivered (4 files):**
- `matching.service.ts` 🔁 — added `listProviderLeads`, `getProviderLeadDetail`, `declineLeadAsProvider`, tier masking helper
- `matching.controller.ts` 🆕 — three handlers + Zod schemas
- `matching.routes.ts` 🆕 — router mounted at `/provider/leads`
- `provider.routes.ts` 🔁 — added sub-router mount

**Verified via smoke test:**
- `provider1@test.local` login → role `provider`
- `GET /api/v1/provider/leads` → `page: 1, pageSize: 20, totalItems: 2, itemCount: 2`
- Detail view: `state: assigned, service: Deep Cleaning, cityName: Dubai, streetAddress: Sheikh Zayed Road, Building 123, distanceMeters: 716.95, canRespond: True, note: E2E retry` — full tier sees unmasked address + customer note

### ✅ Phase 8.3 — Admin Matching Rerun (COMPLETE, VERIFIED END-TO-END)

**Delivered (6 files):**
- `admin/matching.admin.service.ts` 🆕 — `requestMatchingRerun` with verification + nonce idempotency
- `admin/matching.admin.controller.ts` 🆕 — one handler + Zod schema
- `admin/matching.admin.routes.ts` 🆕 — router at `/admin/matching`
- `routes/index.ts` 🔁 — mounted `/admin/matching`
- `worker/jobs/matching.job.ts` 🔁 — added `handleRerunForItem`
- `worker/index.ts` 🔁 — added `case 'matching.rerun_for_item'`

**Verified via smoke test:**
- No token → 401 `AUTH_MISSING_TOKEN`
- Customer token → 403 `AUTH_INSUFFICIENT_ROLE`
- Admin token → 200 with receipt (`jobId`, `refNumber: REF-JB00003`, `enqueuedAt`)
- Worker picked up job and logged `matching.rerun.completed { refNumber: REF-JB00003, candidateCount: 1, assignedCount: 0, shortfall: true, durationMs: 426 }`
- **Correct idempotency behavior:** candidateCount dropped from 4 to 1 because p1/p2/p3 already held non-terminal assignments from the initial run; p4 was excluded by rating floor

### ⏳ Phase 8.4 — Subscription & Credit Models (IN PROGRESS — Files 1–4 landed)

**Files 1–4 delivered (typecheck clean, not yet referenced by service):**
1. `Subscription.model.ts` — one active per provider via partial unique index; `paypalSubscriptionId` partial-unique on `$type: 'string'`
2. `CreditWallet.model.ts` — balance + lifetime totals; atomic `$inc`-only design; `min: 0` schema backstop
3. `CreditLedger.model.ts` — append-only audit trail; unique `idempotencyKey` for retry guard
4. `subscription.repository.ts` — data access for all three models; atomic `$gte`-guarded debit; idempotent ledger insert

**Files 5–7 pending (see Section 19):**
5. `PlatformConfig.model.ts` 🆕 — BLOCKER for entitlement service (see Section 19)
6. `entitlement.service.ts` + `subscription.service.ts` — business logic
7. `subscription.controller.ts` + `subscription.routes.ts` — HTTP surface (may be deferred if no endpoints needed for Phase 8.4)

### 🎯 Phase 8.5 — Shared-Matching Extraction (FUTURE)
Move `matching.service.ts`, `matching.repository.ts`, and 3 model files to `packages/shared-matching/`, removing the worker → API deep-import.

---

## 5. ROUTE AGGREGATOR (CRITICAL)

`apps/api/src/routes/index.ts`:

- Global: `routes.use(optionalAuthenticate)` → `routes.use(geoContext)`
- Feature routers mounted: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`, `/provider`, **`/admin/matching`** ← Phase 8.3
- **Commented future:** `/quotations` (9), `/reviews` (11), `/subscriptions` (8.4), `/payments` (10), `/notifications` (12), `/admin` (13)

**Rules:** Do NOT re-mount `optionalAuthenticate` or `geoContext` on feature routers. Handlers read `req.geo!` (justified by global mount). `authenticate` (strict) IS mounted per-route.

**Middleware order within feature routers:** `authenticate → authorize('role') → validateBody/Query/Params → handler`.

**Admin namespace pattern:** `/admin/matching` mounts the matching rerun router directly. Phase 13 will add sibling mounts (`/admin/users`, `/admin/catalog`) as separate files, not a monolithic `adminRouter`.

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. 🌐 public · 🔒 authenticated · 👤 provider-only · 🛡️ admin-only

### Auth (Phase 2)
POST `/auth/register` 🌐 · POST `/auth/login` 🌐 · POST `/auth/google` 🌐 · POST `/auth/refresh` 🌐 · POST `/auth/logout` 🔒 · GET `/auth/me` 🔒 · POST `/auth/forgot-password` 🌐 · POST `/auth/reset-password` 🌐 · POST `/auth/change-password` 🔒

### Geo & Address (Phase 3)
GET `/geo/countries` 🌐 · GET `/geo/cities?countryCode=AE` 🌐 · GET `/addresses` 🔒 · POST `/addresses` 🔒 · GET `/addresses/:id` 🔒 · PATCH `/addresses/:id` 🔒 · DELETE `/addresses/:id` 🔒

### Catalog (Phase 4)
GET `/catalog/categories` 🌐 · GET `/catalog/categories/:slug` 🌐 · GET `/catalog/services?city=dubai` 🌐 · GET `/catalog/services/:slug` 🌐 · GET `/catalog/banners/:slot` 🌐

### Cart (Phase 5)
GET `/cart` 🔒 · POST `/cart/items` 🔒 · PATCH `/cart/items/:itemId` 🔒 · DELETE `/cart/items/:itemId` 🔒 · POST `/cart/clear` 🔒

### Quote Requests (Phase 5 + 6 + 7)
POST `/quote-requests` 🔒 (moderated; enqueues `matching.distribute_lead`) · GET `/quote-requests?status=&page=&pageSize=` 🔒 · GET `/quote-requests/:id` 🔒

### Provider Profile (Phase 8.1)
GET `/provider/profile` 👤 · PATCH `/provider/profile` 👤

### Provider Leads (Phase 8.2 — VERIFIED)
GET `/provider/leads?state=&page=&pageSize=` 👤 · GET `/provider/leads/:id` 👤 · POST `/provider/leads/:id/decline` 👤

### Admin Matching (Phase 8.3 — VERIFIED)
POST `/admin/matching/rerun` 🛡️

### Subscription (Phase 8.4 — NOT YET)
To be determined when Files 5–7 land. Likely `GET /subscriptions/me`, `POST /subscriptions/checkout` (Phase 10 gates the real checkout).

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
- `ModerationAction = 'allowed' | 'redacted' | 'rejected' | 'flagged'` (`flagged` reserved)
- `ModerationSurface` — 9 values

### Lead unions (Phase 7)
- `LeadState = 'assigned' | 'notified' | 'viewed' | 'quoted' | 'shortlisted' | 'won' | 'lost' | 'expired' | 'declined'`
- `QueueName = 'matching' | 'notifications' | 'ocr' | 'payments' | 'ratings' | 'maintenance'`
- Job names in use: `matching.distribute_lead`, `matching.rerun_for_item`

### Phase 7 wire types
`LeadAssignment`, `LeadEvent`, `MatchingRunResult`, `ProviderLeadView`, `ProviderLeadAddressView`, `DistributeLeadJob`, `RerunMatchingJob`, `MatchingWeights`

### Provider unions (Phase 8.1)
- `ProviderStatus = 'active' | 'paused' | 'suspended'`
- `ProviderProfileView`, `UpdateProviderProfileInput`, `ProviderPublicView`

### Subscription unions (Phase 8.4)
- `SubscriptionTier = 'inactive' | 'limited' | 'full'`
- `SubscriptionStatus = 'active' | 'past_due' | 'cancelled' | 'expired'`
- `BillingPeriod = 'monthly' | 'quarterly' | 'yearly'`
- `CreditLedgerReason = 'purchase' | 'quotation_charge' | 'refund' | 'admin_adjustment' | 'promotional_grant'`
- Contract interfaces: `Subscription`, `CreditWallet`, `CreditLedger`, `Entitlement`, `CreateSubscriptionCheckoutInput`, `SubscriptionCheckoutResult`, `PurchaseCreditsInput`, `PurchaseCreditsResult`

### Address wire form
`{ id, userId, label, streetAddress, buildingName | null, aptNo | null, cityId, geoPoint: [lon, lat], geocoded, isDefault, createdAt, updatedAt }`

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
  - **TCP URL only** — the HTTP REST URL does NOT work for BullMQ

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
| # | Email | Name | Location | Rating | Jobs | Status | Tier |
|---|---|---|---|---|---|---|---|
| 1 | provider1@test.local | Aisha Al Mansoori | ~1km NE | 4.8 (120) | 145 | active | full |
| 2 | provider2@test.local | Rajesh Kumar | ~5km NE | 4.9 (400) | 450 | active | full |
| 3 | provider3@test.local | Priya Sharma | ~12km NE | 0 (0) | 0 | active | full |
| 4 | provider4@test.local | Hassan Ibrahim | ~30km NE | 2.1 (40) | 42 | active | full |
| 5 | provider5@test.local | Fatima Al Zaabi | ~1km SW | 3.8 (20) | 22 | paused | limited |
| 6 | provider6@test.local | Omar Haddad | ~9km NE | 4.5 (80) | 95 | suspended | inactive |

**Eligible for Dubai deep-cleaning:** 3 of 6 (providers 1, 2, 3).

### Geo
- Countries: `AE` (AED), `US` (USD), `NP` (NPR)
- Cities: Dubai `6aaae34f28f2c7fb254d640f` (60km), Abu Dhabi (90km), Kathmandu (25km), NYC (50km)

### Catalog
- Categories: `cleaning`, `plumbing`, `maintenance`
- Services (6): `deep-cleaning`, `regular-home-cleaning`, `plumbing-repair`, `water-heater-installation`, `ac-repair-and-service`, `electrical-maintenance`
- ServiceArea: 24 rows
- Deep Cleaning id: `6aaaef3a28f2c7fb254dc26e`

### Smoke Artifacts (Accumulated)
- Address: `6aac2affc29017930c6cdcfc4`
- QR 1 (Phase 5): `6aac3ba471525c45ac333960`, `REF-JB00001`
- QR 2 (Phase 6): `6aad7a439d052a986b74ee57`, `REF-JB00002`, note redacted
- QR 3 (Phase 7 E2E #1): `6aae412c686041e8933d26f2`, `REF-JB00003`, **totalAssigned: 3**
  - Item id: `6aae40f9686041e8933d26e5`
  - Assignments: p1 (rank 1), p2 (rank 2), p3 (rank 3)
- QR 4 (Phase 7 E2E #2): `6aae44716d0ec8adadfd51dc`, `REF-JB00004`, **totalAssigned: 3**
- Counter: `{ _id: 'quote_request_ref', seq: 4 }` → next is `REF-JB00005`

### Reference Number Format
`REF-JB` + 5-digit zero-padded seq

---

## 10. PHASE 5 SMOKE TEST PLAYBOOK (Replayable)

Terminal 1: `npm run dev --workspace=@businessplus/api`. Terminal 2: PowerShell (use `Invoke-RestMethod`, not `curl.exe` — see Lesson #43).

**Step 1 — Free port 5000:**
```
Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

**Step 2 — Login:**
```
$login = Invoke-RestMethod "http://localhost:5000/api/v1/auth/login" -Method POST -ContentType "application/json" -Body '{"email":"customer@test.local","password":"password123"}'
$tok = "Bearer $($login.data.tokens.accessToken)"
```

**Step 3 — Address:**
```
$addr = Invoke-RestMethod "http://localhost:5000/api/v1/addresses" -Headers @{Authorization=$tok}
$addrId = $addr.data.addresses[0].id
```

**Step 4 — Cart add:**
```
$cart = Invoke-RestMethod "http://localhost:5000/api/v1/cart/items" -Method POST -ContentType "application/json" -Headers @{Authorization=$tok} -Body '{"serviceId":"6aaaef3a28f2c7fb254dc26e","formData":{"serviceType":"deep_clean","residenceType":"2_bedroom","whenNeeded":"within_week","details":"Test note"}}'
```

**Step 5 — Submit:**
```
$qr = Invoke-RestMethod "http://localhost:5000/api/v1/quote-requests" -Method POST -ContentType "application/json" -Headers @{Authorization=$tok} -Body (@{addressId=$addrId;customerNote="Test note"}|ConvertTo-Json)
```

**Negative tests:** empty cart → 422 `CART_EMPTY` · foreign address → 404 · cross-city → 422 `ADDRESS_CITY_MISMATCH` · all items rejected → 422 `ALL_ITEMS_REJECTED`

---

## 11. PHASE 6 MODERATION PIPELINE

### Architecture
Service-layer library in `shared/moderation/moderate.ts`. Three public functions:
1. `moderateText(text, surface)` — pure scan, no I/O
2. `moderateTextAndLog(text, surface, { userId })` — scan + write `ModerationLog`
3. `backfillModerationEntity(logId, entityType, entityId)` — link log after entity insert

### Detection algorithm
Normalize → run patterns against raw + normalized → dedupe → redact end-to-start → action (`allowed` / `redacted` / `rejected`; rejected at 3+ high-severity findings).

### Rules inventory (23 rules)
`contact.{email,phone,url}`, `contact.social.*` (7), `contact.messaging.*` (6), `contact.obfuscation.*` (3), `payment.{off_platform,named_processor}`, `sensitive.{credit_card,national_id}`.

### Deferred
Cart item `formData` text/textarea fields not yet moderated.

---

## 12. PHASE 7 MATCHING ENGINE & WORKER (VERIFIED END-TO-END)

### Flow
1. Customer submits cart → `submitCartAsQuoteRequest` persists QR → **Step 9** `enqueue('matching.distribute_lead', ...)` (non-fatal)
2. Worker picks up job
3. Handler loads QR (cityId, refNumber) + City (radius km → meters)
4. `runMatchingForQuoteRequest` iterates items → `findCandidates` ($geoNear) → `isEligible` filter → score → top-3 → `insertAssignments`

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
- Returns `CandidateProvider[]`

### State machine — `VALID_TRANSITIONS`
```
assigned    → notified | expired | declined
notified    → viewed   | expired | declined
viewed      → quoted   | expired | declined
quoted      → shortlisted | won | lost | expired
shortlisted → won | lost | expired
won | lost | expired | declined → []  (terminal)
```

`applyStateTransition(id, toState, actor, metadata, deps)`:
1. Read current → capture `fromState`
2. Validate transition (throws on illegal)
3. Stamp `notifiedAt` / `viewedAt` / `closedAt`
4. Update assignment (atomic)
5. Append `LeadEvent` (update-first, event-second — recoverable failure direction)

### Producer — `bullmq-producer.ts`
- ioredis connection (TCP) — separate from HTTP cache client
- Cached Queue instances on `globalThis`
- `enqueue(name, payload, options)` — typed via `JobPayloadMap`
- `defaultJobOptions`: `attempts: 3`, exponential backoff, `removeOnComplete: { age: 24h, count: 1000 }`, `removeOnFail: { age: 7d }`
- Colon validation on `idempotencyKey`

### Worker bootstrap — `index.ts`
**Startup order:** env → logger → Mongo → Redis → Workers → signal handlers
**Shutdown order:** `Worker.close()` (races 25s timeout) → `closeRedis()` → `disconnectDatabase()` → `process.exit`

### Deep-import coupling (flagged for Phase 8.5)
Worker imports from `@businessplus/api/src/...`. Extraction to `packages/shared-matching/` scheduled.

### End-to-end verified
- REF-JB00003 (08:00:48): `totalAssigned: 3, shortfallCount: 0`
- REF-JB00004 (08:14:45): `totalAssigned: 3, shortfallCount: 0`

---

## 13. PHASE 8.1 PROVIDER ONBOARDING

### What shipped
- **`ProviderProfile` model** — 1:1 with `User` (role `provider`), unique on `userId`
  - Fields: `userId`, `cityId`, `services[]`, `location` (GeoJSON Point), `serviceRadiusKm`, `rating`, `ratingCount`, `completedJobs`, `tier`, `status`, `lastLeadAt`
  - Indexes: `user_id_unique`, `city_status_services`, `location_2dsphere`, `status_tier`
- **Provider repository** — CRUD + narrow setters + hard-delete for admin rollback
- **Provider service** — wire mapping, `createStubForProvider`, PATCH semantics
- **Provider controller** — `GET /provider/profile`, `PATCH /provider/profile`
- **Provider routes** — `authenticate → authorize('provider') → handler`
- **`/provider` router** — mounted in `routes/index.ts`
- **Auth integration** — `register(input, city)` — for `role: 'provider'`, auto-creates stub profile. On failure, rolls back the User (hard delete) and throws 500.
- **`deleteUserById`** — compensating action only in `auth.repository.ts`
- **`seed-providers.ts`** — 6 test providers
- **`migrateStaleIndexes()`** — self-healing migration in `seed-admin.ts`

### Provider status semantics
- `active` — matchable
- `paused` — provider self-service; not matchable
- `suspended` — platform action; not matchable

Distinct from `User.status` (which governs login capability).

---

## 14. PHASE 8.2 PROVIDER LEAD ENDPOINTS (VERIFIED)

### What shipped
- **`matching.service.ts`** — three new public functions:
  - `listProviderLeads(userId, input)` — paginated, tier-masked
  - `getProviderLeadDetail(assignmentId, userId)` — ownership-scoped, 404 on foreign
  - `declineLeadAsProvider(assignmentId, userId, reason)` — idempotent state transition
  - Private helpers: `loadQuoteRequestMap`, `toProviderLeadView`, `toMaskedAddress`
  - `FALLBACK_DEPS` — console-backed logger for HTTP path
- **`matching.controller.ts`** — three handlers + Zod schemas (`listProviderLeadsQuerySchema`, `providerLeadIdParamSchema`, `declineLeadBodySchema`)
- **`matching.routes.ts`** — `matchingLeadRouter` mounted at `/leads` from `provider.routes.ts`
- **`provider.routes.ts`** — added `providerRouter.use('/leads', matchingLeadRouter)`

### Tier masking (Phase 8.2 approximation)
- `full` — all fields visible (street address, customer note, formData)
- `limited` — street-level address nulled; formData and note visible
- `inactive` — street-level nulled, formData empty, note hidden

Source: `ProviderProfile.tier` directly. Phase 8.4's entitlement service will replace this with a composed decision.

### Ownership discipline
Foreign assignment yields 404, not 403. Same discipline as customer-scoped reads — never leak existence.

### Verified smoke
- Login `provider1@test.local` → 2 leads (`REF-JB00003`, `REF-JB00004` items)
- Detail view unmasked (full tier)
- `canRespond: true` for assigned state

---

## 15. PHASE 8.3 ADMIN MATCHING RERUN (VERIFIED)

### What shipped
- **`admin/matching.admin.service.ts`** — `requestMatchingRerun(input, adminId)`:
  - Verifies QR exists + item exists on QR
  - Nonce-based idempotency key (unlike customer path — reruns are legitimately repeatable)
  - Non-fatal posture does NOT apply here — Redis failure = 500
  - Returns `RequestMatchingRerunResult` (jobId, quoteRequestId, itemId, refNumber, enqueuedAt)
- **`admin/matching.admin.controller.ts`** — one handler + `rerunMatchingBodySchema`
- **`admin/matching.admin.routes.ts`** — router mounted at `/admin/matching`
- **`routes/index.ts`** — `routes.use('/admin/matching', matchingAdminRouter)`
- **`worker/jobs/matching.job.ts`** — added `handleRerunForItem` (returns `ItemMatchResult | null`; null = permanent failure)
- **`worker/index.ts`** — added `case 'matching.rerun_for_item'` in the processor switch

### Verification of idempotency
Admin rerun for `REF-JB00003`:
- `candidateCount: 1` (was 4 in initial run — p1/p2/p3 already held non-terminal assignments, p4 excluded by rating floor)
- `eligibleCount: 0`, `assignedCount: 0`, `shortfall: true`
- **Correct behavior** — the engine refuses to double-assign

### Verified smoke
- No token → 401
- Customer token → 403 `AUTH_INSUFFICIENT_ROLE`
- Admin token → 200 with receipt
- Worker processed cleanly (`matching.rerun.completed` logged)

---

## 16. PHASE 8.4 SUBSCRIPTION MODELS & REPOSITORY (IN PROGRESS)

### Files 1–4 delivered (typecheck clean, not yet referenced)

**File 1 — `Subscription.model.ts`:**
- Fields: `providerId`, `tier`, `status`, `billingPeriod`, `pricePerPeriod` (Money), `responsesUsed`, `responseLimit`, `paypalSubscriptionId`, `startedAt`, `currentPeriodEndsAt`, `cancelledAt`, `expiresAt`
- **One-active-per-provider** enforced via `{ providerId: 1 }` unique + `partialFilterExpression: { status: 'active' }`
- **`paypalSubscriptionId` partial-unique** on `{ $type: 'string' }` — nulls unconstrained (comp/launch subs)
- **Indexes:** `active_provider_unique`, `provider_history`, `active_period_ending`, `paypal_subscription_unique`

**File 2 — `CreditWallet.model.ts`:**
- Fields: `providerId`, `balance`, `totalPurchased`, `totalConsumed`
- **`balance: { min: 0 }` is a backstop, not the real gate** — the authoritative check is a conditional atomic update
- **Indexes:** `provider_wallet_unique`, `positive_balance` (partial on `{ balance: { $gt: 0 } }`)
- No `versionKey` — wallets are updated via `$inc` only

**File 3 — `CreditLedger.model.ts`:**
- Fields: `walletId`, `providerId`, `reason`, `delta`, `balanceAfter`, `referenceType`, `referenceId`, `idempotencyKey`
- **Append-only:** `timestamps: { createdAt: true, updatedAt: false }` — no `updatedAt`, immutable by design
- **`idempotencyKey` unique** — the retry guard
- `delta !== 0` validator (integer, non-zero)
- **Indexes:** `idempotency_unique`, `wallet_history`, `provider_history`, `reason_recent`

**File 4 — `subscription.repository.ts`:**
- **Subscription:** `findActiveSubscription`, `findSubscriptionById`, `listSubscriptionHistory`, `createSubscription`, `updateSubscriptionStatus`, `renewSubscriptionPeriod`, `incrementResponsesUsed`
- **Wallet:** `findWalletByProviderId`, `createWallet`, `debitWalletAtomically` ($gte guard + `$inc`), `creditWalletAtomically`
- **Ledger:** `findLedgerByIdempotencyKey`, `listLedgerByWallet`, `insertLedgerEntry` (handles E11000 → returns existing, `created: false`)
- `isDuplicateKeyError` local helper

### Design invariants encoded

1. **Atomic `$inc` only** for wallet balance — never read-modify-write
2. **`$gte` guard on debit** — atomic "insufficient balance" signal (returns `null`, not throws)
3. **Counters bumped in same `$inc` as balance** — accounting invariant `purchased - consumed === balance` never transiently violated
4. **`insertLedgerEntry` handles E11000 by returning existing row** — retries are idempotent no-ops
5. **`renewSubscriptionPeriod` resets `responsesUsed` in same `$set`** — new period starts with fresh quota, no mid-renewal observation sees "new period, old usage"

---

## 17. SEED COMMANDS

From repo root, in order:
```
npm run seed:admin      --workspace=@businessplus/api
npm run seed:geo        --workspace=@businessplus/api
npm run seed:catalog    --workspace=@businessplus/api
npm run seed:providers  --workspace=@businessplus/api
```

Ad-hoc scripts: `npx tsx --env-file=./.env apps/api/src/scripts/<script>.ts`

**Expected output of `seed:providers` first run:**
```
seed:providers complete { usersCreated: 6, usersReused: 0, profilesCreated: 6, profilesUpdated: 0, activeInDubai: 4 }
```

**Re-run:** `usersReused: 6, profilesUpdated: 6`.

---

## 18. KNOWN ISSUES / OPEN ITEMS

1. **`UPSTASH_REDIS_URL` (HTTP cache) still placeholder** — `your-db.upstash.io` errors on cache reads/writes. Non-fatal.
2. **Cloudinary URL builder deferred.**
3. **Web/Mobile skeletons only.**
4. **Cart item `formData` fields not yet moderated** — Phase 6 follow-up.
5. **OCR scan not yet integrated.**
6. **`'flagged'` ModerationAction reserved, never emitted.**
7. **Atlas M0 `_id_` index corruption** — occurred once. Fix: drop collection, restart, re-seed.
8. **Access token TTL 15 min** — long smoke tests hit 401. Re-login mid-test.
9. **`tierAtAssignment` typed `string`** — tighten once a `ProviderTier` union is formalized.
10. **`TerminalLeadState` duplicated in 3 places** — extract to `shared-config` in Phase 8.5.
11. **`matching.service.ts` imports `QuoteRequest` directly** — quote-request repository lacks a system-scoped `findById(id)`.
12. **Worker deep-imports from `@businessplus/api/src/...`** — Phase 8.5 refactor to `packages/shared-matching/`.
13. **`matching.distribute_lead` returns `matchedProviderCount: 0`** — async worker produces the real number; reserved for future polling.
14. **`PlatformConfig.model.ts` does not exist** — Phase 8.4 files 5+ depend on it (see Section 19).
15. **`Entitlement` contract exists but no service composes it** — pending Phase 8.4 files 5–6.
16. **`ProviderProfile.tier` masking is a Phase 8.2 approximation** — will be replaced by composed `Entitlement.tier` in Phase 8.4.
17. **`ProviderProfile.tier` sync from `Subscription.tier`** not yet wired — pending Phase 8.4 file 6.
18. **`EADDRINUSE` observed on repeated API restart** — a stale process from prior session holds port 5000. The "new" API exits but the old one keeps serving. Force-kill via the `Get-NetTCPConnection` command if needed.
19. **`matching.rerun_for_item` first attempt at `08:53`** failed with "unknown job name" before the worker handler was added — the failed job is parked in Redis's failed bucket. Harmless; not cleaned up.

---

## 19. NEXT IMMEDIATE STEPS (Phase 8.4 files 5–7, then 8.5)

### Blocker: `PlatformConfig.model.ts` does not exist

The `entitlement.service.ts` (Phase 8.4 file 6) needs to read `PlatformConfig` for `platformMode`, `subscriptionEnabled`, `creditSystemEnabled`, `isQuoteRequestFree`. The **contract exists** (`packages/shared-types/src/platform-config.ts` — `PlatformConfig`, `PlatformMode`, `MatchingWeights`, `PlatformModePreset`, `UpdatePlatformConfigInput`), but the **Mongoose model has never been written**.

Three options were considered at end of session:

| Option | Approach |
|---|---|
| **A — Write `PlatformConfig.model.ts` first** | Proper layering. +1 file. Entitlement is honest about platform state from day one. **Recommended.** |
| **B — Hard-code launch-mode defaults in entitlement** | Faster, but entitlement lies about platform state until Phase 12. Every consumer gets launch-mode behavior regardless of real mode. |
| **C — Read `platformMode` from env** | Half-way — honest at boot, but env-vs-DB duality is a bug source in Phase 12. |

**Recommendation: Option A.**

### Phase 8.4 remaining file order

**File 5** — `apps/api/src/shared/models/PlatformConfig.model.ts` 🆕
- Singleton document (well-known `_id`, e.g. `'singleton'`)
- Fields from `PlatformConfig` contract
- `matchingWeights` embedded (uses `MatchingWeights` type)
- Schema: `platformMode` enum, `isQuoteRequestFree`, `subscriptionEnabled`, `creditSystemEnabled`, `defaultCitySlug`, `defaultCurrency`, `expectedQuoteCount`, `leadExpiryHours`, `quotationValidityDays`, `enableOcrScan`, `enableGuestQuoteRequests`, `autoApproveProviders`, `lastModeChangeByUserId`, `lastModeChangedAt`
- Seed: singleton doc created by a `seed:config` script or in-line in `seed-admin.ts`

**File 6a** — `apps/api/src/modules/subscription/entitlement.service.ts` 🆕
- `computeEntitlement(providerId, platformConfig)` → `Entitlement` (contract exists in `subscription.ts`)
- Reads `ProviderProfile.tier` + active `Subscription` + `CreditWallet.balance` + `PlatformConfig` flags
- Returns `{ providerId, tier, canViewLeads, canRespond, responsesRemaining, creditBalance, upgradePrompt }`

**File 6b** — `apps/api/src/modules/subscription/subscription.service.ts` 🆕
- Orchestrates credit debit + ledger insert with rollback semantics
- `consumeCreditForQuotation(providerId, quotationId)` — atomic debit + ledger insert
- `grantCredits(providerId, amount, reason, idempotencyKey)` — admin / promotional
- Subscription lifecycle: create, cancel, renew, expire

**File 7 (may be deferred to Phase 10)** — `subscription.controller.ts` + `subscription.routes.ts`
- Depends on PayPal integration for real checkout flows
- For now, only `GET /subscriptions/me` may be warranted

### After Phase 8.4 → Phase 8.5

**Phase 8.5 — Shared-matching extraction:**
1. `packages/shared-matching/package.json` + `tsconfig.json` 🆕
2. Move `matching.service.ts` + `matching.repository.ts` + 3 model files (`LeadAssignment`, `LeadEvent`, `ProviderProfile`) from `apps/api/src/` to `packages/shared-matching/src/`
3. Update API imports; update worker imports; remove `@businessplus/api` from worker deps
4. Extract `TerminalLeadState` to `shared-config`
5. Re-verify: `npm run typecheck` in both `@businessplus/api` and `@businessplus/worker`

### After Phase 8.5 → Phase 9 (Quotations)

Phase 9 is the next major feature: providers respond to leads with quotations. This is the first phase where entitlement checks gate a real business action.

---

## 20. CODEBASE RULES (HARD CONSTRAINTS)

### AI Execution Rules
- **ONE FILE PER TURN** — with a documented exception: when two files are coupled (one cannot compile without the other), deliver both together and flag the coupling.
- **FULL-FILE OUTPUTS ONLY.** No snippets, no `// ... rest unchanged`. Replacing means re-emitting the entire file.
- **FOLDER / FILE / FULL PATH header** on every delivered file. Prefix with 🆕 NEW or 🔁 EXISTING.
- **VERIFY EVERY STEP.** Every file ships with `npm run typecheck --workspace=<workspace>`.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't yet exist.
- **NO ESSAYS.** Short design notes only.
- **NEVER give partial code.**
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** The entire handoff document must be delivered inside a single fenced `markdown` code block so it can be copied in one action. Do NOT split across turns. Do NOT narrate around it. **Do NOT truncate the fence — the closing ` ```` ` must be present.**
- **PATH FORMAT:** Always repo-root-relative (`apps/api/src/...`), never absolute (`C:\Users\...`).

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

### Import Rules
| Usage | Import form |
|---|---|
| `Types.ObjectId` as TYPE only | `import type { Types } from 'mongoose'` |
| `new Types.ObjectId()` as VALUE | `import { Types } from 'mongoose'` |

### ApiError Usage
Constructor: `new ApiError(message, options)`. Never single-object form.

| Status | Factory |
|---|---|
| 400 | `ApiError.badRequest(msg, opts)` |
| 401 | `ApiError.unauthorized(msg?, opts)` |
| 403 | `ApiError.forbidden(msg?, opts)` |
| 404 | `ApiError.notFound(msg?, opts)` |
| 409 | `ApiError.conflict(msg, opts)` |
| 422 | `ApiError.unprocessableEntity(msg, errors[], opts)` — errors is middle arg |
| 429 | `ApiError.tooManyRequests(msg?, opts)` |
| 500 | `ApiError.internal(msg?, opts)` |
| 502 | `ApiError.badGateway(msg?, opts)` |
| 503 | `ApiError.serviceUnavailable(msg?, opts)` |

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
- Mongoose `autoIndex: false` — indexes built by seed/migration scripts
- `sparse: true` NEVER on fields with defaults — use `partialFilterExpression`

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

## 21. CRITICAL LESSONS FROM PHASES 1–8.4

### Phases 1–6 (unchanged)
1. `baseUrl` deprecated in TS 5.9 → prefix paths with `./`
2. Files saved to wrong folder → verify path
3. `require` in ESM → top-level `import` only
4. Mongoose 8 `models` type-only → `import mongoose from 'mongoose'`; use `mongoose.models.X`
5. **`sparse: true` unique on `default: null` → E11000 → use `partialFilterExpression`.**
6. Refresh token payload too narrow → full `JwtPayload` shape on both
7. `findById` didn't `.select('+passwordHash')` → explicit `.select('+field')`
8. `shared-config` missing `"type": "module"` → add it
9. Global middleware mounted per-router → mount ONCE at `/api/v1`
10. Wire shape ≠ storage shape → service layer converts
11. Files saved to `shared/models/<feature>/` → folder discipline
12. Static route shadowed by param route → static BEFORE param
13. Unused import fails `noUnusedLocals` → validation in routes file
14. Duplicate export → no bottom re-export block
15. `Mixed` field needs structural validator → custom validator
16. `import type { Types }` used as value → TS1361 → use runtime import
17. `new ApiError({...})` single-object form → use static factories
18. Atlas M0 `_id_` index corruption → drop collection, restart, re-seed
19. Hand-transcribed ObjectIds → pull from API response into PowerShell var
20. `tsx` in scripts context → `npx tsx --env-file=./.env ...` from repo root
21. Refresh TTL 15 min → re-login mid-test on 401
22. `curl -i` output cannot be parsed → do NOT use `-i` when saving to file
23. Moderation is a library, not middleware
24. Back-fill pattern for audit logs
25. Severity classification is compiler-enforced
26. Backward-compatible contract widening beats sentinel values
27. `$auth` vs `$token` PowerShell mixup
28. `tsx` + `process.exit(0)` races pino flush

### Phase 7
29. **Contracts beat handoff sketches.**
30. **Domain fields belong on their own model, not on `User`.**
31. **`as const satisfies Record<K, V>` creates a union-of-tuples that breaks `.includes()`.** Fix: annotate the lookup result as the widened element type.
32. **`@types/node` auto-discovery fails in npm workspaces.** Declare `"types": ["node"]`.
33. **Audit trail write order: update-first, event-second.**
34. **BullMQ requires `maxRetriesPerRequest: null` and `enableReadyCheck: false` on the ioredis connection.**
35. **Producer idempotency keys must not contain `:`.**
36. **POC deep imports beat premature extraction — but only when SAFE and DOCUMENTED.**
37. **`pino-pretty` is a dev-only dependency.**
38. **Worker `--env-file` is a no-op on Railway/Render.**
39. **PowerShell does not accept bash-style `VAR=value command`.** Edit `.env` directly.
40. **`setTimeout(...).unref()` in a `Promise.race` shutdown timer.**

### Phase 8.1
41. **Upstash REST URL ≠ Upstash TCP URL.** Different tabs of the same database. BullMQ requires TCP (`rediss://...:6379`); HTTP (`https://...`) is only for `@upstash/redis`.
42. **`createIndexes()` will NOT rebuild an index whose name matches but options differ.** Raises `IndexKeySpecsConflict` (code 86). Safe pattern: detect stale shape → `dropIndex(name)` → `createIndexes()`. Encapsulate in `migrateStaleIndexes()`.
43. **`Invoke-RestMethod` beats `curl.exe` in PowerShell smoke tests.** Native cmdlets avoid quote-stripping bugs, return parsed objects directly.
44. **Never trust a multi-line paste in PowerShell.** Complex quoted strings split across paste lines corrupt the command buffer. Paste one line at a time.
45. **The customer access token expires in 15 minutes.**
46. **Compensating rollback needs hard-delete when soft would lock a unique index.** Add `deleteUserById` as a narrow, documented function.
47. **Register flow coupled to geo context.** `authService.register(input, city)`.
48. **Delivery format is non-negotiable: handoffs ship as one fenced markdown block, fence closed.**

### Phase 8.2
49. **Tier masking belongs in the service, not the controller.** The controller returns the wire shape as-is; the service is where `ProviderProfile.tier` is read and applied.
50. **Ownership scoping is 404-not-403.** Same discipline as customer-scoped reads — never leak existence of foreign resources.
51. **Batched QR load on list endpoints.** Deduplicate parent IDs, then one `find({ $in })`. Avoids N+1.
52. **`Invoke-RestMethod` variable scope is per-terminal.** PowerShell variables don't cross terminal tabs. Re-login in the tab you'll run authenticated commands from.

### Phase 8.3
53. **Reruns use a nonce idempotency key, not a stable one.** A stable key (like the customer submission's `match-distribute-{qrId}`) would silently dedupe legitimately repeated admin reruns. Append a fresh `ObjectId` nonce.
54. **Non-fatal posture is context-specific.** Customer submission enqueue = non-fatal (Redis outage must not fail the customer). Admin rerun enqueue = fatal (the entire purpose is to enqueue; failure should surface as 500).
55. **Verification-before-enqueue prevents admin footguns.** Load the QR, then verify the item exists on it — two failure modes, both 404, distinguished by `code`.
56. **`authorize('admin')` before `validateBody`** — the endpoint's existence is admin-only knowledge; reject at the role gate before parsing input.

### Phase 8.4
57. **Partial unique index on `{ providerId }` + `status: 'active'`** — permits history while enforcing one active subscription. Same primitive as `googleId`'s fix.
58. **`balance: { min: 0 }` is a backstop; the atomic `$gte` guard is the real gate.** Schema validators cannot express "balance >= amount being debited" atomically; the conditional update is the correct primitive.
59. **Counter fields bumped in the same `$inc` as `balance`.** The accounting invariant `purchased - consumed === balance` is never transiently violated.
60. **`insertLedgerEntry` handles E11000 by returning the existing row.** The unique `idempotencyKey` index is the atomic arbiter; check-then-insert races.
61. **`renewSubscriptionPeriod` resets `responsesUsed` in the same `$set`.** No mid-renewal observation sees "new period, old usage count".
62. **Trailing `void` reference satisfies `noUnusedLocals` for documentation-only type imports.** Remove both the `void` line and the imports if you prefer to drop them.
63. **`PlatformConfig.model.ts` was never written.** The contract exists (`platform-config.ts`), but the model is a Phase 8.4 file 5 dependency. Missing-model is a real blocker for entitlement.

---

## 22. DEVELOPMENT WORKFLOW (PowerShell Recipes)

**Terminal 1 — Worker:** `npm run dev --workspace=@businessplus/worker`
**Terminal 2 — API:** `npm run dev --workspace=@businessplus/api`
**Terminal 3 — Commands:**

**Free port 5000:**
```
Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

**Login + capture token (one line):**
```
$login = Invoke-RestMethod "http://localhost:5000/api/v1/auth/login" -Method POST -ContentType "application/json" -Body '{"email":"customer@test.local","password":"password123"}'; $tok = "Bearer $($login.data.tokens.accessToken)"; "token length: $($tok.Length)"
```

**POST with JSON body:**
```
Invoke-RestMethod "http://localhost:5000/api/v1/..." -Method POST -ContentType "application/json" -Headers @{Authorization=$tok} -Body '{"key":"value"}'
```

**Rules:**
- Never multi-line PowerShell. One command per line.
- Prefer `Invoke-RestMethod` over `curl.exe` for JSON bodies.
- Use `curl.exe` (not `curl`) only when you need raw HTTP status.
- Never hand-type ObjectIds.
- After every file save: `npm run typecheck --workspace=<workspace>`. Silent = success.
- **Setting env vars: edit `.env` directly.**
- **Verify no old worker is running before starting a new one.**
- **Variables are per-terminal.** Re-login in the tab you'll use.

---

## 23. LOCKED ARCHITECTURAL DECISIONS

1. Multi-tenancy = Model A — city-scoped, no `tenantId`
2. GeoIP = Vercel headers; fallback = `PlatformConfig.defaultCitySlug`
3. OAuth = Google only, OIDC ID token verification
4. Password hashing = `bcryptjs` cost 10 with `needsRehash()`
5. Money = integer minor units + ISO code
6. Hosting = Vercel Hobby + Atlas M0 + Upstash + Cloudinary free
7. Background jobs = BullMQ on Railway/Render — NEVER Vercel
8. `platformMode` = `launch → soft_launch → monetized → maintenance`
9. Session = single refresh token per user
10. Refresh = dual (cookie + body); body takes precedence
11. Workspace tsconfigs = minimal shape only (+ `types: ["node"]` where needed)
12. `shared-types` = zero-runtime types only
13. `shared-config` = runtime constants; requires `"type": "module"` + `"exports"`
14. `apps/api` and `apps/worker` = ESM only
15. Never `sparse: true` on fields with defaults — use `partialFilterExpression`
16. `asyncHandler` wraps every async route handler
17. `optionalAuthenticate` + `geoContext` mounted ONCE globally
18. Category + Service are GLOBAL; availability in `ServiceArea`
19. `formSchema`/`formData` = `Mixed` with structural validators
20. Two-step queries (no `$lookup`) for catalog joins
21. DELETE = soft delete
22. PATCH with empty body = 422
23. Cart is one-per-user, city-locked on first add
24. QuoteRequest refNumber = `REF-JB` + 5-digit zero-padded seq
25. Counter uses String `_id`
26. Submission flow: soft validation with per-item warnings
27. Cart deleted after successful submission, NOT on failure
28. Cloudinary URL builder deferred
29. Wire contract exposes `id` (virtual)
30. Never hand-write ObjectIds in test commands
31. Moderation is a library in `shared/moderation/`
32. Moderation log write is loud-fail; entity back-fill is best-effort
33. Severity classification is compiler-enforced via `MODERATION_RULE_META`
34. `'flagged'` ModerationAction reserved, not emitted
35. `QuoteRequestWarning.itemId`/`serviceName` are nullable — no sentinels
36. **Lead distribution uses flat `LeadAssignment` rows.**
37. **Provider-domain fields live on `ProviderProfile`, never on `User`.**
38. **Queue transport = BullMQ over ioredis (TCP) to Upstash.**
39. **Worker startup order: env → logger → Mongo → Redis → Workers → signal handlers.**
40. **Worker graceful shutdown races `Worker.close()` against a 25s timeout.**
41. **`matching.service.ts` accepts `MatchingDeps` (logger + weights + `now()`) via DI.**
42. **`MATCH_TARGET_SIZE = 3` is a constant, not config.**
43. **`findCandidates` uses `$geoNear` (aggregation), not `$near` (find).**
44. **`matching.distribute_lead` enqueue is non-fatal in the submission flow.**
45. **Worker deep-imports from `@businessplus/api/src/...` are a documented POC compromise.** Extracted in Phase 8.5.
46. **Handoff documents ship as ONE fenced `markdown` block.**
47. **Role authorization uses `authorize(...roles)` factory.** Distinct error codes: `AUTH_INSUFFICIENT_ROLE` for role mismatch, `AUTH_REQUIRED_FOR_AUTHORIZE` for missing user.
48. **Provider registration auto-creates a stub `ProviderProfile`.** On failure, hard-delete the just-created User.
49. **`ProviderProfile.status` is distinct from `User.status`.**
50. **Index migrations run inside `seed-admin.ts` via `migrateStaleIndexes()`.**
51. **`Invoke-RestMethod` is the preferred smoke-test client on Windows.**
52. **Path format in all AI responses: repo-root-relative.**
53. **Tier masking is a service-layer concern, not a controller concern.** The wire contract declares the masked shape; the service decides what to hide.
54. **Admin surfaces live in `modules/admin/` even for one route.** Trust boundary is visible at the folder level. Phase 13 adds sibling mounts at sibling URLs.
55. **Reruns use nonce idempotency keys.** Different from customer submission (stable key). Reason: admin reruns are legitimately repeatable.
56. **Non-fatal posture is context-specific.** Customer enqueue: non-fatal. Admin enqueue: fatal.
57. **`Subscription` uses a partial unique index (`{ providerId }` + `status: 'active'`).** Same primitive as `googleId`. History is permitted; double-active is forbidden.
58. **`CreditWallet.balance: { min: 0 }` is a backstop.** The atomic `$gte`-guarded debit is the real "insufficient funds" gate.
59. **Wallet balance and accounting counters are incremented in the same `$inc`.** No transient invariant violations.
60. **`CreditLedger.idempotencyKey` unique is the atomic retry guard.** `insertLedgerEntry` handles E11000 by returning the existing row.
61. **`PlatformConfig` model is a Phase 8.4 file 5 dependency.** Its absence is the current entitlement-service blocker.
62. **File-mount ordering under `/admin/*` follows the trust boundary, not the URL prefix.** `/admin/matching` is its own file; Phase 13's `/admin/users`, `/admin/catalog` will be siblings.

---

## 24. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0–8.3 complete and verified end-to-end. Phase 8.4 files 1–4 landed (Subscription, CreditWallet, CreditLedger models + subscription.repository.ts), typecheck clean. Next: Phase 8.4, File 5 — `apps/api/src/shared/models/PlatformConfig.model.ts`. Before writing, ask me to upload: `packages/shared-types/src/platform-config.ts` (if not already in context). The contract exists; the model is the blocker for entitlement.service.ts. Follow the ONE FILE PER TURN rule and FOLDER/FILE/FULL PATH header format. Path format must be repo-root-relative.

**Context budget:** Start a fresh chat every 8–12 files. Re-paste this document at the top of each new chat.

**Next handoff trigger:** After Phase 8.5 (shared-matching extraction) lands, produce `handoff_v11.md` — fold in v10 + Phase 8.4 files 5–7 + Phase 8.5 + Phase 9 kickoff (quotations), keep every locked decision and lesson, update the folder tree, append new lessons.

---

*End of handoff v10.0 — Single comprehensive document, nothing omitted. Total files built: ~185. Phases 0–8.3 complete and verified. Phase 8.4 files 1–4 delivered (three payment models + repository). Phase 8.2 provider lead endpoints verified end-to-end (`totalItems: 2`, `streetAddress: Sheikh Zayed Road, Building 123`, `distanceMeters: 716.95`). Phase 8.3 admin matching rerun verified end-to-end (`matching.rerun.completed { candidateCount: 1, assignedCount: 0, shortfall: true }` — correct idempotency on a fully-matched item). The current blocker for Phase 8.4 file 6 (entitlement service) is the missing `PlatformConfig.model.ts` — File 5 will close that gap. Handoff delivery format: one fenced markdown block, fence closed, no splitting.*