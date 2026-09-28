# BusinessPlus - Context Handoff File v21

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 21.0 | Last updated: End of notification system (in-app channel), provider + customer bells, absolute timestamps, role-aware customer nav, provider quotations pages, EstimatedDuration Zod fix, seed retirement.
> Save as `handoff_v21.md` at the repo root. Delete `handoff_v20.md`. This is the ONLY handoff file you need.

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
10. Notification System (In-App Channel - NEW)
11. Phases 5-13b (Details - Refer to v20)
12. Phase 14 Customer Slices (Details - Refer to v20)
13. Provider Web Surface
14. EstimatedDuration Contract Change + Controller Bug Fix
15. Session Resilience + Auth Modal Routing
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

**Phase 14 status:** the full two-sided marketplace loop is functional end-to-end. Customer browses -> cart -> submits quote request -> matching engine assigns providers -> provider logs in, opens lead, submits quotation -> customer sees quotation, accepts -> provider sees WON state.

**Notification system now complete on the three channels the wire contract describes:**
- **Email** (Phase 12, still SMTP-unconfigured in dev; console fallback)
- **In-app** (V21 - the `notifications` collection, HTTP surface, and bell UI)
- **Push** (Phase 15 - not started)

Both Web surfaces (provider + customer) have a working bell with badge, dropdown, and click-to-navigate.

**Three Web surfaces exist:**
- Customer: browse, cart, submit, dashboard, jobs, quotations, bell
- Provider: dashboard, leads, lead detail, quotations list + detail, quotation submission, profile editor, bell
- Admin: **not yet built** (Phase 13c)

**Admin design decision (locked):** admin is ONE responsive surface for desktop + mobile, not two experiences.

---

## 2. TECH STACK

**Frontend (Web):** Next.js 16 (App Router, Turbopack) + TypeScript + Vanilla CSS (no Tailwind). Consumes `@businessplus/ui-tokens`. React 19.

**Frontend (Mobile):** React Native + Expo - Phase 15, not started.

**Backend:** Node + Express 4 + TS -> Vercel Functions (Hobby, 10s cap). Worker: Node + BullMQ + ioredis (TCP) -> Railway/Render.

**Data:** MongoDB + Mongoose 8 (Atlas M0). Cache: Upstash Redis (HTTP) - placeholder, disabled. Queue: Upstash Redis (TCP/ioredis) - live. Media: Cloudinary - LIVE.

**Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0 (placeholder). bcryptjs cost 10.

**Payments:** PayPal REST via raw fetch. `PAYPAL_MODE` sandbox/live. Web UI not built.

**Email:** `nodemailer` (direct SMTP). Env-optional - with `SMTP_HOST` unset the pipeline logs to stdout (console fallback).

**GeoIP:** Vercel native headers. Web-side fallback chain in `apps/web/src/proxy.ts`. API-side six-step chain unchanged.

**Uploads:** Cloudinary signed uploads.

---

## 3. FOLDER STRUCTURE

