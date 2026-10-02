# BusinessPlus — Context Handoff File v31.1

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 31.1 | Complete-lossless variant.
> Save as `handoff_v31.md` at the repo root. **Delete `handoff_v30.md`** (and any earlier handoff file). This is the ONLY handoff file you need.

---

## SECTION 0 — UPLOAD BEFORE YOU START

This handoff inlines every wire contract **seen this session** and every contract the **immediate next slice** requires. A handful of stable modules were never opened this session; their DTO files are listed below. **Upload these before touching the corresponding domain:**

| Domain | File to upload | When you need it |
|---|---|---|
| Admin Pages CRUD | `packages/shared-types/src/page.ts` | Before any Content CMS work |
| Payment / Order | `packages/shared-types/src/payment.ts` | Before any payment or order work |
| Auth | `packages/shared-types/src/auth.ts` | Before any auth-flow change |
| Cart | `packages/shared-types/src/cart.ts` | Before any cart change |
| Catalog | `packages/shared-types/src/catalog.ts` | Before any catalog change |
| Matching | `packages/shared-types/src/matching.ts` | Before any matching-engine change |
| Media | `packages/shared-types/src/media.ts` | Before any media-library change |
| Moderation | `packages/shared-types/src/moderation.ts` | Before any moderation-queue change |
| Notification | `packages/shared-types/src/notification.ts` | Before any notification change |
| Platform config | `packages/shared-types/src/platform-config.ts` | Before platform-config work |
| Provider (public) | `packages/shared-types/src/provider.ts` | Before any provider-facing change |
| Queues | `packages/shared-types/src/queues.ts` | Before any worker/queue change |
| Quotation | `packages/shared-types/src/quotation.ts` | Before any quotation change |
| Quote request | `packages/shared-types/src/quote-request.ts` | Before any quote-request change |
| Review | `packages/shared-types/src/review.ts` | Before any review change |
| Subscription | `packages/shared-types/src/subscription.ts` | Before any subscription change |
| API envelope | `packages/shared-types/src/api.ts` | Before touching the response envelope |
| Events | `packages/shared-types/src/events.ts` | Before touching domain events |
| Currency metadata | `packages/shared-config/src/currency-config.ts` | Before any currency work |

**If a fresh session starts on the recommended next slice (see Section 12), it needs NONE of the above** — everything required is inlined in Section 7.

---

## 1. PROJECT VISION & ARCHITECTURE SUMMARY

BusinessPlus is a geo-targeted, multi-city service-provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC — later expanded to Germany, Australia, and Aland Islands. Free launch to validate PMF; monetization flips per-country via independent pricing catalogs. Three user roles: `'customer'`, `'provider'`, `'admin'`.

**The two-flag monetization model (locked v31):**

| Flag | Where stored | Meaning | Launch state |
|---|---|---|---|
| `Country.isActive` | Country doc | Market is live — customers can browse, quote, hire | ON |
| Pricing catalog `isActive` | PricingCatalog doc | Monetization active — providers pay for credits/subscriptions | OFF |

A market can be live-and-free indefinitely, then flip to monetized months later. The two flags are orthogonal by design. **There is no `Country.pricingEnabled` boolean** — the state is derived from whether a PricingCatalog exists and its `isActive` flag (see §3.2).

**The marketplace loop:**

1. Customer browses services → adds items to cart → submits quote request.
2. Matching engine assigns the request's items to nearby verified providers.
3. Providers respond with quotations.
4. Customer compares quotations → accepts one.
5. Provider fulfills → completes job.
6. Customer leaves a review; provider can reply once.
7. Order is captured (PayPal), payment settles, credits/wallet reconcile.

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

**Markdown rendering:** `react-markdown` + `remark-gfm`. **Do NOT re-install.**
**Markdown editing:** `@mdxeditor/editor`, wrapped by `components/admin/MarkdownEditor.tsx`, loaded via `next/dynamic` with `ssr: false`. **Do NOT re-install.**

**Package manager:** **npm** (workspaces). NOT pnpm. Workspace scripts: `npm run <script> --workspace=@businessplus/api|web`.

### Folder structure

