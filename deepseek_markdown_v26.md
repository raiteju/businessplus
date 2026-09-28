# BusinessPlus - Context Handoff File v23

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 23.0 | Last updated: End of Google OAuth, remember-me drift fix, forgot/reset password full flow, and pre-deploy audit.
> Save as `handoff_v23.md` at the repo root. Delete `handoff_v22.md`. This is the ONLY handoff file you need.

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
11. Phases 5-13b + Phase 14 Customer Slices (Refer to v22)
12. Provider Web Surface
13. Customer Review Surface
14. Provider Review Reply Surface
15. Customer Review Submission
16. Customer Job Completion
17. Customer Review Edit / Delete
18. Provider Review Flag
19. Google OAuth
20. Forgot / Reset Password
21. Remember-Me Marker Contract
22. EstimatedDuration Contract Change + Zod Bug Fix
23. Session Resilience + Auth Modal Routing
24. Known Issues / Open Items
25. Pre-Deployment Checklist
26. Codebase Rules (Hard Constraints - Critical)
27. Critical Lessons
28. Development Workflow (PowerShell Recipes)
29. Locked Architectural Decisions
30. Resume Instructions

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries - NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle.

**Two-role model:** `'customer'`, `'provider'`, `'admin'`.

**End-to-end marketplace loop:** customer browses -> cart -> submits quote request -> matching engine assigns providers -> provider submits quotation -> customer accepts -> customer marks complete -> customer reviews -> provider replies OR flags -> customer reads reply via notification deep-link.

**Three Web surfaces:**
- Customer: browse, cart, submit, dashboard, jobs, quotations, reviews (list + detail + submit + edit + delete), notifications inbox, bell
- Provider: dashboard, leads, lead detail, quotations (list + detail), reviews (list + detail + reply + flag), notifications inbox, profile editor, bell
- Admin: not yet built (Phase 13c)

**Admin design decision (locked):** admin is ONE responsive surface for desktop + mobile.

---

## 2. TECH STACK

**Frontend (Web):** Next.js 16 (App Router, Turbopack) + TypeScript + Vanilla CSS (no Tailwind). Consumes `@businessplus/ui-tokens`. React 19.

**Frontend (Mobile):** React Native + Expo - Phase 15, not started.

**Backend:** Node + Express 4 + TS -> Vercel Functions (Hobby, 10s cap). Worker: Node + BullMQ + ioredis (TCP) -> Railway/Render.

**Data:** MongoDB + Mongoose 8 (Atlas M0). Cache: Upstash Redis (HTTP) - placeholder, disabled. Queue: Upstash Redis (TCP/ioredis) - live. Media: Cloudinary - LIVE.

**Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0 (LIVE via GIS ID-token flow). bcryptjs cost 10.

**Payments:** PayPal REST via raw fetch. `PAYPAL_MODE` sandbox/live. Web UI not built.

**Email:** `nodemailer` (direct SMTP). **Resend is the live provider** via SMTP relay (`smtp.resend.com:587`, user `resend`, pass = API key). Falls back to console when `SMTP_HOST` unset.

**GeoIP:** Vercel native headers. Web-side fallback chain in `apps/web/src/proxy.ts`.

**Uploads:** Cloudinary signed uploads.

---

## 3. FOLDER STRUCTURE

```
businessplus/
├── package.json / package-lock.json / tsconfig.base.json
├── .gitignore / .prettierrc / eslint.config.mjs / .editorconfig / .env / .env.example
├── handoff_v23.md                     <- THIS FILE
│
├── packages/
│   ├── shared-types/                  (Notification, Review, QuoteRequest, EstimatedDuration, Auth)
│   ├── shared-config/
│   └── ui-tokens/
│
└── apps/
    ├── api/                           PHASES 1-13b + v22 + v23
    │   └── src/
    │       ├── routes/index.ts        MOUNTS ALL ROUTERS
    │       ├── shared/
    │       │   ├── core/  middleware/  moderation/  queue/
    │       │   ├── models/            22 models (Review, Notification, QuoteRequest, ...)
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── auth/
    │       │   │   ├── auth.controller.ts
    │       │   │   ├── auth.service.ts             REVISED v23 (forgotPassword enqueues notification)
    │       │   │   ├── auth.repository.ts
    │       │   │   ├── auth.routes.ts
    │       │   │   └── utils/{password.util,token.util,token-hash.util}.ts
    │       │   ├── notification/
    │       │   │   ├── notification.templates.ts
    │       │   │   ├── notification.service.ts     (SMTP or console-fallback; 4 result channels)
    │       │   │   └── ...
    │       │   ├── review/             COMPLETE
    │       │   ├── quotation, quote-request, matching, provider, admin, subscription, payment, upload
    │       │   └── ...
    │       └── scripts/
    │           ├── cleanup-demo-quotations.ts
    │           └── smoke-*.ts
    │
    ├── worker/                        RUNNING - deploy to Railway for prod
    │
    ├── web/                           PHASES 14 + provider + bell + reviews + notifications + auth
    │   └── src/
    │       ├── proxy.ts               REVISED v23 (remember marker preserved across refresh)
    │       ├── lib/
    │       │   ├── api.ts             REVISED v23 (tryRefresh reads marker)
    │       │   ├── session.ts         REVISED v23 (bp_remember marker + optional options arg)
    │       │   ├── auth.ts, catalog.ts, session.ts, cities.ts, city.ts
    │       │   ├── cart.ts, address.ts, cloudinary.ts, quote-request.ts, quotation.ts
    │       │   ├── notifications.ts, review.ts, format.ts
    │       │   └── actions/
    │       │       ├── auth.action.ts              REVISED v23 (6 actions incl. resetPassword)
    │       │       ├── notification.action.ts
    │       │       ├── review.action.ts
    │       │       ├── quote-request.action.ts
    │       │       └── ...
    │       ├── app/(marketing)/
    │       │   ├── (homepage)/
    │       │   ├── (standard)/
    │       │   │   ├── layout.tsx
    │       │   │   ├── catalog/, services/, cart/, become-a-provider/
    │       │   │   ├── notifications/               customer inbox
    │       │   │   ├── reset-password/              NEW v23
    │       │   │   │   ├── page.tsx
    │       │   │   │   └── page.module.css
    │       │   │   └── dashboard/
    │       │   │       ├── page.tsx + page.module.css
    │       │   │       ├── jobs/...
    │       │   │       └── reviews/...
    │       │   └── provider/
    │       │       ├── layout.tsx
    │       │       ├── leads/, quotations/, profile/...
    │       │       ├── notifications/               provider inbox
    │       │       └── reviews/                     provider review surface
    │       └── components/
    │           ├── MarketingHeader.tsx / .module.css
    │           ├── shared/
    │           │   ├── NotificationBell.tsx / .module.css
    │           ├── provider/
    │           │   ├── ProviderHeader.tsx / .module.css
    │           │   ├── ReviewReplyForm.tsx / .module.css
    │           │   ├── FlagReviewForm.tsx / .module.css     NEW v22
    │           │   └── ...
    │           ├── dashboard/
    │           │   ├── JobRow, QuotationCard
    │           │   ├── ReviewForm.tsx / .module.css          NEW v22
    │           │   ├── ReviewBodySection.tsx / .module.css   NEW v22
    │           │   └── CompleteJobButton.tsx / .module.css   NEW v22
    │           └── marketing/
    │               ├── AuthModal.tsx / .module.css           REVISED v23 (forgot subview + Google)
    │               ├── ResetPasswordForm.tsx / .module.css   NEW v23
    │               └── AuthModalProvider.tsx, CityPickerModal, UserMenu
    │
    └── mobile/                        skeleton - Phase 15
```

