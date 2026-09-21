# BusinessPlus — Context Handoff File v5.0

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 5.0 | Last updated: End of Phase 5 cart module + quote-request repo/service
> Supersedes v1, v2, v3, v4. This is the ONLY handoff file you need.

---

## 1. Project Vision & Architecture Summary

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant). Customers post quote requests for local services and verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Goal: free launch to validate PMF, then flip monetization on via a single `platformMode` toggle — no redeploy.

---

## 2. Tech Stack & System Architecture

### Frontend
- **Web:** Next.js (App Router) + TypeScript + **Vanilla CSS** (no Tailwind, no CSS-in-JS) — Phase 14
- **Mobile:** React Native + TypeScript (Expo) — Phase 15
- **Design tokens:** `@businessplus/ui-tokens`

### Backend
- **API:** Node.js + Express 4 + TypeScript → Vercel Functions (Hobby tier, 10s cap)
- **Worker:** Node.js + BullMQ → Railway/Render free tier (MUST be outside Vercel) — Phase 7
- **Queues:** BullMQ + Upstash Redis

### Data & Storage
- **Database:** MongoDB + Mongoose 8 (Atlas M0 free tier, 512MB, no backups — POC only)
- **Cache/Queue/Locks:** Upstash Redis (free tier, 500K commands/month)
  - API: `@upstash/redis` (HTTP/REST)
  - Worker: `ioredis` (TCP) — Phase 7
- **Media:** Cloudinary (free tier) — URL builder pending
- **OCR:** OCR.space behind `ENABLE_OCR_SCAN` — Phase 6

### Auth & Payments
- **Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0
  - Password hashing: `bcryptjs` cost 10 with `needsRehash()` upgrade
  - Google flow: **OIDC ID token verification** (not redirect)
- **Payments:** PayPal Business SDK — Phase 10

### GeoIP
- **Vercel native headers** — fallback chain: query param → `X-City-Id` header → user default address → IP city → IP country → `PlatformConfig.defaultCitySlug`

---

## 3. Folder Structure (Current — Verified On Disk)

```
businessplus/
├── package.json / package-lock.json / tsconfig.base.json
├── .gitignore / .prettierrc / eslint.config.mjs / .editorconfig / .env / .env.example
│
├── packages/
│   ├── shared-types/                  ✅ COMPLETE (20 files, zero-runtime)
│   ├── shared-config/                 ✅ COMPLETE (9 files) — has "type": "module" + "exports" map
│   └── ui-tokens/                     ✅ COMPLETE (6 files)
│
└── apps/
    ├── api/                           ✅ PHASES 1–4 COMPLETE + PHASE 5 PARTIAL
    │   ├── package.json               scripts: dev, seed:admin, seed:geo, seed:catalog, typecheck, clean
    │   ├── tsconfig.json
    │   ├── vercel.json
    │   ├── api/index.ts               Vercel entrypoint (placeholder)
    │   └── src/
    │       ├── app.ts
    │       ├── index.ts
    │       ├── routes/index.ts        aggregator — mounts optionalAuthenticate + geoContext globally,
    │       │                          then /auth, /geo, /addresses, /catalog
    │       ├── config/
    │       │   ├── env.ts / database.ts / redis.ts
    │       ├── shared/
    │       │   ├── core/{ApiError,ApiResponse,asyncHandler}.ts
    │       │   ├── middleware/{errorHandler,notFound,requestContext,
    │       │   │              validate,authenticate,geoContext}.ts
    │       │   │   — validate.ts exports: validateBody, validateQuery, validateParams
    │       │   ├── models/            ← FLAT, only .model.ts + .schema.ts
    │       │   │   ├── User.model.ts
    │       │   │   ├── Country.model.ts
    │       │   │   ├── City.model.ts
    │       │   │   ├── Address.model.ts
    │       │   │   ├── money.schema.ts       (shared sub-schema fragment)
    │       │   │   ├── Category.model.ts
    │       │   │   ├── Service.model.ts      (formSchema stored as Mixed)
    │       │   │   ├── ServiceArea.model.ts  (join collection)
    │       │   │   ├── Banner.model.ts
    │       │   │   ├── Cart.model.ts
    │       │   │   ├── QuoteRequest.model.ts
    │       │   │   └── Counter.model.ts      (String _id, seq counter)
    │       │   └── types/express.d.ts        (req.log, req.id, req.user?, req.geo?)
    │       ├── modules/
    │       │   ├── auth/              (repository, service, controller, routes + utils + validators)
    │       │   ├── geo/               (repository, service, controller, routes)
    │       │   ├── address/           (repository, service, controller, routes)
    │       │   ├── catalog/           (repository, service, controller, routes)
    │       │   ├── cart/              (repository, service, controller, routes)  ← PHASE 5
    │       │   └── quote-request/     ← PHASE 5 — PARTIAL
    │       │       ├── quote-request.constants.ts
    │       │       ├── quote-request.repository.ts
    │       │       ├── quote-request.service.ts
    │       │       ├── quote-request.controller.ts  ❌ NEXT
    │       │       └── quote-request.routes.ts      ❌ NEXT
    │       └── scripts/
    │           ├── seed-admin.ts   (skip-if-exists; never overwrites password)
    │           ├── seed-geo.ts     (upsert; 3 countries, 4 cities; hard-checks dubai exists)
    │           └── seed-catalog.ts (upsert; 3 categories, 6 services, 24 ServiceArea rows)
    │
    ├── worker/                        ⏳ skeleton only
    ├── web/                           ⏳ skeleton only
    └── mobile/                        ⏳ skeleton only
```

