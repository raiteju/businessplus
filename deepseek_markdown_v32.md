# BusinessPlus - Context Handoff File v28

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 28.0 | Last updated: End of the Admin Page Editor slice (server actions + edit route + create route + shared form + CSS) + Markdown rich editor (@mdxeditor/editor) + admin redirect fix + `<a>` -> `<Link>` correction on the admin pages list.
> Save as `handoff_v28.md` at the repo root. Delete `handoff_v27.md`. This is the ONLY handoff file you need.

---

## CRITICAL CORRECTIONS TO v27 (READ FIRST)

These were WRONG or missing in v27. They are correct now.

| v27 said | Reality |
|---|---|
| Body editor is a plain `<textarea>` for v1 | **It is `@mdxeditor/editor`, a rich Markdown editor.** Loaded via `next/dynamic` with `ssr: false` from a Client Component. The library is installed. |
| Admin list page uses plain `<a href>` for internal navigation | **Every internal link in the admin pages list is now `<Link>`.** Full-reload anchors discarded the RSC payload and admin shell chrome; `<Link>` performs soft navigation. |
| Post-login, admin routes to `/dashboard` | **Admin routes to `/admin`.** The `/dashboard` destination was a placeholder written before the admin console existed (documented in the v27 `auth.action.ts` header). Retired in v28. |
| PageForm container `max-width: 880px` | **Removed.** Editorial width cap copied by reflex from marketing pages; admin forms fill the main pane. |
| (not documented) | **`.textareaBody` class is gone** from `PageForm.module.css` (old body textarea no longer exists). **`.editorLoading` class added** for the `next/dynamic` loading placeholder. |

---

## CRITICAL CORRECTIONS TO v26 (STILL IN FORCE)

| v26 said | Reality |
|---|---|
| Package manager is pnpm | **It is npm.** `package-lock.json` at repo root, `npm run ...` workspace scripts. |
| Response envelope uses `error` field | **It uses `message`.** `{ success: false, data: null, message: "..." }`. Server Actions use `error` — different layer, different convention. |
| Seeds run via `npx tsx src/scripts/...` | **Run via `npm run seed:<name> --workspace=@businessplus/api`.** |
| `.env` at `apps/api/.env` | **At repo root.** Loaded via `--env-file=../../.env`. |
| Web app uses `localhost:3000` or `127.0.0.1:3000` interchangeably | **Use `localhost:3000` in the browser.** Next.js 16 blocks cross-origin dev resources from `127.0.0.1`. |
| API at `127.0.0.1:5000` in browser | **Correct** — the API binds IPv4 only; Windows `localhost` resolves to IPv6 first. |

---

## TABLE OF CONTENTS

1. Project Vision & Architecture
2. Tech Stack
3. Folder Structure (v28 deltas marked)
4. Phase Completion Status
5. Route Aggregator (API)
6. Full API Endpoint Inventory
7. Wire Contracts (Key DTOs)
8. Environment Variables
9. Test Data & Credentials
10. Admin Page Editor Slice (SHIPPED v28)
11. Markdown Editor Slice (SHIPPED v28)
12. Admin Redirect + `<Link>` Corrections (SHIPPED v28)
13. Verifications Completed (v28)
14. Known Gaps Inventory (v28)
15. Resume Instructions
16. Next Session Start Here
17. Lessons Learned (v28 additions)
18. Critical Rules (carried from v27)

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle.

**Two-role model:** `'customer'`, `'provider'`, `'admin'`.

**End-to-end marketplace loop:** customer browses → cart → submits quote request → matching engine assigns providers → provider submits quotation → customer accepts → customer marks complete → customer reviews → provider replies OR flags → customer reads reply via notification deep-link.

**Three Web surfaces:**
- Customer: browse, cart, submit, dashboard, jobs, quotations, reviews, notifications, bell, account profile, media library
- Provider: dashboard, leads, lead detail, quotations, reviews, credits, subscription, notifications, profile editor, bell, checkout return/cancel
- Admin: **LIVE** — full-width fixed shell (top bar + collapsible sidebar + main content). **Content CMS section is fully functional:** list, create, edit, publish, unpublish, rename URL, delete. Body editing is a rich Markdown editor. All other sections marked "Soon" in the sidebar.

**Admin design decisions (locked):**
- Full-width fixed shell (TailAdmin-style), NOT centered container
- Collapsible sidebar (260px expanded / 64px icon rail), persisted in `localStorage` under `bp_admin_sidebar_collapsed`
- NO site footer in admin (fixed pane, not a marketing surface)
- Unbuilt sections render with grey **"Soon"** chips, not dead links

---

## 2. TECH STACK

**Frontend (Web):** Next.js 16 (App Router, Turbopack) + TypeScript + Vanilla CSS Modules + `@businessplus/ui-tokens`. React 19. Node v24 for local dev.

