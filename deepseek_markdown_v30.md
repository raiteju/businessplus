# BusinessPlus - Context Handoff File v26

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 26.0 | Last updated: End of the per-country pricing architecture session (Payment UI + PricingCatalog + checkout route fix + sandbox verification).
> Save as `handoff_v26.md` at the repo root. Delete `handoff_v25.md`. This is the ONLY handoff file you need.

---

## TABLE OF CONTENTS

1. Project Vision & Architecture
2. Tech Stack
3. Folder Structure (v26 deltas marked)
4. Phase Completion Status
5. Route Aggregator (API)
6. Full API Endpoint Inventory
7. Wire Contracts (Key DTOs)
8. Environment Variables
9. Test Data & Credentials
10. Notification System (refer v25)
11-21. Prior Slices (refer v25)
22. Payment Capture UI (SHIPPED v26)
23. Per-Country Pricing Architecture (SHIPPED v26)
24. Order pricingCatalogVersion Snapshot (SHIPPED v26)
25. Provider Footer Restoration (SHIPPED v26)
26. Checkout Return/Cancel Route Move (SHIPPED v26)
27. PayPal Sandbox Findings
28. Verifications Completed (v26)
29. Known Gaps Inventory (REAL, from direct exploration)
30. Resume Instructions
31. Next Session Start Here
32. Lessons Learned (v26 additions)
33. Critical Rules (carried from v25)

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries -- NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle.

**Two-role model:** `'customer'`, `'provider'`, `'admin'`.

**End-to-end marketplace loop:** customer browses -> cart -> submits quote request -> matching engine assigns providers -> provider submits quotation -> customer accepts -> customer marks complete -> customer reviews -> provider replies OR flags -> customer reads reply via notification deep-link.

**Three Web surfaces:**
- Customer: browse, cart, submit, dashboard, jobs, quotations, reviews, notifications, bell, account profile, media library
- Provider: dashboard, leads, lead detail, quotations, reviews, credits (v26), subscription (v26), notifications, profile editor, bell, checkout return/cancel (v26 -- moved to provider routes)
- Admin: **NOT YET BUILT** (Phase 13c) -- biggest remaining front-end gap. API module exists at `apps/api/src/modules/admin/` but no web console.

**Admin design decision (locked):** admin is ONE responsive surface for desktop + mobile.

---

## 2. TECH STACK

**Frontend (Web):** Next.js 16 (App Router, Turbopack) + TypeScript + Vanilla CSS Modules + `@businessplus/ui-tokens`. React 19. Local dev on Node v24.

**Frontend (Mobile):** React Native + Expo -- Phase 15, not started.

**Backend:** Node + Express 4 + TS -> Vercel Functions (Hobby, 10s cap). Worker: Node + BullMQ + ioredis (TCP) -> Railway/Render.

**Data:** MongoDB + Mongoose 8 (Atlas M0). Cache: Upstash Redis (HTTP) -- placeholder, disabled. Queue: Upstash Redis (TCP/ioredis) -- live. Media: Cloudinary -- LIVE for reads AND writes.

**Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0 (GIS ID-token flow). bcryptjs cost 10.

**Payments:** PayPal REST via raw fetch. `PAYPAL_MODE` sandbox|live. **Payment UI + pricing catalog SHIPPED v26.**

**Email:** `nodemailer` (direct SMTP). Resend via SMTP relay (`smtp.resend.com:587`).

**GeoIP:** Vercel native headers. Web-side fallback chain in `apps/web/src/proxy.ts`.

**Uploads:** Cloudinary signed uploads + read URL builder + media registry.

---

## 3. FOLDER STRUCTURE (v26 DELTAS MARKED)

