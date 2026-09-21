# BusinessPlus — Context Handoff File v2.0

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 2.0 | Last updated: End of Phase 2 | Supersedes v1.0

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
- **Media:** Cloudinary (free tier, 25 credits/month) — Phase 4
- **OCR:** OCR.space (25K req/month free), behind `ENABLE_OCR_SCAN` flag — Phase 6

### Auth & Payments
- **Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0 (Google only)
  - Password hashing: `bcryptjs` (pure JS, cost 10, transparent upgrade via `needsRehash()`)
  - JWT library: `jsonwebtoken`
  - Google flow: **OIDC ID token verification** (not redirect) — client SDK gets ID token, API verifies via `google-auth-library`
- **Payments:** PayPal Business SDK (direct + guest card via Advanced Checkout) — Phase 10

### GeoIP
- **Vercel native headers** (`X-Vercel-IP-City`, `X-Vercel-IP-Country`, `X-Vercel-IP-Country-Region`)
- **Fallback chain:** query param → `X-City-Id` header → user default address → IP city → IP country → `PlatformConfig.defaultCitySlug`

### Folder Structure (Current — Verified On Disk)

```
businessplus/
├── package.json                       ✅ npm workspaces root
├── package-lock.json                  ✅
├── tsconfig.base.json                 ✅ strict + paths (NO baseUrl, paths use ./ prefix)
├── .gitignore                         ✅
├── .prettierrc                        ✅
├── eslint.config.mjs                  ✅ flat config
├── .env.example                       ✅ every env var documented
├── .env                               ✅ real values (gitignored)
├── .editorconfig                      ✅
│
├── packages/
│   ├── shared-types/                  ✅ COMPLETE (20 files, zero-runtime)
│   ├── shared-config/                 ✅ COMPLETE (9 files)
│   └── ui-tokens/                     ✅ COMPLETE (6 files)
│
└── apps/
    ├── api/                           ✅ PHASES 1+2 COMPLETE
    │   ├── package.json               deps: express, mongoose, zod, pino, pino-http,
    │   │                              @upstash/redis, jsonwebtoken, bcryptjs,
    │   │                              google-auth-library, cookie-parser
    │   ├── tsconfig.json              include: ["src/**/*.ts", "api/**/*.ts"]
    │   ├── vercel.json                nodejs20.x, dxb1, 10s cap
    │   ├── api/index.ts               Vercel entrypoint (placeholder)
    │   └── src/
    │       ├── app.ts                 Express factory + singleton
    │       ├── index.ts               dev bootstrap (eager DB, graceful shutdown)
    │       ├── routes/index.ts        router aggregator (auth mounted at /auth)
    │       ├── config/
    │       │   ├── env.ts             Zod-validated env
    │       │   ├── database.ts        Mongoose singleton, M0-tuned
    │       │   └── redis.ts           Upstash REST client, graceful fallback
    │       ├── shared/
    │       │   ├── core/{ApiError,ApiResponse,asyncHandler}.ts
    │       │   ├── middleware/{errorHandler,notFound,requestContext,
    │       │   │              validate,authenticate,authorize,requireTier}.ts
    │       │   ├── models/User.model.ts
    │       │   └── types/express.d.ts
    │       ├── modules/auth/
    │       │   ├── auth.{repository,service,controller,routes}.ts
    │       │   ├── utils/{password,token,token-hash}.util.ts
    │       │   └── validators/auth.validators.ts
    │       └── scripts/seed-admin.ts
    │
    ├── worker/                        ⏳ skeleton only (placeholder src/index.ts)
    ├── web/                           ⏳ skeleton only
    └── mobile/                        ⏳ skeleton only
```

---

## 3. Current Progress & Built Features

### ✅ Phase 0 — Repository Skeleton, Tooling & Shared Contracts (COMPLETE)
- npm workspaces root with unified scripts
- `@businessplus/shared-types` — 20 files, zero-runtime contracts
- `@businessplus/shared-config` — 9 files, runtime constants
- `@businessplus/ui-tokens` — 6 files, design tokens (web CSS + native projection)
- All 7 workspace tsconfigs minimal-shape (locked)

