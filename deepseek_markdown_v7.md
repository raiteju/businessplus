# BusinessPlus — Context Handoff File v7.0

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 7.0 | Last updated: End of Phase 6 — anti-bypass moderation pipeline fully wired and verified.
> Save as `handoff_v7.md` at the repo root. Delete `handoff_v6.md`. This is the ONLY handoff file you need.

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
12. Seed Commands
13. Known Issues / Open Items
14. Next Immediate Steps (Phase 7 Kickoff)
15. Codebase Rules (Hard Constraints)
16. Critical Lessons From Phases 1–6
17. Development Workflow (PowerShell Recipes)
18. Locked Architectural Decisions
19. Resume Instructions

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
- Worker: Node.js + BullMQ → Railway/Render free tier (MUST be outside Vercel) — Phase 7
- Queues: BullMQ + Upstash Redis

### Data & Storage
- Database: MongoDB + Mongoose 8 (Atlas M0 free tier, 512MB, no backups — POC only)
- Cache/Queue/Locks: Upstash Redis (free tier, 500K commands/month)
  - API: `@upstash/redis` (HTTP/REST)
  - Worker: `ioredis` (TCP) — Phase 7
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
├── handoff_v7.md                      ← THIS FILE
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
│   │       ├── matching.ts
│   │       ├── moderation.ts          ← Phase 6: added 'sensitive_data'
│   │       ├── notification.ts
│   │       ├── payment.ts
│   │       ├── platform-config.ts
│   │       ├── queues.ts
│   │       ├── quotation.ts
│   │       ├── quote-request.ts       ← Phase 6: Warning itemId/serviceName nullable
│   │       ├── review.ts
│   │       └── subscription.ts
│   │
│   ├── shared-config/                 ✅ COMPLETE (9 files)
│   │   └── src/                       — has "type": "module" + "exports" map
│   │       ├── pagination.ts
│   │       ├── constants.ts
│   │       ├── moderation-patterns.ts ← Phase 6: 23 rules + MODERATION_RULE_META
│   │       └── ... (6 more)
│   │
│   └── ui-tokens/                     ✅ COMPLETE (6 files)
│
└── apps/
    ├── api/                           ✅ PHASES 1–6 COMPLETE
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
    │       │   ├── moderation/             ← Phase 6: NEW FOLDER
    │       │   │   └── moderate.ts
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
    │       │   │   └── ModerationLog.model.ts    ← Phase 6: NEW
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── auth/              ✅ COMPLETE
    │       │   ├── geo/               ✅ COMPLETE
    │       │   ├── address/           ✅ COMPLETE
    │       │   ├── catalog/           ✅ COMPLETE
    │       │   ├── cart/              ✅ COMPLETE
    │       │   └── quote-request/     ✅ COMPLETE
    │       │       ├── quote-request.constants.ts
    │       │       ├── quote-request.repository.ts
    │       │       ├── quote-request.service.ts   ← Phase 6: moderation wired
    │       │       ├── quote-request.controller.ts
    │       │       └── quote-request.routes.ts
    │       └── scripts/
    │           ├── seed-admin.ts
    │           ├── seed-geo.ts
    │           └── seed-catalog.ts
    │
    ├── worker/                        ⏳ skeleton only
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

### 🎯 Phase 7 — Matching Engine + BullMQ Worker (NEXT)
See Section 14.

---

## 5. ROUTE AGGREGATOR (CRITICAL)

`apps/api/src/routes/index.ts`:

- Global: `routes.use(optionalAuthenticate)` → `routes.use(geoContext)`
- Feature routers: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`
- Commented future: `/quotations` (9), `/reviews` (11), `/subscriptions` (8), `/payments` (10), `/notifications` (12), `/admin` (13)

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

### Quote Requests (Phase 5 + 6)
POST `/quote-requests` 🔒 (moderated) · GET `/quote-requests?status=&page=&pageSize=` 🔒 · GET `/quote-requests/:id` 🔒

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

### Address wire form
`{ id, userId, label, streetAddress, buildingName | null, aptNo | null, cityId, geoPoint: [lon, lat], geocoded, isDefault, createdAt, updatedAt }`

---

## 8. ENVIRONMENT VARIABLES

`.env` at repo root, loaded by `apps/api` via `--env-file=../../.env`.

**Required:** `NODE_ENV`, `PORT`, `MONGODB_URI`, `MONGODB_DB_NAME`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL`

**Optional:** `UPSTASH_REDIS_URL` + `UPSTASH_REDIS_TOKEN` (placeholder → graceful degradation), `GOOGLE_CLIENT_ID`, `CLOUDINARY_*`, `ENABLE_OCR_SCAN`

**Known:** Redis URL is a placeholder. Cache calls fail gracefully. API fully functional without Redis.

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

## 12. SEED COMMANDS

From repo root, in order:
```
npm run seed:admin   --workspace=@businessplus/api
npm run seed:geo     --workspace=@businessplus/api
npm run seed:catalog --workspace=@businessplus/api
```

Ad-hoc scripts: `npx tsx --env-file=./.env apps/api/src/scripts/<script>.ts` (from repo root — `--env-file` is mandatory).

---

## 13. KNOWN ISSUES / OPEN ITEMS