```
businessplus/
├── package.json / tsconfig.base.json / .env / .env.example
├── handoff_v26.md                        <- THIS FILE
├── handoff_v25.md                        <- DELETE
│
├── packages/
│   ├── shared-types/
│   │   └── src/
│   │       ├── pricing.ts                    NEW v26
│   │       ├── index.ts                      REVISED v26 (added ./pricing)
│   │       └── payment.ts                    REVISED v26 (pricingCatalogVersion)
│   ├── shared-config/
│   └── ui-tokens/
│
└── apps/
    ├── api/
    │   └── src/
    │       ├── routes/index.ts
    │       ├── shared/
    │       │   ├── core/  middleware/  moderation/  queue/
    │       │   ├── models/
    │       │   │   ├── PricingCatalog.model.ts       NEW v26
    │       │   │   └── Order.model.ts                REVISED v26 (pricingCatalogVersion)
    │       │   └── types/express.d.ts
    │       ├── modules/
    │       │   ├── admin/                             (exists, unread -- INVENTORY NEEDED)
    │       │   ├── auth/  cart/  catalog/  geo/  matching/
    │       │   ├── notification/  provider/  quotation/
    │       │   ├── quote-request/  review/  subscription/  upload/
    │       │   └── payment/
    │       │       ├── payment.routes.ts             REVISED v26 (GET /catalog)
    │       │       ├── payment.controller.ts         REVISED v26 (getPricingCatalog + FLOW_ROUTES)
    │       │       ├── payment.service.ts            REVISED v26 (reads from catalog)
    │       │       ├── payment.repository.ts         REVISED v26 (InsertOrderInput.pricingCatalogVersion)
    │       │       ├── pricing.repository.ts         NEW v26
    │       │       ├── pricing.service.ts            NEW v26 (with SUBSCRIPTION_SUPPORTED_CURRENCIES guard)
    │       │       ├── paypal-webhook.service.ts     (unchanged)
    │       │       └── paypal.client.ts              (unchanged)
    │       └── scripts/
    │           ├── seed-pricing.ts                   NEW v26 (production seed)
    │           ├── inspect-providers.ts              NEW v26 (read-only)
    │           ├── inspect-failed-transaction.ts     NEW v26 (read-only)
    │           ├── inspect-order.ts                  NEW v26 (read-only)
    │           ├── switch-provider-city.ts           NEW v26 (dev, NODE_ENV guard)
    │           ├── switch-catalog-currency.ts        NEW v26 (dev, NODE_ENV guard)
    │           └── seed-geo.ts  seed-config.ts  seed-admin.ts  seed-catalog.ts
    │
    ├── worker/                           (unchanged)
    │   └── src/jobs/
    │       ├── auto-complete.job.ts
    │       ├── maintenance.job.ts
    │       ├── matching.job.ts
    │       └── notification.job.ts
    │
    ├── web/
    │   └── src/
    │       ├── proxy.ts
    │       ├── lib/
    │       │   ├── api.ts  session.ts  auth.ts  catalog.ts  cities.ts
    │       │   ├── cart.ts  address.ts  cloudinary.ts  cloudinary-url.ts
    │       │   ├── quotation.ts  quote-request.ts  review.ts  notifications.ts
    │       │   ├── provider.ts  format.ts
    │       │   ├── currency.ts                       NEW v26 (formatMoney)
    │       │   ├── payments.ts                       REVISED v26 (fetchPricingCatalog + fetchOrders + fetchOrder)
    │       │   ├── media.ts  media-client.ts
    │       │   └── actions/
    │       │       ├── auth.action.ts  notification.action.ts  review.action.ts
    │       │       ├── quote-request.action.ts  provider.action.ts  quotation.action.ts
    │       │       ├── media.action.ts
    │       │       └── payment.action.ts             NEW v26 (createCreditPurchaseCheckout + createSubscriptionCheckout)
    │       ├── app/
    │       │   ├── api/uploads/{sign,mine}/route.ts
    │       │   └── (marketing)/
    │       │       ├── (standard)/
    │       │       │   ├── account/
    │       │       │   │   ├── orders/                NEW v26 (list; no [id] yet)
    │       │       │   │   ├── media/  profile/
    │       │       │   ├── dashboard/  ...
    │       │       └── provider/
    │       │           ├── checkout/
    │       │           │   ├── return/  cancel/       NEW v26 (moved from (standard)/checkout)
    │       │           ├── credits/                   NEW v26
    │       │           ├── subscription/              NEW v26
    │       │           ├── leads/  notifications/  profile/
    │       │           ├── quotations/  reviews/
    │       │           ├── layout.tsx                 REVISED v26 (added SiteFooter + layout.module.css)
    │       │           └── layout.module.css          NEW v26 (.shell + .main)
    │       └── components/
    │           ├── MarketingHeader.tsx / .module.css
    │           ├── shared/...
    │           ├── dashboard/
    │           │   ├── JobRow.tsx
    │           │   ├── OrderRow.tsx / .module.css    NEW v26
    │           │   └── ...
    │           ├── marketing/
    │           │   ├── SiteFooter.tsx                (contains 10 dead links -- see Section 29)
    │           │   └── ...
    │           └── provider/
    │               ├── ProviderHeader.tsx / .module.css   REVISED v26 (Buy Credits + Subscription menu items)
    │               ├── CreditsPurchaseForm.tsx / .module.css  NEW v26 (props-driven)
    │               ├── SubscriptionTiers.tsx / .module.css    NEW v26 (props-driven)
    │               └── ...
    │
    └── mobile/                           skeleton - Phase 15
```

---

## 4. PHASE COMPLETION STATUS

### COMPLETE

- Phases 0-13b (API + worker)
- Phase 14 customer Web
- Provider Web surface
- Full review system end-to-end
- Notification system
- Cloudinary reads + writes
- Slice C -- Media Library / Asset Registry (v25)
- **Payment Capture UI (v26)**
- **Per-Country Pricing Architecture (v26)**
- **Order pricingCatalogVersion snapshot (v26)**
- **Provider footer restored on all provider pages (v26)**
- **Checkout return/cancel moved under provider route group (v26)**
- **PayPal sandbox outbound flow verified (v26)**

### NOT STARTED

