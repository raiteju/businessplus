/**
 * @businessplus/mobile — workspace placeholder
 *
 * Exists solely so `tsc --noEmit` has at least one input to compile and the
 * `apps/mobile` typecheck gate stays green between Phase 0 (skeleton) and
 * Phase 15 (React Native + Expo build-out).
 *
 * Phase 15 will delete this file and replace it with the real Expo entrypoint:
 *   - `apps/mobile/App.tsx`                    — root component
 *   - `apps/mobile/src/navigation/`            — navigators (auth, customer, provider)
 *   - `apps/mobile/src/screens/auth/`          — login, register, forgot password
 *   - `apps/mobile/src/screens/customer/`      — services, cart, requests, dashboard
 *   - `apps/mobile/src/screens/provider/`      — leads, quotations, subscription
 *   - `apps/mobile/src/components/`            — shared RN components
 *   - `apps/mobile/src/api/`                   — client, auth interceptors
 *   - `apps/mobile/src/store/`                 — state (Redux/Zustand TBD in Phase 15)
 *   - `apps/mobile/src/theme/`                 — bridges @businessplus/ui-tokens/native
 *
 * Contract:
 *  - Zero imports. Zero runtime dependencies. Must compile standalone.
 *  - Do not add JSX here. Real RN components belong under `src/screens/` and
 *    `src/components/` in Phase 15, once `react` + `react-native` are installed.
 *  - Never deployed to Vercel. Distributes through EAS Build to the App Store
 *    and Google Play.
 *  - Do not add logic here. This file is disposable.
 */

export const MOBILE_WORKSPACE_NAME = '@businessplus/mobile' as const;

export const MOBILE_VERSION = '0.1.0' as const;

export type MobileBuildStage = 'skeleton' | 'phase_15_mobile' | 'production';

export const MOBILE_BUILD_STAGE: MobileBuildStage = 'skeleton';

/**
 * Top-level screen groups the mobile app is expected to expose once Phase 15
 * builds them. Mirrors the folder structure locked in the master handoff
 * (Section 2). Kept as a local literal list so this placeholder compiles
 * without importing anything from a sibling workspace.
 */
export const MOBILE_PLANNED_SCREEN_GROUPS = [
  'auth',
  'customer',
  'provider',
] as const;

export type MobilePlannedScreenGroup = (typeof MOBILE_PLANNED_SCREEN_GROUPS)[number];

/**
 * Distributable build channels the mobile app is expected to target once
 * Phase 15 wires up EAS. Listed here so the eventual CI/CD work has a single
 * obvious place to reference them.
 */
export const MOBILE_PLANNED_CHANNELS = [
  'development',
  'preview',
  'production',
] as const;

export type MobilePlannedChannel = (typeof MOBILE_PLANNED_CHANNELS)[number];

/**
 * Structured mobile status snapshot. Returns a plain object — the eventual
 * diagnostics screen (Phase 15) owns how this is rendered.
 */
export interface MobileStatusSnapshot {
  readonly workspace: typeof MOBILE_WORKSPACE_NAME;
  readonly version: typeof MOBILE_VERSION;
  readonly stage: MobileBuildStage;
  readonly plannedScreenGroups: readonly MobilePlannedScreenGroup[];
  readonly plannedChannels: readonly MobilePlannedChannel[];
}

export function getMobileStatusSnapshot(): MobileStatusSnapshot {
  return {
    workspace: MOBILE_WORKSPACE_NAME,
    version: MOBILE_VERSION,
    stage: MOBILE_BUILD_STAGE,
    plannedScreenGroups: MOBILE_PLANNED_SCREEN_GROUPS,
    plannedChannels: MOBILE_PLANNED_CHANNELS,
  };
}