---

## 4. PHASE COMPLETION STATUS

### COMPLETE

- Phases 0-13b
- All smoke tests green (credits 41/41, quotation 31/31, quotation-customer 36/36, payment 33/33, review 65/65, notification 58/58)
- Phase 14 customer Web
- Provider Web surface (dashboard, leads, lead detail, quotations list + detail, profile editor)
- **Full review system end-to-end** (customer create/edit/delete, provider reply/flag)
- **Notification system** (email + in-app + shared bell + two role-scoped inboxes)
- **Job completion gating** (review form only after item complete)
- **DTO enrichment** (`Review.providerName` full, `Review.customerName` first-name-only via `firstToken`)
- **Waiting-for-reply card** on customer review detail
- **Google OAuth** (GIS ID-token flow, working end-to-end)
- **Remember me** (persistent vs session cookies, drift fix via `bp_remember` marker)
- **Forgot password / Reset password** (email via Resend, `/reset-password` page, full flow working)

### NOT STARTED

- Admin Web Console (Phase 13c)
- Phase 8.5 - Shared-Matching Extraction (Worker deep-imports from API src)
- Phase 15 - Mobile
- Push notifications
- Payment capture UI
- Cloudinary URL builder for reads (blocks avatars + review photos)
- `/account/addresses` page
- `/login` / `/register` / `/signup` redirect routes (see §24)

---

## 5. ROUTE AGGREGATOR (API)

`apps/api/src/routes/index.ts`:

- Global: `routes.use(optionalAuthenticate)` -> `routes.use(geoContext)`
- Mounted: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`, `/provider`, `/admin/matching`, `/quotations`, `/payments`, `/reviews`, `/uploads`, `/notifications`
- Commented future: `/subscriptions`, `/admin`

**Rules:** Cross-cutting middleware mounted ONCE at `/api/v1`. Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`. Static paths before param.

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. public - auth - provider - customer - admin

**Auth:** POST `/auth/register`, `/auth/login`, `/auth/google`, `/auth/refresh`, `/auth/logout`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/change-password`; GET `/auth/me`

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

**Notifications:** GET `/notifications` (paginated), `/notifications/unread-count`, `/notifications/preferences`; POST `/notifications/mark-read`; PATCH `/notifications/preferences`

---

## 7. WIRE CONTRACTS (KEY DTOs)

**Envelope:** `{ success: true; data: T; message: string } | { success: false; data: null; message: string; errors?: readonly string[] }`

**Pagination:** `{ items, page, pageSize, totalItems, totalPages, hasNextPage, hasPrevPage }`

**Money:** `{ amountMinor: number; currency: 'AED' | 'USD' | 'NPR' }`

**Review (v22, with providerName + customerName):**
```ts
interface Review {
  readonly id: string;
  readonly customerId: string;
  readonly customerName: string;       // FIRST NAME ONLY (firstToken extraction)
  readonly providerId: string;
  readonly providerName: string;       // Full provider display name
  readonly quoteRequestId: string;
  readonly refNumber: string;
  readonly itemId: string;
  readonly quotationId: string;
  readonly serviceName: string;
  readonly serviceSlug: string;
  readonly rating: number;
  readonly body: string | null;
  readonly photoPublicIds: readonly string[];
  readonly hasProviderReply: boolean;
  readonly providerReply: ReviewReply | null;
  readonly status: 'pending' | 'published' | 'flagged' | 'rejected' | 'removed';
  readonly publishedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}
