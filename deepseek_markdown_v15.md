# BusinessPlus — Context Handoff File v15.0

> Paste this entire document at the top of a new chat session to resume work without losing context.
> Version: 15.0 | Last updated: End of Phase 12 — notification subsystem + maintenance sweeps complete.
> Save as `handoff_v15.md` at the repo root. Delete `handoff_v14.md`. This is the ONLY handoff file you need.

---

## TABLE OF CONTENTS

1. Project Vision & Architecture
2. Tech Stack
3. Folder Structure
4. Phase Completion Status
5. Route Aggregator (Critical)
6. Full API Endpoint Inventory
7. Wire Contracts (Key DTOs)
8. Environment Variables
9. Test Data & Credentials
10. Phase 5 Smoke Test Playbook
11. Phase 6 Moderation Pipeline
12. Phase 7 Matching Engine & Worker
13. Phase 8.1 Provider Onboarding
14. Phase 8.2 Provider Lead Endpoints
15. Phase 8.3 Admin Matching Rerun
16. Phase 8.4 Subscription + Credit Subsystem
17. Phase 9 Quotation Subsystem
18. Phase 10 Payment Subsystem
19. Phase 11 Review Subsystem
20. Phase 12 Notification + Maintenance Subsystem (NEW)
21. Seed Commands
22. Known Issues / Open Items
23. Next Immediate Steps
24. Codebase Rules (Hard Constraints)
25. Critical Lessons From Phases 1–12
26. Development Workflow (PowerShell Recipes)
27. Locked Architectural Decisions
28. Resume Instructions

---

## 1. PROJECT VISION & ARCHITECTURE

BusinessPlus is a geo-targeted, multi-city service provider marketplace and lead-generation platform (Amazon-style: one brand, many cities/countries — NOT white-label multi-tenant). Customers post quote requests for local services; verified providers compete to respond. Launch markets: Dubai, Abu Dhabi, Kathmandu, NYC. Free launch to validate PMF, then flip monetization via a single `platformMode` toggle — no redeploy.

Core flow: browse catalog → add to cart → submit as quote request → matching engine assigns up to 3 providers/item async → providers respond with quotations → customer awards winner → PayPal captures payment → customer marks job complete (or auto-completes after 7 days) → review subsystem captures rating + feedback → provider aggregate updates. Every state change fans out to the notification subsystem.

---

## 2. TECH STACK

**Frontend:** Next.js (App Router) + TS + Vanilla CSS (no Tailwind) — Phase 14. React Native + Expo — Phase 15. Tokens: `@businessplus/ui-tokens`.

**Backend:** Node + Express 4 + TS → Vercel Functions (Hobby, 10s cap). Worker: Node + BullMQ + ioredis (TCP) → Railway/Render. Queues: BullMQ + Upstash Redis.

**Data:** MongoDB + Mongoose 8 (Atlas M0, replica set, transactions). Cache: Upstash Redis via `@upstash/redis` (HTTP/REST) — placeholder, non-fatal. Queue transport: Upstash Redis via `ioredis` (TCP) — live. Media: Cloudinary (URL builder pending). OCR: OCR.space behind `ENABLE_OCR_SCAN`.

**Auth:** JWT (access 15m + refresh 30d rotation with reuse detection) + Google OAuth 2.0. bcryptjs cost 10 with `needsRehash()`. Google flow: OIDC ID token verification. **Payments:** PayPal REST directly (raw fetch, no SDK). `PAYPAL_MODE` sandbox/live.

**Email:** `nodemailer` (direct SMTP, no external provider). Env-optional — with `SMTP_HOST` unset the pipeline logs to stdout (console fallback). See §20 for the fallback contract.

**GeoIP:** Vercel native headers. Fallback: query param → `X-City-Id` header → user default address → IP city → IP country → `PlatformConfig.defaultCitySlug`.

---

## 3. FOLDER STRUCTURE

```
businessplus/
├── package.json / package-lock.json / tsconfig.base.json
├── .gitignore / .prettierrc / eslint.config.mjs / .editorconfig / .env / .env.example
├── handoff_v15.md                     ← THIS FILE
│
├── packages/
│   ├── shared-types/                  ✅ COMPLETE (21 files, zero-runtime)
│   │   └── src/
│   │       ├── api.ts, auth.ts, cart.ts, catalog.ts, currency.ts, events.ts, geo.ts
│   │       ├── index.ts               ← barrel
│   │       ├── matching.ts, moderation.ts
│   │       ├── notification.ts        ← + 'welcome', 'lead_digest' (Phase 12)
│   │       ├── payment.ts, platform-config.ts, provider.ts
│   │       ├── queues.ts              ← + send_lead_digest (Phase 12)
│   │       ├── quotation.ts, quote-request.ts
│   │       ├── review.ts              ← + Phase 11 additions
│   │       └── subscription.ts
│   ├── shared-config/                 ✅ COMPLETE (9 files)
│   └── ui-tokens/                     ✅ COMPLETE (6 files)
│
└── apps/
    ├── api/                           ✅ PHASES 1–12 COMPLETE
    │   ├── package.json / tsconfig.json / vercel.json
    │   ├── api/index.ts
    │   └── src/
    │       ├── app.ts                 ← rawBody verify callback (Phase 10)
    │       ├── index.ts
    │       ├── routes/index.ts        ← MOUNTS ALL FEATURE ROUTERS
    │       ├── config/{env,database,redis}.ts
    │       ├── shared/
    │       │   ├── core/{ApiError,ApiResponse,asyncHandler}.ts
    │       │   ├── middleware/
    │       │   │   ├── errorHandler.ts, notFound.ts, requestContext.ts
    │       │   │   ├── validate.ts
    │       │   │   ├── authenticate.ts   ← + optionalAuthenticate, requireAuth
    │       │   │   ├── authorize.ts
    │       │   │   └── geoContext.ts
    │       │   ├── moderation/moderate.ts
    │       │   ├── queue/bullmq-producer.ts
    │       │   ├── models/
    │       │   │   ├── User, Country, City, Address, money.schema
    │       │   │   ├── Category, Service, ServiceArea, Banner
    │       │   │   ├── Cart, QuoteRequest (← Phase 11 fields), Counter
    │       │   │   ├── ModerationLog, LeadAssignment, LeadEvent
    │       │   │   ├── ProviderProfile, Subscription
    │       │   │   ├── CreditWallet, CreditLedger, PlatformConfig
    │       │   │   ├── Quotation, Order, PaymentTransaction, WebhookEvent
    │       │   │   └── Review.model.ts               ← Phase 11
    │       │   └── types/express.d.ts               ← rawBody (Phase 10)
    │       ├── modules/
    │       │   ├── auth/ geo/ address/ catalog/ cart/         ✅
    │       │   ├── quote-request/     ✅ (+ completion endpoint, Phase 11)
    │       │   ├── matching/          ✅ (+ notification enqueue, Phase 12)
    │       │   ├── provider/ admin/   ✅
    │       │   ├── subscription/      ✅ Phase 8.4 (File 8 still deferred)
    │       │   ├── quotation/         ✅ Phase 9 (+ notification enqueue, Phase 12)
    │       │   ├── payment/           ✅ Phase 10
    │       │   ├── review/            ✅ Phase 11 (+ notification enqueue, Phase 12)
    │       │   └── notification/      ✅ Phase 12 NEW
    │       │       ├── notification.templates.ts    ← 13 pure renderers
    │       │       └── notification.service.ts      ← 13 resolvers + dispatcher
    │       └── scripts/
    │           ├── seed-admin / seed-geo / seed-catalog / seed-providers / seed-config
    │           ├── smoke-credits.ts            ← 41/41
    │           ├── smoke-quotation.ts          ← 31/31
    │           ├── smoke-quotation-customer.ts ← 36/36
    │           ├── smoke-payment.ts            ← 33/33
    │           ├── smoke-review.ts             ← 51/51
    │           └── smoke-notification.ts       ← 46/46 (Phase 12)
    │
    ├── worker/                        ✅ PHASE 7 + 8.3 + 11 + 12
    │   └── src/
    │       ├── index.ts               ← 3 workers + 6 schedules + 2 boot sweeps
    │       ├── config/{env,database,redis}.ts
    │       ├── lib/logger.ts
    │       └── jobs/
    │           ├── matching.job.ts
    │           ├── auto-complete.job.ts         ← Phase 11
    │           ├── notification.job.ts          ← Phase 12
    │           └── maintenance.job.ts           ← Phase 12 (5 sweeps)
    │
    ├── web/                           ⏳ skeleton
    └── mobile/                        ⏳ skeleton
```

