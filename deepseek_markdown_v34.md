# BusinessPlus — Context Handoff File v30

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 30.0 | Last updated: End of the Admin Providers + Country CRUD + Enable-Picker + Currency-Expansion session.
> Save as `handoff_v30.md` at the repo root. **Delete `handoff_v29.md`** (and any earlier handoff file). This is the ONLY handoff file you need. Nothing in this document refers to another handoff file — everything is inlined.

---

## 1. PROJECT VISION & ARCHITECTURE SUMMARY

BusinessPlus is a geo-targeted, multi-city service-provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle. Three user roles: `'customer'`, `'provider'`, `'admin'`.

---

## 2. TECH STACK & SYSTEM ARCHITECTURE

### Stack

**Frontend (Web):** Next.js 16 (App Router, Turbopack) + TypeScript + Vanilla CSS Modules + `@businessplus/ui-tokens`. React 19. Node v24 for local dev.

**Frontend (Mobile):** React Native + Expo — Phase 15, not started.

**Backend:** Node + Express 4 + TypeScript → Vercel Functions (Hobby, 10s cap). Worker: Node + BullMQ + ioredis (TCP) → Railway/Render.

**Database:** MongoDB + Mongoose 8 (Atlas M0). Cache: Upstash Redis (HTTP) — placeholder, disabled. Queue: Upstash Redis (TCP/ioredis) — live. Media: Cloudinary — LIVE for reads AND writes.

**Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0 (GIS ID-token flow). bcryptjs cost 10.

**Payments:** PayPal REST via raw fetch. `PAYPAL_MODE` sandbox|live.

**Email:** `nodemailer` via SMTP relay (`smtp.resend.com:587`).

**GeoIP:** Vercel native headers. Fallback chain in `apps/web/src/proxy.ts`.

**Markdown rendering:** `react-markdown` + `remark-gfm` (used by CMS catch-all renderer). **Do NOT re-install.**
**Markdown editing:** `@mdxeditor/editor`, wrapped by `components/admin/MarkdownEditor.tsx`, loaded via `next/dynamic` with `ssr: false`. **Do NOT re-install.**

**Package manager:** **npm** (workspaces). NOT pnpm. Workspace scripts: `npm run <script> --workspace=@businessplus/api|web`.

### Folder structure

```
businessplus/
├── package.json / tsconfig.base.json / .env / .env.example
├── handoff_v30.md                                     <- THIS FILE
│
├── packages/
│   ├── shared-types/src/
│   │   ├── admin-country.ts                            v30 NEW
│   │   ├── admin-provider.ts                           v30 NEW
│   │   ├── admin-user.ts                               v29
│   │   ├── currency.ts                                 v30 REVISED (3 → 38 codes)
│   │   ├── geo.ts                                      (public Country/City/GeoContext)
│   │   ├── page.ts                                     v27
│   │   ├── index.ts                                    v30 REVISED (barrel)
│   │   ├── pricing.ts / payment.ts                     v26
│   │   └── ... (auth, cart, catalog, events, matching, media,
│   │            moderation, notification, platform-config,
│   │            provider, queues, quotation, quote-request,
│   │            review, subscription)
│   ├── shared-config/src/
│   │   ├── currency-config.ts                          v30 REVISED (metadata 3 → 38)
│   │   ├── iso-countries.ts                            v30 NEW (249-entry canonical list)
│   │   ├── constants.ts / matching-weights.ts / tier-limits.ts
│   │   ├── platform-modes.ts / pagination.ts / moderation-patterns.ts
│   │   └── index.ts                                    v30 REVISED (+iso-countries)
│   └── ui-tokens/
│
└── apps/
    ├── api/src/
    │   ├── routes/index.ts                             v30 REVISED (+/admin/providers, +/admin/countries)
    │   ├── shared/
    │   │   ├── core/  middleware/  moderation/  queue/
    │   │   ├── models/
    │   │   │   ├── User.model.ts                       v26
    │   │   │   ├── ProviderProfile.model.ts            v30 REVISED (+4 verification fields)
    │   │   │   ├── Country.model.ts                    v27
    │   │   │   ├── City.model.ts                       v27 (RECONSTRUCTED — see model header)
    │   │   │   ├── Page.model.ts                       v27
    │   │   │   └── ...
    │   │   └── types/express.d.ts
    │   ├── modules/
    │   │   ├── admin/
    │   │   │   ├── admin-page.controller.ts / .routes.ts             v27
    │   │   │   ├── admin-user.{repository,service,controller,routes}.ts  v29
    │   │   │   ├── admin-provider.{repository,service,controller,routes}.ts  v30
    │   │   │   ├── admin-country.{repository,service,controller,routes}.ts   v30
    │   │   │   └── matching.admin.*                                  Phase 8.3
    │   │   ├── page/                                                 v27
    │   │   └── ... (auth, cart, catalog, geo, matching, notification,
    │   │            payment, provider, quotation, quote-request,
    │   │            review, subscription, upload)
    │   └── scripts/
    │       ├── seed-admin.ts  seed-pages.ts  seed-pricing.ts  seed-geo.ts
    │       ├── seed-config.ts  seed-catalog.ts
    │       ├── seed-countries.ts                     v30 NEW
    │       └── inspect-* / switch-*
    │
    ├── worker/                                       (unchanged)
    │
    ├── web/src/
    │   ├── proxy.ts
    │   ├── lib/
    │   │   ├── api.ts   auth.ts   session.ts
    │   │   ├── format-time.ts                        v30 NEW (extracted)
    │   │   ├── initials.ts                           v30 NEW (extracted)
    │   │   ├── pages.ts  admin-pages.ts              v27
    │   │   ├── admin-users.ts                        v29
    │   │   ├── admin-providers.ts                    v30
    │   │   ├── admin-countries.ts                    v30
    │   │   ├── geo.ts                                (existing; public picker)
    │   │   ├── actions/
    │   │   │   ├── auth.action.ts
    │   │   │   ├── admin-pages.action.ts             v28
    │   │   │   ├── admin-users.action.ts             v29
    │   │   │   ├── admin-providers.action.ts         v30
    │   │   │   └── admin-countries.action.ts         v30
    │   │   └── ...
    │   ├── app/(marketing)/
    │   │   ├── (standard)/
    │   │   └── admin/
    │   │       ├── layout.tsx                        (3-gate role check)
    │   │       ├── page.tsx / page.module.css
    │   │       ├── pages/                            v27-v28
    │   │       ├── users/                            v29
    │   │       ├── providers/                        v30
    │   │       │   ├── page.tsx / page.module.css
    │   │       │   └── [id]/page.tsx / page.module.css
    │   │       └── countries/                        v30
    │   │           ├── page.tsx / page.module.css
    │   │           ├── new/
    │   │           │   └── page.tsx / page.module.css   (picker, not form)
    │   │           └── [id]/
    │   │               └── page.tsx / page.module.css   (edit)
    │   └── components/
    │       ├── admin/
    │       │   ├── AdminShell.tsx                    v27
    │       │   ├── AdminSidebar.tsx                  v30 REVISED
    │       │   ├── PageForm.tsx / .module.css        v28
    │       │   ├── MarkdownEditor.tsx / .module.css  v28
    │       │   ├── UserActionsPanel.tsx / .module.css    v29
    │       │   ├── ProviderActionsPanel.tsx / .module.css  v30
    │       │   ├── CountryForm.tsx / .module.css     v30 (edit-only)
    │       │   └── CountryPicker.tsx / .module.css   v30
    │       ├── brand/  marketing/  shared/
    │
    └── mobile/                                       skeleton - Phase 15
```

