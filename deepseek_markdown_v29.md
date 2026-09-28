# BusinessPlus - Context Handoff File v25

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 25.0 | Last updated: End of Slice C (Media Library), hardening pass (items 5/6/12), and QuotationForm PDF-tile fix.
> Save as `handoff_v25.md` at the repo root. Delete `handoff_v24.md`. This is the ONLY handoff file you need.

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
11. Phases 5-13b + Phase 14 (Refer to v24)
12-24. [Prior slices — refer to v24 if needed; only deltas matter here]
25. Slice C — Media Library / Asset Registry (SHIPPED v25)
26. Hardening Pass (SHIPPED v25)
27. Quotation PDF Tile Fix (SHIPPED v25)
28. Verifications Completed (SHIPPED v25)
29. Known Issues / Open Items
30. Remaining Work to "Complete" Front-End
31. Pre-Deployment Checklist
32. Codebase Rules (Hard Constraints — Critical)
33. Critical Lessons (v25 additions)
34. Locked Architectural Decisions (v25 additions)
35. Development Workflow (PowerShell Recipes)
36. Resume Instructions
37. Next Session — Payment Capture UI Upload List

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle.

**Two-role model:** `'customer'`, `'provider'`, `'admin'`.

**End-to-end marketplace loop:** customer browses → cart → submits quote request → matching engine assigns providers → provider submits quotation → customer accepts → customer marks complete → customer reviews → provider replies OR flags → customer reads reply via notification deep-link.

**Three Web surfaces:**
- Customer: browse, cart, submit, dashboard, jobs, quotations, reviews (list + detail + submit + edit + delete), notifications, bell, account profile, **media library (v25)**
- Provider: dashboard, leads, lead detail, quotations (list + detail), reviews (list + detail + reply + flag), notifications, profile editor (with avatar), bell
- Admin: **not yet built** (Phase 13c) — biggest remaining front-end gap

**Admin design decision (locked):** admin is ONE responsive surface for desktop + mobile.

---

## 2. TECH STACK

**Frontend (Web):** Next.js 16 (App Router, Turbopack) + TypeScript + Vanilla CSS Modules + `@businessplus/ui-tokens`. React 19. Local dev on Node v24.

**Frontend (Mobile):** React Native + Expo — Phase 15, not started.

**Backend:** Node + Express 4 + TS → Vercel Functions (Hobby, 10s cap). Worker: Node + BullMQ + ioredis (TCP) → Railway/Render.

**Data:** MongoDB + Mongoose 8 (Atlas M0). Cache: Upstash Redis (HTTP) — placeholder, disabled. Queue: Upstash Redis (TCP/ioredis) — live. Media: Cloudinary — LIVE for reads AND writes.

**Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0 (GIS ID-token flow). bcryptjs cost 10.

**Payments:** PayPal REST via raw fetch. `PAYPAL_MODE` sandbox/live. **Web UI not built — next slice.**

**Email:** `nodemailer` (direct SMTP). Resend via SMTP relay (`smtp.resend.com:587`).

**GeoIP:** Vercel native headers. Web-side fallback chain in `apps/web/src/proxy.ts`.

**Uploads:** Cloudinary signed uploads + read URL builder + **media registry (Slice C, v25)**.

---

## 3. FOLDER STRUCTURE (v25 DELTAS MARKED)

```
businessplus/
├── package.json / tsconfig.base.json / .env / .env.example
├── handoff_v25.md                        <- THIS FILE
├── handoff_v24.md                        <- DELETE
│
├── packages/
│   ├── shared-types/                     (26 modules; media.ts NEW v25)
│   ├── shared-config/
│   └── ui-tokens/
│
└── apps/
    ├── api/                              PHASES 1-13b + v22-v25
    │   └── src/
    │       ├── routes/index.ts
    │       ├── shared/
    │       │   ├── core/  middleware/  moderation/  queue/
    │       │   ├── models/
    │       │   │   └── MediaAsset.model.ts              NEW v25
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── auth/  (unchanged v24)
    │       │   ├── notification/  (unchanged)
    │       │   ├── review/
    │       │   │   └── review.service.ts                REVISED v25 (avatarUrl select fix)
    │       │   ├── quotation/  (unchanged)
    │       │   ├── upload/
    │       │   │   ├── upload.routes.ts                 REVISED v25 (3 new routes)
    │       │   │   ├── upload.controller.ts             (unchanged)
    │       │   │   ├── upload.service.ts                (unchanged)
    │       │   │   ├── media.repository.ts              NEW v25
    │       │   │   ├── media.service.ts                 NEW v25
    │       │   │   └── media.controller.ts              NEW v25
    │       │   └── ...
    │       └── scripts/
    │
    ├── worker/                           (unchanged)
    │
    ├── web/
    │   └── src/
    │       ├── proxy.ts
    │       ├── lib/
    │       │   ├── api.ts  session.ts  auth.ts  catalog.ts  cities.ts
    │       │   ├── cart.ts  address.ts  cloudinary.ts  cloudinary-url.ts
    │       │   ├── quotation.ts  quote-request.ts  review.ts  notifications.ts
    │       │   ├── provider.ts  format.ts
    │       │   ├── media.ts                            NEW v25 (Server Component reads)
    │       │   ├── media-client.ts                     NEW v25 (browser wrapper)
    │       │   └── actions/
    │       │       ├── auth.action.ts  notification.action.ts  review.action.ts
    │       │       ├── quote-request.action.ts  provider.action.ts  quotation.action.ts
    │       │       └── media.action.ts                 NEW v25 (record + delete Server Actions)
    │       ├── app/
    │       │   ├── api/
    │       │   │   └── uploads/
    │       │   │       ├── sign/route.ts               (unchanged)
    │       │   │       └── mine/route.ts               NEW v25 (browser read proxy)
    │       │   └── (marketing)/
    │       │       ├── (standard)/
    │       │       │   ├── account/
    │       │       │   │   ├── profile/
    │       │       │   │   └── media/                  NEW v25
    │       │       │   │       ├── page.tsx
    │       │       │   │       └── page.module.css
    │       │       │   └── dashboard/...
    │       │       └── provider/...
    │       └── components/
    │           ├── MarketingHeader.tsx / .module.css   REVISED v25 (.drawerUserAvatar removed)
    │           ├── shared/
    │           │   ├── UserAvatar.tsx / .module.css    (unchanged)
    │           │   ├── NotificationBell.tsx / .module.css
    │           │   ├── ReviewPhotoGrid.tsx / .module.css
    │           │   ├── AttachmentGrid.tsx / .module.css
    │           │   ├── MediaPicker.tsx / .module.css   NEW v25
    │           │   └── MediaLibraryGrid.tsx / .module.css  NEW v25
    │           ├── marketing/
    │           │   ├── AuthModal.tsx / .module.css
    │           │   ├── CustomerProfileForm.tsx / .module.css  REVISED v25 (picker re-wire)
    │           │   ├── UserMenu.tsx / .module.css      REVISED v25 (avatar classes removed)
    │           │   └── ...
    │           ├── provider/
    │           │   ├── ProviderHeader.tsx / .module.css       REVISED v25 (.avatarInitials removed)
    │           │   ├── ProviderProfileForm.tsx / .module.css  REVISED v25 (picker re-wire)
    │           │   ├── QuotationForm.tsx / .module.css        REVISED v25 (picker re-wire + PDF fix)
    │           │   └── ...
    │           └── dashboard/
    │               ├── ReviewForm.tsx / .module.css           REVISED v25 (picker re-wire)
    │               └── ...
    │
    └── mobile/                           skeleton - Phase 15
```

