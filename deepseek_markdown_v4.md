# BusinessPlus — Context Handoff File v4.0

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 4.0 | Last updated: End of Phase 4 | Supersedes v1, v2, v3

---

## 1. Project Vision & Architecture Summary

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant) where customers post quote requests for local services and verified providers compete to respond. Target users are homeowners and small businesses in Dubai, Abu Dhabi, Kathmandu, and NYC (launch markets), plus service providers seeking high-quality leads; the goal is a free launch to validate product-market fit, then a single `platformMode` toggle flips monetization on without redeploys.

---

## 2. Tech Stack & System Architecture

### Frontend
- **Web:** Next.js (App Router) + TypeScript + **Vanilla CSS** (no Tailwind, no CSS-in-JS) — Phase 14
- **Mobile:** React Native + TypeScript (Expo) — Phase 15
- **Design tokens:** `@businessplus/ui-tokens` — single source of truth for both platforms

### Backend
- **API:** Node.js + Express 4 + TypeScript → Vercel Functions (Hobby tier)
- **Worker:** Node.js + BullMQ → Railway/Render free tier (MUST be outside Vercel — 10s function cap) — Phase 7
- **Queues:** BullMQ backed by Upstash Redis

### Data & Storage
- **Database:** MongoDB + Mongoose 8 (Atlas M0 free tier, 512MB, no backups — POC only)
- **Cache/Queue/Locks:** Upstash Redis (free tier, 500K commands/month, 256MB)
  - API transport: `@upstash/redis` (HTTP/REST)
  - Worker transport: `ioredis` (TCP) — Phase 7
- **Media:** Cloudinary (free tier, 25 credits/month) — Phase 4+ (URL builder pending)
- **OCR:** OCR.space (25K req/month free), behind `ENABLE_OCR_SCAN` flag — Phase 6

### Auth & Payments
- **Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0 (Google only)
  - Password hashing: `bcryptjs` (pure JS, cost 10, transparent upgrade via `needsRehash()`)
  - JWT library: `jsonwebtoken`
  - Google flow: **OIDC ID token verification** (not redirect) — client SDK gets ID token, API verifies via `google-auth-library`
- **Payments:** PayPal Business SDK (direct + guest card via Advanced Checkout) — Phase 10

### GeoIP
- **Vercel native headers** (`X-Vercel-IP-City`, `X-Vercel-IP-Country`, `X-Vercel-IP-Country-Region`)
- **Fallback chain:** query param → `X-City-Id` header → user default address → IP city → IP country → `PlatformConfig.defaultCitySlug` (currently hardcoded `dubai` until Phase 13)

### Folder Structure (Current — Verified On Disk)

```
businessplus/
├── package.json / package-lock.json / tsconfig.base.json / .env / .env.example
├── .gitignore / .prettierrc / eslint.config.mjs / .editorconfig
│
├── packages/
│   ├── shared-types/                  ✅ COMPLETE (20 files, zero-runtime)
│   ├── shared-config/                 ✅ COMPLETE (9 files) — has "type": "module" + "exports" map
│   └── ui-tokens/                     ✅ COMPLETE (6 files)
│
└── apps/
    ├── api/                           ✅ PHASES 1+2+3+4 COMPLETE
    │   ├── package.json               scripts: dev, seed:admin, seed:geo, seed:catalog, typecheck, clean
    │   ├── tsconfig.json              include: ["src/**/*.ts", "api/**/*.ts"]
    │   ├── vercel.json                nodejs20.x, dxb1, 10s cap
    │   ├── api/index.ts               Vercel entrypoint (placeholder)
    │   └── src/
    │       ├── app.ts                 Express factory + singleton
    │       ├── index.ts               dev bootstrap (eager DB, graceful shutdown)
    │       ├── routes/index.ts        router aggregator — mounts optionalAuthenticate + geoContext globally, then 4 feature routers
    │       ├── config/
    │       │   ├── env.ts             Zod-validated env
    │       │   ├── database.ts        Mongoose singleton, M0-tuned
    │       │   └── redis.ts           Upstash REST client, graceful fallback
    │       ├── shared/
    │       │   ├── core/{ApiError,ApiResponse,asyncHandler}.ts
    │       │   ├── middleware/{errorHandler,notFound,requestContext,
    │       │   │              validate,authenticate,geoContext}.ts
    │       │   │   — validate.ts has: validateBody, validateQuery, validateParams
    │       │   ├── models/
    │       │   │   ├── User.model.ts
    │       │   │   ├── Country.model.ts
    │       │   │   ├── City.model.ts
    │       │   │   ├── Address.model.ts
    │       │   │   ├── Category.model.ts
    │       │   │   ├── Service.model.ts        (formSchema stored as Mixed)
    │       │   │   ├── ServiceArea.model.ts    (join collection, no cityId on Service)
    │       │   │   └── Banner.model.ts
    │       │   └── types/express.d.ts  (req.log, req.id, req.user?, req.geo?)
    │       ├── modules/
    │       │   ├── auth/              (repository, service, controller, routes + utils + validators)
    │       │   ├── geo/               (repository, service, controller, routes)
    │       │   ├── address/           (repository, service, controller, routes)
    │       │   └── catalog/           (repository, service, controller, routes)
    │       └── scripts/
    │           ├── seed-admin.ts      (skip-if-exists; security: never overwrites password)
    │           ├── seed-geo.ts        (upsert; 3 countries, 4 cities; hard-checks dubai exists)
    │           └── seed-catalog.ts    (upsert; 3 categories, 6 services, 24 ServiceArea rows)
    │
    ├── worker/                        ⏳ skeleton only
    ├── web/                           ⏳ skeleton only
    └── mobile/                        ⏳ skeleton only
```

