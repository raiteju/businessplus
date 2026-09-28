# BusinessPlus - Context Handoff File v20

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 20.0 | Last updated: End of provider `/provider/quotations` list + detail pages, status filter end-to-end, `estimatedDurationDays` Zod schema bug fix, seed retirement.
> Save as `handoff_v20.md` at the repo root. Delete `handoff_v19.md`. This is the ONLY handoff file you need.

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
10. Phases 5-13b (Details - Refer to v19)
11. Phase 14 Customer Slices (Details - Refer to v19)
12. Provider Web Surface
13. EstimatedDuration Contract Change - Plus the Controller Bug Fix
14. Session Resilience - Middleware + Server Action Refresh
15. Auth Modal - Role-Aware Post-Login Routing
16. Known Issues / Open Items
17. Next Immediate Steps
18. Codebase Rules (Hard Constraints - Critical)
19. Critical Lessons
20. Development Workflow (PowerShell Recipes)
21. Locked Architectural Decisions
22. Resume Instructions

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries - NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle - no redeploy.

**Two-role model:** every authenticated user has exactly one role - `'customer'`, `'provider'`, or `'admin'`.

**Phase 14 status:** the full two-sided marketplace loop is functional end-to-end. Customer browses -> cart -> submits quote request -> matching engine assigns providers -> provider logs in, opens lead, submits quotation -> customer sees quotation, accepts -> provider sees WON state. Verified live in earlier sessions and continuing to work this session.

**Three Web surfaces exist:**
- Customer: browse, cart, submit, dashboard, jobs, quotations
- Provider: dashboard, leads, lead detail, quotations list, quotation detail, quotation submission, profile editor
- Admin: **not yet built** (Phase 13c)

**Admin design decision (locked):** admin is ONE responsive surface for desktop + mobile, not two experiences. Dense table view that reflows to cards on mobile, same routes, same components.

---

## 2. TECH STACK

**Frontend (Web):** Next.js 16 (App Router, Turbopack) + TypeScript + Vanilla CSS (no Tailwind). Consumes `@businessplus/ui-tokens`. React 19 (Server Components + Server Actions + explicit `useState` for form state).

**Frontend (Mobile):** React Native + Expo - Phase 15, not started.

**Backend:** Node + Express 4 + TS -> Vercel Functions (Hobby, 10s cap). Worker: Node + BullMQ + ioredis (TCP) -> Railway/Render. Queues: BullMQ + Upstash Redis.

**Data:** MongoDB + Mongoose 8 (Atlas M0, replica set, transactions). Cache: Upstash Redis via `@upstash/redis` (HTTP/REST) - **placeholder, currently disabled**. Queue transport: Upstash Redis via `ioredis` (TCP) - live. Media: Cloudinary - LIVE.

**Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0 (placeholder). bcryptjs cost 10 with `needsRehash()`. Google flow: OIDC ID token verification.

**Payments:** PayPal REST directly (raw fetch, no SDK). `PAYPAL_MODE` sandbox/live. **Web UI not built yet.**

**Email:** `nodemailer` (direct SMTP). Env-optional - with `SMTP_HOST` unset the pipeline logs to stdout (console fallback).

**GeoIP:** Vercel native headers. Web-side fallback chain (in `apps/web/src/proxy.ts`): cookie `bp_city` -> IP city header -> IP country header -> unsupported-but-known -> `getDefaultCity()` (Dubai). API-side six-step chain unchanged.

**Uploads:** Cloudinary signed uploads.

---

## 3. FOLDER STRUCTURE

