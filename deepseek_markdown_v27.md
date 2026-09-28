# BusinessPlus - Context Handoff File v23

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 23.0 | Last updated: End of hybrid auth surface (login/register/signup pages), Google OAuth, remember-me drift fix, forgot/reset password full flow.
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
22. Hybrid Auth Surface (NEW v23)
23. EstimatedDuration Contract Change + Zod Bug Fix
24. Session Resilience + Auth Modal Routing
25. Known Issues / Open Items
26. Remaining Work to "Complete" Front-End
27. Pre-Deployment Checklist
28. Codebase Rules (Hard Constraints - Critical)
29. Critical Lessons
30. Development Workflow (PowerShell Recipes)
31. Locked Architectural Decisions
32. Resume Instructions

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries - NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle.

**Two-role model:** `'customer'`, `'provider'`, `'admin'`.

**End-to-end marketplace loop:** customer browses -> cart -> submits quote request -> matching engine assigns providers -> provider submits quotation -> customer accepts -> customer marks complete -> customer reviews -> provider replies OR flags -> customer reads reply via notification deep-link.

**Three Web surfaces:**
- Customer: browse, cart, submit, dashboard, jobs, quotations, reviews (list + detail + submit + edit + delete), notifications inbox, bell
- Provider: dashboard, leads, lead detail, quotations (list + detail), reviews (list + detail + reply + flag), notifications inbox, profile editor, bell
- Admin: **not yet built** (Phase 13c) - is the biggest remaining front-end gap

**Admin design decision (locked):** admin is ONE responsive surface for desktop + mobile.

---

## 2. TECH STACK

**Frontend (Web):** Next.js 16 (App Router, Turbopack) + TypeScript + Vanilla CSS (no Tailwind). Consumes `@businessplus/ui-tokens`. React 19.

**Frontend (Mobile):** React Native + Expo - Phase 15, not started.

**Backend:** Node + Express 4 + TS -> Vercel Functions (Hobby, 10s cap). Worker: Node + BullMQ + ioredis (TCP) -> Railway/Render.

**Data:** MongoDB + Mongoose 8 (Atlas M0). Cache: Upstash Redis (HTTP) - placeholder, disabled. Queue: Upstash Redis (TCP/ioredis) - live. Media: Cloudinary - LIVE.

**Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0 (LIVE via GIS ID-token flow). bcryptjs cost 10.

**Payments:** PayPal REST via raw fetch. `PAYPAL_MODE` sandbox/live. Web UI not built.

**Email:** `nodemailer` (direct SMTP). Resend is the live provider via SMTP relay (`smtp.resend.com:587`, user `resend`, pass = API key). Falls back to console when `SMTP_HOST` unset.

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
    │       │   ├── models/            22 models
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
    │       │   ├── auth.ts, catalog.ts, cities.ts, city.ts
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
    │       │   ├── (auth)/                          NEW v23
    │       │   │   ├── layout.tsx
    │       │   │   ├── layout.module.css
    │       │   │   ├── login/
    │       │   │   │   └── page.tsx
    │       │   │   ├── register/
    │       │   │   │   └── page.tsx
    │       │   │   └── signup/
    │       │   │       └── page.tsx
    │       │   ├── (standard)/
    │       │   │   ├── layout.tsx
    │       │   │   ├── catalog/, services/, cart/, become-a-provider/
    │       │   │   ├── notifications/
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
    │       │       ├── notifications/
    │       │       └── reviews/
    │       └── components/
    │           ├── MarketingHeader.tsx / .module.css
    │           ├── shared/
    │           │   └── NotificationBell.tsx / .module.css
    │           ├── provider/
    │           │   ├── ProviderHeader.tsx / .module.css
    │           │   ├── ReviewReplyForm.tsx / .module.css
    │           │   ├── FlagReviewForm.tsx / .module.css
    │           │   └── ...
    │           ├── dashboard/
    │           │   ├── JobRow, QuotationCard
    │           │   ├── ReviewForm.tsx / .module.css
    │           │   ├── ReviewBodySection.tsx / .module.css
    │           │   └── CompleteJobButton.tsx / .module.css
    │           └── marketing/
    │               ├── AuthModal.tsx / .module.css           REVISED v23 (forgot subview + Google)
    │               ├── AuthPage.tsx                          NEW v23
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
- Provider Web surface
- Full review system end-to-end (customer create/edit/delete, provider reply/flag)
- Notification system (email + in-app + shared bell + two role-scoped inboxes)
- Job completion gating
- DTO enrichment (`Review.providerName` full, `Review.customerName` first-name-only)
- Waiting-for-reply card
- Google OAuth
- Remember me + drift fix
- Forgot password / Reset password flow
- **Hybrid auth surface: modal (in-app) + `/login`, `/register`, `/signup` (direct URL)**

