# BusinessPlus — Context Handoff File

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 1.0 | Last updated: Phase 0, Step 3 of Phase 0 complete

---

## 1. Project Vision & Architecture Summary

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead generation platform (Amazon-style — one brand, many cities/countries, NOT white-label multi-tenant). Customers post quote requests for local services and verified providers compete to respond. Target users: homeowners/businesses in Dubai, Abu Dhabi, Kathmandu, NYC (launch markets), and small service providers wanting high-quality leads. Core goal: launch with everything free, validate product-market fit, then flip monetization on via a single `platformMode` switch without a deploy.

---

## 2. Tech Stack & System Architecture

### Frontend
- **Web:** Next.js (App Router) + TypeScript + **Vanilla CSS** (no Tailwind, no CSS-in-JS, no styled-components)
- **Mobile:** React Native + TypeScript (Expo) — Phase 15
- **Design tokens:** Shared package `@businessplus/ui-tokens` (single source of truth for both platforms)

### Backend
- **API:** Node.js + Express.js + TypeScript → deployed as **Vercel Functions** (Hobby tier)
- **Worker:** Node.js + BullMQ → deployed to **Railway or Render free tier** (MUST be outside Vercel — 10-second function limit prevents heavy work)
- **Communication:** BullMQ queues backed by Upstash Redis

### Data & Storage
- **Database:** MongoDB + Mongoose (Atlas M0 free tier, 512MB, no backups — POC only)
- **Cache/Queue/Locks:** Upstash Redis (free tier, 500K commands/month, 256MB)
- **Media:** Cloudinary (free tier, 25 credits/month) — store public IDs, construct URLs on read
- **OCR:** OCR.space (25K requests/month free), behind `ENABLE_OCR_SCAN` flag, abstracted behind `OcrProvider` interface

### Auth & Payments
- **Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0 (Google only, no Facebook/Apple)
- **Payments:** PayPal Business SDK (direct + guest card via PayPal Advanced Checkout)

### GeoIP
- **Vercel native headers** (`X-Vercel-IP-City`, `X-Vercel-IP-Country`, `X-Vercel-IP-Country-Region`) — no Cloudflare needed
- Fallback chain: query param → X-City-Id header → user default address → IP city → IP country → `PlatformConfig.defaultCitySlug`

### Folder Structure (target — with completion status)