```
businessplus/
├── package.json / tsconfig.base.json / .env / .env.example
├── handoff_v31.md
│
├── packages/
│   ├── shared-types/src/
│   │   ├── admin-city.ts                               v31
│   │   ├── admin-country.ts                            v30
│   │   ├── admin-pricing.ts                            v31 NEW
│   │   ├── admin-provider.ts                           v30
│   │   ├── admin-user.ts                               v29
│   │   ├── city-catalog.ts                             v31 NEW
│   │   ├── currency.ts                                 v30 (38 codes)
│   │   ├── geo.ts                                      (public Country/City/GeoContext)
│   │   ├── page.ts                                     v27
│   │   ├── index.ts                                    v31 REVISED (barrel)
│   │   ├── pricing.ts                                  v26 (public read)
│   │   ├── payment.ts                                  v26
│   │   ├── api.ts  auth.ts  cart.ts  catalog.ts  events.ts
│   │   ├── matching.ts  media.ts  moderation.ts  notification.ts
│   │   ├── platform-config.ts  provider.ts  queues.ts
│   │   ├── quotation.ts  quote-request.ts  review.ts  subscription.ts
│   │   └── index.ts
│   ├── shared-config/src/
│   │   ├── currency-config.ts                          v30 (3 → 38)
│   │   ├── iso-countries.ts                            v30
│   │   ├── constants.ts  matching-weights.ts  tier-limits.ts
│   │   ├── platform-modes.ts  pagination.ts  moderation-patterns.ts
│   │   └── index.ts
│   └── ui-tokens/
│
└── apps/
    ├── api/
    │   ├── data/                                       v31 NEW
    │   │   ├── .gitignore
    │   │   ├── README.md
    │   │   └── cities15000.txt                         (~8.5MB, gitignored)
    │   ├── src/
    │   │   ├── routes/index.ts                         v31 REVISED
    │   │   ├── shared/
    │   │   │   ├── core/  middleware/  moderation/  queue/
    │   │   │   ├── middleware/errorHandler.ts          v31 REVISED
    │   │   │   ├── models/
    │   │   │   │   ├── User.model.ts  ProviderProfile.model.ts
    │   │   │   │   ├── Country.model.ts
    │   │   │   │   ├── City.model.ts                   v31 REVISED
    │   │   │   │   ├── CityCatalog.model.ts            v31 NEW
    │   │   │   │   ├── PricingCatalog.model.ts         v26
    │   │   │   │   ├── Page.model.ts
    │   │   │   │   └── ...
    │   │   │   └── types/express.d.ts
    │   │   ├── modules/
    │   │   │   ├── admin/
    │   │   │   │   ├── admin-page.{controller,routes}.ts
    │   │   │   │   ├── admin-user.{repository,service,controller,routes}.ts
    │   │   │   │   ├── admin-provider.{repository,service,controller,routes}.ts
    │   │   │   │   ├── admin-country.{repository,service,controller,routes}.ts
    │   │   │   │   ├── admin-city.{repository,service,controller,routes}.ts      v31 NEW
    │   │   │   │   ├── admin-city-catalog.{repository,service,controller,routes}.ts  v31 NEW
    │   │   │   │   ├── admin-pricing.{repository,service,controller,routes}.ts    v31 NEW
    │   │   │   │   └── matching.admin.*
    │   │   │   ├── page/
    │   │   │   ├── payment/
    │   │   │   │   ├── pricing.repository.ts             v26
    │   │   │   │   └── pricing.service.ts                v26
    │   │   │   └── ... (auth, cart, catalog, geo, matching, notification,
    │   │   │             provider, quotation, quote-request, review,
    │   │   │             subscription, upload)
    │   │   └── scripts/
    │   │       ├── seed-admin.ts  seed-pages.ts  seed-pricing.ts  seed-geo.ts
    │   │       ├── seed-config.ts  seed-catalog.ts  seed-countries.ts
    │   │       ├── seed-city-catalog.ts                  v31 NEW
    │   │       ├── backfill-city-country-fields.ts       v31 NEW
    │   │       └── inspect-* / switch-*
    │   │
    │   ├── worker/                                       (unchanged)
    │   │
    │   └── web/
    │       ├── proxy.ts
    │       ├── lib/
    │       │   ├── api.ts  auth.ts  session.ts
    │       │   ├── format-time.ts  initials.ts
    │       │   ├── pages.ts  admin-pages.ts  admin-users.ts
    │       │   ├── admin-providers.ts  admin-countries.ts
    │       │   ├── admin-cities.ts                       v31 NEW
    │       │   ├── admin-city-catalog.ts                 v31 NEW
    │       │   ├── admin-pricing.ts                      v31 NEW
    │       │   ├── geo.ts
    │       │   ├── actions/
    │       │   │   ├── auth.action.ts  admin-pages.action.ts
    │       │   │   ├── admin-users.action.ts  admin-providers.action.ts
    │       │   │   ├── admin-countries.action.ts
    │       │   │   ├── admin-cities.action.ts            v31 NEW
    │       │   │   ├── admin-city-catalog.action.ts      v31 NEW
    │       │   │   └── admin-pricing.action.ts           v31 NEW
    │       │   └── ...
    │       ├── app/(marketing)/
    │       │   ├── (standard)/
    │       │   └── admin/
    │       │       ├── layout.tsx                        (3-gate role check)
    │       │       ├── page.tsx  pages/  users/  providers/
    │       │       ├── countries/
    │       │       ├── cities/                           v31 NEW
    │       │       └── pricing/                          v31 NEW
    │       └── components/
    │           ├── admin/
    │           │   ├── AdminShell.tsx  AdminSidebar.tsx  v31 REVISED
    │           │   ├── PageForm.tsx  MarkdownEditor.tsx
    │           │   ├── UserActionsPanel.tsx  ProviderActionsPanel.tsx
    │           │   ├── CountryForm.tsx  CountryPicker.tsx
    │           │   ├── CityForm.tsx                      v31 NEW
    │           │   ├── CityCatalogSearch.tsx             v31 NEW
    │           │   └── PricingDetailPanel.tsx            v31 NEW
    │           ├── brand/  marketing/  shared/
    │
    └── mobile/                                       skeleton - Phase 15
```

**Key conventions:** route groups `(marketing)` don't appear in URLs; feature modules live under `modules/<feature>/` with `{repository,service,controller,routes}.ts`; admin-namespaced features use `admin-<feature>.*` prefix; wire types in `packages/shared-types/src/<feature>.ts`; runtime config in `packages/shared-config/src/<name>.ts`.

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
| Cities | `/admin/cities`, `/admin/cities/new`, `/admin/cities/[id]` |
| Pricing | `/admin/pricing`, `/admin/pricing/[countryId]` |

**SOON (grey chip):** Media, Moderation, Platform config.

### 3.2 Pricing architecture

**Three-state machine per country:**

| State | Condition | UI | Provider sees |
|---|---|---|---|
| `not_enabled` | No PricingCatalog exists | "Enable pricing" button | No purchase options |
| `draft` | Catalog exists, `isActive: false` | Full edit form | No purchase options |
| `active` | Catalog exists, `isActive: true` | Read-only + "Deactivate to edit" | Purchase options per feature flags |

**Transitions:** enable (not_enabled → draft), activate (draft → active, bumps version), deactivate (active → draft, preserves version), update (draft-only PATCH).

