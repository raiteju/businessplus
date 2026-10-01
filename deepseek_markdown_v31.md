# BusinessPlus - Context Handoff File v27

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 27.0 | Last updated: End of the Content CMS + Admin Shell slice (CMS backend + public read + admin CRUD + admin shell chrome + collapsible sidebar + bell + avatar dropdown + logo).
> Save as `handoff_v27.md` at the repo root. Delete `handoff_v26.md`. This is the ONLY handoff file you need.

---

## CRITICAL CORRECTIONS TO v26 (READ FIRST)

These were WRONG in v26. They are correct now. Update your mental model.

| v26 said | Reality |
|---|---|
| Package manager is pnpm | **It is npm.** `package-lock.json` at repo root, `npm run ...` workspace scripts. `pnpm` is not on PATH. |
| Response envelope uses `error` field | **It uses `message`.** `{ success: false, data: null, message: "..." }`. Some Server Actions use `error` — the codebase is inconsistent. |
| Seeds run via `npx tsx src/scripts/...` | **Run via `npm run seed:<name> --workspace=@businessplus/api`.** The scripts use `--env-file=../../.env` (two levels up from `apps/api`). |
| `.env` at `apps/api/.env` | **At repo root:** `C:\Users\...\businessplus\.env`. Every seed script and the API dev server load it via `--env-file=../../.env`. |
| Web app uses `localhost:3000` or `127.0.0.1:3000` interchangeably | **Use `localhost:3000` in the browser.** Next.js 16 blocks cross-origin dev resources from `127.0.0.1` unless configured. |
| API at `127.0.0.1:5000` in browser | **Correct** — the API base URL in `lib/api.ts` uses `127.0.0.1` deliberately (Windows `localhost` resolves to IPv6 first; API binds IPv4 only). |

---

## TABLE OF CONTENTS

1. Project Vision & Architecture
2. Tech Stack
3. Folder Structure (v27 deltas marked)
4. Phase Completion Status
5. Route Aggregator (API)
6. Full API Endpoint Inventory
7. Wire Contracts (Key DTOs)
8. Environment Variables
9. Test Data & Credentials
10. Content CMS Slice (SHIPPED v27)
11. Admin Shell Slice (SHIPPED v27)
12. Collapsible Sidebar + Bell + Avatar Dropdown + Logo (SHIPPED v27)
13. Verifications Completed (v27)
14. Known Gaps Inventory (v27)
15. Resume Instructions
16. Next Session Start Here
17. Lessons Learned (v27 additions)
18. Critical Rules (carried from v26)

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries -- NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle.

**Two-role model:** `'customer'`, `'provider'`, `'admin'`.

**End-to-end marketplace loop:** customer browses -> cart -> submits quote request -> matching engine assigns providers -> provider submits quotation -> customer accepts -> customer marks complete -> customer reviews -> provider replies OR flags -> customer reads reply via notification deep-link.

**Three Web surfaces:**
- Customer: browse, cart, submit, dashboard, jobs, quotations, reviews, notifications, bell, account profile, media library
- Provider: dashboard, leads, lead detail, quotations, reviews, credits, subscription, notifications, profile editor, bell, checkout return/cancel
- Admin: **NOW EXISTS** as a full-width fixed shell (top bar + collapsible sidebar + main content). Content CMS section is live. All other sections are marked "Soon" in the sidebar.

**Admin design decisions (locked):**
- Full-width fixed shell (TailAdmin-style), NOT centered container
- Collapsible sidebar (260px expanded / 64px icon rail), persisted in `localStorage` under `bp_admin_sidebar_collapsed`
- NO site footer in admin (deliberate — admin chrome is a fixed pane, not a marketing surface)
- Unbuilt sections render with grey **"Soon"** chips, not dead links

---

## 2. TECH STACK

**Frontend (Web):** Next.js 16 (App Router, Turbopack) + TypeScript + Vanilla CSS Modules + `@businessplus/ui-tokens`. React 19. Local dev on Node v24.

**Frontend (Mobile):** React Native + Expo -- Phase 15, not started.