**Frontend (Mobile):** React Native + Expo — Phase 15, not started.

**Backend:** Node + Express 4 + TS → Vercel Functions (Hobby, 10s cap). Worker: Node + BullMQ + ioredis (TCP) → Railway/Render.

**Data:** MongoDB + Mongoose 8 (Atlas M0). Cache: Upstash Redis (HTTP) — placeholder, disabled. Queue: Upstash Redis (TCP/ioredis) — live. Media: Cloudinary — LIVE for reads AND writes.

**Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0 (GIS ID-token flow). bcryptjs cost 10.

**Payments:** PayPal REST via raw fetch. `PAYPAL_MODE` sandbox|live.

**Email:** `nodemailer` (direct SMTP). Resend via SMTP relay (`smtp.resend.com:587`).

**GeoIP:** Vercel native headers. Web-side fallback chain in `apps/web/src/proxy.ts`.

**Uploads:** Cloudinary signed uploads + read URL builder + media registry.

**Markdown rendering:** `react-markdown` + `remark-gfm` (installed v27). Used by the CMS catch-all renderer at `app/(marketing)/(standard)/[...slug]/page.tsx`. **Do NOT re-install.**

**Markdown editing:** `@mdxeditor/editor` (installed v28, workspace-scoped to `@businessplus/web`). Wrapped by `components/admin/MarkdownEditor.tsx`. Loaded dynamically with `ssr: false`. **Do NOT re-install.**

**Package manager:** **npm** (workspaces). NOT pnpm.

---

## 3. FOLDER STRUCTURE (v28 DELTAS MARKED)

```
businessplus/
├── package.json / tsconfig.base.json / .env / .env.example
├── handoff_v28.md                        <- THIS FILE
├── handoff_v27.md                        <- DELETE
│
├── packages/
│   ├── shared-types/
│   │   └── src/
│   │       ├── page.ts                       (from v27)
│   │       ├── index.ts
│   │       ├── pricing.ts                    (from v26)
│   │       └── payment.ts                    (from v26)
│   ├── shared-config/
│   └── ui-tokens/
│
└── apps/
    ├── api/                              (unchanged from v27)
    │   └── src/
    │       ├── routes/index.ts                (+/pages, +/admin/pages)
    │       ├── shared/models/Page.model.ts
    │       ├── modules/page/                  (public read)
    │       ├── modules/admin/admin-page.*     (admin CRUD)
    │       └── scripts/seed-pages.ts
    │
    ├── worker/                           (unchanged)
    │
    ├── web/
    │   ├── package.json                       REVISED v28 (+@mdxeditor/editor)
    │   └── src/
    │       ├── proxy.ts
    │       ├── lib/
    │       │   ├── api.ts
    │       │   ├── auth.ts
    │       │   ├── session.ts
    │       │   ├── pages.ts
    │       │   ├── admin-pages.ts                    (from v27, unchanged)
    │       │   ├── actions/
    │       │   │   ├── auth.action.ts                (signOut reused by admin)
    │       │   │   └── admin-pages.action.ts         NEW v28 (6 Server Actions)
    │       │   └── ... (unchanged)
    │       ├── app/
    │       │   └── (marketing)/
    │       │       ├── (standard)/
    │       │       │   ├── [...slug]/              (CMS catch-all, v27)
    │       │       │   └── ...
    │       │       └── admin/
    │       │           ├── layout.tsx                (3-gate role check)
    │       │           ├── page.tsx
    │       │           ├── page.module.css
    │       │           └── pages/
    │       │               ├── page.tsx              REVISED v28 (<a> -> <Link>)
    │       │               ├── page.module.css
    │       │               ├── new/                  NEW v28 FOLDER
    │       │               │   ├── page.tsx          (create route)
    │       │               │   └── page.module.css
    │       │               └── [id]/                 NEW v28 FOLDER
    │       │                   ├── page.tsx          (edit route)
    │       │                   └── page.module.css
    │       └── components/
    │           ├── admin/
    │           │   ├── AdminShell.tsx                (v27)
    │           │   ├── AdminShell.module.css
    │           │   ├── AdminSidebar.tsx
    │           │   ├── AdminSidebar.module.css
    │           │   ├── PageForm.tsx                  NEW v28 (shared create+edit)
    │           │   ├── PageForm.module.css           NEW v28 (patched twice)
    │           │   ├── MarkdownEditor.tsx            NEW v28 (@mdxeditor/editor wrap)
    │           │   └── MarkdownEditor.module.css     NEW v28
    │           ├── brand/Logo.tsx
    │           ├── marketing/
    │           │   ├── AuthModal.tsx                 REVISED v28 (admin -> /admin)
    │           │   └── ...
    │           └── shared/                           (NotificationBell, UserAvatar)
    │
    └── mobile/                           skeleton - Phase 15
```

---