```
businessplus/
├── package.json / package-lock.json / tsconfig.base.json
├── .gitignore / .prettierrc / eslint.config.mjs / .editorconfig / .env / .env.example
├── handoff_v21.md                     <- THIS FILE
│
├── packages/
│   ├── shared-types/                  COMPLETE (Notification contract; EstimatedDuration)
│   ├── shared-config/                 COMPLETE
│   └── ui-tokens/                     COMPLETE
│
└── apps/
    ├── api/                           PHASES 1-13b + v21 additions
    │   ├── api/index.ts
    │   ├── .cleanup/                  JSON backups from cleanup scripts
    │   └── src/
    │       ├── app.ts, index.ts
    │       ├── routes/index.ts        MOUNTS ALL ROUTERS (notifications now mounted)
    │       ├── config/{env,database,redis}.ts
    │       ├── shared/
    │       │   ├── core/{ApiError,ApiResponse,asyncHandler}.ts
    │       │   ├── middleware/{errorHandler,notFound,requestContext,validate,authenticate,authorize,geoContext}.ts
    │       │   ├── moderation/moderate.ts
    │       │   ├── queue/bullmq-producer.ts
    │       │   ├── models/            22 models
    │       │   │   ├── Cart.model.ts
    │       │   │   ├── City.model.ts
    │       │   │   ├── Notification.model.ts        NEW (TTL 90d, 3 indexes)
    │       │   │   ├── NotificationPreferences.model.ts
    │       │   │   ├── Quotation.model.ts
    │       │   │   └── ...
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── auth, geo, address, catalog, cart, quote-request
    │       │   ├── matching, provider, admin, subscription
    │       │   ├── quotation/
    │       │   │   ├── quotation.controller.ts       REVISED (status filter + Zod fix)
    │       │   │   ├── quotation.service.ts          REVISED (status filter)
    │       │   │   ├── quotation.repository.ts       unchanged
    │       │   │   ├── quotation.routes.ts
    │       │   │   └── quotation-customer.*.ts
    │       │   ├── notification/
    │       │   │   ├── notification-preferences.repository.ts  RENAMED
    │       │   │   ├── notification.repository.ts    NEW (records)
    │       │   │   ├── notification.service.ts       REVISED (persist in-app)
    │       │   │   ├── notification-inbox.service.ts NEW (HTTP-side)
    │       │   │   ├── notification.controller.ts    NEW
    │       │   │   ├── notification.routes.ts        NEW
    │       │   │   └── notification.templates.ts     REVISED (deepLinks)
    │       │   ├── payment, review, upload
    │       │   └── ...
    │       └── scripts/
    │           ├── seed-{admin,geo,catalog,providers,config}
    │           ├── cleanup-demo-quotations.ts        NEW (permanent utility)
    │           └── smoke-{credits,quotation,quotation-customer,payment,review,notification}.ts
    │
    ├── worker/                        RUNNING
    │   └── src/
    │       ├── jobs/notification.job.ts  unchanged
    │       └── ...
    │
    ├── web/                           PHASE 14 + provider + bell
    │   ├── .env.local                 NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:5000/api/v1
    │   ├── src/
    │   │   ├── proxy.ts
    │   │   ├── lib/
    │   │   │   ├── api.ts
    │   │   │   ├── auth.ts
    │   │   │   ├── catalog.ts
    │   │   │   ├── session.ts
    │   │   │   ├── cities.ts
    │   │   │   ├── city.ts
    │   │   │   ├── cart.ts
    │   │   │   ├── address.ts
    │   │   │   ├── cloudinary.ts
    │   │   │   ├── quote-request.ts
    │   │   │   ├── quotation.ts
    │   │   │   ├── provider.ts        REVISED (status filter)
    │   │   │   ├── geo.ts
    │   │   │   ├── notifications.ts   NEW (three fetchers)
    │   │   │   ├── format.ts          NEW (formatDateTime, formatDate)
    │   │   │   └── actions/
    │   │   │       ├── auth.action.ts        REVISED (customer->dashboard)
    │   │   │       ├── city.action.ts
    │   │   │       ├── cart.action.ts
    │   │   │       ├── address.action.ts
    │   │   │       ├── quote-request.action.ts
    │   │   │       ├── quotation.action.ts
    │   │   │       ├── provider.action.ts
    │   │   │       ├── catalog.action.ts
    │   │   │       └── notification.action.ts  NEW
    │   │   ├── app/
    │   │   │   ├── layout.tsx
    │   │   │   ├── api/uploads/sign/route.ts
    │   │   │   ├── tokens.css, globals.css
    │   │   │   └── (marketing)/
    │   │   │       ├── layout.tsx
    │   │   │       ├── (homepage)/
    │   │   │       ├── (standard)/
    │   │   │       │   ├── layout.tsx      REVISED (conditional notifications)
    │   │   │       │   ├── layout.module.css
    │   │   │       │   ├── catalog/, services/, cart/, become-a-provider/
    │   │   │       │   └── dashboard/
    │   │   │       │       ├── page.tsx
    │   │   │       │       ├── page.module.css
    │   │   │       │       └── jobs/
    │   │   │       │           ├── page.tsx
    │   │   │       │           ├── page.module.css
    │   │   │       │           └── [id]/
    │   │   │       │               ├── page.tsx
    │   │   │       │               └── page.module.css
    │   │   │       └── provider/
    │   │   │           ├── layout.tsx      REVISED (fetches notifications)
    │   │   │           ├── page.tsx
    │   │   │           ├── page.module.css
    │   │   │           ├── leads/...
    │   │   │           ├── quotations/      NEW this session
    │   │   │           │   ├── page.tsx
    │   │   │           │   ├── page.module.css
    │   │   │           │   └── [id]/
    │   │   │           │       ├── page.tsx
    │   │   │           │       └── page.module.css
    │   │   │           └── profile/...
    │   │   └── components/
    │   │       ├── MarketingHeader.tsx      REVISED (bell + role-aware nav)
    │   │       ├── MarketingHeader.module.css  REVISED (bell styles)
    │   │       ├── ServiceCard.tsx
    │   │       ├── ServiceQuoteForm.tsx
    │   │       ├── brand/Logo.tsx
    │   │       ├── cart/...
    │   │       ├── dashboard/
    │   │       │   ├── JobRow.tsx           REVISED (submitted column)
    │   │       │   ├── JobRow.module.css    REVISED (4-col grid)
    │   │       │   └── QuotationCard.tsx
    │   │       ├── provider/
    │   │       │   ├── ProviderHeader.tsx   REVISED (bell + avatar)
    │   │       │   ├── ProviderHeader.module.css  REVISED
    │   │       │   ├── LeadRow.tsx          REVISED (received column)
    │   │       │   ├── LeadRow.module.css   REVISED (6-col grid)
    │   │       │   ├── ProviderProfileForm.tsx
    │   │       │   ├── QuotationForm.tsx
    │   │       │   ├── QuotationRow.tsx     REVISED (shared format helper)
    │   │       │   └── QuotationRow.module.css
    │   │       └── marketing/
    │   │           ├── AuthModal.tsx        REVISED (customer -> /dashboard)
    │   │           └── ...
    │   └── public/
    │
    └── mobile/                        skeleton - Phase 15
```

---

## 4. PHASE COMPLETION STATUS

### COMPLETE