---

## 4. PHASE COMPLETION STATUS

### ✅ Phases 0–11 — Complete and verified
- smoke-credits 41/41 · smoke-quotation 31/31 · smoke-quotation-customer 36/36 · smoke-payment 33/33 · smoke-review 51/51
- Details unchanged from v14 §4.

### ✅ Phase 12 — Notification + Maintenance Subsystem (COMPLETE)

**Delivered (17 files across 9 sub-turns):**

1. **`shared-types/src/notification.ts`** 🔁 — added `'welcome'` then `'lead_digest'` to `NotificationType`. Every pre-existing export preserved.
2. **`shared-types/src/queues.ts`** 🔁 — added `'notifications.send_lead_digest'` job name + `SendLeadDigestJob` payload + map entry.
3. **`modules/notification/notification.templates.ts`** 🆕 — 13 pure renderer functions. HTML wrapper is one shared `wrapHtml()`; every template returns `{ subject, body, html, deepLink }`. Zero I/O.
4. **`modules/notification/notification.service.ts`** 🆕 — 13 `resolve<Name>Data(payload)` functions + `sendNotification(job)` dispatcher. Lazy-cached nodemailer transporter with console fallback. `SendNotificationResult.channel` is `'email' | 'console-fallback' | 'skipped'`.
5. **`worker/src/jobs/notification.job.ts`** 🆕 — thin BullMQ consumer. Delegates to the API service via deep import.
6. **`worker/src/jobs/maintenance.job.ts`** 🆕 — 5 sweep handlers: `expire_leads`, `expire_quotations`, `expire_quote_requests`, `cleanup_abandoned_carts`, `send_lead_digests`.
7. **`worker/src/index.ts`** 🔁 — new `notifications` queue + 6 cron schedules + 2 boot sweeps (auto-complete + digest).
8. **`matching.service.ts`** 🔁 — `enqueueLeadAssignedNotifications` fires one `send_lead_assigned` per new assignment after insert.
9. **`quotation.service.ts`** 🔁 — `enqueueQuotationSubmittedNotification` fires after step 17 (post-charge, post-transition).
10. **`quotation-customer.service.ts`** 🔁 — `enqueueQuotationDecisionNotifications` fires after the accept cascade (winner first, then losers).
11. **`review.service.ts`** 🔁 — `enqueueReviewPublishedNotification` (createReview, published only) + `enqueueReviewReplyNotification` (replyToReview).
12. **`scripts/smoke-notification.ts`** 🆕 — **46/46 passing**. T1–T17 (see file header).

**Architecture delivered:**
- **Producer/consumer split.** API services enqueue; the `notifications` worker consumes. No service sends email inline — a mail outage queues retries instead of blocking an HTTP request.
- **Two postures, both non-fatal.** Every enqueue site is wrapped in try/catch with a `console.warn` log; a Redis blip does not roll back the underlying DB write. The notification is a nudge, not a gate.
- **Resolve-at-consume-time.** Payloads carry pointers (ids), not snapshots. The resolver re-queries live entities at dispatch — a delayed job never sends a stale message.
- **Console fallback.** With `SMTP_HOST` unset, `sendEmail` logs the rendered email to stdout and returns `'console-fallback'`. The whole pipeline is exercisable end-to-end without an SMTP account.
- **Producer-not-mutator sweeps.** `handleSendLeadDigests` enqueues notification jobs; it does not send. The sweep and the notifier have separate failure modes.

**Sweeps delivered:**
| Job name | Cron | Purpose |
|---|---|---|
| `maintenance.auto_complete_sweep` | `0 * * * *` + boot | Phase 11 — flips awarded items → completed after 7 days |
| `maintenance.expire_leads` | `0 * * * *` | Non-terminal leads older than 7 days → `expired` |
| `maintenance.expire_quotations` | `0 * * * *` | In-flight bids past `validUntil` → `expired` |
| `maintenance.expire_quote_requests` | `0 * * * *` | Active/awarded QRs past `expiresAt` → `expired` (skips if any item completed) |
| `maintenance.cleanup_abandoned_carts` | `0 3 * * *` | Carts untouched in 30 days → hard delete |
| `maintenance.send_lead_digests` | `0 9 * * *` + boot | Providers with ≥2 un-acted leads older than 24h → one digest per (city, UTC-day) |