## 4. PHASE COMPLETION STATUS

### COMPLETE (cumulative)

- Phases 0-13b (API + worker)
- Phase 14 customer Web
- Provider Web surface
- Full review system end-to-end
- Notification system
- Cloudinary reads + writes
- Slice C — Media Library / Asset Registry (v25)
- Payment Capture UI (v26)
- Per-Country Pricing Architecture (v26)
- Order pricingCatalogVersion snapshot (v26)
- Provider footer restoration (v26)
- Checkout return/cancel route move (v26)
- PayPal sandbox outbound flow verified (v26)
- Content CMS — backend, public read, admin CRUD (v27)
- CMS catch-all frontend renderer with react-markdown (v27)
- Admin Shell — fixed shell, collapsible sidebar, bell, avatar dropdown, logo (v27)
- 10 footer pages seeded and published (v27)
- **Admin Page Editor — create, edit, publish, unpublish, rename URL, delete (v28)**
- **Rich Markdown editor integrated via @mdxeditor/editor (v28)**
- **Admin post-login redirect to /admin (v28)**
- **`<a>` -> `<Link>` on admin pages list (v28)**

### NOT STARTED

- **Admin Console — Users section** — sidebar "Soon". Backend not built.
- **Admin Console — Providers section** — "Soon".
- **Admin Console — Countries CRUD** — "Soon". Pre-launch queue #3.
- **Admin Console — Cities CRUD** — "Soon".
- **Admin Console — Pricing Catalog editor** — "Soon". Pre-launch queue #4.
- **Admin Console — Moderation queue** — "Soon". Pre-launch queue #6.
- **Admin Console — Platform Config editor** — "Soon".
- **Content/Page CMS — page history / revisions** — not modelled.
- **Content/Page CMS — image format sub-toolbar** (width/alt/title/align on inserted images) — flagged v28, not built.
- **Content/Page CMS — link dialog target-blank toggle** — flagged v28, not built.
- **Content/Page CMS — OG image upload widget** — field is a plain URL text input; Cloudinary upload flow not wired.
- **Media section in admin console** — "Soon". Slice C backend exists.
- **`<AdminPageHeader>` extraction** — create and edit route headers are near-duplicates. Owed refactor.
- **Order detail page** — `/account/orders/[id]` missing
- **Provider public profile** — no `/providers/[id]` route
- **Account addresses page** — `/account/addresses` missing
- **Webhook fulfillment verification** — needs ngrok or public deploy
- **PayPal plan provisioning for NPR/USD** — 12 plans needed for multi-currency subs
- **Order reconciliation sweep** — referenced throughout payment code, not built
- **Media library purge sweep** — soft-deleted assets never hard-purge
- **Legacy Cloudinary assets backfill**
- **Phase 8.5 Worker extraction**
- **Phase 15 Mobile**

---

## 5. ROUTE AGGREGATOR (API)

`apps/api/src/routes/index.ts`. `/payments`, `/pages`, `/admin/pages` mounts all live. Global `optionalAuthenticate` + `geoContext` unchanged.

```
routes.use('/pages', pageRouter);            // public read
routes.use('/admin/pages', adminPageRouter); // admin CRUD
```

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. public - auth - provider - customer - admin

**Auth, Geo & Address, Catalog, Cart, Quote Requests, Provider, Admin Matching, Customer Quotations, Reviews, Notifications, Uploads, Payments:** unchanged from v27.

**Content CMS:**

Public read:
- GET `/pages/:slug` (PUBLIC) — returns a published Page. 404 for drafts.

Admin CRUD (all behind `authenticate + authorize('admin')`):
- GET    `/admin/pages` (query: `?page`, `?pageSize`, `?status=draft|published`)
- POST   `/admin/pages` (body: slug, title, subtitle, bodyMarkdown, seo)
- GET    `/admin/pages/:id`
- PATCH  `/admin/pages/:id` (partial — content fields only)
- POST   `/admin/pages/:id/publish`
- POST   `/admin/pages/:id/unpublish`
- POST   `/admin/pages/:id/rename` (body: `{ slug }`)
- DELETE `/admin/pages/:id`

---

## 7. WIRE CONTRACTS (KEY DTOs)

**Envelope:** `{ success: true, data: T, message: string }` on success; `{ success: false, data: null, message: string }` on failure. NOTE the field is **`message`**, NOT `error`.

**Server Action envelope (different layer):** `{ success: false; error: string; code: string | null }`. Match the layer.

**Pricing, Tax, CreditPackOption, SubscriptionTierPricing, Order:** unchanged from v26.

