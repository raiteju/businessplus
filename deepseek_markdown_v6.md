# BusinessPlus — Context Handoff File v6.0

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 6.0 | Last updated: End of Phase 5 — cart module, quote-request submission, read endpoints, and smoke test ALL VERIFIED end-to-end.
> Supersedes v1, v2, v3, v4, v5. This is the ONLY handoff file you need. Everything lives in this one document.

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
11. Seed Commands
12. Known Issues / Open Items
13. Next Immediate Steps (Phase 6 Kickoff)
14. Codebase Rules (Hard Constraints)
15. Critical Lessons From Phases 1–5
16. Development Workflow (PowerShell Recipes)
17. Locked Architectural Decisions
18. Resume Instructions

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
- OCR: OCR.space behind `ENABLE_OCR_SCAN` — Phase 6

### Auth & Payments
- Auth: JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0
  - Password hashing: `bcryptjs` cost 10 with `needsRehash()` upgrade
  - Google flow: OIDC ID token verification (not redirect)
- Payments: PayPal Business SDK — Phase 10

### GeoIP
- Vercel native headers — fallback chain: query param → `X-City-Id` header → user default address → IP city → IP country → `PlatformConfig.defaultCitySlug`

---

## 3. FOLDER STRUCTURE (Verified On Disk)

businessplus/
├── package.json / package-lock.json / tsconfig.base.json
├── .gitignore / .prettierrc / eslint.config.mjs / .editorconfig / .env / .env.example
├── handoff_v6.md                      ← THIS FILE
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
│   │       ├── moderation.ts
│   │       ├── notification.ts
│   │       ├── payment.ts
│   │       ├── platform-config.ts
│   │       ├── queues.ts
│   │       ├── quotation.ts
│   │       ├── quote-request.ts
│   │       ├── review.ts
│   │       └── subscription.ts
│   │
│   ├── shared-config/                 ✅ COMPLETE (9 files)
│   │   └── src/                       — has "type": "module" + "exports" map
│   │       ├── pagination.ts          (normalizePagination, buildPaginationMeta)
│   │       ├── constants.ts
│   │       └── ... (7 more)
│   │
│   └── ui-tokens/                     ✅ COMPLETE (6 files)
│
└── apps/
    ├── api/                           ✅ PHASES 1–5 COMPLETE
    │   ├── package.json               scripts: dev, seed:admin, seed:geo, seed:catalog, typecheck, clean
    │   ├── tsconfig.json
    │   ├── vercel.json
    │   ├── api/index.ts               Vercel entrypoint (placeholder)
    │   └── src/
    │       ├── app.ts                 Express app assembly
    │       ├── index.ts               Server bootstrap
    │       ├── routes/index.ts        ← MOUNTS ALL FEATURE ROUTERS
    │       ├── config/
    │       │   ├── env.ts             Zod-validated env loader
    │       │   ├── database.ts        Mongoose singleton
    │       │   └── redis.ts           Upstash client w/ graceful degradation
    │       ├── shared/
    │       │   ├── core/
    │       │   │   ├── ApiError.ts
    │       │   │   ├── ApiResponse.ts
    │       │   │   └── asyncHandler.ts
    │       │   ├── middleware/
    │       │   │   ├── errorHandler.ts
    │       │   │   ├── notFound.ts
    │       │   │   ├── requestContext.ts   (pino)
    │       │   │   ├── validate.ts         (validateBody, validateQuery, validateParams)
    │       │   │   ├── authenticate.ts     (authenticate + optionalAuthenticate + requireAuth)
    │       │   │   └── geoContext.ts
    │       │   ├── models/            ← FLAT, only .model.ts + .schema.ts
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
    │       │   │   └── Counter.model.ts   (String _id, seq counter)
    │       │   └── types/express.d.ts     (req.log, req.id, req.user?, req.geo?)
    │       ├── modules/
    │       │   ├── auth/              ✅ COMPLETE
    │       │   ├── geo/               ✅ COMPLETE
    │       │   ├── address/           ✅ COMPLETE
    │       │   ├── catalog/           ✅ COMPLETE
    │       │   ├── cart/              ✅ COMPLETE
    │       │   └── quote-request/     ✅ COMPLETE
    │       │       ├── quote-request.constants.ts
    │       │       ├── quote-request.repository.ts
    │       │       ├── quote-request.service.ts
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

---

## 4. PHASE COMPLETION STATUS

