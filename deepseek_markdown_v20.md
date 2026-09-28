# BusinessPlus — Context Handoff File v19

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 19.0 | Last updated: End of Phase 14 Slice C + provider Web surface + EstimatedDuration contract change.
> Save as `handoff_v19.md` at the repo root. Delete `handoff_v18.md`. This is the ONLY handoff file you need.

---

## TABLE OF CONTENTS

1. Project Vision & Architecture
2. Tech Stack
3. Folder Structure
4. Phase Completion Status
5. Route Aggregator (API)
6. Full API Endpoint Inventory
7. Wire Contracts (Key DTOs)
8. Environment Variables
9. Test Data & Credentials
10. Phases 5-13b (Details — Unchanged, summarized)
11. Phase 14 Slices 1-4 (Unchanged, summarized)
12. Phase 14 Slice 5 — Service Detail
13. Phase 14 Slice 6 — Cart Page
14. Phase 14 Slice A.2 — Submit Quote Request
15. Phase 14 Slice B — Cloudinary Attachments
16. Phase 14 Slice C — Customer Dashboard + Jobs
17. Provider Web Surface — New This Session
18. EstimatedDuration Contract Change — New This Session
19. Session Resilience — Middleware + Server Action Refresh
20. Auth Modal — Role-Aware Post-Login Routing
21. Known Issues / Open Items
22. Next Immediate Steps
23. Codebase Rules (Hard Constraints — Critical)
24. Critical Lessons
25. Development Workflow (PowerShell Recipes)
26. Locked Architectural Decisions
27. Resume Instructions

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle — no redeploy.

**Two-role model:** every authenticated user has exactly one role — `'customer'`, `'provider'`, or `'admin'`.

**Phase 14 status:** the full two-sided marketplace loop is now functional end-to-end. Customer browses → cart → submits quote request → matching engine assigns providers → provider logs in, opens lead, submits quotation → customer sees quotation, accepts → provider sees WON state. This flow was verified live this session with real user actions.

**Three Web surfaces exist:**
- Customer: browse, cart, submit, dashboard, jobs, quotations
- Provider: dashboard, leads, lead detail, quotation submission, profile editor
- Admin: **not yet built** (Phase 13c)

**Admin design decision (locked):** admin is ONE responsive surface for desktop + mobile, not two experiences. Dense table view that reflows to cards on mobile, same routes, same components.

---

## 2. TECH STACK

**Frontend (Web):** Next.js 16 (App Router, Turbopack) + TypeScript + Vanilla CSS (no Tailwind). Consumes `@businessplus/ui-tokens`. React 19 (Server Components + Server Actions + explicit `useState` for form state).

**Frontend (Mobile):** React Native + Expo — Phase 15, not started.

**Backend:** Node + Express 4 + TS → Vercel Functions (Hobby, 10s cap). Worker: Node + BullMQ + ioredis (TCP) → Railway/Render. Queues: BullMQ + Upstash Redis.

**Data:** MongoDB + Mongoose 8 (Atlas M0, replica set, transactions). Cache: Upstash Redis via `@upstash/redis` (HTTP/REST) — **placeholder, currently disabled**. Queue transport: Upstash Redis via `ioredis` (TCP) — live. Media: Cloudinary — LIVE.

**Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0 (placeholder). bcryptjs cost 10 with `needsRehash()`. Google flow: OIDC ID token verification.

**Payments:** PayPal REST directly (raw fetch, no SDK). `PAYPAL_MODE` sandbox/live. **Web UI not built yet.**

**Email:** `nodemailer` (direct SMTP). Env-optional — with `SMTP_HOST` unset the pipeline logs to stdout (console fallback).

**GeoIP:** Vercel native headers. Web-side fallback chain (in `apps/web/src/proxy.ts`): cookie `bp_city` → IP city header → IP country header → unsupported-but-known → `getDefaultCity()` (Dubai). API-side six-step chain unchanged.

**Uploads:** Cloudinary signed uploads.

---

## 3. FOLDER STRUCTURE