---

## 3. Phase Completion Status

### ✅ Phase 0 — Repository Skeleton, Tooling & Shared Contracts
- npm workspaces root, `@businessplus/shared-types` (20 files), `@businessplus/shared-config` (9 files), `@businessplus/ui-tokens` (6 files)

### ✅ Phase 1 — Backend Core Runtime
- Express on Vercel Functions, `/health` + `/api/health` + bare `/`
- Middleware chain: `requestContext` → `cookieParser` → body parsers → routes → `notFound` → `errorHandler`
- `ApiError`, `ApiResponse`, `asyncHandler`, Zod env loader, Mongoose singleton, Upstash Redis with fallback, pino logging, graceful shutdown

### ✅ Phase 2 — Authentication, Identity & Roles
- 9 endpoints: register, login, google, refresh, logout, me, forgot-password, reset-password, change-password
- JWT rotation with reuse detection, constant-time login, OAuth-only detection, Google account linking, bcrypt transparent upgrade
- Dual refresh delivery (httpOnly cookie `bp_refresh` + body)
- **Verified end-to-end Phase 2 smoke test**

### ✅ Phase 3 — Geo-Location Routing & Address Book
- Models: `Country`, `City` (2dsphere), `Address` (GeoJSON Point storage for `center`/`geoPoint`; wire-form is `[lng, lat]` tuple)
- `geoContext` middleware with **dependency-injected resolver** — chain: query param → header → user default → IP city → IP country → platform default
- `optionalAuthenticate` + `geoContext` mounted ONCE globally at `/api/v1` (not per-feature)
- Endpoints:
  - `GET /api/v1/geo/countries` (public)
  - `GET /api/v1/geo/cities?countryCode=<ISO>` (public)
  - `GET /api/v1/addresses` (authenticated)
  - `GET /api/v1/addresses/:id` (authenticated)
  - `POST /api/v1/addresses` (authenticated)
  - `PATCH /api/v1/addresses/:id` (authenticated, empty body → 422)
  - `DELETE /api/v1/addresses/:id` (authenticated, soft delete)
- **Verified end-to-end Phase 3 smoke test (7/7 green)**

### ✅ Phase 4 — Catalog: Categories, Services, Banners
- Models: `Category` (global), `Service` (global, `formSchema` as Mixed with custom validator), `ServiceArea` (join collection), `Banner` (time-windowed, city-or-global)
- `validateParams` middleware added to `validate.ts`
- Endpoints (all public, city-scoped via `req.geo`):
  - `GET /api/v1/catalog/categories`
  - `GET /api/v1/catalog/categories/:slug`
  - `GET /api/v1/catalog/services?category=<slug>`
  - `GET /api/v1/catalog/services/:slug`
  - `GET /api/v1/catalog/banners/:slot`