---

## 4. Phase Completion Status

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
- **Verified end-to-end**

### ✅ Phase 3 — Geo-Location Routing & Address Book
- Models: `Country`, `City` (2dsphere), `Address` (GeoJSON Point storage, tuple wire form)
- `geoContext` middleware with DI resolver — chain: query param → header → user default → IP city → IP country → platform default
- Endpoints (all verified): `/geo/countries`, `/geo/cities?countryCode=`, `/addresses` CRUD
- **Verified end-to-end 7/7**

### ✅ Phase 4 — Catalog: Categories, Services, Banners
- Models: `Category` (global), `Service` (global, `formSchema` Mixed w/ validator), `ServiceArea` (join), `Banner` (time-windowed)
- `validateParams` added to `validate.ts`
- Endpoints (all verified 9/9): `/catalog/categories`, `/catalog/categories/:slug`, `/catalog/services`, `/catalog/services/:slug`, `/catalog/banners/:slot`
- `catalog.repository.ts` — two-step queries (no `$lookup`)
- `catalog.service.ts` — Redis cache layer
- Seed: 3 categories, 6 services, 24 ServiceArea rows
- **Verified end-to-end 9/9**

### 🚧 Phase 5 — Quote Cart & Quote Request Submission (PARTIAL — ~70%)
- ✅ `money.schema.ts` extracted as shared sub-schema (used by Service, Cart, QuoteRequest)
- ✅ `Service.model.ts` refactored to use shared money
- ✅ `Cart.model.ts` — embedded items, explicit String id, city-locked, one-per-user
- ✅ `QuoteRequest.model.ts` — snapshots address + items, dual status, unique refNumber
- ✅ `Counter.model.ts` — String _id, atomic `$inc` sequence
- ✅ `cart.repository.ts` — atomic `$push`/`$pull`/positional ops
- ✅ `cart.service.ts` — snapshotting, city-lock enforcement, wire grouping by category
- ✅ `cart.controller.ts` — 5 handlers, Zod schemas
- ✅ `cart.routes.ts` — all routes authenticated
- ✅ `quote-request.repository.ts` — `nextRefNumber()`, CRUD, mutation primitives
- ✅ `quote-request.service.ts` — submission flow, form validation, wire mapping
- ✅ `quote-request.constants.ts` — `QUOTE_REQUEST_DEFAULT_TTL_DAYS=14`, `QUOTE_REQUEST_MAX_ITEMS=20`
- ❌ **`quote-request.controller.ts`** — NEXT FILE
- ❌ **`quote-request.routes.ts`** — NEXT FILE
- ❌ **`routes/index.ts`** — mount `cartRouter` at `/cart`, `quoteRequestRouter` at `/quote-requests`
- ❌ **Phase 5 smoke test**
- ❌ **Moderation hook (Phase 6)** — cart items and quote requests currently store RAW user input; the anti-bypass pipeline that redacts contact info lands next phase