**Key conventions:**
- Route groups `(marketing)` do not appear in URLs.
- Feature modules live under `modules/<feature>/` with `{repository,service,controller,routes}.ts`.
- Admin-namespaced features live under `modules/admin/` with `admin-<feature>.*` naming (prefix form — NOT the `.admin.` infix used by `matching.admin.*`).
- Wire types live in `packages/shared-types/src/<feature>.ts`, re-exported by the barrel.
- Runtime config data lives in `packages/shared-config/src/<name>.ts`, re-exported by the barrel.

---

## 3. CURRENT PROGRESS & BUILT FEATURES

### 3.1 Admin Console status

**LIVE:**
| Section | Routes |
|---|---|
| Dashboard | `/admin` |
| Pages | `/admin/pages`, `/admin/pages/new`, `/admin/pages/[id]` |
| Users | `/admin/users`, `/admin/users/[id]` |
| Providers | `/admin/providers`, `/admin/providers/[id]` |
| Countries | `/admin/countries`, `/admin/countries/new` (picker), `/admin/countries/[id]` (edit) |

**SOON (grey chip in sidebar):** Media, Cities, Pricing, Moderation, Platform config.

### 3.2 Marketplace loop

- Customer: browse → cart → submit quote request → dashboard → jobs → quotations → reviews → notifications → account profile → media library.
- Provider: dashboard → leads → lead detail → quotations → reviews → credits → subscription → notifications → profile editor → checkout return/cancel.
- Matching engine assigns providers to items; provider submits quotation; customer accepts → completes → reviews.
- Full review system end-to-end.
- Notification system live (in-app + email).

### 3.3 Cumulative phase completion

- Phases 0–13b (API + worker).
- Phase 14 (customer Web).
- Provider Web surface.
- Full review system end-to-end.
- Notification system.
- Cloudinary reads + writes.
- Slice C — Media Library / Asset Registry (v25).
- Payment Capture UI (v26).
- Per-Country Pricing Architecture (v26).
- Order pricingCatalogVersion snapshot (v26).
- Provider footer restoration (v26).
- Checkout return/cancel route move (v26).
- PayPal sandbox outbound flow verified (v26).
- Content CMS — backend, public read, admin CRUD (v27).
- CMS catch-all frontend renderer with `react-markdown` (v27).
- Admin Shell (v27).
- 10 footer pages seeded and published (v27).
- Admin Page Editor + Markdown editor (v28).
- Admin post-login redirect to `/admin` (v28).
- `<a>` → `<Link>` on admin pages list (v28).
- Admin Users — list, detail, suspend, reinstate, change role (v29).
- Admin Providers — list, detail, verify, reject (v30).
- Admin Country CRUD — list, detail, edit (v30).
- Admin Enable-Picker — canonical-ISO country activation (v30).
- Currency expansion 3 → 38 codes (v30).
- ISO 3166-1 reference list + seed script (v30).
- `<a>` → `<Link>` fix across entire AdminSidebar (v30).
- Time + initials helper extraction (v30).
- Currency immutability server guard (v30).

### 3.4 Not started