### NOT STARTED - THE REMAINING FRONT-END WORK

- **Admin Web Console (Phase 13c)** - biggest remaining gap. Required before monetization flip.
- **Payment capture UI** - PayPal return/cancel pages + credits purchase + subscription checkout. Required before monetization flip.
- **Cloudinary URL builder for reads** - unblocks real avatars, review photos, quotation attachments.
- **Provider onboarding polish** - `/become-a-provider` final pass + public provider profile pages.
- **Small gaps** - see Section 25.
- **Phase 8.5 Worker extraction** (not front-end, but on pre-launch queue)
- **Phase 15 Mobile** (React Native, entirely separate)
- **Push notifications**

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

**Review:**
```ts
interface Review {
  readonly id: string;
  readonly customerId: string;
  readonly customerName: string;       // FIRST NAME ONLY
  readonly providerId: string;
  readonly providerName: string;       // Full display name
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

**Auth:**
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
- API: `GOOGLE_CLIENT_ID` (must match Web byte-for-byte)
- Web: `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (same value)
- `GOOGLE_CLIENT_SECRET` / `GOOGLE_CALLBACK_URL` are placeholders — the GIS ID-token flow does not need them

**Email (LIVE, Resend sandbox):**
```
SMTP_HOST=smtp.resend.com
SMTP_PORT=587
SMTP_USER=resend
SMTP_PASS=re_<your-resend-api-key>
SMTP_SECURE=false
MAIL_FROM="BusinessPlus <onboarding@resend.dev>"
```
Sandbox limitation: `onboarding@resend.dev` only delivers to the Resend account owner's email. Domain verification required for full delivery.

**Web (`apps/web/.env.local`):** `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:5000/api/v1`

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

```
domain event
  -> notification.service.dispatch()  [worker-side]
        -> email        (SMTP via Resend, or console fallback)
        -> insertNotification()  (the notifications collection)
```

Producer sites enqueue on the `notifications` queue via `enqueue()`.

### API files

- `shared/models/Notification.model.ts` - TTL 90 days
- `modules/notification/notification-preferences.repository.ts`
- `modules/notification/notification.repository.ts`
- `modules/notification/notification.service.ts` - dispatcher (SMTP or console fallback; 4 result channels)
- `modules/notification/notification-inbox.service.ts`
- `modules/notification/notification.controller.ts`
- `modules/notification/notification.routes.ts`
- `modules/notification/notification.templates.ts` - 13 templates

### Result channels

- `'email'` - real SMTP delivery
- `'console-fallback'` - SMTP unconfigured; logged to stdout
- `'inapp-only'` - email suppressed; in-app row persisted
- `'skipped'` - neither channel fired

### Preference gates

- `ALWAYS_SEND_TYPES`: `account_verified`, `password_changed`
- `BELL_EXEMPT_TYPES`: same two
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

### Two-inbox architecture

- `/notifications` - customer inbox
- `/provider/notifications` - provider inbox

---

## 11. PHASES 5-13b + PHASE 14 CUSTOMER SLICES

Refer to handoff v22. Unchanged.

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
| `/provider/reviews/[id]` | Detail + reply form + flag form |
| `/provider/profile` | Profile editor |
| `/provider/notifications` | Inbox |

### Provider header

Nav order: Dashboard / Leads / Quotations / Reviews / Profile. Single-dropdown union `'bell' | 'avatar' | null`.

---

## 13. CUSTOMER REVIEW SURFACE

### Pages

