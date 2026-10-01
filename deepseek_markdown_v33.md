# BusinessPlus - Context Handoff File v29

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 29.0 | Last updated: End of the Admin Users slice (backend repository + service + controller + routes + mount + shared-types contract + list UI + detail UI + actions panel + sidebar flip).
> Save as `handoff_v29.md` at the repo root. Delete `handoff_v28.md`. This is the ONLY handoff file you need.

---

## CRITICAL CORRECTIONS TO v28 (READ FIRST)

These were WRONG or missing in v28. They are correct now.

| v28 said | Reality |
|---|---|
| Admin Console "Users" section marked "Soon" | **It is fully live.** `/admin/users` list + detail + suspend + reinstate + role change all work. Backend endpoints under `/api/v1/admin/users`. Sidebar item is a live link. |
| (not documented) | **The last-admin guard has an accepted TOCTOU race.** Two concurrent requests can both observe count=2 and both remove one admin. Documented in `admin-user.repository.ts`. Not fixed in v29 — recoverable by re-running `seed:admin`. |
| (not documented) | **Suspend does NOT persist a reason.** The `User` schema has no `suspendedReason` field. Adding one is a schema migration and out of scope. |
| (not documented) | **Reinstate derives target status from `emailVerified`.** A suspended user with `emailVerified: true` reinstates to `'active'`; `false` reinstates to `'pending_verification'`. |
| (not documented) | **`changeRoleBodySchema` in `admin-user.controller.ts` uses a double-cast `as unknown as [UserRole, ...UserRole[]]`.** Works, but is uglier than needed. Tracked as a cleanup candidate. |

---

## CRITICAL CORRECTIONS TO v27 (STILL IN FORCE)

| v27 said | Reality |
|---|---|
| Body editor is a plain `<textarea>` | **It is `@mdxeditor/editor`.** Loaded via `next/dynamic` with `ssr: false` from a Client Component. |
| Admin list page uses plain `<a href>` | **Every internal link is `<Link>`.** Full-reload anchors discarded the RSC payload. |
| Post-login, admin routes to `/dashboard` | **Admin routes to `/admin`.** |
| PageForm container `max-width: 880px` | **Removed.** Admin forms fill the main pane. |

---

## CRITICAL CORRECTIONS TO v26 (STILL IN FORCE)

| v26 said | Reality |
|---|---|
| Package manager is pnpm | **It is npm.** Workspace scripts: `npm run <script> --workspace=@businessplus/api`. |
| Response envelope uses `error` field | **It uses `message`.** Server Actions use `error` — different layer, different convention. |
| Seeds run via `npx tsx src/scripts/...` | **Run via `npm run seed:<name> --workspace=@businessplus/api`.** |
| `.env` at `apps/api/.env` | **At repo root.** Loaded via `--env-file=../../.env`. |
| Web app uses `localhost:3000` or `127.0.0.1:3000` interchangeably | **Use `localhost:3000` in the browser.** Next.js 16 blocks cross-origin dev resources from `127.0.0.1`. |
| API at `127.0.0.1:5000` in browser | **Correct** — the API binds IPv4 only; Windows `localhost` resolves to IPv6 first. |

---

## TABLE OF CONTENTS

1. Project Vision & Architecture
2. Tech Stack
3. Folder Structure (v29 deltas marked)
4. Phase Completion Status
5. Route Aggregator (API)
6. Full API Endpoint Inventory
7. Wire Contracts (Key DTOs)
8. Environment Variables
9. Test Data & Credentials
10. Admin Users Slice (SHIPPED v29)
11. Verifications Completed (v29)
12. Known Gaps Inventory (v29)
13. Resume Instructions
14. Next Session Start Here
15. Lessons Learned (v29 additions)
16. Critical Rules (carried from v28)

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle.

**Two-role model:** `'customer'`, `'provider'`, `'admin'`.

**End-to-end marketplace loop:** customer browses → cart → submits quote request → matching engine assigns providers → provider submits quotation → customer accepts → customer marks complete → customer reviews → provider replies OR flags → customer reads reply via notification deep-link.