- Phases 0-13b
- smoke-credits 41/41 - smoke-quotation 31/31 - smoke-quotation-customer 36/36 - smoke-payment 33/33 - smoke-review 65/65 - smoke-notification 58/58
- Phase 14 customer Web (Slices 1-6, A.2, B, C)
- Provider Web surface (dashboard, leads, lead detail, profile editor)
- **Provider quotations list + detail pages** (this session)
- **EstimatedDuration contract change** + the controller Zod bug fix
- **Seed retirement** - cleanup utility shipped
- **Notification system - in-app channel** (this session)
- **Provider + customer bells** (this session)
- **Absolute timestamps** across the surfaces (this session)
- **Role-aware customer nav** (this session)

### NOT STARTED

- Admin Web Console (Phase 13c)
- Phase 8.5 - Shared-Matching Extraction
- Phase 15 - Mobile
- Push notifications

---

## 5. ROUTE AGGREGATOR (API)

`apps/api/src/routes/index.ts`:

- Global: `routes.use(optionalAuthenticate)` -> `routes.use(geoContext)`
- Mounted: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`, `/provider`, `/admin/matching`, `/quotations`, `/payments`, `/reviews`, `/uploads`, **`/notifications`** (new this session)
- Commented future: `/subscriptions`, `/admin`

**Rules:** Do NOT re-mount `optionalAuthenticate` or `geoContext` on feature routers. Handlers read `req.geo!`. Middleware order: `authenticate -> authorize('role') -> validateBody/Query/Params -> handler`. Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`. Static paths before param.

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. public - auth - provider - customer - admin

**Auth:** POST `/auth/register` - POST `/auth/login` - POST `/auth/google` - POST `/auth/refresh` - POST `/auth/logout` - GET `/auth/me` - POST `/auth/forgot-password` - POST `/auth/reset-password` - POST `/auth/change-password`

**Geo & Address:** GET `/geo/countries` - GET `/geo/cities` - GET `/addresses` - POST `/addresses` - GET/PATCH/DELETE `/addresses/:id`

**Catalog:** GET `/catalog/categories` - GET `/catalog/categories/:slug` - GET `/catalog/services?city=` - GET `/catalog/services/:slug` - GET `/catalog/banners/:slot`

**Cart:** GET `/cart` - POST `/cart/items` - PATCH/DELETE `/cart/items/:itemId` - POST `/cart/clear`

**Quote Requests:** POST `/quote-requests` - GET `/quote-requests` - GET `/quote-requests/:id` - POST `/quote-requests/:qrId/items/:itemId/complete`

**Provider:** GET/PATCH `/provider/profile` - GET `/provider/leads` - GET `/provider/leads/:id` - POST `/provider/leads/:id/decline` - POST `/provider/quotations` - GET `/provider/quotations` (**+ `?status=` filter**) - GET `/provider/quotations/:id`

**Admin:** POST `/admin/matching/rerun`

**Customer Quotations:** GET `/quote-requests/:qrId/items/:itemId/quotations` - POST `/quotations/:id/view` - PATCH `/quotations/:id/best-value` - POST `/quotations/:id/reject` - POST `/quotations/:id/accept`

**Payments:** POST `/payments/credits/purchase` - POST `/payments/subscriptions/checkout` - GET `/payments/orders` - GET `/payments/orders/:id` - POST `/payments/webhook` - GET `/payments/return/:flow/:orderId` - GET `/payments/cancel/:flow/:orderId`

**Reviews:** POST `/reviews` - GET `/reviews/me` - GET `/reviews?providerId=<id>` - GET `/reviews/:id` - PATCH `/reviews/:id` - DELETE `/reviews/:id` - POST `/reviews/:id/reply` - POST `/reviews/:id/flag`

**Uploads:** POST `/uploads/sign`

**Notifications (NEW this session):**
- GET `/notifications` (paginated, `?page=&pageSize=&unreadOnly=`)
- GET `/notifications/unread-count`
- POST `/notifications/mark-read` (body: `{ ids?: string[] }` -- omitted = all)
- GET `/notifications/preferences`
- PATCH `/notifications/preferences`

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

**Notification (NEW this session):**
```ts
interface Notification {
  readonly id: string;
  readonly userId: string;
  readonly type: NotificationType;
  readonly title: string;
  readonly body: string;
  readonly deepLink: string | null;
  readonly data: Record<string, unknown>;
  readonly channelsSent: readonly NotificationChannel[];
  readonly readAt: string | null;
  readonly createdAt: string;
}
```

**NotificationPreferences:**
```ts
interface NotificationPreferences {
  readonly userId: string;
  readonly inappEnabled: boolean;
  readonly emailEnabled: boolean;
  readonly pushEnabled: boolean;
  readonly perType: Readonly<Partial<Record<NotificationType, { email?: boolean; push?: boolean }>>>;
  readonly updatedAt: string;
}
```

**MarkNotificationsReadInput:** `{ ids?: readonly string[] }`

**Web-side import rule:** ALWAYS use the shared type from `@businessplus/shared-types`. NEVER declare a local interface to shape an API response.

---

## 8. ENVIRONMENT VARIABLES

**Root `.env`** - read by API and Worker.
**`apps/web/.env.local`** - read by Web app.