---

## 5. Route Aggregator — CRITICAL

`apps/api/src/routes/index.ts` mounts cross-cutting middleware **globally at `/api/v1`**:

```ts
const geoResolver = createGeoContextResolver({ findDefaultCityIdForUser });
const geoContext = createGeoContextMiddleware({ resolve: geoResolver });

export const routes = Router();
routes.use(optionalAuthenticate);   // attaches req.user if token valid
routes.use(geoContext);              // attaches req.geo ALWAYS

// Feature routers
routes.use('/auth', authRouter);
routes.use('/geo', geoRouter);
routes.use('/addresses', addressRouter);
routes.use('/catalog', catalogRouter);
// ❌ routes.use('/cart', cartRouter);                 ← NEXT
// ❌ routes.use('/quote-requests', quoteRequestRouter); ← NEXT
```

**Rule:** do NOT re-mount `optionalAuthenticate` or `geoContext` on feature routers. They are already global.

**Handlers read `req.geo!`** — justified by global mount + resolver hard-fails if no city.

---

## 6. Test Data in MongoDB (`businessplus` DB, Atlas M0)

- `admin@businessplus.local` — role `admin`
- `customer@test.local` — role `customer`, password `password123`
- Countries: `AE` (AED), `US` (USD), `NP` (NPR)
- Cities: Dubai (60km), Abu Dhabi (90km), Kathmandu (25km), NYC (50km)
- Categories: `cleaning`, `plumbing`, `maintenance`
- Services: `deep-cleaning`, `regular-home-cleaning`, `plumbing-repair`, `water-heater-installation`, `ac-repair-and-service`, `electrical-maintenance`
- ServiceArea: 6 services × 4 cities = 24 rows
- Counter: `{ _id: 'quote_request_ref', seq: N }` — auto-created on first submission

---

## 7. Next Immediate Steps

### Phase 5 completion (NEXT TWO FILES, then mount + smoke)
1. **`apps/api/src/modules/quote-request/quote-request.controller.ts`**
   - `POST /quote-requests` (body: `CreateQuoteRequestInput` = `{ addressId, customerNote? }`)
   - `GET /quote-requests` (paginated list, `Paginated<QuoteRequestSummary>`, query: `status?`, `page`, `pageSize`)
   - `GET /quote-requests/:id`
   - Query schema: use `normalizePagination` pattern from `shared-config/pagination.ts` — but confirm the exact helper signature
   - Param schema: 24-char ObjectId
   - Uses `requireAuth` + `req.geo!.city`
2. **`apps/api/src/modules/quote-request/quote-request.routes.ts`**
   - `authenticate` on all routes
   - `validateBody(createQuoteRequestSchema)` on POST
   - `validateQuery(listQuerySchema)` on list
   - `validateParams(quoteRequestIdParamSchema)` on GET by id
3. **`apps/api/src/routes/index.ts`** 🔁 replace — mount `cartRouter` at `/cart`, `quoteRequestRouter` at `/quote-requests`
4. **Phase 5 smoke test** — will provide
5. **`handoff_v6.md`** — regeneration after smoke passes

### Phase 6 — Anti-Bypass Moderation Middleware (after Phase 5)
- Regex patterns from `shared-config/moderation-patterns.ts`
- Homoglyph normalization
- Applied to: `cart item formData` at add time? (or only at submit?) — decision pending
- Applied to: `QuoteRequest.customerNote` at submit time
- Applied to: quotation text (Phase 9)
- `moderateContent` middleware
- `ModerationLog` document per finding
- `QuoteRequestWarningCode: 'moderation_redacted'` is already in the wire contract

---

## 8. Codebase Rules (HARD CONSTRAINTS)

### AI Execution Rules
- **ONE FILE PER TURN** — with a **documented exception**: when two files are coupled (one cannot compile without the other), deliver both together and flag the coupling. Otherwise, one file per turn, wait for `done`.
- **FULL-FILE OUTPUTS ONLY.** No snippets, no `// ... rest unchanged`. Replacing means re-emitting entire file.
- **FOLDER / FILE / FULL PATH header** on every delivered file. Prefix with 🆕 NEW or 🔁 EXISTING.
- **VERIFY EVERY STEP.** Every file ships with `npm run typecheck --workspace=@businessplus/api`.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't yet exist.
- **NO ESSAYS.** Short design notes only. Deliver code.

