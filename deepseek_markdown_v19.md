# BusinessPlus — Context Handoff File v18

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 18.0 | Last updated: End of Phase 14 Slices 5, 6, A.2, B + session resilience + city picker fix + cart DTO extension + City model recovery.
> Save as `handoff_v18.md` at the repo root. Delete `handoff_v17.md`. This is the ONLY handoff file you need.

---

## TABLE OF CONTENTS

1. Project Vision & Architecture
2. Tech Stack
3. Folder Structure
4. Phase Completion Status
5. Route Aggregator (Critical — API)
6. Full API Endpoint Inventory
7. Wire Contracts (Key DTOs)
8. Environment Variables
9. Test Data & Credentials
10. Phases 5–13b (Details — Unchanged, summarized)
11. Phase 14 Slices 1–4 (Web foundation — Unchanged, summarized)
12. Phase 14 Slice 5 — Service Detail Page
13. Phase 14 Slice 6 — Cart Page
14. Phase 14 Slice A.2 — Submit Quote Request + Inline Address Management
15. Phase 14 Slice B — Cloudinary Attachments
16. Session Resilience — Middleware + Server Action Refresh
17. Cart DTO Extension — `formDisplay`
18. Known Issues / Open Items
19. Next Immediate Steps
20. Codebase Rules (Hard Constraints — Critical Updates)
21. Critical Lessons From Phases 1–14
22. Development Workflow (PowerShell Recipes)
23. Locked Architectural Decisions
24. Resume Instructions

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle — no redeploy.

Core flow: browse catalog → add to cart → submit as quote request → matching engine assigns up to 3 providers/item async → providers respond with quotations → customer awards winner → PayPal captures payment → customer marks job complete (or auto-completes after 7 days) → review subsystem captures rating + feedback → provider aggregate updates. Every state change fans out to the notification subsystem; notification delivery honors the recipient's preferences.

**Two-role model:** every authenticated user has exactly one role — `'customer'`, `'provider'`, or `'admin'`. Customers post requests. Providers respond to leads. Admins moderate. A provider who wants to hire someone creates a separate customer account.

**Phase 14 status:** the browse → add to cart → attach files → submit quote request flow is now end-to-end functional on the Web client.

---

## 2. TECH STACK

**Frontend (Web):** Next.js 16 (App Router, Turbopack) + TypeScript + Vanilla CSS (no Tailwind). Consumes `@businessplus/ui-tokens`. React 19 (Server Components + Server Actions + explicit `useState` for form state).

**Frontend (Mobile):** React Native + Expo — Phase 15, not started.

**Backend:** Node + Express 4 + TS → Vercel Functions (Hobby, 10s cap). Worker: Node + BullMQ + ioredis (TCP) → Railway/Render. Queues: BullMQ + Upstash Redis.

**Data:** MongoDB + Mongoose 8 (Atlas M0, replica set, transactions). Cache: Upstash Redis via `@upstash/redis` (HTTP/REST) — **placeholder, currently disabled**. Queue transport: Upstash Redis via `ioredis` (TCP) — live. Media: **Cloudinary — NOW LIVE for attachments** (slice B shipped). OCR: OCR.space behind `ENABLE_OCR_SCAN`.

**Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0. bcryptjs cost 10 with `needsRehash()`. Google flow: OIDC ID token verification.

**Payments:** PayPal REST directly (raw fetch, no SDK). `PAYPAL_MODE` sandbox/live.

**Email:** `nodemailer` (direct SMTP). Env-optional — with `SMTP_HOST` unset the pipeline logs to stdout (console fallback).

**GeoIP:** Vercel native headers. Web-side fallback chain (in `apps/web/src/proxy.ts`): cookie `bp_city` → IP city header → IP country header → unsupported-but-known → `getDefaultCity()` (Dubai). API-side six-step chain unchanged.

**Uploads:** Cloudinary signed uploads. Client requests a signature from the API, uploads directly to Cloudinary's CDN, returns public IDs to the cart API.

---

## 3. FOLDER STRUCTURE

```
businessplus/
├── package.json / package-lock.json / tsconfig.base.json
├── .gitignore / .prettierrc / eslint.config.mjs / .editorconfig / .env / .env.example
├── handoff_v18.md                     ← THIS FILE
│
├── packages/
│   ├── shared-types/                  ✅ COMPLETE
│   │   └── src/
│   │       ├── api.ts, auth.ts, cart.ts ✅ (extended this session — formDisplay), catalog.ts, currency.ts, events.ts, geo.ts
│   │       ├── index.ts               ← barrel (uses export * — no edits needed this session)
│   │       ├── matching.ts, moderation.ts
│   │       ├── notification.ts, payment.ts, platform-config.ts, provider.ts
│   │       ├── queues.ts, quotation.ts, quote-request.ts
│   │       ├── review.ts, subscription.ts
│   ├── shared-config/                 ✅ COMPLETE
│   └── ui-tokens/                     ✅ COMPLETE
│
└── apps/
    ├── api/                           ✅ PHASES 1–13b + Slice B complete
    │   ├── api/index.ts
    │   └── src/
    │       ├── app.ts, index.ts
    │       ├── routes/index.ts        ← MOUNTS ALL ROUTERS (updated: /uploads added)
    │       ├── config/{env,database,redis}.ts
    │       ├── shared/
    │       │   ├── core/{ApiError,ApiResponse,asyncHandler}.ts
    │       │   ├── middleware/{errorHandler,notFound,requestContext,validate,authenticate,authorize,geoContext}.ts
    │       │   ├── moderation/moderate.ts
    │       │   ├── queue/bullmq-producer.ts
    │       │   ├── models/            ← 21 models
    │       │   │   ├── Cart.model.ts   ✅ EXTENDED — formDisplay subdoc + CartItemFormDisplayEntrySubdoc
    │       │   │   ├── City.model.ts   ✅ RECONSTRUCTED — was corrupted, restored from consumers
    │       │   │   └── ...
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── auth, geo, address, catalog, cart, quote-request
    │       │   ├── matching, provider, admin, subscription, quotation
    │       │   ├── payment, review, notification
    │       │   └── upload/            ✅ NEW — upload.service.ts, upload.controller.ts, upload.routes.ts
    │       └── scripts/
    │           ├── seed-{admin,geo,catalog,providers,config}
    │           └── smoke-{credits,quotation,quotation-customer,payment,review,notification}.ts
    │
    ├── worker/                        ✅ PHASE 7 + 8.3 + 11 + 12
    │
    ├── web/                           🔄 PHASE 14 — SLICES 1–6 + A.2 + B complete
    │   ├── .env.local                 ← Web-only env vars (NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:5000/api/v1)
    │   ├── src/
    │   │   ├── proxy.ts               ✅ edge middleware — city resolution + session refresh
    │   │   ├── lib/
    │   │   │   ├── api.ts             ✅ updated — silent 401 refresh via tryRefresh()
    │   │   │   ├── auth.ts            ✅ getCurrentUser (React.cache)
    │   │   │   ├── catalog.ts         ✅ 5 catalog fetchers + extractItems
    │   │   │   ├── session.ts         ✅ cookie contract
    │   │   │   ├── cities.ts          ✅ LAUNCH_CITIES
    │   │   │   ├── city.ts            ✅ getResolvedCity()
    │   │   │   ├── cart.ts            ✅ cart read fetchers (no React.cache, unwrapCart)
    │   │   │   ├── address.ts         ✅ NEW — fetchAddresses() with extractAddresses
    │   │   │   ├── cloudinary.ts      ✅ NEW — uploadToCloudinary()
    │   │   │   └── actions/
    │   │   │       ├── auth.action.ts ✅
    │   │   │       ├── city.action.ts ✅ fixed — redirect('/') for one-step-lag bug
    │   │   │       ├── cart.action.ts ✅ add/update/remove/clear
    │   │   │       ├── address.action.ts ✅ NEW — createAddress, deleteAddress
    │   │   │       └── quote-request.action.ts ✅ NEW — submitQuoteRequest
    │   │   ├── app/
    │   │   │   ├── layout.tsx         ✅ <body suppressHydrationWarning>
    │   │   │   ├── api/uploads/sign/route.ts ✅ NEW — signature proxy Route Handler
    │   │   │   ├── tokens.css, globals.css
    │   │   │   └── (marketing)/
    │   │   │       ├── layout.tsx     ✅ AuthModalProvider + skip link ONLY
    │   │   │       ├── (homepage)/
    │   │   │       │   ├── layout.tsx ✅ force-dynamic added
    │   │   │       │   └── page.tsx
    │   │   │       └── (standard)/
    │   │   │           ├── layout.tsx ✅ force-dynamic + cartCount wired via getCartItemCount
    │   │   │           ├── catalog/page.tsx
    │   │   │           ├── services/[slug]/page.tsx ✅ NEW — service detail
    │   │   │           ├── cart/page.tsx ✅ NEW
    │   │   │           └── cart/submit/page.tsx ✅ NEW
    │   │   ├── components/
    │   │   │   ├── MarketingHeader.tsx        ✅ 'use client' + mobile drawer + getPrimaryAction
    │   │   │   ├── ServiceCard.tsx
    │   │   │   ├── ServiceQuoteForm.tsx       ✅ extended with AttachmentUpload
    │   │   │   ├── brand/Logo.tsx
    │   │   │   ├── cart/                      ✅ NEW FOLDER
    │   │   │   │   ├── CartItemRemoveButton.tsx + .module.css
    │   │   │   │   ├── SubmitQuoteRequest.tsx + .module.css
    │   │   │   │   └── AttachmentUpload.tsx + .module.css
    │   │   │   └── marketing/
    │   │   │       ├── HeroBanner.tsx         ✅ cartCount wired via getCartItemCount
    │   │   │       ├── HeroNav.tsx            ✅ getPrimaryAction
    │   │   │       ├── CityPickerModal.tsx    ✅ NEXT_REDIRECT re-throw in catch
    │   │   │       └── ...
    │   └── public/
    │
    └── mobile/                        ⏳ skeleton — Phase 15
```

