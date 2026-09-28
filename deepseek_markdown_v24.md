# BusinessPlus - Context Handoff File v22

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 22.0 | Last updated: End of review system (customer submission + provider reply), notification inbox pages, shared bell extraction.
> Save as `handoff_v22.md` at the repo root. Delete `handoff_v21.md`. This is the ONLY handoff file you need.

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
10. Notification System
11. Phases 5-13b + Phase 14 Customer Slices
12. Provider Web Surface
13. Customer Review Surface
14. Provider Review Reply Surface
15. Customer Review Submission
16. EstimatedDuration Contract Change + Zod Bug Fix
17. Session Resilience + Auth Modal Routing
18. Known Issues / Open Items
19. Next Immediate Steps
20. Codebase Rules (Hard Constraints - Critical)
21. Critical Lessons
22. Development Workflow (PowerShell Recipes)
23. Locked Architectural Decisions
24. Resume Instructions

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries - NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle - no redeploy.

**Two-role model:** every authenticated user has exactly one role - `'customer'`, `'provider'`, or `'admin'`.

**End-to-end marketplace loop:** customer browses -> cart -> submits quote request -> matching engine assigns providers -> provider logs in, opens lead, submits quotation -> customer sees quotation, accepts -> provider sees WON state -> **customer submits review on completed job -> provider replies once -> customer reads reply via notification deep-link**.

**Notification system complete on all three channels the wire contract describes:**
- **Email** (Phase 12, SMTP-unconfigured in dev; console fallback)
- **In-app** (the `notifications` collection, HTTP surface, bell UI, inbox pages)
- **Push** (Phase 15 - not started)

**Three Web surfaces exist:**
- **Customer:** browse, cart, submit, dashboard, jobs, quotations, **reviews list + detail + submission form**, **notifications inbox**, bell
- **Provider:** dashboard, leads, lead detail, quotations list + detail, **reviews list + detail + reply form**, **notifications inbox**, profile editor, bell
- **Admin:** not yet built (Phase 13c)

**Admin design decision (locked):** admin is ONE responsive surface for desktop + mobile.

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
├── handoff_v22.md                     <- THIS FILE
│
├── packages/
│   ├── shared-types/                  (Notification, Review, EstimatedDuration)
│   ├── shared-config/
│   └── ui-tokens/
│
└── apps/
    ├── api/                           PHASES 1-13b + v21 + v22
    │   ├── api/index.ts
    │   ├── .cleanup/
    │   └── src/
    │       ├── app.ts, index.ts
    │       ├── routes/index.ts        MOUNTS ALL ROUTERS
    │       ├── config/{env,database,redis}.ts
    │       ├── shared/
    │       │   ├── core/{ApiError,ApiResponse,asyncHandler}.ts
    │       │   ├── middleware/{errorHandler,notFound,requestContext,validate,authenticate,authorize,geoContext}.ts
    │       │   ├── moderation/moderate.ts
    │       │   ├── queue/bullmq-producer.ts
    │       │   ├── models/            22 models
    │       │   │   ├── Review.model.ts              (hasProviderReply, providerReply subdoc, flags[])
    │       │   │   ├── Notification.model.ts        (TTL 90d)
    │       │   │   ├── NotificationPreferences.model.ts
    │       │   │   ├── Quotation.model.ts
    │       │   │   └── ...
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── auth, geo, address, catalog, cart, quote-request
    │       │   ├── matching, provider, admin, subscription
    │       │   ├── quotation/
    │       │   ├── notification/
    │       │   │   ├── notification.templates.ts    REVISED v22 (review deepLinks)
    │       │   │   ├── notification.repository.ts
    │       │   │   ├── notification.service.ts
    │       │   │   ├── notification-inbox.service.ts
    │       │   │   ├── notification.controller.ts
    │       │   │   ├── notification.routes.ts
    │       │   │   └── notification-preferences.repository.ts
    │       │   ├── review/             COMPLETE (8 endpoints)
    │       │   ├── payment, upload
    │       │   └── ...
    │       └── scripts/
    │           ├── seed-{admin,geo,catalog,providers,config}
    │           ├── cleanup-demo-quotations.ts
    │           └── smoke-*.ts
    │
    ├── worker/                        RUNNING
    │
    ├── web/                           PHASE 14 + provider + bell + reviews + notifications
    │   ├── .env.local
    │   └── src/
    │       ├── proxy.ts
    │       ├── lib/
    │       │   ├── api.ts
    │       │   ├── auth.ts
    │       │   ├── catalog.ts
    │       │   ├── session.ts
    │       │   ├── cities.ts, city.ts
    │       │   ├── cart.ts, address.ts, cloudinary.ts
    │       │   ├── quote-request.ts, quotation.ts
    │       │   ├── provider.ts
    │       │   ├── geo.ts
    │       │   ├── notifications.ts
    │       │   ├── review.ts             REVISED v22 (3 fetchers: fetchReview, fetchMyReviews, fetchProviderReviews)
    │       │   ├── format.ts
    │       │   └── actions/
    │       │       ├── auth.action.ts
    │       │       ├── city.action.ts
    │       │       ├── cart.action.ts
    │       │       ├── address.action.ts
    │       │       ├── quote-request.action.ts
    │       │       ├── quotation.action.ts
    │       │       ├── provider.action.ts
    │       │       ├── catalog.action.ts
    │       │       ├── notification.action.ts
    │       │       └── review.action.ts  NEW v22 (createReview + replyToReview)
    │       ├── app/(marketing)/
    │       │   ├── (homepage)/
    │       │   ├── (standard)/
    │       │   │   ├── layout.tsx
    │       │   │   ├── catalog/, services/, cart/, become-a-provider/
    │       │   │   ├── notifications/    NEW v22 (customer inbox)
    │       │   │   │   ├── page.tsx
    │       │   │   │   └── page.module.css
    │       │   │   └── dashboard/
    │       │   │       ├── page.tsx + page.module.css
    │       │   │       ├── jobs/
    │       │   │       │   ├── page.tsx + page.module.css
    │       │   │       │   └── [id]/
    │       │   │       │       ├── page.tsx  REVISED v22 (ReviewForm integration)
    │       │   │       │       └── page.module.css  REVISED v22 (.reviewFormWrap)
    │       │   │       └── reviews/     NEW v22 (customer review surface)
    │       │   │           ├── page.tsx          (list)
    │       │   │           ├── page.module.css
    │       │   │           └── [id]/
    │       │   │               ├── page.tsx      (detail)
    │       │   │               └── page.module.css
    │       │   └── provider/
    │       │       ├── layout.tsx
    │       │       ├── page.tsx + page.module.css
    │       │       ├── leads/...
    │       │       ├── quotations/...
    │       │       ├── notifications/   NEW v22 (provider inbox)
    │       │       │   ├── page.tsx
    │       │       │   └── page.module.css
    │       │       ├── reviews/         NEW v22 (provider review reply surface)
    │       │       │   ├── page.tsx          (list)
    │       │       │   ├── page.module.css
    │       │       │   └── [id]/
    │       │       │       ├── page.tsx      (detail + reply form)
    │       │       │       └── page.module.css
    │       │       └── profile/...
    │       └── components/
    │           ├── MarketingHeader.tsx      REVISED v22 (shared bell + Reviews nav)
    │           ├── MarketingHeader.module.css  REVISED v22
    │           ├── shared/                  NEW v22
    │           │   ├── NotificationBell.tsx    (variant prop + viewAllHref)
    │           │   └── NotificationBell.module.css
    │           ├── provider/
    │           │   ├── ProviderHeader.tsx   REVISED v22 (shared bell, Reviews nav)
    │           │   ├── ProviderHeader.module.css
    │           │   ├── LeadRow.tsx + .module.css
    │           │   ├── ProviderProfileForm.tsx
    │           │   ├── QuotationForm.tsx
    │           │   ├── QuotationRow.tsx + .module.css
    │           │   ├── ReviewReplyForm.tsx       NEW v22
    │           │   └── ReviewReplyForm.module.css NEW v22
    │           ├── dashboard/
    │           │   ├── JobRow.tsx + .module.css
    │           │   ├── QuotationCard.tsx
    │           │   ├── ReviewForm.tsx       NEW v22
    │           │   └── ReviewForm.module.css NEW v22
    │           └── marketing/...
    │
    └── mobile/                        skeleton - Phase 15
