# BusinessPlus — Service Marketplace & Lead Generation Platform

A geo-targeted, multi-city marketplace connecting customers with verified local service providers. Customers post quote requests, matching assigns nearby verified providers, and providers compete with quotations.

## Live Demo
- **Web App:** https://businessplus-cyan.vercel.app
- **API Health:** https://businessplus-api.onrender.com/health

> **Free-tier note:** The API is hosted on Render Free and spins down after inactivity. The first request may take ~50 seconds to wake; subsequent requests are fast. Catalog browsing and UI are served immediately by Vercel.

## Tech Stack
- **Web:** Next.js 16 (App Router), React 19, TypeScript, CSS Modules
- **API:** Node.js, Express 4, TypeScript, Zod, Mongoose 8
- **Worker:** Node.js, BullMQ, Redis
- **Database:** MongoDB Atlas (M0)
- **Media:** Cloudinary (signed uploads + CDN reads)
- **Auth:** JWT access/refresh rotation with reuse detection, Google OAuth 2.0
- **Payments:** PayPal REST (sandbox mode) — subscriptions & credit packs in USD
- **Mobile:** Expo SDK 58 (React Native, Expo Router) — customer & provider apps
- **Monorepo:** npm workspaces (`apps/web`, `apps/api`, `apps/worker`, `apps/mobile`, `packages/shared-types`, `packages/shared-config`, `packages/ui-tokens`)

## Key Features
- Multi-city geo-targeted marketplace with dynamic pricing catalogs per country
- Quote request lifecycle: cart -> request -> matching engine -> provider quotations -> accept -> complete -> review
- Three roles: `customer`, `provider`, `admin`
- Full Admin console (15 sections): pages CMS, blogs, categories, services, service areas, banners, media, users, providers, countries, cities, pricing catalogs, moderation, platform config, homepage config
- Matching verification gate: only `active` + `verified` providers receive leads
- Two-flag monetization model (country active vs. pricing catalog active)
- Subscription management (cancel at period end, plan upgrades/downgrades via PayPal revise) and credit wallet
- Security: rate limiting, trusted proxy IP forwarding, password reset/change flows, ownership checks (404 on foreign resources)

## Monorepo Structure
- `apps/web` — Next.js customer, provider, and admin web app
- `apps/api` — Express REST API (`/api/v1`)
- `apps/worker` — BullMQ background jobs (matching, notifications, maintenance sweeps)
- `apps/mobile` — Expo mobile app (customer M2 + provider M3 complete)
- `packages/shared-types` — shared TypeScript wire contracts
- `packages/shared-config` — currency, geo, platform modes, matching weights

## Local Development
1. Install dependencies: `npm install`
2. Copy `.env.example` to `.env` and fill required variables (`MONGODB_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, Cloudinary, etc.)
3. Seed data: `npm run seed:admin --workspace=apps/api`, then `seed:geo`, `seed:catalog`, `seed:config`, `seed:pages`, `seed:providers`
4. Start services:
   - API: `npm run dev --workspace=apps/api`
   - Worker: `npm run dev --workspace=apps/worker`
   - Web: `npm run dev --workspace=apps/web`

## Deployment Notes
- Web deployed on Vercel Hobby
- API deployed on Render Free (`cd apps/api && npx tsx src/index.ts`)
- Worker runs as a separate background process for async matching and notifications; without it, newly submitted requests do not auto-match until the worker runs
- `.env`, local scratch files, and internal handoff notes are gitignored

## Demo Accounts (Seeded)
- Customer: `customer@test.local`
- Provider: `provider1@test.local`
- Admin: `admin@businessplus.local` (password configured via `SEED_ADMIN_PASSWORD`)