- **Admin Web Console (Phase 13c)** -- biggest remaining gap. API module exists; no web UI.
- **Content/Page CMS** -- no `Page` model, no admin content editor. The 10 footer links are 404s.
- **Order detail page** -- `/account/orders/[id]` missing
- **Provider public profile** -- no `/providers/[id]` route
- **Account addresses page** -- `/account/addresses` missing (404 from cart submit)
- **Webhook fulfillment verification** -- needs ngrok or public deploy
- **PayPal plan provisioning for NPR/USD** -- 12 plans needed for multi-currency subs
- **Order reconciliation sweep** -- referenced throughout payment code, not built
- **Media library purge sweep** -- soft-deleted assets never hard-purge
- **Legacy Cloudinary assets backfill** -- assets uploaded before v25 have no MediaAsset row
- **Phase 8.5 Worker extraction** -- worker deep-imports from API in 4 jobs
- **Phase 15 Mobile**

---

## 5. ROUTE AGGREGATOR (API)

`apps/api/src/routes/index.ts`. `/payments` mount now exposes `GET /payments/catalog` in addition to the v25 surface. Global `optionalAuthenticate` + `geoContext` unchanged.

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. public - auth - provider - customer - admin

**Auth, Geo & Address, Catalog, Cart, Quote Requests, Provider, Admin, Customer Quotations, Reviews, Notifications, Uploads:** unchanged from v25.

**Payments (v26 revised):**
- POST `/payments/credits/purchase` (provider-auth)
- POST `/payments/subscriptions/checkout` (provider-auth)
- **GET `/payments/catalog` (auth, any role) -- NEW v26**
- GET `/payments/orders` (auth)
- GET `/payments/orders/:id` (auth)
- POST `/payments/webhook` (public)
- GET `/payments/return/:flow/:orderId` (public -- redirects to `/provider/checkout/return?...`)
- GET `/payments/cancel/:flow/:orderId` (public -- redirects to `/provider/checkout/cancel?...`)

---

## 7. WIRE CONTRACTS (KEY DTOs)

**Envelope, Pagination, Money, Review, QuotationCustomerRow:** unchanged.

**NEW v26 -- Pricing:**

```ts
type TaxMode = 'inclusive' | 'exclusive';

interface TaxConfiguration {
  readonly mode: TaxMode;
  readonly rateBasisPoints: number;  // 100 = 1%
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

type PricingUnavailableReason =
  | 'COUNTRY_NOT_CONFIGURED'
  | 'CATALOG_MISSING'
  | 'FEATURE_DISABLED';

type CreditPurchaseAvailability =
  | { enabled: true;  packs: readonly CreditPackOption[] }
  | { enabled: false; reason: PricingUnavailableReason; message: string };

type SubscriptionAvailability =
  | { enabled: true;  tiers: readonly SubscriptionTierPricing[] }
  | { enabled: false; reason: PricingUnavailableReason; message: string };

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

function isCatalogResolved(c): c is c & {
  countryCode: string; countryName: string; currency: CurrencyCode;
  tax: TaxConfiguration; version: number; activatedAt: string;
}

function computeIncludedTax(amountMinor, tax): number;
function computeTaxToAdd(amountMinor, tax): number;
```

**REVISED v26 -- Order:**
```ts
interface Order {
  // ... unchanged fields ...
  readonly pricingCatalogVersion: number | null;
  // null for legacy orders AND future job_payment orders.
  // Positive integer for credit_purchase and subscription created after v26.
}
```

---

## 8. ENVIRONMENT VARIABLES

**API + Worker required:** unchanged.

**Cloudinary:** unchanged.

**Google OAuth, Email, Web base URL:** unchanged.

**PayPal (v26 status):**
```
PAYPAL_MODE=sandbox
PAYPAL_CLIENT_ID=<real sandbox credential>
PAYPAL_CLIENT_SECRET=<real sandbox credential>
PAYPAL_WEBHOOK_ID=your-paypal-webhook-id       # placeholder -- localhost cannot receive webhooks
PAYPAL_PLAN_ID_LIMITED_MONTHLY=<set>
PAYPAL_PLAN_ID_LIMITED_QUARTERLY=<set>
PAYPAL_PLAN_ID_LIMITED_YEARLY=<set>
PAYPAL_PLAN_ID_FULL_MONTHLY=<set>
PAYPAL_PLAN_ID_FULL_QUARTERLY=<set>
PAYPAL_PLAN_ID_FULL_YEARLY=<set>
```

**No NPR/USD plan IDs yet** -- subscriptions are AED-only until PayPal dashboard plans are provisioned for other currencies.

---

## 9. TEST DATA & CREDENTIALS

**Local DB providers:** 8 provider accounts, all currently in Dubai (AE).
- `provider1@test.local` -- **Aisha Al Mansoori** (used as the test provider in v26)
- Others unchanged from v25

**PayPal sandbox:**
- Business (merchant) account: `sb-dntjv5250186@business.example.com`
- Buyer (personal) account: `sb-pggfo201324@personal.example.com` -- password set by user
- App: `Inteligo LLC` (client ID + secret in `.env`)
- New account (created v26, unused): `sb-gnwhc52622243@business.example.com`

---

## 10-21. PRIOR SLICES

**All prior slices** (Notifications, Provider Web, Customer Review, Google OAuth, Cloudinary Reads, Media Library, Hardening, Quotation PDF Fix, etc.) are unchanged. Refer to v25 handoff.

---