```
businessplus/
├── package.json / package-lock.json / tsconfig.base.json
├── .gitignore / .prettierrc / eslint.config.mjs / .editorconfig / .env / .env.example
├── handoff_v19.md                     ← THIS FILE
│
├── packages/
│   ├── shared-types/                  ✅ COMPLETE (updated this session: provider, matching, quotation)
│   ├── shared-config/                 ✅ COMPLETE
│   └── ui-tokens/                     ✅ COMPLETE
│
└── apps/
    ├── api/                           ✅ PHASES 1-13b + this session's changes
    │   ├── api/index.ts
    │   └── src/
    │       ├── app.ts, index.ts
    │       ├── routes/index.ts        ← MOUNTS ALL ROUTERS
    │       ├── config/{env,database,redis}.ts
    │       ├── shared/
    │       │   ├── core/{ApiError,ApiResponse,asyncHandler}.ts
    │       │   ├── middleware/{errorHandler,notFound,requestContext,validate,authenticate,authorize,geoContext}.ts
    │       │   ├── moderation/moderate.ts
    │       │   ├── queue/bullmq-producer.ts
    │       │   ├── models/            ← 21 models
    │       │   │   ├── Cart.model.ts
    │       │   │   ├── City.model.ts
    │       │   │   ├── Quotation.model.ts       ✅ REVISED — estimatedDuration sub-doc, local DURATION_UNITS
    │       │   │   └── ...
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── auth, geo, address, catalog, cart, quote-request
    │       │   ├── matching, provider, admin, subscription, quotation
    │       │   ├── payment, review, notification
    │       │   └── upload/
    │       └── scripts/
    │           ├── seed-{admin,geo,catalog,providers,config}
    │           ├── seed-demo-quotations.ts     ⚠️ NOW OBSOLETE (delete or archive)
    │           └── smoke-{credits,quotation,quotation-customer,payment,review,notification}.ts
    │
    ├── worker/                        ✅ RUNNING (via `npm run dev --workspace=@businessplus/worker`)
    │
    ├── web/                           🔄 PHASE 14 + provider surface
    │   ├── .env.local                 ← Web-only env vars (NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:5000/api/v1)
    │   ├── src/
    │   │   ├── proxy.ts               ✅ edge middleware — city resolution + session refresh + x-fresh-access-token
    │   │   ├── lib/
    │   │   │   ├── api.ts             ✅ reads x-fresh-access-token before cookie
    │   │   │   ├── auth.ts            ✅ getCurrentUser (React.cache)
    │   │   │   ├── catalog.ts         ✅ catalog fetchers
    │   │   │   ├── session.ts         ✅ cookie contract
    │   │   │   ├── cities.ts          ✅ LAUNCH_CITIES
    │   │   │   ├── city.ts            ✅ getResolvedCity()
    │   │   │   ├── cart.ts            ✅ cart read fetchers
    │   │   │   ├── address.ts         ✅ address fetchers
    │   │   │   ├── cloudinary.ts      ✅ uploadToCloudinary()
    │   │   │   ├── quote-request.ts   ✅ NEW — quote request read fetchers
    │   │   │   ├── quotation.ts       ✅ NEW — quotation fetchers with Quotation -> QuotationCustomerRow adapter
    │   │   │   ├── provider.ts        ✅ NEW — provider read fetchers (profile, leads, quotations)
    │   │   │   ├── geo.ts             ✅ NEW — city/country fetchers + fetchAllCitiesGrouped
    │   │   │   └── actions/
    │   │   │       ├── auth.action.ts         ✅ ActionResult now carries role
    │   │   │       ├── city.action.ts
    │   │   │       ├── cart.action.ts
    │   │   │       ├── address.action.ts
    │   │   │       ├── quote-request.action.ts
    │   │   │       ├── quotation.action.ts    ✅ NEW — view/best-value/reject/accept
    │   │   │       ├── provider.action.ts     ✅ NEW — updateProfile/submitQuotation/declineLead
    │   │   │       └── catalog.action.ts      ✅ NEW — fetchServicesForCityAction
    │   │   ├── app/
    │   │   │   ├── layout.tsx         ✅ <body suppressHydrationWarning>
    │   │   │   ├── api/uploads/sign/route.ts ✅ Cloudinary signature proxy
    │   │   │   ├── tokens.css, globals.css
    │   │   │   └── (marketing)/
    │   │   │       ├── layout.tsx     ✅ AuthModalProvider + skip link ONLY
    │   │   │       ├── (homepage)/
    │   │   │       │   ├── layout.tsx ✅ force-dynamic
    │   │   │       │   └── page.tsx
    │   │   │       ├── (standard)/
    │   │   │       │   ├── layout.tsx ✅ force-dynamic + cartCount
    │   │   │       │   ├── catalog/page.tsx
    │   │   │       │   ├── services/[slug]/page.tsx
    │   │   │       │   ├── cart/page.tsx
    │   │   │       │   ├── cart/submit/page.tsx
    │   │   │       │   ├── become-a-provider/    ✅ NEW
    │   │   │       │   │   ├── page.tsx
    │   │   │       │   │   └── page.module.css
    │   │   │       │   ├── dashboard/
    │   │   │       │   │   ├── page.tsx       ✅ ROLE GATE added (provider -> /provider)
    │   │   │       │   │   ├── page.module.css
    │   │   │       │   │   └── jobs/
    │   │   │       │   │       ├── page.tsx
    │   │   │       │   │       ├── page.module.css
    │   │   │       │   │       └── [id]/
    │   │   │       │   │           ├── page.tsx
    │   │   │       │   │           └── page.module.css
    │   │   │       └── provider/              ✅ NEW ROUTE GROUP
    │   │   │           ├── layout.tsx         ✅ role gate (provider-only)
    │   │   │           ├── page.tsx           ✅ dashboard
    │   │   │           ├── page.module.css
    │   │   │           ├── leads/
    │   │   │           │   ├── page.tsx       ✅ leads list with state tabs
    │   │   │           │   ├── page.module.css
    │   │   │           │   └── [id]/
    │   │   │           │       ├── page.tsx   ✅ lead detail + QuotationForm
    │   │   │           │       └── page.module.css
    │   │   │           └── profile/
    │   │   │               ├── page.tsx       ✅ profile editor
    │   │   │               └── page.module.css
    │   │   ├── components/
    │   │   │   ├── MarketingHeader.tsx
    │   │   │   ├── ServiceCard.tsx
    │   │   │   ├── ServiceQuoteForm.tsx
    │   │   │   ├── brand/Logo.tsx
    │   │   │   ├── cart/
    │   │   │   │   ├── CartItemRemoveButton.tsx + .module.css
    │   │   │   │   ├── SubmitQuoteRequest.tsx + .module.css
    │   │   │   │   └── AttachmentUpload.tsx + .module.css
    │   │   │   ├── dashboard/                 ✅ NEW FOLDER
    │   │   │   │   ├── JobRow.tsx + .module.css       ✅ SHARED (dashboard + jobs list)
    │   │   │   │   └── QuotationCard.tsx + .module.css ✅ INTERACTIVE + duration display
    │   │   │   ├── provider/                  ✅ NEW FOLDER
    │   │   │   │   ├── ProviderHeader.tsx + .module.css
    │   │   │   │   ├── LeadRow.tsx + .module.css      ✅ SHARED (dashboard + leads list)
    │   │   │   │   ├── ProviderProfileForm.tsx + .module.css
    │   │   │   │   └── QuotationForm.tsx + .module.css ✅ SEGMENTED duration buttons
    │   │   │   └── marketing/
    │   │   │       ├── HeroBanner.tsx
    │   │   │       ├── HeroNav.tsx
    │   │   │       ├── CityPickerModal.tsx
    │   │   │       ├── AuthModal.tsx                  ✅ ROLE-AWARE POST-LOGIN ROUTING
    │   │   │       ├── AuthModalProvider.tsx
    │   │   │       ├── PartnerCTA.tsx                 ✅ href fixed -> /become-a-provider
    │   │   │       ├── ProviderRegisterButton.tsx     ✅ NEW
    │   │   │       └── ...
    │   └── public/
    │
    └── mobile/                        ⏳ skeleton — Phase 15
```