- Admin Console — Cities CRUD (next slice).
- Admin Console — Pricing Catalog editor.
- Admin Console — Moderation queue.
- Admin Console — Platform Config editor.
- Admin Console — Media section.
- Content/Page CMS — page history / revisions, image format sub-toolbar, link target-blank, OG image upload.
- `<AdminPageHeader>` extraction.
- Order detail page (`/account/orders/[id]`).
- Provider public profile (`/providers/[id]`).
- Account addresses page (`/account/addresses`).
- Webhook fulfillment verification (needs ngrok or public deploy).
- PayPal plan provisioning for NPR/USD.
- Order reconciliation sweep (worker job).
- Media library purge sweep (worker job).
- Legacy Cloudinary assets backfill.
- Phase 8.5 Worker extraction.
- Phase 15 Mobile.
- Matching-engine verification gate (one-line filter change).

### 3.5 Full API endpoint inventory (all `/api/v1`)

**Auth**
- `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`
- `POST /auth/google`, `GET /auth/me`
- `POST /auth/forgot-password`, `POST /auth/reset-password`

**Geo & Address**
- `GET /geo/countries`, `GET /geo/cities?countryCode=X`
- `GET|POST|PATCH|DELETE /addresses/*`

**Catalog**
- `GET /catalog/*` (categories, services, banners)

**Cart**
- `GET|POST|PATCH|DELETE /cart/*`

**Quote Requests**
- `POST|GET /quote-requests/*`

**Provider (all behind `authenticate + authorize('provider')`)**
- `GET|PATCH /provider/profile`
- `GET|POST /provider/leads/*`
- `POST|GET /provider/quotations/*`

**Admin Matching** (behind admin)
- `POST /admin/matching/rerun`

**Content CMS — Public**
- `GET /pages/:slug`

**Content CMS — Admin** (behind admin)
- `GET /admin/pages`
- `GET /admin/pages/:id`
- `POST /admin/pages`
- `PATCH /admin/pages/:id`
- `POST /admin/pages/:id/publish`
- `POST /admin/pages/:id/unpublish`
- `POST /admin/pages/:id/rename`
- `DELETE /admin/pages/:id`

**Admin Users** (behind admin)
- `GET /admin/users` (query: `?page`, `?pageSize`, `?role=customer|provider|admin`, `?status=pending_verification|active|suspended|deleted`)
- `GET /admin/users/:id`
- `POST /admin/users/:id/suspend`
- `POST /admin/users/:id/reinstate`
- `PATCH /admin/users/:id/role`

**Admin Providers** (behind admin)
- `GET /admin/providers` (query: `?page`, `?pageSize`, `?verificationStatus=pending|verified|rejected`, `?status=active|paused|suspended`)
- `GET /admin/providers/:id`
- `POST /admin/providers/:id/verify`
- `POST /admin/providers/:id/reject` (body `{ reason: string }`)

**Admin Countries** (behind admin)
- `GET /admin/countries` (query: `?page`, `?pageSize`, `?isActive=true|false`; sorted `isActive desc, name asc`)
- `POST /admin/countries` (manual create — kept for future use)
- `GET /admin/countries/picker` (enable-picker catalog; returns `{ entries: AdminCountryPickerEntry[] }`)
- `POST /admin/countries/enable` (unified create-or-activate; body `{ code: string }`)
- `GET /admin/countries/:id`
- `PATCH /admin/countries/:id`
- **NO DELETE.** Deactivation is terminal.

**Customer Quotations**
- `GET /quotations/*`, `POST /quotations/*`
- Nested: `GET /quote-requests/:qrId/items/:itemId/quotations`

**Payments** (mixed auth — some authenticated, webhook + return/cancel public)
- Checkout initiation (auth + provider-only)
- Order reads (auth)
- Webhook receiver (public — PayPal signature verified in service)
- Return/cancel redirects (public)

**Reviews** (mixed auth)
- `GET /reviews/` (public, provider-scoped)
- `POST /reviews/`, `GET /reviews/me`, `PATCH /reviews/:id`, `DELETE /reviews/:id` (customer-only)
- `POST /reviews/:id/reply` (provider-only)
- `POST /reviews/:id/flag` (provider-or-admin)
- `GET /reviews/:id` (any-auth)

**Uploads** (any authenticated role)
- `POST /uploads/sign`

**Notifications** (any authenticated role)
- `GET /notifications/`
- `GET /notifications/unread-count`
- `POST /notifications/mark-read`
- `GET|PATCH /notifications/preferences`

### 3.6 MongoDB collections (models)

- `users` — identity (email, googleId, role, status, emailVerified, avatarUrl, lastLoginAt)
- `provider_profiles` — 1:1 with a `provider` User; services, geo location, rating, tier, availability status, **plus 4 verification fields added v30**
- `countries` — canonical country rows; `code`/`slug` unique; `isActive`
- `cities` — 1:1 with a Country via `countryId`; center (2dsphere), `serviceRadiusKm`, timezone, `isActive`
- `pages` — Content CMS
- `subscriptions`, `credit_wallets`, `credit_ledger`, `orders`, `order_items`, `payment_transactions`, `refunds`, `reviews`, `notifications`, `media_assets`, `banners`, `categories`, `services`, `quote_requests`, `quote_request_items`, `carts`, `cart_items`, `addresses`, `platform_config` — all unchanged from prior sessions.

---

## 4. CURRENT STATE & ACTIVE TASKS

### 4.1 Where we left off

**Last file worked on:** `apps/api/src/modules/admin/admin-country.service.ts` — added the `COUNTRY_CURRENCY_IMMUTABLE` guard to `updateCountry`. Mirrors the existing `COUNTRY_CODE_IMMUTABLE` guard.

**Last command run:** `npm run typecheck --workspace=@businessplus/api` — PASS. The service file is on disk and typechecks clean. **It has NOT been committed yet.**