```
businessplus/
├── package.json / package-lock.json / tsconfig.base.json
├── .gitignore / .prettierrc / eslint.config.mjs / .editorconfig / .env / .env.example
├── handoff_v20.md                     <- THIS FILE
│
├── packages/
│   ├── shared-types/                  COMPLETE (DurationUnit + EstimatedDuration)
│   ├── shared-config/                 COMPLETE
│   └── ui-tokens/                     COMPLETE
│
└── apps/
    ├── api/                           PHASES 1-13b + v20 revisions
    │   ├── api/index.ts
    │   ├── .cleanup/                  NEW THIS SESSION - JSON backups from cleanup scripts (gitignore candidate)
    │   └── src/
    │       ├── app.ts, index.ts
    │       ├── routes/index.ts        MOUNTS ALL ROUTERS
    │       ├── config/{env,database,redis}.ts
    │       ├── shared/
    │       │   ├── core/{ApiError,ApiResponse,asyncHandler}.ts
    │       │   ├── middleware/{errorHandler,notFound,requestContext,validate,authenticate,authorize,geoContext}.ts
    │       │   ├── moderation/moderate.ts
    │       │   ├── queue/bullmq-producer.ts
    │       │   ├── models/            <- 21 models
    │       │   │   ├── Cart.model.ts
    │       │   │   ├── City.model.ts
    │       │   │   ├── Quotation.model.ts       REVISED - estimatedDuration sub-doc, local DURATION_UNITS
    │       │   │   └── ...
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── auth, geo, address, catalog, cart, quote-request
    │       │   ├── matching, provider, admin, subscription
    │       │   ├── quotation/
    │       │   │   ├── quotation.controller.ts   REVISED THIS SESSION (status filter + Zod bug fix)
    │       │   │   ├── quotation.service.ts      REVISED THIS SESSION (status filter)
    │       │   │   ├── quotation.repository.ts   unchanged - already supported statuses[]
    │       │   │   ├── quotation.routes.ts
    │       │   │   └── quotation-customer.*.ts
    │       │   ├── payment, review, notification
    │       │   └── upload/
    │       └── scripts/
    │           ├── seed-{admin,geo,catalog,providers,config}
    │           ├── cleanup-demo-quotations.ts    NEW THIS SESSION - permanent utility
    │           └── smoke-{credits,quotation,quotation-customer,payment,review,notification}.ts
    │
    ├── worker/                        RUNNING (via `npm run dev --workspace=@businessplus/worker`)
    │
    ├── web/                           PHASE 14 + provider surface
    │   ├── .env.local                 NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:5000/api/v1
    │   ├── src/
    │   │   ├── proxy.ts               edge middleware - city resolution + session refresh + x-fresh-access-token
    │   │   ├── lib/
    │   │   │   ├── api.ts             reads x-fresh-access-token before cookie
    │   │   │   ├── auth.ts            getCurrentUser (React.cache)
    │   │   │   ├── catalog.ts
    │   │   │   ├── session.ts
    │   │   │   ├── cities.ts          LAUNCH_CITIES
    │   │   │   ├── city.ts            getResolvedCity()
    │   │   │   ├── cart.ts
    │   │   │   ├── address.ts
    │   │   │   ├── cloudinary.ts      uploadToCloudinary()
    │   │   │   ├── quote-request.ts
    │   │   │   ├── quotation.ts       Quotation -> QuotationCustomerRow adapter
    │   │   │   ├── provider.ts        REVISED THIS SESSION (FetchProviderQuotationsQuery.status)
    │   │   │   ├── geo.ts
    │   │   │   └── actions/
    │   │   │       ├── auth.action.ts        ActionResult carries role
    │   │   │       ├── city.action.ts
    │   │   │       ├── cart.action.ts
    │   │   │       ├── address.action.ts
    │   │   │       ├── quote-request.action.ts
    │   │   │       ├── quotation.action.ts   view/best-value/reject/accept
    │   │   │       ├── provider.action.ts    updateProfile/submitQuotation/declineLead
    │   │   │       └── catalog.action.ts     fetchServicesForCityAction
    │   │   ├── app/
    │   │   │   ├── layout.tsx         <body suppressHydrationWarning>
    │   │   │   ├── api/uploads/sign/route.ts
    │   │   │   ├── tokens.css, globals.css
    │   │   │   └── (marketing)/
    │   │   │       ├── layout.tsx     AuthModalProvider + skip link ONLY
    │   │   │       ├── (homepage)/
    │   │   │       │   ├── layout.tsx force-dynamic
    │   │   │       │   └── page.tsx
    │   │   │       ├── (standard)/
    │   │   │       │   ├── layout.tsx force-dynamic + cartCount
    │   │   │       │   ├── catalog/page.tsx
    │   │   │       │   ├── services/[slug]/page.tsx
    │   │   │       │   ├── cart/page.tsx
    │   │   │       │   ├── cart/submit/page.tsx
    │   │   │       │   ├── become-a-provider/
    │   │   │       │   │   ├── page.tsx
    │   │   │       │   │   └── page.module.css
    │   │   │       │   └── dashboard/
    │   │   │       │       ├── page.tsx       ROLE GATE (provider -> /provider)
    │   │   │       │       ├── page.module.css
    │   │   │       │       └── jobs/
    │   │   │       │           ├── page.tsx
    │   │   │       │           ├── page.module.css
    │   │   │       │           └── [id]/
    │   │   │       │               ├── page.tsx
    │   │   │       │               └── page.module.css
    │   │   │       └── provider/
    │   │   │           ├── layout.tsx         role gate (provider-only)
    │   │   │           ├── page.tsx           dashboard
    │   │   │           ├── page.module.css
    │   │   │           ├── leads/
    │   │   │           │   ├── page.tsx
    │   │   │           │   ├── page.module.css
    │   │   │           │   └── [id]/
    │   │   │           │       ├── page.tsx
    │   │   │           │       └── page.module.css
    │   │   │           ├── quotations/        NEW THIS SESSION
    │   │   │           │   ├── page.tsx       list + status tabs (All/Submitted/Viewed/Shortlisted/Accepted/Rejected)
    │   │   │           │   ├── page.module.css
    │   │   │           │   └── [id]/
    │   │   │           │       ├── page.tsx   read-only detail
    │   │   │           │       └── page.module.css
    │   │   │           └── profile/
    │   │   │               ├── page.tsx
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
    │   │   │   ├── dashboard/
    │   │   │   │   ├── JobRow.tsx + .module.css
    │   │   │   │   └── QuotationCard.tsx + .module.css
    │   │   │   ├── provider/
    │   │   │   │   ├── ProviderHeader.tsx + .module.css
    │   │   │   │   ├── LeadRow.tsx + .module.css
    │   │   │   │   ├── ProviderProfileForm.tsx + .module.css
    │   │   │   │   ├── QuotationForm.tsx + .module.css
    │   │   │   │   ├── QuotationRow.tsx + .module.css      NEW THIS SESSION
    │   │   │   │   └── ...
    │   │   │   └── marketing/
    │   │   │       ├── HeroBanner.tsx
    │   │   │       ├── HeroNav.tsx
    │   │   │       ├── CityPickerModal.tsx
    │   │   │       ├── AuthModal.tsx              ROLE-AWARE POST-LOGIN ROUTING
    │   │   │       ├── AuthModalProvider.tsx
    │   │   │       ├── PartnerCTA.tsx
    │   │   │       ├── ProviderRegisterButton.tsx
    │   │   │       └── ...
    │   └── public/
    │
    └── mobile/                        skeleton - Phase 15
```

---

## 4. PHASE COMPLETION STATUS