```

---

## 4. PHASE COMPLETION STATUS

### COMPLETE

- Phases 0-13b
- smoke-credits 41/41, smoke-quotation 31/31, smoke-quotation-customer 36/36, smoke-payment 33/33, smoke-review 65/65, smoke-notification 58/58
- Phase 14 customer Web (Slices 1-6, A.2, B, C)
- Provider Web surface (dashboard, leads, lead detail, quotations list + detail, profile editor)
- EstimatedDuration contract change + Zod controller bug fix
- Seed retirement
- Notification system - in-app channel
- **Shared bell extraction (Known Issue A closed)** - v22
- **Provider + customer notification inbox pages** - v22
- **"View all notifications" affordance on both bells** - v22
- **Customer review list + detail pages** - v22
- **"Reviews" nav item in customer + provider headers** - v22
- **`renderReviewReply` deepLink flipped to `/dashboard/reviews/{id}`** - v22
- **`renderReviewPublished` deepLink sharpened to `/provider/reviews/{id}`** - v22
- **Provider review reply surface (list + detail + inline reply form)** - v22
- **Customer review submission form (integrated into `/dashboard/jobs/[id]`)** - v22

### NOT STARTED

- Admin Web Console (Phase 13c)
- Phase 8.5 - Shared-Matching Extraction
- Phase 15 - Mobile
- Push notifications
- Google OAuth flow
- Payment capture UI
- Customer job completion marking (Known Issue D)
- Customer review edit/delete UI
- Provider review flag UI
- `/account/addresses` page
- Cloudinary URL builder for reads

---

## 5. ROUTE AGGREGATOR (API)

`apps/api/src/routes/index.ts`:

- Global: `routes.use(optionalAuthenticate)` -> `routes.use(geoContext)`
- Mounted: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`, `/provider`, `/admin/matching`, `/quotations`, `/payments`, `/reviews`, `/uploads`, `/notifications`
- Commented future: `/subscriptions`, `/admin`

