# BusinessPlus - Context Handoff File v22

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 22.0 | Last updated: End of review system (customer + provider), notification inboxes, shared bell, job completion gating.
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
16. Customer Job Completion
17. Customer Review Edit / Delete
18. Provider Review Flag
19. EstimatedDuration Contract Change + Zod Bug Fix
20. Session Resilience + Auth Modal Routing
21. Known Issues / Open Items
22. Next Immediate Steps
23. Codebase Rules (Hard Constraints - Critical)
24. Critical Lessons
25. Development Workflow (PowerShell Recipes)
26. Locked Architectural Decisions
27. Resume Instructions

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries - NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle - no redeploy.

**Two-role model:** every authenticated user has exactly one role - `'customer'`, `'provider'`, or `'admin'`.

**End-to-end marketplace loop:** customer browses -> cart -> submits quote request -> matching engine assigns providers -> provider logs in, opens lead, submits quotation -> customer sees quotation, accepts -> provider sees WON state -> customer marks the job complete -> customer submits review -> provider reads + optionally replies or flags -> customer reads reply via notification deep-link.

**Notification system complete on all three channels the wire contract describes:**
- **Email** (Phase 12, SMTP-unconfigured in dev; console fallback)
- **In-app** (the `notifications` collection, HTTP surface, bell UI, two inbox pages)
- **Push** (Phase 15 - not started)

**Three Web surfaces exist:**
- **Customer:** browse, cart, submit, dashboard, jobs, quotations, reviews (list + detail + submit + edit + delete), notifications inbox, bell
- **Provider:** dashboard, leads, lead detail, quotations (list + detail), reviews (list + detail + reply + flag), notifications inbox, profile editor, bell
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
│   ├── shared-types/                  (Notification, Review, QuoteRequest, EstimatedDuration)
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
    │       │   │   ├── Review.model.ts              (customerName, providerDisplayName, flags[], providerReply subdoc)
    │       │   │   ├── Notification.model.ts        (TTL 90d)
    │       │   │   ├── QuoteRequest.model.ts        (item.status 'completed', item.completedAt)
    │       │   │   ├── Quotation.model.ts
    │       │   │   └── ...
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── auth, geo, address, catalog, cart, quote-request
    │       │   ├── matching, provider, admin, subscription
    │       │   ├── quotation/
    │       │   ├── notification/
    │       │   │   ├── notification.templates.ts    REVISED v22 (both review deepLinks real)
    │       │   │   └── ...
    │       │   ├── review/             COMPLETE (8 endpoints)
    │       │   │   ├── review.controller.ts
    │       │   │   ├── review.service.ts            REVISED v22 (providerName + customerName wire mapping, firstToken)
    │       │   │   ├── review.repository.ts
    │       │   │   └── review.routes.ts
    │       │   ├── payment, upload
    │       │   └── ...
    │       └── scripts/
    │           ├── seed-{admin,geo,catalog,providers,config}
    │           ├── cleanup-demo-quotations.ts
    │           └── smoke-*.ts          (all green: credits 41/41, quotation 31/31, quotation-customer 36/36, payment 33/33, review 65/65, notification 58/58)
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
    │       │   ├── review.ts             (3 fetchers: fetchReview, fetchMyReviews, fetchProviderReviews)
    │       │   ├── format.ts
    │       │   └── actions/
    │       │       ├── auth.action.ts
    │       │       ├── city.action.ts
    │       │       ├── cart.action.ts
    │       │       ├── address.action.ts
    │       │       ├── quote-request.action.ts    REVISED v22 (markItemComplete added)
    │       │       ├── quotation.action.ts
    │       │       ├── provider.action.ts
    │       │       ├── catalog.action.ts
    │       │       ├── notification.action.ts
    │       │       └── review.action.ts  REVISED v22 (5 actions: create, update, delete, reply, flag)
    │       ├── app/(marketing)/
    │       │   ├── (homepage)/
    │       │   ├── (standard)/
    │       │   │   ├── layout.tsx
    │       │   │   ├── catalog/, services/, cart/, become-a-provider/
    │       │   │   ├── notifications/    customer inbox
    │       │   │   │   ├── page.tsx
    │       │   │   │   └── page.module.css
    │       │   │   └── dashboard/
    │       │   │       ├── page.tsx + page.module.css
    │       │   │       ├── jobs/
    │       │   │       │   ├── page.tsx + page.module.css
    │       │   │       │   └── [id]/
    │       │   │       │       ├── page.tsx  REVISED v22 (completion gating)
    │       │   │       │       └── page.module.css
    │       │   │       └── reviews/
    │       │   │           ├── page.tsx          (list, provider-name-first)
    │       │   │           ├── page.module.css
    │       │   │           └── [id]/
    │       │   │               ├── page.tsx      (detail, waiting-for-reply card)
    │       │   │               └── page.module.css
    │       │   └── provider/
    │       │       ├── layout.tsx
    │       │       ├── page.tsx + page.module.css
    │       │       ├── leads/...
    │       │       ├── quotations/...
    │       │       ├── notifications/   provider inbox
    │       │       │   ├── page.tsx
    │       │       │   └── page.module.css
    │       │       ├── reviews/         provider review surface
    │       │       │   ├── page.tsx          (list, customer-name-first)
    │       │       │   ├── page.module.css
    │       │       │   └── [id]/
    │       │       │       ├── page.tsx      (detail + reply form + flag form)
    │       │       │       └── page.module.css
    │       │       └── profile/...
    │       └── components/
    │           ├── MarketingHeader.tsx      (shared bell + Reviews nav)
    │           ├── MarketingHeader.module.css
    │           ├── shared/
    │           │   ├── NotificationBell.tsx    (variant + viewAllHref)
    │           │   └── NotificationBell.module.css
    │           ├── provider/
    │           │   ├── ProviderHeader.tsx   (shared bell, Reviews nav)
    │           │   ├── ProviderHeader.module.css
    │           │   ├── LeadRow.tsx + .module.css
    │           │   ├── ProviderProfileForm.tsx
    │           │   ├── QuotationForm.tsx
    │           │   ├── QuotationRow.tsx + .module.css
    │           │   ├── ReviewReplyForm.tsx + .module.css
    │           │   └── FlagReviewForm.tsx + .module.css  NEW v22
    │           ├── dashboard/
    │           │   ├── JobRow.tsx + .module.css
    │           │   ├── QuotationCard.tsx
    │           │   ├── ReviewForm.tsx + .module.css      (create)
    │           │   ├── ReviewBodySection.tsx + .module.css  NEW v22 (view/edit/delete)
    │           │   └── CompleteJobButton.tsx + .module.css  NEW v22
    │           └── marketing/...
    │
    └── mobile/                        skeleton - Phase 15