**Page CMS:** unchanged from v27. See `packages/shared-types/src/page.ts`:
- `PageStatus = 'draft' | 'published'`
- `PageSeo { title; description; ogImageUrl: string | null }`
- `PageSummary { id; slug; title; status; updatedAt; publishedAt }`
- `PageView { id; slug; title; subtitle; bodyMarkdown; seo; status; publishedAt; updatedBy; updatedAt; createdAt }`
- `CreatePageInput { slug; title; subtitle; bodyMarkdown; seo }`
- `UpdatePageInput { title?; subtitle?; bodyMarkdown?; seo? }`

---

## 8. ENVIRONMENT VARIABLES

**API + Worker, Cloudinary, Google OAuth, Email, PayPal, Web base URL:** unchanged.

**Admin seed:**
```
SEED_ADMIN_EMAIL=admin@businessplus.local
SEED_ADMIN_PASSWORD=<your password>
SEED_ADMIN_NAME=Platform Admin
```

---

## 9. TEST DATA & CREDENTIALS

**Admin account:** `admin@businessplus.local` / value of `SEED_ADMIN_PASSWORD` in `.env`.

**Provider accounts:** unchanged from v26.

**PayPal sandbox:** unchanged from v26.

**Content CMS pages (v27, all published):** `/about`, `/legal/terms`, `/legal/privacy`, `/legal/posting-policy`, `/faq`, `/help`, `/contact`, `/advertise`, `/join-us`, `/member-benefits`.

---

## 10. ADMIN PAGE EDITOR SLICE (SHIPPED v28)

### What shipped

| File | Role |
|---|---|
| `apps/web/src/lib/actions/admin-pages.action.ts` | 6 Server Actions: create, update, publish, unpublish, renameSlug, delete |
| `apps/web/src/components/admin/PageForm.tsx` | Shared Client Component. `initial?: PageView` determines mode. |
| `apps/web/src/components/admin/PageForm.module.css` | Form styles (patched twice: no max-width, `.textareaBody` removed, `.editorLoading` added) |
| `apps/web/src/app/(marketing)/admin/pages/[id]/page.tsx` | Edit route. Server Component. `fetchAdminPageById` + `notFound()`. |
| `apps/web/src/app/(marketing)/admin/pages/[id]/page.module.css` | Edit-route header styles |
| `apps/web/src/app/(marketing)/admin/pages/new/page.tsx` | Create route. Server Component. Renders empty form. |
| `apps/web/src/app/(marketing)/admin/pages/new/page.module.css` | Create-route header styles |

### Architecture

- **`initial` presence IS the mode.** No `mode="create"|"edit"` prop — a discriminated prop would permit the illegal state `mode="edit"` without an `initial`.
- **Publish / Unpublish / Rename / Delete are NOT form submits.** They fire their own Server Actions from `onClick`. Only Save goes through `<form onSubmit>`. Rationale: a save-state submit cannot distinguish "apply fields" from "transition lifecycle state".
- **Slug is not editable in the main form.** In edit mode it is read-only text with a separate "Rename URL" inline flow that warns about broken links. In create mode it is a normal required input.
- **SEO auto-sync on create only.** While `seoTitleTouched === false`, typing the Title mirrors into SEO Title. First manual edit of the SEO field flips the flag. Edit mode starts both flags `true` — initial values are never overwritten.
- **`revalidatePath('/', 'layout')` on every successful action.** Caller still calls `router.refresh()` for edit-mode mutations. Two-half contract per `review.action.ts`.
- **Local state seeded from `initial` once.** Not re-synced on prop changes — otherwise an in-flight edit would be discarded by an unrelated Publish click's re-render.
- **`<PageForm key={page.id} initial={page} />`** on the edit route — forces fresh `useState` initializers when the create flow's `router.push` lands on the edit route.
- **Empty-body guard is manual.** The Markdown editor has no HTML5 `required`. `isBodyEmpty()` runs before submit. Server still validates — defense in depth.

---

## 11. MARKDOWN EDITOR SLICE (SHIPPED v28)

### What shipped

| File | Role |
|---|---|
| `apps/web/package.json` | Added `@mdxeditor/editor` dependency (v3.x) |
| `apps/web/src/components/admin/MarkdownEditor.tsx` | Client Component wrapping MDXEditor. Curated toolbar. |
| `apps/web/src/components/admin/MarkdownEditor.module.css` | Theme override. Light mode forced. Admin palette. |
| `apps/web/src/components/admin/PageForm.tsx` | Body `<textarea>` swapped for `<MarkdownEditor>` via `next/dynamic` |

### Toolbar (as shipped)

Undo/Redo · BlockTypeSelect · BoldItalicUnderlineToggles · ListsToggle · CreateLink · InsertImage · InsertTable · InsertThematicBreak · InsertCodeBlock

### Not in the toolbar (flagged v28, not built)

- Image format sub-toolbar (width / alt / title / align). The `imagePlugin` supports it via custom node editors.
- Link dialog target-blank toggle.
- OG image upload widget (SEO section is a plain URL input).

### Design decisions