**Locked decisions:**
1. **PATCH is draft-only** — live catalogs can't be edited in place. Reason: `Order.pricingCatalogVersion` is not wired yet, so editing live would affect existing subscribers on next renewal. Deactivate-edit-reactivate forces version bumps.
2. **List is country-driven** — `GET /admin/pricing` returns every ACTIVE country (including `not_enabled`), joined via LEFT OUTER join.

Feature flags are per-country and orthogonal. Version bumps on activate; preserved on deactivate. Seed-created catalogs land at v1; console-created drafts land at v1 and first activation bumps to v2.

### 3.3 City data architecture

Two collections:

| Collection | Purpose | Rows | Mutability |
|---|---|---|---|
| `city_catalog` | GeoNames reference list (≥15k pop) | 34,152 | Seed-only |
| `cities` | Adopted markets | ~10 | Admin-writable |

Source: `apps/api/data/cities15000.txt` (gitignored, ~8.5MB, GeoNames CC-BY 4.0, anonymous download). **Do NOT create a GeoNames account.**

Attribution: `/legal/attribution` CMS page (legal obligation).

Adoption flow: `/admin/cities/new` hosts `CityCatalogSearch` typeahead → `/admin/city-catalog?countryCode=XX&q=...` → prefill name/slug/coords/timezone/radius suggestion. Manual entry remains for long-tail cities.

### 3.4 Admin city-catalog endpoint

`GET /admin/city-catalog?countryCode=NP&q=kat&limit=20` → `{ entries, total }`. Empty `q` returns top-N by population. Non-empty `q` does case-insensitive substring on `name` + `asciiName`.

### 3.5 Cumulative phase completion

- Phases 0–13b (API + worker).
- Phase 14 (customer Web). Provider Web surface.
- Full review system end-to-end. Notification system.
- Cloudinary reads + writes.
- Slice A — Media Library / Asset Registry (v25).
- Payment Capture UI (v26). Per-Country Pricing Architecture (v26).
- Order pricingCatalogVersion field declared (v26, not wired).
- Provider footer restoration (v26). Checkout return/cancel route move (v26).
- PayPal sandbox outbound flow verified (v26).
- Content CMS — backend, public read, admin CRUD (v27).
- CMS catch-all renderer (v27). Admin Shell (v27). 10 footer pages (v27).
- Admin Page Editor + Markdown editor (v28).
- Admin Users slice (v29).
- Admin Providers slice (v30).
- Admin Country CRUD + enable-picker + currency expansion 3→38 (v30).
- **City CRUD slice — backend + frontend (v31).**
- **City Catalog slice — GeoNames seed + search endpoint + picker UI (v31).**
- **Cities list grouped by country (section headers) (v31).**
- **`countryName` write-time denormalization + alphabetical group sort (v31).**
- **Slug disambiguation from `admin1Code` + actionable conflict message (v31).**
- **Domain error handler mapping — cross-cutting fix (v31).**
- **`/legal/attribution` CMS page + footer slug drift fix (v31).**
- **Radius suggestion tiers from population band (v31).**
- **Admin Pricing slice — backend + frontend (v31).**

### 3.6 Not started

- Admin Console — Media section.
- Admin Console — Moderation queue.
- Admin Console — Platform Config editor.
- Content/Page CMS — page history / revisions, image format sub-toolbar, link target-blank, OG image upload.
- `<AdminPageHeader>` extraction.
- Order detail page (`/account/orders/[id]`).
- Provider public profile (`/providers/[id]`).
- Account addresses page (`/account/addresses`).
- **Wiring `Order.pricingCatalogVersion` to order creation (see §12).**
- PayPal plan provisioning for NPR/USD.
- Webhook fulfillment verification (needs ngrok or public deploy).
- Order reconciliation sweep (worker job).
- Media library purge sweep (worker job).
- Legacy Cloudinary assets backfill.
- Phase 8.5 Worker extraction.
- Phase 15 Mobile.
- Matching-engine verification gate (one-line filter change).

### 3.7 Full API endpoint inventory (all `/api/v1`)

**Auth:** `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/google`, `GET /auth/me`, `POST /auth/forgot-password`, `POST /auth/reset-password`

**Geo & Address:** `GET /geo/countries`, `GET /geo/cities?countryCode=X`, `GET|POST|PATCH|DELETE /addresses/*`

**Catalog:** `GET /catalog/*`

**Cart:** `GET|POST|PATCH|DELETE /cart/*`

**Quote Requests:** `POST|GET /quote-requests/*`

**Provider** (behind `authenticate + authorize('provider')`): `GET|PATCH /provider/profile`, `GET|POST /provider/leads/*`, `POST|GET /provider/quotations/*`

**Admin Matching:** `POST /admin/matching/rerun`

**Content CMS — Public:** `GET /pages/:slug`

**Content CMS — Admin:** `GET /admin/pages`, `GET /admin/pages/:id`, `POST /admin/pages`, `PATCH /admin/pages/:id`, `POST /admin/pages/:id/publish`, `POST /admin/pages/:id/unpublish`, `POST /admin/pages/:id/rename`, `DELETE /admin/pages/:id`

**Admin Users:**
- `GET /admin/users` (query: `?page`, `?pageSize`, `?role=customer|provider|admin`, `?status=pending_verification|active|suspended|deleted`)
- `GET /admin/users/:id`, `POST /admin/users/:id/suspend`, `POST /admin/users/:id/reinstate`, `PATCH /admin/users/:id/role`

**Admin Providers:**
- `GET /admin/providers` (query: `?page`, `?pageSize`, `?verificationStatus=pending|verified|rejected`, `?status=active|paused|suspended`)
- `GET /admin/providers/:id`, `POST /admin/providers/:id/verify`, `POST /admin/providers/:id/reject` (body `{ reason: string }`)

**Admin Countries:**
- `GET /admin/countries` (query: `?page`, `?pageSize`, `?isActive=true|false`)
- `POST /admin/countries`, `GET /admin/countries/picker`, `POST /admin/countries/enable` (body `{ code: string }`)
- `GET /admin/countries/:id`, `PATCH /admin/countries/:id`
- **NO DELETE.**