**API + Worker required:** `NODE_ENV`, `MONGODB_URI`, `MONGODB_DB_NAME`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`.

**Queue (LIVE):** `WORKER_REDIS_URL`.

**Cloudinary (LIVE):** `CLOUDINARY_CLOUD_NAME=zdjqufbs`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_UPLOAD_FOLDER=businessplus`.

**Web (`apps/web/.env.local`):** `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:5000/api/v1` (note `127.0.0.1`, not `localhost`).

**Not configured in dev:** `SMTP_HOST` (email goes to console fallback in Terminal 3).

---

## 9. TEST DATA & CREDENTIALS

**Accounts:**
- **Customer:** `customer@test.local` / `password123`
- **Provider 1 (Rajesh):** `provider1@test.local` / `password123`
- **Provider 2:** `provider2@test.local` / `password123`
- **Providers 3-6:** `provider3` through `provider6` @test.local / `password123`
- **Admin:** `admin@businessplus.local` / `ChangeMe123!`

**DATA CAVEAT (RESOLVED):** `seed-demo-quotations.ts` was deleted this session. `cleanup-demo-quotations.ts` shipped as a permanent utility. All data in the DB now reflects genuine user actions.

**Geo:** `AE` (AED), `US` (USD), `NP` (NPR). Cities: Dubai `6aaae34f28f2c7fb254d640f`, Abu Dhabi `6aaae34f28f2c7fb254d6410`, Kathmandu `6aaae34f28f2c7fb254d6411`, NYC.

**Catalog:** `cleaning`, `plumbing`, `maintenance`. Deep Cleaning `6aaaef3a28f2c7fb254dc26e`. Plumbing Repair `6aaaef3b28f2c7fb254dc274`.

**PlatformConfig:** singleton `_id: 'singleton'` (`platformMode: 'launch'`, `defaultCitySlug: 'dubai'`, `defaultCurrency: 'AED'`).

**Reference format:** `REF-JB` + 5-digit zero-padded seq.

---

## 10. NOTIFICATION SYSTEM (IN-APP CHANNEL - NEW THIS SESSION)

### Architecture

Three channels, one producer chain:

```
domain event
  └─> notification.service.dispatch()
        ├─> email        (SMTP or console fallback)
        └─> insertNotification()  (the notifications collection)
```

Worker-side (`notification.job.ts`) calls `sendNotification()`. Producer sites (`matching.service`, `quotation.service`, etc.) enqueue on the `notifications` queue.

### Files

**API side:**
- `shared/models/Notification.model.ts` - schema with TTL (90 days), 4 indexes
- `modules/notification/notification-preferences.repository.ts` - renamed from `notification.repository.ts`
- `modules/notification/notification.repository.ts` - records (insert/find/count/markRead/markAllRead)
- `modules/notification/notification.service.ts` - dispatch persists in-app
- `modules/notification/notification-inbox.service.ts` - HTTP-facing service
- `modules/notification/notification.controller.ts` - Zod schemas + 5 handlers
- `modules/notification/notification.routes.ts` - router
- `routes/index.ts` - mounted `/notifications`

**Web side:**
- `lib/notifications.ts` - fetchUnreadCount, fetchNotifications, fetchPreferences
- `lib/actions/notification.action.ts` - markNotificationsRead

**Bell UI:**
- `components/provider/ProviderHeader.tsx` + `.module.css`
- `components/MarketingHeader.tsx` + `.module.css`
- `app/(marketing)/provider/layout.tsx` - fetches count + recent
- `app/(marketing)/(standard)/layout.tsx` - conditional fetch

### Design decisions

**Persist order: email first, then in-app.** On a retried job (email transient failure), no in-app row has been created yet, so the retry does not duplicate. The cost is a rare lost bell row when email succeeds but persist fails -- logged and tolerated.

**BELL_EXEMPT_TYPES:** `account_verified` and `password_changed` never create bell rows. These are email-only flows -- the recipient clicks a link in the email, and a bell row would be noise. Same set as `ALWAYS_SEND_TYPES`, defined separately because they are two different policy dimensions.

**Bell count fetched in the layout, not the client.** Layout is `force-dynamic`, so every hard navigation re-executes it and ships fresh values. Soft (client-side) navigations between sibling routes do NOT re-execute -- the badge lags by one navigation. Correct UX: a badge that flickered on every click would be worse.

**TTL 90 days.** A 90-day-old bell entry is noise for any plausible use case. Industry pattern (Stripe, Thumbtack, GitHub) is 60-90 days.

**DeepLinks point at real routes or `null`.** A deepLink pointing at a nonexistent route produces a hard 404 the moment the recipient clicks. When no meaningful destination exists, return `null` -- the click handler treats null as "no navigation; just refresh the badge."

### Currently known deepLink limitations