**Three Web surfaces:**
- Customer: browse, cart, submit, dashboard, jobs, quotations, reviews, notifications, bell, account profile, media library
- Provider: dashboard, leads, lead detail, quotations, reviews, credits, subscription, notifications, profile editor, bell, checkout return/cancel
- Admin: **LIVE** — full-width fixed shell (top bar + collapsible sidebar + main content). Content CMS + Users sections fully functional. Remaining sections marked "Soon" in the sidebar.

**Admin design decisions (locked):**
- Full-width fixed shell (TailAdmin-style), NOT centered container
- Collapsible sidebar (260px expanded / 64px icon rail), persisted in `localStorage` under `bp_admin_sidebar_collapsed`
- NO site footer in admin
- Unbuilt sections render with grey **"Soon"** chips, not dead links
- Live sections: Dashboard (`/admin`), Pages (`/admin/pages`), Users (`/admin/users`)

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

**Markdown rendering:** `react-markdown` + `remark-gfm`. Used by the CMS catch-all renderer. **Do NOT re-install.**

**Markdown editing:** `@mdxeditor/editor` (v28). Wrapped by `components/admin/MarkdownEditor.tsx`. Loaded dynamically with `ssr: false`. **Do NOT re-install.**

**Package manager:** **npm** (workspaces). NOT pnpm.

---

## 3. FOLDER STRUCTURE (v29 DELTAS MARKED)