**Admin Cities:**
- `GET /admin/cities` (query: `?page`, `?pageSize`, `?countryId=<ObjectId>`, `?isActive=true|false`)
- `GET /admin/cities/:id`, `POST /admin/cities`, `PATCH /admin/cities/:id`
- **NO DELETE.**

**Admin City Catalog:** `GET /admin/city-catalog` (query: `?countryCode=XX&q=...&limit=N`). READ-ONLY.

**Admin Pricing:**
- `GET /admin/pricing`, `GET /admin/pricing/:countryId`
- `POST /admin/pricing/:countryId/enable`
- `PATCH /admin/pricing/:countryId`
- `POST /admin/pricing/:countryId/activate`
- `POST /admin/pricing/:countryId/deactivate`
- **NO DELETE.**

**Customer Quotations:** `GET /quotations/*`, `POST /quotations/*`. Nested: `GET /quote-requests/:qrId/items/:itemId/quotations`

**Payments:** checkout initiation (auth + provider-only), order reads (auth), webhook receiver (public), return/cancel redirects (public)

**Reviews:** `GET /reviews/` (public), `POST /reviews/`, `GET /reviews/me`, `PATCH /reviews/:id`, `DELETE /reviews/:id` (customer-only), `POST /reviews/:id/reply` (provider-only), `POST /reviews/:id/flag` (provider-or-admin), `GET /reviews/:id` (any-auth)

**Uploads:** `POST /uploads/sign`

**Notifications:** `GET /notifications/`, `GET /notifications/unread-count`, `POST /notifications/mark-read`, `GET|PATCH /notifications/preferences`

### 3.8 MongoDB collections

`users`, `provider_profiles`, `countries`, `cities` (now with write-time `countryCode` + `countryName`), `city_catalog` (geonameId unique), `pricing_catalogs` (countryId unique), `pages`, `subscriptions`, `credit_wallets`, `credit_ledger`, `orders`, `order_items`, `payment_transactions`, `refunds`, `reviews`, `notifications`, `media_assets`, `banners`, `categories`, `services`, `quote_requests`, `quote_request_items`, `carts`, `cart_items`, `addresses`, `platform_config`.

---

## 4. CURRENT STATE & ACTIVE TASKS

### 4.1 Where we left off

Last file delivered: `apps/web/src/components/admin/PricingDetailPanel.module.css` (17,959 bytes, on disk).

Last verified:
- Typecheck PASS on both `@businessplus/api` and `@businessplus/web`.
- `/admin/pricing` renders 6 country rows (AX NOT ENABLED, AU DRAFT v1, DE NOT ENABLED, NP ACTIVE v1, AE ACTIVE v5, US ACTIVE v1).
- `/admin/pricing/<nepal-id>` renders the ACTIVE view.
- Sidebar shows Pricing as a live link.

**Uncommitted at handoff time** — the entire pricing UI (Session E):
- `apps/web/src/lib/admin-pricing.ts`
- `apps/web/src/lib/actions/admin-pricing.action.ts`
- `apps/web/src/app/(marketing)/admin/pricing/page.tsx`
- `apps/web/src/app/(marketing)/admin/pricing/page.module.css`
- `apps/web/src/app/(marketing)/admin/pricing/[countryId]/page.tsx`
- `apps/web/src/app/(marketing)/admin/pricing/[countryId]/page.module.css`
- `apps/web/src/components/admin/PricingDetailPanel.tsx`
- `apps/web/src/components/admin/PricingDetailPanel.module.css`
- `apps/web/src/components/admin/AdminSidebar.tsx` (Pricing flipped to live)

First action of next session: run the smoke test (§5 step 1), then commit.

### 4.2 Open items

Not yet exercised after this session's changes:
- Full enable → edit → activate → deactivate cycle from the browser (only server-side curl tests ran).
- The dirty-state guard (Save-before-Activate) in the browser.
- The `not_enabled` → "Enable pricing" confirm → edit form flow for a fresh country.
- Subscription tier inputs (no country currently has `subscriptionEnabled: true` in a draft).

No known bugs, no temporary hardcoded data, no failing tests. All commits typecheck clean.

### 4.3 Backfills already run

`backfill-city-country-fields.ts` ran successfully: 10 cities loaded, 0 orphans, 10 rows populated (`countryCode` 0 new, `countryName` 10 new), 0 mismatches in PHASE 2. The old `backfill-city-country-codes.ts` was deleted.

### 4.4 Known gaps and accepted debt

**Structural**
- Two `ProviderStatus` unions (`shared-types/src/provider.ts` and `shared-types/src/admin-provider.ts`) — not structurally linked.
- `admin-provider.controller.ts` re-declares `PROVIDER_VERIFICATION_STATUSES` and `PROVIDER_STATUSES` locally instead of importing from `@businessplus/shared-config`.
- `admin-country.service.ts` exports deprecated `listCountryCodes`.
- `admin-user.controller.ts` `changeRoleBodySchema` uses `as unknown as [UserRole, ...UserRole[]]` double-cast.
- `UserActionsPanel.tsx` file header says key is `user.id + user.role`; actual is `` `${user.id}:${user.role}` ``.
- `AdminSidebar.tsx` "WHY THE DEFAULT VALUE..." header still describes a v27 shim.
- `AdminShell.module.css` — unused `.brandName`.
- `admin-pricing.repository.ts` `applyCatalogPatch` doesn't take an actor id. Service routes updates through `upsertCatalog` (full replace) as workaround.
- `Order.pricingCatalogVersion` declared but NOT wired to order creation. Until shipped, PATCH-draft-only restriction is load-bearing.