### ✅ Phase 1 — Backend Core Runtime (COMPLETE)
- Express on Vercel Functions, `/health` + `/api/health` + bare `/`
- Full middleware chain: `requestContext` → `cookieParser` → body parsers → routes → `notFound` → `errorHandler`
- `ApiError` (13 static factories, `fromUnknown()`), `ApiResponse` helpers, `asyncHandler`
- Zod env loader, Mongoose singleton (Atlas-tuned, `globalThis` cache), Upstash Redis client with fallback
- pino + pino-http logging with redaction, `X-Request-Id` correlation
- Graceful shutdown (SIGTERM/SIGINT, unhandled rejection/exception handling)

### ✅ Phase 2 — Authentication, Identity & Roles (COMPLETE)

**Endpoints (all verified via curl):**
| Method | Path | Auth | Result |
|---|---|---|---|
| POST | `/api/v1/auth/register` | public | 201 + tokens + cookie |
| POST | `/api/v1/auth/login` | public | 200 + tokens + cookie |
| POST | `/api/v1/auth/google` | public | OIDC ID token verification |
| POST | `/api/v1/auth/refresh` | public (cookie/body) | 200 + rotated tokens |
| POST | `/api/v1/auth/logout` | required | 200, session revoked |
| GET | `/api/v1/auth/me` | required | 200, `OwnProfile` shape |
| POST | `/api/v1/auth/forgot-password` | public | 200 always (enumeration-safe) |
| POST | `/api/v1/auth/reset-password` | public (token) | 200, sessions revoked |
| POST | `/api/v1/auth/change-password` | required | 200, sessions revoked |

**Auth features:**
- JWT rotation with **reuse detection** (`AUTH_REFRESH_REUSE_DETECTED` — clears stored hash on mismatch)
- Constant-time login (dummy bcrypt compare for missing-user path)
- OAuth-only account detection (`AUTH_OAUTH_ONLY_ACCOUNT`)
- Google account linking (existing email → link googleId, verified via `emailVerified: true`)
- Transparent bcrypt cost upgrade on successful login (`needsRehash()`)
- Dual refresh delivery: httpOnly cookie (`bp_refresh`, path-scoped to `/api/v1/auth`) + response body (for mobile)
- `optionalAuthenticate` middleware (attaches `req.user` if valid, silently anonymous if not)

**Data model:** `User.model.ts` — partial unique index on `googleId` (`partialFilterExpression: { googleId: { $type: 'string' } }`), unique email, compound `{ status, role }`

**Verified end-to-end:** register → login → /me → refresh rotation → reuse detection → post-revoke rejection

---

## 4. Current State & Active Tasks

### Last Action Completed
Phase 2 smoke test fully passed. Final test sequence:
```
1. login: Signed in, token: 380 chars
2. refresh: Session refreshed
2. rotated token: 380 chars, differs: True
3. reuse (old token): HTTP/1.1 401 "Session expired. Please sign in again."
4. after revocation (rotated token): HTTP/1.1 401 "Session expired. Please sign in again."
```

### Open Bugs / Warnings
- **None blocking.** All workspaces typecheck silently.
- VS Code `Problems` panel may show stale entries — restart TS server if it diverges from terminal output.

### Test Data Present in MongoDB (`businessplus` DB, Atlas M0)
- `admin@businessplus.local` — role `admin` (from seed script)
- `customer@test.local` — role `customer`, password `password123`

### `.env` state (at repo root, gitignored)
- `MONGODB_URI` — real Atlas URI (`cluster0.0wrjz5k.mongodb.net/businessplus`)
- `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` — real 128-char hex (rotated once — treat as POC-grade)
- All other values: `.env.example` defaults

---

## 5. Next Immediate Steps (Phase 3 — Geo-Location Routing & Address Book)

**Before starting:** paste `packages/shared-types/src/geo.ts` at the start of the first Phase 3 turn so the AI session can match `Country` / `City` / `GeoContext` / `Address` / `AddressInput` contracts exactly.