- **`@mdxeditor/editor` chosen over TipTap/Lexical/Quill/TinyMCE** because Markdown is its native storage format. Every other mainstream editor stores HTML and would need a serializer + sanitizer. Storage format must round-trip to `bodyMarkdown` verbatim.
- **`next/dynamic` with `ssr: false` is declared in `PageForm.tsx`, not in `MarkdownEditor.tsx`.** Next.js 15+ forbids `ssr: false` in a Server Component. `PageForm` is a Client Component (has `'use client'`), so the flag is legal there. Declaring it inside `MarkdownEditor.tsx` would force a second "Inner" wrapper file for no benefit.
- **`color-scheme: light` on the wrapper.** MDXEditor auto-detects dark mode via `prefers-color-scheme`. The admin console is deliberately always-light. Without this, a user in OS dark mode gets a black editor pane inside a white shell.
- **Palette overrides via MDXEditor CSS custom properties** (`--baseText`, `--accentText`, etc.), not by fighting its selectors. Variable names are the documented theming surface; they survive minor upgrades.
- **`min-height: 320px; max-height: 70vh; overflow-y: auto`** on the contentEditable. Empty editor does not collapse; a 40,000-character ToS scrolls internally without pushing the SEO section offscreen.
- **Editor disabled while any mutation is in flight.** `editorDisabled = isSaving || isPublishing || isRenaming || isDeleting`. Prevents typing into a document that is about to be published / renamed / deleted.

### Loading placeholder

`next/dynamic`'s `loading` renders `<div className={styles.editorLoading}>Loading editor...</div>` while Lexical + MDXEditor are fetched and evaluated. `.editorLoading` (added to `PageForm.module.css`) matches the editor's 320px min-height and textarea geometry — no layout jump.

---

## 12. ADMIN REDIRECT + `<Link>` CORRECTIONS (SHIPPED v28)

### Admin redirect — `AuthModal.tsx`

The `routeByRole` helper previously routed admin to `/dashboard` (a placeholder written before the admin console existed). It now routes:

```
admin    -> /admin
provider -> /provider
customer -> /dashboard   (unless on /cart/* -> router.refresh())
```

The cart exception is customer-only. An admin or provider who signs in from `/cart` goes to their own home surface, not the cart.

### `<Link>` correction — admin pages list

`apps/web/src/app/(marketing)/admin/pages/page.tsx` used plain `<a href>` for all internal navigation (row title, filter tabs, pagination prev/next, empty-state CTA, "New page" button). This forced full document reloads that discarded the RSC payload and admin shell chrome.

All six call sites are now `<Link>`. The file header's "URL-DRIVEN, NOT STATE-DRIVEN" section was rewritten to "URL-DRIVEN VIA `<Link>`, NOT STATE-DRIVEN" with an added paragraph distinguishing the two axes (URL-vs-state and `<a>`-vs-`<Link>`).

**Standing rule:** internal navigation in Next.js App Router uses `<Link>`. Plain `<a href>` is reserved for external URLs, `target="_blank"`, `download`, `mailto:`, and `tel:`.

---

## 13. VERIFICATIONS COMPLETED (v28)

| Flow | Result |
|---|---|
| Typecheck (API + Web) after every file | PASS |
| `npm install @mdxeditor/editor --workspace=@businessplus/web` | PASS (added 170 packages) |
| `/admin/pages` renders (list) | PASS (200) |
| `/admin/pages/new` renders (create) | PASS (200) |
| `/admin/pages/[id]` renders (edit) | PASS (`/about` loaded with body + SEO fields populated) |
| Markdown editor mounts (toolbar visible) | PASS (screenshot confirmed) |
| Publish / Unpublish / Rename / Delete buttons visible in edit mode | PASS (screenshot confirmed) |
| Admin post-login redirect goes to `/admin` | PASS |
| `<Link>` used throughout admin list | PASS (source-verified) |

---

## 14. KNOWN GAPS INVENTORY (v28)

### 14.1 Admin Console — sections still "Soon"

Priority order per pre-launch queue:

1. **Users** (list, suspend, role change) — needs `admin-user.*` backend
2. **Providers** (approve/reject verification) — needs `admin-provider.*`
3. **Countries** (CRUD) — model exists
4. **Cities** (CRUD) — model exists
5. **Pricing** (edit catalog per country) — model + repository exist
6. **Moderation** (resolve flagged reviews) — needs `admin-moderation.*`
7. **Platform config** (toggle `platformMode`) — `PlatformConfig` model exists

### 14.2 CMS editor follow-ups (flagged v28)

- Image format sub-toolbar (width / alt / title / align)
- Link dialog target-blank toggle
- OG image upload widget (wire the existing `lib/cloudinary.ts` signed-upload flow)

### 14.3 Admin route chrome refactor owed