---

## 4. PHASE COMPLETION STATUS

### ✅ Phases 0-13b — Complete and verified (unchanged)

- smoke-credits 41/41 · smoke-quotation 31/31 · smoke-quotation-customer 36/36 · smoke-payment 33/33 · smoke-review 65/65 · smoke-notification 58/58

### ✅ Phase 14 — Customer Web Client — complete

Slices 1-6, A.2, B, C all shipped. Full customer flow works end-to-end.

### ✅ Provider Web Surface — SHIPPED THIS SESSION

The two-sided marketplace loop is now functional:

- **Provider dashboard** (`/provider`) — 4 KPI cards + Recent Leads preview
- **Provider leads list** (`/provider/leads`) — URL-as-state tabs (All/New/Viewed/Quoted/Won/Lost)
- **Provider lead detail** (`/provider/leads/[id]`) — full request + QuotationForm
- **Provider profile editor** (`/provider/profile`) — city picker (grouped by country), services grid, service radius, availability toggle
- **Quotation submission** — end-to-end verified: provider fills form → POST /provider/quotations → customer sees quotation → accepts → provider sees WON

### ✅ EstimatedDuration Contract Change — SHIPPED THIS SESSION

Replaced `estimatedDurationDays: number | null` with structured `estimatedDuration: { value, unit } | null` across 8 files. Now supports hours/days/weeks/months. The Web form uses a segmented button control (native `<select>` dropdown positioning was browser-unreliable).

### ⏳ Admin Web Console (Phase 13c) — NOT STARTED

### 🎯 Phase 8.5 — Shared-Matching Extraction (STILL SKIPPED)

4 worker jobs deep-import from `@businessplus/api/src/...`. Phase 8.5 target.

### 🎯 Phase 15 — Mobile (NOT STARTED)

---

## 5. ROUTE AGGREGATOR (API)

`apps/api/src/routes/index.ts`:

- Global: `routes.use(optionalAuthenticate)` → `routes.use(geoContext)`
- Mounted: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`, `/provider`, `/admin/matching`, `/quotations`, `/payments`, `/reviews`, `/uploads`
- Commented future: `/subscriptions`, `/notifications`, `/admin`

**Rules:** Do NOT re-mount `optionalAuthenticate` or `geoContext` on feature routers. Handlers read `req.geo!`. `authenticate` (strict) per-route. Middleware order: `authenticate → authorize('role') → validateBody/Query/Params → handler`. Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`. Static paths before param.

**Provider router sub-router mounts:**
- `/provider/profile` — inline handlers
- `/provider/leads` — delegated to `matchingLeadRouter` (from `matching.routes.ts`)
- `/provider/quotations` — delegated to `quotationProviderRouter` (from `quotation.routes.ts`)

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. 🌐 public · 🔒 auth · 👤 provider · 🧑 customer · 🛡️ admin

**Auth:** POST `/auth/register` · POST `/auth/login` · POST `/auth/google` · POST `/auth/refresh` · POST `/auth/logout` 🔒 · GET `/auth/me` 🔒 · POST `/auth/forgot-password` · POST `/auth/reset-password` · POST `/auth/change-password` 🔒

**Geo & Address:** GET `/geo/countries` · GET `/geo/cities` · GET `/addresses` 🔒 · POST `/addresses` 🔒 · GET/PATCH/DELETE `/addresses/:id` 🔒

**Catalog:** GET `/catalog/categories` · GET `/catalog/categories/:slug` · GET `/catalog/services?city=` · GET `/catalog/services/:slug` · GET `/catalog/banners/:slot`

**Cart:** GET `/cart` 🔒 · POST `/cart/items` 🔒 · PATCH/DELETE `/cart/items/:itemId` 🔒 · POST `/cart/clear` 🔒

**Quote Requests:** POST `/quote-requests` 🔒 · GET `/quote-requests` 🔒 · GET `/quote-requests/:id` 🔒 · POST `/quote-requests/:qrId/items/:itemId/complete` 🔒

**Provider:** GET/PATCH `/provider/profile` 👤 · GET `/provider/leads` 👤 · GET `/provider/leads/:id` 👤 · POST `/provider/leads/:id/decline` 👤 · POST `/provider/quotations` 👤 · GET `/provider/quotations` 👤 · GET `/provider/quotations/:id` 👤

**Admin:** POST `/admin/matching/rerun` 🛡️

**Customer Quotations:** GET `/quote-requests/:qrId/items/:itemId/quotations` 🧑 · POST `/quotations/:id/view` 🧑 · PATCH `/quotations/:id/best-value` 🧑 · POST `/quotations/:id/reject` 🧑 · POST `/quotations/:id/accept` 🧑

**Payments:** POST `/payments/credits/purchase` 👤 · POST `/payments/subscriptions/checkout` 👤 · GET `/payments/orders` 🔒 · GET `/payments/orders/:id` 🔒 · POST `/payments/webhook` 🌐 · GET `/payments/return/:flow/:orderId` 🌐 · GET `/payments/cancel/:flow/:orderId` 🌐

