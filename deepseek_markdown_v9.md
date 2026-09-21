# BusinessPlus — Context Handoff File v9.0

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 9.0 | Last updated: End of Phase 8.1 — provider onboarding shipped, matching engine verified end-to-end.
> Save as `handoff_v9.md` at the repo root. Delete `handoff_v8.md`. This is the ONLY handoff file you need.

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
14. Seed Commands
15. Known Issues / Open Items
16. Next Immediate Steps (Phase 8.2 → 8.5)
17. Codebase Rules (Hard Constraints)
18. Critical Lessons From Phases 1–8.1
19. Development Workflow (PowerShell Recipes)
20. Locked Architectural Decisions
21. Resume Instructions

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
├── handoff_v9.md                      ← THIS FILE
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
│   │       ├── matching.ts            ← Phase 7: LeadAssignment, LeadEvent, LeadState
│   │       ├── moderation.ts
│   │       ├── notification.ts
│   │       ├── payment.ts
│   │       ├── platform-config.ts     ← contains MatchingWeights
│   │       ├── provider.ts            ← Phase 8.1 NEW
│   │       ├── queues.ts              ← Phase 7: JobName, JobPayloadMap
│   │       ├── quotation.ts
│   │       ├── quote-request.ts
│   │       ├── review.ts
│   │       └── subscription.ts
│   │
│   ├── shared-config/                 ✅ COMPLETE (9 files)
│   │   └── src/                       — has "type": "module" + "exports" map
│   │       ├── pagination.ts
│   │       ├── constants.ts
│   │       ├── moderation-patterns.ts ← 23 rules + MODERATION_RULE_META
│   │       ├── matching-weights.ts    ← DEFAULT_MATCHING_WEIGHTS + 5 tunables
│   │       └── ... (5 more)
│   │
│   └── ui-tokens/                     ✅ COMPLETE (6 files)
│
└── apps/
    ├── api/                           ✅ PHASES 1–8.1 COMPLETE
    │   ├── package.json               ← includes seed:providers script
    │   ├── tsconfig.json
    │   ├── vercel.json
    │   ├── api/index.ts
    │   └── src/
    │       ├── app.ts
    │       ├── index.ts
    │       ├── routes/index.ts        ← MOUNTS ALL FEATURE ROUTERS (incl. /provider)
    │       ├── config/{env,database,redis}.ts
    │       ├── shared/
    │       │   ├── core/{ApiError,ApiResponse,asyncHandler}.ts
    │       │   ├── middleware/
    │       │   │   ├── errorHandler.ts
    │       │   │   ├── notFound.ts
    │       │   │   ├── requestContext.ts
    │       │   │   ├── validate.ts
    │       │   │   ├── authenticate.ts    ← authenticate, optionalAuthenticate, requireAuth
    │       │   │   ├── authorize.ts       ← Phase 8.1: authorize(...roles) factory
    │       │   │   └── geoContext.ts
    │       │   ├── moderation/moderate.ts            ← Phase 6
    │       │   ├── queue/bullmq-producer.ts          ← Phase 7
    │       │   ├── models/
    │       │   │   ├── User.model.ts              ← googleId index: partialFilterExpression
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
    │       │   │   └── ProviderProfile.model.ts   ← Phase 8.1 NEW
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── auth/              ✅ COMPLETE (Phase 8.1: stub + rollback)
    │       │   ├── geo/               ✅ COMPLETE
    │       │   ├── address/           ✅ COMPLETE
    │       │   ├── catalog/           ✅ COMPLETE
    │       │   ├── cart/              ✅ COMPLETE
    │       │   ├── quote-request/     ✅ COMPLETE
    │       │   ├── matching/          ✅ Phase 7 core complete
    │       │   │   ├── matching.repository.ts
    │       │   │   └── matching.service.ts
    │       │   │   └── (routes + controller — Phase 8.2, NOT YET)
    │       │   └── provider/          ✅ Phase 8.1 COMPLETE
    │       │       ├── provider.repository.ts
    │       │       ├── provider.service.ts
    │       │       ├── provider.controller.ts
    │       │       └── provider.routes.ts
    │       └── scripts/
    │           ├── seed-admin.ts        ← includes migrateStaleIndexes()
    │           ├── seed-geo.ts
    │           ├── seed-catalog.ts
    │           └── seed-providers.ts    ← Phase 8.1 NEW
    │
    ├── worker/                        ✅ PHASE 7 COMPLETE, VERIFIED END-TO-END
    │   ├── package.json               ← includes @businessplus/api dep (deep imports)
    │   ├── tsconfig.json              ← types: ["node"]
    │   └── src/
    │       ├── index.ts               ← BullMQ Worker + graceful shutdown
    │       ├── config/{env,database,redis}.ts
    │       ├── lib/logger.ts          ← pino instance
    │       └── jobs/matching.job.ts   ← `matching.distribute_lead` handler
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
1. `LeadAssignment.model.ts` — flat row per (quoteRequest, item, provider), `LeadState` machine, 4 indexes
2. `LeadEvent.model.ts` — append-only audit trail, 4 indexes
3. `ProviderProfile.model.ts` — provider domain fields, 4 indexes
4. `matching.repository.ts` — `$geoNear` candidate discovery, assignment/event I/O
5. `matching.service.ts` — 3-Match algorithm, pure scoring functions, DI, state transitions
6a. `bullmq-producer.ts` — ioredis producer, global-cached Queue instances, typed `enqueue()`
6b. `quote-request.service.ts` (modified) — Step 9 non-fatal enqueue
7a–7h. Worker workspace: `package.json`, `tsconfig.json`, `env.ts`, `redis.ts`, `database.ts`, `logger.ts`, `matching.job.ts`, `index.ts`