### ✅ Phase 0 — Repository Skeleton, Tooling & Shared Contracts
- npm workspaces, `@businessplus/shared-types` (20 files), `@businessplus/shared-config` (9 files), `@businessplus/ui-tokens` (6 files)

### ✅ Phase 1 — Backend Core Runtime
- Express on Vercel Functions, `/health` + `/api/health` + bare `/`
- Full middleware chain: `requestContext` → `cookieParser` → body parsers → routes → `notFound` → `errorHandler`
- `ApiError`, `ApiResponse`, `asyncHandler`, Zod env loader, Mongoose singleton, Upstash Redis with fallback, pino logging, graceful shutdown

### ✅ Phase 2 — Authentication, Identity & Roles
- 9 endpoints: register, login, google, refresh, logout, me, forgot-password, reset-password, change-password
- JWT rotation with reuse detection, constant-time login, OAuth-only detection, Google account linking, bcrypt transparent upgrade
- Dual refresh delivery (httpOnly cookie `bp_refresh` + body)
- Verified end-to-end

### ✅ Phase 3 — Geo-Location Routing & Address Book
- Models: `Country`, `City` (2dsphere), `Address` (GeoJSON Point storage, tuple wire form)
- `geoContext` middleware with DI resolver — chain: query param → header → user default → IP city → IP country → platform default
- Endpoints (all verified 7/7)

### ✅ Phase 4 — Catalog: Categories, Services, Banners
- Models: `Category` (global), `Service` (global, `formSchema` Mixed w/ validator), `ServiceArea` (join), `Banner` (time-windowed)
- `validateParams` added to `validate.ts`
- `catalog.repository.ts` — two-step queries (no `$lookup`)
- `catalog.service.ts` — Redis cache layer
- Seed: 3 categories, 6 services, 24 ServiceArea rows
- Verified end-to-end 9/9

### ✅ Phase 5 — Quote Cart & Quote Request Submission (COMPLETE — smoke test passed)
All files built and verified:
- `money.schema.ts` (shared sub-schema, used by Service/Cart/QuoteRequest)
- `Service.model.ts` refactored to use shared money
- `Cart.model.ts` — embedded items, explicit String id, city-locked, one-per-user
- `QuoteRequest.model.ts` — snapshots address + items, dual status, unique refNumber
- `Counter.model.ts` — String _id, atomic `$inc` sequence
- `cart.repository.ts` — atomic `$push`/`$pull`/positional ops
- `cart.service.ts` — snapshotting, city-lock enforcement, wire grouping by category
- `cart.controller.ts` — 5 handlers, Zod schemas
- `cart.routes.ts` — all routes authenticated
- `quote-request.repository.ts` — `nextRefNumber()`, CRUD, mutation primitives
- `quote-request.service.ts` — submission flow, form validation, wire mapping
- `quote-request.constants.ts` — `QUOTE_REQUEST_DEFAULT_TTL_DAYS=14`, `QUOTE_REQUEST_MAX_ITEMS=20`
- `quote-request.controller.ts` — 3 handlers + Zod schemas
- `quote-request.routes.ts` — `authenticate` on all routes
- `routes/index.ts` — mounted `/cart` and `/quote-requests`
- Smoke test PASSED end-to-end — see Section 10

### 🎯 Phase 6 — Anti-Bypass Moderation Middleware (NEXT)
- Regex patterns from `shared-config/moderation-patterns.ts` (does not exist yet)
- Homoglyph normalization
- Applied to: `cart item formData` (decision pending — add-time vs submit-time)
- Applied to: `QuoteRequest.customerNote` at submit time
- Applied to: quotation text (Phase 9)
- `moderateContent` middleware (does not exist yet)
- `ModerationLog` document per finding (model does not exist yet)
- `QuoteRequestWarningCode: 'moderation_redacted'` is already in the wire contract — no contract change needed

---

## 5. ROUTE AGGREGATOR (CRITICAL)

`apps/api/src/routes/index.ts` mounts cross-cutting middleware globally at `/api/v1`:

- `routes.use(optionalAuthenticate)` — attaches `req.user` if token valid
- `routes.use(geoContext)` — attaches `req.geo` ALWAYS
- Then feature routers mount under their prefixes:
  - `/auth` → authRouter
  - `/geo` → geoRouter
  - `/addresses` → addressRouter
  - `/catalog` → catalogRouter
  - `/cart` → cartRouter
  - `/quote-requests` → quoteRequestRouter
  - (commented, future) `/quotations` (Phase 9), `/reviews` (Phase 11), `/subscriptions` (Phase 8), `/payments` (Phase 10), `/notifications` (Phase 12), `/admin` (Phase 13)