**Reviews:** POST `/reviews` 🧑 · GET `/reviews/me` 🧑 · GET `/reviews?providerId=<id>` 🌐 · GET `/reviews/:id` 🔒 · PATCH `/reviews/:id` 🧑 · DELETE `/reviews/:id` 🧑 · POST `/reviews/:id/reply` 👤 · POST `/reviews/:id/flag` 🔒

**Uploads:** POST `/uploads/sign` 🔒

---

## 7. WIRE CONTRACTS (KEY DTOs — updated this session)

**Envelope:** `{ success: true; data: T; message: string } | { success: false; data: null; message: string; errors?: readonly string[] }`

**Pagination:** `{ items, page, pageSize, totalItems, totalPages, hasNextPage, hasPrevPage }`

**Money:** `{ amountMinor: number; currency: 'AED' | 'USD' | 'NPR' }`

**EstimatedDuration (NEW):**
```ts
type DurationUnit = 'hours' | 'days' | 'weeks' | 'months';
const DURATION_UNITS = ['hours', 'days', 'weeks', 'months'] as const;
interface EstimatedDuration { readonly value: number; readonly unit: DurationUnit; }
```

**ProviderLeadView (UPDATED — added `quoteRequestId`):**
- `leadAssignmentId, quoteRequestId, refNumber, itemId, serviceName, categoryName`
- `address: ProviderLeadAddressView`
- `formData, customerNote, attachmentCount, canRespond, cannotRespondReason`
- `state, assignedAt, expiresAt`

**Quotation (UPDATED — field rename):**
- `estimatedDuration: EstimatedDuration | null` (was `estimatedDurationDays: number | null`)

**ProviderProfileView:**
- `id, userId, cityId, services, location, serviceRadiusKm, rating, ratingCount, completedJobs, tier, status, lastLeadAt, createdAt, updatedAt`

**UpdateProviderProfileInput (UPDATED — added `cityId`):**
- `cityId?: string` — server derives country
- `services?, location?, serviceRadiusKm?, status?`

**CreateQuotationInput (UPDATED — field rename):**
- `quoteRequestId, itemId, amountMinor, message, validUntil`
- `estimatedDuration?: EstimatedDuration` (was `estimatedDurationDays?: number`)
- `attachmentPublicIds?, proposedStartDate?, inclusions?, exclusions?`

**Web-side import rule:** ALWAYS use the shared type from `@businessplus/shared-types`. NEVER declare a local interface to shape an API response.

---

## 8. ENVIRONMENT VARIABLES

**Root `.env`** — read by API and Worker.
**`apps/web/.env.local`** — read by Web app.

**API + Worker required:** `NODE_ENV`, `MONGODB_URI`, `MONGODB_DB_NAME`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`.

**Queue (LIVE):** `WORKER_REDIS_URL`.

**Cloudinary (LIVE):** `CLOUDINARY_CLOUD_NAME=zdjqufbs`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_UPLOAD_FOLDER=businessplus`.

**Web (`apps/web/.env.local`):** `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:5000/api/v1` (note `127.0.0.1`, not `localhost`).

---

## 9. TEST DATA & CREDENTIALS

**Accounts:**
- **Customer:** `customer@test.local` / `password123`
- **Provider 1 (Aisha):** `provider1@test.local` / `password123`
- **Provider 2 (Rajesh):** `provider2@test.local` / `password123`
- **Providers 3-6:** `provider3` through `provider6` @test.local / `password123`
- **Admin:** `admin@businessplus.local` / `ChangeMe123!`

**⚠️ DATA CAVEAT:** `REF-JB00006` was seeded by `seed-demo-quotations.ts` which **fabricated authorship** — it inserted quotations as if authored by provider1/2/3. That's why Rajesh shows "1 Quotation Sent" despite never having done anything. Similarly, `REF-JB00003`, `JB00004`, `JB00005` were seeded. **Only `REF-JB00007+` reflect genuine user actions.** Clean up REF-JB00006 seed artifacts when convenient.

**Geo:** `AE` (AED), `US` (USD), `NP` (NPR). Cities: Dubai `6aaae34f28f2c7fb254d640f`, Abu Dhabi `6aaae34f28f2c7fb254d6410`, Kathmandu `6aaae34f28f2c7fb254d6411`, NYC.

**Catalog:** `cleaning`, `plumbing`, `maintenance`. Deep Cleaning `6aaaef3a28f2c7fb254dc26e`. Plumbing Repair `6aaaef3b28f2c7fb254dc274`.

**PlatformConfig:** singleton `_id: 'singleton'` (`platformMode: 'launch'`, `defaultCitySlug: 'dubai'`, `defaultCurrency: 'AED'`).

**Reference format:** `REF-JB` + 5-digit zero-padded seq.

---

## 10. PHASES 5-13b (DETAILS — UNCHANGED)

Refer to v18 for the full §10-20. High-signal points preserved:

- **Moderation:** `ModerationLogResult.result` is NESTED.
- **Matching:** `applyStateTransition` recognizes `metadata.quotationId`; `runMatchingForItem` enqueues `notifications.send_lead_assigned`.
- **Quotation:** `createQuotation` enqueues `send_quotation_submitted` as step 18. `acceptQuotation` enqueues the accept/reject decision pair as step 12.
- **Review:** `createReview` gated on quotation `status === 'accepted'`, item `status === 'completed'` with `completedAt` set.
- **Notification:** Producer/consumer split. Non-fatal posture at every enqueue.

---

## 11-15. PHASE 14 CUSTOMER SLICES — UNCHANGED

Refer to v18. All customer slices (1-6, A.2, B, C) shipped and working.

---

## 16. PHASE 14 SLICE C — CUSTOMER DASHBOARD + JOBS

