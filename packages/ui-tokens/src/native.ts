/**
 * @businessplus/ui-tokens — native
 *
 * React Native projection of the platform-agnostic token tree (`./tokens`).
 *
 * Differences from the web projection (`web.css.ts`):
 *  - Length units are unitless numbers (RN uses density-independent pixels).
 *  - Font weights are string literals ('400' | '500' | '600' | '700' | '800'),
 *    as required by `@types/react-native`'s `TextStyle.fontWeight`.
 *  - Shadows are projected to RN's `ViewStyle` shadow shape
 *    (`shadowColor`/`shadowOffset`/`shadowOpacity`/`shadowRadius`/`elevation`).
 *    RN has no `spreadRadius` — that field is dropped.
 *  - `letterSpacing` and `lineHeight` tokens are multipliers on web but
 *    absolute pixels on native. `letterSpacingPx()` and `lineHeightPx()`
 *    helpers convert; consumers MUST NOT pass raw multipliers to RN styles.
 *  - `breakpoints` are web-only and intentionally omitted.
 *
 * Contract:
 *  - Pure data + two pure helper functions. No I/O, no globals, no `Platform`
 *    checks — the caller decides when to apply iOS vs Android specifics.
 *  - Zero RN imports. This package must remain installable in non-RN
 *    workspaces (API, web) without pulling `react-native` into the tree.
 *
 * SHAPE PARITY WITH tokens.ts
 *
 *   This file is a CURATED map, not a tree-walker. Every entry is chosen
 *   by name; the `satisfies Record<keyof typeof X, ...>` guards on
 *   `nativeFontWeight` and `nativeShadows` enforce that every key
 *   present in the source token group is present here too.
 *
 *   When `tokens.ts` gains a new fontWeight value or shadow level, this
 *   file must add the matching entry — otherwise the `satisfies` guard
 *   fails to compile. That is deliberate: it is the mechanism that
 *   prevents the native projection from silently drifting behind the
 *   web projection.
 */

import {
  colors,
  duration,
  fontFamily,
  fontSize,
  fontWeight,
  letterSpacing,
  lineHeight,
  opacity,
  palette,
  radii,
  shadows,
  spacing,
  zIndex,
  type ShadowToken,
} from './tokens';

// ─────────────────────────────────────────────────────────────────────────────
// Direct re-exports — scales whose shape is already RN-compatible.
// Consumers: `import { spacing, colors } from '@businessplus/ui-tokens/native';`
// ─────────────────────────────────────────────────────────────────────────────

export { palette, colors, spacing, radii, fontSize, opacity, zIndex, duration };
export { lineHeight, letterSpacing };

// ─────────────────────────────────────────────────────────────────────────────
// Font families — native stack variant only.
// ─────────────────────────────────────────────────────────────────────────────

export const nativeFontFamily = {
  sans: fontFamily.sans.native,
  display: fontFamily.display.native,
  mono: fontFamily.mono.native,
} as const;

export type NativeFontFamily = (typeof nativeFontFamily)[keyof typeof nativeFontFamily];

// ─────────────────────────────────────────────────────────────────────────────
// Font weights — RN `TextStyle.fontWeight` expects string literals.
//
// The `satisfies Record<keyof typeof fontWeight, string>` guard means
// adding a weight to `tokens.fontWeight` requires a matching entry
// here. `extrabold` is included because the brand design uses weight
// 800 on the dashboard stat numerals (`stat` / `statLg` font sizes)
// and any future heavy display copy.
// ─────────────────────────────────────────────────────────────────────────────

export const nativeFontWeight = {
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
  extrabold: '800',
} as const satisfies Record<keyof typeof fontWeight, string>;

export type NativeFontWeight = (typeof nativeFontWeight)[keyof typeof nativeFontWeight];

// ─────────────────────────────────────────────────────────────────────────────
// Shadow projection — RN `ViewStyle` shape.
//
// The `satisfies Record<keyof typeof shadows, NativeShadow>` guard
// mirrors the fontWeight guard: adding a shadow level to `tokens.shadows`
// requires a matching entry here. `2xl` is the heaviest level — used
// for modals and hero overlays when the design calls for depth beyond
// the everyday hairline-card treatment.
// ─────────────────────────────────────────────────────────────────────────────

export interface NativeShadow {
  readonly shadowColor: string;
  readonly shadowOffset: { readonly width: number; readonly height: number };
  readonly shadowOpacity: number;
  readonly shadowRadius: number;
  readonly elevation: number;
}

function projectShadow(shadow: ShadowToken): NativeShadow {
  return {
    shadowColor: shadow.color,
    shadowOffset: { width: shadow.offsetX, height: shadow.offsetY },
    shadowOpacity: 1,
    shadowRadius: shadow.blurRadius,
    elevation: shadow.elevation,
  };
}

export const nativeShadows = {
  none: projectShadow(shadows.none),
  xs: projectShadow(shadows.xs),
  sm: projectShadow(shadows.sm),
  md: projectShadow(shadows.md),
  lg: projectShadow(shadows.lg),
  xl: projectShadow(shadows.xl),
  '2xl': projectShadow(shadows['2xl']),
} as const satisfies Record<keyof typeof shadows, NativeShadow>;

export type NativeShadowKey = keyof typeof nativeShadows;

// ─────────────────────────────────────────────────────────────────────────────
// Helpers — unit conversion from web semantics to RN semantics.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Convert an `em`-based letterSpacing token to RN's density-independent px.
 *
 *   letterSpacingPx(letterSpacing.tight, fontSize.lg)  // -0.015 * 18 = -0.27
 */
export function letterSpacingPx(emMultiplier: number, size: number): number {
  return emMultiplier * size;
}

/**
 * Convert a unitless lineHeight multiplier to RN's absolute px.
 *
 *   lineHeightPx(lineHeight.snug, fontSize.base)  // 1.3 * 16 = 20.8
 */
export function lineHeightPx(multiplier: number, size: number): number {
  return multiplier * size;
}

// ─────────────────────────────────────────────────────────────────────────────
// Aggregate — for consumers that walk the whole native token surface.
// ─────────────────────────────────────────────────────────────────────────────

export const NATIVE_TOKENS = {
  palette,
  colors,
  spacing,
  radii,
  nativeShadows,
  nativeFontFamily,
  nativeFontWeight,
  fontSize,
  lineHeight,
  letterSpacing,
  duration,
  opacity,
  zIndex,
} as const;