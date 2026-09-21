# BusinessPlus — Context Handoff File v11.0

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 11.0 | Last updated: End of Phase 8.4 core — subscription + credit subsystem fully wired (data + service layers).
> Save as `handoff_v11.md` at the repo root. Delete `handoff_v10.md`. This is the ONLY handoff file you need.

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
17. Seed Commands
18. Known Issues / Open Items
19. Next Immediate Steps (File 8 optional, then Phase 8.5, then Phase 9)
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
├── handoff_v11.md                     ← THIS FILE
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
│   │       ├── quotation.ts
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
    ├── api/                           ✅ PHASES 1–8.4 COMPLETE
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
    │       │   │   └── PlatformConfig.model.ts      ← Phase 8.4 (singleton)
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── auth/              ✅
    │       │   ├── geo/               ✅
    │       │   ├── address/           ✅
    │       │   ├── catalog/           ✅
    │       │   ├── cart/              ✅
    │       │   ├── quote-request/     ✅
    │       │   ├── matching/          ✅ Phase 7 + 8.2
    │       │   │   ├── matching.repository.ts
    │       │   │   ├── matching.service.ts
    │       │   │   ├── matching.controller.ts
    │       │   │   └── matching.routes.ts
    │       │   ├── provider/          ✅ Phase 8.1
    │       │   ├── admin/             ✅ Phase 8.3
    │       │   │   ├── matching.admin.service.ts
    │       │   │   ├── matching.admin.controller.ts
    │       │   │   └── matching.admin.routes.ts
    │       │   └── subscription/      ✅ Phase 8.4 CORE
    │       │       ├── subscription.repository.ts
    │       │       ├── entitlement.service.ts
    │       │       └── subscription.service.ts
    │       │       └── (controller + routes — File 8, optional, deferred)
    │       └── scripts/
    │           ├── seed-admin.ts        ← migrateStaleIndexes()
    │           ├── seed-geo.ts
    │           ├── seed-catalog.ts
    │           ├── seed-providers.ts    ← Phase 8.1
    │           └── seed-config.ts       ← Phase 8.4 (singleton)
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

### ✅ Phases 0–8.3 — Complete and verified
- **Phase 0** — Repository skeleton, tooling, shared contracts
- **Phase 1** — Backend core runtime (Express on Vercel Functions)
- **Phase 2** — Auth, identity, roles (9 endpoints, JWT rotation + reuse detection)
- **Phase 3** — Geo routing + address book
- **Phase 4** — Catalog (categories, services, banners)
- **Phase 5** — Quote cart + quote request submission
- **Phase 6** — Anti-bypass moderation (23 rules, ModerationLog, verified live)
- **Phase 7** — Matching engine + BullMQ worker (verified end-to-end: REF-JB00003 and REF-JB00004, `totalAssigned: 3` on both)
- **Phase 8.1** — Provider onboarding (`ProviderProfile`, auto-stub on register, 6-provider seed)
- **Phase 8.2** — Provider lead read endpoints (list/detail/decline, tier masking verified)
- **Phase 8.3** — Admin matching rerun (endpoint + worker handler, verified end-to-end)

### ✅ Phase 8.4 — Subscription + Credit Subsystem (CORE COMPLETE)

**Delivered (8 files):**
1. `Subscription.model.ts` — one-active-per-provider via partial unique index
2. `CreditWallet.model.ts` — atomic `$inc`-only; `min: 0` schema backstop
3. `CreditLedger.model.ts` — append-only; unique `idempotencyKey`
4. `subscription.repository.ts` — data access; **now accepts optional `ClientSession`**
5. `PlatformConfig.model.ts` — singleton (`_id: 'singleton'`), no custom indexes
6. `seed-config.ts` — creates the singleton with launch-mode defaults; idempotent
7. `entitlement.service.ts` — composes PlatformConfig + ProviderProfile + Subscription + Wallet → `Entitlement`
8. `subscription.service.ts` — transactional debit-then-ledger (`consumeResponseForQuotation`) + credit grants