Rules:
- Do NOT re-mount `optionalAuthenticate` or `geoContext` on feature routers. They are already global.
- Handlers read `req.geo!` — justified by global mount + resolver hard-fails if no city.
- `authenticate` (strict) IS mounted per-route on feature routers that need auth.

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. Auth legend: 🌐 public · 🔒 authenticated

### Phase 2 — Auth
- POST `/auth/register` 🌐
- POST `/auth/login` 🌐 — returns tokens + sets `bp_refresh` cookie
- POST `/auth/google` 🌐 — OIDC ID token verification
- POST `/auth/refresh` 🌐 — rotation with reuse detection
- POST `/auth/logout` 🌐 — revokes refresh token
- GET `/auth/me` 🔒
- POST `/auth/forgot-password` 🌐
- POST `/auth/reset-password` 🌐
- POST `/auth/change-password` 🔒

### Phase 3 — Geo & Address
- GET `/geo/countries` 🌐
- GET `/geo/cities?countryCode=AE` 🌐
- GET `/addresses` 🔒 — returns `{ addresses: [...] }` with `.id` (not `_id`)
- POST `/addresses` 🔒
- GET `/addresses/:id` 🔒
- PATCH `/addresses/:id` 🔒 — empty body → 422
- DELETE `/addresses/:id` 🔒 — soft delete (`deletedAt`)

### Phase 4 — Catalog
- GET `/catalog/categories` 🌐
- GET `/catalog/categories/:slug` 🌐
- GET `/catalog/services?city=dubai` 🌐 — two-step join with ServiceArea
- GET `/catalog/services/:slug` 🌐
- GET `/catalog/banners/:slot` 🌐 — time-windowed; returns `{ banner: null }` if none

### Phase 5 — Cart
- GET `/cart` 🔒 — materializes empty cart on first access
- POST `/cart/items` 🔒 — body: `{ serviceId, formData, attachmentPublicIds? }`
- PATCH `/cart/items/:itemId` 🔒 — partial; empty body → 422
- DELETE `/cart/items/:itemId` 🔒 — idempotent
- POST `/cart/clear` 🔒 — empties items, keeps doc

### Phase 5 — Quote Requests
- POST `/quote-requests` 🔒 — body: `{ addressId, customerNote? }`. Converts cart → durable request. Returns `{ quoteRequestId, refNumber, acceptedItemCount, warnings[], matchedProviderCount }`
- GET `/quote-requests?status=&page=&pageSize=` 🔒 — paginated list, `Paginated<QuoteRequestSummary>` directly in `.data`
- GET `/quote-requests/:id` 🔒 — full `QuoteRequest`, 404 for foreign id

---

## 7. WIRE CONTRACTS (KEY DTOs)

### Envelope (every response)
`type ApiResponse<T> = { success: true; data: T; message: string } | { success: false; data: null; message: string; errors?: readonly string[] }`

### Pagination
`interface Paginated<T> { items: readonly T[]; page: number; pageSize: number; totalItems: number; totalPages: number; hasNextPage: boolean; hasPrevPage: boolean; }`

### Money
`interface Money { readonly amountMinor: number; readonly currency: 'AED' | 'USD' | 'NPR'; }`

### QuoteRequest status unions
- `QuoteRequestStatus = 'active' | 'in_review' | 'awarded' | 'completed' | 'cancelled' | 'expired'`
- `QuoteRequestItemStatus = 'pending' | 'quotations_received' | 'awarded' | 'completed' | 'cancelled'`
- `QuoteRequestWarningCode = 'schema_outdated' | 'field_missing' | 'moderation_redacted' | 'attachment_rejected'`

### Address wire form
`Address` has `id` (wire virtual), `userId`, `label`, `streetAddress`, `buildingName | null`, `aptNo | null`, `cityId`, `geoPoint: [longitude, latitude]` (tuple), `geocoded: boolean`, `isDefault: boolean`, `createdAt`, `updatedAt`.

---

## 8. ENVIRONMENT VARIABLES

`.env` at repo root. Loaded by `apps/api` via `--env-file=../../.env` in the dev script.