**Rules:** Cross-cutting middleware mounted ONCE at `/api/v1`. Handlers read `req.geo!`. Middleware order: `authenticate -> authorize('role') -> validateBody/Query/Params -> handler`. Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`. Static paths before param.

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. public - auth - provider - customer - admin

**Auth:** POST `/auth/register`, `/auth/login`, `/auth/google`, `/auth/refresh`, `/auth/logout`; GET `/auth/me`; POST `/auth/forgot-password`, `/auth/reset-password`, `/auth/change-password`

**Geo & Address:** GET `/geo/countries`, `/geo/cities`; GET/POST `/addresses`; GET/PATCH/DELETE `/addresses/:id`

**Catalog:** GET `/catalog/categories`, `/catalog/categories/:slug`, `/catalog/services?city=`, `/catalog/services/:slug`, `/catalog/banners/:slot`

**Cart:** GET `/cart`; POST `/cart/items`, `/cart/clear`; PATCH/DELETE `/cart/items/:itemId`

**Quote Requests:** POST/GET `/quote-requests`; GET `/quote-requests/:id`; POST `/quote-requests/:qrId/items/:itemId/complete`

**Provider:** GET/PATCH `/provider/profile`; GET `/provider/leads`; GET `/provider/leads/:id`; POST `/provider/leads/:id/decline`; POST `/provider/quotations`; GET `/provider/quotations` (`?status=`); GET `/provider/quotations/:id`

**Admin:** POST `/admin/matching/rerun`

**Customer Quotations:** GET `/quote-requests/:qrId/items/:itemId/quotations`; POST `/quotations/:id/view`; PATCH `/quotations/:id/best-value`; POST `/quotations/:id/reject`, `/quotations/:id/accept`

**Payments:** POST `/payments/credits/purchase`, `/payments/subscriptions/checkout`, `/payments/webhook`; GET `/payments/orders`, `/payments/orders/:id`, `/payments/return/:flow/:orderId`, `/payments/cancel/:flow/:orderId`

**Reviews:** POST `/reviews` (customer); GET `/reviews/me` (customer); GET `/reviews?providerId=<id>` (public); GET `/reviews/:id` (any auth); PATCH/DELETE `/reviews/:id` (customer); POST `/reviews/:id/reply` (provider); POST `/reviews/:id/flag` (provider|admin)

**Uploads:** POST `/uploads/sign`

**Notifications:** GET `/notifications` (paginated, `?page=&pageSize=&unreadOnly=`), `/notifications/unread-count`, `/notifications/preferences`; POST `/notifications/mark-read` (`{ ids?: string[] }`, omitted = all); PATCH `/notifications/preferences`

---

## 7. WIRE CONTRACTS (KEY DTOs)

**Envelope:** `{ success: true; data: T; message: string } | { success: false; data: null; message: string; errors?: readonly string[] }`

**Pagination:** `{ items, page, pageSize, totalItems, totalPages, hasNextPage, hasPrevPage }`

**Money:** `{ amountMinor: number; currency: 'AED' | 'USD' | 'NPR' }`

**EstimatedDuration:** `{ readonly value: number; readonly unit: 'hours' | 'days' | 'weeks' | 'months' }`

**Notification:**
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

**Review:**
```ts
interface Review {
  readonly id: string;
  readonly customerId: string;         // User ObjectId
  readonly providerId: string;         // User ObjectId (NOT a display name)
  readonly quoteRequestId: string;
  readonly refNumber: string;          // "REF-JB00007"
  readonly itemId: string;
  readonly quotationId: string;
  readonly serviceName: string;        // snapshot
  readonly serviceSlug: string;        // snapshot
  readonly rating: number;             // 1-5 integer
  readonly body: string | null;
  readonly photoPublicIds: readonly string[];
  readonly hasProviderReply: boolean;  // denormalized flag
  readonly providerReply: ReviewReply | null;
  readonly status: ReviewStatus;
  readonly publishedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}
type ReviewStatus = 'pending' | 'published' | 'flagged' | 'rejected' | 'removed';
interface ReviewReply {
  readonly id: string;
  readonly providerId: string;
  readonly body: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}
```

**CreateReviewInput:** `{ quotationId: string; rating: number; body?: string; photoPublicIds?: readonly string[] }`

**Web-side import rule:** ALWAYS use the shared type from `@businessplus/shared-types`. NEVER declare a local interface to shape an API response.

---

## 8. ENVIRONMENT VARIABLES

**Root `.env`** - read by API and Worker. **`apps/web/.env.local`** - Web only.

**API + Worker required:** `NODE_ENV`, `MONGODB_URI`, `MONGODB_DB_NAME`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`.

**Queue (LIVE):** `WORKER_REDIS_URL`.

**Cloudinary (LIVE):** `CLOUDINARY_CLOUD_NAME=zdjqufbs`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_UPLOAD_FOLDER=businessplus`.

**Web:** `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:5000/api/v1` (note `127.0.0.1`, not `localhost`).

**Not configured in dev:** `SMTP_HOST` (email -> console fallback in Terminal 3).

---

## 9. TEST DATA & CREDENTIALS

**Accounts:**
- **Customer:** `customer@test.local` / `password123`
- **Provider 1 (Rajesh/Aisha):** `provider1@test.local` / `password123`
- **Provider 2:** `provider2@test.local` / `password123`
- **Providers 3-6:** `provider3`..`provider6` @test.local / `password123`
- **Admin:** `admin@businessplus.local` / `ChangeMe123!`

**DATA CAVEAT:** All data in the DB reflects genuine user actions. `seed-demo-quotations.ts` was deleted. `cleanup-demo-quotations.ts` remains as a permanent utility.

**Geo:** `AE` (AED), `US` (USD), `NP` (NPR). Cities: Dubai `6aaae34f28f2c7fb254d640f`, Abu Dhabi `6aaae34f28f2c7fb254d6410`, Kathmandu `6aaae34f28f2c7fb254d6411`, NYC.

**Catalog:** `cleaning`, `plumbing`, `maintenance`. Deep Cleaning `6aaaef3a28f2c7fb254dc26e`. Plumbing Repair `6aaaef3b28f2c7fb254dc274`.

**PlatformConfig:** singleton `_id: 'singleton'` (`platformMode: 'launch'`, `defaultCitySlug: 'dubai'`, `defaultCurrency: 'AED'`).

**Reference format:** `REF-JB` + 5-digit zero-padded seq.

---

## 10. NOTIFICATION SYSTEM

### Architecture

Three channels, one producer chain:

```
domain event
  └─> notification.service.dispatch()
        ├─> email        (SMTP or console fallback)
        └─> insertNotification()  (the notifications collection)