### COMPLETE AND VERIFIED (unchanged)

- Phases 0-13b
- smoke-credits 41/41 - smoke-quotation 31/31 - smoke-quotation-customer 36/36 - smoke-payment 33/33 - smoke-review 65/65 - smoke-notification 58/58

### COMPLETE - Phase 14 Customer Web Client

Slices 1-6, A.2, B, C all shipped. Full customer flow works end-to-end.

### COMPLETE - Provider Web Surface (extended this session)

- Provider dashboard (`/provider`)
- Provider leads list (`/provider/leads`) - URL-as-state tabs
- Provider lead detail (`/provider/leads/[id]`) + QuotationForm
- Provider profile editor (`/provider/profile`)
- **Provider quotations list (`/provider/quotations`) - NEW THIS SESSION** with 6 status tabs (All / Submitted / Viewed / Shortlisted / Accepted / Rejected)
- **Provider quotation detail (`/provider/quotations/[id]`) - NEW THIS SESSION** - read-only
- Quotation submission end-to-end verified

### COMPLETE - EstimatedDuration contract change + controller bug fix

Replaced `estimatedDurationDays: number | null` with structured `estimatedDuration: { value, unit } | null`. **This session closed a critical hole: the `quotation.controller.ts` Zod schema was still validating `estimatedDurationDays` and silently stripping the new field from every Web submission.** See section 13.

### COMPLETE - Seed retirement

`apps/api/src/scripts/seed-demo-quotations.ts` deleted. Replaced by `apps/api/src/scripts/cleanup-demo-quotations.ts` (permanent idempotent cleanup utility). First run reported "No fabricated quotations found" - the fabricated REF-JB00006 data was already gone, likely from an earlier DB reset. No further action needed.

### NOT STARTED

- Admin Web Console (Phase 13c)
- Phase 8.5 - Shared-Matching Extraction (4 worker jobs deep-import from `@businessplus/api/src/...`)
- Phase 15 - Mobile

---

## 5. ROUTE AGGREGATOR (API)

`apps/api/src/routes/index.ts`:

- Global: `routes.use(optionalAuthenticate)` -> `routes.use(geoContext)`
- Mounted: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`, `/provider`, `/admin/matching`, `/quotations`, `/payments`, `/reviews`, `/uploads`
- Commented future: `/subscriptions`, `/notifications`, `/admin`

**Rules:** Do NOT re-mount `optionalAuthenticate` or `geoContext` on feature routers. Handlers read `req.geo!`. `authenticate` (strict) per-route. Middleware order: `authenticate -> authorize('role') -> validateBody/Query/Params -> handler`. Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`. Static paths before param.

**Provider router sub-router mounts:**
- `/provider/profile` - inline handlers
- `/provider/leads` - delegated to `matchingLeadRouter`
- `/provider/quotations` - delegated to `quotationProviderRouter`

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. public - auth - provider - customer - admin

**Auth:** POST `/auth/register` - POST `/auth/login` - POST `/auth/google` - POST `/auth/refresh` - POST `/auth/logout` - GET `/auth/me` - POST `/auth/forgot-password` - POST `/auth/reset-password` - POST `/auth/change-password`

**Geo & Address:** GET `/geo/countries` - GET `/geo/cities` - GET `/addresses` - POST `/addresses` - GET/PATCH/DELETE `/addresses/:id`

**Catalog:** GET `/catalog/categories` - GET `/catalog/categories/:slug` - GET `/catalog/services?city=` - GET `/catalog/services/:slug` - GET `/catalog/banners/:slot`

**Cart:** GET `/cart` - POST `/cart/items` - PATCH/DELETE `/cart/items/:itemId` - POST `/cart/clear`

**Quote Requests:** POST `/quote-requests` - GET `/quote-requests` - GET `/quote-requests/:id` - POST `/quote-requests/:qrId/items/:itemId/complete`

**Provider:**
- GET/PATCH `/provider/profile`
- GET `/provider/leads` - GET `/provider/leads/:id` - POST `/provider/leads/:id/decline`
- POST `/provider/quotations`
- **GET `/provider/quotations` - REVISED THIS SESSION - now accepts `?status=<QuotationStatus>` (single literal; unknown values silently fall back to unfiltered)**
- GET `/provider/quotations/:id`

**Admin:** POST `/admin/matching/rerun`

**Customer Quotations:** GET `/quote-requests/:qrId/items/:itemId/quotations` - POST `/quotations/:id/view` - PATCH `/quotations/:id/best-value` - POST `/quotations/:id/reject` - POST `/quotations/:id/accept`

**Payments:** POST `/payments/credits/purchase` - POST `/payments/subscriptions/checkout` - GET `/payments/orders` - GET `/payments/orders/:id` - POST `/payments/webhook` - GET `/payments/return/:flow/:orderId` - GET `/payments/cancel/:flow/:orderId`

**Reviews:** POST `/reviews` - GET `/reviews/me` - GET `/reviews?providerId=<id>` - GET `/reviews/:id` - PATCH `/reviews/:id` - DELETE `/reviews/:id` - POST `/reviews/:id/reply` - POST `/reviews/:id/flag`

**Uploads:** POST `/uploads/sign`

---

## 7. WIRE CONTRACTS (KEY DTOs)

**Envelope:** `{ success: true; data: T; message: string } | { success: false; data: null; message: string; errors?: readonly string[] }`

**Pagination:** `{ items, page, pageSize, totalItems, totalPages, hasNextPage, hasPrevPage }`

**Money:** `{ amountMinor: number; currency: 'AED' | 'USD' | 'NPR' }`