Required (validated by `apps/api/src/config/env.ts`):
- `NODE_ENV` — `development` | `production` | `test`
- `PORT` — default `5000`
- `MONGODB_URI`
- `MONGODB_DB_NAME` — `businessplus`
- `JWT_ACCESS_SECRET`
- `JWT_REFRESH_SECRET`
- `JWT_ACCESS_TTL` — e.g. `15m`
- `JWT_REFRESH_TTL` — e.g. `30d`

Optional / feature-flagged:
- `UPSTASH_REDIS_URL` + `UPSTASH_REDIS_TOKEN` — currently placeholder `your-db.upstash.io` → graceful degradation logs `[geo] cache read/write failed` but does not break the API
- `GOOGLE_CLIENT_ID`
- `CLOUDINARY_*`
- `ENABLE_OCR_SCAN`

Known state: Redis URL is a placeholder. Upstash commands fail gracefully (non-fatal). API is fully functional without Redis.

---

## 9. TEST DATA & CREDENTIALS

### Accounts (`businessplus` DB, Atlas M0)
- `admin@businessplus.local` — role admin
- `customer@test.local` — password `password123`, role customer

### Geo
- Countries: `AE` (AED), `US` (USD), `NP` (NPR)
- Cities:
  - Dubai — id `6aaae34f28f2c7fb254d640f`, 60km radius
  - Abu Dhabi — 90km
  - Kathmandu — 25km
  - NYC — 50km

### Catalog
- Categories: `cleaning`, `plumbing`, `maintenance`
- Services (6): `deep-cleaning`, `regular-home-cleaning`, `plumbing-repair`, `water-heater-installation`, `ac-repair-and-service`, `electrical-maintenance`
- ServiceArea: 6 services × 4 cities = 24 rows
- Deep Cleaning service id: `6aaaef3a28f2c7fb254dc26e` (Dubai availability confirmed)
- Deep Cleaning FormSchema fields:
  - `serviceType` (select, required): `deep_clean` | `regular_clean` | `move_out` | `post_construction`
  - `residenceType` (select, required): `studio` | `1_bedroom` | `2_bedroom` | `3_bedroom_plus` | `villa` | `office`
  - `whenNeeded` (radio, required): `urgent` | `within_week` | `flexible`
  - `details` (textarea, optional): max 2000 chars

### Phase 5 Smoke Test Artifacts (currently in DB)
- Address: `6aac2affc29017930c6cdcfc4` — Dubai, "Home", Sheik Zayed Road, default
- QuoteRequest: `6aac3ba471525c45ac333960` — refNumber `REF-JB00001`, status `active`
- Counter: `{ _id: 'quote_request_ref', seq: 1 }` — next submission produces `REF-JB00002`

### Reference Number Format
- Prefix: `REF-JB` (from `JOB_REFERENCE_PREFIX`)
- Pad width: 5 digits (from `JOB_REFERENCE_PAD_WIDTH`) — so `REF-JB00001`, `REF-JB00002`, etc.

---

## 10. PHASE 5 SMOKE TEST PLAYBOOK (Replayable)

Server running in Terminal 1, commands in Terminal 2 (PowerShell). One line at a time.

### Step 1 — Free port + start server (Terminal 1)
- `Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`
- `npm run dev --workspace=@businessplus/api`
- Wait for `MongoDB connected` + `listening on http://localhost:5000`.

### Step 2 — Login (Terminal 2)
- `$body = @{ email = 'customer@test.local'; password = 'password123' } | ConvertTo-Json -Compress`
- `Set-Content -Path login-body.json -Value $body -Encoding ascii -NoNewline`
- `curl.exe -s -X POST http://localhost:5000/api/v1/auth/login -H "Content-Type: application/json" -d "@login-body.json" -o login-clean.json`
- `$resp = Get-Content login-clean.json -Raw | ConvertFrom-Json`
- `$auth = "Authorization: Bearer $($resp.data.tokens.accessToken)"`

### Step 3 — Fetch address id (do NOT hand-type)
- `curl.exe -s -H $auth "http://localhost:5000/api/v1/addresses" -o addresses.json`
- `$addresses = Get-Content addresses.json -Raw | ConvertFrom-Json`
- `$id = $addresses.data.addresses[0].id`
- `"$id  length=$($id.Length)"` — expect `length=24`