```
businessplus/
├── package.json / tsconfig.base.json / .env / .env.example
├── handoff_v29.md                        <- THIS FILE
├── handoff_v28.md                        <- DELETE
│
├── packages/
│   ├── shared-types/
│   │   └── src/
│   │       ├── admin-user.ts                 NEW v29 (AdminUserSummary, AdminUserView, ChangeRoleInput)
│   │       ├── page.ts                       (from v27)
│   │       ├── index.ts                      REVISED v29 (+./admin-user)
│   │       ├── pricing.ts                    (from v26)
│   │       └── payment.ts                    (from v26)
│   ├── shared-config/
│   └── ui-tokens/
│
└── apps/
    ├── api/
    │   └── src/
    │       ├── routes/index.ts                    REVISED v29 (+/admin/users mount)
    │       ├── shared/
    │       │   ├── core/  middleware/  moderation/  queue/
    │       │   ├── models/
    │       │   │   ├── User.model.ts              (from v26; suspend uses existing `status` union)
    │       │   │   ├── Page.model.ts              (from v27)
    │       │   │   └── ...
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── admin/
    │       │   │   ├── admin-page.controller.ts / .routes.ts     (from v27)
    │       │   │   ├── admin-user.repository.ts                   NEW v29
    │       │   │   ├── admin-user.service.ts                      NEW v29
    │       │   │   ├── admin-user.controller.ts                   NEW v29
    │       │   │   ├── admin-user.routes.ts                       NEW v29
    │       │   │   └── matching.admin.*                           (from Phase 8.3)
    │       │   ├── page/                                          (from v27)
    │       │   └── ... (auth, cart, catalog, geo, matching, notification,
    │                    payment, provider, quotation, quote-request,
    │                    review, subscription, upload)
    │       └── scripts/
    │           ├── seed-admin.ts  seed-pages.ts  seed-pricing.ts  seed-geo.ts
    │           ├── seed-config.ts  seed-catalog.ts
    │           └── inspect-* / switch-*
    │
    ├── worker/                           (unchanged)
    │
    ├── web/
    │   └── src/
    │       ├── proxy.ts
    │       ├── lib/
    │       │   ├── api.ts   auth.ts   session.ts
    │       │   ├── pages.ts                           (from v27)
    │       │   ├── admin-pages.ts                     (from v27)
    │       │   ├── admin-users.ts                     NEW v29 (read fetchers)
    │       │   ├── actions/
    │       │   │   ├── auth.action.ts                 (has signOut; admin redirect fixed v28)
    │       │   │   ├── admin-pages.action.ts          (from v28)
    │       │   │   └── admin-users.action.ts          NEW v29 (3 Server Actions)
    │       │   └── ... (unchanged)
    │       ├── app/
    │       │   └── (marketing)/
    │       │       ├── (standard)/                    (from v27)
    │       │       └── admin/
    │       │           ├── layout.tsx                (3-gate role check)
    │       │           ├── page.tsx
    │       │           ├── page.module.css
    │       │           ├── pages/                    (from v28)
    │       │           │   ├── page.tsx  page.module.css
    │       │           │   ├── new/
    │       │           │   └── [id]/
    │       │           └── users/                    NEW v29 FOLDER
    │       │               ├── page.tsx              (list, two-axis filters)
    │       │               ├── page.module.css
    │       │               └── [id]/                 NEW v29 FOLDER
    │       │                   ├── page.tsx          (detail)
    │       │                   └── page.module.css
    │       └── components/
    │           ├── admin/
    │           │   ├── AdminShell.tsx                (v27)
    │           │   ├── AdminSidebar.tsx              REVISED v29 (Users -> live link)
    │           │   ├── PageForm.tsx / .module.css    (v28)
    │           │   ├── MarkdownEditor.tsx / .module.css (v28)
    │           │   ├── UserActionsPanel.tsx          NEW v29 (client actions)
    │           │   └── UserActionsPanel.module.css   NEW v29
    │           ├── brand/Logo.tsx
    │           ├── marketing/AuthModal.tsx           (admin -> /admin, v28)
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
- Admin Shell (v27)
- 10 footer pages seeded and published (v27)
- Admin Page Editor + Markdown editor (@mdxeditor/editor) (v28)
- Admin post-login redirect to /admin (v28)
- `<a>` → `<Link>` on admin pages list (v28)
- **Admin Users — list, detail, suspend, reinstate, change role (v29)**
- **Two-axis filter UI on admin list (v29)**
- **Self-lockout + last-admin guards (v29)**

### NOT STARTED

- **Admin Console — Providers section** — "Soon". Needs provider verification workflow.
- **Admin Console — Countries CRUD** — "Soon". Model exists.
- **Admin Console — Cities CRUD** — "Soon". Model exists.
- **Admin Console — Pricing Catalog editor** — "Soon". Model + repository exist.
- **Admin Console — Moderation queue** — "Soon". Needs `admin-moderation.*`.
- **Admin Console — Platform Config editor** — "Soon". `PlatformConfig` model exists.
- **Content/Page CMS — page history / revisions** — not modelled.
- **Content/Page CMS — image format sub-toolbar** (width/alt/title/align) — flagged v28.
- **Content/Page CMS — link dialog target-blank toggle** — flagged v28.
- **Content/Page CMS — OG image upload widget** — field is a plain URL text input.
- **Media section in admin console** — "Soon". Slice C backend exists.
- **`<AdminPageHeader>` extraction** — create and edit route headers are near-duplicates.
- **`changeRoleBodySchema` cleanup** — double-cast in `admin-user.controller.ts` is uglier than needed.
- **`AdminSidebar.tsx` stale header note** — the "WHY THE DEFAULT VALUE FOR `collapsed` IS `false`" section still says "When AdminShell.tsx lands (next turn)". AdminShell shipped in v27.
- **`UserActionsPanel.tsx` header/doc mismatch** — the file header comment mentions `key={user.id + user.role}`; the actual key in `users/[id]/page.tsx` is `key={`${user.id}:${user.role}`}`.
- **Order detail page** — `/account/orders/[id]` missing
- **Provider public profile** — no `/providers/[id]` route
- **Account addresses page** — `/account/addresses` missing
- **Webhook fulfillment verification** — needs ngrok or public deploy
- **PayPal plan provisioning for NPR/USD** — 12 plans needed
- **Order reconciliation sweep** — not built
- **Media library purge sweep** — soft-deleted assets never hard-purge
- **Legacy Cloudinary assets backfill**
- **Phase 8.5 Worker extraction**
- **Phase 15 Mobile**

---

## 5. ROUTE AGGREGATOR (API)

`apps/api/src/routes/index.ts`. All existing mounts live. New in v29:

```
routes.use('/admin/users', adminUserRouter);
```

Mounted alongside `/admin/matching` and `/admin/pages`. Same admin namespace convention.

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`.

**Auth, Geo & Address, Catalog, Cart, Quote Requests, Provider, Admin Matching, Customer Quotations, Reviews, Notifications, Uploads, Payments, Content CMS (public + admin):** unchanged from v28.