**Documented Phase 12 limitations:**
1. `handleSendLeadDigests` enqueues a digest before the resolver re-verifies; the resolver no-ops if live count is now 0 (returns `channel: 'skipped'`). Correct behavior; the sweep log will still report the enqueue.
2. `updateReview` and `flagReview` do NOT notify — an edit is not an event; a self-initiated flag is not news. Documented in `review.service.ts`.
3. Notification preferences (`NotificationPreferences.perType`) are declared in the contract but **not honored**. Every enqueue fires. Phase 13 wires the preferences UI + dispatcher check.
4. No notification audit collection. BullMQ's `failed`/`completed` events are the forensic trail.
5. The digest sweep covers ONE city per invocation (payload `cityId`). "All cities for this provider" mode is forward-compatible with the schema but not implemented.

### 🎯 Phase 8.5 — Shared-Matching Extraction (SKIPPED)
Still deferred. Now 4 worker jobs deep-import from `@businessplus/api/src/...` (matching + auto-complete + notification + maintenance).

### 🎯 Phase 13 — Admin Console (NEXT)
Grows `/admin/*`. Consumes: moderation queue, review flag queue, disputed-item fields (Phase 11), moderation log viewer, `PlatformConfig` editor (including `reviewAutoPublish`, the two digest thresholds, and the expiry windows). Also the first home for a preferences UI + dispatcher hook honoring `NotificationPreferences`.

### 🎯 Phase 14 / 15 — Web / Mobile clients
Skeletons only. Phase 14 gets the notification bell + list.

---

## 5. ROUTE AGGREGATOR (CRITICAL)

`apps/api/src/routes/index.ts`:

- Global: `routes.use(optionalAuthenticate)` → `routes.use(geoContext)`
- Mounted: `/auth`, `/geo`, `/addresses`, `/catalog`, `/cart`, `/quote-requests`, `/provider`, `/admin/matching`, `/quotations`, `/payments`, `/reviews`
- **Commented future:** `/subscriptions` (8.4 File 8), `/notifications` (13), `/admin` (13)

**Rules:** Do NOT re-mount `optionalAuthenticate` or `geoContext` on feature routers. Handlers read `req.geo!`. `authenticate` (strict) per-route. Middleware order: `authenticate → authorize('role') → validateBody/Query/Params → handler`. Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`. Static paths before param.

**Phase 12 introduced NO new HTTP endpoints.** The notification subsystem is entirely internal.

---

## 6. FULL API ENDPOINT INVENTORY

All under `/api/v1`. 🌐 public · 🔒 auth · 👤 provider · 🧑 customer · 🛡️ admin

### Auth (Phase 2)
POST `/auth/register` · POST `/auth/login` · POST `/auth/google` · POST `/auth/refresh` · POST `/auth/logout` 🔒 · GET `/auth/me` 🔒 · POST `/auth/forgot-password` · POST `/auth/reset-password` · POST `/auth/change-password` 🔒

### Geo & Address (Phase 3)
GET `/geo/countries` · GET `/geo/cities?countryCode=AE` · GET `/addresses` 🔒 · POST `/addresses` 🔒 · GET/PATCH/DELETE `/addresses/:id` 🔒

### Catalog (Phase 4)
GET `/catalog/categories` · GET `/catalog/categories/:slug` · GET `/catalog/services?city=dubai` · GET `/catalog/services/:slug` · GET `/catalog/banners/:slot`

### Cart (Phase 5)
GET `/cart` 🔒 · POST `/cart/items` 🔒 · PATCH/DELETE `/cart/items/:itemId` 🔒 · POST `/cart/clear` 🔒

### Quote Requests (Phase 5 + 6 + 7 + 11)
POST `/quote-requests` 🔒 · GET `/quote-requests?status=&page=&pageSize=` 🔒 · GET `/quote-requests/:id` 🔒 · POST `/quote-requests/:qrId/items/:itemId/complete` 🔒

### Provider Profile (Phase 8.1)
GET `/provider/profile` 👤 · PATCH `/provider/profile` 👤

### Provider Leads (Phase 8.2)
GET `/provider/leads?state=&page=&pageSize=` 👤 · GET `/provider/leads/:id` 👤 · POST `/provider/leads/:id/decline` 👤

### Admin Matching (Phase 8.3)
POST `/admin/matching/rerun` 🛡️

### Provider Quotations (Phase 9)
POST `/provider/quotations` 👤 · GET `/provider/quotations?page=&pageSize=` 👤 · GET `/provider/quotations/:id` 👤

### Customer Quotations (Phase 9)
GET `/quote-requests/:qrId/items/:itemId/quotations` 🧑 · POST `/quotations/:id/view` 🧑 · PATCH `/quotations/:id/best-value` 🧑 · POST `/quotations/:id/reject` 🧑 · POST `/quotations/:id/accept` 🧑 (cascading)

### Payments (Phase 10)
POST `/payments/credits/purchase` 👤 · POST `/payments/subscriptions/checkout` 👤 · GET `/payments/orders` 🔒 · GET `/payments/orders/:id` 🔒 · POST `/payments/webhook` 🌐 · GET `/payments/return/:flow/:orderId` 🌐 · GET `/payments/cancel/:flow/:orderId` 🌐

### Reviews (Phase 11)
POST `/reviews` 🧑 · GET `/reviews/me` 🧑 · GET `/reviews?providerId=<id>` 🌐 · GET `/reviews/:id` 🔒 · PATCH `/reviews/:id` 🧑 · DELETE `/reviews/:id` 🧑 · POST `/reviews/:id/reply` 👤 · POST `/reviews/:id/flag` 🔒 (provider-or-admin)

---

## 7. WIRE CONTRACTS (KEY DTOs)

**Envelope:** `{ success: true; data: T; message: string } | { success: false; data: null; message: string; errors?: readonly string[] }`

**Pagination:** `{ items, page, pageSize, totalItems, totalPages, hasNextPage, hasPrevPage }`

**Money:** `{ amountMinor: number; currency: 'AED' | 'USD' | 'NPR' }`

**QuoteRequest unions:**
- `QuoteRequestStatus = 'active' | 'in_review' | 'awarded' | 'completed' | 'cancelled' | 'expired'`
- `QuoteRequestItemStatus = 'pending' | 'quotations_received' | 'awarded' | 'completed' | 'cancelled'`
- `QuoteRequestWarningCode = 'schema_outdated' | 'field_missing' | 'moderation_redacted' | 'attachment_rejected'`

**Moderation unions:** `ModerationAction = 'allowed' | 'redacted' | 'rejected' | 'flagged'`. `ModerationSeverity = 'low' | 'medium' | 'high'`. Surfaces in use: `'quote_request_note'`, `'quotation_message'`, `'review_body'`.

**Lead unions:** `LeadState = 'assigned' | 'notified' | 'viewed' | 'quoted' | 'shortlisted' | 'won' | 'lost' | 'expired' | 'declined'`. `QueueName = 'matching' | 'notifications' | 'ocr' | 'payments' | 'ratings' | 'maintenance'`.

**Job names in use (24 total):**
- matching: `distribute_lead`, `rerun_for_item`
- notifications: `send_lead_assigned`, `send_quotation_submitted`, `send_quotation_accepted`, `send_quotation_rejected`, `send_review_published`, `send_review_reply`, `send_subscription_expiring`, `send_subscription_expired`, `send_credits_low`, `send_email_verification`, `send_password_reset`, `send_welcome`, **`send_lead_digest`**
- payments: `process_webhook`, `reconcile_pending`, `expire_abandoned_checkouts`
- ratings: `recompute_provider`
- maintenance: `auto_complete_sweep`, `expire_leads`, `expire_quotations`, `expire_quote_requests`, `cleanup_abandoned_carts`, `send_lead_digests`
- ocr: `scan_attachment`

**Provider unions:** `ProviderStatus = 'active' | 'paused' | 'suspended'`.

**Subscription unions:** `SubscriptionTier = 'inactive' | 'limited' | 'full'`. `SubscriptionStatus = 'active' | 'past_due' | 'cancelled' | 'expired'`. `BillingPeriod = 'monthly' | 'quarterly' | 'yearly'`.

**PlatformConfig:** `PlatformMode = 'launch' | 'soft_launch' | 'monetized' | 'maintenance'`.

**Quotation unions:** `QuotationStatus = 'submitted' | 'viewed' | 'shortlisted' | 'accepted' | 'rejected' | 'withdrawn' | 'expired'`.

**Payment unions:** `OrderKind = 'subscription' | 'credit_purchase' | 'job_payment'`. `OrderStatus = 'pending' | 'paid' | 'fulfilled' | 'failed' | 'cancelled' | 'refunded'`.

**Review unions:** `ReviewStatus = 'pending' | 'published' | 'flagged' | 'rejected' | 'removed'`. `ReviewFlagReason = 'spam' | 'abuse' | 'off_topic' | 'false_information' | 'conflict_of_interest' | 'other'`. `ReviewSortField = 'recent' | 'rating_high' | 'rating_low' | 'helpful'`. `JobCompletionSource = 'customer' | 'auto' | 'admin'`.

**Notification unions (Phase 12):**
```
NotificationType = 'lead_assigned' | 'lead_expiring_soon' | 'lead_digest' | 
  'quotation_submitted' | 'quotation_viewed' | 'quotation_accepted' | 
  'quotation_rejected' | 'quotation_withdrawn' | 'job_completed' | 
  'review_published' | 'review_reply_posted' | 'subscription_expiring_soon' | 
  'subscription_expired' | 'credits_low' | 'account_verified' | 
  'password_changed' | 'moderation_action_applied' | 'welcome'