**Note on `components/` structure:** the two-convention split persists (`src/components/*` for MarketingHeader, ServiceCard, ServiceQuoteForm vs. `src/components/marketing/*` for most others). Unifying is still a future move-only slice.

---

## 4. PHASE COMPLETION STATUS

### ✅ Phases 0–13b — Complete and verified (unchanged)

- smoke-credits 41/41 · smoke-quotation 31/31 · smoke-quotation-customer 36/36 · smoke-payment 33/33 · smoke-review 65/65 · smoke-notification 58/58

### ✅ Phase 14 — Web Client — all slices through B complete

**Slice 1–4 (previous sessions):** Web foundation, homepage with real data, City picker, auth modals, catalog page + ServiceCard extraction, structural route-group refactor.

**Slice 5 — Service detail page (`/services/[slug]`):**
- Server Component with breadcrumb, hero placeholder, description, related services grid, PartnerCTA
- Delegates the interactive form to `ServiceQuoteForm` Client Component
- Uses `?city=` URL param override + fallback to visitor city
- `notFound()` on null from `fetchServiceBySlug`

**Slice 6 — Cart page (`/cart`):**
- Server Component: groups items by category, renders `CartItemRemoveButton` per row
- `CartItemRemoveButton` Client Component with `useState` pending flag + `router.refresh()` after action
- Empty state (signed out vs. signed in, no items)
- Ad slots + "Other Services" carousel + PartnerCTA

**Cart DTO extension — `formDisplay`:**
- Extended `shared-types/src/cart.ts` with `CartItemFormDisplayEntry` + `formDisplay` field
- Extended `Cart.model.ts` with subdocument schema
- Extended `cart.repository.ts` `AddCartItemPayload` and `UpdateCartItemPatch`
- `cart.service.ts` got `buildFormDisplay`, `extractFormFields`, `unwrapCart` legacy guards
- Cart page renders value chips (e.g., "Regular Cleaning · Studio · Within a week")

**Slice A.2 — Submit Quote Request (`/cart/submit`):**
- Server Component with guards (signed out → `/cart`, empty cart → `/cart`)
- Review section with category groups
- `SubmitQuoteRequest` Client Component — address radio list, inline add-address form, inline delete-with-confirm per row
- `Address` DTO from `geo.ts` (no separate `address.ts` in shared-types)
- After successful submit: success view with `refNumber`, header cart badge drops to 0

**Slice B — Cloudinary Attachments:**
- API side: `upload.service.ts` (SHA-1 signature generation), `upload.controller.ts`, `upload.routes.ts`, `/uploads` mount in aggregator
- Web side: `app/api/uploads/sign/route.ts` (signature proxy), `lib/cloudinary.ts` (upload primitive), `AttachmentUpload.tsx` (Client Component), wiring into `ServiceQuoteForm.tsx`
- Env vars set: `CLOUDINARY_CLOUD_NAME=zdjqufbs`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_UPLOAD_FOLDER=businessplus`
- End-to-end verified: file uploaded, public ID (`businessplus/hejugq5hwk5fwesuh753`) landed in cart item payload

**Session Resilience — middleware + Server Action refresh:**
- `lib/api.ts` `authedApiFetch` gained `tryRefresh()`, `isCookieWritable()`, `authedApiFetchWorker` — 401 interception, refresh, retry once
- `proxy.ts` (edge middleware) gained `shouldAttemptRefresh`, `attemptSessionRefresh`, `getJwtExpiry` — refreshes on document navigation when `bp_access` is missing or within 60s of expiry
- Cookie names duplicated in `proxy.ts` (edge runtime cannot import `next/server` chain)
- **Known gap (one-render lag):** on a page load with an expired token, middleware refreshes and sets new cookies on the response; the Server Component on the SAME request still sees the old cookie and renders signed-out once. Self-corrects on the next navigation.

**City picker one-step-lag fix:**
- `setCity` Server Action now calls `redirect('/')` after writing the cookie — the fresh GET carries the new cookie, middleware resolves the new city
- `CityPickerModal.tsx` catch block re-throws `NEXT_REDIRECT` signals so Next.js can navigate

**`cartCount` wiring (closes §24 #42):**
- Both `(homepage)/layout.tsx` and `(standard)/layout.tsx` call `getCartItemCount()` gated on `user?.role === 'customer'`
- `HeroBanner.tsx` wired the same way

### 🎯 Phase 8.5 — Shared-Matching Extraction (STILL SKIPPED)

4 worker jobs deep-import from `@businessplus/api/src/...`. Phase 8.5 target.

### 🎯 Phase 13c — Admin HTTP surface (NOT STARTED)

### 🎯 Phase 15 — Mobile (NOT STARTED)

### 🎯 `/dashboard` — Customer jobs view (NOT STARTED)

The submit success view links to `/dashboard`, which currently 404s.

---

## 5. ROUTE AGGREGATOR (API)

`apps/api/src/routes/index.ts`:
- Global: `routes.use(optionalAuthenticate)` → `routes.use(geoContext)`
- Mounted: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`, `/provider`, `/admin/matching`, `/quotations`, `/payments`, `/reviews`, **`/uploads`** (new)
- Commented future: `/subscriptions`, `/notifications`, `/admin`