1. Upstash Redis placeholder URL → cache calls log `[geo] cache read/write failed`. Non-fatal.
2. Cloudinary URL builder deferred.
3. Worker skeleton only — `apps/worker/` empty (Phase 7).
4. Web/Mobile skeletons only.
5. Cart item `formData` fields not yet moderated — Phase 6 follow-up.
6. OCR scan not yet integrated — flag defined, no consumer.
7. `'flagged'` ModerationAction reserved, never emitted.
8. Atlas M0 `_id_` index corruption — occurred once. See Lesson #18.
9. Access token TTL 15 min — long smoke tests hit 401. Re-login mid-test.

---

## 14. NEXT IMMEDIATE STEPS (Phase 7 Kickoff)

Phase 7 introduces the matching engine and the worker app.

**Order of delivery:**

1. `apps/api/src/shared/models/Match.model.ts` 🆕 — one doc per (quoteRequest, item); fields: `quoteRequestId`, `itemId`, `cityId`, `candidates: [{ providerId, score, distanceKm, rank }]`, `algorithm`, `runAt`
2. `apps/api/src/modules/matching/matching.repository.ts` 🆕 — read candidates via ServiceArea + provider User + geo proximity
3. `apps/api/src/modules/matching/matching.service.ts` 🆕 — scoring function; uses `MATCHING_WEIGHTS`, city radius filter, top-N per item
4. Wire an event/queue emit into `quote-request.service.ts` after insert
5. `apps/worker/` bootstrap — BullMQ worker, ioredis connection to Upstash, `matching` job consumer
6. `shared-config/src/queues.ts` — job name constants and payload types
7. `apps/worker/src/config/redis.ts` — ioredis singleton (TCP)

**Prerequisite uploads before File 1:**
- `packages/shared-types/src/matching.ts`
- `packages/shared-config/src/matching-weights.ts`
- `packages/shared-types/src/queues.ts`
- `apps/api/src/shared/models/ServiceArea.model.ts`

---

## 15. CODEBASE RULES (HARD CONSTRAINTS)

### AI Execution Rules
- **ONE FILE PER TURN** — with a documented exception: when two files are coupled (one cannot compile without the other), deliver both together and flag the coupling.
- **FULL-FILE OUTPUTS ONLY.** No snippets, no `// ... rest unchanged`. Replacing means re-emitting the entire file.
- **FOLDER / FILE / FULL PATH header** on every delivered file. Prefix with 🆕 NEW or 🔁 EXISTING.
- **VERIFY EVERY STEP.** Every file ships with `npm run typecheck --workspace=@businessplus/api`.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't yet exist.
- **NO ESSAYS.** Short design notes only.
- **NEVER give partial code** when the user asks for full.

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
- `shared/moderation/` — service-layer libraries (Phase 6 convention)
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
- Workspace tsconfigs minimal: `extends` base + `noEmit: true` only
- Workspace packages with runtime values need `"type": "module"` + `"exports"` map
- Money always integer minor units + ISO code
- `moneySchema` shared
- `cityId` scoping — no `tenantId`
- `apps/api` ESM only
- Cross-cutting middleware mounted ONCE at `/api/v1`
- Static paths BEFORE param paths
- DELETE = soft delete
- PATCH with empty body = 422

### Naming Conventions
- Files: `kebab-case.ts`, `PascalCase.model.ts`, `PascalCase.schema.ts`
- Types: `PascalCase` · Functions: `camelCase` · Constants: `SCREAMING_SNAKE_CASE`
- Union members: `snake_case` literals
- Routes: `kebab-case` · Params: `camelCase`

### Code Style
- 2-space indent, single quotes, trailing commas, 100-char width, LF, semicolons
- No `console.log` — use `console.warn`/`console.error` or `req.log`
- Braces on every `if`/`for`/`while`

---

## 16. CRITICAL LESSONS FROM PHASES 1–6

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

---

## 17. DEVELOPMENT WORKFLOW (PowerShell Recipes)

**Terminal 1 — server (leave running):** `npm run dev --workspace=@businessplus/api`
**Terminal 2 — commands:** new tab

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
- After every file save: `npm run typecheck --workspace=@businessplus/api`. Silent = success. Paste first 3 lines of any error.

---

## 18. LOCKED ARCHITECTURAL DECISIONS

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
11. Workspace tsconfigs = minimal shape only
12. `shared-types` = zero-runtime types only
13. `shared-config` = runtime constants; requires `"type": "module"` + `"exports"`
14. `apps/api` = ESM only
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

---

## 19. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0–6 complete and verified end-to-end. Next: Phase 7, File 1 — `apps/api/src/shared/models/Match.model.ts` — the per-item provider assignment model. Before writing, ask me to upload: `packages/shared-types/src/matching.ts`, `packages/shared-config/src/matching-weights.ts`, `packages/shared-types/src/queues.ts`, `apps/api/src/shared/models/ServiceArea.model.ts`. Follow the ONE FILE PER TURN rule and the FOLDER/FILE/FULL PATH header format.

**Context budget:** Start a fresh chat every 8–12 files. Re-paste this document at the top of each new chat.

**Next handoff trigger:** After Phase 7 smoke test passes, produce `handoff_v8.md` — fold in v7 + Phase 7 completion + Phase 8 kickoff, keep every locked decision and lesson, update the folder tree, append new lessons.

---

*End of handoff v7.0 — Single comprehensive document, nothing omitted. Total files built: ~122. Phases 0–6 fully verified end-to-end. Phase 6 delivered the anti-bypass moderation pipeline: 23 rules in shared-config, ModerationLog model, service-layer scanner library, and full integration into quote-request submission — verified live with note redaction, warning attachment, and correct ModerationLog entity back-fill.*