## 22. PAYMENT CAPTURE UI (SHIPPED v26)

### Why the slice existed

Before v26, the entire checkout flow lived in backend code but had no Web UI. Providers could not purchase credits or subscribe.

### What shipped

| File | Purpose |
|---|---|
| `lib/payments.ts` | `fetchOrders`, `fetchOrder`, `fetchPricingCatalog` |
| `lib/currency.ts` | `formatMoney(Money)` |
| `lib/actions/payment.action.ts` | `createCreditPurchaseCheckout`, `createSubscriptionCheckout` Server Actions |
| `components/dashboard/OrderRow.tsx` + CSS | Order history row |
| `app/(marketing)/(standard)/account/orders/page.tsx` + CSS | Order history page (paginated) |
| `components/provider/CreditsPurchaseForm.tsx` + CSS | Credits selector (data-driven) |
| `app/(marketing)/provider/credits/page.tsx` + CSS | Buy Credits page |
| `components/provider/SubscriptionTiers.tsx` + CSS | Tier selector (data-driven) |
| `app/(marketing)/provider/subscription/page.tsx` + CSS | Subscription page |
| `components/provider/ProviderHeader.tsx` | REVISED -- added "Buy Credits" + "Subscription" menu items |

**Key design:** every form is props-driven. No hard-coded prices anywhere in the client. The Server Component fetches `GET /payments/catalog` and passes `packs` / `tiers` / `currency` down.

---

## 23. PER-COUNTRY PRICING ARCHITECTURE (SHIPPED v26)

### Why the slice existed

Prices lived as TypeScript constants in `payment.service.ts`. Adding a new country meant a developer edit + redeploy. Nepal's buying power is 1/6 of UAE's, so flat FX conversion would price out the market. Prices must be market-tuned DATA, not code.

### The model

```
Country (currency lives here -- AED | NPR | USD | future INR, ...)
   |
   +-- PricingCatalog (one document per Country)
        - currency (denormalized from Country)
        - creditPacks: [{ size, amountMinor, popular }]
        - subscriptions: [{ tier, monthly, quarterly, yearly }]
        - tax: { mode, rateBasisPoints, label }
        - creditPurchaseEnabled: boolean
        - subscriptionEnabled: boolean
        - isActive: boolean
        - version: number        <- monotonic; bumped on every activation
        - activatedAt: Date
```

### The resolution chain

```
userId -> ProviderProfile.cityId -> City.countryId -> Country.currency
       -> PricingCatalog(countryId, isActive: true)
       -> prices in that currency
```

### What was shipped

| File | Role |
|---|---|
| `shared-types/src/pricing.ts` | Wire contracts |
| `shared-types/src/index.ts` | Re-export `./pricing` |
| `shared/models/PricingCatalog.model.ts` | Mongoose model |
| `modules/payment/pricing.repository.ts` | Data access |
| `modules/payment/pricing.service.ts` | Business logic + `SUBSCRIPTION_SUPPORTED_CURRENCIES` guard |
| `scripts/seed-pricing.ts` | Production seed (AE/AED full; NP/NPR credits-only; US/USD credits-only) |
| `payment.service.ts` | Both checkout functions read from catalog, no more constants |
| `payment.controller.ts` | New `getPricingCatalog` handler |
| `payment.routes.ts` | Register `GET /catalog` |

### Seed data (production values)

**UAE -- AED** (all features enabled):
| Pack | AED |
|---|---|
| 10 | 50 |
| 25 | 110 (popular) |
| 50 | 200 |

| Tier | Monthly | Quarterly | Yearly |
|---|---|---|---|
| Limited | 29 | 79 | 290 |
| Full | 99 | 269 | 990 |

Tax: `inclusive`, `500` bp (5%), `VAT`

**Nepal -- NPR** (credits-only, subscriptions disabled):
| Pack | NPR |
|---|---|
| 10 | 600 |
| 25 | 1,400 (popular) |
| 50 | 2,600 |

Tax: `inclusive`, `1300` bp (13%), `VAT`

**USA -- USD** (credits-only, subscriptions disabled):
| Pack | USD |
|---|---|
| 10 | 13 |
| 25 | 28 (popular) |
| 50 | 50 |

Tax: `exclusive`, `0` bp, `Sales tax`

### The subscription currency guard

Both read path (`pricing.service.resolvePricingForUser`) and write path (`payment.service.createSubscriptionCheckout`) enforce AED-only subscriptions. `SUBSCRIPTION_SUPPORTED_CURRENCIES = ['AED']`. When NPR/USD PayPal plans ship, add those currencies to that array -- one edit unlocks both paths.

---

## 24. ORDER pricingCatalogVersion SNAPSHOT (SHIPPED v26)

Every new Order snapshots which pricing catalog version priced it. Support can answer "why was this customer charged AED 99 when our records show AED 129?" -- the receipt carries the version.

**Files touched:**
- `Order.model.ts` -- new `pricingCatalogVersion: number | null` field + JSDoc + schema entry
- `shared-types/src/payment.ts` -- wire `Order.pricingCatalogVersion` added
- `payment.repository.ts` -- `InsertOrderInput.pricingCatalogVersion` REQUIRED (compile-time enforcement)
- `payment.service.ts` -- both checkout functions pass `catalog.version`; `toOrderView` maps it

