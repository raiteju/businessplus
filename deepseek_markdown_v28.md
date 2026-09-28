# BusinessPlus - Context Handoff File v24

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 24.0 | Last updated: End of Cloudinary reads slice, quotation attachment display (both surfaces), customer account profile page + avatar upload for both roles, review photo submission.
> Save as `handoff_v24.md` at the repo root. Delete `handoff_v23.md`. This is the ONLY handoff file you need.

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
11. Phases 5-13b + Phase 14 Customer Slices (Refer to v23)
12. Provider Web Surface
13. Customer Review Surface
14. Provider Review Reply Surface
15. Customer Review Submission (with photo picker)
16. Customer Job Completion
17. Customer Review Edit / Delete
18. Provider Review Flag
19. Google OAuth
20. Forgot / Reset Password
21. Remember-Me Marker Contract
22. Hybrid Auth Surface
23. EstimatedDuration Contract Change + Zod Bug Fix
24. Session Resilience + Auth Modal Routing
25. Cloudinary Reads (NEW v24)
26. Quotation Attachment Display (NEW v24)
27. Customer Account Profile (NEW v24)
28. Review Photo Submission (NEW v24)
29. Avatar Upload Endpoint (NEW v24)
30. Known Issues / Open Items
31. Remaining Work to "Complete" Front-End
32. Pre-Deployment Checklist
33. Codebase Rules (Hard Constraints - Critical)
34. Critical Lessons
35. Development Workflow (PowerShell Recipes)
36. Locked Architectural Decisions
37. Resume Instructions

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries - NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle.

**Two-role model:** `'customer'`, `'provider'`, `'admin'`.

**End-to-end marketplace loop:** customer browses -> cart -> submits quote request -> matching engine assigns providers -> provider submits quotation -> customer accepts -> customer marks complete -> customer reviews -> provider replies OR flags -> customer reads reply via notification deep-link.

**Three Web surfaces:**
- Customer: browse, cart, submit, dashboard, jobs, quotations, reviews (list + detail + submit + edit + delete), notifications inbox, bell, account profile (NEW v24)
- Provider: dashboard, leads, lead detail, quotations (list + detail), reviews (list + detail + reply + flag), notifications inbox, profile editor (with avatar), bell
- Admin: **not yet built** (Phase 13c) - is the biggest remaining front-end gap

**Admin design decision (locked):** admin is ONE responsive surface for desktop + mobile.

---

## 2. TECH STACK

**Frontend (Web):** Next.js 16 (App Router, Turbopack) + TypeScript + Vanilla CSS (no Tailwind). Consumes `@businessplus/ui-tokens`. React 19.

**Frontend (Mobile):** React Native + Expo - Phase 15, not started.

**Backend:** Node + Express 4 + TS -> Vercel Functions (Hobby, 10s cap). Worker: Node + BullMQ + ioredis (TCP) -> Railway/Render.

**Data:** MongoDB + Mongoose 8 (Atlas M0). Cache: Upstash Redis (HTTP) - placeholder, disabled. Queue: Upstash Redis (TCP/ioredis) - live. Media: Cloudinary - LIVE for both reads (NEW v24) and writes.

**Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0 (LIVE via GIS ID-token flow). bcryptjs cost 10.

**Payments:** PayPal REST via raw fetch. `PAYPAL_MODE` sandbox/live. Web UI not built.

**Email:** `nodemailer` (direct SMTP). Resend is the live provider via SMTP relay (`smtp.resend.com:587`, user `resend`, pass = API key). Falls back to console when `SMTP_HOST` unset.

**GeoIP:** Vercel native headers. Web-side fallback chain in `apps/web/src/proxy.ts`.

**Uploads:** Cloudinary signed uploads. Read-side URL builder shipped v24.

---

## 3. FOLDER STRUCTURE