```
businessplus/
├── package.json                       ✅ DONE (npm workspaces root)
├── package-lock.json                  ✅ auto-generated
├── tsconfig.base.json                 ✅ DONE (strict + path aliases)
├── .gitignore                         ✅ DONE
├── .prettierrc                        ✅ DONE
├── eslint.config.mjs                  ✅ DONE (flat config)
├── .env.example                       ✅ DONE (all env vars documented)
├── .editorconfig                      ✅ DONE
├── .git/                              ✅ initialized
│
├── packages/
│   ├── shared-types/                  ✅ COMPLETE (20 files)
│   │   ├── package.json               ✅
│   │   ├── tsconfig.json              ✅ (minimal shape)
│   │   └── src/
│   │       ├── api.ts                 ✅
│   │       ├── auth.ts                ✅
│   │       ├── currency.ts            ✅
│   │       ├── geo.ts                 ✅
│   │       ├── catalog.ts             ✅
│   │       ├── cart.ts                ✅
│   │       ├── quote-request.ts       ✅
│   │       ├── quotation.ts           ✅
│   │       ├── review.ts              ✅
│   │       ├── subscription.ts        ✅
│   │       ├── payment.ts             ✅
│   │       ├── notification.ts        ✅
│   │       ├── moderation.ts          ✅
│   │       ├── matching.ts            ✅
│   │       ├── platform-config.ts     ✅
│   │       ├── events.ts              ✅
│   │       ├── queues.ts              ✅
│   │       └── index.ts               ✅
│   │
│   ├── shared-config/                 🚧 IN PROGRESS (7 of 9 files)
│   │   ├── package.json               ✅
│   │   ├── tsconfig.json              ✅ (minimal shape)
│   │   └── src/
│   │       ├── constants.ts           ✅
│   │       ├── currency-config.ts     ✅
│   │       ├── matching-weights.ts    ✅
│   │       ├── tier-limits.ts         ✅
│   │       ├── platform-modes.ts      ✅
│   │       ├── pagination.ts          ✅
│   │       ├── moderation-patterns.ts ❌ NEXT
│   │       └── index.ts               ❌ NEXT
│   │
│   └── ui-tokens/                     ⏳ NOT STARTED
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── tokens.ts
│           ├── web.css.ts
│           ├── native.ts
│           └── index.ts
│
├── apps/                              ⏳ NOT STARTED
│   ├── api/                           (Express + Vercel)
│   │   ├── api/index.ts               (Vercel entrypoint)
│   │   ├── vercel.json
│   │   └── src/
│   │       ├── app.ts
│   │       ├── config/{env,database,redis,cloudinary}.ts
│   │       ├── shared/
│   │       │   ├── core/{ApiError,ApiResponse,asyncHandler}.ts
│   │       │   ├── middleware/{errorHandler,notFound,requestContext,
│   │       │   │              authenticate,authorize,requireTier,validate,
│   │       │   │              idempotency,rateLimit,geoContext,moderateContent}.ts
│   │       │   ├── models/*.model.ts   (~25 Mongoose models)
│   │       │   ├── repositories/
│   │       │   ├── services/
│   │       │   ├── events/eventBus.ts
│   │       │   ├── queues/             (BullMQ producers)
│   │       │   ├── utils/
│   │       │   └── types/express.d.ts
│   │       ├── modules/
│   │       │   ├── auth/
│   │       │   ├── geo/
│   │       │   ├── catalog/
│   │       │   ├── cart/
│   │       │   ├── quote-request/
│   │       │   ├── quotation/
│   │       │   ├── moderation/
│   │       │   ├── matching/
│   │       │   ├── subscription/
│   │       │   ├── review/
│   │       │   ├── payment/
│   │       │   ├── notification/
│   │       │   └── admin/
│   │       └── routes/index.ts
│   │
│   ├── worker/                        (BullMQ consumer)
│   │   └── src/
│   │       ├── queues/                (consumer definitions)
│   │       ├── workers/               (matching, notification, ocr, payment, rating)
│   │       ├── jobs/                  (cron: lead-expiry, sub-expiry, etc.)
│   │       ├── services/              (matching-engine, candidate-retrieval)
│   │       ├── notifications/         (templates, channels, dispatcher)
│   │       └── index.ts
│   │
│   ├── web/                           (Next.js App Router)
│   │   └── src/
│   │       ├── middleware.ts          (Vercel geo headers)
│   │       ├── app/
│   │       │   ├── (marketing)/       (how-it-works, blog, partnership, legal)
│   │       │   ├── (auth)/            (login, register, forgot/reset password)
│   │       │   ├── (customer)/        (services, cart, dashboard, checkout)
│   │       │   ├── (provider)/        (leads, quotations, subscription)
│   │       │   └── (admin)/           (users, providers, config, analytics)
│   │       ├── components/            (layout, ui, catalog, quote, dashboard, admin)
│   │       ├── lib/                   (api-client, geo, format, analytics)
│   │       ├── hooks/
│   │       ├── store/
│   │       ├── providers/
│   │       └── styles/                (tokens.css, components/*.css)
│   │
│   └── mobile/                        (React Native + Expo)
│       └── src/
│           ├── navigation/
│           ├── screens/{auth,customer,provider}/
│           ├── components/
│           ├── api/
│           ├── store/
│           └── theme/
│
├── scripts/                           ⏳ NOT STARTED
│   ├── seed.ts
│   ├── seed-countries-cities.ts
│   ├── seed-catalog.ts
│   └── generate-openapi.ts
│
├── tests/                             ⏳ NOT STARTED
│   ├── e2e/                           (Playwright)
│   ├── api/                           (Jest + supertest + mongodb-memory-server)
│   └── load/                          (k6)
│
└── docs/                              ⏳ NOT STARTED
    ├── ARCHITECTURE.md
    ├── PHASES.md
    ├── API.md
    ├── SCALING.md
    ├── MODERATION.md
    ├── MATCHING.md
    └── ROLLOUT.md
```

---

## 3. Current Progress & Built Features

### ✅ Fully Complete