**Files to build (in order):**
1. `apps/api/src/shared/models/Country.model.ts`
2. `apps/api/src/shared/models/City.model.ts`
3. `apps/api/src/shared/models/Address.model.ts`
4. `apps/api/src/shared/middleware/geoContext.ts` — Vercel header parser + fallback chain
5. `apps/api/src/shared/types/express.d.ts` — **UPDATE** (add `req.geo`)
6. `apps/api/src/modules/geo/geo.repository.ts`
7. `apps/api/src/modules/geo/geo.service.ts`
8. `apps/api/src/modules/geo/geo.controller.ts`
9. `apps/api/src/modules/geo/geo.routes.ts`
10. `apps/api/src/modules/address/address.repository.ts`
11. `apps/api/src/modules/address/address.service.ts`
12. `apps/api/src/modules/address/address.controller.ts`
13. `apps/api/src/modules/address/address.routes.ts`
14. `apps/api/src/routes/index.ts` — **UPDATE** (mount `geoRouter`, `addressRouter`)
15. `apps/api/src/scripts/seed-geo.ts` — countries + cities (dubai, abu-dhabi, kathmandu, nyc)

**Endpoint targets:**
- `GET /api/v1/geo/countries` (public)
- `GET /api/v1/geo/cities?countryCode=AE` (public)
- `GET /api/v1/addresses` (authenticated, own only)
- `POST /api/v1/addresses` (authenticated)
- `PATCH /api/v1/addresses/:id` (authenticated, ownership check)
- `DELETE /api/v1/addresses/:id` (authenticated, ownership check, soft delete)

---

## 6. Codebase Rules & Standards

### AI Execution Rules (HARD CONSTRAINTS)
- **ONE FILE PER TURN.** Deliver exactly one complete file, then stop. Wait for `done` or screenshot.
- **FULL-FILE OUTPUTS ONLY.** No snippets, no `// ... rest unchanged`. Replacing a file means re-emitting the entire file.
- **FOLDER / FILE / FULL PATH header** at the top of every delivered file:
  ```
  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  📁 FOLDER (create if missing):  apps/api/src/modules/geo/models/
  📄 FILE NAME:                   Country.model.ts
  🔗 FULL PATH:                   apps/api/src/modules/geo/models/Country.model.ts
  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  ```
- **VERIFY EVERY STEP.** Every file comes with a `npm run typecheck --workspace=@businessplus/api` command.
- **FILE DEPENDENCY CHECK.** If a file/schema/type is missing, ask before writing imports.
- **NO ESSAYS.** Short design notes only. Deliver code.

### TypeScript Rules
- `strict: true` — all flags on (`noUnusedLocals`, `noImplicitAny`, `noUncheckedIndexedAccess`, `strictNullChecks`, `useUnknownInCatchVariables`, `noImplicitReturns`, `noFallthroughCasesInSwitch`).
- **String literal unions over `enum`** — no runtime cost.
- **`import type` for type-only imports.**
- **`readonly` on every field of every interface.**
- **Discriminated unions** with literal discriminators.
- **Never `any`** — use `unknown` and narrow.
- **`satisfies`** where exhaustive checking matters.

### Architecture Rules
- **Source-first monorepo:** consumers import `.ts` via path aliases — no build step.
- **Workspace tsconfigs MUST stay minimal:**
  ```json
  {
    "extends": "../../tsconfig.base.json",
    "compilerOptions": { "noEmit": true },
    "include": ["src/**/*.ts"],
    "exclude": ["node_modules", "dist"]
  }
  ```
  `apps/web` + `apps/mobile` add `"jsx": "preserve"`; `apps/web` adds `"lib": ["ES2022", "DOM", "DOM.Iterable"]`.
  **Do NOT add** `composite`, `rootDir`, `outDir`, `declaration`, `declarationMap` — breaks source-first imports with `TS6307`/`TS6059`.
- **Money is always `Money` type** (integer minor units + ISO code).
- **`cityId` scoping** on every city-bound document — no `tenantId`.
- **Feature slices:** everything about "auth" lives under `modules/auth/`.
- **Mongoose models centralized in `shared/models/`.**
- **`apps/api` is ESM** — never `require()`.

### Naming Conventions
- Files: `kebab-case.ts`, `PascalCase.model.ts` for Mongoose
- Types: `PascalCase` · Functions: `camelCase` · Constants: `SCREAMING_SNAKE_CASE`
- Union members: `snake_case` literals
- API routes: `kebab-case` (`/quote-requests`) · Path params: `camelCase` (`:itemId`)

### Code Style
- 2-space indent, single quotes, trailing commas, 100-char line width, LF line endings.
- Semicolons required.
- No `console.log` (use `console.warn` / `console.error`).
- Braces on every `if`/`for`/`while`.