```

Worker-side (`notification.job.ts`) calls `sendNotification()`. Producer sites enqueue on the `notifications` queue.

### Files

**API:**
- `shared/models/Notification.model.ts` - TTL 90 days, 4 indexes
- `modules/notification/notification-preferences.repository.ts`
- `modules/notification/notification.repository.ts`
- `modules/notification/notification.service.ts`
- `modules/notification/notification-inbox.service.ts`
- `modules/notification/notification.controller.ts`
- `modules/notification/notification.routes.ts`
- `modules/notification/notification.templates.ts` - **REVISED v22** (both review deepLinks)

**Web:**
- `lib/notifications.ts` (three fetchers)
- `lib/actions/notification.action.ts` (`markNotificationsRead`)
- `components/shared/NotificationBell.tsx` + `.module.css` - **shared component** with `variant: 'provider' | 'marketing'` and `viewAllHref?: string | null`
- `components/provider/ProviderHeader.tsx` - passes `viewAllHref="/provider/notifications"`
- `components/MarketingHeader.tsx` - passes `viewAllHref="/notifications"`
- `app/(marketing)/provider/notifications/page.tsx` + `.module.css`
- `app/(marketing)/(standard)/notifications/page.tsx` + `.module.css`

### Design decisions

**Persist order: email first, then in-app.** Retries on email failure do not duplicate in-app rows.

**BELL_EXEMPT_TYPES:** `account_verified` and `password_changed` never create bell rows.

**Bell count fetched in the layout, not the client.** Layouts are `force-dynamic`; every hard navigation ships fresh values. No client polling.

**TTL 90 days.**

**DeepLinks point at real routes or `null`.**

### Current deepLink status

| Template | Destination | Status |
|---|---|---|
| `renderLeadAssigned` | `/provider/leads/{assignmentId}` | real |
| `renderQuotationSubmitted` | `/dashboard/jobs/{qrId}` | real |
| `renderQuotationAccepted` | `/provider/quotations/{id}` | real |
| `renderQuotationRejected` | `/provider/quotations/{id}` | real |
| `renderReviewPublished` | `/provider/reviews/{id}` | **real (sharpened v22)** |
| `renderReviewReply` | `/dashboard/reviews/{id}` | **real (flipped v22)** |
| `renderSubscriptionExpiring` | `null` | no route yet |
| `renderSubscriptionExpired` | `null` | same |
| `renderCreditsLow` | `null` | no route yet |
| `renderEmailVerification` | `null` | transactional-only |
| `renderPasswordReset` | `null` | transactional-only |
| `renderWelcome` | `/provider` or `/dashboard` | real |
| `renderLeadDigest` | `/provider/leads` | real |

**Old rows keep old deepLinks.** Pre-fix rows 404 until TTL expires.

### Two-inbox architecture (locked v22)

Two role-scoped URLs, not one role-agnostic URL:
- `/notifications` - customer inbox, `(standard)` chrome
- `/provider/notifications` - provider inbox, provider chrome

Rationale: chrome differs by role throughout the app; a single URL forces one role into the other's chrome. Precedent: Upwork, Urban Company.

---

## 11. PHASES 5-13b + PHASE 14 CUSTOMER SLICES

Refer to handoff v21 (in git history). Unchanged. Covers: authentication, geo/city, catalog, cart, quote request submission, matching engine, provider profiles, quotations (submission + customer decision), payments, uploads.

---

## 12. PROVIDER WEB SURFACE

### Pages

| Route | Purpose |
|---|---|
| `/provider` | Dashboard: 4 KPI cards + 5 recent leads |
| `/provider/leads` | List with state tabs (URL-as-state) |
| `/provider/leads/[id]` | Lead detail + QuotationForm |
| `/provider/quotations` | List with 6 status tabs |
| `/provider/quotations/[id]` | Read-only detail |
| `/provider/reviews` | **v22** - list of received reviews |
| `/provider/reviews/[id]` | **v22** - detail + inline reply form |
| `/provider/profile` | Profile editor |
| `/provider/notifications` | **v22** - inbox |

### Provider header

Client Component. Nav order: Dashboard / Leads / Quotations / Reviews / Profile. Two dropdowns (bell + avatar), single-state union `'bell' | 'avatar' | null`.

---

## 13. CUSTOMER REVIEW SURFACE (NEW v22)

### Pages

| Route | Purpose |
|---|---|
| `/dashboard/reviews` | List with 3 sort tabs (Recent / Highest rated / Lowest rated), URL-as-state pagination |
| `/dashboard/reviews/[id]` | Detail: stars, body, provider reply card, back link to job |

### Fetchers

- `fetchReview(id)` - `GET /reviews/:id` - 401/404 -> null
- `fetchMyReviews(query)` - `GET /reviews/me` - 401/403 -> null
- `fetchProviderReviews(providerId, query)` - `GET /reviews?providerId=<id>` - public, 401/403/404 -> null

### Known gaps

- **No provider name in DTO.** `Review.providerId` is a User ObjectId. The mockup shows the provider's business name; list pages render `serviceName` instead. Requires DTO enrichment (future API change).
- **No photo rendering.** `photoPublicIds` counted, not rendered (Cloudinary URL builder for reads missing - Known Issue K).
- **No comments thread.** `ReviewComment` exists in shared-types as a future surface.
- **No edit/delete UI.** `PATCH /reviews/:id` and `DELETE /reviews/:id` exist; no Web flow.

---

## 14. PROVIDER REVIEW REPLY SURFACE (NEW v22)

### Pages

| Route | Purpose |
|---|---|
| `/provider/reviews` | List of received reviews with two-state pill: "Awaiting reply" (amber) / "Replied" (green) |
| `/provider/reviews/[id]` | Detail + inline reply form when not yet replied; read-only ReplyCard when replied |

### Files

- `lib/actions/review.action.ts` - `replyToReview(reviewId, body)` Server Action
- `components/provider/ReviewReplyForm.tsx` + `.module.css` - Client Component
- `components/provider/ProviderHeader.tsx` - "Reviews" nav item added

### Data source

`GET /reviews?providerId=<id>` (public). Service forces `status: 'published'` on the query, so the list only shows reviews the provider can reply to. This matches the `replyToReview` service precondition ("cannot reply to non-published review").

### The replies-once model

- `hasProviderReply === false` -> show the reply form
- `hasProviderReply === true` -> show the existing reply card, no form

Replies are **permanent** (no edit/delete endpoint on the API).

### The subtitle reference is plain text

`/provider/reviews/[id]` renders the review's `refNumber` as plain text in the subtitle. An earlier revision linked to `/provider/leads/${itemId}` -- a 404, because `itemId` is a quote-request-item id, not a lead-assignment id. There is no direct link from a review back to the lead assignment. If a future `Review` DTO change adds `assignmentId`, the reference can become a link again.

---

## 15. CUSTOMER REVIEW SUBMISSION (NEW v22)

### The form

`components/dashboard/ReviewForm.tsx` + `.module.css` - Client Component. Two states:
- **Closed:** "Leave a review" outline button
- **Open:** heading + star picker + textarea + Cancel/Submit actions

Owns its own `isOpen`. Star picker uses `role="radiogroup"` with `role="radio"` buttons; hover preview via `hoverRating` state. Submission calls `createReview` Server Action; on success, `router.push('/dashboard/reviews/{id}')`.

### Integration point

`/dashboard/jobs/[id]/page.tsx` renders `<ReviewForm>` for each item that has an **accepted quotation** whose review has not yet been submitted. The page fetches `fetchMyReviews({ pageSize: 100 })` in parallel with the per-item quotation fetches and builds a `Set<string>` of `quotationId`s that already have a non-removed review (removed reviews free the API's unique index key, allowing re-review).

### The API's real precondition

`POST /reviews` requires:
1. The quotation exists and belongs to the caller.
2. The quotation is in an accepted / completed state.
3. No existing review on this quotation.

If the API rejects, the form surfaces `error.message` inline. **The most likely rejection is precondition 2 -- the job item is not marked complete (Known Issue D).** The API's error message will describe the actual reason.

### Known gaps

- **No job-completion marking UI.** `POST /quote-requests/:qrId/items/:itemId/complete` exists but no Web flow calls it. If the API requires completion before review, review submission is effectively blocked until completion ships.
- **No photo upload.** `photoPublicIds` is supported by the API; the form does not accept file input.
- **No edit/delete UI.** Same as Section 13.

---

## 16. ESTIMATEDDURATION CONTRACT CHANGE + ZOD BUG FIX

### Contract

Old: `estimatedDurationDays: number | null`.
New: `EstimatedDuration { readonly value: number; readonly unit: DurationUnit; }` where `DurationUnit = 'hours' | 'days' | 'weeks' | 'months'`.

### The bug (fixed v21)

`quotation.controller.ts` still validated `estimatedDurationDays` long after the rename. Zod strips unknown keys by default. Every submission silently dropped the new field; the service inserted `estimatedDuration: null`.

**Fix:** `quotation.controller.ts` carries `estimatedDuration: estimatedDurationSchema.optional()`.

**Rule:** A Zod schema lagging behind the wire contract causes SILENT data loss at the boundary. Whenever a DTO changes, grep every schema that validates it.

### Runtime workaround

`DURATION_UNITS` exported as a value from `@businessplus/shared-types` failed Node ESM resolution. **Workaround:** declare `DURATION_UNIT_LITERALS` locally wherever a runtime array is needed, guarded with `as const satisfies readonly DurationUnit[]`.

---

## 17. SESSION RESILIENCE + AUTH MODAL ROUTING

### Middleware

`proxy.ts` injects `x-fresh-access-token` on successful refresh; `lib/api.ts` reads it before falling back to the cookie.

### Auth modal post-login routing

- `role === 'provider'` -> `router.push('/provider')`
- `role === 'admin'` -> `router.push('/dashboard')` (temporary)
- `role === 'customer'` -> `router.push('/dashboard')` UNLESS on `/cart/*`, in which case `router.refresh()`

### Role-aware nav

| Viewer | Left-nav |
|---|---|
| Signed out | `Change City · Categories · FAQ · Blog` |
| Customer | `Change City · Dashboard · Browse Services · My Jobs · Reviews` |
| Provider | `Change City · Dashboard · Browse Services` |
| Admin | Falls through to customer |

---

## 18. KNOWN ISSUES / OPEN ITEMS

### Closed this session (v22)

- **Known Issue A - bell duplication.** Extracted to `components/shared/NotificationBell.tsx`.
- **Bell "View all" affordance.** Added `viewAllHref` prop + `.viewAllLink` CSS.
- **Orphaned provider notifications page.** Reachable from provider bell.
- **Customer bell had no "View all" link.**
- **`renderReviewReply` deepLink was `null`.** Flipped.
- **`renderReviewPublished` deepLink fell back to `/provider/profile`.** Sharpened to the review.
- **No customer review surface.** List + detail pages shipped.
- **"Where is review to reply?" gap.** Provider review reply surface shipped.
- **No customer review submission UI.** Form shipped + integrated into job detail page.

### Open - priority ordered

**A. Customer job completion marking (Known Issue D).** API has `POST /quote-requests/:qrId/items/:itemId/complete`; no Web UI. **This may be blocking review submission if the API requires completion before allowing a review.**

**B. `/provider` nav "My Leads (0)" hardcoded.** `getPrimaryAction()` returns `0`. Needs a count endpoint or a slice of the leads fetch.

**C. Provider name in Review DTO.** `Review.providerId` is a User ObjectId. Enriching the DTO with `providerName` (and possibly `customerName` for provider-side list) would let the review surfaces match the mockups. Requires API change + service update.

**D. Provider quotation withdraw.** API has `POST /quotations/:id/withdraw`; no Web flow. Blocked on state-machine limitation (no `quoted -> viewed` back-edge).

**E. Customer review edit / delete UI.** API supports both; no Web flow.

**F. Provider review flag UI.** API supports `POST /reviews/:id/flag`; no Web flow.

**G. Admin Web Console (Phase 13c).**

**H. Payment capture UI.**

**I. Google OAuth flow.**

**J. `/account/addresses` page.**

**K. Cloudinary URL builder for reads.** Blocks photo rendering in reviews and real avatars.

**L. `UPSTASH_REDIS_URL` (HTTP cache) placeholder.**

**M. `AUTO_PUBLISH_ENABLED` module constant.**

**N. `Review.providerId` ref metadata.** Should be `'User'`, declared `'ProviderProfile'`.

**O. Cart item `formData` not moderated.**

**P. Worker deep-imports from `@businessplus/api/src/...`.**

**Q. `EADDRINUSE` on repeated API restart.**

**R. Old notifications with broken deepLink.** Pre-fix rows 404 until TTL expires.

**S. Review DTO does not carry `assignmentId`.** Prevents the provider review detail page from linking the reference number back to the lead assignment. See Section 14.

---

## 19. NEXT IMMEDIATE STEPS

### Highest priority - Customer job completion marking

The API supports `POST /quote-requests/:qrId/items/:itemId/complete`. Without a Web UI, review submission may be blocked (if the API requires the item to be completed before accepting a review). **Verify by attempting a review submission; if it fails with a completion-related error, this is the blocker.**

Slice shape:
1. `lib/actions/quote-request.action.ts` - add `markItemComplete(qrId, itemId)`
2. `components/dashboard/CompleteJobButton.tsx` - Client Component
3. `(standard)/dashboard/jobs/[id]/page.tsx` - render the button on accepted items
4. `page.module.css` - minor additions

### Then - `Review.providerId` DTO enrichment

Add `providerName` (resolved at read time) to the `Review` DTO so the review surfaces match the mockups. Requires:
1. `shared-types/src/review.ts` - add `providerName: string`
2. `apps/api/src/modules/review/review.service.ts` - resolve the name from `ProviderProfile` during list/detail
3. Web list pages - use `review.providerName` instead of `serviceName` in the title slot

### Then - `/provider` lead count badge (Known Issue B)

### Then - Admin Web Console (Phase 13c) - major slice

### Pre-launch hardening queue

1. Phase 8.5 Worker extraction
2. Google OAuth flow
3. Provider onboarding `/become-a-provider` final polish
4. Admin Web Console (Phase 13c)

---

## 20. CODEBASE RULES (HARD CONSTRAINTS - CRITICAL)

### AI Execution Rules

- **ONE FILE PER TURN.**
- **FULL-FILE OUTPUTS ONLY.**
- **FOLDER / FILE / FULL PATH header** - NEW or EXISTING prefix.
- **ABSOLUTE PATHS.** Windows format: `C:\Users\Teju-PC\Desktop\NextJS\businessplus\...`. Also provide the repo-relative path.
- **VERIFY EVERY STEP** with typecheck.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't exist.
- **NO ESSAYS.** Short design notes only.
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Single fenced markdown block, **4-backtick outer fence**, fence closed, nothing else in the message.

### TypeScript Rules

- `strict: true`, all flags. `noUnusedLocals` and `noUnusedParameters` on.
- Underscore prefix honored ONLY on parameters. **A `_` prefix on a type alias or variable does NOT exempt it from `noUnusedLocals`.**
- String literal unions over `enum`. `import type` for type-only. `readonly` on every field. Discriminated unions. Never `any`.
- **`import type` vs value import discipline:** `Types.ObjectId` as TYPE -> `import type`. `new Types.ObjectId()` as VALUE -> `import { Types }`.

### JSDoc Comment Rules - CRITICAL

**Never write `*/` inside a `/* ... */` comment.**

**Never use non-ASCII box-drawing or punctuation in file headers.** Use `--` instead of em-dash, `...` instead of ellipsis, straight quotes.

### CSS Module Rules

- **`styles.X` resolves to `string | undefined` under `noUncheckedIndexedAccess`.** JSX accepts this; a helper function with an explicit `: string` return type does NOT.
- **Every class referenced in a TSX module must exist in the companion `.module.css`.**
- **A `page.tsx` that imports `./page.module.css` REQUIRES a sibling `page.module.css` at the same path.** A missing file is a Build Error, not a runtime warning.

### Zod Schema Rules

- **A Zod schema is the boundary contract for a handler. When the wire DTO changes, every schema that validates it must change too.** Zod strips unknown keys by default, so a lagging schema silently discards new fields. Whenever you touch a controller for an unrelated reason, grep the DTO name across the module.

### Server Action Rules

- **ONLY async functions may be exported.**
- Cookie writes via `cookies()` - Server Actions and Route Handlers only.
- Server Actions must call `revalidatePath('/', 'layout')` - the caller must also `router.refresh()` on success (or `router.push()` for navigation).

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
- **Native `<select>` dropdown positioning is browser-controlled.**

---

## 21. CRITICAL LESSONS

Phases 1-14 lessons in v20. v21 lessons in v21. Session-specific additions:

**247. A page file at the wrong path is a silent 404, not an error.** Saving the list page content into `[id]/page.tsx` (the deeper folder) instead of `reviews/page.tsx` (the sibling) produced a hard 404 with no build error. Next.js compiled the file; it just routed to the wrong URL. **Mitigation:** when a Next.js route tree has both `page.tsx` and `[id]/page.tsx`, verify the file content matches the folder depth. A `fetchMyReviews` (plural) import in a `[id]/page.tsx` is a red flag.

**248. A `page.tsx` that imports `./page.module.css` requires a sibling `page.module.css`.** Missing it is a Build Error, not a silent regression. The corollary to Lesson #188 (unused CSS classes are silent) -- but the missing MODULE is loud. Check both directions when moving files between routes.

**249. Two-inbox is the correct shape for a role-scoped marketplace.** Different chrome per role throughout the app. A single `/notifications` URL would force one role into the other's chrome. Precedent: Upwork, Urban Company.

**250. A "shared component" refactor needs a controlled interface, not internal state.** The bell could have owned its own `isOpen` state, but the provider header needs to enforce the "only one dropdown at a time" invariant. A controlled interface (`isOpen` + `onToggle` + `onClose` as props) is the only design that lets the parent own that constraint. **Rule: any component that renders inside a multi-dropdown header is controlled.**

**251. `noUnusedLocals` catches type-only aliases too.** `type _Unused = SomeType;` still trips the linter -- the `_` prefix exemption applies only to parameters. If a type import exists only for documentation, either use it (`satisfies`, a runtime value, a return type) or delete it.

**252. The bell dropdown's empty state is variant-specific.** Provider: "New leads, quotations, and updates will show up here." Customer: "New quotations, replies, and updates will show up here." A generic message reads wrong on at least one side. Same shape, different copy, driven by a `variant` prop.

**253. A `deepLink` on a template fires a full page load on click.** The bell click handler uses `window.location.href`, not `router.push`. A template's deepLink change takes effect on the FIRST click for a NEW notification row; old rows keep their stored (old) deepLink until TTL. **Backfill migrations are a separate concern from template fixes.**

**254. Review submission may be blocked by an earlier lifecycle step.** The API's `POST /reviews` requires an accepted/completed quotation. If the job item is not marked complete (Known Issue D), the API rejects. The form surfaces the error inline; nothing crashes. But the feature is not usable end-to-end until completion marking ships.

**255. "Where is X?" is a signal, not a question.** The user asked "where is review to reply?" -- meaning the FEATURE existed in the API but not in the UI. That's the same shape as "the contract was correct; the implementation lagged by months" (Lesson #242). **Rule: when a user asks where a thing is, check the wire contract first -- if the API supports it and the UI does not, that's a feature gap, not a navigation bug.**

**256. Subtitle links in Server Components need verification against the DTO's actual fields.** The provider review detail page linked its subtitle reference to `/provider/leads/${review.itemId}` -- a 404, because `itemId` is a quote-request-item id, not a lead-assignment id. The `Review` DTO does not carry `assignmentId`. **Rule: when adding a link to a Server Component, verify the target route accepts the id you have on hand.**

**257. `router.push()` after a Server Action needs the action to have completed its revalidation.** `createReview` calls `revalidatePath('/', 'layout')`, then the form calls `router.push('/dashboard/reviews/{id}')`. The push fetches a fresh RSC tree for the destination -- if the revalidation had not yet run, the destination would render the pre-submission state. The sequencing is: `await action()` -> action's revalidation completes -> `router.push()`.

---

## 22. DEVELOPMENT WORKFLOW (PowerShell Recipes)

**Four-terminal rule:**
- Terminal 1: API (`npm run dev --workspace=@businessplus/api`)
- Terminal 2: Web (`npm run dev --workspace=@businessplus/web`)
- Terminal 3: Worker (`npm run dev --workspace=@businessplus/worker`)
- Terminal 4 (scratch): curl, typecheck, git, port-kill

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

**Typecheck both workspaces:**

```powershell
npm run typecheck --workspace=@businessplus/web
npm run typecheck --workspace=@businessplus/api
```

**Cleanup utility (idempotent):**

```powershell
npx tsx --env-file=./.env apps/api/src/scripts/cleanup-demo-quotations.ts
```

**Restart after backend changes:** when you change a controller, service, model, route, or template on the API side, restart Terminal 1. Templates are imported at module load; a warm process holds stale versions.

---

## 23. LOCKED ARCHITECTURAL DECISIONS

1-200 in v21 (in git history). New this session:

**201. Two role-scoped inbox URLs, not one role-agnostic URL.** `/notifications` (customer) and `/provider/notifications` (provider). Precedent: Upwork, Urban Company.

**202. The shared bell is a controlled component.** `isOpen` / `onToggle` / `onClose` as props. Parent owns the single-dropdown invariant; component owns the outside-click, Escape, and action flows.

**203. The bell's "View all" affordance is a prop, not a hardcoded route.** `viewAllHref?: string | null`. The role-specific header supplies the URL.

**204. `viewAllHref` renders an `<a>`, not a `<button>`.** It is navigation. No `onClick={() => onClose()}` handler -- pre-navigation close would flash the dropdown shut before the new page paints.

**205. The bell's footer renders when `hasUnread || hasViewAll`.** Previously footer was `hasUnread`-only; now it hosts two children, one or both of which may be present.

**206. Customer review detail lives at a page, not a modal.** The mockup showed a modal over the list, but the notification deepLink points at a specific review ID -- a page is the correct target. A modal would require URL-param plumbing (`?open={id}`) for marginal UX win.

**207. Reviews list uses three sort tabs, not five.** `recent` / `rating_high` / `rating_low`. `helpful` is reserved by the API (maps to `recent`).

**208. Provider name is NOT in the Review DTO today.** `Review.providerId` is a User ObjectId. List pages render `serviceName` in the title slot as a placeholder. Enriching the DTO with `providerName` is a follow-up API change.

**209. `fetchMyReviews` collapses 401 and 403 to `null`.** A provider or admin calling `/reviews/me` gets 403; the page treats it as empty history.

**210. Reviews list and detail use the same status palette as jobs.** Five pill variants; `published` never renders (happy path shows no pill). Classes resolved via `Record<ReviewStatus, string>` with `?? ''` fallbacks.

**211. The provider review reply flow is a controlled `hasProviderReply` split.** `false` -> show form; `true` -> show read-only card. The two states are mutually exclusive. The form disappears via `router.refresh()` after a successful reply.

**212. The provider reviews list uses the PUBLIC endpoint.** `GET /reviews?providerId=<id>` forces `status: 'published'` on the query. This matches the `replyToReview` precondition and requires no new endpoint. The public endpoint is the correct source for the reply workflow.

**213. The customer review submission form owns its own open/closed state.** Unlike the notification bell (which needs a controlled interface for the single-dropdown invariant), the review form has no sibling constraint -- it lives alone on the job item. `useState` inside the component.

**214. The customer review submission success path navigates away.** `router.push('/dashboard/reviews/{id}')` -- the customer sees their review rendered in the same visual language as every other review. The form unmounts, so no "already reviewed" state needs handling in the form itself.

**215. The job detail page fetches the customer's reviews to gate the submission form.** A `Set<string>` of `quotationId`s that already have a non-removed review is built in parallel with the per-item quotation fetches. This is a workaround for the API not exposing a "reviewable" flag on the quotation shape; it's cheap and correct.

**216. The subtitle reference on `/provider/reviews/[id]` is plain text, not a link.** The `Review` DTO does not carry `assignmentId`, so there is no correct route to link to. If a future DTO change adds it, the reference can become a link again.

**217. Reviews are permanent.** No edit/delete UI on either surface. The API has `PATCH` / `DELETE` for the customer, but no Web flow ships them. When they do, they will follow the same Server Action pattern.

---

## 24. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0-13b complete on the API/worker side. Phase 14 complete on the customer side. Provider Web surface complete including quotations list + detail and reviews list + detail with inline reply form. Notification system complete: shared bell component, two role-scoped inboxes, "View all" affordance on both bells. Customer review surface complete: list, detail, and submission form integrated into the job detail page. All review deepLinks point at real routes. **Next: verify the review submission loop end-to-end. If the API rejects `POST /reviews` because the job item is not marked complete (Known Issue D), the next slice is customer job completion marking (see Section 19).** Follow the ONE FILE PER TURN rule and FOLDER/FILE/STATUS header format. All file headers must be pure ASCII - no box-drawing, no em-dashes, no ellipsis character, no `*/` substrings inside `/* */` comments. Always give absolute Windows paths (`C:\Users\Teju-PC\Desktop\NextJS\businessplus\...`) plus the repo-relative path.

**Context budget:** Start a fresh chat every 8-12 files. Re-paste this document at the top of each new chat. The v22 session pushed past 30 files and repeatedly needed mid-slice corrections (wrong-path page files, missing CSS modules, unused type aliases). **Respect the budget.**

**Four running processes required:** API (T1), Web (T2), Worker (T3), Scratch (T4). The worker is the silent failure mode - if leads or notifications don't appear after a submission, check Terminal 3 first.

**Restart rules:** After any change to a controller, service, model, route, or template on the API side, restart Terminal 1. After any change to a layout, Server Component, or Server Action on the Web side, restart Terminal 2. The `.next` cache occasionally holds stale Server Component trees - clear it with `Remove-Item -Recurse -Force 'apps/web/.next'` if a page renders with pre-change data after restart.

**Next handoff trigger:** After customer job completion marking lands AND the review submission loop is verified end-to-end (or DTO enrichment for `providerName`), produce `handoff_v23.md`.

**Pre-launch hardening queue (must be cleared before `platformMode` flips to `monetized`):**
1. Phase 8.5 Worker extraction
2. Google OAuth flow
3. Provider onboarding `/become-a-provider` final polish
4. Admin Web Console (Phase 13c)

**Known dead files, safe to delete when convenient:**
- `apps/web/src/app/(marketing)/layout.module.css` (orphaned)
- `apps/web/src/app/(marketing)/ServiceGrid.tsx` + `.module.css`
- Root-level debug artifacts: `deepseek_markdown_v5.md` through `v9.md`, `login*.json`, `qr-*.json`, `me-response.json`, `register.json`, `reuse*.json`, `services.json`

**Gitignore candidates:**
- `apps/api/.cleanup/`

**Two things to commit before starting the next session:**
1. Any uncommitted changes
2. `handoff_v22.md` at the repo root (delete `handoff_v21.md`)

---

*End of handoff v22.0. Phases 0-13b complete (API/worker). Phase 14 complete (customer Web). Provider Web surface extended with reviews list + detail + reply form. Notification system complete: shared bell component, two inboxes, "View all" affordance on both bells, all review deepLinks pointing at real routes. Customer review surface complete: list, detail, submission form. The review system is functionally complete EXCEPT that end-to-end verification depends on customer job-completion marking (Known Issue D), which remains unbuilt. Critical new rules: a page file at the wrong path is a silent 404, not an error; a `page.tsx` that imports `./page.module.css` requires a sibling CSS file; two-inbox is the correct shape for a role-scoped marketplace; a shared component in a multi-dropdown header must be controlled; `noUnusedLocals` catches type aliases, not just values; "where is X?" is a signal of a feature gap between API and UI; subtitle links in Server Components need verification against the DTO's actual fields. Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, nothing else in the message.*