Refer to v18. Files:
- `dashboard/page.tsx` (role gate added this session — see §17)
- `dashboard/page.module.css`
- `dashboard/jobs/page.tsx` + `.module.css`
- `dashboard/jobs/[id]/page.tsx` + `.module.css`
- `components/dashboard/JobRow.tsx` + `.module.css` (shared)
- `components/dashboard/QuotationCard.tsx` + `.module.css` (interactive + duration display added this session)
- `lib/quote-request.ts`, `lib/quotation.ts`, `lib/actions/quotation.action.ts`

---

## 17. PROVIDER WEB SURFACE — NEW THIS SESSION

### Architecture

**Route group:** `app/(marketing)/provider/*` (nested under `(marketing)` so it inherits the shared `<AuthModalProvider>`).

**Layout:** `provider/layout.tsx` — gates on `role === 'provider'`, redirects non-providers to `/dashboard`. Provides `<ProviderHeader />` + `<main id="main-content">`. `export const dynamic = 'force-dynamic'`.

**ProviderHeader** (`components/provider/ProviderHeader.tsx`):
- Brand + "PROVIDER" tag
- Nav: Dashboard / Leads / Quotations / Profile
- User name + Sign out (uses `window.location.href = '/'` — full reload to bust Router Cache; `router.push` would serve stale signed-in RSC payload)
- Mobile drawer (non-modal)

### Pages shipped

| Route | File | Purpose |
|---|---|---|
| `/provider` | `provider/page.tsx` | Dashboard: 4 KPI cards + 5 recent leads |
| `/provider/leads` | `provider/leads/page.tsx` | List with state tabs (URL-as-state: `?tab=&page=`) |
| `/provider/leads/[id]` | `provider/leads/[id]/page.tsx` | Lead detail + QuotationForm |
| `/provider/profile` | `provider/profile/page.tsx` | Profile editor |

### Components shipped

- `components/provider/LeadRow.tsx` + `.module.css` — shared by dashboard preview + leads list
- `components/provider/ProviderProfileForm.tsx` + `.module.css` — city picker (grouped by country), services grid, radius, availability toggle, dirty tracking, save cycle
- `components/provider/QuotationForm.tsx` + `.module.css` — amount, duration (segmented buttons: Hours/Days/Weeks/Months), valid-until date, message, inclusions, exclusions

### Key behaviors verified this session

- **Provider role gate works:** Customer hitting `/provider` → redirects to `/dashboard`. Signed-out hitting `/provider` → redirects to `/`.
- **Provider dashboard shows 5 KPIs correctly:** Leads Received, Quotations Sent, Jobs Completed, Rating (from profile), plus status pill (ACTIVE/PAUSED/SUSPENDED).
- **Tab filtering works:** `/provider/leads?tab=quoted` shows only QUOTED leads.
- **City picker in profile editor:** Grouped `<select>` with `<optgroup>` per country (`United Arab Emirates · AED`, `Nepal · NPR`, `United States · USD`). Changing city re-fetches services.
- **Services grid:** Checkboxes pruned on city change if the service isn't offered in the new city.
- **Quotation submission from `assigned` state works:** Implicit state bridge (see §18).

### Files

- `lib/provider.ts` — `fetchProviderProfile`, `fetchProviderLeads`, `fetchProviderLead`, `fetchProviderQuotations`, `fetchProviderQuotation`
- `lib/geo.ts` — `fetchCountries`, `fetchCitiesForCountry`, `fetchAllCitiesGrouped` (returns `CityGroup[]`)
- `lib/actions/provider.action.ts` — `updateProviderProfile`, `submitQuotation`, `declineLead`
- `lib/actions/catalog.action.ts` — `fetchServicesForCityAction`

---

## 18. ESTIMATEDDURATION CONTRACT CHANGE — NEW THIS SESSION

### Why

Old field: `estimatedDurationDays: number | null` (integer days, min 1). Sub-day durations were unrepresentable — "4-hour cleaning" would round to "1 day", a 6x overstatement.

### New shape

```ts
type DurationUnit = 'hours' | 'days' | 'weeks' | 'months';
const DURATION_UNITS = ['hours', 'days', 'weeks', 'months'] as const;
interface EstimatedDuration { readonly value: number; readonly unit: DurationUnit; }
```

Field rename: `estimatedDurationDays` → `estimatedDuration: EstimatedDuration | null`.

### Files touched (8)

1. `packages/shared-types/src/quotation.ts` — new type + field rename on 4 interfaces
2. `apps/api/src/shared/models/Quotation.model.ts` — sub-document schema + **LOCAL `DURATION_UNITS` constant** (see workaround below)
3. `apps/api/src/modules/quotation/quotation.controller.ts` — Zod schema
4. `apps/api/src/modules/quotation/quotation.service.ts` — pass-through + implicit state bridge (below)
5. `apps/api/src/modules/quotation/quotation-customer.service.ts` — wire mapper
6. `apps/api/src/modules/quotation/quotation.repository.ts` — insert + patch types
7. `apps/web/src/lib/quotation.ts` — `toCustomerRow` adapter
8. `apps/web/src/components/provider/QuotationForm.tsx` + `.module.css` — segmented buttons + Hours option

### Runtime resolution workaround

`DURATION_UNITS` is exported as a value from `@businessplus/shared-types`, but Node ESM resolution at runtime failed with `SyntaxError: The requested module does not provide an export named 'DURATION_UNITS'` — even after cache clear, `TSX_DISABLE_CACHE=1`, and process restart. Type-only imports resolved fine.

**Fix:** declared `DURATION_UNITS` locally in `Quotation.model.ts` with `satisfies readonly DurationUnit[]`. The `satisfies` guard makes drift a compile error — same guarantee as the shared import.