- `catalog.repository.ts` — two-step queries (no `$lookup` aggregates)
- `catalog.service.ts` — Redis cache layer; thumbnailUrl deferred to Cloudinary builder (Phase 4+); `providerCount` stubbed to 0 (Phase 7)
- Seed: 3 categories, 6 services, 24 ServiceArea rows
- **Smoke test pending user run**

---

## 4. Route Aggregator — CRITICAL CHANGE

`apps/api/src/routes/index.ts` mounts cross-cutting middleware **globally at `/api/v1`**:

```ts
const geoResolver = createGeoContextResolver({ findDefaultCityIdForUser });
const geoContext = createGeoContextMiddleware({ resolve: geoResolver });

export const routes = Router();
routes.use(optionalAuthenticate);   // attaches req.user if token valid
routes.use(geoContext);              // attaches req.geo ALWAYS (fallback to platform default)

// Feature routers
routes.use('/auth', authRouter);
routes.use('/geo', geoRouter);
routes.use('/addresses', addressRouter);
routes.use('/catalog', catalogRouter);
```

**Rule for future phases:** do NOT re-mount `optionalAuthenticate` or `geoContext` on individual feature routers. They are already global. Just import and mount your router.

**Handlers read `req.geo!`** — the `!` is justified because the middleware is globally mounted and its resolver throws if no city resolves (platform default is a hard invariant).

---

## 5. Test Data in MongoDB (`businessplus` DB, Atlas M0)

- `admin@businessplus.local` — role `admin` (from `seed-admin.ts`)
- `customer@test.local` — role `customer`, password `password123`
- Countries: `AE` (AED), `US` (USD), `NP` (NPR)
- Cities: Dubai (60km radius, Asia/Dubai), Abu Dhabi (90km), Kathmandu (25km, Asia/Kathmandu), NYC (50km, America/New_York)
- Categories: `cleaning`, `plumbing`, `maintenance`
- Services: `deep-cleaning`, `regular-home-cleaning`, `plumbing-repair`, `water-heater-installation`, `ac-repair-and-service`, `electrical-maintenance`
- ServiceArea: 6 services × 4 cities = 24 rows

---

## 6. Next Immediate Steps (Phase 5 — Quote Cart & Quote Request Submission)

**Before starting:** paste `packages/shared-types/src/cart.ts` AND `packages/shared-types/src/quote-request.ts` at the top of the first Phase 5 turn.

**Phase 5 overview:**
- Models: `Cart.model.ts`, `QuoteRequest.model.ts` (with `QuoteRequestItem`)
- Modules: `cart` (authenticated CRUD), `quote-request` (submission, status tracking)
- Features: cart persistence, item snapshots (service + formData frozen at add-time), submit-cart-as-quote-request, admin/analyst views
- **Moderation hook is Phase 6** — Phase 5 stores raw input; the pipeline that redacts contact info lands next phase
- Route aggregator: mount `cartRouter` and `quoteRequestRouter`

---

## 7. Codebase Rules & Standards

### AI Execution Rules (HARD CONSTRAINTS)
- **ONE FILE PER TURN.** Deliver one complete file, then stop. Wait for `done` / screenshot.
- **FULL-FILE OUTPUTS ONLY.** No snippets, no `// ... rest unchanged`. Replacing means re-emitting entire file.
- **FOLDER / FILE / FULL PATH header** on every delivered file. Prefix with 🆕 NEW or 🔁 EXISTING.
- **VERIFY EVERY STEP.** Every file ships with `npm run typecheck --workspace=@businessplus/api`.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't yet exist.
- **NO ESSAYS.** Short design notes only. Deliver code.

### TypeScript Rules
- `strict: true` — all flags on (`noUnusedLocals`, `noUncheckedIndexedAccess`, `strictNullChecks`, `useUnknownInCatchVariables`, `noImplicitReturns`, `noFallthroughCasesInSwitch`)
- **String literal unions over `enum`**
- **`import type` for type-only imports**
- **`readonly` on every field of every interface**
- **Discriminated unions** with literal discriminators
- **Never `any`** — use `unknown` and narrow
- **`satisfies`** where exhaustive checking matters
- **No bottom `export { X }` block** when the item is already `export const X` — this causes a duplicate-identifier error