**Backend:** Node + Express 4 + TS -> Vercel Functions (Hobby, 10s cap). Worker: Node + BullMQ + ioredis (TCP) -> Railway/Render.

**Data:** MongoDB + Mongoose 8 (Atlas M0). Cache: Upstash Redis (HTTP) -- placeholder, disabled. Queue: Upstash Redis (TCP/ioredis) -- live. Media: Cloudinary -- LIVE for reads AND writes.

**Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0 (GIS ID-token flow). bcryptjs cost 10.

**Payments:** PayPal REST via raw fetch. `PAYPAL_MODE` sandbox|live.

**Email:** `nodemailer` (direct SMTP). Resend via SMTP relay (`smtp.resend.com:587`).

**GeoIP:** Vercel native headers. Web-side fallback chain in `apps/web/src/proxy.ts`.

**Uploads:** Cloudinary signed uploads + read URL builder + media registry.

**Markdown rendering (NEW v27):** `react-markdown` + `remark-gfm` installed in `apps/web`. Used by the CMS catch-all renderer. Do NOT re-install.

**Package manager:** **npm** (workspaces). NOT pnpm.

---

## 3. FOLDER STRUCTURE (v27 DELTAS MARKED)

```
businessplus/
├── package.json / tsconfig.base.json / .env / .env.example
├── handoff_v27.md                        <- THIS FILE
├── handoff_v26.md                        <- DELETE
│
├── packages/
│   ├── shared-types/
│   │   └── src/
│   │       ├── page.ts                       NEW v27 (Page CMS contract)
│   │       ├── index.ts                      REVISED v27 (added ./page)
│   │       ├── pricing.ts                    (from v26)
│   │       └── payment.ts                    (from v26)
│   ├── shared-config/
│   └── ui-tokens/
│
└── apps/
    ├── api/
    │   └── src/
    │       ├── routes/index.ts                     REVISED v27 (+/pages, +/admin/pages)
    │       ├── shared/
    │       │   ├── core/  middleware/  moderation/  queue/
    │       │   ├── models/
    │       │   │   ├── Page.model.ts               NEW v27
    │       │   │   ├── PricingCatalog.model.ts     (from v26)
    │       │   │   └── Order.model.ts              (from v26)
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── page/                           NEW v27 FOLDER
    │       │   │   ├── page.repository.ts
    │       │   │   ├── page.service.ts
    │       │   │   ├── page.controller.ts          (public GET /pages/:slug)
    │       │   │   └── page.routes.ts
    │       │   ├── admin/
    │       │   │   ├── matching.admin.controller.ts / .routes.ts / .service.ts
    │       │   │   ├── admin-page.controller.ts    NEW v27
    │       │   │   └── admin-page.routes.ts        NEW v27
    │       │   └── ... (auth, cart, catalog, geo, matching, notification,
    │                    payment, provider, quotation, quote-request,
    │                    review, subscription, upload)
    │       └── scripts/
    │           ├── seed-pages.ts                   NEW v27 (10 footer pages)
    │           ├── seed-pricing.ts                 (from v26)
    │           ├── seed-admin.ts  seed-geo.ts  seed-config.ts  seed-catalog.ts
    │           └── inspect-* / switch-*            (from v26, unchanged)
    │
    ├── worker/                           (unchanged)
    │
    ├── web/
    │   └── src/
    │       ├── proxy.ts
    │       ├── lib/
    │       │   ├── api.ts
    │       │   ├── auth.ts
    │       │   ├── session.ts
    │       │   ├── pages.ts                        NEW v27 (public fetch helper)
    │       │   ├── admin-pages.ts                  NEW v27 (admin fetch helper)
    │       │   ├── actions/
    │       │   │   └── auth.action.ts              (has signOut — reused by admin)
    │       │   └── ... (all other lib/ unchanged)
    │       ├── app/
    │       │   └── (marketing)/
    │       │       ├── (standard)/
    │       │       │   ├── [...slug]/              NEW v27 (CMS catch-all)
    │       │       │   │   ├── page.tsx
    │       │       │   │   └── page.module.css
    │       │       │   └── ... (dashboard, account, etc.)
    │       │       └── admin/                      NEW v27 FOLDER
    │       │           ├── layout.tsx              (thin — delegates to AdminShell)
    │       │           ├── page.tsx                (dashboard with KPIs)
    │       │           ├── page.module.css
    │       │           └── pages/
    │       │               ├── page.tsx            (list)
    │       │               └── page.module.css
    │       └── components/
    │           ├── admin/                          NEW v27 FOLDER
    │           │   ├── AdminShell.tsx              (client — owns collapse + dropdowns)
    │           │   ├── AdminShell.module.css
    │           │   ├── AdminSidebar.tsx            (client — nav with collapsed prop)
    │           │   └── AdminSidebar.module.css
    │           ├── brand/Logo.tsx                  (shared, reused by admin)
    │           ├── shared/NotificationBell.tsx     (shared, reused by admin)
    │           ├── shared/UserAvatar.tsx           (shared, reused by admin)
    │           └── ... (marketing, provider, dashboard — unchanged)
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
- Slice C -- Media Library / Asset Registry (v25)
- Payment Capture UI (v26)
- Per-Country Pricing Architecture (v26)
- Order pricingCatalogVersion snapshot (v26)
- Provider footer restoration (v26)
- Checkout return/cancel route move (v26)
- PayPal sandbox outbound flow verified (v26)
- **Content CMS — backend, public read, admin CRUD (v27)**
- **CMS catch-all frontend renderer with react-markdown (v27)**
- **Admin Shell — full-width fixed shell, collapsible sidebar, bell, avatar dropdown, logo (v27)**
- **10 footer pages seeded and published (v27)**

### NOT STARTED

- **Admin Page Editor (`/admin/pages/[id]` and `/admin/pages/new`)** — biggest immediate gap. Clicking a page row in the admin list 404s. "New page" button 404s.
- **Admin Console — Users section** — sidebar item marked "Soon". Backend endpoints not built.
- **Admin Console — Providers section** — "Soon".
- **Admin Console — Countries CRUD** — "Soon". Pre-launch queue item #3.
- **Admin Console — Cities CRUD** — "Soon".
- **Admin Console — Pricing Catalog editor** — "Soon". Pre-launch queue item #4.
- **Admin Console — Moderation queue** — "Soon". Pre-launch queue item #6.
- **Admin Console — Platform Config editor** — "Soon".
- **Content/Page CMS — page history / revisions** — not modelled.
- **Media section in admin console** — "Soon". Slice C backend exists.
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

`apps/api/src/routes/index.ts`. `/payments` and `/pages` and `/admin/pages` mounts all live. Global `optionalAuthenticate` + `geoContext` unchanged.

Two new mounts added in v27:
```
routes.use('/pages', pageRouter);            // public read
routes.use('/admin/pages', adminPageRouter); // admin CRUD
```

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. public - auth - provider - customer - admin

**Auth, Geo & Address, Catalog, Cart, Quote Requests, Provider, Admin Matching, Customer Quotations, Reviews, Notifications, Uploads, Payments:** unchanged from v26.

**Content CMS (NEW v27):**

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

**Pricing, Tax, CreditPackOption, SubscriptionTierPricing, Order:** unchanged from v26.

**NEW v27 — Page CMS:**

```ts
type PageStatus = 'draft' | 'published';