**Nullability semantics:**
- `null` for legacy orders (pre-v26)
- `null` for future `job_payment` orders (priced by quotation, not catalog)
- positive integer for `credit_purchase` and `subscription` post-v26

---

## 25. PROVIDER FOOTER RESTORATION (SHIPPED v26)

The provider layout (`(marketing)/provider/layout.tsx`) did not render `<SiteFooter />`. When the checkout pages lived under `(standard)/checkout/` they inherited the customer footer accidentally; when we later moved them under `provider/`, the footer went away.

**Fix:** revised `provider/layout.tsx` to wrap children in a `.shell` flex container with `.main` flex:1, and render `<SiteFooter />` after the main landmark. Added `provider/layout.module.css` with the two shell classes.

---

## 26. CHECKOUT RETURN/CANCEL ROUTE MOVE (SHIPPED v26)

### The bug

`/checkout/return` and `/checkout/cancel` were placed under `(marketing)/(standard)/` -- the CUSTOMER route group. A provider who just paid for a credit pack landed on the return page and saw the customer chrome (search bar, "Start Now", "Change City"). The account dropdown was role-aware (showed PROVIDER badge) but the surrounding header and footer were marketing chrome.

### The fix (Option C -- split by role)

The two current flows (credit, subscription) are BOTH provider-initiated (`authorize('provider')`). So both should redirect to `/provider/checkout/*`. A future `job_payment` flow (customer-initiated) will redirect to `/checkout/*` -- the customer route that still exists for that purpose.

**Files moved:**
```
(marketing)/(standard)/checkout/return/page.tsx       -> (marketing)/provider/checkout/return/page.tsx
(marketing)/(standard)/checkout/return/page.module.css -> (marketing)/provider/checkout/return/page.module.css
(marketing)/(standard)/checkout/cancel/page.tsx       -> (marketing)/provider/checkout/cancel/page.tsx
(marketing)/(standard)/checkout/cancel/page.module.css -> (marketing)/provider/checkout/cancel/page.module.css
```

**Backend change:** `payment.controller.ts` now uses a typed `FLOW_ROUTES: Record<Flow, string>` map:
```ts
const FLOW_ROUTES: Readonly<Record<Flow, string>> = {
  credit: '/provider/checkout',
  subscription: '/provider/checkout',
};
```

When a new flow is added to the `Flow` union, the map fails the build until it is updated. This prevents silent misrouting.

---

## 27. PAYPAL SANDBOX FINDINGS

### What we verified end-to-end

The outbound checkout flow works against PayPal's sandbox:
1. Provider resolves to country AE -> currency AED
2. Catalog fetched, prices rendered
3. Click "Continue to PayPal" -> API creates Order + PaymentTransaction
4. API calls PayPal `/v2/checkout/orders` -> **200 OK**
5. Browser redirects to PayPal sandbox approval page
6. Buyer logs in, approves
7. PayPal redirects back to our API
8. API 302-redirects to `/provider/checkout/return?flow=credit&orderId=...`
9. Provider chrome renders, "Confirming your payment" state shows

**Order record verified:**
- `pricingCatalogVersion: 2` (or 4) -- snapshot working
- `total: 2800 minor / USD` -- matches catalog
- `paypalOrderId` attached from PayPal response
- `status: pending` -- awaits webhook
- One PaymentTransaction with `status: completed`
- Zero WebhookEvents (expected -- PayPal cannot reach localhost)

### The AED limitation

PayPal's SANDBOX rejects `AED` with `CURRENCY_NOT_SUPPORTED`, even for accounts created with `Country: AE`. Verified by creating a brand-new UAE Business sandbox account -- it defaults to `USD` balance and rejects AED.

**This is a sandbox limitation, not a production one.** PayPal UAE production accounts process AED normally.

**Workaround used for testing:** `switch-catalog-currency.ts AE USD` swaps the UAE PricingCatalog to USD values temporarily. After testing, `switch-catalog-currency.ts AE AED` reverts.

### What was NOT verified

**Webhook fulfillment.** PayPal cannot reach `localhost:5000`, so `PAYPAL_WEBHOOK_ID` was never used and no webhook event was ever received. This means:
- We have not verified the webhook signature check works
- We have not verified credits are granted on `PAYMENT.CAPTURE.COMPLETED`
- We have not verified the Order flips to `fulfilled`

To verify, either:
- Run `ngrok http 5000`, register the tunnel URL in PayPal sandbox webhook config, retry the test
- Deploy the API to a public URL (Railway) and use that

---

## 28. VERIFICATIONS COMPLETED (v26)

| Flow | Result |
|---|---|
| AED prices for Dubai-registered provider | PASS |
| NPR prices for Kathmandu-registered provider (via switch-provider-city) | PASS |
| UAE subscription page shows tier cards | PASS |
| Nepal subscription page shows "Coming soon to Nepal" | PASS |
| Provider footer on all `/provider/*` pages | PASS |
| Order pricingCatalogVersion captured at checkout | PASS |
| Order.model compiles with required InsertOrderInput field | PASS |
| PayPal sandbox outbound flow with USD | PASS |
| Provider chrome renders on `/provider/checkout/return` | PASS |
| All 3 workspaces typecheck clean after every slice | PASS |

