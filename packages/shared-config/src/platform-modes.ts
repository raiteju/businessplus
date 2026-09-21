/**
 * Platform mode presets.
 *
 * Each mode applies a specific combination of the three feature
 * flags that control monetization:
 *
 *   - `isQuoteRequestFree`     — quotations submitted without credit cost
 *   - `subscriptionEnabled`    — tier rules enforced (quota, visibility)
 *   - `creditSystemEnabled`    — wallet consulted and debited
 *
 * Rather than let admins toggle these independently (and create
 * inconsistent states like "credits enabled but subscriptions off"),
 * the admin UI presents a single mode dropdown. This file defines
 * the preset that each mode applies.
 *
 * If an admin ever needs a custom combination, they flip a hidden
 * `allowFlagOverride` switch that reveals the individual toggles.
 * That path is guarded and audited, but not part of the happy flow.
 */

import type { PlatformMode, PlatformModePreset } from '@businessplus/shared-types';

/**
 * The preset applied by each platform mode.
 *
 * `satisfies` (rather than a type annotation) keeps TypeScript from
 * widening the literal values while still enforcing that every
 * `PlatformMode` has an entry. Adding a new mode to the union without
 * updating this map produces a compile error.
 */
export const PLATFORM_MODE_PRESETS = {
  launch: {
    isQuoteRequestFree: true,
    subscriptionEnabled: false,
    creditSystemEnabled: false,
    label: 'Launch',
    description:
      'Everything is free. All providers get full access regardless of tier. No credits are charged. Use this before product-market fit.',
  },
  soft_launch: {
    isQuoteRequestFree: true,
    subscriptionEnabled: true,
    creditSystemEnabled: false,
    label: 'Soft Launch',
    description:
      'Tiers are visible as upsell prompts, but quotations are still free. Use this to measure willingness to upgrade before you charge.',
  },
  monetized: {
    isQuoteRequestFree: false,
    subscriptionEnabled: true,
    creditSystemEnabled: true,
    label: 'Monetized',
    description:
      'Tier rules are enforced. Quotations cost credits unless a subscription is active. This is the full commercial posture.',
  },
  maintenance: {
    isQuoteRequestFree: true,
    subscriptionEnabled: false,
    creditSystemEnabled: false,
    label: 'Maintenance',
    description:
      'Read-only mode. Providers can browse leads and view history, but new responses are rejected at the gate.',
  },
} as const satisfies Record<PlatformMode, PlatformModePreset>;

/**
 * The mode used on a fresh install before any admin has touched the
 * configuration.
 */
export const DEFAULT_PLATFORM_MODE: PlatformMode = 'launch';

/**
 * Whether the mode allows write operations at all. Used by the
 * `requireWritablePlatform` guard to short-circuit mutating
 * endpoints during maintenance.
 *
 * Returning `false` here makes the guard reject the request with a
 * 503 and a clear "under maintenance" message — no confusing 500s
 * from downstream services hitting an unexpected state.
 */
export function isPlatformWritable(mode: PlatformMode): boolean {
  return mode !== 'maintenance';
}

/**
 * Type-safe lookup helper.
 *
 * Returns the preset for the given mode. Because
 * `PLATFORM_MODE_PRESETS` is exhaustively typed against
 * `PlatformMode`, this function's return type is always a
 * `PlatformModePreset` — no undefined check needed.
 */
export function getPlatformModePreset(mode: PlatformMode): PlatformModePreset {
  return PLATFORM_MODE_PRESETS[mode];
}

/**
 * The ordered list of modes as they should appear in the admin
 * dropdown. `maintenance` sits at the bottom because it's the
 * least commonly used.
 */
export const ORDERED_PLATFORM_MODES: readonly PlatformMode[] = [
  'launch',
  'soft_launch',
  'monetized',
  'maintenance',
];