interface PageSeo {
  readonly title: string;
  readonly description: string;
  readonly ogImageUrl: string | null;
}

interface PageSummary {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly status: PageStatus;
  readonly updatedAt: string;
  readonly publishedAt: string | null;
}

interface PageView {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly subtitle: string | null;
  readonly bodyMarkdown: string;
  readonly seo: PageSeo;
  readonly status: PageStatus;
  readonly publishedAt: string | null;
  readonly updatedBy: string | null;  // null for non-admin callers
  readonly updatedAt: string;
  readonly createdAt: string;
}

interface CreatePageInput { slug; title; subtitle; bodyMarkdown; seo; }
interface UpdatePageInput { title?; subtitle?; bodyMarkdown?; seo?; }
```

---

## 8. ENVIRONMENT VARIABLES

**API + Worker required:** unchanged.

**Cloudinary, Google OAuth, Email, Web base URL:** unchanged.

**PayPal:** unchanged from v26.

**Admin seed (NEW v27 usage):**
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

## 10. CONTENT CMS SLICE (SHIPPED v27)

### Why the slice existed

The 10 footer links were 404s (handoff v26 §29.1). Ten static .tsx files under app/legal/ etc. would require a developer for every legal revision. Content is DATA — same discipline as "prices are data" (Lesson 364).

### What shipped

**Backend (12 files):**

| File | Role |
|---|---|
| `packages/shared-types/src/page.ts` | Wire contracts |
| `packages/shared-types/src/index.ts` | Re-export `./page` |
| `apps/api/src/shared/models/Page.model.ts` | Mongoose model, unique index on slug |
| `apps/api/src/modules/page/page.repository.ts` | Lean docs, insert/upsert/update/publish/unpublish/rename/delete |
| `apps/api/src/modules/page/page.service.ts` | Slug validator, E11000 → 409 translation, wire mappers |
| `apps/api/src/modules/page/page.controller.ts` | Public `GET /pages/:slug` |
| `apps/api/src/modules/page/page.routes.ts` | Public router |
| `apps/api/src/modules/admin/admin-page.controller.ts` | 8 admin CRUD handlers |
| `apps/api/src/modules/admin/admin-page.routes.ts` | Admin router (all behind `authorize('admin')`) |
| `apps/api/src/routes/index.ts` | Mounts `/pages` and `/admin/pages` |
| `apps/api/src/scripts/seed-pages.ts` | Seeds 10 footer pages as drafts |
| `apps/api/package.json` | Added `seed:pages` script |

**Frontend (3 files):**

| File | Role |
|---|---|
| `apps/web/src/lib/pages.ts` | Public fetch helper (URL-encodes nested slugs) |
| `apps/web/src/app/(marketing)/(standard)/[...slug]/page.tsx` | Catch-all renderer with react-markdown |
| `apps/web/src/app/(marketing)/(standard)/[...slug]/page.module.css` | Editorial styles |

**Dependencies added:** `react-markdown`, `remark-gfm` (in `apps/web`).

### Design decisions

- **Markdown body, not HTML or rich-text JSON.** Human-readable in DB, diffable, XSS-safe (react-markdown does not execute raw HTML).
- **Slug is external identity, `_id` is internal.** Renames get 301-redirected at the slug level (future).
- **Status is a string union (`'draft' | 'published'`), not a boolean.** Adding `'archived'` is one union member.
- **Unique index on slug.** Partial-index migration documented for when `'archived'` ships.
- **All pages seed as draft.** Publishing is a conscious editorial decision from the admin console.
- **`updatedBy` redacted for non-admin callers.** Service enforces, not the contract.
- **E11000 caught at exactly two call sites** (`createPage`, `renamePageSlug`) and translated to 409 Conflict.
- **60-second `revalidate` on the public fetch.** Admin fetches use `no-store`.

---

## 11. ADMIN SHELL SLICE (SHIPPED v27)

### What shipped

| File | Role |
|---|---|
| `apps/web/src/app/(marketing)/admin/layout.tsx` | Server — 3-gate role check + parallel fetch + delegates to AdminShell |
| `apps/web/src/components/admin/AdminShell.tsx` | Client — owns collapse + dropdown state |
| `apps/web/src/components/admin/AdminShell.module.css` | Fixed shell grid, top bar, avatar dropdown |
| `apps/web/src/components/admin/AdminSidebar.tsx` | Client — nav, accepts `collapsed` prop |
| `apps/web/src/components/admin/AdminSidebar.module.css` | Sidebar styles + collapsed rail variant |
| `apps/web/src/app/(marketing)/admin/page.tsx` | Dashboard landing (KPIs + recent + coming soon) |
| `apps/web/src/app/(marketing)/admin/page.module.css` | Dashboard styles |
| `apps/web/src/app/(marketing)/admin/pages/page.tsx` | Pages list (URL-driven filters + pagination) |
| `apps/web/src/app/(marketing)/admin/pages/page.module.css` | List styles |
| `apps/web/src/lib/admin-pages.ts` | Admin fetch helpers |

### Architecture

- **Fixed pane, internal scroll.** `.shell { height: 100dvh; overflow: hidden }`. Three scroll regions: top bar (never), sidebar (own), main (own). Document does not scroll.
- **NO footer.** Admin chrome is a fixed shell; a footer would be geometrically impossible without reintroducing document scroll.
- **Role gate is server-side.** Layout stays Server Component. Chrome delegated to `AdminShell` (Client).
- **`collapsed` state in AdminShell, not AdminSidebar.** Two consumers (sidebar rendering + grid track width); lowest common ancestor owns it.
- **localStorage persistence.** Key: `bp_admin_sidebar_collapsed`. Post-mount read to avoid hydration mismatch (brief flash of expanded state on session-first-load if user had collapsed).
- **Single `openDropdown` union** (`'bell' | 'avatar' | null`) — same pattern as ProviderHeader.

---

## 12. COLLAPSIBLE SIDEBAR + BELL + AVATAR DROPDOWN + LOGO (SHIPPED v27)

### Collapsible sidebar

- **Expanded:** 260px, icons + labels + section headers + "Soon" chips.
- **Collapsed:** 64px icon rail, centered 48×48 hit targets, labels hidden, section headers hidden, "Soon" chips hidden.
- **A11y:** collapsed links get `aria-label={label}` + `title={label}` (native tooltip). Disabled items get `title="{label} (coming soon)"`.
- **Animation:** grid track width transitions 150ms; respects `prefers-reduced-motion`.

### Bell

Reuses the shared `NotificationBell` component. `variant="provider"` (visual treatment matches admin). `viewAllHref="/notifications"`.

### Avatar dropdown

Reuses the shared `UserAvatar`. Two items:
- **Back to site** → `/`
- **Sign out** → Server Action + full page nav to `/`

Same outside-click + Escape discipline as `ProviderHeader`.

### Logo

Uses the shared `<Logo height={32} />` from `components/brand/Logo.tsx` — the two-tone SVG wordmark. "Admin" pill sits next to it. No hand-rendered text.

---

## 13. VERIFICATIONS COMPLETED (v27)

| Flow | Result |
|---|---|
| Typecheck (API + Web) after every file | PASS |
| Seed-pages creates 10 drafts | PASS (10/10) |
| Admin login via `POST /auth/login` returns token | PASS |
| Publish one page via admin API | PASS (`/about` status flipped) |
| Public read reflects publish | PASS (404 → 200) |
| `updatedBy` redacted on public read | PASS (null) |
| Draft page returns 404 via public read | PASS (`/faq` before publish) |
| `/about` renders in browser with markdown | PASS (H1, subtitle, `<h2>`, `<strong>` all present) |
| `/admin` redirects signed-out visitor to `/` | PASS |
| `/admin` renders for admin with sidebar + KPIs | PASS |
| Sidebar collapse toggle + persist | PASS |
| Avatar dropdown opens/closes | PASS |
| Bell renders in top bar | PASS |
| Logo mark replaces text | PASS |

---

## 14. KNOWN GAPS INVENTORY (v27)

### 14.1 Admin Page Editor — biggest immediate gap

`/admin/pages/[id]` and `/admin/pages/new` do not exist. Clicking a page row in the list 404s. "New page" button 404s.

Needs:
- `lib/actions/admin-pages.action.ts` — Server Actions: `createPage`, `updatePage`, `publishPage`, `unpublishPage`, `renameSlug`, `deletePage`
- `admin/pages/[id]/page.tsx` — edit page (Server Component)
- `admin/pages/new/page.tsx` — create page
- `components/admin/PageForm.tsx` — shared form (Client Component)
- `components/admin/PageForm.module.css`

Est: ~5 files, one focused session.

### 14.2 Admin Console — section pages marked "Soon"

Each needs a backend module (repository + service + controller + routes) plus a frontend fetcher + page + CSS. Priority order per pre-launch queue:

1. **Users** (list, suspend, role change) — needs `admin-user.*` backend
2. **Providers** (approve/reject verification) — needs `admin-provider.*`
3. **Countries** (CRUD) — model exists
4. **Cities** (CRUD) — model exists
5. **Pricing** (edit catalog per country) — model + repository exist
6. **Moderation** (resolve flagged reviews) — needs `admin-moderation.*`
7. **Platform config** (toggle `platformMode`) — `PlatformConfig` model exists

### 14.3 Dead code / cleanup

- `AdminShell.module.css` has unused `.brandName` class (was 17px font for the text label; replaced by `<Logo />`). One-line deletion.
- `AdminSidebar.tsx` has `collapsed = false` default. Was a transition shim; `AdminShell` always passes the prop now. Can be dropped.
- `apps/web/src/app/(marketing)/admin/layout.module.css` — DELETED this session (was dead after AdminShell extraction).

### 14.4 Multi-currency subscriptions (from v26, unchanged)

PayPal plans for NPR/USD not provisioned. 12 plans + env vars + `SUBSCRIPTION_SUPPORTED_CURRENCIES` expansion needed.

### 14.5 A `job_payment` flow does not exist (from v26, unchanged)

### 14.6 Payment provider abstraction (from v26, unchanged)

---

## 15. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0-13b complete on the API/worker side. Phase 14 complete on the customer side. Provider Web complete. Full review system end-to-end. Google OAuth, remember-me, forgot/reset. Cloudinary reads and writes fully shipped. Slice C shipped. v26 shipped: Payment Capture UI, Per-Country Pricing, Order pricingCatalogVersion, Provider footer, checkout route moves. **v27 shipped:** Content CMS (backend + public read + admin CRUD + frontend catch-all renderer with react-markdown), and the Admin Console shell (full-width fixed pane, collapsible sidebar with localStorage persistence, notification bell, avatar dropdown with sign-out, real BusinessPlus logo). All 10 footer pages seeded and published. Next: **Admin Page Editor** (`/admin/pages/[id]` and `/admin/pages/new` + `PageForm.tsx` + `admin-pages.action.ts`).

**Context budget:** Start a fresh chat every 8-12 files. Re-paste this document at the top of each new chat.

**Four running processes:** API (T1), Web (T2), Worker (T3), Scratch (T4).

**Restart rules:** After API controller / service / model / route change -> restart T1. After Web layout / Server Component / Server Action change -> restart T2. After Worker job change -> restart T3.

**Browser note:** ALWAYS use `http://localhost:3000` in the browser, NEVER `http://127.0.0.1:3000`. Next.js 16 blocks cross-origin dev resources from `127.0.0.1` unless `allowedDevOrigins` is configured. The API stays at `127.0.0.1:5000` — that path is correct and intentional.