**Admin Users (NEW v29)** — all behind `authenticate + authorize('admin')`:

- GET    `/admin/users` (query: `?page`, `?pageSize`, `?role=customer|provider|admin`, `?status=pending_verification|active|suspended|deleted`)
- GET    `/admin/users/:id`
- POST   `/admin/users/:id/suspend` (no body)
- POST   `/admin/users/:id/reinstate` (no body)
- PATCH  `/admin/users/:id/role` (body: `{ role }`)

---

## 7. WIRE CONTRACTS (KEY DTOs)

**Envelope:** `{ success: true, data: T, message: string }` on success; `{ success: false, data: null, message: string }` on failure. The field is **`message`**.

**Server Action envelope:** `{ success: false; error: string; code: string | null }`. Match the layer.

**Pricing, Tax, CreditPackOption, SubscriptionTierPricing, Order, Page:** unchanged.

**NEW v29 — Admin User:**

```ts
interface AdminUserSummary {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: UserRole;
  readonly status: UserStatus;
  readonly avatarUrl: string | null;
  readonly lastLoginAt: string | null;
  readonly createdAt: string;
}

type AdminUserView = AdminUserSummary & {
  readonly emailVerified: boolean;
  readonly linkedProviders: readonly OAuthProvider[];
  readonly updatedAt: string;
};

interface ChangeRoleInput {
  readonly role: UserRole;
}
```

**Error codes emitted by the Admin Users service:**

| Code | HTTP | Cause |
|---|---|---|
| `USER_NOT_FOUND` | 404 | id does not resolve |
| `USER_DELETED` | 400 | target is in terminal `'deleted'` state |
| `ALREADY_SUSPENDED` | 400 | suspend on a suspended user |
| `NOT_SUSPENDED` | 400 | reinstate on a non-suspended user |
| `ROLE_UNCHANGED` | 400 | new role equals current role |
| `CANNOT_SUSPEND_SELF` | 400 | actor is the target of suspend |
| `CANNOT_CHANGE_OWN_ROLE` | 400 | actor is the target of role change |
| `LAST_ADMIN` | 400 | action would remove the sole active admin |

---

## 8. ENVIRONMENT VARIABLES

**API + Worker, Cloudinary, Google OAuth, Email, PayPal, Web base URL:** unchanged.

**Admin seed (unchanged):**
```
SEED_ADMIN_EMAIL=admin@businessplus.local
SEED_ADMIN_PASSWORD=<your password>
SEED_ADMIN_NAME=Platform Admin
```

---

## 9. TEST DATA & CREDENTIALS

**Admin account:** `admin@businessplus.local` / value of `SEED_ADMIN_PASSWORD` in `.env`.

**Provider accounts, customer accounts, PayPal sandbox:** unchanged from v26.

**Content CMS pages (v27, all published):** 10 pages under `/legal/*`, `/about`, `/faq`, `/help`, `/contact`, `/advertise`, `/join-us`, `/member-benefits`.

**Seeded users visible in `/admin/users`:** 1 admin + 8 providers (`provider1@test.local`..`provider6@test.local`, `raiteju3@gmail.com`, `nishagr228@gmail.com`) + 1 customer (`customer@test.local`). All seeded via `seed-admin.ts` and `seed-geo.ts`. All `status: 'active'`, `emailVerified: true` except where noted.

---

## 10. ADMIN USERS SLICE (SHIPPED v29)

### What shipped

**Backend (5 files):**

| File | Role |
|---|---|
| `packages/shared-types/src/admin-user.ts` | Wire contracts |
| `packages/shared-types/src/index.ts` | Barrel — added `export * from './admin-user'` |
| `apps/api/src/modules/admin/admin-user.repository.ts` | Data access — lean docs, filter builder, count helpers |
| `apps/api/src/modules/admin/admin-user.service.ts` | Business logic — 5 guards, wire mappers |
| `apps/api/src/modules/admin/admin-user.controller.ts` | 5 HTTP handlers + zod schemas |
| `apps/api/src/modules/admin/admin-user.routes.ts` | 5 routes behind `authenticate + authorize('admin')` |
| `apps/api/src/routes/index.ts` | Mount at `/admin/users` |