---

## 29. KNOWN GAPS INVENTORY (REAL, FROM DIRECT EXPLORATION)

This section is what the v25 handoff should have had: a real, evidence-based inventory of what exists and what doesn't, verified by directory listings -- not guesses.

### 29.1 Dead footer links (Tier 1 -- user-visible 404s)

`apps/web/src/components/marketing/SiteFooter.tsx` links to **10 destinations that do not exist** as routes:

| Footer link | Route | Status |
|---|---|---|
| Advertise on BusinessPlus | `/advertise` | MISSING |
| About | `/about` | MISSING |
| Join Us | `/join-us` | MISSING |
| Member Benefits | `/member-benefits` | MISSING |
| Terms of Use | `/legal/terms` | MISSING |
| Privacy Policy | `/legal/privacy` | MISSING |
| Posting Policy | `/legal/posting-policy` | MISSING |
| Help Desk | `/help` | MISSING |
| Contact | `/contact` | MISSING |
| FAQ | `/faq` | MISSING |

**Impact:** every page in the app renders these links. Every click is a 404.

**Design decision deferred:** build them as static React pages, OR build a Content CMS so non-technical operators manage them via admin. **Recommended: CMS.** See Section 31.

### 29.2 Feature gaps

| Feature | State | Evidence |
|---|---|---|
| Admin Web Console | No `/admin` routes in `apps/web/src/app` | `apps/api/src/modules/admin/` exists but unread |
| Provider public profile | No `/providers/[id]` route | Directory listing |
| Order detail page | No `/account/orders/[id]` | Directory listing |
| Account addresses page | No `/account/addresses` | Directory listing |
| Sign-up flow | Not seen | May exist under `(marketing)/(auth)` |
| Login page | Not seen | Same |

### 29.3 Backend / worker gaps

**Existing worker jobs (5):**
- `auto-complete.job.ts`
- `maintenance.job.ts`
- `matching.job.ts`
- `notification.job.ts`

**Missing worker jobs (referenced in code but not built):**
- **Order reconciliation sweep** -- referenced throughout `payment.service.ts` comments; cancels stale `pending` orders, retries unprocessed webhooks. Not built.
- **Media library purge sweep** -- Slice C documented this as pending; soft-deleted assets never hard-purge.
- **Legacy Cloudinary assets backfill** -- assets uploaded before v25 have no MediaAsset row; invisible to the picker.
- **Credit wallet purge / archival** -- no policy stated.

**Architectural debt:**
- **Phase 8.5 Worker extraction** -- worker deep-imports from `@businessplus/api/src/...` in 4 jobs. Any API refactor can break the worker.

### 29.4 Multi-currency subscription activation

Subscription billing requires **one PayPal plan per (currency, tier, period)**. Only AED plans exist. To activate NPR / USD subscriptions:
1. Create 12 new plans in PayPal's sandbox dashboard
2. Set 12 new env vars
3. Add `'NPR'` and `'USD'` to `SUBSCRIPTION_SUPPORTED_CURRENCIES` in `pricing.service.ts` AND `SUBSCRIPTION_SUPPORTED_CURRENCY` in `payment.service.ts`
4. Restructure `PAYPAL_PLAN_IDS` map to `Record<CurrencyCode, Record<SubscriptionTier, Record<BillingPeriod, string | undefined>>>`
5. Set `subscriptionEnabled: true` on the NP / US catalogs (via admin or a small script)

**Est:** ~1 session plus PayPal setup time.

### 29.5 A `job_payment` flow does not exist

The `OrderKind` union includes `'job_payment'`. The Order model comment says "Phase 11; the Order row exists now so the enum is stable, but no flow creates one yet." No checkout function, no controller route, no Web UI.

This is what a customer would use to pay a provider directly for a job. It's a real feature gap -- currently customers just "mark complete" without any payment orchestration.

**Est:** ~15-20 files across API + web + PayPal integration.

### 29.6 Payment provider abstraction

`PAYMENT_PROVIDERS = ['paypal']` is declared as a single-member union. Adding a second gateway (Stripe for cards, Adyen for EU) means touching:
- Order model
- PaymentTransaction model
- checkout functions
- webhook service
- every frontend surface that assumes PayPal

**Not urgent** but flag: the payment layer is currently PayPal-specific, not gateway-agnostic.

---

## 30. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0-13b complete on the API/worker side. Phase 14 complete on the customer side. Provider Web complete. Full review system end-to-end. Google OAuth, remember-me, forgot/reset. Cloudinary reads and writes fully shipped. Slice C (Media Library) shipped. **v26 shipped:** Payment Capture UI, Per-Country Pricing Architecture (Country -> PricingCatalog -> prices), Order pricingCatalogVersion snapshot, Provider footer restored, checkout routes moved under provider group. **PayPal sandbox outbound flow verified with USD** (AED rejected by sandbox -- not production -- due to PayPal tenant limitation; workaround script `switch-catalog-currency.ts` handles the swap). Next: **admin module inventory** (Section 31) then build the Content CMS + Admin Console backend, so non-technical operators can manage the 10 missing footer pages and the platform without a developer.

