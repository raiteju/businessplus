# BusinessPlus - Context Handoff File v22

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 22.0 | Last updated: End of notification inbox feature (shared bell + two role-scoped inboxes), customer review surface (list + detail), review_reply deepLink flip.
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
10. Notification System (In-App + Inbox Pages)
11. Phases 5-13b (Details - Refer to v21)
12. Phase 14 Customer Slices (Details - Refer to v21)
13. Provider Web Surface
14. Customer Review Surface (NEW this session)
15. Provider Review Reply Surface (NOT STARTED - next slice)
16. EstimatedDuration Contract Change + Controller Bug Fix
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

**Phase 14 status:** the full two-sided marketplace loop is functional end-to-end. Customer browses -> cart -> submits quote request -> matching engine assigns providers -> provider logs in, opens lead, submits quotation -> customer sees quotation, accepts -> provider sees WON state.

**Notification system now complete on all three channels the wire contract describes:**
- **Email** (Phase 12, still SMTP-unconfigured in dev; console fallback)
- **In-app** (V21 - the `notifications` collection, HTTP surface, and bell UI)
- **Push** (Phase 15 - not started)

**Both Web surfaces (provider + customer) have a working bell with badge, dropdown, click-to-navigate, and a "View all notifications" footer link.**

**Three Web surfaces exist:**
- Customer: browse, cart, submit, dashboard, jobs, quotations, **reviews list + detail**, **notifications inbox**, bell
- Provider: dashboard, leads, lead detail, quotations list + detail, quotation submission, profile editor, **notifications inbox**, bell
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
├── handoff_v22.md                     <- THIS FILE
│
├── packages/
│   ├── shared-types/                  COMPLETE (Notification, Review, EstimatedDuration)
│   ├── shared-config/                 COMPLETE
│   └── ui-tokens/                     COMPLETE
│
└── apps/
    ├── api/                           PHASES 1-13b + v21 + v22 additions
    │   └── src/
    │       ├── routes/index.ts        MOUNTS ALL ROUTERS (incl. /notifications)
    │       ├── shared/models/         22 models (Review, Notification, ...)
    │       ├── modules/
    │       │   ├── review/             COMPLETE (controller, service, routes, repository)
    │       │   ├── notification/
    │       │   │   ├── notification.templates.ts   REVISED v22 (review_reply deepLink flipped)
    │       │   │   └── ...
    │       │   └── ...
    │       └── scripts/
    │           ├── cleanup-demo-quotations.ts
    │           └── smoke-*.ts          (all green: credits 41/41, quotation 31/31, quotation-customer 36/36, payment 33/33, review 65/65, notification 58/58)
    │
    ├── worker/                        RUNNING
    │
    ├── web/                           PHASE 14 + provider + bell + reviews + notifications
    │   └── src/
    │       ├── lib/
    │       │   ├── notifications.ts    (fetchUnreadCount, fetchNotifications, fetchPreferences)
    │       │   ├── review.ts           REVISED v22 (added fetchMyReviews alongside fetchReview)
    │       │   ├── format.ts           (formatDateTime, formatDate)
    │       │   └── actions/
    │       │       ├── notification.action.ts  (markNotificationsRead)
    │       │       └── (no review.action.ts yet)
    │       ├── app/(marketing)/
    │       │   ├── (standard)/
    │       │   │   ├── notifications/           NEW v22 (customer inbox)
    │       │   │   │   ├── page.tsx
    │       │   │   │   └── page.module.css
    │       │   │   └── dashboard/
    │       │   │       └── reviews/            NEW v22 (customer review surface)
    │       │   │           ├── page.tsx        (list - no [id])
    │       │   │           ├── page.module.css
    │       │   │           └── [id]/
    │       │   │               ├── page.tsx    (detail)
    │       │   │               └── page.module.css
    │       │   └── provider/
    │       │       ├── notifications/          NEW v22 (provider inbox)
    │       │       │   ├── page.tsx
    │       │       │   └── page.module.css
    │       │       └── ...
    │       └── components/
    │           ├── shared/                     NEW v22 (extracted bell)
    │           │   ├── NotificationBell.tsx    REVISED v22 (added viewAllHref prop)
    │           │   └── NotificationBell.module.css  REVISED v22 (added .viewAllLink)
    │           ├── provider/
    │           │   ├── ProviderHeader.tsx      REVISED v22 (imports shared bell, passes /provider/notifications)
    │           │   └── ProviderHeader.module.css  REVISED v22 (bell classes removed)
    │           └── MarketingHeader.tsx        REVISED v22 (imports shared bell, passes /notifications, added Reviews nav)
    │
    └── mobile/                        skeleton - Phase 15