```

---

## 4. PHASE COMPLETION STATUS

### COMPLETE

- Phases 0-13b
- smoke-credits 41/41 - smoke-quotation 31/31 - smoke-quotation-customer 36/36 - smoke-payment 33/33 - smoke-review 65/65 - smoke-notification 58/58
- Phase 14 customer Web (Slices 1-6, A.2, B, C)
- Provider Web surface (dashboard, leads, lead detail, quotations list + detail, profile editor)
- EstimatedDuration contract change + Zod controller bug fix
- Seed retirement
- Notification system - in-app channel
- **Shared bell extraction (Known Issue A closed)**
- **Provider + customer notification inbox pages**
- **"View all notifications" affordance on both bells**
- **Full review system end-to-end:**
  - Customer review submission (create, edit, delete)
  - Customer review list + detail
  - Provider review reply
  - Provider review flag
  - Provider review list + detail
  - All review deepLinks point at real routes
- **Review DTO enrichment** (`providerName` + `customerName`, first-name-only)
- **Job completion marking + gating** (review form only renders after item is complete)
- **Waiting-for-reply card** (customer detail page)

### NOT STARTED

- Admin Web Console (Phase 13c) - major slice
- Phase 8.5 - Shared-Matching Extraction
- Phase 15 - Mobile
- Push notifications
- Google OAuth flow
- Payment capture UI
- `/account/addresses` page
- Cloudinary URL builder for reads
- `customerName` on review DTO is first-name-only; if we ever want `customerAvatarPublicId` surfaced, needs a separate slice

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

**Review (v22, with providerName + customerName):**
```ts
interface Review {
  readonly id: string;
  readonly customerId: string;         // User ObjectId
  readonly customerName: string;       // FIRST NAME ONLY (see policy below)
  readonly providerId: string;         // User ObjectId
  readonly providerName: string;       // Full provider display name
  readonly quoteRequestId: string;
  readonly refNumber: string;
  readonly itemId: string;
  readonly quotationId: string;
  readonly serviceName: string;
  readonly serviceSlug: string;
  readonly rating: number;             // 1-5
  readonly body: string | null;
  readonly photoPublicIds: readonly string[];
  readonly hasProviderReply: boolean;
  readonly providerReply: ReviewReply | null;
  readonly status: ReviewStatus;       // 'pending' | 'published' | 'flagged' | 'rejected' | 'removed'
  readonly publishedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}