```

**Auth (working):**
```ts
interface GoogleLoginInput { readonly idToken: string; }
interface ForgotPasswordInput { readonly email: string; }
interface ResetPasswordInput { readonly token: string; readonly password: string; }
```

**Web-side import rule:** ALWAYS use the shared type from `@businessplus/shared-types`. NEVER declare a local interface to shape an API response.

---

## 8. ENVIRONMENT VARIABLES

**Root `.env`** - read by API and Worker. **`apps/web/.env.local`** - Web only.

**API + Worker required:** `NODE_ENV`, `MONGODB_URI`, `MONGODB_DB_NAME`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`.

**Queue (LIVE):** `WORKER_REDIS_URL` (Upstash TCP).

**Cloudinary (LIVE):** `CLOUDINARY_CLOUD_NAME=zdjqufbs`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_UPLOAD_FOLDER=businessplus`.

**Google OAuth (LIVE):**
- API: `GOOGLE_CLIENT_ID` (must match the Web's value byte-for-byte)
- Web (`apps/web/.env.local`): `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (same value)
- `GOOGLE_CLIENT_SECRET` and `GOOGLE_CALLBACK_URL` are unused placeholders — the GIS ID-token flow does not need them

**Email (LIVE, Resend sandbox):**
```
SMTP_HOST=smtp.resend.com
SMTP_PORT=587
SMTP_USER=resend
SMTP_PASS=re_<your-resend-api-key>
SMTP_SECURE=false
MAIL_FROM="BusinessPlus <onboarding@resend.dev>"
```
Note: `onboarding@resend.dev` can only deliver to the Resend account owner's email. Full delivery to any recipient requires domain verification (see §25).

**Web (`apps/web/.env.local`):** `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:5000/api/v1`

**Test accounts:** see §9.

---

## 9. TEST DATA & CREDENTIALS

**Accounts:**
- **Customer:** `customer@test.local` / `password123`
- **Provider 1 (Rajesh):** `provider1@test.local` / `password123`
- **Provider 2:** `provider2@test.local` / `password123`
- **Providers 3-6:** `provider3` through `provider6` @test.local / `password123`
- **Admin:** `admin@businessplus.local` / `ChangeMe123!`

**Geo:** Dubai `6aaae34f28f2c7fb254d640f`, Abu Dhabi `6aaae34f28f2c7fb254d6410`, Kathmandu `6aaae34f28f2c7fb254d6411`, NYC.

**Catalog:** `cleaning`, `plumbing`, `maintenance`. Deep Cleaning `6aaaef3a28f2c7fb254dc26e`. Plumbing Repair `6aaaef3b28f2c7fb254dc274`.

**PlatformConfig:** singleton `_id: 'singleton'` (`platformMode: 'launch'`, `defaultCitySlug: 'dubai'`, `defaultCurrency: 'AED'`).

**Reference format:** `REF-JB` + 5-digit zero-padded seq.

---

## 10. NOTIFICATION SYSTEM

### Architecture

Three channels, one producer chain:

```
domain event
  -> notification.service.dispatch()  [worker-side]
        -> email        (SMTP via Resend, or console fallback)
        -> insertNotification()  (the notifications collection)
```

Worker-side (`notification.job.ts`) calls `sendNotification()`. Producer sites enqueue on the `notifications` queue via `enqueue()`.

### API files

- `shared/models/Notification.model.ts` - TTL 90 days
- `modules/notification/notification-preferences.repository.ts`
- `modules/notification/notification.repository.ts`
- `modules/notification/notification.service.ts` - dispatcher (SMTP or console fallback; 4 result channels)
- `modules/notification/notification-inbox.service.ts`
- `modules/notification/notification.controller.ts`
- `modules/notification/notification.routes.ts`
- `modules/notification/notification.templates.ts` - 13 templates, all pure renderers

### Result channels (`SendNotificationResult.channel`)

- `'email'` - real SMTP delivery
- `'console-fallback'` - SMTP unconfigured; logged to stdout
- `'inapp-only'` - email suppressed by preferences; in-app row persisted
- `'skipped'` - neither channel fired (both suppressed, or bell-exempt AND email suppressed)

### Preference gates

- `ALWAYS_SEND_TYPES`: `account_verified`, `password_changed` — bypass preferences
- `BELL_EXEMPT_TYPES`: same two — never create a bell row
- Default when no preferences row: every channel on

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

### Two-inbox architecture

- `/notifications` - customer inbox, `(standard)` chrome
- `/provider/notifications` - provider inbox, provider chrome

---

## 11. PHASES 5-13b + PHASE 14 CUSTOMER SLICES

Refer to handoff v22 (in git history). Unchanged.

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

Nav order: Dashboard / Leads / Quotations / Reviews / Profile. Single-dropdown union `'bell' | 'avatar' | null`.

---

## 13. CUSTOMER REVIEW SURFACE

### Pages

| Route | Purpose |
|---|---|
| `/dashboard/reviews` | List with 3 sort tabs (Recent / Highest rated / Lowest rated) |
| `/dashboard/reviews/[id]` | Detail: header, rating card, **body section (edit/delete)**, reply card OR waiting card, back link |

### Fetchers

- `fetchReview(id)` - `GET /reviews/:id` - 401/404 -> null
- `fetchMyReviews(query)` - `GET /reviews/me` - 401/403 -> null
- `fetchProviderReviews(providerId, query)` - `GET /reviews?providerId=<id>` - public

### Reply section always renders one of two cards

- `providerReply !== null` -> blue-accent ReplyCard
- `providerReply === null` -> muted dashed WaitingForReplyCard

---

## 14. PROVIDER REVIEW REPLY SURFACE

### The replies-once model

- `hasProviderReply === false` -> show reply form
- `hasProviderReply === true` -> show read-only ReplyCard

Replies are permanent (no edit/delete endpoint).

---