**Last verified end-to-end:** The German edit page in the browser. Currency shows `EUR` (read-only), no validation banner, "Save changes" is enabled and works as a no-op. The Aland Islands bug (AED shown instead of EUR) is fixed.

### 4.2 Open items

**Uncommitted at handoff time:** the currency immutability service guard.

**Not yet exercised after this session's changes:**
- Full picker flow: enable → country appears in top group → gone from picker (only the create-half was tested).
- Public geo picker (`lib/geo.ts` `fetchAllCitiesGrouped`) after a country is enabled — the `revalidateTag('geo', 'default')` invalidation is documented but not smoke-tested against a browser.
- Sidebar `<Link>` behavior on production build (dev verified).
- Case B of `enableCountry`: activating a country that IS in the DB but inactive (only Case A — "not in DB, create" — was tested).

**No known bugs, no temporary hardcoded data, no failing tests.** All commits in this session typecheck clean.

### 4.3 Backfills possibly not yet run

Legacy provider profiles created before this session's model change lack `verificationStatus`. Run if not yet done:

```js
db.provider_profiles.updateMany(
  { verificationStatus: { $exists: false } },
  {
    $set: {
      verificationStatus: 'pending',
      verificationRejectedReason: null,
      verifiedAt: null,
      verifiedByUserId: null
    }
  }
)
```

### 4.4 Known gaps and accepted debt

**Structural**
- Two `ProviderStatus` unions (`shared-types/src/provider.ts` and `shared-types/src/admin-provider.ts`) — not structurally linked. Fix: import from `./provider`, delete local.
- `admin-provider.controller.ts` re-declares `PROVIDER_VERIFICATION_STATUSES` and `PROVIDER_STATUSES` locally instead of importing from `@businessplus/shared-config`. Same bug class as the currency enum fix this session — worth closing.
- `admin-country.service.ts` exports `listCountryCodes` (deprecated) — no consumers; safe to delete.
- `admin-user.controller.ts` `changeRoleBodySchema` uses `as unknown as [UserRole, ...UserRole[]]` double-cast (same pattern used correctly in the country controller).
- `UserActionsPanel.tsx` file header says the key is `user.id + user.role`; actual key is `` `${user.id}:${user.role}` ``.
- `AdminSidebar.tsx` — "WHY THE DEFAULT VALUE FOR `collapsed` IS `false`" header still describes a v27 transition shim.
- `AdminShell.module.css` — unused `.brandName` class.
- `/admin/countries/new/page.module.css` and `CountryForm.module.css` — possibly orphan CSS classes after the picker rewrite. Grep before deleting.

**Feature gaps (accepted, tracked)**
- Matching-engine verification gate not wired (only `verificationStatus: 'verified'` providers should receive leads — not yet enforced).
- Provider verify/reject does NOT fire a notification (no job exists in `queues.ts`).
- Last-admin guard on user suspend/demote is a TOCTOU, not a transaction — recoverable via `seed:admin`.
- Suspend does not persist a reason (no schema field).
- Reinstate derives target status from `emailVerified` — relies on the auth-flow invariant that `'active'` only follows email verification.

**Non-admin gaps**
- Order detail page missing.
- Provider public profile route missing.
- Account addresses page missing.
- PayPal plan provisioning for NPR/USD not started.
- Webhook fulfillment verification needs ngrok or public deploy.

---

## 5. NEXT IMMEDIATE STEPS

Numbered in execution order. Do these in order.

1. **Commit the currency immutability guard.** The service file is on disk, typechecks clean, not committed. Run:
   ```powershell
   git add .
   git commit -m "Admin countries: currency immutability guard on update"
   ```

2. **Restart Terminal 1 (API)** — the service file changed:
   ```powershell
   taskkill /F /IM node.exe
   ```
   Then in T1: `npm run dev --workspace=@businessplus/api`

3. **Smoke-test the currency guard end-to-end.** Get a real admin token, pick any country with `currency !== 'AED'` (Germany `DE` works), and issue:
   ```powershell
   curl.exe -s -X PATCH http://127.0.0.1:5000/api/v1/admin/countries/<countryId> -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" -d "{\"currency\":\"USD\"}"
   ```
   Expected: `{"success":false,"data":null,"message":"Country currency cannot be changed after creation. Current currency is 'EUR'; received 'USD'."}` or similar. The key assertion is that the server refuses the write.

4. **Smoke-test Case B of `enableCountry`** — activate a country that IS in the DB but inactive:
   - Navigate to `/admin/countries?isActive=false` in the browser.
   - Click any inactive country (there are ~105).
   - Toggle "Active" on → Save changes.
   - Verify it moves to the top of `/admin/countries`.

5. **Smoke-test the public geo picker** after enabling a country that has zero cities. Confirm the picker correctly shows only countries with cities (this should already be true, but not verified in a browser this session).

6. **Decide the next slice.** Two realistic options:
   - **City CRUD** — the natural next feature. See Section 8 below for the plan.
   - **Cleanup pass** — retire the tracked debt in Section 4.4.

7. **Write handoff v31** after the next slice ships.

---

## 6. CODEBASE RULES & STANDARDS

### 6.1 AI execution rules

- **ONE FILE PER TURN.** Exception: coupled files (flag them explicitly — e.g. `X.tsx` + `X.module.css`).
- **FULL-FILE OUTPUTS ONLY.** No snippets, no partial edits. The user pastes the whole file.
- **FOLDER / FILE / FULL PATH header** on every delivery — NEW or EXISTING prefix. Windows absolute path plus repo-relative.
- **VERIFY EVERY STEP** with typecheck.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files you haven't seen.
- **DECLARE COMMIT UNITS.** Multi-file changes ship as ONE commit at the end. **Do NOT commit between coupled files.** Typecheck failure is expected in the middle of a coupled unit.
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Single fenced markdown block, 4-backtick outer fence, fence closed, nothing else in the message.
- **No essays.** Short design notes only.