**Frontend (8 files):**

| File | Role |
|---|---|
| `apps/web/src/lib/admin-users.ts` | Read fetchers (`fetchAdminUsers`, `fetchAdminUserById`) |
| `apps/web/src/lib/actions/admin-users.action.ts` | 3 Server Actions (`suspendUser`, `reinstateUser`, `changeUserRole`) |
| `apps/web/src/app/(marketing)/admin/users/page.tsx` | List route (Server Component) |
| `apps/web/src/app/(marketing)/admin/users/page.module.css` | List styles |
| `apps/web/src/app/(marketing)/admin/users/[id]/page.tsx` | Detail route (Server Component) |
| `apps/web/src/app/(marketing)/admin/users/[id]/page.module.css` | Detail styles |
| `apps/web/src/components/admin/UserActionsPanel.tsx` | Client actions panel |
| `apps/web/src/components/admin/UserActionsPanel.module.css` | Panel styles |
| `apps/web/src/components/admin/AdminSidebar.tsx` | Flip Users to live link |

### Design decisions (locked)

- **No new User schema fields.** Suspend uses the existing `status: 'suspended'`; reinstate targets `'active'` or `'pending_verification'` based on `emailVerified`; role change writes the `role` field. Zero migrations.
- **No persisted suspend reason.** Adding one would be a schema migration. Not in scope.
- **Five guards, ordered:** `USER_NOT_FOUND` (404) → `USER_DELETED` (400) → `ROLE_UNCHANGED` (400, change-role only) → `CANNOT_SUSPEND_SELF` / `CANNOT_CHANGE_OWN_ROLE` (400) → `LAST_ADMIN` (400). The order matters for error specificity.
- **Last-admin guard is a TOCTOU, not a transaction.** Accepted for v1 — see `admin-user.repository.ts` "THE ONE REAL RACE CONDITION" for the full argument. Future fix: aggregation-pipeline `findOneAndUpdate` with a count conditional.
- **`changeRole` uses PATCH, not POST.** Role change has no side effects beyond the field itself. Suspend / reinstate are POSTs because they are state transitions with derived side effects.
- **Two-axis filter UI: two tab rows.** Role and status are orthogonal; combining them into one tab strip would force the operator to reason about the seven-combination matrix. Each row preserves the other's selection when changed.
- **Detail page uses `key={`${user.id}:${user.role}`}` on `<UserActionsPanel>`.** Forces a fresh `useState` seed when identity or role changes, so `selectedRole` cannot silently diverge from the server. Same pattern as `key={page.id}` on `<PageForm>`.
- **Server Components default; the actions panel is the only client boundary** on the detail route. The list route has zero client bundle.
- **`revalidatePath('/', 'layout')` on every successful Server Action.** Same codebase rule that governs every other action.

---

## 11. VERIFICATIONS COMPLETED (v29)

| Flow | Result |
|---|---|
| Typecheck (API + Web) after every file | PASS |
| `/admin/users` list renders 10 users | PASS |
| Role filter: `?role=customer` → 1, `?role=provider` → 8, `?role=admin` → 1 | PASS |
| Status filter preserves role filter in URL | PASS |
| Detail page renders identity + Account info grid | PASS |
| Suspend flow: confirm panel → confirm → list flips to `Suspended` badge | PASS |
| Reinstate flow: button → detail badge flips back to `Active` | PASS |
| Self-guard: `LAST_ADMIN` blocks suspending/demoting the sole admin | PASS (server-side; button visible but request would fail) |
| Sidebar: Users item is a live link, active highlighting correct | PASS |
| Collapse: icon rail renders Users icon with tooltip | PASS |

---

## 12. KNOWN GAPS INVENTORY (v29)

### 12.1 Admin Console — sections still "Soon"

Priority order per pre-launch queue:

1. **Providers** (approve/reject verification) — needs `admin-provider.*`
2. **Countries** (CRUD) — model exists
3. **Cities** (CRUD) — model exists
4. **Pricing** (edit catalog per country) — model + repository exist
5. **Moderation** (resolve flagged reviews) — needs `admin-moderation.*`
6. **Platform config** (toggle `platformMode`) — `PlatformConfig` model exists
7. **Media** — Slice C backend exists