## 15. CUSTOMER REVIEW SUBMISSION

### The form

`components/dashboard/ReviewForm.tsx` + `.module.css`. Two states: closed (button) and open (star picker + textarea). On success: `router.push('/dashboard/reviews/{id}')`.

### Integration

`/dashboard/jobs/[id]/page.tsx` renders `<ReviewForm>` only when:
- accepted quotation exists, AND
- `item.status === 'completed'`, AND
- the accepted quotation has not yet been reviewed

### API precondition

`POST /reviews` requires completed item + accepted quotation + no existing review.

---

## 16. CUSTOMER JOB COMPLETION

### The button

`components/dashboard/CompleteJobButton.tsx`. Two phases: idle (button) and confirming (inline panel). On success: `router.refresh()`.

### Sequencing rule

```
item.status !== 'completed'                 -> CompleteJobButton ONLY
item.status === 'completed' && !reviewed    -> ReviewForm ONLY
item.status === 'completed' && reviewed     -> NEITHER
```

### Server Action

`markItemComplete(quoteRequestId, itemId)` in `lib/actions/quote-request.action.ts`.

---

## 17. CUSTOMER REVIEW EDIT / DELETE

### The component

`components/dashboard/ReviewBodySection.tsx`. Three modes: `view` / `editing` / `confirming-delete`.

### Local mirror

`committed: { rating, body }` mirrors the server value. On successful save, updates from `result.review` **before** `router.refresh()` — so the view shows new content instantly.

### Delete navigates

After success, `router.push('/dashboard/reviews')` — the review becomes `removed` and refreshing in place would 404.

### Edit window

7 days from `firstEditedAt ?? createdAt`. Enforced by API, not pre-checked client-side.

### Failure field is `error`, not `message`

Every Server Action returns `{ success: false; error: string; code: string | null }`.

---

## 18. PROVIDER REVIEW FLAG

### The form

`components/provider/FlagReviewForm.tsx`. Collapsed: "Report this review" link. Open: reason `<select>` + optional note textarea.

### Conditional note requirement

`reason === 'other'` requires non-empty note. Amber hint + disabled submit until typed.

### Submit button is near-black, not primary blue

Reporting is a mechanism the platform provides but does not encourage.

### Render gate

Only when `review.status === 'published'`.

---

## 19. GOOGLE OAUTH (NEW v23)

### Architecture: GIS ID-token flow, NOT a redirect

The Web loads Google Identity Services (GIS) from `accounts.google.com/gsi/client` on modal open. The user picks an account in a Google-hosted popup; Google returns a signed ID token (JWT). The Web forwards that token to `POST /auth/google`; the API verifies it against Google's public keys and issues the standard session.

### Files

- `apps/web/src/components/marketing/AuthModal.tsx` - loads GIS lazily, renders Google's official button, catches the credential callback
- `apps/web/src/lib/actions/auth.action.ts` - `googleLogin(idToken, remember)` action
- `apps/api/src/modules/auth/auth.service.ts` - `loginWithGoogle(input)` verifies + upserts user (Cases 1-3: existing googleId, existing email, new user)

### Required env vars

- **API `.env`:** `GOOGLE_CLIENT_ID=<client-id>.apps.googleusercontent.com`
- **Web `apps/web/.env.local`:** `NEXT_PUBLIC_GOOGLE_CLIENT_ID=<same-value>`

**Both values must be byte-for-byte identical.** A mismatch produces `AUTH_GOOGLE_INVALID_TOKEN` (audience check fails).

### Google Cloud setup

- Project: `BusinessPlus`
- OAuth consent screen: External, App name "BusinessPlus", test users added
- OAuth Client ID: Web application type
- Authorized JavaScript origins: `http://localhost:3000` **and** `http://127.0.0.1:3000`
- Authorized redirect URIs: none needed
- Client Secret: NOT USED by this flow

### Test user requirement

Until the app is Google-verified, only users on the OAuth consent screen's test users list can complete the sign-in.

### Role assignment

New Google accounts get `role: 'customer'`. Providers must register with email/password first, then link Google.

---

## 20. FORGOT / RESET PASSWORD (NEW v23)

### The full flow

```
1. User clicks "Forgot password?" in AuthModal (sign-in subview)
2. AuthModal shows a subview: enter email
3. Action: requestPasswordReset(email) -> POST /auth/forgot-password
4. API: generates 256-bit opaque token, hashes it, stores on User with 30-min expiry
5. API: enqueues notifications.send_password_reset (v23 change)
6. Worker: resolves user + builds URL -> renderPasswordReset -> sendEmail (Resend SMTP or console)
7. User receives email with link -> /reset-password?token=<raw>
8. Page: ResetPasswordForm(token) - enter new password + confirm
9. Action: resetPassword(token, newPassword) -> POST /auth/reset-password
10. API: verifies token hash + expiry, updates password hash, clears reset token, clears refresh-token hash (invalidates all sessions)
11. User: "Password updated" success state -> "Back to sign in"
12. User signs in with new password
```

### Files

- `apps/web/src/lib/actions/auth.action.ts` - `requestPasswordReset`, `resetPassword`
- `apps/web/src/components/marketing/AuthModal.tsx` - forgot-password subview
- `apps/web/src/components/marketing/ResetPasswordForm.tsx` + `.module.css` - the reset form
- `apps/web/src/app/(marketing)/(standard)/reset-password/page.tsx` + `.module.css` - the destination page
- `apps/api/src/modules/auth/auth.service.ts` - `forgotPassword` enqueues; `resetPassword` completes

### The API's enumeration-safe contract

`POST /auth/forgot-password` returns **200 for every input** — registered, unregistered, malformed. The controller cannot reveal whether an email has an account. `forgotPassword` service is a silent no-op for unregistered/suspended/deleted users.