```

---

## 4. PHASE COMPLETION STATUS

### COMPLETE

- Phases 0-13b
- smoke-credits 41/41 - smoke-quotation 31/31 - smoke-quotation-customer 36/36 - smoke-payment 33/33 - smoke-review 65/65 - smoke-notification 58/58
- Phase 14 customer Web (Slices 1-6, A.2, B, C)
- Provider Web surface (dashboard, leads, lead detail, profile editor, quotations list + detail)
- EstimatedDuration contract change + the controller Zod bug fix
- Seed retirement
- Notification system - in-app channel
- **Shared bell extraction (Known Issue A closed)** - v22
- **Provider + customer notification inbox pages** - v22
- **"View all notifications" affordance wired on both bells** - v22
- **Customer review list + detail pages** - v22
- **"Reviews" nav item in customer header** - v22
- **`renderReviewReply` deepLink flipped from null to `/dashboard/reviews/{reviewId}`** - v22

### NOT STARTED

- **Provider review reply surface** (list + detail + reply form) - SEE SECTION 15
- **Customer review submission surface** (write/edit/delete a review) - SEE SECTION 18
- Admin Web Console (Phase 13c)
- Phase 8.5 - Shared-Matching Extraction
- Phase 15 - Mobile
- Push notifications
- Google OAuth flow
- Payment capture UI
- `/account/addresses` page
- Cloudinary URL builder for reads

---

## 5. ROUTE AGGREGATOR (API)

`apps/api/src/routes/index.ts`:

- Global: `routes.use(optionalAuthenticate)` -> `routes.use(geoContext)`
- Mounted: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`, `/provider`, `/admin/matching`, `/quotations`, `/payments`, `/reviews`, `/uploads`, `/notifications`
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

**Provider:** GET/PATCH `/provider/profile` - GET `/provider/leads` - GET `/provider/leads/:id` - POST `/provider/leads/:id/decline` - POST `/provider/quotations` - GET `/provider/quotations` (`?status=`) - GET `/provider/quotations/:id`

**Admin:** POST `/admin/matching/rerun`

**Customer Quotations:** GET `/quote-requests/:qrId/items/:itemId/quotations` - POST `/quotations/:id/view` - PATCH `/quotations/:id/best-value` - POST `/quotations/:id/reject` - POST `/quotations/:id/accept`

**Payments:** POST `/payments/credits/purchase` - POST `/payments/subscriptions/checkout` - GET `/payments/orders` - GET `/payments/orders/:id` - POST `/payments/webhook` - GET `/payments/return/:flow/:orderId` - GET `/payments/cancel/:flow/:orderId`

**Reviews:** POST `/reviews` (customer) - GET `/reviews/me` (customer) - GET `/reviews?providerId=<id>` (public) - GET `/reviews/:id` (any auth) - PATCH `/reviews/:id` (customer) - DELETE `/reviews/:id` (customer) - POST `/reviews/:id/reply` (provider) - POST `/reviews/:id/flag` (provider|admin)

**Uploads:** POST `/uploads/sign`

