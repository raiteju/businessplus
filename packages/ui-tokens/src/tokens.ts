/**
 * @businessplus/ui-tokens — tokens
 *
 * Platform-agnostic design token tree. The single source of truth for
 * every visual value in the BusinessPlus product, consumed by:
 *
 *   - `web.css.ts`  → emits CSS custom properties for Next.js
 *   - `native.ts`   → projects to React Native StyleSheet-compatible values
 *
 * Contract:
 *  - Pure data. No functions, no side effects, no environment reads.
 *  - Color values are lowercase hex or `rgba(...)` strings.
 *  - Numeric length values are unitless px integers unless noted.
 *  - Every object is `as const` — deeply readonly, literal types.
 *  - Keys are stable contracts. Rename only via deprecation.
 *
 * ═════════════════════════════════════════════════════════════════════
 * BRAND REFERENCE (Phase 14.5 — derived from design mockups)
 * ═════════════════════════════════════════════════════════════════════
 *
 *   Primary brand blue: #1d5dff — the vivid royal used on the utility
 *   nav strip, all CTAs, links, and the "Plus" half of the wordmark.
 *
 *   The palette is intentionally narrow. Two hues carry the brand
 *   (primary blue + a neutral gray scale), with three semantic accents
 *   (gold for stars, warning orange, danger red) used only for their
 *   specific roles. There is no secondary brand hue — the design uses
 *   the same primary blue everywhere a brand accent is called for.
 *
 *   Hover/active states are derived by darkening: hover ≈ 10% darker,
 *   active ≈ 20% darker. Focus rings use the primary at full saturation
 *   with a 2px offset (see `globals.css`).
 */

// ─────────────────────────────────────────────────────────────────────────────
// Palette — raw color scales
//
// Consumers SHOULD prefer `colors` (semantic) unless they are
// projecting the raw scale itself (e.g. `web.css.ts` emitting
// `--bp-palette-primary-500`).
// ─────────────────────────────────────────────────────────────────────────────