| Route | Purpose |
|---|---|
| `/dashboard/reviews` | List with 3 sort tabs |
| `/dashboard/reviews/[id]` | Detail: header, rating card, body section (edit/delete), reply card OR waiting card |

### Reply section always renders one of two cards

- `providerReply !== null` -> blue-accent ReplyCard
- `providerReply === null` -> muted dashed WaitingForReplyCard

---

## 14. PROVIDER REVIEW REPLY SURFACE

The replies-once model:

- `hasProviderReply === false` -> show reply form
- `hasProviderReply === true` -> show read-only ReplyCard

Replies are permanent (no edit/delete endpoint).

---

## 15. CUSTOMER REVIEW SUBMISSION

`components/dashboard/ReviewForm.tsx`. Two states: closed (button) and open (star picker + textarea). On success: `router.push('/dashboard/reviews/{id}')`.

Rendered by `/dashboard/jobs/[id]/page.tsx` only when the item is completed and the accepted quotation has not yet been reviewed.

---

## 16. CUSTOMER JOB COMPLETION

`components/dashboard/CompleteJobButton.tsx`. Two phases: idle / confirming. On success: `router.refresh()`.

Sequencing rule:

```
item.status !== 'completed'                 -> CompleteJobButton ONLY
item.status === 'completed' && !reviewed    -> ReviewForm ONLY
item.status === 'completed' && reviewed     -> NEITHER
```

Server Action: `markItemComplete(quoteRequestId, itemId)`.

---

## 17. CUSTOMER REVIEW EDIT / DELETE

`components/dashboard/ReviewBodySection.tsx`. Three modes: `view` / `editing` / `confirming-delete`. Local mirror of `{ rating, body }` updated from `result.review` before `router.refresh()`.

Delete navigates: `router.push('/dashboard/reviews')`.

Edit window: 7 days. Enforced by API.

Failure field is `error`, not `message`.

---

## 18. PROVIDER REVIEW FLAG

`components/provider/FlagReviewForm.tsx`. Collapsed link + expanded form. `reason === 'other'` requires a note. Submit button is near-black, not blue. Rendered only when `review.status === 'published'`.

---

## 19. GOOGLE OAUTH

### Architecture: GIS ID-token flow, NOT a redirect

Web loads GIS on modal open; user picks an account; Google returns a signed ID token. Web forwards to `POST /auth/google`; API verifies and issues session.

### Files

- `AuthModal.tsx` - loads GIS lazily, renders Google's official button, catches credential callback
- `lib/actions/auth.action.ts` - `googleLogin(idToken, remember)`
- `auth.service.ts` - `loginWithGoogle(input)` verifies + upserts (Cases 1-3: existing googleId, existing email, new user)

### Required env vars

Both `GOOGLE_CLIENT_ID` (API `.env`) and `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (Web `.env.local`) must be **byte-for-byte identical**.

### Google Cloud setup

- Project: `BusinessPlus`
- OAuth consent screen: External, "BusinessPlus", test users added
- OAuth Client ID: Web application type
- Authorized JavaScript origins: `http://localhost:3000` **and** `http://127.0.0.1:3000`
- Client Secret: NOT USED

---

## 20. FORGOT / RESET PASSWORD

### Flow

```
1. User clicks "Forgot password?" in AuthModal
2. Subview: enter email
3. requestPasswordReset(email) -> POST /auth/forgot-password
4. API generates token, stores hash + expiry
5. API enqueues notifications.send_password_reset
6. Worker: resolves user + builds URL -> renderPasswordReset -> sendEmail
7. User receives email -> /reset-password?token=<raw>
8. ResetPasswordForm(token) - new password + confirm
9. resetPassword(token, newPassword) -> POST /auth/reset-password
10. API verifies, updates password, clears sessions
11. Success state -> "Back to sign in"
```

### Files

- `lib/actions/auth.action.ts` - `requestPasswordReset`, `resetPassword`
- `AuthModal.tsx` - forgot-password subview
- `ResetPasswordForm.tsx` + `.module.css`
- `(standard)/reset-password/page.tsx` + `.module.css`
- `auth.service.ts` - `forgotPassword` enqueues; `resetPassword` completes

### Enumeration-safe