### Token shape

- 256-bit CSPRNG (`generateOpaqueToken()`)
- SHA-256 hashed before storage (`hashOpaqueToken()`)
- 30-minute expiry (`RESET_TOKEN_TTL_MS = 30 * 60 * 1000`)
- Single-use: cleared on successful reset

### v23 change — enqueue, don't log inline

Before v23, `forgotPassword` logged the URL via `console.warn` in dev and had a `// TODO Phase 12` comment. v23 replaces both with:

```ts
await enqueue(
  'notifications.send_password_reset',
  { userId, email, resetToken: rawToken },
  { idempotencyKey: `password-reset-${rawToken}` },
);
```

Failure is logged and swallowed — the API MUST still return 200, both for enumeration-safety and because a queue outage shouldn't break the response.

### Where the reset URL appears in dev

**Terminal 3 (worker), not Terminal 1 (API).** The API enqueues; the worker logs (or sends via SMTP). Look for:

```
[notification] SMTP not configured; would send:
  to: <email>
  subject: Reset your BusinessPlus password
  body:
Hi <name>,
...
http://localhost:3000/reset-password?token=<hex>
```

Or with SMTP configured:
```
[notification] sent via SMTP { to: '<email>', subject: 'Reset your BusinessPlus password' }
```

### Email provider (Resend)

Currently configured for `smtp.resend.com:587` with the account's API key. **The free sandbox only sends to the Resend account owner's email** (`raiteju3@gmail.com` in current setup). Any other recipient produces a `550` error from Resend:

```
550 You can only send testing emails to your own email address (raiteju3@gmail.com).
```

**Fix for production:** verify a domain on Resend (see §25).

---

## 21. REMEMBER-ME MARKER CONTRACT (NEW v23)

### Three cookies

| Cookie | Content | httpOnly | Read by |
|---|---|---|---|
| `bp_access` | access token JWT | yes | `lib/api.ts`, `proxy.ts` |
| `bp_refresh` | refresh token | yes | `lib/api.ts`, `proxy.ts` |
| `bp_remember` | `'1'` (persistent) or `'0'` (session) | yes | `lib/api.ts`, `proxy.ts` |

### The bug this fixes

Before v23, the two silent-refresh paths (`lib/api.ts` `tryRefresh` and `proxy.ts` `attemptSessionRefresh`) wrote new tokens with unconditional `maxAge`. A user who chose "session-only" (checkbox unchecked) and kept their tab open past 15 minutes had their cookies silently upgraded to persistent on rotation. Their choice was ignored.

### The fix

- `session.ts` `setSessionCookies(tokens, { remember })` writes the marker alongside the tokens
- `lib/api.ts` `tryRefresh` reads `bp_remember` before persisting rotated tokens; forwards as `{ remember }`
- `proxy.ts` reads `bp_remember` before writing response cookies; conditional `maxAge`

Missing marker → treated as `remember: true` (persistent), preserving pre-marker behavior.

### `setSessionCookies` signature

```ts
export async function setSessionCookies(
  tokens: SessionTokens,
  options: SetSessionCookiesOptions = { remember: true },
): Promise<void>
```

`options` is optional to keep the `lib/api.ts` refresh path working without breaking — it passes `{ remember }` explicitly, but future callers can omit and get persistent by default.

### Cross-file constant sync

The three cookie names + marker values are duplicated:
- `lib/api.ts`: `ACCESS_TOKEN_COOKIE`, `FRESH_ACCESS_TOKEN_HEADER`
- `lib/session.ts`: `REFRESH_TOKEN_COOKIE`, `REMEMBER_MARKER_COOKIE`, `REMEMBER_MARKER_PERSISTENT`, `REMEMBER_MARKER_SESSION`
- `proxy.ts`: same three cookie names + marker session value, duplicated because the edge runtime cannot import `next/headers`

A rename touches all three files. The JSDoc on each constant names the source-of-truth module.

---

## 22. ESTIMATEDDURATION CONTRACT CHANGE + ZOD BUG FIX

### The contract

```ts
type DurationUnit = 'hours' | 'days' | 'weeks' | 'months';
interface EstimatedDuration { readonly value: number; readonly unit: DurationUnit; }
```

### The bug (fixed v21)

`quotation.controller.ts` validated `estimatedDurationDays` long after the rename. Zod strips unknown keys by default. Every submission silently dropped the new field. Fix: controller carries `estimatedDuration: estimatedDurationSchema.optional()`.

**Rule:** A Zod schema lagging behind the wire contract causes SILENT data loss at the boundary.

### Runtime workaround

`DURATION_UNITS` exported as a value from shared-types fails Node ESM resolution. Declare `DURATION_UNIT_LITERALS` locally with `as const satisfies readonly DurationUnit[]`.

---

## 23. SESSION RESILIENCE + AUTH MODAL ROUTING

### Middleware

`proxy.ts` injects `x-fresh-access-token` on successful refresh; `lib/api.ts` reads it before falling back to the cookie. This closes the "one-render flash of signed-out."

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

## 24. KNOWN ISSUES / OPEN ITEMS

### Closed this session (v23)

- Shared bell extraction (Known Issue A)
- Two inboxes + "View all" affordance
- Full review system (customer + provider)
- Job completion gating
- `customerName` + `providerName` on Review DTO
- Waiting-for-reply card
- Review edit/delete UI
- Provider flag UI
- Google OAuth (GIS ID-token flow)
- Remember me + drift fix
- Forgot password + reset password page + email delivery via Resend

### Open - priority ordered