| Template | Destination | Status |
|---|---|---|
| `renderLeadAssigned` | `/provider/leads/{assignmentId}` | real route |
| `renderQuotationSubmitted` | `/dashboard/jobs/{qrId}` | real route (fixed this session) |
| `renderQuotationAccepted` | `/provider/quotations/{id}` | real route |
| `renderQuotationRejected` | `/provider/quotations/{id}` | real route |
| `renderReviewPublished` | `/provider/profile` | real route (fallback; no dedicated review page) |
| `renderReviewReply` | `null` | no customer review-detail page exists |
| `renderSubscriptionExpiring` | `null` | no /provider/subscription route |
| `renderSubscriptionExpired` | `null` | same |
| `renderCreditsLow` | `null` | no /provider/credits route |
| `renderEmailVerification` | `null` | transactional-only (BELL_EXEMPT) |
| `renderPasswordReset` | `null` | transactional-only (BELL_EXEMPT) |
| `renderWelcome` | `/provider` or `/dashboard` | real route |
| `renderLeadDigest` | `/provider/leads` | real route |

**Old rows keep old deepLinks.** Rows written before the deepLink fix carry the broken path. They'll 404 until the TTL expires. Acceptable for dev.

### Bell component duplication

The bell + dropdown markup, styles, and helpers exist in BOTH `ProviderHeader.tsx` and `MarketingHeader.tsx`. **Extracting to `components/shared/NotificationBell.tsx` is the immediate follow-up refactor.** Duplication is bounded (~90 lines TSX + ~120 lines CSS per side). `formatDateTime` is already shared, so the timestamp format cannot drift.

---

## 11-12. PHASES 5-13b + PHASE 14 CUSTOMER SLICES

Refer to v20. Unchanged.

---

## 13. PROVIDER WEB SURFACE

### Pages

| Route | Purpose |
|---|---|
| `/provider` | Dashboard: 4 KPI cards + 5 recent leads |
| `/provider/leads` | List with state tabs (URL-as-state) |
| `/provider/leads/[id]` | Lead detail + QuotationForm |
| `/provider/quotations` | **NEW** - list with 6 status tabs |
| `/provider/quotations/[id]` | **NEW** - read-only detail |
| `/provider/profile` | Profile editor |

### Provider quotations list - tabs

`?tab=all|submitted|viewed|shortlisted|accepted|rejected`. Six tabs (matches leads list); `withdrawn` and `expired` are visible via All but not given their own tab. Tab change resets page to 1.

### Status filter end-to-end

- Repository already accepted `statuses: readonly QuotationStatus[]` (unchanged)
- `quotation.service.listProviderQuotations` takes `status?: QuotationStatus`, bridges to the array
- `quotation.controller` parses `?status=<one literal>` and passes through
- `lib/provider.ts` `FetchProviderQuotationsQuery.status?`
- Page renders tabs, passes status to fetcher

### Provider header

Client Component. Two dropdowns (bell + avatar), only one open at a time.

**Bell:** unread count badge + recent notifications list + "Mark all as read" footer action. Clicking a notification marks it read + navigates via `window.location.href` (full page load; bypasses Router Cache).

**Avatar:** initials circle + "Edit Profile" link + "Sign out" button. Sign out uses full page navigation.

---

## 14. ESTIMATEDDURATION CONTRACT CHANGE + CONTROLLER BUG FIX

### The contract change

Old: `estimatedDurationDays: number | null` (integer days, min 1).
New:
```ts
type DurationUnit = 'hours' | 'days' | 'weeks' | 'months';
const DURATION_UNITS = ['hours', 'days', 'weeks', 'months'] as const;
interface EstimatedDuration { readonly value: number; readonly unit: DurationUnit; }
```

### The bug that was silently eating durations (fixed this session)

`quotation.controller.ts` still validated the old `estimatedDurationDays` field. Zod strips unknown keys by default. So the flow was:

1. Web form submits `{ ..., estimatedDuration: { value: 4, unit: 'hours' }, ... }`
2. `createQuotationSchema` (Zod) sees `estimatedDuration` as an unknown key -> **silently removes it**
3. `readCreateBody()` casts the stripped body `as CreateQuotationInput`
4. Service sees `input.estimatedDuration === undefined` -> inserts `estimatedDuration: null`

**Fix:** `quotation.controller.ts` now carries `estimatedDuration: estimatedDurationSchema.optional()`.

**Lesson:** A Zod schema lagging behind the wire contract produces SILENT data loss at the boundary. `satisfies`/type-import guards don't catch this because Zod infers the schema's own output type, not the target DTO type. **Whenever a wire contract changes, grep the codebase for every Zod schema that validates that DTO and update each one.**

### Runtime workaround - DURATION_UNITS

`DURATION_UNITS` is exported as a value from `@businessplus/shared-types`, but Node ESM resolution at runtime failed. **Workaround:** declare `DURATION_UNIT_LITERALS` locally wherever a runtime array is needed, guarded with `as const satisfies readonly DurationUnit[]`.

---

## 15. SESSION RESILIENCE + AUTH MODAL ROUTING

### Middleware

`proxy.ts` injects `x-fresh-access-token` request header on successful refresh; `lib/api.ts` reads it before falling back to the cookie.

### Auth modal post-login routing (this session)