**Root Tooling (8 files)**
- `package.json` — npm workspaces, unified scripts (build/dev/typecheck/lint/test/format/clean)
- `tsconfig.base.json` — strict + path aliases + `ES2022` target + `Bundler` resolution
- `.gitignore` — full coverage (node_modules, .env, builds, OS junk, mobile, Expo, Next.js)
- `.prettierrc` — 2-space, single quotes, trailing commas, 100 width, LF endings
- `eslint.config.mjs` — flat config, `consistent-type-imports`, `no-unused-vars` with `_` exemption
- `.env.example` — every env var documented with setup links
- `.editorconfig` — cross-editor consistency, LF default, CRLF for Windows scripts

**`@businessplus/shared-types` (20 files — 100% complete)**
All zero-runtime TypeScript contracts for:
- `api.ts` — `ApiSuccessResponse<T>`, `ApiErrorResponse`, `ApiResponse<T>`, `Paginated<T>`, `PaginationQuery`, `SortOrder`, `EmptyPayload`
- `auth.ts` — `UserRole`, `UserStatus`, `OAuthProvider`, `JwtPayload`, `TokenPair`, `PublicUser`, `OwnProfile`, `AuthContext`, DTOs (Register/Login/Google/Forgot/Reset/Change)
- `currency.ts` — `CurrencyCode` (AED/USD/NPR), `Money` (integer minor units), `CurrencyMetadata`
- `geo.ts` — `GeoPoint` (GeoJSON `[lng, lat]`), `Country`, `City`, `GeoContext`, `GeoResolutionSource`, `Address`, `AddressInput`
- `catalog.ts` — `Category`, `FormSchema` (discriminated union `FormField`), `Service`, `ServiceArea`, `Banner`, `BannerSlot`, `ServiceWithMeta`, `ServiceCardData`
- `cart.ts` — `Cart`, `CartGroup`, `CartItem`, `CartItemServiceSnapshot`, `AddToCartInput`, `UpdateCartItemInput`
- `quote-request.ts` — `QuoteRequest`, `QuoteRequestItem`, `QuoteRequestStatus`, `QuoteRequestSummary`, `CreateQuoteRequestInput`, `QuoteRequestWarning`
- `quotation.ts` — `Quotation`, `QuotationStatus`, `QuotationProviderSnapshot`, `CreateQuotationInput`, `UpdateQuotationInput`
- `review.ts` — `Review`, `ReviewReply`, `ReviewComment`, `RatingSummary`, `ReviewStatus`
- `subscription.ts` — `SubscriptionTier`, `Subscription`, `CreditWallet`, `CreditLedger`, `Entitlement`
- `payment.ts` — `Order`, `OrderItem`, `PaymentTransaction`, `WebhookEvent`, `OrderKind`, `OrderStatus`
- `notification.ts` — `Notification`, `NotificationType`, `NotificationChannel`, `DeviceToken`, `NotificationPreferences`
- `moderation.ts` — `ModerationFinding`, `ModerationAction`, `ModerationLog`, `ModerationSurface`, `OcrScanResult`
- `matching.ts` — `LeadAssignment`, `LeadState` (9 states), `LeadEvent`, `MatchingRunResult`, `ProviderLeadView`
- `platform-config.ts` — `PlatformConfig`, `PlatformMode` (launch/soft_launch/monetized/maintenance), `MatchingWeights`, `PlatformModePreset`
- `events.ts` — `DomainEventName` (40+ events), `DomainEventMap`, `DomainEvent<T>` (typed event system)
- `queues.ts` — `QueueName`, `JobName`, `JobPayloadMap`, `Job<T>` (typed job system)
- `index.ts` — barrel export