```

**QuoteRequestItem (v22 exposes status + completedAt for the Web gate):**
```ts
interface QuoteRequestItem {
  readonly id: string;
  readonly service: QuoteRequestItemServiceSnapshot;
  readonly formData: Readonly<Record<string, string | readonly string[]>>;
  readonly attachmentPublicIds: readonly string[];
  readonly schemaVersion: number;
  readonly status: QuoteRequestItemStatus;   // 'pending' | 'quotations_received' | 'awarded' | 'completed' | 'cancelled'
  readonly quotationCount: number;
  readonly awardedQuotationId: string | null;
  readonly awardedProviderId: string | null;
  readonly awardedAmount: Money | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}
```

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
- **Provider 1 (Rajesh):** `provider1@test.local` / `password123`
- **Provider 2:** `provider2@test.local` / `password123`
- **Providers 3-6:** `provider3` through `provider6` @test.local / `password123`
- **Admin:** `admin@businessplus.local` / `ChangeMe123!`

**DATA CAVEAT:** All data reflects genuine user actions. `seed-demo-quotations.ts` was deleted. `cleanup-demo-quotations.ts` remains as a permanent utility.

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
  -> notification.service.dispatch()
        -> email        (SMTP or console fallback)
        -> insertNotification()  (the notifications collection)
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
- `modules/notification/notification.templates.ts` - both review deepLinks point at real routes

**Web:**
- `lib/notifications.ts` (three fetchers)
- `lib/actions/notification.action.ts` (`markNotificationsRead`)
- `components/shared/NotificationBell.tsx` + `.module.css` - shared component, `variant` prop, `viewAllHref` prop
- `components/provider/ProviderHeader.tsx` - passes `/provider/notifications`
- `components/MarketingHeader.tsx` - passes `/notifications`
- `app/(marketing)/provider/notifications/page.tsx` + `.module.css`
- `app/(marketing)/(standard)/notifications/page.tsx` + `.module.css`

### DeepLinks status

| Template | Destination | Status |
|---|---|---|
| `renderLeadAssigned` | `/provider/leads/{assignmentId}` | real |
| `renderQuotationSubmitted` | `/dashboard/jobs/{qrId}` | real |
| `renderQuotationAccepted` | `/provider/quotations/{id}` | real |
| `renderQuotationRejected` | `/provider/quotations/{id}` | real |
| `renderReviewPublished` | `/provider/reviews/{id}` | real |
| `renderReviewReply` | `/dashboard/reviews/{id}` | real |
| `renderSubscriptionExpiring` | `null` | no route yet |
| `renderSubscriptionExpired` | `null` | same |
| `renderCreditsLow` | `null` | no route yet |
| `renderEmailVerification` | `null` | transactional-only |
| `renderPasswordReset` | `null` | transactional-only |
| `renderWelcome` | `/provider` or `/dashboard` | real |
| `renderLeadDigest` | `/provider/leads` | real |

**Old rows keep old deepLinks.** Pre-fix rows 404 until TTL expires.

### Two-inbox architecture (locked v22)

- `/notifications` - customer inbox, `(standard)` chrome
- `/provider/notifications` - provider inbox, provider chrome

Rationale: chrome differs by role throughout the app; a single URL would force one role into the other's chrome. Precedent: Upwork, Urban Company.

---

## 11. PHASES 5-13b + PHASE 14 CUSTOMER SLICES

Refer to handoff v21 (in git history). Unchanged.

---

## 12. PROVIDER WEB SURFACE

### Pages

| Route | Purpose |
|---|---|
| `/provider` | Dashboard: 4 KPI cards + 5 recent leads |
| `/provider/leads` | List with state tabs |
| `/provider/leads/[id]` | Lead detail + QuotationForm |
| `/provider/quotations` | List with 6 status tabs |
| `/provider/quotations/[id]` | Read-only detail |
| `/provider/reviews` | List (customer-name-first) |
| `/provider/reviews/[id]` | Detail + inline reply form + inline flag form |
| `/provider/profile` | Profile editor |
| `/provider/notifications` | Inbox |

### Provider header

Client Component. Nav order: Dashboard / Leads / Quotations / Reviews / Profile. Two dropdowns (bell + avatar), single-state union `'bell' | 'avatar' | null`.

---

## 13. CUSTOMER REVIEW SURFACE

### Pages

| Route | Purpose |
|---|---|
| `/dashboard/reviews` | List with 3 sort tabs (Recent / Highest rated / Lowest rated) |
| `/dashboard/reviews/[id]` | Detail: header, rating card, body section (edit/delete), reply card OR waiting card, back link |

### Fetchers

- `fetchReview(id)` - `GET /reviews/:id` - 401/404 -> null
- `fetchMyReviews(query)` - `GET /reviews/me` - 401/403 -> null
- `fetchProviderReviews(providerId, query)` - `GET /reviews?providerId=<id>` - public

### Card anatomy

Customer list and detail both lead with **provider name**. Meta line carries service name + job reference + date.

### Reply section always renders one of two cards

- `providerReply !== null` -> blue-accent ReplyCard
- `providerReply === null` -> muted dashed WaitingForReplyCard

---

## 14. PROVIDER REVIEW REPLY SURFACE

### Pages

| Route | Purpose |
|---|---|
| `/provider/reviews` | List with 3 sort tabs. Title = customer name (first-name-only). Status pill (Awaiting reply / Replied). CTA label switches. |
| `/provider/reviews/[id]` | Header "Review from {customerName}". Body card "What {customerName} wrote". Reply card OR reply form. Flag form when published. |

### Data source

`GET /reviews?providerId=<id>` (public). Service forces `status: 'published'`. Only reviews the provider can reply to or flag.

### The replies-once model

- `hasProviderReply === false` -> show the reply form
- `hasProviderReply === true` -> show the existing reply card, no form

Replies are **permanent** (no edit/delete endpoint).

---

## 15. CUSTOMER REVIEW SUBMISSION

### The form

`components/dashboard/ReviewForm.tsx` + `.module.css` - Client Component. Two states:
- **Closed:** "Leave a review" outline button
- **Open:** star picker + textarea + Cancel/Submit

Owns its own `isOpen`. On success: `router.push('/dashboard/reviews/{id}')`.

### Integration

`/dashboard/jobs/[id]/page.tsx` renders `<ReviewForm>` for each item where:
- an accepted quotation exists, AND
- `item.status === 'completed'`, AND
- the accepted quotation has not yet been reviewed

### The API's real precondition

`POST /reviews` requires:
1. The quotation exists and belongs to the caller.
2. The quotation is in an accepted / completed state.
3. The parent QR item is `'completed'` with a non-null `completedAt`.
4. No existing review on this quotation.

If the API rejects, the form surfaces `error` inline.

---

## 16. CUSTOMER JOB COMPLETION

### The button

`components/dashboard/CompleteJobButton.tsx` + `.module.css` - Client Component. Two phases:
- **Idle:** "Mark as complete" outline button
- **Confirming:** inline panel ("You will not be able to undo this from here. After marking complete, you will be able to leave a review.") + Cancel / Yes, mark complete

Owns its own phase union `'idle' | 'confirming'`. On success: `router.refresh()` -- no navigation.

### Sequencing rule (locked)

```
item.status !== 'completed'                 -> show CompleteJobButton ONLY
item.status === 'completed' && !reviewed    -> show ReviewForm ONLY
item.status === 'completed' && reviewed     -> show NEITHER (done)
```

The two controls NEVER co-render. This is enforced by the gate on `item.status` in `ItemSection`.

### The Server Action

`markItemComplete(quoteRequestId, itemId)` in `lib/actions/quote-request.action.ts`. Wraps `POST /quote-requests/:qrId/items/:itemId/complete`.

---

## 17. CUSTOMER REVIEW EDIT / DELETE

### The component

`components/dashboard/ReviewBodySection.tsx` + `.module.css` - Client Component. Three modes:
- **view:** "What you wrote" kicker + body text + Edit (blue) + Delete (red) buttons
- **editing:** star picker + textarea + Cancel / Save changes
- **confirming-delete:** red-accent panel + Cancel / Yes, delete

### Local mirror

`committed: { rating, body }` mirrors the server value. On successful save, updates from `result.review` before `router.refresh()` -- so the view mode shows new content immediately, without waiting for the RSC refresh.

### Delete navigates

After success, `router.push('/dashboard/reviews')` -- the review is now `removed` and refreshing in place would trigger the parent page's `notFound()`.

### Edit window

7 days from `firstEditedAt ?? createdAt`. Enforced by the API, NOT pre-checked client-side.

### Failure field is `error`, not `message`

The Server Action's failure shape is `{ success: false; error: string; code: string | null }`, matching every other Server Action.

---

## 18. PROVIDER REVIEW FLAG

### The form

`components/provider/FlagReviewForm.tsx` + `.module.css` - Client Component. Two states:
- **Closed:** small grey "Report this review" link with flag icon
- **Open:** reason `<select>` + optional note textarea + Cancel / Report review

### Conditional note requirement

`reason === 'other'` requires a non-empty `note`:
- Note field marked "required" (red asterisk) when `other`
- Amber hint appears when `other` and empty
- Submit button disabled until type

### Submit button is near-black (`#0f172a`), NOT blue