export const palette = {
  /**
   * Primary brand blue. Every CTA, link, focus ring, and the top-tier
   * utility nav read from this scale. `500` is the brand-value; `600`
   * is the hover state; `700` is the active/pressed state.
   *
   * `50` through `100` are used for tinted backgrounds (hover rows,
   * active nav item backgrounds, subtle banners).
   */
  primary: {
    50: '#eef4ff',
    100: '#dbe6ff',
    200: '#bed1ff',
    300: '#92b3ff',
    400: '#5d8bff',
    500: '#1d5dff',  // ← brand value
    600: '#1848d9',
    700: '#1539b3',
    800: '#152f8c',
    900: '#0f1f5c',
  },

  /**
   * Neutral gray scale. Every surface, border, and text color derives
   * from here. The scale is deliberately cool-toned (slightly blue)
   * to sit alongside the primary without visual clash.
   */
  neutral: {
    50: '#f8fafc',
    100: '#f1f5f9',
    200: '#e5e7eb',
    300: '#d1d5db',
    400: '#9ca3af',
    500: '#6b7280',
    600: '#4b5563',
    700: '#374151',
    800: '#1f2937',
    900: '#111827',
  },

  /**
   * Gold — the star-rating color. Warm, high-contrast against white
   * and against the neutral gray that fills the "empty" star slots.
   * Used ONLY for star rendering; not available as a general accent.
   */
  gold: {
    400: '#fbbf24',
    500: '#f5b400',  // ← rating fill value
    600: '#d99b00',
  },

  /**
   * Success — reserved for positive confirmation states (completed
   * jobs, verified badges, saved successfully). Not currently in the
   * designs; included so the semantic layer is complete.
   */
  success: {
    50: '#ecfdf5',
    500: '#10b981',
    600: '#059669',
    700: '#047857',
  },

  /**
   * Warning — the "Urgent / Emergency" text color on cart items and
   * the safety/danger callouts. A distinct orange, not the gold used
   * for stars.
   */
  warning: {
    50: '#fff7ed',
    500: '#f97316',  // ← "Urgent / Emergency" text value
    600: '#ea580c',
    700: '#c2410c',
  },

  /**
   * Danger — destructive actions and error states. Used on the
   * "Remove" button text in the cart, form validation, and future
   * delete confirmations.
   */
  danger: {
    50: '#fef2f2',
    500: '#ef4444',
    600: '#dc2626',
    700: '#b91c1c',
  },

  /**
   * Info — a cool blue for informational callouts. Kept visually
   * distinct from `primary` (which is a saturated brand hue) — this
   * one is a lighter, more "alert" shade.
   */
  info: {
    50: '#f0f9ff',
    500: '#0ea5e9',
    600: '#0284c7',
  },

  absolute: {
    white: '#ffffff',
    black: '#000000',
    transparent: 'transparent',
  },
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Semantic colors — role-based aliases over `palette`
//
// Components consume these: `colors.text.primary`, never
// `palette.neutral[900]`.
// ─────────────────────────────────────────────────────────────────────────────

export const colors = {
  /**
   * Surface colors — every background in the app.
   *
   *   canvas    — the page background (very light gray; virtually white)
   *   default   — default card / panel surface (pure white)
   *   raised    — modals and dropdowns (same white, distinguished by shadow)
   *   sunken    — inset / recessed areas (footer, alternate rows)
   *   overlay   — modal backdrop
   */
  surface: {
    canvas: palette.absolute.white,
    default: palette.absolute.white,
    raised: palette.absolute.white,
    sunken: palette.neutral[50],
    subtle: palette.neutral[100],
    inverse: palette.neutral[900],
    overlay: 'rgba(15, 23, 42, 0.5)',
  },

  /**
   * Text colors — every string in the app reads from here.
   */
  text: {
    primary: palette.neutral[900],
    secondary: palette.neutral[600],
    tertiary: palette.neutral[500],
    disabled: palette.neutral[400],
    inverse: palette.absolute.white,
    link: palette.primary[500],
    linkHover: palette.primary[600],
    onPrimary: palette.absolute.white,
    onGold: palette.neutral[900],
    onDanger: palette.absolute.white,
    onDark: palette.absolute.white,
  },

  /**
   * Border colors — hairlines around cards, inputs, dividers.
   */
  border: {
    subtle: palette.neutral[200],
    default: palette.neutral[300],
    strong: palette.neutral[400],
    focus: palette.primary[500],
    danger: palette.danger[500],
    success: palette.success[500],
    warning: palette.warning[500],
  },

  /**
   * Interactive states for buttons, links, and clickable cards.
   * Every button in the app maps to one of these four variants.
   */
  interactive: {
    /**
     * Primary CTA — solid brand blue. Used for "Start Now",
     * "Proceed", "Read Full Review", "Best Value: $500.00",
     * "Login to Your Account", and every other affirmative action.
     */
    primary: {
      bg: palette.primary[500],
      bgHover: palette.primary[600],
      bgActive: palette.primary[700],
      bgDisabled: palette.neutral[300],
      fg: palette.absolute.white,
      fgDisabled: palette.neutral[500],
    },

    /**
     * Secondary — outline style. White background, blue text, blue
     * border. Used for "View Details", "View Quotations (2)", and
     * every secondary action that sits next to a primary CTA.
     */
    secondary: {
      bg: palette.absolute.white,
      bgHover: palette.primary[50],
      bgActive: palette.primary[100],
      fg: palette.primary[500],
      fgHover: palette.primary[600],
      border: palette.primary[500],
    },

    /**
     * Dark — solid black. Used only for "Register an Account" beside
     * "Login to Your Account". Deliberately rare; reserved for
     * "reverse action" pairings.
     */
    dark: {
      bg: palette.neutral[900],
      bgHover: palette.neutral[800],
      bgActive: palette.neutral[700],
      fg: palette.absolute.white,
    },

    /**
     * Danger — outline orange. Used for "Remove" on cart items and
     * future destructive actions inside cards.
     */
    danger: {
      bg: palette.absolute.white,
      bgHover: palette.warning[50],
      fg: palette.warning[500],
      fgHover: palette.warning[600],
      border: palette.warning[500],
    },

    /**
     * Ghost — no border, no background. Used for icon buttons
     * (notification bell, settings gear) and inline text buttons.
     */
    ghost: {
      bg: palette.absolute.transparent,
      bgHover: palette.neutral[100],
      bgActive: palette.neutral[200],
      fg: palette.neutral[600],
      fgHover: palette.neutral[900],
    },
  },

  /**
   * Status colors — for stars, alerts, and state badges.
   */
  status: {
    gold: {
      fill: palette.gold[500],
      empty: palette.neutral[300],
    },
    success: {
      subtle: palette.success[50],
      default: palette.success[500],
      strong: palette.success[700],
    },
    warning: {
      subtle: palette.warning[50],
      default: palette.warning[500],
      strong: palette.warning[700],
    },
    danger: {
      subtle: palette.danger[50],
      default: palette.danger[500],
      strong: palette.danger[700],
    },
    info: {
      subtle: palette.info[50],
      default: palette.info[500],
      strong: palette.info[600],
    },
  },
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Spacing — 4px base grid. Keys are the multiplier; values are px integers.
// ─────────────────────────────────────────────────────────────────────────────

export const spacing = {
  0: 0,
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  7: 28,
  8: 32,
  10: 40,
  12: 48,
  16: 64,
  20: 80,
  24: 96,
  32: 128,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Radii — border-radius values in px.
//
// The design uses a consistent 8px on cards and primary buttons, 6px
// on inputs and secondary buttons, and full radius only on avatars
// and status pills.
// ─────────────────────────────────────────────────────────────────────────────

export const radii = {
  none: 0,
  sm: 4,
  md: 6,      // inputs, small buttons
  lg: 8,      // cards, primary buttons
  xl: 12,     // hero cards, modals
  '2xl': 16,
  full: 9999, // avatars, pills
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Shadows — unified shape consumed by both `web.css.ts` (box-shadow) and
// `native.ts` (iOS shadow* props + Android `elevation`).
//
// The design is shadow-light: hairline borders do most of the work.
// Shadows appear only on modals and hover states.
// ─────────────────────────────────────────────────────────────────────────────

export interface ShadowToken {
  readonly offsetX: number;
  readonly offsetY: number;
  readonly blurRadius: number;
  readonly spreadRadius: number;
  readonly color: string;
  readonly elevation: number;
}

export const shadows = {
  none: {
    offsetX: 0,
    offsetY: 0,
    blurRadius: 0,
    spreadRadius: 0,
    color: 'transparent',
    elevation: 0,
  },
  xs: {
    offsetX: 0,
    offsetY: 1,
    blurRadius: 2,
    spreadRadius: 0,
    color: 'rgba(15, 23, 42, 0.04)',
    elevation: 1,
  },
  sm: {
    offsetX: 0,
    offsetY: 1,
    blurRadius: 3,
    spreadRadius: 0,
    color: 'rgba(15, 23, 42, 0.08)',
    elevation: 2,
  },
  md: {
    offsetX: 0,
    offsetY: 4,
    blurRadius: 8,
    spreadRadius: -2,
    color: 'rgba(15, 23, 42, 0.08)',
    elevation: 4,
  },
  lg: {
    offsetX: 0,
    offsetY: 10,
    blurRadius: 20,
    spreadRadius: -4,
    color: 'rgba(15, 23, 42, 0.10)',
    elevation: 8,
  },
    xl: {
    offsetX: 0,
    offsetY: 20,
    blurRadius: 40,
    spreadRadius: -8,
    color: 'rgba(15, 23, 42, 0.15)',
    elevation: 12,
  },
  '2xl': {
    offsetX: 0,
    offsetY: 25,
    blurRadius: 50,
    spreadRadius: -12,
    color: 'rgba(15, 23, 42, 0.20)',
    elevation: 16,
  },
} as const satisfies Record<string, ShadowToken>;

// ─────────────────────────────────────────────────────────────────────────────
// Typography
//
// The design uses Inter for everything. `fontFamily.sans` and `display`
// point to the same stack — the difference is a hook for a future
// branded display typeface if the design ever splits them.
//
// Font sizes deviate from a strict 1.25× scale in two places:
//   - `stat` / `statLg` (60 / 72px) — the dashboard numerals
//   - `hero` (48px) — headline on the marketing hero
//
// Those are deliberately larger than the linear scale would produce;
// they are a distinct typographic class (display numerals and hero
// copy), not merely "the next step up" from `3xl`.
// ─────────────────────────────────────────────────────────────────────────────

export const fontFamily = {
  sans: {
    web: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
    native: 'System',
  },
  display: {
    web: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
    native: 'System',
  },
  mono: {
    web: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    native: 'monospace',
  },
} as const;

export const fontSize = {
  xs: 12,
  sm: 14,
  base: 16,
  lg: 18,
  xl: 20,
  '2xl': 24,
  '3xl': 30,
  '4xl': 36,
  hero: 48,
  stat: 60,
  statLg: 72,
} as const;

export const fontWeight = {
  regular: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  extrabold: 800,
} as const;

export const lineHeight = {
  none: 1,
  tight: 1.15,
  snug: 1.3,
  normal: 1.5,
  relaxed: 1.625,
  loose: 2,
} as const;

export const letterSpacing = {
  tighter: -0.03,
  tight: -0.015,
  normal: 0,
  wide: 0.025,
  wider: 0.05,
  widest: 0.1,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Motion — durations (ms) and easing curves
// ─────────────────────────────────────────────────────────────────────────────

export const duration = {
  instant: 0,
  fast: 100,
  normal: 200,
  slow: 300,
  slower: 500,
} as const;

export const easing = {
  linear: 'linear',
  easeIn: 'cubic-bezier(0.4, 0, 1, 1)',
  easeOut: 'cubic-bezier(0, 0, 0.2, 1)',
  easeInOut: 'cubic-bezier(0.4, 0, 0.2, 1)',
  spring: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Opacity — 0–1 float scale
// ─────────────────────────────────────────────────────────────────────────────

export const opacity = {
  0: 0,
  5: 0.05,
  10: 0.1,
  20: 0.2,
  30: 0.3,
  40: 0.4,
  50: 0.5,
  60: 0.6,
  70: 0.7,
  80: 0.8,
  90: 0.9,
  100: 1,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Z-index — named layering scale. Use named tokens, never raw numbers.
// ─────────────────────────────────────────────────────────────────────────────

export const zIndex = {
  hide: -1,
  base: 0,
  docked: 10,
  dropdown: 1000,
  sticky: 1100,
  banner: 1200,
  overlay: 1300,
  modal: 1400,
  popover: 1500,
  tooltip: 1600,
  toast: 1700,
  max: 9999,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Breakpoints — web-only min-widths in px. Native ignores this entirely.
//
// Aligned with the design's responsive behavior:
//   - `sm` 640 — phone landscape / small tablet
//   - `md` 768 — tablet portrait
//   - `lg` 1024 — tablet landscape / small desktop
//   - `xl` 1280 — desktop (default target width)
//   - `2xl` 1536 — wide desktop
// ─────────────────────────────────────────────────────────────────────────────

export const breakpoints = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
  '2xl': 1536,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Aggregate — for projectors (`web.css.ts`, `native.ts`) that walk every
// token group without importing each one individually.
// ─────────────────────────────────────────────────────────────────────────────

export const TOKENS = {
  palette,
  colors,
  spacing,
  radii,
  shadows,
  fontFamily,
  fontSize,
  fontWeight,
  lineHeight,
  letterSpacing,
  duration,
  easing,
  opacity,
  zIndex,
  breakpoints,
} as const;