**Verified end-to-end (both submissions passed):**
- **REF-JB00003** at `08:00:48` — `candidateCount: 4, eligibleCount: 3, assignedCount: 3, shortfall: false, durationMs: 1071`
- **REF-JB00004** at `08:14:45` — `candidateCount: 4, eligibleCount: 3, assignedCount: 3, shortfall: false, durationMs: 871`
- Both produced `matching.job.completed { refNumber: ..., totalAssigned: 3, shortfallCount: 0 }`

### ✅ Phase 8.1 — Provider Onboarding (COMPLETE, typecheck clean, E2E verified)

**Delivered (16 files):**
| File | Purpose |
|---|---|
| `packages/shared-types/src/provider.ts` 🆕 | `ProviderProfileView`, `UpdateProviderProfileInput`, `ProviderStatus`, `ProviderPublicView` |
| `packages/shared-types/src/index.ts` 🔁 | Added `export * from './provider'` |
| `apps/api/src/shared/models/ProviderProfile.model.ts` 🆕 | Provider domain model |
| `apps/api/src/modules/provider/provider.repository.ts` 🆕 | CRUD + narrow setters |
| `apps/api/src/modules/provider/provider.service.ts` 🆕 | Wire mapping, stub creation, PATCH semantics |
| `apps/api/src/modules/provider/provider.controller.ts` 🆕 | HTTP handlers, Zod schemas |
| `apps/api/src/modules/provider/provider.routes.ts` 🆕 | Router with `authenticate + authorize('provider')` |
| `apps/api/src/routes/index.ts` 🔁 | Mount `/provider` |
| `apps/api/src/scripts/seed-providers.ts` 🆕 | 6 test providers with deliberate variation |
| `apps/api/src/scripts/seed-admin.ts` 🔁 | Added `migrateStaleIndexes()` self-healing migration |
| `apps/api/src/modules/auth/auth.repository.ts` 🔁 | Added `deleteUserById` (compensating action only) |
| `apps/api/src/modules/auth/auth.service.ts` 🔁 | `register(input, city)` + stub + rollback |
| `apps/api/src/modules/auth/auth.controller.ts` 🔁 | Passes `req.geo!.city` |
| `apps/api/src/shared/models/User.model.ts` 🔁 | `googleId` index: `partialFilterExpression` |
| `apps/api/src/shared/middleware/authorize.ts` | *(pre-existing)* Role-gating factory |
| `apps/api/package.json` 🔁 | Added `seed:providers` script |

**Verified:** Both workspaces typecheck clean. Provider seed runs idempotently (`activeInDubai: 4`). Auto-stub on provider registration wired with rollback.

### 🎯 Phase 8.2 → 8.5 (NEXT) — See Section 16

---

## 5. ROUTE AGGREGATOR (CRITICAL)

`apps/api/src/routes/index.ts`:

- Global: `routes.use(optionalAuthenticate)` → `routes.use(geoContext)`
- Feature routers: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`, **`/provider`** ← Phase 8.1
- **Commented future:** `/quotations` (9), `/reviews` (11), `/subscriptions` (8.4), `/payments` (10), `/notifications` (12), `/admin` (13)

**Rules:** Do NOT re-mount `optionalAuthenticate` or `geoContext` on feature routers. Handlers read `req.geo!` (justified by global mount). `authenticate` (strict) IS mounted per-route.

**Middleware order within feature routers:** `authenticate → authorize('role') → validateBody/Query/Params → handler`.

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

### Provider Profile (Phase 8.1 — LIVE)
GET `/provider/profile` 👤 · PATCH `/provider/profile` 👤

### Provider Leads (Phase 8.2 — NOT YET)
GET `/provider/leads` 👤 · GET `/provider/leads/:id` 👤 · POST `/provider/leads/:id/decline` 👤

### Admin Matching (Phase 8.3 — NOT YET)
POST `/admin/matching/rerun` 🛡️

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

### QuoteRequestWarning
```
{ itemId: string | null; serviceName: string | null;
  code: QuoteRequestWarningCode; message: string }