### Step 4 — Add cart item
- `$cartBody = @{ serviceId = '6aaaef3a28f2c7fb254dc26e'; formData = @{ serviceType = 'deep_clean'; residenceType = '2_bedroom'; whenNeeded = 'within_week'; details = 'Focus on kitchen and 2 bathrooms.' } } | ConvertTo-Json -Compress`
- `Set-Content -Path cart-body.json -Value $cartBody -Encoding ascii -NoNewline`
- `curl.exe -s -X POST http://localhost:5000/api/v1/cart/items -H "Content-Type: application/json" -H $auth -d "@cart-body.json" -o cart-resp.txt`
- `Get-Content cart-resp.txt -Raw` — expect `totalItemCount: 1`

### Step 5 — Submit quote request
- `$qrBody = @{ addressId = $id; customerNote = 'Please bring eco-friendly cleaning supplies.' } | ConvertTo-Json -Compress`
- `Set-Content -Path qr-body.json -Value $qrBody -Encoding ascii -NoNewline`
- `curl.exe -s -X POST http://localhost:5000/api/v1/quote-requests -H "Content-Type: application/json" -H $auth -d "@qr-body.json" -o qr-resp.txt`
- `Get-Content qr-resp.txt -Raw` — expect `201` with `refNumber: REF-JB000XX`, `acceptedItemCount: 1`, `warnings: []`

### Step 6 — Fetch detail by id
- `$newId = (Get-Content qr-resp.txt -Raw | ConvertFrom-Json).data.quoteRequestId`
- `curl.exe -s -H $auth "http://localhost:5000/api/v1/quote-requests/$newId" -o d.json`
- `Get-Content d.json -Raw` — expect 200 OK with full document

### Step 7 — List endpoint
- `curl.exe -s -H $auth "http://localhost:5000/api/v1/quote-requests" -o qr-list.json`
- `Get-Content qr-list.json -Raw` — expect `Paginated<QuoteRequestSummary>` in `.data`

### Negative test cases
- Empty cart → POST `/quote-requests` without a cart item → `422 CART_EMPTY`
- Foreign address → POST with an `addressId` not owned by caller → `404 Address not found`
- Cross-city address → POST with an address in a different city → `422 ADDRESS_CITY_MISMATCH`
- All items rejected → POST with bad `formData` → `422 ALL_ITEMS_REJECTED` with per-item warnings
- Bad ObjectId format → POST with a 25-char `addressId` → `422 Validation failed` (Zod before service layer)

