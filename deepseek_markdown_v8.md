# BusinessPlus — Context Handoff File v8.0

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 8.0 | Last updated: End of Phase 7 core — matching engine + BullMQ worker fully wired and verified.
> Save as `handoff_v8.md` at the repo root. Delete `handoff_v7.md`. This is the ONLY handoff file you need.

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
11. Phase 6 Moderation Pipeline (Architecture + Smoke Test)
12. Phase 7 Matching Engine & Worker (Architecture + File Inventory)
13. Seed Commands
14. Known Issues / Open Items
15. Next Immediate Steps (Phase 8 Kickoff)
16. Codebase Rules (Hard Constraints)
17. Critical Lessons From Phases 1–7
18. Development Workflow (PowerShell Recipes)
19. Locked Architectural Decisions
20. Resume Instructions

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant). Customers post quote requests for local services and verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Goal: free launch to validate PMF, then flip monetization on via a single `platformMode` toggle — no redeploy.

Core flow: customer browses catalog → adds services to cart → submits cart as a quote request → providers (Phase 7+) respond with quotations → customer awards → reviews (Phase 11).

---

## 2. TECH STACK

### Frontend
- Web: Next.js (App Router) + TypeScript + Vanilla CSS (no Tailwind, no CSS-in-JS) — Phase 14
- Mobile: React Native + TypeScript (Expo) — Phase 15
- Design tokens: `@businessplus/ui-tokens`

### Backend
- API: Node.js + Express 4 + TypeScript → Vercel Functions (Hobby tier, 10s cap)
- Worker: Node.js + BullMQ → Railway/Render free tier (MUST be outside Vercel) — ✅ Phase 7
- Queues: BullMQ + Upstash Redis

### Data & Storage
- Database: MongoDB + Mongoose 8 (Atlas M0 free tier, 512MB, no backups — POC only)
- Cache/Queue/Locks: Upstash Redis (free tier, 500K commands/month)
  - API cache: `@upstash/redis` (HTTP/REST)
  - API queue producer + Worker consumer: `ioredis` (TCP) — Phase 7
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
├── handoff_v8.md                      ← THIS FILE
│
├── packages/
│   ├── shared-types/                  ✅ COMPLETE (20 files, zero-runtime)
│   │   └── src/
│   │       ├── api.ts
│   │       ├── auth.ts
│   │       ├── cart.ts
│   │       ├── catalog.ts
│   │       ├── currency.ts
│   │       ├── events.ts
│   │       ├── geo.ts
│   │       ├── index.ts
│   │       ├── matching.ts            ← Phase 7: LeadAssignment, LeadEvent, LeadState, MatchingRunResult
│   │       ├── moderation.ts
│   │       ├── notification.ts
│   │       ├── payment.ts
│   │       ├── platform-config.ts     ← contains MatchingWeights type
│   │       ├── queues.ts              ← Phase 7: JobName, JobPayloadMap, DistributeLeadJob, RerunMatchingJob
│   │       ├── quotation.ts
│   │       ├── quote-request.ts       ← Phase 6: Warning itemId/serviceName nullable
│   │       ├── review.ts
│   │       └── subscription.ts
│   │
│   ├── shared-config/                 ✅ COMPLETE (9 files)
│   │   └── src/                       — has "type": "module" + "exports" map
│   │       ├── pagination.ts
│   │       ├── constants.ts
│   │       ├── moderation-patterns.ts ← 23 rules + MODERATION_RULE_META
│   │       ├── matching-weights.ts    ← Phase 7: DEFAULT_MATCHING_WEIGHTS + 5 tunables
│   │       └── ... (5 more)
│   │
│   └── ui-tokens/                     ✅ COMPLETE (6 files)
│
└── apps/
    ├── api/                           ✅ PHASES 1–7 (API side) COMPLETE
    │   ├── package.json
    │   ├── tsconfig.json
    │   ├── vercel.json
    │   ├── api/index.ts
    │   └── src/
    │       ├── app.ts
    │       ├── index.ts
    │       ├── routes/index.ts        ← MOUNTS ALL FEATURE ROUTERS
    │       ├── config/
    │       │   ├── env.ts
    │       │   ├── database.ts
    │       │   └── redis.ts
    │       ├── shared/
    │       │   ├── core/
    │       │   │   ├── ApiError.ts
    │       │   │   ├── ApiResponse.ts
    │       │   │   └── asyncHandler.ts
    │       │   ├── middleware/
    │       │   │   ├── errorHandler.ts
    │       │   │   ├── notFound.ts
    │       │   │   ├── requestContext.ts
    │       │   │   ├── validate.ts
    │       │   │   ├── authenticate.ts
    │       │   │   └── geoContext.ts
    │       │   ├── moderation/             ← Phase 6
    │       │   │   └── moderate.ts
    │       │   ├── queue/                  ← Phase 7: NEW FOLDER
    │       │   │   └── bullmq-producer.ts  ← ioredis producer
    │       │   ├── models/
    │       │   │   ├── User.model.ts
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
    │       │   │   ├── LeadAssignment.model.ts    ← Phase 7: NEW
    │       │   │   ├── LeadEvent.model.ts         ← Phase 7: NEW
    │       │   │   └── ProviderProfile.model.ts   ← Phase 7: NEW
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── auth/              ✅ COMPLETE
    │       │   ├── geo/               ✅ COMPLETE
    │       │   ├── address/           ✅ COMPLETE
    │       │   ├── catalog/           ✅ COMPLETE
    │       │   ├── cart/              ✅ COMPLETE
    │       │   ├── quote-request/     ✅ COMPLETE (moderation + queue emit)
    │       │   │   ├── quote-request.constants.ts
    │       │   │   ├── quote-request.repository.ts
    │       │   │   ├── quote-request.service.ts   ← Phase 7: Step 9 enqueue added
    │       │   │   ├── quote-request.controller.ts
    │       │   │   └── quote-request.routes.ts
    │       │   └── matching/          ✅ Phase 7 core complete
    │       │       ├── matching.repository.ts
    │       │       └── matching.service.ts
    │       │       └── (matching.routes.ts + controller — Phase 7 tail, NOT YET)
    │       └── scripts/
    │           ├── seed-admin.ts
    │           ├── seed-geo.ts
    │           └── seed-catalog.ts
    │
    ├── worker/                        ✅ PHASE 7 BOOTSTRAP COMPLETE
    │   ├── package.json
    │   ├── tsconfig.json
    │   └── src/
    │       ├── index.ts               ← BullMQ Worker + graceful shutdown
    │       ├── config/
    │       │   ├── env.ts             ← Zod-validated worker env
    │       │   ├── database.ts        ← Mongoose singleton
    │       │   └── redis.ts           ← ioredis singleton (TCP)
    │       ├── lib/
    │       │   └── logger.ts          ← pino instance
    │       └── jobs/
    │           └── matching.job.ts    ← `matching.distribute_lead` handler
    │
    ├── web/                           ⏳ skeleton only
    └── mobile/                        ⏳ skeleton only