**EstimatedDuration:**
```ts
type DurationUnit = 'hours' | 'days' | 'weeks' | 'months';
const DURATION_UNITS = ['hours', 'days', 'weeks', 'months'] as const;
interface EstimatedDuration { readonly value: number; readonly unit: DurationUnit; }
```

**ProviderLeadView:**
- `leadAssignmentId, quoteRequestId, refNumber, itemId, serviceName, categoryName`
- `address: ProviderLeadAddressView`
- `formData, customerNote, attachmentCount, canRespond, cannotRespondReason`
- `state, assignedAt, expiresAt`

**Quotation:**
- `estimatedDuration: EstimatedDuration | null`

**ProviderProfileView:**
- `id, userId, cityId, services, location, serviceRadiusKm, rating, ratingCount, completedJobs, tier, status, lastLeadAt, createdAt, updatedAt`

**CreateQuotationInput:**
- `quoteRequestId, itemId, amountMinor, message, validUntil`
- `estimatedDuration?: EstimatedDuration`
- `attachmentPublicIds?, proposedStartDate?, inclusions?, exclusions?`

**Web-side import rule:** ALWAYS use the shared type from `@businessplus/shared-types`. NEVER declare a local interface to shape an API response.

---

## 8. ENVIRONMENT VARIABLES

**Root `.env`** - read by API and Worker.
**`apps/web/.env.local`** - read by Web app.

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

**DATA CAVEAT (RESOLVED THIS SESSION):** `seed-demo-quotations.ts` used to fabricate quotations on REF-JB00006 as if authored by provider1/2/3. **That script is deleted and the cleanup utility reports "No fabricated quotations found" against the current DB.** Only real user actions are reflected in the database now. `cleanup-demo-quotations.ts` remains in the tree as a permanent utility in case the seed is ever reintroduced or its data resurrected from a stale backup.

**Geo:** `AE` (AED), `US` (USD), `NP` (NPR). Cities: Dubai `6aaae34f28f2c7fb254d640f`, Abu Dhabi `6aaae34f28f2c7fb254d6410`, Kathmandu `6aaae34f28f2c7fb254d6411`, NYC.

**Catalog:** `cleaning`, `plumbing`, `maintenance`. Deep Cleaning `6aaaef3a28f2c7fb254dc26e`. Plumbing Repair `6aaaef3b28f2c7fb254dc274`.

**PlatformConfig:** singleton `_id: 'singleton'` (`platformMode: 'launch'`, `defaultCitySlug: 'dubai'`, `defaultCurrency: 'AED'`).

**Reference format:** `REF-JB` + 5-digit zero-padded seq.

---

## 10. PHASES 5-13b (DETAILS)

Refer to v19 for the full text. High-signal points preserved:

- **Moderation:** `ModerationLogResult.result` is NESTED.
- **Matching:** `applyStateTransition` recognizes `metadata.quotationId`; `runMatchingForItem` enqueues `notifications.send_lead_assigned`.
- **Quotation:** `createQuotation` enqueues `send_quotation_submitted` as step 18. `acceptQuotation` enqueues the accept/reject decision pair as step 12.
- **Review:** `createReview` gated on quotation `status === 'accepted'`, item `status === 'completed'` with `completedAt` set.
- **Notification:** Producer/consumer split. Non-fatal posture at every enqueue.

---

## 11. PHASE 14 CUSTOMER SLICES (DETAILS)

Refer to v19. All customer slices shipped and working. Key files:

- `dashboard/page.tsx` (role gate - see section 15)
- `dashboard/page.module.css`
- `dashboard/jobs/page.tsx` + `.module.css`
- `dashboard/jobs/[id]/page.tsx` + `.module.css`
- `components/dashboard/JobRow.tsx` + `.module.css`
- `components/dashboard/QuotationCard.tsx` + `.module.css` (interactive + duration display)
- `lib/quote-request.ts`, `lib/quotation.ts`, `lib/actions/quotation.action.ts`

---

## 12. PROVIDER WEB SURFACE

### Architecture

**Route group:** `app/(marketing)/provider/*` (nested under `(marketing)` so it inherits the shared `<AuthModalProvider>`).

**Layout:** `provider/layout.tsx` - gates on `role === 'provider'`, redirects non-providers to `/dashboard`. Provides `<ProviderHeader />` + `<main id="main-content">`. `export const dynamic = 'force-dynamic'`.

**ProviderHeader** (`components/provider/ProviderHeader.tsx`):
- Brand + "PROVIDER" tag
- Nav: Dashboard / Leads / Quotations / Profile
- User name + Sign out (uses `window.location.href = '/'` - full reload to bust Router Cache; `router.push` would serve stale signed-in RSC payload)
- Mobile drawer (non-modal)

### Pages shipped

| Route | File | Purpose |
|---|---|---|
| `/provider` | `provider/page.tsx` | Dashboard: 4 KPI cards + 5 recent leads |
| `/provider/leads` | `provider/leads/page.tsx` | List with state tabs (URL-as-state) |
| `/provider/leads/[id]` | `provider/leads/[id]/page.tsx` | Lead detail + QuotationForm |
| `/provider/profile` | `provider/profile/page.tsx` | Profile editor |
| **`/provider/quotations`** | **`provider/quotations/page.tsx` - NEW** | **List with 6 status tabs** |
| **`/provider/quotations/[id]`** | **`provider/quotations/[id]/page.tsx` - NEW** | **Read-only detail** |

### Components shipped

- `components/provider/LeadRow.tsx` + `.module.css` - shared by dashboard preview + leads list
- `components/provider/ProviderProfileForm.tsx` + `.module.css`
- `components/provider/QuotationForm.tsx` + `.module.css` - segmented duration buttons
- **`components/provider/QuotationRow.tsx` + `.module.css` - NEW THIS SESSION** - shared by `/provider/quotations` rows