### Recovery: If `_id` index corrupts (Lesson #18)
Symptoms: `GET /:id` returns 404 for a doc that `GET /` just returned. Raw driver also misses it.
Fix:
1. Create `apps/api/src/scripts/nuke-quote-requests.ts` (pattern in Section 15, Lesson #18)
2. Run: `npx tsx --env-file=./.env apps/api/src/scripts/nuke-quote-requests.ts`
3. Delete the script
4. Restart server, re-seed catalog if needed, replay smoke test

---

## 11. SEED COMMANDS

Run from repo root, in order:

- `npm run seed:admin   --workspace=@businessplus/api`
- `npm run seed:geo     --workspace=@businessplus/api`
- `npm run seed:catalog --workspace=@businessplus/api`

- `seed-admin.ts` — skip-if-exists, never overwrites password
- `seed-geo.ts` — upsert; 3 countries, 4 cities; hard-checks dubai exists
- `seed-catalog.ts` — upsert; 3 categories, 6 services, 24 ServiceArea rows

Ad-hoc scripts in `apps/api/src/scripts/`:
`npx tsx --env-file=./.env apps/api/src/scripts/<script>.ts`
(Note: `npx tsx` alone does NOT load `.env` — always pass `--env-file`.)

---

## 12. KNOWN ISSUES / OPEN ITEMS

1. Upstash Redis placeholder URL — `UPSTASH_REDIS_URL=your-db.upstash.io`. Every cache call logs `[geo] cache read/write failed — getaddrinfo ENOTFOUND`. Non-fatal.
2. Cloudinary URL builder deferred — `thumbnailUrl`/`thumbnailPublicId` may be null.
3. Worker skeleton only — `apps/worker/` empty (Phase 7).
4. Web/Mobile skeletons only — Phases 14/15.
5. Moderation pipeline not wired — Phase 6. Cart items and quote requests currently store RAW user input.
6. Atlas M0 `_id_` index corruption — observed once on `quote_requests`. See Lesson #18.
7. Access token TTL = 15 min — long smoke tests hit `401 AUTH_INVALID_TOKEN`. Re-login mid-test.

---

## 13. NEXT IMMEDIATE STEPS (Phase 6 Kickoff)

Order of delivery (one file per turn, unless coupled):

1. `packages/shared-config/src/moderation-patterns.ts` 🆕 — regex constants for phone/email/URL/social handles/common obfuscations. Runtime values.
   - Prerequisite: upload `packages/shared-config/src/index.ts` first so the new module is wired into the `exports` map correctly.

2. `apps/api/src/shared/models/ModerationLog.model.ts` 🆕 — one document per finding.
   - Fields: `{ entityType: 'cart_item' | 'quote_request' | 'quotation', entityId, field, patternName, originalText, redactedText, userId, createdAt }`

3. `apps/api/src/shared/middleware/moderateContent.ts` 🆕 — the middleware factory.
   - Signature TBD — likely `moderateContent({ fields, target })` returning a `RequestHandler` that redacts + logs.

4. Wire into `quote-request.service.ts` at submit time — moderate `customerNote` before insert. Emit `QuoteRequestWarningCode: 'moderation_redacted'` on redaction (redact + warn, not block).

5. Decide add-time vs submit-time for cart items — recommendation: submit-time only, keeps cart as fast write path.

6. `ModerationLog` cleanup job — Phase 12 (worker).

---

## 14. CODEBASE RULES (HARD CONSTRAINTS)

### AI Execution Rules
- ONE FILE PER TURN — documented exception: when two files are coupled (one cannot compile without the other), deliver both together and flag the coupling.
- FULL-FILE OUTPUTS ONLY. No snippets, no `// ... rest unchanged`. Replacing means re-emitting the entire file.
- FOLDER / FILE / FULL PATH header on every delivered file. Prefix with 🆕 NEW or 🔁 EXISTING.
- VERIFY EVERY STEP. Every file ships with `npm run typecheck --workspace=@businessplus/api`.
- FILE DEPENDENCY CHECK. Ask before writing imports of files that don't yet exist.
- NO ESSAYS. Short design notes only. Deliver code.
- NEVER give partial code when user asks for full. Always full-file outputs.

### TypeScript Rules
- `strict: true`, all flags on (`noUnusedLocals`, `noUncheckedIndexedAccess`, `strictNullChecks`, `useUnknownInCatchVariables`, `noImplicitReturns`, `noFallthroughCasesInSwitch`)
- String literal unions over `enum`
- `import type` for type-only imports
- `readonly` on every field of every interface
- Discriminated unions with literal discriminators
- Never `any` — use `unknown` and narrow
- `satisfies` for exhaustive checks
- No bottom `export { X }` block when the item is already `export const X`

### Folder Rules (STRICT)
- `shared/models/*.model.ts` — full Mongoose models ONLY. FLAT — never a subfolder.
- `shared/models/*.schema.ts` — reusable sub-schema fragments (like `money.schema.ts`). FLAT.
- `modules/<feature>/{repository,service,controller,routes,constants}.ts` — everything else.
- Never put feature code inside `shared/models/`.

### Import Rules (recurring bug source)
- `Types.ObjectId` only as a TYPE → `import type { Types } from 'mongoose'`
- `new Types.ObjectId()` as a VALUE → `import { Types } from 'mongoose'` (no `type` prefix)

Files that construct ObjectIds at runtime (all repositories with ObjectId filters, `Cart.model.ts`, `QuoteRequest.model.ts`): use runtime `Types`.

### ApiError Usage (recurring bug source)
Constructor: `new ApiError(message, options)` — NEVER a single-object form.

- 400 → `ApiError.badRequest(msg, opts)`
- 401 → `ApiError.unauthorized(msg?, opts)`
- 403 → `ApiError.forbidden(msg?, opts)`
- 404 → `ApiError.notFound(msg?, opts)`
- 409 → `ApiError.conflict(msg, opts)`
- 422 → `ApiError.unprocessableEntity(msg, errors[], opts)` — errors is the middle arg
- 429 → `ApiError.tooManyRequests(msg?, opts)`
- 500 → `ApiError.internal(msg?, opts)` — auto `isOperational: false`
- 502 → `ApiError.badGateway(msg?, opts)`
- 503 → `ApiError.serviceUnavailable(msg?, opts)`

### Architecture Rules
- Source-first monorepo — no build step between workspaces
- Workspace tsconfigs minimal: `extends` base + `noEmit: true` only. Never `composite`/`rootDir`/`outDir`/`declaration`/`declarationMap`.
- Workspace packages that expose runtime values MUST have `"type": "module"` AND an `"exports"` map
- Money is always `Money` (integer minor units + ISO code)
- `moneySchema` is shared — `import { moneySchema, type MoneySubdoc } from './money.schema';`
- `cityId` scoping on city-bound documents — no `tenantId`
- `apps/api` is ESM only
- Cross-cutting middleware mounted ONCE at `/api/v1` in `routes/index.ts`
- Route ordering: static paths BEFORE param paths (`/items` before `/items/:itemId`)
- DELETE = soft delete (addresses use `deletedAt`)
- PATCH with empty body = 422 (fail loud on nonsense input)

### Naming Conventions
- Files: `kebab-case.ts`, `PascalCase.model.ts`, `PascalCase.schema.ts`
- Types: `PascalCase` · Functions: `camelCase` · Constants: `SCREAMING_SNAKE_CASE`
- Union members: `snake_case` literals
- API routes: `kebab-case` · Path params: `camelCase`

### Code Style
- 2-space indent, single quotes, trailing commas, 100-char width, LF line endings, semicolons
- No `console.log` — use `console.warn`/`console.error` or `req.log` (pino)
- Braces on every `if`/`for`/`while`

---

## 15. CRITICAL LESSONS FROM PHASES 1–5

1. `baseUrl` deprecated in TS 5.9; removing breaks `paths` → No `baseUrl`; every path prefixed `./`
2. Files saved to wrong folder → Verify path after every save. Models → `shared/models/`. Feature files → `modules/<feature>/`.
3. `require` in ESM → Top-level `import` only
4. Mongoose 8 `models` is type-only named export → `import mongoose from 'mongoose'`; use `mongoose.models.X`
5. `sparse: true` unique on `default: null` → E11000 → Use `partialFilterExpression: { field: { $type: 'string' } }`
6. Refresh token payload too narrow → Both tokens carry full `JwtPayload` shape
7. `findById` didn't `.select('+passwordHash')` → Explicit `.select('+field')`; mappers strip before wire
8. `shared-config` missing `"type": "module"` → Added `"type": "module"` + `"exports"` map
9. Global middleware mounted per-router × 10 features → Mount ONCE at `/api/v1`
10. Wire shape ≠ storage shape (tuple vs GeoJSON) → Service layer converts; models never know wire contracts
11. Files saved to `shared/models/<feature>/` → Folder discipline
12. Static route shadowed by param route → Static paths BEFORE param paths
13. Unused import fails `noUnusedLocals` → Validation middleware in routes file, not controller
14. Duplicate export — `export const X` + bottom `export { X }` → No bottom re-export block
15. `Mixed` field needs structural validator → Custom validator (e.g. `validateFormSchema`, `validateFormData`)
16. `import type { Types }` used as value → TS1361 → Use runtime import when constructing ObjectIds
17. `new ApiError({...})` single-object form → TS error → Use static factories
18. Atlas M0 `_id_` index corruption — `findOne({_id})` returns null while `find({})` returns doc → Raw MongoDB driver also misses the doc. Fix: drop the collection, restart server, re-seed. Do NOT commit the nuke script.
19. Hand-transcribed ObjectIds cause 422 `must be a 24-character ObjectId` → NEVER type ObjectIds by hand. Pull from a prior API response into a PowerShell variable. Verify length=24.
20. `tsx` env loading in a scripts/ context → `npx tsx src/scripts/x.ts` does NOT load `.env`. Use `npx tsx --env-file=./.env apps/api/src/scripts/x.ts` from repo root.
21. Refresh token TTL = 15 min — long smoke tests hit 401 → Re-login mid-test when 401 appears.
22. `curl -i` output cannot be parsed by `ConvertFrom-Json` → Do NOT use `-i` when saving to a file you'll parse.

---

## 16. DEVELOPMENT WORKFLOW (PowerShell Recipes)

Terminal 1 — server (leave running):
- `npm run dev --workspace=@businessplus/api`

Terminal 2 — commands: new PowerShell tab.

Free port 5000:
- `Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`

POST with JSON body:
- `$body = @{ key = 'value' } | ConvertTo-Json -Compress`
- `Set-Content -Path body.json -Value $body -Encoding ascii -NoNewline`
- `curl.exe -s -X POST http://localhost:5000/api/v1/... -H "Content-Type: application/json" -d "@body.json" -o resp.json`

Auth header:
- `curl.exe -s -H $auth "http://localhost:5000/api/v1/..."`

Token extraction (from a clean, non-`-i` response):
- `$resp = Get-Content login-clean.json -Raw | ConvertFrom-Json`
- `$token = $resp.data.tokens.accessToken`
- `$auth = "Authorization: Bearer $token"`

Rules:
- Never multi-line PowerShell. One command per line.
- Always `curl.exe`, not `curl` — `curl` is a PowerShell alias for `Invoke-WebRequest`.
- Use `-i` only for HTTP status inspection — never when the file will be parsed as JSON.
- Never hand-type ObjectIds. Always `$id = $resp.data.X[0].id` then verify length=24.

After every file save, run: `npm run typecheck --workspace=@businessplus/api`
Silent = success. Any error → paste first 3 lines, do not attempt manual fixes.

---

## 17. LOCKED ARCHITECTURAL DECISIONS

1. Multi-tenancy = Model A — city-scoped, no `tenantId`
2. GeoIP = Vercel headers; fallback = `PlatformConfig.defaultCitySlug` (hardcoded `dubai` until Phase 13)
3. OAuth = Google only, OIDC ID token verification
4. Password hashing = `bcryptjs` cost 10 with `needsRehash()`
5. Money = integer minor units + ISO code
6. Hosting = Vercel Hobby + Atlas M0 + Upstash + Cloudinary free
7. Background jobs = BullMQ on Railway/Render — NEVER Vercel
8. `platformMode` = single toggle: `launch → soft_launch → monetized → maintenance`
9. Session = single refresh token per user
10. Refresh = dual (cookie + body); body takes precedence
11. Workspace tsconfigs = minimal shape only
12. `shared-types` = zero-runtime types only, NO dependencies
13. `shared-config` = runtime constants; requires `"type": "module"` + `"exports"`
14. `apps/api` = ESM only
15. Never `sparse: true` on fields with defaults
16. `asyncHandler` wraps every async route handler
17. `optionalAuthenticate` + `geoContext` mounted ONCE globally — feature routers do NOT re-mount
18. Category + Service are GLOBAL; availability in `ServiceArea`
19. `formSchema`/`formData` stored as `Mixed` with structural validators; cast in service mapper
20. Two-step queries (no `$lookup`) for catalog joins
21. DELETE = soft delete
22. PATCH with empty body = 422
23. Cart is one-per-user, city-locked on first add; DELETE = `deleteCart` (whole doc) or `clearCart` (items only)
24. QuoteRequest refNumber format: `REF-JB` + zero-padded seq, 5-digit pad (`REF-JB00001`)
25. Counter uses String `_id` (natural key) — the ONLY model that does not use ObjectId `_id`
26. Submission flow: soft validation with per-item warnings; only fails hard if ALL items rejected
27. Cart deleted after successful submission, NOT on failure
28. Cloudinary URL builder deferred — `thumbnailUrl`/`thumbnailPublicId` may be null until Phase 4 follow-up lands
29. Address/QuoteRequest/Cart wire contract exposes `id` (virtual) — not `_id`
30. Never hand-write ObjectIds in test commands — always pull from a prior API response

---

## 18. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0–5 complete and verified end-to-end. Next: Phase 6, File 1 — `packages/shared-config/src/moderation-patterns.ts` — the anti-bypass moderation regex constants. Follow the ONE FILE PER TURN rule and the FOLDER/FILE/FULL PATH header format. Before writing, ask me to upload `packages/shared-config/src/index.ts` so you can wire the new module into the exports map correctly.

Context budget note: Start a fresh chat every 8–12 files. This handoff is designed to be re-pasted at the top of each new chat.

When to trigger the next handoff: After Phase 6 smoke test passes, produce `handoff_v7.md` following the same merge discipline: fold in v6 + Phase 6 completion + Phase 7 kickoff, keep every locked decision and lesson, update the folder tree, append new lessons.

---

End of handoff v6.0 — Single comprehensive document, nothing omitted. Total files built: ~115 across root, packages, and apps/api. Phases 0–5 fully verified end-to-end. Phase 5 closed with a full smoke test passing: cart → quote-request submission → 200 OK on detail fetch. The `_id_` index corruption on Atlas M0 was diagnosed, fixed by dropping `quote_requests` and `counters`, and documented as Lesson #18.