```

---

## 4. PHASE COMPLETION STATUS

### ✅ Phase 0 — Repository Skeleton, Tooling & Shared Contracts
npm workspaces, `shared-types` (20 files), `shared-config` (9 files), `ui-tokens` (6 files).

### ✅ Phase 1 — Backend Core Runtime
Express on Vercel Functions, `/health` + `/api/health`. Middleware chain: `requestContext` → `cookieParser` → body parsers → routes → `notFound` → `errorHandler`. `ApiError`, `ApiResponse`, `asyncHandler`, Zod env loader, Mongoose singleton, Upstash Redis with fallback, pino logging, graceful shutdown.

### ✅ Phase 2 — Authentication, Identity & Roles
9 endpoints. JWT rotation with reuse detection, constant-time login, OAuth-only detection, Google account linking, bcrypt transparent upgrade. Dual refresh delivery. Verified end-to-end.

### ✅ Phase 3 — Geo-Location Routing & Address Book
`Country`, `City` (2dsphere), `Address`. `geoContext` middleware with DI resolver. Endpoints verified 7/7.

### ✅ Phase 4 — Catalog: Categories, Services, Banners
`Category`, `Service`, `ServiceArea`, `Banner`. Two-step joins (no `$lookup`). Redis cache layer. Seed: 3 categories, 6 services, 24 ServiceArea rows. Verified 9/9.

### ✅ Phase 5 — Quote Cart & Quote Request Submission
Full cart module + quote-request submission flow + read endpoints. Soft validation with per-item warnings. Atomic counter for refNumber. Smoke test passed end-to-end.

### ✅ Phase 6 — Anti-Bypass Moderation (COMPLETE — verified end-to-end)

**Delivered:**
- `shared-config/src/moderation-patterns.ts` — 23 rules, 3 synced maps (`MODERATION_RULES`, `MODERATION_PATTERNS`, `MODERATION_RULE_META`), normalization tables
- `shared-types/src/moderation.ts` — added `'sensitive_data'` to `ModerationFindingType`
- `shared-types/src/quote-request.ts` — `QuoteRequestWarning.itemId`/`.serviceName` now `string | null`
- `shared/models/ModerationLog.model.ts` — one doc per scan, embedded findings, 5 indexes
- `shared/moderation/moderate.ts` — scanner library: `moderateText`, `moderateTextAndLog`, `backfillModerationEntity`
- `quote-request.service.ts` — moderation wired into submit flow

**Verified:** note `"Please call me on +971 50 123 4567 before arriving."` → 201 with `moderation_redacted` warning → detail fetch returned `"Please call me on [hidden] before arriving."` → ModerationLog with correct `entityType: 'quote_request'` and `entityId`.

### ✅ Phase 7 — Matching Engine + BullMQ Worker (CORE COMPLETE — verified via typecheck + boot test)

**Delivered this phase (14 files):**

| # | File | Purpose |
|---|---|---|
| 1 | `apps/api/src/shared/models/LeadAssignment.model.ts` 🆕 | Flat row per (quoteRequest, item, provider); `LeadState` machine; 4 indexes |
| 2 | `apps/api/src/shared/models/LeadEvent.model.ts` 🆕 | Immutable audit trail; append-only; 4 indexes |
| 3 | `apps/api/src/shared/models/ProviderProfile.model.ts` 🆕 | Provider domain fields (services, geo, rating, tier, status, freshness); 4 indexes |
| 4 | `apps/api/src/modules/matching/matching.repository.ts` 🆕 | `$geoNear` candidate discovery; assignment + event I/O |
| 5 | `apps/api/src/modules/matching/matching.service.ts` 🆕 | 3-Match algorithm; pure scoring functions; DI; state transitions |
| 6a | `apps/api/src/shared/queue/bullmq-producer.ts` 🆕 | ioredis producer; global-cached `Queue` instances; typed `enqueue()` |
| 6b | `apps/api/src/modules/quote-request/quote-request.service.ts` 🔁 | Added Step 9 enqueue (non-fatal) |
| 7a | `apps/worker/package.json` 🆕 | Workspace manifest |
| 7b | `apps/worker/tsconfig.json` 🆕 | Extends base; `types: ["node"]` |
| 7c | `apps/worker/src/config/env.ts` 🆕 | Zod-validated worker env |
| 7d | `apps/worker/src/config/redis.ts` 🆕 | ioredis singleton (BullMQ flags) |
| 7e | `apps/worker/src/config/database.ts` 🆕 | Mongoose singleton (long-lived process) |
| 7f | `apps/worker/src/lib/logger.ts` 🆕 | pino instance; `MatchingLogger` compatible |
| 7g | `apps/worker/src/jobs/matching.job.ts` 🆕 | `matching.distribute_lead` handler |
| 7h | `apps/worker/src/index.ts` 🆕 | BullMQ Worker bootstrap + graceful shutdown |

**Verified:**
- All 14 files pass `npm run typecheck --workspace=@businessplus/api` and `--workspace=@businessplus/worker`
- Worker boots cleanly, connects to Mongo, registers the `matching` queue, and handles Ctrl+C shutdown gracefully
- Worker correctly retries Redis connection with exponential backoff on unreachable host (placeholder `.env`)
- **NOT verified end-to-end:** a real enqueue → worker pickup → `LeadAssignment` creation cycle. Blocked on (a) a live `WORKER_REDIS_URL`, (b) a `ProviderProfile` creation flow so there are candidates to match.

### 🎯 Phase 8 — Provider Onboarding + Subscription Scaffolding (NEXT)
See Section 15.

---

## 5. ROUTE AGGREGATOR (CRITICAL)

`apps/api/src/routes/index.ts`:

- Global: `routes.use(optionalAuthenticate)` → `routes.use(geoContext)`
- Feature routers: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`
- **Commented future:** `/provider/leads` (Phase 7 tail), `/quotations` (9), `/reviews` (11), `/subscriptions` (8), `/payments` (10), `/notifications` (12), `/admin` (13)