**Next handoff trigger:** After Admin Page Editor ships and the first "Soon" section (Users, likely) starts. Produce `handoff_v28.md`.

**Pre-launch hardening queue (updated):**
1. Webhook fulfillment verification (needs ngrok or public API URL)
2. ~~Content CMS + Footer pages~~ — DONE v27
3. Admin Console — Country/City CRUD
4. Admin Console — PricingCatalog editor
5. Admin Console — Provider verification workflow
6. Admin Console — Moderation queue (resolve flagged reviews)
7. Admin Console — User management (suspend, role change)
8. Admin Console — PlatformConfig toggles (platformMode flip)
9. Admin Console — Order refund / manual fulfillment actions
10. Admin Page Editor (`/admin/pages/[id]` + `/admin/pages/new`) — v28 START
11. Order detail page (`/account/orders/[id]`)
12. Provider public profile (`/providers/[id]`)
13. Account addresses page (`/account/addresses`)
14. Order reconciliation worker job
15. Media library purge worker job
16. Email deliverability (Resend domain verification)
17. Deployment (Vercel + Railway/Render + Google OAuth origins)
18. Google OAuth origins for prod domain
19. Custom 404 / 500 / error boundary pages

---

## 16. NEXT SESSION START HERE

The next session's first task is the **Admin Page Editor**. Five files:

### File dependency chain

1. **`apps/web/src/lib/actions/admin-pages.action.ts`** — Server Actions. Needs the wire contract for `CreatePageInput`, `UpdatePageInput` (from `@businessplus/shared-types`). Calls the 6 admin endpoints we already shipped.

2. **`apps/web/src/components/admin/PageForm.tsx`** — Client Component. Controlled inputs, Markdown textarea, SEO fields, publish toggle. Uses the Server Actions. Reused by both the create and edit pages.

3. **`apps/web/src/components/admin/PageForm.module.css`**

4. **`apps/web/src/app/(marketing)/admin/pages/[id]/page.tsx`** — Server Component. Reads `fetchAdminPageById(id)` — the fetcher already exists. Renders `<PageForm initial={page} />`.

5. **`apps/web/src/app/(marketing)/admin/pages/new/page.tsx`** — Server Component. Renders `<PageForm />` with no initial value.

### Verified backend support (no changes needed)

- `GET /admin/pages/:id` — returns any page
- `POST /admin/pages` — creates as draft
- `PATCH /admin/pages/:id` — updates content fields
- `POST /admin/pages/:id/publish` — drafts → published
- `POST /admin/pages/:id/unpublish` — published → draft
- `POST /admin/pages/:id/rename` — changes slug
- `DELETE /admin/pages/:id` — hard delete