```

### Moderation unions (Phase 6)
- `ModerationFindingType = 'email' | 'phone' | 'url' | 'social_handle' | 'messaging_handle' | 'obfuscated_contact' | 'payment_redirect' | 'sensitive_data'`
- `ModerationSeverity = 'low' | 'medium' | 'high'`
- `ModerationAction = 'allowed' | 'redacted' | 'rejected' | 'flagged'` (`flagged` reserved)
- `ModerationSurface` — 9 values (see `moderation.ts`)

### Lead unions (Phase 7)
- `LeadState = 'assigned' | 'notified' | 'viewed' | 'quoted' | 'shortlisted' | 'won' | 'lost' | 'expired' | 'declined'`
- `QueueName = 'matching' | 'notifications' | 'ocr' | 'payments' | 'ratings' | 'maintenance'`
- Phase 7 uses `matching.distribute_lead`. Reserved: `matching.rerun_for_item`, `notifications.send_lead_assigned`, `maintenance.expire_leads`.

### Phase 7 wire types
- `LeadAssignment`, `LeadEvent`, `MatchingRunResult`, `ProviderLeadView`, `ProviderLeadAddressView`, `DistributeLeadJob`, `RerunMatchingJob`, `MatchingWeights`, `SubscriptionTier`

### Provider unions (Phase 8.1)
- `ProviderStatus = 'active' | 'paused' | 'suspended'`
- `ProviderProfileView`: `{ id, userId, cityId, services[], location: GeoPoint, serviceRadiusKm, rating, ratingCount, completedJobs, tier, status, lastLeadAt, createdAt, updatedAt }`
- `UpdateProviderProfileInput`: `{ services?, location?, serviceRadiusKm?, status? ('active'|'paused') }`
- `ProviderPublicView`: `{ id, name, avatarUrl, rating, ratingCount, completedJobs, cityId }`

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
- **`WORKER_REDIS_URL`** — real Upstash ioredis URL, verified live:
  ```
  rediss://default:<password>@daring-snipe-43962.upstash.io:6379
  ```
  - Region: Belgium (`europe-west1`), GCP, Free tier
  - API producer validates shape `redis://` or `rediss://`
  - Worker validates at boot via Zod
  - **Format must be TCP (`rediss://`), NOT the HTTP REST URL**

### Worker-only optional (with defaults)
- `LOG_LEVEL` — `fatal | error | warn | info | debug | trace | silent`, default `info`
- `WORKER_CONCURRENCY` — int `[1, 50]`, default `1`
- `WORKER_VERBOSE_JOB_LOGS` — `'true' | 'false'`, default `'false'`

### API-only optional (graceful degradation, placeholder)
- `UPSTASH_REDIS_URL` + `UPSTASH_REDIS_TOKEN` — **still placeholder `your-db.upstash.io`**
  - Cache calls log `[geo] cache read/write failed` — non-fatal, documented
  - **Fix deferred**: swap in the real REST URL from Upstash's "Redis Connect → REST" tab
- `GOOGLE_CLIENT_ID`, `CLOUDINARY_*`, `ENABLE_OCR_SCAN`

---

## 9. TEST DATA & CREDENTIALS

### Accounts
- `admin@businessplus.local` — role admin (created by `seed:admin`)
- `customer@test.local` — password `password123`
- `provider1@test.local` through `provider6@test.local` — password `password123` (created by `seed:providers`)

### Providers (Phase 8.1 seed — Dubai only)
| # | Email | Name | Location | Rating | Jobs | Status | Tier |
|---|---|---|---|---|---|---|---|
| 1 | provider1@test.local | Aisha Al Mansoori | ~1km NE | 4.8 (120) | 145 | active | full |
| 2 | provider2@test.local | Rajesh Kumar | ~5km NE | 4.9 (400) | 450 | active | full |
| 3 | provider3@test.local | Priya Sharma | ~12km NE | 0 (0) | 0 | active | full |
| 4 | provider4@test.local | Hassan Ibrahim | ~30km NE | 2.1 (40) | 42 | active | full |
| 5 | provider5@test.local | Fatima Al Zaabi | ~1km SW | 3.8 (20) | 22 | paused | limited |
| 6 | provider6@test.local | Omar Haddad | ~9km NE | 4.5 (80) | 95 | suspended | inactive |

**Eligible for Dubai deep-cleaning** (active + rating floor + offers service): **3 of 6** (providers 1, 2, 3).

### Geo
- Countries: `AE` (AED), `US` (USD), `NP` (NPR)
- Cities: Dubai `6aaae34f28f2c7fb254d640f` (60km), Abu Dhabi (90km), Kathmandu (25km), NYC (50km)

### Catalog
- Categories: `cleaning`, `plumbing`, `maintenance`
- Services (6): `deep-cleaning`, `regular-home-cleaning`, `plumbing-repair`, `water-heater-installation`, `ac-repair-and-service`, `electrical-maintenance`
- ServiceArea: 24 rows
- Deep Cleaning id: `6aaaef3a28f2c7fb254dc26e`