### 6.2 TypeScript

- `strict: true`, all flags. `noUnusedLocals` and `noUnusedParameters` on.
- Underscore prefix honored ONLY on parameters.
- String literal unions over `enum`.
- `import type` for type-only imports.
- `readonly` on every field.

### 6.3 JSDoc / comments

- Never write `*/` inside a `/* ... */` comment.
- Never use non-ASCII box-drawing or punctuation in file headers. Use `--` instead of em-dash.
- File headers explain **why**, not what. The code says what.
- Documented accepted deviations (e.g. TOCTOU races) belong in the file that owns the decision.

### 6.4 CSS Modules

- `styles.X` resolves to `string | undefined` under `noUncheckedIndexedAccess`. JSX accepts this.
- Every class referenced in TSX must exist in companion `.module.css`.
- **Removing a CSS class requires grepping the TSX first.**
- Literal hex values, not design tokens. Palette documented in `PageForm.module.css`.

### 6.5 Server Actions

- ONLY async functions may be exported.
- Cookie writes via `cookies()` — Server Actions and Route Handlers only.
- `revalidatePath('/', 'layout')` on every success. Country/geo actions ALSO call `revalidateTag('geo', 'default')` (Next.js 16 signature requires the second argument).
- Failure shape: `{ success: false; error: string; code: string | null }`. Field is **`error`**.

### 6.6 Architecture

- Source-first monorepo. Money always integer minor units + ISO code.
- Cross-cutting middleware mounted ONCE at `/api/v1` — `optionalAuthenticate` then `geoContext`.
- **Static paths BEFORE param paths.** Express matches in registration order.
- `Router({ mergeParams: true })` for nested sub-routers reading parent params.
- Ownership violations yield 404, not 403.
- **Never declare a local interface to shape an API response.** Everything in `@businessplus/shared-types`.
- Mongoose `autoIndex: false` in production; indexes built by seed scripts.

### 6.7 Response envelopes

**API:** `{ success, data, message }`. Field is **`message`**. Never `error`. `sendSuccess`/`sendCreated`/`sendEmpty`/`sendPaginated`. **204 No Content is NOT used.** Handlers behind `authenticate` open with `const user = requireAuth(req);`.

**Server Actions:** `{ success, error, code }`. Field is **`error`**. Server Action layer translates the API's `message` into its `error`.

### 6.8 Web-specific

- Route groups `(name)` do not appear in URLs.
- **Recalculate relative import depth on every file move.**
- Server Component default; Client Component opt-in with `'use client'`.
- Always declare `border` explicitly on `<button>` elements.
- `<body suppressHydrationWarning>` on the root layout.
- Do NOT use `redirect()` from a Server Action if the caller wraps in try/catch.
- Layouts that read per-request state need `export const dynamic = 'force-dynamic'`.
- No `React.cache()` on user-scoped data.
- `useState<boolean>` for pending flags, not `useTransition`.
- Native `<select>` dropdown positioning is browser-controlled.
- **Browser URL: `localhost:3000`, NOT `127.0.0.1:3000`** (Next.js 16 blocks cross-origin dev resources).
- **API URL in browser: `127.0.0.1:5000`** (IPv4-only binding; Windows resolves `localhost` to IPv6 first).
- **Internal navigation uses `<Link>`, not `<a href>`.** `<a>` is reserved for external, `target="_blank"`, `download`, `mailto:`, `tel:`.
- `next/dynamic` with `ssr: false` belongs in a Client Component, not a Server Component.
- **A Client Component that seeds `useState` from a server-supplied prop should be keyed on the values that seed it.**

### 6.9 Session workflow

- Four terminals: API (T1), Web (T2), Worker (T3), Scratch (T4).
- Password reset URL appears in **T3 (worker)**, not T1.
- After API controller/service/model/route change → restart T1.
- After Web layout/Server Component/Server Action change → restart T2.
- New route folders require a restart.
- CSS module changes hot-reload — no restart.
- **npm, not pnpm.** `npm run <script> --workspace=@businessplus/api|web`.
- **Seeds:** `npm run seed:<name> --workspace=@businessplus/api` OR `npx tsx --env-file=.env apps/api/src/scripts/<name>.ts`.
- **If `EADDRINUSE :::5000`: `taskkill /F /IM node.exe`, then restart API and Web.**
- **PowerShell: use `;` to chain, not `&`.** Quote paths containing `(marketing)` — parens break unquoted paths. Prefer `git add .`.

---

## 7. REFERENCE: WIRE CONTRACTS (ALL DTOs)

**Envelope:** `{ success: true, data: T, message: string }` on success; `{ success: false, data: null, message: string }` on failure.

### Auth / User

```ts
type UserRole = 'customer' | 'provider' | 'admin';
type UserStatus = 'pending_verification' | 'active' | 'suspended' | 'deleted';
type OAuthProvider = 'google';
```

### Currency