`POST /auth/forgot-password` returns 200 for every input. `forgotPassword` is silent no-op for unregistered/suspended/deleted users.

### Token

- 256-bit CSPRNG
- SHA-256 hashed before storage
- 30-minute expiry
- Single-use

### Reset URL in dev

Appears in **Terminal 3 (worker)**, not Terminal 1 (API).

### Resend sandbox limitation

Free sandbox only sends to the account owner's email (`raiteju3@gmail.com`). Any other recipient produces `550`. Fix: verify a domain (Section 27).

---

## 21. REMEMBER-ME MARKER CONTRACT

### Three cookies

| Cookie | Content | httpOnly | Read by |
|---|---|---|---|
| `bp_access` | access token JWT | yes | `lib/api.ts`, `proxy.ts` |
| `bp_refresh` | refresh token | yes | `lib/api.ts`, `proxy.ts` |
| `bp_remember` | `'1'` (persistent) / `'0'` (session) | yes | `lib/api.ts`, `proxy.ts` |

### `setSessionCookies` signature

```ts
export async function setSessionCookies(
  tokens: SessionTokens,
  options: SetSessionCookiesOptions = { remember: true },
): Promise<void>
```

`options` optional to keep the `lib/api.ts` refresh path working.

### Cross-file constant sync

Cookie names + marker values duplicated in `lib/api.ts`, `lib/session.ts`, `proxy.ts`. A rename touches all three.

---

## 22. HYBRID AUTH SURFACE (NEW v23)

### The problem

Before v23, the app had NO `/login` page. Users typed `localhost:3000/login` from muscle memory and got a 404. Email deep-links, password managers, and SEO all expected a real login URL.

### The solution: modal for in-app, page for direct URL

| Context | Surface |
|---|---|
| Clicked Sign In from within the app | Modal opens in place (preserves page context) |
| Typed `yoursite.com/login` | Full page renders the modal always-open |
| Email link to `/login` | Full page renders |
| Password manager autofill | Full page detects it |
| Google search "businessplus login" | Full page ranks |

### Files

| File | Purpose |
|---|---|
| `app/(marketing)/(auth)/layout.tsx` | Minimal wrapper, deep-blue gradient shell |
| `app/(marketing)/(auth)/layout.module.css` | `.shell` — full-viewport gradient |
| `components/marketing/AuthPage.tsx` | Client Component: `<AuthModal open={true} />` + close-navigates-home + mode-switch-replaces-URL |
| `app/(marketing)/(auth)/login/page.tsx` | Renders `<AuthPage initialMode="sign-in" />` |
| `app/(marketing)/(auth)/register/page.tsx` | Renders `<AuthPage initialMode="register" />` |
| `app/(marketing)/(auth)/signup/page.tsx` | Redirects to `/register` |

### URL surface

| URL | Behavior |
|---|---|
| `/login` | Sign-in page (modal always-open) |
| `/register` | Register page (modal always-open) |
| `/signup` | 307 redirect to `/register` |
| `/reset-password?token=...` | Password reset page (from email link) |

Forgot-password lives as a subview inside the sign-in modal (no separate URL).

### Design decisions

- **Close = `router.push('/')`** — not `router.back()` (may be first URL in session)
- **Mode switch = local state + `router.replace`** — not `push` (avoids Back button toggling between two views of the same modal)
- **Role is hard-coded to `'customer'`** — direct-URL visitors are customers; provider registration happens via the marketing CTA
- **No auth gate** — a signed-in user hitting `/login` gets the modal (no "already signed in" redirect)
- **Deep-blue gradient shell** — matches homepage hero palette, sits behind the modal's dim backdrop

---

## 23. ESTIMATEDDURATION CONTRACT CHANGE + ZOD BUG FIX

```ts
type DurationUnit = 'hours' | 'days' | 'weeks' | 'months';
interface EstimatedDuration { readonly value: number; readonly unit: DurationUnit; }
```

Bug (fixed v21): `quotation.controller.ts` validated `estimatedDurationDays` long after the rename. Zod strips unknown keys by default. Fix: controller carries `estimatedDuration: estimatedDurationSchema.optional()`.

**Rule:** A Zod schema lagging behind the wire contract causes SILENT data loss.