### Wire contracts already in place

`PageView`, `PageSummary`, `CreatePageInput`, `UpdatePageInput`, `PageStatus`, `PageSeo` — all in `@businessplus/shared-types`.

### Design notes to carry forward

- **Publish/unpublish/rename/delete are separate endpoints, NOT fields on PATCH.** See `admin-page.controller.ts` header for the rationale.
- **E11000 → 409 Conflict** for slug collisions, handled in `page.service.ts`.
- **Server Action failure shape:** `{ success: false; error: string; code: string | null }` — matches `auth.action.ts` convention.
- **Server Actions must call `revalidatePath('/', 'layout')` on success** — the codebase rule.
- **Markdown editor is a plain `<textarea>` for v1.** WYSIWYG is a much bigger slice.

---

## 17. LESSONS LEARNED (v27 ADDITIONS)

**373. `next dev` on `127.0.0.1` blocks dev resources in Next.js 16.** The browser must use `localhost:3000`. Symptom: page renders but interactive elements (Sign In button, modals) do nothing. The Console shows repeated `WebSocket connection to 'ws://127.0.0.1:3000/_next/hmr' failed` and a warning about `Blocked cross-origin request to Next.js dev resource`. The fix is `localhost`, not a code change.

**374. The response envelope field is `message`, NOT `error`.** The v26 handoff said `error`; the codebase has always sent `message`. When in doubt, look at what the actual API returns.