---

## 4. PHASE COMPLETION STATUS

### COMPLETE

- Phases 0-13b (API + worker)
- All smoke tests green
- Phase 14 customer Web
- Provider Web surface
- Full review system end-to-end (submit + photo + reply + flag)
- Notification system
- Job completion gating
- Google OAuth, remember-me, forgot/reset password
- Hybrid auth surface
- Cloudinary reads (URL builder + UserAvatar + ReviewPhotoGrid + AttachmentGrid)
- Avatar upload for both roles
- Customer account profile page
- **Slice C — Media Library / Asset Registry (v25)**
- **Hardening pass items 5, 6, 12 (v25)**

### NOT STARTED

- **Payment capture UI** — recommended next slice. Full upload list in Section 37.
- **Admin Web Console (Phase 13c)** — biggest remaining front-end gap.
- **Media library backfill script** — legacy Cloudinary assets are invisible to the picker (see Section 29).
- **Provider onboarding polish** + public provider profile pages.
- **Phase 8.5 Worker extraction.**
- **Phase 15 Mobile.**
- **Push notifications.**

---

## 5. ROUTE AGGREGATOR (API)

`apps/api/src/routes/index.ts` — unchanged from v24. `/uploads` mount already exposes the three new v25 routes automatically.

- Global: `routes.use(optionalAuthenticate)` → `routes.use(geoContext)`
- Mounted: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`, `/provider`, `/admin/matching`, `/quotations`, `/payments`, `/reviews`, `/uploads`, `/notifications`

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. public - auth - provider - customer - admin

**Auth:** unchanged

**Geo & Address:** unchanged

**Catalog:** unchanged

**Cart:** unchanged

**Quote Requests:** unchanged

**Provider:** unchanged

**Admin:** unchanged

**Customer Quotations:** unchanged

**Payments:** unchanged (API live, no Web UI)

**Reviews:** unchanged

**Uploads:** POST `/uploads/sign` (public to signed-in); **POST `/uploads/record` (NEW v25)**; **GET `/uploads/mine` (NEW v25)**; **DELETE `/uploads/:id` (NEW v25)**

**Notifications:** unchanged

---

## 7. WIRE CONTRACTS (KEY DTOs)

**Envelope:** unchanged

**Pagination:** unchanged (7 fields)

**Money:** `{ amountMinor: number; currency: 'AED' | 'USD' | 'NPR' }`

**Review:** unchanged

**QuotationCustomerRow:** unchanged from v24

**NEW v25 — Media:**

```ts
type MediaResourceType = 'image' | 'video' | 'raw';

interface MediaAsset {
  readonly id: string;
  readonly publicId: string;
  readonly secureUrl: string;
  readonly resourceType: MediaResourceType;
  readonly bytes: number;
  readonly format: string;
  readonly originalName: string;
  readonly createdAt: string;
}

interface RecordUploadBody {
  readonly publicId: string;
  readonly secureUrl: string;
  readonly resourceType: MediaResourceType;
  readonly bytes: number;
  readonly format: string;
  readonly originalName: string;
}