Runtime workaround: `DURATION_UNITS` fails Node ESM resolution; declare `DURATION_UNIT_LITERALS` locally with `as const satisfies readonly DurationUnit[]`.

---

## 24. SESSION RESILIENCE + AUTH MODAL ROUTING

### Middleware

`proxy.ts` injects `x-fresh-access-token` on successful refresh; `lib/api.ts` reads it before falling back to cookie. Closes the "one-render flash of signed-out."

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

## 25. KNOWN ISSUES / OPEN ITEMS

### Closed this session (v23)

- Hybrid auth pages (`/login`, `/register`, `/signup`)
- Google OAuth (GIS ID-token flow)
- Remember me + drift fix
- Forgot password + reset password page + email delivery via Resend
- 404 on `/login` (Section 22 shipped)

### Open - priority ordered

**A. Admin Web Console (Phase 13c).** Entirely unbuilt. Biggest front-end gap. Blocks monetization flip.

**B. Payment capture UI.** API endpoints exist; no Web flow. Required before monetization flip.

**C. Cloudinary URL builder for reads.** Blocks real avatars (currently all initials), review photo display, quotation attachment previews.

**D. Provider onboarding polish.** `/become-a-provider` final pass + public provider profile pages (`/providers/[id]`).

**E. Resend domain verification.** Free sandbox only delivers to account owner. Required before emails deliver to real customers.

**F. Phase 8.5 Worker extraction.** Worker deep-imports from `@businessplus/api/src/...` in 4 jobs.

**G. `/provider` nav "My Leads (0)" hardcoded.** Needs a count endpoint or slice of leads fetch.

**H. Provider quotation withdraw.** API exists; no Web flow. Blocked on state-machine limitation.

**I. `/account/addresses` page does not exist.** Link on `/cart/submit` empty state 404s.

**J. No "Back to homepage" affordance on `/login`/`/register`.** Closing the modal navigates home, but a visible link above the card would be clearer.

**K. No custom 404 / 500 / error boundary pages.** Next.js defaults are generic.

**L. `UPSTASH_REDIS_URL` (HTTP cache) placeholder.** Currently disabled.

**M. `AUTO_PUBLISH_ENABLED` module constant.** Phase 13c moves to `PlatformConfig`.

**N. `Review.providerId` ref metadata.** Should be `'User'`, declared `'ProviderProfile'`.

**O. Cart item `formData` not moderated.**

**P. `EADDRINUSE` on repeated API restart.** Port cleanup recipe in Section 30.

**Q. Old notifications with broken deepLink.** Pre-fix rows 404 until TTL.

**R. Review DTO does not carry `assignmentId`.** Prevents provider review detail from linking back to the lead.

**S. Orphaned CSS.** `(standard)/dashboard/reviews/[id]/page.module.css` body card styles + `/marketing/layout.module.css` + `ServiceGrid.tsx`.

---

## 26. REMAINING WORK TO "COMPLETE" FRONT-END

This is the order to build remaining pieces to declare the Web front-end complete (before deployment).

### Phase 1 - Unblock payments & monetization (highest priority)

**1.1 Cloudinary URL builder for reads** (2 files)
- `lib/cloudinary-url.ts` - `buildCloudinaryUrl(publicId, options)` helper
- Update `Review.photoPublicIds` and `User.avatarUrl` renderers
- Unblocks: real avatars in headers, review photos, quotation attachments

**1.2 Payment capture UI** (8-10 files)
- `/provider/credits` - buy credits page
- `/provider/subscription` - subscription tiers page
- `/payments/return/[flow]/[orderId]` - PayPal return handler
- `/payments/cancel/[flow]/[orderId]` - PayPal cancel handler
- `/account/orders` - order history
- Server Actions for `POST /payments/credits/purchase`, `/payments/subscriptions/checkout`

**1.3 Admin Web Console (Phase 13c)** (15-20 files)
- `/admin` route group with own chrome
- Review moderation queue
- Provider verification workflow
- Subscription management
- PlatformConfig toggles (`platformMode`, `reviewAutoPublish`)
- User management

### Phase 2 - Polish & gaps