### Architecture Rules
- **Source-first monorepo:** consumers import `.ts` via path aliases — no build step
- **Workspace tsconfigs minimal:** `extends` base + `noEmit: true` only. Never `composite`/`rootDir`/`outDir`/`declaration`/`declarationMap`
- **Workspace packages that expose runtime values MUST have `"type": "module"` AND an `"exports"` map** (learned Phase 3 — `shared-config`)
- **Money is always `Money`** (integer minor units + ISO code) — never float
- **`cityId` scoping** on city-bound documents — no `tenantId`
- **Feature slices:** `modules/<feature>/{repository,service,controller,routes}.ts`
- **Mongoose models centralized in `shared/models/*.model.ts`** — NEVER in a subfolder of `shared/models/` and NEVER in `modules/`
- **`apps/api` is ESM** — never `require()`
- **Cross-cutting middleware mounted ONCE at `/api/v1`** in `routes/index.ts`
- **Route ordering: static paths BEFORE param paths** (`/services` before `/services/:slug`)

### Naming Conventions
- Files: `kebab-case.ts`, `PascalCase.model.ts` for Mongoose
- Types: `PascalCase` · Functions: `camelCase` · Constants: `SCREAMING_SNAKE_CASE`
- Union members: `snake_case` literals
- API routes: `kebab-case` (`/quote-requests`) · Path params: `camelCase` (`:itemId`)

### Code Style
- 2-space indent, single quotes, trailing commas, 100-char width, LF line endings, semicolons required
- No `console.log` — use `console.warn`/`console.error` or `req.log` (pino)
- Braces on every `if`/`for`/`while`

---

## 8. Critical Lessons From Phases 1–4 (Do Not Regress)

| # | Bug | Fix |
|---|---|---|
| 1 | `baseUrl` deprecated in TS 5.9; removing breaks `paths` (TS5090) | No `baseUrl`; every path target prefixed with `./` |
| 2 | Files saved to wrong folder | FOLDER/FILE/FULL PATH header + verify with `Get-ChildItem` after save |
| 3 | `require` in ESM → runtime error | Top-level `import` only |
| 4 | Mongoose 8 `models` is type-only named export | `import mongoose from 'mongoose'`; use `mongoose.models.X` |
| 5 | `sparse: true` unique on `default: null` → E11000 | Use `partialFilterExpression: { field: { $type: 'string' } }` |
| 6 | Refresh token payload too narrow for guard | Both tokens carry full `JwtPayload` shape |
| 7 | `findById` didn't `.select('+passwordHash')` → `hasPassword: false` | Explicit `.select('+field')`; mappers strip before wire |
| 8 | **`shared-config` missing `"type": "module"` → `SyntaxError: does not provide an export named 'GEO_CACHE_TTL_SECONDS'`** | Added `"type": "module"` + `"exports"` map to `packages/shared-config/package.json`. Needed whenever a workspace package ships runtime values. `shared-types` still lacks it — safe today because everything imports it via `import type`. |
| 9 | Global middleware mounted per-router × 10 features = copy-paste rot | Mount `optionalAuthenticate` + `geoContext` ONCE at `/api/v1` in `routes/index.ts` |
| 10 | Wire shape ≠ storage shape (tuple vs GeoJSON) | Service layer is the ONLY place that converts; models never know wire contracts |
| 11 | **Files saved to `shared/models/<feature>/` instead of `modules/<feature>/`** | Models go in `shared/models/`; repository/service/controller/routes go in `modules/<feature>/`. Recurring error; verify after every save. |
| 12 | **Static route shadowed by param route** (`/services` matching `/services/:slug`) | Static routes BEFORE param routes. Express matches top-to-bottom |
| 13 | **Unused import fails `noUnusedLocals`** (e.g. `validateQuery` in controller) | Validation middleware belongs in routes file, not controller. Controllers only import their service. |
| 14 | **Duplicate export** — `export const X` at declaration + `export { X }` at bottom | No bottom re-export block; the declaration export is sufficient |
| 15 | **`Mixed`-typed Mongoose field needs a structural validator** | Custom validator (`validateFormSchema`) checks discriminator + required keys; Zod is the primary gate, model validator is the second line |