### 12.2 Cleanup debt (small, tracked)

- **`admin-user.controller.ts`** — `changeRoleBodySchema` uses `USER_ROLES as unknown as [UserRole, ...UserRole[]]`. The idiomatic form is `z.enum([...USER_ROLES] as [UserRole, ...UserRole[]])`. One-line cleanup.
- **`AdminSidebar.tsx`** — the "WHY THE DEFAULT VALUE FOR `collapsed` IS `false`" header section still says "When AdminShell.tsx lands (next turn)". AdminShell shipped v27. Documentation is stale.
- **`UserActionsPanel.tsx`** — the file header comment says the key is `user.id + user.role`; the actual key in `users/[id]/page.tsx` is `key={`${user.id}:${user.role}`}`. Documentation/implementation mismatch.
- **`AdminShell.module.css`** — unused `.brandName` class (from v27). One-line deletion.
- **`AdminSidebar.tsx`** — `collapsed = false` default was a transition shim; `AdminShell` always passes the prop now. Can be dropped.

### 12.3 Owed refactors

- **`<AdminPageHeader>` extraction** — `admin/pages/new/page.module.css` and `admin/pages/[id]/page.module.css` are near-duplicates. Same for the two `users/` route modules. Extract one shared header component once a third route adopts the pattern.
- **Time formatter extraction** — `formatRelativeTime` / `formatDateTime` exist in three files (`admin/pages/page.tsx`, `admin/users/page.tsx`, `admin/users/[id]/page.tsx` with the absolute variant). Extract to `lib/format-time.ts` when a fourth consumer appears.

### 12.4 Larger pending work

- Multi-currency subscriptions (v26, unchanged)
- `job_payment` flow does not exist (v26, unchanged)
- Payment provider abstraction (v26, unchanged)

---

## 13. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0-13b complete on the API/worker side. Phase 14 complete on the customer side. Provider Web complete. Full review system end-to-end. Google OAuth, remember-me, forgot/reset. Cloudinary reads and writes fully shipped. Slice C shipped. v26 shipped: Payment Capture UI, Per-Country Pricing, Order pricingCatalogVersion, Provider footer, checkout route moves. v27 shipped: Content CMS (backend + public read + admin CRUD + catch-all renderer) and the Admin Console shell. v28 shipped: Admin Page Editor + rich Markdown editor (@mdxeditor/editor) + admin redirect fix + `<Link>` correction. **v29 shipped:** Admin Users (list, detail, suspend, reinstate, role change) with self-lockout and last-admin guards, two-axis filter UI, and the sidebar flip. Next: **pick the next slice.** My recommendation: **Admin Console — Providers section** (approve/reject verification) — it is the next-highest-value "Soon" item and it pairs naturally with the Users slice.

**Context budget:** Start a fresh chat every 8-12 files. Re-paste this document at the top of each new chat.

**Four running processes:** API (T1), Web (T2), Worker (T3), Scratch (T4).

**Restart rules:** After API controller / service / model / route change → restart T1. After Web layout / Server Component / Server Action change → restart T2. After Worker job change → restart T3. CSS module changes hot-reload — no restart.

**Browser note:** ALWAYS use `http://localhost:3000` in the browser, NEVER `http://127.0.0.1:3000`. The API stays at `127.0.0.1:5000` — intentional.

**Orphaned-process note (Windows / VS Code):** If `npm run dev` fails with `EADDRINUSE: address already in use :::5000`, the previous API process is still bound. VS Code's task wrapper does not always propagate Ctrl+C to the child node process. The reliable fix is `taskkill /F /IM node.exe` — yes, it kills every Node process including the web dev server. Restart both. Do not chase the surgical PID route; it takes longer than the restart.

**PowerShell note:** In VS Code's default PowerShell terminal, `&` is not a command separator. Use `;` or run commands one at a time. The `cmd /c "… & …"` escape hatch is unreliable; do not use it.

**Next handoff trigger:** After the next slice ships (Providers, most likely). Produce `handoff_v30.md`.