**Feature gaps (accepted)**
- Matching-engine verification gate not wired (only verified providers should get leads).
- Provider verify/reject does NOT fire a notification.
- Last-admin guard on user suspend/demote is a TOCTOU.
- Suspend does not persist a reason.
- Country detail page has no "View pricing" cross-link to `/admin/pricing/[countryId]`.
- Media, Moderation, Platform config still `Soon` in sidebar.

**Non-admin gaps**
- Order detail page missing (`/account/orders/[id]`).
- Provider public profile route missing (`/providers/[id]`).
- Account addresses page missing (`/account/addresses`).
- PayPal plan provisioning for NPR/USD not started. `SUBSCRIPTION_SUPPORTED_CURRENCIES` in `payment/pricing.service.ts` = `['AED']`.
- Webhook fulfillment verification needs ngrok or public deploy.

---

## 5. NEXT IMMEDIATE STEPS

1. **Smoke-test the pricing UI.**
   - Restart T1 + T2.
   - `/admin/pricing` — 6 rows with correct state badges.
   - Australia (Draft) → add pack (credits `25`, price `45`, mark popular), toggle Credit purchases on, Save, Activate (confirm), row flips to Active v2.
   - Reload list — Australia shows `Credits` + `v2` + `ACTIVE`.
   - Open Australia → Deactivate to edit → state reverts to Draft.
   - Make an edit, don't save, try Activate — button disabled with "Save your changes before activating."

2. **Commit Session E:**
   ```powershell
   git add .
   git commit -m "Admin: pricing management UI (overview + detail + edit panel)"
   ```

3. **Cross-link polish (~2 files):** add "View pricing" link from `/admin/countries/[id]/page.tsx`; optionally "View country" from `/admin/pricing/[countryId]/page.tsx`.

4. **Decide next slice.** Options ranked:
   - **A.** Wire `Order.pricingCatalogVersion` (small, high-leverage — see §12).
   - **B.** Close admin console gaps (Media, Moderation, Platform config).
   - **C.** Customer-facing gaps (order detail, provider public profile, account addresses).
   - **Recommendation: A then B.**

5. **Write handoff v32** after the next slice ships.

---

## 6. CODEBASE RULES & STANDARDS

### 6.1 AI execution rules

- **ONE FILE PER TURN.** Exception: coupled files (flag them).
- **FULL-FILE OUTPUTS ONLY.**
- **FILE / REPO-RELATIVE / STATUS header** on every delivery:
  ```
  FILE: filename.ext
  REPO-RELATIVE: apps/web/src/path/to/filename.ext
  STATUS: NEW | EXISTING
  ```
  **Do NOT use "Paste this at:" or bare code blocks.**
- **VERIFY EVERY STEP** with typecheck.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files you haven't seen.
- **DECLARE COMMIT UNITS.** One commit per multi-file slice.
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Single 4-backtick outer fence, fence closed, nothing else.
- **No essays.**

### 6.2 TypeScript

`strict: true`, all flags. `noUnusedLocals` / `noUnusedParameters` on — **unused imports fail the build.** Underscore prefix only on parameters. String literal unions over `enum`. `import type` for type-only imports. `readonly` on every field.

### 6.3 JSDoc / comments

Never write `*/` inside `/* ... */`. Never use non-ASCII box-drawing or punctuation in file headers — use `--`. File headers explain **why**, not what. Documented accepted deviations belong in the file that owns the decision.

### 6.4 CSS Modules

`styles.X` resolves to `string | undefined` under `noUncheckedIndexedAccess`. Every class referenced in TSX must exist in companion `.module.css`. **Removing a CSS class requires grepping the TSX first.** Literal hex values; palette documented in `PageForm.module.css`.

### 6.5 Server Actions

ONLY async functions exported. Cookie writes via `cookies()` in Server Actions and Route Handlers only. `revalidatePath('/', 'layout')` on every success. Country/geo actions ALSO call `revalidateTag('geo', 'default')` (Next 16 signature requires second argument). **Pricing actions call ONLY `revalidatePath('/', 'layout')`** — pricing is not geo. Failure shape: `{ success: false; error: string; code: string | null }`. Field is **`error`**.

### 6.6 Architecture

Source-first monorepo. Money always integer minor units + ISO code. Cross-cutting middleware mounted ONCE at `/api/v1` — `optionalAuthenticate` then `geoContext`. **Static paths BEFORE param paths.** `Router({ mergeParams: true })` for nested sub-routers reading parent params. Ownership violations yield 404, not 403. **Never declare a local interface to shape an API response.** Mongoose `autoIndex: false` in production; indexes built by seed scripts.

### 6.7 Response envelopes

**API:** `{ success, data, message }`. Field is **`message`**. `sendSuccess` / `sendCreated` / `sendEmpty` / `sendPaginated`. **204 No Content is NOT used.** Handlers behind `authenticate` open with `const user = requireAuth(req);`.

**Server Actions:** `{ success, error, code }`. Field is **`error`**. Server Action layer translates the API's `message` into its `error`.

### 6.8 Error handling

**Domain-error mapping in `errorHandler.ts` is the SINGLE SOURCE OF TRUTH for service-layer error code → HTTP status.** Every service that throws a domain error (custom class with a `code` field) must add its codes to `DOMAIN_ERROR_STATUS`. Unmapped codes fall back to 500 with a loud warn naming the code.

Current mapping groups: `COUNTRY_*` (8), `CITY_*` + `PARENT_COUNTRY_*` (5), `USER_*` (8), `PROVIDER_*` (4), `PRICING_*` (7).

### 6.9 Web-specific

Route groups don't appear in URLs. Server Component default; Client Component opt-in. Always declare `border` explicitly on `<button>`. **Internal navigation uses `<Link>`, not `<a href>`.** **Browser URL: `localhost:3000` (NOT `127.0.0.1:3000`).** **API URL in browser: `127.0.0.1:5000`.** `next/dynamic` with `ssr: false` belongs in a Client Component. **A Client Component that seeds `useState` from a server-supplied prop should be keyed on the values that seed it.**