**Rules:** Do NOT re-mount `optionalAuthenticate` or `geoContext` on feature routers. Handlers read `req.geo!`. `authenticate` (strict) per-route. Middleware order: `authenticate → authorize('role') → validateBody/Query/Params → handler`. Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`. Static paths before param.

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. 🌐 public · 🔒 auth · 👤 provider · 🧑 customer · 🛡️ admin

**Auth (Phase 2):** POST `/auth/register` · POST `/auth/login` · POST `/auth/google` · POST `/auth/refresh` · POST `/auth/logout` 🔒 · GET `/auth/me` 🔒 · POST `/auth/forgot-password` · POST `/auth/reset-password` · POST `/auth/change-password` 🔒

**Geo & Address (Phase 3):** GET `/geo/countries` · GET `/geo/cities` · GET `/addresses` 🔒 · POST `/addresses` 🔒 · GET/PATCH/DELETE `/addresses/:id` 🔒

**Catalog (Phase 4):** GET `/catalog/categories` · GET `/catalog/categories/:slug` · GET `/catalog/services?city=` · GET `/catalog/services/:slug` · GET `/catalog/banners/:slot`

**Cart (Phase 5):** GET `/cart` 🔒 · POST `/cart/items` 🔒 · PATCH/DELETE `/cart/items/:itemId` 🔒 · POST `/cart/clear` 🔒

**Quote Requests (Phase 5–6, 7, 11):** POST `/quote-requests` 🔒 · GET `/quote-requests` 🔒 · GET `/quote-requests/:id` 🔒 · POST `/quote-requests/:qrId/items/:itemId/complete` 🔒

**Provider (Phase 8.1, 8.2, 9):** GET/PATCH `/provider/profile` 👤 · GET `/provider/leads` 👤 · GET `/provider/leads/:id` 👤 · POST `/provider/leads/:id/decline` 👤 · POST `/provider/quotations` 👤 · GET `/provider/quotations` 👤 · GET `/provider/quotations/:id` 👤

**Admin (Phase 8.3):** POST `/admin/matching/rerun` 🛡️

**Customer Quotations (Phase 9):** GET `/quote-requests/:qrId/items/:itemId/quotations` 🧑 · POST `/quotations/:id/view` 🧑 · PATCH `/quotations/:id/best-value` 🧑 · POST `/quotations/:id/reject` 🧑 · POST `/quotations/:id/accept` 🧑

**Payments (Phase 10):** POST `/payments/credits/purchase` 👤 · POST `/payments/subscriptions/checkout` 👤 · GET `/payments/orders` 🔒 · GET `/payments/orders/:id` 🔒 · POST `/payments/webhook` 🌐 · GET `/payments/return/:flow/:orderId` 🌐 · GET `/payments/cancel/:flow/:orderId` 🌐

**Reviews (Phase 11):** POST `/reviews` 🧑 · GET `/reviews/me` 🧑 · GET `/reviews?providerId=<id>` 🌐 · GET `/reviews/:id` 🔒 · PATCH `/reviews/:id` 🧑 · DELETE `/reviews/:id` 🧑 · POST `/reviews/:id/reply` 👤 · POST `/reviews/:id/flag` 🔒

**Uploads (Slice B):** POST `/uploads/sign` 🔒 — returns Cloudinary signed upload request

---

## 7. WIRE CONTRACTS (KEY DTOs)

**Envelope:** `{ success: true; data: T; message: string } | { success: false; data: null; message: string; errors?: readonly string[] }`

**Pagination:** `{ items, page, pageSize, totalItems, totalPages, hasNextPage, hasPrevPage }`

**Money:** `{ amountMinor: number; currency: 'AED' | 'USD' | 'NPR' }`

**Catalog:**
- `Category { id, slug, name, description, icon, order, isActive, metaTitle, metaDescription, createdAt, updatedAt }`
- `ServiceCardData { id, name, slug, shortDescription, categoryId, categoryName, categorySlug, cityId, cityName, thumbnailUrl, startingPrice, providerCount }`
- `ServiceWithMeta { service: Service, category: Category, city: City }`
- `Service { … formSchema: FormSchema, mediaPublicIds: readonly string[], … }`
- `FormField` — discriminated union: `select | text | textarea | number | radio | checkbox | date`

**Cart (extended this session):**
- `CartItemFormDisplayEntry { fieldId: string; fieldType: FormField['type']; label: string; valueLabel: string }`
- `CartItemServiceSnapshot { serviceId, serviceName, serviceSlug, categoryId, categoryName, categorySlug, thumbnailPublicId, startingPrice }`
- `CartItem { id, service, formData, formDisplay: readonly CartItemFormDisplayEntry[], attachmentPublicIds, addedAt }`
- `CartGroup { categoryId, categoryName, categorySlug, items }`
- `Cart { id, userId, cityId, groups, totalItemCount, createdAt, updatedAt }`
- `AddToCartInput { serviceId, formData, attachmentPublicIds? }`
- `UpdateCartItemInput { formData?, attachmentPublicIds? }`
- **Known API quirk:** `GET /cart` returns `{ cart: {...} }` inside `data`, one level deeper than the contract declares. Handled by `unwrapCart` in `lib/cart.ts`.

**Address (from `geo.ts`):**
- `Address { id, userId, label, streetAddress, buildingName, aptNo, cityId, geoPoint, geocoded, isDefault, createdAt, updatedAt }`
- `AddressInput { label?, streetAddress, buildingName?, aptNo?, cityId, isDefault? }` — cityId is currently client-supplied; a future geocoding integration will ignore it and derive from the geocode.

**Quote Request:**
- `CreateQuoteRequestInput { addressId: string; customerNote?: string }`
- `CreateQuoteRequestResult { quoteRequestId, refNumber, acceptedItemCount, matchedProviderCount, warnings: readonly QuoteRequestWarning[] }`
- `QuoteRequestWarning { itemId: string | null; serviceName: string | null; code: QuoteRequestWarningCode; message: string }`

**Auth:**
- `UserRole = 'customer' | 'provider' | 'admin'`
- `PublicUser { id, email, name, role, status, avatarUrl, emailVerified, createdAt, updatedAt }`
- `OwnProfile extends PublicUser { linkedProviders, lastLoginAt, hasPassword, hasGoogleLinked }`
- `TokenPair { accessToken, refreshToken, accessTokenExpiresAt, refreshTokenExpiresAt }`
- `AuthResult { user: PublicUser; tokens: TokenPair }`

**Web-side import rule:** ALWAYS use the shared type from `@businessplus/shared-types`. NEVER declare a local interface to shape an API response.

---

## 8. ENVIRONMENT VARIABLES

**Root `.env`** — read by API and Worker.

**`apps/web/.env.local`** — read by Web app.

⚠️ **CRITICAL — monorepo env placement.** Next.js does NOT walk up to the monorepo root. `NEXT_PUBLIC_*` vars for the Web app must be in `apps/web/.env.local`.

**Required (API + Worker):** `NODE_ENV`, `MONGODB_URI`, `MONGODB_DB_NAME`.
**API-only required:** `PORT` (**5000**), `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL`.
**Queue (LIVE):** `WORKER_REDIS_URL`.
**Cloudinary (NEW this session — LIVE):**
```
CLOUDINARY_CLOUD_NAME=zdjqufbs
CLOUDINARY_API_KEY=<15-digit key>
CLOUDINARY_API_SECRET=<secret>
CLOUDINARY_UPLOAD_FOLDER=businessplus
```
All four are `optional` in `env.ts` — the API boots without them; `upload.service.ts` throws `CLOUDINARY_NOT_CONFIGURED` at call time if they're absent.

**SMTP (Phase 12):** `SMTP_HOST` (optional — unset enables console fallback), `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`, `MAIL_FROM`.
**Seed:** `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME`.

**Web (`apps/web/.env.local`):**
```
NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:5000/api/v1
```
**Note the `127.0.0.1` — not `localhost`.** On Windows, `localhost` resolves to `::1` first, but the API's dev server binds only to IPv4. Pinning to the literal IPv4 address removes the resolution race.

**`.gitignore` verified:** `.env`, `.env.local`, `.env.*.local`, `.env.development.local`, `.env.test.local`, `.env.production.local` are all blocked.

---

## 9. TEST DATA & CREDENTIALS

**Accounts:** `admin@businessplus.local` (admin), `customer@test.local` (`password123`), `provider1@test.local` … `provider6@test.local` (`password123`).

**Providers (Dubai only):** provider1 4.8(120) 145 jobs active full · provider2 4.9(400) 450 active full · provider3 0(0) 0 active full · provider4 2.1(40) 42 active full · provider5 3.8(20) 22 paused limited · provider6 4.5(80) 95 suspended inactive.

**Geo:** `AE` (AED), `US` (USD), `NP` (NPR). Cities: Dubai `6aaae34f28f2c7fb254d640f`, Abu Dhabi `6aaae34f28f2c7fb254d6410`, Kathmandu `6aaae34f28f2c7fb254d6411`, NYC.

**Catalog:** `cleaning`, `plumbing`, `maintenance`. Deep Cleaning id `6aaaef3a28f2c7fb254dc26e`. Plumbing Repair id `6aaaef3b28f2c7fb254dc274`.

**PlatformConfig:** singleton `_id: 'singleton'` (`platformMode: 'launch'`, `defaultCitySlug: 'dubai'`, `defaultCurrency: 'AED'`).

**Reference format:** `REF-JB` + 5-digit zero-padded seq (e.g., `REF-JB00013`).

**Cloudinary:** cloud name `zdjqufbs`, folder `businessplus/`. API key created "BusinessPlus API" (Sep 23, 2026).

---

## 10. PHASES 5–13b (DETAILS — UNCHANGED FROM v18)

Refer to v17 for the full §10–20. High-signal points preserved:

- **§11 Moderation:** `ModerationLogResult.result` is NESTED.
- **§12 Matching:** `applyStateTransition` recognizes `metadata.quotationId`; `runMatchingForItem` enqueues `notifications.send_lead_assigned`.
- **§17 Quotation:** `createQuotation` enqueues `send_quotation_submitted` as step 18. `acceptQuotation` enqueues the accept/reject decision pair as step 12.
- **§19 Review:** `createReview` gated on quotation `status === 'accepted'`, item `status === 'completed'` with `completedAt` set. Unique partial index `review_quotation_unique_live`. `AUTO_PUBLISH_ENABLED = true`. `createReview` / `replyToReview` enqueue notifications; `updateReview` / `flagReview` do not.
- **§20 Notification:** Producer/consumer split. Non-fatal posture at every enqueue. Resolvers re-query live entities. SMTP fallback logs to stdout. Six scheduled sweeps on `maintenance` queue.

---

## 11. PHASE 14 SLICES 1–4 (UNCHANGED FROM v17)

Refer to v17 for the full detail. Summary:

- `lib/api.ts`, `lib/session.ts`, `lib/catalog.ts`, `lib/auth.ts`, `lib/cities.ts`, `lib/city.ts` created
- Homepage renders real backend data via `fetchServicesForCity`
- City picker modal with `setCity` Server Action (now fixed — see §16)
- Auth modals with role-aware signup
- Catalog page with URL-as-state filters, `ServiceCard` extracted
- Structural route-group refactor — `<main>` and `<SiteFooter>` moved into `(homepage)` / `(standard)` group layouts
- `MarketingHeader` became a Client Component with a mobile drawer
- Role-adaptive primary action computed by a duplicated `getPrimaryAction()` in `HeroNav` and `MarketingHeader`

---

## 12. PHASE 14 SLICE 5 — SERVICE DETAIL PAGE

`apps/web/src/app/(marketing)/(standard)/services/[slug]/page.tsx` — Server Component.

**Owns:**
- Breadcrumb (All services / {Category})
- H1 with "in {City}" suffix
- Hero placeholder (Cloudinary URL builder deferred — `mediaPublicIds[0]` is a Cloudinary ID, not a URL)
- Description section
- The `<ServiceQuoteForm serviceId={...} fields={...} />` Client Component
- Related services grid (reuses `ServiceCard`)
- PartnerCTA

**Data flow:**
- `params: Promise<{ slug }>` and `searchParams: Promise<{ city? }>` — both awaited via `Promise.all`
- City resolution: `?city=` override falls through to `getResolvedCity()`
- `fetchServiceBySlug(slug, citySlug)` returns `ServiceWithMeta | null` — `notFound()` on null
- Related services filtered in-memory by same category, cap at 5

**Files:**
- `page.tsx` (Server Component)
- `page.module.css`

---

## 13. PHASE 14 SLICE 6 — CART PAGE

`apps/web/src/app/(marketing)/(standard)/cart/page.tsx` — Server Component.

**Owns:**
- Page title "Quote Cart" with blue accent bar
- Empty state (`EmptyCart` — signed out vs. signed in with no items)
- Category groups (`CategoryGroup` — "Category: {Name}" header, item rows)
- Item rows (`ItemRow` — service name as link, `formDisplay` value chips, `<CartItemRemoveButton />`)
- Proceed CTA → `/cart/submit`
- Two ad slots + "Other Services" carousel + PartnerCTA

**Data flow:**
- `fetchCart()` (no `React.cache()`) — returns `Cart | null`, unwraps `{ cart: {...} }` nesting
- Phase 2 fetch of other services only if cart has items

**`CartItemRemoveButton.tsx` Client Component:**
- `useState<boolean>` for `isRemoving`
- Calls `removeCartItem(itemId)` Server Action
- On success, `router.refresh()` forces layout re-render → header badge updates
- Discriminated-union result handling — field errors, general errors

**Files:**
- `page.tsx`, `page.module.css`
- `components/cart/CartItemRemoveButton.tsx` + `.module.css`

---

## 14. PHASE 14 SLICE A.2 — SUBMIT QUOTE REQUEST + INLINE ADDRESS MANAGEMENT

`apps/web/src/app/(marketing)/(standard)/cart/submit/page.tsx` — Server Component.

**Two guards:**
- Signed out (`fetchCart()` returns `null`) → `redirect('/cart')`
- Empty cart → `redirect('/cart')`

**Renders:**
- Title "Submit Quote Request" + subtitle mentioning city
- Review section (category groups, service names as plain text, "Edit cart" link)
- `<SubmitQuoteRequest addresses={...} cartCityId={...} />` Client Component

`apps/web/src/components/cart/SubmitQuoteRequest.tsx` — Client Component.

**Owns:**
- Address radio list (filtered to `cartCityId`)
- Inline "Add a new address" form (reveals on button click, auto-opens when no usable addresses)
- Inline delete-with-confirm per address row
- Note field (max 1000 chars)
- Submit button → `submitQuoteRequest({ addressId, customerNote? })`
- Success view (replaces form inline — `refNumber` + "View my jobs" link to `/dashboard` which 404s)

**Address row structure (critical):**
```jsx
<div className="addressRow">         // card styling lives here
  <label className="addressOption">   // click target for the radio
    <input type="radio" ... />
    <AddressSummary />
  </label>
  <div className="addressActions">    // SIBLING of the label
    <button>×</button>                 // or Cancel/Delete pair
  </div>