`admin/pages/new/page.module.css` and `admin/pages/[id]/page.module.css` are near-duplicates. The two route files render near-identical headers. Extract `<AdminPageHeader>` into `components/admin/`. Mechanical: move JSX + CSS into one component + one module.

### 14.4 Dead code cleanup

- `PageForm.module.css` — `.textareaBody` was removed in v28 (already done). Nothing else orphaned.
- `AdminShell.module.css` has unused `.brandName` class (from v27).
- `AdminSidebar.tsx` has `collapsed = false` default (from v27 — `AdminShell` always passes the prop).

### 14.5 Multi-currency subscriptions (from v26, unchanged)

PayPal plans for NPR/USD not provisioned. 12 plans + env vars + `SUBSCRIPTION_SUPPORTED_CURRENCIES` expansion needed.

### 14.6 A `job_payment` flow does not exist (from v26, unchanged)

### 14.7 Payment provider abstraction (from v26, unchanged)

---

## 15. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0-13b complete on the API/worker side. Phase 14 complete on the customer side. Provider Web complete. Full review system end-to-end. Google OAuth, remember-me, forgot/reset. Cloudinary reads and writes fully shipped. Slice C shipped. v26 shipped: Payment Capture UI, Per-Country Pricing, Order pricingCatalogVersion, Provider footer, checkout route moves. v27 shipped: Content CMS (backend + public read + admin CRUD + frontend catch-all renderer with react-markdown), and the Admin Console shell. **v28 shipped:** Admin Page Editor (create / edit / publish / unpublish / rename URL / delete) with a rich Markdown editor (`@mdxeditor/editor`), plus the admin post-login redirect fix to `/admin` and the `<Link>` correction on the admin pages list. Next: **pick the next slice.** My recommendation: **Admin Console — Users section** (list, suspend, role change) — it is the highest-value "Soon" item and unblocks the moderation queue. Alternative: CMS editor follow-ups (image format sub-toolbar, OG image upload widget, target-blank link toggle).

**Context budget:** Start a fresh chat every 8-12 files. Re-paste this document at the top of each new chat.

**Four running processes:** API (T1), Web (T2), Worker (T3), Scratch (T4).

**Restart rules:** After API controller / service / model / route change → restart T1. After Web layout / Server Component / Server Action change → restart T2. After Worker job change → restart T3. CSS module changes hot-reload — no restart.

**Browser note:** ALWAYS use `http://localhost:3000` in the browser, NEVER `http://127.0.0.1:3000`. The API stays at `127.0.0.1:5000` — intentional.

**Next handoff trigger:** After the next slice (Users, or the CMS editor follow-ups) ships. Produce `handoff_v29.md`.

**Pre-launch hardening queue (updated):**
1. Webhook fulfillment verification (needs ngrok or public API URL)
2. ~~Content CMS + Footer pages~~ — DONE v27
3. ~~Admin Page Editor~~ — DONE v28
4. Admin Console — User management (suspend, role change)
5. Admin Console — Provider verification workflow
6. Admin Console — Country/City CRUD
7. Admin Console — PricingCatalog editor
8. Admin Console — Moderation queue (resolve flagged reviews)
9. Admin Console — PlatformConfig toggles (platformMode flip)
10. Admin Console — Order refund / manual fulfillment actions
11. CMS editor follow-ups (image format, OG upload, target-blank)
12. Order detail page (`/account/orders/[id]`)
13. Provider public profile (`/providers/[id]`)
14. Account addresses page (`/account/addresses`)
15. Order reconciliation worker job
16. Media library purge worker job
17. Email deliverability (Resend domain verification)
18. Deployment (Vercel + Railway/Render + Google OAuth origins)
19. Google OAuth origins for prod domain
20. Custom 404 / 500 / error boundary pages

---

## 16. NEXT SESSION START HERE

Two candidate next slices. Pick one.

### Option A — Admin Console: Users section (recommended)

Highest-value "Soon" item. Unblocks moderation (a suspended user needs their content hidden; a flagged review needs a reviewer to have a suspend button).

Files needed:

**Backend (4 new + 1 edit):**
1. `apps/api/src/modules/admin/admin-user.repository.ts` — Mongoose queries on the existing User model
2. `apps/api/src/modules/admin/admin-user.service.ts` — wire mappers, business rules (e.g. cannot suspend self, cannot demote the last admin)
3. `apps/api/src/modules/admin/admin-user.controller.ts` — `listUsers`, `getUser`, `suspendUser`, `reinstateUser`, `changeRole`
4. `apps/api/src/modules/admin/admin-user.routes.ts`
5. `apps/api/src/routes/index.ts` — mount `/admin/users`