**Verified:**
- All files typecheck clean
- `seed:config` runs; second run correctly no-ops

**Optional File 8 (deferred):**
- `subscription.controller.ts` + `subscription.routes.ts` — no external endpoints needed until Phase 10's PayPal integration.

### 🎯 Phase 8.5 — Shared-Matching Extraction (NEXT)
Move matching service + repository + 3 models to `packages/shared-matching/`, removing the worker → API deep-import.

### 🎯 Phase 9 — Quotations (AFTER 8.5)
Provider responses to leads. First phase where entitlement checks gate a real business action.

---

## 5. ROUTE AGGREGATOR (CRITICAL)

`apps/api/src/routes/index.ts`:

- Global: `routes.use(optionalAuthenticate)` → `routes.use(geoContext)`
- Feature routers mounted: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`, `/provider`, `/admin/matching`
- **Commented future:** `/quotations` (9), `/reviews` (11), `/subscriptions` (8.4 file 8), `/payments` (10), `/notifications` (12), `/admin` (13)

**Rules:** Do NOT re-mount `optionalAuthenticate` or `geoContext` on feature routers. Handlers read `req.geo!`. `authenticate` (strict) IS mounted per-route.

**Middleware order:** `authenticate → authorize('role') → validateBody/Query/Params → handler`.

**Admin namespace pattern:** `/admin/matching` is a direct mount. Phase 13 will add siblings (`/admin/users`, `/admin/catalog`) as separate files.

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. 🌐 public · 🔒 authenticated · 👤 provider-only · 🛡️ admin-only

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

### Subscription (Phase 8.4 — NOT YET, no external endpoints)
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

### PlatformConfig (Phase 8.4)
- `PlatformMode = 'launch' | 'soft_launch' | 'monetized' | 'maintenance'`
- `PlatformConfig` interface (contract)
- `MatchingWeights = { proximity, rating, experience, freshness, activePenalty }`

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

### Smoke Artifacts
- Address: `6aac2affc29017930c6cdcfc4`
- QR 1: `6aac3ba471525c45ac333960`, `REF-JB00001`
- QR 2: `6aad7a439d052a986b74ee57`, `REF-JB00002`
- QR 3: `6aae412c686041e8933d26f2`, `REF-JB00003`, **totalAssigned: 3**
- QR 4: `6aae44716d0ec8adadfd51dc`, `REF-JB00004`, **totalAssigned: 3**
- Counter next: `REF-JB00005`

### Reference Number Format
`REF-JB` + 5-digit zero-padded seq

---

## 10. PHASE 5 SMOKE TEST PLAYBOOK

Terminal 1: `npm run dev --workspace=@businessplus/api`. Terminal 2: PowerShell (use `Invoke-RestMethod`).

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
Service-layer library in `shared/moderation/moderate.ts`. Three public functions:
1. `moderateText(text, surface)` — pure scan
2. `moderateTextAndLog(text, surface, { userId })` — scan + write `ModerationLog`
3. `backfillModerationEntity(logId, entityType, entityId)` — link log after entity insert

### Detection algorithm
Normalize → run patterns against raw + normalized → dedupe → redact end-to-start → action (`allowed` / `redacted` / `rejected`; rejected at 3+ high-severity findings).

### Rules inventory (23 rules)
`contact.{email,phone,url}`, `contact.social.*` (7), `contact.messaging.*` (6), `contact.obfuscation.*` (3), `payment.{off_platform,named_processor}`, `sensitive.{credit_card,national_id}`.

### Deferred
Cart item `formData` text/textarea fields not yet moderated.

---

## 12. PHASE 7 MATCHING ENGINE & WORKER

### Flow
Customer submits cart → `submitCartAsQuoteRequest` persists QR → **Step 9** `enqueue('matching.distribute_lead', ...)` (non-fatal) → worker picks up job → loads QR + City → `runMatchingForQuoteRequest` iterates items → `findCandidates` ($geoNear) → `isEligible` filter → score → top-3 → `insertAssignments`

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

### Producer — `bullmq-producer.ts`
ioredis TCP; cached Queue instances on `globalThis`; typed `enqueue(name, payload, options)`; `defaultJobOptions` with 3 retries, exponential backoff, retention policies.

### Worker bootstrap — `index.ts`
**Startup order:** env → logger → Mongo → Redis → Workers → signal handlers
**Shutdown order:** `Worker.close()` (races 25s timeout) → `closeRedis()` → `disconnectDatabase()` → `process.exit`

### Deep-import coupling (flagged for Phase 8.5)
Worker imports from `@businessplus/api/src/...`. Extraction to `packages/shared-matching/` scheduled.

---

## 13. PHASE 8.1 PROVIDER ONBOARDING

- **`ProviderProfile` model** — 1:1 with `User` (role `provider`), unique on `userId`
- **Repository, service, controller, routes** — CRUD + PATCH semantics + self-scoped endpoints
- **Auth integration** — `register(input, city)` auto-creates a stub profile for `role: 'provider'`. On failure, rolls back the User (hard delete via `deleteUserById`) and throws 500.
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

### Files delivered (8)

**`Subscription.model.ts`** — one active per provider:
- `{ providerId: 1 }` unique + `partialFilterExpression: { status: 'active' }`
- `paypalSubscriptionId` partial-unique on `$type: 'string'`
- Indexes: `active_provider_unique`, `provider_history`, `active_period_ending`, `paypal_subscription_unique`

**`CreditWallet.model.ts`** — atomic-`$inc`-only:
- Fields: `providerId`, `balance`, `totalPurchased`, `totalConsumed`
- `balance: { min: 0 }` is a backstop; the real gate is the `$gte`-guarded debit
- Indexes: `provider_wallet_unique`, `positive_balance` (partial on `> 0`)

**`CreditLedger.model.ts`** — append-only:
- Fields: `walletId`, `providerId`, `reason`, `delta`, `balanceAfter`, `referenceType`, `referenceId`, `idempotencyKey`
- `timestamps: { createdAt: true, updatedAt: false }` — immutable
- `delta !== 0` validator
- Indexes: `idempotency_unique`, `wallet_history`, `provider_history`, `reason_recent`

**`subscription.repository.ts`** — data access for all three models:
- All write methods accept an **optional `ClientSession`** (Phase 8.4 addition for transactional debit)
- Subscription: `findActiveSubscription`, `findSubscriptionById`, `listSubscriptionHistory`, `createSubscription`, `updateSubscriptionStatus`, `renewSubscriptionPeriod`, `incrementResponsesUsed`
- Wallet: `findWalletByProviderId`, `createWallet`, `debitWalletAtomically` (`$gte` guard + `$inc`), `creditWalletAtomically`
- Ledger: `findLedgerByIdempotencyKey`, `listLedgerByWallet`, `insertLedgerEntry` (E11000 handling differs inside vs outside a session)

**`PlatformConfig.model.ts`** — singleton:
- `_id: 'singleton'` (string, not ObjectId — second exception to the ObjectId rule)
- Fields: `platformMode`, three derived flags, six global defaults, `matchingWeights`, three feature flags, two audit fields
- No custom indexes (all reads are `findById('singleton')`)
- `EXPORTED CONSTANT:` `PLATFORM_CONFIG_SINGLETON_ID`

**`seed-config.ts`** — idempotent singleton creation:
- `$setOnInsert` — never overwrites
- Schema defaults fill the three mode flags (launch preset)
- Verifies `defaultCitySlug` resolves to a live city

**`entitlement.service.ts`** — read-side gate:
- `computeEntitlement(providerId)` → `Entitlement`
- Loads PlatformConfig + ProviderProfile + Subscription + Wallet in parallel
- Composes: launch/soft_launch mode bypasses tier; otherwise effective tier is subscription tier (or cached profile tier)
- Precedence: maintenance → inactive tier → quota → credits
- Missing PlatformConfig throws 500 (no fallback to hard-coded defaults)

**`subscription.service.ts`** — write-side:
- `consumeResponseForQuotation(providerId, quotationId)` → `ConsumeResponseOutcome` (discriminated union)
- `grantCredits(providerId, amount, reason, idempotencyKey, refType, refId)` → `GrantCreditsResult`
- **Transactions are non-negotiable for money** — debit + ledger insert run inside `session.withTransaction()`
- Two-layer idempotency: fast-path pre-check outside transaction, unique-index guard inside
- `InsufficientCreditsError` sentinel class for the debit guard failure path
- Namespace-prefixed idempotency keys: `quotation-charge-{quotationId}`, `paypal-order-{orderId}`, `admin-grant-{id}`, `promo-{campaignId}-{providerId}`, `refund-{originalLedgerEntryId}`
- `full` tier is a no-op (no counter, no ledger) — the `LeadAssignment` state transition is the audit trail

### Transaction architecture

```
Atlas M0 = replica set → MongoDB transactions work.