**Notifications:**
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
interface EstimatedDuration { readonly value: number; readonly unit: DurationUnit; }
```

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
  readonly customerId: string;
  readonly providerId: string;         // User ObjectId -- NOT a display name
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

**DATA CAVEAT:** All data in the DB reflects genuine user actions. `seed-demo-quotations.ts` was deleted. `cleanup-demo-quotations.ts` remains as a permanent utility.

**Geo:** `AE` (AED), `US` (USD), `NP` (NPR). Cities: Dubai `6aaae34f28f2c7fb254d640f`, Abu Dhabi `6aaae34f28f2c7fb254d6410`, Kathmandu `6aaae34f28f2c7fb254d6411`, NYC.

**Catalog:** `cleaning`, `plumbing`, `maintenance`. Deep Cleaning `6aaaef3a28f2c7fb254dc26e`. Plumbing Repair `6aaaef3b28f2c7fb254dc274`.

**PlatformConfig:** singleton `_id: 'singleton'` (`platformMode: 'launch'`, `defaultCitySlug: 'dubai'`, `defaultCurrency: 'AED'`).

**Reference format:** `REF-JB` + 5-digit zero-padded seq.

---

## 10. NOTIFICATION SYSTEM (IN-APP CHANNEL + INBOX PAGES)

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
- `modules/notification/notification-preferences.repository.ts`
- `modules/notification/notification.repository.ts`
- `modules/notification/notification.service.ts`
- `modules/notification/notification-inbox.service.ts`
- `modules/notification/notification.controller.ts`
- `modules/notification/notification.routes.ts`
- `modules/notification/notification.templates.ts` - REVISED v22 (review_reply deepLink flip)

**Web side:**
- `lib/notifications.ts` - fetchUnreadCount, fetchNotifications, fetchPreferences
- `lib/actions/notification.action.ts` - markNotificationsRead
- `components/shared/NotificationBell.tsx` + `.module.css` - shared bell component
- `components/provider/ProviderHeader.tsx` - imports shared bell, passes `/provider/notifications`
- `components/MarketingHeader.tsx` - imports shared bell, passes `/notifications`
- `app/(marketing)/provider/notifications/page.tsx` + `.module.css`
- `app/(marketing)/(standard)/notifications/page.tsx` + `.module.css`

### Design decisions

**Persist order: email first, then in-app.** On a retried job (email transient failure), no in-app row has been created yet, so the retry does not duplicate.

**BELL_EXEMPT_TYPES:** `account_verified` and `password_changed` never create bell rows.

**Bell count fetched in the layout, not the client.** Layout is `force-dynamic`, so every hard navigation re-executes it and ships fresh values.

**TTL 90 days.**

**DeepLinks point at real routes or `null`.**

### Currently known deepLink limitations

| Template | Destination | Status |
|---|---|---|
| `renderLeadAssigned` | `/provider/leads/{assignmentId}` | real route |
| `renderQuotationSubmitted` | `/dashboard/jobs/{qrId}` | real route |
| `renderQuotationAccepted` | `/provider/quotations/{id}` | real route |
| `renderQuotationRejected` | `/provider/quotations/{id}` | real route |
| `renderReviewPublished` | `/provider/profile` | real route (fallback -- no provider reviews page yet) |
| `renderReviewReply` | `/dashboard/reviews/{id}` | **real route (flipped v22)** |
| `renderSubscriptionExpiring` | `null` | no /provider/subscription route |
| `renderSubscriptionExpired` | `null` | same |
| `renderCreditsLow` | `null` | no /provider/credits route |
| `renderEmailVerification` | `null` | transactional-only (BELL_EXEMPT) |
| `renderPasswordReset` | `null` | transactional-only (BELL_EXEMPT) |
| `renderWelcome` | `/provider` or `/dashboard` | real route |
| `renderLeadDigest` | `/provider/leads` | real route |

**Old rows keep old deepLinks.** Pre-fix rows will 404 until TTL expires.

### Two-inbox architecture (locked v22)

Two role-scoped URLs, NOT one role-agnostic URL:

- `/notifications` - customer inbox, inherits `(standard)` chrome (MarketingHeader)
- `/provider/notifications` - provider inbox, inherits provider chrome (ProviderHeader)

Rationale: the chrome differs by role throughout the app. Forcing a single URL would put one role into the other's chrome. Same pattern as Upwork (customer vs freelancer inboxes).

---

## 11-12. PHASES 5-13b + PHASE 14 CUSTOMER SLICES

Refer to v21. Unchanged.

---

## 13. PROVIDER WEB SURFACE

### Pages

| Route | Purpose |
|---|---|
| `/provider` | Dashboard: 4 KPI cards + 5 recent leads |
| `/provider/leads` | List with state tabs (URL-as-state) |
| `/provider/leads/[id]` | Lead detail + QuotationForm |
| `/provider/quotations` | List with 6 status tabs |
| `/provider/quotations/[id]` | Read-only detail |
| `/provider/profile` | Profile editor |
| `/provider/notifications` | Notification inbox (v22) |

### Provider header

Client Component. Two dropdowns (bell + avatar), only one open at a time.

**Bell:** shared `NotificationBell` component, `variant="provider"`, `viewAllHref="/provider/notifications"`.

**Avatar:** initials circle + "Edit Profile" link + "Sign out" button.

---

## 14. CUSTOMER REVIEW SURFACE (NEW THIS SESSION)

### Pages

| Route | Purpose |
|---|---|
| `/dashboard/reviews` | List: sort tabs (Recent / Highest rated / Lowest rated), URL-as-state pagination |
| `/dashboard/reviews/[id]` | Detail: stars, body, provider reply card, back link to job |

### Data flow

- `lib/review.ts` exposes `fetchReview(id)` and `fetchMyReviews(query)`
- `fetchReview` returns `null` on 401/404 -- the detail page treats null as `notFound()`
- `fetchMyReviews` returns `null` on 401/403 -- the list page renders the empty state
- Both fetchers read from the customer-side `/reviews/:id` and `/reviews/me` endpoints

### Known gaps on the customer side

- **No review submission UI.** The customer cannot write a review from the Web yet -- the API endpoint exists (`POST /reviews`), but no form calls it. See Section 18.
- **No provider name in the DTO.** `Review.providerId` is a User ObjectId; the mockup shows the provider's business name. Requires an enriched review DTO (future API change) or a second fetch.
- **No photo rendering.** `photoPublicIds` are counted, not rendered -- blocked on the Cloudinary URL builder for reads.
- **No comments thread.** `ReviewComment` exists in shared-types as a future surface.

---

## 15. PROVIDER REVIEW REPLY SURFACE (NOT STARTED - NEXT SLICE)

### What's needed

The user asked "where is review to reply?" -- there is currently NO provider-facing review UI. The complete loop is:

```
customer writes review  <- NO UI (Section 18)
       ↓