**Frontend (5 new + 1 edit):**
1. `apps/web/src/lib/admin-users.ts` — read fetchers
2. `apps/web/src/lib/actions/admin-users.action.ts` — Server Actions
3. `apps/web/src/app/(marketing)/admin/users/page.tsx` — list with filters (role, status)
4. `apps/web/src/app/(marketing)/admin/users/page.module.css`
5. `apps/web/src/app/(marketing)/admin/users/[id]/page.tsx` — detail (role change, suspend)
6. `apps/web/src/components/admin/AdminSidebar.tsx` — flip "Users" from "Soon" to live link

Estimate: ~11 files, two focused sessions.

### Option B — CMS editor follow-ups

Smaller slice, directly finishes the v28 work:

1. `apps/web/src/components/admin/MarkdownEditor.tsx` — add image format node editor + link target-blank toggle
2. `apps/web/src/components/admin/MarkdownEditor.module.css` — styles for the image format dialog
3. `apps/web/src/components/admin/PageForm.tsx` — swap OG URL text input for a Cloudinary upload widget (reuses `lib/cloudinary.ts`)

Estimate: 3-4 files, one session.

### Design notes to carry forward (all slices)

- **Server Action failure shape:** `{ success: false; error: string; code: string | null }`. Match `auth.action.ts` / `admin-pages.action.ts`.
- **Server Actions must call `revalidatePath('/', 'layout')` on success.**
- **`useState<boolean>` for pending flags, not `useTransition`, in forms.**
- **Ownership violations yield 404, not 403.**
- **Admin-side reads: `no-store`. Public reads: 60s `revalidate`.** Same discipline as `admin-pages.ts` vs `pages.ts`.
- **`requireAuth(req)` at the top of every handler behind `authenticate`.**
- **No `React.cache()` on admin fetchers unless a second consumer appears on the same request.**
- **`<Link>` for internal navigation, `<a>` only for external / download / mailto / tel.**

---

## 17. LESSONS LEARNED (v28 ADDITIONS)

**386. A placeholder destination written "until the real thing exists" must be retired the moment the real thing ships.** `AuthModal.routeByRole` sent admins to `/dashboard` with a comment saying "temporary; /admin doesn't exist yet." That comment outlived the console by a full slice. When you write a placeholder with a comment, write the retirement trigger in the comment, and grep for the placeholder when you ship the real thing. Otherwise it silently becomes permanent behavior.

**387. `<Link>` vs `<a>` is orthogonal to URL-vs-state.** The v27 admin list page conflated "URL-driven navigation, not state-driven" with "use a plain `<a>`". URL-vs-state is one axis; `<Link>`-vs-`<a>` is a different axis. `<Link>` renders a real anchor, ships no client JS on its own, works in Server Components, and performs soft navigation without discarding the RSC payload or the shell chrome. The only correct uses of a bare `<a>` in Next.js are external URLs, `target="_blank"`, `download`, `mailto:`, and `tel:`.

**388. "Match the local convention" applies only when the convention is intentional.** When a file's own header explains a wrong choice correctly (the admin list page's note conflated two axes), matching it propagates the mistake. Fix the convention, do not multiply it. The cost is one file's worth of diff; the cost of letting it stand is every future dev who copies the pattern.

**389. `next/dynamic({ ssr: false })` must be declared in a Client Component, not a Server Component.** Next.js 15+ throws at build time if a Server Component declares `ssr: false`. The correct place is the module scope of a `'use client'` file — the file that renders the dynamic component, not the file that defines it. Putting it inside the wrapped component forces a second "Inner" wrapper file for no benefit.

**390. `next/dynamic` wrapping a named export needs a `.then(m => m.Export)`.** `dynamic(() => import('./X'))` expects the promise to resolve to `{ default: Component }`. A named-export module has `{ MarkdownEditor: Component }` — no default. The `.then(m => m.MarkdownEditor)` unwrap is the documented pattern. Same applies to any future dynamic import of a file that does not default-export.

**391. When a rich editor replaces a `<textarea>`, three things break that you must remember.** (a) The HTML5 `required` attribute is gone (it is a form-control attribute; the editor is a contenteditable div) — add a manual empty-value guard in the submit handler. (b) The `<label htmlFor>` no longer has a control to point at — change it to a `<div>` or wire `aria` on the editor root. (c) The old textarea's CSS class becomes orphaned — remove it and add a class for the `next/dynamic` loading placeholder, sized to prevent layout jump.

**392. Force `color-scheme: light` on third-party UI libraries inside a light-mode-only shell.** MDXEditor reads `prefers-color-scheme` from the OS. The admin console is deliberately always-light. Without `color-scheme: light` on the wrapper, a user in OS dark mode gets a black editor pane inside a white admin. This applies to any future third-party component that auto-detects dark mode.

**393. Theme third-party UI by overriding its CSS custom properties, not by fighting its selectors.** MDXEditor exposes its palette as `--baseText`, `--accentText`, `--baseBg`, etc. Overriding those variables is stable across minor upgrades. Hard-coding selectors against `.mdxeditor-*` internals would break on every release. When a variable is dropped in a future version, only that variable's override stops applying — the rest survive.