```ts
type CurrencyCode =
  | 'AED' | 'SAR' | 'QAR' | 'KWD' | 'BHD' | 'OMR'          // Gulf/MENA
  | 'NPR' | 'INR' | 'PKR' | 'BDT' | 'LKR'                  // South Asia
  | 'USD' | 'GBP' | 'EUR' | 'CAD' | 'AUD' | 'NZD' | 'CHF'  // Anglosphere + W. Europe
  | 'SEK' | 'NOK' | 'DKK'                                  // N. Europe
  | 'JPY' | 'KRW' | 'CNY' | 'HKD' | 'TWD' | 'SGD'          // E. Asia
  | 'MYR' | 'THB' | 'IDR' | 'PHP' | 'VND'                  // SE Asia
  | 'ZAR' | 'NGN' | 'KES'                                  // Africa
  | 'MXN' | 'BRL'                                          // LatAm
  | 'TRY';                                                 // Other

interface Money {
  readonly amountMinor: number;
  readonly currency: CurrencyCode;
}

interface CurrencyMetadata {
  readonly code: CurrencyCode;
  readonly decimals: number;      // 0, 2, or 3
  readonly symbol: string;
  readonly symbolPosition: 'before' | 'after';
}
```

`CURRENCY_METADATA` in `shared-config` is `satisfies Record<CurrencyCode, CurrencyMetadata>` — adding a union member without an entry fails compilation.

### Geo (public)

```ts
type GeoPoint = readonly [longitude: number, latitude: number];

interface Country {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly currency: CurrencyCode;
  readonly slug: string;
  readonly isActive: boolean;
}

interface City {
  readonly id: string;
  readonly countryId: string;
  readonly name: string;
  readonly slug: string;
  readonly center: GeoPoint;
  readonly serviceRadiusKm: number;
  readonly timezone: string;
  readonly isActive: boolean;
}

interface GeoContext {
  readonly city: City;
  readonly country: Country;
  readonly source: GeoResolutionSource;
  readonly isFallback: boolean;
  readonly resolvedFromIp: string | null;
}

type GeoResolutionSource =
  | 'query_param' | 'header' | 'user_default'
  | 'ip_city' | 'ip_country' | 'platform_default';
```

### Admin — Users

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

**Error codes:** `USER_NOT_FOUND` (404), `USER_DELETED` (400), `ALREADY_SUSPENDED` (400), `NOT_SUSPENDED` (400), `ROLE_UNCHANGED` (400), `CANNOT_SUSPEND_SELF` (400), `CANNOT_CHANGE_OWN_ROLE` (400), `LAST_ADMIN` (400).

### Admin — Providers

```ts
type ProviderVerificationStatus = 'pending' | 'verified' | 'rejected';
type ProviderStatus = 'active' | 'paused' | 'suspended';
type SubscriptionTier = 'inactive' | 'limited' | 'full';

interface ProviderLocation {
  readonly type: 'Point';
  readonly coordinates: readonly [number, number];
}

interface AdminProviderSummary {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  readonly avatarUrl: string | null;
  readonly cityId: string;
  readonly cityName: string;
  readonly verificationStatus: ProviderVerificationStatus;
  readonly status: ProviderStatus;
  readonly tier: SubscriptionTier;
  readonly rating: number;
  readonly ratingCount: number;
  readonly completedJobs: number;
  readonly servicesCount: number;
  readonly lastLeadAt: string | null;
  readonly createdAt: string;
}

type AdminProviderView = AdminProviderSummary & {
  readonly services: readonly string[];
  readonly location: ProviderLocation;
  readonly serviceRadiusKm: number | null;
  readonly verificationRejectedReason: string | null;
  readonly verifiedAt: string | null;
  readonly verifiedByUserId: string | null;
  readonly verifiedByName: string | null;
  readonly updatedAt: string;
};

interface RejectVerificationInput {
  readonly reason: string;    // 5-500 chars, persisted
}
```

**Error codes:** `PROVIDER_NOT_FOUND` (404), `CANNOT_ACT_ON_SELF` (400), `ALREADY_VERIFIED` (400), `ALREADY_REJECTED` (400).

### Admin — Countries

```ts
type AdminCountryView = Country & {
  readonly createdAt: string;
  readonly updatedAt: string;
};

interface AdminCountryPickerEntry {
  readonly code: string;
  readonly name: string;
  readonly currency: string;         // raw ISO 4217 — may not be in CurrencyCode union
  readonly currencySupported: boolean;
}

interface CreateCountryInput {
  readonly code: string;
  readonly name: string;
  readonly currency: CurrencyCode;
  readonly slug: string;
}

interface UpdateCountryInput {
  readonly code?: string;
  readonly name?: string;
  readonly currency?: CurrencyCode;
  readonly slug?: string;
  readonly isActive?: boolean;
}

interface EnableCountryInput {
  readonly code: string;
}
```

**Error codes:** `COUNTRY_NOT_FOUND` (404), `COUNTRY_CODE_IMMUTABLE` (400), `COUNTRY_CURRENCY_IMMUTABLE` (400), `COUNTRY_CODE_CONFLICT` (409), `COUNTRY_SLUG_CONFLICT` (409), `COUNTRY_NOT_IN_ISO_LIST` (400), `COUNTRY_CURRENCY_UNSUPPORTED` (400), `COUNTRY_ALREADY_ACTIVE` (400).

### Admin — Pages

Unchanged from v27. See `admin-page.controller.ts` for the current DTOs.

### Pricing, Tax, CreditPackOption, SubscriptionTierPricing, Order, Payment

Unchanged from v26. See `packages/shared-types/src/pricing.ts` and `payment.ts`.

---

## 8. REFERENCE: THE PUBLIC GEO PICKER — COUNTRIES vs. CITIES

**Read this before touching any geo-related code.**

The public-facing geo picker (Change City dropdown in the marketing header) shows **cities**, not countries. Cities are the market boundary. Everything downstream — matching, pricing, geo-context resolution, service listings — keys on `cityId`.