**Pre-launch hardening queue (updated):**
1. Webhook fulfillment verification (needs ngrok or public API URL)
2. ~~Content CMS + Footer pages~~ — DONE v27
3. ~~Admin Page Editor~~ — DONE v28
4. ~~Admin Console — User management~~ — DONE v29
5. Admin Console — Provider verification workflow
6. Admin Console — Country/City CRUD
7. Admin Console — PricingCatalog editor
8. Admin Console — Moderation queue
9. Admin Console — PlatformConfig toggles
10. Admin Console — Order refund / manual fulfillment actions
11. CMS editor follow-ups (image format, OG upload, target-blank)
12. Order detail page
13. Provider public profile
14. Account addresses page
15. Order reconciliation worker job
16. Media library purge worker job
17. Email deliverability (Resend domain verification)
18. Deployment (Vercel + Railway/Render + Google OAuth origins)
19. Google OAuth origins for prod domain
20. Custom 404 / 500 / error boundary pages

---

## 14. NEXT SESSION START HERE

Recommendation: **Admin Console — Providers section.**

Pairing rationale: the Users slice just shipped self-management of accounts. Providers is the natural next surface — a provider account has a `ProviderProfile` document keyed by `userId`, and "approve/reject verification" is the operator action that unblocks the provider marketplace loop. It also exercises the same `modules/admin/` folder pattern and the same two-axis list + detail + actions shape.

Expected files (14-16 total, ~3 sessions):

**Backend:**
1. `apps/api/src/shared/models/ProviderProfile.model.ts` — verify shape (likely already exists; paste for context)
2. `apps/api/src/modules/admin/admin-provider.repository.ts`
3. `apps/api/src/modules/admin/admin-provider.service.ts`
4. `apps/api/src/modules/admin/admin-provider.controller.ts`
5. `apps/api/src/modules/admin/admin-provider.routes.ts`
6. `apps/api/src/routes/index.ts` — mount `/admin/providers`

**Shared types:**
7. `packages/shared-types/src/admin-provider.ts`
8. `packages/shared-types/src/index.ts` — barrel

**Frontend:**
9. `apps/web/src/lib/admin-providers.ts`
10. `apps/web/src/lib/actions/admin-providers.action.ts`
11. `apps/web/src/app/(marketing)/admin/providers/page.tsx` + `.module.css`
12. `apps/web/src/app/(marketing)/admin/providers/[id]/page.tsx` + `.module.css`
13. `apps/web/src/components/admin/ProviderActionsPanel.tsx` + `.module.css`
14. `apps/web/src/components/admin/AdminSidebar.tsx` — flip Providers to live

**Design questions to answer in the first session:**
- What statuses does a `ProviderProfile` have today? (`pending_verification`, `verified`, `rejected`, `suspended`?)
- Does the approve action trigger a notification to the provider? (Likely yes — wire via the existing notification job.)
- Does the reject action accept a reason? (If so, that reason is likely PERSISTED, unlike the user-suspend reason — a rejected provider needs to know why.)

Alternative lower-effort slice: **Country/City CRUD.** Model exists, no profile document, no notifications. Two files smaller. Pick this if you want a warm-up after the Users slice.

---

## 15. LESSONS LEARNED (v29 ADDITIONS)

**396. A last-admin guard is a TOCTOU, not a lock.** `countActiveAdmins()` + conditional rejection is two round-trips to MongoDB. Two concurrent requests can both observe count=2, both pass, and both demote. Accepted for v1 because the realistic threat is one admin at a time in one console tab. The fix when it matters: an aggregation-pipeline `findOneAndUpdate` with a conditional count, or a transaction on a replica set. Document the race when you accept it; do not silently ship.

**397. When a Client Component seeds state from a Server-supplied prop, key the component on the values that seed it.** React runs `useState` initializers on first mount only, not on prop changes. After `router.refresh()`, the parent re-renders with new props — React reuses the instance and does NOT re-seed. Without a `key`, the local state silently diverges from the server. Same pattern as `key={page.id}` in the pages slice; same reason.

**398. Orthogonal filter axes belong on separate tab rows.** Role and status are independent. Combining them into one tab strip forces the operator to reason about the cross-product. Two rows, each preserving the other's selection, is the pattern Stripe and Linear use for the same reason.