**2.1 Provider onboarding polish** (4-6 files)
- `/become-a-provider` final pass
- Public provider profile pages (`/providers/[id]`)

**2.2 Small gaps** (5-8 files)
- `/account/addresses` page (list, add, edit, delete)
- `/provider` lead count badge (real count)
- "Back to homepage" link on `/login`, `/register`
- Custom 404 page
- Custom 500 / error boundary

### Phase 3 - Deployment prep

**3.1 Resend domain verification** (external config)
**3.2 Vercel + Railway deployment** (external config + env vars)
**3.3 Google OAuth origins update for prod domain**

### Non-front-end (parallel or after)

- Phase 8.5 Worker extraction
- Phase 15 Mobile (React Native)
- Push notifications

**Estimated remaining front-end work: ~40-50 files across 3 phases. Roughly 2-4 focused sessions.**

---

## 27. PRE-DEPLOYMENT CHECKLIST

### Hosting plan

| Component | Host | Cost |
|---|---|---|
| Web (`apps/web`) | Vercel Hobby | $0 |
| API (`apps/api`) | Vercel Hobby | $0 |
| Worker (`apps/worker`) | Railway | $5/mo after $5 trial |
| MongoDB | Atlas M0 (live) | $0 |
| Redis | Upstash (live) | $0 |
| Cloudinary | Cloudinary (live) | $0 |
| Email | Resend | $0 (3k emails/mo) |
| Domain | Registrar | ~$10-15/year |

**Vercel cannot host the worker.** BullMQ needs a persistent process + TCP Redis. Split: Web + API on Vercel, Worker on Railway. This is the correct architecture for this workload.

### Blocking tasks

1. **Resend domain verification.** Buy/use a domain, add DNS records at the registrar, wait 5-60 min, update `MAIL_FROM`.
2. **Set Vercel env vars** for Web and API.
3. **Set Railway env vars** for Worker.
4. **Update Google OAuth origins** for the Vercel/prod domain.

### Non-blocking but recommended

- Cloudinary URL builder for reads (avatars + photos)
- Payment capture UI (before `monetized`)
- Admin Console (before `monetized`)

---

## 28. CODEBASE RULES (HARD CONSTRAINTS - CRITICAL)

### AI Execution Rules

- **ONE FILE PER TURN.** Exception: coupled files (flag them).
- **FULL-FILE OUTPUTS ONLY.**
- **FOLDER / FILE / FULL PATH header** - NEW or EXISTING prefix.
- **ABSOLUTE PATHS.** Windows format: `C:\Users\Teju-PC\Desktop\NextJS\businessplus\...`. Plus repo-relative.
- **VERIFY EVERY STEP** with typecheck.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't exist.
- **NO ESSAYS.** Short design notes only.
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Single fenced markdown block, **4-backtick outer fence**, fence closed, nothing else in the message.

### TypeScript Rules

- `strict: true`, all flags. `noUnusedLocals` and `noUnusedParameters` on.
- Underscore prefix honored ONLY on parameters.
- String literal unions over `enum`. `import type` for type-only. `readonly` on every field.
- `import type` vs value import discipline.

### JSDoc Comment Rules - CRITICAL

**Never write `*/` inside a `/* ... */` comment.**

**Never use non-ASCII box-drawing or punctuation in file headers.** Use `--` instead of em-dash.

### CSS Module Rules

- `styles.X` resolves to `string | undefined` under `noUncheckedIndexedAccess`. JSX accepts this; a helper with `: string` return type does NOT.
- Every class referenced in TSX must exist in companion `.module.css`.
- A `page.tsx` importing `./page.module.css` requires a sibling `.module.css`.

### Zod Schema Rules

- A Zod schema is the boundary contract for a handler. When the wire DTO changes, every schema that validates it must change too.

### Server Action Rules

- ONLY async functions may be exported.
- Cookie writes via `cookies()` - Server Actions and Route Handlers only.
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
- Do NOT use `redirect()` from a Server Action if the caller wraps in try/catch.
- Layouts that read per-request state need `export const dynamic = 'force-dynamic'`.
- No `React.cache()` on user-scoped data that changes mid-session.
- Use `useState<boolean>` for pending flags in forms, not `useTransition`.
- Native `<select>` dropdown positioning is browser-controlled.