### Provider quotations list - design notes

- URL-as-state: `?tab=all|submitted|viewed|shortlisted|accepted|rejected` and `?page=N`
- 6 tabs (matches leads list); `withdrawn` and `expired` are visible via the All tab but not given their own tab
- Tab change resets page to 1; pagination preserves the current tab
- Invalid tab slug falls back to All; invalid page falls back to 1
- Empty state varies by tab: All = "No quotations yet" with "Browse leads" CTA; filtered = "Nothing in this view" with "See all quotations" CTA

### Key behaviors verified

- Provider role gate works: customer hitting `/provider/*` redirects to `/dashboard`. Signed-out hitting `/provider/*` redirects to `/`.
- Provider dashboard shows KPIs correctly.
- Lead tab filtering works.
- City picker in profile editor: grouped `<select>` with `<optgroup>` per country. Changing city re-fetches services.
- Services grid: checkboxes pruned on city change if the service isn't offered in the new city.
- **Status tab filtering on `/provider/quotations` works: `?tab=submitted` shows only SUBMITTED rows, `?tab=bogus` falls back to All, `?tab=viewed&page=2` preserves the tab across pages.**

### Files

- `lib/provider.ts` - `fetchProviderProfile`, `fetchProviderLeads`, `fetchProviderLead`, **`fetchProviderQuotations` (with `status?` filter)**, `fetchProviderQuotation`
- `lib/geo.ts` - `fetchCountries`, `fetchCitiesForCountry`, `fetchAllCitiesGrouped`
- `lib/actions/provider.action.ts` - `updateProviderProfile`, `submitQuotation`, `declineLead`
- `lib/actions/catalog.action.ts` - `fetchServicesForCityAction`

---

## 13. ESTIMATEDDURATION CONTRACT CHANGE - PLUS THE CONTROLLER BUG FIX

### The contract change (older session)

Old: `estimatedDurationDays: number | null` (integer days, min 1).
New:
```ts
type DurationUnit = 'hours' | 'days' | 'weeks' | 'months';
const DURATION_UNITS = ['hours', 'days', 'weeks', 'months'] as const;
interface EstimatedDuration { readonly value: number; readonly unit: DurationUnit; }
```

### The bug that was silently eating durations (found and fixed THIS SESSION)

`quotation.controller.ts` still validated the old `estimatedDurationDays` field. Zod strips unknown keys by default. So the flow was:

1. Web form submits `{ ..., estimatedDuration: { value: 4, unit: 'hours' }, ... }`
2. `createQuotationSchema` (Zod) sees `estimatedDuration` as an unknown key -> **silently removes it**
3. `readCreateBody()` casts the stripped body `as CreateQuotationInput`
4. Service sees `input.estimatedDuration === undefined` -> inserts `estimatedDuration: null`
5. Every quotation submitted via the Web form since the contract change shipped had `null` duration

**Fix:** `quotation.controller.ts` now carries `estimatedDuration: estimatedDurationSchema.optional()` where `estimatedDurationSchema` is a local `z.object({ value: z.number().int().min(1).max(365), unit: z.enum(DURATION_UNIT_LITERALS) })`.

**Lesson:** A Zod schema lagging behind the wire contract produces SILENT data loss at the boundary. `satisfies`/type-import guards don't catch this because Zod infers the schema's own output type, not the target DTO type. The `readCreateBody` cast (`as CreateQuotationBody` then `as CreateQuotationInput`) defeats the compiler. **Whenever a wire contract changes, grep the codebase for every Zod schema that validates that DTO and update each one.**

### Runtime workaround - DURATION_UNITS not exported from shared-types at runtime

`DURATION_UNITS` is exported as a value from `@businessplus/shared-types`, but Node ESM resolution at runtime failed with `SyntaxError: The requested module does not provide an export named 'DURATION_UNITS'`. Type-only imports resolve fine.

**Workaround:** declare `DURATION_UNIT_LITERALS` locally wherever a runtime array is needed (`Quotation.model.ts`, `quotation.controller.ts`), each guarded with `as const satisfies readonly DurationUnit[]`.

**Revisit if a second runtime consumer appears.**

### Web form

Duration is number + segmented buttons:
```
[ 4 ]   [ Hours | Days | Weeks | Months ]
```
Native `<select>` was abandoned because dropdown positioning is browser-controlled and inconsistent.

---

## 14. SESSION RESILIENCE - MIDDLEWARE + SERVER ACTION REFRESH

Unchanged. `proxy.ts` injects `x-fresh-access-token` request header on successful refresh; `lib/api.ts` reads it before falling back to the cookie.

---

## 15. AUTH MODAL - ROLE-AWARE POST-LOGIN ROUTING