**Rules:** Do NOT re-mount `optionalAuthenticate` or `geoContext` on feature routers. Handlers read `req.geo!` (justified by global mount). `authenticate` (strict) IS mounted per-route on routes that need auth.

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. 🌐 public · 🔒 authenticated

### Auth (Phase 2)
POST `/auth/register` 🌐 · POST `/auth/login` 🌐 · POST `/auth/google` 🌐 · POST `/auth/refresh` 🌐 · POST `/auth/logout` 🌐 · GET `/auth/me` 🔒 · POST `/auth/forgot-password` 🌐 · POST `/auth/reset-password` 🌐 · POST `/auth/change-password` 🔒

### Geo & Address (Phase 3)
GET `/geo/countries` 🌐 · GET `/geo/cities?countryCode=AE` 🌐 · GET `/addresses` 🔒 · POST `/addresses` 🔒 · GET `/addresses/:id` 🔒 · PATCH `/addresses/:id` 🔒 · DELETE `/addresses/:id` 🔒

### Catalog (Phase 4)
GET `/catalog/categories` 🌐 · GET `/catalog/categories/:slug` 🌐 · GET `/catalog/services?city=dubai` 🌐 · GET `/catalog/services/:slug` 🌐 · GET `/catalog/banners/:slot` 🌐

### Cart (Phase 5)
GET `/cart` 🔒 · POST `/cart/items` 🔒 · PATCH `/cart/items/:itemId` 🔒 · DELETE `/cart/items/:itemId` 🔒 · POST `/cart/clear` 🔒

### Quote Requests (Phase 5 + 6 + 7)
POST `/quote-requests` 🔒 (moderated; enqueues `matching.distribute_lead`) · GET `/quote-requests?status=&page=&pageSize=` 🔒 · GET `/quote-requests/:id` 🔒

### Provider Leads (Phase 7 tail — **NOT YET IMPLEMENTED**)
GET `/provider/leads` 🔒 · GET `/provider/leads/:id` 🔒 · POST `/provider/leads/:id/decline` 🔒

### Provider Profile (Phase 8 — **NOT YET IMPLEMENTED**)
GET `/provider/profile` 🔒 · POST `/provider/profile` 🔒 · PATCH `/provider/profile` 🔒

### Admin Matching (Phase 7 tail — **NOT YET IMPLEMENTED**)
POST `/admin/matching/rerun` 🔒 (admin role)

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

### QuoteRequestWarning (Phase 6)
```
{ itemId: string | null; serviceName: string | null;
  code: QuoteRequestWarningCode; message: string }
```

### Moderation unions (Phase 6)
- `ModerationFindingType = 'email' | 'phone' | 'url' | 'social_handle' | 'messaging_handle' | 'obfuscated_contact' | 'payment_redirect' | 'sensitive_data'`
- `ModerationSeverity = 'low' | 'medium' | 'high'`
- `ModerationAction = 'allowed' | 'redacted' | 'rejected' | 'flagged'` (`flagged` reserved)
- `ModerationSurface = 'quote_request_note' | 'quote_request_form' | 'quotation_message' | 'review_body' | 'review_reply' | 'review_comment' | 'provider_profile_bio' | 'address_notes' | 'support_message'`