</div>
```

The × button MUST be outside the `<label>` — otherwise clicking it would also toggle the radio (browsers forward any click inside a label to the contained input). See Lesson #208.

**Default selection via `useEffect`:** the `useState` initializer only runs on first render. If `addresses` arrives later (session hydration race, or `router.refresh()`), the `useEffect` picks the default. Never clobbers an explicit user selection.

**Auto-reselect after delete:** when the selected address is removed, `setAddressId(null)` clears the selection; the `useEffect` picks the next default.

**Handlers:**
- `handleSubmit` → `submitQuoteRequest` → success view + `router.refresh()`
- `handleAddAddress` → `createAddress` → prepend to local list + select + collapse
- `handleDeleteClick` / `handleCancelDelete` / `handleConfirmDelete` → `deleteAddress` → remove from local list + reselect if needed + `router.refresh()`

**Server Actions (`apps/web/src/lib/actions/`):**
- `address.action.ts` — `createAddress`, `deleteAddress` (both return discriminated unions)
- `quote-request.action.ts` — `submitQuoteRequest` (returns `{ success, quoteRequestId, refNumber, acceptedItemCount, matchedProviderCount, warnings } | failure`)
- Neither action calls `redirect()` — the caller decides navigation

**Files:**
- `cart/submit/page.tsx`, `page.module.css`
- `components/cart/SubmitQuoteRequest.tsx` + `.module.css`
- `lib/actions/address.action.ts`
- `lib/actions/quote-request.action.ts`
- `lib/address.ts`

---

## 15. PHASE 14 SLICE B — CLOUDINARY ATTACHMENTS

**End-to-end flow:**

1. Client picks file → `AttachmentUpload.handleFilesSelected`
2. Pre-filter oversized files against `maxSizeMb` (10 MB default), cap against `maxFiles` (5 default)
3. For each accepted file, call `uploadToCloudinary(file)` from `lib/cloudinary.ts`
4. `uploadToCloudinary` maps MIME → resource type (`image` / `video` / `raw`), then:
   - `POST /api/uploads/sign` (Web-side Route Handler) → proxy to API's `/uploads/sign`
   - API verifies auth, calls `signUpload(resourceType)` → returns `{ cloudName, apiKey, timestamp, signature, folder, uploadUrl, expiresAt }`
   - Client POSTs file + `api_key`, `timestamp`, `signature`, `folder` to `uploadUrl` (Cloudinary CDN)
   - Cloudinary returns `{ public_id, secure_url, ... }`
5. `uploadToCloudinary` returns `{ success: true, publicId, secureUrl, resourceType }`
6. `AttachmentUpload` prepends public ID to its local previews, calls `onChange([...])`
7. Parent `ServiceQuoteForm` stores `attachmentPublicIds` in `useState`
8. On form submit, passes `attachmentPublicIds` to `addToCart(serviceId, formData, attachmentPublicIds)`
9. `addToCart` → `POST /cart/items` with `{ serviceId, formData, attachmentPublicIds }`

**API side:**
- `apps/api/src/modules/upload/upload.service.ts` — `signUpload(resourceType)`, `computeSignature(params, apiSecret)`, `SIGNATURE_TTL_SECONDS = 600`, `ALLOWED_RESOURCE_TYPES = ['image','video','raw']`
- `apps/api/src/modules/upload/upload.controller.ts` — `signUploadHandler`, `signUploadSchema` (Zod enum validation)
- `apps/api/src/modules/upload/upload.routes.ts` — `POST /sign` behind `authenticate` + `validateBody`
- `apps/api/src/routes/index.ts` — `routes.use('/uploads', uploadRouter)`

**Web side:**
- `apps/web/src/app/api/uploads/sign/route.ts` — signature proxy Route Handler; uses `authedApiFetch` (Route Handlers can write cookies, so `tryRefresh` works)
- `apps/web/src/lib/cloudinary.ts` — `uploadToCloudinary(file)`, `resourceTypeFor(file)`, `requestSignature(resourceType)`. Never throws — returns discriminated union
- `apps/web/src/components/cart/AttachmentUpload.tsx` — Client Component. Hidden `<input type="file">` triggered by a styled `<label htmlFor>`. Parallel uploads, batched `onChange`. In-flight + preview lists + dismissible errors
- `apps/web/src/components/ServiceQuoteForm.tsx` — hosts `attachmentPublicIds` state, renders `<AttachmentUpload value onChange />` between form fields and submit button, passes `attachmentPublicIds` to `addToCart`

**Cloudinary signature algorithm:**
1. Sort parameter keys alphabetically
2. Concatenate as `key1=value1&key2=value2&...`
3. Append API secret
4. SHA-1 hash, hex-encode

Only `folder` and `timestamp` are signed. The `file`, `api_key`, `cloud_name`, and `resource_type` are excluded — that's what allows one signature to be valid for any file and any resource type URL.

**Verified in session:** file uploaded to Cloudinary, public ID `businessplus/hejugq5hwk5fwesuh753` landed in the `addToCart` payload.

**NOT implemented (flagged for a future slice):** orphan cleanup. Removing an attachment from a cart item does not delete the Cloudinary asset.

---

## 16. SESSION RESILIENCE — MIDDLEWARE + SERVER ACTION REFRESH

Access tokens expire after 15 minutes. Before this session, a customer mid-form would hit "Authentication required" on submit.

**Two refresh paths now exist:**

**Path 1 — Server Actions & Route Handlers (`lib/api.ts`):**

`authedApiFetch` gained `authedApiFetchWorker` — a recursive worker with a retry guard. On a 401 with a token present:
1. `isCookieWritable()` — probe with a session-scoped cookie set (`maxAge: 0`). Throws in a Server Component, returns `false`
2. If writable, read `bp_refresh` cookie
3. `POST /auth/refresh` via raw `apiFetch` (no recursion)
4. On success, `setSessionCookies({ accessToken, refreshToken })` — persists the rotated pair
5. Retry the original request once with the new access token

**Path 2 — Edge Middleware (`proxy.ts`):**

Runs on every document navigation BEFORE the render pipeline.
- `shouldAttemptRefresh(request)` — skips `/api/v1/auth/*`, skips prefetch/RSC requests, requires `bp_refresh` present, triggers if `bp_access` is missing OR `exp` is within 60s of now
- `attemptSessionRefresh(refreshToken)` — POSTs `/auth/refresh`, parses envelope, returns `{ accessToken, refreshToken } | null`
- `getJwtExpiry(token)` — decodes JWT without verifying signature (base64url → standard base64 → `atob` → JSON.parse)
- On success, `response.cookies.set(...)` writes the new pair
- **Fail-open:** any error is swallowed, request proceeds unchanged

**Known gap — one-render lag:**

On a page load with an expired `bp_access`:
1. Middleware refreshes, writes new cookies to the response
2. Render pipeline starts on the SAME request — Server Components still read the original (expired) cookie
3. `authedApiFetch` sends the stale token → API returns 401 → the layout renders signed-out for this render
4. Browser applies the middleware's `Set-Cookie`
5. Next navigation: fresh cookie → signed-in

**Fix planned (deferred):** middleware sets `x-fresh-access-token` on the request headers it forwards, and `api.ts` reads that header before falling back to the cookie. ~30 lines across 2 files.

**Circular import — safe because:**
- `./session` imports `ACCESS_TOKEN_COOKIE` from `./api`
- `./api` imports `setSessionCookies`, `clearSessionCookies`, `REFRESH_TOKEN_COOKIE` from `./session`
- Every cross-file reference is inside a function body — never at module top level. Live bindings resolve at call time

**Rule to preserve:** never hoist a cross-file reference to module scope. Keep references inside functions.

**Cookie names duplicated in `proxy.ts`** (edge runtime cannot import `lib/session.ts` — that file pulls in `next/headers`):
- `ACCESS_TOKEN_COOKIE = 'bp_access'`
- `REFRESH_TOKEN_COOKIE = 'bp_refresh'`
- `ACCESS_TOKEN_MAX_AGE_SECONDS = 15 * 60`
- `REFRESH_TOKEN_MAX_AGE_SECONDS = 30 * 24 * 60 * 60`

Sync guard: comments on each constant.

---

## 17. CART DTO EXTENSION — `formDisplay`

**Why:** the cart page renders each item as a compact row with (label, value-label) chips. Those labels come from joining the service's `formSchema` fields with the customer's `formData` answers. Doing that join at read time means N+1 lookups and stale data.

**Solution:** `formDisplay` is a presentation-ready projection computed once at add-to-cart time and stored on the cart item.

**Type:**
```ts
interface CartItemFormDisplayEntry {
  readonly fieldId: string;
  readonly fieldType: FormField['type'];
  readonly label: string;
  readonly valueLabel: string;
}
```

Lives on `CartItem`, NOT on `CartItemServiceSnapshot` — two items for the same service can have different `formData`.

**Storage:** `CartItemSubdoc.formDisplay: CartItemFormDisplayEntrySubdoc[]` — a typed subdocument array with a runtime enum for `fieldType`.

**Builder:** `buildFormDisplay(fields, formData)` in `cart.service.ts`. Walks `fields` in order; for select/radio/checkbox fields, resolves values to option labels (multi-select joined with `', '`); for text/textarea/number/date, uses the trimmed string. Blank answers are omitted.

**Legacy items:** items created before this field existed have `undefined` in MongoDB. The read mappers (`toWireFormDisplay`, `toWireCartItem`) guard with `Array.isArray` and return `[]`. The cart page renders those rows with name + Remove only — no chips.

**Nested API payload:** `GET /cart` wraps the Cart in `{ cart: {...} }` inside `data`. `lib/cart.ts` has `unwrapCart(payload)` that tries `{ cart }` first, then falls through to the direct shape.

**Migration path (deferred):** the API's cart controller should eventually return the flat `Cart` at the top level, matching shared-types. `unwrapCart` already handles both shapes, so this is a client-transparent change.

---

## 18. KNOWN ISSUES / OPEN ITEMS

### Closed this session

- ~~Web app has no API client~~ → `lib/api.ts`
- ~~Homepage renders mock data~~ → closed
- ~~Auth modals do not exist~~ → closed
- ~~Sign In / Register navigate to 404s~~ → closed
- ~~Cookies set to `"undefined"`~~ → closed
- ~~`/catalog` 404s from search form~~ → closed
- ~~Header missing on `/catalog`~~ → closed
- ~~Header renders inside `<main>`~~ → closed
- ~~Role-adaptive nav (was §24 #27)~~ → **CLOSED**
- ~~Mobile drawer in MarketingHeader missing~~ → closed
- ~~`/services/[slug]` service detail page does not exist~~ → **CLOSED** (Slice 5)
- ~~`/cart` page does not exist~~ → **CLOSED** (Slice 6)
- ~~`cartCount` hardcoded `0` in both layouts~~ → **CLOSED** (§24 #42)
- ~~Add-to-cart entry point does not exist~~ → **CLOSED** (Slice 5 + `ServiceQuoteForm`)
- ~~City picker one-step lag~~ → **CLOSED** (`redirect('/')` + `NEXT_REDIRECT` re-throw)
- ~~Cart header badge stays at 0 after add~~ → **CLOSED** (nested `cart` unwrap + `React.cache()` removal + `force-dynamic` on both layouts + `router.refresh()` + `useState` pending flag)
- ~~Cart page cannot render formDisplay chips~~ → **CLOSED** (cart DTO extension shipped)
- ~~Attachments do not work~~ → **CLOSED** (Slice B shipped)
- ~~Addresses cannot be added or deleted on submit page~~ → **CLOSED** (Slice A.2 shipped)
- ~~"Authentication required" mid-form~~ → **CLOSED** (Session Resilience)

### NEW — deferred this session

**50. Session Resilience one-render gap.** Server Components on the same request as a middleware-initiated refresh still see the old cookie. Fix: middleware sets `x-fresh-access-token` request header; `api.ts` reads it before falling back to the cookie. ~30 lines across 2 files. Medium priority — the app self-corrects on the next navigation, but the customer sees a brief signed-out state.

**51. Orphan Cloudinary assets.** Removing an attachment from a cart item does not delete the file from Cloudinary. A periodic sweep job (Phase 12's maintenance worker) could delete assets with no reference — needs a mapping from `public_id` → referencing cart items. Not urgent; storage is cheap.

**52. `/dashboard` does not exist.** The submit success view links to it. 404s.

**53. `/account/addresses` does not exist.** The submit page's empty-state link targets it. 404s. Address management now lives on the submit page (inline add/delete), so this is a lower-priority page.

**54. Address geocoding not wired.** `AddressInput.cityId` is client-supplied today. The API accepts it as a hint. When geocoding lands (Google Places / Mapbox / similar), the API should derive `cityId` and `geoPoint` from the address string and ignore the client value. The `geocoded: boolean` flag exists but is always `false` today. Matching does not consult it.

**55. Parse corruption from non-ASCII in JSDoc headers.** Box-drawing characters (`═`, `─`, `║`) and the sequence `*/` inside comments both cause parse failures when files pass through certain Windows clipboard pipelines. See Lessons #196 and #197. **Every header comment must be ASCII-only** and must not contain `*/` in any form (including `app/api/*/route.ts` — use `app/api/<segment>/route.ts`).

**56. Debug artifacts at repo root are now in git history.** `deepseek_markdown_v5.md` through `v9.md`, `login*.json`, `qr-*.json`, `me-response.json`, `register.json`, `reuse*.json`, `services.json`, `tsconfig.base.json` (this one is legit), etc. Should be either committed intentionally (with `.gitignore` rules added) or removed in a cleanup pass. Some contain historical JWTs — rotate any credentials that leaked.

**57. Provider lead count hardcoded `0` in `getPrimaryAction()`.** Closes when `/provider/leads` page ships.

**58. `/faq`, `/blog` pages do not exist.** Header nav links → 404.

**59. `/cart/submit` date toggle deferred.** Slice A.2 shipped without it. Adding preferred-date capture requires:
- Extend `CreateQuoteRequestInput` with `preferredDate?: string`
- Extend API `QuoteRequest` model + service
- Extend `QuoteRequest` in shared-types
- Add the toggle UI in `SubmitQuoteRequest`

**60. Cart page's `page.module.css` orphaned classes.** `services/[slug]/page.module.css` has `.formCard`, `.formGrid`, `.field`, `.fieldLabel`, `.control`, `.optionGroup`, `.option`, `.submitBtn` that are no longer referenced after `ServiceQuoteForm` extraction. Safe to prune.

### Inherited from earlier phases (unchanged)

6. `Review.providerId` declared `ref: 'ProviderProfile'` (should be `'User'`). Metadata-only.
7. `AUTO_PUBLISH_ENABLED` module constant — Phase 13c moves to `PlatformConfig`.
8. Diagnostic block still in `smoke-review.ts` — removable.
9. Direct `User` model imports in `review.service.ts` and `notification.service.ts` — promotion candidates.
10. `UPSTASH_REDIS_URL` (HTTP cache) placeholder — currently disabled in `.env`. Needs `AbortController` with ~500ms budget in `apps/api/src/modules/geo/geo.service.ts`.
11. Cloudinary URL builder for reading — `avatarPublicId` / `mediaPublicIds` on services still store IDs, not URLs. `upload.service.ts` handles uploads; the read-side URL builder is still pending.
13. Cart item `formData` not moderated.
14. OCR scan not integrated.
15. `'flagged'` ModerationAction reserved, never emitted.
16. Atlas M0 `_id_` index corruption — occurred once.
17. Access token TTL 15 min.
18. `tierAtAssignment` typed `string`.
19. `TerminalLeadState` duplicated in 3 places.
20. **Worker deep-imports from `@businessplus/api/src/...`** — 4 jobs. Phase 8.5 target.
21. `matching.distribute_lead` returns `matchedProviderCount: 0`.
22. No external endpoints for Phase 8.4 subscription.
23. `ProviderProfile.tier` sync from `Subscription.tier` not wired.
24. `EADDRINUSE` on repeated API restart — see §22.
25. `consumeResponseForQuotation` uses `mongoose.connection.startSession()` directly.
26. No integration test for the transactional debit-then-ledger beyond `smoke-credits.ts`.

---

## 19. NEXT IMMEDIATE STEPS

### Highest priority — `/dashboard` (customer jobs view)

**Why:** the submit success view already links there. Every quote request submitted produces a link that 404s.

**Files expected:**
- `apps/web/src/app/(marketing)/(standard)/dashboard/page.tsx` — Server Component
- `apps/web/src/app/(marketing)/(standard)/dashboard/page.module.css`
- `apps/web/src/lib/quote-request.ts` — read fetchers for `/quote-requests` and `/quote-requests/:id`
- Maybe `apps/web/src/components/dashboard/QuoteRequestRow.tsx` if reusable

**Auth gate:** uses `requireSession()` from `lib/session.ts` — the first real consumer of that helper.

**Data source:** `GET /quote-requests?status=&page=&pageSize=` 🔒 returns a list of `QuoteRequestSummary` (see §7). The DTO is `{ id, refNumber, status, title, itemCount, totalQuotationCount, budgetHint, urgencyHint, createdAt, updatedAt }`.

### Then — orphan Cloudinary cleanup job

Extends the Phase 12 `maintenance` worker. Sweeps Cloudinary assets not referenced by any cart item's `attachmentPublicIds`.

### Then — Session Resilience one-render gap fix

Middleware sets `x-fresh-access-token` request header; `api.ts` reads it first.

### Deferred hardening queue (pre-launch)

- **API geo cache `AbortController`** (see §18 #10) — one file, ~10 lines
- **Phase 8.5 Worker extraction** — one focused session
- **Provider onboarding page** `/become-a-provider`
- **Google OAuth** — disabled placeholder in `AuthModal`

### Deliberately deferred

- Phase 13c (Admin console)
- Phase 15 (Mobile)
- Address geocoding
- Date-preference toggle on submit
- `/account/addresses` management page

---

## 20. CODEBASE RULES (HARD CONSTRAINTS — CRITICAL UPDATES)

### AI Execution Rules

- **ONE FILE PER TURN** — exception: coupled files (flagged).
- **FULL-FILE OUTPUTS ONLY.**
- **FOLDER / FILE / FULL PATH header** — 🆕 NEW or 🔁 EXISTING prefix.
- **VERIFY EVERY STEP** with typecheck.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't exist.
- **NO ESSAYS.** Short design notes only.
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Single fenced `markdown` block, **4-backtick outer fence**, fence closed, nothing else in the message.

### TypeScript Rules

- `strict: true`, all flags. `noUnusedLocals` and `noUnusedParameters` on.
- Underscore prefix honored ONLY on parameters.
- String literal unions over `enum`. `import type` for type-only. `readonly` on every field. Discriminated unions. Never `any`.
- **`import type` vs value import discipline:** `Types.ObjectId` as TYPE → `import type`. `new Types.ObjectId()` as VALUE → `import { Types }`.

### JSDoc Comment Rules — CRITICAL (NEW)

**Never write `*/` inside a `/* ... */` comment — even as part of a longer string.**

The sequence `*/` closes the comment. Everything after it becomes code. This caused three parse failures this session:
- `app/api/*/route.ts` → `*/` closes the comment, everything after parses as code
- Fix: use `app/api/<segment>/route.ts` instead

**Never use non-ASCII box-drawing or punctuation in file headers.**

Characters like `═`, `─`, `║`, `—`, `…`, `'`, `"` can be mangled by clipboard transfer on Windows — sometimes partially. When the opening survives and the closing character gets converted to a smart quote, you get a parse error with a confusing line number.