provider sees review    <- NO UI  <- THE GAP
       ↓
provider replies        <- NO UI  <- THE GAP
       ↓
notification fires      <- wired (via POST /reviews/:id/reply)
       ↓
customer opens bell     <- works
       ↓
lands on review page    <- works (v22)
```

### Files to create

| # | File | Purpose |
|---|---|---|
| 1 | `apps/web/src/lib/actions/review.action.ts` | NEW -- `replyToReview(reviewId, body)` Server Action |
| 2 | `(marketing)/provider/reviews/page.tsx` | NEW -- list of received reviews |
| 3 | `(marketing)/provider/reviews/page.module.css` | NEW |
| 4 | `(marketing)/provider/reviews/[id]/page.tsx` | NEW -- detail + reply form |
| 5 | `(marketing)/provider/reviews/[id]/page.module.css` | NEW |
| 6 | `components/provider/ReviewReplyForm.tsx` | NEW -- Client Component |
| 7 | `components/provider/ProviderHeader.tsx` | REVISE -- add "Reviews" nav item |
| 8 | `apps/api/src/modules/notification/notification.templates.ts` | REVISE -- flip `renderReviewPublished` deepLink from `/provider/profile` to `/provider/reviews/{reviewId}` |

### Provider reviews list endpoint

`GET /reviews?providerId=<id>` is the public provider review list. But the provider needs to see **their own** reviews including non-published ones. Two options:

- **Option A:** Use `GET /reviews?providerId=<id>` -- sees only published reviews. Simpler.
- **Option B:** Add `GET /reviews/mine` for the provider's own reviews (all statuses). Requires an API change.

**Recommend Option A for MVP** -- a provider only replies to published reviews anyway, and the API's `replyToReview` service enforces "cannot reply to non-published review".

### Reply form

`POST /reviews/:id/reply` accepts `{ body: string }` (min 1, max 2000 chars). The service enforces "one reply per review" and "cannot reply to a non-published review". Once replied, the form should render disabled or hidden.

### Design decisions to make in the next session

- Where does "Reviews" go in the provider nav? (Recommend: alongside Leads, Quotations, Profile)
- Does the reply form live inline on the review detail page, or behind a button? (Recommend: inline form, disabled when `hasProviderReply` is true)
- Does the list show all reviews, or filter by "replied / not replied"? (Recommend: two tabs -- "All" / "Awaiting reply", matching the pattern from leads/quotes)

---

## 16. ESTIMATEDDURATION CONTRACT CHANGE + CONTROLLER BUG FIX

### The contract change

Old: `estimatedDurationDays: number | null`.
New: `EstimatedDuration { readonly value: number; readonly unit: DurationUnit; }`.

### The bug that was silently eating durations (fixed v21)

`quotation.controller.ts` still validated the old `estimatedDurationDays` field. Zod strips unknown keys by default. Every submission silently dropped the new field.

**Fix:** `quotation.controller.ts` carries `estimatedDuration: estimatedDurationSchema.optional()`.

**Lesson:** A Zod schema lagging behind the wire contract produces SILENT data loss at the boundary.

---

## 17. SESSION RESILIENCE + AUTH MODAL ROUTING

### Middleware

`proxy.ts` injects `x-fresh-access-token` request header on successful refresh; `lib/api.ts` reads it before falling back to the cookie.

### Auth modal post-login routing

On success:
- `role === 'provider'` -> `router.push('/provider')`
- `role === 'admin'` -> `router.push('/dashboard')` (temporary)
- `role === 'customer'` -> `router.push('/dashboard')` UNLESS on `/cart/*`, in which case `router.refresh()`

### Role-aware customer nav (updated v22)

| Viewer | Left-nav |
|---|---|
| Signed out | `Change City · Categories · FAQ · Blog` |
| Customer | `Change City · Dashboard · Browse Services · My Jobs · Reviews` |
| Provider | `Change City · Dashboard · Browse Services` |
| Admin | Falls through to customer |

---

## 18. KNOWN ISSUES / OPEN ITEMS

### Closed this session (v22)

- **Known Issue A - bell duplication.** Extracted to `components/shared/NotificationBell.tsx`. Both headers import it.
- **Bell "View all" affordance.** Added `viewAllHref` prop + `.viewAllLink` CSS. Wired on both bells.
- **Orphaned provider notifications page.** Now reachable from the provider bell.
- **Customer bell had no "View all" link.** Now wired.
- **`renderReviewReply` deepLink was `null`.** Flipped to `/dashboard/reviews/{reviewId}`.
- **No customer review surface.** List + detail pages shipped.

### Open - priority ordered

**A. Provider review reply surface.** See Section 15. THIS IS THE "where is review to reply?" GAP the user flagged.

**B. Customer review submission UI.** No Web flow for `POST /reviews`. The entire review system is read-only from the customer side -- they can view reviews they have (hypothetically) written, but there is no way to write one from the Web.

**C. `/provider` nav "My Leads (0)" hardcoded.** `getPrimaryAction()` returns `0`. Needs a count endpoint or a slice of the leads fetch.

**D. Provider quotation withdraw.** API has `POST /quotations/:id/withdraw`; no Web flow. Also blocked on a state-machine limitation.

**E. Customer job completion marking.** API has `POST /quote-requests/:qrId/items/:itemId/complete`; no Web UI.

**F. Provider name in Review DTO.** `Review.providerId` is a User ObjectId. Enriching the DTO with `providerName` (and possibly `providerAvatarPublicId`) would let the review list match the mockup. Requires API change + possibly a matching service update.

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

**R. Old notifications with broken deepLink.** Pre-fix rows keep 404-ing until TTL expires.

---

## 19. NEXT IMMEDIATE STEPS

### Highest priority - Provider review reply surface

Close the "where is review to reply?" gap. See Section 15 for the full spec. 8 files, one per turn.

### Then - Customer review submission UI

Without it, no customer can create a review, so no provider ever has one to reply to. Requires:

1. Review submission form component (rating + body + optional photos)
2. Entry point from `/dashboard/jobs/[id]` -- a "Leave a review" CTA on awarded/completed quotations
3. `lib/actions/review.action.ts` -- `createReview`, `updateReview`, `deleteReview` Server Actions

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
- **ALWAYS GIVE ABSOLUTE PATHS.** Windows format: `C:\Users\Teju-PC\Desktop\NextJS\businessplus\...`. Also provide the repo-relative path in the same message.
- **VERIFY EVERY STEP** with typecheck.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't exist.
- **NO ESSAYS.** Short design notes only.
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Single fenced `markdown` block, **4-backtick outer fence**, fence closed, nothing else in the message.

### TypeScript Rules

- `strict: true`, all flags. `noUnusedLocals` and `noUnusedParameters` on.
- Underscore prefix honored ONLY on parameters. **A `_` prefix on a type alias or variable does NOT exempt it from `noUnusedLocals`.**
- String literal unions over `enum`. `import type` for type-only. `readonly` on every field. Discriminated unions. Never `any`.
- **`import type` vs value import discipline.**

### JSDoc Comment Rules - CRITICAL

**Never write `*/` inside a `/* ... */` comment.**

**Never use non-ASCII box-drawing or punctuation in file headers.** Use `--` instead of em-dash, `...` instead of ellipsis, straight quotes.

### CSS Module Rules

- **`styles.X` resolves to `string | undefined` under `noUncheckedIndexedAccess`.**
- **Every class referenced in a TSX module must exist in the companion `.module.css`.**
- **A `page.tsx` that imports `./page.module.css` REQUIRES a sibling `page.module.css` at the same path.** A missing file is a Build Error, not a runtime warning.

### Zod Schema Rules

- **A Zod schema is the boundary contract for a handler. When the wire DTO changes, every schema that validates it must change too.**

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
- **Do NOT use `redirect()` from a Server Action if the caller wraps the call in try/catch.**
- **Layouts that read per-request state need `export const dynamic = 'force-dynamic'`.**
- **No `React.cache()` on user-scoped data that changes mid-session.**
- **Use `useState<boolean>` for pending flags in forms**, not `useTransition`.
- **Native `<select>` dropdown positioning is browser-controlled.**

---

## 21. CRITICAL LESSONS

Phases 1-14 lessons in v20. v21 lessons in v21. Session-specific additions:

**247. A page file at the wrong path is a silent 404, not an error.** Saving the list page content into `[id]/page.tsx` (the deeper folder) instead of `reviews/page.tsx` (the sibling) produced a hard 404 with no build error. Next.js happily compiled the file -- it just routed to `/dashboard/reviews/{id}` instead of `/dashboard/reviews`. **Mitigation:** when a Next.js route tree has both `page.tsx` and `[id]/page.tsx`, verify the file content matches the folder depth. A `fetchMyReviews` (plural) import in a `[id]/page.tsx` is a red flag -- `[id]` pages fetch single items.

**248. A `page.tsx` that imports `./page.module.css` requires a sibling `page.module.css`.** Missing it is a Build Error, not a silent regression. This is the corollary to Lesson #188 (unused CSS classes are silent) -- but the missing MODULE is loud. Check both directions when moving files between routes.

**249. Two-inbox is the correct shape for a role-scoped marketplace.** The customer and provider surfaces use different chrome throughout the app. A single `/notifications` URL would force one role into the other's chrome. Real precedent: Upwork (freelancer inbox vs client inbox), Urban Company (customer vs partner apps). Two URLs, one component library.

**250. A "shared component" refactor needs a controlled interface, not internal state.** The bell could have owned its own `isOpen` state -- but the provider header needs to enforce the "only one dropdown at a time" invariant against the avatar menu. A controlled interface (`isOpen` + `onToggle` + `onClose` as props) is the only design that lets the parent own that constraint. **Rule: any component that renders inside a multi-dropdown header is controlled.**

**251. `noUnusedLocals` catches type-only aliases too.** `type _Unused = SomeType;` still trips the linter -- the `_` prefix exemption applies only to parameters. If a type import exists only for documentation, either use it (`satisfies`, a runtime value, a return type) or delete it.

**252. The bell dropdown's empty state is variant-specific.** The provider surface shows "New leads, quotations, and updates will show up here." The customer surface shows "New quotations, replies, and updates will show up here." A generic message reads wrong on at least one side. **Same shape, different copy, driven by a `variant` prop.**

**253. A `deepLink` on a template fires a full page load on click.** The bell click handler uses `window.location.href`, not a Next.js `router.push`. This means a template's deepLink change takes effect on the FIRST click for a NEW notification row, but old rows keep their stored (old) deepLink forever until TTL. **Backfill migrations are a separate concern from template fixes.**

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

**Typecheck:**

```powershell
npm run typecheck --workspace=@businessplus/web
npm run typecheck --workspace=@businessplus/api
```

**Cleanup utility (idempotent):**

```powershell
npx tsx --env-file=./.env apps/api/src/scripts/cleanup-demo-quotations.ts
```

**Restart after backend changes:** when you change a controller, service, model, or template, restart Terminal 1 (API). Templates are imported at module load; a warm process holds stale versions.

---

## 23. LOCKED ARCHITECTURAL DECISIONS

1-200 in v21. New this session:

**201. Two role-scoped inbox URLs, not one role-agnostic URL.** `/notifications` (customer) and `/provider/notifications` (provider). The chrome differs by role; a single URL would force one into the other's chrome. Precedent: Upwork, Urban Company.

**202. The shared bell is a controlled component.** Props `isOpen` / `onToggle` / `onClose`. The parent owns the single-dropdown invariant; the component owns the outside-click, Escape, and action flows.

**203. The bell's "View all" affordance is a prop, not a hardcoded route.** `viewAllHref?: string | null`. The role-specific header supplies the URL. The bell itself is role-agnostic.

**204. `viewAllHref` renders an `<a>`, not a `<button>`.** It is navigation. A `onClick={() => onClose()}` handler would flash the dropdown closed before the new page paints -- a visual glitch. No handler; the dropdown unmounts naturally as the destination page mounts.

**205. The bell's footer renders when `hasUnread || hasViewAll`.** Previously the footer was `hasUnread`-only because "Mark all as read" was its sole child. Now the footer hosts two children; it renders when either is present.

**206. Customer review detail lives at a page, not a modal.** The mockup shows a modal over the list, but the notification deepLink points at a specific review ID -- a page is the correct target. A modal pattern would require URL-param plumbing (`?open={id}`) that adds complexity for a marginal UX win. The page URL stays as the canonical deep-link target.

**207. Reviews list uses three sort tabs, not five.** `recent` / `rating_high` / `rating_low`. `helpful` is reserved by the API (maps to `recent`). No status tab -- a customer sees their own reviews regardless of moderation state.

**208. Provider name is NOT in the Review DTO today.** `Review.providerId` is a User ObjectId. The list page renders `serviceName` in the title slot as a placeholder. Enriching the DTO with `providerName` is a follow-up API change -- NOT a fetcher-side fabrication.

**209. `fetchMyReviews` collapses 401 and 403 to `null`.** A provider or admin calling `/reviews/me` gets 403; the page treats it as "empty history" rather than crashing. The page-level auth gate has already redirected non-customers, so this is defensive.

**210. Reviews list and detail use the same status palette as jobs.** Five pill variants (`pending` / `published` / `flagged` / `rejected` / `removed`), only four rendered (`published` is a happy path that shows no pill). Classes resolved via `Record<ReviewStatus, string>` with `?? ''` fallbacks.

---

## 24. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0-13b complete on the API/worker side. Phase 14 complete on the customer side. Provider Web surface complete including quotations list + detail. Notification system complete: in-app channel, shared bell component, two role-scoped inboxes (`/notifications` for customers, `/provider/notifications` for providers), "View all" affordance wired on both bells. Customer review surface shipped: `/dashboard/reviews` (list with 3 sort tabs) + `/dashboard/reviews/[id]` (detail with stars, body, provider reply card). `renderReviewReply` notification deepLink flipped from null to `/dashboard/reviews/{reviewId}`. **Next: build the provider review reply surface (Section 15) - this closes the "where is review to reply?" gap the user flagged. The full loop is currently broken because the provider has no UI to see or reply to a review.** Follow the ONE FILE PER TURN rule and FOLDER/FILE/STATUS header format. All file headers must be pure ASCII - no box-drawing, no em-dashes, no ellipsis character, no `*/` substrings inside `/* */` comments. Always give absolute Windows paths (`C:\Users\Teju-PC\Desktop\NextJS\businessplus\...`) plus the repo-relative path.

**Context budget:** Start a fresh chat every 8-12 files. Re-paste this document at the top of each new chat. The v22 session pushed past 20 files and started showing the signs: mixed-up file paths, forgotten CSS modules, repeated typecheck errors. **Respect the budget.**

**Four running processes required:** API (T1), Web (T2), Worker (T3), Scratch (T4). The worker is the silent failure mode - if leads or notifications don't appear after a submission, check Terminal 3 first.

**Restart rules:** After any change to a controller, service, model, route, or template on the API side, restart Terminal 1. After any change to a layout, Server Component, or Server Action on the Web side, restart Terminal 2. The `.next` cache occasionally holds stale Server Component trees - clear it with `Remove-Item -Recurse -Force 'apps/web/.next'` if a page renders with pre-change data after restart.

**Next handoff trigger:** After the provider review reply surface lands AND the customer review submission UI lands (Sections 15 and 18), produce `handoff_v23.md`.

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

*End of handoff v22.0. Phases 0-13b complete (API/worker). Phase 14 complete (customer Web). Provider Web surface extended. Notification system: shared bell component extracted (Known Issue A closed), two role-scoped inboxes shipped, "View all" affordance wired on both bells. Customer review surface shipped (list + detail pages). `renderReviewReply` deepLink flipped from null to a real route. The next slice is the provider review reply surface -- the "where is review to reply?" gap that remains open. Critical new rules: a page file at the wrong path is a silent 404, not an error; a `page.tsx` that imports `./page.module.css` requires a sibling CSS file (Build Error, not silent); two-inbox is the correct shape for a role-scoped marketplace; a shared component in a multi-dropdown header must be controlled; `noUnusedLocals` catches type aliases, not just values. Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, nothing else in the message.*