**`@businessplus/shared-config` (7 of 9 files complete)**
- `constants.ts` — job ref prefix/padding, cookie names, JWT TTLs, rate limits, pagination bounds, upload limits, cache TTLs, matching radii, moderation thresholds, header names
- `currency-config.ts` — `CURRENCY_METADATA` for AED/USD/NPR with `satisfies` exhaustive typing, `getCurrencyMetadata()`, `SUPPORTED_CURRENCY_CODES`
- `matching-weights.ts` — `DEFAULT_MATCHING_WEIGHTS` (proximity 0.40, rating 0.25, experience 0.15, freshness 0.10, activePenalty 0.10), `EXPERIENCE_CAP`, `ACTIVE_LEAD_SATURATION`, `FRESHNESS_WINDOW_DAYS`, `MINIMUM_ACCEPTABLE_RATING`, `NEW_PROVIDER_JOB_THRESHOLD`
- `tier-limits.ts` — `LIMITED_TIER_RESPONSE_QUOTA` (3), `TIER_RESPONSE_QUOTAS`, `CREDITS_PER_QUOTATION`, `CREDIT_PACK_SIZES`, `SUBSCRIPTION_BASE_PRICE_USD_CENTS`, `BILLING_PERIOD_MULTIPLIERS`, `TIER_CAPABILITIES`, `SUBSCRIPTION_EXPIRY_WARNING_DAYS`
- `platform-modes.ts` — `PLATFORM_MODE_PRESETS` (launch → soft_launch → monetized → maintenance), `getPlatformModePreset()`, `isPlatformWritable()`, `ORDERED_PLATFORM_MODES`
- `pagination.ts` — `ALLOWED_SORT_FIELDS`, `normalizePagination()`, `buildPaginationMeta()`

### 🚧 In Progress (Step 3 of Phase 0)
- **`@businessplus/shared-config`:** Two files remain — `moderation-patterns.ts` and `index.ts`

### ⏳ Not Started
- `packages/ui-tokens/` (design tokens package)
- All four `apps/` workspaces (api, worker, web, mobile)
- `scripts/`, `tests/`, `docs/` folders

### 🔒 Locked Architectural Decisions

| Decision | Value | Rationale |
|---|---|---|
| Multi-tenancy | **Model A** — city-scoped, no `tenantId` | Amazon-style single brand, many cities |
| GeoIP | Vercel headers (`X-Vercel-IP-City/Country`) | Free, zero-config, no Cloudflare needed |
| Default location | GeoIP → `PlatformConfig.defaultCitySlug` | Amazon-style fallback |
| OAuth | Google only | Facebook/Apple add Vercel friction + Apple costs $99/yr |
| OCR | OCR.space behind `ENABLE_OCR_SCAN` flag | 25K/month free, abstracted behind `OcrProvider` |
| Money | Integer minor units + ISO code + symbol | No floating-point bugs; locked to city's currency |
| Hosting | Vercel Hobby + Atlas M0 + Upstash + Cloudinary free | Zero-cost launch, clean premium upgrade path |
| Background jobs | BullMQ on Railway/Render free tier | Bypasses Vercel's 10s function limit |
| Platform rollout | `platformMode: launch → soft_launch → monetized → maintenance` | Single toggle, no scattered flags |
| PlatformConfig | Singleton doc, cached in Redis 60s, invalidated on write | Instant admin toggles without deploys |
| Lead state machine | 9 explicit states with `LeadEvent` audit trail | Funnel analytics + fairness caps + auto-reassignment |
| Matching | Two-stage (candidate retrieval → weighted scoring) | Do it in Phase 7, not later |

---

## 4. Current State & Active Tasks

### Last Action Completed
Verified `packages/shared-config/src/pagination.ts` typechecks silently. Both `shared-types` and `shared-config` currently pass `npm run typecheck --workspace=<name>` with zero errors.

### Verification Commands (all confirmed working)
```powershell
npm run typecheck --workspace=@businessplus/shared-types    # silent = success
npm run typecheck --workspace=@businessplus/shared-config   # silent = success
npm ls --workspaces --depth 0                                # both linked
```

### Known Bugs / Warnings
- **None blocking.** All TypeScript errors resolved.
- **ESLint 9.39.5 deprecation warning** on `npm install` — informational only. Upgrade when `typescript-eslint` officially supports ESLint 10.
- **VS Code stale Problems tab:** If errors appear that don't match the terminal, run `Ctrl+Shift+P` → `TypeScript: Restart TS Server`.