**Every header comment must be pure ASCII** (characters 32–126 plus `\n` and tab). Use:
- `--` instead of `—`
- `...` instead of `…`
- `'` and `"` (straight quotes) instead of `'` and `"`
- `-` and `|` instead of box-drawing characters

### Server Action Rules ('use server' files)

- **ONLY async functions may be exported.** Constants, types, sync functions must be module-private.
- Cookie writes via `cookies()` — Server Actions and Route Handlers only, NOT Server Components.
- Server Actions must call `revalidatePath('/', 'layout')` — the caller must also `router.refresh()` on success.

### Route Handler Rules ('app/api/**/route.ts')

- Route Handlers are the boundary for Client Components that need authenticated API access.
- Use `authedApiFetch` (not `apiFetch`) — Route Handlers are a cookie-writable context, so 401 refresh works.

### Architecture Rules

- Source-first monorepo. Money always integer minor + ISO code. `cityId` scoping — no `tenantId`.
- Cross-cutting middleware mounted ONCE at `/api/v1`.
- Static paths BEFORE param paths.
- Mongoose `autoIndex: false`.
- `sparse: true` NEVER on fields with defaults — use `partialFilterExpression`.
- Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`.
- Ownership violations yield 404, not 403.
- **Never declare a local interface to shape an API response.** Use `@businessplus/shared-types`.

### Response Envelope Rules

- All success via `sendSuccess` / `sendCreated` / `sendEmpty` / `sendPaginated`.
- **204 No Content is NOT USED.** "Success but no resource" → 200 with `data: {}`.
- Handlers behind `authenticate` open with `const user = requireAuth(req);` — never `req.user!`.

### Naming

Files `kebab-case.ts`, `PascalCase.model.ts`. Types `PascalCase`. Functions `camelCase`. Constants `SCREAMING_SNAKE_CASE`. Union members `snake_case` literals.

### Style

2-space indent, single quotes, trailing commas, 100-char width, LF, semicolons. Braces on every `if`/`for`/`while`. No `console.log` in app code (except documented error paths).

### Web-specific rules

- **Route groups `(name)` do not appear in URLs.**
- **Recalculate relative import depth on every file move.**
- **Server Component default; Client Component opt-in** with `'use client'`. Client Components cannot read `next/headers`.
- **Always declare `border` explicitly on `<button>` elements.**
- **Two-variant buttons: shared base class + modifier.**
- **`<Logo />` color overrides go on ancestors via `--logo-primary` / `--logo-ink`.**
- **`<body suppressHydrationWarning>`** on the root layout.
- **Do NOT use `redirect()` from a Server Action if the caller wraps the call in try/catch** — unless the catch re-throws `NEXT_REDIRECT` signals.
- **Layouts that read per-request state need `export const dynamic = 'force-dynamic'`.** Both route groups need it independently.
- **No `React.cache()` on user-scoped data that changes mid-session.** Use raw async functions.
- **Use `useState<boolean>` for pending flags in forms**, not `useTransition` (Next.js 16 doesn't reliably settle).
- **`<button>` inside `<label>` toggles the label's input.** Buttons that aren't meant to trigger the label must be siblings, not children.

---

## 21. CRITICAL LESSONS FROM PHASES 1–14

Phases 1–12: lessons 1–121 (in v15.1 §25).

Phase 13a + 13b: 122–128.

Phase 14 Slices 1–4: 129–195.

**Phase 14 Slices 5, 6, A.2, B + Session Resilience + City Model Recovery — this session (new):**

**196. JSDoc comments must never contain `*/` — even as a substring.** The compiler closes the comment at `*/` and treats everything after it as code. A comment containing `app/api/*/route.ts` breaks the file — the `*/` in the glob closes the block. Use `app/api/<segment>/route.ts`. This caused three separate parse failures this session.

**197. Non-ASCII box-drawing and punctuation characters break on Windows clipboard transfer.** Characters like `═`, `─`, `║`, `—`, `…`, `'`, `"` sometimes get partially converted — one instance of a character survives as-is, another becomes a smart quote or a different byte. When the mangled character lands inside a JSDoc block or a template literal, the file fails to parse with a line number that points at innocuous code. Fix: every file header is pure ASCII. Use `--` for `—`, `...` for `…`, `'`/`"` for curly quotes, `-`/`|` for box-drawing.