**A. `/login` route missing (v23 audit finding).**
Users type `localhost:3000/login` naturally and get a 404. This app has no `/login` page — auth is modal-only. Same applies to `/register` and `/signup`. Fix: add three tiny Server Component routes that `redirect('/')`. ~5 minutes.

**B. Resend domain verification.**
The Resend sandbox only delivers to the account owner's email (`raiteju3@gmail.com`). For real delivery to any recipient, verify a domain at Resend and change `MAIL_FROM`. See §25.

**C. Admin Web Console (Phase 13c).**
Last unbuilt surface. Blocks `platformMode` -> `monetized`. Features: review moderation queue, provider verification, subscription management, PlatformConfig toggles, user management.

**D. Phase 8.5 Worker extraction.**
Worker deep-imports from `@businessplus/api/src/...` in 4 jobs. Needs proper package boundaries.

**E. Payment capture UI.**
API endpoints exist; no Web flow.

**F. Cloudinary URL builder for reads.**
Blocks avatar rendering (currently all avatars are initials) and review photo display.

**G. `/provider` nav "My Leads (0)" hardcoded.**
`getPrimaryAction()` returns `0`. Needs a count endpoint or a slice of the leads fetch.

**H. Provider quotation withdraw.**
API exists; no Web flow. Blocked on state-machine limitation (`quoted -> viewed` back-edge missing).

**I. `/account/addresses` page does not exist.**
Empty-state link on `/cart/submit` targets it.

**J. `UPSTASH_REDIS_URL` (HTTP cache) placeholder.**
Currently disabled.

**K. `AUTO_PUBLISH_ENABLED` module constant.**
Phase 13c moves to `PlatformConfig`.

**L. `Review.providerId` ref metadata.**
Should be `'User'`, declared `'ProviderProfile'`.

**M. Cart item `formData` not moderated.**

**N. `EADDRINUSE` on repeated API restart.**
Port cleanup recipe in §28.

**O. Old notifications with broken deepLink.**
Pre-fix rows 404 until TTL expires.

**P. Review DTO does not carry `assignmentId`.**
Prevents provider review detail from linking back to the lead.

**Q. Orphaned CSS in `(standard)/dashboard/reviews/[id]/page.module.css`.**
The body card styles (`bodyCard`, `bodyHeading`, `bodyText`, `bodyEmpty`) moved into `ReviewBodySection.module.css`. Old rules harmless but dead.

**R. Orphaned `/marketing/layout.module.css` and `ServiceGrid.tsx` + `.module.css`.**

---

## 25. PRE-DEPLOYMENT CHECKLIST

### Hosting plan

| Component | Host | Cost |
|---|---|---|
| Web (`apps/web`) | Vercel Hobby | $0 |
| API (`apps/api`) | Vercel Hobby | $0 |
| Worker (`apps/worker`) | Railway | $5/mo after $5 trial credit |
| MongoDB | Atlas M0 (live) | $0 |
| Redis | Upstash (live) | $0 |
| Cloudinary | Cloudinary (live) | $0 |
| Email | Resend | $0 (3k emails/mo) |
| Domain | Registrar | ~$10-15/year |

**Vercel cannot host the worker.** BullMQ needs a persistent process + TCP Redis; Vercel Functions are ephemeral. This is a correct architecture for this workload, not a workaround.

### Blocking tasks before deploy

1. **Add `/login`, `/register`, `/signup` redirect routes.** ~5 min. See §24 issue A.

2. **Verify a domain on Resend.** Needed so emails deliver to any recipient, not just the account owner.
   - Buy/use a domain you own (`apexweblink.com` if you have it, or a new branded domain)
   - Resend dashboard → **Domains** → Add Domain → copy DNS records
   - Add records at your registrar (SPF, DKIM)
   - Wait 5-60 min for verification
   - Update `.env`: `MAIL_FROM="BusinessPlus <noreply@yourdomain.com>"`
   - Restart worker

3. **Update Google OAuth origins.**
   - Google Cloud Console → OAuth client → add `<your-vercel-domain>.vercel.app` to Authorized JavaScript origins
   - Add `https://<your-domain>` if using custom domain

4. **Set Vercel env vars for Web and API.**
   - Web: `NEXT_PUBLIC_API_BASE_URL=https://<api-project>.vercel.app/api/v1`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`
   - API: `MONGODB_URI`, `MONGODB_DB_NAME`, `JWT_*`, `WORKER_REDIS_URL`, `CLOUDINARY_*`, `GOOGLE_CLIENT_ID`, `SMTP_*`, `MAIL_FROM`, `WEB_BASE_URL=https://<web-domain>`, `API_BASE_URL=https://<api-domain>`

5. **Set Railway env vars for Worker.**
   - Same as API's env vars (worker reads the same `.env` surface)

### Non-blocking but recommended

- **Cloudinary URL builder for reads** — otherwise avatars are all initials in prod
- **Payment capture UI** — needed before `platformMode` flips to monetized
- **Admin Console** — needed before monetized

---

## 26. CODEBASE RULES (HARD CONSTRAINTS - CRITICAL)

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
- Underscore prefix honored ONLY on parameters.
- String literal unions over `enum`. `import type` for type-only. `readonly` on every field.
- **`import type` vs value import discipline:** `Types.ObjectId` as TYPE → `import type`. `new Types.ObjectId()` as VALUE → `import { Types }`.

### JSDoc Comment Rules - CRITICAL

**Never write `*/` inside a `/* ... */` comment.**

**Never use non-ASCII box-drawing or punctuation in file headers.** Use `--` instead of em-dash, `...` instead of ellipsis, straight quotes.

### CSS Module Rules