```
businessplus/
├── package.json / package-lock.json / tsconfig.base.json
├── .gitignore / .prettierrc / eslint.config.mjs / .editorconfig / .env / .env.example
├── handoff_v24.md                     <- THIS FILE
│
├── packages/
│   ├── shared-types/                  (Notification, Review, QuoteRequest, Quotation, EstimatedDuration, Auth)
│   ├── shared-config/
│   └── ui-tokens/
│
└── apps/
    ├── api/                           PHASES 1-13b + v22 + v23 + v24
    │   └── src/
    │       ├── routes/index.ts        MOUNTS ALL ROUTERS
    │       ├── shared/
    │       │   ├── core/  middleware/  moderation/  queue/
    │       │   ├── models/            22 models
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── auth/
    │       │   │   ├── auth.controller.ts         REVISED v24 (updateAvatar handler)
    │       │   │   ├── auth.service.ts            REVISED v24 (updateAvatar)
    │       │   │   ├── auth.repository.ts         REVISED v24 (setAvatarUrl)
    │       │   │   ├── auth.routes.ts             REVISED v24 (PATCH /me/avatar)
    │       │   │   ├── validators/
    │       │   │   │   └── auth.validators.ts     REVISED v24 (updateAvatarSchema)
    │       │   │   └── utils/{password.util,token.util,token-hash.util}.ts
    │       │   ├── notification/     COMPLETE
    │       │   ├── review/           COMPLETE
    │       │   ├── quotation/
    │       │   │   ├── quotation.service.ts       REVISED v24 (avatarPublicId fix)
    │       │   │   └── quotation-customer.service.ts  COMPLETE
    │       │   ├── quote-request, matching, provider, admin, subscription, payment, upload
    │       │   └── ...
    │       └── scripts/
    │
    ├── worker/                        RUNNING - deploy to Railway for prod
    │
    ├── web/                           PHASES 14 + provider + bell + reviews + auth + media (v24)
    │   └── src/
    │       ├── proxy.ts
    │       ├── lib/
    │       │   ├── api.ts
    │       │   ├── session.ts
    │       │   ├── auth.ts, catalog.ts, cities.ts, city.ts
    │       │   ├── cart.ts, address.ts
    │       │   ├── cloudinary.ts                     BROWSER UPLOADER (Phase 14)
    │       │   ├── cloudinary-url.ts                 NEW v24 - READ URL BUILDER
    │       │   ├── quotation.ts                      REVISED v24 (attachmentPublicIds passthrough)
    │       │   ├── quote-request.ts, review.ts, notifications.ts, provider.ts
    │       │   ├── format.ts
    │       │   └── actions/
    │       │       ├── auth.action.ts                REVISED v24 (updateAvatar)
    │       │       ├── notification.action.ts
    │       │       ├── review.action.ts
    │       │       ├── quote-request.action.ts
    │       │       ├── provider.action.ts
    │       │       ├── quotation.action.ts
    │       │       └── ...
    │       ├── app/(marketing)/
    │       │   ├── (homepage)/
    │       │   ├── (auth)/
    │       │   │   ├── layout.tsx
    │       │   │   ├── login/, register/, signup/
    │       │   ├── (standard)/
    │       │   │   ├── layout.tsx
    │       │   │   ├── catalog/, services/, cart/, become-a-provider/
    │       │   │   ├── notifications/
    │       │   │   ├── reset-password/
    │       │   │   ├── account/                       NEW v24
    │       │   │   │   └── profile/
    │       │   │   │       ├── page.tsx
    │       │   │   │       └── page.module.css
    │       │   │   └── dashboard/
    │       │   │       ├── page.tsx + page.module.css
    │       │   │       ├── jobs/...
    │       │   │       └── reviews/...
    │       │   └── provider/
    │       │       ├── layout.tsx                     REVISED v24 (userAvatarUrl prop)
    │       │       ├── leads/, quotations/, profile/...
    │       │       ├── notifications/
    │       │       └── reviews/
    │       └── components/
    │           ├── MarketingHeader.tsx / .module.css  REVISED v24 (UserAvatar)
    │           ├── shared/
    │           │   ├── NotificationBell.tsx / .module.css
    │           │   ├── UserAvatar.tsx / .module.css         NEW v24
    │           │   ├── ReviewPhotoGrid.tsx / .module.css    NEW v24
    │           │   └── AttachmentGrid.tsx / .module.css     NEW v24
    │           ├── marketing/
    │           │   ├── AuthModal.tsx / .module.css
    │           │   ├── AuthPage.tsx
    │           │   ├── ResetPasswordForm.tsx / .module.css
    │           │   ├── CustomerProfileForm.tsx / .module.css  NEW v24
    │           │   ├── UserMenu.tsx / .module.css           REVISED v24 (role-aware items)
    │           │   └── ...
    │           ├── provider/
    │           │   ├── ProviderHeader.tsx / .module.css     REVISED v24 (UserAvatar)
    │           │   ├── ProviderProfileForm.tsx / .module.css REVISED v24 (avatar picker)
    │           │   ├── QuotationForm.tsx / .module.css      REVISED v24 (attachment picker)
    │           │   ├── ReviewReplyForm.tsx / .module.css
    │           │   ├── FlagReviewForm.tsx / .module.css
    │           │   └── ...
    │           ├── dashboard/
    │           │   ├── JobRow, QuotationCard
    │           │   ├── QuotationCard.tsx / .module.css      REVISED v24 (AttachmentGrid)
    │           │   ├── ReviewForm.tsx / .module.css         REVISED v24 (photo picker)
    │           │   ├── ReviewBodySection.tsx / .module.css
    │           │   └── CompleteJobButton.tsx / .module.css
    │           └── marketing/
    │               └── ...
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
- Full review system end-to-end
- Notification system
- Job completion gating
- DTO enrichment
- Google OAuth, remember-me, forgot/reset password
- Hybrid auth surface: modal + `/login`, `/register`, `/signup`
- **Cloudinary reads fully shipped (v24):** `lib/cloudinary-url.ts` builder + `UserAvatar` + `ReviewPhotoGrid` + `AttachmentGrid` components
- **Avatar upload for both roles (v24):** `PATCH /auth/me/avatar` endpoint + picker in provider profile and customer account profile
- **Review photo submission (v24):** multi-photo picker in `ReviewForm.tsx`
- **Quotation attachment submission + display (v24):** attachment picker in `QuotationForm.tsx`, `AttachmentGrid` rendering on provider's own quotation detail AND customer's quotation card
- **Customer account profile page (v24):** `/account/profile` with avatar picker + read-only identity display

### NOT STARTED - THE REMAINING FRONT-END WORK

- **Media Library / Asset Registry (Slice C)** - 18-25 files. Every user's upload history. Recommended next slice.
- **Admin Web Console (Phase 13c)** - 15-20 files. Biggest remaining gap.
- **Payment capture UI** - 8-10 files. Required before monetization flip.
- **Provider onboarding polish** - `/become-a-provider` final pass + public provider profile pages.
- **Small gaps** - see Section 30.
- **Phase 8.5 Worker extraction** - on pre-launch queue.
- **Phase 15 Mobile** - React Native, entirely separate.
- **Push notifications.**

---

## 5. ROUTE AGGREGATOR (API)

`apps/api/src/routes/index.ts` - unchanged from v23 except the new `/auth/me/avatar` route is declared inside `authRouter` (not at the aggregator level).

- Global: `routes.use(optionalAuthenticate)` -> `routes.use(geoContext)`
- Mounted: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`, `/provider`, `/admin/matching`, `/quotations`, `/payments`, `/reviews`, `/uploads`, `/notifications`

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. public - auth - provider - customer - admin