### TypeScript Rules
- `strict: true`, all flags on (`noUnusedLocals`, `noUncheckedIndexedAccess`, `strictNullChecks`, `useUnknownInCatchVariables`, `noImplicitReturns`, `noFallthroughCasesInSwitch`)
- String literal unions over `enum`
- `import type` for type-only imports
- `readonly` on every field of every interface
- Discriminated unions with literal discriminators
- Never `any` — use `unknown` and narrow
- `satisfies` for exhaustive checks
- **No bottom `export { X }` block when the item is already `export const X`** — duplicate-identifier error

### Folder Rules (STRICT)
- **`shared/models/*.model.ts`** — full Mongoose models ONLY. FLAT — never a subfolder.
- **`shared/models/*.schema.ts`** — reusable sub-schema fragments (like `money.schema.ts`). FLAT.
- **`modules/<feature>/{repository,service,controller,routes,constants}.ts`** — everything else.

### Import Rules (recurring bug source)
| Usage | Import form |
|---|---|
| `Types.ObjectId` only as a TYPE | `import type { Types } from 'mongoose'` |
| `new Types.ObjectId()` as a VALUE | `import { Types } from 'mongoose'` (no `type` prefix) |

Files that construct ObjectIds at runtime (all repositories with ObjectId filters, `Cart.model.ts`, `QuoteRequest.model.ts`): use **runtime** `Types`.

### ApiError Usage (recurring bug source)
Constructor: `new ApiError(message, options)` — NEVER a single-object form.

| Scenario | Factory |
|---|---|
| 400 | `ApiError.badRequest(msg, opts)` |
| 401 | `ApiError.unauthorized(msg?, opts)` |
| 403 | `ApiError.forbidden(msg?, opts)` |
| 404 | `ApiError.notFound(msg?, opts)` |
| 409 | `ApiError.conflict(msg, opts)` |
| 422 | `ApiError.unprocessableEntity(msg, errors[], opts)` — **errors is the middle arg** |
| 429 | `ApiError.tooManyRequests(msg?, opts)` |
| 500 | `ApiError.internal(msg?, opts)` — auto `isOperational: false` |
| 502 | `ApiError.badGateway(msg?, opts)` |
| 503 | `ApiError.serviceUnavailable(msg?, opts)` |

### Architecture Rules
- Source-first monorepo — no build step between workspaces
- Workspace tsconfigs minimal: `extends` base + `noEmit: true` only. Never `composite`/`rootDir`/`outDir`/`declaration`/`declarationMap`.
- **Workspace packages that expose runtime values MUST have `"type": "module"` AND an `"exports"` map** (learned Phase 3 — `shared-config`)
- Money is always `Money` (integer minor units + ISO code)
- **`moneySchema` is shared** — `import { moneySchema, type MoneySubdoc } from './money.schema';`
- `cityId` scoping on city-bound documents — no `tenantId`
- `apps/api` is ESM only
- Cross-cutting middleware mounted ONCE at `/api/v1` in `routes/index.ts`
- Route ordering: static paths BEFORE param paths (`/items` before `/items/:itemId`)
- **DELETE = soft delete** (addresses use `deletedAt`)
- **PATCH with empty body = 422** (fail loud on nonsense input)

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

## 9. Critical Lessons From Phases 1–5