**Resolution chain:**

1. `lib/geo.ts` → `fetchAllCitiesGrouped()`
2. Calls `GET /geo/countries` → returns countries where `isActive: true`
3. For each active country, calls `GET /geo/cities?countryCode=X` → returns cities where `isActive: true`
4. Composes `[{ country, cities }, ...]`
5. Countries with zero active cities contribute an empty array and are invisible to end users

**Consequence of current DB state:**

- 6 countries active: AE, US, NP, DE, AU, AX
- 4 cities in DB: Dubai, Abu Dhabi, Kathmandu, NYC
- Public picker shows: **4 cities** (grouped under AE, AE, NP, US)
- Germany, Australia, Aland Islands have zero cities → invisible

**This is correct behavior.** Enabling a country is a prerequisite for its cities to appear, not a sufficient condition.

**Locked design choice:** Do NOT surface countries in the picker as placeholders ("Germany — coming soon"). Every mature marketplace avoids this — it adds noise and implies a market exists before it does.

**Cascade behavior:** Deactivating a country removes its cities from the public picker (read-layer cascade in `fetchAllCitiesGrouped`), even though City documents are untouched. Reactivating restores them.

**What the City CRUD slice changes:** Once an admin can create cities under a country, those cities appear in the picker. Enabling Germany becomes meaningful when Munich and Berlin exist.

---

## 9. REFERENCE: SEED DATA & CREDENTIALS

**Admin account:** `admin@businessplus.local` / value of `SEED_ADMIN_PASSWORD` in `.env`.

**Provider accounts:** `provider1@test.local`..`provider6@test.local`, `raiteju3@gmail.com`, `nishagr228@gmail.com`.

**Customer account:** `customer@test.local`.

**Content CMS pages (v27, all published):** 10 pages under `/legal/*`, `/about`, `/faq`, `/help`, `/contact`, `/advertise`, `/join-us`, `/member-benefits`.

**Cities seeded (4):** Dubai (AE), Abu Dhabi (AE), Kathmandu (NP), New York City (US).

**Countries seeded (108 rows, 6 active now):**

After running `seed-countries.ts`:
- 3 preserved: AE, US, NP (already in DB from `seed-geo.ts`)
- 105 inserted inactive (currency-supported ISO entries)
- 141 skipped (currencies not yet supported)

Active after this session's testing: AE, US, NP, DE, AU, AX.

**Supported currencies (38):** AED, SAR, QAR, KWD, BHD, OMR, NPR, INR, PKR, BDT, LKR, USD, GBP, EUR, CAD, AUD, NZD, CHF, SEK, NOK, DKK, JPY, KRW, CNY, HKD, TWD, SGD, MYR, THB, IDR, PHP, VND, ZAR, NGN, KES, MXN, BRL, TRY.

**`seed:countries` npm script:** does NOT exist in `apps/api/package.json` yet. Run manually:
```
npx tsx --env-file=.env apps/api/src/scripts/seed-countries.ts
```

---

## 10. REFERENCE: ENVIRONMENT VARIABLES

**At repo root** (`.env`). Loaded via `--env-file=../../.env` from API scripts.

```
MONGODB_URI=
MONGODB_DB_NAME=businessplus
PORT=5000
NODE_ENV=development

JWT_ACCESS_SECRET=
JWT_REFRESH_SECRET=
JWT_ACCESS_TTL=15m
JWT_REFRESH_TTL=30d

GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=http://localhost:3000/auth/google/callback

CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=

UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=

WORKER_REDIS_URL=rediss://...

SMTP_HOST=smtp.resend.com
SMTP_PORT=587
SMTP_USER=resend
SMTP_PASSWORD=
EMAIL_FROM=noreply@businessplus.local

PAYPAL_MODE=sandbox
PAYPAL_CLIENT_ID=
PAYPAL_CLIENT_SECRET=

WEB_BASE_URL=http://localhost:3000

SEED_ADMIN_EMAIL=admin@businessplus.local
SEED_ADMIN_PASSWORD=<your password>
SEED_ADMIN_NAME=Platform Admin
```

---

## 11. REFERENCE: LESSONS LEARNED (ALL SESSIONS, v29 + v30)

**396. A last-admin guard is a TOCTOU, not a lock.** `countActiveAdmins()` + conditional rejection is two round-trips to MongoDB. Two concurrent requests can both observe count=2, both pass, and both demote. Accepted for v1 because the realistic threat is one admin at a time in one console tab. Document the race when you accept it; do not silently ship.

**397. When a Client Component seeds state from a Server-supplied prop, key the component on the values that seed it.** React runs `useState` initializers on first mount only. After `router.refresh()`, React reuses the instance and does NOT re-seed. Without a `key`, the local state silently diverges from the server.

**398. Orthogonal filter axes belong on separate tab rows.** Two rows, each preserving the other's selection. Combining forces the operator to reason about the cross-product.

**399. Terminal hygiene on Windows / VS Code is not optional.** `npm run dev` failures with `EADDRINUSE` are almost always an orphaned node process. `taskkill /F /IM node.exe` is the right answer. In PowerShell, `&` is not a command separator.

**400. When a browser URL renders the marketing homepage after you navigated to `/admin`, you are signed out — not redirected to `/`.** The admin layout's role gate redirects unauthenticated callers to `/`.

**401. Confirm the state transition in both directions before declaring a state machine shipped.** Testing only the forward direction misses whether the reverse transition works.