### 6.10 Session workflow

Four terminals: API (T1), Web (T2), Worker (T3), Scratch (T4). Password reset URL appears in **T3**, not T1. After API change → restart T1. After Web layout/Server Component/Server Action change → restart T2. New route folders require a restart. CSS module changes hot-reload. **npm, not pnpm.** **`EADDRINUSE :::5000` → `taskkill /F /IM node.exe`.** **PowerShell: `;` not `&`.** Quote paths containing `(marketing)`.

---

## 7. REFERENCE: WIRE CONTRACTS (ALL DTOs)

**Envelope:** `{ success: true, data: T, message: string }` on success; `{ success: false, data: null, message: string }` on failure.

### 7.1 Auth / User

```ts
type UserRole = 'customer' | 'provider' | 'admin';
type UserStatus = 'pending_verification' | 'active' | 'suspended' | 'deleted';
type OAuthProvider = 'google';
```

### 7.2 Currency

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

// CURRENCY_METADATA in shared-config is `satisfies Record<CurrencyCode, CurrencyMetadata>`
```

### 7.3 Geo (public)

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

### 7.4 Admin — Users (v29)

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

### 7.5 Admin — Providers (v30)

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

### 7.6 Admin — Countries (v30)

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

### 7.7 Admin — Cities (v31)

```ts
type AdminCityView = City & {
  readonly countryName: string;
  readonly countryCode: string;
  readonly createdAt: string;
  readonly updatedAt: string;
};

interface CreateCityInput {
  readonly countryId: string;
  readonly name: string;
  readonly slug: string;
  readonly center: GeoPoint;
  readonly serviceRadiusKm: number;
  readonly timezone: string;
}

interface UpdateCityInput {
  readonly countryId?: string;  // immutable, no-op re-send only
  readonly name?: string;
  readonly slug?: string;
  readonly center?: GeoPoint;
  readonly serviceRadiusKm?: number;
  readonly timezone?: string;
  readonly isActive?: boolean;
}
```

**Error codes:** `CITY_NOT_FOUND` (404), `CITY_COUNTRY_IMMUTABLE` (400), `CITY_SLUG_CONFLICT` (409), `PARENT_COUNTRY_NOT_FOUND` (404), `PARENT_COUNTRY_NOT_ACTIVE` (400).

### 7.8 City Catalog (v31)

```ts
interface CityCatalogEntry {
  readonly id: string;
  readonly geonameId: number;
  readonly name: string;
  readonly asciiName: string;
  readonly countryCode: string;
  readonly admin1Code: string | null;
  readonly admin1Name: string | null;
  readonly center: GeoPoint;
  readonly timezone: string | null;
  readonly population: number | null;
}

interface CityCatalogSearchParams {
  readonly countryCode: string;
  readonly q?: string;
  readonly limit?: number;
}

interface CityCatalogSearchResult {
  readonly entries: readonly CityCatalogEntry[];
  readonly total: number;
}
```

### 7.9 Admin — Pricing (v31)

```ts
type AdminPricingState = 'not_enabled' | 'draft' | 'active';

interface AdminPricingCountrySummary {
  readonly countryId: string;
  readonly countryCode: string;
  readonly countryName: string;
  readonly currency: CurrencyCode;
  readonly countryIsActive: boolean;
  readonly pricingState: AdminPricingState;
  readonly creditPurchaseEnabled: boolean;
  readonly subscriptionEnabled: boolean;
  readonly version: number | null;
  readonly activatedAt: string | null;
  readonly updatedAt: string | null;
}