### The tsconfig fix we made (IMPORTANT — do not regress)
Both workspace tsconfigs must stay minimal. Adding `composite`, `rootDir`, `outDir`, `declaration`, or `declarationMap` breaks source-first cross-workspace imports with `TS6307`/`TS6059`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "noEmit": true },
  "include": ["src/**/*.ts"],
  "exclude": ["node_modules", "dist"]
}
```

Every future workspace tsconfig must follow this exact shape.

### Environment State
- Node: `>=20.0.0` (verified)
- npm: `>=10.0.0` (verified)
- PowerShell ExecutionPolicy: `RemoteSigned` (set for CurrentUser)
- Root devDeps installed: typescript, eslint, @eslint/js, typescript-eslint, prettier
- Workspaces linked: shared-types, shared-config

### Temporary / Mock Data
- **None.** All code is production-ready TypeScript with full implementations.

---

## 5. Next Immediate Steps (prioritized)

### Phase 0 — Step 3 (finish shared-config)
1. **Create `packages/shared-config/src/moderation-patterns.ts`**
   - Regex pattern strings for email, phone, URL, social handles, messaging handles
   - Homoglyph / leetspeak substitution map for normalization
   - Rule IDs for analytics
   - Zero runtime code (constants only)

2. **Create `packages/shared-config/src/index.ts`**
   - Barrel export of all 8 config files
   - Pattern: `export * from './constants';` etc.
   - Mirrors the shared-types barrel structure

3. **Verify shared-config typechecks completely**
   - `npm run typecheck --workspace=@businessplus/shared-config`

### Phase 0 — Step 4 (ui-tokens package)
4. Create `packages/ui-tokens/package.json` (workspace package, no dependencies)
5. Create `packages/ui-tokens/tsconfig.json` (minimal shape, same as others)
6. Create `packages/ui-tokens/src/tokens.ts` (colors, spacing, radii, shadows, typography)
7. Create `packages/ui-tokens/src/web.css.ts` (CSS custom property emitter)
8. Create `packages/ui-tokens/src/native.ts` (RN StyleSheet-compatible values)
9. Create `packages/ui-tokens/src/index.ts` (barrel export)

### Phase 0 — Step 5 (empty app skeletons)
10. Create empty `apps/api/`, `apps/worker/`, `apps/web/`, `apps/mobile/` folder structures
11. Each with placeholder `package.json` (name, private, workspace deps) + minimal `tsconfig.json`
12. Register them by running `npm install` from root

### Then move to Phase 1 (Express API bootstrap)

---

## 6. Codebase Rules & Standards

### Execution Rules (HARD CONSTRAINTS for AI assistance)
- **ONE FILE PER TURN.** Never deliver multiple files in one response. Wait for user's `done` between files.
- **FULL-FILE OUTPUTS ONLY.** No snippets, no `// ... rest unchanged`, no `// TODO`. Every function complete.
- **FILE DEPENDENCY CHECK.** If a file/schema/type is missing, ask before writing imports.
- **VERIFY EVERY STEP.** Every file comes with a verification command and expected output.
- **NO "WHY" EXPLANATIONS UNLESS ASKED.** User has explicitly requested this — deliver code, not essays.

### TypeScript Rules
- `strict: true` — all flags on (`noUnusedLocals`, `noImplicitAny`, `noUncheckedIndexedAccess`, `strictNullChecks`, `useUnknownInCatchVariables`, etc.)
- **String literal unions over `enum`** — no runtime cost, better tree-shaking, narrower types
- **`import type` for type-only imports** — enforced by ESLint `consistent-type-imports`
- **`readonly` on every field** of every interface
- **Discriminated unions** with literal discriminators (`FormField`, `ApiResponse`, `DomainEvent`, `Job`)
- **Never `any`** — use `unknown` and narrow
- **`satisfies` over type annotations** where exhaustive checking matters (e.g., `Record<CurrencyCode, CurrencyMetadata>`)
- **Zero-runtime types package** — `shared-types` compiles to empty JS

### Architecture Rules
- **Source-first monorepo:** consumers import `.ts` directly via paths aliases — no build step between workspaces
- **Path aliases:** `@businessplus/shared-types`, `@businessplus/shared-config`, `@businessplus/ui-tokens`
- **Workspace tsconfigs must be minimal** — see the exact shape in Section 4
- **Money is always `Money` type** (integer minor units + ISO code) — never float, never raw `number`
- **`cityId` scoping** on every city-bound document — no `tenantId`
- **Feature slices over layer files** — everything about "quotations" lives under `modules/quotation/`
- **Cross-cutting services in `shared/services/`** — `platformConfig`, `cache`, `idempotency`, `media`, `masking`
- **Mongoose models centralized in `shared/models/`** — prevents circular imports
- **Worker is a separate app** — anything heavy goes to `apps/worker/`, not Vercel Functions