---

## 29. CRITICAL LESSONS

Phases 1-14 in v20. v21 in v21. v22 in v22. Session additions (v23):

**300. A page file at the wrong path is a silent 404.** Saving list-page content into `[id]/page.tsx` compiles fine but routes wrong.

**301. A `page.tsx` that imports `./page.module.css` requires a sibling `page.module.css`.**

**302. Two-inbox is the correct shape for a role-scoped marketplace.**

**303. A "shared component" refactor needs a controlled interface, not internal state.**

**304. `noUnusedLocals` catches type-only aliases too.**

**305. A `deepLink` on a template fires a full page load on click.**

**306. "Where is X?" is a signal of a feature gap between API and UI.**

**307. Subtitle links in Server Components need verification against the DTO.**

**308. A Server Action's failure field must match every existing consumer before renaming.** `error`, not `message`.

**309. Delete navigates; flag refreshes.**

**310. The report form's submit button is deliberately not blue.**

**311. The failure-shape contract between Server Actions and callers is a codebase-wide convention.**

**312. Relative import depth off-by-one is the most common mid-slice bug.** `(marketing)/(standard)/reset-password/page.tsx` needs **4** up-segments to reach `src/`, not 5. Count each route group as one level.

**313. Google OAuth via GIS ID-token flow needs NO client secret, NO callback URL, NO redirect handler.**

**314. `GOOGLE_CLIENT_ID` and `NEXT_PUBLIC_GOOGLE_CLIENT_ID` must be byte-for-byte identical.** A mismatch produces `AUTH_GOOGLE_INVALID_TOKEN` with no other diagnostic.

**315. Remember-me is a Web-side storage decision, not an auth decision.** The API's refresh token TTL is always 30 days.

**316. Two refresh paths must both read the remember marker.**

**317. Resend (and every professional email provider) requires domain verification before sending to any recipient.**

**318. Enqueue the notification, don't send inline.**

**319. Enumeration-safe endpoints must return 200 even on internal failure.**

**320. There is no `/login` page in this app.** Auth is modal-only from `/`. Add redirect stubs before launch.

**321. Vercel cannot host a BullMQ worker.** Split the deployment.

**322. Modal vs page for auth is not a binary choice.** The industry pattern is BOTH -- modal for in-app context preservation, page for direct URLs / email links / password managers / SEO. The cost of having both is ~100 lines because both mount the SAME `AuthModal` component.

**323. Mode switch inside a modal should `router.replace`, not `push`.** Push would let the browser Back button toggle between two views of the same modal, which is disorienting.

**324. Closing a page-mounted modal should `router.push('/')`, not `router.back()`.** The page may be the first URL in the session; `back()` would try to exit the browser.

**325. A route group parallel to `(standard)` is the right shape for a chrome-less auth surface.** `(auth)` shares the `(marketing)` parent (AuthModalProvider) but skips the MarketingHeader/SiteFooter. Parenthesized groups don't appear in URLs.

---

## 30. DEVELOPMENT WORKFLOW (PowerShell Recipes)

**Four-terminal rule:**
- Terminal 1: API
- Terminal 2: Web
- Terminal 3: Worker
- Terminal 4: Scratch

**API and Worker terminals must NEVER return to a `PS >` prompt while running.**

**Password reset URL appears in Terminal 3 (worker), NOT Terminal 1 (API).**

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

---

## 31. LOCKED ARCHITECTURAL DECISIONS

1-200 in v21 (in git history). v22 in v22. Session additions (v23):

**231. Google OAuth uses the GIS ID-token flow, not a redirect flow.**

**232. `customerName` on the wire is FIRST NAME ONLY.**

**233. The remember-me preference lives in a non-secret `bp_remember` marker cookie.**

**234. `setSessionCookies` has an optional second argument.**

**235. `forgotPassword` enqueues; it does not send inline.**

**236. Enumeration-safe endpoints swallow internal errors.**

**237. Reset tokens are single-use, 30-minute, SHA-256 hashed at rest.**

**238. A successful password reset clears the refresh-token hash.**

**239. The reset success page does NOT auto-navigate.**

**240. The `/reset-password` page has no auth gate.**