**198. The parse-corruption failure mode is "Unterminated template literal" or "Unterminated regular expression literal" followed by 40+ cascading errors.** The line number points at a comment, not at the actual problem. The problem is that an earlier ASCII character got mangled into a backtick or `/` at the point of paste. Delete the file, retype the header as plain ASCII, re-paste.

**199. `React.cache()` on user-scoped data that changes mid-session leaks stale values across `router.refresh()` in Next.js 16.** Wrapping `fetchCart` and `getCartItemCount` in `cache()` caused the header cart badge to stay at 0 after a successful add — the memo survived across what should have been a fresh render tree. Removing the memo fixed it. Rule: `cache()` is for stable-per-request data (catalog reads, city resolution). User data that mutates mid-session must be re-read on every render.

**200. `export const dynamic = 'force-dynamic'` is required on layouts that read per-request state.** Reading `headers()` or `cookies()` alone does not opt out of the router-level RSC payload cache. Empirically in Next.js 16, the layout's RSC render cache survives `router.refresh()` — the layout renders once (with pre-mutation state) and never re-executes. Symptom: the page content updates but the header stays stale. Fix: `force-dynamic` on the layout module.

**201. Each route group needs its own `force-dynamic`.** `(homepage)/layout.tsx` and `(standard)/layout.tsx` are siblings — one does not cascade to the other. Both need the directive independently.

**202. The API's `GET /cart` response wraps the Cart in `{ cart: {...} }` inside `data`, one level deeper than shared-types declares.** `apiFetch<Cart>` unwraps the outer envelope but not the wrapper — reading `data.totalItemCount` returns `undefined` and `?? 0` silently coerces to 0. Same class of bug as the Phase 14 Slice 1 nested response. Fix: `unwrapCart(payload)` in `lib/cart.ts` tries `{ cart }` first, falls through to the direct shape, warns if unrecognized.