### Phase 5–8.1 Smoke Artifacts
- Address: `6aac2affc29017930c6cdcfc4`
- QuoteRequest 1 (Phase 5): `6aac3ba471525c45ac333960`, `REF-JB00001`
- QuoteRequest 2 (Phase 6): `6aad7a439d052a986b74ee57`, `REF-JB00002`, note redacted
- QuoteRequest 3 (Phase 7 E2E #1): `6aae412c686041e8933d26f2`, `REF-JB00003`, **totalAssigned: 3**
- QuoteRequest 4 (Phase 7 E2E #2): `6aae44716d0ec8adadfd51dc`, `REF-JB00004`, **totalAssigned: 3**
- Counter: `{ _id: 'quote_request_ref', seq: 4 }` → next is `REF-JB00005`

### Reference Number Format
`REF-JB` + 5-digit zero-padded seq → `REF-JB00001`, `REF-JB00002`, ...

---

## 10. PHASE 5 SMOKE TEST PLAYBOOK

Terminal 1: `npm run dev --workspace=@businessplus/api`. Terminal 2: PowerShell.

**Step 1 — Free port 5000:**
```
Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

**Step 2 — Login (PowerShell native, no curl file juggling):**
```
$login = Invoke-RestMethod "http://localhost:5000/api/v1/auth/login" -Method POST -ContentType "application/json" -Body '{"email":"customer@test.local","password":"password123"}'
$tok = "Bearer $($login.data.tokens.accessToken)"
```

**Step 3 — Fetch address:**
```
$addr = Invoke-RestMethod "http://localhost:5000/api/v1/addresses" -Headers @{Authorization=$tok}
$addrId = $addr.data.addresses[0].id
```

**Step 4 — Add cart item:**
```
$cart = Invoke-RestMethod "http://localhost:5000/api/v1/cart/items" -Method POST -ContentType "application/json" -Headers @{Authorization=$tok} -Body '{"serviceId":"6aaaef3a28f2c7fb254dc26e","formData":{"serviceType":"deep_clean","residenceType":"2_bedroom","whenNeeded":"within_week","details":"Test note"}}'
```

**Step 5 — Submit:**
```
$qr = Invoke-RestMethod "http://localhost:5000/api/v1/quote-requests" -Method POST -ContentType "application/json" -Headers @{Authorization=$tok} -Body (@{addressId=$addrId;customerNote="Test note"}|ConvertTo-Json)
```

**Negative tests:** empty cart → 422 `CART_EMPTY` · foreign address → 404 · cross-city → 422 `ADDRESS_CITY_MISMATCH` · all items rejected → 422 `ALL_ITEMS_REJECTED` · bad ObjectId → 422 Validation failed.

**Recovery from index corruption:** drop `quote_requests` and `counters` collections, restart, re-seed.

---

## 11. PHASE 6 MODERATION PIPELINE

### Architecture
Service-layer library in `shared/moderation/moderate.ts`. Three public functions:
1. `moderateText(text, surface)` — pure scan, no I/O
2. `moderateTextAndLog(text, surface, { userId })` — scan + write `ModerationLog`
3. `backfillModerationEntity(logId, entityType, entityId)` — link log after entity insert

### Detection algorithm
Normalize → run patterns against raw + normalized → dedupe → redact end-to-start → action (`allowed` / `redacted` / `rejected`; `rejected` at 3+ high-severity findings).

### Rules inventory (23 rules)
`contact.{email,phone,url}`, `contact.social.*` (7), `contact.messaging.*` (6), `contact.obfuscation.*` (3), `payment.{off_platform,named_processor}`, `sensitive.{credit_card,national_id}`.

Adding a rule requires updating 3 synced maps — compiler-enforced via `Record<ModerationRuleId, ...>`.

### Deferred
Cart item `formData` text/textarea fields not yet moderated.

---

## 12. PHASE 7 MATCHING ENGINE & WORKER (VERIFIED END-TO-END)

### Flow
1. Customer submits cart → `submitCartAsQuoteRequest` persists QuoteRequest → **Step 9** `enqueue('matching.distribute_lead', { quoteRequestId, itemIds })` (non-fatal, wrapped in try/catch)
2. Worker picks up the job
3. Handler loads QuoteRequest (cityId, refNumber) + City (radius km → meters)
4. `runMatchingForQuoteRequest` iterates items → per-item candidate discovery → scoring → top-3 → persist `LeadAssignment` rows

### Scoring formula
```
score = w.proximity     * proximityScore      // linear falloff from job to city radius
      + w.rating        * ratingScore         // unrated → 0.5; below MINIMUM → excluded
      + w.experience    * experienceScore     // log1p(jobs) / log1p(500); halved if <5 jobs
      + w.freshness     * freshnessScore      // 30-day linear decay from lastLeadAt
      - w.activePenalty * activeLeadLoad      // linear to 1.0 at 3 active leads
```

**Weights** (from `DEFAULT_MATCHING_WEIGHTS`):
`proximity: 0.40`, `rating: 0.25`, `experience: 0.15`, `freshness: 0.10`, `activePenalty: 0.10`

**Tunables:**
- `EXPERIENCE_CAP = 500`
- `ACTIVE_LEAD_SATURATION = 3`
- `FRESHNESS_WINDOW_DAYS = 30`
- `MINIMUM_ACCEPTABLE_RATING = 3.0`
- `NEW_PROVIDER_JOB_THRESHOLD = 5`
- `MATCH_TARGET_SIZE = 3` (in `matching.service.ts`)

**Tie-breaking:** score desc → distance asc → providerId asc. Epsilon `1e-9` on score comparison.

### Candidate discovery — `findCandidates`
Single `$geoNear` aggregation on `provider_profiles`:
- Filter: `{ cityId, status: 'active', services: serviceId, userId: { $nin: excludeProviderIds } }`
- `distanceField: 'distanceMeters'`, `maxDistance: cityRadiusMeters`, `key: 'location'`
- `$project` narrow → `$limit` (max 50)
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
5. Append `LeadEvent` (update first, event second — recoverable failure direction)

### Producer — `bullmq-producer.ts`
- ioredis connection (TCP) — separate from HTTP cache client
- Cached Queue instances on `globalThis` for warm Vercel invocations
- `enqueue(name, payload, options)` — typed via `JobPayloadMap`
- `queueNameFor(jobName)` — derives queue from `JobName` prefix
- `defaultJobOptions`: `attempts: 3`, exponential backoff, `removeOnComplete: { age: 24h, count: 1000 }`, `removeOnFail: { age: 7d }`
- Colon validation on `idempotencyKey` (BullMQ delimiter)

### Worker bootstrap — `index.ts`
**Startup order (MUST NOT reorder):**
1. env validation
2. logger
3. `connectDatabase()` — **before** any Worker
4. `getRedisConnection()` — synchronous handle, ioredis connects in background
5. `new Worker('matching', ...)`
6. signal + exception handlers

**Shutdown order (reverse):** `Worker.close()` (races 25s timeout) → `closeRedis()` → `disconnectDatabase()` → `process.exit(exitCode)`

**Signal handling:** `SIGTERM`/`SIGINT` → exit 0; `uncaughtException`/`unhandledRejection` → log fatal, exit 1.

### Deep-import coupling (flagged for Phase 8.5)
Worker imports from `@businessplus/api/src/modules/matching/matching.service.ts` and two model files. Architecturally backwards. Extraction to `packages/shared-matching/` scheduled for Phase 8.5.

### End-to-end verified
- REF-JB00003 (08:00:48): `totalAssigned: 3, shortfallCount: 0`
- REF-JB00004 (08:14:45): `totalAssigned: 3, shortfallCount: 0`
- Both runs produced identical candidate/eligible/assigned counts (4/3/3)

---

## 13. PHASE 8.1 PROVIDER ONBOARDING

### What shipped
- **`ProviderProfile` model** — 1:1 with `User` (role `provider`), unique on `userId`
  - Fields: `userId`, `cityId`, `services[]`, `location` (GeoJSON Point), `serviceRadiusKm`, `rating`, `ratingCount`, `completedJobs`, `tier`, `status`, `lastLeadAt`
  - Indexes: `user_id_unique`, `city_status_services`, `location_2dsphere`, `status_tier`
- **Provider repository** — CRUD + narrow setters (`setStatusByUserId`, `setTierByUserId`) + hard-delete for admin rollback
- **Provider service** — wire mapping, `createStubForProvider(userId, cityId, cityCenter)`, PATCH semantics with empty-body rejection
- **Provider controller** — `GET /provider/profile`, `PATCH /provider/profile`, Zod schemas
- **Provider routes** — `authenticate → authorize('provider') → handler`
- **`/provider` router** — mounted in `routes/index.ts`
- **Auth integration** — `register(input, city)` — for `role: 'provider'`, auto-creates a `ProviderProfile` stub with empty services and city-center location. On failure, rolls back the User (hard delete) and throws 500.
- **`deleteUserById`** — new in `auth.repository.ts`, compensating action only
- **`seed-providers.ts`** — 6 test providers with deliberate variation (3 eligible, 1 below rating floor, 1 paused, 1 suspended)
- **`migrateStaleIndexes()`** — new in `seed-admin.ts`, self-healing migration for `google_id_unique` (sparse: true → partialFilterExpression)

### Provider status semantics
- `active` — matchable
- `paused` — provider self-service; not matchable
- `suspended` — platform action; not matchable

Distinct from `User.status` (which governs login capability).

### Provider onboarding flow
1. Register with `role: 'provider'` → stub `ProviderProfile` created automatically (empty services, city-center location, `status: 'active'`, `tier: 'full'`)
2. Provider calls `PATCH /provider/profile` with real services + location + optional radius
3. Once services are set, matching engine can find them

### Tier caching
`ProviderProfile.tier` mirrors `Subscription.tier` (Phase 8.4). Source of truth is `Subscription`; this field is a cache. Default `'full'` reflects launch mode.

---

## 14. SEED COMMANDS

From repo root, in order:
```
npm run seed:admin      --workspace=@businessplus/api
npm run seed:geo        --workspace=@businessplus/api
npm run seed:catalog    --workspace=@businessplus/api
npm run seed:providers  --workspace=@businessplus/api
```

Ad-hoc scripts: `npx tsx --env-file=./.env apps/api/src/scripts/<script>.ts` (from repo root — `--env-file` is mandatory).

**Expected output of `seed:providers` on first run:**
```
seed:providers complete { usersCreated: 6, usersReused: 0, profilesCreated: 6, profilesUpdated: 0, activeInDubai: 4 }
```

**Re-run:** `usersReused: 6, profilesUpdated: 6` (idempotent).

---

## 15. KNOWN ISSUES / OPEN ITEMS

1. **`UPSTASH_REDIS_URL` (HTTP cache) still placeholder** — `your-db.upstash.io` errors on every cache read/write. Non-fatal. Fix: replace with real REST URL from Upstash "Redis Connect → REST" tab.
2. **Cloudinary URL builder deferred.**
3. **Web/Mobile skeletons only.**
4. **Cart item `formData` fields not yet moderated** — Phase 6 follow-up.
5. **OCR scan not yet integrated.**
6. **`'flagged'` ModerationAction reserved, never emitted.**
7. **Atlas M0 `_id_` index corruption** — occurred once. Fix: drop collection, restart, re-seed.
8. **Access token TTL 15 min** — long smoke tests hit 401. Re-login mid-test.
9. **`tierAtAssignment` typed `string`** — tighten once a `ProviderTier` union exists.
10. **`TerminalLeadState` duplicated in 3 places** — extract to `shared-config` in Phase 8.5.
11. **`matching.service.ts` imports `QuoteRequest` directly** — quote-request repository lacks a system-scoped `findById(id)`.
12. **Worker deep-imports from `@businessplus/api/src/...`** — Phase 8.5 refactor to `packages/shared-matching/`.
13. **`matching.routes.ts` + controller not yet written** — Phase 8.2.
14. **`admin/matching.admin.routes.ts` not yet written** — Phase 8.3.
15. **Worker pulls entire `@businessplus/api` dependency tree** — Express, bcryptjs, google-auth-library. Resolved by Phase 8.5.
16. **`matching.distribute_lead` returns `matchedProviderCount: 0`** — async worker produces the real number; reserved field for future polling.
17. **`registeredProviders` count in `RegisterInput`** — no UI yet surfaces it.
18. **Provider `bio` field deferred** — moderation surface `provider_profile_bio` exists but no field to moderate yet.

---

## 16. NEXT IMMEDIATE STEPS (Phase 8.2 → 8.5)

### 8.2 — Provider lead read endpoints
1. `apps/api/src/modules/matching/matching.controller.ts` 🆕 — provider-facing handlers:
   - `listProviderLeads` — paginated list using `findAssignmentsByProvider`
   - `getProviderLead` — detail with tier-based masking (uses `ProviderLeadView` from `matching.ts`)
   - `declineLead` — calls `applyStateTransition('declined')`
2. `apps/api/src/modules/matching/matching.routes.ts` 🆕 — mounts under `/provider/leads`:
   - `GET /provider/leads`
   - `GET /provider/leads/:id`
   - `POST /provider/leads/:id/decline`
3. Mount in `provider.routes.ts` or `routes/index.ts`

### 8.3 — Admin matching rerun
4. `apps/api/src/modules/admin/matching.admin.controller.ts` 🆕
5. `apps/api/src/modules/admin/matching.admin.routes.ts` 🆕
6. Mount `/admin/matching` in `routes/index.ts`
7. Uses `RerunMatchingJob` from `queues.ts`

### 8.4 — Subscription models
8. `apps/api/src/shared/models/Subscription.model.ts` 🆕 — mirrors `subscription.ts`
9. `apps/api/src/shared/models/CreditWallet.model.ts` 🆕
10. `apps/api/src/shared/models/CreditLedger.model.ts` 🆕
11. `apps/api/src/modules/subscription/` module 🆕

### 8.5 — Shared-matching extraction
12. `packages/shared-matching/package.json` + `tsconfig.json` 🆕
13. Move `matching.service.ts` + `matching.repository.ts` + 3 model files (`LeadAssignment`, `LeadEvent`, `ProviderProfile`)
14. Update API + worker imports; remove `@businessplus/api` from worker deps
15. Extract `TerminalLeadState` to `shared-config`

### Recommended order
**8.2 → 8.3 → 8.4 → 8.5**. The first two complete the Phase 7 tail (provider-facing lead endpoints). 8.4 introduces the monetization data model. 8.5 is technical debt payoff — save it for after 8.4 so the surface area isn't changing while the extraction happens.

---

## 17. CODEBASE RULES (HARD CONSTRAINTS)

### AI Execution Rules
- **ONE FILE PER TURN** — with a documented exception: when two files are coupled (one cannot compile without the other), deliver both together and flag the coupling.
- **FULL-FILE OUTPUTS ONLY.** No snippets, no `// ... rest unchanged`. Replacing means re-emitting the entire file.
- **FOLDER / FILE / FULL PATH header** on every delivered file. Prefix with 🆕 NEW or 🔁 EXISTING.
- **VERIFY EVERY STEP.** Every file ships with `npm run typecheck --workspace=<workspace>`.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't yet exist.
- **NO ESSAYS.** Short design notes only.
- **NEVER give partial code.**
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** The entire handoff document must be delivered inside a single fenced `markdown` code block so it can be copied in one action. Do NOT split across turns. Do NOT narrate around it. Do NOT truncate the fence. **If the document is long, still deliver it whole.**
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

## 18. CRITICAL LESSONS FROM PHASES 1–8.1

### Phases 1–6 (unchanged)
1. `baseUrl` deprecated in TS 5.9 → prefix paths with `./`
2. Files saved to wrong folder → verify path
3. `require` in ESM → top-level `import` only
4. Mongoose 8 `models` type-only → `import mongoose from 'mongoose'`; use `mongoose.models.X`
5. **`sparse: true` unique on `default: null` → E11000 → use `partialFilterExpression`.** *(Phase 8.1 hit this in real life: `google_id_unique` blocked the provider seed until fixed. See Lesson #46.)*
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

### Phase 7 (verified end-to-end)
29. **Contracts beat handoff sketches.** Handoff v7.0's `Match.model.ts` sketch was superseded by the actual `matching.ts` contract (flat `LeadAssignment` rows + `LeadEvent` audit).
30. **Domain fields belong on their own model, not on `User`.** Provider fields went on `ProviderProfile`. Reasons: auth-read/write ratio, index footprint isolation, lifecycle divergence.
31. **`as const satisfies Record<K, V>` creates a union-of-tuples that breaks `.includes()`.** Fix: annotate the lookup result as the widened element type.
32. **`@types/node` auto-discovery fails in npm workspaces.** Declare `"types": ["node"]` explicitly.
33. **Audit trail write order: update-first, event-second.** The reverse leaves an audit that lies.
34. **BullMQ requires `maxRetriesPerRequest: null` and `enableReadyCheck: false` on the ioredis connection.**
35. **Producer idempotency keys must not contain `:`.**
36. **POC deep imports beat premature extraction — but only when SAFE and DOCUMENTED.** Verify (a) no `exports` field blocking subpaths, (b) narrow transitive imports, (c) no import-time side effects.
37. **`pino-pretty` is a dev-only dependency.**
38. **Worker `--env-file` is a no-op on Railway/Render.**
39. **PowerShell does not accept bash-style `VAR=value command`.** Edit `.env` directly.
40. **`setTimeout(...).unref()` in a `Promise.race` shutdown timer.**

### Phase 8.1 (new)
41. **Upstash REST URL ≠ Upstash TCP URL.** They're on different tabs of the same database's "Redis Connect" section. BullMQ requires the TCP one (`rediss://...`). The REST one (`https://...`) is only for `@upstash/redis` HTTP client. Grabbing the wrong one produces a silent hang — the worker never connects, or the API producer's `enqueue()` swallows the failure and no job ever appears. **Always confirm `rediss://` prefix AND `:6379` port before pasting.**
42. **`createIndexes()` will NOT rebuild an index whose name matches but whose options differ.** It raises `IndexKeySpecsConflict` (code 86). The safe pattern is: (1) detect the stale shape via `collection.indexes()`, (2) `dropIndex(name)`, (3) `createIndexes()`. Encapsulate this in a `migrateStaleIndexes()` function inside the seed script that owns index creation.
43. **`Invoke-RestMethod` beats `curl.exe` in PowerShell smoke tests.** Native cmdlets avoid the quote-stripping bugs that mangle inline JSON arguments, avoid `-o` file-creation subtleties, and return parsed objects directly. Use `-Body '{"json":"here"}'` with single quotes — PowerShell won't interpolate, curl gets the raw JSON.
44. **Never trust a multi-line paste in PowerShell.** Complex quoted strings split across paste lines corrupt the command buffer and are silently swallowed. Paste one line at a time in smoke tests. If a command has a continuation prompt (`>>`), press Ctrl+C to abort before pasting the next.
45. **The customer access token expires in 15 minutes.** Long smoke-test sessions between stages require a fresh login before submitting.
46. **When a compensating rollback needs hard-delete, add `deleteUserById` as a narrow, documented function — never as a general-purpose delete path.** Soft-delete is for normal user lifecycle; hard-delete is for "the insert failed and we must not leave an orphan occupying a unique index entry."
47. **Register flow coupled to geo context.** `authService.register(input, city)` takes the resolved city from `req.geo!.city`. Customer path ignores it; provider path uses it to seed the stub. Same service signature across roles avoids an overload with two nearly-identical bodies.
48. **Delivery format is non-negotiable.** Handoffs ship as ONE fenced markdown block. Every file ships complete. Every path is repo-root-relative. Every response closes its fence.

---

## 19. DEVELOPMENT WORKFLOW (PowerShell Recipes)

**Terminal 1 — Worker (leave running):** `npm run dev --workspace=@businessplus/worker`
**Terminal 2 — API (leave running):** `npm run dev --workspace=@businessplus/api`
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
- Use `curl.exe` (not `curl`) only when you need the raw HTTP status code.
- Never hand-type ObjectIds — pull from API responses into variables.
- After every file save: `npm run typecheck --workspace=<workspace>`. Silent = success.
- **Setting env vars: edit `.env` directly. Do NOT use `VAR=value` in PowerShell.**
- **Verify no old worker is running before starting a new one** — a stale process holds the old `.env` in memory and causes false-positive "connection ready" logs.

---

## 20. LOCKED ARCHITECTURAL DECISIONS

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
25. Counter uses String `_id` — the ONLY model without ObjectId `_id`
26. Submission flow: soft validation with per-item warnings
27. Cart deleted after successful submission, NOT on failure
28. Cloudinary URL builder deferred
29. Wire contract exposes `id` (virtual) — not `_id`
30. Never hand-write ObjectIds in test commands
31. Moderation is a library in `shared/moderation/`, not middleware
32. Moderation log write is loud-fail; entity back-fill is best-effort
33. Severity classification is compiler-enforced via `MODERATION_RULE_META`
34. `'flagged'` ModerationAction reserved, not emitted
35. `QuoteRequestWarning.itemId`/`serviceName` are nullable — no sentinels
36. **Lead distribution uses flat `LeadAssignment` rows, NOT embedded `candidates[]`.**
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
47. **Role authorization uses `authorize(...roles)` factory.** Mounted AFTER `authenticate`. Distinct error code `AUTH_INSUFFICIENT_ROLE` for role mismatch vs `AUTH_REQUIRED_FOR_AUTHORIZE` for missing user.
48. **Provider registration auto-creates a stub `ProviderProfile`.** Empty services, city-center location, `status: 'active'`, `tier: 'full'`. On stub failure, hard-delete the just-created User (compensating action via `deleteUserById`) and throw 500.
49. **`ProviderProfile.status` is distinct from `User.status`.** `paused` = provider self-service (not matchable); `suspended` = platform action (not matchable). `User.status: 'suspended'` blocks login; `ProviderProfile.status: 'suspended'` does not.
50. **Index migrations run inside `seed-admin.ts` via `migrateStaleIndexes()`.** Self-healing on stale-shape detection. Never trust `createIndexes()` to rebuild a changed index — it will not.
51. **`Invoke-RestMethod` is the preferred smoke-test client on Windows.** Single-quoted JSON bodies, no external binary, no file juggling.
52. **Path format in all AI responses: repo-root-relative (`apps/api/src/...`).** Never absolute Windows paths.

---

## 21. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0–8.1 complete. Matching engine verified end-to-end (REF-JB00003 and REF-JB00004 both produced totalAssigned: 3, shortfall: 0). Next: Phase 8.2, File 1 — provider lead read endpoints. Deliver `apps/api/src/modules/matching/matching.controller.ts` first. Before writing, ask me to upload: `packages/shared-types/src/matching.ts` (if not already in context). Follow the ONE FILE PER TURN rule and the FOLDER/FILE/FULL PATH header format. Path format must be repo-root-relative.

**Context budget:** Start a fresh chat every 8–12 files. Re-paste this document at the top of each new chat.

**Next handoff trigger:** After Phase 8.5 (shared-matching extraction) lands, produce `handoff_v10.md` — fold in v9 + Phase 8.2–8.5 completion + Phase 9 kickoff (quotations), keep every locked decision and lesson, update the folder tree, append new lessons.

---

*End of handoff v9.0 — Single comprehensive document, nothing omitted. Total files built: ~155. Phases 0–8.1 complete and verified. Phase 7 (matching engine + BullMQ worker) verified end-to-end with two clean submissions. Phase 8.1 delivered provider onboarding: `ProviderProfile` model + CRUD + self-scoped endpoints + auto-stub on registration + 6-provider seed fleet + self-healing `google_id_unique` index migration. The `your-db.upstash.io` errors in the API terminal are the known HTTP cache placeholder (non-fatal); the queue producer uses the real Upstash TCP URL and is verified working. Phase 8.2 (provider lead read endpoints) is next.*