- `styles.X` resolves to `string | undefined` under `noUncheckedIndexedAccess`. JSX accepts this; a helper with an explicit `: string` return type does NOT.
- Every class referenced in TSX must exist in the companion `.module.css`.
- A `page.tsx` importing `./page.module.css` requires a sibling `.module.css` at the same path (Build Error, not runtime).

### Zod Schema Rules

- A Zod schema is the boundary contract for a handler. When the wire DTO changes, every schema that validates it must change too.

### Server Action Rules

- ONLY async functions may be exported.
- Cookie writes via `cookies()` — Server Actions and Route Handlers only.
- Server Actions must call `revalidatePath('/', 'layout')` on success.
- **Failure shape is `{ success: false; error: string; code: string | null; errors?: readonly string[] }`.** The field is `error`, NOT `message`.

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

- Route groups `(name)` do not appear in URLs.
- Recalculate relative import depth on every file move.
- Server Component default; Client Component opt-in with `'use client'`.
- Always declare `border` explicitly on `<button>` elements.
- `<body suppressHydrationWarning>` on the root layout.
- Do NOT use `redirect()` from a Server Action if the caller wraps the call in try/catch.
- Layouts that read per-request state need `export const dynamic = 'force-dynamic'`.
- No `React.cache()` on user-scoped data that changes mid-session.
- Use `useState<boolean>` for pending flags in forms, not `useTransition`.
- Native `<select>` dropdown positioning is browser-controlled.

---

## 27. CRITICAL LESSONS

Phases 1-14 in v20. v21 in v21. v22 in v22. Session-specific additions (v23):

**274. A page file at the wrong path is a silent 404, not an error.** Saving list-page content into `[id]/page.tsx` compiles fine but routes wrong.

**275. A `page.tsx` that imports `./page.module.css` requires a sibling `page.module.css`.**

**276. Two-inbox is the correct shape for a role-scoped marketplace.**

**277. A "shared component" refactor needs a controlled interface, not internal state.** The bell could have owned its own `isOpen`, but the parent needs the one-dropdown invariant.

**278. `noUnusedLocals` catches type-only aliases too.**

**279. The bell dropdown's empty state is variant-specific.**

**280. A `deepLink` on a template fires a full page load on click.** Old rows keep old deepLinks until TTL.

**281. Review submission may be blocked by an earlier lifecycle step.**

**282. "Where is X?" is a signal, not a question.**

**283. Subtitle links in Server Components need verification against the DTO.**

**284. A Server Action's failure field must match every existing consumer before renaming.** `error`, not `message`.

**285. A local mirror of server state in a Client Component updates the view instantly.**

**286. Delete navigates; flag refreshes.** Removed = 404 for owner; flagged = still readable.

**287. The report form's submit button is deliberately not blue.**

**288. Conditional required fields need a visual hint, not just a disabled button.**

**289. The failure-shape contract between Server Actions and their callers is a codebase-wide convention.**

**290. Relative import depth off-by-one is the most common mid-slice bug.** `(marketing)/(standard)/reset-password/page.tsx` needs **4** up-segments (`../../../../`) to reach `src/`, not 5. Count each route group as one level. Verify before writing.

**291. Google OAuth via GIS ID-token flow needs NO client secret, NO callback URL, NO redirect handler.** The ID token is the credential. Do not build a redirect flow when the API contract accepts an ID token.