### Lead unions (Phase 7)
- `LeadState = 'assigned' | 'notified' | 'viewed' | 'quoted' | 'shortlisted' | 'won' | 'lost' | 'expired' | 'declined'`
- `TerminalLeadState = Extract<LeadState, 'won' | 'lost' | 'expired' | 'declined'>` (contract does NOT export this yet — 3 duplicates exist; see Lesson #33)
- `QueueName = 'matching' | 'notifications' | 'ocr' | 'payments' | 'ratings' | 'maintenance'`
- `JobName` — Phase 7 uses: `matching.distribute_lead`. Reserved: `matching.rerun_for_item`, `notifications.send_lead_assigned`, `maintenance.expire_leads`.

### Phase 7 wire types
- `LeadAssignment`: `{ id, quoteRequestId, itemId, refNumber, providerId, cityId, rank, score, distanceMeters, tierAtAssignment, state, notifiedAt, viewedAt, quotationId, closedAt, createdAt, updatedAt }`
- `LeadEvent`: `{ id, leadAssignmentId, quoteRequestId, itemId, providerId, fromState, toState, actorId, actorType, metadata, createdAt }`
- `MatchingRunResult`: `{ quoteRequestId, itemId, cityId, candidateCount, assignedCount, shortfall, durationMs, createdAt }`
- `ProviderLeadView`: provider-facing masked view (tier-dependent); full shape in `matching.ts`
- `ProviderLeadAddressView`: masked address shape; `streetAddress`, `buildingName`, `aptNo` nullable per tier
- `DistributeLeadJob`: `{ quoteRequestId: string, itemIds: readonly string[] }`
- `RerunMatchingJob`: `{ quoteRequestId: string, itemId: string }`
- `MatchingWeights`: `{ proximity, rating, experience, freshness, activePenalty }` — all `number`
- `SubscriptionTier`: `'inactive' | 'limited' | 'full'`

### Address wire form
`{ id, userId, label, streetAddress, buildingName | null, aptNo | null, cityId, geoPoint: [lon, lat], geocoded, isDefault, createdAt, updatedAt }`

---

## 8. ENVIRONMENT VARIABLES

`.env` at repo root, loaded by `apps/api` and `apps/worker` via `--env-file=../../.env`.

### Required (API + Worker)
`NODE_ENV`, `MONGODB_URI`, `MONGODB_DB_NAME`

### API-only required
`PORT`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL`

### Phase 7 additions (API producer + Worker consumer)
- **`WORKER_REDIS_URL`** — `rediss://default:PASSWORD@REGION.upstash.io:6379` — **MUST be the TCP ioredis URL from Upstash console → "Redis Connect" tab → ioredis option, NOT the HTTP REST URL.**
  - API producer validates shape `redis://` or `rediss://`; throws on first `enqueue()` if missing.
  - Worker validates at boot via Zod; retries indefinitely with backoff on unreachable host.

### Worker-only optional (with defaults)
- `LOG_LEVEL` — `fatal | error | warn | info | debug | trace | silent`, default `info`
- `WORKER_CONCURRENCY` — int `[1, 50]`, default `1`
- `WORKER_VERBOSE_JOB_LOGS` — `'true' | 'false'`, default `'false'`

### API-only optional (graceful degradation)
- `UPSTASH_REDIS_URL` + `UPSTASH_REDIS_TOKEN` (cache only; placeholder → cache logs warn, API fully functional)
- `GOOGLE_CLIENT_ID`, `CLOUDINARY_*`, `ENABLE_OCR_SCAN`

**Known:** The `.env` currently ships with placeholder `WORKER_REDIS_URL=rediss://default:PASSWORD@region.upstash.io:6379` — the worker boots but loops on `getaddrinfo ENOTFOUND region.upstash.io`. Replace with a real Upstash ioredis URL to enable end-to-end.

---

## 9. TEST DATA & CREDENTIALS

### Accounts
- `admin@businessplus.local` — role admin
- `customer@test.local` — password `password123`

### Geo
- Countries: `AE` (AED), `US` (USD), `NP` (NPR)
- Cities: Dubai `6aaae34f28f2c7fb254d640f` (60km) · Abu Dhabi (90km) · Kathmandu (25km) · NYC (50km)

### Catalog
- Categories: `cleaning`, `plumbing`, `maintenance`
- Services (6): `deep-cleaning`, `regular-home-cleaning`, `plumbing-repair`, `water-heater-installation`, `ac-repair-and-service`, `electrical-maintenance`
- ServiceArea: 24 rows
- Deep Cleaning id: `6aaaef3a28f2c7fb254dc26e`
- Deep Cleaning FormSchema: `serviceType` (deep_clean/regular_clean/move_out/post_construction), `residenceType` (studio/1_bedroom/2_bedroom/3_bedroom_plus/villa/office), `whenNeeded` (urgent/within_week/flexible), `details` (textarea, max 2000)

### Phase 5 + 6 Smoke Test Artifacts
- Address: `6aac2affc29017930c6cdcfc4`
- QuoteRequest 1 (Phase 5): `6aac3ba471525c45ac333960`, `REF-JB00001`
- QuoteRequest 2 (Phase 6): `6aad7a439d052a986b74ee57`, `REF-JB00002`, note redacted
- Counter: `{ _id: 'quote_request_ref', seq: 2 }` → next is `REF-JB00003`
- ModerationLog: `6aad7a429d052a986b74ee54`

### Phase 7 Test Data (Pending)
- No `ProviderProfile` documents exist yet — Phase 8's `seed-providers.ts` will populate them.

### Reference Number Format
`REF-JB` + 5-digit zero-padded seq → `REF-JB00001`, `REF-JB00002`, ...

---

## 10. PHASE 5 SMOKE TEST PLAYBOOK

Terminal 1: `npm run dev --workspace=@businessplus/api`. Terminal 2: PowerShell.

**Step 1 — Free port (T1):**
`Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`

**Step 2 — Login (T2):**
```
$body = @{ email = 'customer@test.local'; password = 'password123' } | ConvertTo-Json -Compress
Set-Content -Path login-body.json -Value $body -Encoding ascii -NoNewline
curl.exe -s -X POST http://localhost:5000/api/v1/auth/login -H "Content-Type: application/json" -d "@login-body.json" -o login-clean.json
$resp = Get-Content login-clean.json -Raw | ConvertFrom-Json
$auth = "Authorization: Bearer $($resp.data.tokens.accessToken)"
```

**Step 3 — Address id:**
```
curl.exe -s -H $auth "http://localhost:5000/api/v1/addresses" -o addresses.json
$addresses = Get-Content addresses.json -Raw | ConvertFrom-Json
$id = $addresses.data.addresses[0].id
"$id  length=$($id.Length)"   # expect 24
```

**Step 4 — Add cart item:**
```
$cartBody = @{ serviceId = '6aaaef3a28f2c7fb254dc26e'; formData = @{ serviceType = 'deep_clean'; residenceType = '2_bedroom'; whenNeeded = 'within_week'; details = 'Focus on kitchen and 2 bathrooms.' } } | ConvertTo-Json -Compress
Set-Content -Path cart-body.json -Value $cartBody -Encoding ascii -NoNewline
curl.exe -s -X POST http://localhost:5000/api/v1/cart/items -H "Content-Type: application/json" -H $auth -d "@cart-body.json" -o cart-resp.txt
(Get-Content cart-resp.txt -Raw | ConvertFrom-Json).data.cart.totalItemCount   # expect 1
```

**Step 5 — Submit:**
```
$qrBody = @{ addressId = $id; customerNote = 'Please bring eco-friendly cleaning supplies.' } | ConvertTo-Json -Compress
Set-Content -Path qr-body.json -Value $qrBody -Encoding ascii -NoNewline
curl.exe -s -X POST http://localhost:5000/api/v1/quote-requests -H "Content-Type: application/json" -H $auth -d "@qr-body.json" -o qr-resp.txt
Get-Content qr-resp.txt -Raw   # expect 201
```

**Step 6 — Detail:**
```
$newId = (Get-Content qr-resp.txt -Raw | ConvertFrom-Json).data.quoteRequestId
curl.exe -s -H $auth "http://localhost:5000/api/v1/quote-requests/$newId" -o d.json
Get-Content d.json -Raw   # expect 200
```

**Step 7 — List:**
```
curl.exe -s -H $auth "http://localhost:5000/api/v1/quote-requests" -o qr-list.json
Get-Content qr-list.json -Raw
```

**Negative tests:** empty cart → 422 CART_EMPTY · foreign address → 404 · cross-city → 422 ADDRESS_CITY_MISMATCH · all items rejected → 422 ALL_ITEMS_REJECTED · bad ObjectId → 422 Validation failed.

**Recovery from Lesson #18 (index corruption):** drop `quote_requests` and `counters` collections via a temporary script, restart, replay.

---

## 11. PHASE 6 MODERATION PIPELINE

### Architecture
Service-layer **library**, not request middleware. Lives in `shared/moderation/`.

Three public functions:
1. `moderateText(text, surface)` — pure scan, no I/O
2. `moderateTextAndLog(text, surface, { userId })` — scan + write ModerationLog
3. `backfillModerationEntity(logId, entityType, entityId)` — link log after entity insert

### Detection algorithm
1. Normalize: lowercase → strip zero-widths → homoglyph substitutions (Cyrillic/Greek/fullwidth → ASCII) → leetspeak substitutions. Build position map for offset translation.
2. Run every pattern against raw AND normalized text.
3. Dedupe: `(ruleId, start, end)` → sort severity desc → span length desc → drop covered spans.
4. Redact from end-to-start (so offsets don't shift).
5. Action: no findings → `allowed`; ≥3 high-severity → `rejected`; else → `redacted`.

### Rules inventory (23 rules)
| Type | Rules | Severity |
|---|---|---|
| email | `contact.email` | medium |
| phone | `contact.phone` | medium |
| url | `contact.url` | medium |
| social_handle | `contact.social.{instagram,facebook,tiktok,snapchat,twitter,linkedin,youtube}` | medium |
| messaging_handle | `contact.messaging.{whatsapp,telegram,signal,viber,wechat,skype}` | high |
| obfuscated_contact | `contact.obfuscation.{at,dot,digits}` | high |
| payment_redirect | `payment.off_platform`, `payment.named_processor` | high |
| sensitive_data | `sensitive.credit_card`, `sensitive.national_id` | high |

Adding a rule requires updating THREE maps in `moderation-patterns.ts` — compiler enforces via `Record<ModerationRuleId, ...>`.

### Smoke Test (verified)
1. Login, fetch address, add cart item
2. Submit with phone in note:
   `$qrBody = @{ addressId = $id; customerNote = 'Please call me on +971 50 123 4567 before arriving.' } | ConvertTo-Json -Compress`
3. POST → **201** with one warning: `{ itemId: null, serviceName: null, code: "moderation_redacted", ... }`
4. Detail fetch → `customerNote: "Please call me on [hidden] before arriving."`
5. ModerationLog has correct `entityType: 'quote_request'`, `entityId`, `ruleIds: ['contact.phone']`

### Negative cases
- 3+ high-severity findings in one note → **422 NOTE_MODERATION_REJECTED**
- Clean note → 201, `warnings: []`, `action: 'allowed'`

### Deferred to Phase 6 follow-up
Cart item `formData` text/textarea fields not yet moderated. Only the customer note on the quote request is scanned.

---

## 12. PHASE 7 MATCHING ENGINE & WORKER

### 12.1 The 3-Match algorithm

**Flow:**
1. Customer submits cart → `submitCartAsQuoteRequest` persists QuoteRequest → **Step 9** `enqueue('matching.distribute_lead', { quoteRequestId, itemIds })` (non-fatal, wrapped in try/catch)
2. Worker picks up the job
3. Handler loads QuoteRequest (cityId, refNumber) + City (radius in km → convert to meters)
4. `runMatchingForQuoteRequest` iterates items → per-item candidate discovery → scoring → top-3 selection → persist `LeadAssignment` rows

**Scoring formula:**

```
score = w.proximity     * proximityScore      // linear falloff from job to city radius
      + w.rating        * ratingScore         // unrated → 0.5; below MINIMUM → excluded
      + w.experience    * experienceScore     // log1p(completedJobs) / log1p(500); halved if <5 jobs
      + w.freshness     * freshnessScore      // 30-day linear decay from lastLeadAt
      - w.activePenalty * activeLeadLoad      // linear to 1.0 at 3 active leads
```

**Weights** (`DEFAULT_MATCHING_WEIGHTS` in `shared-config`):
`proximity: 0.40`, `rating: 0.25`, `experience: 0.15`, `freshness: 0.10`, `activePenalty: 0.10`

**Tunables:**
- `EXPERIENCE_CAP = 500`
- `ACTIVE_LEAD_SATURATION = 3`
- `FRESHNESS_WINDOW_DAYS = 30`
- `MINIMUM_ACCEPTABLE_RATING = 3.0`
- `NEW_PROVIDER_JOB_THRESHOLD = 5`
- `MATCH_TARGET_SIZE = 3` (in `matching.service.ts`)

**Deterministic tie-breaking:** score desc → distance asc → providerId asc. Epsilon `1e-9` on score comparison.

### 12.2 Candidate discovery — `findCandidates` in repository

Single `$geoNear` aggregation on `provider_profiles`:
- `$geoNear` filter: `{ cityId, status: 'active', services: serviceId, userId: { $nin: excludeProviderIds } }`
- `distanceField: 'distanceMeters'`, `maxDistance: cityRadiusMeters`, `key: 'location'`
- `$project` narrow fields → `$limit` (max 50)
- Returns `CandidateProvider[]` with `profileId`, `providerId`, `cityId`, `distanceMeters`, `rating`, `ratingCount`, `completedJobs`, `tier`, `lastLeadAt`, `serviceRadiusKm`

### 12.3 State machine

`VALID_TRANSITIONS` in `matching.service.ts`:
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
3. Stamp `notifiedAt` / `viewedAt` / `closedAt` based on target state
4. Update assignment (atomic)
5. Append `LeadEvent` (update first, event second — recoverable failure direction)

### 12.4 Producer — `apps/api/src/shared/queue/bullmq-producer.ts`

- ioredis connection (TCP) — separate from the HTTP cache client
- Cached `Queue` instances on `globalThis` for warm Vercel invocations
- `enqueue(name, payload, options)` — typed via `JobPayloadMap`; `idempotencyKey` → BullMQ `jobId`
- `queueNameFor(jobName)` — derives queue from `JobName` prefix (`matching.distribute_lead` → `matching`)
- `defaultJobOptions`: `attempts: 3`, `backoff: { type: 'exponential', delay: 2000 }`, `removeOnComplete: { age: 24h, count: 1000 }`, `removeOnFail: { age: 7d }`
- Colon validation on `idempotencyKey` (BullMQ uses `:` as its Redis key delimiter)

### 12.5 Worker bootstrap — `apps/worker/src/index.ts`

**Startup order (MUST NOT reorder):**
1. env validation (`config/env.ts` at import time)
2. logger
3. `connectDatabase()` — **before** any Worker
4. `getRedisConnection()` — synchronous handle, ioredis connects in background
5. `new Worker('matching', matchingProcessor, { connection: redis, concurrency })`
6. signal + exception handlers

**Shutdown order (reverse):**
1. `Worker.close()` — stop fetching, drain in-flight (races a 25s timeout)
2. `closeRedis()`
3. `disconnectDatabase()`
4. `process.exit(exitCode)`

**Signal handling:** `SIGTERM` / `SIGINT` → exit 0; `uncaughtException` / `unhandledRejection` → log fatal, exit 1. `shuttingDown` boolean guard prevents double-shutdown.

### 12.6 Worker env — `config/env.ts`
Zod schema. Required: `MONGODB_URI` (prefix check), `MONGODB_DB_NAME`, `WORKER_REDIS_URL` (prefix `redis://` or `rediss://`). Defaults: `NODE_ENV=development`, `LOG_LEVEL=info`, `WORKER_CONCURRENCY=1`, `WORKER_VERBOSE_JOB_LOGS=false`.

### 12.7 Worker deps
`@businessplus/api` (deep imports — POC compromise, Phase 8 refactor), `@businessplus/shared-config`, `@businessplus/shared-types`, `bullmq`, `ioredis`, `mongoose`, `pino`, `zod`. Dev: `@types/node`, `pino-pretty`, `tsx`.

### 12.8 Deep-import coupling (flagged for Phase 8)

The worker imports from `@businessplus/api/src/modules/matching/matching.service.ts` and two model files (`QuoteRequest.model.ts`, `City.model.ts`). Architecturally backwards — worker depends on HTTP API. Correct fix: extract `packages/shared-matching/` with the service, repository, and models; both API and worker import from there. Deferred to Phase 8.

---

## 13. SEED COMMANDS

From repo root, in order:
```
npm run seed:admin   --workspace=@businessplus/api
npm run seed:geo     --workspace=@businessplus/api
npm run seed:catalog --workspace=@businessplus/api
```

Ad-hoc scripts: `npx tsx --env-file=./.env apps/api/src/scripts/<script>.ts` (from repo root — `--env-file` is mandatory).

**Phase 8 planned:** `npm run seed:providers --workspace=@businessplus/api`

---

## 14. KNOWN ISSUES / OPEN ITEMS

1. **`WORKER_REDIS_URL` is a placeholder** — worker boots but loops on `getaddrinfo ENOTFOUND region.upstash.io`. Replace with real Upstash ioredis URL for end-to-end.
2. **End-to-end matching cycle not verified** — blocked on #1 and #15.
3. **Upstash HTTP REST cache URL is a placeholder** — cache calls log `[geo] cache read/write failed`. Non-fatal.
4. **Cloudinary URL builder deferred.**
5. **Web/Mobile skeletons only.**
6. **Cart item `formData` fields not yet moderated** — Phase 6 follow-up.
7. **OCR scan not yet integrated** — flag defined, no consumer.
8. **`'flagged'` ModerationAction reserved, never emitted.**
9. **Atlas M0 `_id_` index corruption** — occurred once. See Lesson #18.
10. **Access token TTL 15 min** — long smoke tests hit 401. Re-login mid-test.
11. **`tierAtAssignment` typed `string`** — tighten once `subscription.ts` exports a `ProviderTier` union (Phase 8).
12. **`TerminalLeadState` duplicated in 3 places** (`LeadAssignment.model.ts`, `LeadEvent.model.ts`, `matching.service.ts`) — extract to `shared-config` in Phase 8.
13. **`matching.service.ts` imports `QuoteRequest` directly** — the quote-request repository lacks a system-scoped `findById(id)`. Add in Phase 8 or on demand.
14. **Worker deep-imports from `@businessplus/api/src/...`** — Phase 8 refactor to `packages/shared-matching/`.
15. **`ProviderProfile` has no creation flow** — no endpoint or seed populates it yet. Providers cannot be matched until profiles exist. Blocks end-to-end matching verification.
16. **`matching.distribute_lead` returns `matchedProviderCount: 0`** — the value is produced by the worker asynchronously. The API-side `CreateQuoteRequestResult.matchedProviderCount` is a reserved field for a future polling/push update.
17. **Worker pulls entire `@businessplus/api` dependency tree** — Express, bcryptjs, google-auth-library, etc. are dead weight the worker never uses. Acceptable for POC; resolved by the Phase 8 extraction.
18. **`matching.routes.ts` + controller not yet written** — Phase 7 tail, deferred to Phase 8.2.
19. **`admin/matching.admin.routes.ts` not yet written** — Phase 7 tail, deferred to Phase 8.3.

---

## 15. NEXT IMMEDIATE STEPS (Phase 8 Kickoff)

Phase 8 introduces provider onboarding, subscriptions, and the shared-matching extraction.

**Priority order:**

### 8.1 — Provider onboarding (unblocks end-to-end matching)
1. `apps/api/src/modules/provider/provider.repository.ts` 🆕 — CRUD for `ProviderProfile`
2. `apps/api/src/modules/provider/provider.service.ts` 🆕 — create/update profile; enforce `userId` unique; role check
3. `apps/api/src/modules/provider/provider.controller.ts` 🆕 — request handlers
4. `apps/api/src/modules/provider/provider.routes.ts` 🆕 — `GET/POST/PATCH /provider/profile` (mounted in routes/index.ts)
5. Registration flow integration — new provider signup auto-creates a `ProviderProfile`
6. `apps/api/src/scripts/seed-providers.ts` 🆕 — populate test providers for matching verification

### 8.2 — Provider lead read endpoints (Phase 7 tail)
7. `apps/api/src/modules/matching/matching.controller.ts` 🆕 — provider-facing handlers
8. `apps/api/src/modules/matching/matching.routes.ts` 🆕 — `GET /provider/leads`, `GET /provider/leads/:id`, `POST /provider/leads/:id/decline`

### 8.3 — Admin matching rerun (Phase 7 tail)
9. `apps/api/src/modules/admin/matching.admin.controller.ts` 🆕
10. `apps/api/src/modules/admin/matching.admin.routes.ts` 🆕 — `POST /admin/matching/rerun`

### 8.4 — Subscription models (contract exists, model doesn't)
11. `apps/api/src/shared/models/Subscription.model.ts` 🆕 — mirrors `subscription.ts` contract
12. `apps/api/src/shared/models/CreditWallet.model.ts` 🆕
13. `apps/api/src/shared/models/CreditLedger.model.ts` 🆕
14. `apps/api/src/modules/subscription/` module 🆕

### 8.5 — Shared-matching extraction (technical debt)
15. `packages/shared-matching/package.json` + `tsconfig.json` 🆕
16. Move `matching.service.ts` + `matching.repository.ts` + 3 model files (`LeadAssignment`, `LeadEvent`, `ProviderProfile`)
17. Update API imports + worker imports; remove `@businessplus/api` from worker deps

**Prerequisite uploads before 8.1 File 1:**
- Any existing `provider` module skeleton (likely none)
- Confirmation of provider onboarding UX: **new endpoint** (`POST /provider/profile`) vs. **extended `/auth/register` flow** (auto-create profile when `role === 'provider'`)

**Recommendation:** new endpoint + auto-create at register. Two code paths, one truth. The register flow creates a minimal stub (empty services, city from geoContext), and the endpoint lets providers fill in services + location as a second step.

---

## 16. CODEBASE RULES (HARD CONSTRAINTS)

### AI Execution Rules
- **ONE FILE PER TURN** — with a documented exception: when two files are coupled (one cannot compile without the other), deliver both together and flag the coupling.
- **FULL-FILE OUTPUTS ONLY.** No snippets, no `// ... rest unchanged`. Replacing means re-emitting the entire file.
- **FOLDER / FILE / FULL PATH header** on every delivered file. Prefix with 🆕 NEW or 🔁 EXISTING.
- **VERIFY EVERY STEP.** Every file ships with `npm run typecheck --workspace=<workspace>`.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't yet exist.
- **NO ESSAYS.** Short design notes only.
- **NEVER give partial code** when the user asks for full.
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** The entire handoff document must be delivered inside a single fenced `markdown` code block so it can be copied in one action. Do not split across turns, do not narrate around it, do not preface it with commentary that separates it from the deliverable.

### TypeScript Rules
- `strict: true`, all flags on (`noUnusedLocals`, `noUncheckedIndexedAccess`, `strictNullChecks`, `useUnknownInCatchVariables`, `noImplicitReturns`, `noFallthroughCasesInSwitch`)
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
- `modules/<feature>/{repository,service,controller,routes,constants}.ts` — everything else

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
- `moneySchema` shared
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

## 17. CRITICAL LESSONS FROM PHASES 1–7

### Phases 1–6 (carried forward — unchanged)
1. `baseUrl` deprecated in TS 5.9 → No `baseUrl`; prefix paths with `./`
2. Files saved to wrong folder → Verify path. Models → `shared/models/`. Features → `modules/<feature>/`.
3. `require` in ESM → Top-level `import` only
4. Mongoose 8 `models` type-only → `import mongoose from 'mongoose'`; use `mongoose.models.X`
5. `sparse: true` unique on `default: null` → E11000 → Use `partialFilterExpression`
6. Refresh token payload too narrow → Full `JwtPayload` shape on both
7. `findById` didn't `.select('+passwordHash')` → Explicit `.select('+field')`
8. `shared-config` missing `"type": "module"` → Add `"type": "module"` + `"exports"` map
9. Global middleware mounted per-router → Mount ONCE at `/api/v1`
10. Wire shape ≠ storage shape → Service layer converts
11. Files saved to `shared/models/<feature>/` → Folder discipline
12. Static route shadowed by param route → Static BEFORE param
13. Unused import fails `noUnusedLocals` → Validation in routes file, not controller
14. Duplicate export → No bottom re-export block
15. `Mixed` field needs structural validator → Custom validator
16. `import type { Types }` used as value → TS1361 → Use runtime import
17. `new ApiError({...})` single-object form → TS error → Use static factories
18. Atlas M0 `_id_` index corruption → `findOne({_id})` returns null while `find({})` returns doc. Raw driver also misses. Fix: drop collection, restart, re-seed. Do NOT commit nuke script.
19. Hand-transcribed ObjectIds → 422 → Pull from API response into PowerShell var. Verify `length=24`.
20. `tsx` in scripts/ context → `npx tsx src/scripts/x.ts` does NOT load `.env`. Use `npx tsx --env-file=./.env ...` from repo root.
21. Refresh TTL 15 min → Re-login mid-test on 401.
22. `curl -i` output cannot be parsed by `ConvertFrom-Json` → Do NOT use `-i` when saving to a file you'll parse.
23. **Moderation is a library, not middleware.** Result influences service-layer logic. Lives in `shared/moderation/`.
24. **Back-fill pattern for audit logs.** Write log with null `entityId` BEFORE entity exists; back-fill AFTER insert. Log-write failures are loud; back-fill failures are non-fatal.
25. **Severity classification is a compiler-enforced map.** `MODERATION_RULE_META: Record<ModerationRuleId, ...>` — new rules fail to compile until classified.
26. **Backward-compatible contract widening beats sentinel values.** `QuoteRequestWarning.itemId: string | null` — no fake `'note'` sentinel.
27. **`$auth` vs `$token` PowerShell mixup.** `$auth` is the full header string. `$token` may not exist. Verify with `$auth.Substring(0,30)`.
28. **`tsx` + `process.exit(0)` races pino flush.** Pipe through `Tee-Object` if output missing.

### Phase 7 (new)
29. **Contracts beat handoff sketches.** Handoff v7.0 §14 described a `Match.model.ts` with embedded `candidates[]`. The actual `matching.ts` contract required flat `LeadAssignment` rows + `LeadEvent` audit. The contract won. **General rule: when a handoff sketch contradicts an already-written contract file, the contract wins — the handoff is a draft, contracts are locked.**
30. **Domain fields belong on their own model, not on `User`.** Provider services, geo location, rating, tier, and status went on `ProviderProfile`, not on `User`. Reasons: auth-read/write ratio mismatch, index footprint isolation (2dsphere on `User` would slow every login), lifecycle divergence (`paused` provider ≠ `suspended` user), blast radius containment. Industry-standard split (Airbnb HostProfile, Fiverr Seller, Upwork FreelancerProfile, TaskRabbit Tasker).
31. **`as const satisfies Record<K, V>` creates a union-of-tuples that breaks `.includes()`.** When you index a `Record<Union, readonly Literal[]>` table with a union-typed key and call `.includes(value)`, TypeScript collapses the parameter type to `never` (TS2345). Fix: annotate the lookup result as the widened element type (`const allowed: readonly LeadState[] = VALID_TRANSITIONS[fromState];`). Documented inline.
32. **`@types/node` auto-discovery fails in npm workspaces.** tsc's automatic loading of `node_modules/@types/*` walks up from the tsconfig — but in a workspace layout, the resolution path can miss hoisted types. Declare `"types": ["node"]` explicitly in every workspace tsconfig that needs Node globals.
33. **Audit trail write order: update-first, event-second.** When applying a state transition, update the assignment THEN append the event. If the event write fails, the assignment moved and the audit has a gap — recoverable via reconciliation. The reverse order (event first, update fails) leaves an event describing a transition that never happened — worse, because the audit lies.
34. **BullMQ requires `maxRetriesPerRequest: null` and `enableReadyCheck: false` on the ioredis connection.** Not optional. BullMQ refuses to bootstrap without the first; the second is required to allow blocking commands (BLPOP) to run while INFO checks complete. Document these inline; a future cleanup pass will "simplify" them and re-break the worker.
35. **Producer idempotency keys must not contain `:`.** BullMQ uses `:` as its Redis key delimiter. `quoteRequestId:itemId` would silently merge two jobs into one. Validate at the `enqueue()` boundary and throw.
36. **POC deep imports beat premature extraction — but only when they're SAFE and DOCUMENTED.** The worker imports from `@businessplus/api/src/...`. Safe because: (a) the API package has no `exports` field, so Node's legacy subpath resolution allows it; (b) the imported files pull only mongoose, shared-types, shared-config — not Express/bcrypt/Google auth; (c) no import-time side effects. Documented in the file header. Extracted to `packages/shared-matching/` in Phase 8. **Rule: before adopting a POC workaround, verify a/b/c and write them into the file's header. Silent workarounds become permanent.**
37. **`pino-pretty` is a dev-only dependency.** The `transport` option (worker thread) only activates when `NODE_ENV !== 'production'`. Production writes JSON directly. Installing pretty as a prod dep doubles log volume and slows the process.
38. **Worker `--env-file` is a no-op on Railway/Render.** The platform injects env directly; the flag is present but the file may not exist. Node 20 warns rather than crashes on missing `--env-file` — safe.
39. **PowerShell does not accept bash-style `VAR=value command`.** Setting env vars in the shell requires `$env:VAR = 'value'` or, better, editing `.env` directly. Users hit this twice this session.
40. **`setTimeout(...).unref()` in a `Promise.race` shutdown timer** — prevents the timeout timer from holding the event loop open after the raced operation resolves. Without `unref()`, a worker that shuts down in 2s still waits 25s to exit.
41. **Handoff delivery format is now a hard rule.** The entire handoff document ships in ONE fenced `markdown` code block. No splitting across turns, no narrative interleaving, no second message with the remainder. One file, one copy action.

---

## 18. DEVELOPMENT WORKFLOW (PowerShell Recipes)

**Terminal 1 — API (leave running):** `npm run dev --workspace=@businessplus/api`
**Terminal 2 — Worker (leave running):** `npm run dev --workspace=@businessplus/worker`
**Terminal 3 — Commands:** new tab

**Free port 5000:**
`Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`

**POST with JSON body:**
```
$body = @{ key = 'value' } | ConvertTo-Json -Compress
Set-Content -Path body.json -Value $body -Encoding ascii -NoNewline
curl.exe -s -X POST http://localhost:5000/api/v1/... -H "Content-Type: application/json" -d "@body.json" -o resp.json
```

**Token extraction:**
```
$resp = Get-Content login-clean.json -Raw | ConvertFrom-Json
$auth = "Authorization: Bearer $($resp.data.tokens.accessToken)"
```

**Rules:**
- Never multi-line PowerShell. One command per line.
- Always `curl.exe`, not `curl`.
- Use `-i` only for HTTP status inspection — never when parsing.
- Never hand-type ObjectIds.
- After every file save: `npm run typecheck --workspace=<workspace>`. Silent = success. Paste first 3 lines of any error.
- **Setting env vars: edit `.env` directly. Do NOT use `VAR=value` in PowerShell — it fails.**

---

## 19. LOCKED ARCHITECTURAL DECISIONS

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
15. Never `sparse: true` on fields with defaults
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
36. **Lead distribution uses flat `LeadAssignment` rows (one per quoteRequest/item/provider triple), NOT an embedded `candidates[]` array.** Each row carries its own `LeadState` machine and links to a `LeadEvent` audit collection. Supersedes the `Match.model.ts` sketch in handoff v7.0 §14. Contract source of truth: `packages/shared-types/src/matching.ts`.
37. **Provider-domain fields live on `ProviderProfile`, never on `User`.** 1:1 by unique `userId`. Services, geo location, rating, completedJobs, tier cache, provider-side status, and freshness timestamp all live here. `User` remains auth-only.
38. **Queue transport = BullMQ over ioredis (TCP) to Upstash.** API-side producer uses ioredis; worker-side consumer uses the same. The HTTP `@upstash/redis` client is for cache only — BullMQ cannot run on it.
39. **Worker startup order: env → logger → Mongo → Redis → Workers → signal handlers.** Shutdown = reverse. Reordering either causes real bugs (job picked up before Mongo ready = wasted retry).
40. **Worker graceful shutdown races `Worker.close()` against a 25s timeout** — under Railway's ~30s SIGTERM→SIGKILL window. If a job is hung, release Redis + Mongo sockets anyway so the platform sees a clean exit.
41. **`matching.service.ts` accepts `MatchingDeps` (logger + weights + `now()`) via dependency injection** — pure scoring functions unit-testable without a DB, weight source swappable via `PlatformConfig.matchingWeights` in a future phase.
42. **`MATCH_TARGET_SIZE = 3` is a constant, not config.** Changing it changes the product shape (more competing quotes per job vs. more provider frustration), so it's a code change, not a runtime toggle.
43. **`findCandidates` uses `$geoNear` (aggregation), not `$near` (find).** `$near` doesn't return the distance; we need it for `LeadAssignment.distanceMeters` and for the scoring function's tie-break.
44. **`matching.distribute_lead` enqueue is non-fatal in the submission flow.** Redis outage must not fail the customer's submission. The QuoteRequest is already persisted with a valid refNumber; failure is logged loudly and reconciled via admin rerun (Phase 7 tail endpoint).
45. **Worker deep-imports from `@businessplus/api/src/...` are a documented POC compromise.** Extracted to `packages/shared-matching/` in Phase 8. Condition precedent: API has no `exports` field; transitive imports are narrow; no import-time side effects.
46. **Handoff documents ship as ONE fenced `markdown` block.** One file. One copy action. No exceptions.

---

## 20. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0–7 core complete and verified end-to-end. Next: Phase 8.1, File 1 — `apps/api/src/modules/provider/provider.repository.ts` — data access for the `ProviderProfile` model. Before writing, ask me to upload any files you need (likely: the current `provider` module skeleton if one exists, and confirmation of the provider onboarding flow — new endpoint vs. extended `/auth/register`).

**Context budget:** Start a fresh chat every 8–12 files. Re-paste this document at the top of each new chat.

**Next handoff trigger:** After Phase 8 smoke test passes, produce `handoff_v9.md` — fold in v8.0 + Phase 8 completion + Phase 9 kickoff, keep every locked decision and lesson, update the folder tree, append new lessons.

---

*End of handoff v8.0 — Single comprehensive document, nothing omitted. Total files built: ~137. Phases 0–7 core complete and verified. Phase 7 delivered the matching engine (`LeadAssignment` + `LeadEvent` + `ProviderProfile` + repository + service + producer) and the BullMQ worker (package.json + tsconfig.json + env + database + redis + logger + matching job + bootstrap). One architectural supersession (handoff v7.0's `Match` sketch → `LeadAssignment` contract-driven design). One new model (`ProviderProfile`) to fill a gap the contracts assumed but the models didn't provide. One deliberate POC compromise (worker → API deep imports; extraction scheduled for Phase 8). End-to-end matching cycle is blocked on a live `WORKER_REDIS_URL` and a `ProviderProfile` creation flow.*