On success:
- `role === 'provider'` -> `router.push('/provider')`
- `role === 'admin'` -> `router.push('/dashboard')` (temporary; `/admin` doesn't exist)
- `role === 'customer'` -> **`router.push('/dashboard')` UNLESS on `/cart/*`, in which case `router.refresh()`**

The `/cart/*` exception preserves the mid-flow case (a customer who logs in while submitting a quote request stays where they are). Everywhere else, customers land on their dashboard.

The dashboard has a safety-net gate: `if (user.role === 'provider') redirect('/provider')`.

### Role-aware customer nav (this session)

`MarketingHeader.tsx` picks nav links by role:

| Viewer | Left-nav |
|---|---|
| Signed out | `Change City · Categories · FAQ · Blog` |
| Customer | `Change City · Dashboard · Browse Services · My Jobs` |
| Provider | `Change City · Dashboard · Browse Services` |
| Admin | Falls through to customer |

---

## 16. KNOWN ISSUES / OPEN ITEMS

### Closed this session

- **#61 - `seed-demo-quotations.ts` obsolete and misleading.** DELETED. Cleanup utility shipped.
- **#62 - `/provider/quotations` list page 404.** SHIPPED.
- **#63 - `/provider/quotations/[id]` detail page 404.** SHIPPED.
- **`quotation.controller.ts` Zod schema was validating `estimatedDurationDays`.** FIXED.
- **Login flow: customers stayed on current route.** FIXED (routes to `/dashboard` except `/cart/*`).
- **Notification deepLinks pointing at nonexistent routes.** FIXED for `quotation_submitted` and `review_published`.
- **Customer bell was missing entirely.** SHIPPED.
- **Customer nav had no path to Dashboard/My Jobs.** FIXED.
- **Relative timestamps ("5m ago") on lists and bells.** REPLACED with absolute ("24 Sep 2026 @ 7:11 PM").

### Open - priority ordered

**A. Extract `components/shared/NotificationBell.tsx`.** The bell + dropdown is duplicated between `ProviderHeader.tsx` and `MarketingHeader.tsx`. ~90 lines TSX + ~120 lines CSS per side. Extraction is the immediate next refactor.

**B. `/provider` nav "My Leads (0)" hardcoded.** `getPrimaryAction()` returns `0` for the lead count. Needs a lightweight count endpoint or a slice of the existing leads fetch.

**C. Provider quotation withdraw.** API has `POST /quotations/:id/withdraw`; no Web flow. Also blocked on a state-machine limitation: the `LeadAssignment` state machine has no `quoted -> viewed` back-edge, so a withdrawing provider cannot re-quote.

**D. Customer job completion marking.** API has `POST /quote-requests/:qrId/items/:itemId/complete`; no Web UI.

**E. Review submission UI.** API exists; no Web UI.

**F. `/provider/notifications` full-list page.** The bell dropdown shows the last 5; there is no "see all" page.

**G. Admin Web Console (Phase 13c).** Not started.

**H. Payment capture UI.** API endpoints exist; no Web flow.

**I. Google OAuth flow.** Button is disabled. Needs `app/api/auth/google/*` Route Handlers.

**J. `/account/addresses` page does not exist.** Empty-state link on `/cart/submit` targets it.

**K. Cloudinary URL builder for reads.** Blocks rendering attachments and real avatars.

**L. `UPSTASH_REDIS_URL` (HTTP cache) placeholder.** Currently disabled.

**M. `AUTO_PUBLISH_ENABLED` module constant.** Phase 13c moves to `PlatformConfig`.

**N. `Review.providerId` ref metadata.** Should be `'User'`, declared `'ProviderProfile'`.

**O. Cart item `formData` not moderated.**

**P. Worker deep-imports from `@businessplus/api/src/...`.** 4 jobs. Phase 8.5 target.

**Q. `EADDRINUSE` on repeated API restart.**

**R. Old notifications with broken deepLink.** Pre-fix rows keep 404-ing until TTL expires.

---

## 17. NEXT IMMEDIATE STEPS

### Highest priority - Extract shared bell component

Extract `components/shared/NotificationBell.tsx` + `.module.css` from the two headers. Both `ProviderHeader.tsx` and `MarketingHeader.tsx` then import it. ~5 files:

1. `apps/web/src/components/shared/NotificationBell.tsx` (new)
2. `apps/web/src/components/shared/NotificationBell.module.css` (new)
3. `apps/web/src/components/provider/ProviderHeader.tsx` (revise to import)
4. `apps/web/src/components/MarketingHeader.tsx` (revise to import)
5. Delete now-orphaned bell styles from both `.module.css` files

### Then - `/provider/notifications` list page

Small slice. The bell dropdown's "View all" affordance (a footer link) currently absent. Add:
1. `apps/web/src/app/(marketing)/provider/notifications/page.tsx` + `.module.css`

Uses existing `fetchNotifications()`.

### Then - Provider lead count badge

Nav says "My Leads (0)" always. Small slice; may need a tiny API endpoint.

### Then - Customer notification deepLink to a real `/dashboard/reviews/[id]` route

Currently `review_reply_posted` renders as non-navigating. Building the customer review detail page unblocks the click.

### Pre-launch hardening queue

1. Phase 8.5 Worker extraction
2. Google OAuth flow
3. Provider onboarding `/become-a-provider` final polish
4. Admin Web Console (Phase 13c)

---

## 18. CODEBASE RULES (HARD CONSTRAINTS - CRITICAL)

### AI Execution Rules

- **ONE FILE PER TURN** - exception: coupled files (flagged).
- **FULL-FILE OUTPUTS ONLY.**
- **FOLDER / FILE / FULL PATH header** - NEW or EXISTING prefix:
  ```
  FOLDER:   <path>
  FILE:     <filename>
  STATUS:   NEW | EXISTING (revised -- <reason>)
  ```
- **ALWAYS GIVE ABSOLUTE PATHS.** Windows format: `C:\Users\Teju-PC\Desktop\NextJS\businessplus\...`. Also provide the repo-relative path in the same message.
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

**Never use non-ASCII box-drawing or punctuation in file headers.** Every header must be pure ASCII. Use `--` instead of em-dash, `...` instead of ellipsis, straight quotes.

### CSS Module Rules

- **`styles.X` resolves to `string | undefined` under `noUncheckedIndexedAccess`.** JSX `className={styles.X}` accepts this. A helper function with an explicit `: string` return type does NOT. Widen to `string | undefined`.
- **Every class referenced in a TSX module must exist in the companion `.module.css`.**

### Zod Schema Rules

- **A Zod schema is the boundary contract for a handler. When the wire DTO changes, every schema that validates it must change too.** Zod strips unknown keys by default, so a lagging schema silently discards new fields. **When you touch a controller for an unrelated reason, grep the DTO name across the module.**

### Server Action Rules

- **ONLY async functions may be exported.**
- Cookie writes via `cookies()` - Server Actions and Route Handlers only.
- Server Actions must call `revalidatePath('/', 'layout')` - the caller must also `router.refresh()` on success.

### Architecture Rules

- Source-first monorepo. Money always integer minor + ISO code. `cityId` scoping.
- Cross-cutting middleware mounted ONCE at `/api/v1`.
- Static paths BEFORE param paths.
- Mongoose `autoIndex: false`.
- Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`.
- Ownership violations yield 404, not 403.
- **Never declare a local interface to shape an API response.**

### Response Envelope Rules

- All success via `sendSuccess` / `sendCreated` / `sendEmpty` / `sendPaginated`.
- **204 No Content is NOT USED.**
- Handlers behind `authenticate` open with `const user = requireAuth(req);`.

### Web-specific Rules

- **Route groups `(name)` do not appear in URLs.**
- **Recalculate relative import depth on every file move.**
- **Server Component default; Client Component opt-in** with `'use client'`.
- **Always declare `border` explicitly on `<button>` elements.**
- **`<body suppressHydrationWarning>`** on the root layout.
- **Do NOT use `redirect()` from a Server Action if the caller wraps the call in try/catch** - unless the catch re-throws `NEXT_REDIRECT` signals.
- **Layouts that read per-request state need `export const dynamic = 'force-dynamic'`.**
- **No `React.cache()` on user-scoped data that changes mid-session.**
- **Use `useState<boolean>` for pending flags in forms**, not `useTransition`.
- **Native `<select>` dropdown positioning is browser-controlled.** Use segmented buttons for small enumerations; `<select>` + `<optgroup>` is acceptable for grouped lists (city picker).

---

## 19. CRITICAL LESSONS

Phases 1-14 lessons in v20. Session-specific additions:

**239. A Zod schema lagging behind the wire contract causes SILENT data loss.** `quotation.controller.ts` validated `estimatedDurationDays` long after the contract renamed to `estimatedDuration`. Zod stripped the new field on every submission. The `readCreateBody() as CreateQuotationInput` cast defeated the type checker. **Mitigation: whenever a DTO changes, grep every schema that validates it.**

**240. DeepLinks must point at real routes or `null`.** `renderQuotationSubmitted` pointed at `/dashboard/requests/{qrId}/items/{itemId}` -- a route that was never built. Every click 404'd. **Rule: template authors verify the destination route exists before writing the deepLink.**

**241. Absolute timestamps beat relative in a marketplace.** "5m ago" and "2h ago" both read as recent; the exact moment is the decision-making signal. Thumbtack, Angi, Urban Company all show absolute timestamps. **Format: "24 Sep 2026 @ 7:11 PM" (en-GB date + en-US time).**

**242. Bell UI was designed into the wire contract before it was built.** The `Notification` interface in `shared-types/src/notification.ts` has said since Phase 12: "Every notification is stored regardless of channel. Even if the user disabled email and push, an inapp record is created so the header bell badge reflects reality." The contract was correct; the implementation lagged by months. **Lesson: when a contract describes a feature with confidence, that feature is overdue.**

**243. Persist order matters on retried jobs.** In `dispatch()`, email goes first, then in-app persist. On a retry (email transient failure), no in-app row has been created yet, so the retry is clean. The reverse order would duplicate bell rows on every retry.

**244. `git rm` fails on untracked files.** If a file was never committed, `git rm` errors with "pathspec did not match any files." Use plain filesystem deletion (`Remove-Item` on Windows). Check `git status` first.

**245. Windows ESM cross-package value exports don't resolve at runtime.** `DURATION_UNITS` and similar value exports from `@businessplus/shared-types` fail to resolve at runtime in the API workspace. Type-only imports work. Workaround: declare the constant locally with `satisfies` against the shared type.

**246. Only one dropdown open at a time.** Two overlapping dropdowns fight for the same screen space and confuse focus management. Use a single state union (`'bell' | 'avatar' | null`), not two booleans. Outside-click and Escape close the open dropdown; a route change closes it too.

---

## 20. DEVELOPMENT WORKFLOW (PowerShell Recipes)

**Four-terminal rule:**
- Terminal 1: API (`npm run dev --workspace=@businessplus/api`)
- Terminal 2: Web (`npm run dev --workspace=@businessplus/web`)
- Terminal 3: Worker (`npm run dev --workspace=@businessplus/worker`)
- Terminal 4 (scratch): curl, typecheck, git, port-kill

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

**Clear Turbopack cache:**

```powershell
Remove-Item -Recurse -Force 'apps/web/.next' -ErrorAction SilentlyContinue
```

**Typecheck:**

```powershell
npm run typecheck --workspace=@businessplus/web
npm run typecheck --workspace=@businessplus/api
```

**Cleanup utility (idempotent):**

```powershell
npx tsx --env-file=./.env apps/api/src/scripts/cleanup-demo-quotations.ts
```

**Restart after backend changes:** when you change a controller, service, model, or template, restart Terminal 1 (API). The routes and templates are imported at module load; a warm process holds stale versions.

---

## 21. LOCKED ARCHITECTURAL DECISIONS

1-190 in v20. New this session:

**191. The in-app notification channel is persisted by the worker dispatcher, not the enqueue site.** One writer, one source of truth. If the worker is down, nothing works anyway, so this is honest.

**192. Email persists first, in-app second.** Retries on email failure do not duplicate in-app rows.

**193. `BELL_EXEMPT_TYPES` never create in-app rows regardless of preferences.** `account_verified` and `password_changed` are transactional-only; the recipient clicks the link in the email, not the bell.

**194. Bell count is fetched in the Server Component layout, not by a Client Component.** The layout is `force-dynamic`, so every hard navigation ships a fresh count. No client polling.

**195. DeepLinks point at real routes or `null`.** `null` means "no navigation; just refresh the badge." Never a 404.

**196. Timestamps are absolute, formatted as "24 Sep 2026 @ 7:11 PM".** en-GB date + en-US time. Shared helper in `lib/format.ts`.

**197. Customer post-login routes to `/dashboard` UNLESS on `/cart/*`.** The cart exception preserves mid-flow state. Everywhere else, the customer lands on their account home.

**198. Customer nav is role-aware.** Signed-out visitors see the marketing surface. Signed-in customers see their account-first surface (Dashboard / Browse Services / My Jobs). Signed-in providers see their work surface + catalog.

**199. Notification TTL is 90 days.** Industry pattern.

**200. Bell UI is duplicated in both headers pending extraction to `components/shared/NotificationBell.tsx`.** The duplication is bounded and both copies share the same Server Action, fetchers, and `formatDateTime` helper. Drift is caught by typecheck (identical props).

---

## 22. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0-13b complete on the API/worker side. Phase 14 complete on the customer side. Provider Web surface complete including quotations list (with 6 status tabs) and detail pages. Notification system complete: in-app channel added this session (collection, HTTP surface, both bells), absolute timestamps across all lists and bells, role-aware customer nav, EstimatedDuration Zod bug fixed, seed retired. **Next: extract the shared bell component `components/shared/NotificationBell.tsx` from the two header files (currently duplicated) - known issue A.** Follow the ONE FILE PER TURN rule and FOLDER/FILE/STATUS header format. All file headers must be pure ASCII - no box-drawing, no em-dashes, no ellipsis character, no `*/` substrings inside `/* */` comments. Always give absolute Windows paths (`C:\Users\Teju-PC\Desktop\NextJS\businessplus\...`) plus the repo-relative path.

**Context budget:** Start a fresh chat every 8-12 files. Re-paste this document at the top of each new chat.

**Four running processes required:** API (T1), Web (T2), Worker (T3), Scratch (T4). The worker is the silent failure mode - if leads or notifications don't appear after a submission, check Terminal 3 first.

**Restart rules:** After any change to a controller, service, model, route, or template on the API side, restart Terminal 1. After any change to a layout, Server Component, or Server Action on the Web side, restart Terminal 2. The `.next` cache occasionally holds stale Server Component trees - clear it with `Remove-Item -Recurse -Force 'apps/web/.next'` if a page renders with pre-change data after restart.

**Next handoff trigger:** After the shared bell extraction lands plus one of the "Then" items in §17 (provider notifications list page, provider lead count badge, or customer review-detail page), produce `handoff_v22.md`.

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
2. `handoff_v21.md` at the repo root (delete `handoff_v20.md`)

---

*End of handoff v21.0. Phases 0-13b complete (API/worker). Phase 14 complete (customer Web). Provider Web surface extended with quotations list + detail. Notification system now has all three channels the wire contract describes -- email, in-app, and (future) push. Both provider and customer surfaces have a working bell. Absolute timestamps replace relative across lists and bells. Role-aware customer navigation closes the "no path to dashboard" gap. Critical new rules: a Zod schema lagging behind a wire DTO silently strips fields at the boundary; deepLinks must point at real routes or `null`; absolute timestamps beat relative in a marketplace. Bell UI duplication is the immediate follow-up refactor. Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, nothing else in the message.*