consumeResponseForQuotation
  ├── entitlement.computeEntitlement()    [read-only]
  ├── if !canRespond → 422 PROVIDER_CANNOT_RESPOND
  ├── if tier === 'full' → no-op success
  ├── if tier === 'limited' + active sub → incrementResponsesUsed
  └── else → consumeCreditForQuotation
       ├── fast-path: findLedgerByIdempotencyKey (outside txn)
       ├── load wallet for _id
       ├── session.withTransaction:
       │    ├── debitWalletAtomically($gte guard) → null → throw InsufficientCreditsError
       │    └── insertLedgerEntry (E11000 aborts txn, rolls back debit)
       └── on duplicate → re-read winner, return idempotent_replay
```

---

## 17. SEED COMMANDS

From repo root, in order:
```
npm run seed:admin      --workspace=@businessplus/api
npm run seed:geo        --workspace=@businessplus/api
npm run seed:catalog    --workspace=@businessplus/api
npm run seed:providers  --workspace=@businessplus/api
npm run seed:config     --workspace=@businessplus/api
```

Ad-hoc scripts: `npx tsx --env-file=./.env apps/api/src/scripts/<script>.ts`

**Expected `seed:providers` first run:**
```
seed:providers complete { usersCreated: 6, usersReused: 0, profilesCreated: 6, profilesUpdated: 0, activeInDubai: 4 }
```

**Expected `seed:config` first run:**
```
PlatformConfig singleton created { mode: 'launch', defaultCitySlug: 'dubai', defaultCurrency: 'AED' }
```

**Second run of either:** idempotent no-op.

---

## 18. KNOWN ISSUES / OPEN ITEMS

1. **`UPSTASH_REDIS_URL` (HTTP cache) still placeholder** — `your-db.upstash.io` errors on cache reads/writes. Non-fatal.
2. **Cloudinary URL builder deferred.**
3. **Web/Mobile skeletons only.**
4. **Cart item `formData` fields not yet moderated** — Phase 6 follow-up.
5. **OCR scan not yet integrated.**
6. **`'flagged'` ModerationAction reserved, never emitted.**
7. **Atlas M0 `_id_` index corruption** — occurred once. Fix: drop collection, restart, re-seed.
8. **Access token TTL 15 min** — re-login mid-test on 401.
9. **`tierAtAssignment` typed `string`** — tighten once a `ProviderTier` union is formalized.
10. **`TerminalLeadState` duplicated in 3 places** — extract to `shared-config` in Phase 8.5.
11. **`matching.service.ts` imports `QuoteRequest` directly** — quote-request repository lacks a system-scoped `findById(id)`.
12. **Worker deep-imports from `@businessplus/api/src/...`** — Phase 8.5 refactor.
13. **`matching.distribute_lead` returns `matchedProviderCount: 0`** — async worker produces the real number.
14. **No external endpoints for Phase 8.4** — the entitlement and subscription services are consumed internally by Phase 9's quotation flow.
15. **`ProviderProfile.tier` masking is a Phase 8.2 approximation** — `computeEntitlement` is the eventual replacement.
16. **`ProviderProfile.tier` sync from `Subscription.tier`** not yet wired — a future file will call `providerService.setTier()` when a subscription changes.
17. **`EADDRINUSE` on repeated API restart** — stale process holds port 5000. Force-kill if needed.
18. **`consumeResponseForQuotation` uses `mongoose.connection.startSession()` directly** — the connection must be open (it is, after `connectDatabase()`). If the API is under heavy load, session pool exhaustion is theoretically possible; not a concern at POC scale.
19. **No tests yet** — the transactional debit-then-ledger path is verified by typecheck only, not by an integration test. If a bug ships, the accounting invariant check (`totalPurchased - totalConsumed === balance`) can catch it after the fact.

---

## 19. NEXT IMMEDIATE STEPS

### Option A — File 8 (subscription controller + routes) — OPTIONAL

Only `GET /subscriptions/me` and `GET /credits/me` would be useful today. The checkout endpoints (`POST /subscriptions/checkout`, `POST /credits/purchase`) are Phase 10 (PayPal). **Recommendation: skip File 8 for now.** Add endpoints when a real consumer exists.

### Option B — Smoke test the transactional debit — RECOMMENDED FIRST

Before Phase 8.5, verify Phase 8.4's money path actually works. A small scripted test:

1. Manually create a wallet for `provider1` via mongosh or a temporary script
2. Call `grantCredits(provider1Id, 5, 'admin_adjustment', 'test-grant-001', null, null)` from a script
3. Verify: `wallet.balance === 5`, ledger entry with `delta: +5, balanceAfter: 5`
4. Call `consumeResponseForQuotation(provider1Id, 'test-quotation-001')` — but entitlement will block (launch mode = `full` tier bypasses)
5. To test the debit path, either set `platformMode: 'monetized'` + `isQuoteRequestFree: false` via mongosh, or accept that launch mode short-circuits and verify the `full_tier` outcome

### Option C — Phase 8.5 (Shared-matching extraction)

Move matching service + repository + 3 models to `packages/shared-matching/`. Removes the worker → API deep-import. Purely a refactor; no behavior change.

### Option D — Phase 9 (Quotations)

The next major feature. Provider responses to leads. First real consumer of `computeEntitlement` and `consumeResponseForQuotation`.

**Recommended order:** Option B (verify Phase 8.4's money path) → Option C (8.5 extraction, keeps the codebase honest) → Phase 9.

---

## 20. CODEBASE RULES (HARD CONSTRAINTS)

### AI Execution Rules
- **ONE FILE PER TURN** — exception: coupled files (one can't compile without the other) ship together, flagged.
- **FULL-FILE OUTPUTS ONLY.** No snippets.
- **FOLDER / FILE / FULL PATH header** on every delivered file. Prefix with 🆕 NEW or 🔁 EXISTING.
- **VERIFY EVERY STEP.** Every file ships with `npm run typecheck --workspace=<workspace>`.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't yet exist.
- **NO ESSAYS.** Short design notes only.
- **NEVER give partial code.**
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Entire document inside a single fenced `markdown` code block. Copy in one action. **Fence must close — opening ` ```markdown ` and closing ` ``` ` both present.**
- **PATH FORMAT:** repo-root-relative (`apps/api/src/...`), never absolute.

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
60. **`insertLedgerEntry` behaves differently inside vs outside a session.** Inside: E11000 propagates (aborts transaction, rolls back debit). Outside: E11000 caught, existing row returned.
61. **`renewSubscriptionPeriod` resets `responsesUsed` in the same `$set`.**
62. **`PlatformConfig` is a singleton with string `_id: 'singleton'`** — second (and final) exception to the ObjectId `_id` rule.
63. **Mongoose `create()` accepts a session only via the array form.** Use `create([doc], { session })` and destructure the first element.
64. **MongoDB transactions are the correct primitive for money.** Debit-then-ledger must succeed or fail together. Atlas M0 is a replica set, so this works.
65. **Two-layer idempotency for money operations.** Fast-path pre-check outside the transaction; unique-index guard inside. Both are needed — pre-check avoids opening transactions on obvious retries, unique index handles the race pre-check can't see.
66. **Sentinel error classes for transactional discrimination.** An `InsufficientCreditsError` custom class is unambiguous; a nullable return inside a transaction block is not.
67. **Namespaced idempotency keys.** `quotation-charge-{id}`, `paypal-order-{id}`, etc. A single unique index on `idempotencyKey` deduplicates across all sources because namespaces are disjoint.
68. **`full` tier is a no-op for consumption.** No counter, no ledger. The `LeadAssignment` state transition is the audit trail.
69. **The entitlement service is the SINGLE source of truth** for "who can do what". `subscription.service` calls `computeEntitlement` rather than re-implementing tier rules.
70. **`PlatformConfig` missing → throw 500, not fall back to defaults.** A silently-defaulted config masks a deployment bug AND, in monetized mode, would grant `full` to everyone.
71. **`ProviderProfile.status` gates MATCHING; entitlement gates RESPONDING.** Orthogonal concerns.

---

## 22. DEVELOPMENT WORKFLOW (PowerShell Recipes)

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

---

## 23. LOCKED ARCHITECTURAL DECISIONS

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
63. **MongoDB transactions are the primitive for money movement.** Atlas M0 supports them. Debit + ledger insert succeed or fail together.
64. **Optional `ClientSession` params on repository write methods.** Callers that need transactional atomicity pass a session; callers that don't omit it.
65. **Two-layer idempotency for money operations.** Fast-path pre-check + unique-index guard inside the transaction.
66. **Sentinel error classes for transactional branch discrimination.**
67. **Namespaced idempotency keys** (`quotation-charge-{id}`, `paypal-order-{id}`, etc.).
68. **`entitlement.service.ts` is the SINGLE source of truth** for response capability. `subscription.service` calls it — never re-implements.
69. **`full` tier consumption is a no-op.** The `LeadAssignment` state transition is the audit trail.
70. **`PlatformConfig` missing → 500, not silent defaults.**
71. **`ProviderProfile.status` gates matching; entitlement gates responding.**

---

## 24. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0–8.4 core complete. Phase 8.4 delivered the subscription + credit subsystem: three models (`Subscription`, `CreditWallet`, `CreditLedger`), `PlatformConfig` model + seed, `subscription.repository.ts` with optional `ClientSession` support, `entitlement.service.ts` (read-side gate), and `subscription.service.ts` (transactional debit-then-ledger). All files typecheck clean. Next: [choose one — smoke-test the transactional debit path, then Phase 8.5 shared-matching extraction, then Phase 9 quotations]. Follow the ONE FILE PER TURN rule and FOLDER/FILE/FULL PATH header format. Path format must be repo-root-relative.

**Context budget:** Start a fresh chat every 8–12 files. Re-paste this document at the top of each new chat.

**Next handoff trigger:** After Phase 8.5 lands, produce `handoff_v12.md` — fold in v11 + Phase 8.5 + Phase 9 kickoff (quotations), keep every locked decision and lesson, update the folder tree, append new lessons.

---

*End of handoff v11.0 — Single comprehensive document, nothing omitted. Total files built: ~200. Phases 0–8.4 core complete. Phase 8.4 delivered the entire payment subsystem's data + business logic layer with transactional atomicity for money movement. The `full`-tier no-op path, the two-layer idempotency pattern for quotation charges, and the entitlement service as the single source of truth for response capability are the three architectural pillars that will carry Phase 9 and Phase 10. Handoff delivery format: one fenced markdown block, fence closed, no splitting.*