interface AdminPricingCatalogView {
  readonly id: string;
  readonly countryId: string;
  readonly countryCode: string;
  readonly countryName: string;
  readonly currency: CurrencyCode;
  readonly creditPurchaseEnabled: boolean;
  readonly subscriptionEnabled: boolean;
  readonly creditPacks: readonly CreditPackOption[];
  readonly subscriptions: readonly SubscriptionTierPricing[];
  readonly tax: TaxConfiguration;
  readonly isActive: boolean;
  readonly version: number;
  readonly activatedAt: string | null;
  readonly updatedBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface UpdatePricingCatalogInput {
  readonly creditPurchaseEnabled?: boolean;
  readonly subscriptionEnabled?: boolean;
  readonly creditPacks?: readonly CreditPackOption[];
  readonly subscriptions?: readonly SubscriptionTierPricing[];
  readonly tax?: TaxConfiguration;
}
```

**Error codes:** `PRICING_COUNTRY_NOT_FOUND` (404), `PRICING_CATALOG_NOT_FOUND` (404), `PRICING_CATALOG_ALREADY_EXISTS` (409), `PRICING_CATALOG_NOT_DRAFT` (400), `PRICING_CATALOG_ALREADY_ACTIVE` (400), `PRICING_CATALOG_NOT_ACTIVE` (400), `PRICING_VALIDATION_ERROR` (400).

### 7.10 Public Pricing (v26)

```ts
type TaxMode = 'inclusive' | 'exclusive';

interface TaxConfiguration {
  readonly mode: TaxMode;
  readonly rateBasisPoints: number;   // 100 bp = 1%
  readonly label: string;             // 'VAT' | 'GST' | 'Sales tax' | ...
}

interface CreditPackOption {
  readonly size: number;
  readonly amountMinor: number;
  readonly popular: boolean;
}

type PayableSubscriptionTier = 'limited' | 'full';
type PricingBillingPeriod = 'monthly' | 'quarterly' | 'yearly';

interface SubscriptionTierPricing {
  readonly tier: PayableSubscriptionTier;
  readonly monthly: number;
  readonly quarterly: number;
  readonly yearly: number;
}

type CreditPurchaseAvailability =
  | { readonly enabled: true; readonly packs: readonly CreditPackOption[] }
  | { readonly enabled: false; readonly reason: PricingUnavailableReason; readonly message: string };

type SubscriptionAvailability =
  | { readonly enabled: true; readonly tiers: readonly SubscriptionTierPricing[] }
  | { readonly enabled: false; readonly reason: PricingUnavailableReason; readonly message: string };

type PricingUnavailableReason =
  | 'COUNTRY_NOT_CONFIGURED'
  | 'CATALOG_MISSING'
  | 'FEATURE_DISABLED';

type PricingResolutionSource =
  | 'provider_billing_country'
  | 'provider_home_city'
  | 'user_city'
  | 'platform_default';

interface PricingCatalogResponse {
  readonly countryCode: string | null;
  readonly countryName: string | null;
  readonly currency: CurrencyCode | null;
  readonly resolutionSource: PricingResolutionSource;
  readonly tax: TaxConfiguration | null;
  readonly version: number | null;
  readonly activatedAt: string | null;
  readonly creditPurchase: CreditPurchaseAvailability;
  readonly subscription: SubscriptionAvailability;
}

// Helpers
function isCatalogResolved(catalog: PricingCatalogResponse): catalog is PricingCatalogResponse & {
  readonly countryCode: string;
  readonly countryName: string;
  readonly currency: CurrencyCode;
  readonly tax: TaxConfiguration;
  readonly version: number;
  readonly activatedAt: string;
};

function moneyFromCatalog(amountMinor: number, currency: CurrencyCode): Money;

function computeIncludedTax(amountMinor: number, tax: TaxConfiguration): number;
function computeTaxToAdd(amountMinor: number, tax: TaxConfiguration): number;
```

### 7.11 Admin — Pages (v27)

**UNCHANGED SINCE v27.** Full DTOs live in `apps/api/src/modules/admin/admin-page.controller.ts`. Upload `packages/shared-types/src/page.ts` if working on Content CMS.

### 7.12 Payment / Order (v26)

**UNCHANGED SINCE v26.** Full DTOs live in `packages/shared-types/src/payment.ts`. Upload that file if working on payments or orders.

### 7.13 Other stable modules

**UNCHANGED.** All DTOs live in their respective files (`auth.ts`, `cart.ts`, `catalog.ts`, `matching.ts`, `media.ts`, `moderation.ts`, `notification.ts`, `platform-config.ts`, `provider.ts`, `queues.ts`, `quotation.ts`, `quote-request.ts`, `review.ts`, `subscription.ts`, `events.ts`, `api.ts`). Upload the relevant file before touching the corresponding domain — see Section 0.

---

## 8. REFERENCE: THE PUBLIC GEO PICKER — COUNTRIES vs. CITIES

The public-facing picker (Change City dropdown) shows **cities**, not countries. Cities are the market boundary. Everything downstream — matching, pricing, geo-context resolution, service listings — keys on `cityId`.

**Resolution chain:**
1. `lib/geo.ts` → `fetchAllCitiesGrouped()`
2. `GET /geo/countries` (active only)
3. For each active country, `GET /geo/cities?countryCode=X` (active only)
4. Composes `[{ country, cities }, ...]`
5. Countries with zero active cities are invisible.

**Locked design choice:** Do NOT surface countries in the picker as placeholders.

**Cascade behavior:** Deactivating a country removes its cities from the picker via read-layer cascade; City documents untouched.

---

## 9. REFERENCE: SEED DATA & CREDENTIALS

**Admin:** `admin@businessplus.local` / `SEED_ADMIN_PASSWORD`.
**Providers:** `provider1@test.local`..`provider6@test.local`, `raiteju3@gmail.com`, `nishagr228@gmail.com`.
**Customer:** `customer@test.local`.

**Content CMS pages (11):** `/legal/terms`, `/legal/privacy`, `/legal/posting-policy`, `/legal/attribution`, `/about`, `/faq`, `/help`, `/contact`, `/advertise`, `/join-us`, `/member-benefits`.

**Cities seeded (10):** Dubai (AE), Abu Dhabi (AE), Sharjah (AE), Kathmandu (NP), Dhankuta (NP), Berlin (DE), Sydney (AU), New York City (US), Los Angeles (US), test-xyz (US).

**City catalog:** 34,152 GeoNames rows.

**Countries seeded (108):** 3 preserved, 105 inactive. Active today: AE, AU, AX, DE, NP, US.

**Pricing catalogs:** AE (active v5), NP (active v1), US (active v1), AU (draft v1). DE and AX have no catalog.

**Supported currencies (38):** AED, SAR, QAR, KWD, BHD, OMR, NPR, INR, PKR, BDT, LKR, USD, GBP, EUR, CAD, AUD, NZD, CHF, SEK, NOK, DKK, JPY, KRW, CNY, HKD, TWD, SGD, MYR, THB, IDR, PHP, VND, ZAR, NGN, KES, MXN, BRL, TRY.

---

## 10. REFERENCE: ENVIRONMENT VARIABLES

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

## 11. REFERENCE: LESSONS LEARNED (ALL SESSIONS, v29 → v31)

**396.** A last-admin guard is a TOCTOU, not a lock. Document the race when you accept it.

**397.** When a Client Component seeds state from a Server-supplied prop, key the component on the values that seed it.

**398.** Orthogonal filter axes belong on separate tab rows.

**399.** Terminal hygiene on Windows / VS Code is not optional. `EADDRINUSE` → `taskkill /F /IM node.exe`. In PowerShell, `&` is not a separator.

**400.** When a browser URL renders the marketing homepage after you navigated to `/admin`, you are signed out — not redirected to `/`.

**401.** Confirm the state transition in both directions before declaring a state machine shipped.

**402.** A `useState` seeded from props doesn't need an effect to re-sync if the component is keyed correctly.

**403.** The error envelope has two shapes. API uses `message`. Server Actions use `error`.

**404.** "Reinstate" is not the inverse of "suspend" when status is derived.

**405.** Widening a union is a grep operation, not an edit. Grep for literal mentions of the old members first.

**406.** Estimate errors are directional signals, not noise.

**407.** A UI guard is not a server guard. Fix both layers.

**408.** Distinguish "one file per turn" from "one commit per file".

**409.** Courier design decisions as "we will NOT do X" as often as "we will do Y".

**410.** When the `(marketing)` folder path is in a git command, quote it.

**411.** The picker's two cases must both be tested before shipping.

**412.** Country reference data has more downstream consumers than you think.

**413.** Handoff files must be lossless.

**414.** Smoke-test the second branch before declaring a slice done.

**415.** A union widening is a grep, not an edit. Applied to error codes: grep every consumer before declaring the mapping complete.

**416.** Dead code in a bounded context is discovered by usage, not by reading.

**417.** Every field that drives a UI list needs a story for its sort.

**418.** `preserveNullAndEmptyArrays` removes the joined array from the output, not sets it to null. Fix: `$ifNull: ['$path', null]` on every projection field from a LEFT OUTER join.

**419.** A domain error class doesn't route to the right status by default. Every admin slice shipped with a silent 500 until the fix. `DOMAIN_ERROR_STATUS` map is the single source of truth.

**420.** `readonly T[]` does not assign to `T[]`. Fix the STATE type, not the wire type.

**421.** `crypto.randomUUID()` works in dev on `localhost:3000` (secure context).

**422.** Client-side dirty-state detection via `JSON.stringify` is safe iff both payloads are constructed locally with the same field order.

**423.** A form that mutates server state cannot save and activate atomically.

**424.** When a config field is `null` because the resource doesn't exist yet, name the placeholder to make it visible.

**425.** `revalidatePath('/', 'layout')` invalidates the whole RSC tree, including cross-cutting pages.

**426.** A "countries-only" list vs. a "countries-with-pricing-state" list is a design decision, not a filter.

**427.** Handoff files must be lossless — repeated every session because it keeps getting violated.

**428.** The `FILE:` / `REPO-RELATIVE:` / `STATUS:` header is not optional.

**429.** Enum-typed keys gate the enum's downstream consumers, not the enum itself.

**430.** Every per-market pricing decision should be per-market for a reason.

**431.** If you promise a handoff will be lossless, audit it against the rule before delivering. Claiming lossless and shipping a delta is worse than admitting the gap upfront.

**432.** The 4-backtick outer fence is not decoration — it's the only way inner 3-backtick blocks survive markdown rendering. 3-backtick outer fence closes at the first inner fence.

---

## 12. REFERENCE: NEXT SESSION — RECOMMENDED SLICE

**Recommendation: wire `Order.pricingCatalogVersion`.** Small, high-leverage, unblocks the "PATCH is draft-only" restriction.

### Scope

| # | File | Change |
|---|---|---|
| 1 | `apps/api/src/shared/models/Order.model.ts` | Add `pricingCatalogVersion: number | null` |
| 2 | `apps/api/src/modules/payment/payment.service.ts` | Snapshot the current catalog version at checkout (from `getActiveCatalogForProviderOrThrow`) |
| 3 | `apps/api/src/modules/payment/payment.service.ts` (webhook handler) | Read version from the Order |
| 4 | `apps/api/src/modules/admin/admin-pricing.service.ts` | Optionally relax the PATCH-draft-only restriction |
| 5 | `apps/api/src/scripts/backfill-order-pricing-versions.ts` | NEW — set `pricingCatalogVersion: null` on existing orders |

### Design questions to answer first

**Q1 — Backfill policy.** Recommend `null` (honest — "we don't know the version they agreed to").

**Q2 — Does the PATCH restriction relax?** Recommend keeping it for now — safer default.

**Q3 — Where does version history live?** **Real blocker** — `Order.pricingCatalogVersion` is necessary but not sufficient; historical versions must be retrievable. Recommended: a `versions` array on the `PricingCatalog` document. Each activation pushes the current state to `versions[]`. Reads for current use top-level fields; reads for historical use `versions.find(v => v.version === N)`. Migration: one-shot script pushing current state as v{current}.

**Files to upload before starting:** `packages/shared-types/src/payment.ts`, `apps/api/src/shared/models/Order.model.ts`, `apps/api/src/modules/payment/payment.service.ts`, `packages/shared-types/src/pricing.ts` (already inlined in §7.10, no upload needed).

---

## 13. REFERENCE: HISTORICAL COMMITS (v30 → v31)

- `d6012b8` — Admin countries: currency immutability guard (v30 carryover)
- `18cc9fc` — Admin: City CRUD slice + City Catalog (Session A)
- `61cfdcc` — Admin cities: group list rows by country (section headers)
- `b005cdb` — Admin: fix domain error mapping + city slug disambiguation + actionable conflict message
- `1231716` — Admin cities: radius suggestion tiers from population band
- `3240fe8` — Content: add /legal/attribution + fix footer slug drift
- `185b2fb` — Admin cities: denormalize countryName + sort groups alphabetically by name
- `2a1079f` — Admin: pricing management slice (list/enable/edit/activate/deactivate)
- **(uncommitted)** — Admin: pricing management UI (overview + detail + edit panel)

---

*End of handoff v31.1. This session shipped: City CRUD, City Catalog (GeoNames seed + search + picker), Cities list section-header grouping, `countryName` write-time denormalization + alphabetical sort, slug disambiguation + actionable conflicts, cross-cutting domain error handler mapping, `/legal/attribution` page + footer slug fix, radius suggestion tiers, and the complete Admin Pricing slice (backend + UI). Next session starts with the pricing UI smoke test — see Section 5.*