Reporting is a rare-path action the platform provides but does not encourage. Blue is used for want-this actions (Post reply, Submit review, Save changes). Neutral dark for report.

### On success

`router.refresh()` re-renders the parent. The review's status becomes `'flagged'`:
- Status pill flips to "Under review"
- Flag form unmounts (parent's `status === 'published'` gate is now false)
- Review disappears from the public `/provider/reviews` list

### Render gate

Only when `review.status === 'published'`.

---

## 19. ESTIMATEDDURATION CONTRACT CHANGE + ZOD BUG FIX

### Contract

Old: `estimatedDurationDays: number | null`.
New: `EstimatedDuration { readonly value: number; readonly unit: DurationUnit; }` where `DurationUnit = 'hours' | 'days' | 'weeks' | 'months'`.

### The bug (fixed v21)

`quotation.controller.ts` still validated `estimatedDurationDays` long after the rename. Zod strips unknown keys by default. Every submission silently dropped the new field.

**Fix:** `quotation.controller.ts` carries `estimatedDuration: estimatedDurationSchema.optional()`.

**Rule:** A Zod schema lagging behind the wire contract causes SILENT data loss at the boundary. Grep every schema that validates a DTO when the DTO changes.

### Runtime workaround

`DURATION_UNITS` exported as a value from `@businessplus/shared-types` failed Node ESM resolution. **Workaround:** declare `DURATION_UNIT_LITERALS` locally wherever a runtime array is needed, guarded with `as const satisfies readonly DurationUnit[]`.

---

## 20. SESSION RESILIENCE + AUTH MODAL ROUTING

### Middleware

`proxy.ts` injects `x-fresh-access-token` on successful refresh; `lib/api.ts` reads it before falling back to the cookie.

### Auth modal post-login routing

- `role === 'provider'` -> `router.push('/provider')`
- `role === 'admin'` -> `router.push('/dashboard')` (temporary)
- `role === 'customer'` -> `router.push('/dashboard')` UNLESS on `/cart/*`, in which case `router.refresh()`

### Role-aware customer nav

| Viewer | Left-nav |
|---|---|
| Signed out | `Change City · Categories · FAQ · Blog` |
| Customer | `Change City · Dashboard · Browse Services · My Jobs · Reviews` |
| Provider | `Change City · Dashboard · Browse Services` |
| Admin | Falls through to customer |

---

## 21. KNOWN ISSUES / OPEN ITEMS

### Closed this session

- **Known Issue A** -- bell duplication. Extracted to `components/shared/NotificationBell.tsx`.
- **Bell "View all" affordance.** Wired on both bells.
- **`renderReviewReply` deepLink was `null`.** Flipped.
- **`renderReviewPublished` deepLink fell back to `/profile`.** Sharpened to review.
- **No customer review surface.** List + detail + submission shipped.
- **"Where is review to reply?" gap.** Provider reply surface shipped.
- **Wrong-order review submission.** Gated on `item.status`.
- **Silent review when no provider reply.** Waiting card added.
- **No review edit/delete.** Shipped.
- **No provider flag UI.** Shipped.
- **`customerName` / `providerName` not on the wire.** Both now on `Review`.
- **Job completion gating** for the review form.
- **`flagReview` failure field was `message`, broke consumers.** Reverted to `error`.

### Open - priority ordered

**A. Admin Web Console (Phase 13c).** Major slice. Moderation queue, provider verification, subscription management, config toggles. Blocks `platformMode` -> `monetized`.

**B. Phase 8.5 Worker extraction.** Deep imports from `@businessplus/api/src/...` in 4 jobs.

**C. Google OAuth flow.** Button is disabled. Needs `app/api/auth/google/*` Route Handlers.

**D. Provider onboarding `/become-a-provider` final polish.**

**E. Payment capture UI.** API endpoints exist; no Web flow.

**F. Cloudinary URL builder for reads.** Blocks photo rendering in reviews and real avatars.

**G. `/provider` nav "My Leads (0)" hardcoded.** Needs a count endpoint or a slice of the leads fetch.

**H. Provider quotation withdraw.** API exists; no Web flow. State-machine limitation.

**I. `/account/addresses` page.**

**J. `UPSTASH_REDIS_URL` (HTTP cache) placeholder.**

**K. `AUTO_PUBLISH_ENABLED` module constant.** Phase 13c moves to `PlatformConfig`.

**L. `Review.providerId` ref metadata.** Should be `'User'`, declared `'ProviderProfile'`.

**M. Cart item `formData` not moderated.**

**N. `EADDRINUSE` on repeated API restart.**

**O. Old notifications with broken deepLink.** Pre-fix rows 404 until TTL expires.

**P. Review DTO does not carry `assignmentId`.** Prevents provider review detail from linking back to the lead.

**Q. Orphaned CSS in `(standard)/dashboard/reviews/[id]/page.module.css`.** The body card styles (`bodyCard`, `bodyHeading`, `bodyText`, `bodyEmpty`) moved into `ReviewBodySection.module.css`. Old rules are harmless but dead.

---

## 22. NEXT IMMEDIATE STEPS

### Highest priority - Admin Web Console (Phase 13c)

This is the last unbuilt surface. It blocks the monetization flip. Features needed:
- Login-gated `/admin` route group
- Review moderation queue (uses existing `listFlaggedReviews`)
- Provider verification workflow
- Subscription management
- PlatformConfig toggles (`platformMode`, `reviewAutoPublish`)
- User management

### Alternative next slices

- **Google OAuth flow** (small, self-contained)
- **Provider onboarding polish** (large, blocks provider acquisition)
- **Cloudinary URL builder for reads** (unblocks avatars + review photos everywhere)

### Pre-launch hardening queue

1. Phase 8.5 Worker extraction
2. Google OAuth flow
3. Provider onboarding `/become-a-provider` final polish
4. Admin Web Console (Phase 13c)

---

## 23. CODEBASE RULES (HARD CONSTRAINTS - CRITICAL)

### AI Execution Rules

- **ONE FILE PER TURN.** Exception: coupled files (flag them).
- **FULL-FILE OUTPUTS ONLY.**
- **FOLDER / FILE / FULL PATH header** - NEW or EXISTING prefix.
- **ABSOLUTE PATHS.** Windows format: `C:\Users\Teju-PC\Desktop\NextJS\businessplus\...`. Also provide repo-relative path.
- **VERIFY EVERY STEP** with typecheck.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't exist.
- **NO ESSAYS.** Short design notes only.
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Single fenced markdown block, **4-backtick outer fence**, fence closed, nothing else in the message.

### TypeScript Rules

- `strict: true`, all flags. `noUnusedLocals` and `noUnusedParameters` on.
- Underscore prefix honored ONLY on parameters. **A `_` prefix on a type alias does NOT exempt it from `noUnusedLocals`.**
- String literal unions over `enum`. `import type` for type-only. `readonly` on every field. Discriminated unions. Never `any`.
- **`import type` vs value import discipline.**

### JSDoc Comment Rules - CRITICAL

**Never write `*/` inside a `/* ... */` comment.**

**Never use non-ASCII box-drawing or punctuation in file headers.** Use `--` instead of em-dash, `...` instead of ellipsis, straight quotes.

### CSS Module Rules

- **`styles.X` resolves to `string | undefined` under `noUncheckedIndexedAccess`.**
- **Every class referenced in a TSX module must exist in the companion `.module.css`.**
- **A `page.tsx` that imports `./page.module.css` REQUIRES a sibling `page.module.css` at the same path.**

### Zod Schema Rules

- **A Zod schema is the boundary contract for a handler. When the wire DTO changes, every schema that validates it must change too.**

### Server Action Rules

- **ONLY async functions may be exported.**
- Cookie writes via `cookies()` - Server Actions and Route Handlers only.
- Server Actions must call `revalidatePath('/', 'layout')` on success.
- **Failure shape is `{ success: false; error: string; code: string | null; errors?: readonly string[] }`.** The field is `error`, NOT `message`. This matches `notification.action.ts`.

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
- **Do NOT use `redirect()` from a Server Action if the caller wraps the call in try/catch.**
- **Layouts that read per-request state need `export const dynamic = 'force-dynamic'`.**
- **No `React.cache()` on user-scoped data that changes mid-session.**
- **Use `useState<boolean>` for pending flags in forms**, not `useTransition`.
- **Native `<select>` dropdown positioning is browser-controlled.**

---

## 24. CRITICAL LESSONS

Phases 1-14 lessons in v20. v21 lessons in v21. Session-specific additions:

**258. A page file at the wrong path is a silent 404, not an error.** Saving list-page content into `[id]/page.tsx` compiled fine but routed wrong. Verify content matches folder depth.

**259. A `page.tsx` that imports `./page.module.css` requires a sibling `page.module.css`.** Missing it is a Build Error, not a silent regression.

**260. Two-inbox is the correct shape for a role-scoped marketplace.** Different chrome per role throughout the app.

**261. A "shared component" refactor needs a controlled interface, not internal state.** The bell could have owned its own `isOpen`, but the parent needs the one-dropdown invariant. Controlled wins.

**262. `noUnusedLocals` catches type-only aliases too.** `type _Unused = X;` still trips the linter.

**263. The bell dropdown's empty state is variant-specific.** Provider vs customer copy.

**264. A `deepLink` on a template fires a full page load on click.** Old rows keep old deepLinks until TTL. Backfill migrations are separate.

**265. Review submission may be blocked by an earlier lifecycle step.** The API requires a completed item. Ship the completion UI before the review form, or the form's error surfaces the missing step.

**266. "Where is X?" is a signal, not a question.** When a user asks where a feature is, check the wire contract first. If the API supports it and the UI does not, that's a feature gap.

**267. Subtitle links in Server Components need verification against the DTO.** Linking to `/provider/leads/${review.itemId}` was a 404 -- `itemId` is a quote-request-item id, not a lead-assignment id.

**268. A Server Action's failure field must match every existing consumer before renaming.** Renaming `error` -> `message` broke `ReviewForm` and `ReviewReplyForm`. Both read `result.error`. The convention is `error`, not `message` (matches `notification.action.ts`).

**269. A local mirror of server state in a Client Component updates the view instantly.** `ReviewBodySection` mirrors `committed: { rating, body }` from props, updated on save. `router.refresh()` still fires for the RSC tree. No `React.cache()` -- the mirror is the freshness layer.

**270. Delete navigates; flag refreshes.** A removed review becomes 404 to its own owner -- refreshing in place triggers `notFound()`. A flagged review remains readable -- refreshing in place re-renders with the new pill.

**271. The report form's submit button is deliberately not blue.** Blue means "we want you to do this." Reporting is a mechanism the platform provides but does not encourage. Neutral dark.

**272. Conditional required fields need a visual hint, not just a disabled button.** When `reason === 'other'`, the Note field is marked required (red asterisk), an amber hint explains why, and Submit disables. A disabled button with no explanation is a UX dead-end.

**273. The failure-shape contract between Server Actions and their callers is a codebase-wide convention, not a local choice.** Every `'use server'` file returns `{ success: false; error: string; code: string | null }`. Consumers assume it. A single file that deviates silently breaks every downstream call site.

---

## 25. DEVELOPMENT WORKFLOW (PowerShell Recipes)

**Four-terminal rule:**
- Terminal 1: API (`npm run dev --workspace=@businessplus/api`)
- Terminal 2: Web (`npm run dev --workspace=@businessplus/web`)
- Terminal 3: Worker (`npm run dev --workspace=@businessplus/worker`)
- Terminal 4 (scratch): curl, typecheck, git, port-kill

**The API and Worker terminals must NEVER return to a `PS >` prompt while running.** A returned prompt means the process died. If the Web app renders but fetches fail with `ECONNREFUSED 127.0.0.1:5000`, the API is down.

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

**Restart after backend changes:** controller, service, model, route, or template on the API side -> restart Terminal 1.

---

## 26. LOCKED ARCHITECTURAL DECISIONS

1-200 in v21 (in git history). New this session:

**201. Two role-scoped inbox URLs.** `/notifications` and `/provider/notifications`.

**202. The shared bell is a controlled component.** `isOpen` / `onToggle` / `onClose` as props.

**203. The bell's "View all" affordance is a prop.** `viewAllHref?: string | null`. Renders `<a>`, not `<button>`.

**204. Customer review detail lives at a page, not a modal.**

**205. Reviews list uses three sort tabs.** `recent` / `rating_high` / `rating_low`. `helpful` reserved.

**206. Review DTO carries snapshotted `providerName` and `customerName`.** Both are snapshots, not live joins. `customerName` is FIRST NAME ONLY at the wire boundary -- extracted by `firstToken` in `review.service.ts`. Flipping the policy is a one-line change in that mapper.

**207. The provider review reply flow is a controlled `hasProviderReply` split.**

**208. The provider reviews list uses the PUBLIC endpoint.** `GET /reviews?providerId=<id>` forces `status: 'published'`. No new endpoint.

**209. The customer review submission form owns its own open/closed state.**

**210. Success navigates; completion refreshes.** Create review -> `router.push('/dashboard/reviews/{id}')`. Mark item complete -> `router.refresh()`.

**211. Job detail page fetches customer's reviews to gate the submission form.** A `Set<string>` of `quotationId`s already reviewed for this QR.

**212. Item completion + review submission are mutually exclusive.** Only one control renders per item, gated on `item.status === 'completed'`.

**213. Waiting-for-reply card uses dashed border, no colour accent.** Neutral placeholder, not a warning.

**214. ReviewBodySection is a Client Component with three modes.** `view` / `editing` / `confirming-delete`.

**215. Local mirror of server state for instant UI feedback.** `committed: { rating, body }` updates from `result.review` before `router.refresh()`.

**216. Delete navigates away; flag refreshes in place.** Removed = 404 for owner; flagged = still readable.

**217. Server Action failure shape is `error`, not `message`.** Matches `notification.action.ts`. A single deviation silently breaks every consumer.

**218. Provider flag form submit button is neutral dark, not primary blue.** Reporting is a mechanism, not a recommendation.

**219. Conditional required fields include a hint.** When `reason === 'other'`, an amber hint explains the disabled state. A disabled button with no explanation is a dead-end.

---

## 27. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0-13b complete on the API/worker side. Phase 14 complete on the customer side. Provider Web surface complete including quotations + reviews (list, detail, reply, flag). Customer Web surface complete including reviews (list, detail, submission, edit, delete), job completion marking, and the two notification inboxes. Review DTO carries snapshotted `providerName` (full) and `customerName` (first-name-only, extracted by `firstToken` in the API service). All review deepLinks point at real routes. **Next: build the Admin Web Console (Phase 13c) - the last unbuilt surface, and a blocker for the `platformMode` -> `monetized` flip.** Follow the ONE FILE PER TURN rule and FOLDER/FILE/STATUS header format. All file headers must be pure ASCII - no box-drawing, no em-dashes, no ellipsis character, no `*/` substrings inside `/* */` comments. Always give absolute Windows paths (`C:\Users\Teju-PC\Desktop\NextJS\businessplus\...`) plus the repo-relative path.

**Context budget:** Start a fresh chat every 8-12 files. Re-paste this document at the top of each new chat. The v22 session pushed past 45 files and hit repeated mid-slice corrections. **Respect the budget.**

**Four running processes required:** API (T1), Web (T2), Worker (T3), Scratch (T4). If the Web app renders but fetches fail with `ECONNREFUSED 127.0.0.1:5000`, the API is down -- check Terminal 1.

**Restart rules:** After API controller / service / model / route / template change -> restart Terminal 1. After Web layout / Server Component / Server Action change -> restart Terminal 2. Clear `.next` if a page renders with pre-change data.

**Next handoff trigger:** After the Admin Web Console lands, OR after the pre-launch hardening queue clears, produce `handoff_v23.md`.

**Pre-launch hardening queue (must be cleared before `platformMode` flips to `monetized`):**
1. Phase 8.5 Worker extraction
2. Google OAuth flow
3. Provider onboarding `/become-a-provider` final polish
4. Admin Web Console (Phase 13c)

**Known dead files, safe to delete when convenient:**
- `apps/web/src/app/(marketing)/layout.module.css` (orphaned)
- `apps/web/src/app/(marketing)/ServiceGrid.tsx` + `.module.css`
- Root-level debug artifacts: `deepseek_markdown_v5.md` through `v9.md`, `login*.json`, `qr-*.json`, `me-response.json`, `register.json`, `reuse*.json`, `services.json`
- Orphaned CSS rules in `(standard)/dashboard/reviews/[id]/page.module.css`: `bodyCard`, `bodyHeading`, `bodyText`, `bodyEmpty` (moved into `ReviewBodySection.module.css`)

**Gitignore candidates:**
- `apps/api/.cleanup/`

**Two things to commit before starting the next session:**
1. Any uncommitted changes
2. `handoff_v22.md` at the repo root (delete `handoff_v21.md`)

---

*End of handoff v22.0. Full review system shipped end-to-end (customer submission, edit, delete; provider reply, flag). Notification system complete on all three contract channels. Two role-scoped inboxes. Shared bell component. Job completion gating closes the review sequencing bug. `customerName` / `providerName` enrichment on the Review DTO with a `firstToken` extraction policy. Waiting-for-reply card closes the perceptual gap. Critical new rules: a Server Action's failure field is a codebase-wide convention, not a local choice; delete navigates, flag refreshes; the report form's submit button is deliberately not blue; conditional required fields need a visual hint; a local mirror of server state gives instant UI feedback. The next major slice is the Admin Web Console (Phase 13c), the last unbuilt surface and the monetization-flip blocker. Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, nothing else in the message.*