### Code Style
- 2-space indent, single quotes, trailing commas (all contexts), 100-char line width
- LF line endings (`.editorconfig` + `.prettierrc` enforce this — critical for Windows users)
- Semicolons required
- No `console.log` (use `console.warn`/`console.error`; pino logger comes in Phase 1)
- `_`-prefixed variables exempt from unused checks
- Braces required on every `if`/`for`/`while` (no single-line guards)

### Naming Conventions
- Files: `kebab-case.ts` for multi-word (`quote-request.ts`), `PascalCase.model.ts` for Mongoose
- Types/Interfaces: `PascalCase`
- Functions/variables: `camelCase`
- Constants: `SCREAMING_SNAKE_CASE`
- Union members: `snake_case` literals (`'pending_verification'`)
- API routes: `kebab-case` (`/quote-requests`)
- Path params: `camelCase` (`:itemId`)

### API Contract Rules (for Phase 1+)
- **Standard response envelope:** `{ success: boolean, data: T, message: string, errors?: string[] }`
- **Zod validation** at every request boundary
- **`asyncHandler`** wraps every async route
- **Centralized error middleware** — one place serializes errors
- **`ApiError` class** for operational errors (statusCode + errors[])
- **Idempotency-Key middleware** on all mutating endpoints

### Git & Windows Specifics
- `git init` ran once at repo root — subsequent commands work from `businessplus/`
- PowerShell ExecutionPolicy set to `RemoteSigned` for CurrentUser (required for `npm.ps1`, `npx.ps1`)
- **Never run bare `npx <command>`** — install as devDep first, then `npx`. Bare `npx tsc` installs a squatted package.
- Use `git status` to verify `.gitignore` is working (should NOT show `node_modules/`)

---

## 7. Phase Roadmap (High-Level)

| Phase | Name | Status |
|---|---|---|
| **0** | Repository Skeleton, Tooling & Shared Contracts | 🚧 IN PROGRESS (~60%) |
| 1 | Backend Core Runtime (Express bootstrap) | ⏳ Not started |
| 2 | Authentication, Identity & Roles | ⏳ Not started |
| 3 | Geo-Location Routing & Address Book | ⏳ Not started |
| 4 | Catalog: Categories, Services, Media, Banners | ⏳ Not started |
| 5 | Quote Cart & Quote Request Submission | ⏳ Not started |
| 6 | Anti-Bypass Moderation Middleware | ⏳ Not started |
| 7 | Automated Lead Distribution (3-Match Algorithm) | ⏳ Not started |
| 8 | Subscription Tiers, Credits & Freemium Toggle | ⏳ Not started |
| 9 | Provider Quotations & Customer Quotation List | ⏳ Not started |
| 10 | Payments (PayPal Business SDK) | ⏳ Not started |
| 11 | Reviews, Ratings & Provider Reputation | ⏳ Not started |
| 12 | Notifications (Email, In-App, Push) | ⏳ Not started |
| 13 | Admin Console API & Global Configuration | ⏳ Not started |
| 14 | Next.js Web Frontend (12 screens) | ⏳ Not started |
| 15 | React Native Mobile App | ⏳ Not started |
| 16 | Hardening, Observability & Deployment | ⏳ Not started |

---

## 8. Resume Instructions

**Paste this entire document into a new chat, then say:**

> Resume BusinessPlus. We are in Phase 0, Step 3. Both `shared-types` and `shared-config` (7 of 9 files) typecheck silently. Next file to create: `packages/shared-config/src/moderation-patterns.ts`. Follow the ONE FILE PER TURN rule from Section 6.

**Context budget note:** Each file is 200–500 lines. Phase 0 has ~10 more files. Start a fresh chat every 5–8 files to avoid token limits. This handoff document is designed to be re-pasted at the top of each new chat.

**Do NOT regress these locked decisions:**
1. Workspace tsconfigs MUST be minimal (`noEmit: true` only, no `composite`/`rootDir`/`declaration`).
2. `shared-types` is zero-runtime — no const values, only types.
3. `shared-config` holds runtime constants and depends on `shared-types`.
4. `shared-types` has NO dependencies.
5. No `tenantId` anywhere — city-scoped only.

---

*End of handoff. Total files built: 35+ across root + 2 packages.*