interface MediaAssetListQuery {
  readonly page?: number;
  readonly pageSize?: number;
  readonly resourceTypes?: readonly MediaResourceType[];
}
```

**Web-side import rule:** ALWAYS use the shared type from `@businessplus/shared-types`. NEVER declare a local interface to shape an API response.

---

## 8. ENVIRONMENT VARIABLES

**Root `.env`** — read by API and Worker. **`apps/web/.env.local`** — Web only.

**API + Worker required:** unchanged.

**Queue (LIVE):** `WORKER_REDIS_URL`.

**Cloudinary (LIVE):**
```
CLOUDINARY_CLOUD_NAME=zdjqufbs
CLOUDINARY_API_KEY=<...>
CLOUDINARY_API_SECRET=<...>
CLOUDINARY_UPLOAD_FOLDER=businessplus
```

**Web-side Cloudinary read (REQUIRED):**
```
NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME=zdjqufbs
```
Must match `CLOUDINARY_CLOUD_NAME` byte-for-byte.

**Google OAuth, Email, Web base URL:** unchanged.

---

## 9. TEST DATA & CREDENTIALS

Unchanged from v24.

---

## 10. NOTIFICATION SYSTEM

Unchanged from v24.

---

## 11. PHASES 5-13b + PHASE 14

Refer to handoff v24. Unchanged.

---

## 12-24. PRIOR SLICES

Refer to v24. All of the following are unchanged:
- Provider Web Surface (§12 v24)
- Customer Review Surface (§13)
- Provider Review Reply Surface (§14)
- Customer Review Submission with photo picker (§15)
- Customer Job Completion (§16)
- Customer Review Edit / Delete (§17)
- Provider Review Flag (§18)
- Google OAuth (§19)
- Forgot / Reset Password (§20)
- Remember-Me Marker Contract (§21)
- Hybrid Auth Surface (§22)
- EstimatedDuration Contract Change (§23)
- Session Resilience + Auth Modal Routing (§24)
- Cloudinary Reads (§25 v24)
- Quotation Attachment Display (§26 v24)
- Customer Account Profile (§27 v24)
- Review Photo Submission (§28 v24)
- Avatar Upload Endpoint (§29 v24)

**One v24 correction:** §30's claim that `review.service.ts` selects `avatarPublicId` on the User model was correct — but the handoff's diagnosis "User model declares `avatarPublicId`, not `avatarUrl`" inverted the truth. `User` declares `avatarUrl`; `review.service.ts` was selecting `avatarPublicId`, which does not exist. Fixed in v25 (Section 26).

---

## 25. SLICE C — MEDIA LIBRARY / ASSET REGISTRY (SHIPPED v25)

### Why the slice existed

Before v25, every upload surface (avatar, review photo, quotation attachment) uploaded a file to Cloudinary and stored the resulting `publicId` on its own model. There was no way for a user to:

- See the assets they had uploaded
- Reuse an existing upload without re-uploading it
- Delete an asset (bytes stayed on Cloudinary forever after the field reference was dropped)

Slice C adds a per-user `MediaAsset` registry. Cloudinary remains the byte store; MongoDB becomes the query surface for "what has this user uploaded?".

### The three API endpoints

| Endpoint | Purpose |
|---|---|
| `POST /uploads/record` | After a browser-side Cloudinary upload succeeds, register the resulting asset against the caller's `userId`. Body is `RecordUploadBody`. 201 on success, 409 on publicId collision. |
| `GET /uploads/mine` | Paginated list of the caller's live assets, newest first. Query `page`, `pageSize`, `resourceTypes` (comma-separated). Returns `Paginated<MediaAsset>`. |
| `DELETE /uploads/:id` | Destroys the bytes on Cloudinary (via signed destroy), then soft-deletes the Mongo row. Ownership enforced by owner-scoped filter (foreign → 404). |

### API files (7)

| File | Role |
|---|---|
| `packages/shared-types/src/media.ts` | Wire contracts (`MediaAsset`, `RecordUploadBody`, `MediaAssetListQuery`, `MediaResourceType`). NEW. |
| `packages/shared-types/src/index.ts` | Added `export * from './media';` (alphabetically between matching and moderation). |
| `apps/api/src/shared/models/MediaAsset.model.ts` | Mongoose schema + 4 indexes (publicId unique-live, owner_recent, owner_type_recent, purge_sweep). |
| `apps/api/src/modules/upload/media.repository.ts` | Data access. Every read filters `deletedAt: null`. `softDeleteForOwner` includes the filter in its query predicate so a second delete returns null (→ 404). |
| `apps/api/src/modules/upload/media.service.ts` | Business logic: `recordUpload`, `listForOwner`, `deleteUpload`. Duplicates `computeSignature` from `upload.service.ts` for the Cloudinary destroy call (documented as a deliberate trade-off). |
| `apps/api/src/modules/upload/media.controller.ts` | HTTP layer. Local Zod schema for `RecordUploadBody`. Inline query parsing (`readQueryString`, `readQueryInt`, `readResourceTypes`). |
| `apps/api/src/modules/upload/upload.routes.ts` | REVISED — three new routes appended below the existing `/sign` route. Static-before-param ordering preserved. |

### Web files (10)

| File | Role |
|---|---|
| `apps/web/src/lib/media.ts` | Server-Component-safe fetcher `fetchMyUploads`. Uses `authedApiFetch`. Returns `Paginated<MediaAsset> | null`. |
| `apps/web/src/lib/actions/media.action.ts` | Server Actions `recordUpload(input)` and `deleteUpload(id)`. Same failure shape as `review.action.ts`. |
| `apps/web/src/app/api/uploads/mine/route.ts` | Route Handler for Client Components. Forwards `page` / `pageSize` / `resourceTypes` verbatim, translates `ApiError` to HTTP response. |
| `apps/web/src/lib/media-client.ts` | Browser wrapper `listMediaAssets`. Returns `ListMediaAssetsResult` (discriminated union). Supports `AbortSignal`. Composes with internal 10s timeout. |
| `apps/web/src/components/shared/MediaPicker.tsx` + `.module.css` | Shared modal picker. Discriminated union on `mode: 'single' | 'multi'`. Single = tile click → immediate `onSelect` + close. Multi = toggle + footer confirm. Handles upload flow internally (`uploadToCloudinary` → `recordUpload`). Caps selection via `maxCount`. |
| `apps/web/src/app/(marketing)/(standard)/account/media/page.tsx` + `page.module.css` | `/account/media` library page. Server Component, page size 60, renders `<MediaLibraryGrid>`. |
| `apps/web/src/components/shared/MediaLibraryGrid.tsx` + `.module.css` | Client island. Grid of tiles with `X` remove per tile. `window.confirm` before delete. Local `formatBytes` helper (moved to `lib/format.ts` when a second consumer appears). |

### The four call sites re-wired

| File | Before | After |
|---|---|---|
| `CustomerProfileForm.tsx` | Inline `<input type="file">` + `uploadToCloudinary` + `updateAvatar` | `<MediaPicker mode="single" resourceTypes={['image']}>` |
| `ProviderProfileForm.tsx` | Same | Same |
| `ReviewForm.tsx` | Inline photo picker + `Promise.all` upload loop | `<MediaPicker mode="multi" maxCount={6} resourceTypes={['image']}>` |
| `QuotationForm.tsx` | Inline attachment picker | `<MediaPicker mode="multi" maxCount={10} resourceTypes={['image', 'raw']}>` |

All four now hold `readonly MediaAsset[]` (not `string[]`) so the caller has `secureUrl` for immediate thumbnail rendering without a second fetch. The picker returns the FULL selection on confirm (not a delta), and the caller replaces its state with the returned array. Reopening the picker seeds from the caller's current selection via `initialSelectedIds`.

### The lifecycle

```
1. Client POSTs /uploads/sign → gets signed upload URL
2. Client POSTs file directly to Cloudinary
3. Cloudinary returns { public_id, secure_url, ... }
4. Client POSTs /uploads/record with those fields → row created
5. Later: GET /uploads/mine (library / picker) or DELETE /uploads/:id
```

Every call site now goes through the picker. Old assets uploaded BEFORE this session exist on Cloudinary but have no `MediaAsset` row — the picker will not surface them for reuse. **This is a known gap, not a bug.** A backfill script (reads existing model fields like `Review.photoPublicIds`, `Quotation.attachmentPublicIds`, `User.avatarUrl`, cross-references Cloudinary, inserts rows) is a separate slice.

### What was tested and confirmed

- `/account/media` renders with 0 assets (empty state) and with ≥1 asset (grid).
- Customer avatar picker: opens, loads library, "Upload new" uploads to Cloudinary, records to Mongo, closes, updates avatar preview + header.
- Provider avatar picker: opens, loads library, upload works.
- Review photo picker: opens with image-only filter, pick → confirm → tile appears in review form, `+ Edit` reopens with the current selection pre-checked, deselect + confirm drops the tile. End-to-end review submission with 1 photo renders `<ReviewPhotoGrid>` correctly on the review detail page.
- Quotation attachment picker: opens with image+raw filter, upload PDF works, PDF tile renders as a text-label card in both the picker and the form's confirmation grid (see Section 27).
- Delete from library: confirm dialog → tile disappears → count updates.

---

## 26. HARDENING PASS (SHIPPED v25)

### Item 5 — `review.service.ts` avatar select fix

**Bug:** `resolveUserDisplay` selected `avatarPublicId` on `User`. The field does not exist — `User.model.ts` declares `avatarUrl`. Result: `Review.customerAvatarPublicId` was written as `null` on every review, silently.

**Fix:** `resolveUserDisplay` in `review.service.ts` now selects `avatarUrl` and returns `user?.avatarUrl ?? null`. Three-line change plus a JSDoc note explaining why the local return field is still called `avatarPublicId` (it matches the review's own storage field name).

**Effect:** new reviews carry the customer's real avatar. Existing rows unchanged — a backfill is a separate slice if wanted. No UI reads this field yet.

### Item 6 — Provider dashboard duplicate refs — NOT A BUG

The handoff claimed five provider-dashboard rows carried the same `REF-JB00007`. Investigation:

- `QuoteRequest.refNumber` is **per-request**, not per-item.
- A **lead** is one row per (QuoteRequest × item) pairing.
- Submitting 5 services in one request produces 5 items → 5 leads → all showing `REF-JB00007`. The service name column distinguishes them.

**Conclusion:** the projection is correct. The handoff item was a misread screenshot. No code change. Lesson added.

### Item 12 — Dead CSS cleanup

Seven files cleaned. Full table in Section 33's lessons.

| File | Removed |
|---|---|
| `CustomerProfileForm.module.css` | `.avatarInput` |
| `ProviderProfileForm.module.css` | `.avatarInput` |
| `MarketingHeader.module.css` | `.drawerUserAvatar` |
| `UserMenu.module.css` | `.avatarImage`, `.avatarInitial` |
| `ProviderHeader.module.css` | `.avatarInitials` |
| `apps/web/src/app/(marketing)/(standard)/dashboard/reviews/[id]/page.module.css` | `.bodyCard`, `.bodyHeading`, `.bodyText`, `.bodyEmpty`, `.photosNote`, `.photosHeading`, `.photosBody` |
| `apps/web/src/app/(marketing)/provider/reviews/[id]/page.module.css` | `.subtitleLink`, duplicate `.metaValue` |

**Two v24 handoff claims were WRONG:**
- The provider review detail page did NOT have `photosNote` / `photosHeading` / `photosBody` classes. That file renders `<ReviewPhotoGrid>` directly.
- The provider review detail page's `bodyCard` family is **live**, not dead — unlike the customer page, the provider page has NOT extracted the body into a Client Component.

Both corrections are documented in the file headers of the affected CSS modules.

---

## 27. QUOTATION PDF TILE FIX (SHIPPED v25)

**Bug:** `QuotationForm.tsx`'s attachment tile grid rendered `<img src={attachment.secureUrl}>` unconditionally. For a `raw` asset (PDF, DOCX), the browser shows a broken-image icon.

**Fix:** the `.map()` now branches on `attachment.resourceType === 'image'`:
- `image` → `<img src={attachment.secureUrl}>`
- `raw` → `<span>{attachment.format.toUpperCase()}</span>` (e.g. "PDF", "DOCX")

New CSS class `.attachmentFileLabel` fills the 1:1 tile via `display: flex`, centers the text, uses the same 13px / 700 / `0.06em` style as `.tileFileLabel` in `MediaPicker.module.css` and `.previewFileLabel` in `MediaLibraryGrid.module.css`, so the three surfaces look identical.

**Verification:** provider lead detail → Attachments → `+ Add` → upload a PDF → tile shows "PDF" in both the picker and the form's confirmation grid.

---

## 28. VERIFICATIONS COMPLETED (v25)

All five Slice C flows passed:

| Flow | Result |
|---|---|
| 1. `/account/media` renders (empty and non-empty) | ✅ |
| 2. Customer avatar picker end-to-end | ✅ |
| 3. Review photo picker (pick → upload → submit → grid renders) | ✅ |
| 4. Quotation attachment picker (with PDF tile fix) | ✅ |
| 5. Delete from library | ✅ |

**Bonus verified:** the provider review reply flow end-to-end (submit → pill flips to REPLIED → reply card renders with timestamp → "Replies are permanent" notice renders).

**Runtime check:** Node v24.20.0 confirmed — `AbortSignal.any` (used in `media-client.ts`) is available.

---

## 29. KNOWN ISSUES / OPEN ITEMS

### Closed in v25

- Review photo submission renders end-to-end (was latent in v24)
- Quotation attachments display on both provider and customer surfaces (was latent)
- `avatarPublicId` on `User` (does not exist) selected in `review.service.ts` — fixed
- Provider dashboard "duplicate refs" — investigated, not a bug
- Dead CSS — seven files cleaned

### Open — priority ordered

**A. Legacy Cloudinary assets are invisible to the media library.** Every avatar/photo/attachment uploaded BEFORE this session exists on Cloudinary but has no `MediaAsset` row. The picker cannot surface them for reuse; the library does not list them. A backfill script (reads existing model fields, cross-references Cloudinary, inserts rows) is a separate slice. Estimated 4-6 files.

**B. Payment capture UI.** Entirely unbuilt on Web. See Section 37 for the full upload list.

**C. Admin Web Console (Phase 13c).** Entirely unbuilt. Biggest remaining front-end gap. Blocks monetization flip.

**D. Resend domain verification.** Free sandbox only delivers to account owner. Required before emails deliver to real customers.

**E. Phase 8.5 Worker extraction.** Worker deep-imports from `@businessplus/api/src/...` in 4 jobs.

**F. `/provider` nav "My Leads (0)" hardcoded.** Needs a count endpoint or slice of leads fetch. `getPrimaryAction` in `MarketingHeader.tsx` and `HeroNav.tsx`.

**G. Provider quotation withdraw.** API exists; no Web flow.

**H. `/account/addresses` page does not exist.** Link on `/cart/submit` empty state 404s.

**I. No "Back to homepage" affordance on `/login`/`/register`.**

**J. No custom 404 / 500 / error boundary pages.**

**K. `UPSTASH_REDIS_URL` (HTTP cache) placeholder.** Currently disabled.

**L. `AUTO_PUBLISH_ENABLED` module constant.** Phase 13c moves to `PlatformConfig`.

**M. `Review.providerId` ref metadata.** Should be `'User'`, declared `'ProviderProfile'`.

**N. Cart item `formData` not moderated.**

**O. `EADDRINUSE` on repeated API restart.** Port cleanup recipe in Section 35.

**P. Old notifications with broken deepLink.** Pre-fix rows 404 until TTL.

**Q. Review DTO does not carry `assignmentId`.** Prevents provider review detail from linking back to the lead.

**R. No name / email editing on `/account/profile`.** Read-only by design.

**S. Provider profile business name / bio editing not supported.**

**T. Duplicate-upload message in the picker is user-hostile.** When a publicId is already registered, the picker shows "Already in your library." as a red error. The correct behavior is to silently select the existing asset. One-branch fix in `MediaPicker.tsx`'s upload handler. Only fires on a rare race (Cloudinary auto-suffixes on filename collision by default), so this was not observed in testing.

**U. The picker's "Load more" pagination caps at page 1 if the user never scrolls.** Fine for a library under 60 assets; the "Manage library" footer link to `/account/media` is the escape hatch. Revisit when a user has >200 assets.

---

## 30. REMAINING WORK TO "COMPLETE" FRONT-END

### Phase 1 — Media library backfill

4-6 files:
- New `apps/api/src/scripts/backfill-media-assets.ts` — reads `User.avatarUrl`, `Review.photoPublicIds`, `Quotation.attachmentPublicIds`, cross-references Cloudinary, inserts `MediaAsset` rows.
- One-shot; run once at deploy or as a CLI.

### Phase 2 — Unblock payments & monetization

**2.1 Payment capture UI** (8-10 files) — Section 37.

**2.2 Admin Web Console (Phase 13c)** (15-20 files):
- `/admin` route group with own chrome
- Review moderation queue
- Provider verification workflow
- Subscription management
- PlatformConfig toggles
- User management

### Phase 3 — Polish & gaps

**3.1 Provider onboarding polish** (4-6 files)

**3.2 Small gaps** (5-8 files) — items A-R from Section 29 in priority order.

### Phase 4 — Deployment prep

- Resend domain verification
- Vercel + Railway deployment
- Google OAuth origins update for prod domain

### Non-front-end (parallel)

- Phase 8.5 Worker extraction
- Phase 15 Mobile
- Push notifications

---

## 31. PRE-DEPLOYMENT CHECKLIST

Unchanged from v24, with one addition:

**Vercel Web env vars must include `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME`.** Without it, every avatar / photo / attachment / media-tile render silently falls back to initials or renders nothing.

---

## 32. CODEBASE RULES (HARD CONSTRAINTS — CRITICAL)

### AI Execution Rules

- **ONE FILE PER TURN.** Exception: coupled files (flag them).
- **FULL-FILE OUTPUTS ONLY.**
- **FOLDER / FILE / FULL PATH header** — NEW or EXISTING prefix.
- **ABSOLUTE PATHS.** Windows format: `C:\Users\Teju-PC\Desktop\NextJS\businessplus\...`. Plus repo-relative.
- **VERIFY EVERY STEP** with typecheck.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't exist.
- **NO ESSAYS.** Short design notes only.
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Single fenced markdown block, 4-backtick outer fence, fence closed, nothing else in the message.

### TypeScript Rules

- `strict: true`, all flags. `noUnusedLocals` and `noUnusedParameters` on.
- Underscore prefix honored ONLY on parameters.
- String literal unions over `enum`. `import type` for type-only. `readonly` on every field.

### JSDoc Comment Rules — CRITICAL

**Never write `*/` inside a `/* ... */` comment.**

**Never use non-ASCII box-drawing or punctuation in file headers.** Use `--` instead of em-dash.

### CSS Module Rules

- `styles.X` resolves to `string | undefined` under `noUncheckedIndexedAccess`. JSX accepts this.
- Every class referenced in TSX must exist in companion `.module.css`.
- **Removing a CSS class requires grepping the TSX first.** See v25 lessons for examples of stale handoff cleanup claims.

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
- Do NOT use `redirect()` from a Server Action if the caller wraps in try/catch.
- Layouts that read per-request state need `export const dynamic = 'force-dynamic'`.
- No `React.cache()` on user-scoped data that changes mid-session.
- Use `useState<boolean>` for pending flags in forms, not `useTransition`.
- Native `<select>` dropdown positioning is browser-controlled.

---

## 33. CRITICAL LESSONS (v25 ADDITIONS)

Phases 1-14 in v20. v21 in v21. v22 in v22. v23 in v23. v24 in v24. v25 additions:

**345. A media registry slice is bigger than its models suggest.** Slice C shipped 17 files across API + Web + shared-types. The rule from v24 Lesson #336 ("a user-uploaded media slice touches more files than the models suggest") was restated twice this session — the estimate is never just "one model + one endpoint".

**346. A discriminated union on a component's `mode` prop beats a boolean + companion props.** `MediaPicker` is `mode: 'single' | 'multi'`, and the single branch has no `maxCount` while the multi branch requires it. TypeScript rejects the invalid call sites at compile time. A boolean `isMulti` would let a caller pass `maxCount` to single mode and get silent weirdness.

**347. A component's `onSelect` returning `readonly MediaAsset[]` beats returning `readonly string[]`.** Every call site needs `secureUrl` for immediate thumbnail rendering. Returning bare publicIds forces each caller to build a URL (via `buildCloudinaryUrl`) or fetch the asset separately. The richer shape is the correct one for a picker.

**348. A picker returning the FULL selection (not a delta) makes the caller's state a pure replace.** This is what makes "reopen the picker, deselect one tile, confirm" work correctly with zero delta-tracking code. Appending-deltas is the more intuitive first instinct and the wrong one.

**349. `initialSelectedIds` is what makes the picker idempotent on reopen.** Seeding the picker's selection from the caller's current state means "reopen + confirm unchanged" is a no-op. Without it, reopening would either reset the selection (losing the user's work) or append to it (duplicating).

**350. `AbortSignal.any` requires Node 20+.** Modern Next.js targets Node 20+, but a mismatch is easy to miss locally. When composing an internal timeout signal with a caller signal, `AbortSignal.any([...])` is the correct primitive — and it's a hard requirement to check the local Node version before shipping.

**351. The "mode" question for a shared modal is settled by the number of input shapes, not the number of call sites.** `MediaPicker` has one shape (a list of assets to select from, with an optional upload affordance) and two behaviors (single-pick, multi-pick). One component with a discriminated union serves both. Two components would double the CSS, double the modal chrome, and drift the moment one learns a new trick (upload, camera, drag-drop).

**352. The modal chrome is duplicated in three components — and that's the right call for now.** `AuthModal`, `CityPickerModal`, and `MediaPicker` each carry their own copy of the portal + backdrop + focus-trap + body-scroll-lock pattern. Extracting a shared `<Modal>` would touch working auth code for no functional benefit until a FOURTH modal wants the same shape. This is the correct YAGNI posture — the extraction is a scheduled slice, not a "while we're here" refactor.

**353. A browser-side Client Component that needs an authenticated read goes through a Route Handler.** The Server Component path (`fetchMyUploads` in `lib/media.ts`) uses `authedApiFetch`, which imports `next/headers`. That module throws when imported from a Client Component. The fix is a Route Handler (`app/api/uploads/mine/route.ts`) plus a browser wrapper (`lib/media-client.ts`). Three-layer split: Server reads, Route Handler proxy, browser wrapper. Every authenticated Client Component read should follow this shape.

**354. When you flag a handoff item as "dead", grep the TSX before removing the CSS.** Two v24 handoff claims were wrong (Section 26's item 6 and Section 30's item A). Both were caught by reading the actual files. Never remove a class based on a handoff's memory of what the file contains.

**355. Repeating an identifier across rows is not always a bug.** `QuoteRequest.refNumber` is per-request; a lead is per-item. Five leads from one 5-service request share a refNumber BY DESIGN. Before assuming a projection bug, check the identifier's scoping.

**356. `select` on a Mongoose query accepts field names that do not exist on the schema, silently.** `User.findById(id).select('name avatarPublicId')` on a User model with no `avatarPublicId` field returns an object with `name` set and `avatarPublicId: undefined`. No error, no warning. The bug is only visible when a downstream consumer reads the field. This is the "silent write bug" category the codebase has been bitten by before (Lesson #23, #341).

**357. A `<MediaAsset>` field's name on the wire need not match its source field's name on the storage model.** `Review.customerAvatarPublicId` holds a value read from `User.avatarUrl`. The two names diverge because the review's field name is the historical storage contract; the user's field name is the source of truth. Fixing the SELECT without renaming the STORAGE field is the correct minimal fix.

**358. `Promise.all` in the picker's upload handler keeps per-file failures independent.** One bad file does not abort the batch; successful uploads still land. `Promise.allSettled` would be marginally more correct but the current pattern already produces the right shape — the results array is inspected element-by-element.

**359. `event.target.value = ''` fires AFTER the `Array.from(fileList)` snapshot, never before.** The FileList is released when the input value is cleared. Reversing the order silently produces an empty array. Restated from v24 Lesson #343.

**360. A file that is present in the repo's git tree but not committed is invisible to a fresh context.** The v25 session required manual uploads for every file. Verify that all Slice C files are actually committed before starting Payment UI — otherwise the next session will re-request files that were already written.

---

## 34. LOCKED ARCHITECTURAL DECISIONS (v25 ADDITIONS)

1-200 in v21. v22 in v22. v23 in v23. v24 in v24. v25 additions:

**267. `MediaAsset` is per-user, not per-role.** Every read/write takes the caller's `userId` from the JWT and filters on it. No `authorize(...)` gate.

**268. `publicId` is GLOBALLY unique among live rows.** The partial unique index filters on `deletedAt: null`. Two users cannot register the same Cloudinary publicId — this closes a security hole where the second user's delete would destroy the first user's bytes.

**269. Deletion is soft, then hard-purged by a worker sweep.** `DELETE /uploads/:id` destroys the bytes on Cloudinary first, then sets `deletedAt`. A failed Cloudinary call leaves the row live so the user can retry. The purge sweep (not yet built) hard-deletes rows past a grace window.

**270. `recordUpload` has a two-layer duplicate guard: soft pre-check + unique index.** The pre-check gives a clean 409 for the common case; the index catches the concurrent race and maps to the same 409. Both layers exist; neither is redundant.

**271. `MediaAssetListQuery.resourceTypes` is comma-separated on the wire, array-typed on the client.** The Web wrapper joins; the API splits. Empty array collapses to "no filter" — identical to omitting the field.

**272. `MediaPicker` is a discriminated union on `mode`.** Single mode has no `maxCount`; multi mode requires it. TS rejects invalid call sites.

**273. `MediaPicker` returns `readonly MediaAsset[]` — not `readonly string[]` — from `onSelect`.** Callers need `secureUrl` for immediate previews.

**274. `MediaPicker`'s confirm replaces the caller's selection; it does not append a delta.** This is what makes reopen-after-deselect work with zero delta-tracking code.

**275. `MediaPicker`'s upload flow is `uploadToCloudinary` → `recordUpload` in sequence, per file.** The first is the byte upload; the second is the registry write. Skipping the second leaves an orphan.

**276. `MediaPicker` renders "Manage library" as a footer link to `/account/media`.** No delete affordance in the picker; deletes live in the library.

**277. Every re-wired call site holds `readonly MediaAsset[]` (not the old `UploadedPhoto[]`/`UploadedAttachment[]` shapes).** The picker's return type is the only type the callers see.

**278. `media-client.ts` composes the caller's `AbortSignal` with an internal 10s timeout via `AbortSignal.any`.** A caller abort resolves to `code: 'ABORTED'`; an internal timeout resolves to `code: 'TIMEOUT'`. Both are failure branches, never throws.

**279. Legacy Cloudinary assets are not visible to the media library.** A backfill script is a separate slice — do not assume the picker will surface them.

**280. The media library's per-tile remove (X) is LOCAL only — it does not touch the picker.** Reopening the picker seeds from the updated state, so the two affordances stay consistent.

---

## 35. DEVELOPMENT WORKFLOW (PowerShell Recipes)

**Four-terminal rule:** API (T1), Web (T2), Worker (T3), Scratch (T4).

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

**Check Node version (required for AbortSignal.any):**

```powershell
node --version
```
Must be `v20.x` or higher.

---

## 36. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0-13b complete on the API/worker side. Phase 14 complete on the customer side. Provider Web surface complete. Full review system end-to-end (photo submission, reply, flag). Google OAuth, remember-me, forgot/reset password. Cloudinary reads and writes fully shipped. Slice C (Media Library / Asset Registry) SHIPPED — 17 files, five flows tested and verified. Hardening pass items 5/6/12 SHIPPED — `review.service.ts` avatar fix, duplicate-refs investigated as not-a-bug, seven CSS files cleaned. Quotation PDF tile fix SHIPPED. **Next: Payment Capture UI. Section 37 lists the exact files to upload before file #1.** Follow the ONE FILE PER TURN rule and FOLDER/FILE/STATUS header format. All file headers must be pure ASCII — no box-drawing, no em-dashes, no ellipsis character, no `*/` substrings inside `/* */` comments. Always give absolute Windows paths (`C:\Users\Teju-PC\Desktop\NextJS\businessplus\...`) plus the repo-relative path.

**Context budget:** Start a fresh chat every 8-12 files. Re-paste this document at the top of each new chat.

**Four running processes required:** API (T1), Web (T2), Worker (T3), Scratch (T4).

**Restart rules:** After API controller / service / model / route / template change → restart Terminal 1. After Web layout / Server Component / Server Action change → restart Terminal 2. After Worker job change → restart Terminal 3.

**Next handoff trigger:** After Payment Capture UI ships, OR after Admin Console (Phase 13c) ships. Produce `handoff_v26.md`.

**Pre-launch hardening queue (must be cleared before `platformMode` flips to `monetized`):**
1. ✅ Media library / asset registry (Slice C) — SHIPPED v25
2. ⏳ Media library backfill script (Section 29 item A)
3. ⏳ Payment capture UI (Section 37)
4. ⏳ Admin Web Console (Phase 13c)
5. ✅ Fix `review.service.ts` avatar select — SHIPPED v25
6. ✅ Fix provider dashboard duplicate refs — NOT A BUG, confirmed v25
7. ⏳ Provider onboarding polish + public provider profile pages
8. ⏳ `/account/addresses` page
9. ⏳ Phase 8.5 Worker extraction
10. ⏳ Google OAuth origins for prod domain
11. ⏳ Custom 404 / 500 / error boundary pages
12. ✅ Dead CSS cleanup — SHIPPED v25 (seven files)

**Known dead files, safe to delete when convenient:**
- `apps/web/src/app/(marketing)/layout.module.css`
- `apps/web/src/app/(marketing)/ServiceGrid.tsx` + `.module.css`
- Root-level debug artifacts: `deepseek_markdown_v5.md` through `v12.md`, `login*.json`, `qr-*.json`, `me-response.json`, `register.json`, `reuse*.json`, `services.json`
- `handoff_v23.md`, `handoff_v24.md` (replaced by this file)

**Gitignore candidates:**
- `apps/api/.cleanup/`

**Three things to commit before starting the next session:**
1. Any uncommitted changes (many files changed this session — verify all Slice C files are in git)
2. `handoff_v25.md` at the repo root (delete `handoff_v24.md`)
3. Verify `apps/web/.env.local` contains `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME=zdjqufbs`

---

## 37. NEXT SESSION — PAYMENT CAPTURE UI UPLOAD LIST

**Before writing any file, upload the following. Do NOT guess at shapes.**

### Required uploads (7 files)

1. **`packages/shared-types/src/payment.ts`** — the wire contracts already shipped (`Order`, `OrderStatus`, `PurchaseCreditsInput`, `CheckoutSubscriptionInput`, `PaymentFlow`, whatever exists).
2. **`apps/api/src/modules/payment/payment.routes.ts`** — the four endpoint signatures the Web will call.
3. **`apps/web/src/lib/payments.ts`** — if it exists (Server-side fetchers for order history). If it does not, say so.
4. **`apps/web/src/lib/actions/payment.action.ts`** — if it exists (Server Actions for purchase / checkout). If it does not, say so.
5. **`apps/api/src/modules/payment/payment.controller.ts`** — to confirm request-body shapes and response envelopes.
6. **`apps/web/src/app/(marketing)/(standard)/dashboard/page.tsx`** — the shell any `/account/orders` page should match.
7. **`apps/api/src/modules/payment/paypal-webhook.service.ts`** — to understand how order status transitions (returned from PayPal → server-confirmed).

### Optional uploads (2 files)

8. **`apps/web/src/lib/currency.ts`** or wherever the money formatter lives — for rendering `amountMinor` as `AED 275.00`.
9. **`apps/web/src/components/shared/NotificationBell.tsx`** — for the bell pattern to match in any new UI.

### Expected shape of the slice (12-15 files)

| # | File | Purpose |
|---|---|---|
| 1 | `apps/web/src/lib/payments.ts` (or extend) | Server-Component-safe order history fetcher |
| 2 | `apps/web/src/lib/actions/payment.action.ts` (or extend) | Server Actions: `purchaseCredits`, `checkoutSubscription` |
| 3 | `apps/web/src/app/(marketing)/(standard)/provider/credits/page.tsx` + CSS | Buy credits page |
| 4 | `apps/web/src/components/provider/CreditsPurchaseForm.tsx` + CSS | Credits form (amount input, PayPal redirect) |
| 5 | `apps/web/src/app/(marketing)/(standard)/provider/subscription/page.tsx` + CSS | Subscription tiers page |
| 6 | `apps/web/src/components/provider/SubscriptionCheckoutButton.tsx` + CSS | Per-tier CTA |
| 7 | `apps/web/src/app/(marketing)/(standard)/account/orders/page.tsx` + CSS | Order history |
| 8 | `apps/web/src/components/dashboard/OrderRow.tsx` + CSS | Single order row |
| 9 | `apps/web/src/app/payments/return/[flow]/[orderId]/page.tsx` | PayPal return handler (redirect + confirm) |
| 10 | `apps/web/src/app/payments/cancel/[flow]/[orderId]/page.tsx` | PayPal cancel handler |
| 11 | Any provider nav additions to expose the two new pages | `ProviderHeader.tsx` revise |

**Realistic budget:** 10-14 files. Do not promise more.

**Cannot be verified in a single chat session.** PayPal sandbox testing requires: login as a provider, click Buy Credits, redirect to PayPal, pay as a sandbox buyer, return to the app, confirm the order appears in `/account/orders`. That is a multi-step manual flow. Budget for a follow-up session to verify and fix.

---

*End of handoff v25.0. Slice C (Media Library) shipped end-to-end and verified. Hardening items 5, 6, 12 closed. Quotation PDF tile fix shipped. Next: Payment Capture UI — Section 37 lists the exact upload list. Critical rules: one file per turn; a discarded handoff claim is worth re-verifying against the actual file before deleting anything; `select()` on a non-existent Mongoose field silently returns undefined; `AbortSignal.any` requires Node 20+; a picker returning the full selection (not a delta) makes caller state a pure replace; Modal chrome is duplicated across three components until a fourth appears. Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, nothing else in the message.*