**Context budget:** Start a fresh chat every 8-12 files. Re-paste this document at the top of each new chat.

**Four running processes required:** API (T1), Web (T2), Worker (T3), Scratch (T4).

**Restart rules:** After API controller / service / model / route change -> restart T1. After Web layout / Server Component / Server Action change -> restart T2. After Worker job change -> restart T3.

**Next handoff trigger:** After Content CMS + first wave of Admin Console endpoints ship. Produce `handoff_v27.md`.

**Pre-launch hardening queue (must be cleared before platformMode flips to monetized):**
1. Webhook fulfillment verification (needs ngrok or public API URL)
2. Content CMS + Footer pages (10 dead links)
3. Admin Console -- Country/City CRUD
4. Admin Console -- PricingCatalog editor
5. Admin Console -- Provider verification workflow
6. Admin Console -- Moderation queue (resolve flagged reviews)
7. Admin Console -- User management (suspend, role change)
8. Admin Console -- PlatformConfig toggles (platformMode flip, etc.)
9. Admin Console -- Order refund / manual fulfillment actions
10. Order detail page (`/account/orders/[id]`)
11. Provider public profile (`/providers/[id]`)
12. Account addresses page (`/account/addresses`)
13. Order reconciliation worker job
14. Media library purge worker job
15. Email deliverability (Resend domain verification)
16. Deployment (Vercel + Railway/Render + Google OAuth origins)
17. Google OAuth origins for prod domain
18. Custom 404 / 500 / error boundary pages

---

## 31. NEXT SESSION START HERE

The next session's first task is **an inventory of `apps/api/src/modules/admin/`**. The module exists -- I have never read a single file in it.

**Step 1 -- inventory the admin module:**
```powershell
Get-ChildItem 'apps\api\src\modules\admin' -Recurse -File | Select-Object FullName
```

**Step 2 -- read the module's routes to see what endpoints exist:**
```powershell
Get-Content 'apps\api\src\modules\admin\admin.routes.ts' -ErrorAction SilentlyContinue
```

**Step 3 -- decide backend architecture**

Based on what we find, we likely need one or more of the following backend modules:

| Backend module | Purpose | Rough size |
|---|---|---|
| **Content/Page CMS** | Page model + CRUD endpoints + rich-text field | 4-6 files |
| **Admin -- Country/City CRUD** | Full lifecycle for markets | 3-5 files |
| **Admin -- PricingCatalog CRUD** | Editor for prices + feature toggles | 3-5 files |
| **Admin -- User management** | List users, suspend, role change | 4-6 files |
| **Admin -- Provider verification** | Approve / reject providers | 3-5 files |
| **Admin -- Moderation queue** | Resolve flagged reviews | 3-5 files |
| **Admin -- Order refunds** | Trigger refunds via PayPal | 4-6 files |

**Step 4 -- build the backend, one module at a time.** Each module: model + repository + service + controller + routes. Typecheck + verify at each step. No batching.

**Step 5 -- then the admin console frontend.** Now that backends exist, build the UI that consumes them.

**Step 6 -- then the 10 footer pages go live via admin.** Not as static React files.

---

## 32. LESSONS LEARNED (v26 ADDITIONS)

**362. When a handoff says "Phase X is complete", do not assume the whole surface is complete.** Phases 0-13b were listed as complete in v25, but the v26 session discovered that the entire payment Web UI (an essential part of the marketplace loop) was never built. "Complete" in a phase list means "the phase's stated deliverables are done" -- it does not mean "the feature is usable".

**363. A folder move through a route group with parentheses changes the LAYOUT, not just the URL.** Placing checkout pages under `(marketing)/(standard)/checkout/` silently inherited the customer chrome, but the URL `/checkout/return` looked correct. The bug was invisible until the pixel level. When moving a page across route groups, verify which `layout.tsx` is now the nearest ancestor.

**364. Prices are data. Full stop.** The v25 architecture held `CREDIT_PACKS` as a TypeScript constant inside `payment.service.ts`. Adding a new country required editing code, running typecheck, opening a PR, and waiting for deploy. The v26 architecture moved prices to a MongoDB `PricingCatalog` collection keyed by Country. Adding a country is now a seed + admin action. This is the correct shape for any multi-market product.

**365. A per-country feature toggle is a better primitive than a per-product one.** The v26 slice added `creditPurchaseEnabled` and `subscriptionEnabled` as booleans on the PricingCatalog document. This lets Nepal launch with credits-only (subscriptions disabled) while UAE launches with both. A single global flag would force all markets to progress in lockstep -- the exact opposite of what a staged rollout needs.

**366. A typed `Record<Flow, string>` beats an inline conditional in a routing decision.** The controller's `buildFrontendRedirectUrl` originally did `flow === 'credit' ? '/checkout/return' : '/checkout/cancel'` -- it silently routed any future flow to the customer prefix. The v26 fix uses `FLOW_ROUTES: Record<Flow, string>` so a new `job_payment` flow fails the build until the map is updated. Compile-time exhaustiveness beats runtime correctness.