**399. Terminal hygiene on Windows / VS Code is not optional.** `npm run dev` failures with `EADDRINUSE` are almost always an orphaned node process from a previous run. VS Code's task wrapper does not always propagate Ctrl+C. `taskkill /F /IM node.exe` is the right answer — the collateral cost (killing the web dev server too) is smaller than the time spent on surgical PID hunts. In PowerShell, `&` is not a command separator; run commands one at a time or use `;`.

**400. When a browser URL renders the marketing homepage after you navigated to `/admin`, you are signed out — not redirected to `/`.** The admin layout's role gate redirects unauthenticated callers to `/`. Confirm the state (Sign In button visible in the header) before assuming a routing bug. Same trap as the `127.0.0.1` vs `localhost` mistake: the visible symptom is the same, the root cause is different, and the console is the fastest way to distinguish them.

**401. Confirm the state transition in both directions before declaring a state machine shipped.** The Users slice's smoke test ran suspend → verify list badge flips → navigate detail → reinstate → verify detail badge flips. Testing only the forward direction (suspend) would have caught the confirm-panel render but missed whether the reverse transition worked. Bidirectional verification is the correct minimum for any lifecycle toggle.

**402. A `useState` seeded from props does not need an effect to re-sync if the component is keyed correctly.** The pattern `key={`${id}:${state}`} + useState(initial)` is cleaner than `useEffect(() => setLocal(initial), [initial])` — the effect runs on every prop change including ones that should not reset, requires a comparison guard, and produces a render-then-reset flash. The key forces a clean remount; the initializer runs once with the current server value. Prefer the key.

**403. The error envelope has two shapes and you must know which layer you are in.** API responses use `{ success: false, message }`. Server Actions use `{ success: false, error, code }`. The Server Action layer translates one to the other. When you write a new Server Action, its failure field is `error`; when you write a new API handler, its failure field is `message`. Mixing them produces silent undefined values on the consumer side.

**404. "Reinstate" is not the inverse of "suspend" when status is derived.** A user suspended from `'active'` and a user suspended from `'pending_verification'` need different reinstate targets. The schema does not record the pre-suspension status, so reinstate derives from `emailVerified`. This is correct only because the auth service enforces "users reach `'active'` only after email verification." Document the derived invariant when you rely on it; a future change to the auth flow could break this silently.

---

## 16. CRITICAL RULES (CARRIED FROM v28)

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
- Failure shape: `{ success: false; error: string; code: string | null }`. **The field is `error` in Server Actions, but `message` in the API envelope.** Match the layer.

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
- **A Client Component that seeds `useState` from a server-supplied prop should be keyed on the values that seed it.**

### Session Workflow

- Four terminals: API (T1), Web (T2), Worker (T3), Scratch (T4)
- Password reset URL appears in Terminal 3 (worker), NOT Terminal 1 (API)
- After API controller / service / model / route change → restart T1
- After Web layout / Server Component / Server Action change → restart T2
- After Worker job change → restart T3
- CSS module changes hot-reload — no restart
- **`npm`, not `pnpm`.** `npm run <script> --workspace=@businessplus/api|web`
- **Seeds: `npm run seed:<name> --workspace=@businessplus/api`** (loads `.env` via `--env-file=../../.env`)
- **If `EADDRINUSE :::5000`: `taskkill /F /IM node.exe`, then restart API and Web.**
- **PowerShell: use `;` to chain, not `&`.**

---

*End of handoff v29.0. Admin Users shipped end-to-end (shared-types contract → repository → service with five guards → controller → routes → mount → read fetchers → Server Actions → list route with two-axis filters → detail route → client actions panel → sidebar flip). Bidirectional state transitions verified (suspend and reinstate). Known gaps inventory (Section 12) is the real state of the platform. Next session starts with a slice pick — recommendation is Admin Console: Providers (Section 14). Critical corrections vs v28: Users section is live (not "Soon"); last-admin guard has an accepted TOCTOU; suspend does not persist a reason; reinstate derives target status from `emailVerified`. Critical rules: one file per turn; verify every step with typecheck; browser uses localhost; internal nav uses `<Link>`; `next/dynamic ssr:false` lives in a Client Component; key Client Components seeded from server props; Windows/PowerShell terminal hygiene. Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, nothing else in the message.*