---

## 9. Development Workflow (Two Terminals)

**Terminal 1 — server (leave running):**
```powershell
npm run dev --workspace=@businessplus/api
```

**Terminal 2 — commands:** new PowerShell tab via the `+` icon.

**Free port 5000 if stale:**
```powershell
Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

**PowerShell + curl — ALWAYS use `-d "@filename"`:**
```powershell
Set-Content -Path body.json -Value '{"key":"value"}' -Encoding ascii -NoNewline
curl.exe -s -i -X POST http://localhost:5000/api/v1/... -H "Content-Type: application/json" -d "@body.json"
```

For dynamic bodies:
```powershell
$body = @{ key = 'value' } | ConvertTo-Json -Compress
Set-Content -Path body.json -Value $body -Encoding ascii -NoNewline
```

**Never use multi-line PowerShell commands** — one command per line.
**Always type `curl.exe`, not `curl`** — bare `curl` is PowerShell's alias for `Invoke-WebRequest`.

**Response token extraction (common bug):**
```powershell
$resp = Get-Content login-response.json -Raw | ConvertFrom-Json
$token = $resp.data.tokens.accessToken   # NOT $resp.data.accessToken
```

---

## 10. Locked Architectural Decisions (Never Regress)

1. Multi-tenancy = **Model A** — city-scoped, no `tenantId`
2. GeoIP = Vercel headers; default fallback = `PlatformConfig.defaultCitySlug` (hardcoded `dubai` until Phase 13)
3. OAuth = Google only, **OIDC ID token verification**
4. Password hashing = `bcryptjs` cost 10 with `needsRehash()` upgrade
5. Money = integer minor units + ISO code (never float)
6. Hosting = Vercel Hobby + Atlas M0 + Upstash + Cloudinary free tier
7. Background jobs = BullMQ on Railway/Render — NEVER Vercel
8. `platformMode` = single toggle: `launch → soft_launch → monetized → maintenance`
9. Session model = single refresh token per user
10. Refresh delivery = dual (cookie + body); body takes precedence
11. Workspace tsconfigs = minimal shape only
12. `shared-types` = zero-runtime types only, NO dependencies
13. `shared-config` = runtime constants; requires `"type": "module"` + `"exports"` map
14. `apps/api` = ESM only
15. Never `sparse: true` on fields with defaults
16. `asyncHandler` wraps every async route handler. Controllers never `try/catch`
17. `optionalAuthenticate` + `geoContext` mounted ONCE globally at `/api/v1` — feature routers must NOT re-mount them
18. **`Category` and `Service` are GLOBAL (not city-scoped); availability lives in `ServiceArea`**
19. **`formSchema` is stored as `Mixed` with a structural validator; cast to `FormSchema` only in the service-layer mapper**
20. **Two-step queries (not `$lookup`) for catalog joins — cacheable at the intermediate step**
21. **DELETE = soft delete (`deletedAt`) — never hard delete**
22. **PATCH with empty body = 422 (fail loud on nonsense input)**

---

## 11. Resume Instructions

**Paste this entire document into a new chat, then say:**

> Resume BusinessPlus. Phases 0–4 complete. All workspaces typecheck silently. Phase 3 smoke test all green; Phase 4 smoke test [GREEN / pending results]. Next file: Phase 5, File 1 — the first file of the quote-cart module. Follow the FOLDER/FILE/FULL PATH header format and ONE FILE PER TURN rule from Section 7.

**Then immediately paste** `packages/shared-types/src/cart.ts` **AND** `packages/shared-types/src/quote-request.ts` so the new session matches the cart and quote contracts exactly.

**Context budget note:** Start a fresh chat every 8–10 files. This handoff is designed to be re-pasted at the top of each new chat.

**When to trigger the next handoff:** After Phase 5 is code-complete (roughly 8–10 new files), produce `handoff_v5.md` following the same merge discipline: fold in v4 + Phase 5 work, keep every locked decision, update the folder tree, append new lessons.

---

*End of handoff v4.0. Total files built: ~95 across root, packages, and apps/api. Phases 0–4 code-complete; Phase 3 smoke tested (7/7 green). Phase 4 smoke test pending user run.*