**402. A `useState` seeded from props does not need an effect to re-sync if the component is keyed correctly.** `key={id:state}` + `useState(initial)` is cleaner than `useEffect(() => setLocal(initial), [initial])`.

**403. The error envelope has two shapes and you must know which layer you are in.** API uses `message`. Server Actions use `error`.

**404. "Reinstate" is not the inverse of "suspend" when status is derived.** Reinstate derives from `emailVerified`. Document the derived invariant when you rely on it.

**405. Widening a union is a grep operation, not an edit.** When `CurrencyCode` grew from 3 to 38 codes, I updated the union and the metadata but missed two consumers that hardcoded the old three: the API's Zod enum and the frontend dropdown. Result: `enableCountry` created rows the edit form couldn't display. The next time you widen a union, grep for every literal mention of the old members first.

**406. Estimate errors are directional signals, not noise.** I predicted `inserted: 38` countries; actual was `105`. The bug wasn't in the seed code — it was in my mental model of how many countries share each currency.

**407. A UI guard is not a server guard.** The currency read-only fix in `CountryForm.tsx` closed the UI path but left the API open. Fixing both layers required two files. Always close both.

**408. Distinguish "one file per turn" from "one commit per file".** The first is a chat-delivery rule. The second produces noisy git history where intermediate commits don't typecheck. The correct commit unit is the smallest shippable increment — often 2–5 files. Declare the commit unit upfront.

**409. Courier design decisions as "we will NOT do X" as often as "we will do Y".** The "public picker shows cities, not countries" decision is the most consequential locked decision of the session. Writing down the negative prevents a future session from "helpfully" adding placeholders.

**410. When the `(marketing)` folder path is in a git command, quote it.** PowerShell parses the parens as a subexpression. `git add .` sidesteps the issue.

**411. The picker's two cases must both be tested before shipping.** The unified "enable" action branches on `findCountryByCode(code)`. A regression that only tested the "create new" path would not have caught the currency mismatch in the "activate existing" path.

**412. Country reference data has more downstream consumers than you think.** `ISO_COUNTRIES` was added expecting two consumers: the seed script and the picker. Between the first commit and the fix, four more consumers turned up (currency enum, currency metadata, dropdown options, validation schemas).

**413. Handoff files must be lossless.** A handoff that is a delta from a prior handoff is broken by definition, because the prior is deleted. Every section a fresh session needs must be INLINE — no "unchanged from prior" references.

**414. Smoke-test the second branch before declaring a slice done.** Aland Islands was the first country enabled this session (Case A: not in DB). The Germany follow-up validated Case A again. Case B (country in DB, inactive → activate) was never exercised.

---

## 12. REFERENCE: NEXT SESSION — CITY CRUD SLICE (PLAN)

**Recommendation: City CRUD.** Last piece needed to make the geo hierarchy functionally complete.

### Scope — ~15 files

**Backend (7):**
1. `packages/shared-types/src/admin-city.ts`
2. `packages/shared-types/src/index.ts` — barrel
3. `apps/api/src/modules/admin/admin-city.repository.ts`
4. `apps/api/src/modules/admin/admin-city.service.ts`
5. `apps/api/src/modules/admin/admin-city.controller.ts`
6. `apps/api/src/modules/admin/admin-city.routes.ts`
7. `apps/api/src/routes/index.ts` — mount `/admin/cities`

**Frontend (8):**
8. `apps/web/src/lib/admin-cities.ts`
9. `apps/web/src/lib/actions/admin-cities.action.ts`
10. `apps/web/.../admin/cities/page.tsx` + `.module.css`
11. `apps/web/.../admin/cities/new/page.tsx` + `.module.css`
12. `apps/web/.../admin/cities/[id]/page.tsx` + `.module.css`
13. `apps/web/src/components/admin/CityForm.tsx` + `.module.css`
14. `apps/web/src/components/admin/AdminSidebar.tsx` — flip Cities to live

### Design questions to answer first

**Q1 — Seed data for cities.** Recommendation: manual entry for launch, plus a small seed of major cities for currently-active countries. Do NOT auto-seed cities for every country.

**Q2 — City fields.** `City` requires: `name`, `slug`, `center` (GeoJSON Point), `serviceRadiusKm`, `timezone`, `isActive`, `countryId`. Recommendation: integrate a free geocoding service (Nominatim via server-side call) for `center`, and auto-suggest `timezone` from the parent country.

**Q3 — Country picker.** Native `<select>` populated from `/admin/countries?isActive=true`. Only active countries are valid parents.

**Q4 — Slug uniqueness.** `City.slug` is unique per country (`{ countryId: 1, slug: 1 }`), not globally.

**Q5 — `countryId` immutability.** A city cannot change its parent country after creation. Enforce with `CITY_COUNTRY_IMMUTABLE` guard.

### Cross-link owed

The country detail page should link to `/admin/cities?countryId=X` filtered to that country's cities. Add it as part of the City slice.

### What NOT to do

- Do NOT auto-seed cities without asking.
- Do NOT add a "delete city" endpoint. Deactivate only.
- Do NOT change the public picker's behavior.
- Do NOT make `currency` a field on City. Currency lives on Country.

---

*End of handoff v30.0 (lossless). This session shipped: Admin Providers slice, sidebar `<a>` → `<Link>` fix, time/initials helper extraction, currency expansion 3 → 38 codes, ISO 249-country reference list, `seed-countries.ts` script, Country CRUD slice, enable-picker backend + frontend, currency read-only UI + immutability service guard. Roughly 55 file writes across 8 distinct pieces of work. Next session starts with the City CRUD slice — see Section 12.*