**375. A dead file that the codebase no longer imports should be deleted the moment its last importer is removed.** During the v27 admin slice, `layout.module.css` became orphaned when we extracted chrome into `AdminShell`. It was deleted immediately. Standing rule: after a refactor that changes an import graph, `grep -r "old-file-name"` to confirm nothing references it.

**376. Do not use `error` vs `message` consistency as a shortcut.** The codebase's Server Actions do use `error`; the API envelope uses `message`. They are different layers. Read the file you are editing, match its local convention.

**377. Verify the browser hostname before debugging frontend JS.** Three turns were spent hypothesizing about broken hydration and stale bundles when the actual problem was `127.0.0.1` vs `localhost`. The Console would have said it immediately. Read the Console FIRST, do not scroll past the warnings looking for red errors.

**378. When a shell becomes a fixed pane, footers must go.** A site-wide footer at the bottom of a 100vh fixed shell is geometrically impossible without reintroducing document scroll. The admin console deliberately has no footer; the provider and standard layouts keep theirs.

**379. localStorage state requires a post-mount read, not synchronous init.** Reading localStorage during render causes a server/client hydration mismatch (server always renders the default, client reads the stored value). The consequence is a brief flash of the default state on first paint. Document the tradeoff in the file header; the alternative (cookie-backed init in the Server Component layout) is a bigger change that should be made deliberately.