**394. Relative-vs-absolute admin routing belongs in one place.** The `routeByRole` helper in `AuthModal.tsx` was the single point of failure for the "admin lands on /dashboard" bug. Having exactly one helper meant the fix was one block. If `signIn`, `signUp`, and `googleLogin` had each had their own routing branch, the fix would have been three edits and one forgotten. Keep role-based routing in one function.

**395. A `<textarea>` for Markdown body editing is defensible for a prototype and indefensible for a production CMS.** The v27 handoff deferred WYSIWYG as "a much bigger slice." It was not — it was a library choice (Markdown-native storage), one wrapper component, one CSS module, and one form-file edit. The deferral was reflex, not discipline. Do not confuse the two.

---

## 18. CRITICAL RULES (CARRIED FROM v27)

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

### JSDoc Comment Rules

- **Never write `*/` inside a `/* ... */` comment.**
- **Never use non-ASCII box-drawing or punctuation in file headers.** Use `--` instead of em-dash.

### CSS Module Rules

- `styles.X` resolves to `string | undefined` under `noUncheckedIndexedAccess`. JSX accepts this.
- Every class referenced in TSX must exist in companion `.module.css`.
- **Removing a CSS class requires grepping the TSX first.**

### Server Action Rules

- ONLY async functions may be exported.
- Cookie writes via `cookies()` — Server Actions and Route Handlers only.
- Server Actions must call `revalidatePath('/', 'layout')` on success.
- Failure shape: `{ success: false; error: string; code: string | null; errors?: readonly string[] }`. **The field is `error` in Server Actions, but `message` in the API envelope.** Match the layer.

### Architecture Rules

- Source-first monorepo. Money always integer minor + ISO code. `cityId` scoping.
- Cross-cutting middleware mounted ONCE at `/api/v1`.
- Static paths BEFORE param paths.
- Mongoose `autoIndex: false`.
- Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`.
- Ownership violations yield 404, not 403.
- **Never declare a local interface to shape an API response.**

### Response Envelope Rules (API)

- All success via `sendSuccess` / `sendCreated` / `sendEmpty` / `sendPaginated`.
- **204 No Content is NOT USED.**
- Handlers behind `authenticate` open with `const user = requireAuth(req);`.
- **Failure envelope field is `message`, not `error`.**

### Web-specific Rules

- Route groups `(name)` do not appear in URLs.
- **Recalculate relative import depth on every file move.**
- Server Component default; Client Component opt-in with `'use client'`.
- Always declare `border` explicitly on `<button>` elements.
- `<body suppressHydrationWarning>` on the root layout.
- Do NOT use `redirect()` from a Server Action if the caller wraps in try/catch.
- Layouts that read per-request state need `export const dynamic = 'force-dynamic'`.
- No `React.cache()` on user-scoped data that changes mid-session.
- Use `useState<boolean>` for pending flags in forms, not `useTransition`.
- Native `<select>` dropdown positioning is browser-controlled.
- **Browser URL: `localhost:3000`, NOT `127.0.0.1:3000`.**
- **Internal navigation uses `<Link>`, not `<a href>`.** External, `target="_blank"`, `download`, `mailto:`, `tel:` use `<a>`.
- **`next/dynamic` with `ssr: false` belongs in a Client Component, not a Server Component.**

### Session Workflow

- Four terminals: API (T1), Web (T2), Worker (T3), Scratch (T4)
- Password reset URL appears in Terminal 3 (worker), NOT Terminal 1 (API)
- After API controller / service / model / route change → restart T1
- After Web layout / Server Component / Server Action change → restart T2
- After Worker job change → restart T3
- CSS module changes hot-reload — no restart
- **`npm`, not `pnpm`.** `npm run <script> --workspace=@businessplus/api|web`
- **Seeds: `npm run seed:<name> --workspace=@businessplus/api`** (loads `.env` via `--env-file=../../.env`)

---

*End of handoff v28.0. Admin Page Editor shipped end-to-end (Server Actions → shared form → create + edit routes → rich Markdown editor via @mdxeditor/editor). Admin post-login redirect fixed to /admin. Admin pages list uses <Link> throughout. Known gaps inventory (Section 14) is the real state of the platform. Next session: pick a slice — recommendation is Admin Console: Users (Section 16, Option A); alternative is the CMS editor follow-ups (Section 16, Option B). Critical corrections vs v27: body editor is @mdxeditor/editor (not a textarea); admin post-login goes to /admin (not /dashboard); admin list uses <Link> (not <a>); PageForm container has no max-width. Critical rules: one file per turn; verify every step with typecheck; browser uses localhost; internal nav uses <Link>; next/dynamic ssr:false lives in a Client Component; a Markdown editor must be Markdown-native storage. Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, nothing else in the message.*