**203. Next.js 16 Server Actions that call `revalidatePath('/', 'layout')` do not automatically push the new payload to the client.** The invalidation marks the server cache stale but nothing re-fetches the RSC payload. The client must call `router.refresh()` after the action resolves.

**204. `useTransition`'s `isPending` does not reliably settle when a Server Action calls `revalidatePath('/', 'layout')`.** The flag stays `true` after the action resolves and the button sticks on "Adding…" indefinitely. Fix: replace `useTransition` with a plain `useState<boolean>` toggled in a `try/finally` block. Cost: lose React's automatic Suspense-fallback suppression (no Suspense boundary exists above the form today, so theoretical). Benefit: button reliably un-sticks.

**205. `redirect()` from a Server Action throws a `NEXT_REDIRECT` error that Next.js intercepts at the RSC boundary — but only if the caller doesn't swallow it.** If the caller wraps `await setCity(slug)` in a `try/catch`, the caught error is the special `NEXT_REDIRECT` signal, the modal renders its `err.message` (which is literally `"NEXT_REDIRECT"`), and the page never navigates. Fix: in the catch block, check `err.digest.startsWith('NEXT_REDIRECT')` (or `'NEXT_NOT_FOUND'`) and re-throw. See `CityPickerModal.tsx` `isRedirectError`.

**206. Edge middleware cannot import from `lib/session.ts` or `lib/api.ts`** — those pull in `next/headers`, which is not available in the edge runtime. Cookie names and lifetime constants must be duplicated in `proxy.ts` with a sync-guard comment on each.

**207. Middleware refresh + same-request Server Component render = one-render lag.** The middleware sets the new cookies on the RESPONSE object. The render pipeline on the SAME request still reads the ORIGINAL request's cookies. Result: page loads with a fresh cookie on the browser but the Server Components still hit the API with the old token → 401 → render signed-out once. Self-corrects on the next navigation. Fix (deferred): middleware sets `x-fresh-access-token` request header, `api.ts` reads it first.

**208. `<button>` inside `<label>` toggles the label's contained input.** Browsers forward ANY click inside a `<label>` to its associated input. A delete × button inside an address row's `<label>` would trigger radio selection on every delete click. Fix: restructure so the button is a SIBLING of the label, not a child.

**209. CSS `:has()` styles a parent based on a child's state.** `.addressRow:has(.radio:checked)` highlights the outer row when the inner radio is checked — no JS class, no ref, no "input + sibling label" pattern. Supported in every target browser (Chrome 105+, Safari 15.4+, Firefox 121+).

**210. `useState(defaultValue)` captures the initializer only on the FIRST render.** If a prop arrives late (async fetch resolves after mount, session hydration race, or `router.refresh()` re-renders with new props), the state stays at its initial value.

**211. `useEffect` with a null-guard is the correct pattern for "state derived from props that may arrive late."** Runs on every change to the guard variables; no-ops once the state has been set. Never clobbers an explicit user choice.

**212. A file input's value must be reset after each selection** — `event.target.value = ''` after reading `event.target.files`. Without this, selecting the same file twice in a row doesn't fire `change` the second time.

**213. The native file input is best-hidden and triggered via `<label htmlFor>`.** A styled `<label>` looks like a button, focuses like a label, and opens the OS file picker on click — no JavaScript required. The hidden `<input>` uses the `position: absolute; clip: rect(0,0,0,0)` pattern (the modern replacement for `visibility: hidden`, which strips the input from the accessibility tree).

**214. `useId()` generates a unique id per component instance.** Required when the same form component could appear multiple times on one page (e.g., two AttachmentUpload instances), each needing its own `<label htmlFor>` → `<input id>` pairing.

**215. Discriminated-union return types — not thrown errors — are the codebase-wide convention at the boundary between a helper and its caller.** Every `lib/actions/*.action.ts`, every `lib/*.ts` fetcher, and every `uploadToCloudinary` returns `{ success: true, ... } | { success: false, code, message }`. Consistency reduces cognitive load. Never throw across the boundary unless the caller explicitly opts in.

**216. Unix seconds for signatures: `Math.floor(Date.now() / 1000)`.** Cloudinary accepts signatures up to ~1 hour old. Use 10 minutes for tighter security — the gap between signature issuance and client upload is normally < 30 seconds.

**217. Cloudinary's SHA-1 signature: sort keys, join `key=value` with `&`, append API secret, SHA-1, hex-encode.** Only sign params the client sends that aren't `file`, `cloud_name`, `api_key`, or `resource_type`. Only `folder` and `timestamp` in our case. Excluding the others is what makes one signature valid for any file and any resource-type URL.

**218. Server Component `cookies().set()` throws in Next.js 16.** `authedApiFetch`'s 401 → refresh → retry cycle works in Server Actions and Route Handlers (both cookie-writable) but NOT in Server Component renders. The refresh path probes with `isCookieWritable()` and bails if it's not writable — better to skip refresh than to brick a session with reuse-detection on a token we couldn't persist. Middleware is the correct long-term place for Server Component refresh.

**219. Verify `.env` files are gitignored BEFORE pasting secrets into them.** Quick check: `Select-String -Path '.gitignore' -Pattern '\.env'`. If nothing matches, add the rule and commit it — otherwise the next `git add .` puts the secret in git history forever. Rotating leaked credentials is a bigger cleanup than the 10 seconds of the check.

**220. When a file has a persistent parse error after multiple pastes, delete the file and create it fresh.** A corrupted editor buffer can persist if you only overwrite in place. Right-click the file in the explorer, Delete, then create a new one with the same path and paste the fresh content.

**221. Address row structure: card styling on the outer wrapper, click target on the inner label, actions as a sibling.** `addressRow` (grid, card styling, checked highlight) → `addressOption` (label with radio + summary) + `addressActions` (delete/confirm buttons). The label wraps the radio for free click behavior; the buttons stay outside so they don't inherit the label's input-forwarding.

**222. `revalidatePath('/', 'layout')` re-runs middleware on the next request.** This is what makes the city-change Server Action work end-to-end: the cookie write fires the middleware on the next render, which re-resolves the city and re-attaches the `x-resolved-city-*` headers. This has been documented since v17, but the current session's `redirect('/')` fix depends on it.

**223. `Array.isArray` guards on read mappers prevent crashes on legacy documents.** Mongoose's `default: []` applies only to subdocuments created via the schema — it does NOT retroactively populate documents already in MongoDB. `CartItemSubdoc.formDisplay` is declared non-optional at the type level but is `undefined` at runtime for items created before the field existed. Every read mapper (`toWireFormDisplay`, `toWireCartItem` for `attachmentPublicIds`) treats the storage shape as a contract that may be violated. `.map()` on `undefined` throws, the error handler masks it as a 500, and every cart read fails until the item is edited.

**224. When pasting a token into a chat, that token is now public.** JWTs, API keys, and refresh tokens should never be pasted into any chat. If you need to share them for debugging, note that they must be rotated after. In this session a `bp_access` cookie value was pasted in a screenshot — dev-only token with 15-minute TTL, but the habit matters.

**225. Delete files in VS Code before re-pasting to clear corrupted editor state.** If you paste the same content twice and the parse error persists, the file on disk may not match what you see in the editor. Right-click → Delete → create new → paste. This is faster than trying to debug the parse error from its line number, which often points at innocuous code.