**If a second runtime consumer appears**, revisit. Today only `Quotation.model.ts` needs it.

### Implicit state bridge from `assigned`

The lead lifecycle is `assigned → notified → viewed → quoted`. The first two transitions are normally triggered by the notification worker (which doesn't run in dev). Before this session's fix, a provider submitting a quotation from an `assigned` lead hit `LEAD_NOT_RESPONDABLE`.

**Fix:** `quotation.service.ts` step 9 bridges:
- `assigned → notified` (implicit, `reason: 'quotation_submit_implicit_notified'`)
- `notified → viewed` (implicit, `reason: 'quotation_submit_implicit_view'`)
- `viewed → quoted` (explicit)

Each transition writes its own `LeadEvent`. Funnel analytics can filter out the implicit events.

### Web form

Duration is number + segmented buttons:
```
[ 4 ]   [ Hours | Days | Weeks | Months ]
```
Native `<select>` was abandoned because dropdown positioning is browser-controlled and inconsistent.

---

## 19. SESSION RESILIENCE — MIDDLEWARE + SERVER ACTION REFRESH

Unchanged from v18. `proxy.ts` injects `x-fresh-access-token` request header on successful refresh; `lib/api.ts` reads it before falling back to the cookie.

---

## 20. AUTH MODAL — ROLE-AWARE POST-LOGIN ROUTING (NEW)

### What changed

- `auth.action.ts` — `AuthActionResult.success` variant now carries `role: UserRole`
- `AuthModal.tsx` — `handleSubmit` on success:
  - `role === 'provider'` → `router.push('/provider')`
  - `role === 'admin'` → `router.push('/dashboard')` (temporary; `/admin` doesn't exist yet)
  - `role === 'customer'` → `router.refresh()` (stay on current route)

### Why

Before this fix, all logins stayed on the current route after modal close. Providers landed on the homepage and had to click "My Leads" manually. The action previously returned only `{ success: true }` — no role — so the caller couldn't route.

### Dashboard role gate

`(standard)/dashboard/page.tsx` got a role gate: `if (user.role === 'provider') redirect('/provider')`. This catches the edge case where a provider lands on `/dashboard` via a stale bookmark or manual URL. The login-redirect fix prevents the primary path; this is the safety net.

---

## 21. KNOWN ISSUES / OPEN ITEMS

### New this session (deferred)

**61. Demo seed script `seed-demo-quotations.ts` is obsolete and misleading.**
It fabricated authorship — inserted quotations as if authored by provider1/2/3 on REF-JB00006. That's why Rajesh's dashboard shows "1 Quotation Sent" and the lead shows QUOTED despite never having done anything. Two options:
- (a) Write a cleanup script that removes those quotations and resets the assignment state
- (b) Just delete the file and accept the stale data as test noise
Recommendation: (a).

**62. `/provider/quotations` list page 404s.**
The provider header's "Quotations" nav links to `/provider/quotations` but no page exists. Aisha can only see her quotations via the lead detail. This is a dead nav link on every provider session.

**63. `/provider/quotations/[id]` detail page 404s.** Same reasoning — provider-side quotation detail doesn't have a Web route.

**64. `DURATION_UNITS` runtime ESM resolution issue.** Shared-types value exports don't resolve at runtime in the API workspace. Worked around locally. Revisit if a second consumer appears.

**65. Existing quotations don't have `estimatedDuration`.** MongoDB doesn't retroactively populate new sub-documents. Old quotations render without a duration tag. Not a bug — the field is optional.

**66. `/dashboard/jobs/[id]` detail page's quotation display doesn't show estimatedDuration.** Wait — it does. We added it this session. Ignore.

**67. Google OAuth flow.** Button in `AuthModal.tsx` is `disabled` with a tooltip. Wiring it requires `app/api/auth/google/*` Route Handlers.

**68. `/account/addresses` page does not exist.** Empty-state link on `/cart/submit` targets it. Currently address management lives on the submit page.

**69. Admin Web Console (Phase 13c).** Not started. Design decision: ONE responsive surface (desktop + mobile), not two.

**70. Payment capture UI.** API endpoints exist; no Web flow.

**71. Customer job completion marking.** API has `POST /quote-requests/:qrId/items/:itemId/complete`; no Web UI.

**72. Review submission UI.** API exists; no Web UI. Provider aggregate doesn't update in the browser.

### Inherited from v18 (unchanged)

6. `Review.providerId` declared `ref: 'ProviderProfile'` (should be `'User'`). Metadata-only.
7. `AUTO_PUBLISH_ENABLED` module constant — Phase 13c moves to `PlatformConfig`.
10. `UPSTASH_REDIS_URL` (HTTP cache) placeholder — currently disabled.
11. Cloudinary URL builder for reading — services and banners still store IDs, not URLs.
13. Cart item `formData` not moderated.
17. Access token TTL 15 min.
20. Worker deep-imports from `@businessplus/api/src/...` — 4 jobs. Phase 8.5 target.
24. `EADDRINUSE` on repeated API restart.
57. Provider lead count hardcoded `0` in `getPrimaryAction()`. Closes when the count endpoint exists.

---

## 22. NEXT IMMEDIATE STEPS

### Highest priority — `/provider/quotations` list page

The nav link 404s. Aisha can't review her sent quotations except via the lead detail. Small slice (~4 files):
- `app/(marketing)/provider/quotations/page.tsx` + `.module.css` — list with status tabs
- Possibly extend `components/provider/QuotationRow.tsx` if the shape differs from `LeadRow`

Uses existing `fetchProviderQuotations()` from `lib/provider.ts`.

### Then — `/provider/quotations/[id]` detail page

Same shape as the lead detail page but read-only (no form). Shows the submitted quotation: amount, duration, message, inclusions, exclusions, validity, current status.

### Then — Retire `seed-demo-quotations.ts`

Options:
- Delete the file (fastest)
- Add a cleanup script that removes the fabricated data (cleaner DB state)

### Then — Update the provider `getPrimaryAction()` to fetch real lead count

Currently hardcoded `0`. The nav shows "My Leads (0)" regardless of actual leads.

### Deferred hardening (pre-launch)

- Phase 8.5 Worker extraction
- Google OAuth flow
- Provider onboarding page `/become-a-provider` (shipped) — final polish
- API geo cache `AbortController` (shipped as `withCacheTimeout`)

---

## 23. CODEBASE RULES (HARD CONSTRAINTS — CRITICAL)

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

### JSDoc Comment Rules — CRITICAL

**Never write `*/` inside a `/* ... */` comment — even as part of a longer string.**

**Never use non-ASCII box-drawing or punctuation in file headers.** Characters like `═`, `─`, `║`, `—`, `…`, `'`, `"` break on Windows clipboard transfer. Every header must be pure ASCII.

Use: `--` instead of `—`, `...` instead of `…`, `'` and `"` (straight quotes), `-` and `|` instead of box-drawing.

### Server Action Rules ('use server' files)

- **ONLY async functions may be exported.**
- Cookie writes via `cookies()` — Server Actions and Route Handlers only.
- Server Actions must call `revalidatePath('/', 'layout')` — the caller must also `router.refresh()` on success.

### Route Handler Rules ('app/api/**/route.ts')

- Route Handlers are the boundary for Client Components that need authenticated API access.
- Use `authedApiFetch` — Route Handlers are a cookie-writable context.

### Architecture Rules

- Source-first monorepo. Money always integer minor + ISO code. `cityId` scoping — no `tenantId`.
- Cross-cutting middleware mounted ONCE at `/api/v1`.
- Static paths BEFORE param paths.
- Mongoose `autoIndex: false`.
- `sparse: true` NEVER on fields with defaults — use `partialFilterExpression`.
- Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`.
- Ownership violations yield 404, not 403.
- **Never declare a local interface to shape an API response.**

### Response Envelope Rules

- All success via `sendSuccess` / `sendCreated` / `sendEmpty` / `sendPaginated`.
- **204 No Content is NOT USED.**
- Handlers behind `authenticate` open with `const user = requireAuth(req);`.

### Web-specific rules

- **Route groups `(name)` do not appear in URLs.**
- **Recalculate relative import depth on every file move.**
- **Server Component default; Client Component opt-in** with `'use client'`.
- **Always declare `border` explicitly on `<button>` elements.**
- **`<Logo />` color overrides go on ancestors via `--logo-primary` / `--logo-ink`.**
- **`<body suppressHydrationWarning>`** on the root layout.
- **Do NOT use `redirect()` from a Server Action if the caller wraps the call in try/catch** — unless the catch re-throws `NEXT_REDIRECT` signals.
- **Layouts that read per-request state need `export const dynamic = 'force-dynamic'`.**
- **No `React.cache()` on user-scoped data that changes mid-session.** Use raw async functions.
- **Use `useState<boolean>` for pending flags in forms**, not `useTransition`.
- **`<button>` inside `<label>` toggles the label's input.**
- **Native `<select>` dropdown positioning is browser-controlled.** For units or small enumerations, use segmented buttons.

---

## 24. CRITICAL LESSONS

Phases 1-14 lessons (1-227) in v18. Session-specific additions:

**228. The matching engine treats "no candidates" as a clean shortfall, not an error.** `matching.item.shortfall` in the worker log means the geospatial query returned fewer than 3 eligible providers. Common causes: no provider in the city, no provider offers the service, all candidates have terminal assignments on the item. The engine exits normally. First diagnostic: check the provider profile's `services` array — the seed created profiles with `services: []`.

**229. The worker is a silent failure mode.** If the worker isn't running, quote submissions succeed (201 from `POST /quote-requests`), the QR is created, the matching job is enqueued — and then nothing happens. No lead ever appears. No error anywhere. The queue holds the job indefinitely. **First check when a lead doesn't appear: is the worker running?**

**230. `tsx` module cache can hold stale cross-package value exports.** After adding `DURATION_UNITS` to `@businessplus/shared-types`, the API crashed at boot with `SyntaxError: The requested module does not provide an export named 'DURATION_UNITS'` — even after cache clear and `TSX_DISABLE_CACHE=1`. Type-only imports resolved; the value import didn't. **Workaround:** declare the constant locally with `satisfies` against the shared type. The compile-time guard preserves the drift guarantee.

**231. The `lede` word is spelled "lede," not "lead," in the journalistic sense.** Cosmetic. Noted because it appears in `become-a-provider` page copy.

**232. Fabricated seed data has real consequences.** `seed-demo-quotations.ts` inserted quotations with `providerId: provider1/2/3._id`. Those rows are indistinguishable from genuine quotations — they show up on provider dashboards, count in KPIs, and render in customer views. The seed served its purpose during early UI development; it should now be retired to avoid future confusion.

**233. `Math.round(amountMajor * 100)` collapses float imprecision.** `parseFloat('250.50') * 100` yields `25050.000000000004` on some engines. For amounts up to ~10^13 this is exact. Never use `Math.floor` or `parseInt` on money — they truncate.

**234. Legacy quotations without `estimatedDuration` are not a bug.** MongoDB does not retroactively populate new sub-documents on existing rows. Quotations created before the schema change still have `estimatedDurationDays: 14` and no `estimatedDuration`. The `QuotationCard` correctly skips rendering when `estimatedDuration === null`. Not a migration problem — the field is optional.

**235. Role gating belongs on BOTH the login redirect AND the destination route.** The login redirect routes providers to `/provider`. The `/dashboard` page has its own gate (`if role === 'provider' redirect('/provider')`). Redundant? Yes. Necessary? Also yes — the redirect catches the primary path, the gate catches stale bookmarks and manual URLs. Belt and braces.

---

## 25. DEVELOPMENT WORKFLOW (PowerShell Recipes)

**Four-terminal rule (enforced this session):**
- Terminal 1: API (`npm run dev --workspace=@businessplus/api`)
- Terminal 2: Web (`npm run dev --workspace=@businessplus/web`)
- **Terminal 3: Worker (`npm run dev --workspace=@businessplus/worker`)** — NEW this session
- Terminal 4 (scratch): curl, typecheck, git, port-kill scripts

The API and Worker terminals should NEVER have their prompts return while running. Their return means the process died.

**Port cleanup:**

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

The `Cannot stop process "Idle (0)"` error is spurious Windows noise.

**Clear Turbopack cache:**

```powershell
Remove-Item -Recurse -Force 'apps/web/.next' -ErrorAction SilentlyContinue
```

**Verify a port is clear:**

```powershell
Test-NetConnection -ComputerName 127.0.0.1 -Port 5000 | Select-Object TcpTestSucceeded
```

**Typecheck (all workspaces):**

```powershell
npm run typecheck --workspace=@businessplus/web
npm run typecheck --workspace=@businessplus/api
```

**Never run anything else in Terminal 1 or Terminal 3.**

---

## 26. LOCKED ARCHITECTURAL DECISIONS

1-176 in v18. New this session:

**177. `EstimatedDuration` is a structured `{ value, unit }` pair, not an integer day count.** Providers quote work spanning five orders of magnitude. Integer days cannot represent sub-day durations without 6x overstatement. The unit is one of `hours | days | weeks | months`.

**178. `DurationUnit` and `DURATION_UNITS` are exported from shared-types as both a type and a runtime array.** The array uses `as const satisfies readonly DurationUnit[]` so drift is a compile error.

**179. Native `<select>` is abandoned for small enumerations in forms.** Dropdown positioning is browser-controlled and inconsistent. Segmented button groups render all options inline, are keyboard-navigable, and eliminate the positioning problem.

**180. The lead state machine bridges implicit transitions on quotation submission.** `assigned → notified → viewed → quoted` — the first two are bridged automatically with `reason: 'quotation_submit_implicit_*'` in the LeadEvent metadata. The intermediate states exist for analytics, not for gating user actions.

**181. `DURATION_UNITS` is declared locally in `Quotation.model.ts` rather than imported from shared-types.** This is a WORKAROUND for a runtime ESM resolution issue. If a second consumer appears, revisit.

**182. Login routing is role-aware.** The `AuthActionResult` success variant carries the user's role. The `AuthModal` routes providers to `/provider`, admins to `/dashboard` (temporary until `/admin` exists), customers stay on the current route.

**183. The `/dashboard` page gates provider roles.** Even with the login routing fix, providers hitting `/dashboard` via bookmark or manual URL get redirected to `/provider`.

**184. Admin is ONE responsive surface, not two.** Desktop and mobile share the same routes and components. Dense table view that reflows to cards on mobile.

**185. Product must include all standard features before retirement of dev tooling.** The seed script was a debugging convenience. It's now a liability (fabricated authorship). Retire once the real flow has proven itself end-to-end.

---

## 27. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0-13b complete on the API/worker side. Phase 14 complete on the customer side. Provider Web surface (dashboard, leads, lead detail, quotation submission, profile editor) shipped this session. EstimatedDuration contract change shipped — quotations now support hours/days/weeks/months. Two-sided marketplace loop verified end-to-end (customer submits → matching assigns → provider quotes → customer accepts → provider sees WON). **Next: `/provider/quotations` list page.** Follow the ONE FILE PER TURN rule and FOLDER/FILE/FULL PATH header format. All file headers must be pure ASCII — no box-drawing, no em-dashes, no ellipsis character, no `*/` substrings.

**Context budget:** Start a fresh chat every 8-12 files. Re-paste this document at the top of each new chat.

**Four running processes required:** API (T1), Web (T2), Worker (T3), Scratch (T4). The worker is the silent failure mode — if leads don't appear after a submission, check the worker first.

**Next handoff trigger:** After `/provider/quotations` list + detail pages land, plus seed cleanup, produce `handoff_v20.md`.

**Pre-launch hardening queue (must be cleared before `platformMode` flips to `monetized`):**
1. Phase 8.5 Worker extraction (§21 #20)
2. Google OAuth flow (§21 #67)
3. Provider onboarding page `/become-a-provider` (shipped — final polish)

**Known dead files, safe to delete when convenient:**
- `apps/api/src/scripts/seed-demo-quotations.ts` — obsolete, fabricated authorship
- `apps/web/src/app/(marketing)/layout.module.css` (orphaned)
- `apps/web/src/app/(marketing)/ServiceGrid.tsx` + `.module.css` (live versions in `components/marketing/`)
- Root-level debug artifacts: `deepseek_markdown_v5.md` through `v9.md`, `login*.json`, `qr-*.json`, `me-response.json`, `register.json`, `reuse*.json`, `services.json`

**Two things to commit before starting the next session:**
1. Any uncommitted changes
2. `handoff_v19.md` at the repo root

---

*End of handoff v19.0. Phases 0-13b complete (API/worker). Phase 14 complete (customer Web). Provider Web surface shipped this session. EstimatedDuration contract change shipped. Two-sided marketplace loop verified end-to-end. Critical new rule: file headers pure ASCII; native `<select>` avoided for small enumerations; four running processes required (API, Web, Worker, Scratch). Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, nothing else in the message.*