- `auth.action.ts` - `AuthActionResult.success` carries `role: UserRole`
- `AuthModal.tsx` - on success:
  - `role === 'provider'` -> `router.push('/provider')`
  - `role === 'admin'` -> `router.push('/dashboard')` (temporary; `/admin` doesn't exist yet)
  - `role === 'customer'` -> `router.refresh()`
- `(standard)/dashboard/page.tsx` gates `role === 'provider'` -> `redirect('/provider')` as a safety net for stale bookmarks.

---

## 16. KNOWN ISSUES / OPEN ITEMS

### Closed this session

- **#61 - `seed-demo-quotations.ts` obsolete and misleading.** DELETED. Cleanup utility `cleanup-demo-quotations.ts` shipped; first run confirmed the fabricated data was already gone.
- **#62 - `/provider/quotations` list page 404.** SHIPPED - list page with 6 status tabs.
- **#63 - `/provider/quotations/[id]` detail page 404.** SHIPPED - read-only detail.
- **NEW CLOSED - `quotation.controller.ts` Zod schema was validating `estimatedDurationDays`, silently stripping `estimatedDuration` from every Web submission.** FIXED this session. See section 13.

### Open - priority ordered

**A. `/provider` nav "My Leads (0)" hardcoded.** `getPrimaryAction()` in the provider header returns a hardcoded `0` count. Needs a lightweight count endpoint or a slice of the existing leads fetch. (Formerly Known Issue #57.)

**B. Provider quotation withdraw.** API has `POST /quotations/:id/withdraw`; no Web flow. Adds a client component to the detail page. Related state-machine limitation: the `LeadAssignment` state machine has no `quoted -> viewed` back-edge, so a withdrawing provider cannot currently re-quote the same lead. Fix is a state-machine change, not a controller concern.

**C. `/dashboard/jobs/[id]` completion marking.** API has `POST /quote-requests/:qrId/items/:itemId/complete`; no Web UI.

**D. Review submission UI.** API exists; no Web UI. Provider aggregate doesn't update in the browser.

**E. Admin Web Console (Phase 13c).** Not started. Design: ONE responsive surface (desktop + mobile).

**F. Payment capture UI.** API endpoints exist; no Web flow.

**G. Google OAuth flow.** Button in `AuthModal.tsx` is disabled with a tooltip. Wiring it requires `app/api/auth/google/*` Route Handlers.

**H. `/account/addresses` page does not exist.** Empty-state link on `/cart/submit` targets it. Address management currently lives on the submit page.

**I. Cloudinary URL builder for reading.** Services and banners still store IDs, not URLs. Blocks rendering attachments on quotation detail pages.

**J. `UPSTASH_REDIS_URL` (HTTP cache) placeholder.** Currently disabled.

**K. `AUTO_PUBLISH_ENABLED` module constant.** Phase 13c moves it to `PlatformConfig`.

**L. `Review.providerId` declared `ref: 'ProviderProfile'`.** Should be `'User'`. Metadata-only.

**M. Cart item `formData` not moderated.**

**N. Access token TTL 15 min.** (By design; listed for completeness.)

**O. Worker deep-imports from `@businessplus/api/src/...`.** 4 jobs. Phase 8.5 target.

**P. `EADDRINUSE` on repeated API restart.**

---

## 17. NEXT IMMEDIATE STEPS

### Highest priority - Provider lead count (Known Issue A)

The provider nav shows "My Leads (0)" regardless of actual leads. Small slice:
- Extend `ProviderLeadView` fetcher OR add a lightweight count endpoint
- Wire `ProviderHeader.tsx` count badge

### Then - Provider quotation withdraw (Known Issue B)

- Add "Withdraw" button to `/provider/quotations/[id]`
- Server Action calls `POST /quotations/:id/withdraw`
- Note: state-machine currently has no `quoted -> viewed` back-edge. Withdraw works, but the provider cannot re-quote. State-machine fix is a separate slice.

### Then - `/dashboard/jobs/[id]` completion marking (Known Issue C)

- Add "Mark complete" button on awarded items
- Server Action calls `POST /quote-requests/:qrId/items/:itemId/complete`

### Then - Review submission UI (Known Issue D)

- Post-completion prompt on `/dashboard/jobs/[id]`
- Wire `POST /reviews`

### Pre-launch hardening queue (must be cleared before `platformMode` flips to `monetized`)

1. Phase 8.5 Worker extraction
2. Google OAuth flow
3. Provider onboarding `/become-a-provider` final polish
4. Admin Web Console (Phase 13c)

---

## 18. CODEBASE RULES (HARD CONSTRAINTS - CRITICAL)

### AI Execution Rules

- **ONE FILE PER TURN** - exception: coupled files (flagged).
- **FULL-FILE OUTPUTS ONLY.**
- **FOLDER / FILE / FULL PATH header** - NEW or EXISTING prefix, in the block format:
  ```
  FOLDER:   <path>
  FILE:     <filename>
  STATUS:   NEW | EXISTING (revised -- <reason>)
  ```
- **VERIFY EVERY STEP** with typecheck.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't exist.
- **NO ESSAYS.** Short design notes only.
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Single fenced `markdown` block, **4-backtick outer fence**, fence closed, nothing else in the message.

### TypeScript Rules

- `strict: true`, all flags. `noUnusedLocals` and `noUnusedParameters` on.
- Underscore prefix honored ONLY on parameters.
- String literal unions over `enum`. `import type` for type-only. `readonly` on every field. Discriminated unions. Never `any`.
- **`import type` vs value import discipline:** `Types.ObjectId` as TYPE -> `import type`. `new Types.ObjectId()` as VALUE -> `import { Types }`.

### JSDoc Comment Rules - CRITICAL

**Never write `*/` inside a `/* ... */` comment - even as part of a longer string.**

**Never use non-ASCII box-drawing or punctuation in file headers.** Characters like `=`, `-`, `|`, em-dash, ellipsis, smart quotes break on Windows clipboard transfer. Every header must be pure ASCII.

Use: `--` instead of em-dash, `...` instead of ellipsis, `'` and `"` (straight quotes), `-` and `|` instead of box-drawing.

### CSS Module Rules

- **`styles.X` resolves to `string | undefined` under `noUncheckedIndexedAccess`.** JSX `className={styles.X}` accepts this (React's prop type is `string | undefined`). A helper function with an explicit `: string` return type does NOT. Widen to `string | undefined` -- do not sprinkle `?? ''`.
- **Every class referenced in a TSX module must exist in the companion `.module.css`.** A missing class resolves to `undefined` and the browser silently falls back to UA defaults (visual regression, not build error).

### Server Action Rules ('use server' files)

- **ONLY async functions may be exported.**
- Cookie writes via `cookies()` - Server Actions and Route Handlers only.
- Server Actions must call `revalidatePath('/', 'layout')` - the caller must also `router.refresh()` on success.

### Route Handler Rules ('app/api/**/route.ts')

- Route Handlers are the boundary for Client Components that need authenticated API access.
- Use `authedApiFetch` - Route Handlers are a cookie-writable context.

### Architecture Rules

- Source-first monorepo. Money always integer minor + ISO code. `cityId` scoping - no `tenantId`.
- Cross-cutting middleware mounted ONCE at `/api/v1`.
- Static paths BEFORE param paths.
- Mongoose `autoIndex: false`.
- `sparse: true` NEVER on fields with defaults - use `partialFilterExpression`.
- Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`.
- Ownership violations yield 404, not 403.
- **Never declare a local interface to shape an API response.**

### Zod Schema Rules

- **A Zod schema is the boundary contract for a handler. When the wire DTO changes, every schema that validates it must change too.** Zod strips unknown keys by default, so a lagging schema silently discards new fields. There is no compile-time guard -- `readCreateBody(...) as SomeInput` defeats the type system.
- **When you touch a controller for an unrelated reason, grep the DTO name across the module** before committing. Two minutes of grep avoids the silent-data-loss bug fixed this session.

### Response Envelope Rules

- All success via `sendSuccess` / `sendCreated` / `sendEmpty` / `sendPaginated`.
- **204 No Content is NOT USED.**
- Handlers behind `authenticate` open with `const user = requireAuth(req);`.

### Web-specific rules

- **Route groups `(name)` do not appear in URLs.**
- **Recalculate relative import depth on every file move.** From `app/(marketing)/provider/quotations/[id]/page.tsx` to `src/lib/*` is FIVE `../` levels up. One extra `../` lands outside `src/`.
- **Server Component default; Client Component opt-in** with `'use client'`.
- **Always declare `border` explicitly on `<button>` elements.**
- **`<Logo />` color overrides go on ancestors via `--logo-primary` / `--logo-ink`.**
- **`<body suppressHydrationWarning>`** on the root layout.
- **Do NOT use `redirect()` from a Server Action if the caller wraps the call in try/catch** - unless the catch re-throws `NEXT_REDIRECT` signals.
- **Layouts that read per-request state need `export const dynamic = 'force-dynamic'`.**
- **No `React.cache()` on user-scoped data that changes mid-session.** Use raw async functions.
- **Use `useState<boolean>` for pending flags in forms**, not `useTransition`.
- **`<button>` inside `<label>` toggles the label's input.**
- **Native `<select>` dropdown positioning is browser-controlled.** For units or small enumerations, use segmented buttons. For grouped enumerations (city picker with country grouping), `<select>` + `<optgroup>` is acceptable.

---

## 19. CRITICAL LESSONS

Phases 1-14 lessons (1-227) in v19. Session-specific additions:

**228. The matching engine treats "no candidates" as a clean shortfall, not an error.** `matching.item.shortfall` in the worker log means the geospatial query returned fewer than 3 eligible providers. Common causes: no provider in the city, no provider offers the service, all candidates have terminal assignments on the item. The engine exits normally. First diagnostic: check the provider profile's `services` array.

**229. The worker is a silent failure mode.** If the worker isn't running, quote submissions succeed (201 from `POST /quote-requests`), the QR is created, the matching job is enqueued -- and then nothing happens. No lead ever appears. No error anywhere. The queue holds the job indefinitely. **First check when a lead doesn't appear: is the worker running?**

**230. `tsx` module cache can hold stale cross-package value exports.** After adding `DURATION_UNITS` to `@businessplus/shared-types`, the API crashed at boot with `SyntaxError: The requested module does not provide an export named 'DURATION_UNITS'`. Type-only imports resolved; the value import didn't. **Workaround:** declare the constant locally with `satisfies` against the shared type. The compile-time guard preserves the drift guarantee.

**231. A Zod schema lagging behind the wire contract causes SILENT data loss.** `quotation.controller.ts` validated `estimatedDurationDays` long after the contract renamed to `estimatedDuration`. Zod stripped the new field on every submission. The `readCreateBody() as CreateQuotationInput` cast defeated the type checker. **Mitigation: whenever a DTO changes, grep every schema that validates it. The compiler will not catch this for you.**

**232. `string | undefined` in CSS module lookups.** Under `noUncheckedIndexedAccess`, `styles.X` is `string | undefined`. JSX accepts this; a helper with an explicit `string` return type does not. Widen the return type. Do not sprinkle `?? ''` at every return site.

**233. `Math.round(amountMajor * 100)` collapses float imprecision.** `parseFloat('250.50') * 100` yields `25050.000000000004` on some engines. For amounts up to ~10^13 this is exact. Never use `Math.floor` or `parseInt` on money.

**234. Legacy quotations without `estimatedDuration` are not a bug.** MongoDB does not retroactively populate new sub-documents on existing rows. The `QuotationCard` correctly skips rendering when `estimatedDuration === null`.

**235. Role gating belongs on BOTH the login redirect AND the destination route.** Belt and braces. The redirect catches the primary path, the gate catches stale bookmarks.

**236. When fixing a Bug that "the handoff says is done," verify the handoff.** The EstimatedDuration contract change was documented as "shipped across 8 files." It was shipped across 8 files, but the 9th file (the controller Zod schema) was missed and silently ate the field. Grep-based verification beats handoff-text trust.

**237. Cleanup scripts should be idempotent and backup-first.** `cleanup-demo-quotations.ts` matches on the conjunction of `(providerId, businessName)`, writes a JSON dump of every artifact it will touch before deleting anything, and re-running against a clean DB is a no-op success. This pattern generalizes: destructive one-shots must be reversible, verifiable, and safe to double-run.

**238. `git rm` fails on untracked files.** If a file was never committed, `git rm` errors with "pathspec did not match any files." Use plain filesystem deletion (`Remove-Item` on Windows). Check `git status` first to distinguish.

---

## 20. DEVELOPMENT WORKFLOW (PowerShell Recipes)

**Four-terminal rule:**
- Terminal 1: API (`npm run dev --workspace=@businessplus/api`)
- Terminal 2: Web (`npm run dev --workspace=@businessplus/web`)
- Terminal 3: Worker (`npm run dev --workspace=@businessplus/worker`)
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

**Cleanup utility (idempotent - safe to re-run):**

```powershell
npx tsx --env-file=./.env apps/api/src/scripts/cleanup-demo-quotations.ts
```

**Never run anything else in Terminal 1 or Terminal 3.**

---

## 21. LOCKED ARCHITECTURAL DECISIONS

1-185 in v19. New this session:

**186. Status-tab design mirrors the leads page: 1:1 slug-to-status mapping.** Six tabs on `/provider/quotations` (All / Submitted / Viewed / Shortlisted / Accepted / Rejected). `withdrawn` and `expired` are visible via All but not given their own tab. Grouped tabs (a "pending" bucket spanning submitted/viewed/shortlisted) were considered and rejected - a single-status mapping matches the leads page and keeps the controller's query parser trivial.

**187. `listProviderQuotations` accepts a single optional `status`, not a `statuses[]` array.** The repository already supports the array shape (`statuses: readonly QuotationStatus[]`); the service bridges with a one-element list when a single status is provided. This is deliberate: the service-side contract matches the Web tab design, and the repository-side flexibility remains available for a future grouped-tab UI without a service change.

**188. Controller query parsers silently ignore invalid values rather than 400-ing.** Same posture as `page`/`pageSize` on every list endpoint. `?status=bogus` returns the unfiltered list; `?page=abc` returns page 1. Read-only endpoints render the default rather than rejecting.

**189. Destructive cleanup scripts must be (a) idempotent, (b) backup-first, (c) match on a conjunction that cannot hit real data.** `cleanup-demo-quotations.ts` matches on `(providerId AND businessName)` - both conditions must be true. Deletions are preceded by a JSON dump to `apps/api/.cleanup/`. Re-running against a clean DB exits 0 with a "nothing to clean" message.

**190. When the handoff says a contract change is "shipped across N files," grep for it before trusting.** The EstimatedDuration change was correct in 8 of 9 files; the 9th (controller Zod schema) silently ate the field for weeks.

---

## 22. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0-13b complete on the API/worker side. Phase 14 complete on the customer side. Provider Web surface complete including `/provider/quotations` list (with 6 status tabs) and detail pages shipped this session. EstimatedDuration contract change shipped AND the controller Zod schema bug that was silently eating the field is fixed. Seed-demo-quotations retired; cleanup utility shipped. **Next: provider lead count badge (Known Issue A) - the header shows "My Leads (0)" regardless of actual leads.** Follow the ONE FILE PER TURN rule and FOLDER/FILE/STATUS header format. All file headers must be pure ASCII - no box-drawing, no em-dashes, no ellipsis character, no `*/` substrings inside `/* */` comments.

**Context budget:** Start a fresh chat every 8-12 files. Re-paste this document at the top of each new chat.

**Four running processes required:** API (T1), Web (T2), Worker (T3), Scratch (T4). The worker is the silent failure mode - if leads don't appear after a submission, check the worker first.

**Next handoff trigger:** After the provider lead count fix lands plus one of the remaining open items (withdraw flow, completion marking, or review submission UI), produce `handoff_v21.md`.

**Pre-launch hardening queue (must be cleared before `platformMode` flips to `monetized`):**
1. Phase 8.5 Worker extraction
2. Google OAuth flow
3. Provider onboarding `/become-a-provider` final polish
4. Admin Web Console (Phase 13c)

**Known dead files, safe to delete when convenient:**
- `apps/web/src/app/(marketing)/layout.module.css` (orphaned)
- `apps/web/src/app/(marketing)/ServiceGrid.tsx` + `.module.css` (live versions in `components/marketing/`)
- Root-level debug artifacts: `deepseek_markdown_v5.md` through `v9.md`, `login*.json`, `qr-*.json`, `me-response.json`, `register.json`, `reuse*.json`, `services.json`

**Gitignore candidates:**
- `apps/api/.cleanup/` - local JSON backups from cleanup scripts; not source

**Two things to commit before starting the next session:**
1. Any uncommitted changes
2. `handoff_v20.md` at the repo root

---

*End of handoff v20.0. Phases 0-13b complete (API/worker). Phase 14 complete (customer Web). Provider Web surface extended with quotations list + detail (6 status tabs, filter wired end-to-end). EstimatedDuration controller Zod schema bug fixed. Seed-demo-quotations retired; cleanup utility shipped. Critical new rule: a Zod schema lagging behind a wire DTO silently strips fields at the boundary - grep every schema when a contract changes. Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, nothing else in the message.*