**226. `AddressInput.cityId` is a temporary hint, not a contract.** The shared-types comment says geocoding is server-side, but the API accepts client-supplied `cityId` today (matching `AddressInput`'s current shape). When geocoding lands, the API should ignore the client value and derive `cityId` + `geoPoint` from the address string. The `geocoded: boolean` flag on `Address` records whether that fallback happened. Matching currently does not consult `geocoded`.

**227. The `*/` corruption class is now documented in the codebase rules (§20 JSDoc Comment Rules).** Every new file must respect it. Reviewers should grep for `*/` in the middle of comments — a file that survives typecheck can still fail on the next paste.

---

## 22. DEVELOPMENT WORKFLOW (PowerShell Recipes)

**Port cleanup (used repeatedly this session):**

```powershell
foreach ($port in 3000, 5000) {
  Get-NetTCPConnection -LocalPort $port -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique |
    ForEach-Object {
      Write-Host "Killing PID $_ on port $port"
      Stop-Process -Id $_ -Force
    }
}
```

The `Cannot stop process "Idle (0)" because of the following error: Access is denied` message is harmless — it's a spurious Windows row. The real process gets killed.

**Clear Turbopack cache (used when CSS module changes don't propagate):**

```powershell
Remove-Item -Recurse -Force 'apps/web/.next' -ErrorAction SilentlyContinue
```

**Verify a port is clear:**

```powershell
Test-NetConnection -ComputerName localhost -Port 5000 | Select-Object TcpTestSucceeded
```

**Verify `.env` is gitignored before pasting secrets:**

```powershell
Select-String -Path '.gitignore' -Pattern '\.env'
```

**Find a file anywhere under `src/` (case-insensitive on Windows):**

```powershell
Get-ChildItem -Path 'apps/web/src' -Recurse -Filter 'ServiceCard*' | Select-Object FullName
```

**Grep for a symbol in a specific file:**

```powershell
Select-String -Path 'apps/api/src/routes/index.ts' -Pattern "uploadRouter"
```

**Check the API is listening:**

```powershell
curl.exe -w "`nHTTP %{http_code} in %{time_total}s`n" "http://127.0.0.1:5000/api/v1/geo/countries"
```

**Never run anything else in the API's terminal.** When `tsx watch` is running, the prompt should NOT return. Its return means the process died.

**Smoke test ordering matters.** `smoke-review.ts` clears all reviews for `provider1@test.local` at setup; `smoke-notification.ts` creates fixtures for the same provider. Run sequentially.

**Three-terminal rule (enforced this session):**
- Terminal 1: API (`npm run dev --workspace=@businessplus/api`) — never type anything else here
- Terminal 2: Web (`npm run dev --workspace=@businessplus/web`) — never type anything else here
- Terminal 3 (scratch): curl, typecheck, git commands, port-kill scripts

**Port-kill rule:** the port-5000 kill loop should NEVER be run while the API is healthy. It's a recovery command, not cleanup. The port-3000 kill loop is fine to run as a regular step before restarting the Web server (needed for env changes, `.next` clear, CSS module cache issues).

---

## 23. LOCKED ARCHITECTURAL DECISIONS

1–126 (unchanged from v15.1 §27).

Phase 14 Slices 1–4 decisions (127–142).

**Phase 14 Slices 5, 6, A.2, B + this session (new):**

**155. Cart items carry a frozen `formDisplay` projection, not a live schema lookup.** The labels the customer sees are resolved once at add-to-cart time from `(live FormSchema, submitted formData)` and stored on the item. Read-time resolution would mean N+1 lookups and cache coupling to `catalog:service:<slug>` tags.

**156. `formDisplay` lives on `CartItem`, not on `CartItemServiceSnapshot`.** Two items for the same service can have different `formData`, so their display projections differ.

**157. Read mappers treat the storage shape as a contract that may be violated.** `Array.isArray` guards on `formDisplay` and `attachmentPublicIds` prevent crashes on legacy documents. This replaces the alternative (a one-time backfill migration) because there is no production data to migrate yet.

**158. `GET /cart` returns `{ cart: {...} }` inside `data`.** Client-side `unwrapCart` handles both shapes. The API controller should eventually return the flat Cart to match shared-types — this is deferred.

**159. Server Actions are the API for authenticated writes; Route Handlers are for external clients AND for Client Components that need authenticated API access.** `app/api/uploads/sign/route.ts` is the first Route Handler in the Web app — it exists because the Client Component cannot read the httpOnly cookie. Future Client-Component-initiated authenticated calls follow the same pattern.

**160. Cloudinary uploads are signed, not proxied.** The API signs; the client uploads directly to Cloudinary's CDN. Vercel's 4.5 MB body cap and 10s execution cap make proxied uploads infeasible.

**161. Signature TTL is 10 minutes (Cloudinary allows ~1 hour).** Tighter window reduces the leak window if a signature is captured. The cost of a rejected signature is one round-trip; the cost of a leaked one is 10 minutes of abuse.

**162. `resourceType` is one of three literals: `image | video | raw`.** MIME → resource type mapping in `lib/cloudinary.ts` defaults to `image` for unrecognized types — Cloudinary validates and rejects on mismatch, which fails loudly rather than silently landing in the wrong category.

**163. Attachments are stored as Cloudinary public IDs on the cart item, not as URLs.** Same reasoning as services and banners: store the identifier, construct URLs at read time (deferred — read-side URL builder still pending).

**164. Orphan Cloudinary assets are not deleted on attachment removal.** A future sweep job on the Phase 12 maintenance worker will clean them up. Storage is cheap; a per-remove delete call introduces a failure mode on every removal.

**165. Address management lives on the submit page, not on a separate account page.** The customer adds and removes addresses where they use them — the submit flow. A future `/account/addresses` page would be for editing and default-management, not for first-add.

**166. Delete confirm is inline per-row, not a modal.** The confirmation's scope is local ("delete THIS address"), so the UI is local too. Clicking another row's × moves the confirm; clicking outside reverts; no lost context.

**167. `AddressInput.cityId` is client-supplied today.** The API accepts it as a hint. When server-side geocoding lands, the API ignores the client value and derives `cityId` from the geocode. The `Address` shape doesn't change; only which side fills `cityId`.

**168. Two refresh paths for expired tokens.** Server Actions and Route Handlers refresh via `lib/api.ts`'s `authedApiFetch` (cookie-writable context). Server Component page loads refresh via `proxy.ts` (edge middleware, runs before render). Both are needed because Server Components cannot write cookies.

**169. Middleware refresh is fail-open.** Any error (network, timeout, invalid refresh token) is swallowed; the request proceeds unchanged. No cookies are cleared from middleware — a transient blip must never log the customer out. Definitive invalidation is handled by `lib/api.ts`'s `tryRefresh` in the fuller context.

**170. Edge middleware duplicates cookie name and lifetime constants from `lib/session.ts`.** The edge runtime cannot import `next/headers`. Sync-guard comments on each constant; three or more consumers would justify a separate `lib/auth-cookies.ts` module.

**171. `NEXT_PUBLIC_API_BASE_URL` uses `127.0.0.1`, not `localhost`.** On Windows, `localhost` resolves to `::1` first, but the API's dev server binds only to IPv4. The literal IPv4 address removes the resolution race across sleep cycles, VPN changes, and interface reconfigurations.

**172. `requireSession()` is the auth gate for Server Components.** It reads cookies and calls `redirect()` on absence. First consumer is the upcoming `/dashboard`. This is distinct from `getCurrentUser()` (returns `null` on signed-out) — `requireSession` throws, `getCurrentUser` returns.

**173. `dashboard` routes belong under `(marketing)/(standard)/`.** They use the same 2-tier `MarketingHeader` chrome as catalog, cart, and services. A dedicated `(customer)` route group might come later if the dashboard needs a different shell (sidebar, user-specific nav) — the current decision keeps the shell shared until that need is real.

**174. Every file header must be pure ASCII.** No box-drawing characters, no em-dashes, no ellipsis character, no curly quotes, no `*/` substrings. See §20 and Lessons #196, #197, #198, #227.

**175. `router.refresh()` after every successful Server Action mutation.** The action's `revalidatePath('/', 'layout')` invalidates the server cache but does not push a new RSC payload to the client. The client-side `refresh()` is what forces the layout tree to re-render — updating the header cart badge, the city tagline, whatever else lives in a layout above the mutating page.

**176. Form state uses explicit `useState<boolean>` flags, never `useTransition`.** See Lesson #204. Three pending flags can coexist independently (`isSubmitting`, `isAddingAddress`, `isDeletingId`) without any coupling.

---

## 24. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0–13b complete on the API/worker side. Phase 14 complete on the Web side through Slice B (Cloudinary attachments) — the full browse → cart → attach → submit quote request flow is end-to-end functional. Session Resilience is functional (Server Action + middleware refresh) with a known one-render gap on page loads. Cart DTO extension (`formDisplay`) shipped across shared-types, model, repository, and service. City picker one-step-lag bug fixed. `City.model.ts` recovered from corruption. **Next: Phase 14 Slice C — `/dashboard` customer jobs view.** Follow the ONE FILE PER TURN rule and FOLDER/FILE/FULL PATH header format. All file headers must be pure ASCII — no box-drawing, no em-dashes, no ellipsis character, no `*/` substrings (see §20 JSDoc Comment Rules). Smoke tests mandatory for cross-revenue paths.

**Context budget:** Start a fresh chat every 8–12 files. Re-paste this document at the top of each new chat. If paste corruption causes a parse failure, delete the file and create it fresh (§22 Lesson #220).

**Next handoff trigger:** After `/dashboard` (Slice C) + orphan Cloudinary cleanup job + Session Resilience one-render gap fix land, produce `handoff_v19.md`.

**Pre-launch hardening queue (must be cleared before `platformMode` flips to `monetized`):**
1. Session Resilience one-render gap (middleware `x-fresh-access-token` header)
2. API geo cache `AbortController` (§18 #10)
3. Phase 8.5 Worker extraction (§18 #20)
4. Provider onboarding page `/become-a-provider`
5. Google OAuth flow

**Known dead files, safe to delete when convenient:**
- `apps/web/src/app/(marketing)/layout.module.css` (orphaned by the route-group refactor)
- `apps/web/src/app/(marketing)/ServiceGrid.tsx` and `.module.css` (live versions in `components/marketing/`)
- Root-level debug artifacts: `deepseek_markdown_v5.md` through `v9.md`, `login*.json`, `qr-*.json`, `me-response.json`, `register.json`, `reuse*.json`, `services.json`

**Two things to commit before starting the next session:**
1. Any uncommitted changes (currently `d49aab6` is HEAD — the Cloudinary slice is committed)
2. `handoff_v18.md` at the repo root

---

*End of handoff v18.0 — Single comprehensive document. Phases 0–13b complete (API/worker). Phase 14 Slices 1–6 + A.2 + B complete (Web). Thirteen architectural pillars preserved: payment audit trail, entitlement gate, transactional money path, quotation state machine, review aggregate, notification dispatch with preferences, moderation audit trail, route-group chrome separation, role-adaptive primary action, formDisplay projection, session resilience, signed Cloudinary uploads, inline address management. Critical new rule: file headers must be pure ASCII with no `*/` substrings. Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, nothing else in the message.*