---

## 7. Critical Lessons From Phases 1 + 2 (Do Not Regress)

| # | Bug | Fix |
|---|---|---|
| 1 | `baseUrl` deprecated in TS 5.9; removing it breaks `paths` (TS5090) | Removed `baseUrl`, prefixed every `paths` target with `./` |
| 2 | Files saved to wrong folder (`apps/api/api/src/...` doubled `api/`) | Use FOLDER/FILE/FULL PATH header on every delivered file |
| 3 | `require` in ESM → `ReferenceError: require is not defined` at runtime | Top-level `import { randomBytes } from 'node:crypto'` |
| 4 | Mongoose 8 `models` is type-only named export (not ESM runtime) | `import mongoose from 'mongoose'`, use `mongoose.models.User` |
| 5 | `sparse: true` unique index on `default: null` field → E11000 on 2nd user | Use `partialFilterExpression: { googleId: { $type: 'string' } }` |
| 6 | Refresh token payload too narrow for `isBusinessPlusPayload` guard | Both tokens carry full `JwtPayload` shape (`sub`, `role`, `email`, `type`) |
| 7 | `findById` didn't `.select('+passwordHash')` → `hasPassword: false` | Added `.select('+passwordHash')`; mappers strip before serialization |

---

## 8. Development Workflow (Two Terminals)

**Terminal 1 — server (leave running):**
```powershell
npm run dev --workspace=@businessplus/api
```
VS Code labels this tab `esbuild` or `node`. Same tab either way.

**Terminal 2 — commands:** open with the `+` icon in the Terminal panel.

**Free port 5000 if stale:**
```powershell
Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

**PowerShell + curl gotcha — ALWAYS use `-d "@filename"`:**
```powershell
Set-Content -Path body.json -Value '{"key":"value"}' -Encoding ascii -NoNewline
curl.exe -s -i -X POST http://localhost:5000/api/v1/... -H "Content-Type: application/json" -d "@body.json"
```

For dynamic bodies:
```powershell
$body = @{ key = 'value' } | ConvertTo-Json -Compress
Set-Content -Path body.json -Value $body -Encoding ascii -NoNewline
```

**Never use multi-line PowerShell commands** — one command per line. Multi-line continuations (`>>`) fail unpredictably.
**Always type `curl.exe`, not `curl`** — bare `curl` is PowerShell's alias for `Invoke-WebRequest`.

---

## 9. Locked Architectural Decisions (Never Regress)

1. Multi-tenancy = **Model A** — city-scoped, no `tenantId`.
2. GeoIP = Vercel headers; default fallback = `PlatformConfig.defaultCitySlug`.
3. OAuth = Google only, **OIDC ID token verification** (not redirect flow).
4. Password hashing = `bcryptjs` cost 10 with `needsRehash()` upgrade.
5. Money = integer minor units + ISO code (never float).
6. Hosting = Vercel Hobby + Atlas M0 + Upstash + Cloudinary free tier.
7. Background jobs = BullMQ on Railway/Render — NEVER Vercel.
8. `platformMode` = single toggle: `launch → soft_launch → monetized → maintenance`.
9. Session model = single refresh token per user (multi-session deferred).
10. Refresh delivery = dual (httpOnly cookie + response body); body takes precedence.
11. Workspace tsconfigs = minimal shape only.
12. `shared-types` = zero-runtime types only.
13. `shared-types` has NO dependencies.
14. `apps/api` = ESM only.
15. Never `sparse: true` on fields with defaults.

---

## 10. Resume Instructions

**Paste this entire document into a new chat, then say:**

> Resume BusinessPlus. Phases 0, 1, and 2 are complete. All workspaces typecheck silently. Next file: Phase 3, File 1 — `apps/api/src/shared/models/Country.model.ts`. Follow the FOLDER/FILE/FULL PATH header format and ONE FILE PER TURN rule from Section 6.

**Then immediately paste** `packages/shared-types/src/geo.ts` so the new session matches the geo contract exactly.

**Context budget note:** Start a fresh chat every 8–10 files. This handoff document is designed to be re-pasted at the top of each new chat.

---

*End of handoff v2.0. Total files built: 60+ across root, packages, and apps/api. Phase 2 verified end-to-end.*