| # | Bug | Fix |
|---|---|---|
| 1 | `baseUrl` deprecated in TS 5.9; removing breaks `paths` | No `baseUrl`; every path prefixed `./` |
| 2 | Files saved to wrong folder | Verify path after every save. **Models → `shared/models/`. Feature files → `modules/<feature>/`.** |
| 3 | `require` in ESM | Top-level `import` only |
| 4 | Mongoose 8 `models` is type-only named export | `import mongoose from 'mongoose'`; use `mongoose.models.X` |
| 5 | `sparse: true` unique on `default: null` → E11000 | Use `partialFilterExpression: { field: { $type: 'string' } }` |
| 6 | Refresh token payload too narrow | Both tokens carry full `JwtPayload` shape |
| 7 | `findById` didn't `.select('+passwordHash')` | Explicit `.select('+field')`; mappers strip before wire |
| 8 | **`shared-config` missing `"type": "module"`** | Added `"type": "module"` + `"exports"` map. Needed whenever a workspace package ships runtime values |
| 9 | Global middleware mounted per-router × 10 features | Mount ONCE at `/api/v1` |
| 10 | Wire shape ≠ storage shape (tuple vs GeoJSON) | Service layer converts; models never know wire contracts |
| 11 | **Files saved to `shared/models/<feature>/`** | Folder discipline — models flat in `shared/models/`, everything else in `modules/<feature>/` |
| 12 | Static route shadowed by param route | Static paths BEFORE param paths |
| 13 | Unused import fails `noUnusedLocals` | Validation middleware belongs in routes file, not controller. Controllers only import their service. |
| 14 | Duplicate export — `export const X` + bottom `export { X }` | No bottom re-export block |
| 15 | `Mixed` field needs structural validator | Custom validator (e.g. `validateFormSchema`, `validateFormData`) |
| 16 | **`import type { Types }` used as value → TS1361** | Use runtime import when constructing ObjectIds. See import rules table above. |
| 17 | **`new ApiError({...})` single-object form → TS error** | ApiError uses `(message, options)`. Use static factories. See table above. |

---

## 10. Development Workflow

**Terminal 1 — server (leave running):**
```powershell
npm run dev --workspace=@businessplus/api
```

**Terminal 2 — commands:** new PowerShell tab.

**Free port 5000:**
```powershell
Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

**PowerShell + curl — use `-d "@filename"`:**
```powershell
$body = @{ key = 'value' } | ConvertTo-Json -Compress
Set-Content -Path body.json -Value $body -Encoding ascii -NoNewline
curl.exe -s -i -X POST http://localhost:5000/api/v1/... -H "Content-Type: application/json" -d "@body.json"
```

**Never multi-line PowerShell.** One command per line.
**Always `curl.exe`, not `curl`.**

**Response token extraction:**
```powershell
$resp = Get-Content login-response.json -Raw | ConvertFrom-Json
$token = $resp.data.tokens.accessToken
```

**After every file save, run:**
```powershell
npm run typecheck --workspace=@businessplus/api
```
Silent = success. Any error → paste first 3 lines, don't try to fix manually.

---

## 11. Locked Architectural Decisions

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
23. **Cart is one-per-user, city-locked on first add; DELETE = `deleteCart` (whole doc) or `clearCart` (items only)**
24. **QuoteRequest refNumber format: `REF-JB` + zero-padded seq via atomic Counter**
25. **Counter uses String `_id` (natural key) — the ONLY model that does not use ObjectId `_id`**
26. **Submission flow: soft validation with per-item warnings; only fails hard if ALL items rejected**
27. **Cart deleted after successful submission, NOT on failure**
28. **Cloudinary URL builder deferred** — `thumbnailUrl`/`thumbnailPublicId` may be null until Phase 4 follow-up lands

---

## 12. Resume Instructions

**Paste this entire document into a new chat, then say:**

> Resume BusinessPlus. Phases 0–4 complete and verified. Phase 5 cart module + quote-request repo/service are complete. Next file: Phase 5, File 13 — `apps/api/src/modules/quote-request/quote-request.controller.ts`. Follow the ONE FILE PER TURN rule (with the coupled-files exception) and the FOLDER/FILE/FULL PATH header format.

**Then** (only if the controller needs them — it needs `normalizePagination` shape) **paste** `packages/shared-config/src/pagination.ts` so the new session knows the exact helper signature.

**Context budget note:** Start a fresh chat every 8–12 files. This handoff is designed to be re-pasted at the top of each new chat.

**When to trigger the next handoff:** After Phase 5 smoke test passes (roughly 4–6 files from now), produce `handoff_v6.md` following the same merge discipline: fold in v5 + Phase 5 completion + Phase 6 kickoff, keep every locked decision, update the folder tree, append new lessons.

---

*End of handoff v5.0. Total files built: ~110 across root, packages, and apps/api. Phases 0–4 fully verified. Phase 5 approximately 70% complete: models, cart module, and quote-request repository/service are code-complete; controller, routes, aggregator mount, and smoke test remain.*