**380. Extract shared components before duplicating chrome.** The admin shell reuses `Logo`, `NotificationBell`, and `UserAvatar` — three components that already existed. Rebuilding them inline would have cost three files and introduced visual drift with the provider surface. Reuse is not laziness; it is the discipline that keeps the app feeling like one product.

**381. A hamburger collapse toggle belongs in the top bar, not the sidebar.** Three reasons: (a) it is the industry standard (TailAdmin, Linear, Vercel, Stripe); (b) the top bar has a free horizontal slot at the far left; (c) in the collapsed state, a chevron inside the 64px sidebar would compete with the icons for the same track.

**382. 64px is the correct collapsed sidebar width.** Not 48, not 72. It gives a 20px icon a 12px gutter on each side and matches the standard icon-rail width used across production admin UIs. Narrower forces the icons to the edges; wider wastes horizontal space.

**383. When a "soon" item is not a link, give it a title attribute when collapsed.** A disabled item has no label visible in the icon rail. `title="{label} (coming soon)"` gives a native tooltip for sighted users. The item is not focusable, so `aria-label` is unnecessary — but `title` costs nothing and communicates the state.

**384. Seed scripts are idempotent by skip, destructive by flag.** `--force` overwrites seed values but PRESERVES operator edits (status, publishedAt). The `$setOnInsert` vs `$set` split in `upsertBySlug` is the pattern. Re-running the seed in production must never clobber a published page's live state.

**385. The public read shows only published content; the admin read shows everything.** Enforced at the query level (not in JS filtering). The public read uses `findOne({ slug, status: 'published' })`; the admin read uses `findById(id)` with no status filter. Do NOT add a status filter to the admin read — the edit page must be able to load drafts.

---

## 18. CRITICAL RULES (CARRIED FROM v26)

### AI Execution Rules

- **ONE FILE PER TURN.** Exception: coupled files (flag them).
- **FULL-FILE OUTPUTS ONLY.**
- **FOLDER / FILE / FULL PATH header** -- NEW or EXISTING prefix.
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
- Cookie writes via `cookies()` -- Server Actions and Route Handlers only.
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

### Session Workflow

- Four terminals: API (T1), Web (T2), Worker (T3), Scratch (T4)
- Password reset URL appears in Terminal 3 (worker), NOT Terminal 1 (API)
- After API controller / service / model / route change -> restart T1
- After Web layout / Server Component / Server Action change -> restart T2
- After Worker job change -> restart T3
- **`npm`, not `pnpm`.** `npm run <script> --workspace=@businessplus/api|web`
- **Seeds: `npm run seed:<name> --workspace=@businessplus/api`** (loads `.env` via `--env-file=../../.env`)

---

*End of handoff v27.0. Content CMS shipped end-to-end (backend model -> repository -> service -> controllers -> routes -> seed -> frontend catch-all renderer with react-markdown). Admin Console shell shipped (full-width fixed pane, collapsible sidebar with localStorage persistence, notification bell, avatar dropdown with sign-out, real BusinessPlus logo). All 10 footer pages seeded and published. Known gaps inventory (Section 14) is the real state of the platform. Next session starts with the Admin Page Editor (`/admin/pages/[id]` + `/admin/pages/new` + `PageForm.tsx` + `admin-pages.action.ts`). Critical corrections vs v26: package manager is npm (not pnpm); response envelope field is `message` (not `error`); seeds run via npm workspace scripts; browser must use `localhost:3000`; the .env file is at the repo root. Critical rules: one file per turn; verify every step with typecheck; browser uses localhost; a fixed pane shell cannot have a footer; localStorage state requires post-mount read; reuse shared components (Logo, NotificationBell, UserAvatar) rather than duplicating chrome; 64px is the collapsed sidebar width. Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, nothing else in the message.*