**292. `GOOGLE_CLIENT_ID` (API) and `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (Web) must be byte-for-byte identical.** A mismatch produces `AUTH_GOOGLE_INVALID_TOKEN` with no other diagnostic.

**293. Remember-me is a Web-side storage decision, not an auth decision.** The API's refresh token TTL is always 30 days. "Remember me" only decides whether the browser drops the cookies on exit. Persist the preference in a marker cookie so it survives rotation.

**294. Two refresh paths must both read the remember marker.** `lib/api.ts` `tryRefresh` (Server Actions + Route Handlers) and `proxy.ts` `attemptSessionRefresh` (page loads). Missing either one leaves the drift bug half-closed.

**295. Resend (and every professional email provider) requires domain verification before sending to any recipient.** The free sandbox only delivers to the account owner's email. This is not a bug — it is anti-spam. Fix: verify a domain and change `MAIL_FROM`.

**296. Enqueue the notification, don't send inline.** `forgotPassword` must not block the request path on SMTP latency. The queue provides retries for free and the Phase 12 pipeline already exists.

**297. Enumeration-safe endpoints must return 200 even on internal failure.** `forgotPassword` swallows enqueue errors — a queue outage must not create a 500-for-registered / 200-for-unregistered differential.

**298. There is no `/login` page in this app.** Auth is modal-only from `/`. Users expect `/login` and get 404. Add redirect stubs before launch.

**299. Vercel cannot host a BullMQ worker.** Serverless functions are ephemeral; BullMQ needs a persistent process + TCP. Split: Web + API on Vercel, Worker on Railway. This is the correct production architecture, not a workaround.

---

## 28. DEVELOPMENT WORKFLOW (PowerShell Recipes)

**Four-terminal rule:**
- Terminal 1: API (`npm run dev --workspace=@businessplus/api`)
- Terminal 2: Web (`npm run dev --workspace=@businessplus/web`)
- Terminal 3: Worker (`npm run dev --workspace=@businessplus/worker`)
- Terminal 4 (scratch): curl, typecheck, git, port-kill

**The API and Worker terminals must NEVER return to a `PS >` prompt while running.** A returned prompt means the process died. If Web renders but fetches fail with `ECONNREFUSED 127.0.0.1:5000`, the API is down.

**Password reset URL appears in Terminal 3 (worker), NOT Terminal 1 (API).** The API enqueues; the worker logs or sends.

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

**Restart after backend changes:** controller, service, model, route, or template on the API side -> restart Terminal 1. On the worker side -> restart Terminal 3.

---

## 29. LOCKED ARCHITECTURAL DECISIONS

1-200 in v21 (in git history). v22 in v22. Session additions (v23):

**219. Google OAuth uses the GIS ID-token flow, not a redirect flow.** The API contract accepts an ID token. No client secret, no callback URL, no Route Handler needed.

**220. `customerName` on the wire is FIRST NAME ONLY.** Extracted by `firstToken` in `review.service.ts`. Flipping the policy (full name, or "A customer") is a one-line change in that mapper.

**221. The remember-me preference lives in a non-secret `bp_remember` marker cookie.** Read by both refresh paths. Missing marker = persistent (safe default for pre-marker sessions).

**222. `setSessionCookies` has an optional second argument.** Default `{ remember: true }` preserves pre-marker behavior for the `lib/api.ts` refresh path.

**223. `forgotPassword` enqueues; it does not send inline.** SMTP latency must not block the request path. Enumeration-safe + non-blocking is the correct posture.

**224. Enumeration-safe endpoints swallow internal errors.** `forgotPassword` logs and returns 200 even on enqueue failure — a differential response would leak which emails are registered.

**225. Reset tokens are single-use, 30-minute, SHA-256 hashed at rest.**

**226. A successful password reset clears the refresh-token hash.** All existing sessions are invalidated. Forcing re-auth is the correct security posture after a credential change.

**227. The reset success page does NOT auto-navigate.** The user must click "Back to sign in" — a moment of confirmation is the industry pattern.

**228. The `/reset-password` page has no auth gate.** A resetting user is by definition signed out. If signed in on a different device, the API still processes and invalidates all sessions.

**229. The `/login`, `/register`, `/signup` URLs do not exist.** Auth is modal-only from `/`. Add redirect stubs before launch.

**230. Worker must run on a persistent host (Railway), not Vercel.** BullMQ needs an always-on process + TCP Redis. Vercel Functions are ephemeral.

---

## 30. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0-13b complete on the API/worker side. Phase 14 complete on the customer side. Full review system shipped end-to-end. Google OAuth works via GIS ID-token flow. Remember-me drift fixed via the `bp_remember` marker cookie. Forgot/reset password works end-to-end — reset email delivered via Resend SMTP (with a sandbox limitation: only sends to the Resend account owner's email until a domain is verified). **Next priority: (1) add `/login`, `/register`, `/signup` redirect stubs, and (2) verify a domain on Resend so emails deliver to any recipient — both are pre-deploy blockers. See Section 25 Pre-Deployment Checklist.** Follow the ONE FILE PER TURN rule and FOLDER/FILE/STATUS header format. All file headers must be pure ASCII - no box-drawing, no em-dashes, no ellipsis character, no `*/` substrings inside `/* */` comments. Always give absolute Windows paths (`C:\Users\Teju-PC\Desktop\NextJS\businessplus\...`) plus the repo-relative path.

**Context budget:** Start a fresh chat every 8-12 files. Re-paste this document at the top of each new chat. The v23 session pushed past 70 files — well past the budget. **Respect the budget going forward.**

**Four running processes required:** API (T1), Web (T2), Worker (T3), Scratch (T4). If Web renders but fetches fail with `ECONNREFUSED 127.0.0.1:5000`, the API is down — check Terminal 1.

**Restart rules:** After API controller / service / model / route / template change → restart Terminal 1. After Web layout / Server Component / Server Action change → restart Terminal 2. After Worker job change → restart Terminal 3.

**Next handoff trigger:** After the `/login` stubs + Resend domain verification + first successful Vercel deploy land, produce `handoff_v24.md`.

**Pre-launch hardening queue (must be cleared before `platformMode` flips to `monetized`):**
1. `/login` + `/register` + `/signup` redirect stubs
2. Resend domain verification
3. Phase 8.5 Worker extraction
4. Google OAuth flow (verified for production domain)
5. Provider onboarding `/become-a-provider` final polish
6. Admin Web Console (Phase 13c)
7. Cloudinary URL builder for reads
8. Payment capture UI

**Known dead files, safe to delete when convenient:**
- `apps/web/src/app/(marketing)/layout.module.css`
- `apps/web/src/app/(marketing)/ServiceGrid.tsx` + `.module.css`
- Root-level debug artifacts: `deepseek_markdown_v5.md` through `v12.md`, `login*.json`, `qr-*.json`, `me-response.json`, `register.json`, `reuse*.json`, `services.json`
- Orphaned CSS rules in `(standard)/dashboard/reviews/[id]/page.module.css`: `bodyCard`, `bodyHeading`, `bodyText`, `bodyEmpty`

**Gitignore candidates:**
- `apps/api/.cleanup/`

**Two things to commit before starting the next session:**
1. Any uncommitted changes
2. `handoff_v23.md` at the repo root (delete `handoff_v22.md`)

---

*End of handoff v23.0. Full marketplace loop shipped end-to-end (customer browse → submit → provider quote → customer accepts → completes → reviews → provider replies or flags). Google OAuth live. Remember-me drift fixed via the `bp_remember` marker cookie. Forgot/reset password flow working — reset email delivered via Resend. **The two pre-deploy blockers are `/login` redirect stubs and Resend domain verification.** Critical new rules: relative import depth off-by-one is the most common mid-slice bug — count each route group as one level; Google GIS ID-token flow needs no client secret or callback URL; `forgotPassword` enqueues (never sends inline) and swallows errors to preserve enumeration-safety; Vercel cannot host a BullMQ worker — split the deployment (Web + API on Vercel, Worker on Railway). Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, nothing else in the message.*