**Auth:** POST `/auth/register`, `/auth/login`, `/auth/google`, `/auth/refresh`, `/auth/logout`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/change-password`; GET `/auth/me`; **PATCH `/auth/me/avatar` (NEW v24)**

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

**Review:** unchanged from v23 except `photoPublicIds` is now actively populated.

**QuotationCustomerRow (REVISED v24):** gained `readonly attachmentPublicIds: readonly string[]` between `messagePreview` and `submittedAt`.

**Auth:**
```ts
interface GoogleLoginInput { readonly idToken: string; }
interface ForgotPasswordInput { readonly email: string; }
interface ResetPasswordInput { readonly token: string; readonly password: string; }
interface UpdateAvatarBody { readonly avatarUrl: string | null; }  // NEW v24
```

**Web-side import rule:** ALWAYS use the shared type from `@businessplus/shared-types`. NEVER declare a local interface to shape an API response.

---

## 8. ENVIRONMENT VARIABLES

**Root `.env`** - read by API and Worker. **`apps/web/.env.local`** - Web only.

**API + Worker required:** `NODE_ENV`, `MONGODB_URI`, `MONGODB_DB_NAME`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`.

**Queue (LIVE):** `WORKER_REDIS_URL` (Upstash TCP).

**Cloudinary (LIVE):** `CLOUDINARY_CLOUD_NAME=zdjqufbs`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_UPLOAD_FOLDER=businessplus`.

**Web-side Cloudinary read (NEW v24, REQUIRED):** `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME=zdjqufbs`. Must match `CLOUDINARY_CLOUD_NAME` byte-for-byte. Without it, `buildCloudinaryUrl` returns null and every avatar / photo / attachment silently falls back to initials or renders nothing.

**Google OAuth (LIVE):**
- API: `GOOGLE_CLIENT_ID` (must match Web byte-for-byte)
- Web: `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (same value)
- `GOOGLE_CLIENT_SECRET` / `GOOGLE_CALLBACK_URL` are placeholders - GIS ID-token flow does not need them

**Email (LIVE, Resend sandbox):**
```
SMTP_HOST=smtp.resend.com
SMTP_PORT=587
SMTP_USER=resend
SMTP_PASS=re_<your-resend-api-key>
SMTP_SECURE=false
MAIL_FROM="BusinessPlus <onboarding@resend.dev>"
```

**Web (`apps/web/.env.local`):** `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:5000/api/v1`

---

## 9. TEST DATA & CREDENTIALS

**Accounts:**
- **Customer:** `customer@test.local` / `password123`
- **Provider 1 (Aisha):** `provider1@test.local` / `password123`
- **Provider 2:** `provider2@test.local` / `password123`
- **Providers 3-6:** `provider3` through `provider6` @test.local / `password123`
- **Admin:** `admin@businessplus.local` / `ChangeMe123!`

**Geo:** Dubai `6aaae34f28f2c7fb254d640f`, Abu Dhabi `6aaae34f28f2c7fb254d6410`, Kathmandu `6aaae34f28f2c7fb254d6411`, NYC.

**Catalog:** `cleaning`, `plumbing`, `maintenance`. Deep Cleaning `6aaaef3a28f2c7fb254dc26e`. Plumbing Repair `6aaaef3b28f2c7fb254dc274`.

**PlatformConfig:** singleton `_id: 'singleton'` (`platformMode: 'launch'`, `defaultCitySlug: 'dubai'`, `defaultCurrency: 'AED'`).

**Reference format:** `REF-JB` + 5-digit zero-padded seq.

---

## 10. NOTIFICATION SYSTEM

Unchanged from v23. See v23 Section 10 (or git history) for architecture, templates, deepLinks table, two-inbox shape.

---

## 11. PHASES 5-13b + PHASE 14 CUSTOMER SLICES

Refer to handoff v23. Unchanged.

---

## 12. PROVIDER WEB SURFACE

### Pages

| Route | Purpose |
|---|---|
| `/provider` | Dashboard: 4 KPI cards + 5 recent leads |
| `/provider/leads` | List with state tabs |
| `/provider/leads/[id]` | Lead detail + QuotationForm (WITH attachment picker v24) |
| `/provider/quotations` | List with 6 status tabs |
| `/provider/quotations/[id]` | Read-only detail (WITH AttachmentGrid v24) |
| `/provider/reviews` | List (customer-name-first) |
| `/provider/reviews/[id]` | Detail + reply form + flag form |
| `/provider/profile` | Profile editor (WITH avatar picker v24) |
| `/provider/notifications` | Inbox |

### Provider header

Nav order: Dashboard / Leads / Quotations / Reviews / Profile. Single-dropdown union `'bell' | 'avatar' | null`. Avatar uses `UserAvatar size="sm"`.

---

## 13. CUSTOMER REVIEW SURFACE

### Pages

| Route | Purpose |
|---|---|
| `/dashboard/reviews` | List with 3 sort tabs |
| `/dashboard/reviews/[id]` | Detail: header, rating card, body section (edit/delete), reply card OR waiting card, **+ ReviewPhotoGrid (v24)** |

### Reply section always renders one of two cards

- `providerReply !== null` -> blue-accent ReplyCard
- `providerReply === null` -> muted dashed WaitingForReplyCard

---

## 14. PROVIDER REVIEW REPLY SURFACE

Unchanged from v23.

### Provider review detail (v24 addition)

`/provider/reviews/[id]` now also renders `<ReviewPhotoGrid photoPublicIds={review.photoPublicIds} />` between the body section and the reply section. Same component the customer page uses.

---

## 15. CUSTOMER REVIEW SUBMISSION (with photo picker)