**241. Auth uses BOTH a modal (in-app) AND pages (direct URL).** Not one or the other.

**242. The modal and the pages mount the SAME `AuthModal` component.** No duplication of the auth UI.

**243. Mode switch = `router.replace`, not `push`.**

**244. Closing a page-mounted modal = `router.push('/')`, not `back()`.**

**245. `(auth)` is a route group parallel to `(standard)` and `(homepage)`.** Shares the `(marketing)` parent but skips the marketing chrome.

**246. `AuthPage` hard-codes `role="customer"`.** Provider registration happens via the in-app CTA only.

**247. Worker must run on a persistent host (Railway), not Vercel.**

---

## 32. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0-13b complete on the API/worker side. Phase 14 complete on the customer side. Full review system end-to-end. Google OAuth works via GIS ID-token flow. Remember-me drift fixed via the `bp_remember` marker cookie. Forgot/reset password works end-to-end (with a Resend sandbox limitation on delivery). Hybrid auth surface shipped: `/login`, `/register`, `/signup` pages + in-app modal. **Next: continue building front-end to completion before deploying. Order: (1) Cloudinary URL builder for reads, (2) Payment capture UI, (3) Admin Web Console (Phase 13c), (4) Small gaps + polish. See Section 26 for the full work plan.** Follow the ONE FILE PER TURN rule and FOLDER/FILE/STATUS header format. All file headers must be pure ASCII - no box-drawing, no em-dashes, no ellipsis character, no `*/` substrings inside `/* */` comments. Always give absolute Windows paths (`C:\Users\Teju-PC\Desktop\NextJS\businessplus\...`) plus the repo-relative path.

**Context budget:** Start a fresh chat every 8-12 files. Re-paste this document at the top of each new chat.

**Four running processes required:** API (T1), Web (T2), Worker (T3), Scratch (T4).

**Restart rules:** After API controller / service / model / route / template change → restart Terminal 1. After Web layout / Server Component / Server Action change → restart Terminal 2. After Worker job change → restart Terminal 3.

**Next handoff trigger:** After the front-end reaches "complete" (Admin Console + Payment UI + Cloudinary URL builder all shipped), OR after Vercel + Railway deployment succeeds with Resend domain verified, produce `handoff_v24.md`.

**Pre-launch hardening queue (must be cleared before `platformMode` flips to `monetized`):**
1. Cloudinary URL builder for reads
2. Payment capture UI
3. Admin Web Console (Phase 13c)
4. Resend domain verification
5. Provider onboarding polish + public provider profile pages
6. `/account/addresses` page
7. Phase 8.5 Worker extraction
8. Google OAuth origins for prod domain
9. Custom 404 / 500 / error boundary pages

**Known dead files, safe to delete when convenient:**
- `apps/web/src/app/(marketing)/layout.module.css`
- `apps/web/src/app/(marketing)/ServiceGrid.tsx` + `.module.css`
- Root-level debug artifacts: `deepseek_markdown_v5.md` through `v12.md`, `login*.json`, `qr-*.json`, `me-response.json`, `register.json`, `reuse*.json`, `services.json`
- Orphaned CSS in `(standard)/dashboard/reviews/[id]/page.module.css`: `bodyCard`, `bodyHeading`, `bodyText`, `bodyEmpty`

**Gitignore candidates:**
- `apps/api/.cleanup/`

**Two things to commit before starting the next session:**
1. Any uncommitted changes
2. `handoff_v23.md` at the repo root (delete `handoff_v22.md`)

---

*End of handoff v23.0. Full marketplace loop shipped end-to-end. Google OAuth live. Remember-me drift fixed. Forgot/reset password working. Hybrid auth surface (modal + pages) shipped. **Front-end is ~90% complete -- the remaining work plan is Section 26, ordered as: Cloudinary reads -> Payment capture UI -> Admin Console -> small gaps.** Critical rules: relative import depth off-by-one is the most common mid-slice bug; Google GIS ID-token flow needs no client secret or callback URL; forgotPassword enqueues (never sends inline); modal vs page for auth is BOTH, not one; Vercel cannot host a BullMQ worker (split with Railway). Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, nothing else in the message.*