NotificationChannel = 'inapp' | 'email' | 'push'
SendNotificationResult.channel = 'email' | 'console-fallback' | 'skipped'
```

**Job ↔ Type mapping** (documented in `notification.ts` header):
- `send_lead_assigned` → `lead_assigned`
- `send_quotation_submitted` → `quotation_submitted`
- `send_quotation_accepted` → `quotation_accepted`
- `send_quotation_rejected` → `quotation_rejected`
- `send_review_published` → `review_published`
- `send_review_reply` → `review_reply_posted`
- `send_subscription_expiring` → `subscription_expiring_soon`
- `send_subscription_expired` → `subscription_expired`
- `send_credits_low` → `credits_low`
- `send_email_verification` → `account_verified`
- `send_password_reset` → `password_changed`
- `send_welcome` → `welcome`
- `send_lead_digest` → `lead_digest`

---

## 8. ENVIRONMENT VARIABLES

`.env` at repo root. Loaded via `--env-file=../../.env`.

**Required (API + Worker):** `NODE_ENV`, `MONGODB_URI`, `MONGODB_DB_NAME`.
**API-only required:** `PORT`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL`.
**Queue (LIVE):** `WORKER_REDIS_URL` — Upstash ioredis TCP URL (not HTTP REST).
**Worker-only optional:** `LOG_LEVEL`, `WORKER_CONCURRENCY`, `WORKER_VERBOSE_JOB_LOGS`.
**API-only optional (graceful):** `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (placeholder, non-fatal).
**PayPal (Phase 10):** `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_MODE` (default `'sandbox'`), `PAYPAL_WEBHOOK_ID`, `PAYPAL_PLAN_ID_{LIMITED,FULL}_{MONTHLY,QUARTERLY,YEARLY}` (read via `process.env` in `payment.service.ts`, NOT in `env.ts`).
**SMTP (Phase 12):** `SMTP_HOST` (optional — unset enables console fallback), `SMTP_PORT` (default 587), `SMTP_USER` (optional), `SMTP_PASS` (optional), `SMTP_SECURE` (default `false`), `MAIL_FROM` (default `BusinessPlus <no-reply@businessplus.local>`).
**Seed:** `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME`.
**API-only optional:** Google / Cloudinary / OCR (see `.env.example`).

---

## 9. TEST DATA & CREDENTIALS

**Accounts:** `admin@businessplus.local` (admin), `customer@test.local` (password `password123`), `provider1@test.local` … `provider6@test.local` (password `password123`).

**Providers (Dubai only):** provider1 4.8(120) 145 jobs active full · provider2 4.9(400) 450 active full · provider3 0(0) 0 active full · provider4 2.1(40) 42 active full · provider5 3.8(20) 22 paused limited · provider6 4.5(80) 95 suspended inactive.

**Note on seed ratings:** the seed sets `ProviderProfile.rating` / `.ratingCount` to synthetic values WITHOUT `Review` rows. The first Phase 11 recompute overwrites them with the actual aggregate — `0/0` on a fresh DB. Smoke tests must reset the aggregate before asserting.

**Geo:** `AE` (AED), `US` (USD), `NP` (NPR). Cities: Dubai `6aaae34f28f2c7fb254d640f` (60km), Abu Dhabi (90km), Kathmandu (25km), NYC (50km).

**Catalog:** `cleaning`, `plumbing`, `maintenance`. Services (6): `deep-cleaning`, `regular-home-cleaning`, `plumbing-repair`, `water-heater-installation`, `ac-repair-and-service`, `electrical-maintenance`. Deep Cleaning id `6aaaef3a28f2c7fb254dc26e`.

**PlatformConfig:** singleton `_id: 'singleton'` (`platformMode: 'launch'`, `defaultCitySlug: 'dubai'`, `defaultCurrency: 'AED'`).

**Smoke artifacts (persistent):** provider1 wallet balance drifts (invariant always holds); reset by dropping `credit_*` collections + re-seed. `ModerationLog` rows accumulate — append-only, do NOT delete. `LeadAssignment` rows left by crashed runs on seeded providers can poison the digest sweep's "0 leads" fixture — use an ephemeral provider instead (see `smoke-notification.ts` header).

**Reference format:** `REF-JB` + 5-digit zero-padded seq.

---

## 10. PHASE 5 SMOKE TEST PLAYBOOK
(un-touched from v14 §10)

## 11. PHASE 6 MODERATION PIPELINE
(un-touched from v14 §11). Shape note: `ModerationLogResult.result` is NESTED — access `result.action`, `result.sanitized`, `result.findings`, `result.maxSeverity`.

## 12. PHASE 7 MATCHING ENGINE & WORKER
(un-touched from v14 §12). Phase 9 fix: `applyStateTransition` recognizes `metadata.quotationId`. Phase 12: `runMatchingForItem` enqueues `notifications.send_lead_assigned` after `insertAssignments`.

## 13. PHASE 8.1 PROVIDER ONBOARDING
(un-touched from v14 §13)

## 14. PHASE 8.2 PROVIDER LEAD ENDPOINTS
(un-touched from v14 §14)

## 15. PHASE 8.3 ADMIN MATCHING RERUN
(un-touched from v14 §15)

## 16. PHASE 8.4 SUBSCRIPTION + CREDIT SUBSYSTEM
(un-touched from v14 §16)

## 17. PHASE 9 QUOTATION SUBSYSTEM
(un-touched from v14 §17)

## 18. PHASE 10 PAYMENT SUBSYSTEM
(un-touched from v14 §18)

## 19. PHASE 11 REVIEW SUBSYSTEM
(un-touched from v14 §19). Phase 12 addition: `createReview` enqueues `send_review_published` on publish; `replyToReview` enqueues `send_review_reply`. Neither `updateReview` nor `flagReview` notifies.

---

## 20. PHASE 12 NOTIFICATION + MAINTENANCE SUBSYSTEM (NEW)

### Files delivered (17)

**`shared-types/src/notification.ts`** 🔁 — `NotificationType` gained `'welcome'` and `'lead_digest'`. Every other export unchanged.

**`shared-types/src/queues.ts`** 🔁 — `JobName` gained `'notifications.send_lead_digest'`. New `SendLeadDigestJob` payload `{ providerId: string; cityId: string | null; leadCount: number }`. `JobPayloadMap` entry added. Payload carries a POINTER, not the leads; the resolver re-queries at dispatch time.

**`modules/notification/notification.templates.ts`** 🆕 — 13 pure renderer functions:
`renderLeadAssigned`, `renderQuotationSubmitted`, `renderQuotationAccepted`, `renderQuotationRejected`, `renderReviewPublished`, `renderReviewReply`, `renderSubscriptionExpiring`, `renderSubscriptionExpired`, `renderCreditsLow`, `renderEmailVerification`, `renderPasswordReset`, `renderWelcome`, `renderLeadDigest`.
Each returns `RenderedNotification = { subject, body, html, deepLink }`. Shared `wrapHtml()` shell; per-call `escapeHtml()` for user input. `deepLink` is client-relative; the service builds absolute URLs from `env.WEB_BASE_URL` before calling (for the verification / reset templates). Zero I/O, zero state.

**`modules/notification/notification.service.ts`** 🆕 — resolver + dispatcher.
- 13 `resolve<Name>Data(payload): Promise<ResolvedNotification>` functions. Each loads its entities via `.select(...)` + `.lean<T>()` (direct model reads — promotion candidates). Missing display fields fall back to placeholders; missing RECIPIENT EMAIL throws (the only hard requirement).
- `sendNotification(job): Promise<SendNotificationResult>` — switch on `job.name`, exhaustive; unknown name throws.
- `SendNotificationResult = { notificationType, channel: 'email' | 'console-fallback' | 'skipped', recipientEmail }`.
- Lazy-cached nodemailer transporter. `SMTP_HOST` unset → `getTransporter()` returns `null` → `sendEmail` logs to stdout and returns `'console-fallback'`.
- `resolveLeadDigest` is the only resolver that can return `null` — when the live un-acted lead query (which it re-runs, ignoring the payload hint) is empty. Dispatcher maps that to `channel: 'skipped'`.

**`worker/src/jobs/notification.job.ts`** 🆕 — thin BullMQ consumer. Binds a child logger, calls `sendNotification`, returns the result. Every failure is logged before re-throw.

**`worker/src/jobs/maintenance.job.ts`** 🆕 — 5 sweep handlers.
- `handleExpireLeads` — `LeadAssignment` in `assigned|notified|viewed|quoted|shortlisted` older than `LEAD_EXPIRY_DAYS` (7) → `expired`, writes `LeadEvent` with `actorType: 'system'`.
- `handleExpireQuotations` — uses `quotationRepo.findExpiredQuotations`, transitions to `'expired'`.
- `handleExpireQuoteRequests` — QR in `active|in_review|awarded` past `expiresAt` → `expired`; skips any QR with a `completed` item.
- `handleCleanupAbandonedCarts` — `Cart` with `updatedAt` older than N days → `deleteMany`. Default N = 30.
- `handleSendLeadDigests` — the producer-not-mutator sweep. Aggregates un-acted leads (state in `assigned|notified|viewed`, `createdAt` older than `MIN_LEAD_AGE_HOURS` = 24) by `(providerId, cityId)`, filters groups to `count >= MIN_LEADS_PER_DIGEST` (2), caps to 100 groups per pass, and enqueues one `notifications.send_lead_digest` per group with idempotency key `notify-lead-digest-<providerId>-<cityId>-<yyyyMMdd>`.

**`worker/src/index.ts`** 🔁 — registers the `notifications` Worker, keeps the `maintenance` Worker + Queue, and registers 6 cron schedules + 2 boot sweeps:
```
0 * * * *  auto_complete_sweep        (cron + boot)
0 * * * *  expire_leads
0 * * * *  expire_quotations
0 * * * *  expire_quote_requests
0 3 * * *  cleanup_abandoned_carts
0 9 * * *  send_lead_digests          (cron + boot)
```

**Enqueue-site patches:**
- `matching.service.ts` → `enqueueLeadAssignedNotifications(assignments, deps)` right after `insertAssignments`. Key `notify-lead-<assignmentId>`.
- `quotation.service.ts` → `enqueueQuotationSubmittedNotification(inserted, qr)` as step 18 (post-charge, post-transition). Key `notify-quotation-submitted-<quotationId>`.
- `quotation-customer.service.ts` → `enqueueQuotationDecisionNotifications(acceptedQuotation, qr, losingQuotations)` as step 12 (post-rollup). Winner first, then losers. Keys `notify-quotation-accepted-<id>` / `notify-quotation-rejected-<id>`.
- `review.service.ts` → `enqueueReviewPublishedNotification` (in `createReview`, only when `status === 'published'`) + `enqueueReviewReplyNotification` (in `replyToReview`). Keys `notify-review-published-<id>` / `notify-review-reply-<id>`.

Every enqueue is wrapped in try/catch and logged with `console.warn` — the DB write it accompanies has already succeeded and does not roll back on Redis failure.

**`scripts/smoke-notification.ts`** 🆕 — **46/46 passing**. T1–T17:
- T1–T12 — each notification type dispatched with a fixture payload; asserts `type` matches, `channel ∈ {email, console-fallback}`, recipient non-empty.
- T13 — lead_digest with 2 fixture leads; asserts `channel ∈ {email, console-fallback}` and recipient is the provider.
- T14 — lead_digest with an EPHEMERAL provider (fresh User, zero leads by construction); asserts `channel: 'skipped'` and empty recipient.
- T15 — missing recipient email throws.
- T16 — unknown job name throws.
- T17 — null / non-object payload throws.

### Console fallback contract

```
SMTP_HOST unset → sendEmail logs and returns 'console-fallback'
SMTP_HOST set   → nodemailer transports; network failure throws → BullMQ retries
```

The fallback is intentional, not a degraded mode. It is what makes the entire pipeline exercisable end-to-end without an SMTP account — including every smoke test.

### Notification enqueue key discipline

Idempotency keys derive from the BUSINESS identifier of the affected entity, not a UUID, and never contain a colon (BullMQ's key delimiter — enforced by `bullmq-producer.ts`).

| Site | Key pattern |
|---|---|
| Lead assigned | `notify-lead-<assignmentId>` |
| Quotation submitted | `notify-quotation-submitted-<quotationId>` |
| Quotation accepted | `notify-quotation-accepted-<quotationId>` |
| Quotation rejected | `notify-quotation-rejected-<quotationId>` |
| Review published | `notify-review-published-<reviewId>` |
| Review reply | `notify-review-reply-<reviewId>` |
| Lead digest | `notify-lead-digest-<providerId>-<cityId>-<yyyyMMdd>` |

The day-stamp on the digest key is what enforces "one digest per provider per city per UTC day" — the sweep can run hourly without double-notifying.

### Documented Phase 12 limitations
1. Notification preferences are declared but not honored. Every enqueue fires.
2. No notification audit collection — BullMQ's own job log is the trail.
3. Digest sweep is per-city only. "All cities per provider" is forward-compatible but not implemented.
4. `updateReview` / `flagReview` do not notify. Documented in `review.service.ts`.
5. Two active providers in different timezones get their digest on the same UTC day — the day-stamp is UTC, not local. Acceptable at POC scale; per-city cron is a Phase 13 refinement.

---

## 21. SEED COMMANDS

From repo root:
```
npm run seed:admin      --workspace=@businessplus/api
npm run seed:geo        --workspace=@businessplus/api
npm run seed:catalog    --workspace=@businessplus/api
npm run seed:providers  --workspace=@businessplus/api
npm run seed:config     --workspace=@businessplus/api
```

Smoke tests:
```
npx tsx --env-file=./.env apps/api/src/scripts/smoke-credits.ts
npx tsx --env-file=./.env apps/api/src/scripts/smoke-quotation.ts
npx tsx --env-file=./.env apps/api/src/scripts/smoke-quotation-customer.ts
npx tsx --env-file=./.env apps/api/src/scripts/smoke-payment.ts
npx tsx --env-file=./.env apps/api/src/scripts/smoke-review.ts
npx tsx --env-file=./.env apps/api/src/scripts/smoke-notification.ts
```

All exit non-zero on failure.

---

## 22. KNOWN ISSUES / OPEN ITEMS

### Phase 12 specific
1. **Notification preferences not enforced** — `NotificationPreferences.perType` is a contract, no consumer. Phase 13.
2. **No notification audit collection** — BullMQ job log is the only trail.
3. **Digest is per-city** — no cross-city combined mode.
4. **`updateReview` / `flagReview` don't notify** — by design; documented.
5. **Digest day-stamp is UTC** — a both-hemisphere launch sees one digest per UTC day per provider.

### Inherited from earlier phases
6. `Review.providerId` declared `ref: 'ProviderProfile'` (should be `'User'`).
7. Flag reason/note not persisted — Phase 13.
8. `AUTO_PUBLISH_ENABLED` module constant — Phase 13.
9. Diagnostic block still in `smoke-review.ts` — removable now.
10. Direct `User` model imports in `review.service.ts` and `notification.service.ts` — promotion candidates.
11. `UPSTASH_REDIS_URL` (HTTP cache) still placeholder — non-fatal.
12. Cloudinary URL builder deferred — `avatarPublicId` on quotation/review snapshots always null.
13. Web/Mobile skeletons only.
14. Cart item `formData` not moderated.
15. OCR scan not integrated.
16. `'flagged'` ModerationAction reserved, never emitted.
17. Atlas M0 `_id_` index corruption — occurred once. Drop collection, restart, re-seed.
18. Access token TTL 15 min.
19. `tierAtAssignment` typed `string`.
20. `TerminalLeadState` duplicated in 3 places.
21. Worker deep-imports from `@businessplus/api/src/...` — 4 jobs now (Phase 8.5 skipped).
22. `matching.distribute_lead` returns `matchedProviderCount: 0`.
23. No external endpoints for Phase 8.4 subscription.
24. `ProviderProfile.tier` sync from `Subscription.tier` not wired.
25. `EADDRINUSE` on repeated API restart.
26. `consumeResponseForQuotation` uses `mongoose.connection.startSession()` directly.
27. No integration test for the transactional debit-then-ledger beyond `smoke-credits.ts`.

---

## 23. NEXT IMMEDIATE STEPS

### Option A — Phase 13 (Admin Console) — RECOMMENDED
Grows `/admin/*`. Consumes: moderation queue, review flag queue, disputed-item fields, moderation log viewer, `PlatformConfig` editor (including `reviewAutoPublish`, the two digest thresholds, and the expiry windows). Also the first place to honor `NotificationPreferences` and to persist `ReviewFlag` (review.service.ts `flagReview` currently accepts and discards reason/note). Big surface — the biggest single phase since Phase 8.

### Option B — Small hardening pass
- Remove the DIAG block from `smoke-review.ts`.
- Fix `Review.providerId` ref to `'User'`.
- Move PayPal plan IDs into `env.ts`.
- Land Phase 8.4 File 8: `subscription.controller.ts` + `subscription.routes.ts` with `GET /subscriptions/me` + `GET /credits/me`.
- Add a `NotificationPreferences`-aware check in `sendNotification` (currently absent).

### Option C — Phase 14 (Web client)
Notification bell + list (consumes `NotificationType`), review UI, quotation comparison UI. Substantial — needs backend `GET /notifications` endpoints, which are Phase 13's job.

### Option D — Phase 8.5 (Shared-Matching Extraction)
Still deferred. Now covers 4 worker jobs' worth of deep imports.

**Recommended order:** Phase 13 (Admin Console) → Phase 14 (Web) → Phase 15 (Mobile). The hardening pass folds naturally into Phase 13's first files.

---

## 24. CODEBASE RULES (HARD CONSTRAINTS)

### AI Execution Rules
- **ONE FILE PER TURN** — exception: coupled files (flagged).
- **FULL-FILE OUTPUTS ONLY.** No snippets.
- **FOLDER / FILE / FULL PATH header** on every delivered file. Prefix with 🆕 NEW or 🔁 EXISTING.
- **VERIFY EVERY STEP.** Every file ships with `npm run typecheck --workspace=<workspace>`.
- **FILE DEPENDENCY CHECK.** Ask before writing imports of files that don't yet exist.
- **NO ESSAYS.** Short design notes only.
- **NEVER give partial code.**
- **HANDOFFS: ONE COMPLETE FILE PER HANDOFF.** Entire document inside a single fenced `markdown` code block. **Use a 4-backtick outer fence** so internal 3-backtick code blocks stay contained. Fence must close. **Nothing else in the message** — no preamble, no postscript, no "Save to", no verify commands, no session summary. The delivery message is the fence and only the fence.
- **PATH FORMAT:** repo-root-relative.
- **SMOKE TESTS ARE MANDATORY** for money/revenue paths and any cross-collection write.

### TypeScript Rules
- `strict: true`, all flags on. String literal unions over `enum`. `import type` for type-only. `readonly` on every field. Discriminated unions. Never `any`. `satisfies` for exhaustive checks.

### Folder Rules
- `shared/models/*.model.ts` — full Mongoose models, FLAT.
- `shared/models/*.schema.ts` — reusable sub-schema fragments, FLAT.
- `modules/<feature>/{repository,service,controller,routes,constants}.ts`.
- Customer vs. provider surfaces in separate files.

### Import Rules
`Types.ObjectId` as TYPE only → `import type { Types } from 'mongoose'`. `new Types.ObjectId()` as VALUE → `import { Types } from 'mongoose'`. **Check every file that constructs ObjectIds at runtime.**

### ApiError
No 402 factory — insufficient credits surface as 422 with `PROVIDER_INSUFFICIENT_CREDITS`.

### Architecture Rules
- Source-first monorepo. Money always integer minor + ISO code. `cityId` scoping — no `tenantId`.
- Cross-cutting middleware mounted ONCE at `/api/v1`.
- Static paths BEFORE param paths.
- Mongoose `autoIndex: false`.
- `sparse: true` NEVER on fields with defaults — use `partialFilterExpression`.
- Nested sub-routers with URL params MUST use `Router({ mergeParams: true })`.
- Ownership violations yield 404, not 403.

### Response Envelope Rules
- All success via `sendSuccess` / `sendCreated` / `sendEmpty` / `sendPaginated`.
- **204 No Content is NOT USED.** "Success but no resource" → 200 with `data: {}` via `sendEmpty`.
- Handlers behind `authenticate` open with `const user = requireAuth(req);` — never `req.user!`.

### Naming
Files `kebab-case.ts`, `PascalCase.model.ts`. Types `PascalCase`. Functions `camelCase`. Constants `SCREAMING_SNAKE_CASE`. Union members `snake_case`.

### Style
2-space indent, single quotes, trailing commas, 100-char width, LF, semicolons. No `console.log` in app code. Braces on every `if`/`for`/`while`.

---

## 25. CRITICAL LESSONS FROM PHASES 1–12

Phases 1–10: lessons 1–100 (unchanged).

Phase 11: lessons 101–113 (unchanged — MongoDB `$elemMatch`, `requireAuth`, no 204, wire vs storage fields, BullMQ `upsertJobScheduler`, return-shape drift, diagnostic blocks, AuthContext shape, self-healing rollups, `$not { $elemMatch }`, one fenced block).

Phase 12:
114. **Cross-module notifications are a non-fatal side effect.** The enqueue runs AFTER the DB write it accompanies, is wrapped in try/catch, and logs a `console.warn` on failure. Rolling back a durable domain event because Redis hiccupped is a worse outcome than a missed nudge. Same posture as Phase 7's matching enqueue in `quote-request.service.ts`.
115. **Notification payloads carry pointers, not snapshots.** Every resolver re-queries live entities at dispatch time. A payload field like `leadCount` is a HINT — the resolver never trusts it for logic. Rationale: a job delayed by a queue hiccup must not send a stale message; the resolver's live query is the source of truth.
116. **Maintenance sweeps come in two flavors: mutators and producers.** A mutator writes to the DB directly (`expire_leads`). A producer enqueues a job whose consumer does the work (`send_lead_digests` → `send_lead_digest`). Producers keep the sweep path narrow (no SMTP in a cron handler) and let the resolver re-verify at consume time. When adding a sweep, decide which flavor it is and document it in the file header.
117. **Bulk notifications need noise thresholds, not just triggers.** A provider who just received 1 lead does not want a "1 new lead" digest five minutes later — the individual `send_lead_assigned` already fired. Two thresholds guard the digest sweep: `MIN_LEADS_PER_DIGEST = 2` (bulk-only) and `MIN_LEAD_AGE_HOURS = 24` (give the individual notification time to work). The same pattern will apply to future bulk surfaces (weekly summaries, monthly invoices).
118. **Per-period deliverables get a day-stamped (or week/month-stamped) idempotency key.** The digest sweep runs hourly; the key `notify-lead-digest-<providerId>-<cityId>-<yyyyMMdd>` means at most one digest per provider per city per UTC day, regardless of how often the sweep fires. This is the general shape for "daily email", "weekly report", "monthly invoice" — anything with a natural period.
119. **When the model's export shape is unverified, use a dynamic import inside the function that needs it.** Three times this phase (`City`, `Cart`, `QuoteRequest` in `maintenance.job.ts`), a dynamic `await import('@businessplus/api/src/shared/models/...')` avoided a top-of-file deep import whose named export might not match. Cost: negligible. Benefit: the file typechecks on first submission. Promote to a static top-of-file import when the model's export is confirmed by a sibling file's usage.
120. **A smoke test can be wrong even when the code is right.** T14 of `smoke-notification.ts` asserted "provider3 has zero live leads" — but the digest resolver queries leads by `providerId` alone, and seeded providers accumulate orphans across runs. The application behaved correctly; the fixture was wrong. The fix: an EPHEMERAL provider created by the test itself, guaranteeing the precondition by construction. When a smoke test's premise depends on environment state, prefer construction over convention.
121. **TypeScript catches missing imports as a cascade of "Cannot find name" errors.** When a value like `Types` is used at runtime but never imported, TS reports multiple `Cannot find name 'Types'` errors on the first line each usage appears — not one error at the import site. Fixing the import clears every downstream error at once. Reading the FIRST error message reveals the missing symbol; the rest are noise.

---

## 26. DEVELOPMENT WORKFLOW (PowerShell Recipes)
(un-touched from v14 §25)

Additional:
- `smoke-notification.ts` runs in console-fallback mode by default — no SMTP credentials required. Expect ~100 lines of "would send" output between the assertion lines. That is the proof-of-life for the templates.
- The `notifications.send_lead_digest` job's `skipped` channel is a NORMAL outcome, not a failure. BullMQ records the job as completed with `{ channel: 'skipped' }` in `returnvalue`. Do not treat it as a broken pipeline.

---

## 27. LOCKED ARCHITECTURAL DECISIONS

1–108 (unchanged from v14 §26).

109. **Email is the only notification transport in Phase 12.** Push and in-app are declared in the contract but not implemented — no mobile client exists yet. Adding them is a `case` branch in `notification.service.ts` per channel and a template per type; the resolver layer is transport-agnostic.

110. **Notifications are queued, never sent inline from an HTTP handler.** The API enqueues; the worker consumes. This keeps the request path from blocking on SMTP network round-trips, and lets the queue hold retries through transient mail outages.

111. **The console fallback is a first-class operating mode, not a degraded one.** With `SMTP_HOST` unset, the pipeline is fully exercised (resolve → render → log) and returns `'console-fallback'`. This is what makes smoke tests possible without provisioning credentials.

112. **Notification idempotency keys derive from the domain entity's `_id`, never a random UUID.** The key is how BullMQ dedupes a re-enqueue from a retried request. A UUID defeats that guarantee. For per-period deliverables, append the period stamp.

113. **`resolveLeadDigest` is the only resolver that may return `null`.** Its purpose is bulk-only (≥2 leads) with a 24h age floor; when either threshold fails at consume time, the right answer is "send nothing", not "send a smaller digest". The dispatcher records `channel: 'skipped'` and the worker exits clean.

114. **Maintenance sweeps are idempotent by candidate-query filter, not by state-write guard.** A row already in the target state is excluded from the candidate set (`expire_leads`: state not in `['expired', 'won', 'lost', 'declined']`). Re-running a sweep never re-transitions a terminal row.

115. **Maintenance produces; notification sends.** `handleSendLeadDigests` enqueues jobs; `resolveLeadDigest` renders them. Keeping the boundary clean means a mail-service outage queues retries rather than blocking a cron sweep — and means the sweep can be re-run without spamming.

116. **Every scheduled job uses a fixed scheduler id.** `upsertJobScheduler('my-cron', ...)` updates on re-boot; the pattern is idempotent across restarts and requires no migration when the cron expression changes.

117. **Boot sweeps exist for jobs whose effect is user-visible or time-critical after downtime.** `auto_complete_sweep` and `send_lead_digests` both get one. The other four maintenance sweeps do not — an hourly cron catches up within the hour, and their effect is housekeeping.

118. **The digest's per-day idempotency key (UTC) is the correctness guarantee; the 09:00 UTC cron is a convenience.** Providers see their digest in the morning for most launch cities; changing the cron does not change the "one per day" behavior. When per-city timezones become a need, the day-stamp logic is the single place to change.

---

## 28. RESUME INSTRUCTIONS

Paste this entire document into a new chat, then say:

> Resume BusinessPlus. Phases 0–12 complete. Phase 12 delivered the notification + maintenance subsystem: `notification.templates.ts` (13 pure renderers), `notification.service.ts` (13 resolvers + dispatcher with console fallback and `skipped` channel), `notification.job.ts` (worker consumer), `maintenance.job.ts` (5 sweeps including the digest producer), `worker/index.ts` (3 workers, 6 cron schedules, 2 boot sweeps), enqueue-site patches in `matching.service.ts` / `quotation.service.ts` / `quotation-customer.service.ts` / `review.service.ts`, contract extensions in `notification.ts` + `queues.ts`, and `smoke-notification.ts` **46/46 passing**. Next: [Phase 13 (Admin Console) / small hardening pass / Phase 14 (Web)]. Follow the ONE FILE PER TURN rule and FOLDER/FILE/FULL PATH header format. Path format must be repo-root-relative. Smoke tests mandatory for cross-collection write paths.

**Context budget:** Start a fresh chat every 8–12 files. Re-paste this document at the top of each new chat.

**Next handoff trigger:** After Phase 13 (Admin Console) lands, produce `handoff_v16.md` — fold in v15 + Phase 13, keep every locked decision and lesson, update the folder tree, append new lessons.

---

*End of handoff v15.0 — Single comprehensive document, nothing omitted. Total files built: ~257. Phases 0–12 complete. Six architectural pillars: payment audit trail, entitlement gate, transactional money path, quotation state machine, review aggregate, notification dispatch. Phase 13 adds the admin console; Phase 14 adds the web client. Handoff delivery format: ONE fenced markdown block with a 4-backtick outer fence, fence closed, no splitting, nothing else in the message.*