`components/dashboard/ReviewForm.tsx`. Three states:

- **closed** -- "Leave a review" button
- **open** -- star picker + textarea + **photo picker grid** (v24)
- **submitting** -- all controls disabled

### Photo picker (NEW v24)

- Hidden `<input type="file" accept="image/*" multiple>` driven by `+ Add` tile
- Uploads directly to Cloudinary via `uploadToCloudinary`
- Up to `MAX_PHOTOS = 6` (mirrors API's `.max(6)`)
- Thumbnails render in the grid; each has a remove button
- Submit disabled while uploads are in flight
- On success: `router.push('/dashboard/reviews/{id}')`

---

## 16. CUSTOMER JOB COMPLETION

Unchanged from v23.

---

## 17. CUSTOMER REVIEW EDIT / DELETE

Unchanged from v23.

---

## 18. PROVIDER REVIEW FLAG

Unchanged from v23.

---

## 19. GOOGLE OAUTH

Unchanged from v23.

---

## 20. FORGOT / RESET PASSWORD

Unchanged from v23.

---

## 21. REMEMBER-ME MARKER CONTRACT

Unchanged from v23.

---

## 22. HYBRID AUTH SURFACE

Unchanged from v23.

---

## 23. ESTIMATEDDURATION CONTRACT CHANGE + ZOD BUG FIX

Unchanged from v23.

---

## 24. SESSION RESILIENCE + AUTH MODAL ROUTING

Unchanged from v23.

---

## 25. CLOUDINARY READS (NEW v24)

### Why this slice existed

Before v24, the models stored Cloudinary public IDs (`Review.photoPublicIds`, `Quotation.attachmentPublicIds`, `User.avatarUrl`) but no Web-side component could turn a public ID into a CDN URL. Avatars were initials-only; review photos and quotation attachments never rendered.

### The read URL builder

**File:** `apps/web/src/lib/cloudinary-url.ts`

```ts
buildCloudinaryUrl(
  publicId: string | null | undefined,
  resourceType: 'image' | 'video' | 'raw' = 'image',
  options: CloudinaryTransformOptions = {},
): string | null
```

- Returns `null` for empty / whitespace / unconfigured cloud name
- Passes through absolute URLs unchanged (Google OAuth `picture` claims)
- Skips transforms for `resourceType === 'raw'` (PDFs, docs) -- Cloudinary rejects transforms on raw assets
- Serialises transforms to the CDN path: `w_{n},h_{n},c_{crop},g_{gravity},q_{quality},f_{format},dpr_{dpr}`

### Presets (exported)

- `AVATAR_NAV_PRESET` -- 64x64 fill, face gravity, auto format/quality
- `AVATAR_LARGE_PRESET` -- 128x128 fill, face gravity
- `REVIEW_PHOTO_THUMB_PRESET` -- 240x240 fill, center gravity
- `REVIEW_PHOTO_FULL_PRESET` -- 1600px cap, limit crop, no upscale
- Attachment presets are module-local to `AttachmentGrid.tsx`

### Shared components

- **`UserAvatar.tsx`** -- renders `<img>` or initials circle. `size="sm" | "md" | "lg"`. Falls back to initials on missing URL or `onError`.
- **`ReviewPhotoGrid.tsx`** -- thumbnails + portalled full-viewport lightbox with prev/next and Escape.
- **`AttachmentGrid.tsx`** -- images render as thumbnails; PDFs / docs render as file tiles (icon + truncated filename). Both are `<a target="_blank">`, no lightbox.

### The `AttachmentGrid` image-vs-file heuristic

Cloudinary strips extensions from `image` public IDs and preserves them on `raw` uploads. So "ends with a known raw extension" is an exact test, not a probabilistic one.

---

## 26. QUOTATION ATTACHMENT DISPLAY (NEW v24)

### Where it renders

| Surface | File | Component |
|---|---|---|
| Provider's own quotation detail | `app/(marketing)/provider/quotations/[id]/page.tsx` | `<AttachmentGrid>` |
| Customer's quotation card | `components/dashboard/QuotationCard.tsx` | `<AttachmentGrid>` wrapped in `.attachmentSection` |

### Data flow (customer side)

1. Provider attaches files at submission -> `POST /provider/quotations` body carries `attachmentPublicIds`
2. Stored on the `Quotation` document
3. `listQuotationsForItem` returns full `Quotation[]` with `attachmentPublicIds`
4. Web-side `fetchItemQuotations` (`lib/quotation.ts`) adapter `toCustomerRow` copies `attachmentPublicIds` into `QuotationCustomerRow` (v24 fix -- previously dropped)
5. `QuotationCard` renders `<AttachmentGrid attachmentPublicIds={...} />` when `.length > 0`

### Full-width row on the customer card

`.attachmentSection` uses `grid-column: 1 / -1` because `QuotationCard` is a CSS Grid. The `1 / -1` form auto-adjusts at the mobile breakpoint where the grid drops from three columns to two.

---

## 27. CUSTOMER ACCOUNT PROFILE (NEW v24)

### Route

`/account/profile` under `(marketing)/(standard)/account/profile/`

### Files

| File | Role |
|---|---|
| `page.tsx` | Server Component page, calls `getCurrentUser()`, renders the card wrapper |
| `page.module.css` | Title + subtitle + card shell styling |
| `components/marketing/CustomerProfileForm.tsx` | Client Component: avatar section + read-only identity |
| `components/marketing/CustomerProfileForm.module.css` | Form internals |

### Why it uses `(standard)` not `(auth)`

`(auth)` is reserved for chrome-less modal-mounted pages (`/login`, `/register`, `/signup`). A signed-in settings page inherits the marketing chrome (header + footer) just like every other signed-in surface.

### What can be edited

- **Avatar** -- uploads immediately, no Save button
- **Name / Email** -- read-only text (no API surface for editing yet)

Adding name/email editing is a separate slice (3-4 API files).

### Reachability

`UserMenu.getMenuItemsForRole` now returns real items per role (v24 -- was dormant `[]`):
- customer -> `/account/profile`
- provider -> `/provider/profile`, `/account/profile`
- admin -> `/account/profile`

### Role badge fix

`UserMenu` now correctly renders `Admin` badge for admin role (previously fell through to `Customer`).

---

## 28. REVIEW PHOTO SUBMISSION (NEW v24)

### Where

`components/dashboard/ReviewForm.tsx` -- expanded state now includes a photos section.

### Picker pattern

Same as `QuotationForm.tsx`'s attachment picker:
- Hidden `<input type="file" accept="image/*" multiple>`
- `+ Add` tile in a CSS Grid
- Parallel uploads via `Promise.all([...accepted.map(uploadToCloudinary)])`
- 240x240 thumbnails with remove buttons
- Cap = `MAX_PHOTOS = 6` (mirrors API's `.max(6)`)
- Submit disabled while `uploadingCount > 0`

### Why this slice matters

Before v24, no customer could attach a photo to a review. `Review.photoPublicIds` existed in the model, `ReviewPhotoGrid` rendered it on the detail page, but no form ever populated it. Feature was structurally incomplete.

---

## 29. AVATAR UPLOAD ENDPOINT (NEW v24)

### Endpoint

`PATCH /api/v1/auth/me/avatar` -- body `{ avatarUrl: string | null }`

### Why under `/auth` (not `/provider/profile`)

`avatarUrl` is a field on the `User` document, not on `ProviderProfile`. The provider profile editor is the Web UI that surfaces it, but the write itself is a User-field mutation, and the User-field mutation surface belongs to the auth module.

### No role gate

Both customers and providers can call it. The field is user-scoped, not role-scoped.

### Storage shape tolerance

`avatarUrl` holds either a Cloudinary public ID (uploaded avatar) or an absolute URL (Google OAuth `picture` claim). The Web-side `UserAvatar` component normalizes both shapes at render time.

### No session revocation

Unlike `changePassword`, this does NOT clear the refresh token hash. Avatar change is not a credential change.

### Files changed

1. `packages/shared-types/src/auth.ts` -- no change (existing `OwnProfile.avatarUrl`)
2. `apps/api/src/modules/auth/validators/auth.validators.ts` -- added `updateAvatarSchema` + `UpdateAvatarBody` + `authSchemas.updateAvatar`
3. `apps/api/src/modules/auth/auth.repository.ts` -- added `setAvatarUrl`
4. `apps/api/src/modules/auth/auth.service.ts` -- added `updateAvatar`
5. `apps/api/src/modules/auth/auth.controller.ts` -- added `updateAvatar` handler, imports `UpdateAvatarBody`
6. `apps/api/src/modules/auth/auth.routes.ts` -- added `PATCH /me/avatar` route
7. `apps/web/src/lib/actions/auth.action.ts` -- added `updateAvatar` Server Action
8. `apps/web/src/components/provider/ProviderProfileForm.tsx` -- added avatar picker section
9. `apps/web/src/components/provider/ProviderProfileForm.module.css` -- added picker styles
10. `apps/web/src/app/(marketing)/provider/profile/page.tsx` -- passes `userName` + `initialAvatarUrl`
11. `apps/web/src/app/(marketing)/provider/layout.tsx` -- passes `userAvatarUrl` to header

### Similar pattern for review photos + quotation attachments

Both follow the "upload to Cloudinary first, then submit only the public IDs as JSON" flow. See Section 28 and Section 26.

---

## 30. KNOWN ISSUES / OPEN ITEMS

### Closed in v24

- **Cloudinary URL builder for reads** (was handoff v23 Known Issue C)
- **Avatars rendering as initials only** (was handoff v23 Known Issue K, partially -- now initials are still the fallback, but users can upload real avatars)
- **Review photos never rendering** (was latent -- model had the field, no UI populated it)
- **Quotation attachments never displaying** (was latent -- same shape as above)
- **`avatarPublicId: null` hardcoded in `quotation.service.ts`** -- fixed v24, provider avatars now appear on new quotation cards
- **`.messagePreview` Firefox truncation** -- added standard `line-clamp: 2` alongside the webkit-prefixed version

### Open - priority ordered

**A. `review.service.ts` selects the wrong User field.** In `resolveUserDisplay`:
```ts
.select('name avatarPublicId')    // <-- User model declares `avatarUrl`, not `avatarPublicId`
```
Effect: `Review.customerAvatarPublicId` is written as `null` on every review. No UI currently reads it, so no visible bug. Fix is one line. When a "customer avatar on review card" feature ships, this MUST be fixed first.

**B. Provider dashboard shows duplicate `REF-JB00007` refs.** Five rows in the screenshot all carried the same ref despite different services. Either the seed script wrote the same ref to multiple docs, or the dashboard query is projecting the wrong field. Need to inspect `matching.repository.ts` and the seed script.

**C. `lib/api.ts` network errors don't surface the API host.** Message reads `Network failure reaching /auth/login: fetch failed`. In prod, users see this and have no idea what failed. One-line change to include the host.

**D. Admin Web Console (Phase 13c).** Entirely unbuilt. Biggest remaining front-end gap. Blocks monetization flip.

**E. Payment capture UI.** API endpoints exist; no Web flow. Required before monetization flip.

**F. Media library / asset registry (Slice C).** No user-accessible view of their own uploads. Old assets orphaned on Cloudinary. Provider cannot re-select a previously-uploaded photo. 18-25 files.

**G. Resend domain verification.** Free sandbox only delivers to account owner. Required before emails deliver to real customers.

**H. Phase 8.5 Worker extraction.** Worker deep-imports from `@businessplus/api/src/...` in 4 jobs.

**I. `/provider` nav "My Leads (0)" hardcoded.** Needs a count endpoint or slice of leads fetch.

**J. Provider quotation withdraw.** API exists; no Web flow.

**K. `/account/addresses` page does not exist.** Link on `/cart/submit` empty state 404s.

**L. No "Back to homepage" affordance on `/login`/`/register`.**

**M. No custom 404 / 500 / error boundary pages.**

**N. `UPSTASH_REDIS_URL` (HTTP cache) placeholder.** Currently disabled.

**O. `AUTO_PUBLISH_ENABLED` module constant.** Phase 13c moves to `PlatformConfig`.

**P. `Review.providerId` ref metadata.** Should be `'User'`, declared `'ProviderProfile'`.

**Q. Cart item `formData` not moderated.**

**R. `EADDRINUSE` on repeated API restart.** Port cleanup recipe in Section 35.

**S. Old notifications with broken deepLink.** Pre-fix rows 404 until TTL.

**T. Review DTO does not carry `assignmentId`.** Prevents provider review detail from linking back to the lead.

**U. Dead CSS across several module files.** `avatarInitials` in `ProviderHeader.module.css` and `UserMenu.module.css`; `avatarImage` in `UserMenu.module.css`; `drawerUserAvatar` in `MarketingHeader.module.css`; `photosNote` / `photosHeading` / `photosBody` in two review detail `page.module.css` files; `bodyCard` family on the customer review detail page. Batch cleanup deferred.

**V. Cart item attachments -- no UI.** `CartItem.formData` supports attachments in the model; no form populates it. Deferrable.

**W. No name / email editing on `/account/profile`.** Read-only by design in this slice. Needs 3-4 API files.

**X. Provider profile business name / bio editing not supported.** `provider.service.ts` handles only cityId, services, location, serviceRadiusKm, status.

---

## 31. REMAINING WORK TO "COMPLETE" FRONT-END

This is the recommended order to build remaining pieces to declare the Web front-end complete.

### Phase 1 - Media library (Slice C) -- HIGHEST PRIORITY

**18-25 files.** Recommended as the next slice. Includes:
- `MediaAsset` Mongoose model (`{ ownerId, publicId, secureUrl, resourceType, bytes, format, originalName, createdAt, deletedAt }`)
- `POST /uploads/record` -- browser calls after Cloudinary upload
- `GET /uploads/mine` -- paginated user asset list
- `DELETE /uploads/:id` -- removes from Cloudinary + soft-deletes Mongo row
- `/account/media` page -- grid of every asset the user has uploaded
- `<MediaPicker>` component -- modal with existing assets + new-upload
- Re-wire 4 call sites: avatar (both roles), review photos, quotation attachments
- Optional avatar history

**Why first:** The longer we wait, the more orphaned Cloudinary assets accumulate. Changes the shape of every upload site in the app.

### Phase 2 - Unblock payments & monetization

**2.1 Payment capture UI** (8-10 files)
- `/provider/credits` -- buy credits page
- `/provider/subscription` -- subscription tiers page
- `/payments/return/[flow]/[orderId]` -- PayPal return handler
- `/payments/cancel/[flow]/[orderId]` -- PayPal cancel handler
- `/account/orders` -- order history
- Server Actions for `POST /payments/credits/purchase`, `/payments/subscriptions/checkout`

**2.2 Admin Web Console (Phase 13c)** (15-20 files)
- `/admin` route group with own chrome
- Review moderation queue
- Provider verification workflow
- Subscription management
- PlatformConfig toggles (`platformMode`, `reviewAutoPublish`)
- User management

### Phase 3 - Polish & gaps

**3.1 Provider onboarding polish** (4-6 files)

**3.2 Small gaps** (5-8 files) - address the Known Issues above in priority order

### Phase 4 - Deployment prep

- Resend domain verification
- Vercel + Railway deployment
- Google OAuth origins update for prod domain

### Non-front-end (parallel or after)

- Phase 8.5 Worker extraction
- Phase 15 Mobile
- Push notifications

---

## 32. PRE-DEPLOYMENT CHECKLIST

Unchanged from v23, with one addition:

**Vercel Web env vars must include `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME`.** Without it, every avatar / photo / attachment renders as a fallback or is silently dropped.

---

## 33. CODEBASE RULES (HARD CONSTRAINTS - CRITICAL)

### AI Execution Rules

- **ONE FILE PER TURN.** Exception: coupled files (flag them).
- **FULL-FILE OUTPUTS ONLY.**
- **FOLDER / FILE / FULL PATH header** - NEW or EXISTING prefix.
- **ABSOLUTE PATHS.** Windows format: `C:\Users\Teju-PC\Desktop\NextJS\businessplus\...`. Plus repo-relative.
- **VERIFY EVERY STEP** with typecheck.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't exist.
- **NO ESSAYS.** Short design notes only.
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Single fenced markdown block, 4-backtick outer fence, fence closed, nothing else in the message.

### TypeScript Rules

- `strict: true`, all flags. `noUnusedLocals` and `noUnusedParameters` on.
- Underscore prefix honored ONLY on parameters.
- String literal unions over `enum`. `import type` for type-only. `readonly` on every field.

### JSDoc Comment Rules - CRITICAL

**Never write `*/` inside a `/* ... */` comment.**

**Never use non-ASCII box-drawing or punctuation in file headers.** Use `--` instead of em-dash.

### CSS Module Rules

- `styles.X` resolves to `string | undefined` under `noUncheckedIndexedAccess`. JSX accepts this; a helper with `: string` return type does NOT.
- Every class referenced in TSX must exist in companion `.module.css`.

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

## 34. CRITICAL LESSONS

Phases 1-14 in v20. v21 in v21. v22 in v22. v23 in v23. Session additions (v24):

**326. A wire-contract field that is never populated is a latent bug, not a completed feature.** `Review.photoPublicIds` existed on the model and DTO for two full phases before any form populated it. Same shape with `Quotation.attachmentPublicIds`. When a field exists in the model, check whether a form writes to it.

**327. A Web-side adapter that projects a full DTO down to a compact row shape is a lossy conversion that must be enumerated.** `lib/quotation.ts`'s `toCustomerRow` was silently dropping `attachmentPublicIds` because the compact type didn't declare it. Every field dropped by an adapter should be a deliberate decision, ideally documented.

**328. Cloudinary public IDs carry the folder prefix.** `CLOUDINARY_UPLOAD_FOLDER=businessplus` means stored IDs are `businessplus/xyz`, not bare `xyz`. `buildCloudinaryUrl` does NOT prepend the folder.

**329. Cloudinary strips extensions from `image` uploads but preserves them on `raw` uploads.** This is what makes the image-vs-file heuristic in `AttachmentGrid` exact, not probabilistic.

**330. `avatarUrl` is a `User` field, not a `ProviderProfile` field.** Mutations live under `/auth/*`, not `/provider/*`. The provider profile editor surfaces it because the provider is the editor, not because the field is provider-scoped.

**331. An endpoint with a `null` "clear" semantic needs a required field on the wire.** `UpdateAvatarBody.avatarUrl` is `string | null`, not `string | undefined`. Omitting the field is a validation error; `null` is the explicit clear.

**332. `grid-column: 1 / -1` auto-adjusts to the grid's column count.** Using the negative form (rather than a literal count) means one rule serves both the desktop three-column grid and the mobile two-column grid.

**333. Every `<button>` must declare `border` explicitly.** Handoff Lesson #154 restated because the pattern still bites. `.btnAvatarUpload` etc. all declare it.

**334. A standard CSS property alongside its webkit-prefixed version fixes cross-browser rendering.** `.messagePreview` needs BOTH `-webkit-line-clamp: 2` and `line-clamp: 2`. Firefox ignores the webkit-prefixed property.

**335. A "shared component refactor" needs a controlled interface, not internal state.** Restated from v23 Lesson #303 -- `UserAvatar`, `ReviewPhotoGrid`, `AttachmentGrid` are all controlled: no internal state beyond what the UI owns. `AttachmentGrid` is `'use client'` even though it has no state, because a Client Component parent (QuotationCard) cannot import a Server Component child.

**336. A user-uploaded media slice touches more files than the models suggest.** "Avatars should work" was 11 files across API and Web. "Review photos should work" was 4 files. The estimate "3-4 files" is almost always wrong for cross-cutting concerns.

**337. A `role` ternary that falls through to `Customer` is a bug waiting to happen.** `UserMenu`'s role badge was `role === 'provider' ? 'Provider' : 'Customer'`. Admin rendered as Customer. Fixed v24 by extending the chain. When a union has three values, handle three explicitly.

**338. `revalidatePath('/', 'layout')` + `router.refresh()` is a two-half contract.** The Server Action marks the cache stale; the client fetches. Neither half is optional.

**339. A media component should be a leaf.** `UserAvatar`, `ReviewPhotoGrid`, `AttachmentGrid` each render one concept and accept data via props. No fetching, no state beyond what the UI owns.

**340. When the codebase rule says "one file per turn," the answer to "but these files are coupled" is to flag the coupling, not to bundle anyway.** Preserved even when three files share a feature.

**341. A Zod schema lagging behind the wire contract causes SILENT data loss.** Restated from v23 Lesson #23. `createReviewBodySchema` accepting `photoPublicIds` while `ReviewForm.tsx` didn't send it was the v24 version of this bug.

**342. Firefox ignores `-webkit-line-clamp`.** The unprefixed `line-clamp` is required. Lint rules that catch this (`css(vendorPrefix)`) are worth heeding.

**343. `Event.currentTarget` from an `<input type="file">` change handler must be snapshotted before `.value = ''`.** Clearing the input releases the FileList. `const file = fileList[0]; event.target.value = '';` -- that order.

**344. `onError` on `<img>` is the correct fallback mechanism for a Cloudinary asset that no longer exists.** `UserAvatar` uses it. A broken-image icon in the UI is a worse fallback than initials.

---

## 35. DEVELOPMENT WORKFLOW (PowerShell Recipes)

**Four-terminal rule:**
- Terminal 1: API
- Terminal 2: Web
- Terminal 3: Worker
- Terminal 4: Scratch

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

## 36. LOCKED ARCHITECTURAL DECISIONS

1-200 in v21. v22 in v22. v23 in v23. Session additions (v24):

**248. `avatarUrl` on `User` stores either a Cloudinary public ID or an absolute URL.** `UserAvatar` tolerates both shapes at render time.

**249. `avatarUrl` mutations live under `/auth/me/avatar`, not `/provider/profile/avatar`.** It's a User field.

**250. `PATCH /auth/me/avatar` accepts `string | null`, not `string | undefined`.** The `null` clear semantic requires a required field.

**251. The avatar endpoint has no role gate.** Field is user-scoped.

**252. `AttachmentGrid` is a shared component for both provider's own view and customer's quotation card.** Same pattern as `UserAvatar`.

**253. `ReviewPhotoGrid` uses a portalled lightbox; `AttachmentGrid` uses `<a target="_blank">`.** Photos are user-review artifacts needing scrutiny; attachments are professional docs.

**254. Cloudinary strips extensions from `image` uploads, preserves them on `raw` uploads.** The image-vs-file heuristic in `AttachmentGrid` relies on this.

**255. `QuotationCustomerRow.attachmentPublicIds` is a required field (not optional).** A future adapter forgetting to pass it must be a compile error.

**256. `quotation.service.ts` writes `user.avatarUrl` into the provider snapshot.** Was `null` hardcoded before v24. Snapshots preserve the value at submission time; a later avatar change does not retroactively alter historical quotations.

**257. Provider profile editor's avatar section saves immediately.** Not batched into Save/Cancel. Different collections, different endpoints, immediate-save precedent matches industry norm.

**258. Review photo picker caps at 6.** Mirrors `createReviewBodySchema`'s `.max(6)`.

**259. Quotation attachment picker caps at 10.** Mirrors `createQuotationSchema`'s `.max(10)`.

**260. Uploads run in parallel via `Promise.all`.** Not sequentially. Per-file failure is independent.

**261. `useState<boolean>` for pending flags on uploads, not `useTransition`.** Handoff Lesson #204 restated.

**262. `event.target.value = ''` fires BEFORE the async upload, after snapshotting the files.** See Lesson #343.

**263. `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` is required on Web.** Without it, every media read fails silently to a fallback.

**264. The customer account profile page lives under `(standard)`, not `(auth)`.** It carries the marketing chrome like every other signed-in surface.

**265. Role badge in `UserMenu` handles all three roles explicitly.** No fall-through to Customer.

**266. The three media components each have their own `.module.css`.** No cross-component style sharing.

---

## 37. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0-13b complete on the API/worker side. Phase 14 complete on the customer side. Full review system end-to-end (including photo submission). Google OAuth via GIS ID-token flow. Remember-me via `bp_remember` cookie. Forgot/reset password works end-to-end. Hybrid auth surface shipped. Cloudinary reads fully shipped (URL builder + `UserAvatar` + `ReviewPhotoGrid` + `AttachmentGrid`). Avatar upload for both roles shipped via `PATCH /auth/me/avatar`. Customer account profile page shipped at `/account/profile`. Quotation attachments display on both provider and customer surfaces. **Next: Slice C -- Media library / asset registry (18-25 files). See Section 31 Phase 1.** Follow the ONE FILE PER TURN rule and FOLDER/FILE/STATUS header format. All file headers must be pure ASCII -- no box-drawing, no em-dashes, no ellipsis character, no `*/` substrings inside `/* */` comments. Always give absolute Windows paths (`C:\Users\Teju-PC\Desktop\NextJS\businessplus\...`) plus the repo-relative path.

**Context budget:** Start a fresh chat every 8-12 files. Re-paste this document at the top of each new chat.

**Four running processes required:** API (T1), Web (T2), Worker (T3), Scratch (T4).

**Restart rules:** After API controller / service / model / route / template change → restart Terminal 1. After Web layout / Server Component / Server Action change → restart Terminal 2. After Worker job change → restart Terminal 3.

**Next handoff trigger:** After Slice C (Media library) ships, OR after Payment UI + Admin Console ship. Produce `handoff_v25.md`.

**Pre-launch hardening queue (must be cleared before `platformMode` flips to `monetized`):**
1. Media library / asset registry (Slice C)
2. Payment capture UI
3. Admin Web Console (Phase 13c)
4. Resend domain verification
5. Fix `review.service.ts` `avatarPublicId` -> `avatarUrl` select
6. Fix provider dashboard duplicate refs
7. Provider onboarding polish + public provider profile pages
8. `/account/addresses` page
9. Phase 8.5 Worker extraction
10. Google OAuth origins for prod domain
11. Custom 404 / 500 / error boundary pages
12. Dead CSS cleanup pass

**Known dead files, safe to delete when convenient:**
- `apps/web/src/app/(marketing)/layout.module.css`
- `apps/web/src/app/(marketing)/ServiceGrid.tsx` + `.module.css`
- Root-level debug artifacts: `deepseek_markdown_v5.md` through `v12.md`, `login*.json`, `qr-*.json`, `me-response.json`, `register.json`, `reuse*.json`, `services.json`
- Orphaned CSS in `(standard)/dashboard/reviews/[id]/page.module.css`: `bodyCard`, `bodyHeading`, `bodyText`, `bodyEmpty`
- Orphaned CSS in `provider/reviews/[id]/page.module.css`: `photosNote`, `photosHeading`, `photosBody`
- Orphaned CSS: `avatarInitials` in `ProviderHeader.module.css` and `UserMenu.module.css`; `avatarImage` in `UserMenu.module.css`; `drawerUserAvatar` in `MarketingHeader.module.css`

**Gitignore candidates:**
- `apps/api/.cleanup/`

**Three things to commit before starting the next session:**
1. Any uncommitted changes (many files changed this session)
2. `handoff_v24.md` at the repo root (delete `handoff_v23.md`)
3. Verify `apps/web/.env.local` contains `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME=zdjqufbs`

---

*End of handoff v24.0. Cloudinary reads fully shipped across all surfaces. Avatar upload live for both roles. Customer account profile page live. Quotation attachments render on both provider and customer views. Review photos submit end-to-end. Next: Slice C (Media library / asset registry). Critical rules: one file per turn; wire-contract fields that exist in the model but not in any form are latent bugs; Cloudinary preserves extensions on raw but strips them on image; `-webkit-line-clamp` needs its unprefixed sibling for Firefox; every `<button>` declares border explicitly; `grid-column: 1 / -1` auto-adjusts to grid column count. Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, nothing else in the message.*