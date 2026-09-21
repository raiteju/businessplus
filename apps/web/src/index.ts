/**
 * @businessplus/web — workspace placeholder
 *
 * Exists solely so `tsc --noEmit` has at least one input to compile and the
 * `apps/web` typecheck gate stays green between Phase 0 (skeleton) and
 * Phase 14 (Next.js frontend build-out).
 *
 * Phase 14 will delete this file and replace it with the real App Router tree:
 *   - `apps/web/src/app/layout.tsx`                — root layout
 *   - `apps/web/src/app/(marketing)/`              — how-it-works, blog, partnership, legal
 *   - `apps/web/src/app/(auth)/`                   — login, register, forgot/reset password
 *   - `apps/web/src/app/(customer)/`               — services, cart, dashboard, checkout
 *   - `apps/web/src/app/(provider)/`               — leads, quotations, subscription
 *   - `apps/web/src/app/(admin)/`                  — users, providers, config, analytics
 *   - `apps/web/src/middleware.ts`                 — Vercel geo headers
 *   - `apps/web/src/components/`                   — layout, ui, catalog, quote, dashboard, admin
 *   - `apps/web/src/lib/`                          — api-client, geo, format, analytics
 *
 * Contract:
 *  - Zero imports. Zero runtime dependencies. Must compile standalone.
 *  - Do not add JSX here. Real React components belong under `src/app/` and
 *    `src/components/` in Phase 14, once `next` + `react` are installed.
 *  - Do not add logic here. This file is disposable.
 */

export const WEB_WORKSPACE_NAME = '@businessplus/web' as const;

export const WEB_VERSION = '0.1.0' as const;

export type WebBuildStage = 'skeleton' | 'phase_14_web' | 'production';

export const WEB_BUILD_STAGE: WebBuildStage = 'skeleton';

/**
 * Route groups the web app is expected to expose once Phase 14 builds them.
 * Mirrors the folder structure locked in the master handoff (Section 2).
 * Kept as a local literal list so this placeholder compiles without
 * importing anything from a sibling workspace.
 */
export const WEB_PLANNED_ROUTE_GROUPS = [
  'marketing',
  'auth',
  'customer',
  'provider',
  'admin',
] as const;

export type WebPlannedRouteGroup = (typeof WEB_PLANNED_ROUTE_GROUPS)[number];

/**
 * Structured web status snapshot. Returns a plain object — the future
 * `/api/health` route handler (Phase 14) owns the HTTP envelope shape.
 */
export interface WebStatusSnapshot {
  readonly workspace: typeof WEB_WORKSPACE_NAME;
  readonly version: typeof WEB_VERSION;
  readonly stage: WebBuildStage;
  readonly plannedRouteGroups: readonly WebPlannedRouteGroup[];
}

export function getWebStatusSnapshot(): WebStatusSnapshot {
  return {
    workspace: WEB_WORKSPACE_NAME,
    version: WEB_VERSION,
    stage: WEB_BUILD_STAGE,
    plannedRouteGroups: WEB_PLANNED_ROUTE_GROUPS,
  };
}