**367. A change to the shape of `insertOrder` input should be REQUIRED, not optional.** When `pricingCatalogVersion` was added to Orders, making it optional (with a `null` default) would let a future caller forget it silently. Making it required means every call site must consciously pass a value or an explicit `null`. The compiler becomes the safety net for the snapshot contract.

**368. PayPal's sandbox rejects AED. This is a sandbox limitation, not a production one.** Verified twice: existing 2021 Inteligo account and a freshly-created 2026 UAE Business account both refuse AED with `CURRENCY_NOT_SUPPORTED`. PayPal UAE production accounts process AED normally. The test workaround is `switch-catalog-currency.ts AE USD` which swaps the catalog to USD for the duration of the test.

**369. Webhook verification cannot happen on localhost.** PayPal's servers cannot reach `127.0.0.1`. Fulfillment (the side effect that grants credits after payment) is webhook-driven. Any test that requires webhook fulfillment must run through ngrok or a deployed environment. This is not a code issue -- it is a fundamental architecture property.

**370. The correct sequence is backend -> admin -> content, not content -> admin -> backend.** Building 10 static footer pages as React components today means every future legal or marketing edit requires a developer. Building the content CMS backend first means non-technical operators manage those pages forever. This is the same discipline that says "prices are data" -- the content an admin will edit should be modelled as data from day one.

**371. Verify "known gaps" with directory listings before prioritising them.** The v25 handoff listed 20+ known issues but did not include a footer link audit. A single `Get-ChildItem 'apps\web\src\app' -Recurse -Directory` command reveals that 10 footer links point to non-existent routes -- a bigger visible gap than several items the handoff ranked higher. Direct exploration beats handoff memory every time.

**372. When a user pushes back on a priority, do not defend the earlier plan. Re-inventory with evidence.** The v26 session initially rushed toward "launch prep" as if the platform were ready to ship. The user correctly pointed out that backend completeness and content pages came first. The right response was to run three directory listings and rebuild the priority order from evidence. The instinct to defend the existing narrative is wrong.

---

## 33. CRITICAL RULES (CARRIED FROM v25)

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

### JSDoc Comment Rules -- CRITICAL

**Never write `*/` inside a `/* ... */` comment.**
**Never use non-ASCII box-drawing or punctuation in file headers.** Use `--` instead of em-dash.

### CSS Module Rules

- `styles.X` resolves to `string | undefined` under `noUncheckedIndexedAccess`. JSX accepts this.
- Every class referenced in TSX must exist in companion `.module.css`.
- **Removing a CSS class requires grepping the TSX first.**

### Server Action Rules

- ONLY async functions may be exported.
- Cookie writes via `cookies()` -- Server Actions and Route Handlers only.
- Server Actions must call `revalidatePath('/', 'layout')` on success.
- **Failure shape is `{ success: false; error: string; code: string | null; errors?: readonly string[] }`.** The field is `error`, NOT `message`. (Note: `quote-request.action.ts` and `payment.action.ts` use `message` -- the codebase is inconsistent. When in doubt, match the local exemplar.)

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
- **Recalculate relative import depth on every file move.**
- Server Component default; Client Component opt-in with `'use client'`.
- Always declare `border` explicitly on `<button>` elements.
- `<body suppressHydrationWarning>` on the root layout.
- Do NOT use `redirect()` from a Server Action if the caller wraps in try/catch.
- Layouts that read per-request state need `export const dynamic = 'force-dynamic'`.
- No `React.cache()` on user-scoped data that changes mid-session.
- Use `useState<boolean>` for pending flags in forms, not `useTransition`.
- Native `<select>` dropdown positioning is browser-controlled.

### Session Workflow

- Four terminals: API (T1), Web (T2), Worker (T3), Scratch (T4)
- Password reset URL appears in Terminal 3 (worker), NOT Terminal 1 (API)
- After API controller / service / model / route change -> restart T1
- After Web layout / Server Component / Server Action change -> restart T2
- After Worker job change -> restart T3

---

*End of handoff v26.0. Payment Capture UI, Per-Country Pricing Architecture, and Order pricingCatalogVersion all shipped and verified. PayPal sandbox outbound flow verified (with USD -- sandbox rejects AED as a tenant limitation). Checkout routes moved under provider group so providers see the correct chrome. Provider footer restored on all provider pages. Known gaps inventory (Section 29) is the real state of the platform -- not a handoff memory. Next session starts with the admin module inventory, then builds the Content CMS + Admin Console backend before any footer pages ship. Critical rules: one file per turn; verify every step with typecheck; a folder move across route groups changes the layout, not just the URL; prices are data; per-country feature toggles beat global ones; a typed Record<Flow, string> beats an inline conditional; insertOrder.pricingCatalogVersion is required, not optional; PayPal sandbox rejects AED -- use the switch-catalog-currency script; webhook verification needs ngrok or a public deploy; backend -> admin -> content is the correct build order; verify "known gaps" with directory listings before prioritising them. Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, nothing else in the message.*